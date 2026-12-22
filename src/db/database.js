// ============================================================================
// TripMozy Database Client (Transactional & Audit-Aware)
// ============================================================================

let DatabaseSync = null;
try {
  DatabaseSync = require('node:sqlite').DatabaseSync;
} catch (e) {
  // node:sqlite not available in this environment
}

const crypto = require('node:crypto');
const path = require('node:path');
const { DDL_STATEMENTS } = require('./schema');
const { getAdminBootstrapPassword, getAdminBootstrapPasswordHash, hashPasswordScrypt } = require('../security/secrets');
const { CANONICAL_TOUR_PACKAGES, PACKAGE_COVER_MAP } = require('../tours/tour-catalog-data');

class TripMozyDatabase {
  constructor(dbPath = ':memory:') {
    this._inTransaction = false;
    this._suppressTracking = false;
    this._txWrites = [];
    this._pendingWrites = [];

    if (DatabaseSync) {
      try {
        this.db = new DatabaseSync(dbPath);
        try { this.db.exec('PRAGMA busy_timeout = 5000;'); } catch (_) {}
      } catch (err) {
        console.warn(`[TripMozy DB] Failed to open ${dbPath}: ${err.message}. Falling back to in-memory.`);
        this.db = new DatabaseSync(':memory:');
      }
    } else {
      console.warn('[TripMozy DB] node:sqlite is unavailable. Using safe in-memory fallback.');
      this.db = this._createFallbackDb();
    }
    this.withSuppressedTracking(() => this.init());
  }

  withSuppressedTracking(fn) {
    const prev = this._suppressTracking;
    this._suppressTracking = true;
    try {
      return fn();
    } finally {
      this._suppressTracking = prev;
    }
  }

  static isTrackableMutation(sql) {
    if (!sql || typeof sql !== 'string') return false;
    const trimmed = sql.trim().toUpperCase();
    if (!trimmed) return false;
    if (trimmed.includes('_TM_SYNC_META') || trimmed.includes('_TM_OPLOG')) return false;
    return trimmed.startsWith('INSERT') || trimmed.startsWith('UPDATE') || trimmed.startsWith('DELETE') || trimmed.startsWith('REPLACE');
  }

  _recordMutation(sql, params) {
    if (this._suppressTracking || !TripMozyDatabase.isTrackableMutation(sql)) return;
    const entry = {
      sql,
      params: Array.isArray(params) ? params.map(v => (v === undefined ? null : v)) : []
    };
    if (this._inTransaction) {
      this._txWrites.push(entry);
    } else {
      this._pendingWrites.push(entry);
    }
  }

  hasPendingWrites() {
    return this._pendingWrites.length > 0;
  }

  drainPendingWrites() {
    if (this._pendingWrites.length === 0) return [];
    const ops = this._pendingWrites.slice();
    this._pendingWrites = [];
    return ops;
  }

  requeuePendingWrites(ops) {
    if (Array.isArray(ops) && ops.length > 0) {
      this._pendingWrites = ops.concat(this._pendingWrites);
    }
  }

  getSyncMeta(key, defaultValue = '0') {
    try {
      const row = this.db.prepare('SELECT value FROM _tm_sync_meta WHERE key = ?').get(key);
      return row ? row.value : defaultValue;
    } catch (_) {
      return defaultValue;
    }
  }

  setSyncMeta(key, value) {
    try {
      this.db.prepare(`
        INSERT INTO _tm_sync_meta (key, value, updated_at)
        VALUES (?, ?, datetime('now'))
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')
      `).run(key, String(value));
    } catch (_) {}
  }

  _createFallbackDb() {
    return {
      exec: () => {},
      prepare: () => ({
        run: () => ({ changes: 0, lastInsertRowid: 0 }),
        get: () => undefined,
        all: () => []
      }),
      close: () => {}
    };
  }

