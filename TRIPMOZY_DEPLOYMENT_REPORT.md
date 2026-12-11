# TripMozy — Staging & Deployment Report

**Date:** 2026-12-11  
**Branch:** `feature/tripmozy-production-hardening`  
**Production Deployment Status:** **NOT DEPLOYED** (requires explicit user approval per instructions)

---

## 1. Hosting & Vercel Configuration Audit (`vercel.json`, `api/index.js`)
- Vercel v2 serverless build routing API requests through `/api/index.js` -> `server.js` `appHandler`.
- Static HTML pages exist both in root (`*.html`) and `public/*.html` because Vercel rewrites resolve root HTML files when no framework `outputDirectory` override is set. **All modified HTML pages and new `captain-dashboard.html` are synchronized identically in both `/` and `/public/`.**
- Added missing rewrites in `vercel.json` for `/captain`, `/captain/dashboard`, `/captain/login`, `/captain-login`, `/customer-booking`, `/offline`, `/robots.txt`, `/sitemap.xml` and removed insecure `X-Admin-Role` header allowance.
- Verified connected Vercel account (`team_SObIwOS3WswM6s7KVymhJ1WB`) currently has **zero** deployed `tripmozy` projects — so no live production deployment was modified.

---

## 2. Staging Environment Verification
Verified locally in strict **`NODE_ENV=production`** mode (`verify_staging.js`) with isolated temporary SQLite DB, staging random secrets (`SESSION_SECRET`, `ACTION_SECRET`, `CRON_SECRET`), `PAYMENT_GATEWAY_PAUSED=true`, `DISABLE_LIVE_NOTIFICATIONS=true`, and headless Chrome:
- Fail-closed startup validation verified (missing `SESSION_SECRET` throws cleanly under `NODE_ENV=production`).
- `/health` (`200`, `healthy`), `/robots.txt` (`200`, disallows `/admin` and `/captain`), `/sitemap.xml` (`200`), `/sw.js` (`200`), `/manifest.webmanifest` (`200`).
- Security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`) & CORS lockdown (omits `Access-Control-Allow-Origin` on untrusted origins).
- Tour Operator mobile number login via headless Chrome (`/login` -> `/partner/dashboard`) hydrated `Staging Himalayan Tours` with **zero** private dashboard/API entries leaked into `CacheStorage`.

---

## 3. Pre-Production External Requirements (Not Provisioned Locally)
Before deploying staging/production to live traffic on Vercel:
1. Provision durable cloud database (**Turso LibSQL** via `TURSO_DATABASE_URL` + `TURSO_AUTH_TOKEN`, or migrate to managed PostgreSQL) so data is not lost on Vercel `/tmp` cold starts.
2. Configure production secrets in Vercel Project Environment Variables (`SESSION_SECRET`, `ACTION_SECRET`, `CRON_SECRET`, `BASE_URL`).
3. Configure live or test payment credentials (`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `PAYMENT_GATEWAY_PAUSED=false`) and register Razorpay webhook URL (`/api/webhooks/razorpay`).
4. Configure production email credentials (`GMAIL_USER` + `GMAIL_APP_PASSWORD` or `RESEND_API_KEY`) and WhatsApp Business API secrets if WhatsApp notifications are enabled.
5. Push branch and create Vercel Preview deployment for remote cloud testing upon user approval.
