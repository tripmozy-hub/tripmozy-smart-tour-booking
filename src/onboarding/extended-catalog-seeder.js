// ============================================================================
// TripMozy Extended Catalog Seeder (70+ Curated Tours, Vacations & Treks)
// Seeds extended catalog into fresh containers (skipped in NODE_ENV=test)
// while suppressing redundant oplog replication on cold starts.
// ============================================================================

const fs = require('node:fs');
const path = require('node:path');
const { resolvePlacePhoto } = require('./place-photo-resolver');

function seedExtendedCatalog(db) {
  if (String(process.env.NODE_ENV || '').toLowerCase() === 'test') return;
  try {
    const seededFlag = db.queryOne("SELECT value FROM system_settings WHERE key = 'extended_catalog_seeded'");
    if (seededFlag) return;

    const jsonPath = path.join(__dirname, 'extended-catalog.json');
    if (!fs.existsSync(jsonPath)) return;
    const data = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));

    db.withSuppressedTracking(() => {
      const vacStmt = db.db.prepare(`
        INSERT OR IGNORE INTO vacation_packages (
          id, title, destination, category, duration_label, nights, days,
          price_per_person_inr, discount_percent, discount_badge, rating, reviews_label,
          start_date, end_date, image_url, overview, inclusions_json, highlights_json,
          is_active, display_order
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const p of (data.vacations || [])) {
        const img = resolvePlacePhoto({
          id: p.id,
          title: p.title,
          destination: p.destination,
          currentImageUrl: p.image_url,
          fallback: '/images/circuit-goa.jpg'
        });
        vacStmt.run(
          p.id, p.title, p.destination, p.category || 'Beach',
          p.duration_label || '4 Nights / 5 Days', Number(p.nights || 4), Number(p.days || 5),
          Number(p.price_per_person_inr || 15000), Number(p.discount_percent || 0), p.discount_badge || '',
          Number(p.rating || 4.8), p.reviews_label || '1.2k+ reviews',
          p.start_date || null, p.end_date || null, img, p.overview || '',
          p.inclusions_json || '[]', p.highlights_json || '[]',
          p.is_active ?? 1, Number(p.display_order || 0)
        );
      }

      const trkStmt = db.db.prepare(`
        INSERT OR IGNORE INTO trek_packages (
          id, title, destination, difficulty, altitude_ft, duration_label, nights, days,
          price_per_person_inr, discount_percent, discount_badge, rating, reviews_label,
          start_date, end_date, image_url, overview, inclusions_json, highlights_json,
          is_active, display_order
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const t of (data.treks || [])) {
        const img = resolvePlacePhoto({
          id: t.id,
          title: t.title,
          destination: t.destination,
          currentImageUrl: t.image_url,
          fallback: '/images/hero-himalaya.jpg'
        });
        trkStmt.run(
          t.id, t.title, t.destination, t.difficulty || 'Moderate', t.altitude_ft || '',
          t.duration_label || '4 Nights / 5 Days', Number(t.nights || 4), Number(t.days || 5),
          Number(t.price_per_person_inr || 7500), Number(t.discount_percent || 0), t.discount_badge || '',
          Number(t.rating || 4.8), t.reviews_label || '1.2k+ trekkers',
          t.start_date || null, t.end_date || null, img, t.overview || '',
          t.inclusions_json || '[]', t.highlights_json || '[]',
          t.is_active ?? 1, Number(t.display_order || 0)
        );
      }

      const ftcStmt = db.db.prepare(`
        INSERT OR IGNORE INTO featured_tour_cards (
          id, title, destination, duration, nights, days, starting_price_inr,
          badge, image_url, overview, highlights_json, inclusions_json,
          service_scope, category, start_date, end_date, discount_percent, discounted_rate_inr,
          is_active, display_order
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const c of (data.tours || [])) {
        const img = resolvePlacePhoto({
          id: c.id,
          title: c.title,
          destination: c.destination,
          currentImageUrl: c.image_url,
          fallback: '/images/hero-himalaya.jpg'
        });
        ftcStmt.run(
          c.id, c.title, c.destination, c.duration || '5 Nights / 6 Days',
          Number(c.nights || 5), Number(c.days || 6), Number(c.starting_price_inr || 15000),
          c.badge || 'Featured', img, c.overview || '',
          c.highlights_json || '[]', c.inclusions_json || '[]',
          c.service_scope || 'tour', c.category || 'Heritage',
          c.start_date || null, c.end_date || null,
          Number(c.discount_percent || 0), Number(c.discounted_rate_inr || c.starting_price_inr || 15000),
          c.is_active ?? 1, Number(c.display_order || 0)
        );
      }

      db.db.prepare(`
        INSERT OR IGNORE INTO system_settings (key, value, description)
        VALUES ('extended_catalog_seeded', '"1"', 'Extended 70+ tour, vacation & trek catalog seeded')
      `).run();
    });
  } catch (err) {
    console.warn('[TripMozy] Extended catalog seed warning:', err.message);
  }
}

module.exports = { seedExtendedCatalog };
