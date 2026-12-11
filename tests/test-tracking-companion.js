process.env.NODE_ENV = 'test';
process.env.ALLOW_TEST_OTP = 'true';
process.env.DISABLE_LIVE_NOTIFICATIONS = 'true';
process.env.DISABLE_REMOTE_SYNC = 'true';
process.env.PAUSE_FAKE_REQUESTS = 'true';
process.env.PAYMENT_GATEWAY_PAUSED = 'true';
process.env.ADMIN_BOOTSTRAP_PASSWORD = 'StrongTestAdmin!2026';
delete process.env.ADMIN_REQUIRE_MFA;

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert');

const repoRoot = path.resolve(__dirname, '..');
const tmpDb = path.join(os.tmpdir(), `tripmozy-tracking-${Date.now()}.db`);
fs.copyFileSync(path.join(repoRoot, 'tripmozy.db'), tmpDb);
process.env.DATABASE_FILE = tmpDb;

const { hashPasswordScrypt } = require('../src/security/secrets');
const app = require('../server');

app.cabService._routeFetcher = async ({ pLat, pLng, dLat, dLng }) => ({
  provider: 'osrm-test-route',
  distanceMeters: 12000,
  durationSeconds: 1500,
  geometry: {
    type: 'LineString',
    coordinates: [[pLng, pLat], [dLng, dLat]]
  }
});

async function getAdminToken(base) {
  const testAdminHash = hashPasswordScrypt('StrongTestAdmin!2026');
  app.db.execute("DELETE FROM admin_credentials WHERE LOWER(email) = 'tripmozy@gmail.com'");
  app.db.execute("INSERT INTO admin_credentials (id, email, password_hash, role) VALUES (?, 'tripmozy@gmail.com', ?, 'admin')", [app.db.uuid(), testAdminHash]);
  app.db.execute("UPDATE user_profiles SET password_hash = ? WHERE LOWER(email) = 'tripmozy@gmail.com'", [testAdminHash]);

  const res = await fetch(`${base}/api/auth/admin-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: 'tripmozy@gmail.com', password: 'StrongTestAdmin!2026' })
  });
  const j = await res.json();
  if (j.sessionToken) return j.sessionToken;
  if (j.mfaRequired && j.otpCode) {
    const mfaRes = await fetch(`${base}/api/auth/admin-mfa-verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ challengeToken: j.challengeToken, otpCode: j.otpCode })
    });
    return (await mfaRes.json()).sessionToken;
  }
  throw new Error('Admin login failed');
}

async function registerCustomer(base, suffix) {
  const email = `trk_cust_${suffix}@example.com`;
  const phone = `+9198222${String(suffix).slice(-5).padStart(5, '0')}`;
  const otpRes = await fetch(`${base}/api/auth/send-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mode: 'signup',
      role: 'customer',
      email,
      name: `Trk Traveler ${suffix}`,
      fullName: `Trk Traveler ${suffix}`,
      phone,
      password: 'CustPass!2026'
    })
  });
  const otpJson = await otpRes.json();
  const verRes = await fetch(`${base}/api/auth/verify-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      identifier: email,
      otpCode: otpJson.otpCode,
      role: 'customer',
      challengeToken: otpJson.challengeToken,
      password: 'CustPass!2026'
    })
  });
  const verJson = await verRes.json();
  assert.ok(verJson.sessionToken, `Customer ${suffix} verification must return sessionToken`);
  return verJson.sessionToken;
}

