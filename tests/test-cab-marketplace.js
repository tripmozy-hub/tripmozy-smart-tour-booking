const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

test('Cab Vendor Marketplace: advance booking, two-way bargaining, 30% payment, PDF receipt, 24h reconfirm & admin controls', async () => {
  process.env.NODE_ENV = 'test';
  process.env.PAYMENT_GATEWAY_PAUSED = 'true';
  const tmpDb = path.join(os.tmpdir(), `tm_cab_mkt_test_${Date.now()}.sqlite`);
  process.env.DATABASE_FILE = tmpDb;

  const { TripMozyDatabase } = require('../src/db/database');
  const { CabService } = require('../src/cab/cab-service');
  const { CabMarketplaceService } = require('../src/cab/cab-marketplace-service');
  const { NotificationService } = require('../src/notifications/notification-service');
  const { SecurityContext, ROLES } = require('../src/auth/roles');

  const db = new TripMozyDatabase(tmpDb);
  await db.ready;
  const notif = new NotificationService(db);
  const cab = new CabService(db, notif, {
    routeFetcher: async () => ({ provider: 'mock', distanceMeters: 50000, durationSeconds: 4500, geometry: null })
  });
  const mkt = new CabMarketplaceService(db, cab, notif, null);

  // Create 2 cab vendors
  const u1 = db.uuid();
  const v1 = db.uuid();
  const u2 = db.uuid();
  const v2 = db.uuid();
  db.execute("INSERT INTO user_profiles (id, email, phone, role, display_name, status) VALUES (?, 'v1@test.com', '+919900001111', 'vendor', 'Vendor One', 'active')", [u1]);
  db.execute("INSERT INTO vendor_accounts (id, user_id, business_name, contact_person, contact_phone, contact_email, verification_status, account_scope, vehicle_type, vehicle_number, seating_capacity, is_driver_online, status) VALUES (?, ?, 'Vendor One Cabs', 'Vendor One', '+919900001111', 'v1@test.com', 'verified', 'cab_only', 'AC Sedan', 'WB01T1111', 4, 1, 'active')", [v1, u1]);
  db.execute("INSERT INTO user_profiles (id, email, phone, role, display_name, status) VALUES (?, 'v2@test.com', '+919900002222', 'vendor', 'Vendor Two', 'active')", [u2]);
  db.execute("INSERT INTO vendor_accounts (id, user_id, business_name, contact_person, contact_phone, contact_email, verification_status, account_scope, vehicle_type, vehicle_number, seating_capacity, is_driver_online, status) VALUES (?, ?, 'Vendor Two Cabs', 'Vendor Two', '+919900002222', 'v2@test.com', 'verified', 'cab_only', 'AC SUV', 'WB02T2222', 6, 1, 'active')", [v2, u2]);

  const v1Ctx = new SecurityContext({ user: { id: u1, role: ROLES.VENDOR }, role: ROLES.VENDOR, vendorId: v1 });
  const v2Ctx = new SecurityContext({ user: { id: u2, role: ROLES.VENDOR }, role: ROLES.VENDOR, vendorId: v2 });
  const adminCtx = new SecurityContext({ user: { id: 'admin_1', role: ROLES.ADMIN }, role: ROLES.ADMIN });

  // 1. Past-date rejection
  await assert.rejects(
    () => mkt.createMarketplaceRequest({
      customerName: 'Aarav Sen',
      customerPhone: '+919876500000',
      pickupAddress: 'Kolkata Airport',
      pickupLat: 22.65, pickupLng: 88.44,
      destinationAddress: 'Durgapur City Center',
      destinationLat: 23.52, destinationLng: 87.31,
      pickupDate: '2020-01-01',
      pickupTime: '10:00',
      vehicleType: 'AC Sedan'
    }),
    /past/i
  );

  // 2. Valid future advance booking
  const futureDate = new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const futureTime = '18:30';
  const reqRes = await mkt.createMarketplaceRequest({
    customerName: 'Aarav Sen',
    customerPhone: '+919876500000',
    alternatePhone: '+919876500009',
    customerEmail: 'aarav@example.com',
    pickupAddress: 'Kolkata Airport',
    pickupLat: 22.65, pickupLng: 88.44,
    destinationAddress: 'Durgapur City Center',
    destinationLat: 23.52, destinationLng: 87.31,
    pickupDate: futureDate,
    pickupTime: futureTime,
    passengerCount: 3,
    luggageInfo: '2 suitcases',
    vehicleType: 'AC Sedan',
    tripType: 'one_way',
    preferredPriceINR: 900
  });
  assert.ok(reqRes.ride.id);
  assert.equal(reqRes.ride.marketplaceStatus, 'REQUESTED');
  assert.ok(reqRes.distributedCount >= 1);

  // Unpaid pre-booked cab cannot bypass 30% confirmation payment via direct acceptRide
  assert.throws(
    () => cab.acceptRide({ rideId: reqRes.ride.id, vendorId: v1, actorContext: v1Ctx }),
    /30%.*confirmation payment/i
  );

  const custUser = { id: reqRes.ride.customerId, role: 'customer' };

  // 3. Two-way bargaining: v1 counteroffers 1200 -> traveler counters 1000 -> v1 accepts 1000
  const o1 = mkt.vendorRespondToRequest({
    rideId: reqRes.ride.id,
    vendorId: v1,
    action: 'counteroffer',
    counterPriceINR: 1200,
    etaMinutes: 15,
    actorContext: v1Ctx
  });
  assert.equal(o1.offeredPriceINR, 1200);

  const o2 = mkt.vendorRespondToRequest({
    rideId: reqRes.ride.id,
    vendorId: v2,
    action: 'counteroffer',
    counterPriceINR: 1300,
    etaMinutes: 20,
    actorContext: v2Ctx
  });
  assert.equal(o2.offeredPriceINR, 1300);

  const trvCounter = mkt.travelerRespondToOffer({
    rideId: reqRes.ride.id,
    offerId: o1.offerId,
    action: 'counter',
    counterPriceINR: 1000,
    user: custUser
  });
  assert.equal(trvCounter.offeredPriceINR, 1000);

  const agreedRide = mkt.vendorAcceptTravelerCounter({
    rideId: reqRes.ride.id,
    offerId: o1.offerId,
    vendorId: v1,
    actorContext: v1Ctx
  });
  assert.equal(agreedRide.marketplaceStatus, 'PRICE_AGREED');
  assert.equal(agreedRide.agreedFareINR, 1000);
  assert.equal(agreedRide.depositAmountINR, 300);
  assert.equal(agreedRide.remainingBalanceINR, 700);

  // Concurrent/duplicate acceptance blocked
  assert.throws(
    () => mkt.travelerRespondToOffer({ rideId: reqRes.ride.id, offerId: o2.offerId, action: 'accept', user: custUser }),
    /already|no longer/i
  );

  // 4. 30% confirmation payment order & server-side verification
  const order = await mkt.createDepositPaymentOrder({ rideId: reqRes.ride.id, user: custUser });
  assert.equal(order.amountINR, 300);
  const confirmed = mkt.verifyDepositPayment({
    rideId: reqRes.ride.id,
    orderId: order.orderId,
    paymentId: 'pay_test_300',
    signature: 'demo_verified',
    user: custUser
  });
  assert.equal(confirmed.paymentStatus, 'paid');
  assert.ok(confirmed.paymentReceiptNumber.startsWith('TM-RCP-'));
  assert.ok(['CONFIRMED', 'RECONFIRMATION_PENDING'].includes(confirmed.marketplaceStatus));

  // 5. PDF Receipt generation
  const pdf = mkt.generateReceiptPdfBuffer(reqRes.ride.id, custUser);
  assert.ok(pdf.buffer.toString('utf8', 0, 8).startsWith('%PDF-1.4'));

  // 6. Vendor feed preBookedDue24h + 24h Reconfirmation (Vendor & Customer)
  const vFeed = mkt.getMarketplaceFeedForVendor(v1, v1Ctx);
  assert.ok(Array.isArray(vFeed.upcomingBookings) && vFeed.upcomingBookings.length === 1);
  assert.ok(Array.isArray(vFeed.preBookedDue24h));

  const vendorReconf = mkt.vendorReconfirmBooking({
    vendorId: v1,
    rideId: reqRes.ride.id,
    note: 'Vendor called traveler within 24h',
    actorContext: v1Ctx
  });
  assert.equal(vendorReconf.reconfirmationStatus, 'reconfirmed');
  assert.equal(vendorReconf.marketplaceStatus, 'RECONFIRMED');

  const reconf = mkt.reconfirmBooking({ rideId: reqRes.ride.id, action: 'reconfirm', user: custUser });
  assert.equal(reconf.reconfirmationStatus, 'reconfirmed');
  assert.equal(reconf.marketplaceStatus, 'RECONFIRMED');

  // 7. Admin controls & Travel Management scheduled cab feed
  const adminOverview = mkt.getAdminMarketplaceOverview(adminCtx, { bookingId: confirmed.rideReference });
  assert.equal(adminOverview.rides.length, 1);

  const adminCabs = cab.getAllCabRides(adminCtx);
  const foundCab = adminCabs.find(r => r.id === reqRes.ride.id);
  assert.ok(foundCab && foundCab.isScheduled === true);
  assert.ok(foundCab.pickupDate && foundCab.pickupTime);

  const scheduledForTravel = cab.getScheduledCabBookingsForAdmin(adminCtx);
  assert.equal(scheduledForTravel.length, 1);
  assert.equal(scheduledForTravel[0].rideReference, confirmed.rideReference);
  assert.equal(scheduledForTravel[0].agreedFareINR, 1000);
  assert.equal(scheduledForTravel[0].depositAmountINR, 300);

  try { fs.unlinkSync(tmpDb); } catch (_) {}
});

