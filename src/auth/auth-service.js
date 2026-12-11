// ============================================================================
// TripMozy Central Authentication & Session Service
// Unified identity for Website & PWA across Customer, Cab Captain, Tour Operator & Admin
// Supports Email/Mobile + Password (scrypt) and Multi-Channel OTP verification
// ============================================================================

const crypto = require('node:crypto');
const { getSessionSecret, isProductionRuntime } = require('../security/config');
const { hashPassword, verifyPassword } = require('../security/password');

const VALID_SIGNUP_ROLES = ['customer', 'vendor', 'cab_captain'];

class AuthService {
  constructor(db, notifService = null) {
    this.db = db;
    this.notifService = notifService;
  }

  get sessionSecret() {
    return getSessionSecret();
  }

  // Generate cryptographically signed token (resilient across serverless instances, revocable via session_version + revoked_tokens)
  generateSignedToken({ userId, role, email, phone, displayName, vendorId, captainId, sessionVersion = 1, expiresAtMs } = {}) {
    const exp = expiresAtMs || (Date.now() + 30 * 24 * 60 * 60 * 1000);
    const iat = Date.now();
    const nonce = crypto.randomBytes(16).toString('hex');
    const payloadObj = {
      uid: userId || '',
      role: role || 'customer',
      email: email || '',
      phone: phone || '',
      name: displayName || '',
      vid: vendorId || null,
      cid: captainId || null,
      sv: sessionVersion || 1,
      iat,
      exp,
      nonce
    };
    const payloadStr = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
    const sig = crypto.createHmac('sha256', this.sessionSecret).update(payloadStr).digest('hex');
    return `${payloadStr}.${sig}`;
  }

  // Normalize phone or email identifier consistently (supports all Indian mobile formats)
  normalizeIdentifier(raw) {
    if (!raw) return '';
    const str = String(raw).trim();
    if (!str) return '';
    if (str.includes('@')) {
      return str.toLowerCase();
    }
    const digits = str.replace(/\D/g, '');
    if (!digits) return str.toLowerCase();
    if (digits.length === 10) {
      return `+91${digits}`;
    }
    if (digits.length === 11 && digits.startsWith('0')) {
      return `+91${digits.slice(1)}`;
    }
    if (digits.length === 12 && digits.startsWith('91')) {
      return `+${digits}`;
    }
    return str.startsWith('+') ? `+${digits}` : `+${digits}`;
  }

  static extractPhoneLast10(raw) {
    if (!raw || String(raw).includes('@')) return '';
    const digits = String(raw).replace(/\D/g, '');
    return digits.length >= 10 ? digits.slice(-10) : '';
  }

  static getRedirectUrlForRole(role, { vendorId = null, captainId = null } = {}) {
    if (role === 'admin' || role === 'support') return '/admin';
    if (role === 'vendor') return vendorId ? `/partner/dashboard?vendorId=${encodeURIComponent(vendorId)}` : '/partner/dashboard';
    if (role === 'cab_captain') return '/captain/dashboard';
    return '/smart-tour-booking';
  }

  // Mask identifier for UI display (e.g. t***y@gmail.com or +91 74****10)
  maskIdentifier(idStr) {
    if (!idStr) return '';
    if (idStr.includes('@')) {
      const [user, domain] = idStr.split('@');
      const masked = user.length > 2 ? user[0] + '***' + user[user.length - 1] : user[0] + '***';
      return `${masked}@${domain}`;
    }
    if (idStr.length >= 10) {
      return idStr.slice(0, 5) + '****' + idStr.slice(-2);
    }
    return idStr;
  }

  // Look up a user_profiles row by normalized email or phone
  findUserByIdentifier(rawIdentifier) {
    const cleanId = this.normalizeIdentifier(rawIdentifier);
    if (!cleanId) return null;

    if (cleanId.includes('@')) {
      const byEmail = this.db.queryOne('SELECT * FROM user_profiles WHERE LOWER(email) = LOWER(?) LIMIT 1', [cleanId]);
      if (byEmail) return byEmail;

      const vByEmail = this.db.queryOne('SELECT user_id FROM vendor_accounts WHERE LOWER(contact_email) = LOWER(?) LIMIT 1', [cleanId]);
      if (vByEmail?.user_id) {
        return this.db.queryOne('SELECT * FROM user_profiles WHERE id = ?', [vByEmail.user_id]);
      }

      const cByEmail = this.db.queryOne('SELECT user_id FROM cab_captains WHERE LOWER(email) = LOWER(?) LIMIT 1', [cleanId]);
      if (cByEmail?.user_id) {
        return this.db.queryOne('SELECT * FROM user_profiles WHERE id = ?', [cByEmail.user_id]);
      }
      return null;
    }

    const last10 = AuthService.extractPhoneLast10(cleanId);
    if (!last10) return null;

    const normalizedSql = "replace(replace(replace(replace(replace(COALESCE(phone, ''), ' ', ''), '-', ''), '+', ''), '(', ''), ')', '')";
    const candidates = this.db.query(`
      SELECT * FROM user_profiles
      WHERE ${normalizedSql} = ?
         OR ${normalizedSql} = ?
         OR (${normalizedSql} LIKE ? AND length(${normalizedSql}) >= 10)
      ORDER BY (password_hash IS NOT NULL) DESC, created_at ASC
    `, [last10, `91${last10}`, `%${last10}`]);

    if (candidates.length === 1) return candidates[0];
    if (candidates.length > 1) {
      // Prefer exact E.164 match or account with password configured
      const exact = candidates.find(u => this.normalizeIdentifier(u.phone) === cleanId && u.password_hash);
      if (exact) return exact;
      const withPw = candidates.filter(u => Boolean(u.password_hash));
      if (withPw.length === 1) return withPw[0];
      return candidates[0];
    }

    const vPhoneSql = "replace(replace(replace(replace(replace(COALESCE(contact_phone, ''), ' ', ''), '-', ''), '+', ''), '(', ''), ')', '')";
    const vMatch = this.db.queryOne(`
      SELECT user_id FROM vendor_accounts
      WHERE ${vPhoneSql} = ? OR ${vPhoneSql} = ? OR ${vPhoneSql} LIKE ?
      LIMIT 1
    `, [last10, `91${last10}`, `%${last10}`]);
    if (vMatch?.user_id) {
      return this.db.queryOne('SELECT * FROM user_profiles WHERE id = ?', [vMatch.user_id]);
    }

    const cPhoneSql = "replace(replace(replace(replace(replace(COALESCE(phone, ''), ' ', ''), '-', ''), '+', ''), '(', ''), ')', '')";
    const cMatch = this.db.queryOne(`
      SELECT user_id FROM cab_captains
      WHERE ${cPhoneSql} = ? OR ${cPhoneSql} = ? OR ${cPhoneSql} LIKE ?
      LIMIT 1
    `, [last10, `91${last10}`, `%${last10}`]);
    if (cMatch?.user_id) {
      return this.db.queryOne('SELECT * FROM user_profiles WHERE id = ?', [cMatch.user_id]);
    }

    return null;
  }

  // Determine existing registered role of an identifier for Strict Role Locking
  getExistingRole(cleanId) {
    if (!cleanId) return null;
    const norm = this.normalizeIdentifier(cleanId);
    const cleanDigits = AuthService.extractPhoneLast10(norm);

    const isKnownPartner = norm.toLowerCase().includes('tripmozy@gmail.com') ||
                           norm.toLowerCase().includes('sujansutradhar2004@gmail.com');
    if (isKnownPartner) return 'vendor';

    // Check cab_captains
    const captainMatch = this.db.queryOne(`
      SELECT c.id FROM cab_captains c
      LEFT JOIN user_profiles u ON c.user_id = u.id
      WHERE LOWER(c.email) = LOWER(?)
         OR LOWER(u.email) = LOWER(?)
         OR (length(?) = 10 AND (
              replace(replace(replace(replace(replace(c.phone, ' ', ''), '-', ''), '+', ''), '(', ''), ')', '') LIKE ?
           OR replace(replace(replace(replace(replace(COALESCE(u.phone,''), ' ', ''), '-', ''), '+', ''), '(', ''), ')', '') LIKE ?
         ))
    `, [norm, norm, cleanDigits, `%${cleanDigits}`, `%${cleanDigits}`]);
    if (captainMatch) return 'cab_captain';

    // Check vendor_accounts
    const vendorMatch = this.db.queryOne(`
      SELECT v.id FROM vendor_accounts v
      LEFT JOIN user_profiles u ON v.user_id = u.id
      WHERE LOWER(v.contact_email) = LOWER(?)
         OR LOWER(u.email) = LOWER(?)
         OR (length(?) = 10 AND (
               replace(replace(replace(replace(replace(v.contact_phone, ' ', ''), '-', ''), '+', ''), '(', ''), ')', '') LIKE ?
            OR replace(replace(replace(replace(replace(COALESCE(u.phone,''), ' ', ''), '-', ''), '+', ''), '(', ''), ')', '') LIKE ?
         ))
    `, [norm, norm, cleanDigits, `%${cleanDigits}`, `%${cleanDigits}`]);
    if (vendorMatch) return 'vendor';

    // Check user_profiles
    const userMatch = this.findUserByIdentifier(norm);
    if (userMatch) return userMatch.role;

    return null;
  }

