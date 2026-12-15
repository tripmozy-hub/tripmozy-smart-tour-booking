// ============================================================================
// Idempotent Tour Package Migration Script (67 Canonical Packages)
// Reuses existing `featured_tour_cards` table and preserves all bookings/data.
// Usage: node scripts/import-tour-packages.js
// ============================================================================

const path = require('node:path');
const fs = require('node:fs');
const { TripMozyDatabase } = require('../src/db/database');
const { RemoteSyncManager } = require('../src/db/remote-sync');
const { CANONICAL_TOUR_PACKAGES } = require('../src/tours/tour-catalog-data');

async function importCanonicalTourPackages({ db, sync = null } = {}) {
  const existingStmt = db.db.prepare('SELECT id, source_package_id FROM featured_tour_cards');
  const existingRows = existingStmt.all();
  const seenIds = new Set(existingRows.map(r => r.id));
  const seenSourceIds = new Set(existingRows.map(r => r.source_package_id).filter(Boolean).map(Number));

  let inserted = 0;
  let skipped = 0;

  db.transaction((tx) => {
    for (const pkg of CANONICAL_TOUR_PACKAGES) {
      if (seenIds.has(pkg.id) || seenSourceIds.has(pkg.sourcePackageId)) {
        skipped += 1;
        continue;
      }
      const badgeText = pkg.discountPercent > 0
        ? `${pkg.discountPercent}% OFF`
        : (pkg.isFeatured ? pkg.category : '');
      tx.execute(`
        INSERT OR IGNORE INTO featured_tour_cards (
          id, source_package_id, title, destination, duration, nights, days,
          starting_price_inr, original_price_inr, selling_price_inr, discounted_rate_inr,
          discount_percent, badge, image_url, overview, highlights_json, inclusions_json,
          service_scope, category, is_featured, is_active, display_order
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'tour', ?, ?, ?, ?)
      `, [
        pkg.id,
        pkg.sourcePackageId,
        pkg.title,
        pkg.destination,
        pkg.duration,
        pkg.nights,
        pkg.days,
        pkg.originalPriceINR,
        pkg.originalPriceINR,
        pkg.priceINR,
        pkg.priceINR,
        pkg.discountPercent,
        badgeText,
        pkg.imageUrl,
        pkg.description,
        JSON.stringify(pkg.itinerary),
        JSON.stringify(pkg.verifiedFacilities),
        pkg.category,
        pkg.isFeatured,
        pkg.isActive,
        pkg.displayOrder
      ]);
      inserted += 1;
    }
    tx.execute("INSERT OR REPLACE INTO system_settings (key, value, description) VALUES ('tour_catalog_67_seeded_v1', '1', 'Canonical 67 tour packages imported idempotently')");
  });

  if (sync && sync.isEnabled()) {
    await sync.flushWrites();
  }

  const totalCount = db.queryOne('SELECT COUNT(*) as c FROM featured_tour_cards WHERE source_package_id IS NOT NULL').c;
  return { importedTotal: totalCount, inserted, skipped };
}

if (require.main === module) {
  (async () => {
    const repoRoot = path.resolve(__dirname, '..');
    const envTmp = path.join(repoRoot, '.env.turso.tmp');
    if (fs.existsSync(envTmp)) {
      for (const line of fs.readFileSync(envTmp, 'utf8').split(/\r?\n/)) {
        const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
        if (m) process.env[m[1]] = m[2].replace(/^"|"$/g, '');
      }
    }
    const dbPath = process.env.DATABASE_FILE || path.join(repoRoot, 'tripmozy.db');
    const db = new TripMozyDatabase(dbPath);
    const sync = new RemoteSyncManager(db);
    if (sync.isEnabled()) {
      await sync.pullLatest();
    }
    const summary = await importCanonicalTourPackages({ db, sync });
    console.log('Import complete:', summary);
  })().catch(err => {
    console.error('Import failed:', err);
    process.exit(1);
  });
}

module.exports = { importCanonicalTourPackages };
