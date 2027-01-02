// ============================================================================
// TripMozy Comprehensive Security Hardening Regression Suite
// Tests RBAC, IDOR, CSRF, /action HMAC+POST, Concurrent Race Conditions,
// Live Razorpay Signature Enforcement, Scrypt/Legacy Upgrade, OTP Hardening,
// Admin MFA, Persistent Rate Limiting, XSS Escaping & Security Headers.
// ============================================================================

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const assert = require('node:assert');

const repoRoot = path.resolve(__dirname, '..');
const tmpDbPath = path.join(os.tmpdir(), `tripmozy-sec-test-${Date.now()}.db`);
fs.copyFileSync(path.join(repoRoot, 'tripmozy.db'), tmpDbPath);

process.env.NODE_ENV = 'test';
process.env.ALLOW_TEST_OTP = 'true';
process.env.DISABLE_LIVE_NOTIFICATIONS = 'true';
process.env.DISABLE_REMOTE_SYNC = 'true';
process.env.PAUSE_FAKE_REQUESTS = 'true';
process.env.PAYMENT_GATEWAY_PAUSED = 'true';
process.env.DATABASE_FILE = tmpDbPath;
process.env.RAZORPAY_KEY_ID = 'rzp_test_hardening_key';
process.env.RAZORPAY_KEY_SECRET = 'rzp_test_hardening_secret_987654321';
process.env.PAYMENT_WEBHOOK_SECRET = 'whsec_hardening_secret_987654321';
process.env.ADMIN_BOOTSTRAP_PASSWORD = 'StrongAdminPass!2026';
process.env.SESSION_SECRET = 'test_session_secret_0123456789abcdef';
process.env.ACTION_SECRET = 'test_action_secret_0123456789abcdef';
process.env.CRON_SECRET = 'test_cron_secret_0123456789abcdef';
delete process.env.ADMIN_REQUIRE_MFA;
delete process.env.GEMINI_API_KEY;
delete process.env.GOOGLE_API_KEY;

const app = require('../server');
const { AuthService } = require('../src/auth/auth-service');
const { RateLimiter } = require('../src/security/rate-limiter');
const { NotificationService } = require('../src/notifications/notification-service');
const { getActionSecret, signPayloadToken, hashPasswordScrypt } = require('../src/security/secrets');

const authHelper = new AuthService(app.db, app.notifService);

