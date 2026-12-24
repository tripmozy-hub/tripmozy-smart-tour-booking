// ============================================================================
// TripMozy Authentication & Session Service
// Multi-channel OTP login for Customers and Verified Tour Operators
// Supports Phone (WhatsApp) & Email verification
// ============================================================================

const crypto = require('node:crypto');
const {
  getSessionSecret,
  getActionSecret,
  getGmailAppPassword,
  getAdminBootstrapPassword,
  getAdminBootstrapPasswordHash,
  hashPasswordScrypt,
  verifyPasswordHash,
  hashOtpCode,
  signPayloadToken,
  verifyPayloadToken,
  safeTimingEqualStr
} = require('../security/secrets');

class AuthService {
  constructor(db, notifService = null) {
    this.db = db;
    this.notifService = notifService;
  }

  get sessionSecret() {
    return getSessionSecret();
  }

  // Generate cryptographically signed token (resilient across serverless instances, version-revocable)
  generateSignedToken({ userId, role, email, phone, displayName, vendorId, tokenVersion = 0, expiresAtMs } = {}) {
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
      ver: Number(tokenVersion || 0),
      iat,
      exp,
      nonce
    };
    const payloadStr = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
    const sig = crypto.createHmac('sha256', this.sessionSecret).update(payloadStr).digest('hex');
    return `${payloadStr}.${sig}`;
  }

  // Normalize phone or email identifier
  normalizeIdentifier(raw) {
    if (!raw) return '';
    const str = String(raw).trim();
    if (str.includes('@')) {
      return str.toLowerCase();
    }
    // Clean phone number
    let digits = str.replace(/\D/g, '');
    if (digits.length === 10) {
      return `+91${digits}`;
    }
    if (digits.length === 12 && digits.startsWith('91')) {
      return `+${digits}`;
    }
    return str.startsWith('+') ? str : `+${digits}`;
  }

  // Mask identifier for UI display (e.g. t***y@gmail.com or +91 74782 ****0)
  maskIdentifier(idStr) {
    if (idStr.includes('@')) {
      const [user, domain] = idStr.split('@');
      const masked = user.length > 2 ? user[0] + '***' + user[user.length - 1] : user[0] + '***';
      return `${masked}@${domain}`;
    }
    if (idStr.length >= 10) {
      return idStr.slice(0, 6) + ' **** ' + idStr.slice(-2);
    }
    return idStr;
  }

  // Determine existing registered role of an identifier for Strict Role Locking
  getExistingRole(cleanId) {
    if (!cleanId) return null;
    const cleanDigits = cleanId.replace(/\D/g, '').slice(-10);

    // 1. Check known primary/verified partner credentials
    const cleanLower = cleanId.trim().toLowerCase();
    const isKnownPartner = cleanLower === 'tripmozy@gmail.com' ||
                           cleanLower === 'sujansutradhar2004@gmail.com';
    if (isKnownPartner) return 'vendor';

    // 2. Check vendor_accounts table (case-insensitive email + normalized phone digits)
    const vendorMatch = this.db.queryOne(`
      SELECT v.id FROM vendor_accounts v
      LEFT JOIN user_profiles u ON v.user_id = u.id
      WHERE LOWER(v.contact_email) = LOWER(?)
         OR replace(replace(replace(replace(v.contact_phone, ' ', ''), '-', ''), '+', ''), '(', '') = ?
         OR LOWER(u.email) = LOWER(?)
         OR replace(replace(replace(replace(u.phone, ' ', ''), '-', ''), '+', ''), '(', '') = ?
         OR (length(?) = 10 AND (
               replace(replace(replace(replace(v.contact_phone, ' ', ''), '-', ''), '+', ''), '(', '') LIKE ?
            OR replace(replace(replace(replace(u.phone, ' ', ''), '-', ''), '+', ''), '(', '') LIKE ?
         ))
    `, [
      cleanId, cleanDigits, cleanId, cleanDigits,
      cleanDigits, `%${cleanDigits}%`, `%${cleanDigits}%`
    ]);
    if (vendorMatch) return 'vendor';

    // 3. Check customer user_profiles
    const customerMatch = this.db.queryOne(`
      SELECT id FROM user_profiles
      WHERE (
        LOWER(email) = LOWER(?)
        OR replace(replace(replace(replace(phone, ' ', ''), '-', ''), '+', ''), '(', '') = ?
        OR (length(?) = 10 AND replace(replace(replace(replace(phone, ' ', ''), '-', ''), '+', ''), '(', '') LIKE ?)
      ) AND role = 'customer'
    `, [cleanId, cleanDigits, cleanDigits, `%${cleanDigits}%`]);
    if (customerMatch) return 'customer';

    // 4. Check general user_profiles
    const generalUser = this.db.queryOne(`
      SELECT role FROM user_profiles
      WHERE (
        LOWER(email) = LOWER(?)
        OR replace(replace(replace(replace(phone, ' ', ''), '-', ''), '+', ''), '(', '') = ?
        OR (length(?) = 10 AND replace(replace(replace(replace(phone, ' ', ''), '-', ''), '+', ''), '(', '') LIKE ?)
      )
    `, [cleanId, cleanDigits, cleanDigits, `%${cleanDigits}%`]);
    if (generalUser) return generalUser.role;

    return null; // Brand new user
  }

  // Send 6-digit OTP code to Customer or Tour Operator
  sendOtp({ identifier, email = null, phone = null, name = null, fullName = null, password = null, role = 'customer', mode = 'any', businessName = null, accountScope = 'all', vehicleType = null, vehicleNumber = null, city = null, restoreProfile = false }) {
    let effAccountScope = accountScope === 'cab_only' ? 'cab_only' : 'all';
    if (String(role).toLowerCase() === 'captain') {
      role = 'vendor';
      effAccountScope = 'cab_only';
    }
    const cleanId = this.normalizeIdentifier(identifier || email || phone);
    if (!cleanId) {
      throw new Error('Please enter a valid email address or mobile number');
    }

    const inputEmail = email ? this.normalizeIdentifier(email) : (cleanId && cleanId.includes('@') ? cleanId : null);
    const inputPhone = phone ? this.normalizeIdentifier(phone) : (cleanId && !cleanId.includes('@') ? cleanId : null);
    const inputName = (name || fullName || '').trim();

    const isEmail = cleanId.includes('@');
    const cleanDigits = (inputPhone || cleanId).replace(/\D/g, '').slice(-10);

    let existingRole = this.getExistingRole(cleanId);
    if (!existingRole && inputEmail) existingRole = this.getExistingRole(inputEmail);
    if (!existingRole && inputPhone) existingRole = this.getExistingRole(inputPhone);
    let autoSwitchedToLogin = false;

    // 1. If mode === 'login' (user is logging into an existing account):
    if (mode === 'login') {
      if (existingRole) {
        // Automatically adapt to the registered role (customer or vendor)
        role = existingRole;
      } else if (restoreProfile) {
        // Re-hydrate registered account into database (e.g. across serverless restarts)
        console.log(`[AuthService] Re-hydrating account for ${cleanId} (role: ${role})`);
      } else {
        const err = new Error('No account found with this Gmail address or phone number. Please sign up to create a new account.');
        err.needsSignup = true;
        err.accountExists = false;
        throw err;
      }
    }

    // 2. If mode === 'signup' (user is registering as a new user):
    // "if acc is already made then the user should automaticaly redirect to log in page"
    // Exception: allow an existing Traveler to register as a Cab Captain (cab_only) on the website.
    if (mode === 'signup' || mode === 'register') {
      if (existingRole && !(existingRole === 'customer' && effAccountScope === 'cab_only')) {
        role = existingRole;
        autoSwitchedToLogin = true;
      }
    }

    // 3. Fallback for generic requests: adopt existing role if already made
    if (mode === 'any' && existingRole) {
      role = existingRole;
    }

    // STRICT ROLE LOCKING (when explicitly requesting opposite role):
    if (existingRole && existingRole !== role && !autoSwitchedToLogin) {
      if (existingRole === 'customer' && role === 'vendor') {
        if (effAccountScope === 'cab_only') {
          // Allow an existing customer account to become a Cab Captain without Tour Operator hotel-booking lock
        } else {
          const hasBookings = this.db.queryOne(`
            SELECT b.id FROM bookings b
            JOIN user_profiles u ON b.customer_id = u.id
            WHERE u.email = ? OR u.phone = ? OR (length(?) >= 10 AND u.phone LIKE ?)
          `, [cleanId, cleanId, cleanDigits, `%${cleanDigits}%`]);

          if (hasBookings) {
            throw new Error(
              `This account (${cleanId}) has confirmed traveler bookings. Role locking prevents Customer accounts with bookings from switching to the Tour Operator Partner Portal. Please switch to the Customer tab.`
            );
          } else {
            // Allow traveler without bookings to register as a Tour Operator Partner
            this.db.execute("UPDATE user_profiles SET role = 'vendor' WHERE email = ? OR phone = ?", [cleanId, cleanId]);
          }
        }
      }
      if (existingRole === 'vendor' && role === 'customer') {
        throw new Error(
          `This account (${cleanId}) is registered as a TripMozy Tour Operator Partner account. Role locking prevents Partner accounts from signing in to the Customer Portal. Please switch to the TripMozy Partner tab.`
        );
      }
    }

    let targetVendor = null;
    let targetUser = null;

    // 45-second DB-backed OTP resend cooldown per identifier & role (does not mutate account records pre-OTP)
    const cooldownRow = this.db.queryOne(`
      SELECT created_at FROM auth_otps
      WHERE LOWER(identifier) = LOWER(?) AND role = ? AND is_used = 0
        AND datetime(created_at, '+45 seconds') > datetime('now')
      ORDER BY created_at DESC LIMIT 1
    `, [cleanId, role]);
    if (cooldownRow) {
      throw new Error('Please wait 45 seconds before requesting a new verification code.');
    }

    if (role === 'vendor') {
      const cleanLower = cleanId.trim().toLowerCase();
      const isKnownPartner = cleanLower === 'tripmozy@gmail.com' ||
                             cleanLower === 'sujansutradhar2004@gmail.com';

      if (isKnownPartner) {
        targetVendor = this.db.queryOne("SELECT v.*, u.email as u_email, u.phone as u_phone FROM vendor_accounts v JOIN user_profiles u ON v.user_id = u.id WHERE v.id = '30913fc5-870f-44a9-a077-99a5bfbd9f6e'");
      } else {
        targetVendor = this.db.queryOne(`
          SELECT v.*, u.email as u_email, u.phone as u_phone
          FROM vendor_accounts v
          LEFT JOIN user_profiles u ON v.user_id = u.id
          WHERE LOWER(v.contact_email) = LOWER(?)
             OR replace(replace(replace(replace(v.contact_phone, ' ', ''), '-', ''), '+', ''), '(', '') = ?
             OR LOWER(u.email) = LOWER(?)
             OR replace(replace(replace(replace(u.phone, ' ', ''), '-', ''), '+', ''), '(', '') = ?
             OR (length(?) = 10 AND (
                   replace(replace(replace(replace(v.contact_phone, ' ', ''), '-', ''), '+', ''), '(', '') LIKE ?
                OR replace(replace(replace(replace(u.phone, ' ', ''), '-', ''), '+', ''), '(', '') LIKE ?
             ))
        `, [
          cleanId, cleanDigits, cleanId, cleanDigits,
          cleanDigits, `%${cleanDigits}%`, `%${cleanDigits}%`
        ]);

        if (!targetVendor && inputEmail) {
          targetVendor = this.db.queryOne(`
            SELECT v.*, u.email as u_email, u.phone as u_phone
            FROM vendor_accounts v
            LEFT JOIN user_profiles u ON v.user_id = u.id
            WHERE LOWER(v.contact_email) = LOWER(?) OR LOWER(u.email) = LOWER(?)
          `, [inputEmail, inputEmail]);
        }

        if (!targetVendor && inputPhone) {
          const inDigits = inputPhone.replace(/\D/g, '').slice(-10);
          if (inDigits.length === 10) {
            targetVendor = this.db.queryOne(`
              SELECT v.*, u.email as u_email, u.phone as u_phone
              FROM vendor_accounts v
              LEFT JOIN user_profiles u ON v.user_id = u.id
              WHERE replace(replace(replace(replace(v.contact_phone, ' ', ''), '-', ''), '+', ''), '(', '') LIKE ?
                 OR replace(replace(replace(replace(u.phone, ' ', ''), '-', ''), '+', ''), '(', '') LIKE ?
            `, [`%${inDigits}%`, `%${inDigits}%`]);
          }
        }
      }
    } else {
      const userEmail = inputEmail || (isEmail ? cleanId : null);
      const userPhone = inputPhone || (!isEmail ? cleanId : null);

      targetUser = this.db.queryOne(
        "SELECT * FROM user_profiles WHERE (email = ? OR phone = ? OR (length(?) >= 10 AND phone LIKE ?)) AND role = 'customer'",
        [userEmail || '__none__', userPhone || '__none__', cleanDigits, `%${cleanDigits}%`]
      );
    }

    // Generate cryptographically random 6-digit OTP; store ONLY HMAC digest at rest
    const otpCode = crypto.randomInt(100000, 1000000).toString();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

    const challengeOtpId = this.db.uuid();
    const challengeOtpHash = hashOtpCode(cleanId, otpCode, 'auth');
    const linkedIds = Array.from(new Set([cleanId, inputEmail, inputPhone].filter(Boolean)));
    for (const lid of linkedIds) {
      this.db.execute('UPDATE auth_otps SET is_used = 1 WHERE LOWER(identifier) = LOWER(?) AND role = ? AND is_used = 0', [lid, role]);
      const otpId = (lid === cleanId) ? challengeOtpId : this.db.uuid();
      const hashedOtp = hashOtpCode(lid, otpCode, 'auth');
      this.db.execute(`
        INSERT INTO auth_otps (id, identifier, otp_code, role, expires_at)
        VALUES (?, ?, ?, ?, ?)
      `, [otpId, lid, hashedOtp, role, expiresAt]);
    }

    // Dispatch directly to user's Gmail and/or mobile phone (never log raw OTP codes)
    if (this.notifService) {
      try {
        const targetEmail = inputEmail || (isEmail ? cleanId : null) || (targetVendor && targetVendor.contact_email && !targetVendor.contact_email.includes('@tripmozy.local') ? targetVendor.contact_email : null) || (targetUser && targetUser.email && !targetUser.email.includes('@tripmozy.local') ? targetUser.email : null);
        const targetPhone = inputPhone || (!isEmail ? cleanId : null) || (targetVendor && targetVendor.contact_phone ? targetVendor.contact_phone : null) || (targetUser && targetUser.phone ? targetUser.phone : null);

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
    const cleanChallengePassword = password ? String(password).trim() : '';
    const challengePasswordHash = cleanChallengePassword.length >= 6 ? hashPasswordScrypt(cleanChallengePassword) : null;
    const challengeToken = signPayloadToken({
      type: 'otp_challenge',
      id: cleanId,
      otpId: challengeOtpId,
      otpHash: challengeOtpHash,
      passwordHash: challengePasswordHash,
      role,
      mode,
      email: inputEmail || (isEmail ? cleanId : null),
      phone: inputPhone || (!isEmail ? cleanId : null),
      name: inputName || null,
      businessName: businessName || null,
      accountScope: effAccountScope,
      vehicleType: vehicleType || null,
      vehicleNumber: vehicleNumber || null,
      city: city || null,
      exp: Date.now() + 15 * 60 * 1000
    }, this.sessionSecret);

    const isTestExpose = process.env.NODE_ENV === 'test' && process.env.ALLOW_TEST_OTP === 'true';

    return {
      success: true,
      accountExists: !!existingRole,
      autoSwitchedToLogin,
      challengeToken,
      message: autoSwitchedToLogin
        ? `An account is already registered. Automatically switched to Log In. Verification code sent to ${this.maskIdentifier(primaryTarget)}.`
        : (hasEmail
            ? `Verification code sent to your Gmail (${this.maskIdentifier(primaryTarget)})`
            : `Verification code sent via SMS to ${this.maskIdentifier(primaryTarget)}`),
      identifier: primaryTarget,
      email: inputEmail || (isEmail ? cleanId : null),
      phone: inputPhone || (!isEmail ? cleanId : null),
      channel: hasEmail ? 'email' : 'sms',
      role,
      otpCode: isTestExpose ? otpCode : undefined
    };
  }

  // Direct Admin Password Authentication
  adminPasswordLogin(payload = {}) {
    const rawIdentifier = payload.identifier || payload.email || payload.adminId || payload.username || payload.id;
    const rawPassword = payload.password;
    if (!rawIdentifier || !rawPassword) {
      throw new Error('Please provide both Admin ID and Password');
    }

    const cleanId = this.normalizeIdentifier(rawIdentifier).toLowerCase();
    const cleanPassword = String(rawPassword).trim();

    // 1. Check in admin_credentials
    let cred = null;
    try {
      cred = this.db.queryOne(`
        SELECT * FROM admin_credentials
        WHERE LOWER(email) = LOWER(?)
      `, [cleanId]);
    } catch (_) {}

    const isMasterAdmin = cleanId === 'tripmozy@gmail.com' || cleanId === 'admin@tripmozy.com' || cleanId === 'admin';
    const envAdminHash = getAdminBootstrapPasswordHash();
    const envAdminPass = getAdminBootstrapPassword();

    let passwordMatches = false;
    let needsRehash = false;

    if (cred && cred.password_hash) {
      const check = verifyPasswordHash(cleanPassword, cred.password_hash);
      passwordMatches = check.valid;
      needsRehash = check.needsRehash;
    } else if (isMasterAdmin && (envAdminHash || envAdminPass)) {
      if (envAdminHash) {
        const check = verifyPasswordHash(cleanPassword, envAdminHash);
        passwordMatches = check.valid;
      } else if (envAdminPass) {
        passwordMatches = safeTimingEqualStr(cleanPassword, envAdminPass);
      }
      if (passwordMatches) {
        cred = {
          id: 'admin_user_001',
          email: cleanId.includes('@') ? cleanId : 'tripmozy@gmail.com',
          role: 'admin'
        };
      }
    }

    if (!cred || !passwordMatches) {
      throw new Error('Invalid Admin ID or Password');
    }

    if (needsRehash && cred.id) {
      try {
        const upgraded = hashPasswordScrypt(cleanPassword);
        this.db.execute("UPDATE admin_credentials SET password_hash = ?, updated_at = datetime('now') WHERE id = ?", [upgraded, cred.id]);
      } catch (_) {}
    }

    // Ensure user profile exists
    let user = this.db.queryOne('SELECT * FROM user_profiles WHERE LOWER(email) = LOWER(?)', [cred.email]);
    if (!user) {
      const uid = this.db.uuid();
      this.db.execute(`
        INSERT INTO user_profiles (id, email, role, display_name, status, is_phone_verified, is_email_verified)
        VALUES (?, ?, 'admin', 'TripMozy Super Admin', 'active', 1, 1)
      `, [uid, cred.email]);
      user = this.db.queryOne('SELECT * FROM user_profiles WHERE id = ?', [uid]);
    } else if (user.role !== 'admin') {
      this.db.execute("UPDATE user_profiles SET role = 'admin', status = 'active' WHERE id = ?", [user.id]);
    }

    // Step-up MFA for administrators when explicitly enabled or SMTP configured in production
    const shouldRequireMfa = process.env.ADMIN_REQUIRE_MFA === 'true' || (
      process.env.ADMIN_REQUIRE_MFA !== 'false' &&
      process.env.NODE_ENV !== 'test' &&
      process.env.NODE_ENV !== 'development' &&
      Boolean(getGmailAppPassword()) &&
      Boolean(this.notifService)
    );

    if (shouldRequireMfa) {
      const mfaCode = crypto.randomInt(100000, 1000000).toString();
      const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();
      const cleanEmail = String(user.email || cred.email).toLowerCase();
      this.db.execute("UPDATE auth_otps SET is_used = 1 WHERE LOWER(identifier) = ? AND role = 'admin_mfa' AND is_used = 0", [cleanEmail]);
      this.db.execute(`
        INSERT INTO auth_otps (id, identifier, otp_code, role, expires_at)
        VALUES (?, ?, ?, 'admin_mfa', ?)
      `, [this.db.uuid(), cleanEmail, hashOtpCode(cleanEmail, mfaCode, 'admin_mfa'), expiresAt]);

      try {
        this.notifService.send({
          destination: cleanEmail,
          channel: 'email',
          templateCode: 'auth_otp_code',
          eventType: 'admin.mfa_sent',
          payload: { otpCode: mfaCode, destination: cleanEmail }
        });
      } catch (mfaErr) {
        console.error('[AuthService] Admin MFA dispatch error:', mfaErr.message);
      }

      const mfaToken = signPayloadToken({
        type: 'admin_mfa',
        uid: user.id,
        email: cleanEmail,
        name: user.display_name || 'TripMozy Super Admin',
        exp: Date.now() + 5 * 60 * 1000
      }, this.sessionSecret);

      return {
        success: true,
        mfaRequired: true,
        mfaToken,
        role: 'admin',
        maskedEmail: this.maskIdentifier(cleanEmail),
        message: `Admin 2FA verification code sent to ${this.maskIdentifier(cleanEmail)}`,
        otpCode: (process.env.NODE_ENV === 'test' && process.env.ALLOW_TEST_OTP === 'true') ? mfaCode : undefined
      };
    }

    // Generate secure session token (stateless HMAC-signed + version-revocable)
    const sessionToken = this.generateSignedToken({
      userId: user.id,
      role: 'admin',
      email: user.email,
      phone: user.phone,
      displayName: user.display_name || 'TripMozy Super Admin',
      tokenVersion: user.token_version || 0
    });
    const tokenHash = crypto.createHash('sha256').update(sessionToken).digest('hex');
    const sessionId = this.db.uuid();
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

    try {
      this.db.execute(`
        INSERT INTO auth_sessions (id, user_id, role, token_hash, expires_at, revoked)
        VALUES (?, ?, 'admin', ?, ?, 0)
      `, [sessionId, user.id, tokenHash, expiresAt]);
    } catch (_) {}

    return {
      success: true,
      token: sessionToken,
      sessionToken,
      role: 'admin',
      redirectUrl: '/admin',
      user: {
        id: user.id,
        email: user.email,
        displayName: user.display_name || 'TripMozy Super Admin',
        role: 'admin'
      }
    };
  }

  getAdminProfile(adminEmail) {
    const cleanEmail = this.normalizeIdentifier(adminEmail || 'tripmozy@gmail.com').toLowerCase();
    const user = this.db.queryOne(
      "SELECT id, email, phone, display_name, address, city, role, updated_at FROM user_profiles WHERE LOWER(email) = LOWER(?) OR role = 'admin' ORDER BY CASE WHEN LOWER(email) = LOWER(?) THEN 0 ELSE 1 END LIMIT 1",
      [cleanEmail, cleanEmail]
    );
    return {
      id: user?.id || 'admin_user_001',
      email: user?.email || cleanEmail,
      displayName: user?.display_name || 'TripMozy Super Admin',
      phone: user?.phone || '',
      city: user?.city || '',
      address: user?.address || '',
      role: 'admin',
      updatedAt: user?.updated_at || null
    };
  }

  updateAdminProfile(adminEmail, payload = {}) {
    const currentEmail = this.normalizeIdentifier(adminEmail || 'tripmozy@gmail.com').toLowerCase();
    const displayName = payload.displayName !== undefined ? String(payload.displayName).trim() : undefined;
    const phone = payload.phone !== undefined ? String(payload.phone).trim() : undefined;
    const city = payload.city !== undefined ? String(payload.city).trim() : undefined;
    const address = payload.address !== undefined ? String(payload.address).trim() : undefined;
    const newEmailRaw = payload.newEmail || payload.email;
    const newEmail = newEmailRaw ? this.normalizeIdentifier(newEmailRaw).toLowerCase() : currentEmail;
    const newPassword = payload.newPassword ? String(payload.newPassword).trim() : '';
    const currentPassword = payload.currentPassword ? String(payload.currentPassword).trim() : '';

    const emailChanged = Boolean(newEmail && newEmail !== currentEmail);
    const passwordChanged = Boolean(newPassword);

    if (emailChanged && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail)) {
      throw new Error('Please enter a valid Gmail / email address');
    }
    if (passwordChanged && newPassword.length < 8) {
      throw new Error('New password must be at least 8 characters');
    }

    return this.db.transaction((tx) => {
      let cred = tx.queryOne('SELECT * FROM admin_credentials WHERE LOWER(email) = LOWER(?)', [currentEmail]);
      if (!cred) {
        cred = tx.queryOne("SELECT * FROM admin_credentials WHERE role = 'admin' ORDER BY created_at ASC LIMIT 1");
      }

      if (emailChanged || passwordChanged) {
        if (!currentPassword) {
          throw new Error('Please enter your current password to update Gmail or Password');
        }
        let verified = false;
        if (cred && cred.password_hash) {
          verified = verifyPasswordHash(currentPassword, cred.password_hash).valid;
        } else {
          const envHash = getAdminBootstrapPasswordHash();
          const envPass = getAdminBootstrapPassword();
          if (envHash) verified = verifyPasswordHash(currentPassword, envHash).valid;
          else if (envPass) verified = safeTimingEqualStr(currentPassword, envPass);
        }
        if (!verified) {
          throw new Error('Current password is incorrect');
        }
      }

      let user = tx.queryOne('SELECT * FROM user_profiles WHERE LOWER(email) = LOWER(?)', [currentEmail]);
      if (!user) {
        user = tx.queryOne("SELECT * FROM user_profiles WHERE role = 'admin' ORDER BY created_at ASC LIMIT 1");
      }

      if (emailChanged) {
        const conflictUser = tx.queryOne('SELECT id FROM user_profiles WHERE LOWER(email) = LOWER(?) AND id != ?', [newEmail, user ? user.id : '']);
        const conflictCred = tx.queryOne('SELECT id FROM admin_credentials WHERE LOWER(email) = LOWER(?) AND id != ?', [newEmail, cred ? cred.id : '']);
        if (conflictUser || conflictCred) {
          throw new Error('That email address is already used by another account');
        }
      }

      const finalEmail = emailChanged ? newEmail : (user?.email || cred?.email || currentEmail);
      const nextPassHash = passwordChanged
        ? hashPasswordScrypt(newPassword)
        : (cred?.password_hash || (currentPassword ? hashPasswordScrypt(currentPassword) : null));

      if (!user) {
        const uid = tx.uuid();
        tx.execute(`
          INSERT INTO user_profiles (id, email, phone, role, display_name, password_hash, address, city, status, is_phone_verified, is_email_verified)
          VALUES (?, ?, ?, 'admin', ?, ?, ?, ?, 'active', 1, 1)
        `, [uid, finalEmail, phone || null, displayName || 'TripMozy Super Admin', nextPassHash, address || null, city || null]);
        user = tx.queryOne('SELECT * FROM user_profiles WHERE id = ?', [uid]);
      } else {
        tx.execute(`
          UPDATE user_profiles
          SET email = ?,
              display_name = COALESCE(?, display_name),
              phone = COALESCE(?, phone),
              city = COALESCE(?, city),
              address = COALESCE(?, address),
              password_hash = COALESCE(?, password_hash),
              updated_at = datetime('now')
          WHERE id = ?
        `, [
          finalEmail,
          displayName || null,
          phone !== undefined ? phone : null,
          city !== undefined ? city : null,
          address !== undefined ? address : null,
          passwordChanged ? nextPassHash : null,
          user.id
        ]);
        user = tx.queryOne('SELECT * FROM user_profiles WHERE id = ?', [user.id]);
      }

      if (cred) {
        tx.execute(`
          UPDATE admin_credentials
          SET email = ?,
              password_hash = COALESCE(?, password_hash),
              updated_at = datetime('now')
          WHERE id = ?
        `, [finalEmail, passwordChanged ? nextPassHash : null, cred.id]);
      } else if (nextPassHash) {
        tx.execute(`
          INSERT INTO admin_credentials (id, email, password_hash, role)
          VALUES (?, ?, ?, 'admin')
        `, [tx.uuid(), finalEmail, nextPassHash]);
      }

      tx.logAudit({
        actorId: user.id,
        actorRole: 'admin',
        action: 'admin.profile_updated',
        entityType: 'admin_credentials',
        entityId: user.id,
        afterState: { email: finalEmail, displayName: user.display_name, emailChanged, passwordChanged }
      });

      const sessionToken = (emailChanged || passwordChanged)
        ? this.generateSignedToken({
            userId: user.id,
            role: 'admin',
            email: user.email,
            phone: user.phone,
            displayName: user.display_name || 'TripMozy Super Admin',
            tokenVersion: user.token_version || 0
          })
        : null;

      return {
        profile: {
          id: user.id,
          email: user.email,
          displayName: user.display_name,
          phone: user.phone || '',
          city: user.city || '',
          address: user.address || '',
          role: 'admin'
        },
        sessionToken,
        emailChanged,
        passwordChanged
      };
    });
  }

  sendAdminRevenueOtp(adminEmail) {
    const profile = this.getAdminProfile(adminEmail);
    const cleanEmail = String(profile.email || adminEmail || 'tripmozy@gmail.com').trim().toLowerCase();
    const otpCode = crypto.randomInt(100000, 1000000).toString();
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();

    this.db.execute("UPDATE auth_otps SET is_used = 1 WHERE LOWER(identifier) = ? AND role = 'admin_rev_otp' AND is_used = 0", [cleanEmail]);
    this.db.execute(`
      INSERT INTO auth_otps (id, identifier, otp_code, role, expires_at)
      VALUES (?, ?, ?, 'admin_rev_otp', ?)
    `, [this.db.uuid(), cleanEmail, hashOtpCode(cleanEmail, otpCode, 'admin_rev_otp'), expiresAt]);

    if (this.notifService) {
      this.notifService.send({
        destination: cleanEmail,
        channel: 'email',
        templateCode: 'auth_otp_code',
        eventType: 'admin.revenue_otp_sent',
        payload: { otpCode, destination: cleanEmail }
      });
    }

    return {
      success: true,
      maskedEmail: this.maskIdentifier(cleanEmail),
      message: `6-digit OTP sent to ${this.maskIdentifier(cleanEmail)}`
    };
  }

  verifyAdminRevenueOtp(adminEmail, otpCode) {
    const profile = this.getAdminProfile(adminEmail);
    const cleanEmail = String(profile.email || adminEmail || 'tripmozy@gmail.com').trim().toLowerCase();
    const code = String(otpCode || '').trim();
    if (!code || code.length < 4) {
      throw new Error('Please enter the 6-digit OTP sent to your Gmail');
    }

    const row = this.db.queryOne(`
      SELECT * FROM auth_otps
      WHERE LOWER(identifier) = ? AND role = 'admin_rev_otp' AND is_used = 0
      ORDER BY created_at DESC LIMIT 1
    `, [cleanEmail]);

    if (!row) {
      throw new Error('No active OTP found. Please request a new OTP.');
    }
    if (new Date(row.expires_at).getTime() < Date.now()) {
      this.db.execute('UPDATE auth_otps SET is_used = 1 WHERE id = ?', [row.id]);
      throw new Error('OTP expired. Please request a new OTP.');
    }
    if (row.attempts >= 5) {
      this.db.execute('UPDATE auth_otps SET is_used = 1 WHERE id = ?', [row.id]);
      throw new Error('Too many wrong attempts. Please request a new OTP.');
    }

    const expectedHash = hashOtpCode(cleanEmail, code, 'admin_rev_otp');
    if (!safeTimingEqualStr(row.otp_code, expectedHash)) {
      this.db.execute('UPDATE auth_otps SET attempts = attempts + 1 WHERE id = ?', [row.id]);
      throw new Error('Incorrect OTP. Please check your Gmail and try again.');
    }

    this.db.execute('UPDATE auth_otps SET is_used = 1 WHERE id = ?', [row.id]);
    return { success: true, unlocked: true };
  }

  // Verify 2nd-factor Admin Email OTP & establish Admin session
  verifyAdminMfa({ mfaToken, otpCode } = {}) {
    const challenge = verifyPayloadToken(mfaToken, this.sessionSecret, { expectedType: 'admin_mfa', allowExpired: false });
    if (!challenge || !challenge.email || !challenge.uid) {
      throw new Error('Admin verification session has expired. Please sign in again.');
    }
    const cleanEmail = String(challenge.email).toLowerCase();
    const code = String(otpCode || '').trim();
    if (!code || code.length !== 6) {
      throw new Error('Please enter a valid 6-digit verification code.');
    }

    const expectedHash = hashOtpCode(cleanEmail, code, 'admin_mfa');
    const otpRecord = this.db.queryOne(`
      SELECT * FROM auth_otps
      WHERE LOWER(identifier) = ? AND otp_code = ? AND role = 'admin_mfa' AND is_used = 0
        AND datetime('now') <= datetime(expires_at)
      ORDER BY created_at DESC LIMIT 1
    `, [cleanEmail, expectedHash]);

    if (!otpRecord) {
      try {
        this.db.execute(`
          UPDATE auth_otps SET attempts = attempts + 1
          WHERE LOWER(identifier) = ? AND role = 'admin_mfa' AND is_used = 0
        `, [cleanEmail]);
        const latest = this.db.queryOne(`
          SELECT attempts FROM auth_otps
          WHERE LOWER(identifier) = ? AND role = 'admin_mfa' AND is_used = 0
          ORDER BY created_at DESC LIMIT 1
        `, [cleanEmail]);
        if (latest && latest.attempts >= 5) {
          this.db.execute("UPDATE auth_otps SET is_used = 1 WHERE LOWER(identifier) = ? AND role = 'admin_mfa' AND is_used = 0", [cleanEmail]);
          throw new Error('Too many incorrect 2FA attempts. Admin verification code deactivated.');
        }
      } catch (e) {
        if (e.message.includes('Too many incorrect')) throw e;
      }
      throw new Error('Invalid or expired Admin 2FA verification code.');
    }

    this.db.execute('UPDATE auth_otps SET is_used = 1 WHERE id = ?', [otpRecord.id]);
    const user = this.db.queryOne('SELECT * FROM user_profiles WHERE id = ?', [challenge.uid]);
    if (!user || user.role !== 'admin') {
      throw new Error('Admin account no longer active.');
    }

    const sessionToken = this.generateSignedToken({
      userId: user.id,
      role: 'admin',
      email: user.email,
      phone: user.phone,
      displayName: user.display_name || 'TripMozy Super Admin',
      tokenVersion: user.token_version || 0
    });
    const tokenHash = crypto.createHash('sha256').update(sessionToken).digest('hex');
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    try {
      this.db.execute(`
        INSERT INTO auth_sessions (id, user_id, role, token_hash, expires_at, revoked)
        VALUES (?, ?, 'admin', ?, ?, 0)
      `, [this.db.uuid(), user.id, tokenHash, expiresAt]);
    } catch (_) {}

    return {
      success: true,
      token: sessionToken,
      sessionToken,
      role: 'admin',
      redirectUrl: '/admin',
      user: {
        id: user.id,
        email: user.email,
        displayName: user.display_name || 'TripMozy Super Admin',
        role: 'admin'
      }
    };
  }

  getAdminProfile(adminEmail) {
    const cleanEmail = this.normalizeIdentifier(adminEmail || 'tripmozy@gmail.com').toLowerCase();
    const user = this.db.queryOne(
      "SELECT id, email, phone, display_name, address, city, role, updated_at FROM user_profiles WHERE LOWER(email) = LOWER(?) OR role = 'admin' ORDER BY CASE WHEN LOWER(email) = LOWER(?) THEN 0 ELSE 1 END LIMIT 1",
      [cleanEmail, cleanEmail]
    );
    return {
      id: user?.id || 'admin_user_001',
      email: user?.email || cleanEmail,
      displayName: user?.display_name || 'TripMozy Super Admin',
      phone: user?.phone || '',
      city: user?.city || '',
      address: user?.address || '',
      role: 'admin',
      updatedAt: user?.updated_at || null
    };
  }

  updateAdminProfile(adminEmail, payload = {}) {
    const currentEmail = this.normalizeIdentifier(adminEmail || 'tripmozy@gmail.com').toLowerCase();
    const displayName = payload.displayName !== undefined ? String(payload.displayName).trim() : undefined;
    const phone = payload.phone !== undefined ? String(payload.phone).trim() : undefined;
    const city = payload.city !== undefined ? String(payload.city).trim() : undefined;
    const address = payload.address !== undefined ? String(payload.address).trim() : undefined;
    const newEmailRaw = payload.newEmail || payload.email;
    const newEmail = newEmailRaw ? this.normalizeIdentifier(newEmailRaw).toLowerCase() : currentEmail;
    const newPassword = payload.newPassword ? String(payload.newPassword).trim() : '';
    const currentPassword = payload.currentPassword ? String(payload.currentPassword).trim() : '';

    const emailChanged = Boolean(newEmail && newEmail !== currentEmail);
    const passwordChanged = Boolean(newPassword);

    if (emailChanged && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail)) {
      throw new Error('Please enter a valid Gmail / email address');
    }
    if (passwordChanged && newPassword.length < 8) {
      throw new Error('New password must be at least 8 characters');
    }

    return this.db.transaction((tx) => {
      let cred = tx.queryOne('SELECT * FROM admin_credentials WHERE LOWER(email) = LOWER(?)', [currentEmail]);
      if (!cred) {
        cred = tx.queryOne("SELECT * FROM admin_credentials WHERE role = 'admin' ORDER BY created_at ASC LIMIT 1");
      }

      if (emailChanged || passwordChanged) {
        if (!currentPassword) {
          throw new Error('Please enter your current password to update Gmail or Password');
        }
        let verified = false;
        if (cred && cred.password_hash) {
          verified = verifyPasswordHash(currentPassword, cred.password_hash).valid;
        } else {
          const envHash = getAdminBootstrapPasswordHash();
          const envPass = getAdminBootstrapPassword();
          if (envHash) verified = verifyPasswordHash(currentPassword, envHash).valid;
          else if (envPass) verified = safeTimingEqualStr(currentPassword, envPass);
        }
        if (!verified) {
          throw new Error('Current password is incorrect');
        }
      }

      let user = tx.queryOne('SELECT * FROM user_profiles WHERE LOWER(email) = LOWER(?)', [currentEmail]);
      if (!user) {
        user = tx.queryOne("SELECT * FROM user_profiles WHERE role = 'admin' ORDER BY created_at ASC LIMIT 1");
      }

      if (emailChanged) {
        const conflictUser = tx.queryOne('SELECT id FROM user_profiles WHERE LOWER(email) = LOWER(?) AND id != ?', [newEmail, user ? user.id : '']);
        const conflictCred = tx.queryOne('SELECT id FROM admin_credentials WHERE LOWER(email) = LOWER(?) AND id != ?', [newEmail, cred ? cred.id : '']);
        if (conflictUser || conflictCred) {
          throw new Error('That email address is already used by another account');
        }
      }

      const finalEmail = emailChanged ? newEmail : (user?.email || cred?.email || currentEmail);
      const nextPassHash = passwordChanged
        ? hashPasswordScrypt(newPassword)
        : (cred?.password_hash || (currentPassword ? hashPasswordScrypt(currentPassword) : null));

      if (!user) {
        const uid = tx.uuid();
        tx.execute(`
          INSERT INTO user_profiles (id, email, phone, role, display_name, password_hash, address, city, status, is_phone_verified, is_email_verified)
          VALUES (?, ?, ?, 'admin', ?, ?, ?, ?, 'active', 1, 1)
        `, [uid, finalEmail, phone || null, displayName || 'TripMozy Super Admin', nextPassHash, address || null, city || null]);
        user = tx.queryOne('SELECT * FROM user_profiles WHERE id = ?', [uid]);
      } else {
        tx.execute(`
          UPDATE user_profiles
          SET email = ?,
              display_name = COALESCE(?, display_name),
              phone = COALESCE(?, phone),
              city = COALESCE(?, city),
              address = COALESCE(?, address),
              password_hash = COALESCE(?, password_hash),
              updated_at = datetime('now')
          WHERE id = ?
        `, [
          finalEmail,
          displayName || null,
          phone !== undefined ? phone : null,
          city !== undefined ? city : null,
          address !== undefined ? address : null,
          passwordChanged ? nextPassHash : null,
          user.id
        ]);
        user = tx.queryOne('SELECT * FROM user_profiles WHERE id = ?', [user.id]);
      }

      if (cred) {
        tx.execute(`
          UPDATE admin_credentials
          SET email = ?,
              password_hash = COALESCE(?, password_hash),
              updated_at = datetime('now')
          WHERE id = ?
        `, [finalEmail, passwordChanged ? nextPassHash : null, cred.id]);
      } else if (nextPassHash) {
        tx.execute(`
          INSERT INTO admin_credentials (id, email, password_hash, role)
          VALUES (?, ?, ?, 'admin')
        `, [tx.uuid(), finalEmail, nextPassHash]);
      }

      tx.logAudit({
        actorId: user.id,
        actorRole: 'admin',
        action: 'admin.profile_updated',
        entityType: 'admin_credentials',
        entityId: user.id,
        afterState: { email: finalEmail, displayName: user.display_name, emailChanged, passwordChanged }
      });

      const sessionToken = (emailChanged || passwordChanged)
        ? this.generateSignedToken({
            userId: user.id,
            role: 'admin',
            email: user.email,
            phone: user.phone,
            displayName: user.display_name || 'TripMozy Super Admin',
            tokenVersion: user.token_version || 0
          })
        : null;

      return {
        profile: {
          id: user.id,
          email: user.email,
          displayName: user.display_name,
          phone: user.phone || '',
          city: user.city || '',
          address: user.address || '',
          role: 'admin'
        },
        sessionToken,
        emailChanged,
        passwordChanged
      };
    });
  }

  sendAdminRevenueOtp(adminEmail) {
    const profile = this.getAdminProfile(adminEmail);
    const cleanEmail = String(profile.email || adminEmail || 'tripmozy@gmail.com').trim().toLowerCase();
    const otpCode = crypto.randomInt(100000, 1000000).toString();
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();

    this.db.execute("UPDATE auth_otps SET is_used = 1 WHERE LOWER(identifier) = ? AND role = 'admin_rev_otp' AND is_used = 0", [cleanEmail]);
    this.db.execute(`
      INSERT INTO auth_otps (id, identifier, otp_code, role, expires_at)
      VALUES (?, ?, ?, 'admin_rev_otp', ?)
    `, [this.db.uuid(), cleanEmail, hashOtpCode(cleanEmail, otpCode, 'admin_rev_otp'), expiresAt]);

    if (this.notifService) {
      this.notifService.send({
        destination: cleanEmail,
        channel: 'email',
        templateCode: 'auth_otp_code',
        eventType: 'admin.revenue_otp_sent',
        payload: { otpCode, destination: cleanEmail }
      });
    }

    return {
      success: true,
      maskedEmail: this.maskIdentifier(cleanEmail),
      message: `6-digit OTP sent to ${this.maskIdentifier(cleanEmail)}`
    };
  }

  verifyAdminRevenueOtp(adminEmail, otpCode) {
    const profile = this.getAdminProfile(adminEmail);
    const cleanEmail = String(profile.email || adminEmail || 'tripmozy@gmail.com').trim().toLowerCase();
    const code = String(otpCode || '').trim();
    if (!code || code.length < 4) {
      throw new Error('Please enter the 6-digit OTP sent to your Gmail');
    }

    const row = this.db.queryOne(`
      SELECT * FROM auth_otps
      WHERE LOWER(identifier) = ? AND role = 'admin_rev_otp' AND is_used = 0
      ORDER BY created_at DESC LIMIT 1
    `, [cleanEmail]);

    if (!row) {
      throw new Error('No active OTP found. Please request a new OTP.');
    }
    if (new Date(row.expires_at).getTime() < Date.now()) {
      this.db.execute('UPDATE auth_otps SET is_used = 1 WHERE id = ?', [row.id]);
      throw new Error('OTP expired. Please request a new OTP.');
    }
    if (row.attempts >= 5) {
      this.db.execute('UPDATE auth_otps SET is_used = 1 WHERE id = ?', [row.id]);
      throw new Error('Too many wrong attempts. Please request a new OTP.');
    }

    const expectedHash = hashOtpCode(cleanEmail, code, 'admin_rev_otp');
    if (!safeTimingEqualStr(row.otp_code, expectedHash)) {
      this.db.execute('UPDATE auth_otps SET attempts = attempts + 1 WHERE id = ?', [row.id]);
      throw new Error('Incorrect OTP. Please check your Gmail and try again.');
    }

    this.db.execute('UPDATE auth_otps SET is_used = 1 WHERE id = ?', [row.id]);
    return { success: true, unlocked: true };
  }


  // Request Password Reset via Email OTP Confirmation
  requestPasswordReset(payload = {}) {
    const rawEmail = payload.email || payload.identifier;
    if (!rawEmail || !rawEmail.includes('@')) {
      throw new Error('Please enter a valid email address');
    }

    const cleanEmail = this.normalizeIdentifier(rawEmail).toLowerCase();

    // Prevent account enumeration: check account silently and always respond neutrally
    let user = this.db.queryOne('SELECT * FROM user_profiles WHERE LOWER(email) = ?', [cleanEmail]);
    let adminCred = this.db.queryOne('SELECT * FROM admin_credentials WHERE LOWER(email) = ?', [cleanEmail]);
    let vendor = this.db.queryOne('SELECT * FROM vendor_accounts WHERE LOWER(contact_email) = ?', [cleanEmail]);
    const isMasterAdmin = cleanEmail === 'tripmozy@gmail.com' || cleanEmail === 'admin@tripmozy.com';

    if (!user && !adminCred && !vendor && !isMasterAdmin) {
      return {
        success: true,
        message: `If an account is registered with ${this.maskIdentifier(cleanEmail)}, a 6-digit password reset code has been dispatched.`,
        email: cleanEmail
      };
    }

    const cooldownRow = this.db.queryOne(`
      SELECT created_at FROM auth_otps
      WHERE LOWER(identifier) = ? AND role = 'password_reset' AND is_used = 0
        AND datetime(created_at, '+45 seconds') > datetime('now')
      ORDER BY created_at DESC LIMIT 1
    `, [cleanEmail]);
    if (cooldownRow) {
      throw new Error('Please wait 45 seconds before requesting another password reset code.');
    }

    let role = 'customer';
    if (isMasterAdmin || adminCred || (user && user.role === 'admin')) {
      role = 'admin';
    } else if (vendor || (user && user.role === 'vendor')) {
      role = 'vendor';
    } else if (user) {
      role = user.role;
    }

    // Generate 6-digit OTP and store ONLY HMAC digest
    const otpCode = crypto.randomInt(100000, 1000000).toString();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    const otpId = this.db.uuid();
    const hashedOtp = hashOtpCode(cleanEmail, otpCode, 'password_reset');

    // Mark previous reset OTPs as used
    this.db.execute("UPDATE auth_otps SET is_used = 1 WHERE LOWER(identifier) = ? AND role = 'password_reset'", [cleanEmail]);

    // Insert hashed OTP record
    this.db.execute(`
      INSERT INTO auth_otps (id, identifier, otp_code, role, expires_at)
      VALUES (?, ?, ?, 'password_reset', ?)
    `, [otpId, cleanEmail, hashedOtp, expiresAt]);

    // Dispatch email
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
      message: `If an account is registered with ${this.maskIdentifier(cleanEmail)}, a 6-digit password reset code has been dispatched.`,
      email: cleanEmail,
      role,
      otpCode: (process.env.NODE_ENV === 'test' && process.env.ALLOW_TEST_OTP === 'true') ? otpCode : undefined
    };
  }

  // Reset and Update Password using Email OTP confirmation
  resetPassword(payload = {}) {
    const rawEmail = payload.email || payload.identifier;
    const rawOtp = payload.otp || payload.otpCode || payload.code;
    const rawPassword = payload.newPassword || payload.password;
    const confirmPassword = payload.confirmPassword;

    if (!rawEmail || !rawEmail.includes('@')) {
      throw new Error('Please enter a valid email address');
    }
    const cleanEmail = this.normalizeIdentifier(rawEmail).toLowerCase();
    const code = String(rawOtp || '').trim();
    const cleanPassword = String(rawPassword || '').trim();

    if (!code || code.length !== 6) {
      throw new Error('Please enter a valid 6-digit verification code');
    }
    if (!cleanPassword || cleanPassword.length < 8) {
      throw new Error('New password must be at least 8 characters long');
    }
    if (confirmPassword && String(confirmPassword).trim() !== cleanPassword) {
      throw new Error('New passwords do not match');
    }

    // Verify hashed OTP
    const expectedHash = hashOtpCode(cleanEmail, code, 'password_reset');
    const otpRecord = this.db.queryOne(`
      SELECT * FROM auth_otps
      WHERE LOWER(identifier) = ? AND otp_code = ? AND role = 'password_reset' AND is_used = 0
      ORDER BY created_at DESC LIMIT 1
    `, [cleanEmail, expectedHash]);

    if (!otpRecord) {
      // Security: Increment failed attempts on active reset OTPs for this email
      try {
        this.db.execute(`
          UPDATE auth_otps
          SET attempts = attempts + 1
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
          throw new Error('Too many incorrect verification attempts. For your security, this code has been deactivated. Please request a new code.');
        }
      } catch (attemptErr) {
        if (attemptErr.message.includes('Too many incorrect verification attempts')) {
          throw attemptErr;
        }
      }
      throw new Error('Invalid verification code. Please check the code or request a new one.');
    }

    const now = new Date().toISOString();
    if (otpRecord.expires_at < now) {
      this.db.execute('UPDATE auth_otps SET is_used = 1 WHERE id = ?', [otpRecord.id]);
      throw new Error('Verification code has expired. Please request a new code.');
    }

    // Invalidate the used OTP
    this.db.execute('UPDATE auth_otps SET is_used = 1 WHERE id = ?', [otpRecord.id]);

    // Hash the new password using salted scrypt
    const newPassHash = hashPasswordScrypt(cleanPassword);

    // Update in user_profiles & increment token_version + revoke all existing sessions
    let user = this.db.queryOne('SELECT * FROM user_profiles WHERE LOWER(email) = ?', [cleanEmail]);
    const isMasterAdmin = cleanEmail === 'tripmozy@gmail.com' || cleanEmail === 'admin@tripmozy.com';

    let role = isMasterAdmin ? 'admin' : 'customer';
    if (user) {
      role = user.role;
      this.db.execute(`
        UPDATE user_profiles
        SET password_hash = ?,
            token_version = COALESCE(token_version, 0) + 1,
            password_changed_at = datetime('now'),
            updated_at = datetime('now')
        WHERE id = ?
      `, [newPassHash, user.id]);
    } else {
      const uid = this.db.uuid();
      this.db.execute(`
        INSERT INTO user_profiles (id, email, role, display_name, password_hash, token_version, password_changed_at, status, is_phone_verified, is_email_verified)
        VALUES (?, ?, ?, ?, ?, 1, datetime('now'), 'active', 1, 1)
      `, [uid, cleanEmail, role, isMasterAdmin ? 'TripMozy Super Admin' : cleanEmail.split('@')[0], newPassHash]);
      user = this.db.queryOne('SELECT * FROM user_profiles WHERE id = ?', [uid]);
    }

    // If admin or master admin, also update admin_credentials
    if (role === 'admin' || isMasterAdmin) {
      let cred = this.db.queryOne('SELECT * FROM admin_credentials WHERE LOWER(email) = ?', [cleanEmail]);
      if (cred) {
        this.db.execute(`
          UPDATE admin_credentials
          SET password_hash = ?, updated_at = datetime('now')
          WHERE LOWER(email) = ?
        `, [newPassHash, cleanEmail]);
      } else {
        const credId = this.db.uuid();
        this.db.execute(`
          INSERT INTO admin_credentials (id, email, password_hash, role)
          VALUES (?, ?, ?, 'admin')
        `, [credId, cleanEmail, newPassHash]);
      }
    }

    // Revoke all existing sessions for this user across all instances
    this.db.execute('UPDATE auth_sessions SET revoked = 1 WHERE user_id = ?', [user.id]);

    // Send confirmation email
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
      message: 'Password successfully updated! Your previous password has been removed and you can now log in with your new password.',
      email: cleanEmail,
      role
    };
  }

  // Universal Password Login for Customer, Tour Operator, and Super Admin
  passwordLogin(payload = {}) {
    const rawIdentifier = payload.identifier || payload.email || payload.phone || payload.adminId || payload.username || payload.id;
    const rawPassword = payload.password;
    if (!rawIdentifier || !rawPassword) {
      throw new Error('Please provide both Email / ID and Password');
    }

    const cleanId = this.normalizeIdentifier(rawIdentifier).toLowerCase();
    const cleanPassword = String(rawPassword).trim();

    // 1. Check Admin credentials
    let adminCred = null;
    try {
      adminCred = this.db.queryOne('SELECT * FROM admin_credentials WHERE LOWER(email) = ?', [cleanId]);
    } catch (_) {}
    const isMasterAdmin = cleanId === 'tripmozy@gmail.com' || cleanId === 'admin@tripmozy.com' || cleanId === 'admin';

    if (adminCred || isMasterAdmin) {
      return this.adminPasswordLogin(payload);
    }

    // 2. Look up matching user profiles by email, normalized phone, or linked vendor account
    const digits = cleanId.replace(/\D/g, '').slice(-10);
    const candidateMap = new Map();
    const addCandidate = (row) => {
      if (row && row.id && !candidateMap.has(row.id)) candidateMap.set(row.id, row);
    };

    const byEmail = this.db.query('SELECT * FROM user_profiles WHERE LOWER(email) = ? ORDER BY (password_hash IS NOT NULL) DESC, updated_at DESC', [cleanId]);
    byEmail.forEach(addCandidate);

    if (digits.length === 10) {
      const byPhone = this.db.query(
        "SELECT * FROM user_profiles WHERE replace(replace(replace(replace(phone, ' ', ''), '-', ''), '+', ''), '(', '') LIKE ? ORDER BY (password_hash IS NOT NULL) DESC, updated_at DESC",
        [`%${digits}`]
      );
      byPhone.forEach(addCandidate);
    }

    const vendorMatches = this.db.query(`
      SELECT * FROM vendor_accounts
      WHERE LOWER(contact_email) = ?
         OR (length(?) = 10 AND replace(replace(replace(replace(contact_phone, ' ', ''), '-', ''), '+', ''), '(', '') LIKE ?)
    `, [cleanId, digits, `%${digits}`]);
    for (const vAcc of vendorMatches) {
      if (vAcc && vAcc.user_id) {
        addCandidate(this.db.queryOne('SELECT * FROM user_profiles WHERE id = ?', [vAcc.user_id]));
      }
    }

    const candidates = Array.from(candidateMap.values()).filter(u => u && u.status !== 'suspended');
    let user = candidates.find(u => u.password_hash && verifyPasswordHash(cleanPassword, u.password_hash).valid)
      || candidates.find(u => u.password_hash)
      || candidates[0]
      || null;

    const genericAuthErr = 'Invalid email/phone or password. Please check your credentials or use "Forgot / Reset Password".';
    if (!user) {
      const noAccErr = new Error('No account found with this email/phone. Please create an account first.');
      noAccErr.accountNotFound = true;
      throw noAccErr;
    }
    if (user.status === 'suspended') {
      throw new Error('Your account is currently suspended. Please contact TripMozy support.');
    }

    if (!user.password_hash) {
      const err = new Error('No password configured for this account yet. Please use "Forgot / Reset Password" to set a password using email OTP confirmation.');
      err.needsPasswordSet = true;
      throw err;
    }

    const pwCheck = verifyPasswordHash(cleanPassword, user.password_hash);
    if (!pwCheck.valid) {
      throw new Error(genericAuthErr);
    }

    // Transparently upgrade legacy SHA-256 hashes to salted scrypt on successful login
    if (pwCheck.needsRehash) {
      try {
        this.db.execute("UPDATE user_profiles SET password_hash = ?, updated_at = datetime('now') WHERE id = ?", [
          hashPasswordScrypt(cleanPassword),
          user.id
        ]);
      } catch (_) {}
    }

    let vendor = null;
    if (user.role === 'vendor') {
      vendor = this.db.queryOne('SELECT * FROM vendor_accounts WHERE user_id = ?', [user.id]);
    }

    // Create session (stateless HMAC-signed + version-revocable)
    const sessionToken = this.generateSignedToken({
      userId: user.id,
      role: user.role,
      email: user.email,
      phone: user.phone,
      displayName: user.display_name,
      vendorId: vendor ? vendor.id : null,
      tokenVersion: user.token_version || 0
    });
    const tokenHash = crypto.createHash('sha256').update(sessionToken).digest('hex');
    const sessionId = this.db.uuid();
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

    try {
      this.db.execute(`
        INSERT INTO auth_sessions (id, user_id, role, token_hash, expires_at, revoked)
        VALUES (?, ?, ?, ?, ?, 0)
      `, [sessionId, user.id, user.role, tokenHash, expiresAt]);
    } catch (_) {}

    const isCaptain = Boolean(vendor && vendor.account_scope === 'cab_only');
    const redirectUrl = user.role === 'admin' ? '/admin' : (user.role === 'vendor' ? (isCaptain ? '/captain-dashboard' : '/partner/dashboard') : '/');

    return {
      success: true,
      token: sessionToken,
      sessionToken,
      role: user.role,
      isCaptain,
      redirectUrl,
      user: {
        id: user.id,
        email: user.email,
        phone: user.phone,
        displayName: user.display_name,
        role: user.role,
        isCaptain
      },
      vendor: vendor ? {
        id: vendor.id,
        businessName: vendor.business_name,
        contactPhone: vendor.contact_phone,
        contactEmail: vendor.contact_email,
        accountScope: vendor.account_scope || 'all',
        vehicleType: vendor.vehicle_type || 'AC Sedan',
        vehicleNumber: vendor.vehicle_number || ''
      } : null
    };
  }

  // Verify OTP code and establish user/vendor session (only mutates/creates user after OTP succeeds)
  verifyOtp({ identifier, otpCode, role = 'customer', challengeToken = null, name = null, fullName = null, email = null, phone = null, businessName = null, accountScope = null, vehicleType = null, vehicleNumber = null, city = null, password = null }) {
    const cleanId = this.normalizeIdentifier(identifier);
    const code = String(otpCode || '').trim();
    const cleanDigits = cleanId.replace(/\D/g, '').slice(-10);

    if (!code || code.length !== 6) {
      throw new Error('Please enter a valid 6-digit verification code');
    }

    const challenge = challengeToken
      ? verifyPayloadToken(challengeToken, this.sessionSecret, { expectedType: 'otp_challenge', allowExpired: true })
      : null;

    const effEmail = (email || (challenge && challenge.email) || (cleanId.includes('@') ? cleanId : null));
    const effPhone = (phone || (challenge && challenge.phone) || (!cleanId.includes('@') ? cleanId : null));
    const effName = (name || fullName || (challenge && challenge.name) || '').trim();
    const effBusiness = (businessName || (challenge && challenge.businessName) || null);
    const hashedCode = hashOtpCode(cleanId, code, 'auth');

    // Look up hashed OTP - if role is provided, try that first; otherwise fall back to identifier + hashed code
    let otpRecord = null;
    if (role) {
      otpRecord = this.db.queryOne(`
        SELECT * FROM auth_otps
        WHERE LOWER(identifier) = LOWER(?) AND otp_code = ? AND role = ? AND is_used = 0
          AND datetime('now') <= datetime(expires_at)
        ORDER BY created_at DESC LIMIT 1
      `, [cleanId, hashedCode, role]);
    }

    if (!otpRecord) {
      otpRecord = this.db.queryOne(`
        SELECT * FROM auth_otps
        WHERE LOWER(identifier) = LOWER(?) AND otp_code = ? AND role IN ('customer', 'vendor') AND is_used = 0
          AND datetime('now') <= datetime(expires_at)
        ORDER BY created_at DESC LIMIT 1
      `, [cleanId, hashedCode]);
    }

    // Stateless fallback across ephemeral serverless containers using HMAC-signed challengeToken
    if (!otpRecord && challenge && challenge.otpHash && (!challenge.exp || Date.now() <= Number(challenge.exp))) {
      const challengeNormId = challenge.id ? this.normalizeIdentifier(challenge.id) : cleanId;
      const altHashedCode = hashOtpCode(challengeNormId, code, 'auth');
      if (safeTimingEqualStr(challenge.otpHash, hashedCode) || safeTimingEqualStr(challenge.otpHash, altHashedCode)) {
        const usedRow = challenge.otpId
          ? this.db.queryOne('SELECT is_used FROM auth_otps WHERE id = ?', [challenge.otpId])
          : null;
        if (!usedRow || Number(usedRow.is_used) === 0) {
          otpRecord = {
            id: challenge.otpId || this.db.uuid(),
            role: challenge.role || role || 'customer',
            isStatelessChallenge: true
          };
        }
      }
    }

    if (!otpRecord) {
      // Security: Increment failed attempts on active OTPs for this identifier
      try {
        this.db.execute(`
          UPDATE auth_otps
          SET attempts = attempts + 1
          WHERE LOWER(identifier) = LOWER(?) AND is_used = 0 AND datetime('now') <= datetime(expires_at)
        `, [cleanId]);

        const latest = this.db.queryOne(`
          SELECT attempts FROM auth_otps
          WHERE LOWER(identifier) = LOWER(?) AND is_used = 0 AND datetime('now') <= datetime(expires_at)
          ORDER BY created_at DESC LIMIT 1
        `, [cleanId]);

        if (latest && latest.attempts >= 5) {
          this.db.execute(`
            UPDATE auth_otps SET is_used = 1
            WHERE LOWER(identifier) = LOWER(?) AND is_used = 0
          `, [cleanId]);
          throw new Error('Too many incorrect verification attempts. For your security, this code has been deactivated. Please request a new code.');
        }
      } catch (attemptErr) {
        if (attemptErr.message.includes('Too many incorrect verification attempts')) {
          throw attemptErr;
        }
      }
      throw new Error('Invalid or expired verification code. Please check and try again.');
    }

    // Adopt the role from the valid OTP record
    role = otpRecord.role;

    const reqScope = accountScope || (challenge && challenge.accountScope) || (String(role).toLowerCase() === 'captain' ? 'cab_only' : 'all');
    const existingRole = this.getExistingRole(cleanId);
    if (existingRole && existingRole !== role) {
      if (existingRole === 'customer' && role === 'vendor') {
        if (reqScope === 'cab_only') {
          this.db.execute("UPDATE user_profiles SET role = 'vendor' WHERE LOWER(email) = LOWER(?) OR phone = ?", [cleanId, cleanId]);
        } else {
          const hasBookings = this.db.queryOne(`
            SELECT b.id FROM bookings b
            JOIN user_profiles u ON b.customer_id = u.id
            WHERE u.email = ? OR u.phone = ? OR (length(?) >= 10 AND u.phone LIKE ?)
          `, [cleanId, cleanId, cleanDigits, `%${cleanDigits}%`]);

          if (hasBookings) {
            throw new Error('This account has confirmed bookings as a Customer. Role locking prevents access to Tour Operator Partner Portal.');
          } else {
            this.db.execute("UPDATE user_profiles SET role = 'vendor' WHERE email = ? OR phone = ?", [cleanId, cleanId]);
          }
        }
      }
      if (existingRole === 'vendor' && role === 'customer') {
        throw new Error('This account is registered as a TripMozy Tour Operator Partner. Role locking prevents access to Customer Portal.');
      }
    }

    // Mark consumed
    if (otpRecord.isStatelessChallenge) {
      this.db.execute(`
        INSERT OR IGNORE INTO auth_otps (id, identifier, otp_code, role, is_used, expires_at)
        VALUES (?, ?, ?, ?, 1, ?)
      `, [otpRecord.id, cleanId, hashedCode, role, new Date(Date.now() + 10 * 60 * 1000).toISOString()]);
      this.db.execute('UPDATE auth_otps SET is_used = 1 WHERE id = ?', [otpRecord.id]);
    } else {
      this.db.execute('UPDATE auth_otps SET is_used = 1 WHERE id = ?', [otpRecord.id]);
    }

    const cleanPassword = password ? String(password).trim() : null;
    if (cleanPassword && cleanPassword.length < 8) {
      throw new Error('Password must be at least 8 characters long.');
    }
    const scryptPasswordHash = cleanPassword ? hashPasswordScrypt(cleanPassword) : (challenge && challenge.passwordHash ? String(challenge.passwordHash) : null);

    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(); // 30 days

    if (role === 'vendor') {
      const cleanLower = cleanId.trim().toLowerCase();
      const isKnownPartner = cleanLower === 'tripmozy@gmail.com' ||
                             cleanLower === 'sujansutradhar2004@gmail.com';

      let vendor = null;
      if (isKnownPartner) {
        vendor = this.db.queryOne("SELECT v.*, u.id as user_id, u.display_name, u.token_version FROM vendor_accounts v JOIN user_profiles u ON v.user_id = u.id WHERE v.id = '30913fc5-870f-44a9-a077-99a5bfbd9f6e'");
      } else {
        vendor = this.db.queryOne(`
          SELECT v.*, u.id as user_id, u.display_name, u.email as u_email, u.phone as u_phone, u.token_version
          FROM vendor_accounts v
          LEFT JOIN user_profiles u ON v.user_id = u.id
          WHERE LOWER(v.contact_email) = LOWER(?)
             OR replace(replace(replace(replace(v.contact_phone, ' ', ''), '-', ''), '+', ''), '(', '') = ?
             OR LOWER(u.email) = LOWER(?)
             OR replace(replace(replace(replace(u.phone, ' ', ''), '-', ''), '+', ''), '(', '') = ?
             OR (length(?) = 10 AND (
                   replace(replace(replace(replace(v.contact_phone, ' ', ''), '-', ''), '+', ''), '(', '') LIKE ?
                OR replace(replace(replace(replace(u.phone, ' ', ''), '-', ''), '+', ''), '(', '') LIKE ?
             ))
        `, [
          cleanId, cleanDigits, cleanId, cleanDigits,
          cleanDigits, `%${cleanDigits}%`, `%${cleanDigits}%`
        ]);
      }

      const effScope = accountScope || (challenge && challenge.accountScope) || (String(role).toLowerCase() === 'captain' ? 'cab_only' : 'all');
      const effVehicleType = vehicleType || (challenge && challenge.vehicleType) || null;
      const effVehicleNumber = vehicleNumber || (challenge && challenge.vehicleNumber) || null;
      const effCity = city || (challenge && challenge.city) || null;

      if (!vendor) {
        vendor = this.registerNewVendor({
          cleanId,
          isEmail: cleanId.includes('@'),
          cleanDigits,
          name: effName,
          phone: effPhone,
          email: effEmail,
          businessName: effBusiness,
          accountScope: effScope,
          vehicleType: effVehicleType,
          vehicleNumber: effVehicleNumber,
          city: effCity,
          passwordHash: scryptPasswordHash
        });
      }

      let sessionUserId = vendor.user_id;
      let tokenVer = Number(vendor.token_version || 0);
      if (!sessionUserId) {
        const u = this.db.queryOne('SELECT id, token_version FROM user_profiles WHERE LOWER(email) = LOWER(?) LIMIT 1', [vendor.contact_email || cleanId]);
        if (u) {
          sessionUserId = u.id;
          tokenVer = Number(u.token_version || 0);
          this.db.execute('UPDATE vendor_accounts SET user_id = ? WHERE id = ?', [sessionUserId, vendor.id]);
          if (scryptPasswordHash) {
            this.db.execute('UPDATE user_profiles SET password_hash = COALESCE(password_hash, ?) WHERE id = ?', [scryptPasswordHash, sessionUserId]);
          }
        } else {
          sessionUserId = this.db.uuid();
          this.db.execute(`
            INSERT INTO user_profiles (id, email, phone, role, display_name, password_hash, status, is_email_verified, is_phone_verified)
            VALUES (?, ?, ?, 'vendor', ?, ?, 'active', ?, ?)
          `, [sessionUserId, vendor.contact_email || cleanId, vendor.contact_phone || null, vendor.contact_person || 'Partner', scryptPasswordHash, cleanId.includes('@') ? 1 : 0, !cleanId.includes('@') ? 1 : 0]);
          this.db.execute('UPDATE vendor_accounts SET user_id = ? WHERE id = ?', [sessionUserId, vendor.id]);
        }
      } else {
        if (cleanId.includes('@')) {
          this.db.execute('UPDATE user_profiles SET is_email_verified = 1 WHERE id = ?', [sessionUserId]);
        } else {
          this.db.execute('UPDATE user_profiles SET is_phone_verified = 1 WHERE id = ?', [sessionUserId]);
        }
        if (scryptPasswordHash) {
          this.db.execute('UPDATE user_profiles SET password_hash = COALESCE(password_hash, ?) WHERE id = ?', [scryptPasswordHash, sessionUserId]);
        }
      }

      const sessionToken = this.generateSignedToken({
        userId: sessionUserId,
        role: 'vendor',
        email: vendor.contact_email || cleanId,
        phone: vendor.contact_phone || null,
        displayName: vendor.business_name,
        vendorId: vendor.id,
        tokenVersion: tokenVer
      });
      const tokenHash = crypto.createHash('sha256').update(sessionToken).digest('hex');
      const sessionId = this.db.uuid();

      try {
        this.db.execute(`
          INSERT INTO auth_sessions (id, user_id, role, token_hash, expires_at, revoked)
          VALUES (?, ?, 'vendor', ?, ?, 0)
        `, [sessionId, sessionUserId, tokenHash, expiresAt]);
      } catch (_) {}

      const isCap = Boolean(vendor && vendor.account_scope === 'cab_only');
      return {
        success: true,
        sessionToken,
        token: sessionToken,
        role: 'vendor',
        isCaptain: isCap,
        vendor: {
          id: vendor.id,
          businessName: vendor.business_name,
          contactPhone: vendor.contact_phone,
          contactEmail: vendor.contact_email,
          accountScope: vendor.account_scope || 'all',
          vehicleType: vendor.vehicle_type || 'AC Sedan',
          vehicleNumber: vendor.vehicle_number || ''
        },
        redirectUrl: isCap ? '/captain-dashboard' : `/partner/dashboard?vendorId=${vendor.id}`
      };
    } else {
      // Customer: create or verify after OTP check passes
      const isEmail = cleanId.includes('@');
      const userEmail = effEmail || (isEmail ? cleanId : null);
      const userPhone = effPhone || (!isEmail ? cleanId : null);
      const dispName = effName || (userEmail ? userEmail.split('@')[0] : 'Traveler');

      let user = this.db.queryOne(
        "SELECT * FROM user_profiles WHERE (LOWER(email) = LOWER(?) OR phone = ? OR (length(?) >= 10 AND phone LIKE ?)) AND role = 'customer'",
        [userEmail || cleanId, userPhone || cleanId, cleanDigits, `%${cleanDigits}%`]
      );
      const isNewCustomer = !user;

      if (!user) {
        const userId = this.db.uuid();
        this.db.execute(`
          INSERT INTO user_profiles (id, email, phone, role, display_name, password_hash, status, is_email_verified, is_phone_verified, demo_consumed, demo_consumed_at)
          VALUES (?, ?, ?, 'customer', ?, ?, 'active', ?, ?, 0, NULL)
        `, [
          userId,
          userEmail || `traveler_${cleanDigits || Date.now()}@tripmozy.local`,
          userPhone || null,
          dispName,
          scryptPasswordHash,
          isEmail ? 1 : 0,
          !isEmail ? 1 : 0
        ]);
        user = this.db.queryOne('SELECT * FROM user_profiles WHERE id = ?', [userId]);
      } else {
        if (isEmail) {
          this.db.execute('UPDATE user_profiles SET is_email_verified = 1 WHERE id = ?', [user.id]);
        } else {
          this.db.execute('UPDATE user_profiles SET is_phone_verified = 1 WHERE id = ?', [user.id]);
        }
        if (userPhone && (!user.phone || user.phone === '')) {
          this.db.execute('UPDATE user_profiles SET phone = ? WHERE id = ?', [userPhone, user.id]);
          user.phone = userPhone;
        }
        if (effName && (!user.display_name || user.display_name === 'Traveler')) {
          this.db.execute('UPDATE user_profiles SET display_name = ? WHERE id = ?', [dispName, user.id]);
          user.display_name = dispName;
        }
        if (scryptPasswordHash && !user.password_hash) {
          this.db.execute('UPDATE user_profiles SET password_hash = ? WHERE id = ?', [scryptPasswordHash, user.id]);
        }
      }

      const sessionToken = this.generateSignedToken({
        userId: user.id,
        role: 'customer',
        email: user.email,
        phone: user.phone,
        displayName: user.display_name,
        tokenVersion: Number(user.token_version || 0)
      });
      const tokenHash = crypto.createHash('sha256').update(sessionToken).digest('hex');
      const sessionId = this.db.uuid();

      try {
        this.db.execute(`
          INSERT INTO auth_sessions (id, user_id, role, token_hash, expires_at, revoked)
          VALUES (?, ?, 'customer', ?, ?, 0)
        `, [sessionId, user.id, tokenHash, expiresAt]);
      } catch (_) {}

      return {
        success: true,
        sessionToken,
        token: sessionToken,
        role: 'customer',
        isNewUser: isNewCustomer,
        user: {
          id: user.id,
          displayName: user.display_name,
          email: user.email,
          phone: user.phone
        },
        redirectUrl: '/booking'
      };
    }
  }

  // Validate session token from Cookie or Bearer header (checks revocation, suspension & token_version)
  validateSession(token) {
    if (!token || typeof token !== 'string') return { authenticated: false };

    // 1. Stateless HMAC Signed Token Check (with DB revocation & version verification)
    if (token.includes('.')) {
      const parts = token.split('.');
      if (parts.length === 2) {
        const [payloadStr, sig] = parts;
        try {
          const expectedSig = crypto.createHmac('sha256', this.sessionSecret).update(payloadStr).digest('hex');
          if (safeTimingEqualStr(sig, expectedSig)) {
            const payload = JSON.parse(Buffer.from(payloadStr, 'base64url').toString('utf8'));
            if (payload && payload.exp && Date.now() <= payload.exp) {
              // Check explicit single-session revocation tombstone
              try {
                const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
                const sessRow = this.db.queryOne('SELECT revoked FROM auth_sessions WHERE token_hash = ?', [tokenHash]);
                if (sessRow && Number(sessRow.revoked) === 1) {
                  return { authenticated: false };
                }
              } catch (_) {}

              let dbUser = null;
              try {
                if (payload.uid) {
                  dbUser = this.db.queryOne('SELECT * FROM user_profiles WHERE id = ?', [payload.uid]);
                } else if (payload.email) {
                  dbUser = this.db.queryOne('SELECT * FROM user_profiles WHERE LOWER(email) = LOWER(?)', [payload.email]);
                }
              } catch (_) {}

              if (dbUser) {
                if (dbUser.status === 'suspended') {
                  return { authenticated: false };
                }
                if (payload.ver !== undefined && Number(dbUser.token_version || 0) > Number(payload.ver)) {
                  return { authenticated: false };
                }
                if (dbUser.password_changed_at && payload.iat) {
                  const changedMs = new Date(String(dbUser.password_changed_at).replace(' ', 'T') + (String(dbUser.password_changed_at).endsWith('Z') ? '' : 'Z')).getTime();
                  if (Number.isFinite(changedMs) && changedMs > Number(payload.iat) + 1000) {
                    return { authenticated: false };
                  }
                }
              }

              let vendorObj = null;
              if (payload.vid) {
                try {
                  vendorObj = this.db.queryOne('SELECT * FROM vendor_accounts WHERE id = ?', [payload.vid]);
                } catch (_) {}
              }

              const role = (dbUser && dbUser.role) || payload.role;
              return {
                authenticated: true,
                role,
                isCaptain: Boolean(vendorObj && vendorObj.account_scope === 'cab_only'),
                user: {
                  id: (dbUser && dbUser.id) || payload.uid,
                  email: (dbUser && dbUser.email) || payload.email,
                  phone: (dbUser && dbUser.phone) || payload.phone,
                  displayName: (dbUser && dbUser.display_name) || payload.name,
                  address: (dbUser && dbUser.address) || '',
                  city: (dbUser && dbUser.city) || ''
                },
                vendorId: payload.vid || (vendorObj && vendorObj.id) || null,
                vendor: vendorObj ? {
                  id: vendorObj.id,
                  businessName: vendorObj.business_name,
                  contactPhone: vendorObj.contact_phone,
                  contactEmail: vendorObj.contact_email,
                  accountScope: vendorObj.account_scope || 'all',
                  vehicleType: vendorObj.vehicle_type || 'AC Sedan',
                  vehicleNumber: vendorObj.vehicle_number || ''
                } : null
              };
            }
          }
        } catch (_) {}
      }
    }

    // 2. Database session check fallback (for legacy tokens)
    try {
      const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
      const session = this.db.queryOne(`
        SELECT s.*, u.email, u.phone, u.display_name, u.address, u.city, u.role as user_role, u.status as user_status,
               v.id as vendor_id, v.business_name, v.contact_phone, v.contact_email, v.account_scope, v.vehicle_type, v.vehicle_number
        FROM auth_sessions s
        JOIN user_profiles u ON s.user_id = u.id
        LEFT JOIN vendor_accounts v ON u.id = v.user_id
        WHERE s.token_hash = ? AND COALESCE(s.revoked, 0) = 0 AND u.status != 'suspended' AND datetime('now') <= datetime(s.expires_at)
      `, [tokenHash]);

      if (session) {
        return {
          authenticated: true,
          role: session.role,
          isCaptain: Boolean(session.vendor_id && session.account_scope === 'cab_only'),
          user: {
            id: session.user_id,
            email: session.email,
            phone: session.phone,
            displayName: session.display_name,
            address: session.address || '',
            city: session.city || ''
          },
          vendorId: session.vendor_id || null,
          vendor: session.vendor_id ? {
            id: session.vendor_id,
            businessName: session.business_name,
            contactPhone: session.contact_phone,
            contactEmail: session.contact_email,
            accountScope: session.account_scope || 'all',
            vehicleType: session.vehicle_type || 'AC Sedan',
            vehicleNumber: session.vehicle_number || ''
          } : null
        };
      }
    } catch (_) {}

    return { authenticated: false };
  }

  // Invalidate single session across DB & distributed containers
  logout(token) {
    if (!token) return true;
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const res = this.db.execute('UPDATE auth_sessions SET revoked = 1 WHERE token_hash = ?', [tokenHash]);
    if (!res || Number(res.changes || 0) === 0) {
      const verified = verifyPayloadToken(token, this.sessionSecret, { allowExpired: true });
      if (verified && verified.uid) {
        const userRow = this.db.queryOne('SELECT id FROM user_profiles WHERE id = ?', [verified.uid]);
        if (userRow) {
          const expIso = verified.exp ? new Date(verified.exp).toISOString() : new Date(Date.now() + 86400000).toISOString();
          try {
            this.db.execute(`
              INSERT INTO auth_sessions (id, user_id, role, token_hash, expires_at, revoked)
              VALUES (?, ?, ?, ?, ?, 1)
              ON CONFLICT(token_hash) DO UPDATE SET revoked = 1
            `, [this.db.uuid(), verified.uid, verified.role || 'customer', tokenHash, expIso]);
          } catch (_) {}
        }
      }
    }
    return true;
  }

  // Update authenticated customer profile (name, gmail/email, phone, address, city)
  updateCustomerProfile({ userId, displayName, email, phone, address = '', city = '' }) {
    const existing = this.db.queryOne('SELECT * FROM user_profiles WHERE id = ?', [userId]);
    if (!existing) throw new Error('Account profile not found');

    const cleanName = String(displayName !== undefined ? displayName : existing.display_name || '').trim();
    if (cleanName.length < 2) throw new Error('Full name (minimum 2 characters) is required');

    const cleanEmail = String(email !== undefined ? email : existing.email || '').trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      throw new Error('Valid email / Gmail address is required');
    }

    const emailConflict = this.db.queryOne(
      'SELECT id FROM user_profiles WHERE LOWER(TRIM(email)) = LOWER(?) AND id != ? LIMIT 1',
      [cleanEmail, userId]
    );
    if (emailConflict) {
      throw new Error('That email address is already registered to another TripMozy account');
    }

    const cleanPhone = String(phone !== undefined ? phone : existing.phone || '').trim();
    if (cleanPhone && cleanPhone.replace(/\D/g, '').length < 10) {
      throw new Error('Valid 10-digit mobile contact number is required');
    }

    const cleanAddress = String(address !== undefined ? address : existing.address || '').trim().slice(0, 300);
    const cleanCity = String(city !== undefined ? city : existing.city || '').trim().slice(0, 100);

    this.db.execute(`
      UPDATE user_profiles
      SET display_name = ?,
          email = ?,
          phone = ?,
          address = ?,
          city = ?,
          updated_at = datetime('now')
      WHERE id = ?
    `, [cleanName, cleanEmail, cleanPhone || existing.phone, cleanAddress, cleanCity, userId]);

    const updated = this.db.queryOne('SELECT * FROM user_profiles WHERE id = ?', [userId]);

    const sessionToken = this.generateSignedToken({
      userId: updated.id,
      role: updated.role || 'customer',
      email: updated.email,
      phone: updated.phone,
      displayName: updated.display_name,
      tokenVersion: Number(updated.token_version || 0)
    });
    const tokenHash = crypto.createHash('sha256').update(sessionToken).digest('hex');
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    try {
      this.db.execute(`
        INSERT INTO auth_sessions (id, user_id, role, token_hash, expires_at, revoked)
        VALUES (?, ?, ?, ?, ?, 0)
      `, [this.db.uuid(), updated.id, updated.role || 'customer', tokenHash, expiresAt]);
    } catch (_) {}

    this.db.logAudit({
      actorId: userId,
      actorRole: updated.role || 'customer',
      action: 'customer.profile_updated',
      entityType: 'user_profile',
      entityId: userId,
      afterState: { email: cleanEmail, phone: cleanPhone, city: cleanCity }
    });

    return {
      success: true,
      sessionToken,
      token: sessionToken,
      user: {
        id: updated.id,
        displayName: updated.display_name,
        email: updated.email,
        phone: updated.phone || '',
        address: updated.address || '',
        city: updated.city || ''
      }
    };
  }

  // Update authenticated customer password cleanly while preserving active session
  updateCustomerPassword({ userId, currentPassword = '', newPassword }) {
    const user = this.db.queryOne('SELECT * FROM user_profiles WHERE id = ?', [userId]);
    if (!user) throw new Error('Account not found');

    const cleanNew = String(newPassword || '');
    if (cleanNew.length < 6) {
      throw new Error('New password must be at least 6 characters');
    }

    if (user.password_hash) {
      const check = verifyPasswordHash(String(currentPassword || ''), user.password_hash);
      if (!check.valid) {
        throw new Error('Current password is incorrect');
      }
    }

    const newHash = hashPasswordScrypt(cleanNew);
    const nextVersion = Number(user.token_version || 0) + 1;

    this.db.execute(`
      UPDATE user_profiles
      SET password_hash = ?,
          token_version = ?,
          password_changed_at = datetime('now'),
          updated_at = datetime('now')
      WHERE id = ?
    `, [newHash, nextVersion, userId]);

    const sessionToken = this.generateSignedToken({
      userId: user.id,
      role: user.role || 'customer',
      email: user.email,
      phone: user.phone,
      displayName: user.display_name,
      tokenVersion: nextVersion
    });
    const tokenHash = crypto.createHash('sha256').update(sessionToken).digest('hex');
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    try {
      this.db.execute(`
        INSERT INTO auth_sessions (id, user_id, role, token_hash, expires_at, revoked)
        VALUES (?, ?, ?, ?, ?, 0)
      `, [this.db.uuid(), user.id, user.role || 'customer', tokenHash, expiresAt]);
    } catch (_) {}

    this.db.logAudit({
      actorId: userId,
      actorRole: user.role || 'customer',
      action: 'customer.password_updated',
      entityType: 'user_profile',
      entityId: userId
    });

    return { success: true, sessionToken, token: sessionToken, message: 'Password updated successfully' };
  }

  // Invalidate ALL sessions across all devices for a user
  logoutAll(userId) {
    if (!userId) return false;
    this.db.execute(`
      UPDATE user_profiles
      SET token_version = COALESCE(token_version, 0) + 1, updated_at = datetime('now')
      WHERE id = ?
    `, [userId]);
    this.db.execute('UPDATE auth_sessions SET revoked = 1 WHERE user_id = ?', [userId]);
    return true;
  }

  // Update authenticated customer profile (name, gmail/email, phone, address, city)
  updateCustomerProfile({ userId, displayName, email, phone, address = '', city = '' }) {
    const existing = this.db.queryOne('SELECT * FROM user_profiles WHERE id = ?', [userId]);
    if (!existing) throw new Error('Account profile not found');

    const cleanName = String(displayName !== undefined ? displayName : existing.display_name || '').trim();
    if (cleanName.length < 2) throw new Error('Full name (minimum 2 characters) is required');

    const cleanEmail = String(email !== undefined ? email : existing.email || '').trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      throw new Error('Valid email / Gmail address is required');
    }

    const emailConflict = this.db.queryOne(
      'SELECT id FROM user_profiles WHERE LOWER(TRIM(email)) = LOWER(?) AND id != ? LIMIT 1',
      [cleanEmail, userId]
    );
    if (emailConflict) {
      throw new Error('That email address is already registered to another TripMozy account');
    }

    const cleanPhone = String(phone !== undefined ? phone : existing.phone || '').trim();
    if (cleanPhone && cleanPhone.replace(/\D/g, '').length < 10) {
      throw new Error('Valid 10-digit mobile contact number is required');
    }

    const cleanAddress = String(address !== undefined ? address : existing.address || '').trim().slice(0, 300);
    const cleanCity = String(city !== undefined ? city : existing.city || '').trim().slice(0, 100);

    this.db.execute(`
      UPDATE user_profiles
      SET display_name = ?,
          email = ?,
          phone = ?,
          address = ?,
          city = ?,
          updated_at = datetime('now')
      WHERE id = ?
    `, [cleanName, cleanEmail, cleanPhone || existing.phone, cleanAddress, cleanCity, userId]);

    const updated = this.db.queryOne('SELECT * FROM user_profiles WHERE id = ?', [userId]);

    const sessionToken = this.generateSignedToken({
      userId: updated.id,
      role: updated.role || 'customer',
      email: updated.email,
      phone: updated.phone,
      displayName: updated.display_name,
      tokenVersion: Number(updated.token_version || 0)
    });
    const tokenHash = crypto.createHash('sha256').update(sessionToken).digest('hex');
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    try {
      this.db.execute(`
        INSERT INTO auth_sessions (id, user_id, role, token_hash, expires_at, revoked)
        VALUES (?, ?, ?, ?, ?, 0)
      `, [this.db.uuid(), updated.id, updated.role || 'customer', tokenHash, expiresAt]);
    } catch (_) {}

    this.db.logAudit({
      actorId: userId,
      actorRole: updated.role || 'customer',
      action: 'customer.profile_updated',
      entityType: 'user_profile',
      entityId: userId,
      afterState: { email: cleanEmail, phone: cleanPhone, city: cleanCity }
    });

    return {
      success: true,
      sessionToken,
      token: sessionToken,
      user: {
        id: updated.id,
        displayName: updated.display_name,
        email: updated.email,
        phone: updated.phone || '',
        address: updated.address || '',
        city: updated.city || ''
      }
    };
  }

  // Update authenticated customer password cleanly while preserving active session
  updateCustomerPassword({ userId, currentPassword = '', newPassword }) {
    const user = this.db.queryOne('SELECT * FROM user_profiles WHERE id = ?', [userId]);
    if (!user) throw new Error('Account not found');

    const cleanNew = String(newPassword || '');
    if (cleanNew.length < 6) {
      throw new Error('New password must be at least 6 characters');
    }

    if (user.password_hash) {
      const check = verifyPasswordHash(String(currentPassword || ''), user.password_hash);
      if (!check.valid) {
        throw new Error('Current password is incorrect');
      }
    }

    const newHash = hashPasswordScrypt(cleanNew);
    const nextVersion = Number(user.token_version || 0) + 1;

    this.db.execute(`
      UPDATE user_profiles
      SET password_hash = ?,
          token_version = ?,
          password_changed_at = datetime('now'),
          updated_at = datetime('now')
      WHERE id = ?
    `, [newHash, nextVersion, userId]);

    const sessionToken = this.generateSignedToken({
      userId: user.id,
      role: user.role || 'customer',
      email: user.email,
      phone: user.phone,
      displayName: user.display_name,
      tokenVersion: nextVersion
    });
    const tokenHash = crypto.createHash('sha256').update(sessionToken).digest('hex');
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    try {
      this.db.execute(`
        INSERT INTO auth_sessions (id, user_id, role, token_hash, expires_at, revoked)
        VALUES (?, ?, ?, ?, ?, 0)
      `, [this.db.uuid(), user.id, user.role || 'customer', tokenHash, expiresAt]);
    } catch (_) {}

    this.db.logAudit({
      actorId: userId,
      actorRole: user.role || 'customer',
      action: 'customer.password_updated',
      entityType: 'user_profile',
      entityId: userId
    });

    return { success: true, sessionToken, token: sessionToken, message: 'Password updated successfully' };
  }

  // Update vendor profile (phone or email)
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

    const phoneDigits = String(user.phone || '').replace(/\D/g, '');
    const last10 = phoneDigits.length >= 10 ? phoneDigits.slice(-10) : '';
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
    const requests = this.db.query(`
      SELECT req.*, 
             (SELECT COUNT(*) FROM hotel_offers o WHERE o.request_id = req.id AND o.status = 'valid') as valid_offers_count,
             (SELECT b.id FROM bookings b WHERE b.request_id = req.id LIMIT 1) as booking_id,
             (SELECT b.booking_reference FROM bookings b WHERE b.request_id = req.id LIMIT 1) as booking_reference
      FROM hotel_booking_requests req
      WHERE req.guest_email = ? OR req.guest_phone = ? OR req.customer_id = ?
      ORDER BY req.created_at DESC
      LIMIT 20
    `, [cleanId, cleanId, cleanId]);

    return requests;
  }

  // Register a new Tour Operator Partner or Cab Captain account
  registerNewVendor({ cleanId, isEmail, cleanDigits, name = null, fullName = null, phone = null, email = null, businessName = null, accountScope = 'all', vehicleType = null, vehicleNumber = null, city = null, passwordHash = null }) {
    const isCaptainScope = accountScope === 'cab_only';
    return this.db.transaction((tx) => {
      const inputName = (name || fullName || '').trim();
      const userEmail = email || (isEmail ? cleanId : `partner_${cleanDigits || Date.now()}@tripmozy.local`);
      const userPhone = phone || (!isEmail ? cleanId : '+91 98765 43210');
      const rawName = inputName || (isEmail ? cleanId.split('@')[0] : (cleanDigits && cleanDigits.length >= 4 ? `Partner_${cleanDigits.slice(-4)}` : 'Partner'));
      const displayName = rawName.charAt(0).toUpperCase() + rawName.slice(1);

      // 1. Check if user profile already exists
      let user = tx.queryOne(`
        SELECT * FROM user_profiles
        WHERE email = ? OR phone = ? OR (length(?) >= 10 AND phone LIKE ?)
      `, [userEmail, userPhone, cleanDigits, `%${cleanDigits}%`]);

      if (!user) {
        const userId = tx.uuid();
        tx.execute(`
          INSERT INTO user_profiles (id, email, phone, role, display_name, password_hash, status, is_email_verified, is_phone_verified)
          VALUES (?, ?, ?, 'vendor', ?, ?, 'active', ?, ?)
        `, [
          userId,
          userEmail,
          userPhone,
          displayName,
          passwordHash || null,
          userEmail.includes('@') && !userEmail.includes('@tripmozy.local') ? 1 : 0,
          userPhone && !userPhone.includes('98765 43210') ? 1 : 0
        ]);
        user = tx.queryOne('SELECT * FROM user_profiles WHERE id = ?', [userId]);
      } else {
        if (passwordHash && !user.password_hash) {
          tx.execute('UPDATE user_profiles SET password_hash = ? WHERE id = ?', [passwordHash, user.id]);
          user.password_hash = passwordHash;
        }
        if (user.role !== 'vendor') {
          tx.execute("UPDATE user_profiles SET role = 'vendor' WHERE id = ?", [user.id]);
          user.role = 'vendor';
        }
        if (phone && (!user.phone || user.phone === '' || user.phone === '+91 98765 43210')) {
          tx.execute("UPDATE user_profiles SET phone = ? WHERE id = ?", [phone, user.id]);
          user.phone = phone;
        }
        if (email && (!user.email || user.email.includes('@tripmozy.local'))) {
          tx.execute("UPDATE user_profiles SET email = ? WHERE id = ?", [email, user.id]);
          user.email = email;
        }
        if (inputName && (!user.display_name || user.display_name === 'Partner' || user.display_name === 'Traveler')) {
          tx.execute("UPDATE user_profiles SET display_name = ? WHERE id = ?", [displayName, user.id]);
          user.display_name = displayName;
        }
      }

      // 2. Check if vendor account already exists for this user
      let vendor = tx.queryOne('SELECT * FROM vendor_accounts WHERE user_id = ?', [user.id]);
      if (!vendor) {
        const vendorId = tx.uuid();
        const bName = (businessName && businessName.trim()) || (isCaptainScope ? `${displayName} (Cab Captain)` : `${displayName} Tours & Travels`);
        const contactEmail = (userEmail || 'tripmozy@gmail.com').trim();
        // NEVER NULL: guarantees SQLite NOT NULL constraint is always satisfied
        const contactPhone = (phone || (!isEmail ? cleanId : '') || (user && user.phone) || '+91 98765 43210').trim();
        const vehType = (vehicleType && String(vehicleType).trim()) || 'AC Sedan';
        const vehNo = (vehicleNumber && String(vehicleNumber).trim().toUpperCase()) || '';
        const opCity = (city && String(city).trim()) || 'India';

        tx.execute(`
          INSERT INTO vendor_accounts (
            id, user_id, business_name, contact_person, contact_phone, contact_email,
            verification_status, commission_rate_basis_points, account_scope, vehicle_type, vehicle_number, city, is_driver_online, status
          ) VALUES (?, ?, ?, ?, ?, ?, 'verified', ?, ?, ?, ?, ?, 1, 'active')
        `, [
          vendorId,
          user.id,
          bName,
          displayName,
          contactPhone,
          contactEmail,
          isCaptainScope ? 0 : 1500,
          isCaptainScope ? 'cab_only' : 'all',
          vehType,
          vehNo,
          opCity
        ]);

        // 3. Create initial nationwide tour fleet profile ONLY for Tour Operators (not cab_only Captains)
        if (!isCaptainScope) {
          const propId = tx.uuid();
          const slugPrefix = (cleanDigits && cleanDigits.length >= 4) ? cleanDigits : (cleanId.split('@')[0].replace(/[^a-zA-Z0-9]/g, '') || 'tour');
          const propSlug = `partner-${slugPrefix.toLowerCase()}-${Date.now()}`;

          tx.execute(`
            INSERT INTO properties (
              id, vendor_id, name, slug, property_type, star_rating,
              description, address_line, city, state, pincode, country,
              latitude, longitude, timezone, check_in_time, check_out_time,
              status, inventory_mode
            ) VALUES (?, ?, ?, ?, 'hotel', 4.8, ?, ?, 'All Destinations', 'India', '110001', 'India', 28.6139, 77.2090, 'Asia/Kolkata', '12:00', '11:00', 'active', 'vendor_confirmed')
          `, [
            propId,
            vendorId,
            `${bName} - Tour Fleet & Operations`,
            propSlug,
            `Verified TripMozy Tour Operator Partner (${bName}) providing premium guided tours, vehicle rentals, and customized holiday packages across India.`,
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

          // Add facilities & backfill active tour requests for new partner
          const defaultFacs = ['wifi', 'parking', 'breakfast', 'mountain_view', 'ac', 'sightseeing', 'cab_transfer', 'hot_water'];
          for (const f of defaultFacs) {
            tx.execute('INSERT OR IGNORE INTO property_facilities (id, property_id, facility_code) VALUES (?, ?, ?)', [tx.uuid(), propId, f]);
          }

          const activeRequests = tx.query("SELECT id, expires_at FROM hotel_booking_requests WHERE status IN ('awaiting_responses', 'matching', 'dispatching') ORDER BY created_at DESC LIMIT 10");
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
        }

        vendor = tx.queryOne('SELECT * FROM vendor_accounts WHERE id = ?', [vendorId]);
      }

      return tx.queryOne(`
        SELECT v.*, u.email as u_email, u.phone as u_phone, u.display_name
        FROM vendor_accounts v
        JOIN user_profiles u ON v.user_id = u.id
        WHERE v.id = ?
      `, [vendor.id]);
    });
  }

  /**
   * Read per-account onboarding demo eligibility from database (authenticated user ID only).
   * @param {string} userId
   */
  getCustomerDemoStatus(userId) {
    if (!userId) return { eligible: false, demoConsumed: true, demoConsumedAt: null };
    const row = this.db.queryOne(
      'SELECT id, role, demo_consumed, demo_consumed_at FROM user_profiles WHERE id = ?',
      [userId]
    );
    if (!row || row.role !== 'customer') {
      return { eligible: false, demoConsumed: true, demoConsumedAt: null };
    }
    const consumed = Number(row.demo_consumed || 0) === 1;
    return {
      eligible: !consumed,
      demoConsumed: consumed,
      demoConsumedAt: row.demo_consumed_at || null
    };
  }

  /**
   * Atomically mark a customer's one-time demo as consumed inside a DB transaction.
   * Concurrent calls serialize cleanly: at most one call receives consumedNow: true.
   * @param {string} userId
   */
  consumeCustomerDemo(userId) {
    if (!userId) {
      throw new Error('Authenticated customer account required.');
    }
    return this.db.transaction((tx) => {
      const existing = tx.queryOne(
        'SELECT id, role, demo_consumed, demo_consumed_at FROM user_profiles WHERE id = ?',
        [userId]
      );
      if (!existing || existing.role !== 'customer') {
        throw new Error('Customer account required to consume onboarding demo.');
      }
      if (Number(existing.demo_consumed || 0) === 1) {
        return {
          success: true,
          consumedNow: false,
          alreadyConsumed: true,
          eligible: false,
          demoConsumed: true,
          demoConsumedAt: existing.demo_consumed_at || null
        };
      }
      const res = tx.execute(`
        UPDATE user_profiles
        SET demo_consumed = 1,
            demo_consumed_at = COALESCE(demo_consumed_at, datetime('now'))
        WHERE id = ? AND role = 'customer' AND demo_consumed = 0
      `, [userId]);

      const updated = tx.queryOne(
        'SELECT demo_consumed, demo_consumed_at FROM user_profiles WHERE id = ?',
        [userId]
      );
      return {
        success: true,
        consumedNow: res.changes === 1,
        alreadyConsumed: res.changes !== 1,
        eligible: false,
        demoConsumed: Number(updated?.demo_consumed || 1) === 1,
        demoConsumedAt: updated?.demo_consumed_at || null
      };
    });
  }
}

module.exports = { AuthService };
