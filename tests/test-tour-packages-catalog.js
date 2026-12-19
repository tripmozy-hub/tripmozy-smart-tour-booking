const test = require('node:test');
const assert = require('node:assert/strict');
const { TripMozyDatabase } = require('../src/db/database');
const { AdminService } = require('../src/admin/admin-service');
const { SecurityContext } = require('../src/auth/roles');
const {
  RAW_TOUR_PACKAGES,
  CANONICAL_TOUR_PACKAGES,
  calculateDiscountPercent,
  extractVerifiedItinerary,
  extractVerifiedFacilities,
  isInternationalPackageRow
} = require('../src/tours/tour-catalog-data');
const { importCanonicalTourPackages } = require('../scripts/import-tour-packages');

function createAdminActor() {
  return new SecurityContext({
    role: 'admin',
    user: { id: 'admin_test_001', email: 'tripmozy@gmail.com', displayName: 'Admin' }
  });
}

function createCustomerActor() {
  return new SecurityContext({
    role: 'customer',
    user: { id: 'cust_test_001', email: 'traveler@example.com', displayName: 'Traveler' }
  });
}

test('Canonical 67 tour packages import idempotently with exact prices and no duplicates', async () => {
  assert.equal(RAW_TOUR_PACKAGES.length, 67);
  assert.equal(CANONICAL_TOUR_PACKAGES.length, 67);

  const db = new TripMozyDatabase(':memory:');
  const adminSvc = new AdminService(db);

  // Already seeded during TripMozyDatabase.init()
  const seeded = adminSvc.getFeaturedTours({ includeInactive: true });
  const importedRows = seeded.filter(t => t.sourcePackageId !== null);
  assert.equal(importedRows.length, 67, 'All 67 packages must exist in DB');

  // Verify exact data preservation for sample and edge packages (including empty descriptions)
  const purulia = importedRows.find(t => t.sourcePackageId === 1);
  assert.equal(purulia.title, 'Purulia Escape');
  assert.equal(purulia.destination, 'Purulia');
  assert.equal(purulia.duration, '4 Days');
  assert.equal(purulia.originalPriceINR, 9499);
  assert.equal(purulia.sellingPriceINR, 11399);
  assert.equal(purulia.days, 4);
  assert.equal(purulia.highlights.length, 4, 'Day 1..4 itinerary extracted from actual description');

  const varanasi = importedRows.find(t => t.sourcePackageId === 10);
  assert.equal(varanasi.title, 'Varanasi - Ayodhya');
  assert.equal(varanasi.description, '');
  assert.deepEqual(varanasi.highlights, [], 'Never invent itinerary when description is empty');
  assert.deepEqual(varanasi.verifiedFacilities, [], 'Never invent facilities when description is empty');

  const nepal2 = importedRows.find(t => t.sourcePackageId === 2);
  assert.ok(nepal2.verifiedFacilities.includes('Wi-Fi'));
  assert.ok(nepal2.verifiedFacilities.includes('Mountain Bike'));

  const lava = importedRows.find(t => t.sourcePackageId === 67);
  assert.equal(lava.title, 'Lava & Rishop Tour');
  assert.equal(lava.sellingPriceINR, 12480);

  // Running migration script repeatedly must not duplicate records
  const secondRun = await importCanonicalTourPackages({ db });
  assert.equal(secondRun.inserted, 0);
  assert.equal(secondRun.skipped, 67);
  assert.equal(secondRun.importedTotal, 67);
});

test('Search, destination/budget/duration filters, and price sorting work accurately', () => {
  const db = new TripMozyDatabase(':memory:');
  const adminSvc = new AdminService(db);

  // Search by destination / title
  const kashmir = adminSvc.getFeaturedTours({ q: 'Kashmir' });
  assert.ok(kashmir.length >= 5);
  assert.ok(kashmir.every(t =>
    t.title.toLowerCase().includes('kashmir') ||
    t.destination.toLowerCase().includes('kashmir') ||
    t.description.toLowerCase().includes('kashmir')
  ));

  // Filter by duration & budget
  const shortBudget = adminSvc.getFeaturedTours({ maxPrice: 10000, duration: 'short' });
  assert.ok(shortBudget.length >= 4);
  assert.ok(shortBudget.every(t => t.sellingPriceINR <= 10000 && t.days <= 4));

  // Price sorting low -> high and high -> low
  const asc = adminSvc.getFeaturedTours({ sort: 'price_asc' });
  for (let i = 1; i < asc.length; i++) {
    assert.ok(asc[i].sellingPriceINR >= asc[i - 1].sellingPriceINR);
  }
  const desc = adminSvc.getFeaturedTours({ sort: 'price_desc' });
  for (let i = 1; i < desc.length; i++) {
    assert.ok(desc[i].sellingPriceINR <= desc[i - 1].sellingPriceINR);
  }
});

