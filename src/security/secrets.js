// ============================================================================
// TripMozy Cryptographic & Secrets Management Helper
// Eliminates hardcoded secrets, provides timing-safe HMAC tokens,
// salted scrypt password hashing, and HMAC-protected OTP digests.
// ============================================================================

const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');

const BCRYPT_COST = 12;

const ephemeralSecrets = Object.create(null);
const warnedMissing = new Set();

function warnMissingOnce(envKey) {
  if (warnedMissing.has(envKey)) return;
  warnedMissing.add(envKey);
  if (process.env.NODE_ENV !== 'test' && !process.env.NODE_TEST_CONTEXT) {
    console.warn(
      `[TripMozy Security Warning] Environment variable ${envKey} is not set. Using ephemeral per-process CSPRNG key; configure ${envKey} in environment variables for persistent cross-instance sessions and tokens.`
    );
  }
}

function getManagedSecret(envKey) {
  const configured = (process.env[envKey] || '').trim();
  if (configured) return configured;

  if (process.env.STRICT_SECURITY_SECRETS === 'true') {
    throw new Error(`Missing required security environment variable: ${envKey}`);
  }

  if (!ephemeralSecrets[envKey]) {
    warnMissingOnce(envKey);
    ephemeralSecrets[envKey] = crypto.randomBytes(32).toString('hex');
  }
  return ephemeralSecrets[envKey];
}

function getSessionSecret() {
  return getManagedSecret('SESSION_SECRET');
}

function getActionSecret() {
  return getManagedSecret('ACTION_SECRET');
}

function getCronSecret() {
  return getManagedSecret('CRON_SECRET');
}

function getWhatsappAppSecret() {
  return getManagedSecret('WHATSAPP_APP_SECRET');
}

function getPaymentKeyId(override = null) {
  const val = override || process.env.PAYMENT_PROVIDER_KEY_ID || process.env.RAZORPAY_KEY_ID || '';
  return String(val).trim() || null;
}

function getPaymentKeySecret(override = null) {
  const val = override || process.env.PAYMENT_PROVIDER_KEY_SECRET || process.env.RAZORPAY_KEY_SECRET || '';
  return String(val).trim() || null;
}

function getPaymentWebhookSecret(override = null) {
  const val = override || process.env.PAYMENT_WEBHOOK_SECRET || '';
  return String(val).trim() || null;
}

function getGmailAppPassword(override = null) {
  const val = override || process.env.GMAIL_APP_PASSWORD || '';
  return String(val).trim() || null;
}

function getAdminBootstrapPassword() {
  const val = process.env.ADMIN_BOOTSTRAP_PASSWORD || process.env.ADMIN_PASSWORD || '';
  return String(val).trim() || null;
}

function getAdminBootstrapPasswordHash() {
  const val = process.env.ADMIN_PASSWORD_HASH || '';
  return String(val).trim() || null;
}

function safeTimingEqualStr(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function signPayloadToken(payloadObj, secret = getActionSecret()) {
  const pStr = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(pStr).digest('hex');
  return `${pStr}.${sig}`;
}

function verifyPayloadToken(rawToken, secret = getActionSecret(), { expectedType = null, allowExpired = false } = {}) {
  if (!rawToken || typeof rawToken !== 'string' || !rawToken.includes('.')) return null;
  const parts = rawToken.split('.');
  if (parts.length !== 2) return null;
  const [pStr, sig] = parts;
  if (!pStr || !sig) return null;

  const expectedSig = crypto.createHmac('sha256', secret).update(pStr).digest('hex');
  if (!safeTimingEqualStr(sig, expectedSig)) return null;

  try {
    const payload = JSON.parse(Buffer.from(pStr, 'base64url').toString('utf8'));
    if (!payload || typeof payload !== 'object') return null;
    if (expectedType && payload.type !== expectedType) return null;
    if (!allowExpired && payload.exp && Date.now() > Number(payload.exp)) return null;
    return payload;
  } catch (_) {
    return null;
  }
}

function hashPasswordBcrypt(password) {
  const clean = String(password || '').trim();
  if (!clean) throw new Error('Password cannot be empty');
  return bcrypt.hashSync(clean, BCRYPT_COST);
}

function hashPasswordScrypt(password) {
  const clean = String(password || '').trim();
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(clean, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifyPasswordHash(password, storedHash) {
  if (!password || !storedHash || typeof storedHash !== 'string') {
    return { valid: false, needsRehash: false };
  }
  const clean = String(password).trim();
  const hashStr = storedHash.trim();

  if (/^\$2[aby]\$\d{2}\$/.test(hashStr)) {
    try {
      return { valid: bcrypt.compareSync(clean, hashStr), needsRehash: false };
    } catch (_) {
      return { valid: false, needsRehash: false };
    }
  }

  if (hashStr.startsWith('scrypt$')) {
    const parts = hashStr.split('$');
    if (parts.length !== 3) return { valid: false, needsRehash: false };
    const [, salt, expectedHex] = parts;
    if (!salt || !expectedHex) return { valid: false, needsRehash: false };
    try {
      const derived = crypto.scryptSync(clean, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
      return { valid: safeTimingEqualStr(derived, expectedHex), needsRehash: false };
    } catch (_) {
      return { valid: false, needsRehash: false };
    }
  }

  // Legacy SHA-256 hex digest compatibility: verify timing-safely and signal transparent rehash
  if (/^[a-f0-9]{64}$/i.test(hashStr)) {
    const legacyDigest = crypto.createHash('sha256').update(clean).digest('hex');
    const valid = safeTimingEqualStr(legacyDigest.toLowerCase(), hashStr.toLowerCase());
    return { valid, needsRehash: valid };
  }

  return { valid: false, needsRehash: false };
}

function hashOtpCode(identifier, otpCode, purpose = 'auth') {
  const cleanId = String(identifier || '').trim().toLowerCase();
  const cleanCode = String(otpCode || '').trim();
  const digest = crypto
    .createHmac('sha256', getSessionSecret())
    .update(`otp:${purpose}:${cleanId}:${cleanCode}`)
    .digest('hex');
  return `hmac$${digest}`;
}

function verifyOtpHash(identifier, otpCode, storedDigest, purpose = 'auth') {
  if (!identifier || !otpCode || !storedDigest) return false;
  if (!String(storedDigest).startsWith('hmac$')) return false;
  const expected = hashOtpCode(identifier, otpCode, purpose);
  return safeTimingEqualStr(expected, String(storedDigest));
}

module.exports = {
  getSessionSecret,
  getActionSecret,
  getCronSecret,
  getWhatsappAppSecret,
  getPaymentKeyId,
  getPaymentKeySecret,
  getPaymentWebhookSecret,
  getGmailAppPassword,
  getAdminBootstrapPassword,
  getAdminBootstrapPasswordHash,
  safeTimingEqualStr,
  signPayloadToken,
  verifyPayloadToken,
  hashPassword: hashPasswordBcrypt,
  hashPasswordBcrypt,
  hashPasswordScrypt,
  verifyPasswordHash,
  hashOtpCode,
  verifyOtpHash
};
