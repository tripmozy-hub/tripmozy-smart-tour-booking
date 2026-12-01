process.env.DISABLE_REMOTE_SYNC = 'true';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert');

const repoRoot = path.resolve(__dirname, '..');
const tempDbPath = path.join(os.tmpdir(), `tripmozy-picker-test-${Date.now()}.db`);
fs.copyFileSync(path.join(repoRoot, 'tripmozy.db'), tempDbPath);
process.env.DATABASE_FILE = tempDbPath;

const app = require('../server');
const { AuthService } = require('../src/auth/auth-service');

async function main() {
  const srv = http.createServer(app);
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address();
  const base = `http://127.0.0.1:${port}`;

  const authService = new AuthService(app.db);
  const AMAN_VENDOR_ID = '2f9816f8-f5e9-4f65-bee1-4b378133da81';
  const GOA_VENDOR_ID = '4a123bc8-99ee-476c-83b9-7ae9dfad8a19';

  const amanToken = authService.generateSignedToken({
    userId: AMAN_VENDOR_ID,
    role: 'vendor',
    email: 'amanvishwakarma8016@gmail.com',
    phone: '+919876548016',
    displayName: 'Aman Vishwakarma',
    vendorId: AMAN_VENDOR_ID
  });

  const goaToken = authService.generateSignedToken({
    userId: GOA_VENDOR_ID,
    role: 'vendor',
    email: 'goa.expeditions@gmail.com',
    phone: '+919822154321',
    displayName: 'Carlos Fernandes',
    vendorId: GOA_VENDOR_ID
  });

  try {
    // 1. HTML defaults #fleetPickerWrap hidden on initial render
    const htmlRes = await fetch(`${base}/partner/dashboard`);
    assert.strictEqual(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.ok(html.includes('id="fleetPickerWrap" style="display:none;"'), 'Fleet picker must be hidden by default');
    assert.ok(html.includes("amanvishwakarma8016@gmail.com"), 'Dashboard must gate Fleet switcher to amanvishwakarma8016@gmail.com');

    // 2. Unauthenticated /api/vendor/list exposes no operator directory
    const unauthListRes = await fetch(`${base}/api/vendor/list`);
    assert.strictEqual(unauthListRes.status, 200);
    const unauthList = await unauthListRes.json();
    assert.strictEqual(unauthList.canSwitchVendors, false);
    assert.strictEqual(unauthList.vendors.length, 0);

    // 3. Another Tour Operator (Goa) only receives its own vendor row & cannot view Aman's dashboard
    const goaHeaders = { Authorization: `Bearer ${goaToken}` };
    const goaListRes = await fetch(`${base}/api/vendor/list`, { headers: goaHeaders });
    assert.strictEqual(goaListRes.status, 200);
    const goaList = await goaListRes.json();
    assert.strictEqual(goaList.canSwitchVendors, false, 'Non-Aman vendor must not have Fleet switcher enabled');
    assert.strictEqual(goaList.vendors.length, 1, 'Non-Aman vendor list must contain only its own row');
    assert.strictEqual(goaList.vendors[0].id, GOA_VENDOR_ID);

    const goaCrossInfo = await fetch(`${base}/api/vendor/info?vendorId=${AMAN_VENDOR_ID}`, { headers: goaHeaders });
    assert.strictEqual(goaCrossInfo.status, 403, 'Non-Aman vendor must be blocked from reading Aman info');

    const goaCrossReqs = await fetch(`${base}/api/vendor/requests?vendorId=${AMAN_VENDOR_ID}`, { headers: goaHeaders });
    assert.strictEqual(goaCrossReqs.status, 403, 'Non-Aman vendor must be blocked from reading Aman requests');

    const goaCrossUpdate = await fetch(`${base}/api/vendor/profile/update`, {
      method: 'POST',
      headers: { ...goaHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ vendorId: AMAN_VENDOR_ID, businessName: 'Hijacked' })
    });
    assert.strictEqual(goaCrossUpdate.status, 403, 'Non-Aman vendor must be blocked from updating Aman profile');

    const goaOwnInfo = await fetch(`${base}/api/vendor/info`, { headers: goaHeaders });
    assert.strictEqual(goaOwnInfo.status, 200);
    const goaOwnData = await goaOwnInfo.json();
    assert.strictEqual(goaOwnData.vendor.id, GOA_VENDOR_ID);

    // 4. Signed-in amanvishwakarma8016@gmail.com retains Fleet switcher access across all active operators
    const amanHeaders = { Authorization: `Bearer ${amanToken}` };
    const amanListRes = await fetch(`${base}/api/vendor/list`, { headers: amanHeaders });
    assert.strictEqual(amanListRes.status, 200);
    const amanList = await amanListRes.json();
    assert.strictEqual(amanList.canSwitchVendors, true, 'Aman must have Fleet switcher enabled');
    assert.ok(amanList.vendors.length > 1, 'Aman must see active operators in Fleet switcher');
    assert.strictEqual(amanList.vendors[0].id, AMAN_VENDOR_ID, 'Aman must be first in list');

    const amanSwitchInfo = await fetch(`${base}/api/vendor/info?vendorId=${GOA_VENDOR_ID}`, { headers: amanHeaders });
    assert.strictEqual(amanSwitchInfo.status, 200, 'Aman must be able to inspect other fleet operators via switcher');

    console.log('TEST PASSED: Vendor Fleet switcher & directory strictly isolated to amanvishwakarma8016@gmail.com.');
  } finally {
    srv.close();
    try { fs.unlinkSync(tempDbPath); } catch (_) {}
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
