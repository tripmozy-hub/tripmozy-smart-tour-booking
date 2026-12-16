// ============================================================================
// TripMozy Promotions Service
// Admin-managed PWA Offers & App-Launch Ad Popups (Create / Edit / Delete).
// ============================================================================

const { AccessControlError } = require('../auth/roles');

const DEFAULT_OFFERS = Object.freeze([
  {
    id: 'offer-ajodhya-hills',
    title: 'Ajodhya Hills',
    destination: 'Ajodhya Hills',
    badge: '5% OFF',
    offerPriceINR: 4499,
    originalPriceINR: 4999,
    imageUrl: '/images/dest-ajodhya.jpg',
    caption: 'Weekend hill escape with curated stays & sightseeing.',
    ctaHref: '/smart-tour-booking?destination=Ajodhya%20Hills'
  },
  {
    id: 'offer-andaman-tour',
    title: 'Andaman Tour',
    destination: 'Andaman',
    badge: 'SAVE 7%',
    offerPriceINR: 18500,
    originalPriceINR: 20000,
    imageUrl: '/images/vac-andaman.jpg',
    caption: 'Island beaches, ferry passes & beachfront stays.',
    ctaHref: '/smart-tour-booking?destination=Andaman'
  },
  {
    id: 'offer-kashmir-gulmarg',
    title: 'Kashmir & Gulmarg',
    destination: 'Kashmir',
    badge: 'SAVE 10%',
    offerPriceINR: 24900,
    originalPriceINR: 27800,
    imageUrl: '/images/circuit-kashmir.jpg',
    caption: 'Dal Lake houseboat, Gulmarg Gondola & valley transfers.',
    ctaHref: '/smart-tour-booking?destination=Kashmir'
  }
]);

class PromoService {
  constructor(db) {
    this.db = db;
    this.ensureOffersSeeded();
  }

  ensureOffersSeeded() {
    try {
      const seededFlag = this.db.queryOne("SELECT value FROM system_settings WHERE key = 'offers_catalog_seeded'");
      const existingCount = this.db.queryOne('SELECT COUNT(*) as c FROM app_offers');
      if (seededFlag || (existingCount && existingCount.c > 0)) {
        const legacyOfferMap = {
          'offer-ajodhya-hills': '/images/circuit-rajasthan.jpg',
          'offer-andaman-tour': '/images/circuit-goa.jpg'
        };
        const upd = this.db.db.prepare('UPDATE app_offers SET image_url = ? WHERE id = ? AND image_url = ?');
        DEFAULT_OFFERS.forEach((o) => {
          const oldImg = legacyOfferMap[o.id];
          if (oldImg && o.imageUrl !== oldImg) {
            upd.run(o.imageUrl, o.id, oldImg);
          }
        });
        return;
      }

      const stmt = this.db.db.prepare(`
        INSERT OR IGNORE INTO app_offers (
          id, title, destination, badge, offer_price_inr, original_price_inr,
          image_url, caption, cta_href, is_active, display_order
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
      `);
      DEFAULT_OFFERS.forEach((o, idx) => {
        stmt.run(
          o.id, o.title, o.destination, o.badge, o.offerPriceINR, o.originalPriceINR,
          o.imageUrl, o.caption, o.ctaHref, idx + 1
        );
      });
      this.db.db.prepare(`
        INSERT OR IGNORE INTO system_settings (key, value, description)
        VALUES ('offers_catalog_seeded', '"1"', 'Initial PWA offers seeded')
      `).run();
    } catch (_) {}
  }

  formatOffer(row) {
    if (!row) return null;
    return {
      id: row.id,
      title: row.title,
      destination: row.destination,
      badge: row.badge || '',
      offerPriceINR: Number(row.offer_price_inr || 0),
      originalPriceINR: row.original_price_inr ? Number(row.original_price_inr) : null,
      imageUrl: row.image_url || '/images/circuit-rajasthan.jpg',
      caption: row.caption || '',
      ctaHref: row.cta_href || `/smart-tour-booking?destination=${encodeURIComponent(row.destination || row.title)}`,
      isActive: Boolean(row.is_active),
      createdAt: row.created_at
    };
  }

