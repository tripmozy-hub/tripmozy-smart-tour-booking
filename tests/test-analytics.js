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

const repoRoot = path.resolve(__dirname, '..');
const tmpDb = path.join(os.tmpdir(), `tripmozy-analytics-${Date.now()}.db`);
fs.copyFileSync(path.join(repoRoot, 'tripmozy.db'), tmpDb);
process.env.DATABASE_FILE = tmpDb;

const { hashPasswordScrypt } = require('../src/security/secrets');
const app = require('../server');

async function getAdminToken(base) {
  const testAdminHash = hashPasswordScrypt('StrongTestAdmin!2026');
  app.db.execute("DELETE FROM admin_credentials WHERE LOWER(email) = 'tripmozy@gmail.com'");
  app.db.execute("INSERT INTO admin_credentials (id, email, password_hash, role) VALUES (?, 'tripmozy@gmail.com', ?, 'admin')", [app.db.uuid(), testAdminHash]);
  app.db.execute("UPDATE user_profiles SET password_hash = ? WHERE LOWER(email) = 'tripmozy@gmail.com'", [testAdminHash]);

  const res = await fetch(`${base}/api/auth/admin-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: 'tripmozy@gmail.com', password: 'StrongTestAdmin!2026' })
  });
  const j = await res.json();
  assert.strictEqual(res.status, 200, 'Admin login should succeed');
  if (j.sessionToken) return j.sessionToken;
  if (j.mfaRequired && j.otpCode) {
    const mfaRes = await fetch(`${base}/api/auth/admin-mfa-verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ challengeToken: j.challengeToken, otpCode: j.otpCode })
    });
    const mfaJson = await mfaRes.json();
    assert.ok(mfaJson.sessionToken, 'Admin MFA sessionToken expected');
    return mfaJson.sessionToken;
  }
  throw new Error('Admin login failed: ' + JSON.stringify(j));
}

