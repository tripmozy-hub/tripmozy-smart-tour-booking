process.env.NODE_ENV = 'test';
process.env.ALLOW_TEST_OTP = 'true';
process.env.DISABLE_LIVE_NOTIFICATIONS = 'true';
process.env.DISABLE_REMOTE_SYNC = 'true';
process.env.PAUSE_FAKE_REQUESTS = 'true';
process.env.PAYMENT_GATEWAY_PAUSED = 'true';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert');
const { spawn } = require('node:child_process');

const repoRoot = path.resolve(__dirname, '..');
const tmpDb = path.join(os.tmpdir(), `tripmozy-pwa-flow-${Date.now()}.db`);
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
    this.runtimeExceptions = [];
    this.consoleErrors = [];
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', (evt) => {
      const msg = JSON.parse(evt.data);
      if (msg.method === 'Runtime.exceptionThrown') {
        const ex = msg.params?.exceptionDetails || {};
        this.runtimeExceptions.push(JSON.stringify({
          text: ex.text,
          url: ex.url,
          line: ex.lineNumber,
          col: ex.columnNumber,
          desc: ex.exception && (ex.exception.description || ex.exception.value)
        }));
      }
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
        this.consoleErrors.push((msg.params.args || []).map((a) => a.value || a.description || '').join(' '));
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

async function waitFor(cdp, expression, timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const v = await evalJs(cdp, expression);
    if (v) return v;
    await new Promise((r) => setTimeout(r, 150));
  }
  return null;
}

