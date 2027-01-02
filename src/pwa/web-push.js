const crypto = require('crypto');

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromB64url(str) {
  const s = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4));
  return Buffer.from(s + pad, 'base64');
}

function ensurePushTable(db) {
  db.execute(`
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      endpoint TEXT NOT NULL UNIQUE,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      user_agent TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);
}

function getOrCreateVapidKeys(db) {
  const envPub = String(process.env.VAPID_PUBLIC_KEY || '').trim();
  const envPriv = String(process.env.VAPID_PRIVATE_KEY || '').trim();
  if (envPub && envPriv) {
    return { publicKey: envPub, privateKey: envPriv };
  }
  try {
    const pubRow = db.queryOne("SELECT value FROM system_settings WHERE key = 'vapid_public_key'");
    const privRow = db.queryOne("SELECT value FROM system_settings WHERE key = 'vapid_private_key'");
    if (pubRow?.value && privRow?.value) {
      return { publicKey: pubRow.value, privateKey: privRow.value };
    }
  } catch (_) {}

  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const publicKey = b64url(ecdh.getPublicKey());
  const privateKey = b64url(ecdh.getPrivateKey());
  try {
    db.execute(`
      INSERT INTO system_settings (key, value, description, updated_at)
      VALUES ('vapid_public_key', ?, 'Web Push VAPID public key', datetime('now'))
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')
    `, [publicKey]);
    db.execute(`
      INSERT INTO system_settings (key, value, description, updated_at)
      VALUES ('vapid_private_key', ?, 'Web Push VAPID private key', datetime('now'))
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')
    `, [privateKey]);
  } catch (_) {}
  return { publicKey, privateKey };
}

function signVapidJwt(audience, subject, publicKeyB64, privateKeyB64) {
  const header = b64url(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600;
  const payload = b64url(JSON.stringify({ aud: audience, exp, sub: subject }));
  const unsigned = `${header}.${payload}`;

  const pubBytes = fromB64url(publicKeyB64);
  const privBytes = fromB64url(privateKeyB64);
  const jwk = {
    kty: 'EC',
    crv: 'P-256',
    x: b64url(pubBytes.subarray(1, 33)),
    y: b64url(pubBytes.subarray(33, 65)),
    d: b64url(privBytes)
  };
  const keyObj = crypto.createPrivateKey({ key: jwk, format: 'jwk' });
  const sig = crypto.sign('sha256', Buffer.from(unsigned), { key: keyObj, dsaEncoding: 'ieee-p1363' });
  return `${unsigned}.${b64url(sig)}`;
}

function encryptWebPushPayload(subscription, payloadObj) {
  const userPub = fromB64url(subscription.p256dh);
  const userAuth = fromB64url(subscription.auth);
  const serverEcdh = crypto.createECDH('prime256v1');
  serverEcdh.generateKeys();
  const serverPub = serverEcdh.getPublicKey();
  const sharedSecret = serverEcdh.computeSecret(userPub);

  const salt = crypto.randomBytes(16);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), userPub, serverPub]);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', sharedSecret, userAuth, keyInfo, 32));

  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));

  const plaintext = Buffer.concat([Buffer.from(JSON.stringify(payloadObj), 'utf8'), Buffer.from([0x02])]);
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);

  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(4096, 0);
  const idLen = Buffer.from([serverPub.length]);
  return Buffer.concat([salt, rs, idLen, serverPub, ciphertext]);
}

async function sendWebPushNotification(db, subscription, payloadObj) {
  const keys = getOrCreateVapidKeys(db);
  const url = new URL(subscription.endpoint);
  const jwt = signVapidJwt(url.origin, 'mailto:tripmozy@gmail.com', keys.publicKey, keys.privateKey);
  const body = encryptWebPushPayload(subscription, payloadObj);

  const res = await fetch(subscription.endpoint, {
    method: 'POST',
    headers: {
      'Authorization': `vapid t=${jwt}, k=${keys.publicKey}`,
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      'TTL': '86400',
      'Urgency': 'high'
    },
    body
  });
  if (res.status === 404 || res.status === 410) {
    try { db.execute('DELETE FROM push_subscriptions WHERE endpoint = ?', [subscription.endpoint]); } catch (_) {}
  }
  return { ok: res.ok, status: res.status };
}

async function sendPushToUser(db, userId, payloadObj) {
  if (!userId) return { sent: 0 };
  ensurePushTable(db);
  const subs = db.query('SELECT * FROM push_subscriptions WHERE user_id = ?', [userId]);
  if (!subs.length) return { sent: 0 };
  let sent = 0;
  for (const sub of subs) {
    try {
      const r = await sendWebPushNotification(db, sub, payloadObj);
      if (r.ok) sent++;
    } catch (_) {}
  }
  return { sent };
}

module.exports = {
  ensurePushTable,
  getOrCreateVapidKeys,
  sendWebPushNotification,
  sendPushToUser
};
