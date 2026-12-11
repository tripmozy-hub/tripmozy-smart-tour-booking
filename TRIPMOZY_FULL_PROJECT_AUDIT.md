# TripMozy Smart Tour Booking — Full Project Audit

**Audit Date:** 2026-12-11  
**Repository:** `https://github.com/tripmozy-hub/tripmozy-smart-tour-booking`  
**Baseline `main` Commit SHA:** `5c44dcb9402f38f97f94952966816075d4fdf696`  
**Audit Branch:** `feature/tripmozy-production-hardening`

---

## 1. Existing Architecture

TripMozy is a monolithic zero-framework Node.js web application and Progressive Web App (PWA) designed to run both locally via an HTTP server (`server.js`) and on Vercel serverless functions (`api/index.js` + `vercel.json`).

- **Request Entry:**
  - Local: `node server.js` binds `http.createServer(appHandler)` on `PORT` (default `8080`).
  - Vercel: `vercel.json` rewrites `/api/*`, `/action`, `/health`, `/sw.js`, and `/manifest.webmanifest` to `api/index.js`, which delegates to `appHandler`.
- **Service Layer (`src/`):** Domain services (`AuthService`, `RequestService`, `VendorService`, `InventoryHoldEngine`, `BookingService`, `PaymentGatewayAdapter`, `AdminService`, `NotificationService`, `PropertyService`) accept a `TripMozyDatabase` instance.
- **Stateless Serverless Resilience:** Uses HMAC-SHA256 signed tokens (`requestToken`, `offerToken`, `bookingToken`, `actionToken`, `sessionToken`) and an optional HTTP oplog replicator (`RemoteSyncManager` in `src/db/remote-sync.js`) to rehydrate state across ephemeral serverless containers.
- **Frontend (`public/` + duplicate root `*.html`):** Vanilla HTML/CSS/JS pages communicating with `/api/*` via `fetch`.

---

## 2. Technology Stack

| Layer | Actual Implementation |
|---|---|
| Runtime | Node.js (`engines: "22.x"` in `package.json`; tested locally on Node `v24.18.0`) |
| Web Server | Native `node:http` (`server.js`), zero Express/Fastify |
| Database | SQLite via built-in `node:sqlite` (`DatabaseSync`), file `tripmozy.db` |
| Multi-instance DB Sync (Optional) | Custom HTTP oplog (`src/db/remote-sync.js`) for Turso/LibSQL or Upstash Redis/Vercel KV |
| Email Transport | `nodemailer` (`^6.10.0` — only npm dependency) |
| Payments | Custom `PaymentGatewayAdapter` + Razorpay Checkout client modal + demo simulator |
| PWA | Dynamic `/manifest.webmanifest`, `/sw.js` (`src/pwa/pwa-assets.js`), `public/assets/tripmozy-pwa.js` |
| Tests | Node built-in test runner (`node --test`), 12 files under `tests/` and `scratch/` |
| Deployment | Vercel (`vercel.json` v2) |

---

## 3. Database Architecture

- **Engine:** SQLite (`node:sqlite` `DatabaseSync`), initialized from `src/db/schema.js` (`DDL_STATEMENTS`, 28 tables).
- **On-disk DB committed in Git:** `tripmozy.db` contains 19 `vendor_accounts`, 190 `properties`, 61 `user_profiles`, 50 `hotel_booking_requests`, 7 `bookings`, 3 `payments`, 968 `notifications`, 81 `auth_otps`, 36 `auth_sessions`, and 2 `admin_credentials` (mostly test/seeded records mixed with operator records).
- **Vercel Behavior:** `server.js` copies `tripmozy.db` to `/tmp/tripmozy.db`. Without `TURSO_DATABASE_URL` or `KV_REST_API_URL` configured, `/tmp/tripmozy.db` is ephemeral per container and **loses data** across cold starts or concurrent instances.
- **Schema Gaps:**
  - `user_profiles.role` has `CHECK(role IN ('customer', 'vendor', 'support', 'admin'))` — missing `cab_captain`.
  - No `cab_captains` or `cab_rides` tables exist.
  - No `tour_packages` table exists for operator-authored tour packages (currently operators only quote on incoming requests).
  - `user_profiles.phone` has no `UNIQUE` constraint and multiple rows share dummy/test phone numbers (`+919876543210`, `+919876599999`).
  - No formal migration runner or `schema_migrations` tracking table exists.

---

## 4. Authentication Architecture

