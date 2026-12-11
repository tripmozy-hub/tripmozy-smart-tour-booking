process.env.DISABLE_REMOTE_SYNC = 'true';
process.env.DISABLE_LIVE_NOTIFICATIONS = 'true';
process.env.NODE_ENV = 'test';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert');
const { spawn } = require('node:child_process');

const repoRoot = path.resolve(__dirname, '..');
const tmpDb = path.join(os.tmpdir(), `tripmozy-auth-rbac-${Date.now()}.db`);
fs.copyFileSync(path.join(repoRoot, 'tripmozy.db'), tmpDb);
process.env.DATABASE_FILE = tmpDb;

const app = require('../server');
const { AuthService } = require('../src/auth/auth-service');

function findChromePath() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p)) || null;
}

async function runTests() {
  const srv = http.createServer(app);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const { port } = srv.address();
  const base = `http://127.0.0.1:${port}`;
  const ts = Date.now();

  try {
    // 1. Website Customer registration + email/phone login + profile update + logout revocation
    const custEmail = `cust.${ts}@tripmozy-test.com`;
    const custPhone = `9811${String(ts).slice(-6)}`;
    const custReg = await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        role: 'customer',
        fullName: 'Aarav Sharma',
        email: custEmail,
        phone: `+91 ${custPhone}`,
        password: 'CustomerPass@123'
      })
    });
    assert.strictEqual(custReg.status, 201);
    const custRegJson = await custReg.json();
    assert.strictEqual(custRegJson.role, 'customer');
    assert.ok(custRegJson.sessionToken);

    const custCookies = (custReg.headers.getSetCookie ? custReg.headers.getSetCookie() : []).join('; ');
    assert.ok(custCookies.includes('HttpOnly'), 'Session cookie must set HttpOnly');
    assert.ok(custCookies.includes('SameSite=Lax'), 'Session cookie must set SameSite=Lax');

    // Login using Indian mobile formats
    for (const phoneVariant of [custPhone, `+91${custPhone}`, `91 ${custPhone}`]) {
      const pLogin = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: phoneVariant, password: 'CustomerPass@123' })
      });
      assert.strictEqual(pLogin.status, 200, `Phone login failed for format ${phoneVariant}`);
      const pj = await pLogin.json();
      assert.strictEqual(pj.role, 'customer');
    }

    // 2. Cab Captain website registration -> PWA login via Email AND Mobile -> Cab Captain Dashboard + RBAC isolation
    const capEmail = `captain.${ts}@tripmozy-test.com`;
    const capPhone = `9822${String(ts).slice(-6)}`;
    const capReg = await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        role: 'cab_captain',
        fullName: 'Vikram Singh',
        email: capEmail,
        phone: capPhone,
        password: 'CaptainPass@123',
        city: 'Jaipur',
        vehicleType: 'suv',
        vehicleModel: 'Innova Crysta',
        vehicleNumber: 'RJ14TA1234',
        licenseNumber: 'RJ142019001122'
      })
    });
    assert.strictEqual(capReg.status, 201);
    const capRegJson = await capReg.json();
    assert.strictEqual(capRegJson.role, 'cab_captain');
    assert.strictEqual(capRegJson.redirectUrl, '/captain/dashboard');
    assert.ok(capRegJson.captain && capRegJson.captain.id);

    // Log into PWA using Email & Password
    const capEmailLogin = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: capEmail, password: 'CaptainPass@123' })
    });
    assert.strictEqual(capEmailLogin.status, 200);
    const capEmailJson = await capEmailLogin.json();
    assert.strictEqual(capEmailJson.role, 'cab_captain');
    assert.strictEqual(capEmailJson.redirectUrl, '/captain/dashboard');

    // Log into PWA using Mobile Number & Password
    const capPhoneLogin = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: `+91 ${capPhone}`, password: 'CaptainPass@123' })
    });
    assert.strictEqual(capPhoneLogin.status, 200);
    const capPhoneJson = await capPhoneLogin.json();
    assert.strictEqual(capPhoneJson.role, 'cab_captain');
    assert.strictEqual(capPhoneJson.redirectUrl, '/captain/dashboard');
    const capToken = capPhoneJson.sessionToken;

    // Captain dashboard API succeeds with captain token
    const capDashRes = await fetch(`${base}/api/captain/dashboard`, {
      headers: { Authorization: `Bearer ${capToken}` }
    });
    assert.strictEqual(capDashRes.status, 200);
    const capDash = await capDashRes.json();
    assert.strictEqual(capDash.captain.email, capEmail);

    // 3. Tour Operator website registration -> PWA login via Email AND Mobile -> Partner Dashboard
    const venEmail = `operator.${ts}@tripmozy-test.com`;
    const venPhone = `9833${String(ts).slice(-6)}`;
    const venReg = await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        role: 'vendor',
        fullName: 'Meera Rajput',
        businessName: 'Mewar Heritage Tours',
        email: venEmail,
        phone: venPhone,
        password: 'VendorPass@123',
        city: 'Udaipur'
      })
    });
    assert.strictEqual(venReg.status, 201);
    const venRegJson = await venReg.json();
    assert.strictEqual(venRegJson.role, 'vendor');
    assert.ok(venRegJson.redirectUrl && venRegJson.redirectUrl.startsWith('/partner/dashboard'), `Unexpected vendor redirectUrl: ${venRegJson.redirectUrl}`);

    const venEmailLogin = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: venEmail, password: 'VendorPass@123' })
    });
    assert.strictEqual(venEmailLogin.status, 200);
    assert.strictEqual((await venEmailLogin.json()).role, 'vendor');

    const venPhoneLogin = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: `91${venPhone}`, password: 'VendorPass@123' })
    });
    assert.strictEqual(venPhoneLogin.status, 200);
    const venPhoneJson = await venPhoneLogin.json();
    assert.strictEqual(venPhoneJson.role, 'vendor');
    assert.ok(venPhoneJson.redirectUrl && venPhoneJson.redirectUrl.startsWith('/partner/dashboard'), `Unexpected vendor redirectUrl: ${venPhoneJson.redirectUrl}`);
    const venToken = venPhoneJson.sessionToken;

    // 4. Duplicate registration check
    const dupRes = await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        role: 'cab_captain',
        fullName: 'Duplicate Attempt',
        email: capEmail,
        phone: capPhone,
        password: 'CaptainPass@123'
      })
    });
    assert.strictEqual(dupRes.status, 400);

    // 5. Invalid password & non-enumeration check
    const badPass = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: capEmail, password: 'WrongPassword123' })
    });
    assert.strictEqual(badPass.status, 401);
    const unknownUser = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: `unknown.${ts}@example.com`, password: 'WrongPassword123' })
    });
    assert.strictEqual(unknownUser.status, 401);
    assert.strictEqual((await badPass.json()).error, (await unknownUser.json()).error, 'Login errors must not leak account existence');

    // 6. Strict Role-Based Access Control & Bypass Prevention
    assert.strictEqual((await fetch(`${base}/api/vendor/requests`)).status, 401, 'Unauthenticated vendor requests must return 401');
    assert.strictEqual((await fetch(`${base}/api/captain/dashboard`)).status, 401, 'Unauthenticated captain dashboard must return 401');
    assert.strictEqual((await fetch(`${base}/api/customer/dashboard`)).status, 401, 'Unauthenticated customer dashboard must return 401');
    assert.strictEqual((await fetch(`${base}/api/admin/users`)).status, 401, 'Unauthenticated admin users must return 401');

    // Cross-role rejections
    assert.strictEqual((await fetch(`${base}/api/vendor/requests`, { headers: { Authorization: `Bearer ${capToken}` } })).status, 403);
    assert.strictEqual((await fetch(`${base}/api/captain/dashboard`, { headers: { Authorization: `Bearer ${venToken}` } })).status, 403);
    assert.strictEqual((await fetch(`${base}/api/captain/dashboard`, { headers: { Authorization: `Bearer ${custRegJson.sessionToken}` } })).status, 403);
    assert.strictEqual((await fetch(`${base}/api/vendor/requests`, { headers: { Authorization: `Bearer ${custRegJson.sessionToken}` } })).status, 403);
    assert.strictEqual((await fetch(`${base}/api/admin/captains`, { headers: { Authorization: `Bearer ${venToken}` } })).status, 403);
    assert.strictEqual((await fetch(`${base}/api/admin/captains`, { headers: { Authorization: `Bearer ${capToken}` } })).status, 403);

    // Forged X-Admin-Role header or ?admin=1 must be rejected on /api/requests/:id
    const anyReq = app.db.queryOne('SELECT id FROM hotel_booking_requests LIMIT 1');
    if (anyReq) {
      const forgeRes = await fetch(`${base}/api/requests/${anyReq.id}?admin=1`, {
        headers: { 'X-Admin-Role': 'admin' }
      });
      assert.strictEqual(forgeRes.status, 403, 'Forged X-Admin-Role header must be rejected');
    }

    // 7. Account statuses: pending_verification, suspended, disabled, rejected
    const authSvc = new AuthService(app.db);
    const pendingRes = authSvc.registerAccount({
      role: 'customer',
      fullName: 'Pending User',
      email: `pending.${ts}@tripmozy-test.com`,
      phone: `9844${String(ts).slice(-6)}`,
      password: 'PendingPass@123',
      requireVerification: true
    });
    assert.strictEqual(pendingRes.requiresVerification, true);
    assert.throws(() => authSvc.passwordLogin({ identifier: `pending.${ts}@tripmozy-test.com`, password: 'PendingPass@123' }), /verify/i);

    app.db.execute("UPDATE user_profiles SET status = 'suspended' WHERE id = ?", [custRegJson.user.id]);
    assert.throws(() => authSvc.passwordLogin({ identifier: custEmail, password: 'CustomerPass@123' }), /suspended/i);
    assert.strictEqual(authSvc.validateSession(custRegJson.sessionToken).authenticated, false, 'Suspended user active token must fail validation');

    app.db.execute("UPDATE user_profiles SET status = 'active' WHERE id = ?", [custRegJson.user.id]);

    // 8. Logout invalidates token server-side
    const logoutRes = await fetch(`${base}/api/auth/logout?portal=cab_captain`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${capToken}` }
    });
    assert.strictEqual(logoutRes.status, 200);
    assert.strictEqual((await fetch(`${base}/api/captain/dashboard`, { headers: { Authorization: `Bearer ${capToken}` } })).status, 401);

    // 9. Password reset invalidates previously issued tokens via session_version increment
    const preResetLogin = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: venEmail, password: 'VendorPass@123' })
    });
    const oldVenToken = (await preResetLogin.json()).sessionToken;
    const forgotRes = authSvc.requestPasswordReset({ email: venEmail });
    authSvc.resetPassword({ email: venEmail, otp: forgotRes.otpCode, newPassword: 'VendorNewPass@456' });
    assert.strictEqual(authSvc.validateSession(oldVenToken).authenticated, false, 'Password reset must revoke prior session tokens');
    const postResetLogin = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: venEmail, password: 'VendorNewPass@456' })
    });
    assert.strictEqual(postResetLogin.status, 200);

    // 10. Real Chrome PWA & Website End-to-End Check (Cab Captain & Tour Operator signup -> login -> dashboard)
    const chromeBin = findChromePath();
    if (chromeBin) {
      const userDataDir = path.join(os.tmpdir(), `tm-chrome-auth-${ts}`);
      fs.mkdirSync(userDataDir, { recursive: true });
      const cdpPort = 19241;
      const chrome = spawn(chromeBin, [
        `--remote-debugging-port=${cdpPort}`,
        `--user-data-dir=${userDataDir}`,
        '--headless=new',
        '--disable-gpu',
        '--window-size=1280,840',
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
        assert.ok(targets && targets[0], 'Expected Chrome target');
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
        // Test Cab Captain mobile login via browser UI and dashboard redirect + refresh persistence
        await send('Page.navigate', { url: `${base}/login` });
        for (let i = 0; i < 30; i++) {
          const rdy = await evalJs('document.readyState === "complete" && typeof handleSendOtp === "function" && !!document.getElementById("signinEmail")');
          if (rdy) break;
          await new Promise(r => setTimeout(r, 150));
        }
        await evalJs(`(() => {
          document.getElementById('signinEmail').value = ${JSON.stringify(capPhone)};
          document.getElementById('signinPassword').value = 'CaptainPass@123';
          document.getElementById('sendBtn').click();
          return true;
        })()`);

        let reachedCaptain = false;
        for (let i = 0; i < 40; i++) {
          await new Promise(r => setTimeout(r, 200));
          const loc = await evalJs('window.location.pathname');
          if (loc && loc.includes('/captain/dashboard')) {
            reachedCaptain = true;
            break;
          }
        }
        assert.strictEqual(reachedCaptain, true, 'Browser mobile login for Cab Captain must redirect to /captain/dashboard');

        let capUiName = '';
        for (let i = 0; i < 30; i++) {
          await new Promise(r => setTimeout(r, 200));
          capUiName = await evalJs('document.getElementById("captainHeaderName")?.textContent || ""');
          if (capUiName && capUiName !== 'Loading...') break;
        }
        assert.ok(capUiName.includes('Vikram Singh'), `Expected Captain name on dashboard, got: ${capUiName}`);

        // Refresh & verify HttpOnly cookie preserves session
        await send('Page.reload');
        let reloadedName = '';
        for (let i = 0; i < 30; i++) {
          await new Promise(r => setTimeout(r, 200));
          reloadedName = await evalJs('document.getElementById("captainHeaderName")?.textContent || ""');
          if (reloadedName && reloadedName !== 'Loading...') break;
        }
        assert.ok((await evalJs('window.location.pathname')).includes('/captain/dashboard'), 'Refresh must preserve Captain session');
        assert.ok(reloadedName.includes('Vikram Singh'), 'Refresh must reload Captain dashboard data');

        // Sign out via Captain UI -> blocks dashboard access on revisit
        await evalJs('logoutCaptain(); true;');
        let backToLogin = false;
        for (let i = 0; i < 25; i++) {
          await new Promise(r => setTimeout(r, 200));
          if ((await evalJs('window.location.pathname')).includes('/login')) {
            backToLogin = true;
            break;
          }
        }
        assert.strictEqual(backToLogin, true, 'Captain logout from website must redirect to /login');

        // 11. PWA-Only Separation Check (/pwa start_url, dedicated PWA view, Tour Operator PWA mobile login -> /partner/dashboard?pwa=1 -> logout -> /pwa)
        const manifestCheck = await (await fetch(`${base}/manifest.webmanifest`)).json();
        assert.strictEqual(manifestCheck.start_url, '/pwa', 'PWA manifest start_url must launch /pwa');

        await send('Page.navigate', { url: `${base}/pwa` });
        for (let i = 0; i < 30; i++) {
          const pwaReady = await evalJs('document.readyState === "complete" && !!document.getElementById("pwaAuthView") && document.getElementById("pwaAuthView").style.display !== "none"');
          if (pwaReady) break;
          await new Promise(r => setTimeout(r, 150));
        }
        const pwaIsolation = await evalJs('({ isPwaBody: document.body.classList.contains("tm-pwa-app-mode"), hasMarketingHero: !!document.getElementById("circuitsGrid"), hasFooter: !!document.querySelector(".site-footer") })');
        assert.strictEqual(pwaIsolation.isPwaBody, true, '/pwa must enable tm-pwa-app-mode');
        assert.strictEqual(pwaIsolation.hasMarketingHero, false, '/pwa must not render website marketing circuits');
        assert.strictEqual(pwaIsolation.hasFooter, false, '/pwa must not render website footer');

        await evalJs(`(() => {
          document.getElementById('pwaIdentifier').value = ${JSON.stringify(venPhone)};
          document.getElementById('pwaPassword').value = 'VendorNewPass@456';
          document.getElementById('pwaSubmitBtn').click();
          return true;
        })()`);

        let pwaVendorDash = false;
        for (let i = 0; i < 35; i++) {
          await new Promise(r => setTimeout(r, 200));
          const loc = await evalJs('window.location.pathname + window.location.search');
          if (loc.includes('/partner/dashboard') && loc.includes('pwa=1')) {
            pwaVendorDash = true;
            break;
          }
        }
        assert.strictEqual(pwaVendorDash, true, 'PWA login for Tour Operator must open /partner/dashboard?pwa=1');

        let pwaVenName = '';
        for (let i = 0; i < 30; i++) {
          await new Promise(r => setTimeout(r, 200));
          pwaVenName = await evalJs('document.getElementById("headerVendorName")?.textContent || ""');
          if (pwaVenName && pwaVenName !== 'Loading...') break;
        }
        assert.ok(pwaVenName.includes('Mewar Heritage Tours'), `Expected Tour Operator header inside PWA, got: ${pwaVenName}`);

        await evalJs('logout(); true;');
        let backToPwa = false;
        for (let i = 0; i < 25; i++) {
          await new Promise(r => setTimeout(r, 200));
          if ((await evalJs('window.location.pathname')) === '/pwa') {
            backToPwa = true;
            break;
          }
        }
        assert.strictEqual(backToPwa, true, 'PWA Tour Operator logout must return to /pwa');

        // 12. Customer logs in via /pwa -> sees dedicated PWA Customer Home (not website marketing homepage)
        for (let i = 0; i < 30; i++) {
          const rdy = await evalJs('document.readyState === "complete" && !!document.getElementById("pwaAuthView") && document.getElementById("pwaAuthView").style.display !== "none"');
          if (rdy) break;
          await new Promise(r => setTimeout(r, 150));
        }
        await evalJs(`(() => {
          document.getElementById('pwaIdentifier').value = ${JSON.stringify(custPhone)};
          document.getElementById('pwaPassword').value = 'CustomerPass@123';
          document.getElementById('pwaSubmitBtn').click();
          return true;
        })()`);
        let custPwaHome = false;
        for (let i = 0; i < 30; i++) {
          await new Promise(r => setTimeout(r, 150));
          const ch = await evalJs('document.getElementById("pwaCustomerHome")?.style.display === "block"');
          if (ch) { custPwaHome = true; break; }
        }
        assert.strictEqual(custPwaHome, true, 'PWA Customer login must show dedicated Customer App Home inside /pwa');
        await evalJs('pwaSignOut(); true;');
        await new Promise(r => setTimeout(r, 400));
      } finally {
        try { ws && ws.close(); } catch (_) {}
        try { chrome && chrome.kill('SIGKILL'); } catch (_) {}
        try { chrome && chrome.unref && chrome.unref(); } catch (_) {}
        await new Promise(r => setTimeout(r, 150));
        try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (_) {}
      }
    }

    console.log('ALL_AUTH_PWA_RBAC_TESTS_PASSED');
  } finally {
    try { srv.close(); } catch (_) {}
    if (typeof srv.closeAllConnections === 'function') srv.closeAllConnections();
    await new Promise((r) => setTimeout(r, 100));
    try { app.db.close(); } catch (_) {}
    try { fs.unlinkSync(tmpDb); } catch (_) {}
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
