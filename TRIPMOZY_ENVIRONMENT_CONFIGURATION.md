# TripMozy — Environment Configuration Guide

**Date:** 2026-12-11  
**Branch:** `feature/tripmozy-production-hardening`

---

## 1. Environment Variable Inventory

All sensitive variables are documented with safe placeholders in `.env.example` and validated at startup by `src/security/config.js`.

| Variable | Required in Production | Scope | Purpose |
|---|---|---|---|
| `NODE_ENV` | Yes (`production`) | Server | Controls fail-closed secret validation and runtime mode |
| `PORT` | Optional (`8080`) | Local / Docker | HTTP listen port |
| `BASE_URL` | Yes | Server | Canonical external origin (`https://tripmozy.com` / staging URL) |
| `SESSION_SECRET` | **Yes (min 16 chars)** | Server | HMAC-SHA256 key signing user/operator/captain/admin sessions |
| `ACTION_SECRET` | **Yes (min 16 chars)** | Server | HMAC-SHA256 key signing request, booking & 1-click WhatsApp action tokens |
| `CRON_SECRET` | **Yes** | Server | Authenticates `POST /api/cron/release-holds` |
| `ADMIN_BOOTSTRAP_PASSWORD` | Optional | Bootstrap | Initial password for seeded admin account if `admin_credentials` is empty |
| `ALLOWED_ORIGINS` | Recommended | Server | Comma-separated extra permitted CORS origins |
| `DATABASE_FILE` | Optional | Local / Test | Custom SQLite database file path (default `tripmozy.db` local, `/tmp/tripmozy.db` serverless) |
| `TURSO_DATABASE_URL` / `TURSO_AUTH_TOKEN` | Recommended (Vercel) | Server | Durable LibSQL remote SQL replication |
| `KV_REST_API_URL` / `KV_REST_API_TOKEN` | Optional | Server | Upstash/Vercel KV oplog replication & distributed rate limiting |
| `PAYMENT_GATEWAY_PAUSED` | Explicit (`true`/`false`) | Server | `true` enables interactive demo sandbox; `false` enforces Razorpay verification |
| `RAZORPAY_KEY_ID` | Required when `PAUSED=false` | Server + UI config | Public Razorpay Key (`rzp_test_...` for staging, `rzp_live_...` for prod) |
| `RAZORPAY_KEY_SECRET` | Required when `PAUSED=false` | **Server Only** | HMAC verification of Checkout payment callbacks |
| `RAZORPAY_WEBHOOK_SECRET` | Required for webhooks | **Server Only** | HMAC-SHA256 verification of `POST /api/webhooks/razorpay` |
| `GMAIL_USER` / `GMAIL_APP_PASSWORD` or `RESEND_API_KEY` | Required for live emails | **Server Only** | Email OTPs, booking bills, notifications |
| `WHATSAPP_TOKEN` / `WHATSAPP_PHONE_NUMBER_ID` / `WHATSAPP_APP_SECRET` | Optional (for live WA) | **Server Only** | Meta Cloud API alerts & webhook HMAC validation |
| `REQUIRE_EMAIL_VERIFICATION` | Optional (`false`/`true`) | Server | Forces email OTP verification on `/api/auth/register` when `'true'` |
| `DISABLE_LIVE_NOTIFICATIONS` | Optional | Dev / Test | Suppresses outbound SMTP/SMS/WhatsApp calls during tests |
| `DISABLE_REMOTE_SYNC` | Optional | Dev / Test | Disables Turso/KV network sync during local/CI tests |

---

## 2. Fail-Closed Production Behavior
- Verified in staging simulation: if `SESSION_SECRET` is omitted under `NODE_ENV=production`, `getSessionSecret()` throws immediately rather than using a hardcoded dev key.
- `.env.example` contains **zero** real passwords, tokens, or API secrets.
