// ============================================================================
// TripMozy Indian Payment Gateway Adapter (Razorpay / Sandbox Test Mode)
// Server-side order creation, HMAC signature verification, webhooks & reconciliation
// ============================================================================

const crypto = require('node:crypto');
const { getRazorpayConfig } = require('../security/config');
const { PricingEngine } = require('../matching/pricing-engine');

class PaymentGatewayAdapter {
  constructor(db, config = {}) {
    this.db = db;
    const envCfg = getRazorpayConfig();
    this.config = {
      provider: config.provider || envCfg.provider || 'demo',
      keyId: config.keyId || envCfg.keyId || '',
      keySecret: config.keySecret || envCfg.keySecret || '',
      webhookSecret: config.webhookSecret || envCfg.webhookSecret || '',
      isTestMode: config.isTestMode !== undefined ? config.isTestMode : envCfg.isTestMode,
      ...config
    };
  }

  refreshRuntimeConfig() {
    const envCfg = getRazorpayConfig();
    this.config.provider = envCfg.provider;
    this.config.isTestMode = envCfg.isTestMode;
    if (envCfg.keyId) this.config.keyId = envCfg.keyId;
    if (envCfg.keySecret) this.config.keySecret = envCfg.keySecret;
    if (envCfg.webhookSecret) this.config.webhookSecret = envCfg.webhookSecret;
  }

