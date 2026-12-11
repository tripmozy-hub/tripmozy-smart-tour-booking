# TripMozy — Database Audit

**Audit Date:** 2026-12-11  
**Branch:** `feature/tripmozy-production-hardening`

---

## 1. Database Engine & Connection Model
- **Engine:** Built-in Node.js SQLite (`node:sqlite` `DatabaseSync`) wrapped by `TripMozyDatabase` (`src/db/database.js`).
- **PRAGMA settings:** `foreign_keys = ON`, `journal_mode = WAL`, `busy_timeout = 5000`.
- **Serverless Runtime Path (`server.js`):** When `process.env.VERCEL` or Lambda is detected without explicit `DATABASE_FILE`, copies bundled `tripmozy.db` to `/tmp/tripmozy.db`.
- **Optional Multi-Container Replication (`src/db/remote-sync.js`):** `RemoteSyncManager` replicates SQL write statements asynchronously/synchronously when `TURSO_DATABASE_URL` + `TURSO_AUTH_TOKEN` or `KV_REST_API_URL` + `KV_REST_API_TOKEN` are configured.

---

## 2. Committed `tripmozy.db` Inspection Findings
Observed row counts in repository `tripmozy.db` (non-destructively inspected via read-only query; original records preserved):
- `vendor_accounts`: 19 rows
- `properties`: 190 rows (`room_types`: 190, `room_rates`: 190, `room_inventory`: 15,480)
- `user_profiles`: 61 rows (seeded test/operator/customer profiles)
- `admin_credentials`: 2 rows
- `hotel_booking_requests`: 50 rows (`booking_request_recipients`: 604, `hotel_offers`: 27)
- `bookings`: 7 rows (`inventory_holds`: 7, `payments`: 3, `booking_room_nights`: 32, `commission_ledger`: 7)
- `notifications`: 968 rows (`notification_attempts`: 968)
- `audit_logs`: 110 rows (`auth_otps`: 81, `auth_sessions`: 36)
- Newly migrated tables initialized cleanly with 0 rows pending live traffic: `schema_migrations` (5 applied migrations), `cab_captains` (0), `cab_rides` (0), `tour_packages` (0), `revoked_tokens` (0).

---

## 3. Structural & Production Persistence Risks Identified
1. **Committed SQLite File in Git:** `tripmozy.db` contains operator emails/phones, test bookings, and historical credential hashes. While preserved untouched in this hardening branch per instructions, **production data should never live in Git**, and `tripmozy.db` should be replaced by external managed storage before launch.
2. **Ephemeral `/tmp/tripmozy.db` on Vercel:** Local SQLite in serverless `/tmp` does not persist across cold boots or parallel Vercel lambdas unless Turso LibSQL (`TURSO_DATABASE_URL`) is active or the persistence layer is moved to managed PostgreSQL (e.g. Neon/Prisma Postgres).
3. **Baseline Schema Gaps (Remediated):**
   - `user_profiles` previously lacked `cab_captain` role, `pending_verification`/`disabled`/`rejected` statuses, `is_verified`, and `session_version`.
   - `cab_captains`, `cab_rides`, `tour_packages`, `revoked_tokens`, and `schema_migrations` tables did not exist.
   - Missing indexes on phone suffixes, booking/request references, and audit logs.
4. **Seeded Duplicate Phones:** Legacy test rows share dummy phone numbers (`+919876543210`), requiring careful application-level uniqueness checks on new registrations so existing test rows remain non-breaking while new duplicates are blocked.
