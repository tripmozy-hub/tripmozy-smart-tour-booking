// ============================================================================
// TripMozy Vacation Escape Service
// Curated Vacation Packages Catalog, Package Detail Checkout & Persistence
// Synced cleanly with Customer My Trips & Master Admin Vacation Management.
// ============================================================================

const crypto = require('node:crypto');
const { AccessControlError } = require('../auth/roles');
const { calculateDiscountPercent, resolvePackageImage, isTrekPackageRow, isInternationalPackageRow, PACKAGE_COVER_MAP } = require('../tours/tour-catalog-data');

const VACATION_PACKAGES = Object.freeze([
  {
    id: 'andaman-paradise',
    title: 'Andaman Paradise',
    destination: 'Andaman & Nicobar',
    category: 'Beach',
    durationLabel: '4 Nights / 5 Days',
    nights: 4,
    pricePerPersonINR: 18500,
    discountBadge: '5% OFF',
    rating: 4.8,
    reviewsLabel: '2.5k+ reviews',
    image: '/images/circuit-goa.jpg',
    inclusions: ['Flight Included', 'Hotel Stay', 'Meals Included', 'Transfers'],
    highlights: [
      '4 Nights / 5 Days',
      'Visit Cellular Jail, Radhanagar Beach',
      'Premium Beachfront Hotel Stay',
      'Makruzz Cruise Ferry & Coral Transfers'
    ]
  },
  {
    id: 'himachal-adventure',
    title: 'Himachal Adventure',
    destination: 'Manali, Himachal Pradesh',
    category: 'Hill Station',
    durationLabel: '5 Nights / 6 Days',
    nights: 5,
    pricePerPersonINR: 14999,
    discountBadge: '10% OFF',
    rating: 4.7,
    reviewsLabel: '1.8k+ reviews',
    image: '/images/hero-himalaya.jpg',
    inclusions: ['Volvo / Cab', 'Hotel Stay', 'Meals Included', 'Transfers'],
    highlights: [
      '5 Nights / 6 Days',
      'Solang Valley, Atal Tunnel & Sissu Snow Points',
      'Riverside Boutique Mountain Cottage Stay'
    ]
  },
  {
    id: 'kerala-backwaters',
    title: 'Kerala Backwaters & Munnar',
    destination: 'Alleppey & Munnar, Kerala',
    category: 'Beach',
    durationLabel: '4 Nights / 5 Days',
    nights: 4,
    pricePerPersonINR: 16500,
    discountBadge: '8% OFF',
    rating: 4.9,
    reviewsLabel: '2.1k+ reviews',
    image: '/images/circuit-kerala.jpg',
    inclusions: ['Private Cab', 'Houseboat Stay', 'Meals Included', 'Transfers'],
    highlights: [
      '4 Nights / 5 Days',
      'Private AC Houseboat in Alleppey Backwaters',
      'Munnar Tea Estates & Spice Plantation Tour'
    ]
  },
  {
    id: 'kashmir-alpine',
    title: 'Kashmir Alpine Escape',
    destination: 'Srinagar & Gulmarg, J&K',
    category: 'Hill Station',
    durationLabel: '5 Nights / 6 Days',
    nights: 5,
    pricePerPersonINR: 22500,
    discountBadge: '5% OFF',
    rating: 4.9,
    reviewsLabel: '1.9k+ reviews',
    image: '/images/circuit-kashmir.jpg',
    inclusions: ['Flight Assist', 'Houseboat + Hotel', 'Meals Included', 'Transfers'],
    highlights: [
      '5 Nights / 6 Days',
      'Dal Lake Shikara Ride & Gulmarg Gondola',
      'Pahalgam Betaab Valley & Mughal Gardens'
    ]
  },
  {
    id: 'goa-coastal',
    title: 'Goa Sun & Catamaran Retreat',
    destination: 'North & South Goa',
    category: 'Beach',
    durationLabel: '4 Nights / 5 Days',
    nights: 4,
    pricePerPersonINR: 15800,
    discountBadge: '10% OFF',
    rating: 4.8,
    reviewsLabel: '3.1k+ reviews',
    image: '/images/circuit-goa.jpg',
    inclusions: ['Resort Stay', 'Cruise Pass', 'Breakfast Included', 'Transfers'],
    highlights: [
      '4 Nights / 5 Days',
      'Mandovi Sunset Cruise & Old Goa Heritage',
      'Dudhsagar Falls Excursion & Beach Resort'
    ]
  },
  {
    id: 'udaipur-heritage',
    title: 'Udaipur & Jaipur Royal Tour',
    destination: 'Udaipur & Jaipur, Rajasthan',
    category: 'Heritage',
    durationLabel: '4 Nights / 5 Days',
    nights: 4,
    pricePerPersonINR: 19500,
    discountBadge: '7% OFF',
    rating: 4.8,
    reviewsLabel: '1.4k+ reviews',
    image: '/images/circuit-rajasthan.jpg',
    inclusions: ['Chauffeur Cab', 'Heritage Haveli', 'Meals Included', 'Transfers'],
    highlights: [
      '4 Nights / 5 Days',
      'Lake Pichola Sunset Boat & City Palace',
      'Amber Fort & Authentic Rajasthani Dinner'
    ]
  },
  {
    id: 'coorg-ooty',
    title: 'Coorg & Ooty Mist Hills',
    destination: 'Coorg & Ooty, South India',
    category: 'Hill Station',
    durationLabel: '3 Nights / 4 Days',
    nights: 3,
    pricePerPersonINR: 12900,
    discountBadge: '5% OFF',
    rating: 4.7,
    reviewsLabel: '1.2k+ reviews',
    image: '/images/circuit-kerala.jpg',
    inclusions: ['Private AC Cab', 'Estate Villa', 'Breakfast Included', 'Transfers'],
    highlights: [
      '3 Nights / 4 Days',
      'Abbey Falls, Dubare Camp & Botanical Gardens',
      'Tranquil Coffee Plantation Stay'
    ]
  },
  {
    id: 'dubai-international',
    title: 'Dubai Skyline & Desert Retreat',
    destination: 'Dubai, UAE',
    category: 'International',
    durationLabel: '4 Nights / 5 Days',
    nights: 4,
    pricePerPersonINR: 34500,
    discountBadge: '12% OFF',
    rating: 4.9,
    reviewsLabel: '1.6k+ reviews',
    image: '/images/circuit-golden-triangle.jpg',
    inclusions: ['Flight Included', '4-Star Hotel', 'Breakfast & Safari', 'Airport Transfers'],
    highlights: [
      '4 Nights / 5 Days',
      'Burj Khalifa 124th Floor & Dhow Cruise',
      'Red Dunes Desert Safari with BBQ Dinner'
    ]
  }
]);

