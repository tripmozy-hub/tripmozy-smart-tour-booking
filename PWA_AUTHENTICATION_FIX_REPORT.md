# TripMozy — Root Cause & Fix Report: Critical PWA Login Bug

**Date:** 2026-12-11  
**Severity:** Release-Blocking (RESOLVED)  
**Branch:** `feature/tripmozy-production-hardening`

---

## 1. Problem Statement
Users registering on the TripMozy website as **Cab Captain** or **Tour Operator** could not log into the installed TripMozy PWA using their registered email or mobile number and password and land in their role-specific dashboard with real authorized backend data.

---

## 2. Root Causes Identified
Inspection of `public/login.html`, `public/index.html`, `public/partner-dashboard.html`, `src/auth/auth-service.js`, `src/db/schema.js`, and `server.js` revealed 6 compounding defects:

1. **Missing Password Input on Website Signup (`public/login.html`):**
   The signup form collected Name, Email, and Mobile Number with **no Password field**, leaving `user_profiles.password_hash = NULL`. Because Sign In defaults to Password authentication, newly registered users could not sign in with a password on the PWA.
2. **OTP Verification Discarded Passwords (`src/auth/auth-service.js`):**
   Even when `password` was supplied in OTP flows, `verifyOtp()` did not store a password hash.
3. **Email-Only Input Rejected Mobile Number Login (`public/login.html` & `AuthService`):**
   `<input type="email" id="signinEmail">` plus client-side `if (!email.includes('@'))` blocked users from typing a mobile number on the Sign In screen. Indian phone normalization also varied across lookup paths.
4. **`cab_captain` Role & Dashboard Did Not Exist (`src/db/schema.js`, `server.js`):**
   Database `CHECK` constraints only allowed `('customer', 'vendor', 'support', 'admin')`; no `cab_captains` table, captain login/role mapping, or `/captain/dashboard` UI existed.
5. **Client `sessionStorage` Wipe & `localStorage` Fragmentation (`public/index.html`, `public/smart-tour-booking.html`, `public/login.html`):**
   - Installed PWA windows start with empty `sessionStorage`. `public/index.html` and `public/smart-tour-booking.html` treated empty `sessionStorage` as unauthenticated and executed `clearStaleGuestCustomerState()`, **deleting `tm_session_token` cookies** instead of querying `GET /api/auth/me`.
   - `public/login.html` wrote non-`HttpOnly` `localStorage`/`document.cookie` tokens while lacking a consistent backend `HttpOnly` cookie portal switcher (`tm_active_portal`).
6. **Hardcoded Vendor Fallback & Missing Auth Headers (`public/partner-dashboard.html`, `server.js`):**
   Unauthenticated `/partner/dashboard` loads fell back to hardcoded Aman/demo vendor IDs, and `acceptRequest()` / `confirmReject()` omitted credentials/auth headers while `/api/vendor/*` lacked strict `vendor` session enforcement.

---

## 3. Fixes Implemented
1. Added salted `scrypt` password fields & `POST /api/auth/register` + updated `sendOtp`/`verifyOtp` in `public/login.html`, `src/auth/auth-service.js`, and `server.js` so all roles register with persistent hashed passwords in one central DB.
2. Added `Cab Captain` (`cab_captain`) role across SQLite migrations (`src/db/migrations.js`), `src/auth/roles.js`, `src/captain/captain-service.js`, `public/login.html`, and `public/captain-dashboard.html`.
3. Changed Sign In to `<input type="text">` accepting Email **OR** Indian Mobile Number (`+91...`, `91...`, 10-digit, spaced/dashed), resolved uniformly by `AuthService.normalizePhoneVariants()` + `findUserByIdentifier()`.
4. Issued `HttpOnly; SameSite=Lax` (`Secure` on HTTPS/Vercel) role-isolated cookies plus `tm_active_portal` in `server.js` `buildSessionCookies()`, enabling `GET /api/auth/me` to restore sessions seamlessly across website tabs and installed PWA restarts without `sessionStorage` token reliance.
5. Separated Website vs PWA views while keeping one shared backend/database: added dedicated `/pwa` (`public/pwa.html`, `manifest.webmanifest` `start_url: '/pwa'`, `tm-pwa-app-mode`), restored yesterday's `main` website UI cleanly (with surgical auth/security/Razorpay fixes only), removed hardcoded vendor fallback in `partner-dashboard.html` and `server.js`, and enforced server-side RBAC across `/api/captain/*`, `/api/vendor/*`, `/api/customer/*`, and `/api/admin/*`.

---

## 4. Verification Results
- `tests/test-auth-pwa-rbac.js` (HTTP + Headless Chrome): Verified Website registration -> Website & `/pwa` Email+Password and Mobile+Password login -> Backend role detection -> `/captain/dashboard`, `/partner/dashboard?pwa=1`, and Customer `/pwa` home -> Authorized data load -> Refresh persistence -> Logout invalidation (`401`) & `/pwa` return for Customer, Cab Captain, and Tour Operator.
- Staging simulation (`NODE_ENV=production` + Headless Chrome on `390x844`): Verified `manifest.webmanifest` `start_url: '/pwa'`, Tour Operator mobile login opening `/partner/dashboard` displaying operator header, and zero private HTML stored in Service Worker cache.
