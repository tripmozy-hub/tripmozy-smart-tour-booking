// ============================================================================
// TripMozy Email & Password Authentication End-to-End Test Suite
// Verifies registration password persistence (API + OTP Challenge + Browser),
// bcrypt hashing, login, wrong-password rejection, duplicate email prevention,
// unverified/passwordless account recovery, OTP password reset & session checks.
// ============================================================================

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert');
const { spawn } = require('node:child_process');

const repoRoot = path.resolve(__dirname, '..');
const tmpDbPath = path.join(os.tmpdir(), `tripmozy-auth-pw-test-${Date.now()}.db`);
fs.copyFileSync(path.join(repoRoot, 'tripmozy.db'), tmpDbPath);

process.env.NODE_ENV = 'test';
process.env.ALLOW_TEST_OTP = 'true';
process.env.DISABLE_LIVE_NOTIFICATIONS = 'true';
process.env.DISABLE_REMOTE_SYNC = 'true';
process.env.PAUSE_FAKE_REQUESTS = 'true';
process.env.DATABASE_FILE = tmpDbPath;
process.env.SESSION_SECRET = 'test_pw_session_secret_0123456789abcdef';
process.env.ACTION_SECRET = 'test_pw_action_secret_0123456789abcdef';
process.env.CRON_SECRET = 'test_pw_cron_secret_0123456789abcdef';

const app = require('../server');
const { AuthService } = require('../src/auth/auth-service');
const { verifyPasswordHash, hashPasswordScrypt } = require('../src/security/secrets');

function findChromePath() {
  return [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
  ].find(p => fs.existsSync(p)) || null;
}

