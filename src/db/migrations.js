// ============================================================================
// TripMozy Database Schema Migrations (Idempotent & Foreign-Key Safe)
// ============================================================================

const MIGRATIONS = [
  {
    version: 1,
    name: 'expand_user_profiles_roles_and_session_version',
    up: (rawDb) => {
      const row = rawDb.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='user_profiles'").get();
      if (!row) return;
      const ddl = row.sql || '';
      const hasCaptain = ddl.includes("'cab_captain'");
      const hasSessionVer = ddl.includes('session_version');
      const hasPendingApproval = ddl.includes("'pending_approval'");

      if (hasCaptain && hasSessionVer && hasPendingApproval) return;

      rawDb.exec('PRAGMA foreign_keys = OFF;');
      try {
        rawDb.exec('BEGIN IMMEDIATE TRANSACTION;');
        rawDb.exec(`
          CREATE TABLE user_profiles_new (
            id TEXT PRIMARY KEY,
            auth_user_id TEXT UNIQUE,
            email TEXT NOT NULL UNIQUE,
            phone TEXT,
            role TEXT NOT NULL DEFAULT 'customer' CHECK(role IN ('customer', 'vendor', 'cab_captain', 'support', 'admin')),
            display_name TEXT NOT NULL,
            password_hash TEXT,
            status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'suspended', 'disabled', 'pending_verification', 'pending_approval', 'rejected')),
            is_phone_verified INTEGER NOT NULL DEFAULT 0,
            is_email_verified INTEGER NOT NULL DEFAULT 0,
            session_version INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now'))
          );
        `);

        const colNames = rawDb.prepare('PRAGMA table_info(user_profiles)').all().map(c => c.name);
        const pwExpr = colNames.includes('password_hash') ? 'password_hash' : 'NULL';
        const svExpr = colNames.includes('session_version') ? 'COALESCE(session_version, 1)' : '1';

        rawDb.exec(`
          INSERT INTO user_profiles_new (
            id, auth_user_id, email, phone, role, display_name, password_hash,
            status, is_phone_verified, is_email_verified, session_version, created_at, updated_at
          )
          SELECT
            id, auth_user_id, email, phone, role, display_name, ${pwExpr},
            status, is_phone_verified, is_email_verified, ${svExpr}, created_at, updated_at
          FROM user_profiles;
        `);

        rawDb.exec('DROP TABLE user_profiles;');
        rawDb.exec('ALTER TABLE user_profiles_new RENAME TO user_profiles;');
        rawDb.exec('COMMIT;');
      } catch (err) {
        try { rawDb.exec('ROLLBACK;'); } catch (_) {}
        throw err;
      } finally {
        rawDb.exec('PRAGMA foreign_keys = ON;');
      }
    }
  },
  {
    version: 2,
    name: 'expand_auth_sessions_and_add_revoked_tokens',
    up: (rawDb) => {
      const row = rawDb.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='auth_sessions'").get();
      if (row && !String(row.sql || '').includes("'cab_captain'")) {
        rawDb.exec('PRAGMA foreign_keys = OFF;');
        try {
          rawDb.exec('BEGIN IMMEDIATE TRANSACTION;');
          rawDb.exec(`
            CREATE TABLE auth_sessions_new (
              id TEXT PRIMARY KEY,
              user_id TEXT NOT NULL REFERENCES user_profiles(id) ON DELETE CASCADE,
              role TEXT NOT NULL CHECK(role IN ('customer', 'vendor', 'cab_captain', 'support', 'admin')),
              token_hash TEXT NOT NULL UNIQUE,
              expires_at TEXT NOT NULL,
              revoked_at TEXT,
              created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );
          `);
          const cols = rawDb.prepare('PRAGMA table_info(auth_sessions)').all().map(c => c.name);
          const revExpr = cols.includes('revoked_at') ? 'revoked_at' : 'NULL';
          rawDb.exec(`
            INSERT INTO auth_sessions_new (id, user_id, role, token_hash, expires_at, revoked_at, created_at)
            SELECT id, user_id, role, token_hash, expires_at, ${revExpr}, created_at FROM auth_sessions;
          `);
          rawDb.exec('DROP TABLE auth_sessions;');
          rawDb.exec('ALTER TABLE auth_sessions_new RENAME TO auth_sessions;');
          rawDb.exec('COMMIT;');
        } catch (err) {
          try { rawDb.exec('ROLLBACK;'); } catch (_) {}
          throw err;
        } finally {
          rawDb.exec('PRAGMA foreign_keys = ON;');
        }
      }

      rawDb.exec(`
        CREATE TABLE IF NOT EXISTS revoked_tokens (
          token_hash TEXT PRIMARY KEY,
          expires_at TEXT NOT NULL,
          revoked_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
      `);
    }
  },
  {
    version: 3,
    name: 'create_cab_captains_and_cab_rides_tables',
    up: (rawDb) => {
      rawDb.exec(`
        CREATE TABLE IF NOT EXISTS cab_captains (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL UNIQUE REFERENCES user_profiles(id) ON DELETE CASCADE,
          full_name TEXT NOT NULL,
          phone TEXT NOT NULL,
          email TEXT NOT NULL,
          city TEXT NOT NULL DEFAULT 'India',
          vehicle_type TEXT NOT NULL DEFAULT 'Sedan',
          vehicle_model TEXT DEFAULT 'Dzire / Etios',
          vehicle_number TEXT DEFAULT '',
          license_number TEXT DEFAULT '',
          verification_status TEXT NOT NULL DEFAULT 'verified' CHECK(verification_status IN ('pending', 'verified', 'rejected', 'suspended')),
          availability_status TEXT NOT NULL DEFAULT 'online' CHECK(availability_status IN ('online', 'offline', 'on_trip')),
          status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'suspended', 'disabled')),
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS cab_rides (
          id TEXT PRIMARY KEY,
          ride_reference TEXT NOT NULL UNIQUE,
          booking_id TEXT REFERENCES bookings(id) ON DELETE SET NULL,
          customer_id TEXT REFERENCES user_profiles(id) ON DELETE SET NULL,
          captain_id TEXT REFERENCES cab_captains(id) ON DELETE SET NULL,
          pickup_location TEXT NOT NULL,
          drop_location TEXT NOT NULL,
          pickup_datetime TEXT NOT NULL,
          vehicle_type TEXT NOT NULL DEFAULT 'Sedan',
          fare_paise INTEGER NOT NULL CHECK(fare_paise > 0),
          commission_paise INTEGER NOT NULL DEFAULT 0,
          captain_payout_paise INTEGER NOT NULL DEFAULT 0,
          payment_status TEXT NOT NULL DEFAULT 'pending' CHECK(payment_status IN ('pending', 'paid', 'refunded')),
          status TEXT NOT NULL DEFAULT 'requested' CHECK(status IN ('requested', 'assigned', 'accepted', 'in_progress', 'completed', 'cancelled')),
          passenger_name TEXT,
          passenger_phone TEXT,
          notes TEXT,
          accepted_at TEXT,
          started_at TEXT,
          completed_at TEXT,
          cancelled_at TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
      `);
    }
  },
  {
    version: 4,
    name: 'create_tour_packages_and_auth_otps_metadata',
    up: (rawDb) => {
      rawDb.exec(`
        CREATE TABLE IF NOT EXISTS tour_packages (
          id TEXT PRIMARY KEY,
          vendor_id TEXT NOT NULL REFERENCES vendor_accounts(id) ON DELETE CASCADE,
          title TEXT NOT NULL,
          destination TEXT NOT NULL,
          duration_nights INTEGER NOT NULL DEFAULT 3 CHECK(duration_nights >= 1),
          duration_days INTEGER NOT NULL DEFAULT 4 CHECK(duration_days >= 1),
          price_per_person_paise INTEGER NOT NULL CHECK(price_per_person_paise > 0),
          total_price_paise INTEGER NOT NULL CHECK(total_price_paise > 0),
          available_slots INTEGER NOT NULL DEFAULT 10 CHECK(available_slots >= 0),
          itinerary_json TEXT DEFAULT '[]',
          inclusions_json TEXT DEFAULT '[]',
          exclusions_json TEXT DEFAULT '[]',
          overview TEXT DEFAULT '',
          status TEXT NOT NULL DEFAULT 'published' CHECK(status IN ('draft', 'published', 'archived')),
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
      `);

      const otpCols = rawDb.prepare('PRAGMA table_info(auth_otps)').all().map(c => c.name);
      if (!otpCols.includes('metadata_json')) {
        try {
          rawDb.exec('ALTER TABLE auth_otps ADD COLUMN metadata_json TEXT;');
        } catch (_) {}
      }
    }
  },
  {
    version: 5,
    name: 'create_performance_and_integrity_indexes',
    up: (rawDb) => {
      rawDb.exec(`
        CREATE INDEX IF NOT EXISTS idx_user_profiles_email_lower ON user_profiles(LOWER(email));
        CREATE INDEX IF NOT EXISTS idx_user_profiles_phone ON user_profiles(phone);
        CREATE INDEX IF NOT EXISTS idx_vendor_accounts_user_id ON vendor_accounts(user_id);
        CREATE INDEX IF NOT EXISTS idx_vendor_accounts_email_lower ON vendor_accounts(LOWER(contact_email));
        CREATE INDEX IF NOT EXISTS idx_cab_captains_user_id ON cab_captains(user_id);
        CREATE INDEX IF NOT EXISTS idx_cab_rides_captain_id ON cab_rides(captain_id);
        CREATE INDEX IF NOT EXISTS idx_cab_rides_customer_id ON cab_rides(customer_id);
        CREATE INDEX IF NOT EXISTS idx_cab_rides_status ON cab_rides(status);
        CREATE INDEX IF NOT EXISTS idx_tour_packages_vendor_id ON tour_packages(vendor_id);
        CREATE INDEX IF NOT EXISTS idx_tour_packages_status ON tour_packages(status);
        CREATE INDEX IF NOT EXISTS idx_requests_customer_id ON hotel_booking_requests(customer_id);
        CREATE INDEX IF NOT EXISTS idx_bookings_customer_id ON bookings(customer_id);
        CREATE INDEX IF NOT EXISTS idx_bookings_request_id ON bookings(request_id);
        CREATE INDEX IF NOT EXISTS idx_auth_otps_identifier ON auth_otps(identifier);
        CREATE INDEX IF NOT EXISTS idx_auth_sessions_user_id ON auth_sessions(user_id);
      `);
    }
  }
];

function runMigrations(rawDb) {
  rawDb.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  const appliedRows = rawDb.prepare('SELECT version FROM schema_migrations').all();
  const applied = new Set(appliedRows.map(r => r.version));

  for (const m of MIGRATIONS) {
    if (!applied.has(m.version)) {
      m.up(rawDb);
      rawDb.prepare('INSERT INTO schema_migrations (version, name) VALUES (?, ?)').run(m.version, m.name);
    }
  }
}

module.exports = { MIGRATIONS, runMigrations };
