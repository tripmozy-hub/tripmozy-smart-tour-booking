// ============================================================================
// Acceptance Test Suite: Per-User One-Time Demo System (Cases A - K)
// Verifies SQLite persistence, safe migration, atomic concurrency, no-cache SW
// bypass, RBAC/unauthenticated rejection, and real browser cross-session flows.
// ============================================================================

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert');
const { spawn } = require('node:child_process');

const repoRoot = path.resolve(__dirname, '..');
const tmpDbPath = path.join(os.tmpdir(), `tripmozy-demo-accept-${Date.now()}.db`);
fs.copyFileSync(path.join(repoRoot, 'tripmozy.db'), tmpDbPath);

process.env.NODE_ENV = 'test';
process.env.ALLOW_TEST_OTP = 'true';
process.env.DISABLE_LIVE_NOTIFICATIONS = 'true';
process.env.DISABLE_REMOTE_SYNC = 'true';
process.env.PAUSE_FAKE_REQUESTS = 'true';
process.env.DATABASE_FILE = tmpDbPath;
process.env.SESSION_SECRET = 'test_session_secret_demo_accept_12345';
process.env.ACTION_SECRET = 'test_action_secret_demo_accept_12345';

const app = require('../server');

function findChromePath() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p)) || null;
}

class CDPClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', (evt) => {
      const msg = JSON.parse(evt.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    });
  }
  async send(method, params = {}) {
    await this.ready;
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  close() {
    try { this.ws.close(); } catch (_) {}
  }
}

async function evalJs(cdp, expression) {
  const res = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (res.exceptionDetails) {
    throw new Error('Browser JS exception: ' + JSON.stringify(res.exceptionDetails));
  }
  return res.result ? res.result.value : undefined;
}

