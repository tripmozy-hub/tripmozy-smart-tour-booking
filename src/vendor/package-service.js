// ============================================================================
// TripMozy Tour Package Service
// Manages Tour Operator authored tour packages (CRUD, publish, availability)
// ============================================================================

const { AccessControlError } = require('../auth/roles');

class PackageService {
  constructor(db) {
    this.db = db;
  }

  _parsePackageRow(row) {
    if (!row) return null;
    let itinerary = [];
    let inclusions = [];
    let exclusions = [];
    try { itinerary = JSON.parse(row.itinerary_json || '[]'); } catch (_) {}
    try { inclusions = JSON.parse(row.inclusions_json || '[]'); } catch (_) {}
    try { exclusions = JSON.parse(row.exclusions_json || '[]'); } catch (_) {}

    return {
      ...row,
      pricePerPersonINR: (row.price_per_person_paise || 0) / 100,
      totalPriceINR: (row.total_price_paise || 0) / 100,
      itinerary: Array.isArray(itinerary) ? itinerary : [],
      inclusions: Array.isArray(inclusions) ? inclusions : [],
      exclusions: Array.isArray(exclusions) ? exclusions : []
    };
  }

  listVendorPackages(vendorId, actorContext = null) {
    if (actorContext && !actorContext.canManageProperty({ vendor_id: vendorId })) {
      throw new AccessControlError('Not authorized to view packages for this Tour Operator');
    }
    const rows = this.db.query(`
      SELECT p.*, v.business_name as vendor_name
      FROM tour_packages p
      JOIN vendor_accounts v ON p.vendor_id = v.id
      WHERE p.vendor_id = ?
      ORDER BY p.created_at DESC
    `, [vendorId]);
    return rows.map(r => this._parsePackageRow(r));
  }