  init() {
    try {
      this.db.exec(DDL_STATEMENTS);
      const userCols = this.db.prepare('PRAGMA table_info(user_profiles)').all().map(c => c.name);
      const hadDemoConsumedCol = userCols.includes('demo_consumed');

      const additiveMigrations = [
        'ALTER TABLE user_profiles ADD COLUMN password_hash TEXT;',
        'ALTER TABLE user_profiles ADD COLUMN address TEXT;',
        'ALTER TABLE user_profiles ADD COLUMN city TEXT;',
        'ALTER TABLE user_profiles ADD COLUMN token_version INTEGER NOT NULL DEFAULT 0;',
        'ALTER TABLE user_profiles ADD COLUMN password_changed_at TEXT;',
        'ALTER TABLE user_profiles ADD COLUMN demo_consumed INTEGER NOT NULL DEFAULT 0;',
        'ALTER TABLE user_profiles ADD COLUMN demo_consumed_at TEXT;',
        'ALTER TABLE auth_sessions ADD COLUMN revoked INTEGER NOT NULL DEFAULT 0;',
        'ALTER TABLE vendor_accounts ADD COLUMN is_driver_online INTEGER NOT NULL DEFAULT 1;',
        "ALTER TABLE vendor_accounts ADD COLUMN vehicle_type TEXT DEFAULT 'AC Sedan';",
        'ALTER TABLE vendor_accounts ADD COLUMN vehicle_number TEXT;',
        'ALTER TABLE vendor_accounts ADD COLUMN license_number TEXT;',
        "ALTER TABLE vendor_accounts ADD COLUMN city TEXT DEFAULT 'India';",
        "ALTER TABLE vendor_accounts ADD COLUMN account_scope TEXT NOT NULL DEFAULT 'all';",
        "ALTER TABLE featured_tour_cards ADD COLUMN service_scope TEXT NOT NULL DEFAULT 'tour';",
        "ALTER TABLE featured_tour_cards ADD COLUMN category TEXT DEFAULT 'Heritage';",
        'ALTER TABLE featured_tour_cards ADD COLUMN start_date TEXT;',
        'ALTER TABLE featured_tour_cards ADD COLUMN end_date TEXT;',
        'ALTER TABLE featured_tour_cards ADD COLUMN discount_percent INTEGER NOT NULL DEFAULT 0;',
        'ALTER TABLE featured_tour_cards ADD COLUMN discounted_rate_inr INTEGER;',
        'ALTER TABLE featured_tour_cards ADD COLUMN source_package_id INTEGER;',
        'ALTER TABLE featured_tour_cards ADD COLUMN original_price_inr INTEGER;',
        'ALTER TABLE featured_tour_cards ADD COLUMN selling_price_inr INTEGER;',
        'ALTER TABLE featured_tour_cards ADD COLUMN is_featured INTEGER NOT NULL DEFAULT 1;',
        'ALTER TABLE vacation_packages ADD COLUMN is_featured INTEGER NOT NULL DEFAULT 1;',
        'ALTER TABLE trek_packages ADD COLUMN is_featured INTEGER NOT NULL DEFAULT 0;',
        'CREATE UNIQUE INDEX IF NOT EXISTS idx_featured_tour_source_id ON featured_tour_cards(source_package_id) WHERE source_package_id IS NOT NULL;',
        `CREATE TABLE IF NOT EXISTS vacation_packages (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          destination TEXT NOT NULL,
          category TEXT NOT NULL DEFAULT 'Beach',
          duration_label TEXT NOT NULL DEFAULT '4 Nights / 5 Days',
          nights INTEGER NOT NULL DEFAULT 4,
          days INTEGER NOT NULL DEFAULT 5,
          price_per_person_inr INTEGER NOT NULL,
          discount_percent INTEGER NOT NULL DEFAULT 0,
          discount_badge TEXT DEFAULT '',
          rating REAL NOT NULL DEFAULT 4.8,
          reviews_label TEXT DEFAULT '1.2k+ reviews',
          start_date TEXT,
          end_date TEXT,
          image_url TEXT,
          overview TEXT,
          inclusions_json TEXT NOT NULL DEFAULT '[]',
          highlights_json TEXT NOT NULL DEFAULT '[]',
          is_active INTEGER NOT NULL DEFAULT 1,
          display_order INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );`,
        `CREATE TABLE IF NOT EXISTS app_offers (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          destination TEXT NOT NULL,
          badge TEXT DEFAULT '',
          offer_price_inr INTEGER NOT NULL,
          original_price_inr INTEGER,
          image_url TEXT,
          caption TEXT DEFAULT '',
          cta_href TEXT DEFAULT '',
          is_active INTEGER NOT NULL DEFAULT 1,
          display_order INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );`,
        `CREATE TABLE IF NOT EXISTS app_popups (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          subtitle TEXT DEFAULT '',
          badge TEXT DEFAULT '',
          image_url TEXT,
          cta_label TEXT DEFAULT 'Explore Now',
          cta_href TEXT DEFAULT '/smart-tour-booking?pwa=1',
          is_active INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );`,
        `CREATE TABLE IF NOT EXISTS support_messages (
          id TEXT PRIMARY KEY,
          ticket_id TEXT NOT NULL UNIQUE,
          customer_name TEXT NOT NULL,
          customer_email TEXT NOT NULL,
          topic TEXT NOT NULL DEFAULT 'General Support',
          message TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'open',
          admin_reply TEXT,
          replied_by TEXT,
          replied_at TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );`,
        `CREATE TABLE IF NOT EXISTS analytics_visitors (
          visitor_id TEXT PRIMARY KEY,
          first_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
          last_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
          total_sessions INTEGER NOT NULL DEFAULT 1
        );`,
        `CREATE TABLE IF NOT EXISTS analytics_sessions (
          session_id TEXT PRIMARY KEY,
          visitor_id TEXT NOT NULL,
          started_at TEXT NOT NULL DEFAULT (datetime('now')),
          last_activity_at TEXT NOT NULL DEFAULT (datetime('now')),
          landing_page TEXT NOT NULL DEFAULT '/',
          exit_page TEXT NOT NULL DEFAULT '/',
          application_source TEXT NOT NULL DEFAULT 'website',
          visitor_type TEXT NOT NULL DEFAULT 'new',
          device_category TEXT NOT NULL DEFAULT 'desktop',
          browser_category TEXT NOT NULL DEFAULT 'other',
          source TEXT NOT NULL DEFAULT 'Direct Traffic',
          medium TEXT DEFAULT '',
          campaign TEXT DEFAULT '',
          utm_term TEXT DEFAULT '',
          utm_content TEXT DEFAULT '',
          referrer_host TEXT DEFAULT '',
          country TEXT DEFAULT 'Unknown',
          region TEXT DEFAULT '',
          city TEXT DEFAULT '',
          page_views_count INTEGER NOT NULL DEFAULT 0,
          duration_seconds INTEGER NOT NULL DEFAULT 0,
          converted INTEGER NOT NULL DEFAULT 0
        );`,
        `CREATE INDEX IF NOT EXISTS idx_analytics_sessions_started ON analytics_sessions(started_at);`,
        `CREATE INDEX IF NOT EXISTS idx_analytics_sessions_activity ON analytics_sessions(last_activity_at);`,
        `CREATE TABLE IF NOT EXISTS analytics_events (
          id TEXT PRIMARY KEY,
          event_name TEXT NOT NULL,
          timestamp TEXT NOT NULL DEFAULT (datetime('now')),
          session_id TEXT NOT NULL,
          visitor_id TEXT NOT NULL,
          user_id TEXT,
          page_path TEXT NOT NULL DEFAULT '/',
          page_title TEXT DEFAULT '',
          referrer_host TEXT DEFAULT '',
          source TEXT NOT NULL DEFAULT 'Direct Traffic',
          medium TEXT DEFAULT '',
          campaign TEXT DEFAULT '',
          utm_term TEXT DEFAULT '',
          utm_content TEXT DEFAULT '',
          device_category TEXT NOT NULL DEFAULT 'desktop',
          browser_category TEXT NOT NULL DEFAULT 'other',
          application_source TEXT NOT NULL DEFAULT 'website',
          engagement_ms INTEGER NOT NULL DEFAULT 0,
          consent_status TEXT NOT NULL DEFAULT 'granted',
          meta_json TEXT
        );`,
        `CREATE INDEX IF NOT EXISTS idx_analytics_events_ts ON analytics_events(timestamp);`,
        `CREATE INDEX IF NOT EXISTS idx_analytics_events_session ON analytics_events(session_id, event_name);`,
        `CREATE TABLE IF NOT EXISTS trip_tracking_sessions (
          id TEXT PRIMARY KEY,
          ride_id TEXT NOT NULL UNIQUE,
          vendor_id TEXT NOT NULL,
          customer_id TEXT,
          status TEXT NOT NULL DEFAULT 'active',
          started_at TEXT NOT NULL DEFAULT (datetime('now')),
          stopped_at TEXT,
          last_update_at TEXT,
          last_lat REAL,
          last_lng REAL,
          last_accuracy_m REAL,
          last_speed_mps REAL,
          last_heading REAL,
          distance_remaining_km REAL,
          eta_minutes INTEGER,
          update_count INTEGER NOT NULL DEFAULT 0,
          failed_update_count INTEGER NOT NULL DEFAULT 0,
          is_stale INTEGER NOT NULL DEFAULT 0,
          tracking_source TEXT DEFAULT 'foreground_pwa',
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );`,
        `CREATE INDEX IF NOT EXISTS idx_tts_ride ON trip_tracking_sessions(ride_id);`,
        `CREATE INDEX IF NOT EXISTS idx_tts_status ON trip_tracking_sessions(status, last_update_at);`,
        `CREATE TABLE IF NOT EXISTS trip_location_updates (
          id TEXT PRIMARY KEY,
          ride_id TEXT NOT NULL,
          vendor_id TEXT NOT NULL,
          lat REAL NOT NULL,
          lng REAL NOT NULL,
          accuracy_m REAL,
          speed_mps REAL,
          heading REAL,
          source TEXT DEFAULT 'gps',
          recorded_at TEXT NOT NULL DEFAULT (datetime('now'))
        );`,
        `CREATE INDEX IF NOT EXISTS idx_tlu_ride_time ON trip_location_updates(ride_id, recorded_at);`,
        `CREATE TABLE IF NOT EXISTS trip_safety_events (
          id TEXT PRIMARY KEY,
          ride_id TEXT,
          booking_ref TEXT,
          actor_role TEXT NOT NULL,
          actor_id TEXT,
          actor_name TEXT,
          event_type TEXT NOT NULL,
          severity TEXT NOT NULL DEFAULT 'high',
          lat REAL,
          lng REAL,
          notes TEXT,
          status TEXT NOT NULL DEFAULT 'open',
          resolved_by TEXT,
          resolved_at TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );`,
        `CREATE INDEX IF NOT EXISTS idx_tse_status ON trip_safety_events(status, created_at);`,
        `CREATE TABLE IF NOT EXISTS trip_share_tokens (
          token TEXT PRIMARY KEY,
          ride_id TEXT NOT NULL,
          created_by_user_id TEXT,
          expires_at TEXT NOT NULL,
          revoked INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );`,
        `CREATE TABLE IF NOT EXISTS trip_companion_checklists (
          id TEXT PRIMARY KEY,
          booking_ref TEXT NOT NULL,
          customer_id TEXT,
          item_key TEXT NOT NULL,
          label TEXT NOT NULL,
          category TEXT NOT NULL DEFAULT 'packing',
          is_done INTEGER NOT NULL DEFAULT 0,
          updated_at TEXT NOT NULL DEFAULT (datetime('now')),
          UNIQUE(booking_ref, item_key)
        );`,
        `CREATE TABLE IF NOT EXISTS trip_reviews (
          id TEXT PRIMARY KEY,
          booking_ref TEXT NOT NULL,
          customer_id TEXT,
          target_type TEXT NOT NULL,
          target_id TEXT,
          target_name TEXT,
          rating INTEGER NOT NULL,
          comment TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );`,
        `CREATE TABLE IF NOT EXISTS trek_packages (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          destination TEXT NOT NULL,
          difficulty TEXT NOT NULL DEFAULT 'Moderate',
          altitude_ft TEXT DEFAULT '',
          duration_label TEXT NOT NULL DEFAULT '4 Nights / 5 Days',
          nights INTEGER NOT NULL DEFAULT 4,
          days INTEGER NOT NULL DEFAULT 5,
          price_per_person_inr INTEGER NOT NULL,
          discount_percent INTEGER NOT NULL DEFAULT 0,
          discount_badge TEXT DEFAULT '',
          rating REAL NOT NULL DEFAULT 4.8,
          reviews_label TEXT DEFAULT '1.2k+ reviews',
          start_date TEXT,
          end_date TEXT,
          image_url TEXT,
          overview TEXT,
          inclusions_json TEXT NOT NULL DEFAULT '[]',
          highlights_json TEXT NOT NULL DEFAULT '[]',
          is_active INTEGER NOT NULL DEFAULT 1,
          display_order INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );`,
        `CREATE TABLE IF NOT EXISTS app_offers (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          destination TEXT NOT NULL,
          badge TEXT DEFAULT '',
          offer_price_inr INTEGER NOT NULL,
          original_price_inr INTEGER,
          image_url TEXT,
          caption TEXT DEFAULT '',
          cta_href TEXT DEFAULT '',
          is_active INTEGER NOT NULL DEFAULT 1,
          display_order INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );`,
        `CREATE TABLE IF NOT EXISTS app_popups (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          subtitle TEXT DEFAULT '',
          badge TEXT DEFAULT '',
          image_url TEXT,
          cta_label TEXT DEFAULT 'Explore Now',
          cta_href TEXT DEFAULT '/smart-tour-booking?pwa=1',
          is_active INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );`,
        `CREATE TABLE IF NOT EXISTS support_messages (
          id TEXT PRIMARY KEY,
          ticket_id TEXT NOT NULL UNIQUE,
          customer_name TEXT NOT NULL,
          customer_email TEXT NOT NULL,
          topic TEXT NOT NULL DEFAULT 'General Support',
          message TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'open',
          admin_reply TEXT,
          replied_by TEXT,
          replied_at TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );`,
        'ALTER TABLE vendor_accounts ADD COLUMN driver_cancel_count INTEGER NOT NULL DEFAULT 0;',
        'ALTER TABLE vendor_accounts ADD COLUMN driver_cancel_limit INTEGER;',
        'ALTER TABLE vendor_accounts ADD COLUMN driver_cancel_blocked INTEGER NOT NULL DEFAULT 0;',
        'ALTER TABLE vendor_accounts ADD COLUMN last_driver_active_at TEXT;',
        'ALTER TABLE vendor_accounts ADD COLUMN driver_lat REAL;',
        'ALTER TABLE vendor_accounts ADD COLUMN driver_lng REAL;',
        'ALTER TABLE vendor_accounts ADD COLUMN driver_location_updated_at TEXT;',
        'ALTER TABLE vendor_accounts ADD COLUMN driver_rating REAL NOT NULL DEFAULT 4.8;',
        'ALTER TABLE vendor_accounts ADD COLUMN driver_rating_count INTEGER NOT NULL DEFAULT 0;',
        'ALTER TABLE cab_rides ADD COLUMN driver_lat REAL;',
        'ALTER TABLE cab_rides ADD COLUMN driver_lng REAL;',
        'ALTER TABLE cab_rides ADD COLUMN driver_location_updated_at TEXT;',
        'ALTER TABLE cab_rides ADD COLUMN customer_rating INTEGER;',
        'ALTER TABLE cab_rides ADD COLUMN customer_feedback TEXT;',
        'ALTER TABLE cab_rides ADD COLUMN rated_at TEXT;',
        'ALTER TABLE cab_rides ADD COLUMN expires_at TEXT;',
        'ALTER TABLE vendor_accounts ADD COLUMN seating_capacity INTEGER NOT NULL DEFAULT 4;',
        "ALTER TABLE vendor_accounts ADD COLUMN service_locations_json TEXT NOT NULL DEFAULT '[]';",
        "ALTER TABLE vendor_accounts ADD COLUMN booking_preferences_json TEXT NOT NULL DEFAULT '{}';",
        'ALTER TABLE vendor_accounts ADD COLUMN vehicle_verified INTEGER NOT NULL DEFAULT 0;',
        'ALTER TABLE cab_rides ADD COLUMN alternate_phone TEXT;',
        'ALTER TABLE cab_rides ADD COLUMN pickup_date TEXT;',
        'ALTER TABLE cab_rides ADD COLUMN pickup_time TEXT;',
        'ALTER TABLE cab_rides ADD COLUMN scheduled_at TEXT;',
        'ALTER TABLE cab_rides ADD COLUMN is_scheduled INTEGER NOT NULL DEFAULT 0;',
        'ALTER TABLE cab_rides ADD COLUMN return_journey INTEGER NOT NULL DEFAULT 0;',
        'ALTER TABLE cab_rides ADD COLUMN return_date TEXT;',
        'ALTER TABLE cab_rides ADD COLUMN return_time TEXT;',
        'ALTER TABLE cab_rides ADD COLUMN passenger_count INTEGER NOT NULL DEFAULT 2;',
        'ALTER TABLE cab_rides ADD COLUMN luggage_info TEXT;',
        "ALTER TABLE cab_rides ADD COLUMN trip_type TEXT NOT NULL DEFAULT 'one_way';",
        'ALTER TABLE cab_rides ADD COLUMN additional_requirements TEXT;',
        'ALTER TABLE cab_rides ADD COLUMN preferred_price_inr INTEGER;',
        'ALTER TABLE cab_rides ADD COLUMN agreed_fare_inr INTEGER;',
        'ALTER TABLE cab_rides ADD COLUMN deposit_amount_inr INTEGER;',
        'ALTER TABLE cab_rides ADD COLUMN remaining_balance_inr INTEGER;',
        "ALTER TABLE cab_rides ADD COLUMN payment_status TEXT NOT NULL DEFAULT 'unpaid';",
        'ALTER TABLE cab_rides ADD COLUMN payment_order_id TEXT;',
        'ALTER TABLE cab_rides ADD COLUMN payment_transaction_id TEXT;',
        'ALTER TABLE cab_rides ADD COLUMN payment_receipt_number TEXT;',
        'ALTER TABLE cab_rides ADD COLUMN paid_at TEXT;',
        "ALTER TABLE cab_rides ADD COLUMN marketplace_status TEXT NOT NULL DEFAULT 'REQUESTED';",
        "ALTER TABLE cab_rides ADD COLUMN reconfirmation_status TEXT NOT NULL DEFAULT 'not_required';",
        'ALTER TABLE cab_rides ADD COLUMN reconfirmation_reminded_at TEXT;',
        'ALTER TABLE cab_rides ADD COLUMN reconfirmed_at TEXT;',
        'ALTER TABLE cab_rides ADD COLUMN reconfirmed_by TEXT;',
        'ALTER TABLE cab_rides ADD COLUMN refund_status TEXT;',
        'ALTER TABLE cab_rides ADD COLUMN refund_amount_inr INTEGER;',
        'ALTER TABLE cab_rides ADD COLUMN refund_notes TEXT;',
        `CREATE TABLE IF NOT EXISTS cab_ride_offers (
          id TEXT PRIMARY KEY,
          ride_id TEXT NOT NULL REFERENCES cab_rides(id) ON DELETE CASCADE,
          vendor_id TEXT NOT NULL REFERENCES vendor_accounts(id) ON DELETE CASCADE,
          offered_price_inr INTEGER NOT NULL,
          last_actor TEXT NOT NULL DEFAULT 'vendor',
          eta_minutes INTEGER,
          availability_note TEXT,
          vehicle_summary TEXT,
          status TEXT NOT NULL DEFAULT 'pending',
          expires_at TEXT,
          agreed_at TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now')),
          UNIQUE(ride_id, vendor_id)
        );`,
        `CREATE TABLE IF NOT EXISTS cab_negotiation_messages (
          id TEXT PRIMARY KEY,
          ride_id TEXT NOT NULL REFERENCES cab_rides(id) ON DELETE CASCADE,
          offer_id TEXT NOT NULL REFERENCES cab_ride_offers(id) ON DELETE CASCADE,
          vendor_id TEXT NOT NULL,
          actor_role TEXT NOT NULL,
          actor_id TEXT,
          action_type TEXT NOT NULL,
          amount_inr INTEGER,
          note TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );`,
        'CREATE INDEX IF NOT EXISTS idx_cab_ride_offers_ride ON cab_ride_offers(ride_id, status);',
        'CREATE INDEX IF NOT EXISTS idx_cab_ride_offers_vendor ON cab_ride_offers(vendor_id, status);',
        'CREATE INDEX IF NOT EXISTS idx_cab_neg_msgs_ride ON cab_negotiation_messages(ride_id, offer_id);',
        'CREATE INDEX IF NOT EXISTS idx_cab_rides_sched_mkt ON cab_rides(scheduled_at, marketplace_status);',
        'ALTER TABLE hotel_booking_requests ADD COLUMN pickup_address TEXT;',
        'ALTER TABLE hotel_booking_requests ADD COLUMN booking_slot TEXT;',
        "ALTER TABLE hotel_booking_requests ADD COLUMN service_category TEXT NOT NULL DEFAULT 'tour';",
        `CREATE TABLE IF NOT EXISTS rate_limits (
          bucket_key TEXT PRIMARY KEY,
          timestamps_json TEXT NOT NULL DEFAULT '[]',
          locked_until INTEGER NOT NULL DEFAULT 0,
          updated_at INTEGER NOT NULL DEFAULT 0
        );`,
        `CREATE TABLE IF NOT EXISTS vacation_bookings (
          id TEXT PRIMARY KEY,
          booking_reference TEXT NOT NULL UNIQUE,
          customer_id TEXT REFERENCES user_profiles(id) ON DELETE SET NULL,
          package_id TEXT NOT NULL,
          package_title TEXT NOT NULL,
          destination TEXT NOT NULL,
          category TEXT DEFAULT 'Beach',
          duration_label TEXT DEFAULT '4 Nights / 5 Days',
          nights INTEGER NOT NULL DEFAULT 4,
          price_per_person_inr INTEGER NOT NULL,
          num_travelers INTEGER NOT NULL DEFAULT 2,
          total_amount_inr INTEGER NOT NULL,
          travel_date TEXT NOT NULL,
          return_date TEXT,
          passenger_name TEXT NOT NULL,
          age INTEGER,
          contact_number TEXT NOT NULL,
          email TEXT,
          pickup_address TEXT NOT NULL,
          special_requirements TEXT,
          package_image TEXT,
          assigned_operator_id TEXT REFERENCES vendor_accounts(id) ON DELETE SET NULL,
          assigned_operator_name TEXT,
          status TEXT NOT NULL DEFAULT 'confirmed',
          cancel_reason TEXT,
          cancelled_at TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );`
      ];
      for (const stmt of additiveMigrations) {
        try { this.db.exec(stmt); } catch (_) {}
      }

      // Safe migration for existing customers created before server-side demo tracking:
      // historical demo state cannot be assumed unused, so existing customer rows are marked consumed.
      if (!hadDemoConsumedCol) {
        try {
          this.db.exec(`
            UPDATE user_profiles
            SET demo_consumed = 1,
                demo_consumed_at = COALESCE(demo_consumed_at, created_at, datetime('now'))
            WHERE role = 'customer' AND demo_consumed = 0
          `);
        } catch (_) {}
      }

      this.seedDefaultSettings();
    } catch (e) {
      console.warn('[TripMozy DB] Init warning:', e.message);
    }
  }

