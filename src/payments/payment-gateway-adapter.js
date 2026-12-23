// ============================================================================
// TripMozy Indian Payment Gateway Adapter (Razorpay / Cashfree / Test Mode)
// Server-side order creation, HMAC signature verification & reconciliation
// ============================================================================

const crypto = require('node:crypto');
const { getPaymentKeyId, getPaymentKeySecret, getPaymentWebhookSecret, safeTimingEqualStr } = require('../security/secrets');

class PaymentGatewayAdapter {
  constructor(db, config = {}) {
    this.db = db;
    const isPaused = process.env.PAYMENT_GATEWAY_PAUSED !== 'false';
    this.config = {
      provider: config.provider || (isPaused ? 'demo' : 'razorpay'),
      keyId: getPaymentKeyId(config.keyId),
      keySecret: getPaymentKeySecret(config.keySecret),
      webhookSecret: getPaymentWebhookSecret(config.webhookSecret),
      isProduction: config.isProduction !== undefined ? Boolean(config.isProduction) : (!isPaused && process.env.NODE_ENV === 'production'),
      ...config
    };
  }

  // Create payment order server-side
  createOrder({ bookingId = null, holdId = null, amountPaise, currency = 'INR', idempotencyKey = null }) {
    return this.db.transaction((tx) => {
      let linkedBookingId = bookingId;

      if (bookingId) {
        const booking = tx.queryOne('SELECT id FROM bookings WHERE id = ?', [bookingId]);
        if (!booking) {
          // If bookingId does not exist yet, allow session or check if holdId exists
          linkedBookingId = null;
        }
      }

      const effectiveIdempotencyKey = idempotencyKey || `idem_${bookingId || holdId || tx.uuid()}_${amountPaise}`;

      // Idempotency check: if order exists for this idempotency key
      const existing = tx.queryOne('SELECT * FROM payments WHERE idempotency_key = ?', [effectiveIdempotencyKey]);
      if (existing) {
        return {
          idempotent: true,
          paymentId: existing.id,
          providerOrderId: existing.provider_order_id,
          amountPaise: existing.amount_paise,
          currency: existing.currency,
          status: existing.status
        };
      }

      const paymentId = tx.uuid();
      const providerOrderId = `order_${crypto.randomBytes(8).toString('hex')}`;

      if (!linkedBookingId) {
        if (bookingId && tx.queryOne('SELECT id FROM bookings WHERE id = ?', [bookingId])) {
          linkedBookingId = bookingId;
        }
      }

      if (!linkedBookingId) {
        throw new Error('A valid confirmed or pending booking reference is required to initiate payment order');
      }

      tx.execute(`
        INSERT INTO payments (
          id, booking_id, amount_paise, currency, provider, provider_order_id,
          status, idempotency_key
        ) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)
      `, [
        paymentId, linkedBookingId, amountPaise, currency, this.config.provider,
        providerOrderId, effectiveIdempotencyKey
      ]);

      return {
        idempotent: false,
        paymentId,
        providerOrderId,
        amountPaise,
        currency,
        status: 'pending',
        keyId: this.config.keyId
      };
    });
  }

  // Verify HMAC-SHA256 signature for Razorpay/Cashfree
  verifySignature({ orderId, paymentId, signature }) {
    const isPaused = process.env.PAYMENT_GATEWAY_PAUSED !== 'false';
    const isSandbox = isPaused && (this.config.provider === 'test_sandbox' || this.config.provider === 'demo');
    if (isSandbox && (signature === 'test_valid_sig' || (typeof signature === 'string' && (signature.startsWith('demo_') || signature.startsWith('sig_demo_'))))) {
      return true;
    }
    if (!orderId || !paymentId || !signature || typeof signature !== 'string') return false;
    const keySecret = getPaymentKeySecret(this.config.keySecret);
    if (!keySecret) return false;

    const text = `${orderId}|${paymentId}`;
    const expected = crypto
      .createHmac('sha256', keySecret)
      .update(text)
      .digest('hex');

    return safeTimingEqualStr(signature, expected);
  }

  // Verify Razorpay Webhook HMAC-SHA256 signature on raw body string
  verifyWebhookSignature(rawBody, signatureHeader) {
    if (!rawBody || !signatureHeader || typeof signatureHeader !== 'string') return false;
    const webhookSecret = getPaymentWebhookSecret(this.config.webhookSecret);
    if (!webhookSecret) return false;
    const expected = crypto
      .createHmac('sha256', webhookSecret)
      .update(rawBody)
      .digest('hex');
    return safeTimingEqualStr(signatureHeader, expected);
  }

  // Create real server-side order via Razorpay Orders API when live gateway is active
  async createRazorpayLiveOrder({ holdId, amountPaise, currency = 'INR', notes = {} }) {
    const keyId = getPaymentKeyId(this.config.keyId);
    const keySecret = getPaymentKeySecret(this.config.keySecret);
    if (!keyId || !keySecret) {
      throw new Error('Live payment gateway credentials (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET) are not configured on server.');
    }
    const cleanAmount = Math.round(Number(amountPaise) || 0);
    if (!Number.isFinite(cleanAmount) || cleanAmount < 100) {
      throw new Error('Invalid payment order amount.');
    }

    const authHeader = 'Basic ' + Buffer.from(`${keyId}:${keySecret}`).toString('base64');
    const receipt = `tm_hld_${String(holdId || '').replace(/[^a-zA-Z0-9]/g, '').slice(0, 28)}`;
    const res = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': authHeader
      },
      body: JSON.stringify({
        amount: cleanAmount,
        currency,
        receipt,
        notes: {
          holdId: String(holdId || ''),
          ...notes
        }
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.id) {
      throw new Error((data && data.error && data.error.description) || 'Unable to create Razorpay order.');
    }
    return {
      orderId: data.id,
      amountPaise: data.amount || cleanAmount,
      currency: data.currency || currency,
      keyId
    };
  }

