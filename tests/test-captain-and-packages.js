process.env.DISABLE_REMOTE_SYNC = 'true';
process.env.DISABLE_LIVE_NOTIFICATIONS = 'true';
process.env.NODE_ENV = 'test';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert');

const repoRoot = path.resolve(__dirname, '..');
const tmpDb = path.join(os.tmpdir(), `tripmozy-cap-pkg-${Date.now()}.db`);
fs.copyFileSync(path.join(repoRoot, 'tripmozy.db'), tmpDb);
process.env.DATABASE_FILE = tmpDb;

const app = require('../server');
const { AuthService } = require('../src/auth/auth-service');

async function runTests() {
  const srv = http.createServer(app);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const { port } = srv.address();
  const base = `http://127.0.0.1:${port}`;
  const ts = Date.now();

  try {
    // 1. Register Customer, 2 Cab Captains, 2 Tour Operators
    const cust = await (await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'customer', fullName: 'Riya Traveler', email: `riya.${ts}@tripmozy-test.com`, phone: `9911${String(ts).slice(-6)}`, password: 'Pass@12345' })
    })).json();

    const cap1 = await (await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'cab_captain', fullName: 'Captain One', email: `cap1.${ts}@tripmozy-test.com`, phone: `9922${String(ts).slice(-6)}`, password: 'Pass@12345', city: 'Jaipur', vehicleType: 'suv', vehicleModel: 'Innova', vehicleNumber: 'RJ14AA1111' })
    })).json();

    const cap2 = await (await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'cab_captain', fullName: 'Captain Two', email: `cap2.${ts}@tripmozy-test.com`, phone: `9933${String(ts).slice(-6)}`, password: 'Pass@12345', city: 'Jaipur', vehicleType: 'sedan', vehicleModel: 'Dzire', vehicleNumber: 'RJ14BB2222' })
    })).json();

    const ven1 = await (await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'vendor', fullName: 'Operator One', businessName: 'Operator One Travels', email: `ven1.${ts}@tripmozy-test.com`, phone: `9944${String(ts).slice(-6)}`, password: 'Pass@12345' })
    })).json();

    const ven2 = await (await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'vendor', fullName: 'Operator Two', businessName: 'Operator Two Travels', email: `ven2.${ts}@tripmozy-test.com`, phone: `9955${String(ts).slice(-6)}`, password: 'Pass@12345' })
    })).json();

    // 2. Customer requests a Cab Ride
    const rideRes = await fetch(`${base}/api/customer/rides`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cust.sessionToken}` },
      body: JSON.stringify({
        pickupLocation: 'Jaipur Airport',
        dropLocation: 'Rambagh Palace',
        vehicleType: 'suv',
        estimatedFareINR: 2400
      })
    });
    assert.strictEqual(rideRes.status, 201);
    const rideData = await rideRes.json();
    const rideId = rideData.ride.id;

    // 3. Captain 1 updates availability & profile, accepts ride
    const avRes = await fetch(`${base}/api/captain/availability`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cap1.sessionToken}` },
      body: JSON.stringify({ availabilityStatus: 'available' })
    });
    assert.strictEqual(avRes.status, 200);

    const profRes = await fetch(`${base}/api/captain/profile/update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cap1.sessionToken}` },
      body: JSON.stringify({ fullName: 'Captain One Updated', vehicleModel: 'Innova Hycross' })
    });
    assert.strictEqual(profRes.status, 200);

    const acc1 = await fetch(`${base}/api/captain/rides/${rideId}/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cap1.sessionToken}` },
      body: JSON.stringify({})
    });
    assert.strictEqual(acc1.status, 200);

    // 4. Captain 2 duplicate claim & unauthorized status modification must fail
    const acc2 = await fetch(`${base}/api/captain/rides/${rideId}/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cap2.sessionToken}` },
      body: JSON.stringify({})
    });
    assert.strictEqual(acc2.status, 409, 'Second captain cannot claim an already accepted ride');

    const hijackedTransition = await fetch(`${base}/api/captain/rides/${rideId}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cap2.sessionToken}` },
      body: JSON.stringify({ status: 'completed' })
    });
    assert.strictEqual(hijackedTransition.status, 403);

    // 5. Captain 1 invalid direct jump requested/accepted -> completed rejected, then valid transitions accepted -> in_progress -> completed
    const badJump = await fetch(`${base}/api/captain/rides/${rideId}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cap1.sessionToken}` },
      body: JSON.stringify({ status: 'completed' })
    });
    assert.strictEqual(badJump.status, 400, 'Cannot skip in_progress transition');

    const startRes = await fetch(`${base}/api/captain/rides/${rideId}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cap1.sessionToken}` },
      body: JSON.stringify({ status: 'in_progress' })
    });
    assert.strictEqual(startRes.status, 200);

    const doneRes = await fetch(`${base}/api/captain/rides/${rideId}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cap1.sessionToken}` },
      body: JSON.stringify({ status: 'completed' })
    });
    assert.strictEqual(doneRes.status, 200);

    const dashAfter = await (await fetch(`${base}/api/captain/dashboard`, {
      headers: { Authorization: `Bearer ${cap1.sessionToken}` }
    })).json();
    assert.strictEqual(dashAfter.earnings.totalCompletedINR, 2040);
    assert.strictEqual(dashAfter.earnings.grossCompletedINR, 2400);
    assert.strictEqual(dashAfter.rides.completed.length, 1);

    // 6. Tour Operator Package CRUD & Cross-Vendor Isolation
    const createPkg = await fetch(`${base}/api/vendor/packages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ven1.sessionToken}` },
      body: JSON.stringify({
        title: 'Golden Triangle Private Escape',
        destination: 'Jaipur & Agra',
        durationNights: 4,
        totalPriceINR: 32000,
        availableSlots: 8,
        inclusions: 'Heritage Stays, SUV Cab, Guide',
        status: 'published'
      })
    });
    assert.strictEqual(createPkg.status, 201);
    const pkgId = (await createPkg.json()).package.id;

    // Public catalog lists the published package
    const catalog = await (await fetch(`${base}/api/packages?destination=Jaipur`)).json();
    assert.ok(catalog.packages.some(p => p.id === pkgId), 'Published package must appear in catalog');

    // Operator 2 cannot modify or delete Operator 1's package
    const crossEdit = await fetch(`${base}/api/vendor/packages/${pkgId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ven2.sessionToken}` },
      body: JSON.stringify({ status: 'paused' })
    });
    assert.strictEqual(crossEdit.status, 403);

    const crossDel = await fetch(`${base}/api/vendor/packages/${pkgId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${ven2.sessionToken}` }
    });
    assert.strictEqual(crossDel.status, 403);

    // Operator 1 updates & deletes own package
    const ownEdit = await fetch(`${base}/api/vendor/packages/${pkgId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ven1.sessionToken}` },
      body: JSON.stringify({ availableSlots: 6 })
    });
    assert.strictEqual(ownEdit.status, 200);
    assert.strictEqual((await ownEdit.json()).package.available_slots, 6);

    const ownDel = await fetch(`${base}/api/vendor/packages/${pkgId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${ven1.sessionToken}` }
    });
    assert.strictEqual(ownDel.status, 200);

    // 7. Admin Oversight + Live Suspension Enforcement
    const authSvc = new AuthService(app.db);
    const adminToken = authSvc.generateSignedToken({ userId: 'admin_test', role: 'admin', email: 'tripmozy@gmail.com' });
    const admCapList = await (await fetch(`${base}/api/admin/captains`, { headers: { Authorization: `Bearer ${adminToken}` } })).json();
    assert.ok(admCapList.captains.some(c => c.id === cap1.captain.id));

    const suspRes = await fetch(`${base}/api/admin/captains/${cap1.captain.id}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ status: 'suspended' })
    });
    assert.strictEqual(suspRes.status, 200);

    const suspendedDash = await fetch(`${base}/api/captain/dashboard`, { headers: { Authorization: `Bearer ${cap1.sessionToken}` } });
    assert.strictEqual(suspendedDash.status, 401, 'Suspended captain token must be immediately invalidated');

    console.log('ALL_CAPTAIN_AND_PACKAGE_TESTS_PASSED');
  } finally {
    if (typeof srv.closeAllConnections === 'function') srv.closeAllConnections();
    await new Promise((r) => srv.close(() => r()));
    try { app.db.close(); } catch (_) {}
    try { fs.unlinkSync(tmpDb); } catch (_) {}
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