test('Discount calculation, verified-only extraction, and Admin CRUD with role authorization', () => {
  assert.equal(calculateDiscountPercent(10000, 8000), 20);
  assert.equal(calculateDiscountPercent(9499, 11399), 0);
  assert.deepEqual(extractVerifiedItinerary('No day markers here'), []);
  assert.deepEqual(extractVerifiedFacilities(''), []);

  const db = new TripMozyDatabase(':memory:');
  const adminSvc = new AdminService(db);
  const admin = createAdminActor();
  const customer = createCustomerActor();

  // Unauthorized non-admin blocked
  assert.throws(() => adminSvc.addFeaturedTour({
    title: 'Hack Tour',
    destination: 'Nowhere',
    originalPriceINR: 5000,
    actorContext: customer
  }), /Access denied/i);

  // Admin Create
  const created = adminSvc.addFeaturedTour({
    title: 'Sikkim Winter Special',
    destination: 'Sikkim',
    duration: '5 Days',
    originalPriceINR: 20000,
    sellingPriceINR: 15000,
    overview: 'Day 1 Arrival Gangtok; Day 2 Tsomgo Lake.',
    inclusions: ['Deluxe Hotels', 'Breakfast'],
    isFeatured: true,
    isActive: true,
    actorContext: admin
  });
  assert.equal(created.discountPercent, 25);
  assert.equal(created.sellingPriceINR, 15000);
  assert.equal(created.isFeatured, true);

  // Admin Update & Deactivate
  const updated = adminSvc.updateFeaturedTour({
    id: created.id,
    originalPriceINR: 20000,
    sellingPriceINR: 18000,
    isActive: false,
    actorContext: admin
  });
  assert.equal(updated.discountPercent, 10);
  assert.equal(updated.isActive, false);
  assert.equal(adminSvc.getTourById(created.id, { includeInactive: false }), null, 'Inactive package hidden from public');
  assert.ok(adminSvc.getTourById(created.id, { includeInactive: true }), 'Inactive package still visible to admin');

  // Admin Delete
  const del = adminSvc.removeFeaturedTour({ id: created.id, actorContext: admin });
  assert.equal(del.removed, true);
  assert.equal(adminSvc.getTourById(created.id, { includeInactive: true }), null);
});