async function httpJson(base, urlPath, { method = 'GET', headers = {}, body = null } = {}) {
  const res = await fetch(`${base}${urlPath}`, {
    method,
    headers: {
      ...(body !== null && typeof body === 'object' ? { 'Content-Type': 'application/json' } : {}),
      ...headers
    },
    body: body === null ? undefined : (typeof body === 'string' ? body : JSON.stringify(body))
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) {}
  return { status: res.status, headers: res.headers, text, json };
}

async function signupCustomer(base, email, name, phone, password = 'CustomerPass!2026') {
  const otpRes = await httpJson(base, '/api/auth/send-otp', {
    method: 'POST',
    body: { mode: 'signup', role: 'customer', email, name, fullName: name, phone, password }
  });
  assert.strictEqual(otpRes.status, 200, `Customer send-otp failed: ${otpRes.text}`);
  assert.ok(otpRes.json.otpCode && otpRes.json.challengeToken);

  const verRes = await httpJson(base, '/api/auth/verify-otp', {
    method: 'POST',
    body: { identifier: email, otpCode: otpRes.json.otpCode, role: 'customer', challengeToken: otpRes.json.challengeToken }
  });
  assert.strictEqual(verRes.status, 200, `Customer verify-otp failed: ${verRes.text}`);
  return verRes.json;
}

async function loginVendor(base, email) {
  const otpRes = await httpJson(base, '/api/auth/send-otp', {
    method: 'POST',
    body: { mode: 'login', role: 'vendor', identifier: email, email }
  });
  assert.strictEqual(otpRes.status, 200, `Vendor send-otp failed for ${email}: ${otpRes.text}`);
  const verRes = await httpJson(base, '/api/auth/verify-otp', {
    method: 'POST',
    body: { identifier: email, otpCode: otpRes.json.otpCode, role: 'vendor', challengeToken: otpRes.json.challengeToken }
  });
  assert.strictEqual(verRes.status, 200, `Vendor verify-otp failed: ${verRes.text}`);
  return verRes.json;
}

async function main() {
  const srv = http.createServer(app);
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    // Seed test admin scrypt credential in temp DB
    const testAdminHash = hashPasswordScrypt(process.env.ADMIN_BOOTSTRAP_PASSWORD);
    app.db.execute("DELETE FROM admin_credentials WHERE LOWER(email) = 'tripmozy@gmail.com'");
    app.db.execute(
      "INSERT INTO admin_credentials (id, email, password_hash, role) VALUES (?, 'tripmozy@gmail.com', ?, 'admin')",
      [app.db.uuid(), testAdminHash]
    );
    app.db.execute("UPDATE user_profiles SET password_hash = ? WHERE LOWER(email) = 'tripmozy@gmail.com'", [testAdminHash]);

    const adminLoginRes = await httpJson(base, '/api/auth/admin-login', {
      method: 'POST',
      body: { identifier: 'tripmozy@gmail.com', password: process.env.ADMIN_BOOTSTRAP_PASSWORD }
    });
    assert.strictEqual(adminLoginRes.status, 200, `Admin login failed: ${adminLoginRes.text}`);
    const adminToken = adminLoginRes.json.sessionToken;
    assert.ok(adminToken, 'Admin login must return sessionToken');
    const adminSetCookies = adminLoginRes.headers.getSetCookie ? adminLoginRes.headers.getSetCookie() : [];
    assert.ok(adminSetCookies.some(c => c.includes('tm_admin_session_token=') && c.includes('HttpOnly')), 'Admin cookie must be HttpOnly');

    // ------------------------------------------------------------------------
    // 1. Security Headers, CORS & /health Minimization
    // ------------------------------------------------------------------------
    const pubHealth = await httpJson(base, '/health', {
      headers: { Origin: 'https://evil-attacker.example' }
    });
    assert.strictEqual(pubHealth.status, 200);
    assert.strictEqual(pubHealth.json.metrics, undefined, 'Public /health must not leak internal metrics');
    assert.strictEqual(pubHealth.json.dbSync, undefined, 'Public /health must not leak dbSync diagnostics');
    assert.strictEqual(pubHealth.headers.get('access-control-allow-origin'), null, 'Disallowed Origin must not receive ACAO header');
    const csp = pubHealth.headers.get('content-security-policy') || '';
    assert.ok(!csp.includes('unsafe-eval'), 'CSP must disallow unsafe-eval');
    assert.ok(csp.includes("object-src 'none'"), 'CSP must disallow object-src');
    assert.ok(csp.includes("frame-ancestors 'self'"), 'CSP must enforce frame-ancestors');

    const admHealth = await httpJson(base, '/health', {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.strictEqual(admHealth.status, 200);
    assert.ok(admHealth.json.metrics, 'Admin /health includes operational metrics');

    // ------------------------------------------------------------------------
    // 2. Privilege Escalation & Spoofed Header Blocking
    // ------------------------------------------------------------------------
    const ts = Date.now();
    const custA = await signupCustomer(base, `seca_${ts}@example.com`, 'Traveler Alpha', '+919111110001');
    const custB = await signupCustomer(base, `secb_${ts}@example.com`, 'Traveler Beta', '+919222220002');

    const subA = await httpJson(base, '/api/requests', {
      method: 'POST',
      headers: { Authorization: `Bearer ${custA.sessionToken}` },
      body: {
        guestName: 'Traveler Alpha <script>alert(1)</script>',
        guestEmail: `seca_${ts}@example.com`,
        guestPhone: '+919111110001',
        destination: 'Udaipur Palace <img src=x onerror=alert(1)>',
        checkInDate: '2027-01-10',
        checkOutDate: '2027-01-14',
        numRooms: 1,
        numAdults: 2,
        totalBudgetINR: 45000,
        termsAccepted: true
      }
    });
    assert.strictEqual(subA.status, 201);
    const reqIdA = subA.json.id;
    const reqRefA = subA.json.reference;
    const reqTokA = subA.json.requestToken;

    // Fake ?admin=1 + X-Admin-Role must be denied 401
    const spoofAdminReq = await httpJson(base, `/api/requests/${reqIdA}?admin=1`, {
      headers: { 'X-Admin-Role': 'admin' }
    });
    assert.strictEqual(spoofAdminReq.status, 401, 'Spoofed ?admin=1 and X-Admin-Role must return 401');

    // Unauthenticated toggle-pause & customer toggle-pause blocked
    const unauthPause = await httpJson(base, '/api/payment/toggle-pause', { method: 'POST', body: { pause: false } });
    assert.strictEqual(unauthPause.status, 401);
    const custPause = await httpJson(base, '/api/payment/toggle-pause', {
      method: 'POST',
      headers: { Authorization: `Bearer ${custA.sessionToken}` },
      body: { pause: false }
    });
    assert.strictEqual(custPause.status, 403, 'Customer must get 403 on toggle-pause');

    // Unauthenticated & non-admin /api/admin/movements blocked
    const unauthAdmMov = await httpJson(base, '/api/admin/movements');
    assert.strictEqual(unauthAdmMov.status, 401);
    const custAdmMov = await httpJson(base, '/api/admin/movements', {
      headers: { Authorization: `Bearer ${custA.sessionToken}` }
    });
    assert.strictEqual(custAdmMov.status, 403);

    // Query ?auth= token must NOT authenticate admin endpoints or receipts
    const qAuthAttempt = await httpJson(base, `/api/requests/${reqIdA}?auth=${encodeURIComponent(adminToken)}`);
    assert.strictEqual(qAuthAttempt.status, 401, 'URL ?auth= token query parameter must be rejected');

    // ------------------------------------------------------------------------
    // 3. RBAC / IDOR / BOLA Cross-Customer & Cross-Vendor Enforcement
    // ------------------------------------------------------------------------
    const crossCustRead = await httpJson(base, `/api/requests/${reqIdA}`, {
      headers: { Authorization: `Bearer ${custB.sessionToken}` }
    });
    assert.strictEqual(crossCustRead.status, 403, 'Traveler B must get 403 reading Traveler A request');

    const crossCustCancel = await httpJson(base, `/api/requests/${reqIdA}/cancel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${custB.sessionToken}` },
      body: { reason: 'Hijack' }
    });
    assert.strictEqual(crossCustCancel.status, 403, 'Traveler B must get 403 cancelling Traveler A request');

    // Verify action_token_hash never leaves getRequestDetails
    const custARead = await httpJson(base, `/api/requests/${reqIdA}`, {
      headers: { Authorization: `Bearer ${custA.sessionToken}` }
    });
    assert.strictEqual(custARead.status, 200);
    for (const recip of custARead.json.recipients || []) {
      assert.strictEqual(recip.action_token_hash, undefined, 'action_token_hash must be stripped from getRequestDetails');
    }

    // Two distinct active non-Aman, non-shared-email vendors
    const vendors = app.db.query(
      "SELECT id, contact_email, business_name FROM vendor_accounts WHERE status = 'active' AND LOWER(contact_email) IN ('goa.expeditions@gmail.com', 'rajasthan.heritage@gmail.com') LIMIT 2"
    );
    assert.strictEqual(vendors.length, 2, 'Need Goa & Rajasthan distinct test vendors');
    const v1Login = await loginVendor(base, vendors[0].contact_email);
    const v2Login = await loginVendor(base, vendors[1].contact_email);

    // Substring email impersonation check (evil_tripmozy@gmail.com must NEVER map to primary partner 30913fc5)
    const spoofPartnerRes = await httpJson(base, '/api/auth/send-otp', {
      method: 'POST',
      body: { mode: 'login', role: 'vendor', identifier: 'evil_tripmozy@gmail.com', email: 'evil_tripmozy@gmail.com' }
    });
    assert.strictEqual(spoofPartnerRes.status, 400, 'Substring email containing tripmozy@gmail.com must NEVER match existing primary partner account');
    assert.strictEqual(spoofPartnerRes.json.needsSignup, true);

    const rec1 = app.db.queryOne('SELECT id, action_token_hash FROM booking_request_recipients WHERE request_id = ? AND vendor_id = ?', [reqIdA, vendors[0].id]);
    const rec2 = app.db.queryOne('SELECT id FROM booking_request_recipients WHERE request_id = ? AND vendor_id = ?', [reqIdA, vendors[1].id]);
    assert.ok(rec1 && rec2, 'Both vendors should have recipient records');

    // Vendor 2 cannot accept/reject Vendor 1's recipient
    const crossVendAccept = await httpJson(base, `/api/vendor/recipients/${rec1.id}/accept`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${v2Login.sessionToken}` },
      body: {}
    });
    assert.strictEqual(crossVendAccept.status, 403, 'Vendor 2 must get 403 on Vendor 1 recipient');

    // Cookie CSRF origin block
    const csrfBlocked = await httpJson(base, `/api/vendor/recipients/${rec1.id}/reject`, {
      method: 'POST',
      headers: {
        Cookie: `tm_vendor_session_token=${v1Login.sessionToken}`,
        Origin: 'https://evil-csrf.example'
      },
      body: { reason: 'other' }
    });
    assert.strictEqual(csrfBlocked.status, 403, 'Cross-origin cookie mutation must be blocked with 403');

    // ------------------------------------------------------------------------
    // 4. /action Hardening (HMAC-Only, GET Safe, Cross-Origin Blocked, XSS Escaped)
    // ------------------------------------------------------------------------
    const uuidActionAttempt = await httpJson(base, `/action?token=${encodeURIComponent(rec1.id)}&action=accept`);
    assert.strictEqual(uuidActionAttempt.status, 403, 'Unsigned raw UUID action token must return 403');

    const validActionHmac = signPayloadToken({ recId: rec1.id, reqId: reqIdA, venId: vendors[0].id, ts: Date.now() }, getActionSecret());
    const getActionConfirm = await httpJson(base, `/action?token=${encodeURIComponent(validActionHmac)}&action=accept`);
    assert.strictEqual(getActionConfirm.status, 200);
    assert.ok(getActionConfirm.text.includes('Confirm &amp; Accept Tour Quote'), 'GET /action must render confirmation form');
    assert.ok(!getActionConfirm.text.includes('<img src=x onerror=alert(1)>'), 'GET /action must escape XSS in destination');
    assert.ok(getActionConfirm.text.includes('&lt;img src=x onerror=alert(1)&gt;'));
    const rec1Pending = app.db.queryOne('SELECT response_status FROM booking_request_recipients WHERE id = ?', [rec1.id]);
    assert.strictEqual(rec1Pending.response_status, 'pending', 'GET /action must never mutate DB state');

    const crossOriginPostAction = await httpJson(base, '/action', {
      method: 'POST',
      headers: { Origin: 'https://evil-csrf.example', 'Content-Type': 'application/json' },
      body: { token: validActionHmac, action: 'accept' }
    });
    assert.strictEqual(crossOriginPostAction.status, 403, 'Cross-origin POST /action must be blocked');

    // Negative / out-of-range price validation on accept
    const badPriceAccept = await httpJson(base, `/api/vendor/recipients/${rec1.id}/accept`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${v1Login.sessionToken}` },
      body: { customTotalPaise: -500 }
    });
    assert.strictEqual(badPriceAccept.status, 400, 'Negative quote price must be rejected with 400');

    // ------------------------------------------------------------------------
    // 5. Concurrent First-Accept-Wins Race Condition
    // ------------------------------------------------------------------------
    const [raceRes1, raceRes2] = await Promise.all([
      httpJson(base, `/api/vendor/recipients/${rec1.id}/accept`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${v1Login.sessionToken}` },
        body: { customTotalPaise: 4500000 }
      }),
      httpJson(base, `/api/vendor/recipients/${rec2.id}/accept`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${v2Login.sessionToken}` },
        body: { customTotalPaise: 4400000 }
      })
    ]);
    const statuses = [raceRes1.status, raceRes2.status].sort();
    assert.deepStrictEqual(statuses, [200, 409], `Expected strictly 1 winner (200) and 1 loser (409), got ${JSON.stringify([raceRes1, raceRes2])}`);
    const offersForReqA = app.db.query('SELECT * FROM hotel_offers WHERE request_id = ?', [reqIdA]);
    assert.strictEqual(offersForReqA.length, 1, 'Database must contain strictly 1 winning offer after race');
    const offerA = offersForReqA[0];

    // ------------------------------------------------------------------------
    // 6. Inventory Hold & Concurrent Booking Confirm + Live Razorpay Verification
    // ------------------------------------------------------------------------
    // Tampered snapshot without holdToken must NOT cold-rehydrate
    const tamperedConfirm = await httpJson(base, '/api/bookings/confirm', {
      method: 'POST',
      headers: { Authorization: `Bearer ${custA.sessionToken}` },
      body: {
        holdId: app.db.uuid(),
        holdSnapshot: { offerId: offerA.id, requestId: reqIdA, offer: { totalPayablePaise: 100 } },
        paymentReference: 'pay_tampered'
      }
    });
    assert.ok(tamperedConfirm.status === 400 || tamperedConfirm.status === 401 || tamperedConfirm.status === 404, `Unsigned holdSnapshot confirm must fail, got ${tamperedConfirm.status}`);

    // Traveler B cannot hold Traveler A's offer
    const crossHold = await httpJson(base, `/api/offers/${offerA.id}/hold`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${custB.sessionToken}` },
      body: { token: '' }
    });
    assert.strictEqual(crossHold.status, 403, 'Traveler B must get 403 creating hold on Traveler A request');

    // Valid hold by Traveler A
    const validHoldRes = await httpJson(base, `/api/offers/${offerA.id}/hold`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${custA.sessionToken}`, 'x-request-token': reqTokA },
      body: { token: reqTokA }
    });
    assert.strictEqual(validHoldRes.status, 200);
    assert.ok(validHoldRes.json.holdToken, 'Hold must issue signed holdToken');
    const holdId = validHoldRes.json.holdId;
    const holdToken = validHoldRes.json.holdToken;

    // Switch gateway LIVE dynamically & verify fail-closed signature checks
    const goLiveRes = await httpJson(base, '/api/payment/toggle-pause', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { pause: false }
    });
    assert.strictEqual(goLiveRes.status, 200);
    assert.strictEqual(goLiveRes.json.isPaused, false);

    // Forged / demo / invalid signature in LIVE mode must fail closed with 402
    const fakeDemoConfirm = await httpJson(base, '/api/bookings/confirm', {
      method: 'POST',
      headers: { Authorization: `Bearer ${custA.sessionToken}`, 'x-request-token': reqTokA },
      body: { holdId, holdToken, paymentReference: 'pay_demo_bypass', razorpayOrderId: 'order_1', razorpayPaymentId: 'pay_demo_bypass', razorpaySignature: 'sig_demo_fake' }
    });
    assert.strictEqual(fakeDemoConfirm.status, 402, 'Demo/forged signature must fail closed 402 when Live mode is active');

    const badSigConfirm = await httpJson(base, '/api/bookings/confirm', {
      method: 'POST',
      headers: { Authorization: `Bearer ${custA.sessionToken}`, 'x-request-token': reqTokA },
      body: { holdId, holdToken, razorpayOrderId: 'order_live_999', razorpayPaymentId: 'pay_live_999', razorpaySignature: 'deadbeef'.repeat(8) }
    });
    assert.strictEqual(badSigConfirm.status, 402, 'Bad Razorpay HMAC signature must fail closed 402');

    // Valid HMAC confirmation + mandatory orderToken + concurrent duplicate confirm guard
    const validOrderId = 'order_live_verified_123';
    const validPaymentId = 'pay_live_verified_123';
    const validRzpSig = crypto
      .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
      .update(`${validOrderId}|${validPaymentId}`)
      .digest('hex');

    const missingOrderTokenConfirm = await httpJson(base, '/api/bookings/confirm', {
      method: 'POST',
      headers: { Authorization: `Bearer ${custA.sessionToken}`, 'x-request-token': reqTokA },
      body: { holdId, holdToken, razorpayOrderId: validOrderId, razorpayPaymentId: validPaymentId, razorpaySignature: validRzpSig, remainingPaymentOption: 'hotel_arrival' }
    });
    assert.strictEqual(missingOrderTokenConfirm.status, 402, 'Missing orderToken must fail closed 402 in live mode');

    const holdRow = app.db.queryOne('SELECT o.total_payable_paise FROM inventory_holds h JOIN hotel_offers o ON h.offer_id = o.id WHERE h.id = ?', [holdId]);
    const { PricingEngine } = require('../src/matching/pricing-engine');
    const expectedAdvance = PricingEngine.calculateTourPricing(holdRow.total_payable_paise).payableNowPaise;
    const validOrderToken = signPayloadToken({
      type: 'rzp_order',
      orderId: validOrderId,
      holdId,
      amountPaise: expectedAdvance,
      exp: Date.now() + 20 * 60 * 1000
    }, getActionSecret());

    const [conf1, conf2] = await Promise.all([
      httpJson(base, '/api/bookings/confirm', {
        method: 'POST',
        headers: { Authorization: `Bearer ${custA.sessionToken}`, 'x-request-token': reqTokA },
        body: { holdId, holdToken, orderToken: validOrderToken, razorpayOrderId: validOrderId, razorpayPaymentId: validPaymentId, razorpaySignature: validRzpSig, remainingPaymentOption: 'hotel_arrival' }
      }),
      httpJson(base, '/api/bookings/confirm', {
        method: 'POST',
        headers: { Authorization: `Bearer ${custA.sessionToken}`, 'x-request-token': reqTokA },
        body: { holdId, holdToken, orderToken: validOrderToken, razorpayOrderId: validOrderId, razorpayPaymentId: validPaymentId, razorpaySignature: validRzpSig, remainingPaymentOption: 'hotel_arrival' }
      })
    ]);
    const confStatuses = [conf1.status, conf2.status].sort();
    assert.deepStrictEqual(confStatuses, [200, 400], `Concurrent duplicate booking confirm must yield [200, 400], got ${JSON.stringify([conf1, conf2])}`);
    const bkgRows = app.db.query('SELECT * FROM bookings WHERE request_id = ?', [reqIdA]);
    assert.strictEqual(bkgRows.length, 1, 'Strictly 1 booking row must exist');

    // Traveler B cannot download Traveler A's receipt
    const crossReceipt = await httpJson(base, `/api/bookings/${bkgRows[0].booking_reference}/receipt`, {
      headers: { Authorization: `Bearer ${custB.sessionToken}` }
    });
    assert.strictEqual(crossReceipt.status, 403);

    // Webhook HMAC verification + idempotency
    const whPayload = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_wh_1', order_id: validOrderId } } } });
    const badWh = await httpJson(base, '/api/webhooks/razorpay', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': 'invalid_sig' },
      body: whPayload
    });
    assert.strictEqual(badWh.status, 401);

    const goodWhSig = crypto.createHmac('sha256', process.env.PAYMENT_WEBHOOK_SECRET).update(whPayload).digest('hex');
    const goodWh1 = await httpJson(base, '/api/webhooks/razorpay', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': goodWhSig },
      body: whPayload
    });
    assert.strictEqual(goodWh1.status, 200);
    const goodWh2 = await httpJson(base, '/api/webhooks/razorpay', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': goodWhSig },
      body: whPayload
    });
    assert.strictEqual(goodWh2.status, 200);
    assert.strictEqual(goodWh2.json.idempotent, true);

    // Restore gateway pause
    await httpJson(base, '/api/payment/toggle-pause', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { pause: true }
    });

    // ------------------------------------------------------------------------
    // 7. Scrypt Password Hashing, Legacy SHA-256 Migration, Reset & Logout-All
    // ------------------------------------------------------------------------
    const legEmail = `legacy_${ts}@example.com`;
    const legSha = crypto.createHash('sha256').update('LegacyPass!2026').digest('hex');
    app.db.execute(
      "INSERT INTO user_profiles (id, email, phone, role, display_name, password_hash, status) VALUES (?, ?, '+919333330003', 'customer', 'Legacy User', ?, 'active')",
      [app.db.uuid(), legEmail, legSha]
    );
    const legLogin1 = await httpJson(base, '/api/auth/login', {
      method: 'POST',
      body: { email: legEmail, password: 'LegacyPass!2026' }
    });
    assert.strictEqual(legLogin1.status, 200, 'Legacy SHA-256 login must work transparently');
    const legDbAfter = app.db.queryOne('SELECT password_hash FROM user_profiles WHERE LOWER(email) = ?', [legEmail]);
    assert.ok(legDbAfter.password_hash.startsWith('scrypt$'), 'Legacy SHA-256 hash must upgrade to scrypt$ on login');

    // Wrong password & unknown account must return identical non-enumerating error
    const badKnown = await httpJson(base, '/api/auth/login', { method: 'POST', body: { email: legEmail, password: 'WrongPassword1!' } });
    const badUnknown = await httpJson(base, '/api/auth/login', { method: 'POST', body: { email: `nobody_${ts}@example.com`, password: 'WrongPassword1!' } });
    assert.strictEqual(badKnown.json.error, badUnknown.json.error, 'Login failures must not enumerate registered emails');

    const forgotUnknown = await httpJson(base, '/api/auth/forgot-password', { method: 'POST', body: { email: `nobody_${ts}@example.com` } });
    assert.strictEqual(forgotUnknown.status, 200);
    assert.ok(forgotUnknown.json.message.includes('If an account is registered'));

    // Log out all devices revokes active session immediately
    const legLogin2 = await httpJson(base, '/api/auth/login', {
      method: 'POST',
      body: { email: legEmail, password: 'LegacyPass!2026' }
    });
    assert.strictEqual(legLogin2.status, 200);
    const tokBefore1 = legLogin1.json.sessionToken;
    const tokBefore2 = legLogin2.json.sessionToken;
    const logoutAllRes = await httpJson(base, '/api/auth/logout-all', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokBefore2}` }
    });
    assert.strictEqual(logoutAllRes.status, 200);
    const checkRev1 = await httpJson(base, '/api/auth/me', { headers: { Authorization: `Bearer ${tokBefore1}` } });
    const checkRev2 = await httpJson(base, '/api/auth/me', { headers: { Authorization: `Bearer ${tokBefore2}` } });
    assert.strictEqual(checkRev1.json.authenticated, false, 'Device 1 token must be revoked after logout-all');
    assert.strictEqual(checkRev2.json.authenticated, false, 'Device 2 token must be revoked after logout-all');

    // ------------------------------------------------------------------------
    // 8. OTP Hashing, Production Secret Hiding, Pre-OTP Signup Safety, Cooldown & Admin MFA
    // ------------------------------------------------------------------------
    const preSignupEmail = `presign_${ts}@example.com`;
    const sendOtpSign = await httpJson(base, '/api/auth/send-otp', {
      method: 'POST',
      body: { mode: 'signup', role: 'customer', email: preSignupEmail, name: 'No Early Row', phone: '+919444440004', password: 'SignupPass!2026' }
    });
    assert.strictEqual(sendOtpSign.status, 200);
    // DB must NOT create active user_profiles BEFORE verifyOtp
    assert.strictEqual(app.db.queryOne('SELECT id FROM user_profiles WHERE LOWER(email) = ?', [preSignupEmail]), undefined, 'sendOtp must not create user_profiles prematurely');
    const otpDbRow = app.db.queryOne('SELECT otp_code FROM auth_otps WHERE LOWER(identifier) = ?', [preSignupEmail]);
    assert.ok(otpDbRow && otpDbRow.otp_code !== sendOtpSign.json.otpCode && otpDbRow.otp_code.startsWith('hmac$') && otpDbRow.otp_code.length === 69, 'OTP must be HMAC-hashed in DB');

    // Rapid resend within 45s rejected
    const resendFast = await httpJson(base, '/api/auth/send-otp', {
      method: 'POST',
      body: { mode: 'signup', role: 'customer', email: preSignupEmail, name: 'No Early Row', phone: '+919444440004', password: 'SignupPass!2026' }
    });
    assert.strictEqual(resendFast.status, 400);
    assert.ok(resendFast.json.error.includes('wait'));

    // Ensure ALLOW_TEST_OTP off suppresses otpCode in HTTP response
    process.env.ALLOW_TEST_OTP = 'false';
    const hiddenOtpRes = await httpJson(base, '/api/auth/send-otp', {
      method: 'POST',
      body: { mode: 'signup', role: 'customer', email: `hide_${ts}@example.com`, name: 'Hidden', phone: '+919555550005', password: 'SignupPass!2026' }
    });
    assert.strictEqual(hiddenOtpRes.status, 200);
    assert.strictEqual(hiddenOtpRes.json.otpCode, undefined, 'otpCode must never be returned when ALLOW_TEST_OTP is false');
    process.env.ALLOW_TEST_OTP = 'true';

    // 5 wrong OTP attempts lock the OTP
    for (let i = 0; i < 5; i++) {
      await httpJson(base, '/api/auth/verify-otp', {
        method: 'POST',
        body: { identifier: preSignupEmail, otpCode: '000000', role: 'customer', challengeToken: sendOtpSign.json.challengeToken }
      });
    }
    const afterLockTry = await httpJson(base, '/api/auth/verify-otp', {
      method: 'POST',
      body: { identifier: preSignupEmail, otpCode: sendOtpSign.json.otpCode, role: 'customer', challengeToken: sendOtpSign.json.challengeToken }
    });
    assert.strictEqual(afterLockTry.status, 400, 'OTP must be deactivated after 5 failed guesses');

    // Admin 2FA MFA flow
    process.env.ADMIN_REQUIRE_MFA = 'true';
    const mfaStart = await httpJson(base, '/api/auth/admin-login', {
      method: 'POST',
      body: { identifier: 'tripmozy@gmail.com', password: process.env.ADMIN_BOOTSTRAP_PASSWORD }
    });
    assert.strictEqual(mfaStart.status, 200);
    assert.strictEqual(mfaStart.json.mfaRequired, true);
    assert.ok(mfaStart.json.mfaToken && mfaStart.json.otpCode);
    assert.strictEqual(mfaStart.json.sessionToken, undefined, 'Session token must NOT be issued before 2FA verification');

    const mfaDone = await httpJson(base, '/api/auth/admin-mfa-verify', {
      method: 'POST',
      body: { mfaToken: mfaStart.json.mfaToken, otpCode: mfaStart.json.otpCode }
    });
    assert.strictEqual(mfaDone.status, 200);
    assert.strictEqual(mfaDone.json.role, 'admin');
    assert.ok(mfaDone.json.sessionToken);
    delete process.env.ADMIN_REQUIRE_MFA;

    // ------------------------------------------------------------------------
    // 9. Persistent SQLite Rate Limiter & AI Suggest Burst Guard
    // ------------------------------------------------------------------------
    const rlA = new RateLimiter();
    rlA.attachDb(app.db);
    assert.strictEqual(rlA.checkLimit('sec_persist_bucket', 2, 60000, 60000).allowed, true);
    assert.strictEqual(rlA.checkLimit('sec_persist_bucket', 2, 60000, 60000).allowed, true);
    const rlBlocked = rlA.checkLimit('sec_persist_bucket', 2, 60000, 60000);
    assert.strictEqual(rlBlocked.allowed, false);

    // Cold instance reads shared DB lockout state
    const rlB = new RateLimiter();
    rlB.attachDb(app.db);
    assert.strictEqual(rlB.checkLimit('sec_persist_bucket', 2, 60000, 60000).allowed, false, 'Fresh RateLimiter instance must inherit DB lockout');
    rlB.reset('sec_persist_bucket');

    // AI Suggest burst -> 429 on 13th attempt
    for (let i = 0; i < 12; i++) {
      await httpJson(base, '/api/ai/suggest', { method: 'POST', body: { destination: 'Goa', nights: 3 } });
    }
    const aiRateLimited = await httpJson(base, '/api/ai/suggest', { method: 'POST', body: { destination: 'Goa', nights: 3 } });
    assert.strictEqual(aiRateLimited.status, 429, 'AI suggest endpoint must enforce 429 rate limit');

    // ------------------------------------------------------------------------
    // 10. Email HTML & Frontend Hardening Audit Checks
    // ------------------------------------------------------------------------
    const xssEmail = authHelper.notifService.generateEmailHtml('hotel_offer_received', {
      propertyName: '<script>alert(1)</script>',
      destination: '<img src=x onerror=alert(2)>',
      guestName: '<b>Bob</b>',
      totalAmountINR: 10000,
      paymentUrl: 'javascript:alert(3)'
    });
    assert.ok(!xssEmail.includes('<script>alert(1)</script>'), 'Email HTML must escape propertyName XSS');
    assert.ok(!xssEmail.includes('<img src=x onerror=alert(2)>'), 'Email HTML must escape destination XSS');
    assert.ok(!xssEmail.includes('javascript:alert(3)'), 'Email HTML must neutralize javascript: URLs');

    for (const relHtml of ['public/admin.html', 'public/partner-dashboard.html', 'public/customer-booking.html', 'public/login.html', 'admin.html', 'partner-dashboard.html', 'customer-booking.html', 'login.html']) {
      const htmlSrc = fs.readFileSync(path.join(repoRoot, relHtml), 'utf8');
      assert.ok(!htmlSrc.includes('X-Admin-Role'), `${relHtml} must not contain X-Admin-Role`);
      assert.ok(!htmlSrc.includes('rzp_live_RYrXNuT77Ns4gT'), `${relHtml} must not hardcode live Razorpay key`);
    }

    console.log('ALL COMPREHENSIVE SECURITY HARDENING TESTS PASSED!');
  } finally {
    srv.close();
    try { fs.unlinkSync(tmpDbPath); } catch (_) {}
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Security test failure:', err);
    process.exit(1);
  });
