// ============================================================================
// TripMozy Cab Service & Atomic Driver Dispatch Engine
// Handles real road routing, INR 20/km pricing, atomic first-acceptance-wins,
// driver ride workflow state machine, 3-cancel limit enforcement, and admin ops.
// ============================================================================

const crypto = require('node:crypto');
const { AccessControlError } = require('../auth/roles');
const { hashPasswordScrypt } = require('../security/secrets');

class ConflictError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ConflictError';
    this.statusCode = 409;
    this.alreadyAccepted = true;
  }
}

class CancellationLimitError extends Error {
  constructor(message, count, limit) {
    super(message);
    this.name = 'CancellationLimitError';
    this.statusCode = 403;
    this.limitReached = true;
    this.cancelCount = count;
    this.cancelLimit = limit;
  }
}

const VALID_DRIVER_TRANSITIONS = Object.freeze({
  accepted: ['navigating_to_pickup'],
  navigating_to_pickup: ['arrived_at_pickup'],
  arrived_at_pickup: ['in_progress', 'navigating_to_destination'],
  in_progress: ['navigating_to_destination', 'completed'],
  navigating_to_destination: ['completed']
});

const CANCELLABLE_BY_DRIVER = new Set([
  'accepted',
  'navigating_to_pickup',
  'arrived_at_pickup',
  'in_progress',
  'navigating_to_destination'
]);

const CANCELLABLE_BY_CUSTOMER = new Set([
  'requested',
  'accepted',
  'navigating_to_pickup',
  'arrived_at_pickup'
]);

function maskPhoneForLead(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length < 4) return 'Verified Traveler';
  return `******${digits.slice(-4)}`;
}

class CabService {
  constructor(db, notifService = null, options = {}) {
    this.db = db;
    this.notifService = notifService;
    this._routeFetcher = options.routeFetcher || null;
    this._geocodeFetcher = options.geocodeFetcher || null;
  }

  static generateRideReference() {
    const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const rand = crypto.randomBytes(2).toString('hex').toUpperCase();
    return `TM-CAB-${today}-${rand}`;
  }

  getSettingNumber(key, fallback) {
    try {
      const row = this.db.queryOne('SELECT value FROM system_settings WHERE key = ?', [key]);
      if (row && row.value !== undefined && row.value !== null) {
        let parsed = row.value;
        try { parsed = JSON.parse(row.value); } catch (_) {}
        const num = Number(parsed);
        if (Number.isFinite(num) && num > 0) return num;
      }
    } catch (_) {}
    return fallback;
  }

  getDriverCancellationLimit() {
    return Math.max(1, Math.floor(this.getSettingNumber('driver_cancellation_limit', 3)));
  }

  getRatePerKmINR() {
    return Math.max(1, this.getSettingNumber('cab_rate_per_km_inr', 15));
  }

  isHillRegionRoute(ctx = null) {
    if (!ctx || typeof ctx !== 'object') return false;
    const text = `${ctx.pickupAddress || ''} ${ctx.destinationAddress || ''}`.toLowerCase();
    const hillKeywords = [
      'shimla', 'simla', 'manali', 'darjeeling', 'gangtok', 'kullu', 'spiti', 'leh', 'ladakh',
      'srinagar', 'arunachal', 'arunachan', 'meghalaya', 'shillong', 'cherrapunji', 'tripura',
      'agartala', 'manipur', 'imphal', 'mizoram', 'mezoram', 'aizawl', 'nagaland', 'kohima',
      'dimapur', 'bhutan', 'paro', 'thimphu', 'assam', 'guwahati', 'kaziranga', 'jorhat',
      'dibrugarh', 'tezpur', 'silchar', 'uttarakhand', 'uttrakhand', 'dehradun', 'mussoorie',
      'nainital', 'rishikesh', 'almora', 'auli', 'kedarnath', 'badrinath', 'himachal',
      'dharamshala', 'mcleodganj', 'dalhousie', 'kasol', 'kasauli', 'kinnaur', 'kalpa',
      'jammu', 'kashmir', 'gulmarg', 'pahalgam', 'sonamarg', 'katra', 'patnitop', 'sikkim',
      'kalimpong', 'kurseong', 'tawang', 'pelling', 'lachung', 'kargil', 'ajodhya', 'ayodhya hill', 'ayodhya pahar'
    ];
    if (hillKeywords.some(k => text.includes(k))) return true;

    const coords = [
      [Number(ctx.pickupLat), Number(ctx.pickupLng)],
      [Number(ctx.destinationLat), Number(ctx.destinationLng)]
    ];
    return coords.some(([lat, lng]) => {
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
      // J&K & Ladakh
      if (lat >= 32.3 && lat <= 37.1 && lng >= 73.5 && lng <= 80.5) return true;
      // Himachal Pradesh
      if (lat >= 30.8 && lat <= 33.3 && lng >= 75.7 && lng <= 79.1) return true;
      // Uttarakhand
      if (lat >= 29.2 && lat <= 31.5 && lng >= 77.8 && lng <= 81.1) return true;
      // Darjeeling & Sikkim hills
      if (lat >= 26.65 && lat <= 28.2 && lng >= 87.9 && lng <= 89.0) return true;
      // Bhutan & Northeast India (Assam, Arunachal, Meghalaya, Nagaland, Manipur, Mizoram, Tripura)
      if (lat >= 21.9 && lat <= 29.5 && lng >= 89.7 && lng <= 97.5) return true;
      // Ajodhya Hill (Purulia)
      if (lat >= 23.13 && lat <= 23.28 && lng >= 85.98 && lng <= 86.20) return true;
      return false;
    });
  }

  getRatePerKmForVehicle(vehicleType = 'Standard Cab', hillContext = null) {
    const v = String(vehicleType || '').trim().toLowerCase();
    let base = 15;
    if (v.includes('scorpio') || v.includes('bolero') || v.includes('hill')) base = 30;
    else if (v.includes('suv')) base = 25;
    else if (v.includes('sedan')) base = 20;
    return base + (this.isHillRegionRoute(hillContext) ? 5 : 0);
  }

