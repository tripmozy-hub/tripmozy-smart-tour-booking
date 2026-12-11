// ============================================================================
// TripMozy Cab Captain Service
// Manages Cab Captain profiles, availability, ride lifecycle & earnings
// ============================================================================

const crypto = require('node:crypto');
const { AccessControlError } = require('../auth/roles');

const VALID_RIDE_TRANSITIONS = {
  requested: ['assigned', 'accepted', 'cancelled'],
  assigned: ['accepted', 'cancelled'],
  accepted: ['in_progress', 'cancelled'],
  in_progress: ['completed'],
  completed: [],
  cancelled: []
};

class CaptainService {
  constructor(db, notifService = null) {
    this.db = db;
    this.notifService = notifService;
  }

  static generateRideReference() {
    const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const rand = crypto.randomBytes(2).toString('hex').toUpperCase();
    return `TM-CAB-${today}-${rand}`;
  }

  getCaptainProfile(captainId, actorContext = null) {
    const captain = this.db.queryOne(`
      SELECT c.*, u.status as user_status, u.is_email_verified, u.is_phone_verified
      FROM cab_captains c
      JOIN user_profiles u ON c.user_id = u.id
      WHERE c.id = ?
    `, [captainId]);

    if (!captain) return null;
    if (actorContext && !actorContext.isAdmin() && actorContext.captainId !== captain.id) {
      throw new AccessControlError('Not authorized to access another Cab Captain profile');
    }
    return captain;
  }

  updateCaptainProfile(captainId, payload = {}, actorContext = null) {
    const captain = this.getCaptainProfile(captainId, actorContext);
    if (!captain) throw new Error('Cab Captain profile not found');

    const updates = [];
    const params = [];

    if (payload.fullName && String(payload.fullName).trim().length >= 2) {
      updates.push('full_name = ?');
      params.push(String(payload.fullName).trim());
    }
    if (payload.city && String(payload.city).trim()) {
      updates.push('city = ?');
      params.push(String(payload.city).trim());
    }
    if (payload.vehicleType && String(payload.vehicleType).trim()) {
      updates.push('vehicle_type = ?');
      params.push(String(payload.vehicleType).trim());
    }
    if (payload.vehicleModel !== undefined) {
      updates.push('vehicle_model = ?');
      params.push(String(payload.vehicleModel || '').trim());
    }
    if (payload.vehicleNumber !== undefined) {
      updates.push('vehicle_number = ?');
      params.push(String(payload.vehicleNumber || '').trim().toUpperCase());
    }
    if (payload.licenseNumber !== undefined) {
      updates.push('license_number = ?');
      params.push(String(payload.licenseNumber || '').trim().toUpperCase());
    }
    if (payload.availabilityStatus) {
      const normalizedAvail = payload.availabilityStatus === 'available' ? 'online' : payload.availabilityStatus;
      if (['online', 'offline', 'on_trip'].includes(normalizedAvail)) {
        updates.push('availability_status = ?');
        params.push(normalizedAvail);
      }
    }

    if (updates.length > 0) {
      updates.push("updated_at = datetime('now')");
      params.push(captainId);
      this.db.execute(`UPDATE cab_captains SET ${updates.join(', ')} WHERE id = ?`, params);
    }

    return this.getCaptainProfile(captainId, actorContext);
  }

  setAvailability(captainId, availabilityStatus, actorContext = null) {
    const normalized = availabilityStatus === 'available' ? 'online' : availabilityStatus;
    if (!['online', 'offline', 'on_trip'].includes(normalized)) {
      throw new Error('Invalid availability status');
    }
    return this.updateCaptainProfile(captainId, { availabilityStatus: normalized }, actorContext);
  }

  listCustomerRides(customerId, actorContext = null) {
    if (!customerId) return [];
    if (actorContext && !actorContext.isAdmin() && actorContext.user?.id !== customerId) {
      throw new AccessControlError('Not authorized to view another customer rides');
    }
    return this.db.query(`
      SELECT r.*, c.full_name as captain_name, c.phone as captain_phone,
             c.vehicle_type as captain_vehicle_type, c.vehicle_model as captain_vehicle_model, c.vehicle_number as captain_vehicle_number
      FROM cab_rides r
      LEFT JOIN cab_captains c ON r.captain_id = c.id
      WHERE r.customer_id = ?
      ORDER BY r.created_at DESC
      LIMIT 50
    `, [customerId]);
  }

