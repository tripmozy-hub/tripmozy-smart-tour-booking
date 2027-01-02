// ============================================================================
// TripMozy Admin Console & Operational Health Service
// System management, verification, audit logs & operational metrics
// ============================================================================

const { AccessControlError } = require('../auth/roles');
const { calculateDiscountPercent, parseDurationDays } = require('../tours/tour-catalog-data');

class AdminService {
  constructor(db) {
    this.db = db;
  }

  // Ensure caller has admin privileges
  assertAdmin(actorContext) {
    if (!actorContext || !actorContext.isAdmin()) {
      throw new AccessControlError('Access denied: Administrator privileges required');
    }
  }

  // Update vendor verification status
  setVendorVerification({ vendorId, newStatus, reason = '', actorContext }) {
    this.assertAdmin(actorContext);
    const valid = ['pending', 'verified', 'rejected', 'suspended'];
    if (!valid.includes(newStatus)) throw new Error(`Invalid status: ${newStatus}`);

    const before = this.db.queryOne('SELECT id, business_name, verification_status FROM vendor_accounts WHERE id = ?', [vendorId]);
    if (!before) throw new Error(`Vendor ${vendorId} not found`);

    this.db.execute("UPDATE vendor_accounts SET verification_status = ?, updated_at = datetime('now') WHERE id = ?", [newStatus, vendorId]);

    this.db.logAudit({
      actorId: actorContext.user?.id,
      actorRole: 'admin',
      action: 'vendor.verification_change',
      entityType: 'vendor_account',
      entityId: vendorId,
      beforeState: { status: before.verification_status },
      afterState: { status: newStatus, reason }
    });

    return { vendorId, status: newStatus };
  }

  // Suspend property with mandatory reason
  suspendProperty({ propertyId, reason, actorContext }) {
    this.assertAdmin(actorContext);
    if (!reason || reason.trim().length < 5) {
      throw new Error('Mandatory audit reason required for property suspension');
    }

    const before = this.db.queryOne('SELECT id, name, status FROM properties WHERE id = ?', [propertyId]);
    if (!before) throw new Error(`Property ${propertyId} not found`);

    this.db.execute("UPDATE properties SET status = 'suspended', updated_at = datetime('now') WHERE id = ?", [propertyId]);

    this.db.logAudit({
      actorId: actorContext.user?.id,
      actorRole: 'admin',
      action: 'property.suspend',
      entityType: 'property',
      entityId: propertyId,
      beforeState: { status: before.status },
      afterState: { status: 'suspended', reason }
    });

    return { propertyId, status: 'suspended', reason };
  }

  // Fetch operational metrics
  getOperationalMetrics(actorContext) {
    this.assertAdmin(actorContext);

    const propertiesCount = this.db.queryOne("SELECT COUNT(*) as count FROM properties WHERE status = 'active'").count;
    const totalRequests = this.db.queryOne('SELECT COUNT(*) as count FROM hotel_booking_requests').count;
    const totalRecipients = this.db.queryOne('SELECT COUNT(*) as count FROM booking_request_recipients').count;
    const acceptedRecipients = this.db.queryOne("SELECT COUNT(*) as count FROM booking_request_recipients WHERE response_status = 'accepted'").count;
    const totalBookings = this.db.queryOne("SELECT COUNT(*) as count FROM bookings WHERE status = 'confirmed'").count;

    const gtvPaise = this.db.queryOne("SELECT COALESCE(SUM(total_amount_paise), 0) as sum FROM bookings WHERE status = 'confirmed'").sum;
    const commissionPaise = this.db.queryOne("SELECT COALESCE(SUM(commission_amount_paise), 0) as sum FROM commission_ledger").sum;
    const pendingRefunds = this.db.queryOne("SELECT COUNT(*) as count FROM cancellation_requests WHERE status IN ('requested', 'under_review')").count;
    const failedNotifications = this.db.queryOne("SELECT COUNT(*) as count FROM notifications WHERE status = 'failed'").count;

    const responseRate = totalRecipients > 0 ? Math.round((acceptedRecipients / totalRecipients) * 100) : 0;

    return {
      activeProperties: propertiesCount,
      totalRequests,
      totalRecipientsDispatched: totalRecipients,
      offersSubmitted: acceptedRecipients,
      vendorResponseRatePercent: responseRate,
      confirmedBookings: totalBookings,
      grossBookingVolumeINR: gtvPaise / 100,
      platformCommissionINR: commissionPaise / 100,
      pendingRefunds,
      failedNotifications,
      systemHealth: failedNotifications === 0 ? 'HEALTHY' : 'ATTENTION_NEEDED'
    };
  }

  // Search Audit Logs
  getAuditLogs({ limit = 50, entityType = null, actorContext }) {
    this.assertAdmin(actorContext);
    if (entityType) {
      return this.db.query('SELECT * FROM audit_logs WHERE entity_type = ? ORDER BY created_at DESC LIMIT ?', [entityType, limit]);
    }
    return this.db.query('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT ?', [limit]);
  }

  // ==========================================================================
  // Platform Movements, Request Monitor & Operator Oversight
  // ==========================================================================

