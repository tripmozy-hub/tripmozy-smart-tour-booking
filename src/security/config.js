// ============================================================================
// TripMozy Security Configuration & Environment Validation
// Centralizes secrets, payment keys, and production guardrails
// ============================================================================

const crypto = require('node:crypto');

// Ephemeral per-process fallback for local dev/test only (never static predictable secrets in production)
const EPHEMERAL_DEV_SECRETS = new Map();

function isTestRuntime() {
  return Boolean(
    process.env.NODE_ENV === 'test' ||
    process.env.NODE_TEST_CONTEXT ||
    (Array.isArray(process.execArgv) && process.execArgv.includes('--test'))
  );
}

function isProductionRuntime() {
  if (isTestRuntime()) return false;
  return (
    process.env.NODE_ENV === 'production' ||
    process.env.VERCEL_ENV === 'production'
  );
}

function getSecret(envName, { devFallback = null, allowEphemeral = true } = {}) {
  const raw = process.env[envName];
  if (raw && String(raw).trim().length > 0) {
    return String(raw).trim();
  }
  if (isProductionRuntime()) {
    throw new Error(`[TripMozy Security] Missing required production environment variable: ${envName}`);
  }
  if (devFallback && isTestRuntime()) {
    // Keep deterministic dev/test fallback only when explicitly needed for unit tests across instances
    return devFallback;
  }
  if (devFallback && !isProductionRuntime()) {
    return devFallback;
  }
  if (allowEphemeral) {
    if (!EPHEMERAL_DEV_SECRETS.has(envName)) {
      EPHEMERAL_DEV_SECRETS.set(envName, crypto.randomBytes(32).toString('hex'));
    }
    return EPHEMERAL_DEV_SECRETS.get(envName);
  }
  return '';
}

function getSessionSecret() {
  return getSecret('SESSION_SECRET', {
    devFallback: 'tripmozy_dev_session_secret_non_prod_only'
  });
}

function getActionSecret() {
  return getSecret('ACTION_SECRET', {
    devFallback: 'tripmozy_dev_action_secret_non_prod_only'
  });
}

function getCronSecret() {
  return getSecret('CRON_SECRET', {
    devFallback: 'tripmozy_dev_cron_secret_non_prod_only'
  });
}

function getRazorpayConfig() {
  const isPaused = process.env.PAYMENT_GATEWAY_PAUSED !== 'false';
  const keyId = (process.env.PAYMENT_PROVIDER_KEY_ID || process.env.RAZORPAY_KEY_ID || '').trim();
  const keySecret = (process.env.PAYMENT_PROVIDER_KEY_SECRET || process.env.RAZORPAY_KEY_SECRET || '').trim();
  const webhookSecret = (process.env.PAYMENT_WEBHOOK_SECRET || process.env.RAZORPAY_WEBHOOK_SECRET || '').trim();
  const isTestMode = keyId.startsWith('rzp_test_') || isPaused;

  return {
    isPaused,
    isTestMode,
    provider: isPaused ? 'demo' : 'razorpay',
    keyId: keyId || (isPaused ? 'rzp_test_demo_paused' : ''),
    keySecret,
    webhookSecret
  };
}

function validateStartupConfig() {
  const warnings = [];
  const errors = [];

  if (isProductionRuntime()) {
    for (const key of ['SESSION_SECRET', 'ACTION_SECRET', 'CRON_SECRET']) {
      if (!process.env[key] || String(process.env[key]).trim().length < 16) {
        errors.push(`Production environment variable ${key} must be set (min 16 chars).`);
      }
    }
    const rzp = getRazorpayConfig();
    if (!rzp.isPaused && (!rzp.keyId || !rzp.keySecret)) {
      errors.push('Live Razorpay mode enabled (PAYMENT_GATEWAY_PAUSED=false) without RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET.');
    }
    if (process.env.VERCEL && !process.env.TURSO_DATABASE_URL && !process.env.KV_REST_API_URL) {
      warnings.push('Vercel serverless detected without TURSO_DATABASE_URL or KV_REST_API_URL; local /tmp SQLite storage is ephemeral.');
    }
  }

  return {
    ok: errors.length === 0,
    isProduction: isProductionRuntime(),
    isTest: isTestRuntime(),
    warnings,
    errors
  };
}

module.exports = {
  isTestRuntime,
  isProductionRuntime,
  getSecret,
  getSessionSecret,
  getActionSecret,
  getCronSecret,
  getRazorpayConfig,
  validateStartupConfig
};
