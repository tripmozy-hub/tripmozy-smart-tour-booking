# TripMozy — Database Backup and Rollback Procedures

**Date:** 2026-12-11  
**Branch:** `feature/tripmozy-production-hardening`

---

## 1. Local / SQLite Backup Procedure
1. **Atomic Online Backup (Recommended over raw `cp` while running in WAL mode):**
   ```powershell
   node -e "const {DatabaseSync}=require('node:sqlite'); const db=new DatabaseSync('tripmozy.db'); db.exec(\"VACUUM INTO 'backups/tripmozy-' + Date.now() + '.db'\"); db.close();"
   ```
   Or flush WAL cleanly before copying (`PRAGMA wal_checkpoint(TRUNCATE)`).
2. **Pre-Migration Snapshot Rule:** Always create a verified `.db` backup before applying new migrations or bulk updates.

---

## 2. Production Persistence Strategy (Vercel Serverless)
`/tmp/tripmozy.db` is ephemeral per Vercel serverless invocation container. Before production launch:
- **Option A (Native SQLite-Compatible — Minimal Friction):** Provision **Turso (LibSQL)** and set `TURSO_DATABASE_URL` + `TURSO_AUTH_TOKEN` (supported directly by `src/db/remote-sync.js`). Enable Turso automated point-in-time backups.
- **Option B (Recommended Long-Term Managed Relational DB):** Migrate to **Neon / Prisma Managed PostgreSQL**, replacing synchronous `node:sqlite` calls with an async connection pool (`pg` or Prisma ORM 7 driver adapter) with automated branching and PITR snapshots.

---

## 3. Code & Git Rollback Procedure
- **Protected `main` Branch:** Remains untouched at commit `5c44dcb9402f38f97f94952966816075d4fdf696`.
- **Feature Branch Rollback:**
  - Any deployment preview or staging test running `feature/tripmozy-production-hardening` can be rolled back immediately in Vercel Deployments UI (`Promote previous deployment`) or by redeploying `main` (`5c44dcb9402f38f97f94952966816075d4fdf696`).
- **Database Schema Rollback:**
  - `schema_migrations` (`001`–`005`) are additive and backwards-compatible (`user_profiles` preserved, new tables `cab_captains`, `cab_rides`, `tour_packages`, `revoked_tokens` additive). Reverting to `main` code does not break from the new tables remaining present in DB; if full binary rollback of local SQLite is needed, restore the pre-migration `.db` backup snapshot taken in Section 1.
