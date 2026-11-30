process.env.DISABLE_REMOTE_SYNC = 'true';
const http = require('node:http');
const assert = require('node:assert');
const app = require('../server');

async function main() {
  const srv = http.createServer(app);
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    // 1. Unauthenticated /api/customer/my-requests must return 401
    const rUnauth = await fetch(`${base}/api/customer/my-requests`);
    assert.strictEqual(rUnauth.status, 401, 'Must reject unauthenticated /api/customer/my-requests');

    async function signupAndSignIn(email, name, phone) {
      const uid = app.db.uuid();
      app.db.execute(
        "INSERT INTO user_profiles (id, email, phone, role, display_name, status) VALUES (?, ?, ?, 'customer', ?, 'active')",
        [uid, email, phone, name]
      );
      const otpId = app.db.uuid();
      const otpCode = '654321';
      const exp = new Date(Date.now() + 600000).toISOString();
      app.db.execute(
        'INSERT INTO auth_otps (id, identifier, otp_code, role, expires_at) VALUES (?, ?, ?, ?, ?)',
        [otpId, email, otpCode, 'customer', exp]
      );
      const v = await fetch(`${base}/api/auth/verify-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: email,
          otpCode,
          role: 'customer',
          mode: 'signup',
          name,
          email,
          phone,
          password: 'Password123!'
        })
      });
      const vJson = await v.json();
      assert.strictEqual(v.status, 200, `verify-otp failed: ${JSON.stringify(vJson)}`);
      assert.ok(vJson.sessionToken, 'Session token returned');
      return vJson;
    }

    const ts = Date.now();
    const emailA = `ta_${ts}@example.com`;
    const emailB = `tb_${ts}@example.com`;

    // 2. Traveler A signs in (0 requests sent)
    const uA = await signupAndSignIn(emailA, 'Traveler A', '+919111100001');
    const myA0Res = await fetch(`${base}/api/customer/my-requests`, {
      headers: { Authorization: `Bearer ${uA.sessionToken}` }
    });
    assert.strictEqual(myA0Res.status, 200);
    const myA0 = await myA0Res.json();
    assert.strictEqual(myA0.requests.length, 0, 'Fresh Traveler A must have 0 sent requests');

    // 3. Traveler A submits a tour request
    const subA = await fetch(`${base}/api/requests`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${uA.sessionToken}`
      },
      body: JSON.stringify({
        guestName: 'Traveler A',
        guestEmail: emailA,
        guestPhone: '+919111100001',
        destination: 'Munnar Hill Circuit',
        checkInDate: '2026-12-20',
        checkOutDate: '2026-12-23',
        numRooms: 1,
        numAdults: 2,
        totalBudgetINR: 32000,
        termsAccepted: true
      })
    });
    assert.strictEqual(subA.status, 201);
    const reqA = await subA.json();

    // 4. Traveler A sees ONLY their 1 request
    const myA1Res = await fetch(`${base}/api/customer/my-requests`, {
      headers: { Authorization: `Bearer ${uA.sessionToken}` }
    });
    assert.strictEqual(myA1Res.status, 200);
    const myA1 = await myA1Res.json();
    assert.strictEqual(myA1.requests.length, 1);
    assert.strictEqual(myA1.requests[0].id, reqA.id);
    assert.ok(myA1.requests[0].requestToken, 'Must include requestToken for Traveler A');

    // 5. Traveler B signs in (0 requests sent)
    const uB = await signupAndSignIn(emailB, 'Traveler B', '+919222200002');
    const myB0Res = await fetch(`${base}/api/customer/my-requests`, {
      headers: { Authorization: `Bearer ${uB.sessionToken}` }
    });
    assert.strictEqual(myB0Res.status, 200);
    const myB0 = await myB0Res.json();
    assert.strictEqual(myB0.requests.length, 0, 'Traveler B must never see Traveler A requests');

    console.log(`TRAVELER_ISOLATION_TESTS_PASSED reqId=${reqA.id}`);
  } finally {
    srv.close();
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
