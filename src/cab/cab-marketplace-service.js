// ============================================================================
// TripMozy Cab Vendor Marketplace, Two-Way Bargaining, Advance Booking,
// 30% Deposit Verification, 24h Reconfirmation & PDF Receipt Engine
// ============================================================================

const crypto = require('node:crypto');
const { AccessControlError } = require('../auth/roles');

const MARKETPLACE_TERMINAL_STATES = new Set([
  'COMPLETED',
  'CANCELLED',
  'REFUNDED'
]);

const VALID_TRIP_TYPES = new Set(['one_way', 'round_trip', 'local', 'outstation']);

function safeJsonParse(raw, fallback) {
  try {
    return raw ? JSON.parse(raw) : fallback;
  } catch (_) {
    return fallback;
  }
}

function pdfEscape(str) {
  return String(str || '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function buildSimplePdfBuffer(lines, title = 'TripMozy Booking Confirmation Receipt') {
  const pageWidth = 595;
  const pageHeight = 842;
  const streamLines = [
    'BT',
    '/F2 16 Tf',
    '45 795 Td',
    `(${pdfEscape(title)}) Tj`,
    '/F1 9 Tf',
    '0 -16 Td',
    '(TripMozy Private Journeys & Cab Marketplace | Official Booking Receipt) Tj',
    'ET',
    '0.05 0.13 0.22 RG 1 w 45 770 m 550 770 l S',
    'BT',
    '/F1 10 Tf',
    '45 752 Td'
  ];

  let yOffset = 752;
  for (const item of lines) {
    if (yOffset < 55) break;
    const isHeading = typeof item === 'object' && item.heading;
    const text = typeof item === 'object' ? item.text : String(item || '');
    if (isHeading) {
      streamLines.push('/F2 11 Tf');
      streamLines.push('0 -16 Td');
      yOffset -= 16;
    } else {
      streamLines.push('/F1 9.5 Tf');
      streamLines.push('0 -13 Td');
      yOffset -= 13;
    }
    streamLines.push(`(${pdfEscape(text)}) Tj`);
  }
  streamLines.push('ET');

  const contentStream = streamLines.join('\n');
  const objects = [];
  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  objects.push('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');
  objects.push(
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] ` +
    '/Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj\n'
  );
  objects.push('4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n');
  objects.push('5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n');
  objects.push(
    `6 0 obj\n<< /Length ${Buffer.byteLength(contentStream, 'utf8')} >>\nstream\n${contentStream}\nendstream\nendobj\n`
  );

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }
  const xrefOffset = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf8');
}

class CabMarketplaceService {
  constructor(db, cabService, notifService = null, paymentAdapter = null) {
    this.db = db;
    this.cabService = cabService;
    this.notifService = notifService;
    this.paymentAdapter = paymentAdapter;
  }

  getSetting(key, fallback) {
    try {
      const row = this.db.queryOne('SELECT value FROM system_settings WHERE key = ?', [key]);
      if (!row || row.value === null || row.value === undefined) return fallback;
      const parsed = JSON.parse(row.value);
      return parsed;
    } catch (_) {
      return fallback;
    }
  }

  getMarketplaceConfig() {
    return {
      ratePerKmINR: this.cabService.getRatePerKmINR(),
      depositPercent: Number(this.getSetting('cab_deposit_percent', 20)) || 20,
      serviceFeePercent: Math.max(0, Number(this.getSetting('cab_service_fee_percent', 0)) || 0),
      minLeadTimeMinutes: Math.max(0, Number(this.getSetting('cab_min_lead_time_minutes', 0)) || 0),
      negotiationExpiryMinutes: Math.max(5, Number(this.getSetting('cab_negotiation_expiry_minutes', 5)) || 5),
      cancellationPolicy: String(this.getSetting(
        'cab_cancellation_policy',
        'Free cancellation before pickup; 30% booking deposit is refundable on approved cancellations prior to 24 hours before pickup.'
      ))
    };
  }

  _assertVendorActor(vendorId, actorContext) {
    if (!actorContext) throw new AccessControlError('Vendor authentication required');
    if (actorContext.role === 'admin') return;
    if (actorContext.role !== 'vendor' || actorContext.vendorId !== vendorId) {
      throw new AccessControlError('You do not have permission to access this vendor account');
    }
  }

  _hasScheduleConflict(tx, vendorId, scheduledAtIso, excludeRideId = null) {
    if (!scheduledAtIso) return false;
    const targetMs = new Date(scheduledAtIso).getTime();
    if (isNaN(targetMs)) return false;

    const existing = tx.query(`
      SELECT id, ride_reference, scheduled_at
      FROM cab_rides
      WHERE assigned_driver_id = ?
        AND id != ?
        AND scheduled_at IS NOT NULL
        AND payment_status = 'paid'
        AND marketplace_status IN ('CONFIRMED','DRIVER_ASSIGNED','RECONFIRMATION_PENDING','RECONFIRMED','DRIVER_EN_ROUTE','ARRIVED','TRIP_STARTED')
    `, [vendorId, excludeRideId || '']);

    const conflictWindowMs = 90 * 60 * 1000;
    return existing.some(r => {
      const ms = new Date(r.scheduled_at).getTime();
      return !isNaN(ms) && Math.abs(ms - targetMs) < conflictWindowMs;
    });
  }

  _resolveSchedule(pickupDate, pickupTime) {
    const cleanDate = String(pickupDate || '').trim();
    const cleanTime = String(pickupTime || '').trim();
    if (!cleanDate && !cleanTime) {
      return { isScheduled: false, pickupDate: null, pickupTime: null, scheduledAt: null };
    }
    if (!cleanDate || !cleanTime) {
      throw new Error('Both pickup date and pickup time are required for scheduled cab bookings');
    }
    const isoCandidate = `${cleanDate}T${cleanTime}:00`;
    const parsed = new Date(isoCandidate);
    if (isNaN(parsed.getTime())) {
      throw new Error('Invalid pickup date or time');
    }
    const nowMs = Date.now();
    const cfg = this.getMarketplaceConfig();
    const minAllowedMs = nowMs + cfg.minLeadTimeMinutes * 60 * 1000 - 5 * 60 * 1000;
    if (parsed.getTime() < minAllowedMs) {
      throw new Error(
        cfg.minLeadTimeMinutes > 0
          ? `Pickup time must be at least ${cfg.minLeadTimeMinutes} minutes from now and not in the past`
          : 'Pickup date and time cannot be in the past'
      );
    }
    return {
      isScheduled: true,
      pickupDate: cleanDate,
      pickupTime: cleanTime,
      scheduledAt: parsed.toISOString()
    };
  }

  _notify(recipientDestination, channel, templateName, eventType, payload) {
    if (!this.notifService || !recipientDestination) return;
    try {
      this.notifService.enqueue({
        recipientDestination,
        channel,
        templateName,
        eventType,
        payload
      });
    } catch (_) {}
  }

  async createMarketplaceRequest({
    customerId = null,
    customerName,
    customerPhone,
    alternatePhone = null,
    customerEmail = null,
    pickupAddress,
    pickupLat,
    pickupLng,
    destinationAddress,
    destinationLat,
    destinationLng,
    pickupDate = null,
    pickupTime = null,
    returnJourney = false,
    returnDate = null,
    returnTime = null,
    passengerCount = 2,
    luggageInfo = null,
    vehicleType = 'Standard Cab',
    tripType = 'one_way',
    additionalRequirements = null,
    preferredPriceINR = null,
    advancePayment = null
  }) {
    const cleanName = String(customerName || '').trim();
    const cleanPhone = String(customerPhone || '').trim();
    const cleanAltPhone = alternatePhone ? String(alternatePhone).trim() : null;
    const cleanPickup = String(pickupAddress || '').trim();
    const cleanDest = String(destinationAddress || '').trim();
    const cleanTripType = VALID_TRIP_TYPES.has(String(tripType || '').toLowerCase())
      ? String(tripType).toLowerCase()
      : 'one_way';
    const cleanPax = Math.max(1, Math.min(20, Number(passengerCount) || 2));

    if (cleanName.length < 2) throw new Error('Traveler full name is required');
    if (cleanPhone.replace(/\D/g, '').length < 10) throw new Error('Valid 10-digit registered mobile number is required');
    if (cleanPickup.length < 2) throw new Error('Pickup address is required');
    if (cleanDest.length < 2) throw new Error('Destination address is required');

    const schedule = this._resolveSchedule(pickupDate, pickupTime);
    if (returnJourney && returnDate) {
      const retDateObj = new Date(`${returnDate}T${returnTime || '12:00'}:00`);
      if (isNaN(retDateObj.getTime())) throw new Error('Invalid return date');
      if (schedule.scheduledAt && retDateObj.getTime() < new Date(schedule.scheduledAt).getTime()) {
        throw new Error('Return date/time cannot be earlier than pickup date/time');
      }
    }

    const route = await this.cabService.calculateRoadRoute({
      pickupLat,
      pickupLng,
      destinationLat,
      destinationLng,
      vehicleType,
      pickupAddress: cleanPickup,
      destinationAddress: cleanDest
    });

    const serverEstimatedFare = Math.max(120, Math.round(route.estimatedFareINR));
    const parsedPreferred = preferredPriceINR !== null && preferredPriceINR !== undefined && preferredPriceINR !== ''
      ? Math.max(100, Math.round(Number(preferredPriceINR)))
      : serverEstimatedFare;

    const cfg = this.getMarketplaceConfig();
    const expiryMinutes = schedule.isScheduled ? Math.max(cfg.negotiationExpiryMinutes, 1440) : cfg.negotiationExpiryMinutes;
    const expiresAtIso = new Date(Date.now() + expiryMinutes * 60 * 1000).toISOString();

    const result = this.db.transaction((tx) => {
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
      }

      const id = tx.uuid();
      const rideReference = `TM-CAB-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const nowIso = new Date().toISOString();
      const timeline = [
        {
          event: 'REQUESTED',
          actorRole: 'customer',
          actorId: resolvedCustomerId,
          note: `Cab marketplace request created (${route.distanceKm} km · Est ₹${serverEstimatedFare} · Preferred ₹${parsedPreferred})`,
          timestamp: nowIso
        }
      ];

      const hasUpfrontAdvance = Boolean(advancePayment && advancePayment.paid);
      const advAmt = hasUpfrontAdvance ? Math.max(0, Number(advancePayment.amountINR || Math.round((parsedPreferred || serverEstimatedFare) * cfg.depositPercent / 100))) : 0;
      const advBal = hasUpfrontAdvance ? Math.max(0, (parsedPreferred || serverEstimatedFare) - advAmt) : 0;

      tx.execute(`
        INSERT INTO cab_rides (
          id, ride_reference, customer_id, customer_name, customer_phone, alternate_phone, customer_email,
          pickup_address, pickup_lat, pickup_lng,
          destination_address, destination_lat, destination_lng,
          distance_km, duration_minutes, rate_per_km_inr, estimated_fare_inr,
          vehicle_type, route_geojson, status, marketplace_status, timeline_json,
          pickup_date, pickup_time, scheduled_at, is_scheduled,
          return_journey, return_date, return_time,
          passenger_count, luggage_info, trip_type, additional_requirements,
          preferred_price_inr, agreed_fare_inr, deposit_amount_inr, remaining_balance_inr,
          payment_status, payment_transaction_id, requested_at, expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'requested', 'REQUESTED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), ?)
      `, [
        id, rideReference, resolvedCustomerId, cleanName, cleanPhone, cleanAltPhone, customerEmail || null,
        cleanPickup, Number(pickupLat), Number(pickupLng),
        cleanDest, Number(destinationLat), Number(destinationLng),
        route.distanceKm, route.durationMinutes, route.ratePerKmINR, serverEstimatedFare,
        vehicleType || 'Standard Cab', JSON.stringify(route.routeGeojson || null), JSON.stringify(timeline),
        schedule.pickupDate, schedule.pickupTime, schedule.scheduledAt, schedule.isScheduled ? 1 : 0,
        returnJourney ? 1 : 0, returnDate || null, returnTime || null,
        cleanPax, luggageInfo ? String(luggageInfo).trim().slice(0, 200) : null,
        cleanTripType, additionalRequirements ? String(additionalRequirements).trim().slice(0, 600) : null,
        parsedPreferred,
        hasUpfrontAdvance ? (parsedPreferred || serverEstimatedFare) : null,
        advAmt, advBal,
        hasUpfrontAdvance ? 'paid' : 'unpaid',
        hasUpfrontAdvance ? String(advancePayment.paymentId || 'paid_upfront') : null,
        expiresAtIso
      ]);

      // Eligible available cab vendors
      const vendors = tx.query(`
        SELECT id, business_name, contact_person, contact_phone, contact_email,
               vehicle_type, seating_capacity, service_locations_json, is_driver_online
        FROM vendor_accounts
        WHERE status = 'active'
          AND driver_cancel_blocked = 0
          AND (account_scope = 'cab_only' OR account_scope = 'all')
          AND COALESCE(seating_capacity, 4) >= ?
      `, [cleanPax]);

      const pickupLower = cleanPickup.toLowerCase();
      const reqVehLower = String(vehicleType || '').toLowerCase();
      const matchedVendors = vendors.filter(v => {
        if (!v.is_driver_online && !schedule.isScheduled) return false;
        const locs = safeJsonParse(v.service_locations_json, []);
        if (Array.isArray(locs) && locs.length > 0) {
          const hit = locs.some(loc => pickupLower.includes(String(loc).toLowerCase()));
          if (!hit) return false;
        }
        if (reqVehLower && reqVehLower !== 'any' && reqVehLower !== 'standard cab') {
          const vVeh = String(v.vehicle_type || '').toLowerCase();
          if (vVeh && !vVeh.includes(reqVehLower) && !reqVehLower.includes(vVeh)) {
            // Still allow if vendor vehicle is SUV/Sedan for standard requests, otherwise filter
            if (!vVeh.includes('sedan') && !vVeh.includes('suv')) return false;
          }
        }
        return true;
      });

      const createdRow = tx.queryOne('SELECT * FROM cab_rides WHERE id = ?', [id]);
      tx.logAudit({
        actorId: resolvedCustomerId,
        actorRole: 'customer',
        action: 'cab.marketplace_requested',
        entityType: 'cab_ride',
        entityId: id,
        afterState: { rideReference, estimatedFareINR: serverEstimatedFare, preferredPriceINR: parsedPreferred, scheduledAt: schedule.scheduledAt, distributedTo: matchedVendors.length }
      });

      return {
        ride: this.cabService.formatRide(createdRow, { revealCustomerPii: true }),
        matchedVendors
      };
    });

    for (const v of result.matchedVendors) {
      const notifPayload = {
        rideReference: result.ride.rideReference,
        pickupAddress: result.ride.pickupAddress,
        destinationAddress: result.ride.destinationAddress,
        pickupDate: result.ride.pickupDate || 'Immediate',
        pickupTime: result.ride.pickupTime || 'Now',
        distanceKm: result.ride.distanceKm,
        passengerCount: result.ride.passengerCount,
        vehicleType: result.ride.vehicleType,
        preferredPriceINR: result.ride.preferredPriceINR,
        expiresAt: result.ride.expiresAt
      };
      if (v.contact_email) {
        this._notify(v.contact_email, 'email', 'cab_marketplace_request', 'cab.marketplace_request', notifPayload);
      }
    }

    return {
      ride: result.ride,
      distributedCount: result.matchedVendors.length
    };
  }

  getOffersForRide(rideId, { revealVendorPhone = false } = {}) {
    const offers = this.db.query(`
      SELECT o.*, v.business_name, v.contact_person, v.contact_phone, v.contact_email,
             v.vehicle_type, v.vehicle_number, v.seating_capacity, v.verification_status,
             v.vehicle_verified, v.driver_rating, v.driver_rating_count, v.city
      FROM cab_ride_offers o
      JOIN vendor_accounts v ON o.vendor_id = v.id
      WHERE o.ride_id = ?
      ORDER BY CASE o.status WHEN 'accepted' THEN 0 WHEN 'pending' THEN 1 WHEN 'countered' THEN 2 ELSE 3 END,
               o.offered_price_inr ASC, o.updated_at DESC
    `, [rideId]);

    return offers.map(o => {
      const history = this.db.query(`
        SELECT id, actor_role, action_type, amount_inr, note, created_at
        FROM cab_negotiation_messages
        WHERE offer_id = ?
        ORDER BY created_at ASC
      `, [o.id]);

      return {
        id: o.id,
        rideId: o.ride_id,
        vendorId: o.vendor_id,
        vendorName: o.business_name || o.contact_person || 'TripMozy Cab Partner',
        contactPerson: o.contact_person,
        vendorPhone: revealVendorPhone ? o.contact_phone : null,
        vehicleType: o.vehicle_type || 'AC Sedan',
        vehicleNumber: o.vehicle_number || '',
        seatingCapacity: o.seating_capacity || 4,
        verificationStatus: o.verification_status || 'pending',
        vehicleVerified: Boolean(o.vehicle_verified),
        rating: o.driver_rating !== null && o.driver_rating !== undefined ? Number(o.driver_rating) : 4.8,
        ratingCount: Number(o.driver_rating_count || 0),
        city: o.city || 'India',
        offeredPriceINR: Number(o.offered_price_inr),
        lastActor: o.last_actor,
        etaMinutes: o.eta_minutes !== null && o.eta_minutes !== undefined ? Number(o.eta_minutes) : null,
        availabilityNote: o.availability_note || null,
        vehicleSummary: o.vehicle_summary || `${o.vehicle_type || 'AC Sedan'}${o.vehicle_number ? ' · ' + o.vehicle_number : ''}`,
        status: o.status,
        expiresAt: o.expires_at,
        agreedAt: o.agreed_at,
        createdAt: o.created_at,
        updatedAt: o.updated_at,
        history
      };
    });
  }

  getRideWithOffersForCustomer(rideId, user) {
    const ride = this.cabService.getRideForCustomer(rideId, user);
    if (!ride) return null;
    const revealVendorPhone = ride.paymentStatus === 'paid' || ['CONFIRMED', 'DRIVER_ASSIGNED', 'RECONFIRMATION_PENDING', 'RECONFIRMED', 'DRIVER_EN_ROUTE', 'ARRIVED', 'TRIP_STARTED', 'COMPLETED'].includes(ride.marketplaceStatus);
    const offers = this.getOffersForRide(ride.id, { revealVendorPhone });
    return {
      ride,
      offers,
      config: this.getMarketplaceConfig()
    };
  }

  vendorRespondToRequest({ rideId, vendorId, action, counterPriceINR = null, etaMinutes = null, note = '', actorContext }) {
    this._assertVendorActor(vendorId, actorContext);
    const cleanAction = String(action || '').trim().toLowerCase();
    if (!['accept_price', 'counteroffer', 'decline'].includes(cleanAction)) {
      throw new Error('Invalid vendor action. Must be accept_price, counteroffer, or decline');
    }

    return this.db.transaction((tx) => {
      const vendor = tx.queryOne('SELECT * FROM vendor_accounts WHERE id = ?', [vendorId]);
      if (!vendor) throw new Error('Vendor account not found');
      if (vendor.status !== 'active') throw new AccessControlError('Your vendor account is suspended or inactive');
      if (vendor.driver_cancel_blocked) throw new AccessControlError('Your account is paused for cancellation limit review');

      const ride = tx.queryOne('SELECT * FROM cab_rides WHERE id = ? OR ride_reference = ?', [rideId, rideId]);
      if (!ride) throw new Error('Cab request not found');
      if (MARKETPLACE_TERMINAL_STATES.has(ride.marketplace_status) || ride.payment_status === 'paid' || ride.marketplace_status === 'PRICE_AGREED') {
        throw new Error('This ride is no longer open for new offers');
      }

      if (cleanAction !== 'decline' && ride.scheduled_at && this._hasScheduleConflict(tx, vendorId, ride.scheduled_at, ride.id)) {
        throw new Error('You already have an overlapping confirmed booking around this pickup time');
      }

      if (cleanAction === 'decline') {
        const existingOffer = tx.queryOne('SELECT * FROM cab_ride_offers WHERE ride_id = ? AND vendor_id = ?', [ride.id, vendorId]);
        if (existingOffer) {
          tx.execute("UPDATE cab_ride_offers SET status = 'declined', updated_at = datetime('now') WHERE id = ?", [existingOffer.id]);
        } else {
          const rejected = safeJsonParse(ride.rejected_driver_ids_json, []);
          if (!rejected.includes(vendorId)) rejected.push(vendorId);
          tx.execute("UPDATE cab_rides SET rejected_driver_ids_json = ?, updated_at = datetime('now') WHERE id = ?", [JSON.stringify(rejected), ride.id]);
        }
        return { declined: true, rideId: ride.id };
      }

      const targetPrice = cleanAction === 'accept_price'
        ? Math.max(100, Number(ride.preferred_price_inr || ride.estimated_fare_inr))
        : Math.max(100, Math.round(Number(counterPriceINR || 0)));
      if (!targetPrice || isNaN(targetPrice)) {
        throw new Error('Please enter a valid fare amount in INR');
      }

      const cfg = this.getMarketplaceConfig();
      const offerExpiresAt = new Date(Date.now() + cfg.negotiationExpiryMinutes * 60 * 1000).toISOString();
      const vehicleSummary = `${vendor.vehicle_type || 'AC Sedan'}${vendor.vehicle_number ? ' · ' + vendor.vehicle_number : ''}`;

      let offer = tx.queryOne('SELECT * FROM cab_ride_offers WHERE ride_id = ? AND vendor_id = ?', [ride.id, vendorId]);
      let offerId;
      if (!offer) {
        offerId = tx.uuid();
        tx.execute(`
          INSERT INTO cab_ride_offers (
            id, ride_id, vendor_id, offered_price_inr, last_actor, eta_minutes,
            availability_note, vehicle_summary, status, expires_at
          ) VALUES (?, ?, ?, ?, 'vendor', ?, ?, ?, 'pending', ?)
        `, [offerId, ride.id, vendorId, targetPrice, etaMinutes ? Number(etaMinutes) : null, note ? String(note).trim().slice(0, 200) : null, vehicleSummary, offerExpiresAt]);
      } else {
        offerId = offer.id;
        tx.execute(`
          UPDATE cab_ride_offers
          SET offered_price_inr = ?, last_actor = 'vendor', eta_minutes = COALESCE(?, eta_minutes),
              availability_note = COALESCE(?, availability_note), status = 'pending',
              expires_at = ?, updated_at = datetime('now')
          WHERE id = ?
        `, [targetPrice, etaMinutes ? Number(etaMinutes) : null, note ? String(note).trim().slice(0, 200) : null, offerExpiresAt, offerId]);
      }

      tx.execute(`
        INSERT INTO cab_negotiation_messages (id, ride_id, offer_id, vendor_id, actor_role, actor_id, action_type, amount_inr, note)
        VALUES (?, ?, ?, ?, 'vendor', ?, ?, ?, ?)
      `, [tx.uuid(), ride.id, offerId, vendorId, vendorId, cleanAction === 'accept_price' ? 'accept_price' : 'counteroffer', targetPrice, note ? String(note).trim().slice(0, 250) : null]);

      if (cleanAction === 'accept_price') {
        const serviceFeeINR = Math.round(targetPrice * cfg.serviceFeePercent / 100);
        const totalAgreed = targetPrice + serviceFeeINR;
        const isSched = Boolean(ride.is_scheduled || ride.pickup_date || ride.scheduled_at);
        const alreadyPaidUpfront = ride.payment_status === 'paid' && Number(ride.deposit_amount_inr || 0) > 0;
        const depositAmountINR = alreadyPaidUpfront
          ? Number(ride.deposit_amount_inr)
          : (isSched ? Math.round(totalAgreed * cfg.depositPercent / 100) : 0);
        const remainingBalanceINR = Math.max(0, totalAgreed - depositAmountINR);
        const autoConfirmNow = !isSched || alreadyPaidUpfront;

        tx.execute("UPDATE cab_ride_offers SET status = 'accepted', agreed_at = datetime('now'), updated_at = datetime('now') WHERE id = ?", [offerId]);
        tx.execute("UPDATE cab_ride_offers SET status = 'rejected', updated_at = datetime('now') WHERE ride_id = ? AND id != ? AND status IN ('pending','countered')", [ride.id, offerId]);

        const timeline = safeJsonParse(ride.timeline_json, []);
        timeline.push({
          event: autoConfirmNow ? 'BOOKED' : 'PRICE_AGREED',
          actorRole: 'vendor',
          actorId: vendorId,
          note: alreadyPaidUpfront
            ? `${vendor.business_name} accepted advance booking (30% ₹${depositAmountINR} already paid). Driver assigned!`
            : (isSched
              ? `${vendor.business_name} accepted ₹${totalAgreed}. Awaiting ${cfg.depositPercent}% confirmation payment (₹${depositAmountINR}) from customer.`
              : `${vendor.business_name} accepted instant ride at ₹${totalAgreed}. Payment after reaching destination.`),
          timestamp: new Date().toISOString()
        });
        tx.execute(`
          UPDATE cab_rides
          SET agreed_fare_inr = ?, deposit_amount_inr = ?, remaining_balance_inr = ?,
              assigned_driver_id = ?, driver_name = ?, vehicle_info = ?,
              status = ?, marketplace_status = ?, payment_status = ?,
              timeline_json = ?, updated_at = datetime('now')
          WHERE id = ?
        `, [
          totalAgreed, depositAmountINR, remainingBalanceINR,
          vendorId, vendor.business_name || vendor.contact_person || 'Cab Partner', vehicleSummary,
          autoConfirmNow ? 'accepted' : ride.status,
          autoConfirmNow ? 'BOOKED' : 'PRICE_AGREED',
          alreadyPaidUpfront ? 'paid' : (isSched ? 'unpaid' : 'pay_on_arrival'),
          JSON.stringify(timeline), ride.id
        ]);

        tx.logAudit({
          actorId: vendorId,
          actorRole: 'vendor',
          action: 'cab.vendor_accept_price',
          entityType: 'cab_ride_offer',
          entityId: offerId,
          afterState: { rideId: ride.id, offeredPriceINR: totalAgreed, depositAmountINR, marketplaceStatus: autoConfirmNow ? 'BOOKED' : 'PRICE_AGREED' }
        });

        if (ride.customer_email) {
          this._notify(ride.customer_email, 'email', 'cab_offer_received', 'cab.offer_received', {
            rideReference: ride.ride_reference,
            vendorName: vendor.business_name,
            offeredPriceINR: totalAgreed
          });
        }
        return { offerId, offeredPriceINR: totalAgreed, depositAmountINR, status: 'accepted', marketplaceStatus: 'PRICE_AGREED' };
      }

      if (ride.marketplace_status === 'REQUESTED') {
        const timeline = safeJsonParse(ride.timeline_json, []);
        timeline.push({
          event: 'NEGOTIATING',
          actorRole: 'vendor',
          actorId: vendorId,
          note: `${vendor.business_name} quoted ₹${targetPrice}`,
          timestamp: new Date().toISOString()
        });
        tx.execute("UPDATE cab_rides SET marketplace_status = 'NEGOTIATING', timeline_json = ?, updated_at = datetime('now') WHERE id = ?", [JSON.stringify(timeline), ride.id]);
      }

      tx.logAudit({
        actorId: vendorId,
        actorRole: 'vendor',
        action: `cab.vendor_${cleanAction}`,
        entityType: 'cab_ride_offer',
        entityId: offerId,
        afterState: { rideId: ride.id, offeredPriceINR: targetPrice }
      });

      if (ride.customer_email) {
        this._notify(ride.customer_email, 'email', 'cab_offer_received', 'cab.offer_received', {
          rideReference: ride.ride_reference,
          vendorName: vendor.business_name,
          offeredPriceINR: targetPrice
        });
      }

      return { offerId, offeredPriceINR: targetPrice, status: 'pending' };
    });
  }

  travelerRespondToOffer({ rideId, offerId, action, counterPriceINR = null, note = '', user }) {
    const cleanAction = String(action || '').trim().toLowerCase();
    if (!['accept', 'counter', 'reject'].includes(cleanAction)) {
      throw new Error('Invalid action. Must be accept, counter, or reject');
    }

    return this.db.transaction((tx) => {
      const ride = tx.queryOne('SELECT * FROM cab_rides WHERE id = ? OR ride_reference = ?', [rideId, rideId]);
      if (!ride) throw new Error('Cab ride not found');
      this.cabService.assertCustomerAccess(ride, user);

      const offer = tx.queryOne('SELECT * FROM cab_ride_offers WHERE id = ? AND ride_id = ?', [offerId, ride.id]);
      if (!offer) throw new Error('Vendor offer not found');
      if (offer.status === 'rejected' || offer.status === 'declined' || offer.status === 'expired') {
        throw new Error('This offer is no longer active');
      }

      if (cleanAction === 'reject') {
        tx.execute("UPDATE cab_ride_offers SET status = 'rejected', updated_at = datetime('now') WHERE id = ?", [offer.id]);
        tx.execute(`
          INSERT INTO cab_negotiation_messages (id, ride_id, offer_id, vendor_id, actor_role, actor_id, action_type, amount_inr, note)
          VALUES (?, ?, ?, ?, 'traveler', ?, 'reject', ?, ?)
        `, [tx.uuid(), ride.id, offer.id, offer.vendor_id, user.id, offer.offered_price_inr, note || 'Offer rejected by traveler']);
        return { status: 'rejected' };
      }

      if (cleanAction === 'counter') {
        if (ride.marketplace_status === 'PRICE_AGREED' || ride.payment_status === 'paid') {
          throw new Error('Fare is already locked for this booking');
        }
        const price = Math.max(100, Math.round(Number(counterPriceINR || 0)));
        if (!price || isNaN(price)) throw new Error('Enter a valid counteroffer price in INR');
        const cfg = this.getMarketplaceConfig();
        const nextExp = new Date(Date.now() + cfg.negotiationExpiryMinutes * 60 * 1000).toISOString();

        tx.execute(`
          UPDATE cab_ride_offers
          SET offered_price_inr = ?, last_actor = 'traveler', status = 'countered', expires_at = ?, updated_at = datetime('now')
          WHERE id = ?
        `, [price, nextExp, offer.id]);
        tx.execute(`
          INSERT INTO cab_negotiation_messages (id, ride_id, offer_id, vendor_id, actor_role, actor_id, action_type, amount_inr, note)
          VALUES (?, ?, ?, ?, 'traveler', ?, 'counteroffer', ?, ?)
        `, [tx.uuid(), ride.id, offer.id, offer.vendor_id, user.id, price, note ? String(note).trim().slice(0, 250) : null]);
        tx.execute("UPDATE cab_rides SET marketplace_status = 'NEGOTIATING', updated_at = datetime('now') WHERE id = ?", [ride.id]);
        return { status: 'countered', offeredPriceINR: price };
      }

      // action === 'accept' (Lock final agreed fare -> 30% deposit required)
      if (offer.last_actor !== 'vendor') {
        throw new Error('Wait for the cab vendor to accept or counter your last offer before locking');
      }
      if (ride.marketplace_status === 'PRICE_AGREED' || ride.marketplace_status === 'PAYMENT_PENDING' || ride.payment_status === 'paid') {
        throw new Error('An offer has already been agreed for this booking');
      }
      if (ride.scheduled_at && this._hasScheduleConflict(tx, offer.vendor_id, ride.scheduled_at, ride.id)) {
        throw new Error('Selected vendor now has an overlapping confirmed booking. Please pick another offer.');
      }

      const vendor = tx.queryOne('SELECT * FROM vendor_accounts WHERE id = ?', [offer.vendor_id]);
      const cfg = this.getMarketplaceConfig();
      const agreedFareINR = Math.max(100, Number(offer.offered_price_inr));
      const serviceFeeINR = Math.round(agreedFareINR * cfg.serviceFeePercent / 100);
      const totalAgreed = agreedFareINR + serviceFeeINR;
      const isSched = Boolean(ride.is_scheduled || ride.pickup_date || ride.scheduled_at);
      const depositAmountINR = isSched ? Math.round(totalAgreed * cfg.depositPercent / 100) : 0;
      const remainingBalanceINR = totalAgreed - depositAmountINR;

      tx.execute("UPDATE cab_ride_offers SET status = 'accepted', agreed_at = datetime('now'), updated_at = datetime('now') WHERE id = ?", [offer.id]);
      tx.execute("UPDATE cab_ride_offers SET status = 'rejected', updated_at = datetime('now') WHERE ride_id = ? AND id != ? AND status IN ('pending','countered')", [ride.id, offer.id]);
      tx.execute(`
        INSERT INTO cab_negotiation_messages (id, ride_id, offer_id, vendor_id, actor_role, actor_id, action_type, amount_inr, note)
        VALUES (?, ?, ?, ?, 'traveler', ?, 'agree', ?, ?)
      `, [tx.uuid(), ride.id, offer.id, offer.vendor_id, user.id, totalAgreed, isSched ? 'Fare agreed by traveler. Awaiting 30% booking confirmation payment.' : 'Instant ride confirmed. Payment after reaching destination.']);

      const timeline = safeJsonParse(ride.timeline_json, []);
      timeline.push({
        event: isSched ? 'PRICE_AGREED' : 'BOOKED',
        actorRole: 'customer',
        actorId: user.id,
        note: isSched
          ? `Agreed fare locked at ₹${totalAgreed} (30% advance: ₹${depositAmountINR}, Balance: ₹${remainingBalanceINR}) with ${vendor?.business_name || 'Vendor'}`
          : `Instant ride confirmed at ₹${totalAgreed} with ${vendor?.business_name || 'Vendor'} (pay after reaching destination)`,
        timestamp: new Date().toISOString()
      });

      const vehInfo = `${vendor?.vehicle_type || 'AC Sedan'}${vendor?.vehicle_number ? ' · ' + vendor.vehicle_number : ''}`;
      tx.execute(`
        UPDATE cab_rides
        SET agreed_fare_inr = ?, deposit_amount_inr = ?, remaining_balance_inr = ?,
            assigned_driver_id = ?, driver_name = ?, vehicle_info = ?,
            status = ?, marketplace_status = ?, payment_status = ?,
            timeline_json = ?, updated_at = datetime('now')
        WHERE id = ?
      `, [
        totalAgreed, depositAmountINR, remainingBalanceINR,
        offer.vendor_id, vendor?.business_name || vendor?.contact_person || 'Cab Partner', vehInfo,
        isSched ? ride.status : 'accepted',
        isSched ? 'PRICE_AGREED' : 'BOOKED',
        isSched ? 'unpaid' : 'pay_on_arrival',
        JSON.stringify(timeline), ride.id
      ]);

      const updated = tx.queryOne('SELECT * FROM cab_rides WHERE id = ?', [ride.id]);
      return this.cabService.formatRide(updated, { revealCustomerPii: true });
    });
  }

  vendorAcceptTravelerCounter({ rideId, offerId, vendorId, actorContext }) {
    this._assertVendorActor(vendorId, actorContext);
    return this.db.transaction((tx) => {
      const ride = tx.queryOne('SELECT * FROM cab_rides WHERE id = ? OR ride_reference = ?', [rideId, rideId]);
      if (!ride) throw new Error('Cab ride not found');
      if (ride.marketplace_status === 'PRICE_AGREED' || ride.payment_status === 'paid') {
        throw new Error('This booking already has an agreed fare');
      }
      const offer = tx.queryOne('SELECT * FROM cab_ride_offers WHERE id = ? AND ride_id = ? AND vendor_id = ?', [offerId, ride.id, vendorId]);
      if (!offer) throw new Error('Offer not found');
      if (offer.last_actor !== 'traveler' || offer.status !== 'countered') {
        throw new Error('No pending traveler counteroffer to accept');
      }
      if (ride.scheduled_at && this._hasScheduleConflict(tx, vendorId, ride.scheduled_at, ride.id)) {
        throw new Error('You have an overlapping confirmed booking around this pickup time');
      }

      const vendor = tx.queryOne('SELECT * FROM vendor_accounts WHERE id = ?', [vendorId]);
      const cfg = this.getMarketplaceConfig();
      const agreedFareINR = Math.max(100, Number(offer.offered_price_inr));
      const serviceFeeINR = Math.round(agreedFareINR * cfg.serviceFeePercent / 100);
      const totalAgreed = agreedFareINR + serviceFeeINR;
      const isSched = Boolean(ride.is_scheduled || ride.pickup_date || ride.scheduled_at);
      const depositAmountINR = isSched ? Math.round(totalAgreed * cfg.depositPercent / 100) : 0;
      const remainingBalanceINR = totalAgreed - depositAmountINR;

      tx.execute("UPDATE cab_ride_offers SET status = 'accepted', agreed_at = datetime('now'), updated_at = datetime('now') WHERE id = ?", [offer.id]);
      tx.execute("UPDATE cab_ride_offers SET status = 'rejected', updated_at = datetime('now') WHERE ride_id = ? AND id != ? AND status IN ('pending','countered')", [ride.id, offer.id]);
      tx.execute(`
        INSERT INTO cab_negotiation_messages (id, ride_id, offer_id, vendor_id, actor_role, actor_id, action_type, amount_inr, note)
        VALUES (?, ?, ?, ?, 'vendor', ?, 'agree', ?, ?)
      `, [tx.uuid(), ride.id, offer.id, vendorId, vendorId, totalAgreed, isSched ? 'Vendor accepted traveler counteroffer. Awaiting 30% booking confirmation payment.' : 'Vendor accepted instant ride. Payment after reaching destination.']);

      const timeline = safeJsonParse(ride.timeline_json, []);
      timeline.push({
        event: isSched ? 'PRICE_AGREED' : 'BOOKED',
        actorRole: 'vendor',
        actorId: vendorId,
        note: isSched ? `Vendor accepted ₹${totalAgreed} (30% advance: ₹${depositAmountINR})` : `Vendor accepted instant ride at ₹${totalAgreed} (pay after reaching destination)`,
        timestamp: new Date().toISOString()
      });

      const vehInfo = `${vendor?.vehicle_type || 'AC Sedan'}${vendor?.vehicle_number ? ' · ' + vendor.vehicle_number : ''}`;
      tx.execute(`
        UPDATE cab_rides
        SET agreed_fare_inr = ?, deposit_amount_inr = ?, remaining_balance_inr = ?,
            assigned_driver_id = ?, driver_name = ?, vehicle_info = ?,
            status = ?, marketplace_status = ?, payment_status = ?,
            timeline_json = ?, updated_at = datetime('now')
        WHERE id = ?
      `, [
        totalAgreed, depositAmountINR, remainingBalanceINR,
        vendorId, vendor?.business_name || vendor?.contact_person || 'Cab Partner', vehInfo,
        isSched ? ride.status : 'accepted',
        isSched ? 'PRICE_AGREED' : 'BOOKED',
        isSched ? 'unpaid' : 'pay_on_arrival',
        JSON.stringify(timeline), ride.id
      ]);

      const updated = tx.queryOne('SELECT * FROM cab_rides WHERE id = ?', [ride.id]);
      return this.cabService.formatRide(updated, { revealCustomerPii: true });
    });
  }

  async createDepositPaymentOrder({ rideId, user, paymentAdapter = null }) {
    const adapter = paymentAdapter || this.paymentAdapter;
    const ride = this.db.queryOne('SELECT * FROM cab_rides WHERE id = ? OR ride_reference = ?', [rideId, rideId]);
    if (!ride) throw new Error('Cab booking not found');
    this.cabService.assertCustomerAccess(ride, user);

    if (ride.payment_status === 'paid') {
      throw new Error('30% confirmation payment has already been completed for this booking');
    }
    if (!ride.agreed_fare_inr || !ride.deposit_amount_inr || !ride.assigned_driver_id) {
      throw new Error('Agree on a final fare with a cab vendor before proceeding to payment');
    }

    const depositPaise = Math.round(Number(ride.deposit_amount_inr) * 100);
    const isPaused = process.env.PAYMENT_GATEWAY_PAUSED !== 'false';
    let orderRes;

    if (adapter && !isPaused) {
      orderRes = await adapter.createRazorpayLiveOrder({
        amountPaise: depositPaise,
        currency: 'INR',
        receipt: ride.ride_reference,
        notes: { rideId: ride.id, rideReference: ride.ride_reference, paymentType: 'cab_20pct_deposit' }
      });
    } else {
      orderRes = {
        provider: 'demo',
        orderId: `order_cab_${ride.id.slice(0, 8)}_${Date.now()}`,
        amountPaise: depositPaise,
        currency: 'INR',
        keyId: 'rzp_test_demo_paused'
      };
    }

    this.db.execute(`
      UPDATE cab_rides
      SET marketplace_status = 'PAYMENT_PENDING', payment_status = 'pending',
          payment_order_id = ?, updated_at = datetime('now')
      WHERE id = ?
    `, [orderRes.orderId, ride.id]);

    return {
      orderId: orderRes.orderId,
      amountINR: ride.deposit_amount_inr,
      amountPaise: depositPaise,
      agreedFareINR: ride.agreed_fare_inr,
      remainingBalanceINR: ride.remaining_balance_inr,
      currency: 'INR',
      provider: orderRes.provider || (isPaused ? 'demo' : 'razorpay'),
      keyId: orderRes.keyId
    };
  }

  verifyDepositPayment({ rideId, orderId, paymentId, signature = '', user, paymentAdapter = null }) {
    const adapter = paymentAdapter || this.paymentAdapter;
    const isPaused = process.env.PAYMENT_GATEWAY_PAUSED !== 'false';

    return this.db.transaction((tx) => {
      const ride = tx.queryOne('SELECT * FROM cab_rides WHERE id = ? OR ride_reference = ?', [rideId, rideId]);
      if (!ride) throw new Error('Cab booking not found');
      this.cabService.assertCustomerAccess(ride, user);

      if (ride.payment_status === 'paid') {
        return this.cabService.formatRide(ride, { revealCustomerPii: true });
      }
      if (!ride.agreed_fare_inr || !ride.deposit_amount_inr || !ride.assigned_driver_id) {
        throw new Error('Booking does not have a locked vendor fare');
      }
      if (ride.payment_order_id && orderId && ride.payment_order_id !== orderId) {
        throw new Error('Payment order mismatch. Please initiate a fresh payment.');
      }

      if (!isPaused) {
        if (!adapter || !adapter.verifyCheckoutSignature({
          orderId: orderId || ride.payment_order_id,
          paymentId,
          signature
        })) {
          tx.execute("UPDATE cab_rides SET payment_status = 'failed', marketplace_status = 'PAYMENT_FAILED', updated_at = datetime('now') WHERE id = ?", [ride.id]);
          throw new Error('Payment signature verification failed. No booking was confirmed.');
        }
      } else {
        if (!orderId || !String(orderId).startsWith('order_cab_') || !paymentId) {
          throw new Error('Invalid payment reference');
        }
      }

      const vendor = tx.queryOne('SELECT * FROM vendor_accounts WHERE id = ?', [ride.assigned_driver_id]);
      if (!vendor) throw new Error('Assigned cab vendor not found');

      if (ride.scheduled_at && this._hasScheduleConflict(tx, vendor.id, ride.scheduled_at, ride.id)) {
        tx.execute("UPDATE cab_rides SET payment_status = 'refund_pending', marketplace_status = 'REFUND_PENDING', refund_status = 'pending', refund_amount_inr = ?, updated_at = datetime('now') WHERE id = ?", [ride.deposit_amount_inr, ride.id]);
        throw new Error('Vendor schedule conflict detected during payment. Refund has been queued.');
      }

      const receiptNumber = `TM-RCP-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const isWithin24h = !ride.scheduled_at || (new Date(ride.scheduled_at).getTime() - Date.now() <= 24 * 60 * 60 * 1000);
      const nextMarketplaceStatus = isWithin24h ? 'RECONFIRMATION_PENDING' : 'CONFIRMED';
      const reconfirmStatus = isWithin24h ? 'pending' : 'not_required';
      const vehInfo = `${vendor.vehicle_type || 'AC Sedan'}${vendor.vehicle_number ? ' · ' + vendor.vehicle_number : ''}`;

      const timeline = safeJsonParse(ride.timeline_json, []);
      timeline.push({
        event: 'CONFIRMED',
        actorRole: 'system',
        actorId: user.id,
        note: `30% advance (₹${ride.deposit_amount_inr}) verified (${paymentId}). Receipt ${receiptNumber}.`,
        timestamp: new Date().toISOString()
      });

      tx.execute(`
        UPDATE cab_rides
        SET payment_status = 'paid',
            payment_order_id = COALESCE(?, payment_order_id),
            payment_transaction_id = ?,
            payment_receipt_number = ?,
            paid_at = datetime('now'),
            status = 'accepted',
            marketplace_status = ?,
            reconfirmation_status = ?,
            reconfirmation_reminded_at = CASE WHEN ? = 1 THEN datetime('now') ELSE reconfirmation_reminded_at END,
            driver_name = ?,
            driver_phone = ?,
            vehicle_info = ?,
            accepted_at = COALESCE(accepted_at, datetime('now')),
            timeline_json = ?,
            updated_at = datetime('now')
        WHERE id = ?
      `, [
        orderId || ride.payment_order_id,
        String(paymentId),
        receiptNumber,
        nextMarketplaceStatus,
        reconfirmStatus,
        isWithin24h ? 1 : 0,
        vendor.business_name || vendor.contact_person || 'Cab Partner',
        vendor.contact_phone || null,
        vehInfo,
        JSON.stringify(timeline),
        ride.id
      ]);

      tx.logAudit({
        actorId: user.id,
        actorRole: 'customer',
        action: 'cab.deposit_payment_verified',
        entityType: 'cab_ride',
        entityId: ride.id,
        afterState: { receiptNumber, paymentId, depositAmountINR: ride.deposit_amount_inr, marketplaceStatus: nextMarketplaceStatus }
      });

      const updated = tx.queryOne('SELECT * FROM cab_rides WHERE id = ?', [ride.id]);
      const formatted = this.cabService.formatRide(updated, { revealCustomerPii: true });

      if (ride.customer_email) {
        this._notify(ride.customer_email, 'email', 'cab_booking_confirmed', 'cab.booking_confirmed', {
          rideReference: formatted.rideReference,
          receiptNumber,
          agreedFareINR: formatted.agreedFareINR,
          depositAmountINR: formatted.depositAmountINR,
          remainingBalanceINR: formatted.remainingBalanceINR,
          driverName: formatted.driverName,
          driverPhone: formatted.driverPhone
        });
      }
      if (vendor.contact_email) {
        this._notify(vendor.contact_email, 'email', 'cab_booking_confirmed_vendor', 'cab.booking_confirmed_vendor', {
          rideReference: formatted.rideReference,
          pickupAddress: formatted.pickupAddress,
          destinationAddress: formatted.destinationAddress,
          scheduledAt: formatted.scheduledAt || 'Immediate',
          agreedFareINR: formatted.agreedFareINR,
          depositAmountINR: formatted.depositAmountINR
        });
      }

      return formatted;
    });
  }

  markPaymentFailed({ rideId, reason = 'Payment cancelled or failed', user }) {
    const ride = this.db.queryOne('SELECT * FROM cab_rides WHERE id = ? OR ride_reference = ?', [rideId, rideId]);
    if (!ride) throw new Error('Cab booking not found');
    this.cabService.assertCustomerAccess(ride, user);
    if (ride.payment_status === 'paid') return this.cabService.formatRide(ride, { revealCustomerPii: true });

    this.db.execute(`
      UPDATE cab_rides
      SET payment_status = 'failed', marketplace_status = 'PAYMENT_FAILED', updated_at = datetime('now')
      WHERE id = ?
    `, [ride.id]);
    const updated = this.db.queryOne('SELECT * FROM cab_rides WHERE id = ?', [ride.id]);
    return this.cabService.formatRide(updated, { revealCustomerPii: true });
  }

  reconfirmBooking({ rideId, action = 'reconfirm', note = '', user }) {
    const cleanAction = String(action || '').toLowerCase();
    if (!['reconfirm', 'driver_unreachable'].includes(cleanAction)) {
      throw new Error('Invalid reconfirmation action');
    }
    const ride = this.db.queryOne('SELECT * FROM cab_rides WHERE id = ? OR ride_reference = ?', [rideId, rideId]);
    if (!ride) throw new Error('Cab booking not found');
    this.cabService.assertCustomerAccess(ride, user);
    if (ride.payment_status !== 'paid') throw new Error('Only confirmed paid bookings can be reconfirmed');

    const timeline = safeJsonParse(ride.timeline_json, []);
    if (cleanAction === 'reconfirm') {
      timeline.push({
        event: 'RECONFIRMED',
        actorRole: 'customer',
        actorId: user.id,
        note: note || 'Traveler confirmed driver contact and pickup readiness',
        timestamp: new Date().toISOString()
      });
      this.db.execute(`
        UPDATE cab_rides
        SET reconfirmation_status = 'reconfirmed', marketplace_status = 'RECONFIRMED',
            reconfirmed_at = datetime('now'), reconfirmed_by = ?, timeline_json = ?, updated_at = datetime('now')
        WHERE id = ?
      `, [user.id, JSON.stringify(timeline), ride.id]);
    } else {
      const ticketId = 'TMSUP' + Date.now().toString().slice(-6);
      this.db.execute(`
        INSERT INTO support_messages (id, ticket_id, customer_name, customer_email, topic, message, status)
        VALUES (?, ?, ?, ?, ?, ?, 'open')
      `, [
        this.db.uuid(),
        ticketId,
        ride.customer_name,
        ride.customer_email || 'support@tripmozy.com',
        `Driver Unreachable - ${ride.ride_reference}`,
        `Booking ${ride.ride_reference}: Traveler reported assigned driver (${ride.driver_name || 'N/A'} / ${ride.driver_phone || 'N/A'}) is not reachable. Notes: ${note || 'None'}`
      ]);
      timeline.push({
        event: 'DISPUTED',
        actorRole: 'customer',
        actorId: user.id,
        note: `Driver unreachable reported (Ticket ${ticketId})`,
        timestamp: new Date().toISOString()
      });
      this.db.execute(`
        UPDATE cab_rides
        SET reconfirmation_status = 'driver_unreachable', dispute_status = 'open',
            dispute_notes = ?, timeline_json = ?, updated_at = datetime('now')
        WHERE id = ?
      `, [`Driver unreachable (${ticketId})`, JSON.stringify(timeline), ride.id]);
    }

    const updated = this.db.queryOne('SELECT * FROM cab_rides WHERE id = ?', [ride.id]);
    return this.cabService.formatRide(updated, { revealCustomerPii: true });
  }

  vendorReconfirmBooking({ vendorId, rideId, note = '', actorContext }) {
    this._assertVendorActor(vendorId, actorContext);
    const ride = this.db.queryOne('SELECT * FROM cab_rides WHERE id = ? OR ride_reference = ?', [rideId, rideId]);
    if (!ride) throw new Error('Cab booking not found');
    if (ride.assigned_driver_id !== vendorId) {
      throw new AccessControlError('Only the assigned cab vendor can reconfirm this ride');
    }
    if (ride.payment_status !== 'paid') throw new Error('Only confirmed paid bookings can be reconfirmed');

    const timeline = safeJsonParse(ride.timeline_json, []);
    timeline.push({
      event: 'RECONFIRMED',
      actorRole: 'vendor',
      actorId: vendorId,
      note: note || 'Cab vendor called traveler and reconfirmed scheduled pickup',
      timestamp: new Date().toISOString()
    });
    this.db.execute(`
      UPDATE cab_rides
      SET reconfirmation_status = 'reconfirmed',
          marketplace_status = 'RECONFIRMED',
          reconfirmed_at = datetime('now'),
          reconfirmed_by = ?,
          timeline_json = ?,
          updated_at = datetime('now')
      WHERE id = ?
    `, [vendorId, JSON.stringify(timeline), ride.id]);

    this.db.logAudit({
      actorId: actorContext.user?.id || vendorId,
      actorRole: 'vendor',
      action: 'cab.vendor_reconfirmed',
      entityType: 'cab_ride',
      entityId: ride.id,
      afterState: { reconfirmationStatus: 'reconfirmed' }
    });

    if (ride.customer_email) {
      this._notify(ride.customer_email, 'email', 'cab_24h_reconfirmed', 'cab.24h_reconfirmed', {
        rideReference: ride.ride_reference,
        driverName: ride.driver_name,
        driverPhone: ride.driver_phone,
        scheduledAt: ride.scheduled_at || 'Scheduled',
        message: 'Your cab vendor has reconfirmed your scheduled pickup and arrival time.'
      });
    }

    const updated = this.db.queryOne('SELECT * FROM cab_rides WHERE id = ?', [ride.id]);
    return this.cabService.formatRide(updated, { revealCustomerPii: true });
  }

  process24HourReconfirmations() {
    const dueRides = this.db.query(`
      SELECT * FROM cab_rides
      WHERE payment_status = 'paid'
        AND scheduled_at IS NOT NULL
        AND reconfirmation_reminded_at IS NULL
        AND marketplace_status IN ('CONFIRMED', 'DRIVER_ASSIGNED')
        AND datetime(replace(replace(scheduled_at, 'T', ' '), 'Z', '')) <= datetime('now', '+24 hours')
    `);

    for (const r of dueRides) {
      this.db.execute(`
        UPDATE cab_rides
        SET reconfirmation_status = 'pending',
            marketplace_status = 'RECONFIRMATION_PENDING',
            reconfirmation_reminded_at = datetime('now'),
            updated_at = datetime('now')
        WHERE id = ?
      `, [r.id]);

      if (r.customer_email) {
        this._notify(r.customer_email, 'email', 'cab_24h_reconfirmation', 'cab.24h_reconfirmation', {
          rideReference: r.ride_reference,
          driverName: r.driver_name,
          driverPhone: r.driver_phone,
          scheduledAt: r.scheduled_at,
          message: 'Please call the assigned driver at least 24 hours before your scheduled pickup time to reconfirm the booking, pickup location, and arrival time.'
        });
      }

      if (r.assigned_driver_id) {
        const vendor = this.db.queryOne('SELECT contact_email, contact_phone FROM vendor_accounts WHERE id = ?', [r.assigned_driver_id]);
        const vendorPayload = {
          rideReference: r.ride_reference,
          customerName: r.customer_name,
          customerPhone: r.customer_phone,
          pickupAddress: r.pickup_address,
          destinationAddress: r.destination_address,
          scheduledAt: r.scheduled_at,
          message: `24-Hour Pre-Booking Reminder: Scheduled pickup (${r.pickup_date || ''} ${r.pickup_time || ''}) is within 24 hours. Please call ${r.customer_name} (${r.customer_phone || ''}) to reconfirm pickup location and arrival time.`
        };
        if (vendor && vendor.contact_email) {
          this._notify(vendor.contact_email, 'email', 'cab_24h_reconfirmation_vendor', 'cab.24h_reconfirmation_vendor', vendorPayload);
        }
        if (vendor && vendor.contact_phone) {
          this._notify(vendor.contact_phone, 'whatsapp', 'cab_24h_reconfirmation_vendor', 'cab.24h_reconfirmation_vendor', vendorPayload);
        }
      }
    }
    return { remindedCount: dueRides.length };
  }

  submitBookingSupportTicket({ rideId, category = 'Booking Issue', message, user }) {
    const ride = this.db.queryOne('SELECT * FROM cab_rides WHERE id = ? OR ride_reference = ?', [rideId, rideId]);
    if (!ride) throw new Error('Booking not found');
    const cleanMsg = String(message || '').trim();
    if (cleanMsg.length < 5) throw new Error('Please describe your issue (at least 5 characters)');

    const ticketId = 'TMSUP' + Date.now().toString().slice(-6);
    const topic = `[${ride.ride_reference}] ${String(category || 'Booking Issue').trim().slice(0, 50)}`;
    this.db.execute(`
      INSERT INTO support_messages (id, ticket_id, customer_name, customer_email, topic, message, status)
      VALUES (?, ?, ?, ?, ?, ?, 'open')
    `, [
      this.db.uuid(),
      ticketId,
      (user && (user.displayName || user.name)) || ride.customer_name || 'TripMozy User',
      (user && user.email) || ride.customer_email || 'support@tripmozy.com',
      topic,
      `Booking ID: ${ride.ride_reference}\nCategory: ${category}\nMessage: ${cleanMsg.slice(0, 1500)}`
    ]);
    return { ticketId, bookingReference: ride.ride_reference, topic };
  }

  generateReceiptPdfBuffer(rideId, actor) {
    const ride = this.db.queryOne('SELECT * FROM cab_rides WHERE id = ? OR ride_reference = ?', [rideId, rideId]);
    if (!ride) throw new Error('Cab booking not found');

    const isAdmin = actor && actor.role === 'admin';
    const isVendor = actor && actor.role === 'vendor' && actor.vendorId && ride.assigned_driver_id === actor.vendorId;
    if (!isAdmin && !isVendor) {
      this.cabService.assertCustomerAccess(ride, actor);
    }

    const formatted = this.cabService.formatRide(ride, { revealCustomerPii: true });
    const cfg = this.getMarketplaceConfig();
    const verCode = `TM-VER-${crypto.createHash('sha256').update(`${ride.id}:${ride.ride_reference}`).digest('hex').slice(0, 10).toUpperCase()}`;

    const lines = [
      { heading: true, text: 'BOOKING & PAYMENT SUMMARY' },
      `Booking ID: ${formatted.rideReference}   |   Verification Ref: ${verCode}`,
      `Receipt Number: ${formatted.paymentReceiptNumber || 'PENDING'}   |   Payment Status: ${String(formatted.paymentStatus || 'unpaid').toUpperCase()}`,
      `Confirmation Date: ${formatted.paidAt || formatted.updatedAt || formatted.createdAt}`,
      `Transaction ID: ${formatted.paymentTransactionId || 'N/A'}   |   Booking Status: ${formatted.marketplaceStatus}`,
      { heading: true, text: 'TRAVELER & VEHICLE DETAILS' },
      `Traveler: ${formatted.customerName}   |   Contact: ${formatted.customerPhone}`,
      `Cab Vendor / Driver: ${formatted.driverName || 'Assigned upon confirmation'}   |   Driver Phone: ${formatted.driverPhone || 'Shared on confirmation'}`,
      `Vehicle: ${formatted.vehicleInfo || formatted.vehicleType || 'Standard Cab'}   |   Passengers: ${formatted.passengerCount}   |   Trip Type: ${formatted.tripType}`,
      { heading: true, text: 'ROUTE & SCHEDULE' },
      `Scheduled Pickup: ${formatted.pickupDate ? `${formatted.pickupDate} ${formatted.pickupTime || ''}` : 'Immediate Dispatch'}`,
      `Pickup Address: ${formatted.pickupAddress}`,
      `Pickup GPS: ${formatted.pickupLat}, ${formatted.pickupLng}`,
      `Destination Address: ${formatted.destinationAddress}`,
      `Destination GPS: ${formatted.destinationLat}, ${formatted.destinationLng}`,
      `Road Distance: ${formatted.distanceKm} km   |   Estimated Duration: ${formatted.durationMinutes} mins`,
      { heading: true, text: 'FARE & 30% ADVANCE BREAKDOWN' },
      `Negotiated Final Fare: INR ${formatted.agreedFareINR || formatted.estimatedFareINR}`,
      `30% Confirmation Payment Paid Online: INR ${formatted.depositAmountINR || 0}`,
      `Remaining 70% Balance (Payable to Driver at Trip): INR ${formatted.remainingBalanceINR || 0}`,
      { heading: true, text: 'MANDATORY 24-HOUR DRIVER CONTACT REQUIREMENT' },
      'Please call the assigned driver at least 24 hours before your scheduled pickup time',
      'to reconfirm the booking, pickup location, and arrival time.',
      { heading: true, text: 'POLICY & TRIPMOZY SUPPORT' },
      `Policy: ${cfg.cancellationPolicy.slice(0, 105)}`,
      'TripMozy Support: tripmozy@gmail.com | Web/PWA Support Portal: /?pwa-app=1'
    ];

    return {
      filename: `TripMozy-Receipt-${formatted.rideReference}.pdf`,
      buffer: buildSimplePdfBuffer(lines, `TripMozy Receipt - ${formatted.rideReference}`)
    };
  }

  getMarketplaceFeedForVendor(vendorId, actorContext) {
    this._assertVendorActor(vendorId, actorContext);
    const vendor = this.db.queryOne('SELECT * FROM vendor_accounts WHERE id = ?', [vendorId]);
    if (!vendor) throw new Error('Cab vendor profile not found');

    const baseFeed = this.cabService.getDriverFeed(vendorId, actorContext);

    const openRows = this.db.query(`
      SELECT r.*
      FROM cab_rides r
      WHERE r.marketplace_status IN ('REQUESTED', 'NEGOTIATING')
        AND r.payment_status != 'paid'
        AND r.status = 'requested'
        AND (r.expires_at IS NULL OR datetime(replace(replace(r.expires_at, 'T', ' '), 'Z', '')) > datetime('now'))
      ORDER BY r.created_at DESC
      LIMIT 40
    `);

    const availableRequests = openRows
      .filter(r => {
        const rejected = safeJsonParse(r.rejected_driver_ids_json, []);
        return !rejected.includes(vendorId);
      })
      .map(r => {
        const myOffer = this.db.queryOne('SELECT * FROM cab_ride_offers WHERE ride_id = ? AND vendor_id = ?', [r.id, vendorId]);
        return {
          ...this.cabService.formatRide(r, { revealCustomerPii: false }),
          myOffer: myOffer ? {
            id: myOffer.id,
            offeredPriceINR: Number(myOffer.offered_price_inr),
            lastActor: myOffer.last_actor,
            status: myOffer.status
          } : null
        };
      });

    const negRows = this.db.query(`
      SELECT r.*, o.id as offer_id, o.offered_price_inr, o.last_actor, o.status as offer_status, o.expires_at as offer_expires_at
      FROM cab_ride_offers o
      JOIN cab_rides r ON o.ride_id = r.id
      WHERE o.vendor_id = ?
        AND o.status IN ('pending', 'countered', 'accepted')
        AND r.payment_status != 'paid'
      ORDER BY o.updated_at DESC
      LIMIT 30
    `, [vendorId]);

    const negotiations = negRows.map(row => {
      const history = this.db.query('SELECT id, actor_role, action_type, amount_inr, note, created_at FROM cab_negotiation_messages WHERE offer_id = ? ORDER BY created_at ASC', [row.offer_id]);
      return {
        ride: this.cabService.formatRide(row, { revealCustomerPii: false }),
        offer: {
          id: row.offer_id,
          offeredPriceINR: Number(row.offered_price_inr),
          lastActor: row.last_actor,
          status: row.offer_status,
          expiresAt: row.offer_expires_at
        },
        history
      };
    });

    const assignedRows = this.db.query(`
      SELECT * FROM cab_rides
      WHERE assigned_driver_id = ?
      ORDER BY COALESCE(scheduled_at, created_at) DESC
      LIMIT 80
    `, [vendorId]);

    const upcomingBookings = [];
    const confirmedBookings = [];
    const activeRides = [];
    const completedRides = [];
    const cancelledRides = [];

    let totalAgreedINR = 0;
    let totalDepositsCollectedINR = 0;
    let totalRemainingCashINR = 0;

    for (const row of assignedRows) {
      const revealPii = row.payment_status === 'paid' || ['accepted', 'navigating_to_pickup', 'arrived_at_pickup', 'in_progress', 'navigating_to_destination', 'completed'].includes(row.status);
      const formatted = this.cabService.formatRide(row, { revealCustomerPii: revealPii });
      if (row.status === 'completed' || row.marketplace_status === 'COMPLETED') {
        completedRides.push(formatted);
      } else if (String(row.status || '').startsWith('cancelled') || row.marketplace_status === 'CANCELLED' || row.marketplace_status === 'REFUNDED') {
        cancelledRides.push(formatted);
      } else if (['navigating_to_pickup', 'arrived_at_pickup', 'in_progress', 'navigating_to_destination'].includes(row.status)) {
        activeRides.push(formatted);
      } else if (row.payment_status === 'paid' || row.status === 'accepted') {
        if (formatted.scheduledAt) {
          const msDiff = new Date(formatted.scheduledAt).getTime() - Date.now();
          formatted.hoursUntilPickup = Number((msDiff / 3600000).toFixed(1));
          formatted.isDueWithin24h = msDiff <= 24 * 3600000;
        } else {
          formatted.hoursUntilPickup = null;
          formatted.isDueWithin24h = false;
        }
        confirmedBookings.push(formatted);
        if (row.is_scheduled || row.scheduled_at) {
          upcomingBookings.push(formatted);
        }
      }

      if (row.payment_status === 'paid') {
        totalAgreedINR += Number(row.agreed_fare_inr || row.estimated_fare_inr || 0);
        totalDepositsCollectedINR += Number(row.deposit_amount_inr || 0);
        totalRemainingCashINR += Number(row.remaining_balance_inr || 0);
      }
    }

    let notifications = [];
    if (vendor.contact_email) {
      try {
        notifications = this.db.query('SELECT id, event_type, template_code, status, payload_json, created_at FROM notifications WHERE LOWER(recipient_destination) = LOWER(?) ORDER BY created_at DESC LIMIT 25', [vendor.contact_email]);
      } catch (_) {}
    }

    const preBookedDue24h = upcomingBookings.filter(r => r.isDueWithin24h && r.reconfirmationStatus !== 'reconfirmed');

    return {
      driverProfile: baseFeed.driverProfile,
      vendorProfile: {
        ...baseFeed.driverProfile,
        seatingCapacity: Number(vendor.seating_capacity || 4),
        serviceLocations: safeJsonParse(vendor.service_locations_json, []),
        bookingPreferences: safeJsonParse(vendor.booking_preferences_json, {}),
        vehicleVerified: Boolean(vendor.vehicle_verified),
        verificationStatus: vendor.verification_status,
        city: vendor.city || 'India',
        contactEmail: vendor.contact_email || ''
      },
      availableRequests,
      negotiations,
      upcomingBookings,
      preBookedDue24h,
      confirmedBookings,
      activeRides,
      completedRides,
      cancelledRides,
      earnings: {
        totalAgreedINR,
        totalDepositsCollectedINR,
        totalRemainingCashINR,
        confirmedCount: confirmedBookings.length,
        completedCount: completedRides.length
      },
      notifications: notifications.map(n => ({
        ...n,
        payload: safeJsonParse(n.payload_json, {})
      })),
      legacyFeed: baseFeed
    };
  }

  updateVendorProfileAndAvailability({ vendorId, seatingCapacity, serviceLocations, bookingPreferences, vehicleType, vehicleNumber, city, isOnline, actorContext }) {
    this._assertVendorActor(vendorId, actorContext);
    const sets = ["updated_at = datetime('now')"];
    const params = [];

    if (seatingCapacity !== undefined && seatingCapacity !== null) {
      sets.push('seating_capacity = ?');
      params.push(Math.max(2, Math.min(20, Number(seatingCapacity) || 4)));
    }
    if (Array.isArray(serviceLocations)) {
      sets.push('service_locations_json = ?');
      params.push(JSON.stringify(serviceLocations.map(s => String(s).trim()).filter(Boolean).slice(0, 25)));
    }
    if (bookingPreferences && typeof bookingPreferences === 'object') {
      sets.push('booking_preferences_json = ?');
      params.push(JSON.stringify(bookingPreferences));
    }
    if (vehicleType) {
      sets.push('vehicle_type = ?');
      params.push(String(vehicleType).trim().slice(0, 60));
    }
    if (vehicleNumber !== undefined) {
      sets.push('vehicle_number = ?');
      params.push(String(vehicleNumber || '').trim().toUpperCase().slice(0, 30));
    }
    if (city) {
      sets.push('city = ?');
      params.push(String(city).trim().slice(0, 80));
    }
    if (typeof isOnline === 'boolean') {
      sets.push('is_driver_online = ?');
      params.push(isOnline ? 1 : 0);
    }

    params.push(vendorId);
    this.db.execute(`UPDATE vendor_accounts SET ${sets.join(', ')} WHERE id = ?`, params);
    return this.db.queryOne('SELECT * FROM vendor_accounts WHERE id = ?', [vendorId]);
  }

  getAdminMarketplaceOverview(actorContext, filters = {}) {
    this.cabService.assertAdmin(actorContext);
    const conds = ['1=1'];
    const params = [];
    if (filters.bookingId) {
      conds.push('(ride_reference LIKE ? OR id = ?)');
      params.push(`%${filters.bookingId}%`, filters.bookingId);
    }
    if (filters.vendorId) {
      conds.push('assigned_driver_id = ?');
      params.push(filters.vendorId);
    }
    if (filters.paymentStatus) {
      conds.push('payment_status = ?');
      params.push(filters.paymentStatus);
    }
    if (filters.status) {
      conds.push('(marketplace_status = ? OR status = ?)');
      params.push(filters.status, filters.status);
    }
    if (filters.location) {
      conds.push('(pickup_address LIKE ? OR destination_address LIKE ?)');
      params.push(`%${filters.location}%`, `%${filters.location}%`);
    }
    if (filters.date) {
      conds.push('(pickup_date = ? OR date(created_at) = ?)');
      params.push(filters.date, filters.date);
    }

    const rides = this.db.query(`
      SELECT * FROM cab_rides
      WHERE ${conds.join(' AND ')}
      ORDER BY created_at DESC
      LIMIT 150
    `, params).map(r => this.cabService.formatRide(r, { revealCustomerPii: true }));

    const activeNegotiations = this.db.query(`
      SELECT o.*, r.ride_reference, r.pickup_address, r.destination_address, r.preferred_price_inr,
             v.business_name
      FROM cab_ride_offers o
      JOIN cab_rides r ON o.ride_id = r.id
      JOIN vendor_accounts v ON o.vendor_id = v.id
      WHERE o.status IN ('pending', 'countered')
      ORDER BY o.updated_at DESC
      LIMIT 60
    `);

    const vendors = this.db.query(`
      SELECT id, business_name, contact_person, contact_phone, contact_email,
             verification_status, vehicle_verified, vehicle_type, vehicle_number,
             seating_capacity, city, is_driver_online, status, account_scope
      FROM vendor_accounts
      WHERE account_scope = 'cab_only' OR account_scope = 'all'
      ORDER BY created_at DESC
    `);

    const supportTickets = this.db.query('SELECT * FROM support_messages ORDER BY created_at DESC LIMIT 50');

    return {
      config: this.getMarketplaceConfig(),
      rides,
      activeNegotiations,
      vendors,
      supportTickets
    };
  }

  adminUpdateMarketplaceSettings(settings, actorContext) {
    this.cabService.assertAdmin(actorContext);
    const allowed = {
      cab_rate_per_km_inr: v => Math.max(5, Number(v) || 20),
      cab_deposit_percent: v => Math.max(5, Math.min(100, Number(v) || 20)),
      cab_service_fee_percent: v => Math.max(0, Math.min(30, Number(v) || 0)),
      cab_min_lead_time_minutes: v => Math.max(0, Number(v) || 0),
      cab_negotiation_expiry_minutes: v => Math.max(5, Number(v) || 5),
      cab_cancellation_policy: v => String(v || '').trim().slice(0, 500)
    };
    for (const [k, normalize] of Object.entries(allowed)) {
      if (settings[k] !== undefined) {
        this.db.execute(`
          INSERT INTO system_settings (key, value, description, updated_at)
          VALUES (?, ?, ?, datetime('now'))
          ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')
        `, [k, JSON.stringify(normalize(settings[k])), `Cab marketplace setting: ${k}`]);
      }
    }
    return this.getMarketplaceConfig();
  }

  adminManageVendor({ vendorId, status = null, verificationStatus = null, vehicleVerified = null, actorContext }) {
    this.cabService.assertAdmin(actorContext);
    const sets = ["updated_at = datetime('now')"];
    const params = [];
    if (status && ['active', 'suspended'].includes(status)) {
      sets.push('status = ?');
      params.push(status);
    }
    if (verificationStatus && ['verified', 'pending', 'rejected'].includes(verificationStatus)) {
      sets.push('verification_status = ?');
      params.push(verificationStatus);
    }
    if (typeof vehicleVerified === 'boolean') {
      sets.push('vehicle_verified = ?');
      params.push(vehicleVerified ? 1 : 0);
    }
    params.push(vendorId);
    this.db.execute(`UPDATE vendor_accounts SET ${sets.join(', ')} WHERE id = ?`, params);
    return this.db.queryOne('SELECT * FROM vendor_accounts WHERE id = ?', [vendorId]);
  }

  adminProcessRefund({ rideId, refundStatus = 'refunded', refundAmountINR = null, notes = '', actorContext }) {
    this.cabService.assertAdmin(actorContext);
    const ride = this.db.queryOne('SELECT * FROM cab_rides WHERE id = ? OR ride_reference = ?', [rideId, rideId]);
    if (!ride) throw new Error('Booking not found');
    const amt = refundAmountINR !== null && refundAmountINR !== undefined ? Number(refundAmountINR) : Number(ride.deposit_amount_inr || 0);
    const mktStatus = refundStatus === 'refunded' ? 'REFUNDED' : 'REFUND_PENDING';
    const payStatus = refundStatus === 'refunded' ? 'refunded' : 'refund_pending';
    this.db.execute(`
      UPDATE cab_rides
      SET refund_status = ?, refund_amount_inr = ?, refund_notes = ?,
          payment_status = ?, marketplace_status = ?, updated_at = datetime('now')
      WHERE id = ?
    `, [refundStatus, amt, String(notes || '').trim().slice(0, 300), payStatus, mktStatus, ride.id]);
    return this.cabService.formatRide(this.db.queryOne('SELECT * FROM cab_rides WHERE id = ?', [ride.id]), { revealCustomerPii: true });
  }
}

module.exports = { CabMarketplaceService };