  async geocodeAddress(query) {
    const clean = String(query || '').trim();
    if (clean.length < 2) return [];

    if (typeof this._geocodeFetcher === 'function') {
      return this._geocodeFetcher(clean);
    }

    const geoapifyKey = process.env.GEOAPIFY_API_KEY;
    if (geoapifyKey) {
      const url = `https://api.geoapify.com/v1/geocode/autocomplete?text=${encodeURIComponent(clean)}&filter=countrycode:in&limit=6&apiKey=${encodeURIComponent(geoapifyKey)}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (res.ok) {
        const data = await res.json();
        const features = Array.isArray(data.features) ? data.features : [];
        if (features.length > 0) {
          return features.map(f => ({
            label: f.properties?.formatted || clean,
            lat: Number(f.properties?.lat),
            lng: Number(f.properties?.lon)
          })).filter(x => Number.isFinite(x.lat) && Number.isFinite(x.lng));
        }
      }
    }

    const nomUrl = `https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=in&addressdetails=1&limit=6&q=${encodeURIComponent(clean)}`;
    const nomRes = await fetch(nomUrl, {
      headers: {
        'User-Agent': 'TripMozySmartTourBooking/2.0 (tripmozy@gmail.com)',
        'Accept-Language': 'en'
      },
      signal: AbortSignal.timeout(8000)
    });
    if (!nomRes.ok) {
      throw new Error(`Address lookup unavailable (HTTP ${nomRes.status})`);
    }
    const items = await nomRes.json();
    if (!Array.isArray(items)) return [];
    return items.map(item => ({
      label: String(item.display_name || clean),
      lat: Number(item.lat),
      lng: Number(item.lon)
    })).filter(x => Number.isFinite(x.lat) && Number.isFinite(x.lng));
  }

  async reverseGeocode(lat, lng) {
    const nLat = Number(lat);
    const nLng = Number(lng);
    if (!Number.isFinite(nLat) || !Number.isFinite(nLng)) {
      throw new Error('Valid coordinates required for location lookup');
    }

    if (typeof this._geocodeFetcher === 'function') {
      return { label: `${nLat.toFixed(5)}, ${nLng.toFixed(5)}`, lat: nLat, lng: nLng };
    }

    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(nLat)}&lon=${encodeURIComponent(nLng)}`;
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'TripMozySmartTourBooking/2.0 (tripmozy@gmail.com)',
        'Accept-Language': 'en'
      },
      signal: AbortSignal.timeout(8000)
    });
    if (!res.ok) {
      return { label: `${nLat.toFixed(5)}, ${nLng.toFixed(5)}`, lat: nLat, lng: nLng };
    }
    const data = await res.json();
    return {
      label: String(data?.display_name || `${nLat.toFixed(5)}, ${nLng.toFixed(5)}`),
      lat: nLat,
      lng: nLng
    };
  }

  async calculateRoadRoute({ pickupLat, pickupLng, destinationLat, destinationLng, vehicleType = 'Standard Cab', pickupAddress = '', destinationAddress = '' }) {
    const pLat = Number(pickupLat);
    const pLng = Number(pickupLng);
    const dLat = Number(destinationLat);
    const dLng = Number(destinationLng);

    if (
      !Number.isFinite(pLat) || !Number.isFinite(pLng) ||
      !Number.isFinite(dLat) || !Number.isFinite(dLng) ||
      pLat < -90 || pLat > 90 || dLat < -90 || dLat > 90 ||
      pLng < -180 || pLng > 180 || dLng < -180 || dLng > 180
    ) {
      throw new Error('Valid pickup and destination coordinates are required');
    }

    if (Math.abs(pLat - dLat) < 0.0001 && Math.abs(pLng - dLng) < 0.0001) {
      throw new Error('Pickup and destination must be distinct road locations');
    }

    let distanceMeters = null;
    let durationSeconds = null;
    let geometry = null;
    let provider = 'osrm';

    if (typeof this._routeFetcher === 'function') {
      const injected = await this._routeFetcher({ pLat, pLng, dLat, dLng });
      if (!injected || !Number.isFinite(injected.distanceMeters) || injected.distanceMeters <= 0) {
        throw new Error('Routing API did not return a valid road distance');
      }
      distanceMeters = injected.distanceMeters;
      durationSeconds = injected.durationSeconds || 0;
      geometry = injected.geometry || null;
      provider = injected.provider || 'routing-api';
    } else {
      const geoapifyKey = process.env.GEOAPIFY_API_KEY;
      if (geoapifyKey) {
        try {
          const geoUrl = `https://api.geoapify.com/v1/routing?waypoints=${pLat},${pLng}|${dLat},${dLng}&mode=drive&apiKey=${encodeURIComponent(geoapifyKey)}`;
          const geoRes = await fetch(geoUrl, { signal: AbortSignal.timeout(9000) });
          if (geoRes.ok) {
            const geoData = await geoRes.json();
            const feat = geoData?.features?.[0];
            const dist = Number(feat?.properties?.distance);
            if (Number.isFinite(dist) && dist > 0) {
              distanceMeters = dist;
              durationSeconds = Number(feat?.properties?.time || 0);
              geometry = feat?.geometry || null;
              provider = 'geoapify';
            }
          }
        } catch (_) {}
      }

      if (distanceMeters === null) {
        const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${pLng},${pLat};${dLng},${dLat}?overview=full&geometries=geojson`;
        const osrmRes = await fetch(osrmUrl, {
          headers: { 'User-Agent': 'TripMozySmartTourBooking/2.0 (tripmozy@gmail.com)' },
          signal: AbortSignal.timeout(9000)
        });
        if (!osrmRes.ok) {
          throw new Error(`Road routing service unavailable (HTTP ${osrmRes.status})`);
        }
        const osrmData = await osrmRes.json();
        const route = osrmData?.code === 'Ok' ? osrmData?.routes?.[0] : null;
        const dist = Number(route?.distance);
        if (!route || !Number.isFinite(dist) || dist <= 0) {
          throw new Error('Could not compute a driving road route between these points. Please adjust pickup or destination.');
        }
        distanceMeters = dist;
        durationSeconds = Number(route.duration || 0);
        geometry = route.geometry || null;
        provider = 'osrm';
      }
    }

    const distanceKm = Math.round((distanceMeters / 1000) * 100) / 100;
    const durationMinutes = Math.max(1, Math.round(durationSeconds / 60));
    const hillContext = { pickupAddress, destinationAddress, pickupLat: pLat, pickupLng: pLng, destinationLat: dLat, destinationLng: dLng };
    const isHillRegion = this.isHillRegionRoute(hillContext);
    const ratePerKmINR = this.getRatePerKmForVehicle(vehicleType, hillContext);
    const estimatedFareINR = Math.round(distanceKm * ratePerKmINR * 2);

    return {
      provider,
      distanceKm,
      durationMinutes,
      ratePerKmINR,
      isHillRegion,
      hillSurchargePerKmINR: isHillRegion ? 5 : 0,
      estimatedFareINR,
      routeGeojson: geometry
    };
  }

  async createRide({
    customerId = null,
    customerName,
    customerPhone,
    customerEmail = null,
    pickupAddress,
    pickupLat,
    pickupLng,
    destinationAddress,
    destinationLat,
    destinationLng,
    vehicleType = 'Standard Cab'
  }) {
    const cleanName = String(customerName || '').trim();
    const cleanPhone = String(customerPhone || '').trim();
    const cleanPickup = String(pickupAddress || '').trim();
    const cleanDest = String(destinationAddress || '').trim();

    if (cleanName.length < 2) throw new Error('Customer full name is required');
    if (cleanPhone.replace(/\D/g, '').length < 10) throw new Error('Valid 10-digit mobile number is required');
    if (cleanPickup.length < 2) throw new Error('Pickup location is required');
    if (cleanDest.length < 2) throw new Error('Destination location is required');

    // Compute authoritative server-side road route & vehicle-tier fare
    const route = await this.calculateRoadRoute({
      pickupLat,
      pickupLng,
      destinationLat,
      destinationLng,
      vehicleType,
      pickupAddress: cleanPickup,
      destinationAddress: cleanDest
    });

    const ride = this.db.transaction((tx) => {
      let resolvedCustomerId = customerId;
      if (!resolvedCustomerId) {
        const existing = customerEmail
          ? tx.queryOne('SELECT id FROM user_profiles WHERE LOWER(email) = LOWER(?) LIMIT 1', [customerEmail])
          : tx.queryOne('SELECT id FROM user_profiles WHERE phone = ? LIMIT 1', [cleanPhone]);
        if (existing) {
          resolvedCustomerId = existing.id;
        } else {
          resolvedCustomerId = tx.uuid();
          const fallbackEmail = (customerEmail && String(customerEmail).trim())
            || `guest.${cleanPhone.replace(/\D/g, '').slice(-10) || resolvedCustomerId.slice(0, 8)}@cab.tripmozy.local`;
          tx.execute(`
            INSERT INTO user_profiles (id, email, phone, role, display_name, status, is_phone_verified, is_email_verified)
            VALUES (?, ?, ?, 'customer', ?, 'active', 0, 0)
          `, [resolvedCustomerId, fallbackEmail, cleanPhone, cleanName]);
        }
      } else {
        const custRow = tx.queryOne('SELECT id FROM user_profiles WHERE id = ?', [resolvedCustomerId]);
        if (!custRow) {
          const fallbackEmail = (customerEmail && String(customerEmail).trim())
            || `guest.${cleanPhone.replace(/\D/g, '').slice(-10) || resolvedCustomerId.slice(0, 8)}@cab.tripmozy.local`;
          tx.execute(`
            INSERT OR IGNORE INTO user_profiles (id, email, phone, role, display_name, status, is_phone_verified, is_email_verified)
            VALUES (?, ?, ?, 'customer', ?, 'active', 0, 0)
          `, [resolvedCustomerId, fallbackEmail, cleanPhone, cleanName]);
        }
      }

      // Duplicate rapid-click prevention (same customer, pickup, dest within last 20 seconds)
      const recentDuplicate = tx.queryOne(`
        SELECT * FROM cab_rides
        WHERE customer_id = ?
          AND pickup_address = ?
          AND destination_address = ?
          AND status = 'requested'
          AND created_at >= datetime('now', '-20 seconds')
        LIMIT 1
      `, [resolvedCustomerId, cleanPickup, cleanDest]);

      if (recentDuplicate) {
        return { ...recentDuplicate, duplicatePrevented: true };
      }

      const id = tx.uuid();
      const rideReference = CabService.generateRideReference();
      const nowIso = new Date().toISOString();
      const timeline = [
        { event: 'requested', actorRole: 'customer', actorId: resolvedCustomerId, note: `Cab ride requested (${route.distanceKm} km · ₹${route.estimatedFareINR})`, timestamp: nowIso }
      ];

      tx.execute(`
        INSERT INTO cab_rides (
          id, ride_reference, customer_id, customer_name, customer_phone, customer_email,
          pickup_address, pickup_lat, pickup_lng,
          destination_address, destination_lat, destination_lng,
          distance_km, duration_minutes, rate_per_km_inr, estimated_fare_inr,
          vehicle_type, route_geojson, status, timeline_json, requested_at, expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'requested', ?, datetime('now'), datetime('now', '+5 minutes'))
      `, [
        id, rideReference, resolvedCustomerId, cleanName, cleanPhone, customerEmail || null,
        cleanPickup, Number(pickupLat), Number(pickupLng),
        cleanDest, Number(destinationLat), Number(destinationLng),
        route.distanceKm, route.durationMinutes, route.ratePerKmINR, route.estimatedFareINR,
        vehicleType || 'Standard Cab',
        JSON.stringify(route.routeGeojson || null),
        JSON.stringify(timeline)
      ]);

      tx.logAudit({
        actorId: resolvedCustomerId,
        actorRole: 'customer',
        action: 'cab.ride_requested',
        entityType: 'cab_ride',
        entityId: id,
        afterState: {
          rideReference,
          pickupAddress: cleanPickup,
          destinationAddress: cleanDest,
          distanceKm: route.distanceKm,
          estimatedFareINR: route.estimatedFareINR
        }
      });

      const created = tx.queryOne('SELECT * FROM cab_rides WHERE id = ?', [id]);
      return { ...created, duplicatePrevented: false };
    });

    // Notify all eligible online drivers
    const eligibleDrivers = this.db.query(`
      SELECT id, business_name, contact_person, contact_email, contact_phone
      FROM vendor_accounts
      WHERE LOWER(TRIM(status)) = 'active'
        AND COALESCE(is_driver_online, 1) = 1
    `);

    if (!ride.duplicatePrevented) {
      for (const drv of eligibleDrivers) {
        try {
          this.db.execute(`
            INSERT INTO notifications (id, entity_type, entity_id, recipient_type, recipient_id, channel, template_key, payload_snapshot, status, sent_at)
            VALUES (?, 'cab_ride', ?, 'vendor', ?, 'in_app', 'cab_ride_request', ?, 'sent', datetime('now'))
          `, [
            this.db.uuid(),
            ride.id,
            drv.id,
            JSON.stringify({
              rideId: ride.id,
              rideReference: ride.ride_reference,
              pickupAddress: ride.pickup_address,
              destinationAddress: ride.destination_address,
              distanceKm: ride.distance_km,
              estimatedFareINR: ride.estimated_fare_inr
            })
          ]);
        } catch (_) {}
      }
    }

    return this.formatRide(ride, { revealCustomerPii: true });
  }

  formatRide(row, { revealCustomerPii = false } = {}) {
    if (!row) return null;
    let routeGeojson = null;
    let timeline = [];
    let rejectedDriverIds = [];
    try { routeGeojson = JSON.parse(row.route_geojson || 'null'); } catch (_) {}
    try { timeline = JSON.parse(row.timeline_json || '[]'); } catch (_) {}
    try { rejectedDriverIds = JSON.parse(row.rejected_driver_ids_json || '[]'); } catch (_) {}

    return {
      id: row.id,
      rideReference: row.ride_reference,
      customerId: row.customer_id,
      customerName: row.customer_name,
      customerPhone: revealCustomerPii ? row.customer_phone : maskPhoneForLead(row.customer_phone),
      customerEmail: revealCustomerPii ? row.customer_email : null,
      pickupAddress: row.pickup_address,
      pickupLat: row.pickup_lat,
      pickupLng: row.pickup_lng,
      destinationAddress: row.destination_address,
      destinationLat: row.destination_lat,
      destinationLng: row.destination_lng,
      distanceKm: row.distance_km,
      durationMinutes: row.duration_minutes,
      ratePerKmINR: row.rate_per_km_inr,
      estimatedFareINR: row.estimated_fare_inr,
      vehicleType: row.vehicle_type,
      routeGeojson,
      status: row.status,
      assignedDriverId: row.assigned_driver_id,
      driverName: row.driver_name,
      driverPhone: row.driver_phone,
      vehicleInfo: row.vehicle_info,
      driverLat: row.driver_lat !== null && row.driver_lat !== undefined ? Number(row.driver_lat) : null,
      driverLng: row.driver_lng !== null && row.driver_lng !== undefined ? Number(row.driver_lng) : null,
      driverLocationUpdatedAt: row.driver_location_updated_at || null,
      driverRating: row.driver_rating !== null && row.driver_rating !== undefined ? Number(row.driver_rating) : 4.8,
      customerRating: row.customer_rating !== null && row.customer_rating !== undefined ? Number(row.customer_rating) : null,
      customerFeedback: row.customer_feedback || null,
      ratedAt: row.rated_at || null,
      expiresAt: row.expires_at || null,
      rejectedDriverIds,
      timeline,
      cancelReason: row.cancel_reason,
      cancelledByRole: row.cancelled_by_role,
      disputeStatus: row.dispute_status || 'none',
      disputeNotes: row.dispute_notes || null,
      requestedAt: row.requested_at || row.created_at,
      acceptedAt: row.accepted_at,
      startedAt: row.started_at,
      completedAt: row.completed_at,
      cancelledAt: row.cancelled_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      duplicatePrevented: Boolean(row.duplicatePrevented),
      alternatePhone: revealCustomerPii ? (row.alternate_phone || null) : null,
      pickupDate: row.pickup_date || null,
      pickupTime: row.pickup_time || null,
      scheduledAt: row.scheduled_at || null,
      isScheduled: Boolean(row.is_scheduled),
      returnJourney: Boolean(row.return_journey),
      returnDate: row.return_date || null,
      returnTime: row.return_time || null,
      passengerCount: row.passenger_count || 2,
      luggageInfo: row.luggage_info || null,
      tripType: row.trip_type || 'one_way',
      additionalRequirements: row.additional_requirements || null,
      preferredPriceINR: row.preferred_price_inr !== null && row.preferred_price_inr !== undefined ? Number(row.preferred_price_inr) : null,
      agreedFareINR: row.agreed_fare_inr !== null && row.agreed_fare_inr !== undefined ? Number(row.agreed_fare_inr) : null,
      depositAmountINR: row.deposit_amount_inr !== null && row.deposit_amount_inr !== undefined ? Number(row.deposit_amount_inr) : null,
      remainingBalanceINR: row.remaining_balance_inr !== null && row.remaining_balance_inr !== undefined ? Number(row.remaining_balance_inr) : null,
      paymentStatus: row.payment_status || 'unpaid',
      paymentOrderId: row.payment_order_id || null,
      paymentTransactionId: row.payment_transaction_id || null,
      paymentReceiptNumber: row.payment_receipt_number || null,
      paidAt: row.paid_at || null,
      marketplaceStatus: row.marketplace_status || (row.status ? String(row.status).toUpperCase() : 'REQUESTED'),
      reconfirmationStatus: row.reconfirmation_status || 'not_required',
      reconfirmationRemindedAt: row.reconfirmation_reminded_at || null,
      reconfirmedAt: row.reconfirmed_at || null,
      refundStatus: row.refund_status || null,
      refundAmountINR: row.refund_amount_inr !== null && row.refund_amount_inr !== undefined ? Number(row.refund_amount_inr) : null,
      refundNotes: row.refund_notes || null
    };
  }

  assertCustomerAccess(ride, user, phoneHint = null) {
    if (!ride) throw new Error('Cab ride not found');
    if (!user) throw new AccessControlError('Sign in required to view this ride');
    if (user.role === 'admin') return;
    if (ride.customer_id && ride.customer_id === user.id) return;
    if (user.email && ride.customer_email && user.email.toLowerCase() === ride.customer_email.toLowerCase()) return;
    const uDigits = String(user.phone || phoneHint || '').replace(/\D/g, '').slice(-10);
    const rDigits = String(ride.customer_phone || '').replace(/\D/g, '').slice(-10);
    if (uDigits && rDigits && uDigits === rDigits) return;
    throw new AccessControlError('You do not have permission to access this ride');
  }

  getRideForCustomer(rideId, user) {
    const ride = this.db.queryOne('SELECT * FROM cab_rides WHERE id = ? OR ride_reference = ?', [rideId, rideId]);
    if (!ride) return null;
    this.assertCustomerAccess(ride, user);
    return this.formatRide(ride, { revealCustomerPii: true });
  }

  getCustomerRides(user) {
    if (!user || !user.id) return [];
    const conds = ['customer_id = ?'];
    const params = [user.id];
    const email = user.email ? String(user.email).trim().toLowerCase() : '';
    if (email && !email.endsWith('@tripmozy.local')) {
      conds.push('LOWER(TRIM(customer_email)) = ?');
      params.push(email);
    }
    const phoneDigits = String(user.phone || '').replace(/\D/g, '');
    const last10 = phoneDigits.length >= 10 ? phoneDigits.slice(-10) : '';
    if (last10 && last10 !== '9876543210') {
      conds.push("REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(TRIM(customer_phone), '+', ''), ' ', ''), '-', ''), '(', ''), ')', '') LIKE ?");
      params.push(`%${last10}`);
    }
    const rows = this.db.query(`
      SELECT * FROM cab_rides
      WHERE (${conds.join(' OR ')})
      ORDER BY created_at DESC
      LIMIT 50
    `, params);
    return rows.map(r => this.formatRide(r, { revealCustomerPii: true }));
  }

  refreshDriverCancellationWindow(vendorId = null, dbRunner = this.db) {
    const globalLimit = this.getDriverCancellationLimit();
    const vendorFilterSql = vendorId ? 'AND driver_id = ?' : '';
    const vendorParams = vendorId ? [vendorId] : [];
    const normalizedCancelledAt = "datetime(replace(replace(substr(cancelled_at, 1, 19), 'T', ' '), 'Z', ''))";

    const expiredRes = dbRunner.execute(
      `UPDATE cab_driver_cancellations
       SET is_active_strike = 0,
           reset_at = COALESCE(reset_at, datetime('now')),
           reset_note = COALESCE(NULLIF(reset_note, ''), 'Auto-reset after 24 hours')
       WHERE is_active_strike = 1
         AND ${normalizedCancelledAt} <= datetime('now', '-24 hours')
         ${vendorFilterSql}`,
      vendorParams
    );
    const expiredStrikes = Number(expiredRes?.changes || 0);

    const targetVendors = vendorId
      ? dbRunner.query('SELECT id, driver_cancel_count, driver_cancel_blocked, driver_cancel_limit, updated_at, created_at FROM vendor_accounts WHERE id = ?', [vendorId])
      : dbRunner.query('SELECT id, driver_cancel_count, driver_cancel_blocked, driver_cancel_limit, updated_at, created_at FROM vendor_accounts WHERE COALESCE(driver_cancel_count, 0) > 0 OR COALESCE(driver_cancel_blocked, 0) = 1');

    let resetDrivers = 0;
    let oldestActiveStrikeAt = null;

    for (const v of targetVendors) {
      const agg = dbRunner.queryOne(
        `SELECT COUNT(*) AS cnt, MIN(${normalizedCancelledAt}) AS oldest_at
         FROM cab_driver_cancellations
         WHERE driver_id = ?
           AND is_active_strike = 1
           AND ${normalizedCancelledAt} > datetime('now', '-24 hours')`,
        [v.id]
      );
      const activeStrikes = Number(agg?.cnt || 0);
      if (vendorId && agg?.oldest_at) {
        oldestActiveStrikeAt = agg.oldest_at;
      }

      const limit = v.driver_cancel_limit !== null && v.driver_cancel_limit !== undefined
        ? Math.max(1, Number(v.driver_cancel_limit))
        : globalLimit;
      const recordedCount = Math.max(0, Number(v.driver_cancel_count || 0));
      const wasBlocked = Boolean(v.driver_cancel_blocked);

      let nextCount = activeStrikes;
      if (activeStrikes === 0 && recordedCount > 0) {
        const legacyExpired = dbRunner.queryOne(
          `SELECT 1 AS expired FROM vendor_accounts
           WHERE id = ?
             AND datetime(replace(replace(substr(COALESCE(updated_at, created_at), 1, 19), 'T', ' '), 'Z', '')) <= datetime('now', '-24 hours')`,
          [v.id]
        );
        if (legacyExpired) {
          nextCount = 0;
        } else if (expiredStrikes === 0) {
          nextCount = recordedCount;
        }
      }

      const nextBlocked = nextCount >= limit ? 1 : 0;
      if (nextCount !== recordedCount || nextBlocked !== (wasBlocked ? 1 : 0)) {
        dbRunner.execute(
          `UPDATE vendor_accounts
           SET driver_cancel_count = ?, driver_cancel_blocked = ?, updated_at = datetime('now')
           WHERE id = ?`,
          [nextCount, nextBlocked, v.id]
        );
        if (nextCount < recordedCount || (!nextBlocked && wasBlocked)) {
          resetDrivers += 1;
        }
      }
    }

    return { expiredStrikes, resetDrivers, oldestActiveStrikeAt };
  }

  getDriverProfile(vendorId) {
    const { oldestActiveStrikeAt } = this.refreshDriverCancellationWindow(vendorId);
    const drv = this.db.queryOne('SELECT * FROM vendor_accounts WHERE id = ?', [vendorId]);
    if (!drv) return null;
    const globalLimit = this.getDriverCancellationLimit();
    const limit = drv.driver_cancel_limit !== null && drv.driver_cancel_limit !== undefined
      ? Math.max(1, Number(drv.driver_cancel_limit))
      : globalLimit;
    const count = Math.max(0, Number(drv.driver_cancel_count || 0));
    const remaining = Math.max(0, limit - count);
    const blocked = Boolean(drv.driver_cancel_blocked || count >= limit);

    let nextCancelResetAt = null;
    if (count > 0) {
      const refIso = (oldestActiveStrikeAt || drv.updated_at || drv.created_at || '').trim();
      const normalized = refIso ? (refIso.includes('T') ? refIso : `${refIso.replace(' ', 'T')}Z`) : '';
      const parsedMs = normalized ? Date.parse(normalized) : NaN;
      if (Number.isFinite(parsedMs)) {
        nextCancelResetAt = new Date(parsedMs + 24 * 60 * 60 * 1000).toISOString();
      }
    }

    return {
      id: drv.id,
      businessName: drv.business_name,
      contactPerson: drv.contact_person,
      contactPhone: drv.contact_phone,
      contactEmail: drv.contact_email,
      status: drv.status,
      isDriverOnline: drv.is_driver_online === null || drv.is_driver_online === undefined ? true : Boolean(drv.is_driver_online),
      vehicleType: drv.vehicle_type || 'AC Sedan',
      vehicleNumber: drv.vehicle_number || '',
      cancelCount: count,
      cancelLimit: limit,
      remainingCancellations: remaining,
      isCancelBlocked: blocked,
      nextCancelResetAt
    };
  }

  setDriverOnlineStatus({ vendorId, isOnline, vehicleType, vehicleNumber, actorContext }) {
    if (actorContext && !actorContext.canManageProperty({ vendor_id: vendorId })) {
      throw new AccessControlError('Not authorized to update this driver status');
    }
    const updates = ['is_driver_online = ?', "last_driver_active_at = datetime('now')", "updated_at = datetime('now')"];
    const params = [isOnline ? 1 : 0];
    if (vehicleType !== undefined && String(vehicleType).trim()) {
      updates.push('vehicle_type = ?');
      params.push(String(vehicleType).trim().slice(0, 60));
    }
    if (vehicleNumber !== undefined) {
      updates.push('vehicle_number = ?');
      params.push(String(vehicleNumber).trim().slice(0, 30));
    }
    params.push(vendorId);
    this.db.execute(`UPDATE vendor_accounts SET ${updates.join(', ')} WHERE id = ?`, params);
    return this.getDriverProfile(vendorId);
  }

  updateDriverLocation({ vendorId, lat, lng, actorContext }) {
    if (actorContext && !actorContext.canManageProperty({ vendor_id: vendorId })) {
      throw new AccessControlError('Not authorized to update driver location');
    }
    const numLat = Number(lat);
    const numLng = Number(lng);
    if (!Number.isFinite(numLat) || numLat < -90 || numLat > 90 || !Number.isFinite(numLng) || numLng < -180 || numLng > 180) {
      throw new Error('Valid latitude and longitude coordinates are required');
    }

    return this.db.transaction((tx) => {
      tx.execute(`
        UPDATE vendor_accounts
        SET driver_lat = ?,
            driver_lng = ?,
            driver_location_updated_at = datetime('now'),
            last_driver_active_at = datetime('now'),
            updated_at = datetime('now')
        WHERE id = ?
      `, [numLat, numLng, vendorId]);

      tx.execute(`
        UPDATE cab_rides
        SET driver_lat = ?,
            driver_lng = ?,
            driver_location_updated_at = datetime('now'),
            updated_at = datetime('now')
        WHERE assigned_driver_id = ?
          AND status IN ('accepted', 'navigating_to_pickup', 'arrived_at_pickup', 'in_progress', 'navigating_to_destination')
      `, [numLat, numLng, vendorId]);

      return {
        vendorId,
        lat: numLat,
        lng: numLng,
        updatedAt: new Date().toISOString()
      };
    });
  }

  rateRide({ rideId, user, rating, feedback = '' }) {
    const score = parseInt(rating, 10);
    if (!Number.isFinite(score) || score < 1 || score > 5) {
      throw new Error('Rating must be between 1 and 5 stars');
    }
    const cleanFeedback = String(feedback || '').trim().slice(0, 600);

    return this.db.transaction((tx) => {
      const ride = tx.queryOne('SELECT * FROM cab_rides WHERE id = ? OR ride_reference = ?', [rideId, rideId]);
      if (!ride) throw new Error('Cab ride not found');
      this.assertCustomerAccess(ride, user);
      if (ride.status !== 'completed') {
        throw new Error('Only completed rides can be rated');
      }

      tx.execute(`
        UPDATE cab_rides
        SET customer_rating = ?,
            customer_feedback = ?,
            rated_at = datetime('now'),
            updated_at = datetime('now')
        WHERE id = ?
      `, [score, cleanFeedback, ride.id]);

      if (ride.assigned_driver_id) {
        const drv = tx.queryOne('SELECT id, driver_rating, driver_rating_count FROM vendor_accounts WHERE id = ?', [ride.assigned_driver_id]);
        if (drv) {
          const prevCount = Math.max(0, Number(drv.driver_rating_count || 0));
          const prevAvg = Number(drv.driver_rating || 4.8);
          const nextCount = prevCount + 1;
          const nextAvg = Math.round(((prevAvg * prevCount + score) / nextCount) * 10) / 10;
          tx.execute(`
            UPDATE vendor_accounts
            SET driver_rating = ?,
                driver_rating_count = ?,
                updated_at = datetime('now')
            WHERE id = ?
          `, [nextAvg, nextCount, drv.id]);
        }
      }

      tx.logAudit({
        actorId: user.id,
        actorRole: user.role || 'customer',
        action: 'cab.ride_rated',
        entityType: 'cab_ride',
        entityId: ride.id,
        afterState: { rating: score, feedback: cleanFeedback }
      });

      const updated = tx.queryOne('SELECT * FROM cab_rides WHERE id = ?', [ride.id]);
      return this.formatRide(updated, { revealCustomerPii: true });
    });
  }

  getDriverFeed(vendorId, actorContext) {
    if (actorContext && !actorContext.canManageProperty({ vendor_id: vendorId })) {
      throw new AccessControlError('Not authorized to view driver cab feed');
    }
    const profile = this.getDriverProfile(vendorId);
    if (!profile) throw new Error('Driver/Operator account not found');

    let incomingRequests = [];
    if (profile.isDriverOnline && profile.status === 'active') {
      const requested = this.db.query(`
        SELECT * FROM cab_rides
        WHERE status = 'requested' AND assigned_driver_id IS NULL
        ORDER BY created_at DESC
        LIMIT 30
      `);
      incomingRequests = requested
        .filter(r => {
          try {
            const rej = JSON.parse(r.rejected_driver_ids_json || '[]');
            return !rej.includes(vendorId);
          } catch (_) {
            return true;
          }
        })
        .map(r => this.formatRide(r, { revealCustomerPii: false }));
    }

    const assignedRows = this.db.query(`
      SELECT * FROM cab_rides
      WHERE assigned_driver_id = ?
      ORDER BY updated_at DESC
      LIMIT 50
    `, [vendorId]);

    const activeRides = [];
    const completedRides = [];
    const cancelledRides = [];

    for (const r of assignedRows) {
      const formatted = this.formatRide(r, { revealCustomerPii: true });
      if (['accepted', 'navigating_to_pickup', 'arrived_at_pickup', 'in_progress', 'navigating_to_destination'].includes(r.status)) {
        activeRides.push(formatted);
      } else if (r.status === 'completed') {
        completedRides.push(formatted);
      } else {
        cancelledRides.push(formatted);
      }
    }

    const cancellationHistory = this.db.query(`
      SELECT * FROM cab_driver_cancellations
      WHERE driver_id = ?
      ORDER BY cancelled_at DESC
      LIMIT 30
    `, [vendorId]);

    return {
      driverProfile: profile,
      incomingRequests,
      activeRides,
      completedRides,
      cancelledRides,
      cancellationHistory
    };
  }

  // ATOMIC FIRST-ACCEPTANCE-WINS inside BEGIN IMMEDIATE TRANSACTION
  acceptRide({ rideId, vendorId, actorContext }) {
    if (actorContext && !actorContext.canManageProperty({ vendor_id: vendorId })) {
      throw new AccessControlError('Not authorized to accept rides for this driver');
    }

    return this.db.transaction((tx) => {
      this.refreshDriverCancellationWindow(vendorId, tx);
      const driver = tx.queryOne('SELECT * FROM vendor_accounts WHERE id = ?', [vendorId]);
      if (!driver || String(driver.status).toLowerCase() !== 'active') {
        throw new AccessControlError('Driver account is suspended or inactive');
      }

      const existing = tx.queryOne('SELECT * FROM cab_rides WHERE id = ? OR ride_reference = ?', [rideId, rideId]);
      if (!existing) {
        throw new Error('Cab ride not found');
      }
      if (existing.status !== 'requested' || existing.assigned_driver_id) {
        throw new ConflictError('Ride already accepted');
      }
      if ((existing.is_scheduled || existing.pickup_date || existing.scheduled_at) && existing.payment_status !== 'paid') {
        throw new Error('Pre-booked cabs require 20% traveler confirmation payment before confirmation. Respond via Cab Marketplace offers instead.');
      }

      let timeline = [];
      try { timeline = JSON.parse(existing.timeline_json || '[]'); } catch (_) {}
      timeline.push({
        event: 'accepted',
        actorRole: 'driver',
        actorId: vendorId,
        note: `Accepted by ${driver.business_name} (${driver.contact_person})`,
        timestamp: new Date().toISOString()
      });

      const driverDisplayName = `${driver.contact_person || driver.business_name}`;
      const vehicleInfo = [driver.vehicle_type || 'Cab Fleet', driver.vehicle_number].filter(Boolean).join(' · ');
      const realDriverLat = driver.driver_lat !== null && driver.driver_lat !== undefined ? Number(driver.driver_lat) : null;
      const realDriverLng = driver.driver_lng !== null && driver.driver_lng !== undefined ? Number(driver.driver_lng) : null;

      const upd = tx.execute(`
        UPDATE cab_rides
        SET assigned_driver_id = ?,
            driver_name = ?,
            driver_phone = ?,
            vehicle_info = ?,
            driver_lat = ?,
            driver_lng = ?,
            driver_location_updated_at = ?,
            status = 'accepted',
            accepted_at = datetime('now'),
            updated_at = datetime('now'),
            timeline_json = ?
        WHERE id = ? AND status = 'requested' AND assigned_driver_id IS NULL
      `, [
        vendorId,
        driverDisplayName,
        driver.contact_phone,
        vehicleInfo,
        realDriverLat,
        realDriverLng,
        driver.driver_location_updated_at || null,
        JSON.stringify(timeline),
        existing.id
      ]);

      if (!upd || upd.changes !== 1) {
        throw new ConflictError('Ride already accepted');
      }

      tx.logAudit({
        actorId: vendorId,
        actorRole: 'vendor',
        action: 'cab.ride_accepted',
        entityType: 'cab_ride',
        entityId: existing.id,
        afterState: { assignedDriverId: vendorId, driverName: driverDisplayName, status: 'accepted' }
      });

      if (existing.customer_id) {
        try {
          tx.execute(`
            INSERT INTO notifications (id, entity_type, entity_id, recipient_type, recipient_id, channel, template_key, payload_snapshot, status, sent_at)
            VALUES (?, 'cab_ride', ?, 'customer', ?, 'in_app', 'cab_ride_accepted', ?, 'sent', datetime('now'))
          `, [
            tx.uuid(),
            existing.id,
            existing.customer_id,
            JSON.stringify({ rideReference: existing.ride_reference, driverName: driverDisplayName, driverPhone: driver.contact_phone })
          ]);
        } catch (_) {}
      }

      const updated = tx.queryOne('SELECT * FROM cab_rides WHERE id = ?', [existing.id]);
      return this.formatRide(updated, { revealCustomerPii: true });
    });
  }

  rejectRide({ rideId, vendorId, actorContext }) {
    if (actorContext && !actorContext.canManageProperty({ vendor_id: vendorId })) {
      throw new AccessControlError('Not authorized to reject rides for this driver');
    }
    const existing = this.db.queryOne('SELECT id, rejected_driver_ids_json FROM cab_rides WHERE id = ? OR ride_reference = ?', [rideId, rideId]);
    if (!existing) throw new Error('Cab ride not found');

    let rejected = [];
    try { rejected = JSON.parse(existing.rejected_driver_ids_json || '[]'); } catch (_) {}
    if (!rejected.includes(vendorId)) {
      rejected.push(vendorId);
      this.db.execute("UPDATE cab_rides SET rejected_driver_ids_json = ?, updated_at = datetime('now') WHERE id = ?", [
        JSON.stringify(rejected),
        existing.id
      ]);
    }
    return { success: true, rideId: existing.id };
  }

  transitionRideStatus({ rideId, vendorId, nextStatus, actorContext }) {
    if (actorContext && !actorContext.canManageProperty({ vendor_id: vendorId })) {
      throw new AccessControlError('Not authorized to operate this ride');
    }
    const target = String(nextStatus || '').trim();
    return this.db.transaction((tx) => {
      const ride = tx.queryOne('SELECT * FROM cab_rides WHERE id = ? OR ride_reference = ?', [rideId, rideId]);
      if (!ride) throw new Error('Cab ride not found');
      if (ride.assigned_driver_id !== vendorId) {
        throw new AccessControlError('Only the assigned driver can update this ride status');
      }

      const allowed = VALID_DRIVER_TRANSITIONS[ride.status] || [];
      if (!allowed.includes(target)) {
        throw new Error(`Invalid ride transition from "${ride.status}" to "${target}"`);
      }

      let timeline = [];
      try { timeline = JSON.parse(ride.timeline_json || '[]'); } catch (_) {}
      timeline.push({
        event: target,
        actorRole: 'driver',
        actorId: vendorId,
        note: `Driver updated status to ${target.replace(/_/g, ' ')}`,
        timestamp: new Date().toISOString()
      });

      const sets = ['status = ?', 'timeline_json = ?', "updated_at = datetime('now')"];
      const params = [target, JSON.stringify(timeline)];
      if (target === 'in_progress' && !ride.started_at) {
        sets.push("started_at = datetime('now')");
      }
      if (target === 'completed') {
        sets.push("completed_at = datetime('now')");
      }
      params.push(ride.id);

      tx.execute(`UPDATE cab_rides SET ${sets.join(', ')} WHERE id = ?`, params);

      tx.logAudit({
        actorId: vendorId,
        actorRole: 'vendor',
        action: `cab.ride_${target}`,
        entityType: 'cab_ride',
        entityId: ride.id,
        beforeState: { status: ride.status },
        afterState: { status: target }
      });

      const updated = tx.queryOne('SELECT * FROM cab_rides WHERE id = ?', [ride.id]);
      return this.formatRide(updated, { revealCustomerPii: true });
    });
  }

  driverCancelRide({ rideId, vendorId, reason, actorContext }) {
    if (actorContext && !actorContext.canManageProperty({ vendor_id: vendorId })) {
      throw new AccessControlError('Not authorized to cancel this ride');
    }
    const cleanReason = String(reason || '').trim();
    if (cleanReason.length < 3) {
      throw new Error('Cancellation reason (minimum 3 characters) is required');
    }

    const globalLimit = this.getDriverCancellationLimit();

    return this.db.transaction((tx) => {
      const ride = tx.queryOne('SELECT * FROM cab_rides WHERE id = ? OR ride_reference = ?', [rideId, rideId]);
      if (!ride) throw new Error('Cab ride not found');
      if (ride.assigned_driver_id !== vendorId) {
        throw new AccessControlError('Only the assigned driver can cancel this ride');
      }
      if (!CANCELLABLE_BY_DRIVER.has(ride.status)) {
        throw new Error(`Ride cannot be cancelled from current status "${ride.status}"`);
      }

      this.refreshDriverCancellationWindow(vendorId, tx);
      const driver = tx.queryOne('SELECT * FROM vendor_accounts WHERE id = ?', [vendorId]);
      if (!driver) throw new Error('Driver account not found');

      const limit = driver.driver_cancel_limit !== null && driver.driver_cancel_limit !== undefined
        ? Math.max(1, Number(driver.driver_cancel_limit))
        : globalLimit;
      const currentCount = Math.max(0, Number(driver.driver_cancel_count || 0));

      if (driver.driver_cancel_blocked || currentCount >= limit) {
        throw new CancellationLimitError(
          `Cancellation limit reached (${currentCount}/${limit}). Cancellation is disabled pending administrator review.`,
          currentCount,
          limit
        );
      }

      const newCount = currentCount + 1;
      const nowBlocked = newCount >= limit ? 1 : 0;

      tx.execute(`
        UPDATE vendor_accounts
        SET driver_cancel_count = ?,
            driver_cancel_blocked = ?,
            updated_at = datetime('now')
        WHERE id = ?
      `, [newCount, nowBlocked, vendorId]);

      tx.execute(`
        INSERT INTO cab_driver_cancellations (id, ride_id, ride_reference, driver_id, reason, cancelled_at, is_active_strike)
        VALUES (?, ?, ?, ?, ?, datetime('now'), 1)
      `, [tx.uuid(), ride.id, ride.ride_reference, vendorId, cleanReason]);

      let timeline = [];
      try { timeline = JSON.parse(ride.timeline_json || '[]'); } catch (_) {}
      timeline.push({
        event: 'cancelled_by_driver',
        actorRole: 'driver',
        actorId: vendorId,
        note: `Driver cancelled (${newCount}/${limit}): ${cleanReason}`,
        timestamp: new Date().toISOString()
      });

      tx.execute(`
        UPDATE cab_rides
        SET status = 'cancelled_by_driver',
            cancel_reason = ?,
            cancelled_by_role = 'driver',
            cancelled_at = datetime('now'),
            timeline_json = ?,
            updated_at = datetime('now')
        WHERE id = ?
      `, [cleanReason, JSON.stringify(timeline), ride.id]);

      // Notify Admin Console
      try {
        tx.execute(`
          INSERT INTO notifications (id, entity_type, entity_id, recipient_type, recipient_id, channel, template_key, payload_snapshot, status, sent_at)
          VALUES (?, 'cab_driver', ?, 'admin', 'admin_user_001', 'in_app', ?, ?, 'sent', datetime('now'))
        `, [
          tx.uuid(),
          vendorId,
          nowBlocked ? 'driver_cancel_limit_reached' : 'driver_cancel_strike',
          JSON.stringify({
            driverId: vendorId,
            driverName: driver.business_name,
            rideReference: ride.ride_reference,
            cancelCount: newCount,
            limit,
            blocked: Boolean(nowBlocked),
            reason: cleanReason
          })
        ]);
      } catch (_) {}

      tx.logAudit({
        actorId: vendorId,
        actorRole: 'vendor',
        action: nowBlocked ? 'cab.driver_cancel_limit_reached' : 'cab.driver_cancelled_ride',
        entityType: 'cab_ride',
        entityId: ride.id,
        afterState: { cancelCount: newCount, limit, nowBlocked, reason: cleanReason }
      });

      const updated = tx.queryOne('SELECT * FROM cab_rides WHERE id = ?', [ride.id]);
      return {
        ride: this.formatRide(updated, { revealCustomerPii: true }),
        driverProfile: this.getDriverProfile(vendorId)
      };
    });
  }

  customerCancelRide({ rideId, user, reason = 'Cancelled by customer' }) {
    const cleanReason = String(reason || 'Cancelled by customer').trim() || 'Cancelled by customer';
    return this.db.transaction((tx) => {
      const ride = tx.queryOne('SELECT * FROM cab_rides WHERE id = ? OR ride_reference = ?', [rideId, rideId]);
      if (!ride) throw new Error('Cab ride not found');
      this.assertCustomerAccess(ride, user);
      if (!CANCELLABLE_BY_CUSTOMER.has(ride.status)) {
        throw new Error(`Ride cannot be cancelled once in status "${ride.status}"`);
      }

      let timeline = [];
      try { timeline = JSON.parse(ride.timeline_json || '[]'); } catch (_) {}
      timeline.push({
        event: 'cancelled_by_customer',
        actorRole: 'customer',
        actorId: user.id,
        note: `Customer cancelled: ${cleanReason}`,
        timestamp: new Date().toISOString()
      });

      tx.execute(`
        UPDATE cab_rides
        SET status = 'cancelled_by_customer',
            cancel_reason = ?,
            cancelled_by_role = 'customer',
            cancelled_at = datetime('now'),
            timeline_json = ?,
            updated_at = datetime('now')
        WHERE id = ?
      `, [cleanReason, JSON.stringify(timeline), ride.id]);

      // IMPORTANT: Never increment driver_cancel_count on customer cancellations!
      tx.logAudit({
        actorId: user.id,
        actorRole: 'customer',
        action: 'cab.customer_cancelled_ride',
        entityType: 'cab_ride',
        entityId: ride.id,
        afterState: { reason: cleanReason, driverCountUnchanged: true }
      });

      const updated = tx.queryOne('SELECT * FROM cab_rides WHERE id = ?', [ride.id]);
      return this.formatRide(updated, { revealCustomerPii: true });
    });
  }

  // ==================== ADMIN CAB & DRIVER OVERSIGHT ====================
  assertAdmin(actorContext) {
    if (!actorContext || !actorContext.isAdmin()) {
      throw new AccessControlError('Access denied: Administrator privileges required');
    }
  }

  getAllCabRides(actorContext) {
    this.assertAdmin(actorContext);
    const rows = this.db.query('SELECT * FROM cab_rides ORDER BY created_at DESC LIMIT 200');
    return rows.map(r => this.formatRide(r, { revealCustomerPii: true }));
  }

  getScheduledCabBookingsForAdmin(actorContext) {
    this.assertAdmin(actorContext);
    const rows = this.db.query(`
      SELECT * FROM cab_rides
      WHERE COALESCE(is_scheduled, 0) = 1
         OR (pickup_date IS NOT NULL AND TRIM(pickup_date) <> '')
         OR (scheduled_at IS NOT NULL AND TRIM(scheduled_at) <> '')
      ORDER BY COALESCE(pickup_date, substr(scheduled_at, 1, 10), substr(created_at, 1, 10)) ASC,
               COALESCE(pickup_time, substr(scheduled_at, 12, 5), '00:00') ASC,
               created_at DESC
      LIMIT 200
    `);
    return rows.map(r => this.formatRide(r, { revealCustomerPii: true }));
  }

  adminAssignDriver({ rideId, driverId, actorContext }) {
    this.assertAdmin(actorContext);
    return this.db.transaction((tx) => {
      const ride = tx.queryOne('SELECT * FROM cab_rides WHERE id = ? OR ride_reference = ?', [rideId, rideId]);
      if (!ride) throw new Error('Cab ride not found');
      const driver = tx.queryOne('SELECT * FROM vendor_accounts WHERE id = ?', [driverId]);
      if (!driver) throw new Error('Target driver/operator not found');

      let timeline = [];
      try { timeline = JSON.parse(ride.timeline_json || '[]'); } catch (_) {}
      timeline.push({
        event: 'admin_assigned_driver',
        actorRole: 'admin',
        actorId: actorContext.user?.id,
        note: `Admin assigned ${driver.business_name} (${driver.contact_person})`,
        timestamp: new Date().toISOString()
      });

      const nextStatus = ride.status === 'requested' ? 'accepted' : ride.status;
      const vehicleInfo = [driver.vehicle_type || 'Cab Fleet', driver.vehicle_number].filter(Boolean).join(' · ');

      tx.execute(`
        UPDATE cab_rides
        SET assigned_driver_id = ?,
            driver_name = ?,
            driver_phone = ?,
            vehicle_info = ?,
            status = ?,
            accepted_at = COALESCE(accepted_at, datetime('now')),
            timeline_json = ?,
            updated_at = datetime('now')
        WHERE id = ?
      `, [
        driver.id,
        driver.contact_person || driver.business_name,
        driver.contact_phone,
        vehicleInfo,
        nextStatus,
        JSON.stringify(timeline),
        ride.id
      ]);

      tx.logAudit({
        actorId: actorContext.user?.id,
        actorRole: 'admin',
        action: 'cab.admin_assign_driver',
        entityType: 'cab_ride',
        entityId: ride.id,
        beforeState: { assignedDriverId: ride.assigned_driver_id, status: ride.status },
        afterState: { assignedDriverId: driver.id, driverName: driver.business_name, status: nextStatus }
      });

      return this.formatRide(tx.queryOne('SELECT * FROM cab_rides WHERE id = ?', [ride.id]), { revealCustomerPii: true });
    });
  }

  adminCancelRide({ rideId, reason, actorContext }) {
    this.assertAdmin(actorContext);
    const cleanReason = String(reason || '').trim();
    if (cleanReason.length < 3) throw new Error('Admin cancellation reason is required');

    return this.db.transaction((tx) => {
      const ride = tx.queryOne('SELECT * FROM cab_rides WHERE id = ? OR ride_reference = ?', [rideId, rideId]);
      if (!ride) throw new Error('Cab ride not found');

      let timeline = [];
      try { timeline = JSON.parse(ride.timeline_json || '[]'); } catch (_) {}
      timeline.push({
        event: 'cancelled_by_admin',
        actorRole: 'admin',
        actorId: actorContext.user?.id,
        note: `Admin cancelled ride: ${cleanReason}`,
        timestamp: new Date().toISOString()
      });

      tx.execute(`
        UPDATE cab_rides
        SET status = 'cancelled_by_admin',
            cancel_reason = ?,
            cancelled_by_role = 'admin',
            cancelled_at = datetime('now'),
            timeline_json = ?,
            updated_at = datetime('now')
        WHERE id = ?
      `, [cleanReason, JSON.stringify(timeline), ride.id]);

      tx.logAudit({
        actorId: actorContext.user?.id,
        actorRole: 'admin',
        action: 'cab.admin_cancel_ride',
        entityType: 'cab_ride',
        entityId: ride.id,
        beforeState: { status: ride.status },
        afterState: { status: 'cancelled_by_admin', reason: cleanReason }
      });

      return this.formatRide(tx.queryOne('SELECT * FROM cab_rides WHERE id = ?', [ride.id]), { revealCustomerPii: true });
    });
  }

  adminReviewDispute({ rideId, disputeStatus, disputeNotes, actorContext }) {
    this.assertAdmin(actorContext);
    const allowed = ['none', 'under_review', 'resolved', 'escalated'];
    const cleanStatus = allowed.includes(disputeStatus) ? disputeStatus : 'under_review';
    const ride = this.db.queryOne('SELECT * FROM cab_rides WHERE id = ? OR ride_reference = ?', [rideId, rideId]);
    if (!ride) throw new Error('Cab ride not found');

    let timeline = [];
    try { timeline = JSON.parse(ride.timeline_json || '[]'); } catch (_) {}
    timeline.push({
      event: `dispute_${cleanStatus}`,
      actorRole: 'admin',
      actorId: actorContext.user?.id,
      note: `Admin dispute review (${cleanStatus}): ${disputeNotes || ''}`,
      timestamp: new Date().toISOString()
    });

    this.db.execute(`
      UPDATE cab_rides
      SET dispute_status = ?,
          dispute_notes = ?,
          timeline_json = ?,
          updated_at = datetime('now')
      WHERE id = ?
    `, [cleanStatus, String(disputeNotes || '').trim(), JSON.stringify(timeline), ride.id]);

    this.db.logAudit({
      actorId: actorContext.user?.id,
      actorRole: 'admin',
      action: 'cab.admin_dispute_review',
      entityType: 'cab_ride',
      entityId: ride.id,
      afterState: { disputeStatus: cleanStatus, disputeNotes }
    });

    return this.formatRide(this.db.queryOne('SELECT * FROM cab_rides WHERE id = ?', [ride.id]), { revealCustomerPii: true });
  }

  getAllDriversWithStats(actorContext) {
    this.assertAdmin(actorContext);
    this.refreshDriverCancellationWindow();
    const globalLimit = this.getDriverCancellationLimit();
    const vendors = this.db.query(`
      SELECT * FROM vendor_accounts
      WHERE NOT (COALESCE(account_scope, 'all') = 'cab_only' AND LOWER(status) = 'suspended')
      ORDER BY CASE WHEN COALESCE(account_scope, 'all') = 'cab_only' THEN 0 ELSE 1 END, created_at DESC
    `);
    const strikes = this.db.query('SELECT * FROM cab_driver_cancellations ORDER BY cancelled_at DESC LIMIT 300');
    const rideStats = this.db.query(`
      SELECT assigned_driver_id,
             COUNT(*) as total_rides,
             SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) as completed_rides,
             SUM(CASE WHEN status IN ('accepted', 'navigating_to_pickup', 'arrived_at_pickup', 'in_progress', 'navigating_to_destination') THEN 1 ELSE 0 END) as active_rides,
             COALESCE(SUM(CASE WHEN status = 'completed' THEN estimated_fare_inr ELSE 0 END), 0) as completed_fare_inr
      FROM cab_rides
      WHERE assigned_driver_id IS NOT NULL
      GROUP BY assigned_driver_id
    `);

    const statMap = new Map(rideStats.map(s => [s.assigned_driver_id, s]));
    const strikeMap = new Map();
    for (const s of strikes) {
      if (!strikeMap.has(s.driver_id)) strikeMap.set(s.driver_id, []);
      strikeMap.get(s.driver_id).push(s);
    }

    return vendors.map(v => {
      const limit = v.driver_cancel_limit !== null && v.driver_cancel_limit !== undefined
        ? Math.max(1, Number(v.driver_cancel_limit))
        : globalLimit;
      const count = Math.max(0, Number(v.driver_cancel_count || 0));
      const st = statMap.get(v.id) || {};
      return {
        id: v.id,
        businessName: v.business_name,
        contactPerson: v.contact_person,
        contactPhone: v.contact_phone,
        contactEmail: v.contact_email,
        status: v.status,
        verificationStatus: v.verification_status,
        accountScope: v.account_scope || 'all',
        licenseNumber: v.license_number || '',
        city: v.city || 'India',
        isDriverOnline: v.is_driver_online === null || v.is_driver_online === undefined ? true : Boolean(v.is_driver_online),
        vehicleType: v.vehicle_type || 'AC Sedan',
        vehicleNumber: v.vehicle_number || '',
        cancelCount: count,
        cancelLimit: limit,
        remainingCancellations: Math.max(0, limit - count),
        isCancelBlocked: Boolean(v.driver_cancel_blocked || count >= limit),
        totalRides: st.total_rides || 0,
        completedRides: st.completed_rides || 0,
        activeRides: st.active_rides || 0,
        completedFareINR: st.completed_fare_inr || 0,
        cancellationHistory: strikeMap.get(v.id) || []
      };
    });
  }

  addDriver({
    driverName,
    name,
    phone,
    email = null,
    password = '',
    vehicleType = 'AC Sedan',
    vehicleNumber = '',
    licenseNumber = '',
    city = 'India',
    actorContext
  }) {
    this.assertAdmin(actorContext);
    const cleanName = String(driverName || name || '').trim();
    const cleanPhone = String(phone || '').trim();
    const digits = cleanPhone.replace(/\D/g, '').slice(-10);
    if (cleanName.length < 2) throw new Error('Driver full name is required');
    if (digits.length !== 10) throw new Error('Valid 10-digit driver phone number is required');

    const cleanEmail = (email && String(email).trim())
      ? String(email).trim().toLowerCase()
      : `captain.${digits}@cab.tripmozy.local`;
    const cleanVehType = String(vehicleType || 'AC Sedan').trim();
    const cleanVehNo = String(vehicleNumber || '').trim().toUpperCase();
    const cleanLicense = String(licenseNumber || '').trim().toUpperCase();
    const cleanCity = String(city || 'India').trim();
    const rawPass = String(password || '').trim() || digits.slice(-6);
    if (rawPass.length < 4) throw new Error('Driver login password must be at least 4 characters');
    const passHash = hashPasswordScrypt(rawPass);

    return this.db.transaction((tx) => {
      const existingPhoneUser = tx.queryOne(
        "SELECT * FROM user_profiles WHERE replace(replace(replace(replace(phone, ' ', ''), '-', ''), '+', ''), '(', '') LIKE ? LIMIT 1",
        [`%${digits}`]
      );
      const existingEmailUser = tx.queryOne(
        'SELECT * FROM user_profiles WHERE LOWER(email) = LOWER(?) LIMIT 1',
        [cleanEmail]
      );

      let userId = (existingPhoneUser || existingEmailUser)?.id || tx.uuid();
      if (existingPhoneUser || existingEmailUser) {
        tx.execute(`
          UPDATE user_profiles
          SET role = 'vendor',
              phone = ?,
              display_name = ?,
              password_hash = ?,
              city = ?,
              status = 'active',
              is_phone_verified = 1,
              updated_at = datetime('now')
          WHERE id = ?
        `, [cleanPhone, cleanName, passHash, cleanCity, userId]);
      } else {
        tx.execute(`
          INSERT INTO user_profiles (
            id, email, phone, role, display_name, password_hash, city, status, is_phone_verified, is_email_verified
          ) VALUES (?, ?, ?, 'vendor', ?, ?, ?, 'active', 1, 1)
        `, [userId, cleanEmail, cleanPhone, cleanName, passHash, cleanCity]);
      }

      const existingVendor = tx.queryOne('SELECT * FROM vendor_accounts WHERE user_id = ? LIMIT 1', [userId]);
      const vendorId = existingVendor ? existingVendor.id : tx.uuid();
      const bizName = `${cleanName} (${cleanVehType})`;

      if (existingVendor) {
        tx.execute(`
          UPDATE vendor_accounts
          SET business_name = ?,
              contact_person = ?,
              contact_phone = ?,
              contact_email = ?,
              vehicle_type = ?,
              vehicle_number = ?,
              license_number = ?,
              city = ?,
              account_scope = 'cab_only',
              is_driver_online = 1,
              verification_status = 'verified',
              status = 'active',
              updated_at = datetime('now')
          WHERE id = ?
        `, [bizName, cleanName, cleanPhone, cleanEmail, cleanVehType, cleanVehNo, cleanLicense, cleanCity, vendorId]);
      } else {
        tx.execute(`
          INSERT INTO vendor_accounts (
            id, user_id, business_name, contact_person, contact_phone, contact_email,
            verification_status, commission_rate_basis_points, is_driver_online,
            vehicle_type, vehicle_number, license_number, city, account_scope, status
          ) VALUES (?, ?, ?, ?, ?, ?, 'verified', 1500, 1, ?, ?, ?, ?, 'cab_only', 'active')
        `, [vendorId, userId, bizName, cleanName, cleanPhone, cleanEmail, cleanVehType, cleanVehNo, cleanLicense, cleanCity]);
      }

      tx.logAudit({
        actorId: actorContext.user?.id,
        actorRole: 'admin',
        action: 'cab.admin_add_driver',
        entityType: 'vendor_account',
        entityId: vendorId,
        afterState: { driverName: cleanName, phone: cleanPhone, vehicleType: cleanVehType, vehicleNumber: cleanVehNo }
      });

      return {
        id: vendorId,
        userId,
        driverName: cleanName,
        businessName: bizName,
        contactPerson: cleanName,
        contactPhone: cleanPhone,
        contactEmail: cleanEmail,
        vehicleType: cleanVehType,
        vehicleNumber: cleanVehNo,
        licenseNumber: cleanLicense,
        city: cleanCity,
        accountScope: 'cab_only',
        isDriverOnline: true,
        status: 'active',
        initialPasswordHint: rawPass
      };
    });
  }

  removeDriver({ driverId, actorContext }) {
    this.assertAdmin(actorContext);
    return this.db.transaction((tx) => {
      const driver = tx.queryOne('SELECT * FROM vendor_accounts WHERE id = ?', [driverId]);
      if (!driver) throw new Error('Driver account not found');

      try {
        tx.execute('UPDATE auth_sessions SET revoked = 1 WHERE user_id = ?', [driver.user_id]);
      } catch (_) {}

      const rideCountRow = tx.queryOne('SELECT COUNT(*) as c FROM cab_rides WHERE assigned_driver_id = ?', [driverId]);
      const hasRides = Number((rideCountRow && rideCountRow.c) || 0) > 0;

      if (!hasRides && (driver.account_scope || 'all') === 'cab_only') {
        tx.execute('DELETE FROM vendor_accounts WHERE id = ?', [driverId]);
        tx.execute("UPDATE user_profiles SET status = 'suspended', updated_at = datetime('now') WHERE id = ?", [driver.user_id]);
      } else {
        tx.execute(`
          UPDATE vendor_accounts
          SET status = 'suspended',
              is_driver_online = 0,
              verification_status = 'suspended',
              updated_at = datetime('now')
          WHERE id = ?
        `, [driverId]);
        if ((driver.account_scope || 'all') === 'cab_only') {
          tx.execute("UPDATE user_profiles SET status = 'suspended', updated_at = datetime('now') WHERE id = ?", [driver.user_id]);
        }
      }

      tx.logAudit({
        actorId: actorContext.user?.id,
        actorRole: 'admin',
        action: 'cab.admin_remove_driver',
        entityType: 'vendor_account',
        entityId: driverId,
        afterState: { driverName: driver.contact_person || driver.business_name, removed: true }
      });

      return { success: true, driverId, removed: true };
    });
  }

  resetDriverCancellationLimit({ driverId, note = 'Admin reviewed and reset cancellation limit', newLimit = null, actorContext }) {
    this.assertAdmin(actorContext);
    return this.db.transaction((tx) => {
      const driver = tx.queryOne('SELECT * FROM vendor_accounts WHERE id = ?', [driverId]);
      if (!driver) throw new Error('Driver/Operator account not found');

      const beforeCount = driver.driver_cancel_count || 0;
      const sets = ['driver_cancel_count = 0', 'driver_cancel_blocked = 0', "updated_at = datetime('now')"];
      const params = [];
      if (newLimit !== null && newLimit !== undefined && Number(newLimit) > 0) {
        sets.push('driver_cancel_limit = ?');
        params.push(Math.floor(Number(newLimit)));
      }
      params.push(driverId);

      tx.execute(`UPDATE vendor_accounts SET ${sets.join(', ')} WHERE id = ?`, params);

      tx.execute(`
        UPDATE cab_driver_cancellations
        SET is_active_strike = 0,
            reset_by_admin_id = ?,
            reset_note = ?,
            reset_at = datetime('now')
        WHERE driver_id = ? AND is_active_strike = 1
      `, [actorContext.user?.id || 'admin', String(note || 'Reset by Admin'), driverId]);

      tx.logAudit({
        actorId: actorContext.user?.id,
        actorRole: 'admin',
        action: 'cab.admin_reset_driver_cancellations',
        entityType: 'vendor_account',
        entityId: driverId,
        beforeState: { cancelCount: beforeCount, blocked: Boolean(driver.driver_cancel_blocked) },
        afterState: { cancelCount: 0, blocked: false, newLimit, note }
      });

      return this.getDriverProfile(driverId);
    });
  }
}

module.exports = {
  CabService,
  ConflictError,
  CancellationLimitError
};