(async () => {
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;

  try {
    const adminToken = await getAdminToken(base);
    const cust1Token = await registerCustomer(base, Date.now());
    const cust2Token = await registerCustomer(base, Date.now() + 1);

    // 1. Add Captain via Admin
    const capAddRes = await fetch(`${base}/api/admin/drivers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        driverName: 'Captain Live Test',
        phone: '+919777766666',
        password: 'CapLivePassword1!',
        vehicleType: 'Sedan',
        vehicleNumber: 'WB-02-TRK-99'
      })
    });
    assert.strictEqual(capAddRes.status, 201);

    const capLoginRes = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: '+919777766666', password: 'CapLivePassword1!' })
    });
    const capLoginJson = await capLoginRes.json();
    const capToken = capLoginJson.sessionToken;
    const capVendorId = capLoginJson.vendor.id;
    assert.ok(capToken && capVendorId);

    // Set Captain online
    await fetch(`${base}/api/vendor/driver/online?vendorId=${encodeURIComponent(capVendorId)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${capToken}` },
      body: JSON.stringify({ online: true })
    });

    // 2. Customer creates Cab Ride
    const rideRes = await fetch(`${base}/api/cab/rides`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cust1Token}` },
      body: JSON.stringify({
        customerName: 'Tracker Tester',
        customerPhone: '+919822200001',
        pickupAddress: 'Howrah Station, Kolkata',
        pickupLat: 22.5839,
        pickupLng: 88.3426,
        destinationAddress: 'Park Street, Kolkata',
        destinationLat: 22.5535,
        destinationLng: 88.3528,
        vehicleType: 'Sedan'
      })
    });
    assert.strictEqual(rideRes.status, 201);
    const ride = (await rideRes.json()).ride;
    assert.ok(ride && ride.id);

    // 3. Unauthorized tracking update before acceptance must fail
    const preAccLoc = await fetch(`${base}/api/captain/rides/${ride.id}/location?vendorId=${encodeURIComponent(capVendorId)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${capToken}` },
      body: JSON.stringify({ lat: 22.58, lng: 88.34, accuracyM: 15 })
    });
    assert.strictEqual(preAccLoc.status, 403);

    // 4. Captain accepts ride & sends live location
    const accRes = await fetch(`${base}/api/vendor/cab-rides/${ride.id}/accept?vendorId=${encodeURIComponent(capVendorId)}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${capToken}` }
    });
    assert.strictEqual(accRes.status, 200);

    const locRes = await fetch(`${base}/api/captain/rides/${ride.id}/location?vendorId=${encodeURIComponent(capVendorId)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${capToken}` },
      body: JSON.stringify({ lat: 22.581, lng: 88.341, accuracyM: 12, speedMps: 8 })
    });
    assert.strictEqual(locRes.status, 200);
    const locJson = await locRes.json();
    assert.strictEqual(locJson.accepted, true);
    assert.ok(locJson.etaMinutes >= 1);

    // 5. Traveler 1 sees captain location; Traveler 2 is blocked (403); Unauthenticated blocked (401)
    const unauthTrk = await fetch(`${base}/api/customer/cab-rides/${ride.id}/tracking`);
    assert.strictEqual(unauthTrk.status, 401);
    const otherCustTrk = await fetch(`${base}/api/customer/cab-rides/${ride.id}/tracking`, {
      headers: { Authorization: `Bearer ${cust2Token}` }
    });
    assert.strictEqual(otherCustTrk.status, 403);

    const trkRes = await fetch(`${base}/api/customer/cab-rides/${ride.id}/tracking`, {
      headers: { Authorization: `Bearer ${cust1Token}` }
    });
    assert.strictEqual(trkRes.status, 200);
    const trk = (await trkRes.json()).tracking;
    assert.strictEqual(trk.isTrackingActive, true);
    assert.strictEqual(trk.captainLocation.lat, 22.581);

    // 6. Temporary share link works & respects expiry
    const shareRes = await fetch(`${base}/api/customer/cab-rides/${ride.id}/share`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cust1Token}` }
    });
    assert.strictEqual(shareRes.status, 201);
    const shareData = await shareRes.json();
    const pubShareRes = await fetch(`${base}/api/track/${shareData.token}`);
    assert.strictEqual(pubShareRes.status, 200);
    assert.strictEqual((await pubShareRes.json()).tracking.captainLocation.lat, 22.581);

    // 7. Genuine SOS workflow
    const sosRes = await fetch(`${base}/api/safety/sos`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cust1Token}` },
      body: JSON.stringify({ rideId: ride.id, bookingRef: ride.booking_reference, lat: 22.581, lng: 88.341, notes: 'SOS integration test' })
    });
    assert.strictEqual(sosRes.status, 201);
    const sosId = (await sosRes.json()).eventId;
    const evsRes = await fetch(`${base}/api/admin/tracking/safety-events`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.ok(((await evsRes.json()).events || []).some(e => e.id === sosId));

    // 8. Admin settings control backend behavior (trackingPaused stops GPS ingestion)
    await fetch(`${base}/api/admin/tracking/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ trackingPaused: true })
    });
    const pausedLoc = await fetch(`${base}/api/captain/rides/${ride.id}/location?vendorId=${encodeURIComponent(capVendorId)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${capToken}` },
      body: JSON.stringify({ lat: 22.582, lng: 88.342, accuracyM: 12 })
    });
    assert.strictEqual(pausedLoc.status, 400);
    await fetch(`${base}/api/admin/tracking/settings/reset`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` }
    });

    // 9. Smart Travel Companion checklist & reviews
    const compRes = await fetch(`${base}/api/customer/companion`, {
      headers: { Authorization: `Bearer ${cust1Token}` }
    });
    assert.strictEqual(compRes.status, 200);
    const chkRes = await fetch(`${base}/api/customer/companion/checklist`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cust1Token}` },
      body: JSON.stringify({ bookingRef: ride.rideReference || ride.id, itemKey: 'id_proof', isDone: true })
    });
    assert.strictEqual(chkRes.status, 200);
    assert.strictEqual((await chkRes.json()).checklist.find(c => c.itemKey === 'id_proof').isDone, true);

    const revRes = await fetch(`${base}/api/customer/companion/reviews`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cust1Token}` },
      body: JSON.stringify({ bookingRef: ride.rideReference || ride.id, targetType: 'captain', rating: 5, comment: 'Smooth safe ride' })
    });
    assert.strictEqual(revRes.status, 201);

    // 10. Completing ride auto-stops tracking & revokes share link
    for (const st of ['navigating_to_pickup', 'arrived_at_pickup', 'in_progress', 'completed']) {
      const tr = await fetch(`${base}/api/vendor/cab-rides/${ride.id}/transition?vendorId=${encodeURIComponent(capVendorId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${capToken}` },
        body: JSON.stringify({ status: st })
      });
      assert.strictEqual(tr.status, 200);
    }
    const postCompLoc = await fetch(`${base}/api/captain/rides/${ride.id}/location?vendorId=${encodeURIComponent(capVendorId)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${capToken}` },
      body: JSON.stringify({ lat: 22.55, lng: 88.35, accuracyM: 12 })
    });
    assert.strictEqual(postCompLoc.status, 400);
    const expiredShare = await fetch(`${base}/api/track/${shareData.token}`);
    assert.strictEqual(expiredShare.status, 404);

    // 11. Admin Dashboard Widgets, Health & CSV export
    const wRes = await fetch(`${base}/api/admin/tracking/widgets`, { headers: { Authorization: `Bearer ${adminToken}` } });
    assert.strictEqual(wRes.status, 200);
    const hRes = await fetch(`${base}/api/admin/tracking/health`, { headers: { Authorization: `Bearer ${adminToken}` } });
    assert.strictEqual(hRes.status, 200);
    const hJson = await hRes.json();
    assert.ok(hJson.health && typeof hJson.health.cpanelBridge === 'object');

    // 12. cPanel HTTP HMAC Sync Client verification
    const { CpanelSyncClient } = require('../src/db/cpanel-sync');
    const crypto = require('node:crypto');
    let receivedSigOk = false;
    const mockCpanel = http.createServer((req, res) => {
      let raw = '';
      req.on('data', c => { raw += c; });
      req.on('end', () => {
        const ts = req.headers['x-tripmozy-timestamp'];
        const sig = req.headers['x-tripmozy-signature'];
        const exp = crypto.createHmac('sha256', 'cpanel-test-secret').update(`${ts}.${raw}`).digest('hex');
        receivedSigOk = sig === exp;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, mysqlConnected: true }));
      });
    });
    await new Promise(resolve => mockCpanel.listen(0, '127.0.0.1', resolve));
    const cpPort = mockCpanel.address().port;
    const cpClient = new CpanelSyncClient({ url: `http://127.0.0.1:${cpPort}/api/tripmozy-sync.php`, secret: 'cpanel-test-secret' });
    const cpHealth = await cpClient.checkHealth();
    assert.strictEqual(cpHealth.ok, true);
    assert.strictEqual(receivedSigOk, true);
    mockCpanel.close();
    const csvRes = await fetch(`${base}/api/admin/tracking/export.csv`, { headers: { Authorization: `Bearer ${adminToken}` } });
    assert.strictEqual(csvRes.status, 200);

    console.log('ALL_LIVE_TRACKING_AND_COMPANION_TESTS_PASSED');
  } finally {
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    server.close();
    try { app.db.close(); } catch (_) {}
    try { fs.unlinkSync(tmpDb); } catch (_) {}
  }
  process.exit(0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
