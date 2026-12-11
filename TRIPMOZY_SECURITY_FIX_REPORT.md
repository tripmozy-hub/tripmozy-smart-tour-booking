# TripMozy — Security Fix Report

**Date:** 2026-12-11  
**Branch:** `feature/tripmozy-production-hardening`

---

## 1. Remediations Implemented

### 1.1 Fail-Closed Runtime Configuration (`src/security/config.js`)
- Centralized secret resolution (`getSessionSecret`, `getActionSecret`, `getCronSecret`, `getRazorpayConfig`) with `validateStartupConfig()`.
- Production (`NODE_ENV=production` / `VERCEL_ENV=production`) now rejects missing/short `SESSION_SECRET`, `ACTION_SECRET`, and `CRON_SECRET` without insecure string fallbacks.
- Stripped leaked SMTP app password defaults from `.env.example` and `src/notifications/notification-service.js`, and removed hardcoded `RAZORPAY_LIVE_KEY` fallback from `public/customer-booking.html`.

### 1.2 Password Hashing (`src/security/password.js`, `src/auth/auth-service.js`, `src/db/database.js`)
- Implemented per-user random 16-byte salted `crypto.scryptSync` (`scrypt$N$r$p$salt$derivedKey`, constant-time `crypto.timingSafeEqual`).
- Preserved transparent migration for legacy SHA-256 accounts (`needsRehash` triggers automatic re-hash on successful login without forcing existing users to reset passwords).

### 1.3 Session Security & Revocation (`server.js`, `src/auth/auth-service.js`, `src/db/migrations.js`)
- Set `HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000` (and `; Secure` when `https` or `VERCEL`) on all session cookies (`tm_session_token`, `tm_vendor_session_token`, `tm_captain_session_token`, `tm_admin_session_token`, `tm_active_portal`).
- Added `revoked_tokens` table and `user_profiles.session_version` column:
  - `POST /api/auth/logout` hashes and revokes the active session token in `revoked_tokens`.
  - Password reset (`resetPassword`) increments `session_version`, immediately invalidating prior tokens.
  - Admin suspension of any user, vendor, or cab captain revokes sessions immediately in `validateSession()` via live DB status check.
- Removed `localStorage` session token writes and non-`HttpOnly` `document.cookie` token scripts across `public/login.html`, `public/partner-dashboard.html`, and `public/admin.html`.

### 1.4 Endpoint Authorization & Anti-Bypass (`server.js`, `src/booking/booking-service.js`)
- Eliminated `X-Admin-Role` header and `?admin=1` client bypass on `GET /api/requests/:id`, `POST /api/requests/:id/cancel`, and `public/customer-booking.html`.
- Locked `GET /api/vendor/requests`, `GET /api/vendor/info`, `POST /api/vendor/recipients/:id/accept`, `POST /api/vendor/recipients/:id/reject`, `POST /api/vendor/profile/update`, and `/api/vendor/packages*` to verified `vendor` or `admin` sessions with ownership enforcement via `SecurityContext`.
- Locked `/api/captain/*` to `cab_captain` / `admin`, `/api/customer/*` to `customer` / `admin`, `/api/admin/*` and `/api/payment/toggle-pause` to `admin`, and `GET /api/bookings/:id` + `/api/bookings/:id/receipt(.pdf)` to owner, assigned vendor, admin, or valid HMAC-signed token holders.

### 1.5 CORS, Security Headers & Rate Limiting (`src/security/headers.js`, `src/security/rate-limiter.js`, `vercel.json`)
- Removed `Access-Control-Allow-Origin: *` and `Access-Control-Allow-Origin: null` for disallowed origins (omits `ACAO` header cleanly while preserving `Vary: Origin`).
- Removed `X-Admin-Role` from allowed headers in `headers.js` and `vercel.json`.
- Added distributed Upstash/KV REST pipeline support (`checkLimitDistributed`) alongside in-memory IP/account rate limiting.

### 1.6 Dependency Vulnerability Remediation
- Upgraded `nodemailer` via `npm install nodemailer@latest`; verified `npm audit --json` reports `{ total: 0 }` vulnerabilities across critical/high/moderate/low tiers.
