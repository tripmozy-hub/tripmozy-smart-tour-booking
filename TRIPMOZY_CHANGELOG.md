# TripMozy — Changelog (`feature/tripmozy-production-hardening`)

**Date:** 2026-12-11  
**Baseline:** `main` (`5c44dcb9402f38f97f94952966816075d4fdf696`)

---

## Added
- `src/security/config.js`: Central fail-closed production environment & secret resolver.
- `src/security/password.js`: Per-user salted `crypto.scryptSync` hashing with legacy SHA-256 verification & rehash signal.
- `src/db/migrations.js`: Idempotent 5-step schema migration runner (`cab_captains`, `cab_rides`, `tour_packages`, `revoked_tokens`, `schema_migrations`, indexes, expanded roles/statuses).
- `src/captain/captain-service.js`: Full Cab Captain profile, availability, earnings, open pool masking, concurrent-safe ride accept/reject, and strict state-machine ride lifecycle.
- `src/vendor/package-service.js`: Tour Operator tour packages CRUD and published package catalog queries.
- `public/pwa.html` & `pwa.html`: Dedicated PWA-only launch shell (`/pwa`) sharing central auth/database across Customer, Cab Captain, Tour Operator, and Admin roles with zero website marketing clutter.
- `public/captain-dashboard.html` & `captain-dashboard.html`: Responsive Cab Captain Desk UI wired to `/api/captain/*` and `/api/auth/me?portal=cab_captain`.
- `tests/test-auth-pwa-rbac.js`, `tests/test-captain-and-packages.js`, `tests/test-payment-and-concurrency.js`: End-to-end auth, PWA Chrome login/logout, RBAC, Cab Captain ride lifecycle, Tour Package CRUD, concurrent inventory hold, and Razorpay HMAC verification tests.
- Technical Audit, Implementation, Security, Database, Payment, PWA, RBAC, Dashboard, Testing, Deployment, and Production Readiness reports (20 markdown documents).

## Modified
- `src/auth/auth-service.js` & `src/auth/roles.js`: Added `cab_captain` role, unified email + Indian phone lookup/normalization, `registerAccount()`, salted `scrypt` + rehash, status checks (`suspended`, `disabled`, `pending_verification`, `rejected`), live `revoked_tokens` & `session_version` checks, password reset session invalidation.
- `server.js`: Secured `/api/vendor/*`, `/api/captain/*`, `/api/customer/*`, `/api/admin/*`, `/api/requests/:id`, `/api/bookings/:id*`, `/api/payment/*`, `/api/webhooks/razorpay`, `/api/cron/release-holds`; removed spoofable `X-Admin-Role`/`?admin=1` bypasses; issued `HttpOnly; SameSite=Lax` (`Secure` on HTTPS/Vercel) cookies + `tm_active_portal`; fixed `vendor_accounts` query bug & `payments` query; added `/captain/dashboard`, `/robots.txt`, `/sitemap.xml`, `cronTimer.unref()`.
- `src/payments/payment-gateway-adapter.js`: Fixed booking fallback bug, removed secret fallbacks, added strict amount/currency checks, HMAC signature & webhook verification, `webhook_events` idempotency, failure & capture reconciliation.
- `src/admin/admin-service.js`: Added oversight methods for users, captains, rides, packages, payments, and audit logs with immediate token revocation on suspension.
- `src/booking/booking-service.js` & `src/requests/request-service.js`: Switched to `getActionSecret()`; enforced `actorContext` in `cancelBooking`.
- `src/notifications/notification-service.js`: Stripped hardcoded Gmail password and WhatsApp secret fallbacks; fixed constant-time webhook signature verification.
- `src/security/headers.js`, `src/security/rate-limiter.js`, `api/index.js`, `vercel.json`: Removed wildcard/`null` CORS leaks and `X-Admin-Role`; added distributed Upstash rate limit helper and missing `/captain/*`, `/customer-booking`, `/offline`, `/robots.txt`, `/sitemap.xml` rewrites.
- `src/pwa/pwa-assets.js` & `public/assets/tripmozy-pwa.js`: Excluded private HTML routes (including `/pwa`) and APIs from Service Worker caching; added `tmClearPwaAuthState()` cache purge on logout; updated manifest `start_url: '/pwa'`; enforced Website-only vs `tm-pwa-app-mode` isolation (`display-mode: standalone` / `?pwa=1` / `/pwa`).
- `public/login.html`, `public/customer-login.html`, `public/vendor-login.html`, `public/index.html`, `public/smart-tour-booking.html`, `public/customer-booking.html`, `public/partner-dashboard.html`, `public/admin.html` (and root mirrors): Preserved yesterday's exact `main` UI and features (`?guide=1` tour guide, `01 — Commission a Journey` homepage order, Download/Update App popup, partner 3-line corner menu + Aman-only fleet switcher, 3-tab dark luxury admin console) while applying surgical fixes for Cab Captain signup + password signup + Email/Mobile Sign-In, `HttpOnly` cookie session validation, Razorpay server-side order & signature verification, and removal of client-only admin/vendor fallbacks.
- `public/assets/tripmozy-tour-guide.js`: Added viewport vertical clamp on mobile tour-guide tooltip.
- `.env.example`, `package.json`, `package-lock.json`: Scrubbed leaked password placeholder and upgraded `nodemailer` to latest (`0` audit vulns).
- `tests/test-booking-rehydration.js`, `tests/test-http-end-to-end.js`, `tests/test-pwa-popup.js`, `tests/test-receipt-pdf.js`, `tests/test-smart-tour-guide.js`, `tests/test-vendor-picker-isolation.js`: Updated for dynamic future dates, vendor/token authentication, reliable startup polling, and clean teardown.
