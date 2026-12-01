process.env.DISABLE_REMOTE_SYNC = 'true';
process.env.DISABLE_LIVE_NOTIFICATIONS = 'true';
process.env.NODE_ENV = 'test';

const assert = require('node:assert');
const { TripMozyDatabase } = require('../src/db/database');
const { NotificationService } = require('../src/notifications/notification-service');
const { RequestService } = require('../src/requests/request-service');
const { seedCoreTourOperators } = require('../src/onboarding/catalog-loader');

async function main() {
  const db = new TripMozyDatabase(':memory:');
  seedCoreTourOperators(db);

  const notifService = new NotificationService(db, {
    gmailUser: 'tripmozy@gmail.com',
    gmailAppPassword: 'dummy_password_must_never_connect',
    twoFactorApiKey: 'dummy_2factor_key',
    whatsappToken: 'dummy_wa_token',
    whatsappPhoneId: 'dummy_wa_phone_id',
    isProduction: true
  });

  // Fail loudly if any network transport is even attempted during paused test execution
  notifService.sendLiveEmailMessage = async () => {
    throw new Error('sendLiveEmailMessage must not be invoked when paused');
  };
  notifService.sendLiveSmsMessage = async () => {
    throw new Error('sendLiveSmsMessage must not be invoked when paused');
  };
  notifService.sendLiveWhatsAppMessage = async () => {
    throw new Error('sendLiveWhatsAppMessage must not be invoked when paused');
  };

  const reqService = new RequestService(db, notifService);
  const res = reqService.submitStayRequest({
    guestName: 'Dry Run Traveler',
    guestEmail: 'dryrun.traveler@example.com',
    guestPhone: '+919900000001',
    destination: 'Manali',
    checkInDate: '2027-06-10',
    checkOutDate: '2027-06-14',
    numRooms: 1,
    numAdults: 2,
    totalBudgetINR: 30000,
    termsAccepted: true
  });
  assert.ok(res.id && res.reference, 'Request creation still succeeds locally');

  // Verify SMS OTP path is also suppressed
  const smsRes = notifService.send({
    destination: '+919876548016',
    channel: 'sms',
    templateCode: 'auth_otp_code',
    eventType: 'auth.otp',
    payload: { otpCode: '123456' }
  });
  assert.strictEqual(smsRes.isMock, true);
  assert.ok(smsRes.providerMessageId.startsWith('mock_paused_sms_'));

  await notifService.waitForPendingDispatches();

  assert.strictEqual(notifService.pendingDispatches.length, 0, 'No pending live network dispatches allowed');
  assert.ok(notifService.mockLogs.length >= 2, 'Paused notifications should be captured in mockLogs');

  // Direct method call checks on fresh NotificationService instance
  const directNotif = new NotificationService(db);
  assert.strictEqual(directNotif.isLiveDispatchPaused(), true);
  const directEmail = await directNotif.sendLiveEmailMessage('amanvishwakarma8016@gmail.com', 'Test', '<p>Test</p>');
  const directSms = await directNotif.sendLiveSmsMessage('+919876548016', 'OTP', '123456');
  const directWa = await directNotif.sendLiveWhatsAppMessage('+919876548016', 'Hi');
  assert.strictEqual(directEmail.paused, true);
  assert.strictEqual(directSms.paused, true);
  assert.strictEqual(directWa.paused, true);

  console.log('TEST PASSED: Outbound fake/test emails, SMS & WhatsApp strictly paused (mockLogs=' + notifService.mockLogs.length + ').');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
