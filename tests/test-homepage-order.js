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
const tmpDb = path.join(os.tmpdir(), `tripmozy-home-order-${Date.now()}.db`);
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
  // 0. Static parity check between public/index.html and root index.html
  const pubHtml = fs.readFileSync(path.join(repoRoot, 'public', 'index.html'), 'utf8');
  const rootHtml = fs.readFileSync(path.join(repoRoot, 'index.html'), 'utf8');
  assert.strictEqual(pubHtml, rootHtml, 'public/index.html and root index.html must stay synced');
  assert.ok(pubHtml.indexOf('id="commission-journey"') < pubHtml.indexOf('id="overview"'), 'Commission section must precede Hero overview in DOM');
  assert.ok(pubHtml.indexOf('id="overview"') < pubHtml.indexOf('id="featured-circuits"'), 'Hero overview must precede Curated Circuits');
  assert.ok(pubHtml.indexOf('id="featured-circuits"') < pubHtml.indexOf('class="process-section"'), 'Curated Circuits must precede Marketplace Protocol');

  const srv = http.createServer(app);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const { port } = srv.address();
  const base = `http://127.0.0.1:${port}`;

  const chromeBin = findChromePath();
  if (!chromeBin) {
    console.log('Chrome not installed — verified DOM order & mirror parity.');
    srv.close();
    try { fs.unlinkSync(tmpDb); } catch (_) {}
    return;
  }

  const userDataDir = path.join(os.tmpdir(), `tm-chrome-home-order-${Date.now()}`);
  fs.mkdirSync(userDataDir, { recursive: true });
  const cdpPort = 19231;
  const chrome = spawn(chromeBin, [
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${userDataDir}`,
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    `${base}/`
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
    await cdp.send('Page.navigate', { url: `${base}/` });
    let layoutDesktop = null;
    for (let i = 0; i < 35; i++) {
      await new Promise((r) => setTimeout(r, 200));
      layoutDesktop = await evalJs(cdp, `(() => {
        if (document.readyState !== 'complete' || !document.documentElement || !document.body) return null;
        const topOf = (sel) => {
          const el = document.querySelector(sel);
          return el ? Math.round(el.getBoundingClientRect().top + window.scrollY) : -1;
        };
        return {
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
          commissionTop: topOf('#commission-journey'),
          asideTop: topOf('.commission-aside'),
          formCardTop: topOf('#formCard'),
          heroTop: topOf('#overview'),
          circuitsTop: topOf('#featured-circuits'),
          processTop: topOf('.process-section'),
          kicker1: document.querySelector('#commission-journey .kicker-pill')?.textContent?.trim(),
          kicker2: document.querySelector('#overview .hero-kicker')?.textContent?.trim(),
          kicker3: document.querySelector('#featured-circuits .kicker-pill')?.textContent?.trim(),
          kicker4: document.querySelector('.process-section .kicker-pill')?.textContent?.trim()
        };
      })()`);
      if (layoutDesktop && layoutDesktop.commissionTop > 0 && layoutDesktop.heroTop > 0 && layoutDesktop.processTop > 0) break;
    }

    assert.ok(layoutDesktop.scrollWidth <= layoutDesktop.clientWidth, `Desktop overflow: ${JSON.stringify(layoutDesktop)}`);
    assert.ok(layoutDesktop.formCardTop > 0 && layoutDesktop.formCardTop < 180, `Desktop formCard should appear immediately near top: ${layoutDesktop.formCardTop}`);
    assert.ok(layoutDesktop.commissionTop < layoutDesktop.heroTop, 'Commission section must appear above Hero');
    assert.ok(layoutDesktop.heroTop < layoutDesktop.circuitsTop, 'Hero must appear above Circuits');
    assert.ok(layoutDesktop.circuitsTop < layoutDesktop.processTop, 'Circuits must appear above Process');
    assert.strictEqual(layoutDesktop.kicker1, '01 — Commission a Journey');
    assert.strictEqual(layoutDesktop.kicker2, '02 — Direct Operator Commissioning');
    assert.strictEqual(layoutDesktop.kicker3, '03 — Curated Inspiration');
    assert.strictEqual(layoutDesktop.kicker4, '04 — Marketplace Protocol');

    const numRoomsCheck = await evalJs(cdp, `(() => {
      const sel = document.getElementById('numRooms');
      const lbl = document.querySelector('label[for="numRooms"]');
      return {
        labelText: lbl ? lbl.textContent.trim() : '',
        options: sel ? Array.from(sel.options).map(o => o.textContent.trim()) : []
      };
    })()`);
    assert.strictEqual(numRoomsCheck.labelText, 'Rooms Required *');
    assert.deepStrictEqual(numRoomsCheck.options, ['1 Room', '2 Rooms', '3 Rooms', '4 Rooms', '5+ Rooms']);

    if (process.env.SAVE_SCREENSHOT_DIR) {
      fs.mkdirSync(process.env.SAVE_SCREENSHOT_DIR, { recursive: true });
      const desktopShot = await cdp.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(process.env.SAVE_SCREENSHOT_DIR, 'home-desktop-top.png'), Buffer.from(desktopShot.data, 'base64'));
      await evalJs(cdp, `document.querySelector('#overview').scrollIntoView({ behavior: 'instant', block: 'start' });`);
      await new Promise((r) => setTimeout(r, 350));
      const heroShot = await cdp.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(process.env.SAVE_SCREENSHOT_DIR, 'home-desktop-scroll.png'), Buffer.from(heroShot.data, 'base64'));
    }

    // Mobile layout verification (390x844)
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await cdp.send('Page.navigate', { url: `${base}/` });
    await new Promise((r) => setTimeout(r, 900));

    const layoutMobile = await evalJs(cdp, `(() => {
      const topOf = (sel) => {
        const el = document.querySelector(sel);
        return el ? Math.round(el.getBoundingClientRect().top + window.scrollY) : -1;
      };
      return {
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
        formCardTop: topOf('#formCard'),
        asideTop: topOf('.commission-aside'),
        heroTop: topOf('#overview'),
        circuitsTop: topOf('#featured-circuits'),
        processTop: topOf('.process-section')
      };
    })()`);

    assert.ok(layoutMobile.scrollWidth <= layoutMobile.clientWidth, `Mobile overflow: ${JSON.stringify(layoutMobile)}`);
    assert.ok(layoutMobile.asideTop > 0 && layoutMobile.asideTop < 140, `Mobile Commission intro aside should start right at top: ${layoutMobile.asideTop}`);
    assert.ok(layoutMobile.asideTop < layoutMobile.formCardTop, 'On mobile, Commission intro aside must appear above formCard');
    assert.ok(layoutMobile.formCardTop < layoutMobile.heroTop, 'Mobile formCard must precede Hero overview');
    assert.ok(layoutMobile.heroTop < layoutMobile.circuitsTop && layoutMobile.circuitsTop < layoutMobile.processTop);

    // Clicking Select Route down below populates #destination and keeps working cleanly
    const presetCheck = await evalJs(cdp, `(() => {
      document.querySelector('.circuit-select-btn').click();
      return {
        destination: document.getElementById('destination').value,
        budget: document.getElementById('budgetDisplay').textContent
      };
    })()`);
    assert.strictEqual(presetCheck.destination, 'Srinagar, Jammu and Kashmir');

    if (process.env.SAVE_SCREENSHOT_DIR) {
      await evalJs(cdp, `window.scrollTo(0, 0);`);
      await new Promise((r) => setTimeout(r, 250));
      const mobShot = await cdp.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(process.env.SAVE_SCREENSHOT_DIR, 'home-mobile-top.png'), Buffer.from(mobShot.data, 'base64'));
    }

    cdp.close();
    console.log('HOMEPAGE_LAYOUT_ORDER_PASSED', JSON.stringify({ layoutDesktop, layoutMobile }));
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
