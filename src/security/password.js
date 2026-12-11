// ============================================================================
// TripMozy Password Hashing & Verification (Salted scrypt + Legacy SHA-256)
// ============================================================================

const crypto = require('node:crypto');

const SCRYPT_KEYLEN = 64;

function hashPassword(plainPassword) {
  const clean = String(plainPassword || '').trim();
  if (clean.length < 6) {
    throw new Error('Password must be at least 6 characters long');
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(clean, salt, SCRYPT_KEYLEN).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifyPassword(plainPassword, storedHash) {
  const clean = String(plainPassword || '').trim();
  if (!clean || !storedHash || typeof storedHash !== 'string') {
    return { valid: false, needsRehash: false };
  }

  if (storedHash.startsWith('scrypt$')) {
    const parts = storedHash.split('$');
    if (parts.length !== 3) return { valid: false, needsRehash: false };
    const [, salt, hexDigest] = parts;
    try {
      const expected = Buffer.from(hexDigest, 'hex');
      const actual = crypto.scryptSync(clean, salt, expected.length);
      if (actual.length !== expected.length) return { valid: false, needsRehash: false };
      return { valid: crypto.timingSafeEqual(actual, expected), needsRehash: false };
    } catch (_) {
      return { valid: false, needsRehash: false };
    }
  }

  // Legacy unsalted SHA-256 compatibility for pre-existing database rows (upgrades to scrypt upon login)
  if (/^[a-f0-9]{64}$/i.test(storedHash)) {
    const shaHex = crypto.createHash('sha256').update(clean).digest('hex');
    const actual = Buffer.from(shaHex, 'hex');
    const expected = Buffer.from(storedHash.toLowerCase(), 'hex');
    const match = actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
    return { valid: match, needsRehash: match };
  }

  return { valid: false, needsRehash: false };
}

module.exports = {
  hashPassword,
  verifyPassword
};
