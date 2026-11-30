/* TripMozy PWA Service Worker — Non-intrusive live behavior + offline app-shell support */
const CACHE_NAME = 'tripmozy-pwa-v2';

const PRECACHE_ASSETS = [
  '/offline',
  '/manifest.webmanifest',
  '/images/tripmozy-logo.png',
  '/favicon-32x32.png',
  '/apple-touch-icon.png',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/assets/tripmozy-motion.js',
  '/assets/tripmozy-help.js',
  '/assets/tripmozy-pwa.js'
];

const INLINE_OFFLINE_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <title>Offline | TripMozy</title>
  <style>
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #F7F5F0; color: #14171C; min-height: 100vh; display: grid; place-items: center; padding: 24px; }
    .card { max-width: 420px; width: 100%; background: #FFFFFF; border: 1px solid #C9C2B4; border-top: 3px solid #9E6B30; padding: 32px 26px; text-align: center; box-shadow: 0 20px 44px rgba(17,19,23,0.08); }
    .logo { width: 56px; height: 56px; margin: 0 auto 16px; display: block; }
    h1 { font-size: 24px; margin: 0 0 8px; font-weight: 600; }
    p { font-size: 14px; color: #484E57; line-height: 1.55; margin: 0 0 22px; }
    button { background: #14171C; color: #F7F5F0; border: 1px solid #9E6B30; padding: 11px 20px; font-size: 13px; font-weight: 600; letter-spacing: 0.05em; text-transform: uppercase; cursor: pointer; }
  </style>
</head>
<body>
  <div class="card">
    <img class="logo" src="/images/tripmozy-logo.png" alt="TripMozy">
    <h1>You Are Offline</h1>
    <p id="tmOfflineMsg">Reconnect to the internet to commission new journeys, inspect live partner quotes, or complete escrow payments.</p>
    <button type="button" onclick="(function(b){b.disabled=true;b.textContent='Checking...';fetch('/health',{cache:'no-store'}).then(function(r){if(r&&r.ok){if(/^\\/offline(\\.html)?\\/?$/i.test(location.pathname)){location.replace('/');}else{location.reload();}}else{throw 0;}}).catch(function(){b.disabled=false;b.textContent='Try Again';var m=document.getElementById('tmOfflineMsg');if(m)m.textContent='Still offline. Please check your connection and try again.';});})(this)">Try Again</button>
  </div>
</body>
</html>`;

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
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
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

  // Navigation / HTML requests: Network-first so website/app state and UI always match live server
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

  // Shared client scripts & manifest: Network-first with cache fallback so updates apply immediately
  if (url.pathname.startsWith('/assets/') || url.pathname === '/manifest.webmanifest') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok && !res.redirected && res.type === 'basic') {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(req, { ignoreSearch: true }))
    );
    return;
  }

  // Static images & icons: Stale-while-revalidate for crisp fast standalone launches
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
        const cached = await cache.match(req, { ignoreSearch: true });
        const networkFetch = fetch(req)
          .then((res) => {
            if (res && res.ok && !res.redirected && res.type === 'basic') {
              cache.put(req, res.clone()).catch(() => {});
            }
            return res;
          })
          .catch(() => cached);
        return cached || networkFetch;
      })
    );
  }
});