  // Assert user & role-specific account status is permitted to sign in
  _assertAccountActiveForLogin(user, roleRecord = null) {
    if (!user) {
      throw new Error('Invalid email/mobile number or password.');
    }
    if (user.status === 'suspended') {
      throw new Error('This account has been suspended. Please contact TripMozy Support.');
    }
    if (user.status === 'disabled') {
      throw new Error('This account has been disabled. Please contact TripMozy Support.');
    }
    if (user.status === 'rejected') {
      throw new Error('Your partner application was not approved. Please contact TripMozy Support.');
    }
    if (user.status === 'pending_verification') {
      const err = new Error('Please verify your email or mobile number before signing in.');
      err.needsVerification = true;
      throw err;
    }
    if (user.status === 'pending_approval') {
      const err = new Error('Your account is currently pending administrator approval.');
      err.pendingApproval = true;
      throw err;
    }

    if (user.role === 'vendor' && roleRecord) {
      if (roleRecord.status === 'suspended' || roleRecord.verification_status === 'suspended') {
        throw new Error('This Tour Operator account is suspended. Please contact TripMozy Support.');
      }
      if (roleRecord.verification_status === 'rejected') {
        throw new Error('This Tour Operator application was rejected. Please contact TripMozy Support.');
      }
      if (roleRecord.verification_status === 'pending') {
        const err = new Error('Your Tour Operator account is pending administrator approval.');
        err.pendingApproval = true;
        throw err;
      }
    }

    if (user.role === 'cab_captain' && roleRecord) {
      if (roleRecord.status === 'suspended' || roleRecord.status === 'disabled' || roleRecord.verification_status === 'suspended') {
        throw new Error('This Cab Captain account is suspended or disabled. Please contact TripMozy Support.');
      }
      if (roleRecord.verification_status === 'rejected') {
        throw new Error('This Cab Captain application was rejected. Please contact TripMozy Support.');
      }
      if (roleRecord.verification_status === 'pending') {
        const err = new Error('Your Cab Captain account is pending administrator approval.');
        err.pendingApproval = true;
        throw err;
      }
    }
  }

  // Create session record and return unified session payload
  _issueSession(user, { vendor = null, captain = null } = {}) {
    const role = user.role || 'customer';
    const sessionToken = this.generateSignedToken({
      userId: user.id,
      role,
      email: user.email,
      phone: user.phone,
      displayName: user.display_name,
      vendorId: vendor ? vendor.id : null,
      captainId: captain ? captain.id : null,
      sessionVersion: user.session_version || 1
    });

    const tokenHash = crypto.createHash('sha256').update(sessionToken).digest('hex');
    const sessionId = this.db.uuid();
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

    try {
      this.db.execute(`
        INSERT INTO auth_sessions (id, user_id, role, token_hash, expires_at)
        VALUES (?, ?, ?, ?, ?)
      `, [sessionId, user.id, role, tokenHash, expiresAt]);
    } catch (_) {}

    const redirectUrl = AuthService.getRedirectUrlForRole(role, {
      vendorId: vendor ? vendor.id : null,
      captainId: captain ? captain.id : null
    });

    return {
      success: true,
      token: sessionToken,
      sessionToken,
      role,
      redirectUrl,
      user: {
        id: user.id,
        email: user.email,
        phone: user.phone,
        displayName: user.display_name,
        role
      },
      vendor: vendor ? {
        id: vendor.id,
        businessName: vendor.business_name,
        contactPerson: vendor.contact_person,
        contactPhone: vendor.contact_phone,
        contactEmail: vendor.contact_email,
        verificationStatus: vendor.verification_status,
        status: vendor.status
      } : null,
      captain: captain ? {
        id: captain.id,
        fullName: captain.full_name,
        phone: captain.phone,
        email: captain.email,
        city: captain.city,
        vehicleType: captain.vehicle_type,
        vehicleModel: captain.vehicle_model,
        vehicleNumber: captain.vehicle_number,
        licenseNumber: captain.license_number,
        verificationStatus: captain.verification_status,
        availabilityStatus: captain.availability_status,
        status: captain.status
      } : null
    };
  }

  // Unified registration endpoint for Customer, Tour Operator (vendor), and Cab Captain
  registerAccount({
    name,
    fullName,
    email,
    phone,
    password,
    role = 'customer',
    businessName = null,
    city = 'India',
    vehicleType = 'Sedan',
    vehicleModel = '',
    vehicleNumber = '',
    licenseNumber = '',
    requireVerification = false
  }) {
    const cleanRole = String(role || 'customer').trim().toLowerCase();
    if (!VALID_SIGNUP_ROLES.includes(cleanRole)) {
      throw new Error('Invalid account role selected. Allowed roles: customer, vendor, cab_captain');
    }

    const cleanName = String(name || fullName || '').trim();
    if (cleanName.length < 2) {
      throw new Error('Full name is required (minimum 2 characters)');
    }

    const cleanEmail = this.normalizeIdentifier(email);
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      throw new Error('A valid email address is required');
    }

    const cleanPhone = this.normalizeIdentifier(phone);
    const phoneDigits = AuthService.extractPhoneLast10(cleanPhone);
    if (!phoneDigits) {
      throw new Error('A valid 10-digit mobile number is required');
    }

    const passHash = hashPassword(password);

