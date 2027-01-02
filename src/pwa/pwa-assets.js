const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT_DIR = path.resolve(__dirname, '..', '..');
const DEFAULT_ICON_FALLBACK_HASH = 'tm3d2026v1';

function computeReleaseVersions() {
  const appHash = crypto.createHash('sha256');
  const iconHash = crypto.createHash('sha256');

  // Vercel injects VERCEL_GIT_COMMIT_SHA / VERCEL_DEPLOYMENT_ID on every deployment
  const envStamp = [
    process.env.VERCEL_GIT_COMMIT_SHA || '',
    process.env.VERCEL_DEPLOYMENT_ID || '',
    process.env.VERCEL_BUILD_ID || ''
  ].join(':');
  appHash.update(envStamp);

  const codeFiles = [
    'package.json',
    'src/pwa/pwa-assets.js',
    'public/assets/tripmozy-pwa.js',
    'public/assets/tripmozy-pwa-app.js',
    'public/assets/pwa-welcome.gif',
    'public/assets/tripmozy-tour-guide.js',
    'public/assets/tripmozy-help.js',
    'public/assets/tripmozy-motion.js',
    'public/index.html',
    'public/smart-tour-booking.html',
    'public/customer-booking.html',
    'public/partner-dashboard.html',
    'public/admin.html',
    'public/login.html',
    'public/offline.html'
  ];

  for (const rel of codeFiles) {
    try {
      const full = path.join(ROOT_DIR, rel);
      if (fs.existsSync(full)) {
        const stat = fs.statSync(full);
        appHash.update(`${rel}:${stat.size}:${Math.floor(stat.mtimeMs)}|`);
      }
    } catch (_) {}
  }

  let hashedAnyIcon = false;
  const iconFiles = [
    'public/icons/icon-96.png',
    'public/icons/icon-144.png',
    'public/icons/icon-192.png',
    'public/icons/icon-256.png',
    'public/icons/icon-512.png',
    'public/icons/icon-maskable-192.png',
    'public/icons/icon-maskable-512.png',
    'public/apple-touch-icon.png'
  ];
  for (const rel of iconFiles) {
    try {
      const full = path.join(ROOT_DIR, rel);
      if (fs.existsSync(full)) {
        const buf = fs.readFileSync(full);
        iconHash.update(buf);
        appHash.update(buf.subarray(0, Math.min(buf.length, 256)));
        hashedAnyIcon = true;
      }
    } catch (_) {}
  }

  const version = appHash.digest('hex').slice(0, 12);
  const iconVersion = hashedAnyIcon ? iconHash.digest('hex').slice(0, 10) : DEFAULT_ICON_FALLBACK_HASH;
  return { version, iconVersion };
}

const RELEASE = computeReleaseVersions();

function getReleaseInfo() {
  return {
    version: RELEASE.version,
    iconVersion: RELEASE.iconVersion
  };
}

function renderManifestJson(origin) {
  const iv = encodeURIComponent(RELEASE.iconVersion);
  const cleanOrigin = (origin && typeof origin === 'string') ? origin.replace(/\/+$/, '') : '';
  const relatedApps = cleanOrigin
    ? [{ platform: 'webapp', url: `${cleanOrigin}/manifest.webmanifest` }]
    : [];
  return JSON.stringify({
    id: '/',
    name: 'TripMozy — Private India Journeys & Direct Tour Commissioning',
    short_name: 'TripMozy',
    description: 'Private Indian journey commissioning marketplace connecting travelers directly with verified regional tour operators under full escrow protection.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    display_override: ['standalone', 'minimal-ui'],
    orientation: 'any',
    background_color: '#F7F5F0',
    theme_color: '#14171C',
    lang: 'en-IN',
    dir: 'ltr',
    categories: ['travel', 'lifestyle'],
    prefer_related_applications: false,
    related_applications: relatedApps,
    icons: [
      {
        src: `/icons/icon-96.png?v=${iv}`,
        sizes: '96x96',
        type: 'image/png',
        purpose: 'any'
      },
      {
        src: `/icons/icon-144.png?v=${iv}`,
        sizes: '144x144',
        type: 'image/png',
        purpose: 'any'
      },
      {
        src: `/icons/icon-192.png?v=${iv}`,
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any'
      },
      {
        src: `/icons/icon-256.png?v=${iv}`,
        sizes: '256x256',
        type: 'image/png',
        purpose: 'any'
      },
      {
        src: `/icons/icon-512.png?v=${iv}`,
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any'
      },
      {
        src: `/icons/icon-maskable-192.png?v=${iv}`,
        sizes: '192x192',
        type: 'image/png',
        purpose: 'maskable'
      },
      {
        src: `/icons/icon-maskable-512.png?v=${iv}`,
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable'
      }
    ],
    shortcuts: [
      {
        name: 'Tour Tailoring Studio',
        short_name: 'Tour Studio',
        description: 'Submit a bespoke tour request directly to verified Indian operators',
        url: '/smart-tour-booking',
        icons: [{ src: `/icons/icon-192.png?v=${iv}`, sizes: '192x192', type: 'image/png' }]
      },
      {
        name: 'My Bookings & Offers',
        short_name: 'My Bookings',
        description: 'Track live operator offers, hold timers, and escrow receipts',
        url: '/booking',
        icons: [{ src: `/icons/icon-192.png?v=${iv}`, sizes: '192x192', type: 'image/png' }]
      },
      {
        name: 'Partner Dispatch Desk',
        short_name: 'Partner Desk',
        description: 'Review incoming tour dispatches and respond to traveler briefs',
        url: '/partner/dashboard',
        icons: [{ src: `/icons/icon-192.png?v=${iv}`, sizes: '192x192', type: 'image/png' }]
      }
    ]
  }, null, 2) + '\n';
}