  listPublishedPackages({ destination = null, limit = 50 } = {}) {
    const cleanLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 50));
    if (destination && String(destination).trim()) {
      const q = `%${String(destination).trim().toLowerCase()}%`;
      const rows = this.db.query(`
        SELECT p.*, v.business_name as vendor_name
        FROM tour_packages p
        JOIN vendor_accounts v ON p.vendor_id = v.id
        WHERE p.status = 'published' AND p.available_slots > 0 AND v.status = 'active'
          AND (LOWER(p.destination) LIKE ? OR LOWER(p.title) LIKE ?)
        ORDER BY p.created_at DESC
        LIMIT ?
      `, [q, q, cleanLimit]);
      return rows.map(r => this._parsePackageRow(r));
    }

    const rows = this.db.query(`
      SELECT p.*, v.business_name as vendor_name
      FROM tour_packages p
      JOIN vendor_accounts v ON p.vendor_id = v.id
      WHERE p.status = 'published' AND p.available_slots > 0 AND v.status = 'active'
      ORDER BY p.created_at DESC
      LIMIT ?
    `, [cleanLimit]);
    return rows.map(r => this._parsePackageRow(r));
  }

  createPackage({
    vendorId,
    title,
    destination,
    durationNights = 3,
    durationDays = null,
    pricePerPersonINR,
    totalPriceINR = null,
    availableSlots = 10,
    itinerary = [],
    inclusions = [],
    exclusions = [],
    overview = '',
    status = 'published',
    actorContext = null
  }) {
    if (actorContext && !actorContext.canManageProperty({ vendor_id: vendorId })) {
      throw new AccessControlError('Not authorized to create packages for another Tour Operator');
    }
    const cleanTitle = String(title || '').trim();
    const cleanDest = String(destination || '').trim();
    if (cleanTitle.length < 3) throw new Error('Package title must be at least 3 characters');
    if (cleanDest.length < 2) throw new Error('Package destination is required');

    const nights = Math.max(1, parseInt(durationNights, 10) || 3);
    const days = Math.max(nights, parseInt(durationDays, 10) || (nights + 1));
    const explicitTot = (totalPriceINR !== null && totalPriceINR !== undefined) ? Number(totalPriceINR) : null;
    const rawPpp = (pricePerPersonINR !== null && pricePerPersonINR !== undefined) ? Number(pricePerPersonINR) : null;
    const pppINR = (Number.isFinite(rawPpp) && rawPpp > 0)
      ? rawPpp
      : ((Number.isFinite(explicitTot) && explicitTot > 0) ? Math.round(explicitTot / 2) : NaN);
    if (!Number.isFinite(pppINR) || pppINR <= 0) {
      throw new Error('Valid price per person or total price in INR is required');
    }
    const totINR = (Number.isFinite(explicitTot) && explicitTot > 0)
      ? explicitTot
      : pppINR * 2;
    const slots = Math.max(0, parseInt(availableSlots, 10) || 0);
    const cleanStatus = ['draft', 'published', 'archived'].includes(status) ? status : 'published';

    const pkgId = this.db.uuid();
    this.db.execute(`
      INSERT INTO tour_packages (
        id, vendor_id, title, destination, duration_nights, duration_days,
        price_per_person_paise, total_price_paise, available_slots,
        itinerary_json, inclusions_json, exclusions_json, overview, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
      pkgId, vendorId, cleanTitle, cleanDest, nights, days,
      Math.round(pppINR * 100), Math.round(totINR * 100), slots,
      JSON.stringify(Array.isArray(itinerary) ? itinerary : []),
      JSON.stringify(Array.isArray(inclusions) ? inclusions : []),
      JSON.stringify(Array.isArray(exclusions) ? exclusions : []),
      String(overview || '').trim(), cleanStatus
    ]);

    return this._parsePackageRow(this.db.queryOne('SELECT * FROM tour_packages WHERE id = ?', [pkgId]));
  }

  updatePackage(packageId, updates = {}, actorContext = null) {
    const existing = this.db.queryOne('SELECT * FROM tour_packages WHERE id = ?', [packageId]);
    if (!existing) throw new Error('Tour package not found');
    if (actorContext && !actorContext.canManageProperty({ vendor_id: existing.vendor_id })) {
      throw new AccessControlError('Not authorized to modify another Tour Operator package');
    }

    const fields = [];
    const params = [];

    if (updates.title !== undefined && String(updates.title).trim().length >= 3) {
      fields.push('title = ?');
      params.push(String(updates.title).trim());
    }
    if (updates.destination !== undefined && String(updates.destination).trim().length >= 2) {
      fields.push('destination = ?');
      params.push(String(updates.destination).trim());
    }
    if (updates.durationNights !== undefined) {
      const n = Math.max(1, parseInt(updates.durationNights, 10) || existing.duration_nights);
      fields.push('duration_nights = ?', 'duration_days = ?');
      params.push(n, n + 1);
    }
    if (updates.pricePerPersonINR !== undefined && Number(updates.pricePerPersonINR) > 0) {
      fields.push('price_per_person_paise = ?');
      params.push(Math.round(Number(updates.pricePerPersonINR) * 100));
    }
    if (updates.totalPriceINR !== undefined && Number(updates.totalPriceINR) > 0) {
      fields.push('total_price_paise = ?');
      params.push(Math.round(Number(updates.totalPriceINR) * 100));
    }
    if (updates.availableSlots !== undefined) {
      fields.push('available_slots = ?');
      params.push(Math.max(0, parseInt(updates.availableSlots, 10) || 0));
    }
    if (updates.itinerary !== undefined) {
      fields.push('itinerary_json = ?');
      params.push(JSON.stringify(Array.isArray(updates.itinerary) ? updates.itinerary : []));
    }
    if (updates.inclusions !== undefined) {
      fields.push('inclusions_json = ?');
      params.push(JSON.stringify(Array.isArray(updates.inclusions) ? updates.inclusions : []));
    }
    if (updates.exclusions !== undefined) {
      fields.push('exclusions_json = ?');
      params.push(JSON.stringify(Array.isArray(updates.exclusions) ? updates.exclusions : []));
    }
    if (updates.overview !== undefined) {
      fields.push('overview = ?');
      params.push(String(updates.overview || '').trim());
    }
    if (updates.status && ['draft', 'published', 'archived'].includes(updates.status)) {
      fields.push('status = ?');
      params.push(updates.status);
    }

    if (fields.length > 0) {
      fields.push("updated_at = datetime('now')");
      params.push(packageId);
      this.db.execute(`UPDATE tour_packages SET ${fields.join(', ')} WHERE id = ?`, params);
    }

    return this._parsePackageRow(this.db.queryOne('SELECT * FROM tour_packages WHERE id = ?', [packageId]));
  }

  deletePackage(packageId, actorContext = null) {
    const existing = this.db.queryOne('SELECT * FROM tour_packages WHERE id = ?', [packageId]);
    if (!existing) throw new Error('Tour package not found');
    if (actorContext && !actorContext.canManageProperty({ vendor_id: existing.vendor_id })) {
      throw new AccessControlError('Not authorized to delete another Tour Operator package');
    }
    this.db.execute('DELETE FROM tour_packages WHERE id = ?', [packageId]);
    return { success: true, id: packageId };
  }
}

module.exports = { PackageService };