- **Endpoints:**
  - `POST /api/auth/send-otp`
  - `POST /api/auth/verify-otp`
  - `POST /api/auth/login` / `POST /api/auth/password-login`
  - `POST /api/auth/admin-login`
  - `POST /api/auth/forgot-password` / `POST /api/auth/request-password-reset`
  - `POST /api/auth/reset-password` / `POST /api/auth/confirm-password-reset`
  - `GET /api/auth/me`
  - `POST /api/auth/logout`
- **Tokens & Cookies:**
  - `AuthService.generateSignedToken` signs base64url JSON payloads with HMAC-SHA256 (`SESSION_SECRET`).
  - Portal-scoped cookies: `tm_session_token`, `tm_vendor_session_token`, `tm_admin_session_token`.
- **Password Hashing:** Unsalted SHA-256 (`crypto.createHash('sha256')`) in `AuthService` and `database.js`.

---

## 5. Existing User Roles

| Role | Schema / Code Status | Portal UI |
|---|---|---|
| `customer` | Supported in `user_profiles` & `ROLES.CUSTOMER` | `public/index.html`, `public/smart-tour-booking.html`, `public/customer-booking.html` |
| `vendor` (Tour Operator) | Supported in `user_profiles`, `vendor_accounts`, `ROLES.VENDOR` | `public/partner-dashboard.html` (`/partner/dashboard`) |
| `cab_captain` (Cab Captain) | **Missing** from schema, auth, APIs, and UI | **Missing** |
| `admin` | Supported in `user_profiles`, `admin_credentials`, `ROLES.ADMIN` | `public/admin.html` (`/admin`) |
| `support` | Defined in `ROLES.SUPPORT` & schema CHECK | No dedicated portal UI |

---

## 6. Existing Functional Modules

1. **Auth & Session (`src/auth/`):** OTP + Password login, password reset, RBAC helper (`SecurityContext`).
2. **Tour Commissioning & Dispatch (`src/requests/`, `src/matching/`):** Budget/date validation, property matching, broadcast to all active vendors, signed action/request/offer tokens.
3. **Tour Operator Desk (`src/vendor/`):** Incoming request backfill, quote customization, exclusive claim locking (`accepted_by_other`), decline.
4. **Inventory Hold & Booking (`src/booking/`):** 15-minute atomic holds, booking confirmation, commission ledger, cancellation & refund calculation.
5. **Payments (`src/payments/`):** `PaymentGatewayAdapter` with demo sandbox toggle and Razorpay client integration.
6. **Receipts (`src/receipt/`):** Native vector PDF receipt generator (`GET /api/bookings/:id/receipt.pdf`).
7. **Notifications (`src/notifications/`):** Email (Nodemailer/Gmail), SMS (2Factor/MSG91/Fast2SMS/Twilio), WhatsApp Cloud API, test-mode pause guard.
8. **Admin Console (`src/admin/`):** Operational metrics, live movements oversight, vendor CRUD/status, featured tour cards CRUD.
9. **PWA (`src/pwa/`, `public/assets/tripmozy-pwa.js`):** Web manifest, dynamic release-hashed SW, install/update popups, offline page.

---

## 7. Critical Bugs (Including Root Cause of PWA Login Bug)

