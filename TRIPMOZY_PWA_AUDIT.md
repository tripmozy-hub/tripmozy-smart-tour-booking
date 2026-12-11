# TripMozy — PWA Audit

**Audit Date:** 2026-12-11  
**Branch:** `feature/tripmozy-production-hardening`

---

## 1. Baseline PWA Assessment
1. **Manifest (`src/pwa/pwa-assets.js`):** `/manifest.webmanifest` existed with valid icons (`96`, `144`, `192`, `256`, `512`, maskable variants, `apple-touch-icon.png`), `display: standalone`, `theme_color`, `background_color`, and `related_applications`. However, `start_url` was `'/'` without launch-context marker, and `captain-dashboard.html` was not tracked in `computeReleaseVersions()`.
2. **Service Worker Security Defect:** `/sw.js` cached **all** `200 OK` same-origin HTML responses (`req.mode === 'navigate'`) in `CacheStorage` and served cached HTML pages offline — meaning private dashboards (`/partner/dashboard`, `/admin`, `/customer-booking`, `/booking`) could remain cached in browser `CacheStorage` after logout.
3. **Standalone PWA Auth Defects:**
   - Opening the installed PWA started a fresh browser window context where `sessionStorage` was empty, breaking customer session continuity (`index.html`, `smart-tour-booking.html`, `customer-booking.html`) and actively wiping session cookies!
   - `login.html` did not support Cab Captain registration or mobile+password login, breaking Captain & Operator onboarding on the PWA.
4. **Vercel Rewrite Gaps (`vercel.json`):** `/captain`, `/captain/dashboard`, `/captain-login`, `/customer-booking`, `/offline`, `/robots.txt`, and `/sitemap.xml` were missing rewrite rules in `vercel.json`.