  // Create a ride request (by Customer or Admin)
  createRideRequest({
    customerId = null,
    bookingId = null,
    captainId = null,
    pickupLocation,
    dropLocation,
    pickupDatetime,
    vehicleType = 'Sedan',
    fareINR,
    passengerName = null,
    passengerPhone = null,
    notes = ''
  }) {
    if (!pickupLocation || String(pickupLocation).trim().length < 2) {
      throw new Error('Pickup location is required');
    }
    if (!dropLocation || String(dropLocation).trim().length < 2) {
      throw new Error('Drop location is required');
    }
    const fareNum = Number(fareINR);
    if (!Number.isFinite(fareNum) || fareNum <= 0) {
      throw new Error('Valid positive fare in INR is required');
    }

    const farePaise = Math.round(fareNum * 100);
    const commissionPaise = Math.round(farePaise * 0.15); // 15% platform fee
    const captainPayoutPaise = farePaise - commissionPaise;
    const rideId = this.db.uuid();
    const rideRef = CaptainService.generateRideReference();
    const status = captainId ? 'assigned' : 'requested';

    let validCustomerId = customerId;
    if (validCustomerId && !this.db.queryOne('SELECT id FROM user_profiles WHERE id = ?', [validCustomerId])) {
      validCustomerId = null;
    }

    this.db.execute(`
      INSERT INTO cab_rides (
        id, ride_reference, booking_id, customer_id, captain_id,
        pickup_location, drop_location, pickup_datetime, vehicle_type,
        fare_paise, commission_paise, captain_payout_paise,
        payment_status, status, passenger_name, passenger_phone, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)
    `, [
      rideId, rideRef, bookingId || null, validCustomerId, captainId || null,
      String(pickupLocation).trim(), String(dropLocation).trim(),
      pickupDatetime || new Date(Date.now() + 3600000).toISOString(),
      String(vehicleType || 'Sedan').trim(),
      farePaise, commissionPaise, captainPayoutPaise,
      status, passengerName || 'Traveler', passengerPhone || '', String(notes || '').trim()
    ]);

    return this.db.queryOne('SELECT * FROM cab_rides WHERE id = ?', [rideId]);
  }

  getCaptainDashboardData(captainId, actorContext = null) {
    const captain = this.getCaptainProfile(captainId, actorContext);
    if (!captain) throw new Error('Cab Captain profile not found');

    // Assigned/owned rides for this captain + open pool rides matching requested state
    const ownRides = this.db.query(`
      SELECT r.*, u.display_name as customer_name
      FROM cab_rides r
      LEFT JOIN user_profiles u ON r.customer_id = u.id
      WHERE r.captain_id = ?
      ORDER BY r.created_at DESC
    `, [captainId]);

    const openPoolRides = captain.verification_status === 'verified' && captain.status === 'active'
      ? this.db.query(`
          SELECT r.*, u.display_name as customer_name
          FROM cab_rides r
          LEFT JOIN user_profiles u ON r.customer_id = u.id
          WHERE r.captain_id IS NULL AND r.status = 'requested'
          ORDER BY r.created_at DESC
          LIMIT 25
        `)
      : [];

    // Mask passenger phone on open pool rides until accepted
    const sanitizedPool = openPoolRides.map(r => ({
      ...r,
      passenger_phone: 'Hidden until accepted',
      passenger_name: (r.passenger_name || r.customer_name || 'Traveler').split(' ')[0] + ' (Verified)'
    }));

    const completedRides = ownRides.filter(r => r.status === 'completed');
    const totalEarningsINR = completedRides.reduce((sum, r) => sum + ((r.captain_payout_paise || 0) / 100), 0);
    const grossCompletedINR = completedRides.reduce((sum, r) => sum + ((r.fare_paise || 0) / 100), 0);
    const activeRides = ownRides.filter(r => ['accepted', 'in_progress'].includes(r.status));
    const assignedRides = ownRides.filter(r => r.status === 'assigned');
    const cancelledRides = ownRides.filter(r => r.status === 'cancelled');

    const profileFields = [captain.full_name, captain.phone, captain.city, captain.vehicle_type, captain.vehicle_model, captain.vehicle_number, captain.license_number];
    const completedCount = profileFields.filter(v => Boolean(v && String(v).trim())).length;
    captain.profileCompletionPercent = Math.round((completedCount / profileFields.length) * 100);

    return {
      captain,
      stats: {
        openRequests: sanitizedPool.length + assignedRides.length,
        activeTrips: activeRides.length,
        completedTrips: completedRides.length,
        cancelledTrips: cancelledRides.length,
        totalEarningsINR
      },
      earnings: {
        totalCompletedINR: totalEarningsINR,
        grossCompletedINR,
        completedCount: completedRides.length
      },
      rides: {
        openRequests: sanitizedPool,
        assigned: assignedRides,
        active: activeRides,
        completed: completedRides,
        cancelled: cancelledRides
      },
      openRides: sanitizedPool,
      myRides: ownRides
    };
  }

