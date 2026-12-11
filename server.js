// ============================================================================
// TripMozy Smart Tour Booking Marketplace - Production Server
// Serves customer booking, vendor dashboard, API endpoints & legacy trip planner
// ============================================================================

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

// Load environment variables from .env
const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath)) {
  if (typeof process.loadEnvFile === 'function') {
    try { process.loadEnvFile(envPath); } catch (_) {}
  }
  try {
    const envContent = fs.readFileSync(envPath, 'utf8');
    envContent.split(/\r?\n/).forEach(line => {
      const match = line.match(/^\s*([\w.-]+)\s*=\s*(.*)?\s*$/);
      if (match) {
        const key = match[1];
        let val = (match[2] || '').trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        }
        if (!process.env[key]) {
          process.env[key] = val;
        }
      }
    });
  } catch (_) {}
}


const { TripMozyDatabase } = require('./src/db/database');
const { RemoteSyncManager } = require('./src/db/remote-sync');
const { ROLES, SecurityContext } = require('./src/auth/roles');
const { PropertyService } = require('./src/onboarding/property-service');
const { loadCatalogIntoDb, seedCoreTourOperators } = require('./src/onboarding/catalog-loader');
const { RequestService } = require('./src/requests/request-service');
const { VendorService } = require('./src/vendor/vendor-service');
const { InventoryHoldEngine } = require('./src/booking/inventory-hold-engine');
const { BookingService } = require('./src/booking/booking-service');
const { PaymentGatewayAdapter } = require('./src/payments/payment-gateway-adapter');
const { NotificationService } = require('./src/notifications/notification-service');
const { AdminService } = require('./src/admin/admin-service');
const { AuthService } = require('./src/auth/auth-service');
const { CaptainService } = require('./src/captain/captain-service');
const { PackageService } = require('./src/vendor/package-service');
const { applySecurityHeaders } = require('./src/security/headers');
const { rateLimiter } = require('./src/security/rate-limiter');
const { getActionSecret, getCronSecret, getRazorpayConfig, validateStartupConfig } = require('./src/security/config');
const { generateReceiptPdfBuffer, buildReceiptModel } = require('./src/receipt/pdf-receipt-generator');
const { getReleaseInfo, renderManifestJson, renderServiceWorkerJs } = require('./src/pwa/pwa-assets');

const startupValidation = validateStartupConfig();
if (!startupValidation.ok) {
  console.error('[TripMozy Startup Config Errors]', startupValidation.errors.join(' | '));
}
if (startupValidation.warnings.length > 0) {
  console.warn('[TripMozy Startup Config Warnings]', startupValidation.warnings.join(' | '));
}

const PORT = process.env.PORT || 8080;
let DB_PATH = process.env.DATABASE_FILE || path.join(__dirname, 'tripmozy.db');

// Vercel Serverless environment handling: copy db to /tmp for writable SQLite access
if (process.env.VERCEL) {
  const tmpDb = path.join('/tmp', 'tripmozy.db');
  try {
    if (!fs.existsSync(tmpDb)) {
      const sourceDb = path.join(__dirname, 'tripmozy.db');
      if (fs.existsSync(sourceDb)) {
        fs.copyFileSync(sourceDb, tmpDb);
      }
    }
  } catch (e) {
    console.error('[TripMozy Vercel] DB copy error:', e.message);
  }
  DB_PATH = tmpDb;
}

// Initialize database & shared remote serverless sync engine
const db = new TripMozyDatabase(DB_PATH);
const remoteSync = new RemoteSyncManager(db);

// Initialize services
const propService = new PropertyService(db);
const notifService = new NotificationService(db);
const authService = new AuthService(db, notifService);
const reqService = new RequestService(db, notifService);
const vendorService = new VendorService(db, notifService);
const holdEngine = new InventoryHoldEngine(db);
const bookingService = new BookingService(db);
const rzpStartup = getRazorpayConfig();
const paymentAdapter = new PaymentGatewayAdapter(db, {
  provider: rzpStartup.provider,
  keyId: rzpStartup.keyId,
  keySecret: rzpStartup.keySecret,
  webhookSecret: rzpStartup.webhookSecret,
  isTestMode: rzpStartup.isTestMode
});
const adminService = new AdminService(db);
const captainService = new CaptainService(db, notifService);
const packageService = new PackageService(db);

// System Admin Context
const systemAdminContext = new SecurityContext({
  user: { id: '00000000-0000-0000-0000-000000000001', email: 'system@tripmozy.com', role: ROLES.ADMIN },
  role: ROLES.ADMIN
});

// Load verified properties catalog on startup if empty (never duplicate initial seed to remote oplog)
db.withSuppressedTracking(() => {
  const propCount = db.queryOne('SELECT COUNT(*) as count FROM properties').count;
  if (propCount === 0) {
    const catalogCandidates = [
      path.join(__dirname, 'tripmozy_hotels.json'),
      'C:\\Users\\user\\Documents\\GitHub\\AI-TRIP-PLANNER\\tripmozy_hotels.json',
      'C:\\Users\\user\\.gemini\\antigravity\\scratch\\ai-trip-planner\\tripmozy_hotels.json'
    ];
    for (const p of catalogCandidates) {
      if (fs.existsSync(p)) {
        console.log(`[TripMozy] Onboarding verified property network from: ${p}`);
        loadCatalogIntoDb(db, p);
        break;
      }
    }
  }

  // Ensure all core tour operators and fleet profiles exist permanently
  try {
    seedCoreTourOperators(db);
  } catch (err) {
    console.error('[TripMozy] Error seeding core tour operators:', err.message);
  }
});

// Background Cron: Release expired inventory holds every 60 seconds (disabled in serverless environments)
if (!process.env.VERCEL && !process.env.AWS_LAMBDA_FUNCTION_NAME && process.env.NODE_ENV !== 'test') {
  const cronTimer = setInterval(() => {
    try {
      if (!db || !db.db) return;
      const res = holdEngine.releaseExpiredHolds();
      if (res.releasedCount > 0) {
        console.log(`[TripMozy Cron] Released ${res.releasedCount} expired inventory holds`);
      }
    } catch (err) {
      if (String(err?.message || '').includes('not open')) return;
      console.error('[TripMozy Cron Error]', err.message);
    }
  }, 60 * 1000);
  if (typeof cronTimer.unref === 'function') cronTimer.unref();
}

// Path to static assets directory
const TRIP_PLANNER_DIR = process.env.TRIP_PLANNER_DIR || path.join(__dirname, 'public');

const appHandler = async (req, res) => {
  const reqHost = req.headers['host'] || 'localhost:8080';
  const reqProto = req.headers['x-forwarded-proto'] || (req.connection && req.connection.encrypted ? 'https' : 'http');
  const baseUrl = process.env.BASE_URL || process.env.APP_BASE_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : (process.env.VERCEL ? 'https://tripmozy-smart-tour-booking.vercel.app' : `${reqProto}://${reqHost}`));

  const reqUrl = new URL(req.url, baseUrl);
  let pathname = reqUrl.searchParams.get('__url') || req.headers['x-matched-path'] || reqUrl.pathname;
  if (pathname.includes('?')) {
    pathname = pathname.split('?')[0];
  }
  const method = req.method;

  // Apply defense-in-depth security headers (HSTS, clickjacking, MIME sniffing, CSP) & dynamic CORS
  applySecurityHeaders(req, res);

  if (method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  // Canonical Redirect: If accessed via preview deployment hash URL, redirect to canonical production domain
  if (reqHost.includes('-tripmozy.vercel.app') && !reqHost.startsWith('tripmozy-smart-tour-booking.vercel.app')) {
    const prodUrl = `https://tripmozy-smart-tour-booking.vercel.app${req.url}`;
    res.writeHead(301, { Location: prodUrl });
    res.end();
    return;
  }

  const needsRemoteDbSync = remoteSync.isEnabled() && ((pathname.startsWith('/api/') && pathname !== '/api/pwa-version') || pathname === '/action' || pathname === '/health');
  let responseDone = null;
  if (needsRemoteDbSync) {
    let resolveResponseDone;
    responseDone = new Promise(resolve => { resolveResponseDone = resolve; });
    const origEnd = res.end.bind(res);
    let ended = false;
    res.once('close', resolveResponseDone);
    res.end = function (...endArgs) {
      if (ended) return res;
      ended = true;
      if (db.hasPendingWrites()) {
        remoteSync.flushWrites()
          .catch(err => console.error('[TripMozy RemoteSync Flush Error]', err.message))
          .finally(() => {
            try { origEnd(...endArgs); } finally { resolveResponseDone(); }
          });
      } else {
        try { origEnd(...endArgs); } finally { resolveResponseDone(); }
      }
      return res;
    };
    await remoteSync.pullLatest();
  }

  try {
    await dispatchRequest(req, res, { reqHost, reqProto, baseUrl, reqUrl, pathname, method });
  } catch (err) {
    console.error('[TripMozy Request Error]', err.stack || err.message);
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message || 'Internal Server Error' }));
    } else if (!res.writableEnded) {
      res.end();
    }
  }
  if (responseDone) {
    await responseDone;
  }
};