| Severity | Issue | Location |
|---|---|---|
| **Critical** | **PWA / Website Login Failure for Tour Operators & Cab Captains (Multi-factor Root Cause):** (1) `public/login.html` signup captures **no password**, leaving `password_hash = NULL`, while Sign In defaults to password mode (`activeLoginMethod = 'password'`). (2) `public/login.html` Sign In uses `<input type="email" id="signinEmail">` and rejects non-email inputs (`!email.includes('@')`), making **mobile number + password** login impossible. (3) `AuthService.verifyOtp` ignores `password` even when supplied during signup. (4) `Cab Captain` role does not exist in DB schema, registration, auth, or dashboard routing. (5) `public/login.html` writes non-HttpOnly `document.cookie` / `localStorage` tokens and stores customer sessions in `sessionStorage` (which is empty in installed PWA standalone launches), while `public/index.html` runs `clearStaleGuestCustomerState()` and wipes cookies when `sessionStorage` is empty. (6) `public/partner-dashboard.html` falls back to a hardcoded default vendor ID when unauthenticated instead of redirecting to login, and omits `Authorization` headers on accept/reject `fetch` calls. (7) `handleAdminEmailDetection` references nonexistent `#adminPasswordGroup` and corrupts `sendBtnText`. | `public/login.html`, `src/auth/auth-service.js`, `public/index.html`, `public/partner-dashboard.html`, `server.js` |
| **Critical** | **Unauthenticated `accept`/`reject`/vendor endpoints & default vendor fallback:** `POST /api/vendor/recipients/:id/accept` and `/reject` pass `actorContext: null` without requiring auth; `GET /api/vendor/requests` and `/info` fall back to a hardcoded vendor ID when unauthenticated. | `server.js` L1569-1775 |
| **Critical** | **Unauthenticated `POST /api/vendor/profile/update` bypass:** Ownership check `if (session && ...)` is skipped when no session is sent, letting anonymous callers overwrite any vendor's profile via `body.vendorId`. | `server.js` L961-990 |
| **Critical** | **Header/Query Admin Spoofing on `GET /api/requests/:id`:** `?admin=1`, `?role=admin`, or `X-Admin-Role: admin` grants unmasked admin dossier access without verifying an admin session. | `server.js` L1205 |
| **Critical** | **Unauthenticated `POST /api/payment/toggle-pause`:** Anyone can toggle the payment gateway between demo and live Razorpay modes. | `server.js` L1186-1201 |
| **High** | **Wrong-booking payment order fallback:** `PaymentGatewayAdapter.createOrder()` falls back to `SELECT id FROM bookings ORDER BY created_at DESC LIMIT 1` if `bookingId` is not found. | `src/payments/payment-gateway-adapter.js` L56-65 |
| **High** | **Client-trusted payment confirmation (`confirmBooking`):** `POST /api/bookings/confirm` accepts a raw `paymentReference` from the browser without server-side Razorpay order creation, amount validation, or HMAC signature verification in live mode. | `server.js` L1273-1294, `public/customer-booking.html` L3470-3585 |
| **High** | **Session revocation & suspension not enforced on HMAC tokens:** `validateSession()` does not check `revoked_tokens` / `auth_sessions` or `user.status === 'suspended'` for signed tokens. | `src/auth/auth-service.js` L995-1048 |
| **High** | **Test suite failures (`5/12` failing under `npm test`):** Hardcoded past date (`2026-12-10`) in `test-booking-rehydration.js`; fixed `1500ms` server startup sleeps in `test-http-end-to-end.js` & `test-receipt-pdf.js`; libuv exit crash in `test-vendor-picker-isolation.js`; test mutations dirtying tracked `tripmozy.db`. | `tests/` |
| **Medium** | **`verifyWhatsAppSignature()` `RangeError`:** `crypto.timingSafeEqual` throws if header signature length differs from SHA-256 hex digest length. | `src/notifications/notification-service.js` L75 |
| **Medium** | **Duplicate root & `public/` HTML files:** All 8 HTML pages are duplicated identically in root and `public/`, creating divergence risk. | Root `*.html`, `public/*.html` |

---

## 8. Security Vulnerabilities

1. **Critical — Live/Hardcoded Credentials in Repo:** `.env.example` and `src/notifications/notification-service.js` contain a real-looking Gmail App Password (`hiul rjbe mftg novo`) and `WHATSAPP_APP_SECRET` (`tripmozy_dev_secret`). `server.js`, `auth-service.js`, `request-service.js`, `booking-service.js`, `vendor-service.js`, and `payment-gateway-adapter.js` contain hardcoded fallback secrets (`sessionSecret`, `ACTION_SECRET`, `CRON_SECRET`, `rzp_live_secret`, `rzp_webhook_secret_live`, default SHA-256 admin hash).
2. **Critical — Missing Authorization on Customer, Vendor & Booking Endpoints:** `GET /api/bookings/:id`, `GET /api/bookings/:id/receipt(.pdf)`, `POST /api/requests/:id/cancel`, `GET /api/requests/:id`, and `GET /health` lack proper authorization/token scoping or expose internal metrics/PII.
3. **High — Weak Password Hashing:** Unsalted SHA-256 (`crypto.createHash('sha256')`) is used instead of salted `scrypt` / `argon2` / `bcrypt`.
4. **High — Unauthenticated `POST /api/vendor/rehydrate-requests` & `POST /api/auth/send-otp` Vendor Creation Before Verification:** `sendOtp` creates active vendor accounts & properties *before* OTP verification completes.
5. **High — Known CVEs in `nodemailer` `6.10.0`:** `npm audit` reports high/moderate vulnerabilities in `nodemailer < 8.0.5`.
6. **High — Account Enumeration & Token/PII in `localStorage`:** `send-otp` and `forgot-password` return explicit `"No account found"` errors; `login.html` writes session tokens to `localStorage` and non-HttpOnly `document.cookie`.
7. **Medium — CORS / Headers & Cookie Flags:** `api/index.js` sets `Access-Control-Allow-Origin: *` before `applySecurityHeaders`, and session cookies omit `Secure` in production and `Max-Age` for customers.
8. **Medium — In-memory Rate Limiter:** `RateLimiter` (`src/security/rate-limiter.js`) resets across serverless instances and lacks distributed backing when KV/Upstash is configured.

