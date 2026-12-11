process.env.DISABLE_REMOTE_SYNC = 'true';
process.env.DISABLE_LIVE_NOTIFICATIONS = 'true';
process.env.NODE_ENV = 'test';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const assert = require('node:assert');

const repoRoot = path.resolve(__dirname, '..');
const tmpDb = path.join(os.tmpdir(), `tripmozy-pay-conc-${Date.now()}.db`);
fs.copyFileSync(path.join(repoRoot, 'tripmozy.db'), tmpDb);
process.env.DATABASE_FILE = tmpDb;
process.env.PAYMENT_GATEWAY_PAUSED = 'false';
process.env.RAZORPAY_KEY_ID = 'rzp_test_tripmozy_001';
process.env.RAZORPAY_KEY_SECRET = 'test_rzp_secret_for_hmac_verification';
process.env.RAZORPAY_WEBHOOK_SECRET = 'test_rzp_webhook_secret_123';

const app = require('../server');
const { InventoryHoldEngine } = require('../src/booking/inventory-hold-engine');
const { PricingEngine } = require('../src/matching/pricing-engine');

async function runTests() {
  const srv = http.createServer(app);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const { port } = srv.address();
  const base = `http://127.0.0.1:${port}`;
  const ts = Date.now();

  try {
    // 1. Register Vendor + Submit Tour Request + Vendor Accepts
    const venReg = await (await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'vendor', fullName: 'Payment Vendor', businessName: 'Escrow Tours', email: `pay.ven.${ts}@tripmozy-test.com`, phone: `9711${String(ts).slice(-6)}`, password: 'Pass@12345' })
    })).json();
    const venHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${venReg.sessionToken}` };

    const checkIn = new Date(Date.now() + 10 * 86400000).toISOString().split('T')[0];
    const checkOut = new Date(Date.now() + 13 * 86400000).toISOString().split('T')[0];
    const sub = await (await fetch(`${base}/api/requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        guestName: 'Karan Mehta',
        guestEmail: `karan.${ts}@tripmozy-test.com`,
        guestPhone: '+919876511223',
        destination: 'Kashmir Valley',
        checkInDate: checkIn,
        checkOutDate: checkOut,
        numRooms: 1,
        numAdults: 2,
        totalBudgetINR: 40000,
        termsAccepted: true
      })
    })).json();

    const venReqs = await (await fetch(`${base}/api/vendor/requests`, { headers: venHeaders })).json();
    const rec = venReqs.requests.find(r => r.request_id === sub.id);
    assert.ok(rec);
    const accRes = await fetch(`${base}/api/vendor/recipients/${rec.recipient_id}/accept`, {
      method: 'POST',
      headers: venHeaders,
      body: JSON.stringify({ customTotalPaise: 4000000 })
    });
    assert.strictEqual(accRes.status, 200);

    const detail = await (await fetch(`${base}/api/requests/${sub.id}?token=${encodeURIComponent(sub.requestToken)}`)).json();
    const offer = detail.offers[0];

    // 2. Concurrent Hold Protection on Limited Inventory (sellable_quantity = 1, 2 concurrent holds for 1 room)
    app.db.execute(`
      UPDATE room_inventory
      SET sellable_quantity = 1, held_quantity = 0, booked_quantity = 0
      WHERE room_type_id = ? AND stay_date >= ? AND stay_date < ?
    `, [offer.room_type_id, checkIn, checkOut]);

    const holdEngine = new InventoryHoldEngine(app.db);
    const [h1, h2] = await Promise.all([
      Promise.resolve().then(() => holdEngine.createHold({ offerId: offer.id })),
      Promise.resolve().then(() => holdEngine.createHold({ offerId: offer.id }))
    ]);
    const wins = [h1, h2].filter(x => x.success);
    const losses = [h1, h2].filter(x => !x.success);
    assert.strictEqual(wins.length, 1, 'Exactly one concurrent hold should succeed on single unit of inventory');
    assert.strictEqual(losses.length, 1, 'Second concurrent hold must be rejected cleanly without overbooking');

    const activeHoldId = wins[0].holdId;
    const expectedPayablePaise = PricingEngine.calculateTourPricing(offer.total_payable_paise).payableNowPaise;

    // 3. Payment Security: Tampered amount & currency rejection on /api/payment/create-order
    const tamperedOrderRes = await fetch(`${base}/api/payment/create-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ holdId: activeHoldId, amountPaise: 100, currency: 'INR', token: sub.requestToken })
    });
    assert.strictEqual(tamperedOrderRes.status, 400, 'Manipulated ₹1 payment amount must be rejected');

    const badCurrencyRes = await fetch(`${base}/api/payment/create-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ holdId: activeHoldId, currency: 'USD', token: sub.requestToken })
    });
    assert.strictEqual(badCurrencyRes.status, 400, 'Non-INR currency must be rejected');

    // 4. Valid Server-Side Order Creation
    const orderRes = await fetch(`${base}/api/payment/create-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ holdId: activeHoldId, token: sub.requestToken, idempotencyKey: `key_${activeHoldId}` })
    });
    assert.strictEqual(orderRes.status, 200);
    const { order } = await orderRes.json();
    assert.strictEqual(order.amountPaise, expectedPayablePaise);
    assert.strictEqual(order.mode, 'razorpay_test');

    // Confirm without verified Razorpay signature must be rejected (402) when gateway is active
    const unverifiedConfirm = await fetch(`${base}/api/bookings/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ holdId: activeHoldId, paymentReference: 'pay_fake_unverified_123', token: sub.requestToken })
    });
    assert.strictEqual(unverifiedConfirm.status, 402, 'Unverified frontend-claimed payment must be rejected when gateway active');

    // 5. Invalid Razorpay Payment Signature Rejection
    const badVerify = await fetch(`${base}/api/payment/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId: order.providerOrderId, paymentId: 'pay_test_999', signature: '0'.repeat(64) })
    });
    assert.strictEqual(badVerify.status, 400);

    // 6. Valid Razorpay Test Signature Verification + Booking Confirmation
    const rzpPaymentId = `pay_test_valid_${ts}`;
    const validSig = crypto
      .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
      .update(`${order.providerOrderId}|${rzpPaymentId}`)
      .digest('hex');

    const verifyRes = await fetch(`${base}/api/payment/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId: order.providerOrderId, paymentId: rzpPaymentId, signature: validSig })
    });
    assert.strictEqual(verifyRes.status, 200);
    const verified = await verifyRes.json();
    assert.strictEqual(verified.success, true);
    assert.ok(verified.bookingId, 'Payment verification must confirm booking');

    // 7. Webhook Security & Idempotency (Invalid signature, valid capture webhook, duplicate replay, failed webhook reconciliation)
    const whBody = JSON.stringify({
      id: `evt_cap_${ts}`,
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: rzpPaymentId,
            order_id: order.providerOrderId,
            amount: expectedPayablePaise,
            currency: 'INR'
          }
        }
      }
    });

    const badWh = await fetch(`${base}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': 'invalid_sig' },
      body: whBody
    });
    assert.strictEqual(badWh.status, 401);

    const whSig = crypto.createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET).update(whBody).digest('hex');
    const wh1 = await fetch(`${base}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': whSig, 'x-razorpay-event-id': `evt_cap_${ts}` },
      body: whBody
    });
    assert.strictEqual(wh1.status, 200);

    const whDup = await fetch(`${base}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': whSig, 'x-razorpay-event-id': `evt_cap_${ts}` },
      body: whBody
    });
    assert.strictEqual(whDup.status, 200);
    const dupJson = await whDup.json();
    assert.strictEqual(dupJson.idempotent, true, 'Duplicate webhook event must be idempotent');

    // Test failed webhook event on a fresh order
    const sub2 = await (await fetch(`${base}/api/requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        guestName: 'Meera Failtest',
        guestEmail: `meera.${ts}@tripmozy-test.com`,
        guestPhone: '+919876522334',
        destination: 'Goa',
        checkInDate: checkIn,
        checkOutDate: checkOut,
        numRooms: 1,
        numAdults: 2,
        totalBudgetINR: 30000,
        termsAccepted: true
      })
    })).json();
    const venReqs2 = await (await fetch(`${base}/api/vendor/requests`, { headers: venHeaders })).json();
    const rec2 = venReqs2.requests.find(r => r.request_id === sub2.id);
    await fetch(`${base}/api/vendor/recipients/${rec2.recipient_id}/accept`, {
      method: 'POST',
      headers: venHeaders,
      body: JSON.stringify({ customTotalPaise: 3000000 })
    });
    const det2 = await (await fetch(`${base}/api/requests/${sub2.id}?token=${encodeURIComponent(sub2.requestToken)}`)).json();
    const hold2 = await (await fetch(`${base}/api/offers/${det2.offers[0].id}/hold`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: sub2.requestToken })
    })).json();
    const ord2 = (await (await fetch(`${base}/api/payment/create-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ holdId: hold2.holdId, token: sub2.requestToken })
    })).json()).order;

    const failBody = JSON.stringify({
      id: `evt_fail_${ts}`,
      event: 'payment.failed',
      payload: { payment: { entity: { id: `pay_fail_${ts}`, order_id: ord2.providerOrderId, error_description: 'Insufficient funds' } } }
    });
    const failSig = crypto.createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET).update(failBody).digest('hex');
    const failWh = await fetch(`${base}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': failSig, 'x-razorpay-event-id': `evt_fail_${ts}` },
      body: failBody
    });
    assert.strictEqual(failWh.status, 200);
    const txnFailed = app.db.queryOne('SELECT status FROM payments WHERE provider_order_id = ?', [ord2.providerOrderId]);
    assert.strictEqual(txnFailed.status, 'failed');

    console.log('ALL_PAYMENT_AND_CONCURRENCY_TESTS_PASSED');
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