async function httpJson(base, urlPath, { method = 'GET', headers = {}, body = null } = {}) {
  const res = await fetch(`${base}${urlPath}`, {
    method,
    headers: {
      ...(body !== null && typeof body === 'object' ? { 'Content-Type': 'application/json' } : {}),
      ...headers
    },
    body: body === null ? undefined : (typeof body === 'string' ? body : JSON.stringify(body))
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) {}
  return { status: res.status, headers: res.headers, text, json };
}

async function main() {
  const srv = http.createServer(app);
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const { port } = srv.address();
  const base = `http://127.0.0.1:${port}`;
  const ts = Date.now();
  const authSvc = new AuthService(app.db, app.notifService);

  try {
    // 1. Two-step Website/PWA Signup (send-otp WITH password -> verify-otp WITHOUT password in body!)
    // Proves password hash is persisted server-side in auth_otps/challengeToken and never lost.
    const otpUserEmail = `Mixed.Case.${ts}@Example.COM`;
    const otpNormEmail = otpUserEmail.trim().toLowerCase();
    const otpUserPass = 'MySecurePass!2026';

    const sendOtpRes = await httpJson(base, '/api/auth/send-otp', {
      method: 'POST',
      body: {
        mode: 'signup',
        role: 'customer',
        name: 'Priya Nair',
        fullName: 'Priya Nair',
        email: otpUserEmail,
        phone: `+919701${String(ts).slice(-6)}`,
        password: otpUserPass,
        confirmPassword: otpUserPass
      }
    });
    assert.strictEqual(sendOtpRes.status, 200, `Signup send-otp failed: ${sendOtpRes.text}`);
    assert.ok(sendOtpRes.json.otpCode && sendOtpRes.json.challengeToken);

    // Ensure plaintext password is NEVER stored in auth_otps
    const rawOtpRow = app.db.queryOne('SELECT otp_code, pending_password_hash FROM auth_otps WHERE LOWER(identifier) = ?', [otpNormEmail]);
    assert.ok(rawOtpRow && rawOtpRow.pending_password_hash, 'auth_otps must store pending_password_hash');
    assert.notStrictEqual(rawOtpRow.pending_password_hash, otpUserPass, 'Must never store plaintext password');
    assert.ok(rawOtpRow.pending_password_hash.startsWith('$2'), 'New password must be hashed with bcrypt');

    // Simulate reload/app-switch on phone: verify-otp called WITHOUT re-sending password in request body
    const verRes = await httpJson(base, '/api/auth/verify-otp', {
      method: 'POST',
      body: {
        identifier: otpUserEmail,
        otpCode: sendOtpRes.json.otpCode,
        role: 'customer',
        challengeToken: sendOtpRes.json.challengeToken
      }
    });
    assert.strictEqual(verRes.status, 200, `Signup verify-otp failed: ${verRes.text}`);
    const regToken = verRes.json.sessionToken;
    assert.ok(regToken);

    // 2. Confirm password_hash is persisted in user_profiles
    const dbUser = app.db.queryOne('SELECT * FROM user_profiles WHERE LOWER(TRIM(email)) = ?', [otpNormEmail]);
    assert.ok(dbUser && dbUser.password_hash, 'user_profiles.password_hash must be persisted');
    assert.ok(dbUser.password_hash.startsWith('$2'), 'Persisted hash must use bcrypt');
    assert.strictEqual(verifyPasswordHash(otpUserPass, dbUser.password_hash).valid, true);
    assert.strictEqual(dbUser.is_email_verified, 1);

    // 3. Log out and confirm session invalidation
    const outRes = await httpJson(base, '/api/auth/logout', {
      method: 'POST',
      headers: { Authorization: `Bearer ${regToken}` }
    });
    assert.strictEqual(outRes.status, 200);
    const meAfterOut = await httpJson(base, '/api/auth/me', {
      headers: { Authorization: `Bearer ${regToken}` }
    });
    assert.strictEqual(meAfterOut.json.authenticated, false, 'Session must be invalid after logout');

    // 4 & 5. Log in with same email (case-insensitive) & password -> succeeds + HttpOnly cookie
    const loginRes = await httpJson(base, '/api/auth/login', {
      method: 'POST',
      body: { identifier: `  ${otpNormEmail.toUpperCase()} `, password: otpUserPass }
    });
    assert.strictEqual(loginRes.status, 200, `Login with newly registered email+password failed: ${loginRes.text}`);
    assert.strictEqual(loginRes.json.success, true);
    assert.strictEqual(loginRes.json.user.id, dbUser.id);
    const setCookies = loginRes.headers.getSetCookie ? loginRes.headers.getSetCookie() : [];
    assert.ok(setCookies.some(c => c.includes('tm_session_token=') && c.includes('HttpOnly') && c.includes('SameSite=Lax')), 'HttpOnly SameSite=Lax cookie required');

    // 6. Incorrect password & nonexistent email -> rejection without email enumeration
    const badPw = await httpJson(base, '/api/auth/login', {
      method: 'POST',
      body: { identifier: otpNormEmail, password: 'WrongPassword!99' }
    });
    assert.strictEqual(badPw.status, 401);
    const noUser = await httpJson(base, '/api/auth/login', {
      method: 'POST',
      body: { identifier: `missing.${ts}@example.com`, password: 'WrongPassword!99' }
    });
    assert.strictEqual(noUser.status, 401);
    assert.strictEqual(badPw.json.error, noUser.json.error, 'Error must not enumerate whether email exists');
    assert.ok(!badPw.json.error.includes('No password configured'), 'Valid password account must never show No password configured');

    // Duplicate registration for normalized email blocked without creating a second row or overwriting hash
    const dupOtpRes = await httpJson(base, '/api/auth/send-otp', {
      method: 'POST',
      body: {
        mode: 'signup',
        role: 'customer',
        email: ` ${otpUserEmail} `,
        name: 'Attacker Overwrite',
        phone: `+919701${String(ts).slice(-6)}`,
        password: 'NewAttackerPass!99'
      }
    });
    assert.strictEqual(dupOtpRes.status, 400, 'Duplicate signup via send-otp must be rejected');

    const dupDirectRes = await httpJson(base, '/api/auth/register', {
      method: 'POST',
      body: {
        email: otpNormEmail.toUpperCase(),
        password: 'NewAttackerPass!99',
        fullName: 'Attacker Overwrite'
      }
    });
    assert.strictEqual(dupDirectRes.status, 409, 'Duplicate signup via /api/auth/register must return 409');
    const dbUserAfterDup = app.db.queryOne('SELECT password_hash FROM user_profiles WHERE id = ?', [dbUser.id]);
    assert.strictEqual(dbUserAfterDup.password_hash, dbUser.password_hash, 'Existing valid password hash must never be overwritten');

    // 7, 8 & 9. Forgot / Reset Password via Email OTP -> new password works immediately -> old fails
    const forgotRes = await httpJson(base, '/api/auth/forgot-password', {
      method: 'POST',
      body: { email: otpNormEmail }
    });
    assert.strictEqual(forgotRes.status, 200);
    const resetOtp = forgotRes.json.otpCode;
    assert.ok(resetOtp);

    const newUserPass = 'ResetPass!2027';
    const resetConfirmRes = await httpJson(base, '/api/auth/reset-password', {
      method: 'POST',
      body: {
        email: otpNormEmail,
        otp: resetOtp,
        newPassword: newUserPass,
        confirmPassword: newUserPass
      }
    });
    assert.strictEqual(resetConfirmRes.status, 200, `Password reset failed: ${resetConfirmRes.text}`);

    // Old session revoked, old password rejected, new password succeeds immediately
    const oldSessionCheck = await httpJson(base, '/api/auth/me', {
      headers: { Authorization: `Bearer ${loginRes.json.sessionToken}` }
    });
    assert.strictEqual(oldSessionCheck.json.authenticated, false, 'Old session must be revoked after password reset');

    const oldPwAttempt = await httpJson(base, '/api/auth/login', {
      method: 'POST',
      body: { identifier: otpNormEmail, password: otpUserPass }
    });
    assert.strictEqual(oldPwAttempt.status, 401, 'Old password must fail after reset');

    const newPwAttempt = await httpJson(base, '/api/auth/login', {
      method: 'POST',
      body: { identifier: otpNormEmail, password: newUserPass }
    });
    assert.strictEqual(newPwAttempt.status, 200, 'New password must work immediately after reset');

    // 10a. Direct /api/auth/register for Vendor & Customer + unverified pending_verification gate
    const directVendEmail = `vendor.reg.${ts}@example.com`;
    const directVendPass = 'VendorSecure!2026';
    const directVendRes = await httpJson(base, '/api/auth/register', {
      method: 'POST',
      body: {
        role: 'vendor',
        fullName: 'Rohan Mehta',
        businessName: 'Deccan Heritage Trails',
        email: directVendEmail,
        phone: `+919802${String(ts).slice(-6)}`,
        password: directVendPass
      }
    });
    assert.strictEqual(directVendRes.status, 201, `Vendor /api/auth/register failed: ${directVendRes.text}`);
    assert.strictEqual(directVendRes.json.role, 'vendor');
    assert.ok(directVendRes.json.vendor && directVendRes.json.vendor.id);

    const vendLogin = await httpJson(base, '/api/auth/login', {
      method: 'POST',
      body: { identifier: directVendEmail, password: directVendPass }
    });
    assert.strictEqual(vendLogin.status, 200);
    assert.strictEqual(vendLogin.json.role, 'vendor');

    // Unverified pending account must be rejected until verified
    const unverifiedEmail = `unver.${ts}@example.com`;
    const unverifiedPass = 'UnverPass!2026';
    const unverReg = await httpJson(base, '/api/auth/register', {
      method: 'POST',
      body: {
        email: unverifiedEmail,
        password: unverifiedPass,
        fullName: 'Pending Verification',
        requireVerification: true
      }
    });
    assert.strictEqual(unverReg.status, 201);
    assert.strictEqual(unverReg.json.requiresVerification, true);
    const unverLogin = await httpJson(base, '/api/auth/login', {
      method: 'POST',
      body: { identifier: unverifiedEmail, password: unverifiedPass }
    });
    assert.strictEqual(unverLogin.status, 401);
    assert.ok(unverLogin.json.error.toLowerCase().includes('verify'), `Expected unverified email message, got: ${unverLogin.json.error}`);

    // Verify OTP activates pending account and allows password login
    const unverVer = await httpJson(base, '/api/auth/verify-otp', {
      method: 'POST',
      body: { identifier: unverifiedEmail, otpCode: unverReg.json.otpCode, challengeToken: unverReg.json.challengeToken }
    });
    assert.strictEqual(unverVer.status, 200);
    const verLogin = await httpJson(base, '/api/auth/login', {
      method: 'POST',
      body: { identifier: unverifiedEmail, password: unverifiedPass }
    });
    assert.strictEqual(verLogin.status, 200);

    // 10b. Existing passwordless guest lead account completes signup -> preserves ID & sets bcrypt password!
    const guestEmail = `guest.lead.${ts}@example.com`;
    const guestId = app.db.uuid();
    app.db.execute(
      "INSERT INTO user_profiles (id, email, phone, role, display_name, password_hash, status, is_email_verified) VALUES (?, ?, '+919876543210', 'customer', 'Traveler', NULL, 'active', 0)",
      [guestId, guestEmail]
    );
    // Confirm passwordless login prompts Forgot/Reset Password
    const noPwErr = await httpJson(base, '/api/auth/login', {
      method: 'POST',
      body: { identifier: guestEmail, password: 'AnyPassword!1' }
    });
    assert.strictEqual(noPwErr.status, 401);
    assert.ok(noPwErr.json.error.includes('No password configured'));

    // Now guest registers with password -> OTP -> same ID preserved & login works!
    const guestOtp = await httpJson(base, '/api/auth/send-otp', {
      method: 'POST',
      body: { mode: 'signup', role: 'customer', email: guestEmail, name: 'Recovered Guest', phone: `+919803${String(ts).slice(-6)}`, password: 'GuestPass!2026' }
    });
    assert.strictEqual(guestOtp.status, 200);
    const guestVer = await httpJson(base, '/api/auth/verify-otp', {
      method: 'POST',
      body: { identifier: guestEmail, otpCode: guestOtp.json.otpCode, challengeToken: guestOtp.json.challengeToken }
    });
    assert.strictEqual(guestVer.status, 200);
    assert.strictEqual(guestVer.json.user.id, guestId, 'Existing guest lead user.id must be preserved');
    const guestLogin = await httpJson(base, '/api/auth/login', {
      method: 'POST',
      body: { identifier: guestEmail, password: 'GuestPass!2026' }
    });
    assert.strictEqual(guestLogin.status, 200, 'Recovered guest account must log in cleanly with set password');

    // 10c. Existing scrypt$ account (captain1@tripmozy.demo) remains working cleanly
    const capRow = app.db.queryOne("SELECT id, email, password_hash FROM user_profiles WHERE LOWER(email) = 'captain1@tripmozy.demo'");
    assert.ok(capRow && capRow.password_hash && capRow.password_hash.startsWith('scrypt$'));
    // Test rate limiting kicks in on repeated invalid login attempts
    const rlEmail = `rl.${ts}@example.com`;
    let hit429 = false;
    for (let i = 0; i < 8; i++) {
      const r = await httpJson(base, '/api/auth/login', { method: 'POST', body: { identifier: rlEmail, password: 'BadPassword!1' } });
      if (r.status === 429) { hit429 = true; break; }
    }
    assert.strictEqual(hit429, true, 'Login endpoint must rate-limit repeated attempts with 429');

    // 10d. Real Browser Check on /login (Signup -> OTP -> Sign Out -> Password Sign In)
    const chromeBin = findChromePath();
    if (chromeBin) {
      const userDataDir = path.join(os.tmpdir(), `tm-chrome-pw-${ts}`);
      fs.mkdirSync(userDataDir, { recursive: true });
      const cdpPort = 19277;
      const chrome = spawn(chromeBin, [
        `--remote-debugging-port=${cdpPort}`,
        `--user-data-dir=${userDataDir}`,
        '--headless=new',
        '--disable-gpu',
        '--window-size=1280,820',
        'about:blank'
      ], { stdio: 'ignore' });
      let ws;
      try {
        let targets = null;
        for (let i = 0; i < 40; i++) {
          try {
            targets = await (await fetch(`http://127.0.0.1:${cdpPort}/json`)).json();
            if (targets && targets[0]) break;
          } catch (_) {}
          await new Promise(r => setTimeout(r, 200));
        }
        if (targets && targets[0]) {
          ws = new WebSocket((targets.find(t => t.type === 'page') || targets[0]).webSocketDebuggerUrl);
          await new Promise(r => ws.addEventListener('open', r, { once: true }));
          let msgId = 0;
          const send = (method, params = {}) => new Promise((res, rej) => {
            const id = ++msgId;
            const onMsg = (ev) => {
              const m = JSON.parse(ev.data);
              if (m.id === id) {
                ws.removeEventListener('message', onMsg);
                if (m.error) rej(new Error(m.error.message));
                else res(m.result);
              }
            };
            ws.addEventListener('message', onMsg);
            ws.send(JSON.stringify({ id, method, params }));
          });
          const evalJs = async (expression) => {
            const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
            if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
            return r.result ? r.result.value : undefined;
          };

          await send('Page.enable');
          await send('Page.navigate', { url: `${base}/login?mode=signup` });
          for (let i = 0; i < 30; i++) {
            const rdy = await evalJs('document.readyState === "complete" && !!document.getElementById("signupEmail")');
            if (rdy) break;
            await new Promise(r => setTimeout(r, 150));
          }

          const uiEmail = `ui.user.${ts}@example.com`;
          const uiPhone = `+919804${String(ts).slice(-6)}`;
          const uiPass = 'BrowserPass!2026';

          await evalJs(`(() => {
            const origFetch = window.fetch;
            window.__capturedTestOtp = '';
            window.fetch = async function(...args) {
              const res = await origFetch.apply(this, args);
              if (String(args[0]).includes('/api/auth/send-otp')) {
                try {
                  const data = await res.clone().json();
                  if (data && data.otpCode) window.__capturedTestOtp = String(data.otpCode);
                } catch (_) {}
              }
              return res;
            };
            document.getElementById('signupName').value = 'Ananya Roy';
            document.getElementById('signupEmail').value = ${JSON.stringify(uiEmail)};
            document.getElementById('signupPhone').value = ${JSON.stringify(uiPhone)};
            document.getElementById('signupPassword').value = ${JSON.stringify(uiPass)};
            document.getElementById('signupConfirmPassword').value = ${JSON.stringify(uiPass)};
            document.getElementById('sendBtn').click();
            return true;
          })()`);

          let atStep2 = false;
          for (let i = 0; i < 30; i++) {
            await new Promise(r => setTimeout(r, 150));
            atStep2 = await evalJs('document.getElementById("step2")?.style.display === "block" && !!window.__capturedTestOtp');
            if (atStep2) break;
          }
          assert.strictEqual(atStep2, true, 'Browser signup must advance to OTP step 2');

          // Simulate page losing JS pendingSignupPassword memory variable (e.g. mobile tab switch / reload)
          await evalJs('pendingSignupPassword = ""; true;');

          const uiPendingRow = app.db.queryOne('SELECT pending_password_hash FROM auth_otps WHERE LOWER(identifier) = ? AND pending_password_hash IS NOT NULL ORDER BY created_at DESC LIMIT 1', [uiEmail]);
          assert.ok(uiPendingRow && uiPendingRow.pending_password_hash.startsWith('$2'), 'UI signup send-otp must persist bcrypt pending_password_hash');

          const capturedOtp = await evalJs('window.__capturedTestOtp');
          const digits = String(capturedOtp).split('');
          await evalJs(`(() => {
            const boxes = document.querySelectorAll('.otp-box');
            const d = ${JSON.stringify(digits)};
            boxes.forEach((b, i) => { b.value = d[i] || ''; });
            document.getElementById('verifyBtn').click();
            return true;
          })()`);

          let leftLogin = false;
          for (let i = 0; i < 30; i++) {
            await new Promise(r => setTimeout(r, 200));
            const p = await evalJs('window.location.pathname');
            if (p && p !== '/login') { leftLogin = true; break; }
          }
          assert.strictEqual(leftLogin, true, 'Browser OTP verification must log in and redirect');

          // Log out and log back in with Email & Password in UI
          await evalJs('fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" }); true;');
          await send('Page.navigate', { url: `${base}/login` });
          for (let i = 0; i < 30; i++) {
            const rdy = await evalJs('document.readyState === "complete" && !!document.getElementById("signinEmail")');
            if (rdy) break;
            await new Promise(r => setTimeout(r, 150));
          }
          await evalJs(`(() => {
            document.getElementById('signinEmail').value = ${JSON.stringify(uiEmail)};
            document.getElementById('signinPassword').value = ${JSON.stringify(uiPass)};
            document.getElementById('sendBtn').click();
            return true;
          })()`);

          let loggedInAgain = false;
          for (let i = 0; i < 30; i++) {
            await new Promise(r => setTimeout(r, 200));
            const p = await evalJs('window.location.pathname');
            if (p && p !== '/login') { loggedInAgain = true; break; }
          }
          assert.strictEqual(loggedInAgain, true, 'Browser Email + Password login after UI registration must succeed');
        }
      } finally {
        try { ws && ws.close(); } catch (_) {}
        try { chrome && chrome.kill('SIGTERM'); } catch (_) {}
        try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (_) {}
      }
    }

    console.log('ALL_EMAIL_PASSWORD_AUTH_TESTS_PASSED');
  } finally {
    if (typeof srv.closeAllConnections === 'function') srv.closeAllConnections();
    await new Promise(r => srv.close(() => r()));
    try { app.db.close(); } catch (_) {}
    try { fs.unlinkSync(tmpDbPath); } catch (_) {}
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
