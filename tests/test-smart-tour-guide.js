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
const tmpDb = path.join(os.tmpdir(), `tripmozy-guide-test-${Date.now()}.db`);
fs.copyFileSync(path.join(repoRoot, 'tripmozy.db'), tmpDb);
process.env.DATABASE_FILE = tmpDb;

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

async function main() {
  const pubHtml = fs.readFileSync(path.join(repoRoot, 'public', 'smart-tour-booking.html'), 'utf8');
  const rootHtml = fs.readFileSync(path.join(repoRoot, 'smart-tour-booking.html'), 'utf8');
  assert.strictEqual(pubHtml, rootHtml, 'smart-tour-booking.html mirrors must match');

  const srv = http.createServer(app);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const { port } = srv.address();
  const base = `http://127.0.0.1:${port}`;

  // Static script check
  const jsRes = await fetch(`${base}/assets/tripmozy-tour-guide.js`);
  assert.strictEqual(jsRes.status, 200);
  const jsText = await jsRes.text();
  assert.ok(jsText.includes("params.get('guide') !== '1'"), 'Guide must remain strictly gated to ?guide=1');

  const chromeBin = findChromePath();
  if (!chromeBin) {
    console.log('Chrome not installed — verified script endpoint & mirror parity.');
    srv.close();
    try { fs.unlinkSync(tmpDb); } catch (_) {}
    return;
  }

  const userDataDir = path.join(os.tmpdir(), `tm-chrome-guide-${Date.now()}`);
  fs.mkdirSync(userDataDir, { recursive: true });
  const cdpPort = 19232;
  const chrome = spawn(chromeBin, [
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${userDataDir}`,
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    `${base}/smart-tour-booking`
  ], { stdio: 'ignore' });

  try {
    let pageWsUrl = null;
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 250));
      try {
        const listRes = await fetch(`http://127.0.0.1:${cdpPort}/json`);
        const pages = await listRes.json();
        const page = pages.find((p) => p.type === 'page' && p.webSocketDebuggerUrl);
        if (page) {
          pageWsUrl = page.webSocketDebuggerUrl;
          break;
        }
      } catch (_) {}
    }
    assert.ok(pageWsUrl, 'CDP WebSocket must connect');

    const cdp = new CDPClient(pageWsUrl);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });

    // 1. WITHOUT ?guide=1: normal visitors see zero tour-guide elements
    await cdp.send('Page.navigate', { url: `${base}/smart-tour-booking` });
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 200));
      const ready = await evalJs(cdp, 'document.readyState === "complete" && Boolean(document.body)');
      if (ready) break;
    }
    await new Promise((r) => setTimeout(r, 400));
    const normalState = await evalJs(cdp, `(() => ({
      spotlight: Boolean(document.getElementById('tmTourGuideSpotlight')),
      tooltip: Boolean(document.getElementById('tmTourGuideTooltip')),
      activeClass: Boolean(document.body && document.body.classList.contains('tm-tour-guide-active')),
      styles: Boolean(document.getElementById('tmTourGuideStyles'))
    }))()`);
    assert.strictEqual(normalState.spotlight, false);
    assert.strictEqual(normalState.tooltip, false);
    assert.strictEqual(normalState.activeClass, false);
    assert.strictEqual(normalState.styles, false);

    // 2. WITH ?guide=1 on Desktop (1280x800): spotlight moves smoothly across columns
    await cdp.send('Page.navigate', { url: `${base}/smart-tour-booking?guide=1` });
    let s1 = null;
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 150));
      s1 = await evalJs(cdp, `(() => {
        const sp = document.getElementById('tmTourGuideSpotlight');
        const tip = document.getElementById('tmTourGuideTooltip');
        if (!sp || !tip || !sp.classList.contains('is-open')) return null;
        const r = sp.getBoundingClientRect();
        return {
          step: document.getElementById('tmTgStepCounter')?.textContent,
          title: document.getElementById('tmTgTitle')?.textContent,
          left: Math.round(r.left),
          top: Math.round(r.top),
          width: Math.round(r.width),
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth
        };
      })()`);
      if (s1 && s1.width > 50) break;
    }
    assert.ok(s1 && s1.step.startsWith('Step 1 of '), `Expected Step 1, got ${JSON.stringify(s1)}`);
    assert.ok(s1.scrollWidth <= s1.clientWidth, 'No horizontal overflow on Step 1');

    if (process.env.SAVE_SCREENSHOT_DIR) {
      await new Promise((r) => setTimeout(r, 650));
      fs.mkdirSync(process.env.SAVE_SCREENSHOT_DIR, { recursive: true });
      const shot1 = await cdp.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(process.env.SAVE_SCREENSHOT_DIR, 'guide-desktop-step1.png'), Buffer.from(shot1.data, 'base64'));
    }

    // Advance to Step 2 (glides horizontally right to Tour Package Style column)
    await evalJs(cdp, `document.getElementById('tmTgNextBtn').click(); true;`);
    await new Promise((r) => setTimeout(r, 700));
    const s2 = await evalJs(cdp, `(() => {
      const r = document.getElementById('tmTourGuideSpotlight').getBoundingClientRect();
      return {
        step: document.getElementById('tmTgStepCounter')?.textContent,
        title: document.getElementById('tmTgTitle')?.textContent,
        left: Math.round(r.left),
        top: Math.round(r.top)
      };
    })()`);
    assert.ok(s2.step.startsWith('Step 2 of '), `Expected Step 2, got ${JSON.stringify(s2)}`);
    assert.ok(s2.left > s1.left + 150, `Spotlight must glide right across columns (step1.left=${s1.left}, step2.left=${s2.left})`);

    if (process.env.SAVE_SCREENSHOT_DIR) {
      const shot2 = await cdp.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(process.env.SAVE_SCREENSHOT_DIR, 'guide-desktop-step2.png'), Buffer.from(shot2.data, 'base64'));
    }

    // Advance through remaining steps cleanly (reaching Live Brief Preview & final Dispatch)
    const visitedTitles = [s1.title, s2.title];
    for (let k = 2; k < 10; k++) {
      await evalJs(cdp, `document.getElementById('tmTgNextBtn').click(); true;`);
      await new Promise((r) => setTimeout(r, 650));
      const activeTitle = await evalJs(cdp, `document.getElementById('tmTgTitle')?.textContent || null`);
      if (activeTitle) visitedTitles.push(activeTitle);
    }
    assert.ok(visitedTitles.includes('Accept Terms & Request Quotes'), `Must walk through final step: ${JSON.stringify(visitedTitles)}`);

    if (process.env.SAVE_SCREENSHOT_DIR) {
      const shotLast = await cdp.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(process.env.SAVE_SCREENSHOT_DIR, 'guide-desktop-final.png'), Buffer.from(shotLast.data, 'base64'));
    }

    // Clicking Skip / Finish closes guide and reveals Replay pill cleanly
    await evalJs(cdp, `document.getElementById('tmTgSkipBtn').click(); true;`);
    await new Promise((r) => setTimeout(r, 200));
    const afterSkip = await evalJs(cdp, `(() => ({
      spotlight: Boolean(document.getElementById('tmTourGuideSpotlight')),
      tooltip: Boolean(document.getElementById('tmTourGuideTooltip')),
      replayPill: Boolean(document.getElementById('tmTourGuideReplayPill')),
      activeClass: document.body.classList.contains('tm-tour-guide-active')
    }))()`);
    assert.strictEqual(afterSkip.spotlight, false);
    assert.strictEqual(afterSkip.tooltip, false);
    assert.strictEqual(afterSkip.replayPill, true);
    assert.strictEqual(afterSkip.activeClass, false);

    // 3. Mobile viewport (390x844) with ?guide=1: zero horizontal overflow and tooltip fits inside viewport
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await cdp.send('Page.navigate', { url: `${base}/smart-tour-booking?guide=1` });
    let mobState = { open: false, scrollWidth: 390, clientWidth: 390, tipLeft: -1, tipRight: -1, tipBottom: -1 };
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 200));
      mobState = await evalJs(cdp, `(() => {
        const tip = document.getElementById('tmTourGuideTooltip')?.getBoundingClientRect();
        return {
          open: Boolean(document.getElementById('tmTourGuideSpotlight')?.classList.contains('is-open')),
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
          tipLeft: tip ? Math.round(tip.left) : -1,
          tipRight: tip ? Math.round(tip.right) : -1,
          tipBottom: tip ? Math.round(tip.bottom) : -1
        };
      })()`);
      if (mobState.open && mobState.tipBottom > 0) break;
    }
    assert.strictEqual(mobState.open, true);
    assert.ok(mobState.scrollWidth <= mobState.clientWidth, `Mobile overflow: ${JSON.stringify(mobState)}`);
    assert.ok(mobState.tipLeft >= 8 && mobState.tipRight <= 382 && mobState.tipBottom <= 838, `Mobile tooltip clipped: ${JSON.stringify(mobState)}`);

    if (process.env.SAVE_SCREENSHOT_DIR) {
      const shotMob = await cdp.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(process.env.SAVE_SCREENSHOT_DIR, 'guide-mobile-step1.png'), Buffer.from(shotMob.data, 'base64'));
    }

    cdp.close();
    console.log('SMART_TOUR_GUIDE_TESTS_PASSED', JSON.stringify({ step1Left: s1.left, step2Left: s2.left, stepsCount: visitedTitles.length, mobState }));
  } finally {
    chrome.kill('SIGTERM');
    srv.close();
    await new Promise((r) => setTimeout(r, 250));
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (_) {}
    try { fs.unlinkSync(tmpDb); } catch (_) {}
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