  // Issue real server-side refund via Razorpay Refunds API (or demo sandbox if demo payment)
  async createRazorpayLiveRefund({ providerPaymentId, amountPaise, notes = {} }) {
    const cleanPayId = String(providerPaymentId || '').trim();
    const cleanAmount = Math.round(Number(amountPaise) || 0);
    if (!Number.isFinite(cleanAmount) || cleanAmount < 100) {
      throw new Error('Refund amount must be at least ₹1 (100 paise).');
    }

    const isPaused = process.env.PAYMENT_GATEWAY_PAUSED !== 'false';
    const isDemoPay = !cleanPayId || cleanPayId.startsWith('pay_demo_') || cleanPayId.startsWith('pay_rzp_live_') || cleanPayId === 'escrow_settled';
    if (isPaused || isDemoPay) {
      return {
        refundId: `rfnd_demo_${Date.now()}`,
        amountPaise: cleanAmount,
        currency: 'INR',
        status: 'processed',
        mode: 'sandbox'
      };
    }

    const keyId = getPaymentKeyId(this.config.keyId);
    const keySecret = getPaymentKeySecret(this.config.keySecret);
    if (!keyId || !keySecret) {
      throw new Error('Live payment gateway credentials (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET) are not configured on server.');
    }

    const authHeader = 'Basic ' + Buffer.from(`${keyId}:${keySecret}`).toString('base64');
    const res = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(cleanPayId)}/refund`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': authHeader
      },
      body: JSON.stringify({
        amount: cleanAmount,
        speed: 'normal',
        notes
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.id) {
      throw new Error((data && data.error && data.error.description) || 'Unable to process Razorpay refund.');
    }
    return {
      refundId: data.id,
      amountPaise: data.amount || cleanAmount,
      currency: data.currency || 'INR',
      status: data.status || 'processed',
      mode: 'live'
    };
  }

  // Process successful payment webhook or callback (fail-closed signature verification)
  processPaymentSuccess({ providerOrderId, providerPaymentId, providerSignature = null }) {
    return this.db.transaction((tx) => {
      const payment = tx.queryOne('SELECT * FROM payments WHERE provider_order_id = ?', [providerOrderId]);
      if (!payment) {
        throw new Error(`Payment order ${providerOrderId} not found`);
      }

      // Idempotency: if already paid
      if (payment.status === 'paid') {
        return { idempotent: true, status: 'paid', bookingId: payment.booking_id };
      }

      if (!providerSignature || !this.verifySignature({ orderId: providerOrderId, paymentId: providerPaymentId, signature: providerSignature })) {
        tx.execute("UPDATE payments SET status = 'failed', error_code = 'SIG_VERIFY_FAILED', updated_at = datetime('now') WHERE id = ?", [payment.id]);
        throw new Error('Payment signature verification failed. Missing or invalid gateway signature.');
      }

      // Update payment record to 'paid'
      tx.execute(`
        UPDATE payments
        SET status = 'paid', provider_payment_id = ?, provider_signature = ?, updated_at = datetime('now')
        WHERE id = ?
      `, [providerPaymentId, providerSignature, payment.id]);

      // Confirm booking if not already confirmed
      tx.execute(`
        UPDATE bookings
        SET status = 'confirmed', confirmed_at = datetime('now'), updated_at = datetime('now')
        WHERE id = ? AND status = 'pending_payment'
      `, [payment.booking_id]);

      tx.logAudit({
        actorRole: 'payment_gateway',
        action: 'payment.success',
        entityType: 'payment',
        entityId: payment.id,
        afterState: { providerOrderId, providerPaymentId, amountPaise: payment.amount_paise }
      });

      return { success: true, paymentId: payment.id, bookingId: payment.booking_id, status: 'paid' };
    });
  }

  // Reconciliation Job: Identifies and repairs mismatched payment/booking states
  reconcileMismatches() {
    return this.db.transaction((tx) => {
      // Find payments that are 'paid' but whose booking is still 'pending_payment'
      const unconfirmedBookings = tx.query(`
        SELECT p.id as payment_id, p.provider_order_id, b.id as booking_id, b.booking_reference
        FROM payments p
        JOIN bookings b ON p.booking_id = b.id
        WHERE p.status = 'paid' AND b.status = 'pending_payment'
      `);

      let repaired = 0;
      for (const m of unconfirmedBookings) {
        tx.execute(`
          UPDATE bookings
          SET status = 'confirmed', confirmed_at = datetime('now'), updated_at = datetime('now')
          WHERE id = ?
        `, [m.booking_id]);

        tx.logAudit({
          actorRole: 'reconciliation_cron',
          action: 'reconciliation.booking_repaired',
          entityType: 'booking',
          entityId: m.booking_id,
          afterState: { reason: 'Payment was paid but booking was pending_payment' }
        });

        repaired++;
      }

      return { checkedCount: unconfirmedBookings.length, repairedCount: repaired };
    });
  }
}

module.exports = { PaymentGatewayAdapter };