const dispatchRequest = async (req, res, { reqHost, reqProto, baseUrl, reqUrl, pathname, method }) => {

  // Helper for JSON responses
  const sendJson = (statusCode, data) => {
    res.writeHead(statusCode, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
  };

  // Helper for HTML responses
  const sendHtml = (filePath) => {
    fs.readFile(filePath, 'utf8', (err, content) => {
      if (err) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('File Not Found');
      } else {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(content);
      }
    });
  };

  // Client IP extraction helper
  const getClientIp = () => {
    const xff = req.headers['x-forwarded-for'];
    if (xff) return xff.split(',')[0].trim();
    return req.socket?.remoteAddress || req.connection?.remoteAddress || '127.0.0.1';
  };

  // Auth token extraction helper (Header, role-isolated Cookie, or Query Auth)
  const readCookieValue = (name) => {
    const cookieHeader = req.headers['cookie'] || '';
    const match = cookieHeader.match(new RegExp(`(^|;\\s*)${name}=([^;]*)`));
    return match ? decodeURIComponent(match[2]).trim() : '';
  };

  const resolveRequestPortal = (portalHint = null) => {
    if (portalHint) return portalHint === 'captain' ? 'cab_captain' : portalHint;
    const qPortal = (reqUrl.searchParams.get('portal') || '').trim().toLowerCase();
    if (qPortal === 'vendor' || qPortal === 'admin' || qPortal === 'customer') return qPortal;
    if (qPortal === 'cab_captain' || qPortal === 'captain') return 'cab_captain';
    if (pathname.startsWith('/api/vendor/')) return 'vendor';
    if (pathname.startsWith('/api/captain/')) return 'cab_captain';
    if (pathname.startsWith('/api/admin/')) return 'admin';
    if (pathname.startsWith('/api/customer/')) return 'customer';
    return null;
  };

  const getAuthToken = (portalHint = null) => {
    const authHeader = req.headers['authorization'] || '';
    let token = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (token) return token;

    const portal = resolveRequestPortal(portalHint);
    if (portal === 'vendor') {
      token = readCookieValue('tm_vendor_session_token');
    } else if (portal === 'cab_captain') {
      token = readCookieValue('tm_captain_session_token');
    } else if (portal === 'admin') {
      token = readCookieValue('tm_admin_session_token');
    } else if (portal === 'customer') {
      token = readCookieValue('tm_session_token');
    } else {
      const activePortal = readCookieValue('tm_active_portal');
      const orderedCookies = activePortal === 'vendor'
        ? ['tm_vendor_session_token', 'tm_session_token', 'tm_captain_session_token', 'tm_admin_session_token']
        : activePortal === 'cab_captain'
          ? ['tm_captain_session_token', 'tm_session_token', 'tm_vendor_session_token', 'tm_admin_session_token']
          : activePortal === 'admin'
            ? ['tm_admin_session_token', 'tm_session_token', 'tm_vendor_session_token', 'tm_captain_session_token']
            : ['tm_session_token', 'tm_vendor_session_token', 'tm_captain_session_token', 'tm_admin_session_token'];
      for (const cName of orderedCookies) {
        token = readCookieValue(cName);
        if (token) break;
      }
    }
    if (!token) {
      const qAuth = reqUrl.searchParams.get('auth');
      if (qAuth) token = qAuth.trim();
    }
    return token;
  };

  const isHttpsReq = reqProto === 'https' || Boolean(process.env.VERCEL);

  const buildSessionCookies = (role, sessionToken) => {
    if (!sessionToken) return [];
    const secFlag = isHttpsReq ? '; Secure' : '';
    const attrs = `Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${secFlag}`;
    const portalFlag = `tm_active_portal=${encodeURIComponent(role || 'customer')}; ${attrs}`;
    if (role === 'vendor') {
      return [`tm_vendor_session_token=${sessionToken}; ${attrs}`, portalFlag];
    }
    if (role === 'cab_captain') {
      return [`tm_captain_session_token=${sessionToken}; ${attrs}`, portalFlag];
    }
    if (role === 'admin') {
      return [
        `tm_admin_session_token=${sessionToken}; ${attrs}`,
        `tm_session_token=${sessionToken}; ${attrs}`,
        portalFlag
      ];
    }
    return [`tm_session_token=${sessionToken}; ${attrs}`, portalFlag];
  };

  const getValidatedAdminSession = () => {
    const token = getAuthToken('admin');
    if (!token) return null;
    const session = authService.validateSession(token);
    if (!session || !session.authenticated || session.role !== 'admin') return null;
    return new SecurityContext({
      user: { id: session.user?.id || 'admin', email: session.user?.email || 'tripmozy@gmail.com', role: ROLES.ADMIN },
      role: ROLES.ADMIN
    });
  };

  // Strict Admin Context Validator: Ensures private admin endpoints cannot be accessed without valid session
  const verifyAdminAuth = () => {
    const token = getAuthToken('admin');
    if (!token) {
      sendJson(401, { error: 'Administrator authorization required. Please sign in.' });
      return null;
    }
    const session = authService.validateSession(token);
    if (!session || !session.authenticated || session.role !== 'admin') {
      sendJson(403, { error: 'Access Denied: Administrator privileges required.' });
      return null;
    }
    return new SecurityContext({
      user: { id: session.user?.id || 'admin', email: session.user?.email || 'tripmozy@gmail.com', role: ROLES.ADMIN },
      role: ROLES.ADMIN
    });
  };

  const verifyRoleAuth = (allowedRoles, portalHint = null) => {
    const token = getAuthToken(portalHint);
    if (!token) {
      sendJson(401, { error: 'Authentication required. Please sign in.' });
      return null;
    }
    const session = authService.validateSession(token);
    if (!session || !session.authenticated) {
      sendJson(401, { error: 'Invalid or expired session. Please sign in again.' });
      return null;
    }
    const allowed = Array.isArray(allowedRoles) ? allowedRoles : [allowedRoles];
    if (!allowed.includes(session.role)) {
      sendJson(403, { error: `Access denied. Insufficient permissions for role '${session.role}'.` });
      return null;
    }
    return {
      session,
      context: new SecurityContext({
        user: session.user,
        role: session.role,
        vendorId: session.vendorId || null,
        captainId: session.captainId || null
      })
    };
  };

  const verifySignedActionOrRequestToken = (rawTok, targetId = null) => {
    if (!rawTok || typeof rawTok !== 'string' || !rawTok.includes('.')) return null;
    try {
      const [pStr, sig] = rawTok.split('.');
      if (!pStr || !sig) return null;
      const secret = getActionSecret();
      const expected = crypto.createHmac('sha256', secret).update(pStr).digest('hex');
      const sigBuf = Buffer.from(sig);
      const expBuf = Buffer.from(expected);
      if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
      const decoded = JSON.parse(Buffer.from(pStr, 'base64url').toString('utf8'));
      if (!decoded) return null;
      if (targetId && targetId !== 'latest' && targetId !== 'undefined' && targetId !== 'null') {
        const matches = [decoded.reqId, decoded.ref, decoded.id, decoded.recId, decoded.bkgId, decoded.bkgRef, decoded.offId].includes(targetId);
        if (!matches) return null;
      }
      return decoded;
    } catch (_) {
      return null;
    }
  };

  // Operator-directory & cross-fleet switcher privilege is reserved strictly for amanvishwakarma8016@gmail.com
  const AMAN_OPERATOR_EMAIL = 'amanvishwakarma8016@gmail.com';

  const getAuthenticatedVendorSession = () => {
    const token = getAuthToken('vendor');
    if (!token) return null;
    try {
      const session = authService.validateSession(token);
      if (session && session.authenticated) {
        if (session.role === 'vendor' && session.vendorId) {
          vendorService.rehydrateVendorFromSession(session);
        }
        return session;
      }
    } catch (_) {}
    return null;
  };

  const isAmanVendorSession = (session) => {
    if (!session || !session.authenticated || session.role !== 'vendor') return false;
    const sessionEmail = (
      (session.user && session.user.email) ||
      (session.vendor && session.vendor.contactEmail) ||
      ''
    ).trim().toLowerCase();
    return sessionEmail === AMAN_OPERATOR_EMAIL;
  };

  // Helper to read JSON request body with DoS payload size limits
  const readBody = (callback) => {
    if (req.body !== undefined && req.body !== null) {
      if (typeof req.body === 'object') {
        return callback(null, req.body);
      }
      try {
        return callback(null, JSON.parse(req.body));
      } catch (err) {
        return callback(err);
      }
    }
    let body = '';
    let bytesRead = 0;
    const MAX_BODY_BYTES = 1024 * 1024; // 1MB payload limit (DoS protection)

    req.on('data', chunk => {
      bytesRead += chunk.length;
      if (bytesRead > MAX_BODY_BYTES) {
        res.writeHead(413, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Payload Too Large: maximum allowed body size is 1MB' }));
        req.destroy();
        return;
      }
      body += chunk;
    });

    req.on('end', () => {
      if (bytesRead > MAX_BODY_BYTES) return;
      try {
        const parsedData = body ? JSON.parse(body) : {};
        callback(null, parsedData);
      } catch (err) {
        callback(err);
      }
    });
  };

  // --------------------------------------------------------------------------
  // ROUTING: Customer UI & Partner Pages
  // --------------------------------------------------------------------------
  if (
    pathname === '/smart-tour-booking' ||
    pathname === '/smart-tour-booking.html'
  ) {
    sendHtml(path.join(__dirname, 'public', 'smart-tour-booking.html'));
    return;
  }

  if (pathname === '/smart-hotel-booking' || pathname === '/smart-hotel-booking.html') {
    sendHtml(path.join(__dirname, 'public', 'smart-hotel-booking.html'));
    return;
  }

  if (
    pathname === '/partner/dashboard' ||
    pathname === '/partner/requests' ||
    pathname === '/partner' ||
    pathname === '/vendor' ||
    pathname === '/vendor/dashboard' ||
    pathname === '/partner-dashboard' ||
    pathname === '/vendor-dashboard'
  ) {
    sendHtml(path.join(__dirname, 'public', 'partner-dashboard.html'));
    return;
  }

  if (pathname === '/pwa' || pathname === '/pwa.html') {
    sendHtml(path.join(__dirname, 'public', 'pwa.html'));
    return;
  }

  if (
    pathname === '/captain/dashboard' ||
    pathname === '/captain' ||
    pathname === '/captain/rides' ||
    pathname === '/captain-dashboard'
  ) {
    sendHtml(path.join(__dirname, 'public', 'captain-dashboard.html'));
    return;
  }

  // Common Unified Login Page (Customer, Cab Captain & Tour Operator Categories)
  if (
    pathname === '/login' ||
    pathname === '/signin' ||
    pathname === '/login.html' ||
    pathname === '/customer/login' ||
    pathname === '/customer-login' ||
    pathname === '/customer-login.html' ||
    pathname === '/partner/login' ||
    pathname === '/partner-login' ||
    pathname === '/partner-login.html' ||
    pathname === '/vendor/login' ||
    pathname === '/vendor-login' ||
    pathname === '/vendor-login.html' ||
    pathname === '/captain/login' ||
    pathname === '/captain-login'
  ) {
    sendHtml(path.join(__dirname, 'public', 'login.html'));
    return;
  }

  // Customer Booking Portal & Stay / Tour Offers Page
  if (
    pathname === '/booking' ||
    pathname === '/booking.html' ||
    pathname === '/my-booking' ||
    pathname.startsWith('/hotel-requests')
  ) {
    sendHtml(path.join(__dirname, 'public', 'customer-booking.html'));
    return;
  }

  // Secret Sovereign Admin Console (Not linked in public navigation)
  if (
    pathname === '/admin' ||
    pathname === '/admin.html' ||
    pathname === '/tripmozy-admin'
  ) {
    sendHtml(path.join(__dirname, 'public', 'admin.html'));
    return;
  }

  // --------------------------------------------------------------------------
  // ROUTING: WhatsApp & Email 1-Click Action Portal (No Login Required)
  // Vendors tap this link in Email or WhatsApp to Accept or Decline immediately
  // Resilient across cold-starts, serverless instances & environments
  // --------------------------------------------------------------------------
  if (pathname === '/action') {
    const rawParamToken = reqUrl.searchParams.get('token') || '';
    const action = reqUrl.searchParams.get('action'); // 'accept' | 'reject' | null
    const ACTION_SECRET = getActionSecret();

    let decoded = null;
    if (rawParamToken && rawParamToken.includes('.')) {
      try {
        const [pStr, sig] = rawParamToken.split('.');
        const expectedSig = crypto.createHmac('sha256', ACTION_SECRET).update(pStr).digest('hex');
        if (sig === expectedSig || (Buffer.byteLength(sig) === Buffer.byteLength(expectedSig) && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig)))) {
          decoded = JSON.parse(Buffer.from(pStr, 'base64url').toString('utf8'));
        }
      } catch (_) {}
    }

    const tokenHash = crypto.createHash('sha256').update(rawParamToken).digest('hex');
    const recIdFromDecoded = decoded ? decoded.recId : null;

    let recipient = db.queryOne(`
      SELECT r.*, req.request_reference, req.destination, req.check_in_date, req.check_out_date,
             req.nights, req.num_rooms, req.num_adults, req.total_budget_paise,
             req.status as req_status,
             p.name as property_name, p.city as property_city,
             v.business_name as vendor_business_name
      FROM booking_request_recipients r
      LEFT JOIN hotel_booking_requests req ON r.request_id = req.id
      LEFT JOIN properties p ON r.property_id = p.id
      LEFT JOIN vendor_accounts v ON r.vendor_id = v.id
      WHERE r.action_token_hash = ?
         OR r.id = ?
         OR (r.id = ? AND ? IS NOT NULL)
    `, [tokenHash, rawParamToken, recIdFromDecoded || '', recIdFromDecoded]);

    // Resilient serverless auto-rehydration if cryptographically verified token is used on a cold instance
    if (!recipient && decoded) {
      try {
        const expIso = new Date(decoded.exp || (Date.now() + 2 * 3600 * 1000)).toISOString();
        const p = decoded;

        // 1. Ensure core tour operators are seeded if vendor is missing
        if (p.venId && !db.queryOne('SELECT id FROM vendor_accounts WHERE id = ?', [p.venId])) {
          try { seedCoreTourOperators(db); } catch (_) {}
        }

        // 2. Ensure customer user profile exists without violating email uniqueness
        let cust = p.gem ? db.queryOne('SELECT id FROM user_profiles WHERE email = ?', [p.gem]) : null;
        let custId = cust ? cust.id : (p.cid || db.uuid());
        if (!cust) {
          try {
            db.execute(`
              INSERT INTO user_profiles (id, email, phone, role, display_name, status, is_phone_verified, is_email_verified)
              VALUES (?, ?, ?, 'customer', ?, 'active', 0, 0)
            `, [custId, p.gem || 'traveler@tripmozy.com', p.gph || '+919876543210', p.gnm || 'Verified Traveler']);
          } catch (_) {
            const fallbackCust = db.queryOne('SELECT id FROM user_profiles LIMIT 1');
            if (fallbackCust) custId = fallbackCust.id;
          }
        }

        // 3. Ensure request exists (handling reference uniqueness)
        let existingReq = db.queryOne('SELECT id FROM hotel_booking_requests WHERE id = ? OR request_reference = ?', [p.reqId, p.ref || '']);
        let effectiveReqId = existingReq ? existingReq.id : p.reqId;
        if (!existingReq) {
          db.execute(`
            INSERT INTO hotel_booking_requests (
              id, request_reference, customer_id, guest_name, guest_email, guest_phone,
              destination, check_in_date, check_out_date, nights, num_rooms, num_adults,
              total_budget_paise, status, expires_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'awaiting_responses', ?)
          `, [
            effectiveReqId, p.ref || `TM-REQ-AUTO-${Date.now()}`, custId, p.gnm || 'Verified Traveler',
            p.gem || 'traveler@tripmozy.com', p.gph || '+919876543210', p.dst || 'Destination',
            p.cin || '2026-12-01', p.cout || '2026-12-05', p.nts || 4, p.rms || 1, p.adt || 2,
            p.bgt || 3500000, expIso
          ]);
        }

        // 4. Ensure property exists
        let chosenPropId = p.propId;
        let existingProp = chosenPropId ? db.queryOne('SELECT id, name FROM properties WHERE id = ?', [chosenPropId]) : null;
        if (!existingProp && p.venId) {
          const vProp = db.queryOne("SELECT id, name FROM properties WHERE vendor_id = ? AND status = 'active' LIMIT 1", [p.venId]);
          if (vProp) {
            chosenPropId = vProp.id;
          } else {
            chosenPropId = chosenPropId || db.uuid();
            db.execute(`
              INSERT OR IGNORE INTO properties (
                id, vendor_id, name, slug, property_type, star_rating, description,
                address_line, city, state, pincode, country, status, inventory_mode
              ) VALUES (?, ?, ?, ?, 'hotel', 4.8, 'Verified Tour Fleet', 'Tour Operations Desk', ?, 'India', '110001', 'India', 'active', 'vendor_confirmed')
            `, [chosenPropId, p.venId, p.pnm || 'Verified Tour Fleet', `fleet-${p.venId.slice(0, 8)}-${Date.now()}`, p.dst || 'India']);
          }
        }

        // 5. Ensure room type and rate exist
        if (chosenPropId) {
          const room = db.queryOne('SELECT id FROM room_types WHERE property_id = ? AND is_active = 1 LIMIT 1', [chosenPropId]);
          if (!room) {
            const roomTypeId = db.uuid();
            db.execute(`
              INSERT INTO room_types (id, property_id, name, bed_type, max_adults, max_children, total_inventory, is_ac, is_active)
              VALUES (?, ?, 'Custom Tour Package', 'King', 4, 2, 20, 1, 1)
            `, [roomTypeId, chosenPropId]);
            const rateId = db.uuid();
            db.execute(`
              INSERT INTO room_rates (id, room_type_id, rate_plan_name, base_nightly_rate_paise, tax_rate_basis_points, meal_plan, is_active)
              VALUES (?, ?, 'Standard Package', 350000, 500, 'Breakfast Included', 1)
            `, [rateId, roomTypeId]);
          }
        }

        // 6. Ensure recipient exists
        db.execute(`
          INSERT OR IGNORE INTO booking_request_recipients (
            id, request_id, property_id, vendor_id, delivery_status, response_status,
            expires_at, action_token_hash
          ) VALUES (?, ?, ?, ?, 'delivered', 'pending', ?, ?)
        `, [p.recId, effectiveReqId, chosenPropId, p.venId, expIso, tokenHash]);

        recipient = db.queryOne(`
          SELECT r.*, req.request_reference, req.destination, req.check_in_date, req.check_out_date,
                 req.nights, req.num_rooms, req.num_adults, req.total_budget_paise,
                 req.status as req_status,
                 p.name as property_name, p.city as property_city,
                 v.business_name as vendor_business_name
          FROM booking_request_recipients r
          LEFT JOIN hotel_booking_requests req ON r.request_id = req.id
          LEFT JOIN properties p ON r.property_id = p.id
          LEFT JOIN vendor_accounts v ON r.vendor_id = v.id
          WHERE r.id = ?
        `, [p.recId]);
      } catch (rehErr) {
        console.error('[Action Token Rehydration Error]', rehErr.stack || rehErr.message);
      }
    }

    const actionBaseCss = `body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;padding:28px 16px;background:#F7F5F0;color:#14171C;margin:0;line-height:1.55;-webkit-font-smoothing:antialiased}.mast{text-align:center;margin:0 auto 14px;font-family:Georgia,serif;font-size:24px;font-weight:700;letter-spacing:-0.02em;color:#14171C}.mast span{color:#9E6B30}.card{background:#FFFFFF;border:1px solid #C9C2B4;border-top:3px solid #9E6B30;border-radius:3px;padding:30px 24px;max-width:460px;margin:12px auto;box-shadow:0 12px 32px rgba(20,23,28,0.08)}.card-center{text-align:center}.card.sage{border-top-color:#1B5E44}.card.crimson{border-top-color:#9B2C2C}.icon-box{width:48px;height:48px;border-radius:2px;margin:0 auto 16px;display:flex;align-items:center;justify-content:center;border:1px solid #E2DDD3;background:#F6EFE6;color:#7D5220}.icon-box.sage{background:#EBF3EF;border-color:rgba(27,94,68,0.28);color:#1B5E44}.icon-box.crimson{background:#FBF0F0;border-color:rgba(155,44,44,0.28);color:#9B2C2C}.badge{display:inline-block;padding:4px 10px;border-radius:2px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.08em;margin-bottom:12px;background:#F6EFE6;color:#7D5220;border:1px solid rgba(158,107,48,0.28)}.badge.crimson{background:#FBF0F0;color:#9B2C2C;border-color:rgba(155,44,44,0.28)}h2{font-family:Georgia,serif;font-size:26px;font-weight:600;margin:0 0 8px;color:#14171C}.ref{font-family:ui-monospace,SFMono-Regular,monospace;font-size:12px;color:#767B84;margin-bottom:18px}p{color:#484E57;font-size:14px;margin:0 0 12px}.detail{background:#F7F5F0;border:1px solid #E2DDD3;border-radius:2px;padding:14px 16px;text-align:left;font-size:13.5px;margin-bottom:18px}.row{display:flex;justify-content:space-between;gap:12px;padding:7px 0;border-bottom:1px solid #E2DDD3}.row:last-child{border:none}.lbl{color:#767B84;font-size:12.5px}.val{font-weight:700;text-align:right;font-variant-numeric:tabular-nums}.grid{display:grid;grid-template-columns:1fr 1fr;gap:12px;background:#F7F5F0;border:1px solid #E2DDD3;padding:14px;border-radius:2px;margin-bottom:18px;text-align:left}.grid-lbl{font-size:10px;font-weight:700;color:#767B84;text-transform:uppercase;letter-spacing:0.08em}.grid-val{font-size:14px;font-weight:700;margin-top:2px;color:#14171C;font-variant-numeric:tabular-nums}.actions{display:flex;flex-direction:column;gap:8px}.btn{display:block;text-align:center;text-decoration:none;padding:13px 18px;border-radius:2px;font-size:13.5px;font-weight:600;border:1px solid #14171C;background:#14171C;color:#F7F5F0}.btn-acc{background:#1B5E44;border-color:#1B5E44;color:#FFFFFF}.btn-rej{background:#FBF0F0;border-color:rgba(155,44,44,0.35);color:#9B2C2C}.btn-dash{background:#FFFFFF;border-color:#C9C2B4;color:#14171C}`;

    if (!recipient) {
      res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><link rel="icon" type="image/png" sizes="64x64" href="/images/tripmozy-logo.png"><link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png"><link rel="shortcut icon" href="/favicon.ico"><link rel="manifest" href="/manifest.webmanifest"><meta name="theme-color" content="#14171C"><title>TripMozy Action</title><style>${actionBaseCss}</style></head><body><div class="mast">Trip<span>Mozy</span> Partner</div><div class="card card-center crimson"><div class="icon-box crimson"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg></div><h2>Link Expired or Invalid</h2><p>This TripMozy action link is expired or has already been settled. Open your Partner Dispatch Desk to view active leads.</p><a href="/partner/dashboard" class="btn" style="margin-top:16px;">Open Partner Dashboard</a></div><script src="/assets/tripmozy-help.js" defer></script></body></html>`);
      return;
    }

    // Check 1: Expiration
    const isExpired = recipient.expires_at ? (new Date(recipient.expires_at) < new Date()) : false;
    if (isExpired) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><link rel="icon" type="image/png" sizes="64x64" href="/images/tripmozy-logo.png"><link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png"><link rel="shortcut icon" href="/favicon.ico"><link rel="manifest" href="/manifest.webmanifest"><meta name="theme-color" content="#14171C"><title>Request Expired | TripMozy</title><style>${actionBaseCss}</style></head><body><div class="mast">Trip<span>Mozy</span> Partner</div><div class="card card-center"><div class="icon-box"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg></div><div class="badge">Response Window Expired</div><h2>Tour Request Expired</h2><div class="ref">${recipient.request_reference || 'Tour Request'} · ${recipient.property_name || 'Verified Partner'}</div><p>The 2-hour response window for this tour request in <strong>${recipient.destination || 'Destination'}</strong> has expired.</p><a href="/partner/dashboard?vendorId=${recipient.vendor_id}" class="btn" style="margin-top:16px;">Open Tour Operator Dashboard</a></div><script src="/assets/tripmozy-help.js" defer></script></body></html>`);
      return;
    }

    // Check 2: Exclusivity — Check if already claimed by another partner
    const otherWinner = db.queryOne(`
      SELECT v.business_name, r.vendor_id
      FROM booking_request_recipients r
      JOIN vendor_accounts v ON r.vendor_id = v.id
      WHERE r.request_id = ? AND r.vendor_id != ? AND r.response_status = 'accepted'
      LIMIT 1
    `, [recipient.request_id, recipient.vendor_id]) || db.queryOne(`
      SELECT v.business_name, p.vendor_id
      FROM hotel_offers o
      JOIN properties p ON o.property_id = p.id
      JOIN vendor_accounts v ON p.vendor_id = v.id
      WHERE o.request_id = ? AND p.vendor_id != ?
      LIMIT 1
    `, [recipient.request_id, recipient.vendor_id]);

    const isClaimedByOther = (!!otherWinner || recipient.rejection_reason === 'accepted_by_other' || recipient.response_status === 'accepted_by_other' || recipient.req_status === 'offers_available' || recipient.req_status === 'booked') && recipient.response_status !== 'accepted';

    if (isClaimedByOther) {
      const partnerName = otherWinner?.business_name || 'Another Partner';
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><link rel="icon" type="image/png" sizes="64x64" href="/images/tripmozy-logo.png"><link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png"><link rel="shortcut icon" href="/favicon.ico"><link rel="manifest" href="/manifest.webmanifest"><meta name="theme-color" content="#14171C"><title>Accepted by Other Partner | TripMozy</title><style>${actionBaseCss}</style></head><body><div class="mast">Trip<span>Mozy</span> Partner</div><div class="card card-center crimson"><div class="icon-box crimson"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg></div><div class="badge crimson">Accepted by other partner</div><h2 style="color:#9B2C2C;">Request Already Claimed</h2><p>This tour request has already been claimed by another tour operator partner (<strong>${partnerName}</strong>) and is no longer available.</p><p style="font-size:12px;color:#767B84;">TripMozy exclusivity locks a brief to the first responding partner for rapid traveler turnaround.</p><a href="/partner/dashboard?vendorId=${recipient.vendor_id}" class="btn" style="margin-top:14px;">Open Tour Operator Dashboard</a></div><script src="/assets/tripmozy-help.js" defer></script></body></html>`);
      return;
    }

    // Check 3: Already accepted by THIS operator
    if (recipient.response_status === 'accepted') {
      const tourP = PricingEngine.calculateTourPricing(recipient.total_budget_paise);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><link rel="icon" type="image/png" sizes="64x64" href="/images/tripmozy-logo.png"><link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png"><link rel="shortcut icon" href="/favicon.ico"><link rel="manifest" href="/manifest.webmanifest"><meta name="theme-color" content="#14171C"><title>Quote Confirmed | TripMozy</title><style>${actionBaseCss}</style></head><body><div class="mast">Trip<span>Mozy</span> Partner</div><div class="card card-center sage"><div class="icon-box sage"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polyline points="20 6 9 17 4 12"/></svg></div><h2 style="color:#1B5E44;">You Have Accepted This Tour!</h2><div class="ref">${recipient.request_reference} · ${recipient.property_name}</div><div class="detail"><div class="row"><span class="lbl">Destination</span><span class="val">${recipient.destination}</span></div><div class="row"><span class="lbl">Tour Dates</span><span class="val">${recipient.check_in_date} &rarr; ${recipient.check_out_date} (${recipient.nights + 1}d / ${recipient.nights}n)</span></div><div class="row"><span class="lbl">Total Tour Package</span><span class="val" style="color:#1B5E44;">₹${tourP.totalTourINR.toLocaleString('en-IN')}</span></div><div class="row"><span class="lbl">Status</span><span class="val" style="color:#1B5E44;">Exclusively Assigned to You</span></div></div><p>Your tour package is currently presented exclusively to the traveler.</p><a href="/partner/dashboard?vendorId=${recipient.vendor_id}" class="btn btn-acc" style="margin-top:10px;">View in Partner Dashboard</a></div><script src="/assets/tripmozy-help.js" defer></script></body></html>`);
      return;
    }

    const budgetINR = (recipient.total_budget_paise / 100).toLocaleString('en-IN');

    // Handle instant Action: Accept
    if (action === 'accept') {
      try {
        const room = db.queryOne('SELECT rt.id FROM room_types rt JOIN room_rates rr ON rt.id = rr.room_type_id WHERE rt.property_id = ? AND rt.is_active=1 AND rr.is_active=1 LIMIT 1', [recipient.property_id]);
        const result = vendorService.acceptRequest({
          recipientId: recipient.id,
          roomTypeId: room ? room.id : null,
          customTotalPaise: recipient.total_budget_paise,
          actorContext: null
        });
        await notifService.waitForPendingDispatches();

        const tourP = result.tourPricing || PricingEngine.calculateTourPricing(recipient.total_budget_paise);

        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><link rel="icon" type="image/png" sizes="64x64" href="/images/tripmozy-logo.png"><link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png"><link rel="shortcut icon" href="/favicon.ico"><link rel="manifest" href="/manifest.webmanifest"><meta name="theme-color" content="#14171C"><title>Quote Sent | TripMozy</title><style>${actionBaseCss}</style></head><body><div class="mast">Trip<span>Mozy</span> Partner</div><div class="card card-center sage"><div class="icon-box sage"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polyline points="20 6 9 17 4 12"/></svg></div><h2 style="color:#1B5E44;">Tour Quote Sent to Traveler!</h2><div class="ref">${recipient.request_reference} · ${recipient.property_name}</div><div class="detail"><div class="row"><span class="lbl">Destination</span><span class="val">${recipient.destination}</span></div><div class="row"><span class="lbl">Tour Dates</span><span class="val">${recipient.check_in_date} &rarr; ${recipient.check_out_date} (${recipient.nights + 1}d / ${recipient.nights}n)</span></div><div class="row"><span class="lbl">Total Tour Package</span><span class="val" style="color:#1B5E44;">₹${tourP.totalTourINR.toLocaleString('en-IN')}</span></div><div class="row"><span class="lbl">TripMozy Advance (30% + 5% GST)</span><span class="val" style="color:#7D5220;">₹${tourP.payableNowINR.toLocaleString('en-IN')}</span></div><div class="row"><span class="lbl">Remaining Balance (70%)</span><span class="val">₹${tourP.remainingBalanceINR.toLocaleString('en-IN')}</span></div><div class="row"><span class="lbl">Quote Validity</span><span class="val" style="color:#1B5E44;">Valid for 4 Hours</span></div></div><p>The customer has received your tour quote. You will receive an instant notification when they pay the advance deposit.</p><a href="/partner/dashboard?vendorId=${recipient.vendor_id}" class="btn" style="margin-top:12px;">Open Tour Operator Dashboard</a></div><script src="/assets/tripmozy-help.js" defer></script></body></html>`);
        return;
      } catch (err) {
        if (err.acceptedByOther) {
          res.writeHead(409, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(`<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><link rel="icon" type="image/png" sizes="64x64" href="/images/tripmozy-logo.png"><link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png"><link rel="shortcut icon" href="/favicon.ico"><link rel="manifest" href="/manifest.webmanifest"><meta name="theme-color" content="#14171C"><title>Accepted by Other Partner | TripMozy</title><style>${actionBaseCss}</style></head><body><div class="mast">Trip<span>Mozy</span> Partner</div><div class="card card-center crimson"><div class="icon-box crimson"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg></div><div class="badge crimson">Accepted by other partner</div><h2 style="color:#9B2C2C;">Request Already Claimed</h2><p>This tour request has already been accepted by another tour operator partner (${err.acceptedByName || 'Another Partner'}) and is no longer available.</p><p style="font-size:12px;color:#767B84;">TripMozy Smart Matching assigns each request exclusively to the first responding partner.</p><a href="/partner/dashboard?vendorId=${recipient.vendor_id}" class="btn" style="margin-top:14px;">Open Tour Operator Dashboard</a></div><script src="/assets/tripmozy-help.js" defer></script></body></html>`);
          return;
        }
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" type="image/png" sizes="64x64" href="/images/tripmozy-logo.png"><link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png"><link rel="shortcut icon" href="/favicon.ico"><link rel="manifest" href="/manifest.webmanifest"><meta name="theme-color" content="#14171C"><style>${actionBaseCss}</style></head><body><div class="card card-center crimson"><h2>Could Not Accept</h2><p>${err.message}</p><a href="/partner/dashboard?vendorId=${recipient.vendor_id}" class="btn" style="margin-top:14px;">Open Partner Dashboard</a></div><script src="/assets/tripmozy-help.js" defer></script></body></html>`);
        return;
      }
    }

    // Handle instant Action: Reject
    if (action === 'reject') {
      try {
        vendorService.rejectRequest({
          recipientId: recipient.id,
          reason: 'unavailable',
          note: 'Declined via WhatsApp / Email 1-Click Action',
          actorContext: null
        });
        await notifService.waitForPendingDispatches();

        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><link rel="icon" type="image/png" sizes="64x64" href="/images/tripmozy-logo.png"><link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png"><link rel="shortcut icon" href="/favicon.ico"><link rel="manifest" href="/manifest.webmanifest"><meta name="theme-color" content="#14171C"><title>Request Declined | TripMozy</title><style>${actionBaseCss}</style></head><body><div class="mast">Trip<span>Mozy</span> Partner</div><div class="card card-center crimson"><div class="icon-box crimson"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></div><h2 style="color:#9B2C2C;">Tour Request Declined</h2><div class="ref">${recipient.request_reference} · ${recipient.property_name}</div><p>You have declined this tour request for <strong>${recipient.destination}</strong>. It has been archived from your active dispatch queue.</p><a href="/partner/dashboard?vendorId=${recipient.vendor_id}" class="btn" style="margin-top:14px;">Open Tour Operator Dashboard</a></div><script src="/assets/tripmozy-help.js" defer></script></body></html>`);
        return;
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" type="image/png" sizes="64x64" href="/images/tripmozy-logo.png"><link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png"><link rel="shortcut icon" href="/favicon.ico"><link rel="manifest" href="/manifest.webmanifest"><meta name="theme-color" content="#14171C"><style>${actionBaseCss}</style></head><body><div class="card card-center crimson"><h2>Could Not Decline</h2><p>${err.message}</p></div><script src="/assets/tripmozy-help.js" defer></script></body></html>`);
        return;
      }
    }

    // Default: Show 1-Click Decision Screen (if no action param specified)
    const tourP = PricingEngine.calculateTourPricing(recipient.total_budget_paise);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><link rel="icon" type="image/png" sizes="64x64" href="/images/tripmozy-logo.png"><link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png"><link rel="shortcut icon" href="/favicon.ico"><link rel="manifest" href="/manifest.webmanifest"><meta name="theme-color" content="#14171C"><title>TripMozy Tour Request Alert</title><style>${actionBaseCss}</style></head><body><div class="mast">Trip<span>Mozy</span> Partner Dispatch</div><div class="card"><div class="badge">Instant Operator Dispatch</div><h2 style="font-size:24px;">Tour Request · ${recipient.destination}</h2><div class="ref" style="margin-bottom:16px;">${recipient.property_name}</div><div class="grid"><div><div class="grid-lbl">Tour Dates</div><div class="grid-val">${recipient.check_in_date} &rarr; ${recipient.check_out_date} (${recipient.nights + 1}d / ${recipient.nights}n)</div></div><div><div class="grid-lbl">Traveler Budget</div><div class="grid-val" style="color:#7D5220;font-size:18px;">₹${budgetINR}</div></div><div><div class="grid-lbl">TripMozy Advance</div><div class="grid-val" style="color:#1B5E44;">₹${tourP.payableNowINR.toLocaleString('en-IN')}</div></div><div><div class="grid-lbl">Balance (70%)</div><div class="grid-val">₹${tourP.remainingBalanceINR.toLocaleString('en-IN')}</div></div><div><div class="grid-lbl">Travelers</div><div class="grid-val">${recipient.num_adults} Adults · ${recipient.num_rooms} Vehicle</div></div><div><div class="grid-lbl">Ref ID</div><div class="grid-val" style="font-family:monospace;font-size:12px;">${recipient.request_reference}</div></div></div><div class="actions"><a href="/action?token=${encodeURIComponent(rawParamToken)}&action=accept" class="btn btn-acc">Accept &amp; Send Tour Quote (₹${budgetINR})</a><a href="/action?token=${encodeURIComponent(rawParamToken)}&action=reject" class="btn btn-rej">Decline Tour Request</a><a href="/partner/dashboard?vendorId=${recipient.vendor_id}" class="btn btn-dash">Open Tour Operator Dashboard</a></div></div><script src="/assets/tripmozy-help.js" defer></script></body></html>`);
    return;
  }

  // --------------------------------------------------------------------------
  // ROUTING: REST API Endpoints
  // --------------------------------------------------------------------------
  if (pathname === '/health' && method === 'GET') {
    const adminSession = getValidatedAdminSession();
    if (adminSession) {
      const metrics = adminService.getOperationalMetrics(adminSession);
      sendJson(200, { status: 'healthy', version: '1.0.0', metrics, dbSync: remoteSync.getStatus() });
    } else {
      sendJson(200, { status: 'healthy', version: '1.0.0' });
    }
    return;
  }

  if (pathname === '/robots.txt' && method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end([
      'User-agent: *',
      'Allow: /',
      'Disallow: /admin',
      'Disallow: /tripmozy-admin',
      'Disallow: /partner',
      'Disallow: /vendor',
      'Disallow: /captain',
      'Disallow: /api/',
      `Sitemap: ${baseUrl}/sitemap.xml`
    ].join('\n'));
    return;
  }

  if (pathname === '/sitemap.xml' && method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8' });
    const urls = ['/', '/smart-tour-booking', '/login'];
    res.end(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(u => `  <url><loc>${baseUrl}${u}</loc></url>`).join('\n')}\n</urlset>`);
    return;
  }

  if (pathname === '/api/pwa-version' && method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-cache, no-store, must-revalidate'
    });
    res.end(JSON.stringify(getReleaseInfo()));
    return;
  }

  if (pathname === '/sw.js' && method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      'Service-Worker-Allowed': '/'
    });
    res.end(renderServiceWorkerJs());
    return;
  }

  if (pathname === '/manifest.webmanifest' && method === 'GET') {
    const reqProto = (req.headers['x-forwarded-proto'] || (req.socket && req.socket.encrypted ? 'https' : 'http')).split(',')[0].trim();
    const reqHost = (req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    const manifestOrigin = reqHost ? `${reqProto}://${reqHost}` : '';
    res.writeHead(200, {
      'Content-Type': 'application/manifest+json; charset=utf-8',
      'Cache-Control': 'no-cache, no-store, must-revalidate'
    });
    res.end(renderManifestJson(manifestOrigin));
    return;
  }

  // --------------------------------------------------------------------------
  // AUTHENTICATION & LOGIN API ENDPOINTS (Customer & Tour Operator)
  // --------------------------------------------------------------------------
  if (pathname === '/api/auth/send-otp' && method === 'POST') {
    const clientIp = getClientIp();
    const ipLimit = rateLimiter.checkLimit(`otp_ip:${clientIp}`, 15, 10 * 60 * 1000, 10 * 60 * 1000);
    if (!ipLimit.allowed) {
      sendJson(429, { error: `Too many verification code requests from this network. Please wait ${ipLimit.retryAfterSeconds} seconds.` });
      return;
    }
    readBody(async (err, body) => {
      if (err) return sendJson(400, { error: 'Invalid JSON request body' });
      const targetId = (body.identifier || body.email || body.phone || '').trim().toLowerCase();
      if (targetId) {
        const idLimit = rateLimiter.checkLimit(`otp_target:${targetId}`, 5, 10 * 60 * 1000, 10 * 60 * 1000);
        if (!idLimit.allowed) {
          sendJson(429, { error: `Too many verification codes requested for this account. Please wait ${idLimit.retryAfterSeconds} seconds.` });
          return;
        }
      }
      try {
        const result = authService.sendOtp(body);
        await notifService.waitForPendingDispatches();
        const { otpForTesting, ...safeResult } = result;
        sendJson(200, safeResult);
      } catch (e) {
        const statusCode = e.acceptedByOther ? 409 : 400;
        const errMsg = e.acceptedByOther
          ? `Sorry, this tour request has already been accepted by other partner (${e.acceptedByName || 'Another Partner'}).`
          : (e.message || 'Could not accept request');
        sendJson(statusCode, {
          error: errMsg,
          acceptedByOther: !!e.acceptedByOther,
          acceptedByName: e.acceptedByName || 'Another Partner',
          needsSignup: !!e.needsSignup,
          accountExists: e.accountExists
        });
      }
    });
    return;
  }

  if (pathname === '/api/auth/verify-otp' && method === 'POST') {
    readBody((err, body) => {
      if (err) return sendJson(400, { error: 'Invalid JSON request body' });
      const targetId = (body.identifier || body.email || body.phone || '').trim().toLowerCase();
      if (targetId) {
        const verifyLimit = rateLimiter.checkLimit(`verify_otp:${targetId}`, 8, 10 * 60 * 1000, 10 * 60 * 1000);
        if (!verifyLimit.allowed) {
          sendJson(429, { error: `Too many failed verification attempts. Please wait ${verifyLimit.retryAfterSeconds} seconds before trying again.` });
          return;
        }
      }
      try {
        const result = authService.verifyOtp(body);
        if (targetId) rateLimiter.reset(`verify_otp:${targetId}`);
        res.setHeader('Set-Cookie', buildSessionCookies(result.role, result.sessionToken));
        sendJson(200, result);
      } catch (e) {
        const statusCode = e.acceptedByOther ? 409 : 400;
        const errMsg = e.acceptedByOther
          ? `Sorry, this tour request has already been accepted by other partner (${e.acceptedByName || 'Another Partner'}).`
          : (e.message || 'Could not accept request');
        sendJson(statusCode, {
          error: errMsg,
          acceptedByOther: !!e.acceptedByOther,
          acceptedByName: e.acceptedByName || 'Another Partner',
          needsSignup: !!e.needsSignup,
          accountExists: e.accountExists
        });
      }
    });
    return;
  }

  // POST /api/auth/register — Direct Account Creation (Customer, Tour Operator, Cab Captain)
  if (pathname === '/api/auth/register' && method === 'POST') {
    const clientIp = getClientIp();
    const ipLimit = rateLimiter.checkLimit(`register_ip:${clientIp}`, 15, 15 * 60 * 1000, 15 * 60 * 1000);
    if (!ipLimit.allowed) {
      sendJson(429, { error: `Too many registration attempts. Please wait ${ipLimit.retryAfterSeconds} seconds.` });
      return;
    }
    readBody((err, body) => {
      if (err) return sendJson(400, { error: 'Invalid JSON request body' });
      try {
        const result = authService.registerAccount(body || {});
        if (result.sessionToken) {
          res.setHeader('Set-Cookie', buildSessionCookies(result.role, result.sessionToken));
        }
        sendJson(201, result);
      } catch (e) {
        sendJson(400, { error: e.message || 'Registration failed' });
      }
    });
    return;
  }

  // POST /api/auth/admin-login — Secret Admin Direct Password Authentication
  if (pathname === '/api/auth/admin-login' && method === 'POST') {
    const clientIp = getClientIp();
    const ipLimit = rateLimiter.checkLimit(`admin_login_ip:${clientIp}`, 10, 15 * 60 * 1000, 15 * 60 * 1000);
    if (!ipLimit.allowed) {
      sendJson(429, { error: `Too many admin login attempts from this network. Please wait ${ipLimit.retryAfterSeconds} seconds.` });
      return;
    }
    readBody((err, body) => {
      if (err) return sendJson(400, { error: 'Invalid JSON request body' });
      const targetId = (body.identifier || body.email || body.adminId || '').trim().toLowerCase();
      if (targetId) {
        const targetLimit = rateLimiter.checkLimit(`admin_login_user:${targetId}`, 5, 15 * 60 * 1000, 15 * 60 * 1000);
        if (!targetLimit.allowed) {
          sendJson(429, { error: `Too many failed admin login attempts. Access temporarily locked for ${targetLimit.retryAfterSeconds} seconds.` });
          return;
        }
      }
      try {
        const result = authService.adminPasswordLogin(body);
        if (targetId) rateLimiter.reset(`admin_login_user:${targetId}`);
        rateLimiter.reset(`admin_login_ip:${clientIp}`);
        res.setHeader('Set-Cookie', buildSessionCookies('admin', result.sessionToken));
        sendJson(200, result);
      } catch (e) {
        sendJson(401, { error: e.message || 'Invalid admin credentials' });
      }
    });
    return;
  }

  // POST /api/auth/login or /api/auth/password-login — Universal Password Sign-In for Customer, Operator, Admin
  if ((pathname === '/api/auth/login' || pathname === '/api/auth/password-login') && method === 'POST') {
    const clientIp = getClientIp();
    const ipLimit = rateLimiter.checkLimit(`login_ip:${clientIp}`, 20, 15 * 60 * 1000, 15 * 60 * 1000);
    if (!ipLimit.allowed) {
      sendJson(429, { error: `Too many sign in attempts from this network. Please wait ${ipLimit.retryAfterSeconds} seconds.` });
      return;
    }
    readBody((err, body) => {
      if (err) return sendJson(400, { error: 'Invalid JSON request body' });
      const targetId = (body.identifier || body.email || body.phone || '').trim().toLowerCase();
      if (targetId) {
        const targetLimit = rateLimiter.checkLimit(`login_user:${targetId}`, 6, 15 * 60 * 1000, 15 * 60 * 1000);
        if (!targetLimit.allowed) {
          sendJson(429, { error: `Too many failed sign in attempts for this account. Please wait ${targetLimit.retryAfterSeconds} seconds before trying again.` });
          return;
        }
      }
      try {
        const result = authService.passwordLogin(body);
        if (targetId) rateLimiter.reset(`login_user:${targetId}`);
        rateLimiter.reset(`login_ip:${clientIp}`);
        res.setHeader('Set-Cookie', buildSessionCookies(result.role, result.sessionToken));
        sendJson(200, result);
      } catch (e) {
        sendJson(401, { error: e.message || 'Invalid email or password' });
      }
    });
    return;
  }

  // POST /api/auth/forgot-password — Request Password Reset via Email OTP Confirmation
  if ((pathname === '/api/auth/forgot-password' || pathname === '/api/auth/request-password-reset') && method === 'POST') {
    const clientIp = getClientIp();
    const ipLimit = rateLimiter.checkLimit(`forgot_ip:${clientIp}`, 15, 10 * 60 * 1000, 10 * 60 * 1000);
    if (!ipLimit.allowed) {
      sendJson(429, { error: `Too many password reset requests from this network. Please wait ${ipLimit.retryAfterSeconds} seconds.` });
      return;
    }
    readBody(async (err, body) => {
      if (err) return sendJson(400, { error: 'Invalid JSON request body' });
      const targetEmail = (body.email || body.identifier || '').trim().toLowerCase();
      if (targetEmail) {
        const emailLimit = rateLimiter.checkLimit(`forgot_email:${targetEmail}`, 5, 10 * 60 * 1000, 10 * 60 * 1000);
        if (!emailLimit.allowed) {
          sendJson(429, { error: `Too many password reset codes sent to this email. Please wait ${emailLimit.retryAfterSeconds} seconds.` });
          return;
        }
      }
      try {
        const result = authService.requestPasswordReset(body);
        if (notifService && notifService.waitForPendingDispatches) {
          await notifService.waitForPendingDispatches();
        }
        sendJson(200, result);
      } catch (e) {
        sendJson(400, { error: e.message || 'Failed to dispatch password reset code' });
      }
    });
    return;
  }

  // POST /api/auth/reset-password — Confirm OTP & Update to New Password (Invalidating Old)
  if ((pathname === '/api/auth/reset-password' || pathname === '/api/auth/confirm-password-reset') && method === 'POST') {
    readBody(async (err, body) => {
      if (err) return sendJson(400, { error: 'Invalid JSON request body' });
      const targetEmail = (body.email || body.identifier || '').trim().toLowerCase();
      if (targetEmail) {
        const resetLimit = rateLimiter.checkLimit(`reset_attempt:${targetEmail}`, 8, 10 * 60 * 1000, 10 * 60 * 1000);
        if (!resetLimit.allowed) {
          sendJson(429, { error: `Too many reset verification attempts. Please wait ${resetLimit.retryAfterSeconds} seconds.` });
          return;
        }
      }
      try {
        const result = authService.resetPassword(body);
        if (targetEmail) rateLimiter.reset(`reset_attempt:${targetEmail}`);
        if (notifService && notifService.waitForPendingDispatches) {
          await notifService.waitForPendingDispatches();
        }
        sendJson(200, result);
      } catch (e) {
        sendJson(400, { error: e.message || 'Failed to reset password' });
      }
    });
    return;
  }

  if (pathname === '/api/auth/me' && method === 'GET') {
    const token = getAuthToken();
    const session = authService.validateSession(token);
    sendJson(200, session);
    return;
  }

  if (pathname === '/api/auth/logout' && method === 'POST') {
    const portal = resolveRequestPortal();
    const token = getAuthToken(portal);
    authService.logout(token);
    const secFlag = isHttpsReq ? '; Secure' : '';
    const clearCookie = (name) => `${name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secFlag}`;
    if (portal === 'vendor') {
      const clearVendorCookies = [clearCookie('tm_vendor_session_token'), clearCookie('tm_active_portal')];
      if (readCookieValue('tm_session_token') && readCookieValue('tm_session_token') === token) {
        clearVendorCookies.push(clearCookie('tm_session_token'));
      }
      res.setHeader('Set-Cookie', clearVendorCookies);
    } else if (portal === 'cab_captain') {
      res.setHeader('Set-Cookie', [clearCookie('tm_captain_session_token'), clearCookie('tm_active_portal')]);
    } else if (portal === 'admin') {
      res.setHeader('Set-Cookie', [
        clearCookie('tm_admin_session_token'),
        clearCookie('tm_session_token'),
        clearCookie('tm_active_portal')
      ]);
    } else {
      res.setHeader('Set-Cookie', [
        clearCookie('tm_session_token'),
        clearCookie('tm_vendor_session_token'),
        clearCookie('tm_captain_session_token'),
        clearCookie('tm_admin_session_token'),
        clearCookie('tm_active_portal')
      ]);
    }
    sendJson(200, { success: true, message: 'Logged out successfully' });
    return;
  }

  // Update vendor profile (requires authenticated Vendor or Admin owning the vendorId)
  if (pathname === '/api/vendor/profile/update' && method === 'POST') {
    const auth = verifyRoleAuth([ROLES.VENDOR, ROLES.ADMIN], 'vendor');
    if (!auth) return;
    readBody((err, body) => {
      if (err) return sendJson(400, { error: 'Invalid JSON' });
      try {
        const session = auth.session;
        const requestedVendorId = body && body.vendorId ? String(body.vendorId) : null;
        if (session.role === 'vendor' && !isAmanVendorSession(session)) {
          if (!session.vendorId || (requestedVendorId && requestedVendorId !== session.vendorId)) {
            return sendJson(403, { error: 'Access denied: you can only update your own tour operator profile.' });
          }
        }
        const vendorId = (session.role === 'vendor' && !isAmanVendorSession(session))
          ? session.vendorId
          : (requestedVendorId || session.vendorId);
        if (!vendorId) return sendJson(400, { error: 'Target vendorId is required' });
        const updated = authService.updateVendorProfile(vendorId, body);
        sendJson(200, { success: true, vendor: updated });
      } catch (e) {
        sendJson(400, { error: e.message || 'Could not update vendor profile' });
      }
    });
    return;
  }

  // Get authenticated customer's own submitted tour requests and offers
  if (pathname === '/api/customer/my-requests' && method === 'GET') {
    const sessionToken = getAuthToken();
    const session = authService.validateSession(sessionToken);
    if (!session || !session.authenticated || !session.user) {
      sendJson(401, { error: 'Please sign in to view your sent tour requests.' });
      return;
    }
    try {
      const rawRequests = authService.getCustomerRequestsForUser(session.user);
      const requests = rawRequests.map(row => {
        let parsedFac = [];
        try { parsedFac = JSON.parse(row.required_facilities || '[]'); } catch (_) {}
        const reqToken = RequestService.generateSignedRequestToken({
          requestId: row.id,
          reference: row.request_reference,
          customerId: row.customer_id,
          guestName: row.guest_name,
          guestEmail: row.guest_email,
          guestPhone: row.guest_phone,
          destination: row.destination,
          destinationLocality: row.destination_locality,
          checkInDate: row.check_in_date,
          checkOutDate: row.check_out_date,
          nights: row.nights,
          numRooms: row.num_rooms,
          numAdults: row.num_adults,
          numChildren: row.num_children,
          totalBudgetPaise: row.total_budget_paise,
          propertyTypePreference: row.property_type_preference,
          roomPreference: row.room_preference,
          requiredFacilities: Array.isArray(parsedFac) ? parsedFac : [],
          status: row.status,
          expiresAt: row.expires_at
        });
        return { ...row, requestToken: reqToken };
      });
      sendJson(200, {
        success: true,
        requests,
        user: {
          id: session.user.id,
          displayName: session.user.displayName,
          email: session.user.email
        }
      });
    } catch (e) {
      sendJson(400, { error: e.message });
    }
    return;
  }

  // POST /api/ai/suggest  — Generate personalized AI Tour Highlights with Google Gemini
  if (pathname === '/api/ai/suggest' && method === 'POST') {
    readBody(async (err, body) => {
      if (err) return sendJson(400, { error: 'Invalid JSON request body' });
      const geminiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
      if (!geminiKey) {
        return sendJson(400, { error: 'Google Gemini API key is not configured.' });
      }

      const dest = body.destination || 'India';
      const nights = body.nights || 3;
      const budget = body.totalBudgetINR ? `₹${body.totalBudgetINR}` : 'Moderate';
      const prompt = `As a friendly, expert Indian travel planner for TripMozy (tripmozy.com), generate a 3-bullet customized tour highlight summary for a ${nights}-night trip to ${dest} with budget ${budget}. Include recommended sightseeing spots, authentic local food to try, and an insider tip. Keep each bullet concise and engaging.`;

      try {
        const candidateModels = ['gemini-3.5-flash', 'gemini-flash-latest', 'gemini-3.8-flash'];
        let suggestion = null;

        for (const model of candidateModels) {
          try {
            const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${geminiKey}`;
            const res = await fetch(url, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] })
            });
            const data = await res.json();
            if (res.ok && data.candidates && data.candidates[0]?.content?.parts?.[0]?.text) {
              suggestion = data.candidates[0].content.parts[0].text.trim();
              break;
            }
          } catch (_) {}
        }

        if (!suggestion) {
          return sendJson(503, { error: 'Gemini AI service is currently unavailable. Please try again later.' });
        }

        sendJson(200, { success: true, destination: dest, suggestion });
      } catch (e) {
        sendJson(500, { error: e.message });
      }
    });
    return;
  }

  if ((pathname === '/api/requests' || pathname === '/api/tour-requests' || pathname === '/api/hotel-requests') && method === 'POST') {
    const clientIp = getClientIp();
    const reqLimit = rateLimiter.checkLimit(`new_req_ip:${clientIp}`, 12, 10 * 60 * 1000, 10 * 60 * 1000);
    if (!reqLimit.allowed) {
      sendJson(429, { error: `You have submitted multiple tour requests recently. Please wait ${reqLimit.retryAfterSeconds} seconds before submitting again.` });
      return;
    }
    readBody(async (err, body) => {
      if (err) return sendJson(400, { error: 'Invalid JSON request body' });
      try {
        const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress;
        const sessionToken = getAuthToken();
        const session = authService.validateSession(sessionToken);
        const boundCustomerId = (session && session.authenticated && session.role === 'customer' && session.user && session.user.id)
          ? session.user.id
          : (body && body.customerId);
        const result = reqService.submitStayRequest({ ...body, customerId: boundCustomerId, ipAddress: ip });
        // Guarantee all live email alerts to partner and traveler are received by Gmail SMTP before freezing serverless context
        await notifService.waitForPendingDispatches();
        
        // Also set persistent cookies so client never loses reference even across sessions/cold starts
        if (result && result.requestToken) {
          res.setHeader('Set-Cookie', [
            `tm_latest_request_token=${encodeURIComponent(result.requestToken)}; Path=/; Max-Age=604800; SameSite=Lax`,
            `tm_latest_request_id=${encodeURIComponent(result.id)}; Path=/; Max-Age=604800; SameSite=Lax`,
            `tm_latest_request_ref=${encodeURIComponent(result.reference)}; Path=/; Max-Age=604800; SameSite=Lax`
          ]);
        }
        sendJson(201, result);
      } catch (e) {
        const statusCode = e.acceptedByOther ? 409 : 400;
        const errMsg = e.acceptedByOther
          ? `Sorry, this tour request has already been accepted by other partner (${e.acceptedByName || 'Another Partner'}).`
          : (e.message || 'Could not accept request');
        sendJson(statusCode, {
          error: errMsg,
          acceptedByOther: !!e.acceptedByOther,
          acceptedByName: e.acceptedByName || 'Another Partner',
          needsSignup: !!e.needsSignup,
          accountExists: e.accountExists
        });
      }
    });
    return;
  }

  if (pathname.startsWith('/api/requests/') && pathname.endsWith('/cancel') && method === 'POST') {
    const parts = pathname.split('/');
    const id = parts[3];
    readBody(async (err, body) => {
      if (err) return sendJson(400, { error: 'Invalid JSON request body' });
      try {
        const token = getAuthToken();
        const session = token ? authService.validateSession(token) : null;
        const cookieHeader = req.headers['cookie'] || '';
        const tokenMatch = cookieHeader.match(/(^|;\s*)tm_latest_request_token=([^;]*)/);
        const rawReqTok = (body && body.token) || reqUrl.searchParams.get('token') || req.headers['x-request-token'] || (tokenMatch ? decodeURIComponent(tokenMatch[2]) : '');
        const decodedReqTok = verifySignedActionOrRequestToken(rawReqTok, id);
        const existingReq = db.queryOne('SELECT id, customer_id, guest_email FROM hotel_booking_requests WHERE id = ? OR request_reference = ?', [id, id]);

        const isAdmin = session && session.authenticated && session.role === 'admin';
        const isOwner = session && session.authenticated && existingReq && (
          existingReq.customer_id === session.user?.id ||
          (session.user?.email && existingReq.guest_email && existingReq.guest_email.toLowerCase() === session.user.email.toLowerCase())
        );

        if (!isAdmin && !isOwner && !decodedReqTok) {
          return sendJson(401, { error: 'Authorization required to cancel this tour request.' });
        }

        const result = reqService.cancelRequest({
          requestId: id,
          reason: body && body.reason,
          notes: body && body.notes,
          customerId: (session && session.user?.id) || (decodedReqTok && decodedReqTok.cid) || null
        });
        if (notifService && notifService.waitForPendingDispatches) {
          await notifService.waitForPendingDispatches();
        }
        sendJson(200, result);
      } catch (e) {
        const statusCode = e.acceptedByOther ? 409 : 400;
        const errMsg = e.acceptedByOther
          ? `Sorry, this tour request has already been accepted by other partner (${e.acceptedByName || 'Another Partner'}).`
          : (e.message || 'Could not cancel request');
        sendJson(statusCode, { error: errMsg });
      }
    });
    return;
  }

  // Payment Gateway Configuration (Supports Razorpay Test/Live & Paused Demo Sandbox)
  if (pathname === '/api/payment/config' && method === 'GET') {
    const cfg = getRazorpayConfig();
    sendJson(200, {
      provider: cfg.provider,
      mode: cfg.isPaused ? 'demo' : (cfg.isTestMode ? 'test' : 'live'),
      isPaused: cfg.isPaused,
      isTestMode: cfg.isTestMode,
      keyId: cfg.isPaused ? 'rzp_test_demo_paused' : cfg.keyId,
      currency: 'INR',
      name: cfg.isPaused ? 'TripMozy Demo Gateway' : 'TripMozy',
      description: cfg.isPaused ? 'TripMozy Tour Advance Booking (Demo Sandbox Testing Mode)' : 'TripMozy Tour Advance Booking Deposit (30% + 5% GST)'
    });
    return;
  }

  // POST /api/payment/toggle-pause — Toggle between Demo Sandbox and Razorpay (Admin Only)
  if (pathname === '/api/payment/toggle-pause' && method === 'POST') {
    const adminCtx = verifyAdminAuth();
    if (!adminCtx) return;
    readBody((err, body) => {
      if (err) return sendJson(400, { error: 'Invalid JSON' });
      const currentPaused = process.env.PAYMENT_GATEWAY_PAUSED !== 'false';
      const targetPause = (body && body.pause !== undefined) ? !!body.pause : !currentPaused;
      process.env.PAYMENT_GATEWAY_PAUSED = targetPause ? 'true' : 'false';
      paymentAdapter.refreshRuntimeConfig();
      const cfg = getRazorpayConfig();
      sendJson(200, {
        success: true,
        isPaused: targetPause,
        mode: targetPause ? 'demo' : (cfg.isTestMode ? 'test' : 'live'),
        keyId: targetPause ? 'rzp_test_demo_paused' : cfg.keyId,
        message: targetPause ? 'Live payment gateway paused. Demo sandbox active.' : 'Razorpay payment gateway active.'
      });
    });
    return;
  }

  // POST /api/payment/create-order — Server-side order creation with authoritative pricing
  if (pathname === '/api/payment/create-order' && method === 'POST') {
    readBody((err, body) => {
      if (err) return sendJson(400, { error: 'Invalid JSON' });
      try {
        const token = getAuthToken();
        const session = token ? authService.validateSession(token) : null;
        const rawReqTok = (body && body.token) || req.headers['x-request-token'] || readCookieValue('tm_latest_request_token') || '';
        const decodedTok = verifySignedActionOrRequestToken(rawReqTok);
        if (!session?.authenticated && !decodedTok) {
          return sendJson(401, { error: 'Authentication or valid request token required to initiate payment.' });
        }
        if (rawReqTok) {
          try { reqService.rehydrateRequestFromToken(rawReqTok); } catch (_) {}
        }
        const order = paymentAdapter.createOrder({
          bookingId: body?.bookingId || null,
          holdId: body?.holdId || null,
          amountPaise: body?.amountPaise !== undefined ? body.amountPaise : null,
          currency: body?.currency || 'INR',
          idempotencyKey: body?.idempotencyKey || null
        });
        sendJson(200, { success: true, order });
      } catch (e) {
        sendJson(400, { error: e.message || 'Could not create payment order' });
      }
    });
    return;
  }

  // POST /api/payment/verify — Verify Razorpay payment signature & confirm booking
  if (pathname === '/api/payment/verify' && method === 'POST') {
    readBody((err, body) => {
      if (err) return sendJson(400, { error: 'Invalid JSON' });
      try {
        const { orderId, paymentId, signature, amountPaise, currency } = body || {};
        if (!orderId || !paymentId) {
          return sendJson(400, { error: 'orderId and paymentId are required' });
        }
        const result = paymentAdapter.processPaymentSuccess({
          providerOrderId: orderId,
          providerPaymentId: paymentId,
          providerSignature: signature || null,
          expectedAmountPaise: amountPaise !== undefined ? amountPaise : null,
          currency: currency || 'INR'
        });
        sendJson(200, result);
      } catch (e) {
        sendJson(400, { error: e.message || 'Payment verification failed' });
      }
    });
    return;
  }

  // POST /api/webhooks/razorpay — Idempotent Razorpay Webhook Receiver with HMAC verification
  if (pathname === '/api/webhooks/razorpay' && method === 'POST') {
    const chunks = [];
    let bytesRead = 0;
    const MAX_WH_BYTES = 1024 * 1024;
    req.on('data', (chunk) => {
      bytesRead += chunk.length;
      if (bytesRead > MAX_WH_BYTES) {
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (bytesRead > MAX_WH_BYTES) return sendJson(413, { error: 'Webhook payload too large' });
      const rawBuf = Buffer.concat(chunks);
      const sigHeader = req.headers['x-razorpay-signature'] || '';
      if (!paymentAdapter.verifyWebhookSignature(rawBuf, sigHeader)) {
        return sendJson(401, { error: 'Invalid webhook signature' });
      }
      let payload;
      try {
        payload = JSON.parse(rawBuf.toString('utf8'));
      } catch (_) {
        return sendJson(400, { error: 'Invalid webhook JSON' });
      }
      try {
        const eventId = req.headers['x-razorpay-event-id'] || payload.id || crypto.createHash('sha256').update(rawBuf).digest('hex');
        const out = paymentAdapter.processWebhookEvent({
          provider: 'razorpay',
          eventId,
          eventType: payload.event || 'unknown',
          payload
        });
        sendJson(200, out);
      } catch (e) {
        sendJson(400, { error: e.message || 'Webhook processing error' });
      }
    });
    return;
  }

  if (pathname.startsWith('/api/requests/') && method === 'GET') {
    let id = pathname.replace('/api/requests/', '');
    const adminSessionCtx = getValidatedAdminSession();
    const isAdmin = Boolean(adminSessionCtx);

    // Check cookies for fallback request ID / token / booking token
    const cookieHeader = req.headers['cookie'] || '';
    let cookieToken = '';
    const bkgTokenMatch = cookieHeader.match(/(^|;\s*)tm_latest_booking_token=([^;]*)/);
    const tokenMatch = cookieHeader.match(/(^|;\s*)tm_latest_request_token=([^;]*)/);
    if (bkgTokenMatch) cookieToken = decodeURIComponent(bkgTokenMatch[2]);
    else if (tokenMatch) cookieToken = decodeURIComponent(tokenMatch[2]);

    if (!id || id === 'undefined' || id === 'null' || id === 'latest') {
      const bkgIdMatch = cookieHeader.match(/(^|;\s*)tm_latest_booking_ref=([^;]*)/);
      const idMatch = cookieHeader.match(/(^|;\s*)tm_latest_request_id=([^;]*)/);
      if (bkgIdMatch) id = decodeURIComponent(bkgIdMatch[2]);
      else if (idMatch) id = decodeURIComponent(idMatch[2]);
    }

    const rawToken = reqUrl.searchParams.get('token') || req.headers['x-request-token'] || cookieToken || '';
    const decodedTok = verifySignedActionOrRequestToken(rawToken, id);
    const authToken = getAuthToken();
    const userSession = authToken ? authService.validateSession(authToken) : null;

    let details = id ? reqService.getRequestDetails(id, isAdmin) : null;

    // Resilient serverless auto-rehydration if cryptographically verified token is used on a cold instance
    if (!details && rawToken && decodedTok) {
      try {
        reqService.rehydrateRequestFromToken(rawToken, id);
        details = reqService.getRequestDetails(id, isAdmin);
      } catch (rehErr) {
        console.error('[GET /api/requests Rehydration Error]', rehErr.message);
      }
    }

    if (!details) return sendJson(404, { error: 'Request not found' });

    const reqRec = details.request || {};
    const isOwner = Boolean(
      userSession && userSession.authenticated && userSession.user && (
        reqRec.customer_id === userSession.user.id ||
        (userSession.user.email && reqRec.guest_email && userSession.user.email.toLowerCase() === reqRec.guest_email.toLowerCase())
      )
    );
    const tokenMatchesRecord = Boolean(
      decodedTok && (
        decodedTok.reqId === reqRec.id ||
        decodedTok.ref === reqRec.request_reference ||
        (details.booking && (decodedTok.bkgId === details.booking.id || decodedTok.bkgRef === details.booking.booking_reference))
      )
    );

    if (!isAdmin && !isOwner && !tokenMatchesRecord) {
      return sendJson(403, { error: 'Access denied: valid session or signed request token required.' });
    }

    sendJson(200, details);
    return;
  }

  if (pathname.startsWith('/api/offers/') && pathname.endsWith('/hold') && method === 'POST') {
    const offerId = pathname.split('/')[3];
    readBody((err, body) => {
      if (err) return sendJson(400, { error: 'Invalid JSON' });

      // Check cookies for fallback request token
      const cookieHeader = req.headers['cookie'] || '';
      let cookieToken = '';
      const tokenMatch = cookieHeader.match(/(^|;\s*)tm_latest_request_token=([^;]*)/);
      if (tokenMatch) cookieToken = decodeURIComponent(tokenMatch[2]);

      const rawToken = (body && body.token) || reqUrl.searchParams.get('token') || req.headers['x-request-token'] || cookieToken || '';

      if (rawToken) {
        try {
          reqService.rehydrateRequestFromToken(rawToken);
        } catch (_) {}
      }

      const custToken = getAuthToken('customer');
      const custSession = custToken ? authService.validateSession(custToken) : null;
      const effectiveCustomerId = (body && body.customerId) || custSession?.user?.id || null;

      const result = holdEngine.createHold({
        offerId,
        customerId: effectiveCustomerId,
        holdMinutes: (body && body.holdMinutes) || 15,
        offerSnapshot: body && body.offer,
        requestSnapshot: body && body.request,
        reqToken: rawToken
      });
      sendJson(result.success ? 200 : 409, result);
    });
    return;
  }

  if (pathname === '/api/bookings/confirm' && method === 'POST') {
    readBody((err, body) => {
      if (err) return sendJson(400, { error: 'Invalid JSON' });

      // Check cookies for fallback request token
      const cookieHeader = req.headers['cookie'] || '';
      let cookieToken = '';
      const tokenMatch = cookieHeader.match(/(^|;\s*)tm_latest_request_token=([^;]*)/);
      if (tokenMatch) cookieToken = decodeURIComponent(tokenMatch[2]);
      const rawToken = (body && body.token) || req.headers['x-request-token'] || cookieToken || '';

      if (rawToken) {
        try {
          reqService.rehydrateRequestFromToken(rawToken);
        } catch (_) {}
      }

      try {
        const custToken = getAuthToken('customer');
        const custSession = custToken ? authService.validateSession(custToken) : null;
        const effectiveCustomerId = (body && body.customerId) || custSession?.user?.id || null;

        // Enforce server-side payment verification whenever the gateway is not in demo-paused mode
        const rzpCfg = getRazorpayConfig();
        let verifiedPaymentRef = body?.paymentReference || 'DIRECT_VERIFIED';

        if (!rzpCfg.isPaused) {
          let verifiedTxn = null;
          if (body?.holdId) {
            verifiedTxn = db.queryOne(`
              SELECT p.* FROM payments p
              JOIN bookings b ON p.booking_id = b.id
              WHERE b.hold_id = ? AND p.status = 'paid'
              ORDER BY p.created_at DESC LIMIT 1
            `, [body.holdId]);
          }
          if (!verifiedTxn && body?.paymentReference) {
            verifiedTxn = db.queryOne(`
              SELECT * FROM payments
              WHERE (provider_payment_id = ? OR provider_order_id = ?) AND status = 'paid'
              ORDER BY created_at DESC LIMIT 1
            `, [body.paymentReference, body.paymentReference]);
          }
          if (!verifiedTxn && body?.razorpayOrderId && body?.razorpayPaymentId && body?.razorpaySignature) {
            const pRes = paymentAdapter.processPaymentSuccess({
              providerOrderId: body.razorpayOrderId,
              providerPaymentId: body.razorpayPaymentId,
              providerSignature: body.razorpaySignature,
              expectedAmountPaise: body.amountPaise !== undefined ? body.amountPaise : null,
              currency: body.currency || 'INR'
            });
            verifiedPaymentRef = body.razorpayPaymentId;
            if (pRes && pRes.bookingId) {
              return sendJson(200, { success: true, ...pRes });
            }
            verifiedTxn = { provider_payment_id: body.razorpayPaymentId };
          }
          if (!verifiedTxn) {
            return sendJson(402, {
              error: 'Verified Razorpay payment signature is required before confirming this booking.'
            });
          }
          verifiedPaymentRef = verifiedTxn.provider_payment_id || verifiedPaymentRef;
        }

        const result = bookingService.confirmBooking({
          ...body,
          customerId: effectiveCustomerId,
          paymentReference: verifiedPaymentRef,
          holdSnapshot: body && body.holdSnapshot
        });

        // Automated WhatsApp & Email Notification: Official Bill & Booking Confirmation
        if (notifService && result.guest) {
          const vendorDisplayName = result.vendor ? (result.vendor.businessName || result.propertyName) : result.propertyName;
          const vendorPhoneNum = result.vendor ? (result.vendor.contactPhone || '') : '';
          const vendorEmailAddr = result.vendor ? (result.vendor.contactEmail || '') : '';
          const bookingUrl = `${baseUrl}/booking?id=${result.bookingReference}&token=${result.bookingToken || ''}`;

          // 1. WhatsApp Bill & Confirmation to Customer
          if (result.guest.phone) {
            try {
              notifService.send({
                destination: result.guest.phone,
                channel: 'whatsapp',
                templateCode: 'booking_confirmed',
                eventType: 'booking.confirmed',
                payload: {
                  bookingReference: result.bookingReference,
                  propertyName: result.propertyName,
                  vendorName: vendorDisplayName,
                  vendorPhone: vendorPhoneNum,
                  vendorEmail: vendorEmailAddr,
                  guestName: result.guest.name,
                  destination: result.destination || result.propertyName,
                  checkInDate: result.checkInDate,
                  checkOutDate: result.checkOutDate,
                  totalAmountINR: result.totalAmountINR,
                  advancePaidINR: result.advancePaidINR,
                  remainingBalanceINR: result.remainingBalanceINR,
                  remainingPaymentOption: result.remainingPaymentOption,
                  paymentReference: result.paymentReference || body.paymentReference,
                  bookingUrl
                }
              });
            } catch (_) {}
          }

          // 2. Official Email Bill & Tax Invoice to Customer from tripmozy.com
          if (result.guest.email) {
            try {
              notifService.send({
                destination: result.guest.email,
                channel: 'email',
                templateCode: 'booking_confirmed',
                eventType: 'booking.confirmed',
                payload: {
                  bookingReference: result.bookingReference,
                  propertyName: result.propertyName,
                  vendorName: vendorDisplayName,
                  vendorPhone: vendorPhoneNum,
                  vendorEmail: vendorEmailAddr,
                  guestName: result.guest.name,
                  guestPhone: result.guest.phone,
                  guestEmail: result.guest.email,
                  destination: result.destination || result.propertyName,
                  checkInDate: result.checkInDate,
                  checkOutDate: result.checkOutDate,
                  nights: result.nights,
                  numRooms: result.numRooms,
                  totalAmountINR: result.totalAmountINR,
                  advancePaidINR: result.advancePaidINR,
                  advanceBaseINR: result.advanceBaseINR,
                  advanceGstINR: result.advanceGstINR,
                  remainingBalanceINR: result.remainingBalanceINR,
                  remainingPaymentOption: result.remainingPaymentOption,
                  paymentReference: result.paymentReference || body.paymentReference,
                  bookingUrl
                }
              });
            } catch (_) {}
          }
        }

        // Automated notification to Vendor via WhatsApp & Email
        if (notifService && result.bookingId) {
          try {
            const b = db.queryOne(`
              SELECT p.vendor_id, v.contact_phone, v.contact_email, v.business_name
              FROM bookings bk
              JOIN properties p ON bk.property_id = p.id
              JOIN vendor_accounts v ON p.vendor_id = v.id
              WHERE bk.id = ?
            `, [result.bookingId]);

            if (b && b.contact_phone) {
              notifService.send({
                destination: b.contact_phone,
                channel: 'whatsapp',
                templateCode: 'booking_confirmed_vendor',
                eventType: 'booking.confirmed_vendor',
                payload: {
                  bookingReference: result.bookingReference,
                  propertyName: result.propertyName,
                  checkInDate: result.checkInDate,
                  checkOutDate: result.checkOutDate,
                  totalAmountINR: result.totalAmountINR,
                  advancePaidINR: result.advancePaidINR,
                  remainingBalanceINR: result.remainingBalanceINR,
                  remainingPaymentOption: result.remainingPaymentOption,
                  guestName: result.guest ? result.guest.name : 'Traveler',
                  guestPhone: result.guest ? result.guest.phone : '',
                  dashboardUrl: `${baseUrl}/partner/dashboard?vendorId=${b.vendor_id}`
                }
              });
            }

            if (b && b.contact_email) {
              notifService.send({
                destination: b.contact_email,
                channel: 'email',
                templateCode: 'booking_confirmed_vendor',
                eventType: 'booking.confirmed_vendor',
                payload: {
                  bookingReference: result.bookingReference,
                  propertyName: result.propertyName,
                  checkInDate: result.checkInDate,
                  checkOutDate: result.checkOutDate,
                  totalAmountINR: result.totalAmountINR,
                  advancePaidINR: result.advancePaidINR,
                  remainingBalanceINR: result.remainingBalanceINR,
                  remainingPaymentOption: result.remainingPaymentOption,
                  guestName: result.guest ? result.guest.name : 'Traveler',
                  guestPhone: result.guest ? result.guest.phone : '',
                  guestEmail: result.guest ? result.guest.email : '',
                  dashboardUrl: `${baseUrl}/partner/dashboard?vendorId=${b.vendor_id}`
                }
              });
            }

            // 3. Official Bill & Payment Confirmation to Admin (tripmozy@gmail.com)
            try {
              notifService.send({
                destination: 'tripmozy@gmail.com',
                channel: 'email',
                templateCode: 'booking_confirmed',
                eventType: 'booking.confirmed_admin',
                payload: {
                  bookingReference: result.bookingReference,
                  propertyName: result.propertyName,
                  vendorName: vendorDisplayName,
                  vendorPhone: vendorPhoneNum,
                  vendorEmail: vendorEmailAddr,
                  guestName: result.guest ? result.guest.name : 'Traveler',
                  guestPhone: result.guest ? result.guest.phone : '',
                  guestEmail: result.guest ? result.guest.email : '',
                  destination: result.destination || result.propertyName,
                  checkInDate: result.checkInDate,
                  checkOutDate: result.checkOutDate,
                  nights: result.nights,
                  numRooms: result.numRooms,
                  totalAmountINR: result.totalAmountINR,
                  advancePaidINR: result.advancePaidINR,
                  advanceBaseINR: result.advanceBaseINR,
                  advanceGstINR: result.advanceGstINR,
                  remainingBalanceINR: result.remainingBalanceINR,
                  remainingPaymentOption: result.remainingPaymentOption,
                  paymentReference: result.paymentReference || body.paymentReference,
                  bookingUrl
                }
              });
            } catch (_) {}
          } catch (_) {}
        }

        if (result.bookingToken) {
          const secFlag = isHttpsReq ? '; Secure' : '';
          res.setHeader('Set-Cookie', [
            `tm_latest_booking_token=${encodeURIComponent(result.bookingToken)}; Path=/; SameSite=Lax; Max-Age=2592000${secFlag}`,
            `tm_latest_booking_ref=${encodeURIComponent(result.bookingReference)}; Path=/; SameSite=Lax; Max-Age=2592000${secFlag}`
          ]);
        }
        sendJson(200, result);
      } catch (e) {
        const statusCode = e.acceptedByOther ? 409 : 400;
        const errMsg = e.acceptedByOther
          ? `Sorry, this tour request has already been accepted by other partner (${e.acceptedByName || 'Another Partner'}).`
          : (e.message || 'Could not accept request');
        sendJson(statusCode, {
          error: errMsg,
          acceptedByOther: !!e.acceptedByOther,
          acceptedByName: e.acceptedByName || 'Another Partner',
          needsSignup: !!e.needsSignup,
          accountExists: e.accountExists
        });
      }
    });
    return;
  }

  // GET /api/bookings/:id/receipt.pdf & /receipt — Generate / View / Download Official TripMozy PDF Receipt
  if (
    method === 'GET' &&
    (pathname.match(/^\/api\/bookings\/[^/]+\/receipt\.pdf$/i) || pathname.match(/^\/api\/bookings\/[^/]+\/receipt$/i))
  ) {
    const isPdf = pathname.toLowerCase().endsWith('/receipt.pdf');
    const idOrRef = decodeURIComponent(pathname.split('/')[3] || '');
    const isDownload = reqUrl.searchParams.get('download') === '1' || reqUrl.searchParams.get('dl') === '1';

    const cookieHeader = req.headers['cookie'] || '';
    let cookieToken = '';
    const bkgTokenMatch = cookieHeader.match(/(^|;\s*)tm_latest_booking_token=([^;]*)/);
    const reqTokenMatch = cookieHeader.match(/(^|;\s*)tm_latest_request_token=([^;]*)/);
    if (bkgTokenMatch) cookieToken = decodeURIComponent(bkgTokenMatch[2]);
    else if (reqTokenMatch) cookieToken = decodeURIComponent(reqTokenMatch[2]);

    const rawToken = reqUrl.searchParams.get('token') || req.headers['x-request-token'] || cookieToken || '';
    const decodedTok = verifySignedActionOrRequestToken(rawToken, idOrRef);
    const adminCtx = getValidatedAdminSession();
    const authToken = getAuthToken();
    const userSession = authToken ? authService.validateSession(authToken) : null;

    try {
      let details = reqService.getRequestDetails(idOrRef, true);
      if (!details && rawToken && decodedTok) {
        try {
          reqService.rehydrateRequestFromToken(rawToken, idOrRef);
          details = reqService.getRequestDetails(idOrRef, true);
        } catch (rehErr) {
          console.error('[GET /receipt Rehydration Error]', rehErr.message);
        }
      }

      if (!details || !details.request) {
        return sendJson(404, { error: 'Booking or receipt record not found.' });
      }

      const reqRec = details.request;
      const bkgRec = details.booking;
      const tokenMatches = Boolean(
        decodedTok && (
          decodedTok.reqId === reqRec.id ||
          decodedTok.ref === reqRec.request_reference ||
          (bkgRec && (decodedTok.bkgId === bkgRec.id || decodedTok.bkgRef === bkgRec.booking_reference))
        )
      );
      const isOwner = Boolean(
        userSession && userSession.authenticated && userSession.user && (
          reqRec.customer_id === userSession.user.id ||
          (userSession.user.email && reqRec.guest_email && userSession.user.email.toLowerCase() === reqRec.guest_email.toLowerCase()) ||
          (bkgRec && userSession.vendorId && bkgRec.vendor_id === userSession.vendorId)
        )
      );
      if (!adminCtx && !tokenMatches && !isOwner) {
        return sendJson(403, { error: 'Access denied: valid booking session or signed token required for receipt access.' });
      }

      if (details.request.status !== 'booked' && !details.booking) {
        return sendJson(409, { error: 'Official receipt is available only after the 30% advance deposit is confirmed.' });
      }

      if (isPdf) {
        const { buffer, filename } = generateReceiptPdfBuffer(details);
        res.writeHead(200, {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `${isDownload ? 'attachment' : 'inline'}; filename="${filename}"`,
          'Content-Length': buffer.length,
          'Cache-Control': 'no-store'
        });
        res.end(buffer);
      } else {
        const model = buildReceiptModel(details);
        sendJson(200, { success: true, receipt: model });
      }
    } catch (e) {
      console.error('[GET /receipt Error]', e.message);
      sendJson(500, { error: e.message || 'Could not generate receipt PDF' });
    }
    return;
  }

  // GET /api/bookings/:id — Retrieve confirmed booking details (Owner, vendor, admin, or signed token)
  if (pathname.startsWith('/api/bookings/') && pathname !== '/api/bookings/confirm' && method === 'GET') {
    const idOrRef = decodeURIComponent(pathname.replace('/api/bookings/', ''));
    try {
      const booking = db.queryOne(`
        SELECT b.*, p.name as property_name, p.city as property_city, p.address_line,
               p.check_in_time, p.check_out_time, p.star_rating, p.vendor_id as property_vendor_id,
               rt.name as room_type_name,
               v.contact_phone as hotel_contact_phone, v.business_name as hotel_vendor_name
        FROM bookings b
        JOIN properties p ON b.property_id = p.id
        JOIN room_types rt ON b.room_type_id = rt.id
        JOIN vendor_accounts v ON p.vendor_id = v.id
        WHERE b.id = ? OR b.booking_reference = ?
      `, [idOrRef, idOrRef]);

      if (!booking) return sendJson(404, { error: 'Booking not found' });

      const adminCtx = getValidatedAdminSession();
      const rawToken = reqUrl.searchParams.get('token') || req.headers['x-request-token'] || readCookieValue('tm_latest_booking_token') || readCookieValue('tm_latest_request_token') || '';
      const decodedTok = verifySignedActionOrRequestToken(rawToken, idOrRef);
      const authToken = getAuthToken();
      const userSession = authToken ? authService.validateSession(authToken) : null;
      const isOwner = Boolean(
        userSession && userSession.authenticated && (
          booking.customer_id === userSession.user?.id ||
          (userSession.user?.email && booking.guest_email && userSession.user.email.toLowerCase() === booking.guest_email.toLowerCase()) ||
          (userSession.role === 'vendor' && userSession.vendorId && userSession.vendorId === booking.property_vendor_id)
        )
      );
      const tokenMatches = Boolean(
        decodedTok && (
          decodedTok.bkgId === booking.id ||
          decodedTok.bkgRef === booking.booking_reference ||
          decodedTok.reqId === booking.request_id
        )
      );
      if (!adminCtx && !isOwner && !tokenMatches) {
        return sendJson(403, { error: 'Access denied: booking details require owner session or valid booking token.' });
      }

      sendJson(200, { success: true, booking });
    } catch (e) {
      sendJson(500, { error: e.message });
    }
    return;
  }

  // --------------------------------------------------------------------------
  // ROUTING: Public Tour Packages Catalog & Customer Dashboard APIs
  // --------------------------------------------------------------------------
  if (pathname === '/api/packages' && method === 'GET') {
    try {
      const destination = reqUrl.searchParams.get('destination') || '';
      const limit = parseInt(reqUrl.searchParams.get('limit') || '50', 10);
      const packages = packageService.listPublishedPackages({ destination, limit });
      sendJson(200, { success: true, packages });
    } catch (e) {
      sendJson(500, { error: e.message });
    }
    return;
  }

  if (pathname === '/api/customer/dashboard' && method === 'GET') {
    const auth = verifyRoleAuth([ROLES.CUSTOMER, ROLES.ADMIN], 'customer');
    if (!auth) return;
    try {
      const u = auth.session.user;
      const userEmail = (u.email || '').toLowerCase();
      const requests = db.query(`
        SELECT r.*, b.id as booking_id, b.booking_reference, b.status as booking_status,
               b.total_amount_paise as booked_total_paise, b.advance_paid_paise
        FROM hotel_booking_requests r
        LEFT JOIN bookings b ON b.request_id = r.id
        WHERE r.customer_id = ? OR LOWER(r.guest_email) = ?
        ORDER BY r.created_at DESC
        LIMIT 50
      `, [u.id, userEmail]);

      const bookings = db.query(`
        SELECT b.*, p.name as property_name, p.city as property_city, v.business_name as vendor_name
        FROM bookings b
        JOIN properties p ON b.property_id = p.id
        JOIN vendor_accounts v ON p.vendor_id = v.id
        WHERE b.customer_id = ? OR LOWER(b.guest_email) = ?
        ORDER BY b.created_at DESC
        LIMIT 50
      `, [u.id, userEmail]);

      const rides = captainService.listCustomerRides(u.id, auth.context);
      sendJson(200, { success: true, user: u, requests, bookings, rides });
    } catch (e) {
      sendJson(500, { error: e.message });
    }
    return;
  }

  if (pathname === '/api/customer/profile/update' && method === 'POST') {
    const auth = verifyRoleAuth([ROLES.CUSTOMER, ROLES.ADMIN], 'customer');
    if (!auth) return;
    readBody((err, body) => {
      if (err) return sendJson(400, { error: 'Invalid JSON' });
      try {
        const fullName = String(body?.fullName || '').trim();
        if (!fullName || fullName.length < 2) {
          return sendJson(400, { error: 'Full name must be at least 2 characters' });
        }
        const city = body?.city ? String(body.city).trim().slice(0, 80) : null;
        db.execute(`
          UPDATE user_profiles
          SET full_name = ?, city = COALESCE(?, city), updated_at = datetime('now')
          WHERE id = ?
        `, [fullName, city, auth.context.user.id]);
        const updated = db.queryOne('SELECT id, full_name, email, phone, role, status, city FROM user_profiles WHERE id = ?', [auth.context.user.id]);
        sendJson(200, { success: true, user: updated });
      } catch (e) {
        sendJson(400, { error: e.message });
      }
    });
    return;
  }

  if (pathname === '/api/customer/rides' && method === 'GET') {
    const auth = verifyRoleAuth([ROLES.CUSTOMER, ROLES.ADMIN], 'customer');
    if (!auth) return;
    try {
      const rides = captainService.listCustomerRides(auth.context.user.id, auth.context);
      sendJson(200, { success: true, rides });
    } catch (e) {
      sendJson(500, { error: e.message });
    }
    return;
  }

  if (pathname === '/api/customer/rides' && method === 'POST') {
    const auth = verifyRoleAuth([ROLES.CUSTOMER, ROLES.ADMIN], 'customer');
    if (!auth) return;
    readBody((err, body) => {
      if (err) return sendJson(400, { error: 'Invalid JSON' });
      try {
        const ride = captainService.createRideRequest({
          customerId: auth.context.user.id,
          passengerName: body?.passengerName || body?.customerName || auth.session.user.full_name || auth.session.user.displayName,
          passengerPhone: body?.passengerPhone || body?.customerPhone || auth.session.user.phone || '',
          pickupLocation: body?.pickupLocation,
          dropLocation: body?.dropLocation,
          pickupDatetime: body?.pickupDatetime,
          vehicleType: body?.vehicleType || 'Sedan',
          fareINR: body?.fareINR || body?.estimatedFareINR || 1500,
          bookingId: body?.bookingId || null,
          notes: body?.notes || ''
        });
        sendJson(201, { success: true, ride });
      } catch (e) {
        sendJson(400, { error: e.message });
      }
    });
    return;
  }

  // --------------------------------------------------------------------------
  // ROUTING: Vendor API Endpoints
  // --------------------------------------------------------------------------

  // Resolve authenticated vendor scope for GET /api/vendor/requests and /api/vendor/info.
  // Non-Aman signed-in operators are strictly pinned to their own vendorId.
  const resolveScopedVendorId = () => {
    const auth = verifyRoleAuth([ROLES.VENDOR, ROLES.ADMIN], 'vendor');
    if (!auth) return { responded: true };
    const { session, context } = auth;
    const rawParam = reqUrl.searchParams.get('vendorId');
    const requestedVendorId = (rawParam && rawParam !== 'null' && rawParam !== 'undefined') ? rawParam : null;

    if (session.role === 'vendor' && !isAmanVendorSession(session)) {
      if (!session.vendorId) {
        return { forbidden: true, error: 'No vendor account linked to this session.' };
      }
      if (requestedVendorId && requestedVendorId !== session.vendorId) {
        return { forbidden: true, error: 'Access denied: you can only view your own tour operator dashboard.' };
      }
      return { vendorId: session.vendorId, session, context };
    }

    let vendorId = requestedVendorId || session.vendorId || null;
    if (!vendorId) {
      vendorId = readCookieValue('tm_vendor_id') || null;
    }
    if (!vendorId || vendorId === 'null' || vendorId === 'undefined') {
      const firstVendor = db.queryOne("SELECT id FROM vendor_accounts WHERE LOWER(TRIM(status)) = 'active' ORDER BY created_at ASC LIMIT 1");
      vendorId = firstVendor ? firstVendor.id : null;
    }
    if (!vendorId) {
      return { forbidden: true, error: 'No active vendor account found.' };
    }
    return { vendorId, session, context };
  };

  // POST /api/vendor/rehydrate-requests — Ensure HMAC-signed active tour requests exist on this instance
  if (pathname === '/api/vendor/rehydrate-requests' && method === 'POST') {
    readBody((err, body) => {
      if (err) return sendJson(400, { error: 'Invalid JSON request body' });
      try {
        const tokens = Array.isArray(body && body.tokens) ? body.tokens.slice(0, 20) : [];
        let rehydratedCount = 0;
        for (const t of tokens) {
          if (typeof t === 'string' && t.includes('.') && reqService.rehydrateRequestFromToken(t)) {
            rehydratedCount++;
          }
        }
        sendJson(200, { success: true, rehydratedCount });
      } catch (e) {
        sendJson(400, { error: e.message });
      }
    });
    return;
  }

  // GET /api/vendor/requests?vendorId=xxx  — List all incoming requests for an authenticated vendor
  if (pathname === '/api/vendor/requests' && method === 'GET') {
    const scope = resolveScopedVendorId();
    if (scope.responded) return;
    if (scope.forbidden) {
      return sendJson(403, { error: scope.error });
    }
    const vendorId = scope.vendorId;
    try {
      const actorCtx = isAmanVendorSession(scope.session) ? null : scope.context;
      const requests = vendorService.getIncomingRequests(vendorId, actorCtx);
      const enriched = requests.map(r => {
        const text = notifService.generateWhatsAppText('hotel_request_received', {
          propertyName: r.property_name,
          destination: r.destination,
          checkInDate: r.check_in_date,
          checkOutDate: r.check_out_date,
          nights: r.nights,
          numAdults: r.num_adults,
          numRooms: r.num_rooms,
          totalBudgetINR: r.total_budget_inr,
          rawToken: r.recipient_id
        });
        const vInfo = db.queryOne('SELECT contact_phone FROM vendor_accounts WHERE id = ?', [vendorId]);
        const cleanPhone = (vInfo && vInfo.contact_phone) ? vInfo.contact_phone.replace(/\D/g, '') : '';
        const waLink = cleanPhone ? `https://wa.me/${cleanPhone}?text=${encodeURIComponent(text)}` : '#';
        return {
          ...r,
          waDirectLink: waLink
        };
      });
      sendJson(200, { success: true, requests: enriched });
    } catch (e) {
      sendJson(e.name === 'AccessControlError' ? 403 : 400, { error: e.message });
    }
    return;
  }

  // GET /api/vendor/info?vendorId=xxx  — Get authenticated vendor and property info
  if (pathname === '/api/vendor/info' && method === 'GET') {
    const scope = resolveScopedVendorId();
    if (scope.responded) return;
    if (scope.forbidden) {
      return sendJson(403, { error: scope.error });
    }
    const vendorId = scope.vendorId;
    try {
      let vendor = db.queryOne('SELECT id, business_name, contact_person, contact_email, contact_phone, verification_status, status FROM vendor_accounts WHERE id = ?', [vendorId]);
      if (!vendor) return sendJson(404, { error: 'Vendor not found' });
      vendorService.ensureVendorActiveFleet(db, vendorId);
      const properties = db.query('SELECT id, name, city, state, property_type, star_rating, status FROM properties WHERE vendor_id = ?', [vendorId]);
      const packages = packageService.listVendorPackages(vendorId, isAmanVendorSession(scope.session) ? null : scope.context);
      sendJson(200, { success: true, vendor, properties, packages });
    } catch (e) {
      sendJson(e.name === 'AccessControlError' ? 403 : 400, { error: e.message });
    }
    return;
  }

  // GET /api/vendor/list  — Full active operator switcher is restricted exclusively to amanvishwakarma8016@gmail.com
  if (pathname === '/api/vendor/list' && method === 'GET') {
    const session = getAuthenticatedVendorSession();
    try {
      if (isAmanVendorSession(session)) {
        const vendors = db.query(`
          SELECT id, business_name, contact_person, verification_status, status 
          FROM vendor_accounts 
          WHERE LOWER(TRIM(status)) = 'active'
          ORDER BY 
            CASE WHEN id = '2f9816f8-f5e9-4f65-bee1-4b378133da81' THEN 0 ELSE 1 END,
            business_name ASC
        `);
        return sendJson(200, { success: true, canSwitchVendors: true, vendors });
      }
      if (session && session.authenticated && session.role === 'vendor' && session.vendorId) {
        const ownVendor = db.queryOne(`
          SELECT id, business_name, contact_person, verification_status, status
          FROM vendor_accounts
          WHERE id = ? AND LOWER(TRIM(status)) = 'active'
        `, [session.vendorId]);
        return sendJson(200, { success: true, canSwitchVendors: false, vendors: ownVendor ? [ownVendor] : [] });
      }
      sendJson(200, { success: true, canSwitchVendors: false, vendors: [] });
    } catch (e) {
      sendJson(400, { error: e.message });
    }
    return;
  }

  // POST /api/vendor/recipients/:id/accept  — Accept a request (generate offer, authenticated vendor)
  if (pathname.match(/^\/api\/vendor\/recipients\/[^/]+\/accept$/) && method === 'POST') {
    const auth = verifyRoleAuth([ROLES.VENDOR, ROLES.ADMIN], 'vendor');
    if (!auth) return;
    const recipientId = pathname.split('/')[4];
    readBody(async (err, body) => {
      if (err) return sendJson(400, { error: 'Invalid JSON' });
      try {
        const recipient = db.queryOne('SELECT r.property_id, r.vendor_id, req.total_budget_paise FROM booking_request_recipients r JOIN hotel_booking_requests req ON r.request_id = req.id WHERE r.id = ?', [recipientId]);
        if (!recipient) return sendJson(404, { error: 'Recipient not found' });

        // Get the first active room type for this recipient's property if not specified
        let roomTypeId = body.roomTypeId;
        if (!roomTypeId) {
          const room = db.queryOne('SELECT rt.id FROM room_types rt JOIN room_rates rr ON rt.id = rr.room_type_id WHERE rt.property_id = ? AND rt.is_active=1 AND rr.is_active=1 LIMIT 1', [recipient.property_id]);
          if (!room) return sendJson(400, { error: 'No active room types found for this property' });
          roomTypeId = room.id;
        }

        const customTotalPaise = body.customTotalPaise || body.totalQuotePaise || (body.customNightlyRatePaise ? null : recipient.total_budget_paise);
        const actorCtx = isAmanVendorSession(auth.session) ? null : auth.context;

        const result = vendorService.acceptRequest({
          recipientId,
          roomTypeId,
          customNightlyRatePaise: body.customNightlyRatePaise || null,
          customTotalPaise,
          mealPlan: body.mealPlan || 'Breakfast Included',
          actorContext: actorCtx
        });
        await notifService.waitForPendingDispatches();
        sendJson(200, result);
      } catch (e) {
        if (e.name === 'AccessControlError') {
          return sendJson(403, { error: e.message });
        }
        const statusCode = e.acceptedByOther ? 409 : 400;
        const errMsg = e.acceptedByOther
          ? `Sorry, this tour request has already been accepted by other partner (${e.acceptedByName || 'Another Partner'}).`
          : (e.message || 'Could not accept request');
        sendJson(statusCode, {
          error: errMsg,
          acceptedByOther: !!e.acceptedByOther,
          acceptedByName: e.acceptedByName || 'Another Partner',
          needsSignup: !!e.needsSignup,
          accountExists: e.accountExists
        });
      }
    });
    return;
  }

  // POST /api/vendor/recipients/:id/reject  — Reject a request (authenticated vendor)
  if (pathname.match(/^\/api\/vendor\/recipients\/[^/]+\/reject$/) && method === 'POST') {
    const auth = verifyRoleAuth([ROLES.VENDOR, ROLES.ADMIN], 'vendor');
    if (!auth) return;
    const recipientId = pathname.split('/')[4];
    readBody((err, body) => {
      if (err) return sendJson(400, { error: 'Invalid JSON' });
      try {
        const actorCtx = isAmanVendorSession(auth.session) ? null : auth.context;
        const result = vendorService.rejectRequest({
          recipientId,
          reason: body.reason || 'unavailable',
          note: body.note || '',
          actorContext: actorCtx
        });
        sendJson(200, result);
      } catch (e) {
        if (e.name === 'AccessControlError') {
          return sendJson(403, { error: e.message });
        }
        const statusCode = e.acceptedByOther ? 409 : 400;
        const errMsg = e.acceptedByOther
          ? `Sorry, this tour request has already been accepted by other partner (${e.acceptedByName || 'Another Partner'}).`
          : (e.message || 'Could not reject request');
        sendJson(statusCode, {
          error: errMsg,
          acceptedByOther: !!e.acceptedByOther,
          acceptedByName: e.acceptedByName || 'Another Partner',
          needsSignup: !!e.needsSignup,
          accountExists: e.accountExists
        });
      }
    });
    return;
  }

  // Tour Operator Package Management APIs (/api/vendor/packages*)
  if (pathname === '/api/vendor/packages' && method === 'GET') {
    const scope = resolveScopedVendorId();
    if (scope.responded) return;
    if (scope.forbidden) return sendJson(403, { error: scope.error });
    try {
      const actorCtx = isAmanVendorSession(scope.session) ? null : scope.context;
      const packages = packageService.listVendorPackages(scope.vendorId, actorCtx);
      sendJson(200, { success: true, packages });
    } catch (e) {
      sendJson(e.name === 'AccessControlError' ? 403 : 400, { error: e.message });
    }
    return;
  }

  if (pathname === '/api/vendor/packages' && method === 'POST') {
    const auth = verifyRoleAuth([ROLES.VENDOR, ROLES.ADMIN], 'vendor');
    if (!auth) return;
    readBody((err, body) => {
      if (err) return sendJson(400, { error: 'Invalid JSON' });
      try {
        const requestedVendorId = body?.vendorId || null;
        const targetVendorId = (auth.context.isAdmin() || isAmanVendorSession(auth.session))
          ? (requestedVendorId || auth.session.vendorId)
          : auth.session.vendorId;
        const pkg = packageService.createPackage({
          vendorId: targetVendorId,
          title: body?.title,
          destination: body?.destination,
          durationNights: body?.durationNights,
          pricePerPersonINR: body?.pricePerPersonINR,
          totalPriceINR: body?.totalPriceINR,
          availableSlots: body?.availableSlots,
          itinerary: body?.itinerary,
          inclusions: body?.inclusions,
          exclusions: body?.exclusions,
          overview: body?.overview,
          status: body?.status || 'published',
          actorContext: isAmanVendorSession(auth.session) ? null : auth.context
        });
        sendJson(201, { success: true, package: pkg });
      } catch (e) {
        sendJson(e.name === 'AccessControlError' ? 403 : 400, { error: e.message });
      }
    });
    return;
  }

  if (pathname.match(/^\/api\/vendor\/packages\/[^/]+$/) && (method === 'PATCH' || method === 'PUT')) {
    const auth = verifyRoleAuth([ROLES.VENDOR, ROLES.ADMIN], 'vendor');
    if (!auth) return;
    const packageId = pathname.split('/')[4];
    readBody((err, body) => {
      if (err) return sendJson(400, { error: 'Invalid JSON' });
      try {
        const actorCtx = isAmanVendorSession(auth.session) ? null : auth.context;
        const pkg = packageService.updatePackage(packageId, body || {}, actorCtx);
        sendJson(200, { success: true, package: pkg });
      } catch (e) {
        sendJson(e.name === 'AccessControlError' ? 403 : 400, { error: e.message });
      }
    });
    return;
  }

  if (pathname.match(/^\/api\/vendor\/packages\/[^/]+$/) && method === 'DELETE') {
    const auth = verifyRoleAuth([ROLES.VENDOR, ROLES.ADMIN], 'vendor');
    if (!auth) return;
    const packageId = pathname.split('/')[4];
    try {
      const actorCtx = isAmanVendorSession(auth.session) ? null : auth.context;
      const result = packageService.deletePackage(packageId, actorCtx);
      sendJson(200, result);
    } catch (e) {
      sendJson(e.name === 'AccessControlError' ? 403 : 400, { error: e.message });
    }
    return;
  }

  // --------------------------------------------------------------------------
  // ROUTING: Cab Captain Dashboard & Ride Lifecycle APIs
  // --------------------------------------------------------------------------
  if (pathname === '/api/captain/dashboard' && method === 'GET') {
    const auth = verifyRoleAuth([ROLES.CAB_CAPTAIN, ROLES.ADMIN], 'cab_captain');
    if (!auth) return;
    try {
      const targetCaptainId = auth.context.isAdmin()
        ? (reqUrl.searchParams.get('captainId') || auth.context.captainId)
        : auth.context.captainId;
      if (!targetCaptainId) {
        return sendJson(404, { error: 'No Cab Captain profile linked to this account.' });
      }
      const dashboard = captainService.getCaptainDashboardData(targetCaptainId, auth.context);
      sendJson(200, { success: true, ...dashboard });
    } catch (e) {
      sendJson(e.name === 'AccessControlError' ? 403 : 400, { error: e.message });
    }
    return;
  }

  if (pathname === '/api/captain/profile/update' && method === 'POST') {
    const auth = verifyRoleAuth([ROLES.CAB_CAPTAIN, ROLES.ADMIN], 'cab_captain');
    if (!auth) return;
    readBody((err, body) => {
      if (err) return sendJson(400, { error: 'Invalid JSON' });
      try {
        const targetCaptainId = auth.context.isAdmin() ? (body?.captainId || auth.context.captainId) : auth.context.captainId;
        const captain = captainService.updateCaptainProfile(targetCaptainId, body || {}, auth.context);
        sendJson(200, { success: true, captain });
      } catch (e) {
        sendJson(e.name === 'AccessControlError' ? 403 : 400, { error: e.message });
      }
    });
    return;
  }

  if (pathname === '/api/captain/availability' && method === 'POST') {
    const auth = verifyRoleAuth([ROLES.CAB_CAPTAIN, ROLES.ADMIN], 'cab_captain');
    if (!auth) return;
    readBody((err, body) => {
      if (err) return sendJson(400, { error: 'Invalid JSON' });
      try {
        const targetCaptainId = auth.context.isAdmin() ? (body?.captainId || auth.context.captainId) : auth.context.captainId;
        const captain = captainService.setAvailability(targetCaptainId, body?.availabilityStatus, auth.context);
        sendJson(200, { success: true, captain });
      } catch (e) {
        sendJson(e.name === 'AccessControlError' ? 403 : 400, { error: e.message });
      }
    });
    return;
  }

  if (pathname.match(/^\/api\/captain\/rides\/[^/]+\/accept$/) && method === 'POST') {
    const auth = verifyRoleAuth([ROLES.CAB_CAPTAIN, ROLES.ADMIN], 'cab_captain');
    if (!auth) return;
    const rideId = pathname.split('/')[4];
    readBody((err, body) => {
      if (err) return sendJson(400, { error: 'Invalid JSON' });
      try {
        const targetCaptainId = auth.context.isAdmin() ? (body?.captainId || auth.context.captainId) : auth.context.captainId;
        const out = captainService.acceptRide(rideId, targetCaptainId, auth.context);
        sendJson(200, { success: true, ...out });
      } catch (e) {
        if (e.name === 'AccessControlError') return sendJson(403, { error: e.message });
        sendJson(e.statusCode || (e.message && e.message.toLowerCase().includes('already') ? 409 : 400), { error: e.message });
      }
    });
    return;
  }

  if (pathname.match(/^\/api\/captain\/rides\/[^/]+\/reject$/) && method === 'POST') {
    const auth = verifyRoleAuth([ROLES.CAB_CAPTAIN, ROLES.ADMIN], 'cab_captain');
    if (!auth) return;
    const rideId = pathname.split('/')[4];
    readBody((err, body) => {
      if (err) return sendJson(400, { error: 'Invalid JSON' });
      try {
        const targetCaptainId = auth.context.isAdmin() ? (body?.captainId || auth.context.captainId) : auth.context.captainId;
        const ride = captainService.rejectRide(rideId, targetCaptainId, body?.reason || 'unavailable', auth.context);
        sendJson(200, { success: true, ride });
      } catch (e) {
        sendJson(e.name === 'AccessControlError' ? 403 : 400, { error: e.message });
      }
    });
    return;
  }

  if (pathname.match(/^\/api\/captain\/rides\/[^/]+\/status$/) && method === 'POST') {
    const auth = verifyRoleAuth([ROLES.CAB_CAPTAIN, ROLES.ADMIN], 'cab_captain');
    if (!auth) return;
    const rideId = pathname.split('/')[4];
    readBody((err, body) => {
      if (err) return sendJson(400, { error: 'Invalid JSON' });
      try {
        const targetCaptainId = auth.context.isAdmin() ? (body?.captainId || auth.context.captainId) : auth.context.captainId;
        const ride = captainService.transitionRideStatus(rideId, targetCaptainId, body?.status, auth.context);
        sendJson(200, { success: true, ride });
      } catch (e) {
        sendJson(e.name === 'AccessControlError' ? 403 : 400, { error: e.message });
      }
    });
    return;
  }

  // GET /api/notifications  — View dispatched WhatsApp, Email and SMS notifications (Admin Only)
  if (pathname === '/api/notifications' && method === 'GET') {
    const adminCtx = verifyAdminAuth();
    if (!adminCtx) return;
    try {
      const limit = parseInt(reqUrl.searchParams.get('limit') || '20', 10);
      const rows = db.query('SELECT * FROM notifications ORDER BY created_at DESC LIMIT ?', [limit]);
      sendJson(200, { success: true, count: rows.length, notifications: rows });
    } catch (e) {
      sendJson(500, { error: e.message });
    }
    return;
  }

  // --------------------------------------------------------------------------
  // ADMIN API ENDPOINTS (Protected with Session Authentication)
  // --------------------------------------------------------------------------

  if (pathname === '/api/admin/metrics' && method === 'GET') {
    const adminCtx = verifyAdminAuth();
    if (!adminCtx) return;
    try {
      const metrics = adminService.getOperationalMetrics(adminCtx);
      sendJson(200, metrics);
    } catch (e) {
      sendJson(403, { error: e.message });
    }
    return;
  }

  // GET /api/admin/movements — Full Movement & Request Oversight
  if (pathname === '/api/admin/movements' && method === 'GET') {
    const adminCtx = verifyAdminAuth();
    if (!adminCtx) return;
    try {
      const movements = adminService.getAllMovements(adminCtx);
      let awaiting_operators = 0;
      let quoted_active = 0;
      let completed_booked = 0;
      let total_deposit_collected_inr = 0;
      let total_gmv_inr = 0;

      for (const m of movements) {
        if (m.requestStatus === 'awaiting_responses') awaiting_operators++;
        if (m.requestStatus === 'offers_available') quoted_active++;
        if (m.requestStatus === 'booked' || m.payment?.isPaid) {
          completed_booked++;
          total_deposit_collected_inr += (m.payment?.advancePaidINR || 0);
        }
        total_gmv_inr += (m.quote?.totalPackageINR || m.tour?.totalBudgetINR || 0);
      }

      const summary = {
        total_requests: movements.length,
        awaiting_operators,
        quoted_active,
        completed_booked,
        total_deposit_collected_inr,
        total_gmv_inr
      };

      sendJson(200, { success: true, movements, requests: movements, summary });
    } catch (e) {
      sendJson(403, { error: e.message });
    }
    return;
  }

  // GET /api/admin/vendors — List all registered tour operators
  if (pathname === '/api/admin/vendors' && method === 'GET') {
    const adminCtx = verifyAdminAuth();
    if (!adminCtx) return;
    try {
      const vendors = adminService.getAllVendors(adminCtx);
      sendJson(200, { success: true, vendors, operators: vendors });
    } catch (e) {
      sendJson(403, { error: e.message });
    }
    return;
  }

  // POST /api/admin/vendors — Add a new tour operator
  if (pathname === '/api/admin/vendors' && method === 'POST') {
    const adminCtx = verifyAdminAuth();
    if (!adminCtx) return;
    readBody((err, body) => {
      if (err) return sendJson(400, { error: 'Invalid JSON' });
      try {
        const vendor = adminService.addVendor({ ...body, actorContext: adminCtx });
        sendJson(201, { success: true, vendor });
      } catch (e) {
        sendJson(400, { error: e.message });
      }
    });
    return;
  }

  // POST or PATCH /api/admin/vendors/:id/status — Toggle operator status
  if (pathname.match(/^\/api\/admin\/vendors\/[^/]+\/status$/) && (method === 'POST' || method === 'PATCH')) {
    const adminCtx = verifyAdminAuth();
    if (!adminCtx) return;
    const vendorId = pathname.split('/')[4];
    readBody((err, body) => {
      if (err) return sendJson(400, { error: 'Invalid JSON' });
      try {
        const result = adminService.updateVendorStatus({ vendorId, ...body, actorContext: adminCtx });
        sendJson(200, result);
      } catch (e) {
        sendJson(400, { error: e.message });
      }
    });
    return;
  }

  // DELETE /api/admin/vendors/:id — Remove tour operator
  if (pathname.match(/^\/api\/admin\/vendors\/[^/]+$/) && method === 'DELETE') {
    const adminCtx = verifyAdminAuth();
    if (!adminCtx) return;
    const vendorId = pathname.split('/')[4];
    try {
      const result = adminService.removeVendor({ vendorId, actorContext: adminCtx });
      sendJson(200, result);
    } catch (e) {
      sendJson(400, { error: e.message });
    }
    return;
  }

  // GET /api/featured-tours or /api/admin/featured-tours — Featured Tour Cards
  if ((pathname === '/api/featured-tours' || pathname === '/api/admin/featured-tours') && method === 'GET') {
    try {
      const tours = adminService.getFeaturedTours();
      sendJson(200, { success: true, tours, featuredTours: tours });
    } catch (e) {
      sendJson(400, { error: e.message });
    }
    return;
  }

  // POST /api/admin/featured-tours — Add a featured tour card
  if (pathname === '/api/admin/featured-tours' && method === 'POST') {
    const adminCtx = verifyAdminAuth();
    if (!adminCtx) return;
    readBody((err, body) => {
      if (err) return sendJson(400, { error: 'Invalid JSON' });
      try {
        const tour = adminService.addFeaturedTour({ ...body, actorContext: adminCtx });
        sendJson(201, { success: true, tour });
      } catch (e) {
        sendJson(400, { error: e.message });
      }
    });
    return;
  }

  // DELETE /api/admin/featured-tours/:id — Remove a featured tour card
  if (pathname.match(/^\/api\/admin\/featured-tours\/[^/]+$/) && method === 'DELETE') {
    const adminCtx = verifyAdminAuth();
    if (!adminCtx) return;
    const id = pathname.split('/')[4];
    try {
      const result = adminService.removeFeaturedTour({ id, actorContext: adminCtx });
      sendJson(200, result);
    } catch (e) {
      sendJson(400, { error: e.message });
    }
    return;
  }

  // GET /api/admin/users — List platform user accounts across all roles
  if (pathname === '/api/admin/users' && method === 'GET') {
    const adminCtx = verifyAdminAuth();
    if (!adminCtx) return;
    try {
      const users = adminService.getAllUsers(adminCtx);
      sendJson(200, { success: true, users });
    } catch (e) {
      sendJson(403, { error: e.message });
    }
    return;
  }

  if (pathname.match(/^\/api\/admin\/users\/[^/]+\/status$/) && (method === 'POST' || method === 'PATCH')) {
    const adminCtx = verifyAdminAuth();
    if (!adminCtx) return;
    const userId = pathname.split('/')[4];
    readBody((err, body) => {
      if (err) return sendJson(400, { error: 'Invalid JSON' });
      try {
        const result = adminService.updateUserStatus({ userId, ...body, actorContext: adminCtx });
        sendJson(200, result);
      } catch (e) {
        sendJson(400, { error: e.message });
      }
    });
    return;
  }

  // GET /api/admin/captains — List all registered Cab Captains
  if (pathname === '/api/admin/captains' && method === 'GET') {
    const adminCtx = verifyAdminAuth();
    if (!adminCtx) return;
    try {
      const captains = adminService.getAllCabCaptains(adminCtx);
      sendJson(200, { success: true, captains });
    } catch (e) {
      sendJson(403, { error: e.message });
    }
    return;
  }

  if (pathname.match(/^\/api\/admin\/captains\/[^/]+\/status$/) && (method === 'POST' || method === 'PATCH')) {
    const adminCtx = verifyAdminAuth();
    if (!adminCtx) return;
    const captainId = pathname.split('/')[4];
    readBody((err, body) => {
      if (err) return sendJson(400, { error: 'Invalid JSON' });
      try {
        const result = adminService.updateCaptainStatus({ captainId, ...body, actorContext: adminCtx });
        sendJson(200, result);
      } catch (e) {
        sendJson(400, { error: e.message });
      }
    });
    return;
  }

  // GET /api/admin/rides, /api/admin/packages, /api/admin/payments, /api/admin/audit-logs
  if (pathname === '/api/admin/rides' && method === 'GET') {
    const adminCtx = verifyAdminAuth();
    if (!adminCtx) return;
    try {
      const rides = adminService.getAllRides(adminCtx);
      sendJson(200, { success: true, rides });
    } catch (e) {
      sendJson(403, { error: e.message });
    }
    return;
  }

  if (pathname === '/api/admin/packages' && method === 'GET') {
    const adminCtx = verifyAdminAuth();
    if (!adminCtx) return;
    try {
      const packages = adminService.getAllPackages(adminCtx);
      sendJson(200, { success: true, packages });
    } catch (e) {
      sendJson(403, { error: e.message });
    }
    return;
  }

  if (pathname === '/api/admin/payments' && method === 'GET') {
    const adminCtx = verifyAdminAuth();
    if (!adminCtx) return;
    try {
      const payments = adminService.getAllPayments(adminCtx);
      sendJson(200, { success: true, payments });
    } catch (e) {
      sendJson(403, { error: e.message });
    }
    return;
  }

  if (pathname === '/api/admin/audit-logs' && method === 'GET') {
    const adminCtx = verifyAdminAuth();
    if (!adminCtx) return;
    try {
      const limit = parseInt(reqUrl.searchParams.get('limit') || '100', 10);
      const entityType = reqUrl.searchParams.get('entityType') || null;
      const logs = adminService.getAuditLogs({ limit, entityType, actorContext: adminCtx });
      sendJson(200, { success: true, logs });
    } catch (e) {
      sendJson(403, { error: e.message });
    }
    return;
  }

  if (pathname === '/api/cron/release-holds' && method === 'POST') {
    const token = getAuthToken('admin');
    const cronSecret = req.headers['x-cron-secret'];
    const configuredCronSecret = getCronSecret();
    const isAuthorized = (configuredCronSecret && cronSecret === configuredCronSecret) || (token && authService.validateSession(token)?.role === 'admin');
    if (!isAuthorized) {
      sendJson(403, { error: 'Unauthorized to trigger inventory hold release cron' });
      return;
    }
    try {
      const res = holdEngine.releaseExpiredHolds();
      sendJson(200, res);
    } catch (e) {
      sendJson(500, { error: e.message });
    }
    return;
  }

  // --------------------------------------------------------------------------
  // ROUTING: Legacy AI Trip Planner Static Assets (Hardened against Traversal)
  // --------------------------------------------------------------------------
  const safePath = path.normalize(pathname).replace(/^(\.\.[\/\\])+/, '');
  let staticFile = (safePath === '/' || safePath === '' || safePath === '\\') ? 'index.html' : safePath.replace(/^[\/\\]+/, '');

  if (staticFile.includes('\0') || staticFile.includes('..')) {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    res.end('Access Denied');
    return;
  }

  let resolvedPath = path.resolve(__dirname, 'public', staticFile);
  const allowedPublicDir = path.resolve(__dirname, 'public');

  if (!resolvedPath.startsWith(allowedPublicDir)) {
    if (TRIP_PLANNER_DIR && fs.existsSync(TRIP_PLANNER_DIR)) {
      const allowedAltDir = path.resolve(TRIP_PLANNER_DIR);
      resolvedPath = path.resolve(TRIP_PLANNER_DIR, staticFile);
      if (!resolvedPath.startsWith(allowedAltDir)) {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        res.end('Access Denied');
        return;
      }
    } else {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end('Access Denied');
      return;
    }
  }

  if (!fs.existsSync(resolvedPath) && !path.extname(staticFile)) {
    const htmlFallback = `${resolvedPath}.html`;
    if (fs.existsSync(htmlFallback) && fs.statSync(htmlFallback).isFile()) {
      resolvedPath = htmlFallback;
    }
  }

  if (fs.existsSync(resolvedPath) && fs.statSync(resolvedPath).isFile()) {
    const ext = path.extname(resolvedPath).toLowerCase();
    const mimeTypes = {
      '.html': 'text/html; charset=utf-8',
      '.js': 'application/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
      '.webmanifest': 'application/manifest+json; charset=utf-8',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.svg': 'image/svg+xml',
      '.ico': 'image/x-icon',
      '.webp': 'image/webp',
      '.woff2': 'font/woff2'
    };
    const respHeaders = { 'Content-Type': mimeTypes[ext] || 'application/octet-stream' };
    if (ext === '.html' || staticFile.startsWith('assets/')) {
      respHeaders['Cache-Control'] = 'no-cache, must-revalidate';
    }
    res.writeHead(200, respHeaders);
    fs.createReadStream(resolvedPath).pipe(res);
    return;
  }

  // Fallback 404 (always JSON for API endpoints to prevent SyntaxError on client fetch)
  if (pathname.startsWith('/api/') || pathname === '/api') {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: `API route not found: ${method} ${pathname}`, pathname, method }));
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('TripMozy Page Not Found');
};

const server = http.createServer(appHandler);

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`====================================================`);
    console.log(` TripMozy Smart Tour Booking Marketplace is Live!`);
    console.log(` Server running at:          http://localhost:${PORT}`);
    console.log(` Customer Tour Request Form: http://localhost:${PORT}/smart-tour-booking`);
    console.log(` Unified Sign In Portal:     http://localhost:${PORT}/login`);
    console.log(` Tour Operator Dashboard:   http://localhost:${PORT}/partner/dashboard`);
    console.log(` AI Trip Planner (Intact):   http://localhost:${PORT}/`);
    console.log(`====================================================`);
  });
}

// Attach helpers to appHandler function so it can be called directly as a function OR accessed as an object
appHandler.server = server;
appHandler.db = db;
appHandler.notifService = notifService;
appHandler.remoteSync = remoteSync;
appHandler.appHandler = appHandler;

module.exports = appHandler;