test('Cab Driver Cancellation Limit auto-refreshes to 0 after every 24 hours', async () => {
  process.env.NODE_ENV = 'test';
  const tmpDb = path.join(os.tmpdir(), `tm_cab_cancel_24h_${Date.now()}.sqlite`);
  process.env.DATABASE_FILE = tmpDb;

  const { TripMozyDatabase } = require('../src/db/database');
  const { CabService } = require('../src/cab/cab-service');
  const { NotificationService } = require('../src/notifications/notification-service');

  const db = new TripMozyDatabase(tmpDb);
  await db.ready;
  const notif = new NotificationService(db);
  const cab = new CabService(db, notif);

  const uId = db.uuid();
  const vId = db.uuid();
  db.execute("INSERT INTO user_profiles (id, email, phone, role, display_name, status) VALUES (?, 'drv24@test.com', '+919900003333', 'vendor', 'Driver 24h', 'active')", [uId]);
  db.execute("INSERT INTO vendor_accounts (id, user_id, business_name, contact_person, contact_phone, contact_email, verification_status, account_scope, vehicle_type, vehicle_number, seating_capacity, is_driver_online, driver_cancel_count, driver_cancel_blocked, status) VALUES (?, ?, '24h Cabs', 'Driver 24h', '+919900003333', 'drv24@test.com', 'verified', 'cab_only', 'AC Sedan', 'WB03T3333', 4, 1, 3, 1, 'active')", [vId, uId]);

  const r1 = db.uuid();
  const r2 = db.uuid();
  const r3 = db.uuid();
  const r4 = db.uuid();
  for (const [idx, rid] of [r1, r2, r3, r4].entries()) {
    db.execute(
      `INSERT INTO cab_rides (id, ride_reference, customer_name, customer_phone, pickup_address, pickup_lat, pickup_lng, destination_address, destination_lat, destination_lng, distance_km, estimated_fare_inr, assigned_driver_id, status)
       VALUES (?, ?, 'Test Rider', '+919900004444', 'Pickup', 22.57, 88.36, 'Drop', 22.60, 88.40, 10, 400, ?, ?)`,
      [rid, `TMCAB-24H-${idx + 1}`, idx === 3 ? vId : null, idx === 3 ? 'accepted' : 'cancelled_by_driver']
    );
  }
  const s1 = db.uuid();
  const s2 = db.uuid();
  const s3 = db.uuid();
  db.execute("INSERT INTO cab_driver_cancellations (id, driver_id, ride_id, reason, cancelled_at, is_active_strike) VALUES (?, ?, ?, 'Reason 1', datetime('now', '-25 hours'), 1)", [s1, vId, r1]);
  db.execute("INSERT INTO cab_driver_cancellations (id, driver_id, ride_id, reason, cancelled_at, is_active_strike) VALUES (?, ?, ?, 'Reason 2', datetime('now', '-25 hours'), 1)", [s2, vId, r2]);
  db.execute("INSERT INTO cab_driver_cancellations (id, driver_id, ride_id, reason, cancelled_at, is_active_strike) VALUES (?, ?, ?, 'Reason 3', datetime('now', '-2 hours'), 1)", [s3, vId, r3]);

  // Two strikes older than 24h auto-expire, leaving only the 2h-old strike
  const pAfterPartial = cab.getDriverProfile(vId);
  assert.equal(pAfterPartial.cancelCount, 1);
  assert.equal(pAfterPartial.remainingCancellations, 2);
  assert.equal(pAfterPartial.isCancelBlocked, false);
  assert.ok(typeof pAfterPartial.nextCancelResetAt === 'string' && pAfterPartial.nextCancelResetAt.endsWith('Z'));

  // Expire the remaining strike past 24 hours -> resets to 0 / 3 and unblocks driverCancelRide
  db.execute("UPDATE cab_driver_cancellations SET cancelled_at = datetime('now', '-24 hours', '-1 minute') WHERE id = ?", [s3]);
  const pAfterFull = cab.getDriverProfile(vId);
  assert.equal(pAfterFull.cancelCount, 0);
  assert.equal(pAfterFull.remainingCancellations, 3);
  assert.equal(pAfterFull.isCancelBlocked, false);
  assert.equal(pAfterFull.nextCancelResetAt, null);

  // Also test driverCancelRide unblocks automatically inside transaction when all 3 strikes are >=24h old
  const { SecurityContext, ROLES } = require('../src/auth/roles');
  db.execute("UPDATE vendor_accounts SET driver_cancel_count = 3, driver_cancel_blocked = 1, updated_at = datetime('now', '-25 hours') WHERE id = ?", [vId]);
  const cancelRes = cab.driverCancelRide({
    rideId: r4,
    vendorId: vId,
    reason: 'Testing auto-unblock after 24 hours',
    actorContext: new SecurityContext({ role: ROLES.VENDOR, vendorId: vId, user: { id: uId, role: 'vendor' } })
  });
  assert.equal(cancelRes.ride.status, 'cancelled_by_driver');
  assert.equal(cancelRes.driverProfile.cancelCount, 1);
  const pAfterNewStrike = cab.getDriverProfile(vId);
  assert.equal(pAfterNewStrike.cancelCount, 1);
  assert.equal(pAfterNewStrike.remainingCancellations, 2);
  assert.equal(pAfterNewStrike.isCancelBlocked, false);

  // Legacy account with driver_cancel_count > 0 and no strike rows older than 24h also refreshes to 0
  db.execute("DELETE FROM cab_driver_cancellations WHERE driver_id = ?", [vId]);
  db.execute("UPDATE vendor_accounts SET driver_cancel_count = 2, driver_cancel_blocked = 0, updated_at = datetime('now', '-25 hours') WHERE id = ?", [vId]);
  const pLegacyReset = cab.getDriverProfile(vId);
  assert.equal(pLegacyReset.cancelCount, 0);
  assert.equal(pLegacyReset.isCancelBlocked, false);

  try { fs.unlinkSync(tmpDb); } catch (_) {}
});

