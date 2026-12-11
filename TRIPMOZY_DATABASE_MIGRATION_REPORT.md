# TripMozy — Database Migration Report

**Date:** 2026-12-11  
**Migration Runner:** `src/db/migrations.js` (`runMigrations`) invoked automatically inside `TripMozyDatabase.initSchema()` (`src/db/database.js`).

---

## 1. Idempotent Migrations Implemented

| Version | Migration ID | Changes Applied |
|---|---|---|
| `1` | `001_expand_user_profiles_roles_and_session_version` | Safely recreates/expands `user_profiles` CHECK constraints to allow `role IN ('customer', 'vendor', 'cab_captain', 'support', 'admin')` and `status IN ('active', 'pending_verification', 'pending_approval', 'rejected', 'disabled', 'suspended', 'deleted')`; adds `city`, `is_verified`, `verified_at`, `session_version`. Preserves 100% of existing rows. |
| `2` | `002_expand_auth_sessions_and_revoked_tokens` | Creates `revoked_tokens (token_hash TEXT PRIMARY KEY, expires_at TEXT, reason TEXT, created_at TEXT)` for instant logout/suspension revocation and ensures `auth_sessions` columns/indexes exist. |
| `3` | `003_create_cab_captains_and_rides` | Creates `cab_captains` (1:1 linked via `user_id` to `user_profiles`, tracking `vehicle_type`, `vehicle_model`, `vehicle_number`, `license_number`, `verification_status`, `availability_status`, `status`) and `cab_rides` (`ride_reference`, `pickup_location`, `drop_location`, `fare_paise`, `commission_paise`, `captain_payout_paise`, timestamps, lifecycle status CHECK constraints). |
| `4` | `004_create_tour_packages_and_otp_metadata` | Creates `tour_packages` (`vendor_id`, `title`, `destination`, `duration_nights`, `duration_days`, `price_per_person_paise`, `total_price_paise`, `available_slots`, `itinerary_json`, `inclusions_json`, `exclusions_json`, `status`) and adds `metadata_json` to `auth_otps`. |
| `5` | `005_add_performance_and_security_indexes` | Adds targeted indexes on `user_profiles(LOWER(email))`, `user_profiles(phone)`, `cab_captains(user_id)`, `cab_rides(captain_id, status)`, `tour_packages(vendor_id, status)`, `bookings(request_id)`, `payments(provider_order_id)`, and `revoked_tokens(expires_at)`. |

---

## 2. Data Preservation Verification
- Existing `tripmozy.db` records (`19 vendor_accounts`, `61 user_profiles`, `7 bookings`, `50 requests`, `190 properties`) were preserved with zero row loss.
- Migrations run inside explicit transactions and record completion in `schema_migrations`, making repeated execution safely idempotent (`0` duplicate runs).
- Parallel `src/db/schema.js` `DDL_STATEMENTS` was also updated so fresh `:memory:` or clean test DBs receive identical table definitions.