function renderServiceWorkerJs() {
  const cacheName = `tripmozy-pwa-${RELEASE.version}`;
  const iv = encodeURIComponent(RELEASE.iconVersion);
  return `/* TripMozy Auto-Updating PWA Service Worker — build=${RELEASE.version} */
const CACHE_NAME = '${cacheName}';
const ASSET_VERSION = '${RELEASE.version}';

const PRECACHE_ASSETS = [
  '/offline',
  '/manifest.webmanifest',
  '/images/tripmozy-logo.png?v=${iv}',
  '/favicon-32x32.png?v=${iv}',
  '/apple-touch-icon.png?v=${iv}',
  '/icons/icon-144.png?v=${iv}',
  '/icons/icon-192.png?v=${iv}',
  '/icons/icon-256.png?v=${iv}',
  '/icons/icon-512.png?v=${iv}',
  '/assets/tripmozy-motion.js',
  '/assets/tripmozy-help.js',
  '/assets/tripmozy-pwa.js',
  '/assets/tripmozy-pwa-app.js',
  '/assets/pwa-welcome.gif',
  '/assets/tripmozy-tour-guide.js',
  '/images/hero-himalaya.jpg',
  '/images/hero-jaipur-palace.jpg',
  '/images/service-cab.jpg',
  '/images/circuit-goa.jpg',
  '/images/circuit-rajasthan.jpg',
  '/images/covers/kedarnath-temple.jpg',
  '/images/covers/darjeeling-hills.jpg',
  '/images/covers/kashmir-alpine.jpg'
];

const INLINE_OFFLINE_HTML = \`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <title>Offline | TripMozy</title>
  <style>
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #F7F5F0; color: #14171C; min-height: 100vh; display: grid; place-items: center; padding: 24px; }
    .card { max-width: 420px; width: 100%; background: #FFFFFF; border: 1px solid #C9C2B4; border-top: 3px solid #9E6B30; padding: 32px 26px; text-align: center; box-shadow: 0 20px 44px rgba(17,19,23,0.08); }
    .logo { width: 64px; height: 64px; margin: 0 auto 16px; display: block; border-radius: 14px; }
    h1 { font-size: 24px; margin: 0 0 8px; font-weight: 600; }
    p { font-size: 14px; color: #484E57; line-height: 1.55; margin: 0 0 22px; }
    button { background: #14171C; color: #F7F5F0; border: 1px solid #9E6B30; padding: 11px 20px; font-size: 13px; font-weight: 600; letter-spacing: 0.05em; text-transform: uppercase; cursor: pointer; }
  </style>
</head>
<body>
  <div class="card">
    <img class="logo" src="/icons/icon-192.png?v=${iv}" alt="TripMozy">
    <h1>You Are Offline</h1>
    <p id="tmOfflineMsg">Reconnect to the internet to commission new journeys, inspect live partner quotes, or complete escrow payments.</p>
    <button type="button" onclick="(function(b){b.disabled=true;b.textContent='Checking...';fetch('/health',{cache:'no-store'}).then(function(r){if(r&&r.ok){if(/^\\\\/offline(\\\\.html)?\\\\/?$/i.test(location.pathname)){location.replace('/');}else{location.reload();}}else{throw 0;}}).catch(function(){b.disabled=false;b.textContent='Try Again';var m=document.getElementById('tmOfflineMsg');if(m)m.textContent='Still offline. Please check your connection and try again.';});})(this)">Try Again</button>
  </div>
</body>
</html>\`;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await Promise.allSettled(
        PRECACHE_ASSETS.map(async (assetUrl) => {
          try {
            const res = await fetch(assetUrl, { cache: 'no-cache' });
            if (res && res.ok && !res.redirected && res.type === 'basic') {
              await cache.put(assetUrl, res.clone());
            }
          } catch (_) {}
        })
      );
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
      .then(async () => {
        try {
          const allClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
          for (const client of allClients) {
            client.postMessage({ type: 'TM_PWA_UPDATED', version: ASSET_VERSION });
          }
        } catch (_) {}
      })
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  } else if (event.data && event.data.type === 'CLEAR_CACHES') {
    event.waitUntil(
      caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
    );
  } else if (event.data && event.data.type === 'PREFETCH_URLS' && Array.isArray(event.data.urls)) {
    event.waitUntil(
      caches.open(CACHE_NAME).then(async (cache) => {
        await Promise.allSettled(
          event.data.urls.slice(0, 8).map(async (u) => {
            try {
              const existing = await cache.match(u);
              if (existing) return;
              const res = await fetch(u, { credentials: 'same-origin' });
              if (res && res.ok && !res.redirected && res.type === 'basic') {
                await cache.put(u, res.clone());
              }
            } catch (_) {}
          })
        );
      })
    );
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (!req || req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch (_) {
    return;
  }

  // Only handle same-origin HTTP(S) traffic; leave APIs, actions, health & external CDNs untouched
  if (url.origin !== self.location.origin) return;
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname === '/api' ||
    url.pathname.startsWith('/action') ||
    url.pathname.startsWith('/health') ||
    url.pathname === '/sw.js'
  ) {
    return;
  }

  // Navigation / HTML requests: Network-first with revalidation so phone/desktop PWAs always stay live
  if (req.mode === 'navigate' || (req.headers.get('accept') || '').includes('text/html')) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok && !res.redirected && res.type === 'basic') {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(async () => {
          const cachedPage = await caches.match(req, { ignoreSearch: true });
          if (cachedPage && !cachedPage.redirected) return cachedPage;
          const offlineShell = await caches.match('/offline');
          if (offlineShell && !offlineShell.redirected) return offlineShell;
          return new Response(INLINE_OFFLINE_HTML, {
            status: 200,
            headers: { 'Content-Type': 'text/html; charset=utf-8' }
          });
        })
    );
    return;
  }

  // Shared client scripts & manifest: Network-first with cache fallback so deployed JS fixes apply immediately
  if (url.pathname.startsWith('/assets/') || url.pathname === '/manifest.webmanifest') {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        try {
          const res = await fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' });
          if (res && res.ok && !res.redirected && res.type === 'basic') {
            cache.put(req, res.clone()).catch(() => {});
            return res;
          }
        } catch (_) {}
        const cached = await cache.match(req, { ignoreSearch: true });
        return cached || Response.error();
      })
    );
    return;
  }

  // Static images & icons: Stale-while-revalidate for crisp fast standalone launches + fresh background sync
  if (
    url.pathname.startsWith('/images/') ||
    url.pathname.startsWith('/icons/') ||
    url.pathname === '/favicon.ico' ||
    url.pathname === '/favicon-32x32.png' ||
    url.pathname === '/apple-touch-icon.png' ||
    url.pathname === '/favicon.svg'
  ) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const exactCached = await cache.match(req);
        const networkFetch = fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' })
          .then((res) => {
            if (res && res.ok && !res.redirected && res.type === 'basic') {
              cache.put(req, res.clone()).catch(() => {});
            }
            return res;
          })
          .catch(() => null);
        if (exactCached) {
          return exactCached;
        }
        const netRes = await networkFetch;
        if (netRes) return netRes;
        return (await cache.match(req, { ignoreSearch: true })) || Response.error();
      })
    );
  }
});

self.addEventListener('push', (event) => {
  let data = { title: 'TripMozy', body: 'You have a new trip update.', url: '/?pwa-app=1' };
  try {
    if (event.data) {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') data = Object.assign(data, parsed);
    }
  } catch (_) {
    try { if (event.data) data.body = event.data.text() || data.body; } catch (_) {}
  }
  event.waitUntil(
    self.registration.showNotification(data.title || 'TripMozy', {
      body: data.body || 'Tap to view details in TripMozy.',
      icon: '/icons/icon-192.png?v=${iv}',
      badge: '/icons/icon-192.png?v=${iv}',
      tag: data.tag || 'tripmozy-alert',
      renotify: true,
      data: { url: data.url || '/?pwa-app=1' }
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification && event.notification.data && event.notification.data.url) || '/?pwa-app=1';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url && client.url.startsWith(self.location.origin) && 'focus' in client) {
          client.navigate(targetUrl).catch(() => {});
          return client.focus();
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(targetUrl);
    })
  );
});
`;
}

module.exports = {
  getReleaseInfo,
  renderManifestJson,
  renderServiceWorkerJs
};