test('Instant cab booking waiting timer defaults to 5 minutes', async () => {
  const { TripMozyDatabase } = require('../src/db/database');
  const { CabService } = require('../src/cab/cab-service');
  const { CabMarketplaceService } = require('../src/cab/cab-marketplace-service');
  const tmpDb = path.join(os.tmpdir(), `tm-cab-timer-${Date.now()}.db`);
  const db = new TripMozyDatabase(tmpDb);
  const cab = new CabService(db);
  const mkt = new CabMarketplaceService(db, cab);

  assert.equal(mkt.getMarketplaceConfig().negotiationExpiryMinutes, 5);
  const beforeMs = Date.now();
  const created = await mkt.createMarketplaceRequest({
    customerName: 'Timer Test Traveler',
    customerPhone: '+919876543219',
    customerEmail: 'timer@test.example',
    pickupAddress: 'Howrah Station, Kolkata',
    pickupLat: 22.5839,
    pickupLng: 88.3426,
    destinationAddress: 'Park Street, Kolkata',
    destinationLat: 22.5535,
    destinationLng: 88.3525,
    vehicleType: 'Sedan',
    preferredPriceINR: 500
  });
  const expMs = new Date(created.ride.expiresAt).getTime();
  const diffMins = (expMs - beforeMs) / 60000;
  assert.ok(diffMins >= 4.5 && diffMins <= 5.5, `Expected ~5 min expiry window, got ${diffMins.toFixed(2)} mins`);

  // Even if admin sets cab_negotiation_expiry_minutes to 5 explicitly, it is not clamped up to 30
  const { SecurityContext, ROLES } = require('../src/auth/roles');
  const adminCtx = new SecurityContext({ role: ROLES.ADMIN, user: { id: 'adm_timer', email: 'tripmozy@gmail.com' } });
  const updatedCfg = mkt.adminUpdateMarketplaceSettings({ cab_negotiation_expiry_minutes: 5 }, adminCtx);
  assert.equal(updatedCfg.negotiationExpiryMinutes, 5);

  try { fs.unlinkSync(tmpDb); } catch (_) {}
});