(async () => {
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;

  try {
    const adminToken = await getAdminToken(base);

    // 1. Public analytics config endpoint
    const cfgRes = await fetch(`${base}/api/analytics/config`);
    assert.strictEqual(cfgRes.status, 200);
    const cfg = await cfgRes.json();
    assert.strictEqual(cfg.firstPartyEnabled, true);

    // 2. RBAC: Unauthenticated & non-admin blocked from /api/admin/analytics/*
    const unauthSum = await fetch(`${base}/api/admin/analytics/summary`);
    assert.strictEqual(unauthSum.status, 401);
    const unauthRt = await fetch(`${base}/api/admin/analytics/realtime`);
    assert.strictEqual(unauthRt.status, 401);
    const unauthCsv = await fetch(`${base}/api/admin/analytics/export.csv`);
    assert.strictEqual(unauthCsv.status, 401);

    // 3. Respect DNT: 1 and consentStatus: 'denied'
    const dntRes = await fetch(`${base}/api/analytics/collect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', DNT: '1' },
      body: JSON.stringify({
        events: [{ eventName: 'page_view', visitorId: 'vis-dnt-1', sessionId: 'ses-dnt-1', pagePath: '/' }]
      })
    });
    assert.strictEqual(dntRes.status, 202);
    assert.strictEqual((await dntRes.json()).accepted, 0);

    const deniedRes = await fetch(`${base}/api/analytics/collect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        events: [{ eventName: 'page_view', visitorId: 'vis-opt-1', sessionId: 'ses-opt-1', pagePath: '/', consentStatus: 'denied' }]
      })
    });
    assert.strictEqual(deniedRes.status, 202);
    assert.strictEqual((await deniedRes.json()).accepted, 0);

    // 4. Website traffic + UTM attribution + sensitive param stripping + admin exclusion + rapid refresh deduplication
    const webCollect = await fetch(`${base}/api/analytics/collect`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/120.0.0.0 Safari/537.36',
        'x-vercel-ip-country': 'IN',
        'x-vercel-ip-country-region': 'WB',
        'x-vercel-ip-city': 'Kolkata'
      },
      body: JSON.stringify({
        events: [
          {
            eventName: 'page_view',
            visitorId: 'vis-web-100',
            sessionId: 'ses-web-100',
            pagePath: '/smart-tour-booking?destination=Kashmir&token=SECRET_TOKEN_XYZ&otp=123456',
            pageTitle: 'Commissioning Studio',
            utmSource: 'google',
            utmMedium: 'cpc',
            utmCampaign: 'winter_kashmir',
            applicationSource: 'website'
          },
          // Rapid duplicate page_view for same session & sanitized path -> must be deduplicated
          {
            eventName: 'page_view',
            visitorId: 'vis-web-100',
            sessionId: 'ses-web-100',
            pagePath: '/smart-tour-booking?destination=Kashmir',
            pageTitle: 'Commissioning Studio',
            applicationSource: 'website'
          },
          // Internal admin traffic -> must be excluded
          {
            eventName: 'page_view',
            visitorId: 'vis-admin-1',
            sessionId: 'ses-admin-1',
            pagePath: '/admin',
            applicationSource: 'website'
          },
          // Booking funnel events
          { eventName: 'booking_page_viewed', visitorId: 'vis-web-100', sessionId: 'ses-web-100', pagePath: '/smart-tour-booking?destination=Kashmir', applicationSource: 'website' },
          { eventName: 'search_initiated', visitorId: 'vis-web-100', sessionId: 'ses-web-100', pagePath: '/smart-tour-booking?destination=Kashmir', applicationSource: 'website' },
          { eventName: 'booking_form_started', visitorId: 'vis-web-100', sessionId: 'ses-web-100', pagePath: '/smart-tour-booking?destination=Kashmir', applicationSource: 'website' },
          { eventName: 'booking_submitted', visitorId: 'vis-web-100', sessionId: 'ses-web-100', pagePath: '/smart-tour-booking?destination=Kashmir', applicationSource: 'website' },
          { eventName: 'payment_initiated', visitorId: 'vis-web-100', sessionId: 'ses-web-100', pagePath: '/smart-tour-booking?destination=Kashmir', applicationSource: 'website' },
          { eventName: 'payment_successful', visitorId: 'vis-web-100', sessionId: 'ses-web-100', pagePath: '/smart-tour-booking?destination=Kashmir', applicationSource: 'website' },
          { eventName: 'booking_confirmed', visitorId: 'vis-web-100', sessionId: 'ses-web-100', pagePath: '/smart-tour-booking?destination=Kashmir', applicationSource: 'website' }
        ]
      })
    });
    assert.strictEqual(webCollect.status, 202);
    const webCollectJson = await webCollect.json();
    assert.strictEqual(webCollectJson.accepted, 8, '1 initial page_view + 7 funnel events accepted; 1 dup + 1 admin skipped');
    assert.strictEqual(webCollectJson.skipped, 2);

    // 5. PWA traffic + Returning visitor on same visitorId with new session
    const pwaCollect = await fetch(`${base}/api/analytics/collect`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1',
        'x-vercel-ip-country': 'IN',
        'x-vercel-ip-city': 'Mumbai'
      },
      body: JSON.stringify({
        events: [
          {
            eventName: 'page_view',
            visitorId: 'vis-web-100',
            sessionId: 'ses-pwa-200',
            pagePath: '/pwa/trekkings',
            pageTitle: 'TripMozy App · trekkings',
            applicationSource: 'pwa',
            engagementMs: 12500
          },
          {
            eventName: 'page_view',
            visitorId: 'vis-pwa-300',
            sessionId: 'ses-pwa-300',
            pagePath: '/pwa/home',
            pageTitle: 'TripMozy App · home',
            referrer: 'https://instagram.com/tripmozy',
            applicationSource: 'pwa'
          }
        ]
      })
    });
    assert.strictEqual(pwaCollect.status, 202);
    assert.strictEqual((await pwaCollect.json()).accepted, 2);

    // 6. Verify summary report metrics, deduplication, date filters, funnel, locations & top pages
    const sumRes = await fetch(`${base}/api/admin/analytics/summary?range=today&granularity=daily`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    if (sumRes.status !== 200) throw new Error('Summary failed: ' + sumRes.status + ' ' + (await sumRes.text()));
    const rep = (await sumRes.json()).report;
    assert.ok(rep && rep.metrics);
    assert.strictEqual(rep.metrics.uniqueVisitorsToday.value, 2, 'vis-web-100 + vis-pwa-300 = 2 unique visitors');
    assert.strictEqual(rep.metrics.totalVisitorsToday.value, 3, '3 sessions today');
    assert.strictEqual(rep.metrics.totalPageViewsToday.value, 3, '3 deduplicated page views');
    assert.strictEqual(rep.metrics.newVisitors.value, 2);
    assert.strictEqual(rep.metrics.returningVisitors.value, 1);

    // Verify sensitive tokens were stripped from topPages
    assert.strictEqual(rep.topPages.some(p => p.pagePath.includes('SECRET_TOKEN_XYZ') || p.pagePath.includes('123456')), false, 'Sensitive URL params must be stripped');
    assert.ok(rep.topPages.some(p => p.pagePath === '/pwa/trekkings'), 'PWA route tracked');
    assert.ok(rep.trafficSources.some(s => s.source === 'Paid Campaigns' && s.conversions >= 1), 'Paid Campaigns attributed');
    assert.ok(rep.trafficSources.some(s => s.source === 'Instagram'), 'Instagram referrer attributed');
    assert.ok(rep.locations.some(l => l.city === 'Kolkata') && rep.locations.some(l => l.city === 'Mumbai'));
    assert.strictEqual(rep.funnel.steps.find(s => s.step === 'booking_confirmed').sessions, 1);

    // 7. Real-time visitors endpoint
    const rtRes = await fetch(`${base}/api/admin/analytics/realtime`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.strictEqual(rtRes.status, 200);
    const rt = (await rtRes.json()).realtime;
    assert.strictEqual(rt.activeVisitors, 2);
    assert.strictEqual(rt.activeSessionsCount, 3);

    // 8. CSV export
    const csvRes = await fetch(`${base}/api/admin/analytics/export.csv?range=7d`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.strictEqual(csvRes.status, 200);
    const csvText = await csvRes.text();
    assert.ok(csvText.includes('TrafficSource,'));
    assert.ok(csvText.includes('Paid Campaigns'));

    console.log('ALL_VISITOR_ANALYTICS_TESTS_PASSED');
  } finally {
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    server.close();
    try { app.db.close(); } catch (_) {}
    try { fs.unlinkSync(tmpDb); } catch (_) {}
  }
  process.exit(0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
