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

    // 2. Non-homepage pages must NOT show Download App popup even for a fresh visitor
    await send('Page.navigate', { url: `${base}/smart-tour-booking` });
    await new Promise((r) => setTimeout(r, 1200));
    const sNonHome1 = await evalJs(`document.getElementById('tmPwaRoot')?.classList.contains('is-visible') || false`);
    assert.strictEqual(sNonHome1, false, 'Non-homepage (/smart-tour-booking) must not show Download App popup');

    await send('Page.navigate', { url: `${base}/login` });
    await new Promise((r) => setTimeout(r, 1200));
    const sNonHome2 = await evalJs(`document.getElementById('tmPwaRoot')?.classList.contains('is-visible') || false`);
    assert.strictEqual(sNonHome2, false, 'Non-homepage (/login) must not show Download App popup');

    // 3. New visitor sees Download App popup ONCE on marketplace homepage (no Update popup) with crisp loaded PWA logo
    await send('Page.navigate', { url: `${base}/` });
    let s1 = null;
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 150));
      s1 = await evalJs(`(() => {
        const icon = document.querySelector('#tmPwaRoot .tm-pwa-icon');
        return {
          dlVisible: document.getElementById('tmPwaRoot')?.classList.contains('is-visible') || false,
          updVisible: Boolean(document.getElementById('tmUpdateBanner')),
          iconLoaded: Boolean(icon && icon.complete && icon.naturalWidth === 192 && icon.naturalHeight === 192),
          promptShownFlag: localStorage.getItem('tm_pwa_prompt_dismissed_v2')
        };
      })()`);
      if (s1 && s1.dlVisible && s1.iconLoaded) break;
    }
    assert.strictEqual(s1.dlVisible, true, 'Fresh visitor on marketplace homepage must see Download App popup');
    assert.strictEqual(s1.updVisible, false, 'Fresh visitor must not see Update popup');
    assert.strictEqual(s1.iconLoaded, true, 'Download App popup must render 192x192 PWA app logo cleanly');
    assert.ok(Number(s1.promptShownFlag) > 0, 'Showing Download App popup once must persist tm_pwa_prompt_dismissed_v2');

    // 4. Reloading homepage without clicking Not Now must NOT show Download App popup again
    await send('Page.navigate', { url: `${base}/` });
    await new Promise((r) => setTimeout(r, 1200));
    const sReloadAfterShown = await evalJs(`document.getElementById('tmPwaRoot')?.classList.contains('is-visible') || false`);
    assert.strictEqual(sReloadAfterShown, false, 'Reloading homepage after popup was already shown once must not re-show it');

    // 5. Clicking Not Now after clearing only prompt-shown flag still records dismissal permanently across reload
    await evalJs(`(() => {
      localStorage.removeItem('tm_pwa_prompt_dismissed_v2');
      document.cookie = 'tm_pwa_prompt_shown=; path=/; max-age=0';
      return true;
    })()`);
    await send('Page.navigate', { url: `${base}/` });
    let sShownAgain = false;
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 150));
      sShownAgain = await evalJs(`document.getElementById('tmPwaRoot')?.classList.contains('is-visible') || false`);
      if (sShownAgain) break;
    }
    assert.strictEqual(sShownAgain, true, 'Fresh visitor without prompt flag sees popup on homepage');
    await evalJs(`document.getElementById('tmPwaLaterBtn').click(); true;`);
    const sDismissed = await evalJs(`document.getElementById('tmPwaRoot').classList.contains('is-visible')`);
    assert.strictEqual(sDismissed, false, 'Not Now must dismiss popup on current view');

    await send('Page.navigate', { url: `${base}/` });
    await new Promise((r) => setTimeout(r, 1200));
    const sRevisit = await evalJs(`document.getElementById('tmPwaRoot')?.classList.contains('is-visible') || false`);
    assert.strictEqual(sRevisit, false, 'Visitor who dismissed Download popup must never see it again on reload');

    // 6. Already-installed user (non-standalone browser tab, even if beforeinstallprompt fires) must NEVER lose installed mark or see Download popup
    await evalJs(`(() => {
      localStorage.removeItem('tm_pwa_prompt_shown_v1');
      document.cookie = 'tm_pwa_prompt_shown=; path=/; max-age=0';
      localStorage.setItem('tm_pwa_installed_v2', '1');
      return true;
    })()`);
    await send('Page.navigate', { url: `${base}/` });
    await new Promise((r) => setTimeout(r, 1200));
    const sAlreadyInstalledTab = await evalJs(`(() => {
      window.dispatchEvent(new Event('beforeinstallprompt'));
      return {
        dlVisible: Boolean(document.getElementById('tmPwaRoot')?.classList.contains('is-visible')),
        installedFlag: localStorage.getItem('tm_pwa_installed_v2'),
        welcomeVisible: Boolean(document.getElementById('tmPwaWelcome'))
      };
    })()`);
    assert.strictEqual(sAlreadyInstalledTab.dlVisible, false, 'Already-installed user must never see Download popup even if beforeinstallprompt fires');
    assert.strictEqual(sAlreadyInstalledTab.installedFlag, '1', 'Installed mark must remain permanently recorded');
    assert.strictEqual(sAlreadyInstalledTab.welcomeVisible, false, 'Regular browser tab must not auto-play PWA welcome overlay');

    // 7. Downloaded/installed PWA (standalone mode) plays the welcome animation once on launch, then sees neither Download nor Update popup
    await send('Page.addScriptToEvaluateOnNewDocument', {
      source: "Object.defineProperty(navigator, 'standalone', { get: () => true, configurable: true });"
    });
    await evalJs(`(() => {
      sessionStorage.removeItem('tm_pwa_welcome_played_v1');
      localStorage.setItem('tm_pwa_installed_v2', '1');
      localStorage.setItem('tm_pwa_known_ver_v1', ${JSON.stringify(currentVer)});
      return true;
    })()`);
    await send('Page.navigate', { url: `${base}/` });
    let sWelcome = null;
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 120));
      sWelcome = await evalJs(`(() => {
        const w = document.getElementById('tmPwaWelcome');
        const v = document.getElementById('tmPwaWelcomeVideo');
        const m = document.getElementById('tmPwaWelcomeMedia');
        return {
          exists: Boolean(w),
          loaded: Boolean((v && v.readyState >= 1 && v.videoWidth > 0) || (m && m.complete && m.naturalWidth > 0)),
          srcOk: Boolean((v && v.getAttribute('src') === '/assets/pwa-welcome.mp4') || (m && m.getAttribute('src') === '/assets/pwa-welcome.gif')),
          sessionFlag: sessionStorage.getItem('tm_pwa_welcome_played_v1')
        };
      })()`);
      if (sWelcome && sWelcome.exists && sWelcome.loaded) break;
    }
    assert.strictEqual(sWelcome.exists, true, 'Standalone PWA launch must show welcome overlay');
    assert.strictEqual(sWelcome.srcOk, true, 'PWA welcome overlay must play /assets/pwa-welcome.mp4');
    assert.strictEqual(sWelcome.loaded, true, 'PWA welcome media must load cleanly');
    assert.strictEqual(sWelcome.sessionFlag, '1', 'PWA welcome must record session playback flag');

    await evalJs(`document.getElementById('tmPwaWelcomeSkip').click(); true;`);
    await new Promise((r) => setTimeout(r, 600));
    const sWelcomeAfterSkip = await evalJs(`Boolean(document.getElementById('tmPwaWelcome'))`);
    assert.strictEqual(sWelcomeAfterSkip, false, 'Clicking Skip must remove PWA welcome overlay');

    await send('Page.navigate', { url: `${base}/` });
    await new Promise((r) => setTimeout(r, 1400));
    const sInstalled = await evalJs(`(() => {
      const shell = document.getElementById('tmPwaAppShell');
      const featuredCard = shell ? shell.querySelector('.tma-service-card.is-featured') : null;
      const featuredText = featuredCard ? featuredCard.innerText : '';
      return {
        welcomeVisible: Boolean(document.getElementById('tmPwaWelcome')),
        dlVisible: Boolean(document.getElementById('tmPwaRoot')?.classList.contains('is-visible')),
        updVisible: Boolean(document.getElementById('tmUpdateBanner')),
        appShellVisible: Boolean(shell && document.body.classList.contains('tm-pwa-app-active')),
        navCount: shell ? shell.querySelectorAll('.tma-nav-btn').length : 0,
        smartHotelUnderAutoPlanner: featuredText.includes('Auto Tour Planner') && featuredText.includes('Smart Hotel Booking')
      };
    })()`);
    assert.strictEqual(sInstalled.welcomeVisible, false, 'PWA welcome must not replay on same-session navigation');
    assert.strictEqual(sInstalled.dlVisible, false, 'Downloaded user must not see Download popup continuously');
    assert.strictEqual(sInstalled.updVisible, false, 'Downloaded user on current version must not see Update popup');
    assert.strictEqual(sInstalled.appShellVisible, true, 'Standalone PWA must render the TripMozy PWA mobile app shell');
    assert.strictEqual(sInstalled.navCount, 5, 'PWA app shell must render 5 bottom navigation tabs');
    assert.strictEqual(sInstalled.smartHotelUnderAutoPlanner, true, 'Smart Hotel Booking must appear under Auto Tour Planner');

    // Verify AI Trip Planner opens natively inside the PWA app shell
    await evalJs(`document.getElementById('tmaAiQuickBtn').click(); true;`);
    await new Promise((r) => setTimeout(r, 700));
    const sAiOpen = await evalJs(`(() => {
      const pane = document.querySelector('[data-tma-pane="ai-planner"]');
      const frame = document.getElementById('tmaAiPlannerFrame');
      return {
        paneActive: Boolean(pane && pane.classList.contains('is-active')),
        frameSrc: frame ? frame.getAttribute('src') : null
      };
    })()`);
    assert.strictEqual(sAiOpen.paneActive, true, 'Clicking AI Trip Planner must open in-app AI Planner pane');
    assert.strictEqual(sAiOpen.frameSrc, '/ai-trip-planner/', 'In-app AI Planner pane must load /ai-trip-planner/');

    // 8. When deployed version changes for a downloaded user, Update App popup appears
    await evalJs(`localStorage.setItem('tm_pwa_known_ver_v1', 'older_ver_000'); true;`);
    await send('Page.navigate', { url: `${base}/` });
    await new Promise((r) => setTimeout(r, 1500));
    const sUpdate = await evalJs(`(() => ({
      dlVisible: Boolean(document.getElementById('tmPwaRoot')?.classList.contains('is-visible')),
      updText: document.getElementById('tmUpdNowBtn')?.textContent || null
    }))()`);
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
