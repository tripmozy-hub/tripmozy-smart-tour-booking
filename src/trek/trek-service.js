// ============================================================================
// TripMozy Trekkings Service
// Curated Himalayan & Sahyadri Trekking Expeditions Catalog, Admin CRUD,
// and Booking Persistence synced with Customer My Trips & Admin Console.
// ============================================================================

const crypto = require('node:crypto');
const { AccessControlError } = require('../auth/roles');
const { calculateDiscountPercent, resolvePackageImage, isTrekPackageRow, PACKAGE_COVER_MAP } = require('../tours/tour-catalog-data');

const DEFAULT_TREKS = Object.freeze([
  {
    id: 'trek-hampta-pass',
    title: 'Hampta Pass Crossover Trek',
    destination: 'Manali to Chandra Valley, Himachal Pradesh',
    difficulty: 'Moderate',
    altitudeFt: '14,039 ft',
    durationLabel: '4 Nights / 5 Days',
    nights: 4,
    days: 5,
    pricePerPersonINR: 8999,
    discountBadge: '10% OFF',
    rating: 4.9,
    reviewsLabel: '1.6k+ trekkers',
    image: '/images/hero-himalaya.jpg',
    overview: 'Dramatic crossover from lush Kullu pine meadows into stark Lahaul desert valleys with Chandratal Lake excursion.',
    inclusions: ['Trek Leader & Guides', 'Alpine Tents & Sleeping Bags', 'All Nutritious Meals', 'Forest Permits'],
    highlights: [
      '4 Nights / 5 Days · Max Altitude 14,039 ft',
      'Cross-over from green Kullu Valley to barren Lahaul',
      'Optional drive to crescent-shaped Chandratal Lake'
    ]
  },
  {
    id: 'trek-kedarkantha',
    title: 'Kedarkantha Summit Snow Trek',
    destination: 'Sankri, Uttarakhand',
    difficulty: 'Moderate',
    altitudeFt: '12,500 ft',
    durationLabel: '5 Nights / 6 Days',
    nights: 5,
    days: 6,
    pricePerPersonINR: 7499,
    discountBadge: '5% OFF',
    rating: 4.9,
    reviewsLabel: '2.4k+ trekkers',
    image: '/images/circuit-kashmir.jpg',
    overview: 'Classic winter & spring summit climb through Juda Ka Talab frozen lake and 360-degree Garhwal Himalayan views.',
    inclusions: ['Certified Mountaineers', 'Microspikes & Gaiters', 'Basecamp Stay + Tents', 'All Meals Included'],
    highlights: [
      '5 Nights / 6 Days · Summit at 12,500 ft',
      'Juda Ka Talab pine campsite',
      'Sunrise panorama of Swargarohini & Bandarpoonch'
    ]
  },
  {
    id: 'trek-valley-of-flowers',
    title: 'Valley of Flowers & Hemkund',
    destination: 'Govindghat, Uttarakhand',
    difficulty: 'Easy',
    altitudeFt: '14,100 ft',
    durationLabel: '5 Nights / 6 Days',
    nights: 5,
    days: 6,
    pricePerPersonINR: 9800,
    discountBadge: '8% OFF',
    rating: 4.8,
    reviewsLabel: '1.3k+ trekkers',
    image: '/images/hero-himalaya.jpg',
    overview: 'UNESCO World Heritage alpine valley carpeted with hundreds of rare Himalayan wildflowers and glacial streams.',
    inclusions: ['Ghangaria Guest House', 'Guided Valley Walks', 'Breakfast & Dinner', 'Haridwar Transfers'],
    highlights: [
      '5 Nights / 6 Days · UNESCO Heritage Biosphere',
      'Explore blooming alpine meadows & Pushpawati River',
      'Sacred Hemkund Sahib high-altitude glacial lake'
    ]
  },
  {
    id: 'trek-triund-ridge',
    title: 'Triund Ridge Weekend Trek',
    destination: 'McLeod Ganj, Dharamshala',
    difficulty: 'Easy',
    altitudeFt: '9,350 ft',
    durationLabel: '1 Night / 2 Days',
    nights: 1,
    days: 2,
    pricePerPersonINR: 3499,
    discountBadge: 'BEGINNER',
    rating: 4.7,
    reviewsLabel: '3.0k+ trekkers',
    image: '/images/hero-himalaya.jpg',
    overview: 'Quick weekend ridge climb facing the dramatic Dhauladhar snow wall — ideal for first-time Himalayan trekkers.',
    inclusions: ['Local Trek Guide', 'Dome Tents & Bonfire', 'Dinner & Breakfast', 'Trekking Poles'],
    highlights: [
      '1 Night / 2 Days · 9 km scenic oak & rhododendron trail',
      'Sunset & starry night camping under Dhauladhar peaks',
      'Beginner-friendly weekend escape from Delhi/Chandigarh'
    ]
  }
]);