  // Get all customer requests and vendor movements (Full Oversight)
  getAllMovements(actorContext) {
    this.assertAdmin(actorContext);

    const requests = this.db.query(`
      SELECT req.*, u.email as u_email, u.phone as u_phone
      FROM hotel_booking_requests req
      LEFT JOIN user_profiles u ON req.customer_id = u.id
      ORDER BY req.created_at DESC
    `);

    return requests.map(req => {
      // Find winning/accepted recipient or offer
      const offer = this.db.queryOne(`
        SELECT o.*, p.name as property_name, p.city as property_city,
               v.id as vendor_id, v.business_name as vendor_name, v.contact_person,
               v.contact_phone, v.contact_email
        FROM hotel_offers o
        JOIN properties p ON o.property_id = p.id
        JOIN vendor_accounts v ON p.vendor_id = v.id
        WHERE o.request_id = ?
        ORDER BY o.created_at DESC LIMIT 1
      `, [req.id]);

      const acceptedRecipient = !offer ? this.db.queryOne(`
        SELECT r.*, p.name as property_name, v.id as vendor_id, v.business_name as vendor_name,
               v.contact_person, v.contact_phone, v.contact_email
        FROM booking_request_recipients r
        JOIN properties p ON r.property_id = p.id
        JOIN vendor_accounts v ON r.vendor_id = v.id
        WHERE r.request_id = ? AND r.response_status = 'accepted'
        LIMIT 1
      `, [req.id]) : null;

      // Find booking & payment
      const booking = this.db.queryOne(`
        SELECT b.*, pay.provider_payment_id as payment_reference, pay.amount_paise as paid_paise, pay.created_at as paid_at
        FROM bookings b
        LEFT JOIN payments pay ON b.id = pay.booking_id
        WHERE b.request_id = ?
        LIMIT 1
      `, [req.id]);

      const totalBudgetINR = (req.total_budget_paise || 0) / 100;
      const totalAmountINR = booking ? (booking.total_amount_paise / 100) : (offer ? offer.total_payable_paise / 100 : totalBudgetINR);
      const advancePaidINR = booking ? (booking.paid_paise ? booking.paid_paise / 100 : Math.round(totalAmountINR * 0.315)) : 0;
      const advancePayableINR = Math.round(totalAmountINR * 0.315);
      const remainingBalanceINR = totalAmountINR - advancePayableINR;

      let paymentStatus = 'pending';
      if (booking && booking.status === 'confirmed') {
        paymentStatus = 'paid';
      } else if (req.status === 'booked') {
        paymentStatus = 'paid';
      } else if (offer) {
        paymentStatus = 'quoted';
      }

      const custObj = {
        name: req.guest_name || 'Traveler',
        phone: req.guest_phone || req.u_phone || '',
        email: req.guest_email || req.u_email || ''
      };

      const tourObj = {
        destination: req.destination,
        locality: req.destination_locality || 'All Circuits',
        destinationLocality: req.destination_locality || 'All Circuits',
        pickupAddress: req.pickup_address || null,
        bookingSlot: req.booking_slot || null,
        serviceCategory: req.service_category || 'tour',
        check_in_date: req.check_in_date,
        checkInDate: req.check_in_date,
        check_out_date: req.check_out_date,
        checkOutDate: req.check_out_date,
        duration_nights: req.nights,
        nights: req.nights,
        days: (req.nights || 1) + 1,
        duration: `${(req.nights || 1) + 1} Days / ${req.nights || 1} Nights`,
        rooms_required: req.num_rooms,
        numRooms: req.num_rooms,
        adults: req.num_adults,
        numAdults: req.num_adults,
        children: req.num_children || 0,
        numChildren: req.num_children || 0,
        roomPreference: req.room_preference || 'Standard',
        facilities: JSON.parse(req.required_facilities || '[]'),
        requiredFacilities: JSON.parse(req.required_facilities || '[]'),
        budget_min_inr: Math.round(totalBudgetINR * 0.85),
        budget_max_inr: totalBudgetINR,
        totalBudgetINR
      };

      const opObj = (offer || acceptedRecipient) ? {
        vendor_id: (offer || acceptedRecipient).vendor_id,
        vendorId: (offer || acceptedRecipient).vendor_id,
        business_name: (offer || acceptedRecipient).vendor_name,
        businessName: (offer || acceptedRecipient).vendor_name,
        contact_person: (offer || acceptedRecipient).contact_person,
        contactPerson: (offer || acceptedRecipient).contact_person,
        phone: (offer || acceptedRecipient).contact_phone,
        contactPhone: (offer || acceptedRecipient).contact_phone,
        email: (offer || acceptedRecipient).contact_email,
        contactEmail: (offer || acceptedRecipient).contact_email,
        property_name: (offer || acceptedRecipient).property_name,
        propertyName: (offer || acceptedRecipient).property_name,
        city: (offer || acceptedRecipient).property_city || 'All Destinations'
      } : null;

      const offerObj = offer ? {
        offer_id: offer.id,
        offerId: offer.id,
        offer_reference: offer.offer_reference,
        offerReference: offer.offer_reference,
        total_price_inr: totalAmountINR,
        totalPackageINR: totalAmountINR,
        advance_deposit_inr: advancePayableINR,
        advancePayableINR,
        remaining_balance_inr: remainingBalanceINR,
        remainingBalanceINR,
        meal_plan: offer.meal_plan,
        mealPlan: offer.meal_plan,
        cancellationTerms: offer.cancellation_terms,
        inclusions: JSON.parse(offer.special_inclusions || '{"inclusions":[]}').inclusions || []
      } : null;

      const payObj = {
        status: paymentStatus,
        payment_status: paymentStatus === 'paid' ? 'captured' : 'pending',
        isPaid: paymentStatus === 'paid',
        is_paid: paymentStatus === 'paid',
        amount_paid_inr: paymentStatus === 'paid' ? (advancePaidINR || advancePayableINR) : 0,
        advancePaidINR: paymentStatus === 'paid' ? (advancePaidINR || advancePayableINR) : 0,
        advance_deposit_inr: advancePayableINR,
        advancePayableINR,
        remaining_balance_inr: remainingBalanceINR,
        remainingBalanceINR,
        gateway_payment_id: booking?.payment_reference || (paymentStatus === 'paid' ? `pay_rzp_live_${Date.now()}` : null),
        paymentReference: booking?.payment_reference || (paymentStatus === 'paid' ? `pay_rzp_live_${Date.now()}` : null),
        paid_at: booking?.paid_at || null,
        paidAt: booking?.paid_at || null,
        booking_reference: booking?.booking_reference || null,
        bookingReference: booking?.booking_reference || null
      };

      return {
        id: req.id,
        reference: req.request_reference,
        customer: custObj,
        guest: custObj,
        tour: tourObj,
        acceptedOperator: opObj,
        operator: opObj,
        offer: offerObj,
        quote: offerObj,
        payment: payObj,
        status: req.status === 'booked' ? 'booked' : (offer ? 'offers_available' : req.status),
        requestStatus: req.status,
        createdAt: req.created_at,
        created_at: req.created_at
      };
    });
  }

  // Get all registered tour operators
  getAllVendors(actorContext) {
    this.assertAdmin(actorContext);

    const vendors = this.db.query(`
      SELECT v.*, u.email as user_email, u.phone as user_phone, u.display_name as user_display_name,
             p.name as primary_property_name, p.city as primary_city, p.state as primary_state
      FROM vendor_accounts v
      JOIN user_profiles u ON v.user_id = u.id
      LEFT JOIN properties p ON p.vendor_id = v.id AND p.status = 'active'
      WHERE COALESCE(v.account_scope, 'all') != 'cab_only'
      ORDER BY v.created_at DESC
    `);

    // Deduplicate by vendor id
    const vendorMap = new Map();
    for (const row of vendors) {
      if (!vendorMap.has(row.id)) {
        const stats = this.db.queryOne(`
          SELECT 
            COUNT(r.id) as total_received,
            SUM(CASE WHEN r.response_status = 'accepted' THEN 1 ELSE 0 END) as total_accepted
          FROM booking_request_recipients r
          WHERE r.vendor_id = ?
        `, [row.id]);

        vendorMap.set(row.id, {
          id: row.id,
          businessName: row.business_name,
          contactPerson: row.contact_person,
          contactPhone: row.contact_phone,
          contactEmail: row.contact_email,
          city: row.primary_city || 'All Destinations',
          state: row.primary_state || 'India',
          propertyName: row.primary_property_name || `${row.business_name} - Fleet`,
          verificationStatus: row.verification_status,
          status: row.status,
          commissionRateBps: row.commission_rate_basis_points,
          requestsReceived: stats?.total_received || 0,
          requestsAccepted: stats?.total_accepted || 0,
          createdAt: row.created_at
        });
      }
    }

    return Array.from(vendorMap.values());
  }