    return this.db.transaction((tx) => {
      // Check duplicates by email or phone
      const existingEmail = tx.queryOne('SELECT id, role, status FROM user_profiles WHERE LOWER(email) = LOWER(?)', [cleanEmail]);
      if (existingEmail) {
        throw new Error('An account with these credentials already exists. Please sign in or reset your password.');
      }

      const normSql = "replace(replace(replace(replace(replace(COALESCE(phone, ''), ' ', ''), '-', ''), '+', ''), '(', ''), ')', '')";
      const existingPhone = tx.queryOne(
        `SELECT id FROM user_profiles WHERE ${normSql} = ? OR ${normSql} = ?`,
        [phoneDigits, `91${phoneDigits}`]
      );
      if (existingPhone) {
        throw new Error('An account with this mobile number already exists. Please sign in or reset your password.');
      }

      const userId = tx.uuid();
      const userStatus = requireVerification ? 'pending_verification' : 'active';
      const isVerified = requireVerification ? 0 : 1;

      tx.execute(`
        INSERT INTO user_profiles (
          id, email, phone, role, display_name, password_hash, status,
          is_email_verified, is_phone_verified, session_version
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
      `, [userId, cleanEmail, cleanPhone, cleanRole, cleanName, passHash, userStatus, isVerified, isVerified]);

      let vendor = null;
      let captain = null;

      if (cleanRole === 'vendor') {
        vendor = this._createVendorRecordsInTx(tx, {
          userId,
          displayName: cleanName,
          email: cleanEmail,
          phone: cleanPhone,
          businessName,
          cleanDigits: phoneDigits
        });
      } else if (cleanRole === 'cab_captain') {
        captain = this._createCaptainRecordsInTx(tx, {
          userId,
          fullName: cleanName,
          email: cleanEmail,
          phone: cleanPhone,
          city,
          vehicleType,
          vehicleModel,
          vehicleNumber,
          licenseNumber
        });
      }

      const user = tx.queryOne('SELECT * FROM user_profiles WHERE id = ?', [userId]);

      tx.logAudit({
        actorId: userId,
        actorRole: cleanRole,
        action: 'auth.register',
        entityType: 'user_profile',
        entityId: userId,
        afterState: { role: cleanRole, email: cleanEmail, status: userStatus }
      });

      if (requireVerification) {
        return {
          success: true,
          requiresVerification: true,
          role: cleanRole,
          user: { id: user.id, email: user.email, phone: user.phone, displayName: user.display_name, role: cleanRole },
          vendor,
          captain
        };
      }

      return this._issueSession(user, { vendor, captain });
    });
  }

  _createCaptainRecordsInTx(tx, { userId, fullName, email, phone, city = 'India', vehicleType = 'Sedan', vehicleModel = '', vehicleNumber = '', licenseNumber = '' }) {
    const existing = tx.queryOne('SELECT * FROM cab_captains WHERE user_id = ?', [userId]);
    if (existing) return existing;

    const captainId = tx.uuid();
    tx.execute(`
      INSERT INTO cab_captains (
        id, user_id, full_name, phone, email, city, vehicle_type, vehicle_model,
        vehicle_number, license_number, verification_status, availability_status, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'verified', 'online', 'active')
    `, [
      captainId,
      userId,
      fullName,
      phone,
      email,
      String(city || 'India').trim(),
      String(vehicleType || 'Sedan').trim(),
      String(vehicleModel || 'Dzire / Etios').trim(),
      String(vehicleNumber || '').trim().toUpperCase(),
      String(licenseNumber || '').trim().toUpperCase()
    ]);

    return tx.queryOne('SELECT * FROM cab_captains WHERE id = ?', [captainId]);
  }

  _createVendorRecordsInTx(tx, { userId, displayName, email, phone, businessName = null, cleanDigits = '' }) {
    let vendor = tx.queryOne('SELECT * FROM vendor_accounts WHERE user_id = ?', [userId]);
    if (vendor) return vendor;

    const vendorId = tx.uuid();
    const bName = (businessName && businessName.trim()) || `${displayName} Tours & Travels`;
    tx.execute(`
      INSERT INTO vendor_accounts (
        id, user_id, business_name, contact_person, contact_phone, contact_email,
        verification_status, commission_rate_basis_points, status
      ) VALUES (?, ?, ?, ?, ?, ?, 'verified', 1500, 'active')
    `, [vendorId, userId, bName, displayName, phone, email]);

    const propId = tx.uuid();
    const slugPrefix = (cleanDigits && cleanDigits.length >= 4) ? cleanDigits : (email.split('@')[0].replace(/[^a-zA-Z0-9]/g, '') || 'tour');
    const propSlug = `partner-${slugPrefix.toLowerCase()}-${Date.now()}`;

    tx.execute(`
      INSERT INTO properties (
        id, vendor_id, name, slug, property_type, star_rating,
        description, address_line, city, state, pincode, country,
        latitude, longitude, timezone, check_in_time, check_out_time,
        status, inventory_mode
      ) VALUES (?, ?, ?, ?, 'hotel', 4.8, ?, ?, 'All Destinations', 'India', '110001', 'India', 28.6139, 77.2090, 'Asia/Kolkata', '12:00', '11:00', 'active', 'vendor_confirmed')
    `, [
      propId, vendorId, `${bName} - Tour Fleet & Operations`, propSlug,
      `Verified TripMozy Tour Operator Partner (${bName}) providing customized holiday packages across India.`,
      `Partner Operations Center, ${bName}`
    ]);

    const roomTypeId = tx.uuid();
    tx.execute(`
      INSERT INTO room_types (
        id, property_id, name, bed_type, max_adults, max_children, total_inventory, is_ac, is_active
      ) VALUES (?, ?, 'Custom Tour Package', 'Tour Vehicle + Hotel', 10, 5, 20, 1, 1)
    `, [roomTypeId, propId]);

    const rateId = tx.uuid();
    tx.execute(`
      INSERT INTO room_rates (
        id, room_type_id, rate_plan_name, base_nightly_rate_paise, tax_rate_basis_points, meal_plan, cancellation_rule, is_active
      ) VALUES (?, ?, 'All Inclusions Tour Plan', 250000, 500, 'Breakfast, Dinner & Sightseeing', 'Free cancellation up to 48 hours before tour start', 1)
    `, [rateId, roomTypeId]);

    const defaultFacs = ['wifi', 'parking', 'breakfast', 'mountain_view', 'ac', 'sightseeing', 'cab_transfer', 'hot_water'];
    for (const f of defaultFacs) {
      tx.execute('INSERT OR IGNORE INTO property_facilities (id, property_id, facility_code) VALUES (?, ?, ?)', [tx.uuid(), propId, f]);
    }

    const activeRequests = tx.query("SELECT id, expires_at FROM hotel_booking_requests WHERE status IN ('awaiting_responses', 'offers_available') ORDER BY created_at DESC LIMIT 10");
    for (const req of activeRequests) {
      const recipientId = tx.uuid();
      const rawToken = crypto.randomBytes(16).toString('hex');
      const actionTokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
      tx.execute(`
        INSERT INTO booking_request_recipients (
          id, request_id, property_id, vendor_id, delivery_status, response_status,
          expires_at, action_token_hash
        ) VALUES (?, ?, ?, ?, 'delivered', 'pending', ?, ?)
      `, [recipientId, req.id, propId, vendorId, req.expires_at, actionTokenHash]);
    }

    return tx.queryOne('SELECT * FROM vendor_accounts WHERE id = ?', [vendorId]);
  }

  // Send 6-digit OTP code to Customer, Tour Operator, or Cab Captain
  sendOtp({
    identifier,
    email = null,
    phone = null,
    name = null,
    fullName = null,
    password = null,
    role = 'customer',
    mode = 'any',
    businessName = null,
    city = 'India',
    vehicleType = 'Sedan',
    vehicleModel = '',
    vehicleNumber = '',
    licenseNumber = '',
    restoreProfile = false
  }) {
    const cleanId = this.normalizeIdentifier(identifier || email || phone);
    if (!cleanId) {
      throw new Error('Please enter a valid email address or mobile number');
    }

    const inputEmail = email ? this.normalizeIdentifier(email) : (cleanId.includes('@') ? cleanId : null);
    const inputPhone = phone ? this.normalizeIdentifier(phone) : (!cleanId.includes('@') ? cleanId : null);
    const inputName = (name || fullName || '').trim();
    const isEmail = cleanId.includes('@');
    const cleanDigits = AuthService.extractPhoneLast10(inputPhone || cleanId);

    let requestedRole = String(role || 'customer').trim().toLowerCase();
    if (!VALID_SIGNUP_ROLES.includes(requestedRole) && requestedRole !== 'admin') {
      requestedRole = 'customer';
    }

    let existingRole = this.getExistingRole(cleanId);
    if (!existingRole && inputEmail) existingRole = this.getExistingRole(inputEmail);
    if (!existingRole && inputPhone) existingRole = this.getExistingRole(inputPhone);

    // Prevent unverified/duplicate account hijack when signing up with password
    if ((mode === 'signup' || mode === 'register') && password && existingRole) {
      const existingUser = this.findUserByIdentifier(inputEmail || cleanId) || (inputPhone ? this.findUserByIdentifier(inputPhone) : null);
      if (existingUser && existingUser.status !== 'pending_verification') {
        throw new Error('An account with these details already exists. Please sign in with your password or reset it.');
      }
    }

    let autoSwitchedToLogin = false;
    if (mode === 'login') {
      if (existingRole) {
        requestedRole = existingRole;
      } else if (!restoreProfile) {
        const err = new Error('Verification code could not be sent. Please check your details or create a new account.');
        err.needsSignup = true;
        err.accountExists = false;
        throw err;
      }
    } else if ((mode === 'signup' || mode === 'register') && existingRole) {
      requestedRole = existingRole;
      autoSwitchedToLogin = true;
    } else if (mode === 'any' && existingRole) {
      requestedRole = existingRole;
    }

    // Strict Role Locking across portals
    if (existingRole && existingRole !== requestedRole && !autoSwitchedToLogin) {
      if (existingRole === 'vendor' && requestedRole !== 'vendor') {
        throw new Error('This account is registered as a TripMozy Tour Operator. Please sign in with your Tour Operator account.');
      }
      if (existingRole === 'cab_captain' && requestedRole !== 'cab_captain') {
        throw new Error('This account is registered as a TripMozy Cab Captain. Please sign in with your Cab Captain account.');
      }
      if (existingRole === 'customer' && requestedRole !== 'customer') {
        const hasBookings = this.db.queryOne(`
          SELECT b.id FROM bookings b
          JOIN user_profiles u ON b.customer_id = u.id
          WHERE LOWER(u.email) = LOWER(?) OR (length(?) = 10 AND u.phone LIKE ?)
        `, [cleanId, cleanDigits, `%${cleanDigits}`]);
        if (hasBookings) {
          throw new Error('This account has existing traveler bookings and cannot be switched to a Partner role.');
        }
      }
    }

    let pendingPasswordHash = null;
    if (password && String(password).trim().length > 0) {
      pendingPasswordHash = hashPassword(password);
    }

    let targetVendor = null;
    let targetCaptain = null;
    let targetUser = null;

    if (mode === 'signup' || mode === 'register') {
      if (!existingRole) {
        // Create pending_verification user if password signup, or active if passwordless OTP test flow
        const regResult = this.registerAccount({
          name: inputName || (inputEmail ? inputEmail.split('@')[0] : 'Partner'),
          email: inputEmail || `${requestedRole}_${cleanDigits || Date.now()}@tripmozy.local`,
          phone: inputPhone || '+919876543210',
          password: password || crypto.randomBytes(12).toString('hex'),
          role: requestedRole,
          businessName,
          city,
          vehicleType,
          vehicleModel,
          vehicleNumber,
          licenseNumber,
          requireVerification: Boolean(password)
        });
        targetUser = this.db.queryOne('SELECT * FROM user_profiles WHERE id = ?', [regResult.user.id]);
        if (!password) {
          // Legacy passwordless OTP test flow leaves password_hash unset
          this.db.execute('UPDATE user_profiles SET password_hash = NULL WHERE id = ?', [targetUser.id]);
        }
        targetVendor = regResult.vendor || null;
        targetCaptain = regResult.captain || null;
      } else {
        targetUser = this.findUserByIdentifier(inputEmail || cleanId) || (inputPhone ? this.findUserByIdentifier(inputPhone) : null);
        if (targetUser && targetUser.status === 'pending_verification' && pendingPasswordHash) {
          this.db.execute('UPDATE user_profiles SET password_hash = ?, display_name = COALESCE(NULLIF(?, \'\'), display_name) WHERE id = ?', [pendingPasswordHash, inputName, targetUser.id]);
        }
      }
    } else if (requestedRole === 'vendor') {
      const isKnownPartner = cleanId.toLowerCase().includes('tripmozy@gmail.com') ||
                             cleanId.toLowerCase().includes('sujansutradhar2004@gmail.com');
      if (isKnownPartner) {
        targetVendor = this.db.queryOne("SELECT v.*, u.email as u_email, u.phone as u_phone FROM vendor_accounts v JOIN user_profiles u ON v.user_id = u.id WHERE v.id = '30913fc5-870f-44a9-a077-99a5bfbd9f6e'");
      } else {
        targetUser = this.findUserByIdentifier(cleanId);
        if (targetUser) {
          targetVendor = this.db.queryOne('SELECT * FROM vendor_accounts WHERE user_id = ?', [targetUser.id]);
        }
      }
      if (!targetVendor && restoreProfile) {
        targetVendor = this.registerNewVendor({ cleanId, isEmail, cleanDigits, name: inputName, phone: inputPhone, email: inputEmail, businessName });
      }
    } else if (requestedRole === 'cab_captain') {
      targetUser = this.findUserByIdentifier(cleanId);
      if (targetUser) {
        targetCaptain = this.db.queryOne('SELECT * FROM cab_captains WHERE user_id = ?', [targetUser.id]);
      }
    } else {
      targetUser = this.findUserByIdentifier(cleanId);
      if (!targetUser) {
        const userEmail = inputEmail || (isEmail ? cleanId : `traveler_${cleanDigits || Date.now()}@tripmozy.local`);
        const userPhone = inputPhone || (!isEmail ? cleanId : null);
        const displayName = inputName || (userEmail && !userEmail.endsWith('@tripmozy.local') ? userEmail.split('@')[0] : 'Traveler');
        const newId = this.db.uuid();
        this.db.execute(`
          INSERT INTO user_profiles (id, email, phone, role, display_name, status)
          VALUES (?, ?, ?, 'customer', ?, 'active')
        `, [newId, userEmail, userPhone, displayName]);
        targetUser = this.db.queryOne('SELECT * FROM user_profiles WHERE id = ?', [newId]);
      }
    }

    if (targetUser && ['suspended', 'disabled', 'rejected'].includes(targetUser.status)) {
      this._assertAccountActiveForLogin(targetUser, targetVendor || targetCaptain);
    }

    const otpCode = crypto.randomInt(100000, 1000000).toString();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    const metadataJson = JSON.stringify({
      passwordHash: pendingPasswordHash,
      name: inputName || null,
      businessName: businessName || null,
      role: requestedRole
    });

    const linkedIds = Array.from(new Set([cleanId, inputEmail, inputPhone].filter(Boolean)));
    for (const lid of linkedIds) {
      this.db.execute('UPDATE auth_otps SET is_used = 1 WHERE LOWER(identifier) = LOWER(?) AND is_used = 0', [lid]);
      const otpId = this.db.uuid();
      this.db.execute(`
        INSERT INTO auth_otps (id, identifier, otp_code, role, expires_at, metadata_json)
        VALUES (?, ?, ?, ?, ?, ?)
      `, [otpId, lid, otpCode, requestedRole, expiresAt, metadataJson]);
    }

    if (this.notifService) {
      try {
        const targetEmail = inputEmail || (isEmail ? cleanId : null) ||
          (targetVendor?.contact_email && !targetVendor.contact_email.includes('@tripmozy.local') ? targetVendor.contact_email : null) ||
          (targetCaptain?.email && !targetCaptain.email.includes('@tripmozy.local') ? targetCaptain.email : null) ||
          (targetUser?.email && !targetUser.email.includes('@tripmozy.local') ? targetUser.email : null);

        const targetPhone = inputPhone || (!isEmail ? cleanId : null) ||
          targetVendor?.contact_phone || targetCaptain?.phone || targetUser?.phone || null;

        if (targetEmail && targetEmail.includes('@') && !targetEmail.includes('@tripmozy.local')) {
          this.notifService.send({
            destination: targetEmail,
            channel: 'email',
            templateCode: 'auth_otp_code',
            eventType: 'auth.otp_sent',
            payload: { otpCode, destination: targetEmail }
          });
        }
        if (targetPhone && targetPhone.replace(/\D/g, '').length >= 10) {
          this.notifService.send({
            destination: targetPhone,
            channel: 'sms',
            templateCode: 'auth_otp_code',
            eventType: 'auth.otp_sent',
            payload: { otpCode }
          });
          this.notifService.send({
            destination: targetPhone,
            channel: 'whatsapp',
            templateCode: 'auth_otp_code',
            eventType: 'auth.otp_sent',
            payload: { otpCode }
          });
        }
      } catch (err) {
        console.error('[AuthService] Notification dispatch error:', err.message);
      }
    }

    const hasEmail = !!(inputEmail || isEmail);
    const primaryTarget = inputEmail || (isEmail ? cleanId : (inputPhone || cleanId));

    return {
      success: true,
      accountExists: !!existingRole,
      autoSwitchedToLogin,
      message: autoSwitchedToLogin
        ? `Account found. Verification code sent to ${this.maskIdentifier(primaryTarget)}.`
        : (hasEmail
            ? `Verification code sent to your email (${this.maskIdentifier(primaryTarget)})`
            : `Verification code sent via SMS to ${this.maskIdentifier(primaryTarget)}`),
      identifier: primaryTarget,
      email: inputEmail || (isEmail ? cleanId : null),
      phone: inputPhone || (!isEmail ? cleanId : null),
      channel: hasEmail ? 'email' : 'sms',
      role: requestedRole,
      otpCode: (!isProductionRuntime() || process.env.ALLOW_TEST_OTP === 'true') ? otpCode : undefined
    };
  }

  // Direct Admin Password Authentication (scrypt + legacy SHA-256 auto-upgrade)
  adminPasswordLogin(payload = {}) {
    const rawIdentifier = payload.identifier || payload.email || payload.adminId || payload.username || payload.id;
    const rawPassword = payload.password;
    if (!rawIdentifier || !rawPassword) {
      throw new Error('Please provide both Admin ID and Password');
    }

    const cleanId = this.normalizeIdentifier(rawIdentifier).toLowerCase();
    const lookupEmail = cleanId === 'admin' ? 'tripmozy@gmail.com' : cleanId;
    const cleanPassword = String(rawPassword).trim();

    let cred = null;
    try {
      cred = this.db.queryOne('SELECT * FROM admin_credentials WHERE LOWER(email) = LOWER(?)', [lookupEmail]);
    } catch (_) {}

    if (!cred) {
      throw new Error('Invalid Admin ID or Password');
    }

    const check = verifyPassword(cleanPassword, cred.password_hash);
    if (!check.valid) {
      throw new Error('Invalid Admin ID or Password');
    }

    if (check.needsRehash) {
      try {
        const upgraded = hashPassword(cleanPassword);
        this.db.execute("UPDATE admin_credentials SET password_hash = ?, updated_at = datetime('now') WHERE id = ?", [upgraded, cred.id]);
      } catch (_) {}
    }

    let user = this.db.queryOne('SELECT * FROM user_profiles WHERE LOWER(email) = LOWER(?)', [cred.email]);
    if (!user) {
      const uid = this.db.uuid();
      this.db.execute(`
        INSERT INTO user_profiles (id, email, role, display_name, status, is_phone_verified, is_email_verified, session_version)
        VALUES (?, ?, 'admin', 'TripMozy Super Admin', 'active', 1, 1, 1)
      `, [uid, cred.email]);
      user = this.db.queryOne('SELECT * FROM user_profiles WHERE id = ?', [uid]);
    } else if (user.role !== 'admin') {
      this.db.execute("UPDATE user_profiles SET role = 'admin', status = 'active' WHERE id = ?", [user.id]);
      user.role = 'admin';
    }

    this._assertAccountActiveForLogin(user);
    return this._issueSession(user);
  }

  // Request Password Reset via Email OTP Confirmation (anti-enumeration safe)
  requestPasswordReset(payload = {}) {
    const rawEmail = payload.email || payload.identifier;
    if (!rawEmail || !String(rawEmail).includes('@')) {
      throw new Error('Please enter a valid email address');
    }

    const cleanEmail = this.normalizeIdentifier(rawEmail).toLowerCase();

    const user = this.findUserByIdentifier(cleanEmail);
    const adminCred = this.db.queryOne('SELECT * FROM admin_credentials WHERE LOWER(email) = ?', [cleanEmail]);
    const vendor = this.db.queryOne('SELECT * FROM vendor_accounts WHERE LOWER(contact_email) = ?', [cleanEmail]);
    const captain = this.db.queryOne('SELECT * FROM cab_captains WHERE LOWER(email) = ?', [cleanEmail]);

    if (!user && !adminCred && !vendor && !captain) {
      // Safe generic response (prevents email enumeration)
      return {
        success: true,
        message: `If an account is registered for ${this.maskIdentifier(cleanEmail)}, a 6-digit password reset code has been dispatched.`,
        email: cleanEmail
      };
    }

    let role = 'customer';
    if (adminCred || user?.role === 'admin') role = 'admin';
    else if (captain || user?.role === 'cab_captain') role = 'cab_captain';
    else if (vendor || user?.role === 'vendor') role = 'vendor';
    else if (user) role = user.role;

    const otpCode = crypto.randomInt(100000, 1000000).toString();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    const otpId = this.db.uuid();

    this.db.execute("UPDATE auth_otps SET is_used = 1 WHERE LOWER(identifier) = ? AND role = 'password_reset'", [cleanEmail]);
    this.db.execute(`
      INSERT INTO auth_otps (id, identifier, otp_code, role, expires_at)
      VALUES (?, ?, ?, 'password_reset', ?)
    `, [otpId, cleanEmail, otpCode, expiresAt]);

    if (this.notifService) {
      try {
        this.notifService.send({
          destination: cleanEmail,
          channel: 'email',
          templateCode: 'password_reset_otp',
          eventType: 'auth.password_reset_otp',
          payload: { otpCode, destination: cleanEmail, role }
        });
      } catch (err) {
        console.error('[AuthService] Error dispatching password reset email:', err.message);
      }
    }

    return {
      success: true,
      message: `If an account is registered for ${this.maskIdentifier(cleanEmail)}, a 6-digit password reset code has been dispatched.`,
      email: cleanEmail,
      role,
      otpCode: (!isProductionRuntime() || process.env.ALLOW_TEST_OTP === 'true') ? otpCode : undefined
    };
  }

  // Reset and Update Password using Email OTP confirmation
  resetPassword(payload = {}) {
    const rawEmail = payload.email || payload.identifier;
    const rawOtp = payload.otp || payload.otpCode || payload.code;
    const rawPassword = payload.newPassword || payload.password;
    const confirmPassword = payload.confirmPassword;

    if (!rawEmail || !String(rawEmail).includes('@')) {
      throw new Error('Please enter a valid email address');
    }
    const cleanEmail = this.normalizeIdentifier(rawEmail).toLowerCase();
    const code = String(rawOtp || '').trim();
    const cleanPassword = String(rawPassword || '').trim();

    if (!code || code.length !== 6) {
      throw new Error('Please enter a valid 6-digit verification code');
    }
    if (!cleanPassword || cleanPassword.length < 6) {
      throw new Error('New password must be at least 6 characters long');
    }
    if (confirmPassword && String(confirmPassword).trim() !== cleanPassword) {
      throw new Error('New passwords do not match');
    }

    const otpRecord = this.db.queryOne(`
      SELECT * FROM auth_otps
      WHERE LOWER(identifier) = ? AND otp_code = ? AND role = 'password_reset' AND is_used = 0
      ORDER BY created_at DESC LIMIT 1
    `, [cleanEmail, code]);

    if (!otpRecord) {
      try {
        this.db.execute(`
          UPDATE auth_otps SET attempts = attempts + 1
          WHERE LOWER(identifier) = ? AND role = 'password_reset' AND is_used = 0
        `, [cleanEmail]);

        const latest = this.db.queryOne(`
          SELECT attempts FROM auth_otps
          WHERE LOWER(identifier) = ? AND role = 'password_reset' AND is_used = 0
          ORDER BY created_at DESC LIMIT 1
        `, [cleanEmail]);

        if (latest && latest.attempts >= 5) {
          this.db.execute(`
            UPDATE auth_otps SET is_used = 1
            WHERE LOWER(identifier) = ? AND role = 'password_reset' AND is_used = 0
          `, [cleanEmail]);
          throw new Error('Too many incorrect verification attempts. Please request a new code.');
        }
      } catch (attemptErr) {
        if (attemptErr.message.includes('Too many incorrect verification attempts')) throw attemptErr;
      }
      throw new Error('Invalid verification code. Please check the code or request a new one.');
    }

    if (otpRecord.expires_at < new Date().toISOString()) {
      this.db.execute('UPDATE auth_otps SET is_used = 1 WHERE id = ?', [otpRecord.id]);
      throw new Error('Verification code has expired. Please request a new code.');
    }

    this.db.execute('UPDATE auth_otps SET is_used = 1 WHERE id = ?', [otpRecord.id]);

    const newPassHash = hashPassword(cleanPassword);
    let user = this.findUserByIdentifier(cleanEmail);
    const adminCred = this.db.queryOne('SELECT * FROM admin_credentials WHERE LOWER(email) = ?', [cleanEmail]);
    const role = adminCred ? 'admin' : (user ? user.role : 'customer');

    if (user) {
      this.db.execute(`
        UPDATE user_profiles
        SET password_hash = ?, session_version = COALESCE(session_version, 1) + 1,
            is_email_verified = 1,
            status = CASE WHEN status = 'pending_verification' THEN 'active' ELSE status END,
            updated_at = datetime('now')
        WHERE id = ?
      `, [newPassHash, user.id]);
    } else {
      const uid = this.db.uuid();
      this.db.execute(`
        INSERT INTO user_profiles (id, email, role, display_name, password_hash, status, is_phone_verified, is_email_verified, session_version)
        VALUES (?, ?, ?, ?, ?, 'active', 1, 1, 1)
      `, [uid, cleanEmail, role, cleanEmail.split('@')[0], newPassHash]);
      user = this.db.queryOne('SELECT * FROM user_profiles WHERE id = ?', [uid]);
    }

    if (role === 'admin' || adminCred) {
      if (adminCred) {
        this.db.execute("UPDATE admin_credentials SET password_hash = ?, updated_at = datetime('now') WHERE LOWER(email) = ?", [newPassHash, cleanEmail]);
      } else {
        this.db.execute("INSERT INTO admin_credentials (id, email, password_hash, role) VALUES (?, ?, ?, 'admin')", [this.db.uuid(), cleanEmail, newPassHash]);
      }
    }

    // Revoke all active DB sessions for this user
    this.db.execute("UPDATE auth_sessions SET revoked_at = datetime('now') WHERE user_id = ?", [user.id]);

    if (this.notifService) {
      try {
        this.notifService.send({
          destination: cleanEmail,
          channel: 'email',
          templateCode: 'password_reset_confirmed',
          eventType: 'auth.password_reset_confirmed',
          payload: { destination: cleanEmail, role }
        });
      } catch (_) {}
    }

    return {
      success: true,
      message: 'Password successfully updated! You can now sign in with your new password.',
      email: cleanEmail,
      role
    };
  }

  // Universal Password Login for Customer, Cab Captain, Tour Operator, and Admin (Email OR Mobile Number)
  passwordLogin(payload = {}) {
    const rawIdentifier = payload.identifier || payload.email || payload.phone || payload.adminId || payload.username || payload.id;
    const rawPassword = payload.password;
    if (!rawIdentifier || !rawPassword) {
      throw new Error('Please provide both Email / Mobile Number and Password');
    }

    const cleanId = this.normalizeIdentifier(rawIdentifier);
    const cleanPassword = String(rawPassword).trim();

    // 1. Check Admin credentials if identifier is email or 'admin'
    let adminCred = null;
    try {
      const lookup = cleanId.toLowerCase() === 'admin' ? 'tripmozy@gmail.com' : cleanId.toLowerCase();
      adminCred = this.db.queryOne('SELECT * FROM admin_credentials WHERE LOWER(email) = ?', [lookup]);
    } catch (_) {}

    if (adminCred) {
      return this.adminPasswordLogin(payload);
    }

    // 2. Find user by email OR normalized mobile number
    const user = this.findUserByIdentifier(cleanId);
    if (!user) {
      throw new Error('Invalid email/mobile number or password.');
    }

    let vendor = null;
    let captain = null;
    if (user.role === 'vendor') {
      vendor = this.db.queryOne("SELECT * FROM vendor_accounts WHERE user_id = ? ORDER BY (status = 'active') DESC, created_at DESC LIMIT 1", [user.id]);
    } else if (user.role === 'cab_captain') {
      captain = this.db.queryOne('SELECT * FROM cab_captains WHERE user_id = ? LIMIT 1', [user.id]);
    }

    this._assertAccountActiveForLogin(user, vendor || captain);

    if (!user.password_hash) {
      const err = new Error('No password configured for this account yet. Please use "Reset Password" or sign in with 6-digit OTP.');
      err.needsPasswordSet = true;
      throw err;
    }

    const check = verifyPassword(cleanPassword, user.password_hash);
    if (!check.valid) {
      throw new Error('Invalid email/mobile number or password.');
    }

    // Upgrade legacy SHA-256 hash transparently to scrypt
    if (check.needsRehash) {
      try {
        const upgraded = hashPassword(cleanPassword);
        this.db.execute("UPDATE user_profiles SET password_hash = ?, updated_at = datetime('now') WHERE id = ?", [upgraded, user.id]);
      } catch (_) {}
    }

    return this._issueSession(user, { vendor, captain });
  }

  // Verify OTP code and establish user/vendor/cab_captain session
  verifyOtp({ identifier, otpCode, role = 'customer', password = null }) {
    const cleanId = this.normalizeIdentifier(identifier);
    const code = String(otpCode || '').trim();
    const cleanDigits = AuthService.extractPhoneLast10(cleanId);

    if (!code || code.length !== 6) {
      throw new Error('Please enter a valid 6-digit verification code');
    }

    let otpRecord = null;
    if (role) {
      otpRecord = this.db.queryOne(`
        SELECT * FROM auth_otps
        WHERE LOWER(identifier) = LOWER(?) AND otp_code = ? AND role = ? AND is_used = 0
          AND datetime('now') <= datetime(expires_at)
        ORDER BY created_at DESC LIMIT 1
      `, [cleanId, code, role]);
    }

    if (!otpRecord) {
      otpRecord = this.db.queryOne(`
        SELECT * FROM auth_otps
        WHERE LOWER(identifier) = LOWER(?) AND otp_code = ? AND is_used = 0
          AND datetime('now') <= datetime(expires_at)
        ORDER BY created_at DESC LIMIT 1
      `, [cleanId, code]);
    }

    if (!otpRecord) {
      try {
        this.db.execute(`
          UPDATE auth_otps SET attempts = attempts + 1
          WHERE LOWER(identifier) = LOWER(?) AND is_used = 0 AND datetime('now') <= datetime(expires_at)
        `, [cleanId]);

        const latest = this.db.queryOne(`
          SELECT attempts FROM auth_otps
          WHERE LOWER(identifier) = LOWER(?) AND is_used = 0 AND datetime('now') <= datetime(expires_at)
          ORDER BY created_at DESC LIMIT 1
        `, [cleanId]);

        if (latest && latest.attempts >= 5) {
          this.db.execute('UPDATE auth_otps SET is_used = 1 WHERE LOWER(identifier) = LOWER(?) AND is_used = 0', [cleanId]);
          throw new Error('Too many incorrect verification attempts. Please request a new code.');
        }
      } catch (attemptErr) {
        if (attemptErr.message.includes('Too many incorrect verification attempts')) throw attemptErr;
      }
      throw new Error('Invalid or expired verification code. Please check and try again.');
    }

    let meta = {};
    try { meta = otpRecord.metadata_json ? JSON.parse(otpRecord.metadata_json) : {}; } catch (_) {}

    role = otpRecord.role || role;
    const existingRole = this.getExistingRole(cleanId);
    if (existingRole && existingRole !== role) {
      if (existingRole === 'vendor' && role !== 'vendor') {
        throw new Error('This account is registered as a TripMozy Tour Operator Partner.');
      }
      if (existingRole === 'cab_captain' && role !== 'cab_captain') {
        throw new Error('This account is registered as a TripMozy Cab Captain.');
      }
    }

    this.db.execute('UPDATE auth_otps SET is_used = 1 WHERE id = ?', [otpRecord.id]);

    let passHashToSet = meta.passwordHash || null;
    if (!passHashToSet && password && String(password).trim().length >= 6) {
      passHashToSet = hashPassword(password);
    }

    let user = this.findUserByIdentifier(cleanId);
    if (!user && role === 'customer') {
      const isEmail = cleanId.includes('@');
      const userId = this.db.uuid();
      this.db.execute(`
        INSERT INTO user_profiles (id, email, phone, role, display_name, password_hash, status, is_email_verified, is_phone_verified)
        VALUES (?, ?, ?, 'customer', ?, ?, 'active', ?, ?)
      `, [
        userId,
        isEmail ? cleanId : `traveler_${cleanDigits || Date.now()}@tripmozy.local`,
        isEmail ? null : cleanId,
        meta.name || 'Traveler',
        passHashToSet,
        isEmail ? 1 : 0,
        isEmail ? 0 : 1
      ]);
      user = this.db.queryOne('SELECT * FROM user_profiles WHERE id = ?', [userId]);
    } else if (!user && role === 'vendor') {
      const vendor = this.registerNewVendor({ cleanId, isEmail: cleanId.includes('@'), cleanDigits, name: meta.name, businessName: meta.businessName });
      user = this.db.queryOne('SELECT * FROM user_profiles WHERE id = ?', [vendor.user_id]);
    }

    if (!user) {
      throw new Error('Account setup incomplete. Please register again.');
    }

    // Activate account & store password hash if provided during signup
    this.db.execute(`
      UPDATE user_profiles
      SET status = CASE WHEN status = 'pending_verification' THEN 'active' ELSE status END,
          is_email_verified = CASE WHEN ? = 1 THEN 1 ELSE is_email_verified END,
          is_phone_verified = CASE WHEN ? = 1 THEN 1 ELSE is_phone_verified END,
          password_hash = COALESCE(?, password_hash),
          updated_at = datetime('now')
      WHERE id = ?
    `, [cleanId.includes('@') ? 1 : 0, !cleanId.includes('@') ? 1 : 0, passHashToSet, user.id]);

    user = this.db.queryOne('SELECT * FROM user_profiles WHERE id = ?', [user.id]);

    let vendor = null;
    let captain = null;
    if (user.role === 'vendor') {
      vendor = this.db.queryOne("SELECT * FROM vendor_accounts WHERE user_id = ? ORDER BY (status = 'active') DESC, created_at DESC LIMIT 1", [user.id]);
      if (!vendor) {
        vendor = this.db.transaction(tx => this._createVendorRecordsInTx(tx, {
          userId: user.id,
          displayName: user.display_name,
          email: user.email,
          phone: user.phone || '+919876543210',
          businessName: meta.businessName,
          cleanDigits
        }));
      }
    } else if (user.role === 'cab_captain') {
      captain = this.db.queryOne('SELECT * FROM cab_captains WHERE user_id = ? LIMIT 1', [user.id]);
      if (!captain) {
        captain = this.db.transaction(tx => this._createCaptainRecordsInTx(tx, {
          userId: user.id,
          fullName: user.display_name,
          email: user.email,
          phone: user.phone || '+919876543210'
        }));
      }
    }

    this._assertAccountActiveForLogin(user, vendor || captain);
    return this._issueSession(user, { vendor, captain });
  }

  // Validate session token from HttpOnly Cookie or Bearer header
  validateSession(token) {
    if (!token || typeof token !== 'string') return { authenticated: false };

    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');

    // Reject explicitly logged-out / revoked tokens immediately
    try {
      const revoked = this.db.queryOne('SELECT token_hash FROM revoked_tokens WHERE token_hash = ?', [tokenHash]);
      if (revoked) return { authenticated: false };
    } catch (_) {}

    try {
      const dbSess = this.db.queryOne('SELECT revoked_at FROM auth_sessions WHERE token_hash = ?', [tokenHash]);
      if (dbSess && dbSess.revoked_at) return { authenticated: false };
    } catch (_) {}

    // 1. Stateless HMAC Signed Token Check
    if (token.includes('.')) {
      const parts = token.split('.');
      if (parts.length === 2) {
        const [payloadStr, sig] = parts;
        try {
          const expectedSig = crypto.createHmac('sha256', this.sessionSecret).update(payloadStr).digest('hex');
          const sigBuf = Buffer.from(sig);
          const expSigBuf = Buffer.from(expectedSig);
          if (sigBuf.length === expSigBuf.length && crypto.timingSafeEqual(sigBuf, expSigBuf)) {
            const payload = JSON.parse(Buffer.from(payloadStr, 'base64url').toString('utf8'));
            if (payload && payload.exp && Date.now() <= payload.exp) {
              let dbUser = null;
              try {
                if (payload.uid) {
                  dbUser = this.db.queryOne('SELECT * FROM user_profiles WHERE id = ?', [payload.uid]);
                } else if (payload.email) {
                  dbUser = this.db.queryOne('SELECT * FROM user_profiles WHERE LOWER(email) = LOWER(?)', [payload.email]);
                }
              } catch (_) {}

              // Enforce live suspension, disability, and password-reset session_version
              if (dbUser) {
                if (['suspended', 'disabled', 'rejected', 'pending_verification', 'pending_approval'].includes(dbUser.status)) {
                  return { authenticated: false, status: dbUser.status };
                }
                if (payload.sv && dbUser.session_version && Number(payload.sv) < Number(dbUser.session_version)) {
                  return { authenticated: false };
                }
              }

              const role = (dbUser && dbUser.role) || payload.role;
              let vendorObj = null;
              let captainObj = null;

              if (role === 'vendor' || payload.vid) {
                try {
                  vendorObj = payload.vid
                    ? this.db.queryOne('SELECT * FROM vendor_accounts WHERE id = ?', [payload.vid])
                    : (dbUser ? this.db.queryOne('SELECT * FROM vendor_accounts WHERE user_id = ? LIMIT 1', [dbUser.id]) : null);
                } catch (_) {}
                if (vendorObj && (vendorObj.status === 'suspended' || vendorObj.verification_status === 'suspended' || vendorObj.verification_status === 'rejected')) {
                  return { authenticated: false };
                }
              }

              if (role === 'cab_captain' || payload.cid) {
                try {
                  captainObj = payload.cid
                    ? this.db.queryOne('SELECT * FROM cab_captains WHERE id = ?', [payload.cid])
                    : (dbUser ? this.db.queryOne('SELECT * FROM cab_captains WHERE user_id = ? LIMIT 1', [dbUser.id]) : null);
                } catch (_) {}
                if (captainObj && (captainObj.status !== 'active' || captainObj.verification_status === 'suspended' || captainObj.verification_status === 'rejected')) {
                  return { authenticated: false };
                }
              }

              return {
                authenticated: true,
                role,
                user: {
                  id: (dbUser && dbUser.id) || payload.uid,
                  email: (dbUser && dbUser.email) || payload.email,
                  phone: (dbUser && dbUser.phone) || payload.phone,
                  displayName: (dbUser && dbUser.display_name) || payload.name
                },
                vendorId: (vendorObj && vendorObj.id) || payload.vid || null,
                vendor: vendorObj ? {
                  id: vendorObj.id,
                  businessName: vendorObj.business_name,
                  contactPerson: vendorObj.contact_person,
                  contactPhone: vendorObj.contact_phone,
                  contactEmail: vendorObj.contact_email
                } : null,
                captainId: (captainObj && captainObj.id) || payload.cid || null,
                captain: captainObj ? {
                  id: captainObj.id,
                  fullName: captainObj.full_name,
                  phone: captainObj.phone,
                  email: captainObj.email,
                  city: captainObj.city,
                  vehicleType: captainObj.vehicle_type,
                  vehicleModel: captainObj.vehicle_model,
                  vehicleNumber: captainObj.vehicle_number,
                  verificationStatus: captainObj.verification_status,
                  availabilityStatus: captainObj.availability_status
                } : null
              };
            }
          }
        } catch (_) {}
      }
    }

    // 2. Database session check fallback
    try {
      const session = this.db.queryOne(`
        SELECT s.*, u.email, u.phone, u.display_name, u.role as user_role, u.status as user_status,
               v.id as vendor_id, v.business_name, v.contact_person, v.contact_phone, v.contact_email,
               c.id as captain_id, c.full_name as captain_name, c.vehicle_type, c.vehicle_number, c.availability_status
        FROM auth_sessions s
        JOIN user_profiles u ON s.user_id = u.id
        LEFT JOIN vendor_accounts v ON u.id = v.user_id
        LEFT JOIN cab_captains c ON u.id = c.user_id
        WHERE s.token_hash = ? AND s.revoked_at IS NULL AND datetime('now') <= datetime(s.expires_at)
      `, [tokenHash]);

      if (session && session.user_status === 'active') {
        const effectiveRole = session.user_role || session.role;
        return {
          authenticated: true,
          role: effectiveRole,
          user: {
            id: session.user_id,
            email: session.email,
            phone: session.phone,
            displayName: session.display_name
          },
          vendorId: session.vendor_id || null,
          vendor: session.vendor_id ? {
            id: session.vendor_id,
            businessName: session.business_name,
            contactPerson: session.contact_person,
            contactPhone: session.contact_phone,
            contactEmail: session.contact_email
          } : null,
          captainId: session.captain_id || null,
          captain: session.captain_id ? {
            id: session.captain_id,
            fullName: session.captain_name,
            vehicleType: session.vehicle_type,
            vehicleNumber: session.vehicle_number,
            availabilityStatus: session.availability_status
          } : null
        };
      }
    } catch (_) {}

    return { authenticated: false };
  }

  // Invalidate session server-side (revokes both DB session & stateless HMAC token)
  logout(token) {
    if (!token) return true;
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    try {
      this.db.execute("UPDATE auth_sessions SET revoked_at = datetime('now') WHERE token_hash = ?", [tokenHash]);
    } catch (_) {}
    try {
      const exp = new Date(Date.now() + 31 * 24 * 60 * 60 * 1000).toISOString();
      this.db.execute('INSERT OR IGNORE INTO revoked_tokens (token_hash, expires_at) VALUES (?, ?)', [tokenHash, exp]);
    } catch (_) {}
    return true;
  }

  // Update vendor profile (phone, email, business name)
  updateVendorProfile(vendorId, { contactPhone, contactEmail, businessName }) {
    return this.db.transaction((tx) => {
      const v = tx.queryOne('SELECT * FROM vendor_accounts WHERE id = ?', [vendorId]);
      if (!v) throw new Error('Vendor account not found');

      const updates = [];
      const params = [];

      if (contactPhone) {
        const cleanPhone = this.normalizeIdentifier(contactPhone);
        updates.push('contact_phone = ?');
        params.push(cleanPhone);
        tx.execute('UPDATE user_profiles SET phone = ? WHERE id = ?', [cleanPhone, v.user_id]);
      }

      if (contactEmail) {
        const cleanEmail = contactEmail.trim().toLowerCase();
        updates.push('contact_email = ?');
        params.push(cleanEmail);
        tx.execute('UPDATE user_profiles SET email = ? WHERE id = ?', [cleanEmail, v.user_id]);
      }

      if (businessName) {
        updates.push('business_name = ?');
        params.push(businessName.trim());
      }

      if (updates.length > 0) {
        updates.push("updated_at = datetime('now')");
        params.push(vendorId);
        tx.execute(`UPDATE vendor_accounts SET ${updates.join(', ')} WHERE id = ?`, params);
      }

      return tx.queryOne('SELECT * FROM vendor_accounts WHERE id = ?', [vendorId]);
    });
  }

  // Retrieve customer's active requests and bookings strictly scoped to the verified user
  getCustomerRequestsForUser(user) {
    if (!user || !user.id) return [];

    const conditions = ['req.customer_id = ?'];
    const params = [user.id];

    const rawEmail = user.email ? String(user.email).trim().toLowerCase() : '';
    if (rawEmail && !rawEmail.endsWith('@tripmozy.local')) {
      conditions.push('LOWER(TRIM(req.guest_email)) = ?');
      params.push(rawEmail);
    }

    const last10 = AuthService.extractPhoneLast10(user.phone);
    if (last10 && last10 !== '9876543210') {
      conditions.push("REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(TRIM(req.guest_phone), '+', ''), ' ', ''), '-', ''), '(', ''), ')', '') LIKE ?");
      params.push(`%${last10}`);
    }

    return this.db.query(`
      SELECT req.*,
             (SELECT COUNT(*) FROM hotel_offers o WHERE o.request_id = req.id AND o.status = 'valid') as valid_offers_count,
             (SELECT o.id FROM hotel_offers o WHERE o.request_id = req.id AND o.status = 'valid' ORDER BY o.created_at DESC LIMIT 1) as accepted_offer_id,
             (SELECT o.total_payable_paise FROM hotel_offers o WHERE o.request_id = req.id AND o.status = 'valid' ORDER BY o.created_at DESC LIMIT 1) as accepted_price_paise,
             (SELECT COALESCE(v.business_name, p.name) FROM hotel_offers o JOIN properties p ON o.property_id = p.id LEFT JOIN vendor_accounts v ON p.vendor_id = v.id WHERE o.request_id = req.id AND o.status = 'valid' ORDER BY o.created_at DESC LIMIT 1) as accepted_vendor_name,
             (SELECT b.id FROM bookings b WHERE b.request_id = req.id LIMIT 1) as booking_id,
             (SELECT b.booking_reference FROM bookings b WHERE b.request_id = req.id LIMIT 1) as booking_reference,
             (SELECT b.total_amount_paise FROM bookings b WHERE b.request_id = req.id LIMIT 1) as booking_total_paise
      FROM hotel_booking_requests req
      WHERE (${conditions.join(' OR ')})
      ORDER BY req.created_at DESC
      LIMIT 50
    `, params);
  }

  // Retrieve customer's active requests and bookings
  getCustomerActivity(userIdentifier) {
    const cleanId = this.normalizeIdentifier(userIdentifier);
    if (!cleanId) return [];
    return this.db.query(`
      SELECT req.*,
             (SELECT COUNT(*) FROM hotel_offers o WHERE o.request_id = req.id AND o.status = 'valid') as valid_offers_count,
             (SELECT b.id FROM bookings b WHERE b.request_id = req.id LIMIT 1) as booking_id,
             (SELECT b.booking_reference FROM bookings b WHERE b.request_id = req.id LIMIT 1) as booking_reference
      FROM hotel_booking_requests req
      WHERE req.guest_email = ? OR req.guest_phone = ? OR req.customer_id = ?
      ORDER BY req.created_at DESC
      LIMIT 20
    `, [cleanId, cleanId, cleanId]);
  }

  // Register a new Tour Operator Partner account and initial nationwide tour fleet profile
  registerNewVendor({ cleanId, isEmail, cleanDigits, name = null, fullName = null, phone = null, email = null, businessName = null, password = null }) {
    return this.db.transaction((tx) => {
      const inputName = (name || fullName || '').trim();
      const userEmail = (email || (isEmail ? cleanId : `partner_${cleanDigits || Date.now()}@tripmozy.local`)).trim().toLowerCase();
      const userPhone = this.normalizeIdentifier(phone || (!isEmail ? cleanId : '+919876543210'));
      const rawName = inputName || (isEmail ? cleanId.split('@')[0] : (cleanDigits && cleanDigits.length >= 4 ? `Partner_${cleanDigits.slice(-4)}` : 'Partner'));
      const displayName = rawName.charAt(0).toUpperCase() + rawName.slice(1);
      const passHash = password ? hashPassword(password) : null;

      let user = tx.queryOne(`
        SELECT * FROM user_profiles
        WHERE LOWER(email) = LOWER(?) OR phone = ? OR (length(?) >= 10 AND phone LIKE ?)
      `, [userEmail, userPhone, cleanDigits || '', `%${cleanDigits || ''}`]);

      if (!user) {
        const userId = tx.uuid();
        tx.execute(`
          INSERT INTO user_profiles (id, email, phone, role, display_name, password_hash, status, is_email_verified, is_phone_verified)
          VALUES (?, ?, ?, 'vendor', ?, ?, 'active', ?, ?)
        `, [
          userId, userEmail, userPhone, displayName, passHash,
          userEmail.includes('@') && !userEmail.includes('@tripmozy.local') ? 1 : 0,
          userPhone && !userPhone.includes('9876543210') ? 1 : 0
        ]);
        user = tx.queryOne('SELECT * FROM user_profiles WHERE id = ?', [userId]);
      } else {
        if (user.role !== 'vendor') {
          tx.execute("UPDATE user_profiles SET role = 'vendor' WHERE id = ?", [user.id]);
          user.role = 'vendor';
        }
        if (passHash && !user.password_hash) {
          tx.execute('UPDATE user_profiles SET password_hash = ? WHERE id = ?', [passHash, user.id]);
        }
      }

      this._createVendorRecordsInTx(tx, {
        userId: user.id,
        displayName,
        email: userEmail,
        phone: userPhone,
        businessName,
        cleanDigits
      });

      return tx.queryOne(`
        SELECT v.*, u.email as u_email, u.phone as u_phone, u.display_name
        FROM vendor_accounts v
        JOIN user_profiles u ON v.user_id = u.id
        WHERE v.user_id = ?
      `, [user.id]);
    });
  }
}

module.exports = { AuthService };