  seedDefaultSettings() {
    try {
      const systemUser = this.db.prepare(`
        INSERT OR IGNORE INTO user_profiles (id, email, role, display_name, status, is_phone_verified, is_email_verified)
        VALUES ('00000000-0000-0000-0000-000000000001', 'system@tripmozy.com', 'admin', 'TripMozy System Admin', 'active', 1, 1)
      `);
      systemUser.run();

      // Ensure Admin Profiles exist cleanly; only seed admin_credentials if explicitly configured via environment variables
      const bootstrapPass = getAdminBootstrapPassword();
      const bootstrapHash = getAdminBootstrapPasswordHash();
      const resolvedAdminHash = bootstrapHash || (bootstrapPass ? hashPasswordScrypt(bootstrapPass) : null);

      const adminUsers = [
        ['admin_user_001', 'tripmozy@gmail.com', 'TripMozy Main Admin'],
        ['admin_user_002', 'admin@tripmozy.com', 'TripMozy Super Admin']
      ];

      for (const [uid, email, dName] of adminUsers) {
        this.db.prepare(`
          INSERT INTO user_profiles (id, email, role, display_name, status, is_phone_verified, is_email_verified)
          VALUES (?, ?, 'admin', ?, 'active', 1, 1)
          ON CONFLICT(email) DO UPDATE SET role = 'admin', status = 'active'
        `).run(uid, email, dName);

        if (resolvedAdminHash) {
          this.db.prepare(`
            INSERT INTO admin_credentials (id, email, password_hash, role)
            VALUES (?, ?, ?, 'admin')
            ON CONFLICT(email) DO NOTHING
          `).run(uid, email, resolvedAdminHash);
        }
      }

      // Seed Default Featured Tour Cards if empty
      const cardCount = this.db.prepare('SELECT COUNT(*) as count FROM featured_tour_cards').get().count;
      if (cardCount === 0) {
        const defaultCards = [
          [
            'ftc_kashmir_01',
            'Kashmir Paradise & Dal Lake Shikara Circuit',
            'Kashmir',
            '6 Days / 5 Nights',
            5, 6, 45000,
            'Best Seller',
            'https://images.unsplash.com/photo-1595815771614-ade9d652a65d?auto=format&fit=crop&w=1200&q=80',
            'Experience the crown of India. Luxury Dal Lake houseboat stay in Srinagar, Gondola cable car ride in Gulmarg snow peaks, and Betaab Valley meadow walks in Pahalgam.',
            JSON.stringify(['Dal Lake Shikara Sunset Ride', 'Gulmarg Gondola Stage 1 & 2', 'Pahalgam Betaab Valley & Aru Valley', 'Sonamarg Glacier Excursion', 'Traditional Kashmiri Wazwan Dinner']),
            JSON.stringify(['Private Dedicated AC Vehicle', '4-Star Luxury Resort & Heritage Houseboat', 'Daily Gourmet Breakfast & Dinner', 'Airport Pickup & Drop from Srinagar Airport', '24x7 TripMozy Local Concierge']),
            1, 1
          ],
          [
            'ftc_goa_02',
            'Goa Coastal Bliss & Luxury Catamaran Escape',
            'Goa',
            '5 Days / 4 Nights',
            4, 5, 38000,
            'Trending',
            'https://images.unsplash.com/photo-1512343879784-a960bf40e7f2?auto=format&fit=crop&w=1200&q=80',
            'The ultimate beach getaway. Pristine South Goa heritage beaches, private sunset catamaran cruise on Mandovi river, North Goa cliff cafes, and luxury boutique resort stays.',
            JSON.stringify(['Private Luxury Sunset Catamaran Cruise', 'Dudhsagar Waterfalls & Spice Plantation Safari', 'Old Goa Portuguese Churches & Fontainhas Latin Quarter', 'Anjuna & Vagator Cliffside Sunset Lounge Experience']),
            JSON.stringify(['Private AC Chauffeur Vehicle Throughout', '5-Star Beach Resort with Pool & Spa', 'Daily Breakfast Buffet', 'Airport / Railway Transfers Included', 'Complimentary Water Sports Pass']),
            1, 2
          ],
          [
            'ftc_rajasthan_03',
            'Royal Rajasthan Palaces & Thar Desert Safari',
            'Rajasthan',
            '6 Days / 5 Nights',
            5, 6, 42000,
            'Royal Heritage',
            'https://images.unsplash.com/photo-1477587458883-47145ed94245?auto=format&fit=crop&w=1200&q=80',
            'Journey through the land of Maharajas. Jaipur Amer Fort & City Palace, Jodhpur Blue City & Mehrangarh Fort, and luxury desert camp under the stars in Jaisalmer Sam Sand Dunes.',
            JSON.stringify(['Amer Fort Jeep Safari', 'Mehrangarh Fort & Jaswant Thada in Jodhpur', 'Jaisalmer Thar Desert Camel Safari & Folk Dance Night', 'Luxury Desert Swiss Tent Glamping with Bonfire']),
            JSON.stringify(['Private AC SUV for Entire Rajasthan Circuit', 'Heritage Haveli & 5-Star Desert Camps', 'Daily Breakfast & Rajasthani Thali Dinners', 'Monument Fast-Track Entry Passes', 'Local Certified Heritage Guide']),
            1, 3
          ],
          [
            'ftc_kerala_04',
            'Kerala Backwaters, Houseboat & Munnar Tea Hills',
            'Kerala',
            '5 Days / 4 Nights',
            4, 5, 36000,
            'Eco Luxury',
            'https://images.unsplash.com/photo-1602216056096-3b40cc0c9944?auto=format&fit=crop&w=1200&q=80',
            'God\'s own country in style. Lush emerald tea estates in Munnar, spice plantations, and an unforgettable overnight cruise in a private AC luxury houseboat along Alleppey backwaters.',
            JSON.stringify(['Private Alleppey Backwaters Houseboat Cruise', 'Munnar Eravikulam National Park & Tea Museum', 'Mattupetty Dam & Echo Point Boating', 'Traditional Kathakali & Kalaripayattu Cultural Show']),
            JSON.stringify(['Private AC Sedan with Experienced Chauffeur', 'Luxury Tea Garden Resort & Private AC Houseboat', 'All Meals on Houseboat + Daily Breakfast at Resorts', 'Spice Plantation Guided Tour', 'Cochin Airport Pickup & Drop']),
            1, 4
          ],
          [
            'ftc_manali_05',
            'Himachal Snow Trails & Manali Solang Adventure',
            'Manali',
            '5 Days / 4 Nights',
            4, 5, 29500,
            'Adventure',
            'https://images.unsplash.com/photo-1626621341517-bbf3d9990a23?auto=format&fit=crop&w=1200&q=80',
            'Crisp mountain air and snow adventure. Rohtang Pass / Atal Tunnel scenic drive, Solang Valley paragliding & snow activities, Old Manali cafes, and riverside mountain cottage stays.',
            JSON.stringify(['Atal Tunnel & Sissu Lahaul Valley Snow Drive', 'Solang Valley Paragliding & Adventure Sports', 'Hadimba Temple & Vashisht Hot Springs', 'Jogini Waterfall Trek & Old Manali Vibe']),
            JSON.stringify(['Private AC Vehicle for all transfers & sightseeing', 'Riverside Mountain Resort with Valley Views', 'Daily Breakfast & Dinner', 'Rohtang Pass Permit Assistance', '24x7 On-Ground Support']),
            1, 5
          ]
        ];

        const cardStmt = this.db.prepare(`
          INSERT INTO featured_tour_cards (
            id, title, destination, duration, nights, days, starting_price_inr,
            badge, image_url, overview, highlights_json, inclusions_json, is_active, display_order
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);

        for (const card of defaultCards) {
          cardStmt.run(...card);
        }
      }

      // Normalize pricing columns on any legacy rows
      try {
        this.db.exec('UPDATE featured_tour_cards SET original_price_inr = starting_price_inr WHERE original_price_inr IS NULL');
        this.db.exec('UPDATE featured_tour_cards SET selling_price_inr = COALESCE(discounted_rate_inr, starting_price_inr) WHERE selling_price_inr IS NULL');
      } catch (_) {}

      // Idempotent import of all 67 canonical tour packages (preserves existing records & bookings)
      const catalogSeeded = this.db.prepare("SELECT value FROM system_settings WHERE key = 'tour_catalog_67_seeded_v1'").get();
      const importedCountRow = this.db.prepare('SELECT COUNT(*) as count FROM featured_tour_cards WHERE source_package_id IS NOT NULL').get();
      if (!catalogSeeded && (!importedCountRow || importedCountRow.count < CANONICAL_TOUR_PACKAGES.length)) {
        const importStmt = this.db.prepare(`
          INSERT OR IGNORE INTO featured_tour_cards (
            id, source_package_id, title, destination, duration, nights, days,
            starting_price_inr, original_price_inr, selling_price_inr, discounted_rate_inr,
            discount_percent, badge, image_url, overview, highlights_json, inclusions_json,
            service_scope, category, is_featured, is_active, display_order
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'tour', ?, ?, ?, ?)
        `);
        for (const pkg of CANONICAL_TOUR_PACKAGES) {
          const badgeText = pkg.discountPercent > 0
            ? `${pkg.discountPercent}% OFF`
            : (pkg.isFeatured ? pkg.category : '');
          importStmt.run(
            pkg.id,
            pkg.sourcePackageId,
            pkg.title,
            pkg.destination,
            pkg.duration,
            pkg.nights,
            pkg.days,
            pkg.originalPriceINR,
            pkg.originalPriceINR,
            pkg.priceINR,
            pkg.priceINR,
            pkg.discountPercent,
            badgeText,
            pkg.imageUrl,
            pkg.description,
            JSON.stringify(pkg.itinerary),
            JSON.stringify(pkg.verifiedFacilities),
            pkg.category,
            pkg.isFeatured,
            pkg.isActive,
            pkg.displayOrder
          );
        }
        this.db.prepare("INSERT OR REPLACE INTO system_settings (key, value, description) VALUES ('tour_catalog_67_seeded_v1', '1', 'Canonical 67 tour packages seeded idempotently')").run();
      }

      // Idempotent upgrade: assign unique card-name cover photos to placeholder/recycled rows (preserves custom uploads)
      const coversApplied = this.db.prepare("SELECT value FROM system_settings WHERE key = 'package_covers_named_v1'").get();
      if (!coversApplied) {
        const isGenericCover = (url) => {
          const s = String(url || '').trim();
          if (!s) return true;
          if (/^data:image\//i.test(s) || s.startsWith('/images/covers/')) return false;
          return /images\.unsplash\.com|^\/images\/(circuit-|hero-)/i.test(s);
        };
        for (const table of ['featured_tour_cards', 'vacation_packages', 'trek_packages']) {
          try {
            const rows = this.db.prepare(`SELECT id, image_url FROM ${table}`).all();
            const upd = this.db.prepare(`UPDATE ${table} SET image_url = ? WHERE id = ?`);
            for (const row of rows) {
              const target = PACKAGE_COVER_MAP[row.id];
              if (target && isGenericCover(row.image_url)) {
                upd.run(target, row.id);
              }
            }
          } catch (_) {}
        }
        this.db.prepare("INSERT OR REPLACE INTO system_settings (key, value, description) VALUES ('package_covers_named_v1', '1', 'Card-specific destination cover photos applied idempotently')").run();
      }

      const defaults = [
        ['dispatch.first_batch_size', '10', 'Number of hotels contacted in initial request wave'],
        ['dispatch.max_properties_contacted', '25', 'Maximum properties permitted to be contacted per request'],
        ['dispatch.vendor_response_deadline_hours', '2', 'Hours hoteliers have to accept/quote before recipient expires'],
        ['booking.inventory_hold_minutes', '15', 'Duration room is held exclusively during checkout before auto-release'],
        ['policy.default_commission_bps', '1500', 'Default platform commission rate (1500 = 15.00%)'],
        ['driver_cancellation_limit', '3', 'Maximum allowed ride cancellations per driver before admin review & reset'],
        ['cab_rate_per_km_inr', '20', 'Cab Service flat fare rate in INR per road kilometer'],
        ['cab_deposit_percent', '20', 'Percentage of agreed cab fare payable online to confirm booking'],
        ['cab_service_fee_percent', '0', 'Optional platform service fee percentage on cab marketplace bookings'],
        ['cab_min_lead_time_minutes', '0', 'Minimum advance notice in minutes for scheduled cab bookings (0 allows immediate)'],
        ['cab_negotiation_expiry_minutes', '5', 'Minutes before a cab marketplace request or offer expires'],
        ['cab_cancellation_policy', 'Free cancellation before pickup; 20% booking deposit is refundable on approved cancellations prior to 24 hours before pickup.', 'Cab marketplace cancellation & refund policy text']
      ];

      const insert = this.db.prepare(`
        INSERT OR IGNORE INTO system_settings (key, value, description)
        VALUES (?, ?, ?)
      `);

      for (const [k, v, d] of defaults) {
        insert.run(k, JSON.stringify(v), d);
      }
      try {
        this.db.prepare(`UPDATE system_settings SET value = '"20"' WHERE key = 'cab_deposit_percent' AND value IN ('30', '"30"')`).run();
        this.db.prepare(`UPDATE system_settings SET value = ? WHERE key = 'cab_cancellation_policy' AND value LIKE '%30% booking deposit%'`).run(
          JSON.stringify('Free cancellation before pickup; 20% booking deposit is refundable on approved cancellations prior to 24 hours before pickup.')
        );
      } catch (_) {}
    } catch (e) {
      console.warn('[TripMozy DB] Seed warning:', e.message);
    }
  }

  // Atomic transaction runner (supports nested/re-entrant transactions)
  transaction(fn) {
    if (this._inTransaction) {
      return fn(this);
    }
    this._inTransaction = true;
    this._txWrites = [];
    let began = false;
    try {
      this.db.exec('BEGIN IMMEDIATE TRANSACTION;');
      began = true;
    } catch (beginErr) {
      const msg = String(beginErr && beginErr.message || '');
      if (!msg.includes('within a transaction')) {
        this._inTransaction = false;
        throw beginErr;
      }
    }

    try {
      const result = fn(this);
      if (began) {
        this.db.exec('COMMIT;');
      }
      this._inTransaction = false;
      if (this._txWrites.length > 0) {
        this._pendingWrites.push(...this._txWrites);
        this._txWrites = [];
      }
      return result;
    } catch (err) {
      if (began) {
        try {
          this.db.exec('ROLLBACK;');
        } catch (_) {}
      }
      this._txWrites = [];
      this._inTransaction = false;
      throw err;
    }
  }

  // Generate standard v4 UUID
  uuid() {
    return crypto.randomUUID();
  }

  // Audit Logger
  logAudit({ actorId, actorRole, action, entityType, entityId, correlationId = null, beforeState = null, afterState = null, ipAddress = null }) {
    let validActorId = null;
    if (actorId) {
      const exists = this.queryOne('SELECT id FROM user_profiles WHERE id = ?', [actorId]);
      if (exists) {
        validActorId = actorId;
      }
    }
    if (!validActorId) {
      validActorId = '00000000-0000-0000-0000-000000000001';
    }

    const sql = `
      INSERT INTO audit_logs (id, actor_id, actor_role, action, entity_type, entity_id, correlation_id, before_state, after_state, ip_address)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;
    const id = this.uuid();
    this.execute(sql, [
      id,
      validActorId,
      actorRole || 'system',
      action,
      entityType,
      String(entityId),
      correlationId,
      beforeState ? JSON.stringify(beforeState) : null,
      afterState ? JSON.stringify(afterState) : null,
      ipAddress
    ]);
    return id;
  }

  // Helper for raw queries
  query(sql, params = []) {
    const stmt = this.db.prepare(sql);
    return stmt.all(...params);
  }

  queryOne(sql, params = []) {
    const stmt = this.db.prepare(sql);
    return stmt.get(...params);
  }

  execute(sql, params = []) {
    const stmt = this.db.prepare(sql);
    const res = stmt.run(...params);
    this._recordMutation(sql, params);
    return res;
  }

  close() {
    this.db.close();
  }
}

module.exports = { TripMozyDatabase };