function addDaysIso(dateStr, days) {
  const dt = new Date(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return dateStr;
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function toArr(v) {
  return Array.isArray(v)
    ? v.map(x => String(x).trim()).filter(Boolean)
    : String(v || '').split(/[,\n]/).map(x => x.trim()).filter(Boolean);
}

class TrekService {
  constructor(db, notifService = null) {
    this.db = db;
    this.notifService = notifService;
    this.ensureCatalogSeeded();
  }

  ensureCatalogSeeded() {
    try {
      const seededFlag = this.db.queryOne("SELECT value FROM system_settings WHERE key = 'trek_catalog_seeded'");
      const existingCount = this.db.queryOne('SELECT COUNT(*) as c FROM trek_packages');
      if (seededFlag || (existingCount && existingCount.c > 0)) return;

      const stmt = this.db.db.prepare(`
        INSERT OR IGNORE INTO trek_packages (
          id, title, destination, difficulty, altitude_ft, duration_label, nights, days,
          price_per_person_inr, discount_percent, discount_badge, rating,
          reviews_label, image_url, overview, inclusions_json, highlights_json,
          is_active, display_order
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
      `);
      DEFAULT_TREKS.forEach((t, idx) => {
        const discMatch = String(t.discountBadge || '').match(/(\d+)/);
        const discPct = discMatch ? parseInt(discMatch[1], 10) : 0;
        stmt.run(
          t.id,
          t.title,
          t.destination,
          t.difficulty,
          t.altitudeFt,
          t.durationLabel,
          t.nights,
          t.days,
          t.pricePerPersonINR,
          discPct,
          t.discountBadge,
          t.rating,
          t.reviewsLabel,
          PACKAGE_COVER_MAP[t.id] || t.image,
          t.overview,
          JSON.stringify(t.inclusions || []),
          JSON.stringify(t.highlights || []),
          idx + 1
        );
      });
      this.db.db.prepare(`
        INSERT OR IGNORE INTO system_settings (key, value, description)
        VALUES ('trek_catalog_seeded', '"1"', 'Initial curated trekking packages seeded')
      `).run();
    } catch (_) {}
  }

  formatTrek(row) {
    if (!row) return null;
    let inclusions = [];
    let highlights = [];
    try { inclusions = JSON.parse(row.inclusions_json || '[]'); } catch (_) {}
    try { highlights = JSON.parse(row.highlights_json || '[]'); } catch (_) {}
    const rate = Number(row.price_per_person_inr || 7500);
    const discPct = Math.max(0, Math.min(90, Number(row.discount_percent || 0)));
    const finalPrice = discPct > 0 ? Math.round(rate * (1 - discPct / 100)) : rate;

    return {
      id: row.id,
      title: row.title,
      destination: row.destination,
      difficulty: row.difficulty || 'Moderate',
      altitudeFt: row.altitude_ft || '',
      durationLabel: row.duration_label || `${row.nights || 4} Nights / ${(row.nights || 4) + 1} Days`,
      nights: Number(row.nights || 4),
      days: Number(row.days || (row.nights || 4) + 1),
      baseRatePerPersonINR: rate,
      pricePerPersonINR: finalPrice,
      discountPercent: discPct,
      discountBadge: row.discount_badge || (discPct > 0 ? `${discPct}% OFF` : ''),
      rating: Number(row.rating || 4.8),
      reviewsLabel: row.reviews_label || '1.2k+ trekkers',
      startDate: row.start_date || '',
      endDate: row.end_date || '',
      image: row.image_url || '/images/hero-himalaya.jpg',
      overview: row.overview || '',
      inclusions,
      highlights,
      isActive: row.is_active !== 0,
      isFeatured: row.is_featured === 1,
      createdAt: row.created_at
    };
  }

  getCatalog({ includeInactive = false } = {}) {
    try {
      this.ensureCatalogSeeded();
      const whereSql = includeInactive ? '' : 'WHERE is_active = 1';
      const rows = this.db.query(`
        SELECT * FROM trek_packages
        ${whereSql}
        ORDER BY COALESCE(is_featured, 0) DESC, display_order ASC, created_at DESC
      `);
      if (rows.length > 0) {
        return rows.map(r => this.formatTrek(r));
      }
      const seededFlag = this.db.queryOne("SELECT value FROM system_settings WHERE key = 'trek_catalog_seeded'");
      if (seededFlag) return [];
    } catch (_) {}
    return DEFAULT_TREKS;
  }

  formatTourAsTrek(row) {
    if (!row) return null;
    let inclusions = [];
    let highlights = [];
    try { inclusions = JSON.parse(row.inclusions_json || '[]'); } catch (_) {}
    try { highlights = JSON.parse(row.highlights_json || '[]'); } catch (_) {}
    const orig = Number(row.original_price_inr || row.starting_price_inr || 0);
    const sell = Number(row.selling_price_inr || row.discounted_rate_inr || row.starting_price_inr || orig);
    const discPct = calculateDiscountPercent(orig, sell);
    const nights = Number(row.nights || Math.max(1, Number(row.days || 5) - 1));
    const days = Number(row.days || (nights + 1));
    const overview = String(row.overview || '');
    const lowerOv = overview.toLowerCase();
    let difficulty = 'Moderate';
    if (lowerOv.includes('difficult') || lowerOv.includes('challenging') || lowerOv.includes('strenuous')) difficulty = 'Challenging';
    else if (lowerOv.includes('expedition') || lowerOv.includes('peak')) difficulty = 'Expedition';
    else if (lowerOv.includes('easy') && !lowerOv.includes('moderate')) difficulty = 'Easy';
    const altMatch = overview.match(/(\d[\d,\-–]*\s*ft)/i);

    return {
      id: row.id,
      title: row.title,
      destination: row.destination,
      difficulty,
      altitudeFt: altMatch ? altMatch[1] : '',
      durationLabel: row.duration || `${nights} Nights / ${days} Days`,
      nights,
      days,
      baseRatePerPersonINR: orig,
      pricePerPersonINR: sell,
      discountPercent: discPct,
      discountBadge: discPct > 0 ? `${discPct}% OFF` : (row.badge && row.badge !== 'Package' ? row.badge : ''),
      rating: 4.8,
      reviewsLabel: 'Verified Trek',
      startDate: row.start_date || '',
      endDate: row.end_date || '',
      image: (row.image_url && String(row.image_url).trim())
        ? String(row.image_url).trim()
        : resolvePackageImage(row.destination, row.title, row.id),
      overview,
      inclusions: Array.isArray(inclusions) ? inclusions : [],
      highlights: Array.isArray(highlights) ? highlights : [],
      isActive: row.is_active !== 0,
      isFeatured: row.is_featured === 1,
      packageType: 'tour_trek',
      createdAt: row.created_at
    };
  }

  getUnifiedCatalog({ includeInactive = false } = {}) {
    const trekRows = this.getCatalog({ includeInactive }).map(t => ({ ...t, packageType: 'trek' }));
    const seenIds = new Set(trekRows.map(t => t.id));
    let importedTreks = [];
    try {
      const whereSql = includeInactive ? '' : 'WHERE COALESCE(is_active, 1) = 1';
      const rows = this.db.query(`
        SELECT * FROM featured_tour_cards
        ${whereSql}
        ORDER BY COALESCE(is_featured, 1) DESC, display_order ASC,
                 CASE WHEN source_package_id IS NULL THEN 999999 ELSE source_package_id END ASC,
                 created_at DESC
      `);
      for (const r of rows) {
        if (seenIds.has(r.id) || !isTrekPackageRow(r)) continue;
        importedTreks.push(this.formatTourAsTrek(r));
        seenIds.add(r.id);
      }
    } catch (_) {}
    return [...trekRows, ...importedTreks];
  }

  addTrek(payload = {}, actorContext) {
    if (!actorContext || !actorContext.isAdmin()) {
      throw new AccessControlError('Administrator privileges required');
    }
    const title = String(payload.title || '').trim();
    const destination = String(payload.destination || '').trim();
    if (title.length < 2) throw new Error('Trek title is required');
    if (destination.length < 2) throw new Error('Trek location / trailhead is required');

    const nightsNum = Math.max(1, parseInt(payload.nights, 10) || 4);
    const daysNum = Math.max(nightsNum, parseInt(payload.days, 10) || (nightsNum + 1));
    const durationLabel = String(payload.durationLabel || payload.duration || `${nightsNum} Nights / ${daysNum} Days`).trim();
    const rawRate = parseInt(String(payload.pricePerPersonINR || payload.ratePerPersonINR || payload.rateINR || payload.price || 7500).replace(/[^\d]/g, ''), 10);
    if (!Number.isFinite(rawRate) || rawRate <= 0) throw new Error('Valid per-person trek rate in INR is required');

    const discPct = Math.max(0, Math.min(90, parseInt(payload.discountPercent || 0, 10) || 0));
    const discountBadge = String(payload.discountBadge || payload.badge || (discPct > 0 ? `${discPct}% OFF` : 'EXPEDITION')).trim();
    const difficulty = String(payload.difficulty || 'Moderate').trim();
    const altitudeFt = String(payload.altitudeFt || payload.altitude || '').trim();
    const imageUrl = String(payload.imageUrl || payload.image || '/images/hero-himalaya.jpg').trim();
    const startDate = String(payload.startDate || '').trim() || null;
    const endDate = String(payload.endDate || '').trim() || null;
    const overview = String(payload.overview || payload.caption || '').trim();

    const inclusions = toArr(payload.inclusions);
    const highlights = toArr(payload.highlights);
    if (inclusions.length === 0) inclusions.push('Trek Leader & Guides', 'Alpine Tents & Gear', 'All Meals Included', 'Forest Permits');
    if (highlights.length === 0) highlights.push(`${durationLabel}${altitudeFt ? ` · Max Altitude ${altitudeFt}` : ''}`, `${destination} Guided Expedition`);

    const id = 'trek-' + this.db.uuid().slice(0, 8);
    this.ensureCatalogSeeded();
    this.db.execute(`
      INSERT INTO trek_packages (
        id, title, destination, difficulty, altitude_ft, duration_label, nights, days,
        price_per_person_inr, discount_percent, discount_badge, rating, reviews_label,
        start_date, end_date, image_url, overview, inclusions_json, highlights_json, is_active, display_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 4.8, 'Verified Trek', ?, ?, ?, ?, ?, ?, 1, 0)
    `, [
      id, title, destination, difficulty, altitudeFt, durationLabel, nightsNum, daysNum,
      rawRate, discPct, discountBadge, startDate, endDate, imageUrl, overview,
      JSON.stringify(inclusions), JSON.stringify(highlights)
    ]);

    this.db.logAudit({
      actorId: actorContext.user?.id,
      actorRole: 'admin',
      action: 'trek.package_added',
      entityType: 'trek_package',
      entityId: id,
      afterState: { title, destination, difficulty, ratePerPersonINR: rawRate, discountPercent: discPct }
    });

    return this.formatTrek(this.db.queryOne('SELECT * FROM trek_packages WHERE id = ?', [id]));
  }

  updateTrek({ id, actorContext, ...payload } = {}) {
    if (!actorContext || !actorContext.isAdmin()) {
      throw new AccessControlError('Administrator privileges required');
    }
    if (!id) throw new Error('Trek ID is required');
    const existing = this.db.queryOne('SELECT * FROM trek_packages WHERE id = ?', [id]);
    if (!existing) throw new Error('Trek package not found');

    const title = payload.title !== undefined ? String(payload.title).trim() : existing.title;
    const destination = payload.destination !== undefined ? String(payload.destination).trim() : existing.destination;
    if (title.length < 2) throw new Error('Trek title is required');
    if (destination.length < 2) throw new Error('Trek location is required');

    const difficulty = payload.difficulty !== undefined ? (String(payload.difficulty).trim() || 'Moderate') : existing.difficulty;
    const altitudeFt = payload.altitudeFt !== undefined ? String(payload.altitudeFt).trim() : (existing.altitude_ft || '');

    const nights = payload.nights !== undefined
      ? Math.max(1, parseInt(payload.nights, 10) || existing.nights || 4)
      : Number(existing.nights || 4);
    const days = payload.days !== undefined
      ? Math.max(nights, parseInt(payload.days, 10) || (nights + 1))
      : (payload.nights !== undefined ? nights + 1 : Number(existing.days || (nights + 1)));
    const durationLabel = payload.durationLabel !== undefined
      ? String(payload.durationLabel).trim()
      : (payload.nights !== undefined ? `${nights} Nights / ${days} Days` : existing.duration_label);

    const rateInput = payload.pricePerPersonINR !== undefined
      ? payload.pricePerPersonINR
      : (payload.ratePerPersonINR !== undefined ? payload.ratePerPersonINR : payload.rateINR);
    const rateINR = rateInput !== undefined
      ? parseInt(String(rateInput).replace(/[^\d]/g, ''), 10)
      : Number(existing.price_per_person_inr);
    if (!Number.isFinite(rateINR) || rateINR <= 0) throw new Error('Valid per-person trek rate in INR is required');

    const discPct = payload.discountPercent !== undefined
      ? Math.max(0, Math.min(90, parseInt(payload.discountPercent || 0, 10) || 0))
      : Number(existing.discount_percent || 0);

    let discountBadge = existing.discount_badge || '';
    if (payload.discountBadge !== undefined || payload.badge !== undefined) {
      discountBadge = String(payload.discountBadge ?? payload.badge ?? '').trim();
    } else if (payload.discountPercent !== undefined) {
      discountBadge = discPct > 0 ? `${discPct}% OFF` : 'EXPEDITION';
    }

    const imageUrl = (payload.imageUrl !== undefined || payload.image !== undefined)
      ? (String(payload.imageUrl ?? payload.image ?? '').trim() || existing.image_url)
      : existing.image_url;
    const startDate = payload.startDate !== undefined ? (String(payload.startDate || '').trim() || null) : existing.start_date;
    const endDate = payload.endDate !== undefined ? (String(payload.endDate || '').trim() || null) : existing.end_date;
    const overview = (payload.overview !== undefined || payload.caption !== undefined)
      ? String(payload.overview ?? payload.caption ?? '').trim()
      : existing.overview;

    let inclusionsJson = existing.inclusions_json || '[]';
    if (payload.inclusions !== undefined) {
      const arr = toArr(payload.inclusions);
      if (arr.length > 0) inclusionsJson = JSON.stringify(arr);
    }

    let highlightsJson = existing.highlights_json || '[]';
    if (payload.highlights !== undefined) {
      const arr = toArr(payload.highlights);
      if (arr.length > 0) highlightsJson = JSON.stringify(arr);
    }

    const nextActive = (payload.isActive !== undefined || payload.is_active !== undefined)
      ? ((payload.isActive ?? payload.is_active) ? 1 : 0)
      : (existing.is_active === 0 ? 0 : 1);
    const nextFeatured = (payload.isFeatured !== undefined || payload.is_featured !== undefined)
      ? ((payload.isFeatured ?? payload.is_featured) ? 1 : 0)
      : (existing.is_featured === 1 ? 1 : 0);

    this.db.execute(`
      UPDATE trek_packages
      SET title = ?, destination = ?, difficulty = ?, altitude_ft = ?,
          duration_label = ?, nights = ?, days = ?,
          price_per_person_inr = ?, discount_percent = ?, discount_badge = ?,
          start_date = ?, end_date = ?, image_url = ?, overview = ?,
          inclusions_json = ?, highlights_json = ?, is_active = ?, is_featured = ?, updated_at = datetime('now')
      WHERE id = ?
    `, [
      title, destination, difficulty, altitudeFt,
      durationLabel, nights, days,
      rateINR, discPct, discountBadge,
      startDate, endDate, imageUrl, overview,
      inclusionsJson, highlightsJson, nextActive, nextFeatured, id
    ]);

    this.db.logAudit({
      actorId: actorContext.user?.id,
      actorRole: 'admin',
      action: 'trek.package_updated',
      entityType: 'trek_package',
      entityId: id,
      afterState: { title, destination, difficulty, ratePerPersonINR: rateINR, discountPercent: discPct, isActive: Boolean(nextActive), isFeatured: Boolean(nextFeatured) }
    });

    return this.formatTrek(this.db.queryOne('SELECT * FROM trek_packages WHERE id = ?', [id]));
  }

  removeTrek({ id, actorContext }) {
    if (!actorContext || !actorContext.isAdmin()) {
      throw new AccessControlError('Administrator privileges required');
    }
    this.db.execute('DELETE FROM trek_packages WHERE id = ?', [id]);
    this.db.logAudit({
      actorId: actorContext.user?.id,
      actorRole: 'admin',
      action: 'trek.package_removed',
      entityType: 'trek_package',
      entityId: id
    });
    return { success: true, id, removed: true };
  }

  getTrekByIdOrDestination(trekId, destination = '') {
    const list = this.getUnifiedCatalog();
    if (trekId) {
      const match = list.find(t => t.id === trekId);
      if (match) return match;
    }
    if (destination) {
      const cleanDest = String(destination).trim().toLowerCase();
      const match = list.find(t =>
        t.destination.toLowerCase().includes(cleanDest) ||
        t.title.toLowerCase().includes(cleanDest)
      );
      if (match) return match;
    }
    return list[0] || DEFAULT_TREKS[0];
  }

  generateReference() {
    const year = new Date().getUTCFullYear();
    const row = this.db.queryOne('SELECT COUNT(*) as cnt FROM vacation_bookings');
    const seq = Number((row && row.cnt) || 0) + 1;
    const suffix = crypto.randomBytes(2).toString('hex').toUpperCase();
    return `TMTRK${year}${String(seq).padStart(4, '0')}${suffix.slice(0, 2)}`;
  }

  createBooking({
    customerId = null,
    trekId,
    passengerName,
    age,
    contactNumber,
    email = null,
    numPeople = 2,
    pickupAddress,
    destination,
    travelDate,
    specialRequirements = ''
  }) {
    const cleanName = String(passengerName || '').trim();
    const cleanPhone = String(contactNumber || '').trim();
    const cleanPickup = String(pickupAddress || '').trim();
    const cleanDate = String(travelDate || '').trim();
    const ageNum = parseInt(age, 10);
    const travelers = Math.max(1, Math.min(30, parseInt(numPeople, 10) || 2));

    if (cleanName.length < 2) throw new Error('Full Name is required');
    if (!Number.isFinite(ageNum) || ageNum < 1 || ageNum > 120) throw new Error('Valid age (1-120) is required');
    if (cleanPhone.replace(/\D/g, '').length < 10) throw new Error('Valid 10-digit contact number is required');
    if (cleanPickup.length < 3) throw new Error('Pickup / Basecamp City is required');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) throw new Error('Valid trek start date is required');

    const trek = this.getTrekByIdOrDestination(trekId, destination);
    const chosenDest = String(destination || trek.destination).trim() || trek.destination;
    const returnDate = addDaysIso(cleanDate, trek.nights);
    const totalAmountINR = trek.pricePerPersonINR * travelers;

    const created = this.db.transaction((tx) => {
      let resolvedCustomerId = customerId;
      if (!resolvedCustomerId) {
        const existing = email
          ? tx.queryOne('SELECT id FROM user_profiles WHERE LOWER(email) = LOWER(?) LIMIT 1', [email])
          : tx.queryOne('SELECT id FROM user_profiles WHERE phone = ? LIMIT 1', [cleanPhone]);
        if (existing) {
          resolvedCustomerId = existing.id;
        } else {
          resolvedCustomerId = tx.uuid();
          tx.execute(`
            INSERT INTO user_profiles (id, email, phone, role, display_name, status, is_phone_verified, is_email_verified)
            VALUES (?, ?, ?, 'customer', ?, 'active', 0, 0)
          `, [resolvedCustomerId, email || `trek_${resolvedCustomerId.slice(0, 8)}@tripmozy.local`, cleanPhone, cleanName]);
        }
      } else {
        const custRow = tx.queryOne('SELECT id FROM user_profiles WHERE id = ?', [resolvedCustomerId]);
        if (!custRow) {
          tx.execute(`
            INSERT OR IGNORE INTO user_profiles (id, email, phone, role, display_name, status, is_phone_verified, is_email_verified)
            VALUES (?, ?, ?, 'customer', ?, 'active', 0, 0)
          `, [resolvedCustomerId, email || `trek_${resolvedCustomerId.slice(0, 8)}@tripmozy.local`, cleanPhone, cleanName]);
        }
      }

      const id = tx.uuid();
      const ref = this.generateReference();

      tx.execute(`
        INSERT INTO vacation_bookings (
          id, booking_reference, customer_id, package_id, package_title, destination,
          category, duration_label, nights, price_per_person_inr, num_travelers,
          total_amount_inr, travel_date, return_date, passenger_name, age,
          contact_number, email, pickup_address, special_requirements, package_image, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'confirmed')
      `, [
        id, ref, resolvedCustomerId, trek.id, trek.title, chosenDest,
        `Trekking · ${trek.difficulty}`, trek.durationLabel, trek.nights, trek.pricePerPersonINR, travelers,
        totalAmountINR, cleanDate, returnDate, cleanName, ageNum,
        cleanPhone, email || null, cleanPickup,
        String(specialRequirements || '').trim().slice(0, 1000),
        trek.image
      ]);

      tx.logAudit({
        actorId: resolvedCustomerId,
        actorRole: 'customer',
        action: 'trek.booking_created',
        entityType: 'trek_booking',
        entityId: id,
        afterState: {
          bookingReference: ref,
          trekTitle: trek.title,
          destination: chosenDest,
          numTravelers: travelers,
          totalAmountINR
        }
      });

      return tx.queryOne('SELECT * FROM vacation_bookings WHERE id = ?', [id]);
    });

    return created;
  }
}

module.exports = { TrekService, DEFAULT_TREKS };