const VALID_VACATION_STATUSES = new Set(['requested', 'confirmed', 'in_progress', 'completed', 'cancelled']);

function addDaysIso(dateStr, days) {
  const dt = new Date(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return dateStr;
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

class VacationService {
  constructor(db, notifService = null) {
    this.db = db;
    this.notifService = notifService;
    this.ensureCatalogSeeded();
  }

  ensureCatalogSeeded() {
    try {
      const seededFlag = this.db.queryOne("SELECT value FROM system_settings WHERE key = 'vacation_catalog_seeded'");
      const existingCount = this.db.queryOne('SELECT COUNT(*) as c FROM vacation_packages');
      if (seededFlag || (existingCount && existingCount.c > 0)) return;

      const stmt = this.db.db.prepare(`
        INSERT OR IGNORE INTO vacation_packages (
          id, title, destination, category, duration_label, nights, days,
          price_per_person_inr, discount_percent, discount_badge, rating,
          reviews_label, image_url, overview, inclusions_json, highlights_json,
          is_active, display_order
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
      `);
      VACATION_PACKAGES.forEach((p, idx) => {
        const discMatch = String(p.discountBadge || '').match(/(\d+)/);
        const discPct = discMatch ? parseInt(discMatch[1], 10) : 0;
        stmt.run(
          p.id,
          p.title,
          p.destination,
          p.category,
          p.durationLabel,
          p.nights,
          p.nights + 1,
          p.pricePerPersonINR,
          discPct,
          p.discountBadge,
          p.rating,
          p.reviewsLabel,
          PACKAGE_COVER_MAP[p.id] || p.image,
          `${p.title} across ${p.destination}`,
          JSON.stringify(p.inclusions || []),
          JSON.stringify(p.highlights || []),
          idx + 1
        );
      });
      this.db.db.prepare(`
        INSERT OR IGNORE INTO system_settings (key, value, description)
        VALUES ('vacation_catalog_seeded', '"1"', 'Initial curated vacation packages seeded')
      `).run();
    } catch (_) {}
  }

  formatPackage(row) {
    if (!row) return null;
    let inclusions = [];
    let highlights = [];
    try { inclusions = JSON.parse(row.inclusions_json || '[]'); } catch (_) {}
    try { highlights = JSON.parse(row.highlights_json || '[]'); } catch (_) {}
    const rate = Number(row.price_per_person_inr || 15000);
    const discPct = Math.max(0, Math.min(90, Number(row.discount_percent || 0)));
    const finalPrice = discPct > 0 ? Math.round(rate * (1 - discPct / 100)) : rate;

    return {
      id: row.id,
      title: row.title,
      destination: row.destination,
      category: row.category || 'Beach',
      durationLabel: row.duration_label || `${row.nights || 4} Nights / ${(row.nights || 4) + 1} Days`,
      nights: Number(row.nights || 4),
      days: Number(row.days || (row.nights || 4) + 1),
      baseRatePerPersonINR: rate,
      pricePerPersonINR: finalPrice,
      discountPercent: discPct,
      discountBadge: row.discount_badge || (discPct > 0 ? `${discPct}% OFF` : ''),
      rating: Number(row.rating || 4.8),
      reviewsLabel: row.reviews_label || '1.2k+ reviews',
      startDate: row.start_date || '',
      endDate: row.end_date || '',
      image: row.image_url || '/images/circuit-goa.jpg',
      overview: row.overview || '',
      inclusions,
      highlights,
      isActive: row.is_active !== 0,
      isFeatured: row.is_featured === undefined ? true : row.is_featured === 1,
      createdAt: row.created_at
    };
  }

  getCatalog({ includeInactive = false } = {}) {
    try {
      this.ensureCatalogSeeded();
      const whereSql = includeInactive ? '' : 'WHERE is_active = 1';
      const rows = this.db.query(`
        SELECT * FROM vacation_packages
        ${whereSql}
        ORDER BY COALESCE(is_featured, 1) DESC, display_order ASC, created_at DESC
      `);
      if (rows.length > 0) {
        return rows.map(r => this.formatPackage(r));
      }
      const seededFlag = this.db.queryOne("SELECT value FROM system_settings WHERE key = 'vacation_catalog_seeded'");
      if (seededFlag) return [];
    } catch (_) {}
    return VACATION_PACKAGES;
  }

  formatTourAsVacationPackage(row) {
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

    return {
      id: row.id,
      title: row.title,
      destination: row.destination,
      category: row.category || 'Tour Circuit',
      durationLabel: row.duration || `${nights} Nights / ${days} Days`,
      nights,
      days,
      baseRatePerPersonINR: orig,
      pricePerPersonINR: sell,
      discountPercent: discPct,
      discountBadge: discPct > 0 ? `${discPct}% OFF` : (row.badge && row.badge !== 'Package' ? row.badge : ''),
      rating: 4.8,
      reviewsLabel: 'Verified Package',
      startDate: row.start_date || '',
      endDate: row.end_date || '',
      image: (row.image_url && String(row.image_url).trim())
        ? String(row.image_url).trim()
        : resolvePackageImage(row.destination, row.title, row.id),
      overview: row.overview || '',
      inclusions: Array.isArray(inclusions) ? inclusions : [],
      highlights: Array.isArray(highlights) ? highlights : [],
      sourcePackageId: row.source_package_id != null ? Number(row.source_package_id) : null,
      isFeatured: row.is_featured === 1,
      packageType: 'tour',
      createdAt: row.created_at
    };
  }

  getUnifiedCatalog({ includeInternational = false } = {}) {
    const vacRows = this.getCatalog()
      .filter(v => !isTrekPackageRow(v) && (includeInternational || !isInternationalPackageRow(v)))
      .map(v => ({ ...v, packageType: 'vacation' }));
    const seenIds = new Set(vacRows.map(v => v.id));
    let tourRows = [];
    try {
      const rows = this.db.query(`
        SELECT * FROM featured_tour_cards
        WHERE COALESCE(is_active, 1) = 1
        ORDER BY COALESCE(is_featured, 1) DESC, display_order ASC,
                 CASE WHEN source_package_id IS NULL THEN 999999 ELSE source_package_id END ASC,
                 created_at DESC
      `);
      for (const r of rows) {
        if (seenIds.has(r.id) || isTrekPackageRow(r)) continue;
        if (!includeInternational && isInternationalPackageRow(r)) continue;
        tourRows.push(this.formatTourAsVacationPackage(r));
        seenIds.add(r.id);
      }
    } catch (_) {}
    return [...vacRows, ...tourRows];
  }

  getInternationalCatalog({ includeInactive = false } = {}) {
    const vacRows = this.getCatalog({ includeInactive })
      .filter(v => !isTrekPackageRow(v) && isInternationalPackageRow(v))
      .map(v => ({ ...v, packageType: 'vacation' }));
    const seenIds = new Set(vacRows.map(v => v.id));
    let tourRows = [];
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
        if (seenIds.has(r.id) || isTrekPackageRow(r) || !isInternationalPackageRow(r)) continue;
        tourRows.push(this.formatTourAsVacationPackage(r));
        seenIds.add(r.id);
      }
    } catch (_) {}
    return [...vacRows, ...tourRows];
  }

  addPackage(payload = {}, actorContext) {
    if (!actorContext || !actorContext.isAdmin()) {
      throw new AccessControlError('Administrator privileges required');
    }
    const title = String(payload.title || '').trim();
    const destination = String(payload.destination || '').trim();
    if (title.length < 2) throw new Error('Vacation package title is required');
    if (destination.length < 2) throw new Error('Vacation destination is required');

    const nightsNum = Math.max(1, parseInt(payload.nights, 10) || 4);
    const daysNum = Math.max(nightsNum, parseInt(payload.days, 10) || (nightsNum + 1));
    const durationLabel = String(payload.durationLabel || payload.duration || `${nightsNum} Nights / ${daysNum} Days`).trim();
    const rawRate = parseInt(String(payload.pricePerPersonINR || payload.ratePerPersonINR || payload.rateINR || payload.price || 15000).replace(/[^\d]/g, ''), 10);
    if (!Number.isFinite(rawRate) || rawRate <= 0) throw new Error('Valid per-person rate in INR is required');
    const discPct = Math.max(0, Math.min(90, parseInt(payload.discountPercent || 0, 10) || 0));
    const discountBadge = String(payload.discountBadge || (discPct > 0 ? `${discPct}% OFF` : 'CURATED')).trim();
    const category = String(payload.category || 'Beach').trim();
    const imageUrl = String(payload.imageUrl || payload.image || '/images/circuit-goa.jpg').trim();
    const startDate = String(payload.startDate || '').trim() || null;
    const endDate = String(payload.endDate || '').trim() || null;
    const overview = String(payload.overview || '').trim();

    const toArr = (v) => Array.isArray(v)
      ? v.map(x => String(x).trim()).filter(Boolean)
      : String(v || '').split(/[,\n]/).map(x => x.trim()).filter(Boolean);

    const inclusions = toArr(payload.inclusions);
    const highlights = toArr(payload.highlights);
    if (inclusions.length === 0) inclusions.push('Hotel Stay', 'Meals Included', 'Transfers');
    if (highlights.length === 0) highlights.push(durationLabel, `${destination} Guided Sightseeing`);

    const id = 'vac-' + this.db.uuid().slice(0, 8);
    this.ensureCatalogSeeded();
    this.db.execute(`
      INSERT INTO vacation_packages (
        id, title, destination, category, duration_label, nights, days,
        price_per_person_inr, discount_percent, discount_badge, rating, reviews_label,
        start_date, end_date, image_url, overview, inclusions_json, highlights_json, is_active, display_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 4.8, 'Verified Circuit', ?, ?, ?, ?, ?, ?, 1, 0)
    `, [
      id, title, destination, category, durationLabel, nightsNum, daysNum,
      rawRate, discPct, discountBadge, startDate, endDate, imageUrl, overview,
      JSON.stringify(inclusions), JSON.stringify(highlights)
    ]);

    this.db.logAudit({
      actorId: actorContext.user?.id,
      actorRole: 'admin',
      action: 'vacation.package_added',
      entityType: 'vacation_package',
      entityId: id,
      afterState: { title, destination, ratePerPersonINR: rawRate, discountPercent: discPct }
    });

    return this.formatPackage(this.db.queryOne('SELECT * FROM vacation_packages WHERE id = ?', [id]));
  }

  updatePackage({ id, actorContext, ...payload } = {}) {
    if (!actorContext || !actorContext.isAdmin()) {
      throw new AccessControlError('Administrator privileges required');
    }
    this.ensureCatalogSeeded();
    const existing = this.db.queryOne('SELECT * FROM vacation_packages WHERE id = ?', [id]);
    if (!existing) throw new Error('Vacation package not found');

    const title = payload.title !== undefined && String(payload.title).trim() ? String(payload.title).trim() : existing.title;
    const destination = payload.destination !== undefined && String(payload.destination).trim() ? String(payload.destination).trim() : existing.destination;
    const nightsNum = payload.nights !== undefined && String(payload.nights).trim() !== '' ? Math.max(1, parseInt(payload.nights, 10) || existing.nights || 4) : Number(existing.nights || 4);
    const daysNum = payload.days !== undefined && String(payload.days).trim() !== '' ? Math.max(nightsNum, parseInt(payload.days, 10) || (nightsNum + 1)) : (payload.nights !== undefined ? nightsNum + 1 : Number(existing.days || nightsNum + 1));
    const durationLabel = payload.durationLabel !== undefined && String(payload.durationLabel).trim()
      ? String(payload.durationLabel).trim()
      : `${nightsNum} Nights / ${daysNum} Days`;

    let rate = Number(existing.price_per_person_inr || 15000);
    const rawRateVal = payload.pricePerPersonINR ?? payload.ratePerPersonINR ?? payload.rateINR ?? payload.price;
    if (rawRateVal !== undefined && String(rawRateVal).trim() !== '') {
      const parsed = parseInt(String(rawRateVal).replace(/[^\d]/g, ''), 10);
      if (!Number.isFinite(parsed) || parsed < 100) throw new Error('Valid per-person rate in INR is required (min ₹100)');
      rate = parsed;
    }

    const discPct = payload.discountPercent !== undefined && String(payload.discountPercent).trim() !== ''
      ? Math.max(0, Math.min(90, parseInt(payload.discountPercent, 10) || 0))
      : Number(existing.discount_percent || 0);
    const discountBadge = payload.discountBadge !== undefined
      ? String(payload.discountBadge).trim()
      : (discPct > 0 ? `${discPct}% OFF` : (existing.discount_badge && !String(existing.discount_badge).includes('% OFF') ? existing.discount_badge : 'CURATED'));
    const category = payload.category !== undefined && String(payload.category).trim() ? String(payload.category).trim() : (existing.category || 'Beach');
    const imageUrl = (payload.imageUrl !== undefined || payload.image !== undefined) ? (String(payload.imageUrl ?? payload.image ?? '').trim() || existing.image_url) : existing.image_url;
    const startDate = payload.startDate !== undefined ? (String(payload.startDate).trim() || null) : existing.start_date;
    const endDate = payload.endDate !== undefined ? (String(payload.endDate).trim() || null) : existing.end_date;
    const overview = payload.overview !== undefined ? String(payload.overview).trim() : (existing.overview || '');

    const toArr = (v, fallbackJson) => {
      if (v === undefined) { try { return JSON.parse(fallbackJson || '[]'); } catch (_) { return []; } }
      return Array.isArray(v) ? v.map(x => String(x).trim()).filter(Boolean) : String(v || '').split(/[,\n]/).map(x => x.trim()).filter(Boolean);
    };
    const inclusions = toArr(payload.inclusions, existing.inclusions_json);
    const highlights = toArr(payload.highlights, existing.highlights_json);
    const nextActive = (payload.isActive !== undefined || payload.is_active !== undefined)
      ? ((payload.isActive ?? payload.is_active) ? 1 : 0)
      : (existing.is_active === 0 ? 0 : 1);
    const nextFeatured = (payload.isFeatured !== undefined || payload.is_featured !== undefined)
      ? ((payload.isFeatured ?? payload.is_featured) ? 1 : 0)
      : (existing.is_featured === 0 ? 0 : 1);

    this.db.execute(`
      UPDATE vacation_packages
      SET title = ?, destination = ?, category = ?, duration_label = ?, nights = ?, days = ?,
          price_per_person_inr = ?, discount_percent = ?, discount_badge = ?,
          start_date = ?, end_date = ?, image_url = ?, overview = ?,
          inclusions_json = ?, highlights_json = ?, is_active = ?, is_featured = ?, updated_at = datetime('now')
      WHERE id = ?
    `, [
      title, destination, category, durationLabel, nightsNum, daysNum,
      rate, discPct, discountBadge, startDate, endDate, imageUrl, overview,
      JSON.stringify(inclusions), JSON.stringify(highlights), nextActive, nextFeatured, id
    ]);

    this.db.logAudit({
      actorId: actorContext.user?.id,
      actorRole: 'admin',
      action: 'vacation.package_updated',
      entityType: 'vacation_package',
      entityId: id,
      afterState: { title, destination, ratePerPersonINR: rate, discountPercent: discPct, isActive: Boolean(nextActive), isFeatured: Boolean(nextFeatured) }
    });

    return this.formatPackage(this.db.queryOne('SELECT * FROM vacation_packages WHERE id = ?', [id]));
  }

  removePackage({ id, actorContext }) {
    if (!actorContext || !actorContext.isAdmin()) {
      throw new AccessControlError('Administrator privileges required');
    }
    this.ensureCatalogSeeded();
    this.db.execute('DELETE FROM vacation_packages WHERE id = ?', [id]);
    this.db.logAudit({
      actorId: actorContext.user?.id,
      actorRole: 'admin',
      action: 'vacation.package_removed',
      entityType: 'vacation_package',
      entityId: id
    });
    return { success: true, id, removed: true };
  }

  getPackageByIdOrDestination(packageId, destination = '') {
    const list = this.getUnifiedCatalog({ includeInternational: true });
    if (packageId) {
      const match = list.find(p => p.id === packageId);
      if (match) return match;
    }
    if (destination) {
      const cleanDest = String(destination).trim().toLowerCase();
      const match = list.find(p =>
        p.destination.toLowerCase().includes(cleanDest) ||
        p.title.toLowerCase().includes(cleanDest)
      );
      if (match) return match;
    }
    return list[0] || VACATION_PACKAGES[0];
  }

  generateReference() {
    const year = new Date().getUTCFullYear();
    const row = this.db.queryOne('SELECT COUNT(*) as cnt FROM vacation_bookings');
    const seq = Number((row && row.cnt) || 0) + 1;
    const suffix = crypto.randomBytes(2).toString('hex').toUpperCase();
    return `TMVAC${year}${String(seq).padStart(4, '0')}${suffix.slice(0, 2)}`;
  }

  createBooking({
    customerId = null,
    packageId,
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
    if (cleanPickup.length < 3) throw new Error('Pickup Address is required');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) throw new Error('Valid travel date is required');

    const pkg = this.getPackageByIdOrDestination(packageId, destination);
    const chosenDest = String(destination || pkg.destination).trim() || pkg.destination;
    const returnDate = addDaysIso(cleanDate, pkg.nights);
    const totalAmountINR = pkg.pricePerPersonINR * travelers;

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
          `, [resolvedCustomerId, email || `vac_${resolvedCustomerId.slice(0, 8)}@tripmozy.local`, cleanPhone, cleanName]);
        }
      } else {
        const custRow = tx.queryOne('SELECT id FROM user_profiles WHERE id = ?', [resolvedCustomerId]);
        if (!custRow) {
          tx.execute(`
            INSERT OR IGNORE INTO user_profiles (id, email, phone, role, display_name, status, is_phone_verified, is_email_verified)
            VALUES (?, ?, ?, 'customer', ?, 'active', 0, 0)
          `, [resolvedCustomerId, email || `vac_${resolvedCustomerId.slice(0, 8)}@tripmozy.local`, cleanPhone, cleanName]);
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
        id, ref, resolvedCustomerId, pkg.id, pkg.title, chosenDest,
        pkg.category, pkg.durationLabel, pkg.nights, pkg.pricePerPersonINR, travelers,
        totalAmountINR, cleanDate, returnDate, cleanName, ageNum,
        cleanPhone, email || null, cleanPickup,
        String(specialRequirements || '').trim().slice(0, 1000),
        pkg.image
      ]);

      tx.logAudit({
        actorId: resolvedCustomerId,
        actorRole: 'customer',
        action: 'vacation.booking_created',
        entityType: 'vacation_booking',
        entityId: id,
        afterState: {
          bookingReference: ref,
          packageTitle: pkg.title,
          destination: chosenDest,
          numTravelers: travelers,
          totalAmountINR
        }
      });

      return tx.queryOne('SELECT * FROM vacation_bookings WHERE id = ?', [id]);
    });

    // Notify active tour operators cleanly
    const ops = this.db.query("SELECT id FROM vendor_accounts WHERE LOWER(TRIM(status)) = 'active'");
    for (const op of ops) {
      try {
        this.db.execute(`
          INSERT INTO notifications (id, entity_type, entity_id, recipient_type, recipient_id, channel, template_key, payload_snapshot, status, sent_at)
          VALUES (?, 'vacation_booking', ?, 'vendor', ?, 'in_app', 'vacation_booking_confirmed', ?, 'sent', datetime('now'))
        `, [
          this.db.uuid(),
          created.id,
          op.id,
          JSON.stringify({
            bookingReference: created.booking_reference,
            packageTitle: created.package_title,
            destination: created.destination,
            travelDate: created.travel_date,
            numTravelers: created.num_travelers,
            totalAmountINR: created.total_amount_inr
          })
        ]);
      } catch (_) {}
    }

    return this.formatBooking(created);
  }

  formatBooking(row) {
    if (!row) return null;
    return {
      id: row.id,
      bookingReference: row.booking_reference,
      customerId: row.customer_id,
      packageId: row.package_id,
      packageTitle: row.package_title,
      destination: row.destination,
      category: row.category,
      durationLabel: row.duration_label,
      nights: row.nights,
      pricePerPersonINR: row.price_per_person_inr,
      numTravelers: row.num_travelers,
      totalAmountINR: row.total_amount_inr,
      travelDate: row.travel_date,
      returnDate: row.return_date,
      passengerName: row.passenger_name,
      age: row.age,
      contactNumber: row.contact_number,
      email: row.email,
      pickupAddress: row.pickup_address,
      specialRequirements: row.special_requirements || '',
      packageImage: row.package_image || '/images/circuit-goa.jpg',
      assignedOperatorId: row.assigned_operator_id,
      assignedOperatorName: row.assigned_operator_name,
      status: row.status,
      cancelReason: row.cancel_reason || null,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  getCustomerBookings(user) {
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
      SELECT * FROM vacation_bookings
      WHERE (${conds.join(' OR ')})
      ORDER BY created_at DESC
      LIMIT 50
    `, params);
    return rows.map(r => this.formatBooking(r));
  }

  cancelCustomerBooking({ bookingId, user, reason = 'Cancelled by traveler' }) {
    if (!user || !user.id) throw new AccessControlError('Sign in required to cancel a vacation booking');
    const row = this.db.queryOne('SELECT * FROM vacation_bookings WHERE id = ? OR booking_reference = ?', [bookingId, bookingId]);
    if (!row) throw new Error('Vacation booking not found');

    const userEmail = String(user.email || '').trim().toLowerCase();
    const rowEmail = String(row.email || '').trim().toLowerCase();
    const uLast10 = String(user.phone || '').replace(/\D/g, '').slice(-10);
    const rLast10 = String(row.contact_number || '').replace(/\D/g, '').slice(-10);

    const ownsBooking = row.customer_id === user.id ||
      (userEmail && rowEmail && userEmail === rowEmail) ||
      (uLast10 && rLast10 && uLast10 === rLast10) ||
      user.role === 'admin';

    if (!ownsBooking) {
      throw new AccessControlError('You do not have permission to cancel this vacation booking');
    }
    if (row.status === 'cancelled' || row.status === 'completed') {
      throw new Error(`Booking is already ${row.status}`);
    }

    const cleanReason = String(reason || 'Cancelled by traveler').trim();
    this.db.execute(`
      UPDATE vacation_bookings
      SET status = 'cancelled',
          cancel_reason = ?,
          cancelled_at = datetime('now'),
          updated_at = datetime('now')
      WHERE id = ?
    `, [cleanReason, row.id]);

    this.db.logAudit({
      actorId: user.id,
      actorRole: user.role || 'customer',
      action: 'vacation.booking_cancelled',
      entityType: 'vacation_booking',
      entityId: row.id,
      afterState: { status: 'cancelled', reason: cleanReason }
    });

    return this.formatBooking(this.db.queryOne('SELECT * FROM vacation_bookings WHERE id = ?', [row.id]));
  }

  getAllVacationBookings(actorContext) {
    if (!actorContext || !actorContext.isAdmin()) {
      throw new AccessControlError('Administrator privileges required');
    }
    const rows = this.db.query('SELECT * FROM vacation_bookings ORDER BY created_at DESC LIMIT 200');
    return rows.map(r => this.formatBooking(r));
  }

  adminUpdateBooking({ bookingId, status, assignedOperatorId, actorContext }) {
    if (!actorContext || !actorContext.isAdmin()) {
      throw new AccessControlError('Administrator privileges required');
    }
    const row = this.db.queryOne('SELECT * FROM vacation_bookings WHERE id = ? OR booking_reference = ?', [bookingId, bookingId]);
    if (!row) throw new Error('Vacation booking not found');

    const sets = ["updated_at = datetime('now')"];
    const params = [];
    if (status) {
      if (!VALID_VACATION_STATUSES.has(status)) throw new Error(`Invalid status: ${status}`);
      sets.push('status = ?');
      params.push(status);
    }
    if (assignedOperatorId) {
      const op = this.db.queryOne('SELECT id, business_name FROM vendor_accounts WHERE id = ?', [assignedOperatorId]);
      if (!op) throw new Error('Operator not found');
      sets.push('assigned_operator_id = ?', 'assigned_operator_name = ?');
      params.push(op.id, op.business_name);
    }
    params.push(row.id);
    this.db.execute(`UPDATE vacation_bookings SET ${sets.join(', ')} WHERE id = ?`, params);

    this.db.logAudit({
      actorId: actorContext.user?.id,
      actorRole: 'admin',
      action: 'vacation.admin_update',
      entityType: 'vacation_booking',
      entityId: row.id,
      afterState: { status: status || row.status, assignedOperatorId: assignedOperatorId || row.assigned_operator_id }
    });

    return this.formatBooking(this.db.queryOne('SELECT * FROM vacation_bookings WHERE id = ?', [row.id]));
  }
}

module.exports = { VacationService, VACATION_PACKAGES };
