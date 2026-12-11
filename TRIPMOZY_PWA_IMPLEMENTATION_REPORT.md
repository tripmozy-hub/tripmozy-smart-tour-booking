# TripMozy — PWA Implementation Report

**Date:** 2026-12-11  
**Branch:** `feature/tripmozy-production-hardening`

---

## 1. Changes Implemented
1. **Manifest, Dedicated PWA Entry & Version Tracking (`src/pwa/pwa-assets.js`, `public/pwa.html`, `vercel.json`):**
   - Set `start_url: '/pwa'` (`scope: '/'`, `id: '/'`) so launching the installed PWA opens the dedicated `/pwa` PWA-only app shell without loading the website landing page hero/circuits/footer or website install popup.
   - Added `public/pwa.html` and `public/captain-dashboard.html` to `computeReleaseVersions()` so PWA update prompts trigger cleanly whenever PWA assets update.
   - Added `/pwa`, `/captain/dashboard`, `/captain`, `/captain/login`, `/captain-login`, `/customer-booking`, `/offline`, `/robots.txt`, and `/sitemap.xml` rewrites to `vercel.json` and HTML routes in `server.js`.
2. **Service Worker Security & No-Private-Caching (`src/pwa/pwa-assets.js`):**
   - Defined `PRIVATE_HTML_ROUTES = /^\/(admin|partner|captain|customer-booking|booking|login|logout|reset-password|pwa)/i`.
   - Service Worker fetches private and `/pwa` routes strictly network-only (`cache: 'no-store'`), **never** stores private HTML or `/api/*` or `/action` responses in `CacheStorage`, and renders `/offline` (or sanitized `INLINE_OFFLINE_HTML`) if network is unavailable.
3. **Website-Only vs PWA-Only Mode Isolation & Logout Purge (`public/assets/tripmozy-pwa.js` + Dashboards):**
   - In Website mode (normal browser on `/` etc.), keeps the `main` website layout and "Download TripMozy App" popup intact.
   - In PWA mode (`display-mode: standalone`, `?pwa=1`, or `/pwa`), applies `tm-pwa-app-mode` (hides `.site-footer` and `#tmPwaRoot` install prompt, routes logout cleanly back to `/pwa`).
   - Added `window.tmClearPwaAuthState()` in `public/assets/tripmozy-pwa.js` to wipe client storage, send `CLEAR_CACHES` to the active Service Worker, and delete `window.caches` keys on sign-out across `/pwa`, Customer, Partner, Captain, and Admin portals.
4. **Unified Standalone Session Restoration (`public/pwa.html`, `public/login.html`):**
   - When the installed PWA opens `/pwa` with an active server `HttpOnly` session cookie, Cab Captains (`cab_captain`), Tour Operators (`vendor`), and Admins (`admin`) route directly to `/captain/dashboard?pwa=1`, `/partner/dashboard?pwa=1`, or `/admin?pwa=1`, while signed-in Customers see their dedicated Customer App Workspace inside `/pwa` (or App Login if signed out).