  acceptRide(rideId, captainId, actorContext = null) {
    const captain = this.getCaptainProfile(captainId, actorContext);
    if (!captain) throw new Error('Cab Captain profile not found');
    if (captain.status !== 'active' || captain.verification_status !== 'verified') {
      throw new AccessControlError('Only active verified Cab Captains can accept rides');
    }

    return this.db.transaction((tx) => {
      const ride = tx.queryOne('SELECT * FROM cab_rides WHERE id = ?', [rideId]);
      if (!ride) throw new Error('Ride not found');

      if (ride.captain_id && ride.captain_id !== captainId) {
        const err = new Error('This ride has already been claimed by another Cab Captain');
        err.statusCode = 409;
        throw err;
      }

      if (ride.status === 'accepted' && ride.captain_id === captainId) {
        return { idempotent: true, ride };
      }

      if (!['requested', 'assigned'].includes(ride.status)) {
        const err = new Error(`Ride cannot be accepted in status '${ride.status}'`);
        err.statusCode = 409;
        throw err;
      }

      const res = tx.execute(`
        UPDATE cab_rides
        SET captain_id = ?, status = 'accepted', accepted_at = datetime('now'), updated_at = datetime('now')
        WHERE id = ? AND status IN ('requested', 'assigned') AND (captain_id IS NULL OR captain_id = ?)
      `, [captainId, rideId, captainId]);

      if (!res || res.changes === 0) {
        const err = new Error('Ride was claimed concurrently by another Cab Captain');
        err.statusCode = 409;
        throw err;
      }

      tx.execute("UPDATE cab_captains SET availability_status = 'on_trip', updated_at = datetime('now') WHERE id = ?", [captainId]);
      tx.logAudit({
        actorId: actorContext?.user?.id || captain.user_id,
        actorRole: 'cab_captain',
        action: 'captain.accept_ride',
        entityType: 'cab_ride',
        entityId: rideId,
        afterState: { captainId, status: 'accepted' }
      });

      return { success: true, ride: tx.queryOne('SELECT * FROM cab_rides WHERE id = ?', [rideId]) };
    });
  }

  rejectRide(rideId, captainId, reason = 'unavailable', actorContext = null) {
    const captain = this.getCaptainProfile(captainId, actorContext);
    if (!captain) throw new Error('Cab Captain profile not found');

    return this.db.transaction((tx) => {
      const ride = tx.queryOne('SELECT * FROM cab_rides WHERE id = ?', [rideId]);
      if (!ride) throw new Error('Ride not found');
      if (ride.captain_id && ride.captain_id !== captainId && !actorContext?.isAdmin()) {
        throw new AccessControlError('Not authorized to reject another Cab Captain ride');
      }
      if (!['assigned', 'accepted'].includes(ride.status)) {
        throw new Error(`Cannot reject ride in status '${ride.status}'`);
      }

      // Release back to pool if assigned, or cancel if rejected by assigned captain
      tx.execute(`
        UPDATE cab_rides
        SET captain_id = NULL, status = 'requested', notes = COALESCE(notes, '') || ?, updated_at = datetime('now')
        WHERE id = ?
      `, [` [Declined by captain: ${String(reason || 'unavailable').slice(0, 80)}]`, rideId]);

      return { success: true, ride: tx.queryOne('SELECT * FROM cab_rides WHERE id = ?', [rideId]) };
    });
  }

  transitionRideStatus(rideId, captainId, targetStatus, actorContext = null) {
    const captain = this.getCaptainProfile(captainId, actorContext);
    if (!captain) throw new Error('Cab Captain profile not found');

    return this.db.transaction((tx) => {
      const ride = tx.queryOne('SELECT * FROM cab_rides WHERE id = ?', [rideId]);
      if (!ride) throw new Error('Ride not found');
      if (ride.captain_id !== captainId && !actorContext?.isAdmin()) {
        throw new AccessControlError('Not authorized to modify another Cab Captain ride');
      }

      const allowed = VALID_RIDE_TRANSITIONS[ride.status] || [];
      if (!allowed.includes(targetStatus)) {
        throw new Error(`Invalid ride state transition from '${ride.status}' to '${targetStatus}'`);
      }

      if (targetStatus === 'in_progress') {
        tx.execute(`
          UPDATE cab_rides
          SET status = 'in_progress', started_at = datetime('now'), updated_at = datetime('now')
          WHERE id = ?
        `, [rideId]);
        tx.execute("UPDATE cab_captains SET availability_status = 'on_trip', updated_at = datetime('now') WHERE id = ?", [captainId]);
      } else if (targetStatus === 'completed') {
        tx.execute(`
          UPDATE cab_rides
          SET status = 'completed', payment_status = 'paid', completed_at = datetime('now'), updated_at = datetime('now')
          WHERE id = ?
        `, [rideId]);
        tx.execute("UPDATE cab_captains SET availability_status = 'online', updated_at = datetime('now') WHERE id = ?", [captainId]);
      } else if (targetStatus === 'cancelled') {
        tx.execute(`
          UPDATE cab_rides
          SET status = 'cancelled', cancelled_at = datetime('now'), updated_at = datetime('now')
          WHERE id = ?
        `, [rideId]);
        tx.execute("UPDATE cab_captains SET availability_status = 'online', updated_at = datetime('now') WHERE id = ?", [captainId]);
      }

      tx.logAudit({
        actorId: actorContext?.user?.id || captain.user_id,
        actorRole: 'cab_captain',
        action: `captain.ride_${targetStatus}`,
        entityType: 'cab_ride',
        entityId: rideId,
        beforeState: { status: ride.status },
        afterState: { status: targetStatus }
      });

      return { success: true, ride: tx.queryOne('SELECT * FROM cab_rides WHERE id = ?', [rideId]) };
    });
  }
}

module.exports = { CaptainService, VALID_RIDE_TRANSITIONS };