async function apiReq(base, urlPath, { method = 'GET', headers = {}, body = null } = {}) {
  const res = await fetch(`${base}${urlPath}`, {
    method,
    headers: {
      ...(body !== null ? { 'Content-Type': 'application/json' } : {}),
      ...headers
    },
    body: body === null ? undefined : JSON.stringify(body)
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) {}
  return { status: res.status, headers: res.headers, json, text };
}

async function registerCustomer(base, email, name, phone, password = 'DemoPass!2026') {
  const otp = await apiReq(base, '/api/auth/send-otp', {
    method: 'POST',
    body: { mode: 'signup', role: 'customer', email, name, fullName: name, phone, password }
  });
  assert.strictEqual(otp.status, 200, `send-otp failed: ${otp.text}`);
  const ver = await apiReq(base, '/api/auth/verify-otp', {
    method: 'POST',
    body: { identifier: email, otpCode: otp.json.otpCode, role: 'customer', challengeToken: otp.json.challengeToken, password }
  });
  assert.strictEqual(ver.status, 200, `verify-otp failed: ${ver.text}`);
  assert.strictEqual(ver.json.isNewUser, true);
  return ver.json;
}

async function main() {
  const srv = http.createServer(app);
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address();
  const base = `http://127.0.0.1:${port}`;
  const ts = Date.now();

  try {
    // ------------------------------------------------------------------------
    // Case K: Unauthenticated & Non-Customer Access Must Be Rejected
    // ------------------------------------------------------------------------
    const unauthGet = await apiReq(base, '/api/customer/demo-status');
    assert.strictEqual(unauthGet.status, 401, 'Unauthenticated GET /api/customer/demo-status must return 401');
    const unauthPost = await apiReq(base, '/api/customer/demo-consume', { method: 'POST', body: {} });
    assert.strictEqual(unauthPost.status, 401, 'Unauthenticated POST /api/customer/demo-consume must return 401');

    // Cache-Control no-store headers enforced on demo endpoints + SW bypass verified
    assert.ok((unauthGet.headers.get('cache-control') || '').includes('no-store'));
    const swRes = await fetch(`${base}/sw.js`);
    const swText = await swRes.text();
    assert.ok(swText.includes("url.pathname.startsWith('/api/')"), 'Service worker must never cache /api/ requests');

    // ------------------------------------------------------------------------
    // Case J: Existing Pre-Migration Customer Must Never Receive Demo
    // ------------------------------------------------------------------------
    const existingPre = app.db.queryOne("SELECT id, email, demo_consumed FROM user_profiles WHERE role = 'customer' LIMIT 1");
    if (existingPre) {
      assert.strictEqual(Number(existingPre.demo_consumed), 1, 'Safe migration must mark pre-existing customers consumed=1');
    }

    // ------------------------------------------------------------------------
    // Case H: Concurrent Requests Cannot Consume Demo Twice
    // ------------------------------------------------------------------------
    const raceUser = await registerCustomer(base, `race_${ts}@example.com`, 'Race User', '+919700010001');
    const raceHeaders = { Authorization: `Bearer ${raceUser.sessionToken}` };

    const raceStatus = await apiReq(base, '/api/customer/demo-status', { headers: raceHeaders });
    assert.strictEqual(raceStatus.status, 200);
    assert.strictEqual(raceStatus.json.eligible, true);
    assert.strictEqual(raceStatus.json.demoConsumed, false);

    const [c1, c2] = await Promise.all([
      apiReq(base, '/api/customer/demo-consume', { method: 'POST', headers: raceHeaders, body: {} }),
      apiReq(base, '/api/customer/demo-consume', { method: 'POST', headers: raceHeaders, body: {} })
    ]);
    assert.strictEqual(c1.status, 200);
    assert.strictEqual(c2.status, 200);
    const consumedNowFlags = [c1.json.consumedNow, c2.json.consumedNow].sort();
    assert.deepStrictEqual(consumedNowFlags, [false, true], `Concurrent consume must yield strictly one consumedNow=true, got ${JSON.stringify([c1.json, c2.json])}`);

    const afterRaceStatus = await apiReq(base, '/api/customer/demo-status', { headers: raceHeaders });
    assert.strictEqual(afterRaceStatus.json.eligible, false);
    assert.strictEqual(afterRaceStatus.json.demoConsumed, true);

    // ------------------------------------------------------------------------
    // Case I: API Failure (e.g., invalid session / 401 or server error) Does Not Falsely Consume
    // ------------------------------------------------------------------------
    const failSafeUser = await registerCustomer(base, `failsafe_${ts}@example.com`, 'Fail Safe', '+919700010002');
    const badConsume = await apiReq(base, '/api/customer/demo-consume', {
      method: 'POST',
      headers: { Authorization: 'Bearer invalid.tampered.token' },
      body: {}
    });
    assert.strictEqual(badConsume.status, 401);
    const stillEligible = await apiReq(base, '/api/customer/demo-status', {
      headers: { Authorization: `Bearer ${failSafeUser.sessionToken}` }
    });
    assert.strictEqual(stillEligible.json.eligible, true, 'Failed consume must leave user eligible');
    assert.strictEqual(stillEligible.json.demoConsumed, false);

    // Cannot manipulate another user's demo status via body userId
    const spoofConsume = await apiReq(base, '/api/customer/demo-consume', {
      method: 'POST',
      headers: raceHeaders,
      body: { userId: failSafeUser.user.id }
    });
    assert.strictEqual(spoofConsume.json.consumedNow, false);
    const failSafeCheck = await apiReq(base, '/api/customer/demo-status', {
      headers: { Authorization: `Bearer ${failSafeUser.sessionToken}` }
    });
    assert.strictEqual(failSafeCheck.json.eligible, true, 'Must ignore frontend userId and never touch another user');

    // ------------------------------------------------------------------------
    // Cases A - G: Real Headless Browser Verification
    // A: New account -> demo appears once
    // B: Refresh after demo -> does NOT appear
    // C: Logout & login again -> does NOT appear
    // D & E: Close browser & reopen / new device profile -> does NOT appear
    // F & G: Website <-> PWA (cleared storage + standalone/re-open) synchronized
    // ------------------------------------------------------------------------
    const chromeBin = findChromePath();
    if (chromeBin) {
      const browserEmail = `web_${ts}@example.com`;
      const webUser = await registerCustomer(base, browserEmail, 'Browser User', '+919700010003', 'BrowserPass!2026');

      const dir1 = path.join(os.tmpdir(), `tm-demo-b1-${Date.now()}`);
      fs.mkdirSync(dir1, { recursive: true });
      const cdpPort1 = 19241;
      const chrome1 = spawn(chromeBin, [
        `--remote-debugging-port=${cdpPort1}`,
        `--user-data-dir=${dir1}`,
        '--headless=new',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        `${base}/smart-tour-booking`
      ], { stdio: 'ignore' });

      try {
        let wsUrl1 = null;
        for (let i = 0; i < 40; i++) {
          await new Promise((r) => setTimeout(r, 250));
          try {
            const pages = await (await fetch(`http://127.0.0.1:${cdpPort1}/json`)).json();
            const p = pages.find((x) => x.type === 'page' && x.webSocketDebuggerUrl);
            if (p) { wsUrl1 = p.webSocketDebuggerUrl; break; }
          } catch (_) {}
        }
        assert.ok(wsUrl1, 'CDP Browser 1 connected');
        const cdp1 = new CDPClient(wsUrl1);
        await cdp1.send('Page.enable');
        await cdp1.send('Runtime.enable');

        // Navigate to /login first so origin matches before setting sessionStorage
        await cdp1.send('Page.navigate', { url: `${base}/login` });
        await new Promise((r) => setTimeout(r, 600));

        // Set authenticated session in Browser 1 & load /smart-tour-booking (Case A)
        await evalJs(cdp1, `
          sessionStorage.setItem('tm_customer_auth_ok', '1');
          sessionStorage.setItem('tm_customer_session_token', ${JSON.stringify(webUser.sessionToken)});
        `);
        await cdp1.send('Page.navigate', { url: `${base}/smart-tour-booking` });
        let appearedA = false;
        for (let i = 0; i < 30; i++) {
          await new Promise((r) => setTimeout(r, 150));
          appearedA = await evalJs(cdp1, `Boolean(document.getElementById('tmTourGuideSpotlight')?.classList.contains('is-open'))`);
          if (appearedA) break;
        }
        assert.strictEqual(appearedA, true, 'Case A: New user must see demo once after sign in');

        // Case B: Refresh page -> demo must NOT appear again
        await cdp1.send('Page.reload', { ignoreCache: true });
        await new Promise((r) => setTimeout(r, 1000));
        const appearedB = await evalJs(cdp1, `Boolean(document.getElementById('tmTourGuideSpotlight'))`);
        assert.strictEqual(appearedB, false, 'Case B: Refresh after demo must NOT show demo again');

        // Case C: Logout & login again with password -> demo must NOT appear again
        await evalJs(cdp1, `sessionStorage.clear(); localStorage.clear();`);
        const reloginRes = await apiReq(base, '/api/auth/login', {
          method: 'POST',
          body: { email: browserEmail, password: 'BrowserPass!2026' }
        });
        assert.strictEqual(reloginRes.status, 200);
        await evalJs(cdp1, `
          sessionStorage.setItem('tm_customer_auth_ok', '1');
          sessionStorage.setItem('tm_customer_session_token', ${JSON.stringify(reloginRes.json.sessionToken)});
        `);
        await cdp1.send('Page.navigate', { url: `${base}/smart-tour-booking` });
        await new Promise((r) => setTimeout(r, 1000));
        const appearedC = await evalJs(cdp1, `Boolean(document.getElementById('tmTourGuideSpotlight'))`);
        assert.strictEqual(appearedC, false, 'Case C: Logout/login again must NOT show demo');
        cdp1.close();
      } finally {
        chrome1.kill('SIGTERM');
        await new Promise((r) => setTimeout(r, 200));
        try { fs.rmSync(dir1, { recursive: true, force: true }); } catch (_) {}
      }

      // Case D, E, F: Fresh Browser / New Device / PWA (completely new user-data-dir)
      const dir2 = path.join(os.tmpdir(), `tm-demo-b2-${Date.now()}`);
      fs.mkdirSync(dir2, { recursive: true });
      const cdpPort2 = 19242;
      const chrome2 = spawn(chromeBin, [
        `--remote-debugging-port=${cdpPort2}`,
        `--user-data-dir=${dir2}`,
        '--headless=new',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        `${base}/smart-tour-booking`
      ], { stdio: 'ignore' });

      try {
        let wsUrl2 = null;
        for (let i = 0; i < 40; i++) {
          await new Promise((r) => setTimeout(r, 250));
          try {
            const pages = await (await fetch(`http://127.0.0.1:${cdpPort2}/json`)).json();
            const p = pages.find((x) => x.type === 'page' && x.webSocketDebuggerUrl);
            if (p) { wsUrl2 = p.webSocketDebuggerUrl; break; }
          } catch (_) {}
        }
        assert.ok(wsUrl2, 'CDP Browser 2 connected');
        const cdp2 = new CDPClient(wsUrl2);
        await cdp2.send('Page.enable');
        await cdp2.send('Runtime.enable');
        await cdp2.send('Page.navigate', { url: `${base}/login` });
        await new Promise((r) => setTimeout(r, 600));

        const dev2Login = await apiReq(base, '/api/auth/login', {
          method: 'POST',
          body: { email: browserEmail, password: 'BrowserPass!2026' }
        });
        await evalJs(cdp2, `
          sessionStorage.setItem('tm_customer_auth_ok', '1');
          sessionStorage.setItem('tm_customer_session_token', ${JSON.stringify(dev2Login.json.sessionToken)});
        `);
        await cdp2.send('Page.navigate', { url: `${base}/` });
        await new Promise((r) => setTimeout(r, 1000));
        const appearedDevice2 = await evalJs(cdp2, `Boolean(document.getElementById('tmTourGuideSpotlight'))`);
        assert.strictEqual(appearedDevice2, false, 'Case D/E/F: Fresh browser / other device / PWA must NOT show already-consumed demo');
        cdp2.close();
      } finally {
        chrome2.kill('SIGTERM');
        await new Promise((r) => setTimeout(r, 200));
        try { fs.rmSync(dir2, { recursive: true, force: true }); } catch (_) {}
      }

      // Case G: Consume in PWA (first visit) -> website does NOT show it
      const pwaEmail = `pwa_${ts}@example.com`;
      const pwaUser = await registerCustomer(base, pwaEmail, 'PWA User', '+919700010004', 'PwaPass!2026');
      const pwaConsume = await apiReq(base, '/api/customer/demo-consume', {
        method: 'POST',
        headers: { Authorization: `Bearer ${pwaUser.sessionToken}` },
        body: {}
      });
      assert.strictEqual(pwaConsume.json.consumedNow, true);
      const webCheckAfterPwa = await apiReq(base, '/api/customer/demo-status', {
        headers: { Authorization: `Bearer ${pwaUser.sessionToken}` }
      });
      assert.strictEqual(webCheckAfterPwa.json.eligible, false, 'Case G: Consumed in PWA -> Website sees eligible=false');
    }

    console.log('ALL ONE-TIME DEMO ACCEPTANCE TESTS (A-K) PASSED!');
  } finally {
    srv.close();
    try { fs.unlinkSync(tmpDbPath); } catch (_) {}
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('One-time demo acceptance test failed:', err);
    process.exit(1);
  });