---

## 9. Incomplete Functionality

1. **Cab Captain Role & Dashboard:** No `cab_captain` role, registration, APIs, or ride lifecycle dashboard exists.
2. **Tour Operator Package Management:** Operators can quote on incoming requests, but cannot create, edit, publish, or manage structured `tour_packages` (itineraries, pricing, inclusions/exclusions, availability) for customer discovery.
3. **Razorpay Live Order + Signature + Webhook Flow:** `PaymentGatewayAdapter` implements `createOrder`, `verifySignature`, and `processPaymentSuccess`, but `server.js` has no `/api/payment/create-order`, `/api/payment/verify`, or `/api/webhooks/razorpay` endpoints wired to it.
4. **Customer & Admin Dashboard Completeness:** Customers lack profile/settings view and cancellation from dashboard UI; Admin lacks Cab Captain management, Package management, Ride management, Payment records view, and Audit log viewer.

---

## 10. Deployment Risks

- **Ephemeral `/tmp/tripmozy.db` on Vercel:** Without remote persistence (`TURSO_*` / `KV_*` / managed Postgres), data written on Vercel serverless containers is lost on cold starts or split across instances.
- **Unignored `scratch/` and `tripmozy.db`:** `.vercelignore` ignores `tests`, but packages `scratch/` and `tripmozy.db` into deployments.
- **No staging branch / CI check:** Only `main` exists on `origin`; no automated test workflow runs before deployment.

---

## 11. Recommended Fixes & 12. Implementation Priorities

### Priority 1 — Critical Blockers (Immediate)
1. Upgrade `AuthService` to salted `scrypt` (with legacy SHA-256 verification + automatic re-hash upgrade), strict email & Indian phone normalization, unique phone/email conflict checks, `cab_captain` + `vendor` + `customer` + `admin` unified roles, and server-side token revocation / suspension checks.
2. Fix Website + PWA unified authentication in `public/login.html`, `public/index.html`, `public/customer-booking.html`, `public/partner-dashboard.html`, and `server.js` (support password on registration, email **or** mobile + password login, HttpOnly/Secure/SameSite cookies shared across browser and PWA, no `sessionStorage`-only traps, no silent fallback to Aman's vendor ID).
3. Remove hardcoded production credential leaks in `.env.example` / `notification-service.js` and enforce fail-closed secret behavior in production while keeping test-safe dev defaults.
4. Lock down all unauthenticated/bypassable endpoints (`/api/payment/toggle-pause`, `/api/requests/:id`, `/api/vendor/*`, `/api/captain/*`, `/api/bookings/*`, `/api/admin/*`, `/health`).

### Priority 2 — Core Business Functionality
1. Add DB migrations (`src/db/migrations.js`) supporting `cab_captain`, `cab_captains`, `cab_rides`, `tour_packages`, `revoked_tokens`, and missing indexes.
2. Implement real backend-backed **Cab Captain Dashboard** (`public/captain-dashboard.html` + `/api/captain/*` ride lifecycle) and **Tour Operator Package Management** inside `public/partner-dashboard.html` + `/api/vendor/packages*`.
3. Wire full **Razorpay order creation, HMAC signature verification, and idempotent webhook processing** (`/api/payment/create-order`, `/api/payment/verify`, `/api/webhooks/razorpay`) with server-side amount/currency validation and Razorpay test-mode support.
4. Enhance **Customer Dashboard** (profile, bookings, cancellations, notifications) and **Admin Console** (Cab Captains, Rides, Packages, Payments, Audit Logs, User status management).

### Priority 3 — PWA Reliability & Platform Quality
1. Harden Service Worker (`src/pwa/pwa-assets.js`) and `public/assets/tripmozy-pwa.js` to ensure zero caching of private/auth/payment endpoints, cache clearing on logout, and reliable update notifications.
2. Add distributed KV/Upstash rate limiting support (when configured), SEO (`robots.txt`, `sitemap.xml`, `noindex` on private dashboards), and sync/eliminate root vs `public/` HTML drift.
3. Upgrade `nodemailer` to patched version and fix all 12 existing tests + add comprehensive new auth, PWA, RBAC, concurrency, payment, and dashboard tests.
