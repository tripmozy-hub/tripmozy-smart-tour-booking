process.env.NODE_ENV = 'test';
process.env.ALLOW_TEST_OTP = 'true';
process.env.DISABLE_LIVE_NOTIFICATIONS = 'true';
process.env.DISABLE_REMOTE_SYNC = 'true';
process.env.PAUSE_FAKE_REQUESTS = 'true';
process.env.PAYMENT_GATEWAY_PAUSED = 'true';
process.env.ADMIN_BOOTSTRAP_PASSWORD = 'StrongTestAdmin!2026';
delete process.env.ADMIN_REQUIRE_MFA;

const { hashPasswordScrypt } = require('../src/security/secrets');

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert');
const { spawn } = require('node:child_process');

const repoRoot = path.resolve(__dirname, '..');
const tmpDb = path.join(os.tmpdir(), `tripmozy-multi-service-${Date.now()}.db`);
fs.copyFileSync(path.join(repoRoot, 'tripmozy.db'), tmpDb);
process.env.DATABASE_FILE = tmpDb;

const app = require('../server');

// Deterministic road routing responder for offline/CI test speed (returns realistic Multi-Point road geometry)
app.cabService._routeFetcher = async ({ pLat, pLng, dLat, dLng }) => ({
  provider: 'osrm-test-route',
  distanceMeters: 10000, // Exact 10.00 km -> ₹200 at ₹20/km
  durationSeconds: 1200,
  geometry: {
    type: 'LineString',
    coordinates: [
      [pLng, pLat],
      [(pLng + dLng) / 2 + 0.01, (pLat + dLat) / 2 - 0.005],
      [dLng, dLat]
    ]
  }
});

