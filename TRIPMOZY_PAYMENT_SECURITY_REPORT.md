# TripMozy — Payment & Razorpay Security Report

**Date:** 2026-12-11  
**Branch:** `feature/tripmozy-production-hardening`

---

## 1. Audit of Baseline Payment Flow
- `public/customer-booking.html` defaulted `RAZORPAY_LIVE_KEY` to a hardcoded key string, opened Razorpay directly on the client **without** calling `POST /api/payment/create-order`, and fell back to `pay_demo_${Date.now()}` if `window.Razorpay` failed to load.
- `server.js` `POST /api/bookings/confirm` trusted client-submitted `paymentReference` strings even when live/test Razorpay mode was enabled.
- `src/payments/payment-gateway-adapter.js` previously had an insecure fallback `SELECT id FROM bookings ORDER BY created_at DESC LIMIT 1` inside webhook processing and queried mismatched column expectations on webhooks.
- `POST /api/payment/toggle-pause` lacked server-side admin verification.

---

## 2. Hardening Implemented
1. **Server-Side Order Binding (`PaymentGatewayAdapter.createOrder` + `POST /api/payment/create-order`):**
   - Validates hold/booking existence and calculates the authoritative 30% advance + 5% GST amount server-side via `PricingEngine.calculateTourPricing`.
   - Rejects any client-tampered `amountPaise` (`> 100` paise tolerance) and rejects non-INR currencies with HTTP `400`.
   - Enforces `idempotency_key` deduplication in `payments`.
2. **Authoritative Signature Verification (`POST /api/payment/verify` & `POST /api/bookings/confirm`):**
   - Verifies `HMAC-SHA256(orderId + "|" + paymentId, RAZORPAY_KEY_SECRET)` using `crypto.timingSafeEqual`.
   - When `PAYMENT_GATEWAY_PAUSED === 'false'`, `POST /api/bookings/confirm` **refuses** (HTTP `402`) unless a verified `paid` record exists in `payments` or valid `razorpayOrderId`, `razorpayPaymentId`, `razorpaySignature` proof is supplied and verified atomically.
   - Removed frontend `RAZORPAY_LIVE_KEY` hardcode and removed the insecure demo fallback inside active Razorpay checkout mode in `public/customer-booking.html`.
3. **Hardened Webhook Receiver (`POST /api/webhooks/razorpay`):**
   - Enforces max payload size (`1 MB`) and reads raw body buffer for constant-time HMAC-SHA256 validation against `RAZORPAY_WEBHOOK_SECRET` (`401` on invalid signature).
   - Stores processed webhook event IDs in `webhook_events` to guarantee idempotency (`duplicate: true` / `idempotent: true` on replays).
   - Handles `payment.captured`, `order.paid`, and `payment.failed` inside SQLite transactions.
4. **Admin-Only Mode Switching:** `POST /api/payment/toggle-pause` now requires a verified `admin` session.

---

## 3. Verification Status (Test Mode Only)
Executed in `tests/test-payment-and-concurrency.js` (`PAYMENT_GATEWAY_PAUSED=false`, `RAZORPAY_KEY_ID=rzp_test_tripmozy_001`):
- Verified amount manipulation rejection (`₹1` order rejected `400`) & currency tampering rejection (`USD` rejected `400`).
- Verified invalid signature rejection (`400`) and unverified booking confirmation rejection (`402`).
- Verified valid Razorpay test HMAC signature acceptance & booking confirmation (`200`), webhook signature verification (`401` on bad, `200` on valid), duplicate webhook replay idempotency, and `payment.failed` reconciliation.
- **Note:** Real live-mode financial transactions and refunds were NOT executed (as required by policy). Live Razorpay UI checkout against live credentials requires production keys & approval.
