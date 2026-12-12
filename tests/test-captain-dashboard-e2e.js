process.env.NODE_ENV = 'test';
process.env.ALLOW_TEST_OTP = 'true';
process.env.DISABLE_LIVE_NOTIFICATIONS = 'true';
process.env.DISABLE_REMOTE_SYNC = 'true';
process.env.PAUSE_FAKE_REQUESTS = 'true';
process.env.PAYMENT_GATEWAY_PAUSED = 'true';
process.env.ADMIN_BOOTSTRAP_PASSWORD = 'StrongTestAdmin!2026';
delete process.env.ADMIN_REQUIRE_MFA;

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const { hashPasswordScrypt } = require('../src/security/secrets');

const repoRoot = path.resolve(__dirname, '..');
const tmpDb = path.join(os.tmpdir(), `tripmozy-captain-e2e-${Date.now()}.db`);
fs.copyFileSync(path.join(repoRoot, 'tripmozy.db'), tmpDb);
process.env.DATABASE_FILE = tmpDb;

const app = require('../server');

app.cabService._routeFetcher = async ({ pLat, pLng, dLat, dLng }) => ({
  provider: 'osrm-test-route',
  distanceMeters: 10000,
  durationSeconds: 1200,
  geometry: {
    type: 'LineString',
    coordinates: [
      [pLng, pLat],
      [(pLng + dLng) / 2, (pLat + dLat) / 2],
      [dLng, dLat]
    ]
  }
});

function findChromePath() {
  return [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
  ].filter(Boolean).find((p) => fs.existsSync(p)) || null;
}

class CDPClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.runtimeExceptions = [];
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', (evt) => {
      const msg = JSON.parse(evt.data);
      if (msg.method === 'Runtime.exceptionThrown') {
        this.runtimeExceptions.push(JSON.stringify(msg.params?.exceptionDetails || {}));
      }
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
  close() { try { this.ws.close(); } catch (_) {} }
}

async function launchChromePage(url, cdpPort) {
  const chromeBin = findChromePath();
  assert.ok(chromeBin, 'Chrome or Edge binary required for browser E2E test');
  const userDataDir = path.join(os.tmpdir(), `tm-cap-chrome-${cdpPort}-${Date.now()}`);
  fs.mkdirSync(userDataDir, { recursive: true });
  const proc = spawn(chromeBin, [
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${userDataDir}`,
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    url
  ], { stdio: 'ignore' });

  let wsUrl = null;
  for (let i = 0; i < 40; i++) {
    await new Promise(r => setTimeout(r, 250));
    try {
      const list = await (await fetch(`http://127.0.0.1:${cdpPort}/json`)).json();
      const p = list.find(x => x.type === 'page' && x.webSocketDebuggerUrl);
      if (p) { wsUrl = p.webSocketDebuggerUrl; break; }
    } catch (_) {}
  }
  assert.ok(wsUrl, `Chrome DevTools connected on port ${cdpPort}`);
  const cdp = new CDPClient(wsUrl);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  return {
    cdp,
    async cleanup() {
      cdp.close();
      try { proc.kill('SIGTERM'); } catch (_) {}
      await new Promise(r => setTimeout(r, 200));
      try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (_) {}
    }
  };
}

async function evalJs(cdp, expression) {
  const res = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (res.exceptionDetails) {
    throw new Error('Browser JS exception: ' + JSON.stringify(res.exceptionDetails));
  }
  return res.result ? res.result.value : undefined;
}