  // Add a new tour operator
  addVendor(payload = {}) {
    const actorContext = payload.actorContext;
    this.assertAdmin(actorContext);

    const businessName = payload.businessName || payload.companyName || payload.name;
    const contactPerson = payload.contactPerson || payload.person || businessName;
    const contactPhone = payload.contactPhone || payload.phone;
    const contactEmail = payload.contactEmail || payload.email;
    const city = payload.city || 'All Destinations';
    const state = payload.state || 'India';
    const propertyName = payload.propertyName || null;
    const commissionBps = payload.commissionBps || 1500;

    if (!businessName || !contactPhone || !contactEmail) {
      throw new Error('Business name, contact phone, and contact email are required');
    }

    return this.db.transaction(tx => {
      let user = tx.queryOne('SELECT id FROM user_profiles WHERE LOWER(email) = LOWER(?) LIMIT 1', [contactEmail]);
      let userId = user ? user.id : tx.uuid();
      if (!user) {
        tx.execute(`
          INSERT INTO user_profiles (id, email, phone, role, display_name, status, is_phone_verified, is_email_verified)
          VALUES (?, ?, ?, 'vendor', ?, 'active', 1, 1)
        `, [userId, contactEmail, contactPhone, contactPerson || businessName]);
      } else {
        tx.execute("UPDATE user_profiles SET role = 'vendor', status = 'active' WHERE id = ?", [userId]);
      }

      const vendorId = tx.uuid();
      tx.execute(`
        INSERT INTO vendor_accounts (
          id, user_id, business_name, contact_email, contact_phone, contact_person,
          verification_status, commission_rate_basis_points, status
        ) VALUES (?, ?, ?, ?, ?, ?, 'verified', ?, 'active')
      `, [vendorId, userId, businessName, contactEmail, contactPhone, contactPerson || businessName, commissionBps]);

      const propId = tx.uuid();
      const propTitle = propertyName || `${businessName} Tour Fleet & Stays`;
      const slug = propTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + vendorId.slice(0, 6);

      tx.execute(`
        INSERT INTO properties (
          id, vendor_id, name, slug, property_type, star_rating,
          description, address_line, city, state, pincode, country,
          latitude, longitude, timezone, check_in_time, check_out_time,
          status, inventory_mode
        ) VALUES (?, ?, ?, ?, 'hotel', 4.8, ?, ?, ?, ?, '110001', 'India', 28.6139, 77.2090, 'Asia/Kolkata', '12:00', '11:00', 'active', 'vendor_confirmed')
      `, [
        propId, vendorId, propTitle, slug,
        `Verified partner tour fleet and curated packages by ${businessName}.`,
        `${propTitle}, ${city}`, city, state
      ]);

      const roomTypeId = tx.uuid();
      tx.execute(`
        INSERT INTO room_types (
          id, property_id, name, bed_type, max_adults, max_children, total_inventory,
          is_ac, is_accessible, is_active
        ) VALUES (?, ?, 'Deluxe Tour Package', 'King', 4, 2, 20, 1, 1, 1)
      `, [roomTypeId, propId]);

      const rateId = tx.uuid();
      tx.execute(`
        INSERT INTO room_rates (
          id, room_type_id, rate_plan_name, base_nightly_rate_paise, tax_rate_basis_points,
          meal_plan, cancellation_rule, is_active
        ) VALUES (?, ?, 'Standard Package', 350000, 500, 'Breakfast Included', 'moderate', 1)
      `, [rateId, roomTypeId]);

      return {
        id: vendorId,
        businessName,
        contactPerson: contactPerson || businessName,
        contactPhone,
        contactEmail,
        city,
        state,
        propertyName: propTitle,
        verificationStatus: 'verified',
        status: 'active'
      };
    });
  }

  // Update vendor status (active / suspended)
  updateVendorStatus({ vendorId, status, verificationStatus, actorContext }) {
    this.assertAdmin(actorContext);
    const updates = [];
    const params = [];
    if (status) {
      updates.push('status = ?');
      params.push(status);
    }
    if (verificationStatus) {
      updates.push('verification_status = ?');
      params.push(verificationStatus);
    }
    updates.push("updated_at = datetime('now')");
    params.push(vendorId);

    this.db.execute(`UPDATE vendor_accounts SET ${updates.join(', ')} WHERE id = ?`, params);
    if (status === 'suspended') {
      this.db.execute("UPDATE properties SET status = 'suspended' WHERE vendor_id = ?", [vendorId]);
    } else if (status === 'active') {
      this.db.execute("UPDATE properties SET status = 'active' WHERE vendor_id = ?", [vendorId]);
    }
    return { success: true, vendorId, status };
  }

  // Delete / Remove tour operator
  removeVendor({ vendorId, actorContext }) {
    this.assertAdmin(actorContext);
    this.db.execute("UPDATE vendor_accounts SET status = 'suspended', verification_status = 'suspended', updated_at = datetime('now') WHERE id = ?", [vendorId]);
    this.db.execute("UPDATE properties SET status = 'suspended', updated_at = datetime('now') WHERE vendor_id = ?", [vendorId]);
    return { success: true, vendorId, removed: true };
  }

  _formatTourCard(c) {
    if (!c) return null;
    const originalPriceINR = Number(c.original_price_inr ?? c.starting_price_inr ?? 0);
    const sellingPriceINR = Number(c.selling_price_inr ?? c.discounted_rate_inr ?? c.starting_price_inr ?? 0);
    const discountPercent = calculateDiscountPercent(originalPriceINR, sellingPriceINR);
    const daysNum = Number(c.days || ((Number(c.nights || 4)) + 1));
    const nightsNum = Number(c.nights ?? Math.max(1, daysNum - 1));
    let highlights = [];
    let inclusions = [];
    try { highlights = JSON.parse(c.highlights_json || '[]'); } catch (_) {}
    try { inclusions = JSON.parse(c.inclusions_json || '[]'); } catch (_) {}

    return {
      ...c,
      sourcePackageId: c.source_package_id ? Number(c.source_package_id) : null,
      days: daysNum,
      nights: nightsNum,
      duration: c.duration || `${daysNum} Days`,
      starting_price_inr: originalPriceINR,
      originalPriceINR,
      sellingPriceINR,
      priceINR: sellingPriceINR,
      discountedRateINR: sellingPriceINR,
      discountPercent,
      description: c.overview || '',
      serviceScope: c.service_scope || 'tour',
      category: c.category || 'Heritage',
      startDate: c.start_date || '',
      endDate: c.end_date || '',
      isActive: c.is_active !== 0,
      isFeatured: c.is_featured !== undefined && c.is_featured !== null ? Boolean(c.is_featured) : true,
      highlights: Array.isArray(highlights) ? highlights : [],
      inclusions: Array.isArray(inclusions) ? inclusions : [],
      verifiedFacilities: Array.isArray(inclusions) ? inclusions : []
    };
  }