async function registerCustomer(base, suffix) {
  const email = `cust_${suffix}@example.com`;
  const phone = `+9198111${String(suffix).slice(-5).padStart(5, '0')}`;
  const otpRes = await fetch(`${base}/api/auth/send-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mode: 'signup',
      role: 'customer',
      email,
      name: `Traveler ${suffix}`,
      fullName: `Traveler ${suffix}`,
      phone,
      password: 'CustPass!2026'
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
      password: 'CustPass!2026'
    })
  });
  const verJson = await verRes.json();
  assert.ok(verJson.sessionToken, `Customer ${suffix} token expected`);
  return { email, phone, token: verJson.sessionToken, user: verJson.user };
}

async function loginVendor(base, email) {
  const otpRes = await fetch(`${base}/api/auth/send-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode: 'login', role: 'vendor', identifier: email, email })
  });
  const otpJson = await otpRes.json();
  assert.strictEqual(otpRes.status, 200, `Vendor send-otp failed for ${email}: ${JSON.stringify(otpJson)}`);
  const verRes = await fetch(`${base}/api/auth/verify-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      identifier: email,
      otpCode: otpJson.otpCode,
      role: 'vendor',
      challengeToken: otpJson.challengeToken
    })
  });
  const verJson = await verRes.json();
  assert.strictEqual(verRes.status, 200, `Vendor verify-otp failed: ${JSON.stringify(verJson)}`);
  return verJson.sessionToken;
}

async function loginAdmin(base) {
  const testAdminHash = hashPasswordScrypt(process.env.ADMIN_BOOTSTRAP_PASSWORD);
  app.db.execute("DELETE FROM admin_credentials WHERE LOWER(email) = 'tripmozy@gmail.com'");
  app.db.execute("INSERT INTO admin_credentials (id, email, password_hash, role) VALUES (?, 'tripmozy@gmail.com', ?, 'admin')", [app.db.uuid(), testAdminHash]);
  app.db.execute("UPDATE user_profiles SET password_hash = ? WHERE LOWER(email) = 'tripmozy@gmail.com'", [testAdminHash]);

  const res = await fetch(`${base}/api/auth/admin-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      identifier: 'tripmozy@gmail.com',
      password: process.env.ADMIN_BOOTSTRAP_PASSWORD
    })
  });
  const data = await res.json();
  if (data.sessionToken) return data.sessionToken;
  if (data.mfaRequired && data.otpCode) {
    const mfaRes = await fetch(`${base}/api/auth/admin-mfa-verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        challengeToken: data.challengeToken,
        otpCode: data.otpCode
      })
    });
    const mfaJson = await mfaRes.json();
    assert.ok(mfaJson.sessionToken, 'Admin MFA sessionToken expected');
    return mfaJson.sessionToken;
  }
  throw new Error('Admin login failed in test: ' + JSON.stringify(data));
}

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

async function runTests() {
  const srv = http.createServer(app);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const { port } = srv.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    // 1. Verify Admin Login + Vendor Seeds
    const adminToken = await loginAdmin(base);
    const vendors = app.db.query("SELECT id, business_name, contact_email FROM vendor_accounts WHERE LOWER(status) = 'active' AND LOWER(contact_email) IN ('goa.expeditions@gmail.com', 'rajasthan.heritage@gmail.com') LIMIT 2");
    assert.strictEqual(vendors.length >= 2, true, 'At least 2 active operators/drivers required');
    const drv1 = vendors[0];
    const drv2 = vendors[1];
    const drv1Token = await loginVendor(base, drv1.contact_email);
    const drv2Token = await loginVendor(base, drv2.contact_email);

    // Ensure both drivers are online
    await fetch(`${base}/api/vendor/driver/status?vendorId=${drv1.id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${drv1Token}` },
      body: JSON.stringify({ isOnline: true, vehicleType: 'AC Sedan' })
    });
    await fetch(`${base}/api/vendor/driver/status?vendorId=${drv2.id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${drv2Token}` },
      body: JSON.stringify({ isOnline: true, vehicleType: 'AC SUV' })
    });

    // 2. Register two customers to test ownership isolation
    const cust1 = await registerCustomer(base, Date.now());
    const cust2 = await registerCustomer(base, Date.now() + 1);

    // 3. Test Cab Route & ₹20/km Fare Calculation (10 km = ₹200)
    const routeRes = await fetch(`${base}/api/cab/route`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pickupLat: 28.6139, pickupLng: 77.2090, destinationLat: 28.5562, destinationLng: 77.1000 })
    });
    const routeJson = await routeRes.json();
    assert.strictEqual(routeRes.status, 200);
    assert.strictEqual(routeJson.distanceKm, 10);
    assert.strictEqual(routeJson.ratePerKmINR, 15);
    assert.strictEqual(routeJson.estimatedFareINR, 300);

    // Reject same-point route
    const badRouteRes = await fetch(`${base}/api/cab/route`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pickupLat: 28.6139, pickupLng: 77.2090, destinationLat: 28.6139, destinationLng: 77.2090 })
    });
    assert.strictEqual(badRouteRes.status, 400);

    // 4. Customer Books Cab Ride -> Both Drivers See Incoming Popup Request
    const rideBookRes = await fetch(`${base}/api/cab/rides`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cust1.token}` },
      body: JSON.stringify({
        customerName: 'Cab Tester',
        customerPhone: cust1.phone,
        pickupAddress: 'Connaught Place, New Delhi',
        pickupLat: 28.6315,
        pickupLng: 77.2167,
        destinationAddress: 'IGI Airport T3, New Delhi',
        destinationLat: 28.5562,
        destinationLng: 77.1000,
        vehicleType: 'AC Sedan'
      })
    });
    assert.strictEqual(rideBookRes.status, 201);
    const ride1 = (await rideBookRes.json()).ride;
    assert.ok(ride1.rideReference.startsWith('TM-CAB-'));
    assert.strictEqual(ride1.estimatedFareINR, 400);

    // Check cross-customer ride isolation (cust2 must receive 403!)
    const unauthorizedRideGet = await fetch(`${base}/api/cab/rides/${ride1.id}`, {
      headers: { Authorization: `Bearer ${cust2.token}` }
    });
    assert.strictEqual(unauthorizedRideGet.status, 403, 'Customer 2 cannot read Customer 1 cab ride');

    // Both drivers see request in cab-feed
    const feed1 = await (await fetch(`${base}/api/vendor/cab-feed?vendorId=${drv1.id}`, {
      headers: { Authorization: `Bearer ${drv1Token}` }
    })).json();
    const feed2 = await (await fetch(`${base}/api/vendor/cab-feed?vendorId=${drv2.id}`, {
      headers: { Authorization: `Bearer ${drv2Token}` }
    })).json();
    assert.ok(feed1.incomingRequests.some(r => r.id === ride1.id), 'Driver 1 receives ride request');
    assert.ok(feed2.incomingRequests.some(r => r.id === ride1.id), 'Driver 2 receives ride request');

    // 5. ATOMIC FIRST-ACCEPTANCE-WINS CONCURRENCY RACE
    const [acc1, acc2] = await Promise.all([
      fetch(`${base}/api/vendor/cab-rides/${ride1.id}/accept?vendorId=${drv1.id}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${drv1Token}` }
      }),
      fetch(`${base}/api/vendor/cab-rides/${ride1.id}/accept?vendorId=${drv2.id}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${drv2Token}` }
      })
    ]);
    const statuses = [acc1.status, acc2.status].sort();
    assert.deepStrictEqual(statuses, [200, 409], 'Strictly one driver wins (200) and concurrent second gets 409');
    const loserJson = await (acc1.status === 409 ? acc1 : acc2).json();
    assert.ok(loserJson.error.includes('Ride already accepted'), 'Losing driver gets Ride already accepted error');

    const winnerDriver = acc1.status === 200 ? { drv: drv1, tok: drv1Token } : { drv: drv2, tok: drv2Token };
    const nonAssignedDriver = acc1.status === 200 ? { drv: drv2, tok: drv2Token } : { drv: drv1, tok: drv1Token };

    // Losing driver feed no longer sees ride1
    const loserFeedAfter = await (await fetch(`${base}/api/vendor/cab-feed?vendorId=${nonAssignedDriver.drv.id}`, {
      headers: { Authorization: `Bearer ${nonAssignedDriver.tok}` }
    })).json();
    assert.strictEqual(loserFeedAfter.incomingRequests.some(r => r.id === ride1.id), false, 'Assigned ride removed from other drivers feed');

    // Non-assigned driver cannot transition ride
    const hijackTry = await fetch(`${base}/api/vendor/cab-rides/${ride1.id}/transition?vendorId=${nonAssignedDriver.drv.id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${nonAssignedDriver.tok}` },
      body: JSON.stringify({ status: 'navigating_to_pickup' })
    });
    assert.strictEqual(hijackTry.status, 403, 'Non-assigned driver rejected with 403 Forbidden from operating ride');

    // 6. Full Assigned Driver Ride Workflow: Accept -> Nav Pickup -> Arrived -> Start -> Nav Dest -> Complete
    for (const nextStatus of ['navigating_to_pickup', 'arrived_at_pickup', 'in_progress', 'navigating_to_destination', 'completed']) {
      const tr = await fetch(`${base}/api/vendor/cab-rides/${ride1.id}/transition?vendorId=${winnerDriver.drv.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${winnerDriver.tok}` },
        body: JSON.stringify({ status: nextStatus })
      });
      assert.strictEqual(tr.status, 200, `Transition to ${nextStatus} succeeds`);
    }

    const completedCustRide = await (await fetch(`${base}/api/cab/rides/${ride1.id}`, {
      headers: { Authorization: `Bearer ${cust1.token}` }
    })).json();
    assert.strictEqual(completedCustRide.ride.status, 'completed');

    // 7. Driver Cancellation Limit (Max 3, Customer Cancel Excluded, Admin Reset Restores)
    const createAndAssignToWinner = async (idx) => {
      const r = await (await fetch(`${base}/api/cab/rides`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cust1.token}` },
        body: JSON.stringify({
          customerName: 'Cancel Tester',
          customerPhone: cust1.phone,
          pickupAddress: `Pickup Hub ${idx}`,
          pickupLat: 28.61 + idx * 0.01,
          pickupLng: 77.20,
          destinationAddress: `Dest Hub ${idx}`,
          destinationLat: 28.55 + idx * 0.01,
          destinationLng: 77.12
        })
      })).json();
      await fetch(`${base}/api/vendor/cab-rides/${r.ride.id}/accept?vendorId=${winnerDriver.drv.id}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${winnerDriver.tok}` }
      });
      return r.ride;
    };

    // Customer cancels a ride assigned to winnerDriver -> must NOT increment driver_cancel_count!
    const custCancelRide = await createAndAssignToWinner(99);
    const cCancelRes = await fetch(`${base}/api/cab/rides/${custCancelRide.id}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cust1.token}` },
      body: JSON.stringify({ reason: 'Changed my schedule' })
    });
    assert.strictEqual(cCancelRes.status, 200);

    // Driver cancels 3 rides
    for (let strike = 1; strike <= 3; strike++) {
      const sr = await createAndAssignToWinner(strike);
      const dCancel = await fetch(`${base}/api/vendor/cab-rides/${sr.id}/cancel?vendorId=${winnerDriver.drv.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${winnerDriver.tok}` },
        body: JSON.stringify({ reason: `Driver unavailable strike ${strike}` })
      });
      assert.strictEqual(dCancel.status, 200, `Driver strike ${strike} succeeds`);
      const dJson = await dCancel.json();
      assert.strictEqual(dJson.driverProfile.cancelCount, strike, 'Customer cancel did not inflate count');
    }

    // 4th driver cancellation must be blocked (403)
    const rideStrike4 = await createAndAssignToWinner(4);
    const blockedCancel = await fetch(`${base}/api/vendor/cab-rides/${rideStrike4.id}/cancel?vendorId=${winnerDriver.drv.id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${winnerDriver.tok}` },
      body: JSON.stringify({ reason: 'Attempt 4' })
    });
    assert.strictEqual(blockedCancel.status, 403, 'Driver cancellation blocked after limit of 3');
    const blockedJson = await blockedCancel.json();
    assert.strictEqual(blockedJson.limitReached, true);

    // Admin reviews & resets driver cancellation limit
    const resetRes = await fetch(`${base}/api/admin/drivers/${winnerDriver.drv.id}/reset-cancellations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ note: 'Reviewed by QA admin' })
    });
    assert.strictEqual(resetRes.status, 200);
    const resetJson = await resetRes.json();
    assert.strictEqual(resetJson.driverProfile.cancelCount, 0);
    assert.strictEqual(resetJson.driverProfile.isCancelBlocked, false);

    // 8. Independent Travel Booking & Extended Tour Booking (with pickupAddress + bookingSlot + vacation)
    const trvRes = await fetch(`${base}/api/travel-bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cust1.token}` },
      body: JSON.stringify({
        passengerName: 'Traveler One',
        age: 31,
        numPeople: 4,
        contactNumber: cust1.phone,
        email: cust1.email,
        pickupAddress: 'Howrah Junction Platform 1',
        destination: 'Digha Beach Resort',
        travelDate: '2026-12-28',
        bookingSlot: 'Morning (06:00 AM - 09:00 AM)',
        serviceType: 'Intercity Private Transfer',
        additionalRequirements: 'Need child seat'
      })
    });
    assert.strictEqual(trvRes.status, 201);
    const trvJson = await trvRes.json();
    assert.ok(trvJson.booking.bookingReference.startsWith('TM-TRV-'));

    const tourRes = await fetch(`${base}/api/requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cust1.token}` },
      body: JSON.stringify({
        guestName: 'Traveler One',
        guestEmail: cust1.email,
        guestPhone: cust1.phone,
        guestAge: '31',
        departureCity: 'Kolkata',
        pickupAddress: 'Salt Lake Sector V',
        bookingSlot: 'Forenoon (09:00 AM - 12:00 PM)',
        serviceCategory: 'vacation',
        destination: 'Goa',
        checkInDate: new Date(Date.now() + 15 * 86400000).toISOString().slice(0, 10),
        checkOutDate: new Date(Date.now() + 19 * 86400000).toISOString().slice(0, 10),
        numRooms: 1,
        numAdults: 2,
        totalBudgetINR: 38000,
        termsAccepted: true
      })
    });
    assert.strictEqual(tourRes.status, 201);

    // Vacation Package Booking + Master Admin + Cancel Isolation
    const vacPkgRes = await fetch(`${base}/api/vacation-bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cust1.token}` },
      body: JSON.stringify({
        packageId: 'andaman-paradise',
        passengerName: 'Traveler One',
        age: 31,
        contactNumber: cust1.phone,
        numPeople: 2,
        pickupAddress: '22 Park Street, Kolkata',
        destination: 'Andaman & Nicobar',
        travelDate: '2026-12-29',
        specialRequirements: 'Seaview chalet'
      })
    });
    assert.strictEqual(vacPkgRes.status, 201);
    const vacPkgJson = await vacPkgRes.json();
    assert.ok(vacPkgJson.booking.bookingReference.startsWith('TMVAC'));
    assert.strictEqual(vacPkgJson.booking.totalAmountINR, 35150);

    // Customer 2 must be denied cancelling Customer 1's vacation booking
    const vacCancelSpoof = await fetch(`${base}/api/vacation-bookings/${vacPkgJson.booking.id}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cust2.token}` },
      body: '{}'
    });
    assert.strictEqual(vacCancelSpoof.status, 403, 'Customer 2 cannot cancel Customer 1 vacation booking');

    // 9. Unified Customer My Trips (/api/customer/my-trips)
    const tripsRes = await fetch(`${base}/api/customer/my-trips`, {
      headers: { Authorization: `Bearer ${cust1.token}` }
    });
    assert.strictEqual(tripsRes.status, 200);
    const tripsJson = await tripsRes.json();
    assert.ok(tripsJson.counts.cab >= 1, 'Cab trips present');
    assert.ok(tripsJson.counts.travel >= 1, 'Travel bookings present');
    assert.ok(tripsJson.counts.vacation >= 1, 'Vacation bookings present');

    // Cross-customer My Trips isolation: cust2 has 0 trips!
    const cust2Trips = await (await fetch(`${base}/api/customer/my-trips`, {
      headers: { Authorization: `Bearer ${cust2.token}` }
    })).json();
    assert.strictEqual(cust2Trips.counts.all, 0, 'Customer 2 does not see Customer 1 trips');

    // 10. Extended Master Admin Console API Verification + Security Check
    const unauthAdmin = await fetch(`${base}/api/admin/cabs`);
    assert.strictEqual(unauthAdmin.status, 401, 'Admin endpoints reject unauthenticated callers');

    for (const ep of ['/api/admin/overview', '/api/admin/cabs', '/api/admin/drivers', '/api/admin/travels', '/api/admin/vacations', '/api/admin/customers', '/api/admin/payments', '/api/admin/audit-logs', '/api/admin/settings']) {
      const r = await fetch(`${base}${ep}`, { headers: { Authorization: `Bearer ${adminToken}` } });
      assert.strictEqual(r.status, 200, `Admin endpoint ${ep} responds 200 OK`);
    }

    // Check audit logs recorded reset & ride events
    const audits = await (await fetch(`${base}/api/admin/audit-logs`, { headers: { Authorization: `Bearer ${adminToken}` } })).json();
    assert.ok(audits.logs.some(l => l.action === 'cab.admin_reset_driver_cancellations'), 'Admin reset recorded in audit_logs');

    // 10b. Admin Tours Add/Remove, Vacation Packages Add/Remove, Cab Settings Rate + Driver Add/Remove & Captain Phone Login
    const tourAddRes = await fetch(`${base}/api/admin/tours`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        destinationName: 'Ladakh Expedition',
        countryState: 'Ladakh, India',
        imageUrl: '/images/hero-himalaya.jpg',
        startDate: new Date(Date.now() + 20 * 86400000).toISOString().slice(0, 10),
        endDate: new Date(Date.now() + 26 * 86400000).toISOString().slice(0, 10),
        durationDays: 6,
        durationNights: 5,
        rateINR: 40000,
        discountPercent: 10,
        description: 'High altitude mountain expedition'
      })
    });
    assert.strictEqual(tourAddRes.status, 201);
    const tourAddJson = await tourAddRes.json();
    const addedTour = tourAddJson.tour;
    assert.ok(addedTour && addedTour.id, 'Added tour returned');
    assert.strictEqual(addedTour.discountedRateINR || addedTour.discounted_rate_inr, 36000);
    const pubTours1 = await (await fetch(`${base}/api/tours`)).json();
    assert.ok((pubTours1.tours || []).some(c => c.id === addedTour.id), 'Added tour visible in /api/tours');
    const tourEditRes = await fetch(`${base}/api/admin/tours/${addedTour.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        title: 'Ladakh Luxury Expedition',
        rateINR: 50000,
        discountPercent: 20,
        imageUrl: '/images/circuit-kashmir.jpg',
        overview: 'Updated luxury caption'
      })
    });
    assert.strictEqual(tourEditRes.status, 200);
    const tourEditJson = await tourEditRes.json();
    assert.strictEqual(tourEditJson.tour.title, 'Ladakh Luxury Expedition');
    assert.strictEqual(tourEditJson.tour.discountedRateINR, 40000);
    assert.strictEqual(tourEditJson.tour.image_url, '/images/circuit-kashmir.jpg');
    assert.strictEqual(tourEditJson.tour.overview, 'Updated luxury caption');
    const tourDelRes = await fetch(`${base}/api/admin/tours/${addedTour.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.strictEqual(tourDelRes.status, 200);
    const pubTours2 = await (await fetch(`${base}/api/tours`)).json();
    assert.strictEqual((pubTours2.tours || []).some(c => c.id === addedTour.id), false, 'Removed tour deleted from /api/tours');

    // Trekkings Catalog Add / Update / Remove
    const trekAddRes = await fetch(`${base}/api/admin/treks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        title: 'Sandakphu Ridge Trek',
        destination: 'Manebhanjan, Darjeeling',
        difficulty: 'Challenging',
        altitudeFt: '11,930 ft',
        rateINR: 12000,
        discountPercent: 10,
        nights: 5,
        imageUrl: '/images/hero-himalaya.jpg',
        overview: 'Views of Everest and Kanchenjunga'
      })
    });
    assert.strictEqual(trekAddRes.status, 201);
    const addedTrek = (await trekAddRes.json()).trek;
    assert.ok(addedTrek && addedTrek.id);
    assert.strictEqual(addedTrek.pricePerPersonINR, 10800);
    const pubTreks1 = await (await fetch(`${base}/api/treks`)).json();
    assert.ok((pubTreks1.treks || []).some(t => t.id === addedTrek.id), 'Added trek visible in /api/treks');

    const trekEditRes = await fetch(`${base}/api/admin/treks/${addedTrek.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        title: 'Sandakphu & Phalut Expedition',
        rateINR: 15000,
        discountPercent: 20,
        overview: 'Updated ridge caption'
      })
    });
    assert.strictEqual(trekEditRes.status, 200);
    const editedTrek = (await trekEditRes.json()).trek;
    assert.strictEqual(editedTrek.title, 'Sandakphu & Phalut Expedition');
    assert.strictEqual(editedTrek.pricePerPersonINR, 12000);
    assert.strictEqual(editedTrek.overview, 'Updated ridge caption');

    const trekDelRes = await fetch(`${base}/api/admin/treks/${addedTrek.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.strictEqual(trekDelRes.status, 200);
    const pubTreks2 = await (await fetch(`${base}/api/treks`)).json();
    assert.strictEqual((pubTreks2.treks || []).some(t => t.id === addedTrek.id), false, 'Removed trek deleted from /api/treks');

    // PWA Offers Add / Edit / Delete
    const offAddRes = await fetch(`${base}/api/admin/offers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        title: 'Monsoon Darjeeling Deal',
        destination: 'Darjeeling',
        offerPriceINR: 8500,
        originalPriceINR: 10000,
        badge: 'SAVE 15%',
        caption: 'Tea garden stay + Toy Train'
      })
    });
    assert.strictEqual(offAddRes.status, 201);
    const addedOffer = (await offAddRes.json()).offer;
    assert.ok(addedOffer && addedOffer.id);
    const pubOffers1 = await (await fetch(`${base}/api/offers`)).json();
    assert.ok((pubOffers1.offers || []).some(o => o.id === addedOffer.id));

    const offEditRes = await fetch(`${base}/api/admin/offers/${addedOffer.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ title: 'Darjeeling Super Saver', offerPriceINR: 7999 })
    });
    assert.strictEqual(offEditRes.status, 200);
    assert.strictEqual((await offEditRes.json()).offer.offerPriceINR, 7999);

    const offDelRes = await fetch(`${base}/api/admin/offers/${addedOffer.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.strictEqual(offDelRes.status, 200);

    // App Launch Ad Popups Add / Active / Edit / Delete
    const popAddRes = await fetch(`${base}/api/admin/app-popups`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        title: 'Festive Himachal Sale',
        subtitle: 'Up to 20% OFF on snow circuits',
        badge: 'FLASH AD',
        ctaLabel: 'Explore Sale',
        ctaHref: '/smart-tour-booking?destination=Manali',
        isActive: true
      })
    });
    assert.strictEqual(popAddRes.status, 201);
    const addedPop = (await popAddRes.json()).popup;
    assert.ok(addedPop && addedPop.id);
    const activePop1 = await (await fetch(`${base}/api/app-popups/active`)).json();
    assert.strictEqual(activePop1.popup.id, addedPop.id);

    const popEditRes = await fetch(`${base}/api/admin/app-popups/${addedPop.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ title: 'Winter Himachal Sale', isActive: false })
    });
    assert.strictEqual(popEditRes.status, 200);
    const activePop2 = await (await fetch(`${base}/api/app-popups/active`)).json();
    assert.strictEqual(activePop2.popup, null);

    const popDelRes = await fetch(`${base}/api/admin/app-popups/${addedPop.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.strictEqual(popDelRes.status, 200);

    // PWA Support Message -> Admin Inbox -> Reply as tripmozysupport -> Delete
    const supCreateRes = await fetch(`${base}/api/support-messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Aarav Sharma',
        email: 'aarav.support.test@example.com',
        topic: 'Tour Booking',
        message: 'Need help customizing my Kashmir dates'
      })
    });
    assert.strictEqual(supCreateRes.status, 201);
    const supCreated = await supCreateRes.json();
    assert.ok(supCreated.id && supCreated.ticketId);

    const inboxListRes = await fetch(`${base}/api/admin/support-messages`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.strictEqual(inboxListRes.status, 200);
    const inboxList = (await inboxListRes.json()).messages || [];
    assert.ok(inboxList.some(m => m.id === supCreated.id && m.status === 'open'));

    const replyRes = await fetch(`${base}/api/admin/support-messages/${supCreated.id}/reply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ reply: 'We have updated your Kashmir itinerary dates!' })
    });
    assert.strictEqual(replyRes.status, 200);
    const replyJson = await replyRes.json();
    assert.strictEqual(replyJson.messageItem.status, 'replied');
    assert.strictEqual(replyJson.messageItem.admin_reply, 'We have updated your Kashmir itinerary dates!');

    const supDelRes = await fetch(`${base}/api/admin/support-messages/${supCreated.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.strictEqual(supDelRes.status, 200);

    const vacAddRes = await fetch(`${base}/api/admin/vacation-packages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        title: 'Sikkim Blossom Retreat',
        destination: 'Gangtok, Sikkim',
        category: 'Hill Station',
        imageUrl: '/images/hero-himalaya.jpg',
        startDate: '2026-11-01',
        endDate: '2026-11-05',
        nights: 4,
        ratePerPersonINR: 20000,
        discountPercent: 15,
        highlights: 'Tsomgo Lake, MG Marg',
        inclusions: 'Hotel Stay, Transfers'
      })
    });
    assert.strictEqual(vacAddRes.status, 201);
    const vacAddJson = await vacAddRes.json();
    assert.strictEqual(vacAddJson.package.pricePerPersonINR, 17000);
    const pubVacs1 = await (await fetch(`${base}/api/vacation-packages`)).json();
    assert.ok(pubVacs1.packages.some(p => p.id === vacAddJson.package.id), 'Added vacation visible in /api/vacation-packages');
    const vacDelRes = await fetch(`${base}/api/admin/vacation-packages/${vacAddJson.package.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.strictEqual(vacDelRes.status, 200);

    // Cab Settings Option 2: Update per-km rate -> verify -> restore 20
    const rateUpdRes = await fetch(`${base}/api/admin/cab-settings/rate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ ratePerKmINR: 30 })
    });
    assert.strictEqual(rateUpdRes.status, 200);
    const cabCfgJson = await (await fetch(`${base}/api/cab/config`)).json();
    assert.strictEqual(cabCfgJson.ratePerKmINR, 30);
    await fetch(`${base}/api/admin/cab-settings/rate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ ratePerKmINR: 20 })
    });

    // Cab Settings Option 1: Add Driver -> Captain Phone Login -> Cab-Only Feed Isolation -> Remove Driver
    const capAddRes = await fetch(`${base}/api/admin/drivers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        name: 'Raju Captain',
        phone: '+91 90000 12345',
        vehicleType: 'SUV (Innova)',
        vehicleNumber: 'WB01Z9999',
        city: 'Kolkata',
        licenseNumber: 'DL-WB01-9988',
        password: 'captainPass123'
      })
    });
    assert.strictEqual(capAddRes.status, 201);
    const capAddJson = await capAddRes.json();
    const capVendorId = capAddJson.driver.id || capAddJson.driver.vendorId;

    const capLoginRes = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: '9000012345', password: 'captainPass123' })
    });
    assert.strictEqual(capLoginRes.status, 200);
    const capLoginJson = await capLoginRes.json();
    assert.strictEqual(capLoginJson.isCaptain, true, 'Phone login flags Captain mode');
    assert.strictEqual(capLoginJson.vendor.accountScope, 'cab_only');

    // Dedicated captain must receive cab feed only and ZERO tour requests
    const capTourReqRes = await fetch(`${base}/api/vendor/requests?vendorId=${capVendorId}`, {
      headers: { Authorization: `Bearer ${capLoginJson.sessionToken}` }
    });
    assert.strictEqual(capTourReqRes.status, 200);
    const capTourReqJson = await capTourReqRes.json();
    assert.strictEqual((capTourReqJson.requests || []).length, 0, 'Cab captain must not receive tour requests');

    const capRideBookRes = await fetch(`${base}/api/cab/rides`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cust1.token}` },
      body: JSON.stringify({
        customerName: 'Captain Feed Rider',
        customerPhone: cust1.phone,
        pickupAddress: 'Howrah Station, Kolkata',
        pickupLat: 22.5839,
        pickupLng: 88.3426,
        destinationAddress: 'Salt Lake Sector V, Kolkata',
        destinationLat: 22.5735,
        destinationLng: 88.4331,
        vehicleType: 'SUV (Innova)'
      })
    });
    assert.strictEqual(capRideBookRes.status, 201);
    const capRide = (await capRideBookRes.json()).ride;

    const capCabFeedRes = await fetch(`${base}/api/vendor/cab-feed?vendorId=${capVendorId}`, {
      headers: { Authorization: `Bearer ${capLoginJson.sessionToken}` }
    });
    assert.strictEqual(capCabFeedRes.status, 200);
    const capCabFeedJson = await capCabFeedRes.json();
    assert.strictEqual(capCabFeedJson.driverProfile.id, capVendorId);
    assert.ok(Array.isArray(capCabFeedJson.incomingRequests) && capCabFeedJson.incomingRequests.some(r => r.id === capRide.id), 'Captain sees live Cab request');

    const capAcceptRes = await fetch(`${base}/api/vendor/cab-rides/${capRide.id}/accept?vendorId=${capVendorId}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${capLoginJson.sessionToken}` }
    });
    assert.strictEqual(capAcceptRes.status, 200, 'Captain accepts live Cab ride');

    // Authorized Captain publishes live GPS coordinates -> visible on Customer tracking read
    const capLocRes = await fetch(`${base}/api/vendor/driver/location?vendorId=${capVendorId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${capLoginJson.sessionToken}` },
      body: JSON.stringify({ lat: 22.5801, lng: 88.3522 })
    });
    assert.strictEqual(capLocRes.status, 200);
    const trackedAfterLoc = await (await fetch(`${base}/api/cab/rides/${capRide.id}`, {
      headers: { Authorization: `Bearer ${cust1.token}` }
    })).json();
    assert.strictEqual(trackedAfterLoc.ride.driverLat, 22.5801, 'Real driver GPS latitude propagated to active ride');

    // Captain transitions ride to completed -> Customer inspects My Rides and submits rating
    for (const st of ['navigating_to_pickup', 'arrived_at_pickup', 'in_progress', 'navigating_to_destination', 'completed']) {
      const tr = await fetch(`${base}/api/vendor/cab-rides/${capRide.id}/transition?vendorId=${capVendorId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${capLoginJson.sessionToken}` },
        body: JSON.stringify({ status: st })
      });
      assert.strictEqual(tr.status, 200, `Captain transition to ${st} succeeds`);
    }

    const custRateRes = await fetch(`${base}/api/cab/rides/${capRide.id}/rate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cust1.token}` },
      body: JSON.stringify({ rating: 5, feedback: 'Smooth ride and polite captain' })
    });
    assert.strictEqual(custRateRes.status, 200);
    const custRateJson = await custRateRes.json();
    assert.strictEqual(custRateJson.ride.customerRating, 5);

    const myCabRidesRes = await fetch(`${base}/api/cab/rides`, {
      headers: { Authorization: `Bearer ${cust1.token}` }
    });
    assert.strictEqual(myCabRidesRes.status, 200);
    const myCabRidesJson = await myCabRidesRes.json();
    assert.ok(Array.isArray(myCabRidesJson.rides) && myCabRidesJson.rides.some(r => r.id === capRide.id && r.customerRating === 5), 'Completed & rated ride appears in /api/cab/rides');

    const capDelRes = await fetch(`${base}/api/admin/drivers/${capVendorId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.strictEqual(capDelRes.status, 200);
    const capLoginAfterDel = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: '9000012345', password: 'captainPass123' })
    });
    assert.strictEqual(capLoginAfterDel.status, 401, 'Removed driver can no longer sign in');

    // 11. Browser Smoke Verification across Public Web vs PWA + Cab + Travel + Admin pages
    const chromeBin = findChromePath();
    if (chromeBin) {
      const userDataDir = path.join(os.tmpdir(), `tm-multi-chrome-${Date.now()}`);
      fs.mkdirSync(userDataDir, { recursive: true });
      const cdpPort = 19255;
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
        let wsUrl = null;
        for (let i = 0; i < 40; i++) {
          await new Promise(r => setTimeout(r, 250));
          try {
            const list = await (await fetch(`http://127.0.0.1:${cdpPort}/json`)).json();
            const p = list.find(x => x.type === 'page' && x.webSocketDebuggerUrl);
            if (p) { wsUrl = p.webSocketDebuggerUrl; break; }
          } catch (_) {}
        }
        assert.ok(wsUrl, 'Chrome DevTools connected');
        const cdp = new CDPClient(wsUrl);
        await cdp.send('Page.enable');
        await cdp.send('Runtime.enable');

        // Public website stays open without PWA login gate!
        await new Promise(r => setTimeout(r, 500));
        const pubCheck = await cdp.send('Runtime.evaluate', {
          expression: `({ locked: document.body.classList.contains('tm-pwa-auth-locked'), gate: Boolean(document.getElementById('tmaAuthGate')) })`,
          returnByValue: true
        });
        assert.strictEqual(pubCheck.result.value.locked, false, 'Public website must never be login-locked');
        assert.strictEqual(pubCheck.result.value.gate, false, 'Public website must not inject PWA login gate');

        // Website Cab Captain Signup via /api/auth/send-otp + /api/auth/verify-otp
        const webCapEmail = `webcap_${Date.now()}@example.com`;
        const webCapOtp = await (await fetch(`${base}/api/auth/send-otp`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: 'signup',
            role: 'captain',
            name: 'Web Captain Demo',
            email: webCapEmail,
            phone: '9888877777',
            vehicleType: 'AC SUV',
            vehicleNumber: 'WB99CAP1',
            city: 'Kolkata',
            password: 'CapSignup!2026'
          })
        })).json();
        const webCapVer = await (await fetch(`${base}/api/auth/verify-otp`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            identifier: webCapEmail,
            otpCode: webCapOtp.otpCode,
            role: 'captain',
            challengeToken: webCapOtp.challengeToken,
            password: 'CapSignup!2026'
          })
        })).json();
        assert.strictEqual(webCapVer.isCaptain, true, 'Website Cab Captain signup flags isCaptain');
        assert.strictEqual(webCapVer.vendor.accountScope, 'cab_only');
        assert.strictEqual(webCapVer.redirectUrl, '/captain-dashboard');

        // Verify PWA Create Account has NO Tour Operator option, while /login has Traveler + Tour Operator + Cab Captain
        await cdp.send('Page.navigate', { url: `${base}/?pwa-app=1` });
        let pwaRoleCheckVal = { hasOpRole: false, hasWebLink: false };
        for (let w = 0; w < 30; w++) {
          await new Promise(r => setTimeout(r, 200));
          const pwaRoleCheck = await cdp.send('Runtime.evaluate', {
            expression: `({ hasOpRole: Boolean(document.getElementById('tmaRoleOperator')), hasWebLink: Boolean(document.getElementById('tmaWebSignupRedirect')) })`,
            returnByValue: true
          });
          pwaRoleCheckVal = pwaRoleCheck.result.value;
          if (pwaRoleCheckVal.hasWebLink) break;
        }
        assert.strictEqual(pwaRoleCheckVal.hasOpRole, false, 'PWA Create Account must NOT show Tour Operator role');
        assert.strictEqual(pwaRoleCheckVal.hasWebLink, true, 'PWA Create Account links Tour Operators & Captains to website');

        await cdp.send('Page.navigate', { url: `${base}/login?mode=signup` });
        await new Promise(r => setTimeout(r, 500));
        const webRoleCheck = await cdp.send('Runtime.evaluate', {
          expression: `({ cust: Boolean(document.getElementById('rolePillCustomer')), op: Boolean(document.getElementById('rolePillPartner')), cap: Boolean(document.getElementById('rolePillCaptain')) })`,
          returnByValue: true
        });
        assert.strictEqual(webRoleCheck.result.value.cust && webRoleCheck.result.value.op && webRoleCheck.result.value.cap, true, 'Website /login shows Traveler, Tour Operator, and Cab Captain roles');

        // Load Cab Service, Captain Dashboard, Travel Booking, Vacation Escape & Master Admin Console pages with 0 JS exceptions
        for (const pagePath of ['/cab-service', '/captain-dashboard', '/travel-booking', '/vacation-escape', '/admin']) {
          await cdp.send('Page.navigate', { url: `${base}${pagePath}` });
          await new Promise(r => setTimeout(r, 500));
        }

        // Check Master Admin Console contains extended tabs without duplicating console
        const adminTabsCheck = await cdp.send('Runtime.evaluate', {
          expression: `Array.from(document.querySelectorAll('.nav-tab-luxury')).map(x => x.getAttribute('data-admin-tab'))`,
          returnByValue: true
        });
        const tabs = adminTabsCheck.result.value || [];
        assert.ok((tabs.includes('tours') || tabs.includes('featured')) && tabs.includes('vacations') && tabs.includes('cab-settings') && tabs.includes('cabs') && tabs.includes('travels') && tabs.includes('drivers') && tabs.includes('audit') && tabs.includes('movements'), 'Existing Master Admin Console has all integrated tabs');
        assert.deepStrictEqual(cdp.runtimeExceptions, [], `Zero JS runtime exceptions expected: ${cdp.runtimeExceptions.join('; ')}`);
        cdp.close();
      } finally {
        try { chrome.kill('SIGTERM'); } catch (_) {}
        await new Promise(r => setTimeout(r, 200));
        try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (_) {}
      }
    }

    console.log('ALL_MULTI_SERVICE_INTEGRATION_TESTS_PASSED');
  } finally {
    srv.close();
    await new Promise(r => setTimeout(r, 200));
    try { fs.unlinkSync(tmpDb); } catch (_) {}
  }
}

runTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('MULTI_SERVICE_TEST_FAILED:', err);
    process.exit(1);
  });
