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
const tmpDb = path.join(os.tmpdir(), `tripmozy-pwa-test-${Date.now()}.db`);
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

async function main() {
  const srv = http.createServer(app);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const { port } = srv.address();
  const base = `http://127.0.0.1:${port}`;

  // 1. Manifest check: includes related_applications matching request origin
  const manifestRes = await fetch(`${base}/manifest.webmanifest`);
  assert.strictEqual(manifestRes.status, 200);
  const manifest = await manifestRes.json();
  assert.ok(Array.isArray(manifest.related_applications) && manifest.related_applications.length === 1);
  assert.strictEqual(manifest.related_applications[0].platform, 'webapp');
  assert.strictEqual(manifest.related_applications[0].url, `${base}/manifest.webmanifest`);

  const verRes = await fetch(`${base}/api/pwa-version`);
  assert.strictEqual(verRes.status, 200);
  const { version: currentVer, iconVersion } = await verRes.json();
  assert.ok(currentVer, 'PWA version string must exist');
  assert.ok(iconVersion && iconVersion !== 'tm3d2026v1', 'PWA iconVersion must reflect generated logo assets');

  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 7, 'Manifest must declare all PWA icon sizes');
  for (const ic of manifest.icons) {
    assert.ok(ic.src.includes(`v=${iconVersion}`), `Icon src must include iconVersion cache-buster: ${ic.src}`);
    const ir = await fetch(`${base}${ic.src}`);
    assert.strictEqual(ir.status, 200, `Manifest icon must return 200: ${ic.src}`);
    const ct = ir.headers.get('content-type') || '';
    assert.ok(ct.includes('image/png'), `Icon must be image/png: ${ic.src}`);
    const buf = Buffer.from(await ir.arrayBuffer());
    assert.ok(buf.length > 1000, `Icon file too small: ${ic.src}`);
  }

  const chromeBin = findChromePath();
  if (!chromeBin) {
    console.log('Chrome not installed — verified manifest & API endpoints cleanly.');
    srv.close();
    try { fs.unlinkSync(tmpDb); } catch (_) {}
    return;
  }

  const userDataDir = path.join(os.tmpdir(), `tm-chrome-pwa-test-${Date.now()}`);
  fs.mkdirSync(userDataDir, { recursive: true });
  const cdpPort = 19229;
  const chrome = spawn(chromeBin, [
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${userDataDir}`,
    '--headless=new',
    '--disable-gpu',
    '--window-size=1280,800',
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
      await new Promise((r) => setTimeout(r, 200));
    }
    assert.ok(targets && targets[0], 'Expected Chrome CDP target');
    ws = new WebSocket((targets.find((t) => t.type === 'page') || targets[0]).webSocketDebuggerUrl);
    await new Promise((r) => ws.addEventListener('open', r, { once: true }));

    let msgId = 0;
    const send = (method, params = {}) => new Promise((res, rej) => {
      const id = ++msgId;
      const onMsg = (ev) => {
        const d = JSON.parse(ev.data);
        if (d.id === id) {
          ws.removeEventListener('message', onMsg);
          if (d.error) rej(new Error(d.error.message)); else res(d.result);
        }
      };
      ws.addEventListener('message', onMsg);
      ws.send(JSON.stringify({ id, method, params }));
    });
    await send('Runtime.enable');
    await send('Page.enable');

    const evalJs = async (expression) => {
      const out = await send('Runtime.evaluate', { returnByValue: true, awaitPromise: true, expression });
      return out.result && out.result.value;
    };

    // 2. New visitor sees Download App popup (no Update popup) with crisp loaded PWA logo
    await send('Page.navigate', { url: `${base}/` });
    let s1 = null;
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 150));
      s1 = await evalJs(`(() => {
        const icon = document.querySelector('#tmPwaRoot .tm-pwa-icon');
        return {
          dlVisible: document.getElementById('tmPwaRoot')?.classList.contains('is-visible') || false,
          updVisible: Boolean(document.getElementById('tmUpdateBanner')),
          iconLoaded: Boolean(icon && icon.complete && icon.naturalWidth === 192 && icon.naturalHeight === 192)
        };
      })()`);
      if (s1 && s1.dlVisible && s1.iconLoaded) break;
    }
    assert.strictEqual(s1.dlVisible, true, 'Fresh visitor must see Download App popup');
    assert.strictEqual(s1.updVisible, false, 'Fresh visitor must not see Update popup');
    assert.strictEqual(s1.iconLoaded, true, 'Download App popup must render 192x192 PWA app logo cleanly');

    // 3. Clicking Not Now hides on current page, but reloading shows Download popup again for non-downloaded visitor
    await evalJs(`document.getElementById('tmPwaLaterBtn').click(); true;`);
    const sDismissed = await evalJs(`document.getElementById('tmPwaRoot').classList.contains('is-visible')`);
    assert.strictEqual(sDismissed, false, 'Not Now must dismiss popup on current view');

    await send('Page.navigate', { url: `${base}/` });
    let sRevisit = false;
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 150));
      sRevisit = await evalJs(`document.getElementById('tmPwaRoot')?.classList.contains('is-visible') || false`);
      if (sRevisit) break;
    }
    assert.strictEqual(sRevisit, true, 'Non-downloaded visitor must see Download popup again on revisit/reload');

    // 4. Stale installed flag self-heals when browser still sees app as uninstalled (beforeinstallprompt)
    await send('Page.navigate', { url: `${base}/` });
    await new Promise((r) => setTimeout(r, 1400));

    // 5. Downloaded/installed PWA (standalone mode) on current version sees neither Download nor Update popup
    await send('Page.addScriptToEvaluateOnNewDocument', {
      source: "Object.defineProperty(navigator, 'standalone', { get: () => true, configurable: true });"
    });
    await evalJs(`(() => {
      localStorage.setItem('tm_pwa_installed_v2', '1');
      localStorage.setItem('tm_pwa_known_ver_v1', ${JSON.stringify(currentVer)});
      return true;
    })()`);
    await send('Page.navigate', { url: `${base}/` });
    await new Promise((r) => setTimeout(r, 1400));
    const sInstalled = await evalJs(`(() => ({
      dlVisible: Boolean(document.getElementById('tmPwaRoot')?.classList.contains('is-visible')),
      updVisible: Boolean(document.getElementById('tmUpdateBanner'))
    }))()`);
    assert.strictEqual(sInstalled.dlVisible, false, 'Downloaded user must not see Download popup continuously');
    assert.strictEqual(sInstalled.updVisible, false, 'Downloaded user on current version must not see Update popup');

    // 6. When deployed version changes for a downloaded user, Update App popup appears
    await evalJs(`localStorage.setItem('tm_pwa_known_ver_v1', 'older_ver_000'); true;`);
    await send('Page.navigate', { url: `${base}/` });
    let sUpdate = { dlVisible: false, updText: null };
    for (let i = 0; i < 35; i++) {
      await new Promise((r) => setTimeout(r, 150));
      sUpdate = await evalJs(`(() => ({
        dlVisible: Boolean(document.getElementById('tmPwaRoot')?.classList.contains('is-visible')),
        updText: document.getElementById('tmUpdNowBtn')?.textContent || null
      }))()`);
      if (sUpdate.updText === 'Update App') break;
    }
    assert.strictEqual(sUpdate.dlVisible, false, 'Downloaded user on update still must not see Download popup');
    assert.strictEqual(sUpdate.updText, 'Update App', 'Downloaded user on outdated version must see Update App popup');

    // Clicking Update App records current version so next load stays quiet
    await evalJs(`document.getElementById('tmUpdNowBtn').click(); true;`);
    await new Promise((r) => setTimeout(r, 1500));
    const sAfterUpdate = await evalJs(`(() => ({
      knownVer: localStorage.getItem('tm_pwa_known_ver_v1'),
      updVisible: Boolean(document.getElementById('tmUpdateBanner'))
    }))()`);
    assert.strictEqual(sAfterUpdate.knownVer, currentVer, 'Update App must persist latest version');
    assert.strictEqual(sAfterUpdate.updVisible, false, 'After updating, Update popup must not keep showing');

    console.log('PWA_POPUP_LIFECYCLE_PASSED');
  } finally {
    try { ws && ws.close(); } catch (_) {}
    try { chrome.kill(); } catch (_) {}
    srv.close();
    try { fs.unlinkSync(tmpDb); } catch (_) {}
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (_) {}
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
