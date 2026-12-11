// ============================================================================
// TripMozy Travel Booking Service
// Dedicated intercity / charter / station / airport travel bookings synced
// with Customer My Trips, Operator Desk, and Master Admin Console.
// ============================================================================

const crypto = require('node:crypto');
const { AccessControlError } = require('../auth/roles');

const VALID_TRAVEL_STATUSES = new Set([
  'requested',
  'assigned',
  'confirmed',
  'in_progress',
  'completed',
  'cancelled'
]);

class TravelService {
  constructor(db, notifService = null) {
    this.db = db;
    this.notifService = notifService;
  }

  static generateReference() {
    const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const rand = crypto.randomBytes(2).toString('hex').toUpperCase();
    return `TM-TRV-${today}-${rand}`;
  }

  createTravelBooking({
    customerId = null,
    passengerName,
    age,
    numPeople = 1,
    contactNumber,
    email = null,
    pickupAddress,
    destination,
    travelDate,
    bookingSlot,
    serviceType,
    additionalRequirements = ''
  }) {
    const cleanName = String(passengerName || '').trim();
    const cleanPhone = String(contactNumber || '').trim();
    const cleanEmail = email ? String(email).trim() : null;
    const cleanPickup = String(pickupAddress || '').trim();
    const cleanDest = String(destination || '').trim();
    const cleanDate = String(travelDate || '').trim();
    const cleanSlot = String(bookingSlot || '').trim();
    const cleanType = String(serviceType || '').trim();
    const ageNum = parseInt(age, 10);
    const peopleNum = Math.max(1, parseInt(numPeople, 10) || 1);

    if (cleanName.length < 2) throw new Error('Passenger full name is required');
    if (!Number.isFinite(ageNum) || ageNum < 1 || ageNum > 120) throw new Error('Valid traveler age is required');
    if (cleanPhone.replace(/\D/g, '').length < 10) throw new Error('Valid 10-digit contact number is required');
    if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) throw new Error('Valid email address is required');
    if (cleanPickup.length < 3) throw new Error('Pickup address is required');
    if (cleanDest.length < 2) throw new Error('Destination is required');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) throw new Error('Valid travel date is required');
    if (!cleanSlot) throw new Error('Booking slot is required');
    if (!cleanType) throw new Error('Service type is required');

    const booking = this.db.transaction((tx) => {
      let resolvedCustomerId = customerId;
      if (!resolvedCustomerId) {
        const existing = cleanEmail
          ? tx.queryOne('SELECT id FROM user_profiles WHERE LOWER(email) = LOWER(?) LIMIT 1', [cleanEmail])
          : tx.queryOne('SELECT id FROM user_profiles WHERE phone = ? LIMIT 1', [cleanPhone]);
        if (existing) {
          resolvedCustomerId = existing.id;
        } else {
          resolvedCustomerId = tx.uuid();
          tx.execute(`
            INSERT INTO user_profiles (id, email, phone, role, display_name, status, is_phone_verified, is_email_verified)
            VALUES (?, ?, ?, 'customer', ?, 'active', 0, 0)
          `, [resolvedCustomerId, cleanEmail, cleanPhone, cleanName]);
        }
      } else {
        const custExists = tx.queryOne('SELECT id FROM user_profiles WHERE id = ?', [resolvedCustomerId]);
        if (!custExists) {
          tx.execute(`
            INSERT OR IGNORE INTO user_profiles (id, email, phone, role, display_name, status, is_phone_verified, is_email_verified)
            VALUES (?, ?, ?, 'customer', ?, 'active', 0, 0)
          `, [resolvedCustomerId, cleanEmail, cleanPhone, cleanName]);
        }
      }

      const id = tx.uuid();
      const ref = TravelService.generateReference();

      tx.execute(`
        INSERT INTO travel_bookings (
          id, booking_reference, customer_id, passenger_name, age, num_people,
          contact_number, email, pickup_address, destination, travel_date,
          booking_slot, service_type, additional_requirements, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'requested')
      `, [
        id, ref, resolvedCustomerId, cleanName, ageNum, peopleNum,
        cleanPhone, cleanEmail, cleanPickup, cleanDest, cleanDate,
        cleanSlot, cleanType, String(additionalRequirements || '').trim().slice(0, 1000)
      ]);

      tx.logAudit({
        actorId: resolvedCustomerId,
        actorRole: 'customer',
        action: 'travel.booking_created',
        entityType: 'travel_booking',
        entityId: id,
        afterState: {
          bookingReference: ref,
          destination: cleanDest,
          travelDate: cleanDate,
          bookingSlot: cleanSlot,
          serviceType: cleanType
        }
      });

      return tx.queryOne('SELECT * FROM travel_bookings WHERE id = ?', [id]);
    });

    // Notify active authorized operators
    const operators = this.db.query("SELECT id FROM vendor_accounts WHERE LOWER(TRIM(status)) = 'active'");
    for (const op of operators) {
      try {
        this.db.execute(`
          INSERT INTO notifications (id, entity_type, entity_id, recipient_type, recipient_id, channel, template_key, payload_snapshot, status, sent_at)
          VALUES (?, 'travel_booking', ?, 'vendor', ?, 'in_app', 'travel_booking_request', ?, 'sent', datetime('now'))
        `, [
          this.db.uuid(),
          booking.id,
          op.id,
          JSON.stringify({
            bookingId: booking.id,
            bookingReference: booking.booking_reference,
            destination: booking.destination,
            travelDate: booking.travel_date,
            bookingSlot: booking.booking_slot,
            serviceType: booking.service_type
          })
        ]);
      } catch (_) {}
    }

    return this.formatBooking(booking);
  }

  formatBooking(row) {
    if (!row) return null;
    return {
      id: row.id,
      bookingReference: row.booking_reference,
      customerId: row.customer_id,
      passengerName: row.passenger_name,
      age: row.age,
      numPeople: row.num_people,
      contactNumber: row.contact_number,
      email: row.email,
      pickupAddress: row.pickup_address,
      destination: row.destination,
      travelDate: row.travel_date,
      bookingSlot: row.booking_slot,
      serviceType: row.service_type,
      additionalRequirements: row.additional_requirements || '',
      assignedOperatorId: row.assigned_operator_id,
      assignedOperatorName: row.assigned_operator_name,
      status: row.status,
      operatorNotes: row.operator_notes || '',
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  getCustomerTravelBookings(user) {
    if (!user || !user.id) return [];
    const conds = ['customer_id = ?'];
    const params = [user.id];
    const email = user.email ? String(user.email).trim().toLowerCase() : '';
    if (email && !email.endsWith('@tripmozy.local')) {
      conds.push('LOWER(TRIM(email)) = ?');
      params.push(email);
    }
    const phoneDigits = String(user.phone || '').replace(/\D/g, '');
    const last10 = phoneDigits.length >= 10 ? phoneDigits.slice(-10) : '';
    if (last10 && last10 !== '9876543210') {
      conds.push("REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(TRIM(contact_number), '+', ''), ' ', ''), '-', ''), '(', ''), ')', '') LIKE ?");
      params.push(`%${last10}`);
    }
    const rows = this.db.query(`
      SELECT * FROM travel_bookings
      WHERE (${conds.join(' OR ')})
      ORDER BY created_at DESC
      LIMIT 50
    `, params);
    return rows.map(r => this.formatBooking(r));
  }

  getOperatorTravelBookings(vendorId, actorContext) {
    if (actorContext && !actorContext.canManageProperty({ vendor_id: vendorId })) {
      throw new AccessControlError('Not authorized to view operator travel bookings');
    }
    const rows = this.db.query(`
      SELECT * FROM travel_bookings
      WHERE assigned_operator_id = ? OR (status = 'requested' AND assigned_operator_id IS NULL)
      ORDER BY created_at DESC
      LIMIT 100
    `, [vendorId]);
    return rows.map(r => this.formatBooking(r));
  }

  getAllTravelBookings(actorContext) {
    if (!actorContext || !actorContext.isAdmin()) {
      throw new AccessControlError('Administrator privileges required');
    }
    const rows = this.db.query('SELECT * FROM travel_bookings ORDER BY created_at DESC LIMIT 200');
    return rows.map(r => this.formatBooking(r));
  }

  updateTravelBooking({ bookingId, status, assignedOperatorId, operatorNotes, actorContext, actingVendorId = null }) {
    const booking = this.db.queryOne('SELECT * FROM travel_bookings WHERE id = ? OR booking_reference = ?', [bookingId, bookingId]);
    if (!booking) throw new Error('Travel booking not found');

    const isAdmin = Boolean(actorContext && actorContext.isAdmin());
    if (!isAdmin) {
      if (!actingVendorId || !actorContext || !actorContext.canManageProperty({ vendor_id: actingVendorId })) {
        throw new AccessControlError('Not authorized to update travel booking');
      }
      if (booking.assigned_operator_id && booking.assigned_operator_id !== actingVendorId) {
        throw new AccessControlError('This travel booking is assigned to another operator');
      }
    }

    const sets = ["updated_at = datetime('now')"];
    const params = [];

    if (status) {
      if (!VALID_TRAVEL_STATUSES.has(status)) throw new Error(`Invalid travel booking status: ${status}`);
      sets.push('status = ?');
      params.push(status);
    }

    const opIdToAssign = isAdmin ? assignedOperatorId : (assignedOperatorId || actingVendorId);
    if (opIdToAssign) {
      const op = this.db.queryOne('SELECT id, business_name FROM vendor_accounts WHERE id = ?', [opIdToAssign]);
      if (!op) throw new Error('Operator account not found');
      sets.push('assigned_operator_id = ?', 'assigned_operator_name = ?');
      params.push(op.id, op.business_name);
      if (!status && booking.status === 'requested') {
        sets.push("status = 'assigned'");
      }
    }

    if (operatorNotes !== undefined) {
      sets.push('operator_notes = ?');
      params.push(String(operatorNotes || '').trim().slice(0, 500));
    }

    params.push(booking.id);
    this.db.execute(`UPDATE travel_bookings SET ${sets.join(', ')} WHERE id = ?`, params);

    this.db.logAudit({
      actorId: actorContext?.user?.id || actingVendorId || 'system',
      actorRole: isAdmin ? 'admin' : 'vendor',
      action: 'travel.booking_updated',
      entityType: 'travel_booking',
      entityId: booking.id,
      beforeState: { status: booking.status, assignedOperatorId: booking.assigned_operator_id },
      afterState: { status: status || booking.status, assignedOperatorId: opIdToAssign || booking.assigned_operator_id }
    });

    return this.formatBooking(this.db.queryOne('SELECT * FROM travel_bookings WHERE id = ?', [booking.id]));
  }
}

module.exports = { TravelService };
