const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

// Require server or spawn
const { spawn } = require('child_process');

async function main() {
  const repoRoot = path.resolve(__dirname, '..');
  const tmpDbPath = path.join(os.tmpdir(), `tripmozy-e2e-test-${Date.now()}.db`);
  fs.copyFileSync(path.join(repoRoot, 'tripmozy.db'), tmpDbPath);

  const serverProcess = spawn('node', ['server.js'], {
    cwd: repoRoot,
    env: {
      ...process.env,
      PORT: '8099',
      PAYMENT_GATEWAY_PAUSED: 'true',
      DISABLE_REMOTE_SYNC: 'true',
      DISABLE_LIVE_NOTIFICATIONS: 'true',
      NODE_ENV: 'test',
      ALLOW_TEST_OTP: 'true',
      DATABASE_FILE: tmpDbPath
    },
    stdio: 'pipe'
  });

  let serverStdout = '';
  serverProcess.stdout.on('data', (d) => {
    serverStdout += d.toString();
  });
  serverProcess.stderr.on('data', (d) => {
    console.error('[Server stderr]', d.toString());
  });

  // Wait 1.5s for server to start
  await new Promise(r => setTimeout(r, 1500));

  function request(path, options = {}, body = null) {
    return new Promise((resolve, reject) => {
      const opt = {
        hostname: '127.0.0.1',
        port: 8099,
        path,
        method: options.method || 'GET',
        headers: options.headers || {}
      };
      const req = http.request(opt, (res) => {
        let data = '';
        res.on('data', c => data += c);
        res.on('end', () => {
          let json = null;
          try { json = JSON.parse(data); } catch (_) {}
          resolve({ status: res.statusCode, headers: res.headers, body: json || data });
        });
      });
      req.on('error', reject);
      if (body) {
        req.write(typeof body === 'string' ? body : JSON.stringify(body));
      }
      req.end();
    });
  }

  try {
    // 1. Submit Request
    const submitRes = await request('/api/requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    }, {
      guestName: 'Rohit Sharma',
      guestEmail: 'rohit.sharma@example.com',
      guestPhone: '+919876543211',
      destination: 'Goa Coastal Tour',
      checkInDate: new Date(Date.now() + 15 * 86400000).toISOString().slice(0, 10),
      checkOutDate: new Date(Date.now() + 19 * 86400000).toISOString().slice(0, 10),
      numRooms: 1,
      numAdults: 2,
      totalBudgetINR: 35000,
      termsAccepted: true
    });
    console.log('HTTP Submit Request:', submitRes.status, submitRes.body.reference);
    assert.strictEqual(submitRes.status, 201);
    const reqRef = submitRes.body.reference;
    const reqToken = submitRes.body.requestToken;

    // 2. Unauthenticated /api/vendor/requests must return 401; authenticated vendor gets incoming requests
    const unauthVenRes = await request('/api/vendor/requests');
    assert.strictEqual(unauthVenRes.status, 401, 'Unauthenticated vendor requests must be rejected with 401');

    const vOtpRes = await request('/api/auth/send-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    }, { mode: 'login', role: 'vendor', identifier: 'amanvishwakarma8016@gmail.com', email: 'amanvishwakarma8016@gmail.com' });
    assert.strictEqual(vOtpRes.status, 200);
    const vVerRes = await request('/api/auth/verify-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    }, { identifier: 'amanvishwakarma8016@gmail.com', otpCode: vOtpRes.body.otpCode, role: 'vendor', challengeToken: vOtpRes.body.challengeToken });
    assert.strictEqual(vVerRes.status, 200);
    const vendorToken = vVerRes.body.sessionToken;
    assert(vendorToken, 'Authenticated vendor token expected');
    const vendorAuthHeaders = { Authorization: `Bearer ${vendorToken}` };

    const venRes = await request('/api/vendor/requests', { headers: vendorAuthHeaders });
    console.log('Vendor requests response count:', venRes.body?.requests?.length);
    const incoming = venRes.body?.requests?.find(r => r.request_reference === reqRef);
    if (!incoming && venRes.body?.requests?.length > 0) {
      console.log('First incoming request ref:', venRes.body.requests[0].request_reference);
    }
    const vendorId = incoming ? incoming.vendor_id : (venRes.body?.requests?.[0]?.vendor_id || 'v-goa-001');
    assert(incoming, 'Request must appear in vendor incoming list');
    console.log('HTTP Vendor Incoming found, recipientId:', incoming.recipient_id);

    // 3. Vendor accepts request
    const acceptRes = await request(`/api/vendor/recipients/${incoming.recipient_id}/accept`, {
      method: 'POST',
      headers: { ...vendorAuthHeaders, 'Content-Type': 'application/json' }
    }, { customTotalPaise: 3500000 });
    assert.strictEqual(acceptRes.status, 200);
    console.log('HTTP Vendor Accepted request');

    // 4. Customer views request & offers
    const custReqRes = await request(`/api/requests/${reqRef}?token=${reqToken}`);
    assert.strictEqual(custReqRes.status, 200);
    assert(custReqRes.body.offers.length > 0, 'Offers must exist');
    const offer = custReqRes.body.offers[0];
    console.log('HTTP Customer view offers found offerId:', offer.id);

    // 5. Customer creates hold
    const holdRes = await request(`/api/offers/${offer.id}/hold`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-request-token': reqToken }
    }, {
      offer: { id: offer.id, totalPayablePaise: offer.total_payable_paise },
      request: { id: custReqRes.body.request.id, reference: reqRef },
      token: reqToken
    });
    assert.strictEqual(holdRes.status, 200);
    const holdId = holdRes.body.holdId;
    const holdToken = holdRes.body.holdToken;
    const holdSnapshot = holdRes.body.holdSnapshot;
    console.log('HTTP Hold created:', holdId);

    // 6. Confirm Booking
    const confirmRes = await request('/api/bookings/confirm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-request-token': reqToken }
    }, {
      holdId,
      holdToken,
      holdSnapshot,
      paymentReference: 'pay_demo_e2e_test',
      remainingPaymentOption: 'hotel_arrival',
      token: reqToken
    });
    console.log('HTTP Booking Confirm status:', confirmRes.status, 'Reference:', confirmRes.body.bookingReference);
    assert.strictEqual(confirmRes.status, 200);
    assert(confirmRes.body.bookingToken, 'bookingToken must be returned in HTTP response');
    const bkgRef = confirmRes.body.bookingReference;
    const bkgToken = confirmRes.body.bookingToken;

    // Verify Set-Cookie header
    const setCookie = confirmRes.headers['set-cookie'] || [];
    const hasBkgTokenCookie = setCookie.some(c => c.includes('tm_latest_booking_token'));
    assert(hasBkgTokenCookie, 'Response must set tm_latest_booking_token cookie');
    console.log('HTTP Set-Cookie header verified!');

    // 7. Look up by Booking Reference
    const bkgLookupRes = await request(`/api/requests/${bkgRef}?token=${bkgToken}`);
    assert.strictEqual(bkgLookupRes.status, 200);
    assert.strictEqual(bkgLookupRes.body.request.status, 'booked');
    assert(bkgLookupRes.body.booking, 'Booking object must be populated');
    assert.strictEqual(bkgLookupRes.body.booking.booking_reference, bkgRef);
    console.log('HTTP Booking Reference Lookup verified! Status:', bkgLookupRes.body.request.status);

    // 8. Vendor Dashboard verifies traveler contact is unmasked
    const venAfterRes = await request(`/api/vendor/requests?vendorId=${vendorId}`, { headers: vendorAuthHeaders });
    assert.strictEqual(venAfterRes.status, 200);
    const bookedRow = venAfterRes.body.requests.find(r => r.request_reference === reqRef);
    assert(bookedRow, 'Booked request must be in vendor list');
    assert.strictEqual(bookedRow.guest_name, 'Rohit Sharma');
    assert.strictEqual(bookedRow.guest_phone, '+919876543211');
    assert.strictEqual(bookedRow.guest_email, 'rohit.sharma@example.com');
    console.log('HTTP Vendor Dashboard Contact unmasked verified! Name:', bookedRow.guest_name, 'Phone:', bookedRow.guest_phone);

    assert.ok(!serverStdout.includes('Sending live email'), 'Test run must suppress live emails');
    assert.ok(!serverStdout.includes('Sending live SMS'), 'Test run must suppress live SMS');
    console.log('ALL HTTP END-TO-END TESTS PASSED SUCCESSFULLY!');
  } finally {
    serverProcess.kill('SIGTERM');
    await new Promise(r => setTimeout(r, 150));
    try { fs.unlinkSync(tmpDbPath); } catch (_) {}
  }
}

main().catch(err => {
  console.error('Test failed:', err);
  process.exit(1);
});