async function main() {
  const srv = http.createServer(app);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const { port } = srv.address();
  const base = `http://127.0.0.1:${port}`;

  const chromeBin = findChromePath();
  if (!chromeBin) {
    console.log('Chrome not installed — skipping browser E2E checks.');
    srv.close();
    try { fs.unlinkSync(tmpDb); } catch (_) {}
    return;
  }

  // Register a test customer over API for booking flow test
  const ts = Date.now();
  const email = `flow_${ts}@example.com`;
  const otpRes = await fetch(`${base}/api/auth/send-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mode: 'signup',
      role: 'customer',
      email,
      name: 'Flow Traveler',
      fullName: 'Flow Traveler',
      phone: '+919800012345',
      password: 'FlowPass!2026'
    })
  });
  const otpJson = await otpRes.json();
  const verRes = await fetch(`${base}/api/auth/verify-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      identifier: email,
      otpCode: otpJson.otpCode,
      role: 'customer',
      challengeToken: otpJson.challengeToken,
      password: 'FlowPass!2026'
    })
  });
  const verJson = await verRes.json();
  assert.ok(verJson.sessionToken, 'Customer sessionToken expected');

  // Mark demo consumed so interactive walkthrough doesn't block UI clicks
  await fetch(`${base}/api/customer/demo-consume`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${verJson.sessionToken}` },
    body: '{}'
  });

  const userDataDir = path.join(os.tmpdir(), `tm-pwa-flow-chrome-${ts}`);
  fs.mkdirSync(userDataDir, { recursive: true });
  const cdpPort = 19249;
  const chrome = spawn(chromeBin, [
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${userDataDir}`,
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    `${base}/?pwa-app=1`
  ], { stdio: 'ignore' });

  try {
    let wsUrl = null;
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 250));
      try {
        const list = await (await fetch(`http://127.0.0.1:${cdpPort}/json`)).json();
        const p = list.find((x) => x.type === 'page' && x.webSocketDebuggerUrl);
        if (p) { wsUrl = p.webSocketDebuggerUrl; break; }
      } catch (_) {}
    }
    assert.ok(wsUrl, 'Connected to Chrome DevTools');

    const cdp = new CDPClient(wsUrl);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 390, height: 844, deviceScaleFactor: 2, mobile: true
    });

    // 1. Verify unauthenticated PWA shows Sign In button & tapping Sign In opens Sign-In page directly
    const shellReady = await waitFor(cdp, `Boolean(document.getElementById('tmPwaAppShell') && document.getElementById('tmaAuthGate'))`);
    assert.ok(shellReady, 'PWA app shell and Sign-In overlay rendered');

    const initialLabel = await waitFor(cdp, `document.getElementById('tmaUserLabel')?.textContent`);
    assert.strictEqual(initialLabel, 'Sign In', 'Unauthenticated header pill shows Sign In');

    // Tapping Sign In pill must open #tmaAuthGate directly on the PWA without leaving the page
    await evalJs(cdp, `document.getElementById('tmaUserPill').click()`);
    const gateOpened = await waitFor(cdp, `document.body.classList.contains('tm-pwa-auth-locked')`);
    assert.strictEqual(gateOpened, true, 'Tapping Sign In opens in-PWA Sign-In page directly');

    // Sign in directly inside the PWA Sign-In screen
    await evalJs(cdp, `
      document.getElementById('tmaSigninEmail').value = ${JSON.stringify(email)};
      document.getElementById('tmaSigninPassword').value = 'FlowPass!2026';
      document.getElementById('tmaAuthForm').requestSubmit();
    `);
    const unlockedAfterLogin = await waitFor(cdp, `!document.body.classList.contains('tm-pwa-auth-locked')`, 8000);
    assert.strictEqual(unlockedAfterLogin, true, 'Signing in inside PWA unlocks the app');

    // Simulate PWA close & reopen (clear sessionStorage, reload) -> must remain signed in with profile icon!
    await evalJs(cdp, `sessionStorage.clear()`);
    await cdp.send('Page.reload', { ignoreCache: true });
    await waitFor(cdp, `Boolean(document.getElementById('tmPwaAppShell'))`);
    await new Promise((r) => setTimeout(r, 700));
    const stillUnlocked = await evalJs(cdp, `({
      locked: document.body.classList.contains('tm-pwa-auth-locked'),
      userLabel: document.getElementById('tmaUserLabel')?.textContent || ''
    })`);
    assert.strictEqual(stillUnlocked.locked, false, 'Signed-in user stays signed in on PWA reopen');
    assert.strictEqual(stillUnlocked.userLabel, 'Flow', 'Header shows signed-in traveler first name after reopen');

    // Tap Profile icon -> More -> Profile & Settings -> Edit Profile -> update address/contact/password -> persist!
    await evalJs(cdp, `document.getElementById('tmaUserPill').click()`);
    await waitFor(cdp, `document.querySelector('[data-tma-pane="more"]').classList.contains('is-active')`);
    await evalJs(cdp, `document.getElementById('tmaMoreProfileBtn').click()`);
    await waitFor(cdp, `document.querySelector('[data-tma-pane="app-settings"]').classList.contains('is-active')`);
    await evalJs(cdp, `document.getElementById('tmaAppSetProfileBtn').click()`);
    const profileActive = await waitFor(cdp, `document.querySelector('[data-tma-pane="profile"]').classList.contains('is-active')`);
    assert.strictEqual(profileActive, true, 'Tapping Profile icon while logged in opens Profile & Settings pane');

    await evalJs(cdp, `
      document.getElementById('tmaProfAddress').value = '22 Park Street';
      document.getElementById('tmaProfCity').value = 'Kolkata';
      document.getElementById('tmaProfPhone').value = '+919800012345';
      document.getElementById('tmaProfileForm').requestSubmit();
    `);
    const profSaved = await waitFor(cdp, `document.getElementById('tmaProfAlert')?.textContent.includes('saved')`, 5000);
    assert.strictEqual(profSaved, true, 'Profile address/contact details save cleanly');

    await evalJs(cdp, `
      document.getElementById('tmaProfCurrPass').value = 'FlowPass!2026';
      document.getElementById('tmaProfNewPass').value = 'FlowPassUpdated!2026';
      document.getElementById('tmaProfConfPass').value = 'FlowPassUpdated!2026';
      document.getElementById('tmaPasswordForm').requestSubmit();
    `);
    const passSaved = await waitFor(cdp, `document.getElementById('tmaPassAlert')?.textContent.includes('updated')`, 5000);
    assert.strictEqual(passSaved, true, 'Password update succeeds cleanly inside Profile pane');

    // Verify Sign Out resets header pill back to Sign In, then sign back in with updated password
    await evalJs(cdp, `document.getElementById('tmaProfLogoutBtn').click()`);
    const loggedOutLabel = await waitFor(cdp, `document.getElementById('tmaUserLabel')?.textContent === 'Sign In'`, 5000);
    assert.strictEqual(loggedOutLabel, true, 'Sign Out resets header back to Sign In');

    await evalJs(cdp, `document.getElementById('tmaUserPill').click()`);
    await waitFor(cdp, `document.body.classList.contains('tm-pwa-auth-locked')`);
    await evalJs(cdp, `
      document.getElementById('tmaSigninEmail').value = ${JSON.stringify(email)};
      document.getElementById('tmaSigninPassword').value = 'FlowPassUpdated!2026';
      document.getElementById('tmaAuthForm').requestSubmit();
    `);
    await waitFor(cdp, `!document.body.classList.contains('tm-pwa-auth-locked')`, 8000);

    // 2. Click Vacation Escape card -> full catalog -> detail -> booking -> TMVAC confirmed -> View My Trips -> Cancel
    await evalJs(cdp, `document.querySelector('.tma-service-card[data-tma-tab="vacation-escape"]').click()`);
    const vacInfo = await evalJs(cdp, `({
      active: document.querySelector('[data-tma-pane="vacation-escape"]').classList.contains('is-active'),
      cards: document.querySelectorAll('#tmaVacationList .tma-place-card').length,
      firstPkgId: document.querySelector('#tmaVacationList .tma-place-card')?.getAttribute('data-vac-pkg-id') || ''
    })`);
    assert.strictEqual(vacInfo.active, true, 'Vacation Escape catalog pane must become active');
    assert.ok(vacInfo.cards >= 8, 'Must list curated vacation packages');

    // Filter by Beach and open Andaman Paradise detail screen
    await evalJs(cdp, `document.querySelector('#tmaVacFilters [data-vac-cat="Beach"]').click()`);
    const beachPkgCount = await evalJs(cdp, `document.querySelectorAll('#tmaVacationList .tma-place-card').length`);
    assert.ok(beachPkgCount >= 3, 'Beach filter shows beach vacation packages');

    await evalJs(cdp, `document.querySelector('#tmaVacationList .tma-place-card[data-vac-pkg-id="andaman-paradise"]').click()`);
    const detActive = await waitFor(cdp, `document.querySelector('[data-tma-pane="vacation-detail"]').classList.contains('is-active')`);
    assert.strictEqual(detActive, true, 'Package Detail screen opens');

    await evalJs(cdp, `document.getElementById('tmaVacBookPkgBtn').click()`);
    const bookFormActive = await waitFor(cdp, `document.querySelector('[data-tma-pane="vacation-booking"]').classList.contains('is-active')`);
    assert.strictEqual(bookFormActive, true, 'Vacation Booking form opens');

    await evalJs(cdp, `
      document.getElementById('tmaVacAge').value = '28';
      document.getElementById('tmaVacPickup').value = '22 Park Street, Kolkata';
      document.getElementById('tmaVacSpecial').value = 'Ocean view cottage preferred';
      document.getElementById('tmaVacBookingForm').requestSubmit();
    `);
    const vacRef = await waitFor(cdp, `
      document.querySelector('[data-tma-pane="vacation-confirmed"]').classList.contains('is-active')
        ? document.getElementById('tmaVacConfRef')?.textContent
        : null
    `, 8000);
    assert.ok(vacRef && vacRef.startsWith('TMVAC'), `Confirmed screen must show TMVAC reference, got: ${vacRef}`);

    // Click View My Trips -> verify booking shows with Cancel Booking button
    await evalJs(cdp, `document.getElementById('tmaVacViewTripsBtn').click()`);
    const myTripCancelVisible = await waitFor(cdp, `
      document.querySelector('[data-tma-pane="trips"]').classList.contains('is-active')
        && Boolean(document.querySelector('#tmaMyTripsList [data-cancel-vac-id]'))
    `, 6000);
    assert.strictEqual(myTripCancelVisible, true, 'Vacation booking appears in My Trips with Cancel Booking control');

    await evalJs(cdp, `document.querySelector('[data-tma-pane="trips"] button[data-tma-tab="home"], .tma-nav-btn[data-tma-tab="home"]').click()`);
    const homeBack1 = await evalJs(cdp, `document.querySelector('[data-tma-pane="home"]').classList.contains('is-active')`);
    assert.strictEqual(homeBack1, true, 'Returns cleanly to home');

    // 3. Verify Cab Service & Travel Booking route to dedicated pages (not Auto Tour Planner)
    const dedicatedLinks = await evalJs(cdp, `({
      cabHref: document.querySelector('.tma-service-card[data-tma-href="/cab-service?pwa=1"] a')?.getAttribute('href') || '',
      travelHref: document.querySelector('.tma-service-card[data-tma-href="/travel-booking?pwa=1"] a')?.getAttribute('href') || ''
    })`);
    assert.ok(dedicatedLinks.cabHref.startsWith('/cab-service'), 'Cab Service card must open dedicated /cab-service page');
    assert.ok(dedicatedLinks.travelHref.startsWith('/travel-booking'), 'Travel card must open dedicated /travel-booking page');

    // 4. Open Popular Destinations -> verify 12 places & filter chips
    await evalJs(cdp, `document.querySelector('button[data-tma-tab="popular-destinations"]').click()`);
    const allDestCount = await evalJs(cdp, `document.querySelectorAll('#tmaAllDestList .tma-place-card').length`);
    assert.strictEqual(allDestCount, 12, 'Must show 12 popular destinations in India');

    await evalJs(cdp, `document.querySelector('#tmaDestFilters [data-dest-cat="beaches"]').click()`);
    const beachesCount = await evalJs(cdp, `document.querySelectorAll('#tmaAllDestList .tma-place-card').length`);
    assert.strictEqual(beachesCount, 3, 'Beaches filter must show 3 beach destinations');

    // 5. Navigate to Tour Registration page via Goa Vacation link (no re-login needed!)
    const goaHref = await evalJs(cdp, `document.querySelector('#tmaAllDestList a.tma-pill-cta')?.getAttribute('href')`);
    assert.ok(goaHref.includes('/smart-tour-booking?destination=Goa'));

    await cdp.send('Page.navigate', { url: `${base}/smart-tour-booking?destination=Goa&theme=vacation&nights=4&budget=38000&pwa=1` });
    await waitFor(cdp, `window.location.pathname === '/smart-tour-booking' && Boolean(document.getElementById('backToPwaAppBtn'))`);
    const pwaStudioAuthState = await evalJs(cdp, `({
      hasBackToApp: Boolean(document.getElementById('backToPwaAppBtn')),
      authText: (document.getElementById('authHeaderItem')?.innerText || '').trim(),
      noticeHidden: getComputedStyle(document.getElementById('guestContactNotice')).display === 'none',
      hintHidden: getComputedStyle(document.getElementById('authSubmitHint')).display === 'none'
    })`);
    assert.strictEqual(pwaStudioAuthState.hasBackToApp, true, 'PWA Auto Tour Planner must show Back to App button');
    assert.strictEqual(pwaStudioAuthState.authText.includes('Sign In'), false, 'PWA Auto Tour Planner must not show Sign In');
    assert.strictEqual(pwaStudioAuthState.authText.includes('Sign Out'), false, 'PWA Auto Tour Planner must not show Sign Out');
    assert.strictEqual(pwaStudioAuthState.noticeHidden, true, 'PWA Auto Tour Planner must hide sign-in notice');
    assert.strictEqual(pwaStudioAuthState.hintHidden, true, 'PWA Auto Tour Planner must hide sign-in submit hint');
    const signedInOnStudio = await waitFor(cdp, `document.getElementById('guestName')?.value === 'Flow Traveler'`, 5000);
    assert.strictEqual(signedInOnStudio, true, 'Tour studio automatically recognizes signed-in PWA traveler without re-login');

    const prefillState = await evalJs(cdp, `({
      dest: document.getElementById('destination').value,
      nights: document.getElementById('nightsDisplay').value,
      budget: document.getElementById('budgetDisplay').textContent,
      bannerVisible: document.getElementById('studioContextBanner').style.display === 'block',
      itineraryHiddenInitially: document.getElementById('itineraryDetailsBox').style.display === 'none'
    })`);
    assert.strictEqual(prefillState.dest, 'Goa');
    assert.ok(prefillState.nights.includes('4 Nights'), 'Duration pre-filled from nights param');
    assert.strictEqual(prefillState.bannerVisible, true, 'Context banner shown');
    assert.strictEqual(prefillState.itineraryHiddenInitially, true, 'Itinerary box starts hidden when No selected');

    // Toggle Yes itinerary -> visible
    await evalJs(cdp, `
      document.getElementById('hasItineraryYes').click();
    `);
    const itinVisible = await evalJs(cdp, `document.getElementById('itineraryDetailsBox').style.display === 'block'`);
    assert.strictEqual(itinVisible, true, 'Itinerary textarea shows when Yes clicked');

    // Toggle back to No itinerary & fill name, age, city, duration, persons, email, phone -> submit
    await evalJs(cdp, `
      document.getElementById('hasItineraryNo').click();
      document.getElementById('numRooms').value = '1';
      document.getElementById('numAdults').value = '3';
      document.getElementById('guestName').value = 'Flow Traveler';
      document.getElementById('guestAge').value = '29';
      document.getElementById('departureCity').value = 'Kolkata';
      document.getElementById('guestEmail').value = ${JSON.stringify(email)};
      document.getElementById('guestPhone').value = '9800012345';
      document.getElementById('termsAccept').checked = true;
      document.getElementById('tourRequestForm').requestSubmit();
    `);

    // Wait for result card and redirect URL to /booking
    const redirectHref = await waitFor(cdp, `(() => {
      const btn = document.getElementById('viewOffersBtn');
      const rc = document.getElementById('resultCard');
      if (rc && rc.style.display === 'block' && btn && btn.getAttribute('href')?.includes('/booking')) {
        return btn.getAttribute('href');
      }
      if (window.location.pathname === '/booking') return window.location.pathname + window.location.search;
      return null;
    })()`, 10000);
    assert.ok(redirectHref && redirectHref.includes('/booking'), 'Submission creates request & links to /booking payment portal');

    // Navigate directly to /booking target and verify 30% advance + Contact TripMozy less than 30% + traveler brief
    const fullBookingUrl = redirectHref.startsWith('http') ? redirectHref : `${base}${redirectHref}`;
    await cdp.send('Page.navigate', { url: fullBookingUrl });
    const bookingText = await waitFor(cdp, `(() => {
      const txt = document.getElementById('app')?.innerText || '';
      return txt.includes('Want to pay less than 30% advance?') ? txt : null;
    })()`, 10000);
    assert.ok(bookingText, 'Booking payment portal must display less-than-30% Contact TripMozy option');
    assert.ok(bookingText.includes('City: Kolkata') && bookingText.includes('Age: 29'), 'City & Age brief must render on portal');

    // Assert zero runtime exceptions & zero console errors
    assert.deepStrictEqual(cdp.runtimeExceptions, [], `Unexpected JS runtime exceptions: ${cdp.runtimeExceptions.join('; ')}`);
    const nonNetworkConsoleErrors = cdp.consoleErrors.filter((m) => !m.includes('Failed to load resource'));
    assert.deepStrictEqual(nonNetworkConsoleErrors, [], `Unexpected console errors: ${nonNetworkConsoleErrors.join('; ')}`);

    cdp.close();
    console.log('PWA_SECTIONS_REGISTRATION_AND_PAYMENT_FLOW_PASSED');
  } finally {
    try { chrome.kill('SIGTERM'); } catch (_) {}
    srv.close();
    await new Promise((r) => setTimeout(r, 250));
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (_) {}
    try { fs.unlinkSync(tmpDb); } catch (_) {}
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('TEST FAILED:', err);
    process.exit(1);
  });