test('HTTP endpoints: /api/tours search/filter/sort, /api/tours/:id, /tour-package HTML, and Admin RBAC CRUD', async () => {
  const http = require('node:http');
  const os = require('node:os');
  const path = require('node:path');
  const fs = require('node:fs');

  const tmpDb = path.join(os.tmpdir(), `tripmozy-pkg-http-${Date.now()}.db`);
  process.env.DATABASE_FILE = tmpDb;
  process.env.DISABLE_REMOTE_SYNC = 'true';
  process.env.DISABLE_LIVE_NOTIFICATIONS = 'true';
  process.env.PAYMENT_GATEWAY_PAUSED = 'true';
  process.env.NODE_ENV = 'test';

  const appHandler = require('../server');
  const srv = http.createServer(appHandler);
  await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve));
  const port = srv.address().port;

  function req(p, opts = {}, body = null) {
    return new Promise((resolve, reject) => {
      const r = http.request({ hostname: '127.0.0.1', port, path: p, method: opts.method || 'GET', headers: opts.headers || {} }, (res) => {
        let data = '';
        res.on('data', c => data += c);
        res.on('end', () => {
          let parsed = null;
          try { parsed = JSON.parse(data); } catch (_) {}
          resolve({ status: res.statusCode, headers: res.headers, body: parsed || data });
        });
      });
      r.on('error', reject);
      if (body) r.write(typeof body === 'string' ? body : JSON.stringify(body));
      r.end();
    });
  }

  try {
    // 1. Public list contains all 67 imported packages
    const listRes = await req('/api/tours');
    assert.equal(listRes.status, 200);
    const imported = listRes.body.tours.filter(t => t.sourcePackageId !== null);
    assert.equal(imported.length, 67);

    // 2. Filter & sort
    const searchRes = await req('/api/tours?q=Nepal&sort=price_asc');
    assert.equal(searchRes.status, 200);
    assert.ok(searchRes.body.tours.length >= 3);
    assert.ok(searchRes.body.tours[0].sellingPriceINR <= searchRes.body.tours[1].sellingPriceINR);

    // 3. Detail endpoint & empty description rule
    const det1 = await req('/api/tours/tour_pkg_01');
    assert.equal(det1.status, 200);
    assert.equal(det1.body.tour.title, 'Purulia Escape');
    assert.equal(det1.body.tour.originalPriceINR, 9499);
    assert.equal(det1.body.tour.sellingPriceINR, 11399);
    assert.equal(det1.body.tour.highlights.length, 4);

    const det10 = await req('/api/tours/tour_pkg_10');
    assert.equal(det10.status, 200);
    assert.deepEqual(det10.body.tour.highlights, []);
    assert.deepEqual(det10.body.tour.verifiedFacilities, []);

    // 4. Detail HTML route
    const htmlRes = await req('/tour-package?id=tour_pkg_01');
    assert.equal(htmlRes.status, 200);
    assert.ok(String(htmlRes.body).includes('Book / Send Enquiry'));

    // 5. Admin RBAC: unauthenticated blocked
    const unauthGet = await req('/api/admin/tours');
    assert.equal(unauthGet.status, 401);
    const unauthPost = await req('/api/admin/tours', { method: 'POST', headers: { 'Content-Type': 'application/json' } }, {
      title: 'Blocked', destination: 'X', originalPriceINR: 5000
    });
    assert.equal(unauthPost.status, 401);

    // 6. Authenticated Admin CRUD via HTTP
    const { AuthService } = require('../src/auth/auth-service');
    const authSvc = new AuthService(appHandler.db);
    const adminRow = appHandler.db.queryOne("SELECT * FROM user_profiles WHERE role = 'admin' LIMIT 1")
      || { id: 'admin_http_test', email: 'tripmozy@gmail.com', display_name: 'Admin' };
    const adminToken = authSvc.generateSignedToken({
      userId: adminRow.id,
      role: 'admin',
      email: adminRow.email,
      displayName: adminRow.display_name || 'Admin'
    });
    const adminHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` };

    const addRes = await req('/api/admin/tours', { method: 'POST', headers: adminHeaders }, {
      title: 'HTTP Created Package',
      destination: 'Meghalaya',
      duration: '5 Days',
      originalPriceINR: 20000,
      sellingPriceINR: 16000,
      overview: 'Day 1 Guwahati to Shillong; Day 2 Cherrapunji.',
      isFeatured: true
    });
    assert.equal(addRes.status, 201);
    assert.equal(addRes.body.tour.discountPercent, 20);

    const editRes = await req(`/api/admin/tours/${encodeURIComponent(addRes.body.tour.id)}`, { method: 'PUT', headers: adminHeaders }, {
      sellingPriceINR: 15000,
      isActive: false
    });
    assert.equal(editRes.status, 200);
    assert.equal(editRes.body.tour.discountPercent, 25);
    assert.equal(editRes.body.tour.isActive, false);

    // Confirm inactive package hidden from public /api/tours/:id
    const pubDet = await req(`/api/tours/${encodeURIComponent(addRes.body.tour.id)}`);
    assert.equal(pubDet.status, 404);

    // Delete with admin
    const delRes = await req(`/api/admin/tours/${encodeURIComponent(addRes.body.tour.id)}`, { method: 'DELETE', headers: adminHeaders });
    assert.equal(delRes.status, 200);
    assert.equal(delRes.body.removed, true);

    // 7. Vacation Management Edit + Feature/Active toggles (Admin CRUD)
    const vacAdd = await req('/api/admin/vacation-packages', { method: 'POST', headers: adminHeaders }, {
      title: 'Test Vac Escape',
      destination: 'Andaman',
      pricePerPersonINR: 25000,
      discountPercent: 10,
      nights: 4
    });
    assert.equal(vacAdd.status, 201);
    const vacEdit = await req(`/api/admin/vacation-packages/${encodeURIComponent(vacAdd.body.package.id)}`, { method: 'PUT', headers: adminHeaders }, {
      title: 'Test Vac Escape Updated',
      pricePerPersonINR: 22000,
      discountPercent: 15,
      isFeatured: false,
      isActive: false
    });
    assert.equal(vacEdit.status, 200);
    assert.equal(vacEdit.body.package.title, 'Test Vac Escape Updated');
    assert.equal(vacEdit.body.package.discountPercent, 15);
    assert.equal(vacEdit.body.package.isFeatured, false);
    assert.equal(vacEdit.body.package.isActive, false);
    const adminVacList = await req('/api/admin/vacation-packages', { headers: adminHeaders });
    assert.ok(adminVacList.body.packages.some(p => p.id === vacAdd.body.package.id && p.isActive === false), 'Admin still sees inactive vacation package');
    const pubVacAfterOff = await req('/api/vacation-packages');
    assert.ok(!pubVacAfterOff.body.packages.some(p => p.id === vacAdd.body.package.id), 'Deactivated vacation package hidden from PWA');
    const vacDel = await req(`/api/admin/vacation-packages/${encodeURIComponent(vacAdd.body.package.id)}`, { method: 'DELETE', headers: adminHeaders });
    assert.equal(vacDel.status, 200);

    // 7b. Trek Feature/Active toggles
    const trekFlagOff = await req('/api/admin/treks/trek-hampta-pass', { method: 'PUT', headers: adminHeaders }, {
      isFeatured: true,
      isActive: false
    });
    assert.equal(trekFlagOff.status, 200);
    assert.equal(trekFlagOff.body.trek.isFeatured, true);
    assert.equal(trekFlagOff.body.trek.isActive, false);
    const pubTreksAfterOff = await req('/api/treks');
    assert.ok(!pubTreksAfterOff.body.treks.some(t => t.id === 'trek-hampta-pass'), 'Deactivated trek hidden from public /api/treks');
    const adminTreksAfterOff = await req('/api/admin/treks', { headers: adminHeaders });
    assert.ok(adminTreksAfterOff.body.treks.some(t => t.id === 'trek-hampta-pass' && t.isActive === false), 'Admin still sees inactive trek');
    const trekFlagOn = await req('/api/admin/treks/trek-hampta-pass', { method: 'PUT', headers: adminHeaders }, { isActive: true });
    assert.equal(trekFlagOn.status, 200);

    // 8. Unified /api/vacation-packages excludes treks & international, includes domestic non-trek tours
    const unifiedVac = await req('/api/vacation-packages');
    assert.equal(unifiedVac.status, 200);
    assert.ok(unifiedVac.body.packages.some(p => p.id === 'coorg-ooty'), 'Includes default domestic vacation package');
    assert.ok(unifiedVac.body.packages.some(p => p.id === 'tour_pkg_01'), 'Includes imported domestic catalog package in Vacation Escape');
    assert.ok(unifiedVac.body.packages.some(p => p.id === 'tour_pkg_03'), 'Keeps non-trek Sandakphu Tour Package in Vacation Escape');
    assert.ok(!unifiedVac.body.packages.some(p => p.id === 'tour_pkg_12'), 'Excludes Kedarkantha Trek from Vacation Escape');
    assert.ok(!unifiedVac.body.packages.some(p => p.id === 'tour_pkg_17'), 'Excludes Roopkund Trek from Vacation Escape');
    assert.ok(!unifiedVac.body.packages.some(p => p.id === 'dubai-international'), 'Excludes Dubai vacation from domestic Vacation Escape');
    assert.ok(!unifiedVac.body.packages.some(p => p.id === 'tour_pkg_31'), 'Excludes Dubai Tour from domestic Vacation Escape');
    assert.ok(!unifiedVac.body.packages.some(p => p.id === 'tour_pkg_23'), 'Excludes Vietnam from domestic Vacation Escape');

    // 8B. Dedicated /api/international-packages contains all 18 international packages (17 tour + dubai-international)
    const intlRes = await req('/api/international-packages');
    assert.equal(intlRes.status, 200);
    assert.equal(intlRes.body.packages.length, 18, 'Expected 18 international packages');
    assert.ok(intlRes.body.packages.some(p => p.id === 'dubai-international'), 'Includes Dubai vacation in International');
    assert.ok(intlRes.body.packages.some(p => p.id === 'tour_pkg_02'), 'Includes Nepal Tour (2 Days) in International');
    assert.ok(intlRes.body.packages.some(p => p.id === 'tour_pkg_23'), 'Includes Vietnam - Hanoi in International');
    assert.ok(intlRes.body.packages.some(p => p.id === 'tour_pkg_31'), 'Includes Dubai Tour in International');
    assert.ok(intlRes.body.packages.some(p => p.id === 'tour_pkg_33'), 'Includes Bali Tour in International');
    assert.ok(!intlRes.body.packages.some(p => p.id === 'coorg-ooty'), 'Excludes domestic Coorg from International');
    assert.ok(!intlRes.body.packages.some(p => p.id === 'tour_pkg_01'), 'Excludes domestic Purulia from International');
    assert.ok(!intlRes.body.packages.some(p => p.id === 'tour_pkg_12'), 'Excludes trek from International');
    assert.ok(intlRes.body.packages.every(p => isInternationalPackageRow(p)), 'Every item matches isInternationalPackageRow');

    // 9. /api/treks includes curated treks + all imported trek packages, and supports booking
    const treksRes = await req('/api/treks');
    assert.equal(treksRes.status, 200);
    assert.ok(treksRes.body.treks.some(t => t.id === 'trek-hampta-pass'), 'Includes curated trek');
    assert.ok(treksRes.body.treks.some(t => t.id === 'tour_pkg_12'), 'Includes Kedarkantha Trek in Trekkings');
    assert.ok(treksRes.body.treks.some(t => t.id === 'tour_pkg_17'), 'Includes Roopkund Trek in Trekkings');
    const futDate = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
    const custToken = authSvc.generateSignedToken({
      userId: 'cust_unified_vac_test',
      role: 'customer',
      email: 'unified_vac@example.com',
      displayName: 'Unified Test Traveler'
    });
    const custHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${custToken}` };
    const bookTourInVac = await req('/api/vacation-bookings', { method: 'POST', headers: custHeaders }, {
      packageId: 'tour_pkg_01',
      passengerName: 'Unified Test Traveler',
      age: 30,
      contactNumber: '+919888811111',
      numPeople: 2,
      pickupAddress: 'Kolkata',
      destination: 'Purulia',
      travelDate: futDate
    });
    assert.equal(bookTourInVac.status, 201);
    assert.equal(bookTourInVac.body.booking.packageId, 'tour_pkg_01');
    assert.equal(bookTourInVac.body.booking.pricePerPersonINR, 11399);
    assert.equal(bookTourInVac.body.booking.totalAmountINR, 22798);

    const bookTrekFromCatalog = await req('/api/trek-bookings', { method: 'POST', headers: custHeaders }, {
      trekId: 'tour_pkg_12',
      passengerName: 'Unified Trek Traveler',
      age: 28,
      contactNumber: '+919888811112',
      numPeople: 2,
      pickupAddress: 'Dehradun',
      destination: 'Sankri',
      travelDate: futDate
    });
    assert.equal(bookTrekFromCatalog.status, 201);
    assert.equal(bookTrekFromCatalog.body.booking.package_id, 'tour_pkg_12');

    const bookIntlFromCatalog = await req('/api/vacation-bookings', { method: 'POST', headers: custHeaders }, {
      packageId: 'tour_pkg_31',
      passengerName: 'Unified Intl Traveler',
      age: 32,
      contactNumber: '+919888811113',
      numPeople: 2,
      pickupAddress: 'Kolkata',
      destination: 'Dubai',
      travelDate: futDate
    });
    assert.equal(bookIntlFromCatalog.status, 201);
    assert.equal(bookIntlFromCatalog.body.booking.packageId, 'tour_pkg_31');
    assert.equal(bookIntlFromCatalog.body.booking.category, 'International');
  } finally {
    await new Promise(resolve => srv.close(resolve));
    try { appHandler.db.close && appHandler.db.close(); } catch (_) {}
    try { fs.unlinkSync(tmpDb); } catch (_) {}
  }
});