  getOffers({ includeInactive = false } = {}) {
    try {
      this.ensureOffersSeeded();
      const where = includeInactive ? '' : 'WHERE is_active = 1';
      const rows = this.db.query(`
        SELECT * FROM app_offers ${where}
        ORDER BY display_order ASC, created_at DESC
      `);
      if (rows.length > 0 || includeInactive) {
        return rows.map(r => this.formatOffer(r));
      }
      const seededFlag = this.db.queryOne("SELECT value FROM system_settings WHERE key = 'offers_catalog_seeded'");
      if (seededFlag) return [];
    } catch (_) {}
    return DEFAULT_OFFERS.map(o => ({ ...o, isActive: true }));
  }

  addOffer(payload = {}, actorContext) {
    if (!actorContext || !actorContext.isAdmin()) {
      throw new AccessControlError('Administrator privileges required');
    }
    const title = String(payload.title || '').trim();
    const destination = String(payload.destination || title).trim();
    if (title.length < 2) throw new Error('Offer title is required');

    const offerPriceINR = parseInt(String(payload.offerPriceINR || payload.price || 0).replace(/[^\d]/g, ''), 10);
    if (!Number.isFinite(offerPriceINR) || offerPriceINR <= 0) throw new Error('Valid offer price in INR is required');

    const origRaw = payload.originalPriceINR ? parseInt(String(payload.originalPriceINR).replace(/[^\d]/g, ''), 10) : null;
    const originalPriceINR = (Number.isFinite(origRaw) && origRaw > offerPriceINR) ? origRaw : null;

    let badge = String(payload.badge || '').trim();
    if (!badge && originalPriceINR) {
      const pct = Math.round(((originalPriceINR - offerPriceINR) / originalPriceINR) * 100);
      if (pct > 0) badge = `SAVE ${pct}%`;
    }
    if (!badge) badge = 'LIMITED OFFER';

    const imageUrl = String(payload.imageUrl || '/images/circuit-rajasthan.jpg').trim();
    const caption = String(payload.caption || payload.overview || '').trim();
    const ctaHref = String(payload.ctaHref || `/smart-tour-booking?destination=${encodeURIComponent(destination)}`).trim();
    const isActive = payload.isActive === false || payload.isActive === 0 ? 0 : 1;

    const id = 'off-' + this.db.uuid().slice(0, 8);
    this.ensureOffersSeeded();
    this.db.execute(`
      INSERT INTO app_offers (
        id, title, destination, badge, offer_price_inr, original_price_inr,
        image_url, caption, cta_href, is_active, display_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
    `, [id, title, destination, badge, offerPriceINR, originalPriceINR, imageUrl, caption, ctaHref, isActive]);

    this.db.logAudit({
      actorId: actorContext.user?.id,
      actorRole: 'admin',
      action: 'offer.created',
      entityType: 'app_offer',
      entityId: id,
      afterState: { title, destination, offerPriceINR, originalPriceINR, badge }
    });

    return this.formatOffer(this.db.queryOne('SELECT * FROM app_offers WHERE id = ?', [id]));
  }