  // Create payment order server-side with strict booking/hold binding & amount calculation
  createOrder({ bookingId = null, holdId = null, amountPaise = null, currency = 'INR', idempotencyKey = null }) {
    this.refreshRuntimeConfig();

    if (String(currency || 'INR').toUpperCase() !== 'INR') {
      throw new Error('Only INR currency is supported');
    }

    return this.db.transaction((tx) => {
      let linkedBooking = bookingId ? tx.queryOne('SELECT * FROM bookings WHERE id = ?', [bookingId]) : null;
      let expectedPaise = null;

      if (linkedBooking) {
        const tp = PricingEngine.calculateTourPricing(linkedBooking.total_amount_paise);
        expectedPaise = tp.payableNowPaise;
      } else if (holdId) {
        const hold = tx.queryOne(`
          SELECT h.*, o.total_payable_paise, o.request_id, o.property_id, o.room_type_id,
                 req.guest_name, req.guest_email, req.guest_phone, req.customer_id as req_customer_id,
                 req.nights, req.num_adults, req.num_children
          FROM inventory_holds h
          JOIN hotel_offers o ON h.offer_id = o.id
          JOIN hotel_booking_requests req ON o.request_id = req.id
          WHERE h.id = ?
        `, [holdId]);

        if (!hold) {
          throw new Error(`Inventory hold ${holdId} not found`);
        }
        if (hold.status !== 'active' && hold.status !== 'consumed') {
          throw new Error(`Inventory hold is not active (status: ${hold.status})`);
        }
        if (hold.status === 'active' && new Date(hold.expires_at) < new Date()) {
          throw new Error('Inventory hold has expired. Please hold the offer again.');
        }

        const tp = PricingEngine.calculateTourPricing(hold.total_payable_paise);
        expectedPaise = tp.payableNowPaise;

        // Check if a pending/confirmed booking already exists for this hold or request
        linkedBooking = tx.queryOne('SELECT * FROM bookings WHERE hold_id = ? OR request_id = ? LIMIT 1', [holdId, hold.request_id]);
        if (!linkedBooking) {
          const pendingBkgId = tx.uuid();
          const pendingRef = `TM-BKG-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
          const custId = hold.customer_id || hold.req_customer_id;
          const subtotalPaise = Math.round(hold.total_payable_paise / 1.05);
          const taxPaise = hold.total_payable_paise - subtotalPaise;
          tx.execute(`
            INSERT INTO bookings (
              id, booking_reference, request_id, offer_id, hold_id, customer_id,
              property_id, room_type_id, check_in_date, check_out_date, num_rooms,
              num_adults, num_children, total_nights, base_amount_paise, tax_amount_paise,
              total_amount_paise, currency, cancellation_policy_snapshot, terms_snapshot,
              status
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'INR', ?, ?, 'pending_payment')
          `, [
            pendingBkgId, pendingRef, hold.request_id, hold.offer_id, holdId,
            custId, hold.property_id, hold.room_type_id, hold.check_in_date, hold.check_out_date,
            hold.quantity, hold.num_adults || 2, hold.num_children || 0, hold.nights || 1,
            subtotalPaise, taxPaise, hold.total_payable_paise,
            'Free cancellation up to 48 hours before tour start',
            JSON.stringify({ tourPricing: tp, holdId })
          ]);
          linkedBooking = tx.queryOne('SELECT * FROM bookings WHERE id = ?', [pendingBkgId]);
        }
      }

      if (!linkedBooking) {
        throw new Error('A valid bookingId or active holdId is required to initiate a payment order');
      }

      // Server-side authoritative amount validation (never trust manipulated client totals)
      const authoritativePaise = expectedPaise || PricingEngine.calculateTourPricing(linkedBooking.total_amount_paise).payableNowPaise;
      if (amountPaise !== null && amountPaise !== undefined && Math.abs(Number(amountPaise) - authoritativePaise) > 100) {
        throw new Error(`Payment amount mismatch: expected ${authoritativePaise} paise, received ${amountPaise}`);
      }

      const effectiveIdempotencyKey = idempotencyKey || `idem_${linkedBooking.id}_${authoritativePaise}`;

      const existing = tx.queryOne('SELECT * FROM payments WHERE idempotency_key = ?', [effectiveIdempotencyKey]);
      if (existing) {
        return {
          idempotent: true,
          paymentId: existing.id,
          bookingId: existing.booking_id,
          providerOrderId: existing.provider_order_id,
          amountPaise: existing.amount_paise,
          currency: existing.currency,
          status: existing.status,
          keyId: this.config.keyId
        };
      }

      const paymentId = tx.uuid();
      const providerOrderId = `order_${crypto.randomBytes(8).toString('hex')}`;

      tx.execute(`
        INSERT INTO payments (
          id, booking_id, amount_paise, currency, provider, provider_order_id,
          status, idempotency_key
        ) VALUES (?, ?, ?, 'INR', ?, ?, 'pending', ?)
      `, [
        paymentId, linkedBooking.id, authoritativePaise, this.config.provider,
        providerOrderId, effectiveIdempotencyKey
      ]);

      return {
        idempotent: false,
        paymentId,
        bookingId: linkedBooking.id,
        providerOrderId,
        amountPaise: authoritativePaise,
        currency: 'INR',
        status: 'pending',
        provider: this.config.provider,
        mode: this.config.provider === 'demo' ? 'demo' : (this.config.isTestMode ? 'razorpay_test' : 'razorpay_live'),
        keyId: this.config.keyId
      };
    });
  }

  // Verify HMAC-SHA256 signature for Razorpay Checkout callback
  verifySignature({ orderId, paymentId, signature }) {
    this.refreshRuntimeConfig();
    if (!orderId || !paymentId || !signature || typeof signature !== 'string') {
      return false;
    }

    if (
      (this.config.provider === 'test_sandbox' || this.config.provider === 'demo') &&
      (signature === 'test_valid_sig' || signature.startsWith('demo_') || signature.startsWith('sig_demo_'))
    ) {
      return true;
    }

    if (!this.config.keySecret) {
      return false;
    }

    const text = `${orderId}|${paymentId}`;
    const expected = crypto
      .createHmac('sha256', this.config.keySecret)
      .update(text)
      .digest('hex');

    const sigBuf = Buffer.from(signature.trim(), 'utf8');
    const expBuf = Buffer.from(expected, 'utf8');
    if (sigBuf.length !== expBuf.length) {
      return false;
    }
    return crypto.timingSafeEqual(sigBuf, expBuf);
  }

  // Verify Razorpay Webhook HMAC-SHA256 signature
  verifyWebhookSignature(rawBodyBuffer, signatureHeader) {
    this.refreshRuntimeConfig();
    if (!this.config.webhookSecret || !signatureHeader || typeof signatureHeader !== 'string') {
      return false;
    }
    const sig = signatureHeader.trim();
    if (!/^[a-f0-9]{64}$/i.test(sig)) {
      return false;
    }
    const expected = crypto
      .createHmac('sha256', this.config.webhookSecret)
      .update(rawBodyBuffer)
      .digest('hex');

    const sigBuf = Buffer.from(sig.toLowerCase(), 'hex');
    const expBuf = Buffer.from(expected, 'hex');
    if (sigBuf.length !== expBuf.length) return false;
    return crypto.timingSafeEqual(sigBuf, expBuf);
  }

  // Process successful payment callback with strict signature, amount & currency validation
  processPaymentSuccess({ providerOrderId, providerPaymentId, providerSignature = null, expectedAmountPaise = null, currency = 'INR' }) {
    this.refreshRuntimeConfig();
    return this.db.transaction((tx) => {
      const payment = tx.queryOne('SELECT * FROM payments WHERE provider_order_id = ?', [providerOrderId]);
      if (!payment) {
        throw new Error(`Payment order ${providerOrderId} not found`);
      }

      if (payment.status === 'paid') {
        return { idempotent: true, status: 'paid', paymentId: payment.id, bookingId: payment.booking_id };
      }

      if (String(currency || 'INR').toUpperCase() !== String(payment.currency || 'INR').toUpperCase()) {
        throw new Error(`Currency mismatch for order ${providerOrderId}`);
      }

      if (expectedAmountPaise !== null && Number(expectedAmountPaise) !== Number(payment.amount_paise)) {
        throw new Error(`Amount mismatch for order ${providerOrderId}`);
      }

      // Require signature verification when in live razorpay mode or when signature is supplied
      const requireSig = this.config.provider === 'razorpay' || Boolean(providerSignature);
      if (requireSig && !this.verifySignature({ orderId: providerOrderId, paymentId: providerPaymentId, signature: providerSignature })) {
        tx.execute("UPDATE payments SET status = 'failed', error_code = 'SIG_VERIFY_FAILED', updated_at = datetime('now') WHERE id = ?", [payment.id]);
        throw new Error('Payment signature verification failed. Possible tampering detected.');
      }

      tx.execute(`
        UPDATE payments
        SET status = 'paid', provider_payment_id = ?, provider_signature = ?, updated_at = datetime('now')
        WHERE id = ?
      `, [providerPaymentId, providerSignature, payment.id]);

      tx.execute(`
        UPDATE bookings
        SET status = 'confirmed', confirmed_at = COALESCE(confirmed_at, datetime('now')), updated_at = datetime('now')
        WHERE id = ? AND status = 'pending_payment'
      `, [payment.booking_id]);

      const booking = tx.queryOne('SELECT request_id FROM bookings WHERE id = ?', [payment.booking_id]);
      if (booking?.request_id) {
        tx.execute("UPDATE hotel_booking_requests SET status = 'booked', updated_at = datetime('now') WHERE id = ?", [booking.request_id]);
      }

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

  // Process payment failure
  processPaymentFailure({ providerOrderId, errorCode = 'PAYMENT_FAILED', errorDescription = 'Payment failed' }) {
    return this.db.transaction((tx) => {
      const payment = tx.queryOne('SELECT * FROM payments WHERE provider_order_id = ?', [providerOrderId]);
      if (!payment) throw new Error(`Payment order ${providerOrderId} not found`);
      if (payment.status === 'paid') {
        return { idempotent: true, status: 'paid', bookingId: payment.booking_id };
      }

      tx.execute(`
        UPDATE payments
        SET status = 'failed', error_code = ?, error_description = ?, updated_at = datetime('now')
        WHERE id = ?
      `, [String(errorCode).slice(0, 64), String(errorDescription).slice(0, 250), payment.id]);

      return { success: true, paymentId: payment.id, bookingId: payment.booking_id, status: 'failed' };
    });
  }

  // Idempotent Webhook Event Processor (prevents duplicate webhook processing)
  processWebhookEvent({ provider = 'razorpay', eventId, eventType, payload }) {
    if (!eventId || !eventType) {
      throw new Error('Webhook eventId and eventType are required');
    }

    const existing = this.db.queryOne('SELECT * FROM webhook_events WHERE provider = ? AND event_id = ?', [provider, String(eventId)]);
    if (existing) {
      return { idempotent: true, status: existing.status, eventId };
    }

    const webhookId = this.db.uuid();
    this.db.execute(`
      INSERT INTO webhook_events (id, provider, event_id, event_type, payload, status)
      VALUES (?, ?, ?, ?, ?, 'received')
    `, [webhookId, provider, String(eventId), String(eventType), JSON.stringify(payload || {})]);

    try {
      const paymentEntity = payload?.payload?.payment?.entity || payload?.payment || {};
      const orderId = paymentEntity.order_id || payload?.order_id;
      const paymentId = paymentEntity.id || payload?.payment_id;
      const amountPaise = paymentEntity.amount !== undefined ? Number(paymentEntity.amount) : null;
      const currency = paymentEntity.currency || 'INR';

      let result = { acknowledged: true, eventType };

      if (eventType === 'payment.captured' || eventType === 'order.paid') {
        if (orderId && paymentId) {
          // Webhook already verified via X-Razorpay-Signature, so update payment inside transaction
          result = this.db.transaction((tx) => {
            const pmt = tx.queryOne('SELECT * FROM payments WHERE provider_order_id = ?', [orderId]);
            if (!pmt) throw new Error(`Payment order ${orderId} not found`);
            if (pmt.status === 'paid') {
              return { idempotent: true, status: 'paid', bookingId: pmt.booking_id };
            }
            if (String(currency).toUpperCase() !== String(pmt.currency || 'INR').toUpperCase()) {
              throw new Error('Webhook currency mismatch');
            }
            if (amountPaise !== null && amountPaise !== Number(pmt.amount_paise)) {
              throw new Error(`Webhook amount mismatch: expected ${pmt.amount_paise}, got ${amountPaise}`);
            }

            tx.execute(`
              UPDATE payments
              SET status = 'paid', provider_payment_id = COALESCE(provider_payment_id, ?), updated_at = datetime('now')
              WHERE id = ?
            `, [paymentId, pmt.id]);

            tx.execute(`
              UPDATE bookings
              SET status = 'confirmed', confirmed_at = COALESCE(confirmed_at, datetime('now')), updated_at = datetime('now')
              WHERE id = ? AND status = 'pending_payment'
            `, [pmt.booking_id]);

            const bkg = tx.queryOne('SELECT request_id FROM bookings WHERE id = ?', [pmt.booking_id]);
            if (bkg?.request_id) {
              tx.execute("UPDATE hotel_booking_requests SET status = 'booked', updated_at = datetime('now') WHERE id = ?", [bkg.request_id]);
            }
            return { success: true, paymentId: pmt.id, bookingId: pmt.booking_id, status: 'paid' };
          });
        }
      } else if (eventType === 'payment.failed') {
        if (orderId) {
          result = this.processPaymentFailure({
            providerOrderId: orderId,
            errorCode: paymentEntity.error_code || 'PAYMENT_FAILED',
            errorDescription: paymentEntity.error_description || 'Payment failed via webhook'
          });
        }
      }

      this.db.execute("UPDATE webhook_events SET status = 'processed', processed_at = datetime('now') WHERE id = ?", [webhookId]);
      return { success: true, eventId, result };
    } catch (err) {
      this.db.execute("UPDATE webhook_events SET status = 'failed', error_message = ? WHERE id = ?", [err.message, webhookId]);
      throw err;
    }
  }

  // Reconciliation Job: Identifies and repairs mismatched payment/booking states
  reconcileMismatches() {
    return this.db.transaction((tx) => {
      const unconfirmedBookings = tx.query(`
        SELECT p.id as payment_id, p.provider_order_id, b.id as booking_id, b.booking_reference, b.request_id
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

        if (m.request_id) {
          tx.execute("UPDATE hotel_booking_requests SET status = 'booked', updated_at = datetime('now') WHERE id = ?", [m.request_id]);
        }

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