  // Featured Tours & Package Discovery: Query with filters & sorting
  getFeaturedTours(options = {}) {
    const {
      q = '',
      search = '',
      destination = '',
      category = '',
      minPrice = null,
      maxPrice = null,
      minDays = null,
      maxDays = null,
      duration = '',
      sort = 'featured',
      featuredOnly = false,
      includeInactive = false
    } = options || {};

    const whereClause = includeInactive ? '1 = 1' : 'is_active = 1';
    const cards = this.db.query(`
      SELECT * FROM featured_tour_cards
      WHERE ${whereClause}
      ORDER BY is_featured DESC, display_order ASC, created_at DESC
    `);

    let list = cards.map(c => this._formatTourCard(c));

    const qStr = String(q || search || '').trim().toLowerCase();
    if (qStr) {
      list = list.filter(t =>
        String(t.title || '').toLowerCase().includes(qStr)
        || String(t.destination || '').toLowerCase().includes(qStr)
        || String(t.category || '').toLowerCase().includes(qStr)
        || String(t.description || '').toLowerCase().includes(qStr)
      );
    }

    const destStr = String(destination || '').trim().toLowerCase();
    if (destStr && destStr !== 'all') {
      list = list.filter(t => String(t.destination || '').toLowerCase().includes(destStr));
    }

    const catStr = String(category || '').trim().toLowerCase();
    if (catStr && catStr !== 'all') {
      list = list.filter(t => String(t.category || '').toLowerCase() === catStr);
    }

    const minP = minPrice !== null && minPrice !== '' ? Number(minPrice) : null;
    const maxP = maxPrice !== null && maxPrice !== '' ? Number(maxPrice) : null;
    if (Number.isFinite(minP) && minP > 0) {
      list = list.filter(t => t.sellingPriceINR >= minP);
    }
    if (Number.isFinite(maxP) && maxP > 0) {
      list = list.filter(t => t.sellingPriceINR <= maxP);
    }

    let effMinD = minDays !== null && minDays !== '' ? Number(minDays) : null;
    let effMaxD = maxDays !== null && maxDays !== '' ? Number(maxDays) : null;
    if (duration === 'short') { effMinD = 1; effMaxD = 4; }
    else if (duration === 'medium') { effMinD = 5; effMaxD = 8; }
    else if (duration === 'long') { effMinD = 9; effMaxD = 365; }
    else if (duration && /^\d+$/.test(String(duration).trim())) {
      const exactD = parseInt(String(duration).trim(), 10);
      effMinD = exactD; effMaxD = exactD;
    }
    if (Number.isFinite(effMinD) && effMinD > 0) {
      list = list.filter(t => t.days >= effMinD);
    }
    if (Number.isFinite(effMaxD) && effMaxD > 0) {
      list = list.filter(t => t.days <= effMaxD);
    }

    if (featuredOnly) {
      list = list.filter(t => t.isFeatured);
    }

    if (sort === 'price_asc') {
      list.sort((a, b) => a.sellingPriceINR - b.sellingPriceINR);
    } else if (sort === 'price_desc') {
      list.sort((a, b) => b.sellingPriceINR - a.sellingPriceINR);
    } else if (sort === 'duration_asc') {
      list.sort((a, b) => a.days - b.days);
    } else if (sort === 'duration_desc') {
      list.sort((a, b) => b.days - a.days);
    }

    return list;
  }

  getTourById(id, { includeInactive = false } = {}) {
    const cleanId = String(id || '').trim();
    if (!cleanId) return null;
    const row = includeInactive
      ? this.db.queryOne('SELECT * FROM featured_tour_cards WHERE id = ?', [cleanId])
      : this.db.queryOne('SELECT * FROM featured_tour_cards WHERE id = ? AND is_active = 1', [cleanId]);
    return this._formatTourCard(row);
  }

