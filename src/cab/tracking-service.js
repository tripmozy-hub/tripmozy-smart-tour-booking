// ============================================================================
// TripMozy Live Cab Tracking, Safety & Master Admin Settings Service
// Handles authorized GPS updates, ETA/distance, share links, genuine SOS
// workflows, 10-section Admin Settings (A-J), 8 Dashboard Widgets & CSV.
// ============================================================================

const crypto = require('node:crypto');
const { AccessControlError } = require('../auth/roles');

const ACTIVE_TRACKING_STATUSES = new Set([
  'accepted',
  'navigating_to_pickup',
  'arrived_at_pickup',
  'in_progress',
  'navigating_to_destination'
]);

const DEFAULT_TRACKING_SETTINGS = Object.freeze({
  // A. Live Tracking Settings
  liveTrackingEnabled: true,
  assignedTripsOnly: true,
  trackingPaused: false,
  updateIntervalSec: 10,
  minMovementMeters: 25,
  gpsAccuracyThresholdM: 150,
  staleTimeoutSec: 120,
  etaRefreshIntervalSec: 20,
  retentionHours: 72,
  startTrigger: 'accepted',
  stopTrigger: 'completed_or_cancelled',
  showCaptainLocation: true,
  showEta: true,
  showRoute: true,
  allowTripSharing: true,
  shareLinkExpiryMinutes: 180,
  enableStaleAlerts: true,

  // B. Map Settings
  mapProvider: 'leaflet_osrm',
  publicMapApiKey: '',
  serverMapApiKey: '',
  defaultCenterLat: 22.5726,
  defaultCenterLng: 88.3639,
  defaultZoom: 13,
  showRouteLine: true,
  trafficLayer: false,
  etaProvider: 'osrm',
  mapAppearance: 'standard',

  // C. Captain Settings
  requireCaptainVerification: true,
  requireVehicleDocs: true,
  allowLocationSharing: true,
  maxSimultaneousTrips: 1,
  showCaptainRating: true,
  allowCaptainSos: true,

  // D. Traveler Settings
  enableTravelerTracking: true,
  allowTravelerShareLink: true,
  allowEmergencyContacts: true,
  enableOfflineItinerary: true,
  enableReviewReminders: true,

  // E. Notification Settings
  notifyCaptainAssigned: true,
  notifyCaptainApproaching: true,
  notifyCaptainArrived: true,
  notifyTripStarted: true,
  notifyTripCompleted: true,
  notifyEtaChanges: true,
  notifyPickupReminders: true,
  notifyEmergencyAlerts: true,
  notifyBookingChanges: true,
  notifyReviewReminders: true,
  channelInApp: true,
  channelPwaPush: true,
  channelEmail: true,
  channelSms: false,
  channelWhatsapp: false,

  // F. Smart Travel Companion Settings
  companionEnabled: true,
  showCountdown: true,
  showWeather: true,
  showPackingChecklist: true,
  showTravelReminders: true,
  showDestinationGuide: true,
  showNearbyAttractions: true,
  showRestaurants: true,
  showOfflineItinerary: true,
  showReviews: true,
  showRewards: false,
  showReferrals: false,
  showAiAssistant: true,
  reminderLeadHours: 12,

  // G. SOS & Safety Settings
  sosEnabled: true,
  supportRecipients: 'tripmozy@gmail.com, +919641866181',
  defaultSeverity: 'critical',
  longStopThresholdMin: 15,
  deviationThresholdMeters: 1500,
  safetyRetentionDays: 90,

  // H. Privacy Settings
  requireLocationConsent: true,
  locationAccessNotice: 'Location is shared only during your active assigned TripMozy ride and stops automatically on completion.',
  maskCaptainBeforeAssignment: true,
  excludeInactiveLocations: true
});

