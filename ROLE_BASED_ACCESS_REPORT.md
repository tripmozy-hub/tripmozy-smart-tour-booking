# TripMozy — Role-Based Access Control (RBAC) Report

**Date:** 2026-12-11  
**Branch:** `feature/tripmozy-production-hardening`

---

## 1. Authoritative Role Matrix (`src/auth/roles.js`, `server.js`)

| Role Identifier | Dashboard Route | Session Cookie | Allowed API Namespaces | Cross-Role / Cross-Account Restrictions |
|---|---|---|---|---|
| `customer` | `/customer-booking`, `/booking` | `tm_session_token` | `/api/customer/*`, `/api/requests` (own / token), `/api/offers/*/hold`, `/api/bookings/*` (own / token) | Blocked (`403`) from `/api/vendor/*`, `/api/captain/*`, `/api/admin/*`, and other travelers' requests/bookings |
| `cab_captain` | `/captain/dashboard` | `tm_captain_session_token` | `/api/captain/dashboard`, `/api/captain/availability`, `/api/captain/profile/update`, `/api/captain/rides/:id/*` | Blocked (`403`) from `/api/vendor/*`, `/api/customer/*`, `/api/admin/*`, and rides owned by other captains (`409` claim / `403` modify) |
| `vendor` (Tour Operator) | `/partner/dashboard` | `tm_vendor_session_token` | `/api/vendor/requests`, `/api/vendor/info`, `/api/vendor/recipients/:id/accept|reject`, `/api/vendor/profile/update`, `/api/vendor/packages*`, `/api/vendor/list` | Pinned strictly to `session.vendorId` (except designated super-switcher `amanvishwakarma8016@gmail.com`); blocked (`403`) from `/api/captain/*`, `/api/admin/*`, and other operators' packages/requests |
| `admin` | `/admin` | `tm_admin_session_token` + `tm_session_token` | `/api/admin/*`, `/api/notifications`, `/api/payment/toggle-pause`, `/api/cron/release-holds` | Unauthenticated/non-admin callers receive `401` / `403`; spoofed `X-Admin-Role` and `?admin=1` headers rejected |

---

## 2. Backend Enforcement Guarantees
- `verifyRoleAuth(allowedRoles, portalHint)` validates the HMAC signature, checks `revoked_tokens`, checks live `user_profiles.session_version`, and verifies live `status` in `user_profiles`, `vendor_accounts`, and `cab_captains`.
- Role overrides from client payloads or `localStorage` never control server routing or authorization: `AuthService.getRedirectUrlForRole()` and `SecurityContext` derive exclusively from verified database records.
- Verified in `tests/test-auth-pwa-rbac.js`, `tests/test-captain-and-packages.js`, and `tests/test-vendor-picker-isolation.js`.
