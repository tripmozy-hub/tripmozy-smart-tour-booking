// ============================================================================
// TripMozy Security Suite: HTTP Security Headers & Origin Validation
// Defense-in-depth: HSTS, Clickjacking, MIME-sniffing, CSP & Strict CORS
// ============================================================================

const BASE_ALLOWED_ORIGIN_PATTERNS = [
  /^https:\/\/(?:[a-zA-Z0-9-]+\.)?tripmozy\.com$/,
  /^https:\/\/(?:[a-zA-Z0-9-]+\.)?tripmozy-smart-tour-booking\.vercel\.app$/,
  /^https:\/\/tripmozy-smart-tour-booking\.vercel\.app$/,
  /^http:\/\/localhost(?::\d+)?$/,
  /^http:\/\/127\.0\.0\.1(?::\d+)?$/
];

const CSP_HEADER_VALUE = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://cdn.tailwindcss.com https://cdnjs.cloudflare.com https://checkout.razorpay.com https://*.razorpay.com https://unpkg.com https://cdn.jsdelivr.net",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com https://unpkg.com",
  "font-src 'self' data: https://fonts.gstatic.com https://cdnjs.cloudflare.com",
  "img-src 'self' data: blob: https:",
  "connect-src 'self' https://*.razorpay.com https://checkout.razorpay.com https://api.geoapify.com https://nominatim.openstreetmap.org https://router.project-osrm.org https://*.tile.openstreetmap.org https://generativelanguage.googleapis.com",
  "worker-src 'self'",
  "manifest-src 'self'",
  "frame-src 'self' blob: data: https://api.razorpay.com https://checkout.razorpay.com https://*.razorpay.com",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'"
].join('; ') + ';';

function getConfiguredOrigins() {
  const raw = (process.env.ALLOWED_ORIGINS || '').trim();
  if (!raw) return [];
  return raw.split(',').map(s => s.trim().replace(/\/$/, '')).filter(Boolean);
}

/**
 * Check if an HTTP Origin header is permitted
 * @param {string} origin
 * @returns {boolean}
 */
function isOriginAllowed(origin) {
  if (!origin || typeof origin !== 'string') return false;
  const cleanOrigin = origin.trim().replace(/\/$/, '');
  if (BASE_ALLOWED_ORIGIN_PATTERNS.some(regex => regex.test(cleanOrigin))) {
    return true;
  }
  return getConfiguredOrigins().includes(cleanOrigin);
}

/**
 * Check if request comes from HTTPS / Vercel TLS termination
 */
function isSecureRequest(req) {
  if (!req) return Boolean(process.env.VERCEL);
  const proto = String(req.headers?.['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return Boolean(req.connection?.encrypted || req.socket?.encrypted || proto === 'https' || process.env.VERCEL);
}

/**
 * Validate Origin/Referer on cookie-authenticated state-changing requests (CSRF mitigation)
 */
function isSameOriginMutation(req) {
  const origin = req.headers?.['origin'];
  if (origin) {
    return isOriginAllowed(origin);
  }
  const referer = req.headers?.['referer'];
  if (referer) {
    try {
      const refOrigin = new URL(referer).origin;
      return isOriginAllowed(refOrigin);
    } catch (_) {
      return false;
    }
  }
  // Non-browser API/test clients with no Origin/Referer rely on Bearer/signed tokens rather than implicit browser cookies
  return true;
}

/**
 * Apply hardened security and CORS headers to outgoing HTTP response
 * @param {http.IncomingMessage} req
 * @param {http.ServerResponse} res
 */
function applySecurityHeaders(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self)');

  if (isSecureRequest(req)) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }

  res.setHeader('Content-Security-Policy', CSP_HEADER_VALUE);

  const origin = req.headers?.['origin'];
  res.setHeader('Vary', 'Origin');
  if (origin && isOriginAllowed(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  }
  // Never emit Access-Control-Allow-Origin: * when Origin is absent or untrusted

  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With, X-Request-Token, X-Cron-Secret');
}

module.exports = {
  applySecurityHeaders,
  isOriginAllowed,
  isSecureRequest,
  isSameOriginMutation,
  CSP_HEADER_VALUE
};