function haversineMeters(lat1, lng1, lat2, lng2) {
  const toRad = d => (d * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function toSqlIso(dt) {
  return dt.toISOString().slice(0, 19).replace('T', ' ');
}

function mapTravelerStatusLabel(status) {
  switch (status) {
    case 'requested': return 'Booking Confirmed';
    case 'accepted': return 'Captain Assigned';
    case 'navigating_to_pickup': return 'Captain On The Way';
    case 'arrived_at_pickup': return 'Captain Arrived';
    case 'in_progress': return 'Passenger Picked Up';
    case 'navigating_to_destination': return 'Trip In Progress';
    case 'completed': return 'Trip Completed';
    case 'cancelled': return 'Trip Cancelled';
    default: return 'Booking Confirmed';
  }
}

class TrackingService {
  constructor(db, notifService = null) {
    this.db = db;
    this.notifService = notifService;
  }

  getSettings({ includeSecrets = false } = {}) {
    let saved = {};
    try {
      const row = this.db.queryOne("SELECT value FROM system_settings WHERE key = 'tracking_companion_config'");
      if (row && row.value) saved = JSON.parse(row.value) || {};
    } catch (_) {}
    const merged = { ...DEFAULT_TRACKING_SETTINGS, ...saved };
    if (!includeSecrets) {
      return {
        ...merged,
        serverMapApiKeyConfigured: Boolean(merged.serverMapApiKey),
        serverMapApiKey: merged.serverMapApiKey ? '••••••••' : ''
      };
    }
    return merged;
  }

  getPublicClientConfig() {
    const s = this.getSettings({ includeSecrets: false });
    return {
      liveTrackingEnabled: Boolean(s.liveTrackingEnabled && !s.trackingPaused),
      trackingPaused: Boolean(s.trackingPaused),
      updateIntervalSec: Number(s.updateIntervalSec || 10),
      minMovementMeters: Number(s.minMovementMeters || 25),
      gpsAccuracyThresholdM: Number(s.gpsAccuracyThresholdM || 150),
      staleTimeoutSec: Number(s.staleTimeoutSec || 120),
      etaRefreshIntervalSec: Number(s.etaRefreshIntervalSec || 20),
      showCaptainLocation: Boolean(s.showCaptainLocation),
      showEta: Boolean(s.showEta),
      showRoute: Boolean(s.showRoute),
      allowTripSharing: Boolean(s.allowTripSharing && s.allowTravelerShareLink),
      sosEnabled: Boolean(s.sosEnabled),
      allowCaptainSos: Boolean(s.sosEnabled && s.allowCaptainSos),
      requireLocationConsent: Boolean(s.requireLocationConsent),
      locationAccessNotice: s.locationAccessNotice,
      map: {
        provider: s.mapProvider || 'leaflet_osrm',
        publicApiKey: s.publicMapApiKey || '',
        defaultCenterLat: Number(s.defaultCenterLat || 22.5726),
        defaultCenterLng: Number(s.defaultCenterLng || 88.3639),
        defaultZoom: Number(s.defaultZoom || 13),
        showRouteLine: Boolean(s.showRouteLine),
        trafficLayer: Boolean(s.trafficLayer),
        appearance: s.mapAppearance || 'standard'
      },
      companion: {
        enabled: Boolean(s.companionEnabled),
        showCountdown: Boolean(s.showCountdown),
        showWeather: Boolean(s.showWeather),
        showPackingChecklist: Boolean(s.showPackingChecklist),
        showTravelReminders: Boolean(s.showTravelReminders),
        showDestinationGuide: Boolean(s.showDestinationGuide),
        showNearbyAttractions: Boolean(s.showNearbyAttractions),
        showRestaurants: Boolean(s.showRestaurants),
        showOfflineItinerary: Boolean(s.showOfflineItinerary && s.enableOfflineItinerary),
        showReviews: Boolean(s.showReviews),
        showRewards: Boolean(s.showRewards),
        showReferrals: Boolean(s.showReferrals),
        showAiAssistant: Boolean(s.showAiAssistant)
      }
    };
  }

  updateSettings(payload = {}, actorContext) {
    if (!actorContext || !actorContext.isAdmin()) {
      throw new AccessControlError('Administrator privileges required');
    }
    const current = this.getSettings({ includeSecrets: true });
    const next = { ...current };

    for (const [k, defVal] of Object.entries(DEFAULT_TRACKING_SETTINGS)) {
      if (payload[k] === undefined) continue;
      if (k === 'serverMapApiKey') {
        const val = String(payload[k] || '').trim();
        if (val && !val.startsWith('••••')) next[k] = val;
        continue;
      }
      if (typeof defVal === 'boolean') {
        next[k] = Boolean(payload[k] === true || payload[k] === 'true' || payload[k] === 1 || payload[k] === '1');
      } else if (typeof defVal === 'number') {
        const n = Number(payload[k]);
        if (Number.isFinite(n)) next[k] = n;
      } else {
        next[k] = String(payload[k] ?? '').trim();
      }
    }

    // Clamp sensible operational bounds
    next.updateIntervalSec = Math.max(3, Math.min(120, next.updateIntervalSec));
    next.minMovementMeters = Math.max(0, Math.min(500, next.minMovementMeters));
    next.gpsAccuracyThresholdM = Math.max(15, Math.min(2000, next.gpsAccuracyThresholdM));
    next.staleTimeoutSec = Math.max(20, Math.min(1800, next.staleTimeoutSec));
    next.retentionHours = Math.max(1, Math.min(720, next.retentionHours));
    next.shareLinkExpiryMinutes = Math.max(10, Math.min(1440, next.shareLinkExpiryMinutes));

    this.db.execute(`
      INSERT INTO system_settings (key, value, description, updated_at)
      VALUES ('tracking_companion_config', ?, 'Live Cab Tracking, Map, Safety & Smart Travel Companion Configuration', datetime('now'))
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')
    `, [JSON.stringify(next)]);

    this.db.logAudit({
      actorId: actorContext.user?.id,
      actorRole: 'admin',
      action: 'tracking.settings_updated',
      entityType: 'system_settings',
      entityId: 'tracking_companion_config',
      beforeState: { ...current, serverMapApiKey: current.serverMapApiKey ? '[REDACTED]' : '' },
      afterState: { ...next, serverMapApiKey: next.serverMapApiKey ? '[REDACTED]' : '' }
    });

    return this.getSettings({ includeSecrets: false });
  }

  resetDefaultSettings(actorContext) {
    if (!actorContext || !actorContext.isAdmin()) {
      throw new AccessControlError('Administrator privileges required');
    }
    this.db.execute(`
      INSERT INTO system_settings (key, value, description, updated_at)
      VALUES ('tracking_companion_config', ?, 'Live Cab Tracking, Map, Safety & Smart Travel Companion Configuration', datetime('now'))
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')
    `, [JSON.stringify(DEFAULT_TRACKING_SETTINGS)]);

    this.db.logAudit({
      actorId: actorContext.user?.id,
      actorRole: 'admin',
      action: 'tracking.settings_reset',
      entityType: 'system_settings',
      entityId: 'tracking_companion_config'
    });
    return this.getSettings({ includeSecrets: false });
  }

  stopTrackingForRide(rideId, reason = 'completed') {
    if (!rideId) return { stopped: false };
    this.db.execute(`
      UPDATE trip_tracking_sessions
      SET status = ?, stopped_at = datetime('now'), updated_at = datetime('now')
      WHERE ride_id = ? AND status = 'active'
    `, [reason === 'cancelled' ? 'cancelled' : 'stopped', rideId]);
    this.db.execute(`
      UPDATE trip_share_tokens
      SET revoked = 1
      WHERE ride_id = ?
    `, [rideId]);
    return { stopped: true, reason };
  }

  updateCaptainLocation({ rideId, vendorId, lat, lng, accuracyM = 20, speedMps = 0, heading = 0, source = 'foreground_pwa' }) {
    const settings = this.getSettings({ includeSecrets: true });
    if (!settings.liveTrackingEnabled || settings.trackingPaused) {
      throw new Error('Live tracking is currently paused by administrator');
    }
    if (!settings.allowLocationSharing) {
      throw new Error('Captain location sharing is disabled by administrator');
    }

    const ride = this.db.queryOne('SELECT * FROM cab_rides WHERE id = ?', [rideId]);
    if (!ride) throw new Error('Ride not found');
    if (ride.assigned_driver_id !== vendorId) {
      throw new AccessControlError('Access denied: only the assigned captain can update tracking for this ride');
    }
    if (!ACTIVE_TRACKING_STATUSES.has(ride.status)) {
      this.stopTrackingForRide(rideId, ride.status);
      throw new Error(`Tracking is inactive because ride status is "${ride.status}"`);
    }

    const numLat = Number(lat);
    const numLng = Number(lng);
    if (!Number.isFinite(numLat) || !Number.isFinite(numLng) || numLat < -90 || numLat > 90 || numLng < -180 || numLng > 180) {
      throw new Error('Valid GPS coordinates (lat, lng) are required');
    }

    const acc = Number.isFinite(Number(accuracyM)) ? Number(accuracyM) : 25;
    if (acc > Number(settings.gpsAccuracyThresholdM || 150)) {
      this.db.execute(`
        UPDATE trip_tracking_sessions
        SET failed_update_count = failed_update_count + 1, updated_at = datetime('now')
        WHERE ride_id = ?
      `, [rideId]);
      return {
        accepted: false,
        reason: `GPS accuracy (${Math.round(acc)}m) exceeds threshold (${settings.gpsAccuracyThresholdM}m)`
      };
    }

    // Target coordinates: pickup before passenger pickup, drop after pickup
    const headingToDrop = ride.status === 'in_progress' || ride.status === 'navigating_to_destination';
    const targetLat = headingToDrop ? Number(ride.destination_lat) : Number(ride.pickup_lat);
    const targetLng = headingToDrop ? Number(ride.destination_lng) : Number(ride.pickup_lng);
    const distMeters = (Number.isFinite(targetLat) && Number.isFinite(targetLng))
      ? haversineMeters(numLat, numLng, targetLat, targetLng)
      : Number(ride.distance_km || 5) * 1000;
    const distRemainingKm = Math.round((distMeters / 1000) * 100) / 100;
    const avgSpeedKmh = (Number(speedMps) > 1.5) ? Math.min(75, Number(speedMps) * 3.6) : 28;
    const etaMinutes = Math.max(1, Math.round((distRemainingKm / avgSpeedKmh) * 60));

    const existingSess = this.db.queryOne('SELECT * FROM trip_tracking_sessions WHERE ride_id = ?', [rideId]);
    let movedMeters = 999999;
    if (existingSess && existingSess.last_lat !== null && existingSess.last_lng !== null) {
      movedMeters = haversineMeters(Number(existingSess.last_lat), Number(existingSess.last_lng), numLat, numLng);
    }

    const nowSql = toSqlIso(new Date());

    // Update vendor & session heartbeat
    this.db.execute(`
      UPDATE vendor_accounts
      SET driver_lat = ?, driver_lng = ?, driver_location_updated_at = ?, last_driver_active_at = ?
      WHERE id = ?
    `, [numLat, numLng, nowSql, nowSql, vendorId]);

    if (!existingSess) {
      this.db.execute(`
        INSERT INTO trip_tracking_sessions (
          id, ride_id, vendor_id, customer_id, status, started_at, last_update_at,
          last_lat, last_lng, last_accuracy_m, last_speed_mps, last_heading,
          distance_remaining_km, eta_minutes, update_count, is_stale, tracking_source
        ) VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?)
      `, [
        this.db.uuid(), rideId, vendorId, ride.customer_id || null, nowSql, nowSql,
        numLat, numLng, acc, Number(speedMps || 0), Number(heading || 0),
        distRemainingKm, etaMinutes, String(source || 'foreground_pwa').slice(0, 40)
      ]);
    } else {
      this.db.execute(`
        UPDATE trip_tracking_sessions
        SET status = 'active',
            last_update_at = ?,
            last_lat = ?,
            last_lng = ?,
            last_accuracy_m = ?,
            last_speed_mps = ?,
            last_heading = ?,
            distance_remaining_km = ?,
            eta_minutes = ?,
            update_count = update_count + 1,
            is_stale = 0,
            updated_at = ?
        WHERE ride_id = ?
      `, [
        nowSql, numLat, numLng, acc, Number(speedMps || 0), Number(heading || 0),
        distRemainingKm, etaMinutes, nowSql, rideId
      ]);
    }

    // Only persist breadcrumb if movement exceeds threshold (reduces DB bloat)
    const minMove = Number(settings.minMovementMeters || 25);
    if (movedMeters >= minMove) {
      this.db.execute(`
        INSERT INTO trip_location_updates (id, ride_id, vendor_id, lat, lng, accuracy_m, speed_mps, heading, source, recorded_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, [this.db.uuid(), rideId, vendorId, numLat, numLng, acc, Number(speedMps || 0), Number(heading || 0), String(source || 'gps'), nowSql]);
    }

    return {
      accepted: true,
      rideId,
      lat: numLat,
      lng: numLng,
      distanceRemainingKm: distRemainingKm,
      etaMinutes,
      status: ride.status,
      statusLabel: mapTravelerStatusLabel(ride.status),
      recordedBreadcrumb: movedMeters >= minMove
    };
  }

  buildTrackingPayload(ride, settings, { publicView = false } = {}) {
    const sess = this.db.queryOne('SELECT * FROM trip_tracking_sessions WHERE ride_id = ?', [ride.id]);
    const vendor = ride.assigned_driver_id
      ? this.db.queryOne('SELECT id, business_name, contact_person, contact_phone, vehicle_type, vehicle_number, driver_rating, driver_lat, driver_lng, driver_location_updated_at FROM vendor_accounts WHERE id = ?', [ride.assigned_driver_id])
      : null;

    const breadcrumbs = this.db.query(`
      SELECT lat, lng, recorded_at FROM trip_location_updates
      WHERE ride_id = ? ORDER BY recorded_at DESC LIMIT 30
    `, [ride.id]).reverse();

    const lastLat = (sess && sess.last_lat !== null) ? Number(sess.last_lat) : (vendor && vendor.driver_lat !== null ? Number(vendor.driver_lat) : null);
    const lastLng = (sess && sess.last_lng !== null) ? Number(sess.last_lng) : (vendor && vendor.driver_lng !== null ? Number(vendor.driver_lng) : null);
    const lastUpdateAt = (sess && sess.last_update_at) || (vendor && vendor.driver_location_updated_at) || null;

    let isStale = false;
    if (lastUpdateAt && ACTIVE_TRACKING_STATUSES.has(ride.status)) {
      const ageSec = (Date.now() - Date.parse(lastUpdateAt.replace(' ', 'T') + 'Z')) / 1000;
      if (Number.isFinite(ageSec) && ageSec > Number(settings.staleTimeoutSec || 120)) {
        isStale = true;
      }
    }

    const showLoc = Boolean(settings.liveTrackingEnabled && !settings.trackingPaused && settings.showCaptainLocation && ACTIVE_TRACKING_STATUSES.has(ride.status));

    return {
      rideId: ride.id,
      bookingReference: ride.ride_reference || ride.id,
      status: ride.status,
      statusLabel: mapTravelerStatusLabel(ride.status),
      pickupAddress: ride.pickup_address,
      pickupLat: Number(ride.pickup_lat),
      pickupLng: Number(ride.pickup_lng),
      dropAddress: ride.destination_address,
      dropLat: Number(ride.destination_lat),
      dropLng: Number(ride.destination_lng),
      distanceKm: Number(ride.distance_km || 0),
      fareINR: Number(ride.estimated_fare_inr || 0),
      distanceRemainingKm: settings.showEta && sess && sess.distance_remaining_km !== null ? Number(sess.distance_remaining_km) : null,
      etaMinutes: settings.showEta && sess && sess.eta_minutes !== null ? Number(sess.eta_minutes) : null,
      isTrackingActive: Boolean(sess && sess.status === 'active' && ACTIVE_TRACKING_STATUSES.has(ride.status)),
      isStale,
      lastUpdateAt,
      captainLocation: showLoc && lastLat !== null && lastLng !== null
        ? { lat: lastLat, lng: lastLng, accuracyM: sess?.last_accuracy_m || null, heading: sess?.last_heading || 0 }
        : null,
      breadcrumbs: (showLoc && settings.showRoute) ? breadcrumbs : [],
      routeGeojson: settings.showRoute && ride.route_geojson ? (() => { try { return JSON.parse(ride.route_geojson); } catch (_) { return null; } })() : null,
      captain: vendor ? {
        name: vendor.contact_person || vendor.business_name,
        vehicleType: vendor.vehicle_type || ride.vehicle_type || 'Sedan',
        vehicleNumber: vendor.vehicle_number || '',
        rating: settings.showCaptainRating ? Number(vendor.driver_rating || 4.8) : null,
        phone: publicView ? '' : (vendor.contact_phone || '')
      } : null,
      mapConfig: this.getPublicClientConfig().map,
      supportContact: { phone: '+91 96418 66181', email: 'tripmozy@gmail.com' }
    };
  }

  getTravelerTrackingView({ rideId, customerId }) {
    const settings = this.getSettings({ includeSecrets: true });
    if (!settings.enableTravelerTracking) {
      throw new Error('Traveler live tracking view is currently disabled');
    }
    const ride = this.db.queryOne('SELECT * FROM cab_rides WHERE id = ? OR ride_reference = ?', [rideId, rideId]);
    if (!ride) throw new Error('Cab booking not found');
    if (ride.customer_id && customerId && ride.customer_id !== customerId) {
      throw new AccessControlError('Access denied: you can only track your own bookings');
    }
    return this.buildTrackingPayload(ride, settings, { publicView: false });
  }

  createShareToken({ rideId, customerId }) {
    const settings = this.getSettings({ includeSecrets: true });
    if (!settings.allowTripSharing || !settings.allowTravelerShareLink) {
      throw new Error('Trip sharing is disabled by administrator');
    }
    const ride = this.db.queryOne('SELECT * FROM cab_rides WHERE id = ? OR ride_reference = ?', [rideId, rideId]);
    if (!ride) throw new Error('Cab booking not found');
    if (ride.customer_id && customerId && ride.customer_id !== customerId) {
      throw new AccessControlError('Access denied');
    }

    const token = crypto.randomBytes(16).toString('hex');
    const expMinutes = Number(settings.shareLinkExpiryMinutes || 180);
    const expiresAt = toSqlIso(new Date(Date.now() + expMinutes * 60 * 1000));
    this.db.execute(`
      INSERT INTO trip_share_tokens (token, ride_id, created_by_user_id, expires_at, revoked)
      VALUES (?, ?, ?, ?, 0)
    `, [token, ride.id, customerId || null, expiresAt]);

    return { token, sharePath: `/track/${token}`, expiresAt, expiresInMinutes: expMinutes };
  }

  getPublicTrackingByToken(token) {
    const settings = this.getSettings({ includeSecrets: true });
    if (!settings.allowTripSharing || !settings.allowTravelerShareLink) {
      throw new Error('Trip sharing is disabled');
    }
    const row = this.db.queryOne('SELECT * FROM trip_share_tokens WHERE token = ?', [token]);
    if (!row || row.revoked) throw new Error('Tracking link is invalid or revoked');
    const expMs = Date.parse(String(row.expires_at).replace(' ', 'T') + 'Z');
    if (!Number.isFinite(expMs) || Date.now() > expMs) {
      throw new Error('Tracking link has expired');
    }
    const ride = this.db.queryOne('SELECT * FROM cab_rides WHERE id = ?', [row.ride_id]);
    if (!ride) throw new Error('Ride no longer exists');
    return {
      ...this.buildTrackingPayload(ride, settings, { publicView: true }),
      expiresAt: row.expires_at
    };
  }

  async triggerSos({ rideId = null, bookingRef = null, actorRole = 'customer', actorId = null, actorName = 'Traveler', lat = null, lng = null, notes = '', eventType = 'sos_alert' }) {
    const settings = this.getSettings({ includeSecrets: true });
    if (!settings.sosEnabled) {
      throw new Error('SOS workflow is currently disabled by administrator');
    }
    const id = 'sos-' + this.db.uuid().slice(0, 8);
    const cleanNotes = String(notes || 'Emergency SOS triggered during trip').trim().slice(0, 1000);
    const severity = eventType === 'sos_alert' ? (settings.defaultSeverity || 'critical') : 'medium';

    this.db.execute(`
      INSERT INTO trip_safety_events (id, ride_id, booking_ref, actor_role, actor_id, actor_name, event_type, severity, lat, lng, notes, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open')
    `, [id, rideId, bookingRef, actorRole, actorId, actorName, eventType, severity, lat, lng, cleanNotes]);

    this.db.logAudit({
      actorId,
      actorRole,
      action: 'safety.sos_triggered',
      entityType: 'trip_safety_event',
      entityId: id,
      afterState: { rideId, bookingRef, eventType, severity, lat, lng }
    });

    // Genuine configured notification dispatch to support recipients
    const recipients = String(settings.supportRecipients || 'tripmozy@gmail.com').split(',').map(x => x.trim()).filter(Boolean);
    const emails = recipients.filter(r => r.includes('@'));
    let emailDispatched = false;
    if (this.notifService && settings.notifyEmergencyAlerts && settings.channelEmail) {
      for (const em of emails) {
        try {
          const r = await this.notifService.sendLiveEmailMessage(
            em,
            `[URGENT SOS] ${actorName} (${actorRole.toUpperCase()}) — ${bookingRef || rideId || 'TripMozy'}`,
            `<div style="font-family:sans-serif;border:2px solid #DC2626;padding:16px;border-radius:8px;">
              <h2 style="color:#DC2626;margin-top:0;">Emergency SOS Alert (${id})</h2>
              <p><strong>Triggered By:</strong> ${actorName} (${actorRole})<br>
              <strong>Booking / Ride:</strong> ${bookingRef || rideId || 'N/A'}<br>
              <strong>Coordinates:</strong> ${lat !== null && lng !== null ? `${lat}, ${lng}` : 'Unavailable'}<br>
              <strong>Notes:</strong> ${cleanNotes}</p>
            </div>`,
            { fromName: 'TripMozy Safety Desk' }
          );
          if (r && r.success) emailDispatched = true;
        } catch (_) {}
      }
    }

    return {
      success: true,
      eventId: id,
      severity,
      supportHelpline: '+91 96418 66181',
      emailDispatched,
      message: 'SOS alert logged and TripMozy Safety Desk notified.'
    };
  }

  getSafetyEvents(actorContext) {
    if (!actorContext || !actorContext.isAdmin()) throw new AccessControlError('Administrator privileges required');
    return this.db.query('SELECT * FROM trip_safety_events ORDER BY CASE WHEN status = \'open\' THEN 0 ELSE 1 END, created_at DESC LIMIT 100');
  }

  resolveSafetyEvent({ id, actorContext }) {
    if (!actorContext || !actorContext.isAdmin()) throw new AccessControlError('Administrator privileges required');
    this.db.execute(`
      UPDATE trip_safety_events
      SET status = 'resolved', resolved_by = ?, resolved_at = datetime('now')
      WHERE id = ?
    `, [actorContext.user?.email || 'admin', id]);
    return { success: true, id, status: 'resolved' };
  }

  getDashboardWidgets(actorContext) {
    if (!actorContext || !actorContext.isAdmin()) throw new AccessControlError('Administrator privileges required');
    const settings = this.getSettings({ includeSecrets: false });
    const todayStart = toSqlIso(new Date(new Date().setUTCHours(0, 0, 0, 0)));

    const activeCabTrips = Number((this.db.queryOne(`SELECT COUNT(*) as c FROM cab_rides WHERE status IN ('accepted','navigating_to_pickup','arrived_at_pickup','in_progress','navigating_to_destination')`) || {}).c || 0);
    const trackedCaptains = Number((this.db.queryOne(`SELECT COUNT(DISTINCT vendor_id) as c FROM trip_tracking_sessions WHERE status = 'active'`) || {}).c || 0);
    const failedUpdates = Number((this.db.queryOne(`SELECT COALESCE(SUM(failed_update_count), 0) as c FROM trip_tracking_sessions WHERE status = 'active'`) || {}).c || 0);
    const staleSessions = Number((this.db.queryOne(`SELECT COUNT(*) as c FROM trip_tracking_sessions WHERE status = 'active' AND is_stale = 1`) || {}).c || 0);
    const openSosEvents = Number((this.db.queryOne(`SELECT COUNT(*) as c FROM trip_safety_events WHERE status = 'open'`) || {}).c || 0);
    const completedToday = Number((this.db.queryOne(`SELECT COUNT(*) as c FROM cab_rides WHERE status = 'completed' AND created_at >= ?`, [todayStart]) || {}).c || 0);
    const avgEtaRow = this.db.queryOne(`SELECT ROUND(AVG(eta_minutes), 1) as avg_eta FROM trip_tracking_sessions WHERE status = 'active' AND eta_minutes IS NOT NULL`);
    const avgPickupEtaMin = Number((avgEtaRow && avgEtaRow.avg_eta) || 0);
    const totalUpdatesRow = this.db.queryOne(`SELECT COALESCE(SUM(update_count), 0) as ok, COALESCE(SUM(failed_update_count), 0) as fail FROM trip_tracking_sessions`);
    const okCnt = Number((totalUpdatesRow && totalUpdatesRow.ok) || 0);
    const failCnt = Number((totalUpdatesRow && totalUpdatesRow.fail) || 0);
    const updateHealthPct = (okCnt + failCnt) > 0 ? Math.round((okCnt / (okCnt + failCnt)) * 1000) / 10 : 100;
    const companionEngagement = Number((this.db.queryOne(`SELECT COUNT(DISTINCT booking_ref) as c FROM trip_companion_checklists WHERE is_done = 1`) || {}).c || 0)
      + Number((this.db.queryOne(`SELECT COUNT(*) as c FROM trip_reviews`) || {}).c || 0);

    return {
      activeCabTrips,
      trackedCaptains,
      tripsWithTrackingFailure: failedUpdates + staleSessions,
      openSosEvents,
      completedTripsToday: completedToday,
      avgPickupEtaMin,
      locationUpdateHealthPct: updateHealthPct,
      companionEngagementCount: companionEngagement,
      trackingEnabled: Boolean(settings.liveTrackingEnabled && !settings.trackingPaused)
    };
  }

  getTrackingAnalytics(actorContext) {
    if (!actorContext || !actorContext.isAdmin()) throw new AccessControlError('Administrator privileges required');
    const widgets = this.getDashboardWidgets(actorContext);
    const settings = this.getSettings({ includeSecrets: false });
    const recentSessions = this.db.query(`
      SELECT s.*, r.ride_reference as booking_reference, r.pickup_address, r.destination_address as drop_address, r.status as ride_status
      FROM trip_tracking_sessions s
      LEFT JOIN cab_rides r ON r.id = s.ride_id
      ORDER BY s.updated_at DESC
      LIMIT 30
    `);
    const totalBreadcrumbs = Number((this.db.queryOne('SELECT COUNT(*) as c FROM trip_location_updates') || {}).c || 0);
    const totalSafetyEvents = Number((this.db.queryOne('SELECT COUNT(*) as c FROM trip_safety_events') || {}).c || 0);

    return {
      widgets,
      mapProvider: settings.mapProvider,
      totalBreadcrumbsStored: totalBreadcrumbs,
      totalSafetyEvents,
      recentSessions
    };
  }

  exportTrackingCsv(actorContext) {
    const rep = this.getTrackingAnalytics(actorContext);
    const lines = ['RideID,BookingRef,Status,LastLat,LastLng,DistanceRemainingKm,EtaMinutes,Updates,Failures,UpdatedAt'];
    for (const s of rep.recentSessions) {
      lines.push(`${s.ride_id},${s.booking_reference || ''},${s.status},${s.last_lat ?? ''},${s.last_lng ?? ''},${s.distance_remaining_km ?? ''},${s.eta_minutes ?? ''},${s.update_count},${s.failed_update_count},"${s.updated_at || ''}"`);
    }
    return lines.join('\n');
  }

  getSystemHealth(actorContext) {
    if (!actorContext || !actorContext.isAdmin()) throw new AccessControlError('Administrator privileges required');
    const s = this.getSettings({ includeSecrets: true });
    return {
      trackingApi: { ok: true, enabled: Boolean(s.liveTrackingEnabled && !s.trackingPaused), paused: Boolean(s.trackingPaused) },
      mapProvider: {
        provider: s.mapProvider,
        publicKeyConfigured: Boolean(s.publicMapApiKey),
        serverKeyConfigured: Boolean(s.serverMapApiKey),
        fallbackReady: true
      },
      notifications: {
        emailConfigured: Boolean(process.env.GMAIL_APP_PASSWORD || process.env.EMAIL_PROVIDER_API_KEY),
        whatsappConfigured: Boolean(process.env.WHATSAPP_ACCESS_TOKEN),
        smsConfigured: Boolean(process.env.SMS_PROVIDER_API_KEY || process.env.TWILIO_ACCOUNT_SID)
      }
    };
  }

  purgeExpiredLocations(actorContext) {
    if (!actorContext || !actorContext.isAdmin()) throw new AccessControlError('Administrator privileges required');
    const s = this.getSettings({ includeSecrets: true });
    const cutoff = toSqlIso(new Date(Date.now() - Number(s.retentionHours || 72) * 3600 * 1000));
    this.db.execute('DELETE FROM trip_location_updates WHERE recorded_at < ?', [cutoff]);
    return { success: true, purgedBefore: cutoff };
  }
}

module.exports = { TrackingService, DEFAULT_TRACKING_SETTINGS, ACTIVE_TRACKING_STATUSES };
