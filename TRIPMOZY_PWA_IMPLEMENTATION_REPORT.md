# TripMozy — PWA Implementation Report

**Date:** 2026-12-11  
**Branch:** `feature/tripmozy-production-hardening`

---

## 1. Changes Implemented
1. **Manifest & Version Tracking (`src/pwa/pwa-assets.js`, `vercel.json`):**
   - Set `start_url: '/?source=pwa'` and updated manifest description to cover Customers, Tour Operators, and Cab Captains.
   - Added `public/captain-dashboard.html` to `computeReleaseVersions()` so PWA update prompts trigger cleanly whenever Captain Dashboard assets update.
   - Added `/captain/dashboard`, `/captain`, `/captain/login`, `/captain-login`, `/customer-booking`, `/offline`, `/robots.txt`, and `/sitemap.xml` rewrites to `vercel.json`.
2. **Service Worker Security & No-Private-Caching (`src/pwa/pwa-assets.js`):**
   - Defined `PRIVATE_HTML_ROUTES = /^\/(admin|partner|captain|customer-booking|booking|login|logout|reset-password)/i`.
   - Service Worker now fetches private routes strictly network-only (`cache: 'no-store'`), **never** stores private HTML or `/api/*` or `/action` responses in `CacheStorage`, and renders `/offline` (or sanitized `INLINE_OFFLINE_HTML`) if network is unavailable.
3. **Logout Cache Purge (`public/assets/tripmozy-pwa.js` + Dashboards):**
   - Added `window.tmClearPwaAuthState()` in `public/assets/tripmozy-pwa.js` to wipe client storage, send `CLEAR_CACHES` to the active Service Worker, and delete `window.caches` keys on sign-out across Customer, Partner, Captain, and Admin portals.
4. **Unified Standalone Session Restoration (`public/index.html`, `public/login.html`):**
   - When the installed PWA opens (`?source=pwa` or `display-mode: standalone`) with an active server `HttpOnly` session cookie (tracked via `tm_active_portal`), non-customer roles (`cab_captain`, `vendor`, `admin`) automatically route straight to `/captain/dashboard`, `/partner/dashboard`, or `/admin`.
