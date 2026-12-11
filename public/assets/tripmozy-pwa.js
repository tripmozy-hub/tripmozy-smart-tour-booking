/* TripMozy Universal Auto-Updating PWA Engine & Cross-Device Download App Popup */
(function () {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (window.__tmPwaLoaded) return;
  window.__tmPwaLoaded = true;

  var INSTALLED_KEY = 'tm_pwa_installed_v2';
  var LEGACY_INSTALLED_KEY = 'tm_pwa_installed_v1';
  var LEGACY_SESSION_DISMISS_KEY = 'tm_pwa_dismissed_session';
  var LEGACY_DISMISS_KEY = 'tm_pwa_dismissed_until';
  var KNOWN_VERSION_KEY = 'tm_pwa_known_ver_v1';
  var RELOADED_VER_KEY = 'tm_pwa_reloaded_for_ver';
  var RUNNING_VER_KEY = 'tm_pwa_running_ver';
  var SHOW_DELAY_MS = 650;
  var MIN_UPDATE_CHECK_MS = 15000;
  var PERIODIC_UPDATE_CHECK_MS = 120000;

  var deferredPrompt = null;
  var popupRoot = null;
  var updateBannerRoot = null;
  var swRegistration = null;
  var initialControllerPresent = Boolean(
    typeof navigator !== 'undefined' && navigator.serviceWorker && navigator.serviceWorker.controller
  );
  var currentRunningVersion = null;
  var currentIconVersion = null;
  var dismissedInPageView = false;

  function getAppLogoUrl() {
    return currentIconVersion
      ? '/icons/icon-192.png?v=' + encodeURIComponent(currentIconVersion)
      : '/icons/icon-192.png';
  }

  function refreshRenderedLogos(forceReload) {
    var baseSrc = getAppLogoUrl();
    var src = forceReload
      ? (baseSrc + (baseSrc.indexOf('?') === -1 ? '?' : '&') + 'r=' + Date.now())
      : baseSrc;
    var icons = document.querySelectorAll('.tm-pwa-icon, .tm-upd-icon');
    for (var i = 0; i < icons.length; i++) {
      if (forceReload || icons[i].getAttribute('src') !== src) {
        icons[i].setAttribute('src', src);
      }
    }
  }
  var updateDismissedInPageView = false;
  var lastUpdateCheckAt = 0;
  var reloadScheduled = false;

  // Clean up legacy sticky dismiss/install flags so non-downloaded visitors always get prompted
  try {
    window.localStorage.removeItem(LEGACY_DISMISS_KEY);
    window.localStorage.removeItem(LEGACY_INSTALLED_KEY);
    window.sessionStorage.removeItem(LEGACY_SESSION_DISMISS_KEY);
  } catch (_) {}

  try {
    currentRunningVersion = window.sessionStorage.getItem(RUNNING_VER_KEY) || null;
  } catch (_) {}

  function isStandaloneApp() {
    try {
      if (window.navigator && window.navigator.standalone === true) return true;
      if (window.matchMedia) {
        if (
          window.matchMedia('(display-mode: standalone)').matches ||
          window.matchMedia('(display-mode: fullscreen)').matches ||
          window.matchMedia('(display-mode: minimal-ui)').matches
        ) {
          return true;
        }
      }
      if (document.referrer && document.referrer.indexOf('android-app://') === 0) return true;
    } catch (_) {}
    return false;
  }

  function isInstalledOnDevice() {
    if (isStandaloneApp()) {
      try { window.localStorage.setItem(INSTALLED_KEY, '1'); } catch (_) {}
      return true;
    }
    try {
      if (window.localStorage.getItem(INSTALLED_KEY) === '1') return true;
    } catch (_) {}
    return false;
  }

  function ensureKnownVersionBaseline(ver) {
    if (!ver) return;
    try {
      if (!window.localStorage.getItem(KNOWN_VERSION_KEY)) {
        window.localStorage.setItem(KNOWN_VERSION_KEY, String(ver));
      }
    } catch (_) {}
  }

  function markInstalled(knownVer) {
    try {
      window.localStorage.setItem(INSTALLED_KEY, '1');
    } catch (_) {}
    var baseline = knownVer || currentRunningVersion;
    if (baseline) {
      ensureKnownVersionBaseline(baseline);
    } else {
      try {
        fetch('/api/pwa-version?t=' + Date.now(), { cache: 'no-store' })
          .then(function (r) { return r && r.ok ? r.json() : null; })
          .then(function (data) {
            if (data && data.version) {
              currentRunningVersion = data.version;
              ensureKnownVersionBaseline(data.version);
            }
          })
          .catch(function () {});
      } catch (_) {}
    }
  }

  function clearInstalledMark() {
    try {
      window.localStorage.removeItem(INSTALLED_KEY);
      window.localStorage.removeItem(KNOWN_VERSION_KEY);
    } catch (_) {}
  }

  function clearStaleCaches() {
    if (!('caches' in window)) return Promise.resolve();
    return caches.keys()
      .then(function (keys) {
        return Promise.all(keys.map(function (k) { return caches.delete(k); }));
      })
      .catch(function () {});
  }

  function showUpdateToast(version) {
    if (!document.body || updateDismissedInPageView) return;
    if (document.getElementById('tmUpdateBanner')) return;
    injectStyles();
    var banner = document.createElement('div');
    banner.id = 'tmUpdateBanner';
    banner.setAttribute('role', 'status');
    banner.innerHTML = [
      '<div class="tm-upd-card">',
      '  <img class="tm-upd-icon" src="' + getAppLogoUrl() + '" alt="TripMozy" width="30" height="30">',
      '  <div class="tm-upd-text">',
      '    <strong>Update TripMozy App</strong>',
      '    <span>A new version is available. Tap Update App to get the latest updates.</span>',
      '  </div>',
      '  <button type="button" class="tm-upd-btn" id="tmUpdNowBtn">Update App</button>',
      '  <button type="button" class="tm-upd-close" id="tmUpdCloseBtn" aria-label="Dismiss update popup">&times;</button>',
      '</div>'
    ].join('\n');
    document.body.appendChild(banner);
    updateBannerRoot = banner;

    var btn = document.getElementById('tmUpdNowBtn');
    var close = document.getElementById('tmUpdCloseBtn');
    if (btn) {
      btn.addEventListener('click', function () {
        if (version) {
          try { window.localStorage.setItem(KNOWN_VERSION_KEY, String(version)); } catch (_) {}
          try { window.sessionStorage.setItem(RELOADED_VER_KEY, String(version)); } catch (_) {}
          try { window.sessionStorage.setItem(RUNNING_VER_KEY, String(version)); } catch (_) {}
        }
        if (swRegistration && swRegistration.waiting) {
          activateWaitingWorker(swRegistration.waiting);
        }
        clearStaleCaches().finally(function () {
          window.location.reload();
        });
      });
    }
    if (close) {
      close.addEventListener('click', function () {
        updateDismissedInPageView = true;
        banner.remove();
      });
    }
  }

  function applyLiveUpdate(targetVersion) {
    if (reloadScheduled) return;
    if (!isInstalledOnDevice()) {
      // Non-downloaded browser visitors only see the Download App popup, not Update App
      return;
    }
    var verStr = String(targetVersion || '');
    if (verStr && !verStr.startsWith('sw-')) {
      showUpdateToast(verStr);
    } else if (currentRunningVersion) {
      showUpdateToast(currentRunningVersion);
    }
  }

  function activateWaitingWorker(worker) {
    if (!worker) return;
    try {
      worker.postMessage({ type: 'SKIP_WAITING' });
    } catch (_) {}
  }

  function checkForAppUpdate(force) {
    var now = Date.now();
    if (!force && now - lastUpdateCheckAt < MIN_UPDATE_CHECK_MS) return;
    lastUpdateCheckAt = now;

    if (swRegistration && typeof swRegistration.update === 'function') {
      try {
        swRegistration.update().catch(function () {});
      } catch (_) {}
    }

    try {
      fetch('/api/pwa-version?t=' + now, { cache: 'no-store' })
        .then(function (r) { return r && r.ok ? r.json() : null; })
        .then(function (data) {
          if (!data || !data.version) return;
          currentRunningVersion = data.version;
          if (data.iconVersion) {
            currentIconVersion = data.iconVersion;
            refreshRenderedLogos();
          }
          try { window.sessionStorage.setItem(RUNNING_VER_KEY, data.version); } catch (_) {}

          if (!isInstalledOnDevice()) {
            return;
          }

          var knownVersion = null;
          try { knownVersion = window.localStorage.getItem(KNOWN_VERSION_KEY); } catch (_) {}

          if (!knownVersion) {
            ensureKnownVersionBaseline(data.version);
            return;
          }

          if (data.version !== knownVersion) {
            if (swRegistration && swRegistration.waiting) {
              activateWaitingWorker(swRegistration.waiting);
            }
            showUpdateToast(data.version);
          }
        })
        .catch(function () {});
    } catch (_) {}
  }

  function detectPlatform() {
    var ua = (navigator.userAgent || '').toLowerCase();
    var isIpadTouch =
      ua.indexOf('macintosh') !== -1 &&
      typeof navigator.maxTouchPoints === 'number' &&
      navigator.maxTouchPoints > 1;
    var isIOS = /iphone|ipad|ipod/.test(ua) || isIpadTouch;
    var isAndroid = /android/.test(ua);
    var isSamsung = /samsungbrowser/.test(ua);
    var isInAppWebView = /fbav|fban|instagram|whatsapp|line\/|micromessenger|snapchat|; wv\)/.test(ua);
    var isMacSafari =
      !isIOS &&
      ua.indexOf('macintosh') !== -1 &&
      ua.indexOf('safari') !== -1 &&
      ua.indexOf('chrome') === -1 &&
      ua.indexOf('crios') === -1 &&
      ua.indexOf('edg') === -1;
    var isFirefox = /firefox|fxios/.test(ua);
    var isCriOS = /crios|edgios/.test(ua);
    return {
      isIOS: isIOS,
      isAndroid: isAndroid,
      isSamsung: isSamsung,
      isInAppWebView: isInAppWebView,
      isMacSafari: isMacSafari,
      isFirefox: isFirefox,
      isCriOS: isCriOS
    };
  }

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) {
      checkForAppUpdate(true);
      return;
    }
    var isLocal =
      window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1' ||
      window.location.hostname === '[::1]';
    if (window.location.protocol !== 'https:' && !isLocal) return;

    try {
      navigator.serviceWorker.addEventListener('controllerchange', function () {
        refreshRenderedLogos(true);
        if (!initialControllerPresent) {
          initialControllerPresent = true;
          return;
        }
        applyLiveUpdate(currentRunningVersion || ('sw-' + Date.now()));
      });

      navigator.serviceWorker.addEventListener('message', function (event) {
        if (event && event.data && event.data.type === 'TM_PWA_UPDATED') {
          refreshRenderedLogos(true);
          if (event.data.version && currentRunningVersion && event.data.version !== currentRunningVersion) {
            applyLiveUpdate(event.data.version);
          }
        }
      });

      navigator.serviceWorker
        .register('/sw.js', { scope: '/', updateViaCache: 'none' })
        .then(function (reg) {
          swRegistration = reg;
          if (reg.waiting) {
            activateWaitingWorker(reg.waiting);
          }
          reg.addEventListener('updatefound', function () {
            var newWorker = reg.installing;
            if (!newWorker) return;
            newWorker.addEventListener('statechange', function () {
              if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
                activateWaitingWorker(newWorker);
              }
            });
          });
          setTimeout(function () { checkForAppUpdate(true); }, 1000);
        })
        .catch(function () {});
    } catch (_) {}

    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') {
        checkForAppUpdate(false);
      }
    });
    window.addEventListener('pageshow', function (e) {
      if (e && e.persisted) {
        checkForAppUpdate(true);
      } else {
        checkForAppUpdate(false);
      }
    });
    window.addEventListener('focus', function () {
      checkForAppUpdate(false);
    });
    window.addEventListener('online', function () {
      checkForAppUpdate(true);
    });
    setInterval(function () {
      if (document.visibilityState === 'visible') {
        checkForAppUpdate(false);
      }
    }, PERIODIC_UPDATE_CHECK_MS);
  }

  // Capture Chrome / Android / Edge native install event as early as possible
  window.addEventListener('beforeinstallprompt', function (e) {
    if (isStandaloneApp()) return;
    e.preventDefault();
    deferredPrompt = e;
    clearInstalledMark();
    syncButtonCopy();
    if (!dismissedInPageView && document.body) {
      renderPopup();
      showPopup();
    }
  });

  window.addEventListener('appinstalled', function () {
    deferredPrompt = null;
    markInstalled(currentRunningVersion);
    hidePopup();
  });

  function injectStyles() {
    if (document.getElementById('tmPwaStyles')) return;
    var style = document.createElement('style');
    style.id = 'tmPwaStyles';
    style.textContent = [
      'body.tm-pwa-app-mode .site-footer, body.tm-pwa-app-mode #tmPwaRoot { display: none !important; }',
      '#tmPwaRoot {',
      '  position: fixed;',
      '  left: 22px;',
      '  bottom: calc(20px + env(safe-area-inset-bottom, 0px));',
      '  z-index: 845;',
      '  width: min(352px, calc(100vw - 24px));',
      '  font-family: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;',
      '  color: #14171C;',
      '  line-height: 1.4;',
      '  display: none;',
      '}',
      '#tmPwaRoot.is-visible {',
      '  display: block;',
      '  animation: tmPwaSlideIn 0.28s cubic-bezier(0.22, 1, 0.36, 1) forwards;',
      '}',
      '#tmPwaRoot * { box-sizing: border-box; }',
      '@keyframes tmPwaSlideIn {',
      '  from { opacity: 0; transform: translateY(14px); }',
      '  to { opacity: 1; transform: translateY(0); }',
      '}',
      '.tm-pwa-card {',
      '  background: #FFFFFF;',
      '  color: #14171C;',
      '  border: 1px solid #C9C2B4;',
      '  border-top: 3px solid #9E6B30;',
      '  border-radius: 3px;',
      '  box-shadow: 0 20px 44px rgba(17, 19, 23, 0.25);',
      '  overflow: hidden;',
      '}',
      '.tm-pwa-head {',
      '  padding: 12px 14px 10px;',
      '  background: #F7F5F0;',
      '  border-bottom: 1px solid #E2DDD3;',
      '  display: flex;',
      '  align-items: center;',
      '  gap: 11px;',
      '}',
      '.tm-pwa-icon {',
      '  width: 42px;',
      '  height: 42px;',
      '  border-radius: 10px;',
      '  background: transparent;',
      '  border: none;',
      '  padding: 0;',
      '  object-fit: cover;',
      '  flex-shrink: 0;',
      '}',
      '.tm-pwa-head-text { flex: 1; min-width: 0; }',
      '.tm-pwa-kicker {',
      '  font-family: "JetBrains Mono", ui-monospace, monospace;',
      '  font-size: 9.5px;',
      '  font-weight: 600;',
      '  letter-spacing: 0.12em;',
      '  text-transform: uppercase;',
      '  color: #7D5220;',
      '  margin-bottom: 1px;',
      '}',
      '.tm-pwa-title {',
      '  font-family: "Cormorant Garamond", Georgia, serif;',
      '  font-size: 20px;',
      '  font-weight: 600;',
      '  line-height: 1.12;',
      '  color: #14171C;',
      '  margin: 0;',
      '}',
      '.tm-pwa-close {',
      '  width: 28px;',
      '  height: 28px;',
      '  border: 1px solid #E2DDD3;',
      '  background: #FFFFFF;',
      '  color: #484E57;',
      '  border-radius: 2px;',
      '  cursor: pointer;',
      '  font-size: 16px;',
      '  line-height: 1;',
      '  display: inline-flex;',
      '  align-items: center;',
      '  justify-content: center;',
      '  flex-shrink: 0;',
      '}',
      '.tm-pwa-close:hover { background: #EFECE4; color: #14171C; }',
      '.tm-pwa-body { padding: 11px 14px 13px; }',
      '.tm-pwa-desc {',
      '  font-size: 12.5px;',
      '  color: #484E57;',
      '  margin: 0 0 10px;',
      '}',
      '.tm-pwa-badges {',
      '  display: flex;',
      '  flex-wrap: wrap;',
      '  gap: 6px;',
      '  margin-bottom: 11px;',
      '}',
      '.tm-pwa-badge {',
      '  font-family: "JetBrains Mono", ui-monospace, monospace;',
      '  font-size: 10px;',
      '  font-weight: 600;',
      '  letter-spacing: 0.04em;',
      '  padding: 2px 7px;',
      '  border-radius: 2px;',
      '  background: #F7F5F0;',
      '  border: 1px solid #E2DDD3;',
      '  color: #1B5E44;',
      '}',
      '.tm-pwa-guide {',
      '  display: none;',
      '  margin-bottom: 10px;',
      '  padding: 9px 11px;',
      '  background: #FDFCF9;',
      '  border: 1px solid #E2DDD3;',
      '  border-left: 3px solid #1B5E44;',
      '  border-radius: 2px;',
      '  font-size: 12px;',
      '  color: #14171C;',
      '}',
      '.tm-pwa-guide.is-open { display: block; }',
      '.tm-pwa-guide ol { margin: 4px 0 0; padding-left: 17px; }',
      '.tm-pwa-guide li { margin-bottom: 3px; }',
      '.tm-pwa-actions {',
      '  display: flex;',
      '  align-items: center;',
      '  gap: 8px;',
      '}',
      '.tm-pwa-btn-install {',
      '  flex: 1;',
      '  display: inline-flex;',
      '  align-items: center;',
      '  justify-content: center;',
      '  gap: 7px;',
      '  padding: 10px 14px;',
      '  background: #14171C;',
      '  color: #F7F5F0;',
      '  border: 1px solid #9E6B30;',
      '  border-radius: 2px;',
      '  font-family: inherit;',
      '  font-size: 12px;',
      '  font-weight: 700;',
      '  letter-spacing: 0.05em;',
      '  text-transform: uppercase;',
      '  cursor: pointer;',
      '  transition: background 0.18s ease, transform 0.18s ease;',
      '}',
      '.tm-pwa-btn-install:hover { background: #232730; transform: translateY(-1px); }',
      '.tm-pwa-btn-install:focus-visible { outline: 2px solid #9E6B30; outline-offset: 2px; }',
      '.tm-pwa-btn-later {',
      '  padding: 10px 12px;',
      '  background: #FFFFFF;',
      '  color: #484E57;',
      '  border: 1px solid #C9C2B4;',
      '  border-radius: 2px;',
      '  font-family: inherit;',
      '  font-size: 12px;',
      '  font-weight: 600;',
      '  cursor: pointer;',
      '  white-space: nowrap;',
      '}',
      '.tm-pwa-btn-later:hover { background: #F7F5F0; color: #14171C; }',
      '#tmUpdateBanner {',
      '  position: fixed;',
      '  top: calc(14px + env(safe-area-inset-top, 0px));',
      '  left: 50%;',
      '  transform: translateX(-50%);',
      '  z-index: 9800;',
      '  width: min(420px, calc(100vw - 24px));',
      '  font-family: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;',
      '}',
      '.tm-upd-card {',
      '  display: flex;',
      '  align-items: center;',
      '  gap: 10px;',
      '  padding: 10px 12px;',
      '  background: #14171C;',
      '  color: #F7F5F0;',
      '  border: 1px solid #9E6B30;',
      '  border-radius: 3px;',
      '  box-shadow: 0 14px 36px rgba(17, 19, 23, 0.35);',
      '}',
      '.tm-upd-icon { width: 30px; height: 30px; border-radius: 7px; background: transparent; padding: 0; object-fit: cover; flex-shrink: 0; }',
      '.tm-upd-text { flex: 1; min-width: 0; display: flex; flex-direction: column; font-size: 11.5px; color: #D1D5DB; }',
      '.tm-upd-text strong { font-size: 12.5px; color: #FFFFFF; }',
      '.tm-upd-btn { background: #9E6B30; color: #FFFFFF; border: none; border-radius: 2px; padding: 7px 11px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; cursor: pointer; white-space: nowrap; }',
      '.tm-upd-close { background: transparent; color: #9CA3AF; border: none; font-size: 17px; line-height: 1; padding: 4px; cursor: pointer; }',
      '@media (max-width: 640px) {',
      '  #tmPwaRoot {',
      '    left: 12px;',
      '    right: 12px;',
      '    width: auto;',
      '    bottom: calc(12px + env(safe-area-inset-bottom, 0px));',
      '  }',
      '  body.tm-has-help #tmPwaRoot {',
      '    bottom: calc(64px + env(safe-area-inset-bottom, 0px));',
      '  }',
      '  .tm-pwa-head { padding: 10px 12px 9px; gap: 10px; }',
      '  .tm-pwa-icon { width: 36px; height: 36px; }',
      '  .tm-pwa-title { font-size: 18px; }',
      '  .tm-pwa-body { padding: 9px 12px 11px; }',
      '  .tm-pwa-desc { font-size: 12px; margin-bottom: 8px; }',
      '  .tm-pwa-badges { display: none; }',
      '}',
      '@media (prefers-reduced-motion: reduce) {',
      '  #tmPwaRoot.is-visible { animation: none; }',
      '  .tm-pwa-btn-install { transition: none; }',
      '}',
      '@media print {',
      '  #tmPwaRoot, #tmUpdateBanner { display: none !important; }',
      '}'
    ].join('\n');
    document.head.appendChild(style);
  }

  function getDeviceInstructionsHtml() {
    var p = detectPlatform();
    if (p.isInAppWebView) {
      if (p.isIOS) {
        return '<strong>Open in Safari to Download App:</strong><ol><li>Tap the <strong>Safari</strong> compass or <strong>Share &rarr; Open in Safari</strong>.</li><li>In Safari, tap <strong>Share (&uarr;) &rarr; Add to Home Screen</strong>.</li></ol>';
      }
      return '<strong>Open in Chrome to Download App:</strong><ol><li>Tap the top-right menu (<strong>&vellip;</strong>) and choose <strong>Open in Chrome</strong>.</li><li>Tap <strong>Download App</strong> (or Chrome Menu &rarr; <strong>Install app</strong>).</li></ol>';
    }
    if (p.isIOS) {
      if (p.isCriOS) {
        return '<strong>Download on iPhone / iPad:</strong><ol><li>Tap the <strong>Share</strong> icon in the top-right address bar.</li><li>Scroll down and tap <strong>Add to Home Screen</strong> &rarr; <strong>Add</strong>.</li></ol>';
      }
      return '<strong>Download on iPhone / iPad Safari:</strong><ol><li>Tap the <strong>Share</strong> icon at the bottom (or top) bar.</li><li>Tap <strong>Add to Home Screen</strong> &rarr; <strong>Add</strong>.</li></ol>';
    }
    if (p.isSamsung) {
      return '<strong>Download on Samsung Internet:</strong><ol><li>Tap the bottom-right <strong>Menu (&equiv;)</strong> icon.</li><li>Tap <strong>Add page to</strong> &rarr; <strong>Home screen</strong>.</li></ol>';
    }
    if (p.isAndroid) {
      return '<strong>Download on Android Phone:</strong><ol><li>Tap Chrome menu (<strong>&vellip;</strong>) at the top-right corner.</li><li>Tap <strong>Install app</strong> or <strong>Add to Home screen</strong> &rarr; <strong>Install</strong>.</li></ol>';
    }
    if (p.isMacSafari) {
      return '<strong>Download on Mac Safari:</strong><ol><li>Open <strong>File</strong> in the Safari menu bar.</li><li>Click <strong>Add to Dock</strong>.</li></ol>';
    }
    if (p.isFirefox) {
      return '<strong>Download TripMozy App:</strong><ol><li>Use Firefox Mobile <strong>Menu &rarr; Install</strong> on Android, or open TripMozy in Chrome / Edge on Desktop.</li></ol>';
    }
    return '<strong>Download on Desktop:</strong><ol><li>Click the <strong>Install</strong> icon inside your browser address bar, or open <strong>Menu (&vellip;) &rarr; Cast, save, and share &rarr; Install TripMozy</strong>.</li></ol>';
  }

  function syncButtonCopy() {
    if (!popupRoot) return;
    var installBtnLabel = popupRoot.querySelector('#tmPwaInstallText');
    var guideEl = popupRoot.querySelector('#tmPwaGuide');
    if (installBtnLabel) {
      installBtnLabel.textContent = 'Download App';
    }
    if (deferredPrompt && guideEl) {
      guideEl.classList.remove('is-open');
    }
  }

  function hidePopup() {
    if (!popupRoot) return;
    popupRoot.classList.remove('is-visible');
  }

  function showPopup() {
    if (!document.body || isStandaloneApp()) return;
    if (!popupRoot) renderPopup();
    if (!popupRoot) return;
    if (document.getElementById('tmHelpRoot')) {
      document.body.classList.add('tm-has-help');
    }
    popupRoot.classList.add('is-visible');
  }

  function renderPopup() {
    if (!document.body || isStandaloneApp()) return;
    if (document.getElementById('tmPwaRoot')) {
      popupRoot = document.getElementById('tmPwaRoot');
      return;
    }

    injectStyles();
    if (document.getElementById('tmHelpRoot')) {
      document.body.classList.add('tm-has-help');
    }

    var root = document.createElement('aside');
    root.id = 'tmPwaRoot';
    root.setAttribute('aria-label', 'Download TripMozy App');
    root.innerHTML = [
      '<div class="tm-pwa-card" role="dialog" aria-modal="false" aria-labelledby="tmPwaTitle">',
      '  <div class="tm-pwa-head">',
      '    <img class="tm-pwa-icon" src="' + getAppLogoUrl() + '" alt="TripMozy app logo" width="42" height="42">',
      '    <div class="tm-pwa-head-text">',
      '      <div class="tm-pwa-kicker">TripMozy App</div>',
      '      <h3 class="tm-pwa-title" id="tmPwaTitle">Download TripMozy App</h3>',
      '    </div>',
      '    <button type="button" class="tm-pwa-close" id="tmPwaCloseBtn" aria-label="Close download popup">&times;</button>',
      '  </div>',
      '  <div class="tm-pwa-body">',
      '    <p class="tm-pwa-desc">Add TripMozy to your phone or desktop with the exact same live look &amp; features.</p>',
      '    <div class="tm-pwa-badges">',
      '      <span class="tm-pwa-badge">Android</span>',
      '      <span class="tm-pwa-badge">iPhone &amp; iPad</span>',
      '      <span class="tm-pwa-badge">Windows &amp; Mac</span>',
      '    </div>',
      '    <div class="tm-pwa-guide" id="tmPwaGuide"></div>',
      '    <div class="tm-pwa-actions">',
      '      <button type="button" class="tm-pwa-btn-install" id="tmPwaInstallBtn">',
      '        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">',
      '          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>',
      '          <polyline points="7 10 12 15 17 10"></polyline>',
      '          <line x1="12" y1="15" x2="12" y2="3"></line>',
      '        </svg>',
      '        <span id="tmPwaInstallText">Download App</span>',
      '      </button>',
      '      <button type="button" class="tm-pwa-btn-later" id="tmPwaLaterBtn">Not Now</button>',
      '    </div>',
      '  </div>',
      '</div>'
    ].join('\n');

    document.body.appendChild(root);
    popupRoot = root;

    var closeBtn = document.getElementById('tmPwaCloseBtn');
    var laterBtn = document.getElementById('tmPwaLaterBtn');
    var installBtn = document.getElementById('tmPwaInstallBtn');
    var guideEl = document.getElementById('tmPwaGuide');

    var dismissHandler = function () {
      dismissedInPageView = true;
      hidePopup();
    };

    if (closeBtn) closeBtn.addEventListener('click', dismissHandler);
    if (laterBtn) laterBtn.addEventListener('click', dismissHandler);

    if (installBtn) {
      installBtn.addEventListener('click', function () {
        if (deferredPrompt) {
          var promptEvt = deferredPrompt;
          deferredPrompt = null;
          promptEvt.prompt();
          if (promptEvt.userChoice && typeof promptEvt.userChoice.then === 'function') {
            promptEvt.userChoice
              .then(function (choice) {
                if (choice && choice.outcome === 'accepted') {
                  markInstalled(currentRunningVersion);
                } else {
                  dismissedInPageView = true;
                }
                hidePopup();
              })
              .catch(function () {
                hidePopup();
              });
          } else {
            hidePopup();
          }
          return;
        }

        if (guideEl) {
          guideEl.innerHTML = getDeviceInstructionsHtml();
          guideEl.classList.toggle('is-open');
        }
      });
    }

    syncButtonCopy();
  }

  function checkInstalledAndShow() {
    if (dismissedInPageView || isInstalledOnDevice()) return;
    if (navigator.getInstalledRelatedApps) {
      try {
        navigator.getInstalledRelatedApps().then(function (apps) {
          if (Array.isArray(apps) && apps.length > 0 && !deferredPrompt) {
            markInstalled(currentRunningVersion);
            hidePopup();
            return;
          }
          renderPopup();
          showPopup();
        }).catch(function () {
          renderPopup();
          showPopup();
        });
        return;
      } catch (_) {}
    }
    renderPopup();
    showPopup();
  }

  function schedulePopup() {
    if (dismissedInPageView || isInstalledOnDevice()) return;
    setTimeout(checkInstalledAndShow, SHOW_DELAY_MS);
  }

  window.tmShowInstallPopup = function () {
    dismissedInPageView = false;
    renderPopup();
    showPopup();
  };

  window.tmCheckForAppUpdate = function () {
    checkForAppUpdate(true);
  };

  window.tmClearPwaAuthState = async function () {
    try {
      sessionStorage.removeItem('tm_customer_auth_ok');
      sessionStorage.removeItem('tm_customer_session_token');
      sessionStorage.removeItem('tm_customer_role');
      sessionStorage.removeItem('tm_customer_user');
      localStorage.removeItem('tm_session_token');
      localStorage.removeItem('tm_vendor_session_token');
      localStorage.removeItem('tm_admin_session_token');
      localStorage.removeItem('tm_user_role');
      localStorage.removeItem('tm_user_info');
      localStorage.removeItem('tm_vendor_info');
      localStorage.removeItem('tm_captain_info');
    } catch (_) {}
    try {
      if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
        navigator.serviceWorker.controller.postMessage({ type: 'CLEAR_CACHES' });
      }
      if ('caches' in window) {
        var keys = await caches.keys();
        await Promise.all(keys.map(function (k) { return caches.delete(k); }));
      }
    } catch (_) {}
  };

  function isPwaSessionView() {
    if (isStandaloneApp()) return true;
    try {
      var s = new URLSearchParams(window.location.search);
      if (s.get('pwa') === '1' || s.get('source') === 'pwa') return true;
      if (window.location.pathname === '/pwa' || window.location.pathname === '/pwa.html') return true;
    } catch (_) {}
    return false;
  }

  function applyPwaVsWebsiteMode() {
    if (!document.body) return;
    if (isPwaSessionView()) {
      document.body.classList.add('tm-pwa-app-mode');
      document.body.classList.remove('tm-website-mode');
      try {
        var links = document.querySelectorAll('a[href^="/"]');
        for (var i = 0; i < links.length; i++) {
          var href = links[i].getAttribute('href') || '';
          if (href === '/' || href === '/index.html') {
            links[i].setAttribute('href', '/pwa');
          }
        }
      } catch (_) {}
    } else {
      document.body.classList.add('tm-website-mode');
      document.body.classList.remove('tm-pwa-app-mode');
    }
  }

  registerServiceWorker();
  checkForAppUpdate(true);

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      applyPwaVsWebsiteMode();
      if (!isPwaSessionView()) schedulePopup();
    }, { once: true });
  } else {
    applyPwaVsWebsiteMode();
    if (!isPwaSessionView()) schedulePopup();
  }
})();