  // Featured Tours / Admin Tours Catalog: Add a new tour package with photo, dates, rate & discount
  addFeaturedTour(payload = {}) {
    const actorContext = payload.actorContext;
    this.assertAdmin(actorContext);
    const id = this.db.uuid();
    const title = String(payload.title || payload.destinationName || '').trim();
    const destination = String(payload.destination || payload.location || payload.city || payload.countryState || '').trim();
    if (!title || title.length < 2) throw new Error('Package title is required (min 2 characters)');
    if (!destination || destination.length < 2) throw new Error('Destination is required (min 2 characters)');

    const parseMoney = (val) => {
      if (val === undefined || val === null || val === '') return NaN;
      if (typeof val === 'number') return Math.round(val);
      return parseInt(String(val).replace(/[^\d]/g, ''), 10);
    };

    const rawOrig = parseMoney(payload.originalPriceINR ?? payload.rateINR ?? payload.startingPriceINR ?? payload.starting_price_inr ?? payload.price);
    const rawSell = parseMoney(payload.sellingPriceINR ?? payload.priceINR ?? payload.discountedRateINR);
    if (!Number.isFinite(rawOrig) || rawOrig < 100) {
      throw new Error('Original / base price must be a valid amount in INR (minimum ₹100)');
    }
    const origNum = rawOrig;

    let sellNum = Number.isFinite(rawSell) && rawSell >= 100 ? rawSell : NaN;
    let discountPct = 0;
    if (Number.isFinite(sellNum)) {
      discountPct = calculateDiscountPercent(origNum, sellNum);
    } else {
      discountPct = Math.max(0, Math.min(90, parseInt(payload.discountPercent || payload.discount_percent || 0, 10) || 0));
      sellNum = discountPct > 0 ? Math.round(origNum * (1 - discountPct / 100)) : origNum;
    }

    const daysNum = parseInt(payload.days || payload.durationDays, 10) || (payload.duration ? parseDurationDays(payload.duration) : ((parseInt(payload.nights || payload.durationNights, 10) || 4) + 1));
    const nightsNum = parseInt(payload.nights || payload.durationNights, 10) || Math.max(1, daysNum - 1);
    const durationStr = String(payload.duration || '').trim() || `${daysNum} Days`;

    const badge = String(payload.badge || '').trim() || (discountPct > 0 ? `${discountPct}% OFF` : (payload.isFeatured ? 'Featured' : ''));
    const imageUrl = String(payload.imageUrl || payload.image || '').trim();
    const overview = String(payload.overview ?? payload.description ?? '').trim();
    const category = String(payload.category || 'Tour Circuit').trim();
    const serviceScope = payload.serviceScope || 'tour';
    const startDate = payload.startDate || null;
    const endDate = payload.endDate || null;
    const isActive = payload.isActive === false || payload.isActive === 0 ? 0 : 1;
    const isFeatured = payload.isFeatured === true || payload.isFeatured === 1 ? 1 : 0;

    const toList = (val) => Array.isArray(val)
      ? val.map(s => String(s).trim()).filter(Boolean)
      : (val ? String(val).split(/[;\n,]/).map(s => s.trim()).filter(Boolean) : []);
    const highlights = toList(payload.highlights);
    const inclusions = toList(payload.inclusions);

    this.db.execute(`
      INSERT INTO featured_tour_cards (
        id, title, destination, duration, nights, days, starting_price_inr,
        original_price_inr, selling_price_inr, badge, image_url, overview,
        highlights_json, inclusions_json, service_scope, category,
        start_date, end_date, discount_percent, discounted_rate_inr,
        is_featured, is_active
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
      id, title, destination, durationStr, nightsNum, daysNum, origNum,
      origNum, sellNum, badge, imageUrl, overview,
      JSON.stringify(highlights), JSON.stringify(inclusions), serviceScope, category,
      startDate, endDate, discountPct, sellNum,
      isFeatured, isActive
    ]);

    this.db.logAudit({
      actorId: actorContext.user?.id,
      actorRole: 'admin',
      action: 'tours.added',
      entityType: 'featured_tour_card',
      entityId: id,
      afterState: { title, destination, originalPriceINR: origNum, sellingPriceINR: sellNum, discountPercent: discountPct }
    });

    return this.getTourById(id, { includeInactive: true });
  }

  // Featured Tours / Admin Tours Catalog: Edit existing tour package
  updateFeaturedTour({ id, actorContext, ...payload } = {}) {
    this.assertAdmin(actorContext);
    const existing = this.db.queryOne('SELECT * FROM featured_tour_cards WHERE id = ?', [id]);
    if (!existing) {
      throw new Error('Tour package not found');
    }

    const title = payload.title !== undefined && String(payload.title).trim()
      ? String(payload.title).trim()
      : existing.title;
    const destination = (payload.destination || payload.location || payload.city) !== undefined && String(payload.destination || payload.location || payload.city).trim()
      ? String(payload.destination || payload.location || payload.city).trim()
      : existing.destination;

    const parsedDurDays = payload.duration !== undefined && String(payload.duration).trim()
      ? parseDurationDays(payload.duration)
      : null;
    const daysNum = payload.days !== undefined && String(payload.days).trim() !== ''
      ? Math.max(1, parseInt(payload.days, 10) || 1)
      : (parsedDurDays || (payload.nights !== undefined && String(payload.nights).trim() !== '' ? (Math.max(1, parseInt(payload.nights, 10) || 1) + 1) : Number(existing.days || 5)));
    const nightsNum = payload.nights !== undefined && String(payload.nights).trim() !== ''
      ? Math.max(1, parseInt(payload.nights, 10) || 1)
      : Math.max(1, daysNum - 1);
    const durationStr = payload.duration !== undefined && String(payload.duration).trim()
      ? String(payload.duration).trim()
      : (payload.days !== undefined || payload.nights !== undefined ? `${daysNum} Days` : existing.duration);

    const parseMoney = (val) => {
      if (val === undefined || val === null || val === '') return NaN;
      if (typeof val === 'number') return Math.round(val);
      return parseInt(String(val).replace(/[^\d]/g, ''), 10);
    };

    let origNum = Number(existing.original_price_inr ?? existing.starting_price_inr ?? 0);
    const rawRate = payload.originalPriceINR ?? payload.rateINR ?? payload.startingPriceINR ?? payload.starting_price_inr ?? payload.price;
    if (rawRate !== undefined && String(rawRate).trim() !== '') {
      const parsed = parseMoney(rawRate);
      if (!Number.isFinite(parsed) || parsed < 100) throw new Error('Original price must be at least ₹100');
      origNum = parsed;
    }

    let sellNum = Number(existing.selling_price_inr ?? existing.discounted_rate_inr ?? origNum);
    const rawSell = payload.sellingPriceINR ?? payload.priceINR ?? payload.discountedRateINR;
    const rawDisc = payload.discountPercent ?? payload.discount_percent;
    let discountPct = calculateDiscountPercent(origNum, sellNum);

    if (rawSell !== undefined && String(rawSell).trim() !== '') {
      const parsedSell = parseMoney(rawSell);
      if (!Number.isFinite(parsedSell) || parsedSell < 100) throw new Error('Selling price must be at least ₹100');
      sellNum = parsedSell;
      discountPct = calculateDiscountPercent(origNum, sellNum);
    } else if (rawDisc !== undefined && String(rawDisc).trim() !== '') {
      discountPct = Math.max(0, Math.min(90, parseInt(rawDisc, 10) || 0));
      sellNum = discountPct > 0 ? Math.round(origNum * (1 - discountPct / 100)) : origNum;
    } else if (rawRate !== undefined && String(rawRate).trim() !== '' && discountPct > 0) {
      sellNum = Math.round(origNum * (1 - discountPct / 100));
    }

    const badge = payload.badge !== undefined
      ? String(payload.badge).trim()
      : (discountPct > 0 ? `${discountPct}% OFF` : (existing.badge && !String(existing.badge).includes('% OFF') ? existing.badge : ''));

    const imageUrl = (payload.imageUrl !== undefined || payload.image !== undefined || payload.image_url !== undefined)
      ? String(payload.imageUrl ?? payload.image ?? payload.image_url ?? '').trim() || existing.image_url
      : existing.image_url;
    const overview = (payload.overview !== undefined || payload.description !== undefined)
      ? String(payload.overview ?? payload.description ?? '').trim()
      : (existing.overview || '');
    const category = payload.category !== undefined && String(payload.category).trim()
      ? String(payload.category).trim()
      : (existing.category || 'Tour Circuit');
    const startDate = payload.startDate !== undefined ? (String(payload.startDate).trim() || null) : existing.start_date;
    const endDate = payload.endDate !== undefined ? (String(payload.endDate).trim() || null) : existing.end_date;
    const isActive = payload.isActive !== undefined
      ? (payload.isActive === true || payload.isActive === 1 || payload.isActive === '1' ? 1 : 0)
      : Number(existing.is_active !== undefined ? existing.is_active : 1);
    const isFeatured = payload.isFeatured !== undefined
      ? (payload.isFeatured === true || payload.isFeatured === 1 || payload.isFeatured === '1' ? 1 : 0)
      : Number(existing.is_featured !== undefined ? existing.is_featured : 0);

    const toList = (val, fallbackJson) => {
      if (val === undefined) {
        try { return JSON.parse(fallbackJson || '[]'); } catch (_) { return []; }
      }
      return Array.isArray(val)
        ? val.map(s => String(s).trim()).filter(Boolean)
        : String(val || '').split(/[;\n,]/).map(s => s.trim()).filter(Boolean);
    };
    const highlights = toList(payload.highlights, existing.highlights_json);
    const inclusions = toList(payload.inclusions, existing.inclusions_json);

    this.db.execute(`
      UPDATE featured_tour_cards
      SET title = ?,
          destination = ?,
          duration = ?,
          nights = ?,
          days = ?,
          starting_price_inr = ?,
          original_price_inr = ?,
          selling_price_inr = ?,
          badge = ?,
          image_url = ?,
          overview = ?,
          highlights_json = ?,
          inclusions_json = ?,
          category = ?,
          start_date = ?,
          end_date = ?,
          discount_percent = ?,
          discounted_rate_inr = ?,
          is_active = ?,
          is_featured = ?,
          updated_at = datetime('now')
      WHERE id = ?
    `, [
      title, destination, durationStr, nightsNum, daysNum, origNum, origNum, sellNum,
      badge, imageUrl, overview, JSON.stringify(highlights), JSON.stringify(inclusions),
      category, startDate, endDate, discountPct, sellNum, isActive, isFeatured, id
    ]);

    this.db.logAudit({
      actorId: actorContext.user?.id,
      actorRole: 'admin',
      action: 'tours.updated',
      entityType: 'featured_tour_card',
      entityId: id,
      beforeState: {
        title: existing.title,
        originalPriceINR: existing.original_price_inr ?? existing.starting_price_inr,
        sellingPriceINR: existing.selling_price_inr ?? existing.discounted_rate_inr,
        isActive: existing.is_active,
        isFeatured: existing.is_featured
      },
      afterState: { title, destination, originalPriceINR: origNum, sellingPriceINR: sellNum, discountPercent: discountPct, isActive, isFeatured }
    });

    return this.getTourById(id, { includeInactive: true });
  }

  // Featured Tours: Remove card
  removeFeaturedTour({ id, actorContext }) {
    this.assertAdmin(actorContext);
    const existing = this.db.queryOne('SELECT id, title FROM featured_tour_cards WHERE id = ?', [id]);
    if (!existing) throw new Error('Tour package not found');
    this.db.execute('DELETE FROM featured_tour_cards WHERE id = ?', [id]);
    this.db.logAudit({
      actorId: actorContext.user?.id,
      actorRole: 'admin',
      action: 'tours.removed',
      entityType: 'featured_tour_card',
      entityId: id,
      beforeState: { title: existing.title }
    });
    return { success: true, id, removed: true };
  }

  // Unified Customer Directory across Tour, Cab, Travel & Vacation
  getCustomersSummary(actorContext) {
    this.assertAdmin(actorContext);
    const profiles = this.db.query(`
      SELECT id, email, phone, display_name, role, status, created_at
      FROM user_profiles
      WHERE role = 'customer'
      ORDER BY created_at DESC
      LIMIT 250
    `);

    const tourCounts = this.db.query('SELECT customer_id, COUNT(*) as cnt FROM hotel_booking_requests GROUP BY customer_id');
    const cabCounts = this.db.query('SELECT customer_id, COUNT(*) as cnt, COALESCE(SUM(estimated_fare_inr), 0) as spend FROM cab_rides GROUP BY customer_id');
    const travelCounts = this.db.query('SELECT customer_id, COUNT(*) as cnt FROM travel_bookings GROUP BY customer_id');
    const bookSpend = this.db.query("SELECT customer_id, COUNT(*) as cnt, COALESCE(SUM(total_amount_paise), 0) as paise FROM bookings WHERE status = 'confirmed' GROUP BY customer_id");

    const tMap = new Map(tourCounts.map(r => [r.customer_id, r.cnt]));
    const cMap = new Map(cabCounts.map(r => [r.customer_id, r]));
    const trMap = new Map(travelCounts.map(r => [r.customer_id, r.cnt]));
    const bMap = new Map(bookSpend.map(r => [r.customer_id, r]));

    return profiles.map(u => {
      const c = cMap.get(u.id) || {};
      const b = bMap.get(u.id) || {};
      return {
        id: u.id,
        displayName: u.display_name || 'Traveler',
        email: u.email || '',
        phone: u.phone || '',
        status: u.status,
        tourCount: tMap.get(u.id) || 0,
        cabCount: c.cnt || 0,
        travelCount: trMap.get(u.id) || 0,
        confirmedBookingsCount: b.cnt || 0,
        totalSpendINR: Math.round(((b.paise || 0) / 100) + (c.spend || 0)),
        createdAt: u.created_at
      };
    });
  }

  // Payments & Escrow Ledger
  getPaymentsLedger(actorContext) {
    this.assertAdmin(actorContext);
    const tourBookings = this.db.query(`
      SELECT b.id, b.booking_reference, b.total_amount_paise, pay.provider_payment_id as payment_reference,
             b.status, b.confirmed_at, b.created_at, b.terms_snapshot,
             req.guest_name, req.guest_phone, req.destination, req.service_category,
             COALESCE(v.business_name, p.name) as vendor_name
      FROM bookings b
      LEFT JOIN hotel_booking_requests req ON b.request_id = req.id
      LEFT JOIN properties p ON b.property_id = p.id
      LEFT JOIN vendor_accounts v ON p.vendor_id = v.id
      LEFT JOIN payments pay ON pay.booking_id = b.id
      ORDER BY b.created_at DESC
      LIMIT 150
    `);

    const tourPayments = tourBookings.map(b => {
      let terms = {};
      try { terms = JSON.parse(b.terms_snapshot || '{}'); } catch (_) {}
      const totalINR = Math.round((b.total_amount_paise || 0) / 100);
      const advancePaidINR = terms.advancePaidINR || Math.round(totalINR * 0.315);
      return {
        id: b.id,
        reference: b.booking_reference,
        category: b.service_category === 'vacation' ? 'Vacation Escape' : 'Tour Package',
        customerName: b.guest_name || 'Traveler',
        customerPhone: b.guest_phone || '',
        partnerName: b.vendor_name || 'Verified Partner',
        destination: b.destination || 'India',
        totalINR,
        paidINR: advancePaidINR,
        paymentReference: b.payment_reference || 'escrow_settled',
        status: b.status,
        createdAt: b.confirmed_at || b.created_at
      };
    });

    const completedCabs = this.db.query(`
      SELECT id, ride_reference, customer_name, customer_phone, driver_name,
             pickup_address, destination_address, distance_km, estimated_fare_inr, status, completed_at, created_at
      FROM cab_rides
      WHERE status = 'completed'
      ORDER BY created_at DESC
      LIMIT 100
    `).map(r => ({
      id: r.id,
      reference: r.ride_reference,
      category: 'Cab Ride',
      customerName: r.customer_name,
      customerPhone: r.customer_phone,
      partnerName: r.driver_name || 'Assigned Driver',
      destination: `${r.pickup_address} -> ${r.destination_address} (${r.distance_km} km)`,
      totalINR: r.estimated_fare_inr,
      paidINR: r.estimated_fare_inr,
      paymentReference: 'cab_completed_fare',
      status: 'settled',
      createdAt: r.completed_at || r.created_at
    }));

    return [...tourPayments, ...completedCabs].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  }

  // Refund Requests (Tour/Hotel/Vacation Cancellations + Cancelled Paid Cabs)
  getRefundRequests(actorContext) {
    this.assertAdmin(actorContext);

    const tourRefunds = this.db.query(`
      SELECT cr.id as cancel_id, cr.booking_id, cr.requester_role, cr.reason, cr.policy_snapshot,
             cr.calculated_refund_paise, cr.status as cancel_status, cr.admin_notes, cr.created_at as requested_at, cr.reviewed_at,
             b.booking_reference, b.total_amount_paise, b.terms_snapshot, b.status as booking_status,
             req.guest_name, req.guest_phone, req.guest_email, req.destination, req.service_category,
             pay.id as payment_row_id, pay.provider_payment_id, pay.amount_paise as paid_paise,
             rf.id as refund_row_id, rf.status as refund_status, rf.provider_refund_id, rf.amount_paise as refunded_paise, rf.processed_at
      FROM cancellation_requests cr
      JOIN bookings b ON cr.booking_id = b.id
      LEFT JOIN hotel_booking_requests req ON b.request_id = req.id
      LEFT JOIN payments pay ON pay.booking_id = b.id
      LEFT JOIN refunds rf ON rf.booking_id = b.id
      ORDER BY cr.created_at DESC
      LIMIT 150
    `).map(r => {
      let terms = {};
      try { terms = JSON.parse(r.terms_snapshot || '{}'); } catch (_) {}
      const paidINR = r.paid_paise
        ? Math.round(r.paid_paise / 100)
        : (terms.advancePaidINR || Math.round((r.total_amount_paise || 0) / 100 * 0.315));
      const suggestedRefundINR = r.calculated_refund_paise ? Math.round(r.calculated_refund_paise / 100) : paidINR;
      const refundStatus = r.refund_status || (r.cancel_status === 'processed' ? 'completed' : r.cancel_status === 'rejected' ? 'rejected' : 'requested');
      return {
        id: r.cancel_id,
        sourceType: 'tour',
        sourceId: r.cancel_id,
        bookingId: r.booking_id,
        paymentRowId: r.payment_row_id || null,
        reference: r.booking_reference,
        category: r.service_category === 'vacation' ? 'Vacation Escape' : 'Tour / Hotel',
        customerName: r.guest_name || 'Traveler',
        customerPhone: r.guest_phone || '',
        customerEmail: r.guest_email || '',
        destination: r.destination || 'India',
        paidINR,
        suggestedRefundINR,
        refundedINR: r.refunded_paise ? Math.round(r.refunded_paise / 100) : 0,
        razorpayPaymentId: r.provider_payment_id || '',
        providerRefundId: r.provider_refund_id || '',
        reason: r.reason || 'Requested cancellation refund',
        policySnapshot: r.policy_snapshot || '',
        refundStatus,
        adminNotes: r.admin_notes || '',
        requestedAt: r.requested_at,
        processedAt: r.processed_at || r.reviewed_at || null
      };
    });

    const cabRefunds = this.db.query(`
      SELECT id, ride_reference, customer_name, customer_phone, customer_email,
             pickup_address, destination_address, deposit_amount_inr, agreed_fare_inr, estimated_fare_inr,
             payment_status, payment_transaction_id, status, cancelled_at, created_at,
             refund_status, refund_amount_inr, refund_notes
      FROM cab_rides
      WHERE payment_status IN ('paid', 'refunded')
        AND (status = 'cancelled' OR refund_status IS NOT NULL)
      ORDER BY COALESCE(cancelled_at, created_at) DESC
      LIMIT 150
    `).map(r => {
      const paidINR = Number(r.deposit_amount_inr || 0);
      const st = r.refund_status || (r.payment_status === 'refunded' ? 'completed' : 'requested');
      return {
        id: r.id,
        sourceType: 'cab',
        sourceId: r.id,
        bookingId: r.id,
        paymentRowId: null,
        reference: r.ride_reference,
        category: 'Cab Booking',
        customerName: r.customer_name || 'Traveler',
        customerPhone: r.customer_phone || '',
        customerEmail: r.customer_email || '',
        destination: `${r.pickup_address || ''} → ${r.destination_address || ''}`,
        paidINR,
        suggestedRefundINR: paidINR,
        refundedINR: Number(r.refund_amount_inr || 0),
        razorpayPaymentId: r.payment_transaction_id || '',
        providerRefundId: (r.refund_notes && r.refund_notes.match(/rfnd_[A-Za-z0-9_]+/)?.[0]) || '',
        reason: 'Cab booking cancelled / refund requested',
        policySnapshot: 'Cab 20% confirmation deposit',
        refundStatus: st,
        adminNotes: r.refund_notes || '',
        requestedAt: r.cancelled_at || r.created_at,
        processedAt: r.payment_status === 'refunded' ? (r.cancelled_at || r.created_at) : null
      };
    });

    return [...tourRefunds, ...cabRefunds].sort((a, b) => String(b.requestedAt || '').localeCompare(String(a.requestedAt || '')));
  }

  async processAdminRefund({ actorContext, paymentAdapter, sourceType, sourceId, refundAmountINR, adminNotes = '' }) {
    this.assertAdmin(actorContext);
    const amountINR = Math.round(Number(refundAmountINR || 0));
    if (!Number.isFinite(amountINR) || amountINR < 1) {
      throw new Error('Enter a valid refund amount in INR (minimum ₹1)');
    }

    if (sourceType === 'cab') {
      const ride = this.db.queryOne('SELECT * FROM cab_rides WHERE id = ? OR ride_reference = ?', [sourceId, sourceId]);
      if (!ride) throw new Error('Cab booking not found');
      if (ride.payment_status === 'refunded' || ride.refund_status === 'completed') {
        throw new Error('This cab booking has already been refunded');
      }
      const maxPaid = Number(ride.deposit_amount_inr || ride.agreed_fare_inr || 0);
      if (maxPaid > 0 && amountINR > maxPaid) {
        throw new Error(`Refund amount ₹${amountINR} cannot exceed paid amount ₹${maxPaid}`);
      }

      const rzpRes = await paymentAdapter.createRazorpayLiveRefund({
        providerPaymentId: ride.payment_transaction_id,
        amountPaise: amountINR * 100,
        notes: { sourceType: 'cab', rideReference: ride.ride_reference, processedBy: actorContext.user?.email || 'admin' }
      });

      const noteStr = `${adminNotes ? adminNotes + ' · ' : ''}Razorpay Refund ID: ${rzpRes.refundId} (${rzpRes.mode})`;
      this.db.transaction((tx) => {
        tx.execute(`
          UPDATE cab_rides
          SET payment_status = 'refunded',
              refund_status = 'completed',
              refund_amount_inr = ?,
              refund_notes = ?,
              updated_at = datetime('now')
          WHERE id = ?
        `, [amountINR, noteStr, ride.id]);
        tx.logAudit({
          actorId: actorContext.user?.id || 'admin',
          actorRole: 'admin',
          action: 'admin.cab_refund_processed',
          entityType: 'cab_ride',
          entityId: ride.id,
          afterState: { refundAmountINR: amountINR, providerRefundId: rzpRes.refundId, mode: rzpRes.mode }
        });
      });

      return {
        success: true,
        sourceType: 'cab',
        reference: ride.ride_reference,
        refundAmountINR: amountINR,
        providerRefundId: rzpRes.refundId,
        mode: rzpRes.mode
      };
    }

    // Tour / Hotel / Vacation cancellation refund
    const cr = this.db.queryOne('SELECT * FROM cancellation_requests WHERE id = ?', [sourceId]);
    if (!cr) throw new Error('Cancellation refund request not found');
    if (cr.status === 'processed') {
      throw new Error('This refund request has already been processed');
    }
    const booking = this.db.queryOne('SELECT * FROM bookings WHERE id = ?', [cr.booking_id]);
    if (!booking) throw new Error('Associated booking not found');
    const payment = this.db.queryOne('SELECT * FROM payments WHERE booking_id = ? ORDER BY created_at DESC LIMIT 1', [booking.id]);

    const rzpRes = await paymentAdapter.createRazorpayLiveRefund({
      providerPaymentId: payment?.provider_payment_id || '',
      amountPaise: amountINR * 100,
      notes: { sourceType: 'tour', bookingReference: booking.booking_reference, processedBy: actorContext.user?.email || 'admin' }
    });

    this.db.transaction((tx) => {
      if (payment) {
        const existingRf = tx.queryOne('SELECT id FROM refunds WHERE booking_id = ?', [booking.id]);
        if (existingRf) {
          tx.execute(`
            UPDATE refunds
            SET amount_paise = ?, status = 'completed', provider_refund_id = ?,
                approved_by = ?, approved_at = datetime('now'), processed_at = datetime('now'), updated_at = datetime('now')
            WHERE id = ?
          `, [amountINR * 100, rzpRes.refundId, actorContext.user?.id || null, existingRf.id]);
        } else {
          tx.execute(`
            INSERT INTO refunds (id, payment_id, booking_id, amount_paise, currency, reason, status, provider_refund_id, approved_by, approved_at, processed_at)
            VALUES (?, ?, ?, ?, 'INR', ?, 'completed', ?, ?, datetime('now'), datetime('now'))
          `, [tx.uuid(), payment.id, booking.id, amountINR * 100, cr.reason || 'Admin approved refund', rzpRes.refundId, actorContext.user?.id || null]);
        }
        tx.execute("UPDATE payments SET status = 'refunded', updated_at = datetime('now') WHERE id = ?", [payment.id]);
      }

      tx.execute(`
        UPDATE cancellation_requests
        SET status = 'processed', admin_notes = ?, reviewed_by = ?, reviewed_at = datetime('now')
        WHERE id = ?
      `, [adminNotes || `Refunded ₹${amountINR} via Razorpay (${rzpRes.refundId})`, actorContext.user?.id || null, cr.id]);

      tx.execute("UPDATE bookings SET status = 'refunded', updated_at = datetime('now') WHERE id = ?", [booking.id]);
      tx.logAudit({
        actorId: actorContext.user?.id || 'admin',
        actorRole: 'admin',
        action: 'admin.tour_refund_processed',
        entityType: 'cancellation_request',
        entityId: cr.id,
        afterState: { bookingReference: booking.booking_reference, refundAmountINR: amountINR, providerRefundId: rzpRes.refundId, mode: rzpRes.mode }
      });
    });

    return {
      success: true,
      sourceType: 'tour',
      reference: booking.booking_reference,
      refundAmountINR: amountINR,
      providerRefundId: rzpRes.refundId,
      mode: rzpRes.mode
    };
  }

  rejectAdminRefund({ actorContext, sourceType, sourceId, adminNotes = '' }) {
    this.assertAdmin(actorContext);
    return this.db.transaction((tx) => {
      if (sourceType === 'cab') {
        tx.execute("UPDATE cab_rides SET refund_status = 'rejected', refund_notes = ?, updated_at = datetime('now') WHERE id = ?", [adminNotes || 'Refund rejected by admin', sourceId]);
      } else {
        tx.execute("UPDATE cancellation_requests SET status = 'rejected', admin_notes = ?, reviewed_by = ?, reviewed_at = datetime('now') WHERE id = ?", [adminNotes || 'Refund rejected by admin', actorContext.user?.id || null, sourceId]);
      }
      tx.logAudit({
        actorId: actorContext.user?.id || 'admin',
        actorRole: 'admin',
        action: 'admin.refund_rejected',
        entityType: sourceType === 'cab' ? 'cab_ride' : 'cancellation_request',
        entityId: sourceId,
        afterState: { adminNotes }
      });
      return { success: true };
    });
  }

  resetAllBookingsAndCounters(actorContext) {
    this.assertAdmin(actorContext);
    const tablesToClear = [
      'trip_location_updates',
      'trip_safety_events',
      'trip_share_tokens',
      'trip_companion_checklists',
      'trip_reviews',
      'trip_tracking_sessions',
      'cab_negotiation_messages',
      'cab_ride_offers',
      'cab_driver_cancellations',
      'cab_rides',
      'travel_bookings',
      'vacation_bookings',
      'trek_bookings',
      'notification_attempts',
      'notifications',
      'webhook_events',
      'commission_ledger',
      'support_cases',
      'support_messages',
      'refunds',
      'cancellation_requests',
      'payments',
      'booking_room_nights',
      'bookings',
      'inventory_holds',
      'hotel_offers',
      'booking_request_recipients',
      'hotel_booking_requests',
      'analytics_events',
      'analytics_sessions',
      'analytics_visitors',
      'audit_logs'
    ];

    return this.db.transaction((tx) => {
      let clearedTables = 0;
      for (const tbl of tablesToClear) {
        try {
          tx.execute(`DELETE FROM ${tbl}`);
          clearedTables++;
        } catch (_) {}
      }
      try {
        tx.execute('UPDATE vendor_accounts SET driver_cancel_count = 0, driver_cancel_blocked = 0, driver_cancel_window_start = NULL');
      } catch (_) {}

      tx.logAudit({
        actorId: actorContext.user?.id || 'admin',
        actorRole: 'admin',
        action: 'admin.reset_all_bookings',
        entityType: 'system',
        entityId: 'bookings_reset',
        afterState: { clearedTables, resetAt: new Date().toISOString() }
      });

      return { success: true, clearedTables };
    });
  }

  // System Settings (Driver Cancellation Limit, Cab Rate, Dispatch Settings)
  getSystemSettings(actorContext) {
    this.assertAdmin(actorContext);
    const rows = this.db.query('SELECT key, value, description, updated_at FROM system_settings ORDER BY key ASC');
    return rows.map(r => {
      let val = r.value;
      try { val = JSON.parse(r.value); } catch (_) {}
      return { key: r.key, value: val, description: r.description, updatedAt: r.updated_at };
    });
  }

  updateSystemSetting({ key, value, actorContext }) {
    this.assertAdmin(actorContext);
    const cleanKey = String(key || '').trim();
    const allowedKeys = new Set([
      'driver_cancellation_limit',
      'cab_rate_per_km_inr',
      'dispatch.first_batch_size',
      'dispatch.max_properties_contacted',
      'dispatch.vendor_response_deadline_hours',
      'booking.inventory_hold_minutes',
      'policy.default_commission_bps'
    ]);
    if (!allowedKeys.has(cleanKey)) {
      throw new Error(`Setting "${cleanKey}" is not configurable`);
    }
    const numVal = Number(value);
    if (!Number.isFinite(numVal) || numVal <= 0) {
      throw new Error(`Setting "${cleanKey}" must be a positive number`);
    }
    const cleanStr = String(Math.floor(numVal));
    this.db.execute(`
      INSERT INTO system_settings (key, value, description, updated_at)
      VALUES (?, ?, ?, datetime('now'))
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')
    `, [cleanKey, JSON.stringify(cleanStr), `Updated by admin`]);

    this.db.logAudit({
      actorId: actorContext.user?.id,
      actorRole: 'admin',
      action: 'settings.update',
      entityType: 'system_setting',
      entityId: cleanKey,
      afterState: { key: cleanKey, value: cleanStr }
    });

    return { key: cleanKey, value: cleanStr };
  }

  // Unified Executive Overview & Reports
  getUnifiedOverview(actorContext) {
    this.assertAdmin(actorContext);
    const baseMetrics = this.getOperationalMetrics(actorContext);
    const cabTotal = this.db.queryOne('SELECT COUNT(*) as c FROM cab_rides').c;
    const cabActive = this.db.queryOne("SELECT COUNT(*) as c FROM cab_rides WHERE status IN ('requested', 'accepted', 'navigating_to_pickup', 'arrived_at_pickup', 'in_progress', 'navigating_to_destination')").c;
    const cabCompleted = this.db.queryOne("SELECT COUNT(*) as c FROM cab_rides WHERE status = 'completed'").c;
    const cabCancelled = this.db.queryOne("SELECT COUNT(*) as c FROM cab_rides WHERE status LIKE 'cancelled%'").c;
    const cabRevenueINR = this.db.queryOne("SELECT COALESCE(SUM(estimated_fare_inr), 0) as s FROM cab_rides WHERE status = 'completed'").s;

    const travelTotal = this.db.queryOne('SELECT COUNT(*) as c FROM travel_bookings').c;
    const travelActive = this.db.queryOne("SELECT COUNT(*) as c FROM travel_bookings WHERE status IN ('requested', 'assigned', 'confirmed', 'in_progress')").c;
    const vacReqTotal = this.db.queryOne("SELECT COUNT(*) as c FROM hotel_booking_requests WHERE service_category = 'vacation'").c;
    let vacPkgTotal = 0;
    try { vacPkgTotal = this.db.queryOne('SELECT COUNT(*) as c FROM vacation_bookings').c; } catch (_) {}
    const vacationTotal = vacReqTotal + vacPkgTotal;

    const driversOnline = this.db.queryOne("SELECT COUNT(*) as c FROM vendor_accounts WHERE LOWER(TRIM(status)) = 'active' AND COALESCE(is_driver_online, 1) = 1").c;
    const driversBlockedCancel = this.db.queryOne("SELECT COUNT(*) as c FROM vendor_accounts WHERE COALESCE(driver_cancel_blocked, 0) = 1").c;
    const customersCount = this.db.queryOne("SELECT COUNT(*) as c FROM user_profiles WHERE role = 'customer'").c;

    return {
      ...baseMetrics,
      cabTotal,
      cabActive,
      cabCompleted,
      cabCancelled,
      cabRevenueINR,
      travelTotal,
      travelActive,
      vacationTotal,
      driversOnline,
      driversBlockedCancel,
      customersCount
    };
  }
}

module.exports = { AdminService };
