// ============================================================================
// TripMozy Security Suite: Rate Limiter & Brute Force Protection
// Sliding window rate limiter with optional SQLite/Turso persistence
// ============================================================================

class RateLimiter {
  constructor() {
    // Map of key -> array of timestamps
    this.hits = new Map();
    // Map of key -> { count: number, lockedUntil: number }
    this.locks = new Map();
    this.db = null;

    // Auto-clean stale entries every 5 minutes
    if (typeof setInterval !== 'undefined') {
      const timer = setInterval(() => this.cleanup(), 5 * 60 * 1000);
      if (timer.unref) timer.unref();
    }
  }

  /**
   * Attach a SQLite database handle for durable rate-limiting across serverless instances
   * @param {object} db
   */
  attachDb(db) {
    if (db && this.db !== db) {
      this.hits.clear();
      this.locks.clear();
    }
    this.db = db || null;
  }

  _dbGet(sql, params) {
    if (!this.db) return null;
    if (typeof this.db.queryOne === 'function') {
      return this.db.queryOne(sql, params);
    }
    if (typeof this.db.prepare === 'function') {
      return this.db.prepare(sql).get(...params);
    }
    return null;
  }

  _dbRun(sql, params) {
    if (!this.db) return;
    if (typeof this.db.execute === 'function') {
      this.db.execute(sql, params);
      return;
    }
    if (typeof this.db.prepare === 'function') {
      this.db.prepare(sql).run(...params);
    }
  }

  _readBucket(key) {
    if (this.db) {
      try {
        const row = this._dbGet(
          'SELECT timestamps_json, locked_until FROM rate_limits WHERE bucket_key = ?',
          [key]
        );
        if (row) {
          let timestamps = [];
          try {
            const parsed = JSON.parse(row.timestamps_json || '[]');
            if (Array.isArray(parsed)) timestamps = parsed.filter(n => typeof n === 'number' && Number.isFinite(n));
          } catch (_) {}
          return {
            timestamps,
            lockedUntil: Number(row.locked_until || 0)
          };
        }
        return { timestamps: [], lockedUntil: 0 };
      } catch (_) {
        // Fallback to in-memory if DB table unavailable
      }
    }
    const lock = this.locks.get(key);
    return {
      timestamps: this.hits.get(key) || [],
      lockedUntil: lock ? Number(lock.lockedUntil || 0) : 0
    };
  }

  _writeBucket(key, timestamps, lockedUntil, now) {
    if (timestamps.length > 0) {
      this.hits.set(key, timestamps);
    } else {
      this.hits.delete(key);
    }
    if (lockedUntil > now) {
      this.locks.set(key, { lockedUntil });
    } else {
      this.locks.delete(key);
    }
    if (this.db) {
      try {
        if (timestamps.length === 0 && lockedUntil <= now) {
          this._dbRun('DELETE FROM rate_limits WHERE bucket_key = ?', [key]);
        } else {
          this._dbRun(`
            INSERT INTO rate_limits (bucket_key, timestamps_json, locked_until, updated_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(bucket_key) DO UPDATE SET
              timestamps_json = excluded.timestamps_json,
              locked_until = excluded.locked_until,
              updated_at = excluded.updated_at
          `, [key, JSON.stringify(timestamps), Math.floor(lockedUntil || 0), Math.floor(now)]);
        }
      } catch (_) {
        // Fallback already stored in memory
      }
    }
  }

  /**
   * Check if an action is allowed under rate limit
   * @param {string} key - Unique identifier (e.g. `ip:127.0.0.1:login` or `email:user@x.com:otp`)
   * @param {number} maxAttempts - Maximum attempts allowed in window
   * @param {number} windowMs - Time window in milliseconds
   * @param {number} lockoutMs - Lockout duration in milliseconds if exceeded (optional)
   * @returns {{ allowed: boolean, remaining: number, retryAfterSeconds: number }}
   */
  checkLimit(key, maxAttempts, windowMs, lockoutMs = 0) {
    const now = Date.now();
    const bucket = this._readBucket(key);

    // Check if currently locked
    if (bucket.lockedUntil > now) {
      const retryAfterSeconds = Math.ceil((bucket.lockedUntil - now) / 1000);
      return { allowed: false, remaining: 0, retryAfterSeconds };
    }

    // Filter timestamps within window
    const recent = bucket.timestamps.filter(t => (now - t) < windowMs);

    if (recent.length >= maxAttempts) {
      if (lockoutMs > 0) {
        const nextLock = now + lockoutMs;
        this._writeBucket(key, recent, nextLock, now);
        return {
          allowed: false,
          remaining: 0,
          retryAfterSeconds: Math.ceil(lockoutMs / 1000)
        };
      }
      this._writeBucket(key, recent, 0, now);
      const oldestInWindow = recent[0];
      const retryAfterSeconds = Math.ceil((windowMs - (now - oldestInWindow)) / 1000);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.max(1, retryAfterSeconds)
      };
    }

    // Record this attempt
    recent.push(now);
    this._writeBucket(key, recent, 0, now);

    return {
      allowed: true,
      remaining: maxAttempts - recent.length,
      retryAfterSeconds: 0
    };
  }

  /**
   * Reset rate limit bucket on successful action
   * @param {string} key
   */
  reset(key) {
    this.hits.delete(key);
    this.locks.delete(key);
    if (this.db) {
      try {
        this._dbRun('DELETE FROM rate_limits WHERE bucket_key = ?', [key]);
      } catch (_) {}
    }
  }

  /**
   * Prune expired buckets
   */
  cleanup() {
    const now = Date.now();
    for (const [key, lock] of this.locks.entries()) {
      if (lock.lockedUntil <= now) this.locks.delete(key);
    }
    for (const [key, timestamps] of this.hits.entries()) {
      // Keep only timestamps from last 1 hour
      const valid = timestamps.filter(t => (now - t) < 60 * 60 * 1000);
      if (valid.length === 0) {
        this.hits.delete(key);
      } else {
        this.hits.set(key, valid);
      }
    }
    if (this.db) {
      try {
        const cutoff = now - (60 * 60 * 1000);
        this._dbRun('DELETE FROM rate_limits WHERE updated_at < ? AND locked_until <= ?', [cutoff, now]);
      } catch (_) {}
    }
  }
}

const rateLimiter = new RateLimiter();

module.exports = { RateLimiter, rateLimiter };