  updateOffer({ id, actorContext, ...payload } = {}) {
    if (!actorContext || !actorContext.isAdmin()) {
      throw new AccessControlError('Administrator privileges required');
    }
    if (!id) throw new Error('Offer ID is required');
    const existing = this.db.queryOne('SELECT * FROM app_offers WHERE id = ?', [id]);
    if (!existing) throw new Error('Offer not found');

    const title = payload.title !== undefined ? String(payload.title).trim() : existing.title;
    const destination = payload.destination !== undefined ? String(payload.destination).trim() : existing.destination;
    if (title.length < 2) throw new Error('Offer title is required');

    const offerPriceINR = payload.offerPriceINR !== undefined
      ? parseInt(String(payload.offerPriceINR).replace(/[^\d]/g, ''), 10)
      : Number(existing.offer_price_inr);
    if (!Number.isFinite(offerPriceINR) || offerPriceINR <= 0) throw new Error('Valid offer price in INR is required');

    let originalPriceINR = existing.original_price_inr ? Number(existing.original_price_inr) : null;
    if (payload.originalPriceINR !== undefined) {
      const parsed = parseInt(String(payload.originalPriceINR || '').replace(/[^\d]/g, ''), 10);
      originalPriceINR = (Number.isFinite(parsed) && parsed > offerPriceINR) ? parsed : null;
    }

    const badge = payload.badge !== undefined ? String(payload.badge).trim() : existing.badge;
    const imageUrl = payload.imageUrl !== undefined ? (String(payload.imageUrl).trim() || existing.image_url) : existing.image_url;
    const caption = (payload.caption !== undefined || payload.overview !== undefined)
      ? String(payload.caption ?? payload.overview ?? '').trim()
      : existing.caption;
    const ctaHref = payload.ctaHref !== undefined
      ? (String(payload.ctaHref).trim() || `/smart-tour-booking?destination=${encodeURIComponent(destination)}`)
      : existing.cta_href;
    const isActive = payload.isActive !== undefined
      ? (payload.isActive === false || payload.isActive === 0 ? 0 : 1)
      : existing.is_active;

    this.db.execute(`
      UPDATE app_offers
      SET title = ?, destination = ?, badge = ?, offer_price_inr = ?, original_price_inr = ?,
          image_url = ?, caption = ?, cta_href = ?, is_active = ?, updated_at = datetime('now')
      WHERE id = ?
    `, [title, destination, badge, offerPriceINR, originalPriceINR, imageUrl, caption, ctaHref, isActive, id]);

    this.db.logAudit({
      actorId: actorContext.user?.id,
      actorRole: 'admin',
      action: 'offer.updated',
      entityType: 'app_offer',
      entityId: id,
      afterState: { title, destination, offerPriceINR, originalPriceINR, badge, isActive: Boolean(isActive) }
    });

    return this.formatOffer(this.db.queryOne('SELECT * FROM app_offers WHERE id = ?', [id]));
  }

  removeOffer({ id, actorContext }) {
    if (!actorContext || !actorContext.isAdmin()) {
      throw new AccessControlError('Administrator privileges required');
    }
    this.db.execute('DELETE FROM app_offers WHERE id = ?', [id]);
    this.db.logAudit({
      actorId: actorContext.user?.id,
      actorRole: 'admin',
      action: 'offer.deleted',
      entityType: 'app_offer',
      entityId: id
    });
    return { success: true, id, removed: true };
  }

