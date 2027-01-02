process.env.DISABLE_REMOTE_SYNC = 'true';
process.env.DISABLE_LIVE_NOTIFICATIONS = 'true';
process.env.NODE_ENV = 'test';
process.env.ALLOW_TEST_OTP = 'true';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert');

const repoRoot = path.resolve(__dirname, '..');
const tmpDbPath = path.join(os.tmpdir(), `tripmozy-customer-iso-test-${Date.now()}.db`);
fs.copyFileSync(path.join(repoRoot, 'tripmozy.db'), tmpDbPath);
process.env.DATABASE_FILE = tmpDbPath;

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
      const s = await fetch(`${base}/api/auth/send-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'signup',
          role: 'customer',
          name,
          fullName: name,
          email,
          phone,
          password: 'Password123!'
        })
      });
      const sJson = await s.json();
      assert.strictEqual(s.status, 200, `send-otp failed: ${JSON.stringify(sJson)}`);
      assert.ok(sJson.otpCode && sJson.challengeToken, 'Test OTP & signed challengeToken returned');

      const v = await fetch(`${base}/api/auth/verify-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: email,
          otpCode: sJson.otpCode,
          role: 'customer',
          challengeToken: sJson.challengeToken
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
        checkInDate: new Date(Date.now() + 15 * 86400000).toISOString().slice(0, 10),
        checkOutDate: new Date(Date.now() + 18 * 86400000).toISOString().slice(0, 10),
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

    // Confirm live outbound email/SMS/WhatsApp dispatches were paused during test execution
    const notifRows = app.db.query("SELECT channel, status, provider_message_id FROM notifications ORDER BY rowid DESC LIMIT 10");
    for (const nr of notifRows) {
      assert.ok(String(nr.provider_message_id || '').startsWith('mock_'), `Expected mocked notification during test, got ${nr.provider_message_id}`);
    }
    assert.strictEqual(app.notifService.pendingDispatches.length, 0, 'Test run must not queue live outbound SMTP/SMS dispatches');

    console.log(`TRAVELER_ISOLATION_TESTS_PASSED reqId=${reqA.id}`);
  } finally {
    srv.close();
    try { fs.unlinkSync(tmpDbPath); } catch (_) {}
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