async function runTests() {
  const srv = http.createServer(app);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const { port } = srv.address();
  const base = `http://127.0.0.1:${port}`;

  let browser1 = null;
  let browser2 = null;

  try {
    // 1. Admin creates 2 dedicated Cab Captains in Cab Settings
    const adminHash = hashPasswordScrypt(process.env.ADMIN_BOOTSTRAP_PASSWORD);
    app.db.execute("DELETE FROM admin_credentials WHERE LOWER(email) = 'tripmozy@gmail.com'");
    app.db.execute("INSERT INTO admin_credentials (id, email, password_hash, role) VALUES (?, 'tripmozy@gmail.com', ?, 'admin')", [app.db.uuid(), adminHash]);
    app.db.execute("UPDATE user_profiles SET password_hash = ? WHERE LOWER(email) = 'tripmozy@gmail.com'", [adminHash]);

    const admRes = await fetch(`${base}/api/auth/admin-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'tripmozy@gmail.com', password: process.env.ADMIN_BOOTSTRAP_PASSWORD })
    });
    const admJson = await admRes.json();
    const adminToken = admJson.sessionToken;
    assert.ok(adminToken, 'Admin token obtained');

    const cap1Add = await fetch(`${base}/api/admin/drivers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        name: 'Captain Alpha',
        phone: '9111122222',
        vehicleType: 'AC Sedan',
        vehicleNumber: 'WB02CAP1',
        city: 'Kolkata',
        password: 'AlphaPass123'
      })
    });
    assert.strictEqual(cap1Add.status, 201);

    const cap2Add = await fetch(`${base}/api/admin/drivers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        name: 'Captain Beta',
        phone: '9111133333',
        vehicleType: 'AC SUV',
        vehicleNumber: 'WB02CAP2',
        city: 'Kolkata',
        password: 'BetaPass123'
      })
    });
    assert.strictEqual(cap2Add.status, 201);

    // 2. Customer creates a live Cab Ride + Tour Request (verify Captain sees Cab Ride ONLY)
    const custBook = await fetch(`${base}/api/cab/rides`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerName: 'Aarav Sen',
        customerPhone: '9830011223',
        pickupAddress: 'Esplanade, Kolkata',
        pickupLat: 22.5646,
        pickupLng: 88.3526,
        destinationAddress: 'Howrah Junction, Kolkata',
        destinationLat: 22.5839,
        destinationLng: 88.3426,
        vehicleType: 'AC Sedan'
      })
    });
    const custBookJson = await custBook.json();
    assert.strictEqual(custBook.status, 201, 'Ride 1 booking failed: ' + JSON.stringify(custBookJson));
    const ride1 = custBookJson.ride;

    // 3. Open 2 separate Headless Chrome browsers on /captain-dashboard and sign in as Captain Alpha & Captain Beta
    browser1 = await launchChromePage(`${base}/captain-dashboard`, 19261);
    browser2 = await launchChromePage(`${base}/captain-dashboard`, 19262);

    const loginInBrowser = async (cdp, phone, pw) => {
      for (let w = 0; w < 30; w++) {
        const hasForm = await evalJs(cdp, `document.readyState === 'complete' && Boolean(document.getElementById('capLoginBtn'))`);
        if (hasForm) break;
        await new Promise(r => setTimeout(r, 150));
      }
      await evalJs(cdp, `
        document.getElementById('capIdentifier').value = '${phone}';
        document.getElementById('capPassword').value = '${pw}';
        document.getElementById('capLoginBtn').click();
      `);
      for (let i = 0; i < 20; i++) {
        await new Promise(r => setTimeout(r, 200));
        const ready = await evalJs(cdp, `document.getElementById('capWorkspace').style.display === 'block' && document.querySelectorAll('[data-ride-card="${ride1.id}"]').length === 1`);
        if (ready) return true;
      }
      const dbg = await evalJs(cdp, `({ ws: document.getElementById('capWorkspace').style.display, loginErr: document.getElementById('loginAlert').textContent, glob: document.getElementById('globalAlert').textContent, cards: document.getElementById('capFeedContainer').innerText })`);
      console.error('Captain login debug for', phone, dbg);
      return false;
    };

    assert.strictEqual(await loginInBrowser(browser1.cdp, '9111122222', 'AlphaPass123'), true, 'Captain Alpha logs in via phone & sees live ride card');
    assert.strictEqual(await loginInBrowser(browser2.cdp, '9111133333', 'BetaPass123'), true, 'Captain Beta logs in via phone & sees live ride card');

    // Verify ride details displayed cleanly on Captain Alpha card
    const cardDetails = await evalJs(browser1.cdp, `document.querySelector('[data-ride-card="${ride1.id}"]').innerText`);
    assert.ok(cardDetails.includes(ride1.rideReference), 'Card displays Ride Reference');
    assert.ok(cardDetails.includes('Esplanade, Kolkata'), 'Card displays Pickup');
    assert.ok(cardDetails.includes('Howrah Junction, Kolkata'), 'Card displays Destination');
    assert.ok(cardDetails.includes('200'), 'Card displays ₹200 fare');

    // 4. Captain Alpha clicks "Accept Ride" -> Moves to Active Ride AND automatically disappears from Captain Beta!
    await evalJs(browser1.cdp, `document.querySelector('[data-accept-id="${ride1.id}"]').click()`);
    await new Promise(r => setTimeout(r, 400));

    const cap1Active = await evalJs(browser1.cdp, `({
      inc: document.getElementById('statIncoming').textContent,
      act: document.getElementById('statActive').textContent,
      txt: document.getElementById('capFeedContainer').innerText
    })`);
    assert.strictEqual(cap1Active.inc, '0', 'Captain Alpha incoming count dropped to 0');
    assert.strictEqual(cap1Active.act, '1', 'Captain Alpha active ride count is 1');
    assert.ok(cap1Active.txt.includes('Navigate to Pickup'), 'Captain Alpha transitioned to Navigate to Pickup');

    // Wait up to 4 seconds for Captain Beta's 2.5s auto-poll to automatically remove the accepted request
    let betaDisappeared = false;
    for (let i = 0; i < 20; i++) {
      await new Promise(r => setTimeout(r, 250));
      const cnt = await evalJs(browser2.cdp, `document.querySelectorAll('[data-ride-card="${ride1.id}"]').length`);
      if (cnt === 0) { betaDisappeared = true; break; }
    }
    assert.strictEqual(betaDisappeared, true, 'Accepted ride automatically disappeared from Captain Beta screen without reload');

    // 5. Complete Captain Alpha ride in UI
    for (const nextSt of ['navigating_to_pickup', 'arrived_at_pickup', 'in_progress', 'navigating_to_destination', 'completed']) {
      await evalJs(browser1.cdp, `document.querySelector('[data-step-id="${ride1.id}"][data-next-st="${nextSt}"]').click()`);
      await new Promise(r => setTimeout(r, 250));
    }
    const compStat = await evalJs(browser1.cdp, `document.getElementById('statCompleted').textContent`);
    assert.strictEqual(compStat, '1', 'Completed ride count increments on Captain Alpha dashboard');

    // 6. Book Ride 2 -> Captain Beta Rejects it in UI -> Disappears for Beta ONLY while staying visible for Alpha!
    const custBook2 = await fetch(`${base}/api/cab/rides`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerName: 'Riya Das',
        customerPhone: '9830099887',
        pickupAddress: 'Salt Lake, Kolkata',
        pickupLat: 22.5735,
        pickupLng: 88.4331,
        destinationAddress: 'Park Street, Kolkata',
        destinationLat: 22.5513,
        destinationLng: 88.3528,
        vehicleType: 'AC SUV'
      })
    });
    assert.strictEqual(custBook2.status, 201);
    const ride2 = (await custBook2.json()).ride;

    let seenByBoth = false;
    for (let i = 0; i < 20; i++) {
      await new Promise(r => setTimeout(r, 250));
      await evalJs(browser1.cdp, `document.querySelector('[data-cap-tab="incoming"]').click()`);
      const c1 = await evalJs(browser1.cdp, `document.querySelectorAll('[data-ride-card="${ride2.id}"]').length`);
      const c2 = await evalJs(browser2.cdp, `document.querySelectorAll('[data-ride-card="${ride2.id}"]').length`);
      if (c1 === 1 && c2 === 1) { seenByBoth = true; break; }
    }
    assert.strictEqual(seenByBoth, true, 'Ride 2 appears live for both Captains');

    await evalJs(browser2.cdp, `document.querySelector('[data-reject-id="${ride2.id}"]').click()`);
    await new Promise(r => setTimeout(r, 350));
    const betaAfterReject = await evalJs(browser2.cdp, `document.querySelectorAll('[data-ride-card="${ride2.id}"]').length`);
    const alphaStillHas = await evalJs(browser1.cdp, `document.querySelectorAll('[data-ride-card="${ride2.id}"]').length`);
    assert.strictEqual(betaAfterReject, 0, 'Rejected ride disappears from rejecting Captain queue');
    assert.strictEqual(alphaStillHas, 1, 'Rejected ride remains available for other online Captains');

    assert.deepStrictEqual(browser1.cdp.runtimeExceptions, [], 'Zero JS exceptions on Captain Alpha browser');
    assert.deepStrictEqual(browser2.cdp.runtimeExceptions, [], 'Zero JS exceptions on Captain Beta browser');

    console.log('ALL_CAPTAIN_DASHBOARD_E2E_UI_TESTS_PASSED');
  } finally {
    if (browser1) await browser1.cleanup();
    if (browser2) await browser2.cleanup();
    srv.close();
    await new Promise(r => setTimeout(r, 200));
    try { fs.unlinkSync(tmpDb); } catch (_) {}
  }
}

runTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('CAPTAIN_E2E_TEST_FAILED:', err);
    process.exit(1);
  });
