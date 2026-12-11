# TripMozy — Security Audit

**Audit Date:** 2026-12-11  
**Branch:** `feature/tripmozy-production-hardening`  
**Baseline `main` SHA:** `5c44dcb9402f38f97f94952966816075d4fdf696`

---

## 1. Summary of Vulnerabilities Discovered (Baseline)

| Severity | Finding | Location (Baseline) | Status |
|---|---|---|---|
| **Critical** | Unauthenticated Tour Operator APIs (`/api/vendor/requests`, `/api/vendor/info`, `/api/vendor/recipients/:id/accept`, `/api/vendor/recipients/:id/reject`) with silent fallback to vendor `30913fc5-...` / `aman` | `server.js`, `public/partner-dashboard.html` | **Fixed** |
| **Critical** | `GET /api/requests/:id` and `POST /api/requests/:id/cancel` unauthenticated and trivially bypassed via spoofed `X-Admin-Role: admin` header or `?admin=1` query parameter | `server.js`, `public/customer-booking.html` | **Fixed** |
| **Critical** | `GET /api/bookings/:id` and `GET /api/bookings/:id/receipt(.pdf)` exposed full booking/guest records without session or signed token verification | `server.js` | **Fixed** |
| **Critical** | Plaintext credential / secret fallbacks in code (`'tripmozy-super-secret-dev-key'`, `'tripmozy-action-secret-v1'`, `'hiul rjbe mftg novo'`, `'tripmozy_cron_secret'`, `.env.example` SMTP password) | `src/auth/auth-service.js`, `src/notifications/notification-service.js`, `server.js`, `.env.example` | **Fixed** |
| **Critical** | Unsalted single-pass SHA-256 password hashing with deterministic saltless comparison | `src/auth/auth-service.js`, `src/db/database.js` | **Fixed** (`scrypt` salted + legacy SHA-256 transparent upgrade) |
| **Critical** | Payment webhook & Razorpay checkout bypasses: frontend fell back to `pay_demo_${Date.now()}` if Razorpay script failed; `paymentAdapter` fallback matched `SELECT id FROM bookings ORDER BY created_at DESC LIMIT 1`; hardcoded `RAZORPAY_LIVE_KEY` in `public/customer-booking.html`; `/api/payment/toggle-pause` lacked server admin check | `src/payments/payment-gateway-adapter.js`, `server.js`, `public/customer-booking.html` | **Fixed** |
| **High** | Service worker cached private authenticated HTML routes (`/partner/dashboard`, `/admin`, `/customer-booking`) and served stale cache offline | `src/pwa/pwa-assets.js` | **Fixed** |
| **High** | CORS reflected `Access-Control-Allow-Origin: *` fallback and allowed `X-Admin-Role` header in `vercel.json` & `headers.js` | `src/security/headers.js`, `api/index.js`, `vercel.json` | **Fixed** |
| **High** | Client-side `localStorage` and non-`HttpOnly` `document.cookie` session storage + `clearStaleGuestCustomerState()` wiping `tm_session_token` | `public/login.html`, `public/index.html`, `public/smart-tour-booking.html`, `public/admin.html` | **Fixed** |
| **High** | Timing-unsafe webhook signature comparison in `NotificationService.verifyWhatsAppSignature` without byte-length/hex check | `src/notifications/notification-service.js` | **Fixed** |
| **High** | Missing `nodemailer` dependency security update (`nodemailer@6.10.0` advisory) | `package.json`, `package-lock.json` | **Fixed** (upgraded `nodemailer@latest`, 0 vulnerabilities in `npm audit`) |
| **Medium** | Missing `session_version` / `revoked_tokens` table — logged-out, suspended, or password-reset HMAC tokens remained valid until expiry | `src/auth/auth-service.js`, `src/db/migrations.js` | **Fixed** |
| **Medium** | Committed `tripmozy.db` containing seeded/test contact & admin records | `tripmozy.db` | **Documented / Preserved per freeze rules; external Turso/PostgreSQL required for production** |