  // ==================== APP LAUNCH AD POPUPS ====================
  formatPopup(row) {
    if (!row) return null;
    return {
      id: row.id,
      title: row.title,
      subtitle: row.subtitle || '',
      badge: row.badge || '',
      imageUrl: row.image_url || '/images/hero-jaipur-palace.jpg',
      ctaLabel: row.cta_label || 'Explore Now',
      ctaHref: row.cta_href || '/smart-tour-booking?pwa=1',
      isActive: Boolean(row.is_active),
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  getPopups() {
    try {
      const rows = this.db.query('SELECT * FROM app_popups ORDER BY is_active DESC, updated_at DESC, created_at DESC');
      return rows.map(r => this.formatPopup(r));
    } catch (_) {
      return [];
    }
  }

  getActivePopup() {
    try {
      const row = this.db.queryOne('SELECT * FROM app_popups WHERE is_active = 1 ORDER BY updated_at DESC, created_at DESC LIMIT 1');
      return row ? this.formatPopup(row) : null;
    } catch (_) {
      return null;
    }
  }

  addPopup(payload = {}, actorContext) {
    if (!actorContext || !actorContext.isAdmin()) {
      throw new AccessControlError('Administrator privileges required');
    }
    const title = String(payload.title || '').trim();
    if (title.length < 2) throw new Error('Popup headline/title is required');

    const subtitle = String(payload.subtitle || payload.caption || '').trim();
    const badge = String(payload.badge || 'SPECIAL AD').trim();
    const imageUrl = String(payload.imageUrl || '/images/hero-jaipur-palace.jpg').trim();
    const ctaLabel = String(payload.ctaLabel || 'Explore Now').trim();
    const ctaHref = String(payload.ctaHref || '/smart-tour-booking?pwa=1').trim();
    const isActive = payload.isActive === false || payload.isActive === 0 ? 0 : 1;

    const id = 'pop-' + this.db.uuid().slice(0, 8);
    this.db.execute(`
      INSERT INTO app_popups (
        id, title, subtitle, badge, image_url, cta_label, cta_href, is_active
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `, [id, title, subtitle, badge, imageUrl, ctaLabel, ctaHref, isActive]);

    this.db.logAudit({
      actorId: actorContext.user?.id,
      actorRole: 'admin',
      action: 'popup.created',
      entityType: 'app_popup',
      entityId: id,
      afterState: { title, badge, isActive: Boolean(isActive) }
    });

    return this.formatPopup(this.db.queryOne('SELECT * FROM app_popups WHERE id = ?', [id]));
  }

  updatePopup({ id, actorContext, ...payload } = {}) {
    if (!actorContext || !actorContext.isAdmin()) {
      throw new AccessControlError('Administrator privileges required');
    }
    if (!id) throw new Error('Popup ID is required');
    const existing = this.db.queryOne('SELECT * FROM app_popups WHERE id = ?', [id]);
    if (!existing) throw new Error('Popup not found');

    const title = payload.title !== undefined ? String(payload.title).trim() : existing.title;
    if (title.length < 2) throw new Error('Popup headline/title is required');

    const subtitle = (payload.subtitle !== undefined || payload.caption !== undefined)
      ? String(payload.subtitle ?? payload.caption ?? '').trim()
      : existing.subtitle;
    const badge = payload.badge !== undefined ? String(payload.badge).trim() : existing.badge;
    const imageUrl = payload.imageUrl !== undefined ? (String(payload.imageUrl).trim() || existing.image_url) : existing.image_url;
    const ctaLabel = payload.ctaLabel !== undefined ? (String(payload.ctaLabel).trim() || 'Explore Now') : existing.cta_label;
    const ctaHref = payload.ctaHref !== undefined ? (String(payload.ctaHref).trim() || '/smart-tour-booking?pwa=1') : existing.cta_href;
    const isActive = payload.isActive !== undefined
      ? (payload.isActive === false || payload.isActive === 0 ? 0 : 1)
      : existing.is_active;

    this.db.execute(`
      UPDATE app_popups
      SET title = ?, subtitle = ?, badge = ?, image_url = ?, cta_label = ?, cta_href = ?, is_active = ?, updated_at = datetime('now')
      WHERE id = ?
    `, [title, subtitle, badge, imageUrl, ctaLabel, ctaHref, isActive, id]);

    this.db.logAudit({
      actorId: actorContext.user?.id,
      actorRole: 'admin',
      action: 'popup.updated',
      entityType: 'app_popup',
      entityId: id,
      afterState: { title, badge, isActive: Boolean(isActive) }
    });

    return this.formatPopup(this.db.queryOne('SELECT * FROM app_popups WHERE id = ?', [id]));
  }

  removePopup({ id, actorContext }) {
    if (!actorContext || !actorContext.isAdmin()) {
      throw new AccessControlError('Administrator privileges required');
    }
    this.db.execute('DELETE FROM app_popups WHERE id = ?', [id]);
    this.db.logAudit({
      actorId: actorContext.user?.id,
      actorRole: 'admin',
      action: 'popup.deleted',
      entityType: 'app_popup',
      entityId: id
    });
    return { success: true, id, removed: true };
  }
}

module.exports = { PromoService, DEFAULT_OFFERS };
