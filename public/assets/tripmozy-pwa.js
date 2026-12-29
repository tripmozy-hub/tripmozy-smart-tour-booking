/* TripMozy Universal Auto-Updating PWA Engine & Cross-Device Download App Popup */
(function () {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (window.__tmPwaLoaded) return;
  window.__tmPwaLoaded = true;

  var INSTALLED_KEY = 'tm_pwa_installed_v2';
  var LEGACY_INSTALLED_KEY = 'tm_pwa_installed_v1';
  var PROMPT_SHOWN_KEY = 'tm_pwa_prompt_shown_v1';
  var INSTALLED_COOKIE = 'tm_pwa_installed';
  var PROMPT_SHOWN_COOKIE = 'tm_pwa_prompt_shown';
  var LEGACY_SESSION_DISMISS_KEY = 'tm_pwa_dismissed_session';
  var LEGACY_DISMISS_KEY = 'tm_pwa_dismissed_until';
  var KNOWN_VERSION_KEY = 'tm_pwa_known_ver_v1';
  var RELOADED_VER_KEY = 'tm_pwa_reloaded_for_ver';
  var RUNNING_VER_KEY = 'tm_pwa_running_ver';
  var WELCOME_PLAYED_SESSION_KEY = 'tm_pwa_welcome_played_v1';
  var WELCOME_VIDEO_URL = '/assets/pwa-welcome.mp4';
  var WELCOME_ASSET_URL = '/assets/pwa-welcome.gif';
  var WELCOME_DURATION_MS = 5200;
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

  function getCookieValue(name) {
    try {
      var cookies = String(document.cookie || '').split(';');
      for (var i = 0; i < cookies.length; i++) {
        var part = cookies[i].trim();
        if (part.indexOf(name + '=') === 0) {
          return decodeURIComponent(part.slice(name.length + 1));
        }
      }
    } catch (_) {}
    return '';
  }

  function setPersistentCookie(name, value) {
    try {
      var secure = (window.location && window.location.protocol === 'https:') ? '; Secure' : '';
      document.cookie = name + '=' + encodeURIComponent(String(value)) + '; path=/; max-age=315360000; SameSite=Lax' + secure;
    } catch (_) {}
  }

  var PROMPT_DISMISSED_KEY = 'tm_pwa_prompt_dismissed_v2';
  var PROMPT_COOLDOWN_MS = 24 * 60 * 60 * 1000;

  function isPublicWebsitePage() {
    try {
      if (isStandaloneApp()) return false;
      var search = String((window.location && window.location.search) || '');
      if (/[?&](?:pwa-app|pwa)=1(?:&|$)/i.test(search)) return false;
      var path = (window.location && window.location.pathname) ? String(window.location.pathname).toLowerCase() : '/';
      if (/^\/(admin|captain-dashboard|partner-dashboard|vendor-login|track)(\/|\.html)?$/.test(path)) {
        return false;
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  function hasSeenInstallPrompt() {
    try {
      var ts = Number(window.localStorage.getItem(PROMPT_DISMISSED_KEY) || 0);
      if (ts && (Date.now() - ts) < PROMPT_COOLDOWN_MS) return true;
    } catch (_) {}
    return false;
  }

  function markInstallPromptShown() {
    try {
      window.localStorage.setItem(PROMPT_DISMISSED_KEY, String(Date.now()));
    } catch (_) {}
  }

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
      setPersistentCookie(INSTALLED_COOKIE, '1');
      markInstallPromptShown();
      return true;
    }
    try {
      if (
        window.localStorage.getItem(INSTALLED_KEY) === '1' ||
        window.localStorage.getItem(LEGACY_INSTALLED_KEY) === '1'
      ) {
        try { window.localStorage.setItem(INSTALLED_KEY, '1'); } catch (_) {}
        if (getCookieValue(INSTALLED_COOKIE) !== '1') {
          setPersistentCookie(INSTALLED_COOKIE, '1');
        }
        return true;
      }
    } catch (_) {}
    if (getCookieValue(INSTALLED_COOKIE) === '1') {
      try { window.localStorage.setItem(INSTALLED_KEY, '1'); } catch (_) {}
      return true;
    }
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
    setPersistentCookie(INSTALLED_COOKIE, '1');
    markInstallPromptShown();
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

  function checkForAppUpdate(force, manualTrigger) {
    var now = Date.now();
    if (!force && now - lastUpdateCheckAt < MIN_UPDATE_CHECK_MS) return Promise.resolve({ checked: false });
    lastUpdateCheckAt = now;

    var swPromise = Promise.resolve();
    if (swRegistration && typeof swRegistration.update === 'function') {
      try {
        swPromise = swRegistration.update().catch(function () {});
      } catch (_) {}
    }

    return swPromise.then(function () {
      return fetch('/api/pwa-version?t=' + now, { cache: 'no-store' })
        .then(function (r) { return r && r.ok ? r.json() : null; })
        .then(function (data) {
          if (!data || !data.version) return { checked: true, updated: false };
          currentRunningVersion = data.version;
          if (data.iconVersion) {
            currentIconVersion = data.iconVersion;
            refreshRenderedLogos();
          }
          try { window.sessionStorage.setItem(RUNNING_VER_KEY, data.version); } catch (_) {}

          if (!manualTrigger && !isInstalledOnDevice()) {
            return { checked: true, updated: false, version: data.version };
          }

          var knownVersion = null;
          try { knownVersion = window.localStorage.getItem(KNOWN_VERSION_KEY); } catch (_) {}

          if (!knownVersion) {
            ensureKnownVersionBaseline(data.version);
            if (manualTrigger && swRegistration && swRegistration.waiting) {
              activateWaitingWorker(swRegistration.waiting);
              return clearStaleCaches().then(function () {
                return { checked: true, updated: true, version: data.version };
              });
            }
            return { checked: true, updated: false, version: data.version };
          }

          if (data.version !== knownVersion || (manualTrigger && swRegistration && swRegistration.waiting)) {
            if (swRegistration && swRegistration.waiting) {
              activateWaitingWorker(swRegistration.waiting);
            }
            if (manualTrigger) {
              try { window.localStorage.setItem(KNOWN_VERSION_KEY, String(data.version)); } catch (_) {}
              return clearStaleCaches().then(function () {
                return { checked: true, updated: true, version: data.version };
              });
            }
            showUpdateToast(data.version);
            return { checked: true, updated: true, version: data.version };
          }
          return { checked: true, updated: false, version: data.version };
        })
        .catch(function () { return { checked: false, updated: false }; });
    });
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
    syncButtonCopy();
    if (
      isPublicWebsitePage() &&
      !dismissedInPageView &&
      !isInstalledOnDevice() &&
      !hasSeenInstallPrompt() &&
      document.body
    ) {
      renderPopup();
      showPopup();
    }
  });

  window.addEventListener('appinstalled', function () {
    deferredPrompt = null;
    markInstalled(currentRunningVersion);
    hidePopup();
    var fab = document.getElementById('tmPwaFab');
    if (fab) fab.style.display = 'none';
  });

  function injectStyles() {
    if (document.getElementById('tmPwaStyles')) return;
    var style = document.createElement('style');
    style.id = 'tmPwaStyles';
    style.textContent = [
      '#tmPwaFab {',
      '  position: fixed;',
      '  left: 16px;',
      '  bottom: calc(18px + env(safe-area-inset-bottom, 0px));',
      '  z-index: 9500;',
      '  display: inline-flex;',
      '  align-items: center;',
      '  gap: 8px;',
      '  padding: 10px 16px;',
      '  background: linear-gradient(135deg, #0D1B2A 0%, #1B365D 100%);',
      '  color: #F7F5F0;',
      '  border: 1px solid rgba(212, 168, 83, 0.55);',
      '  border-radius: 999px;',
      '  font-family: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;',
      '  font-size: 13px;',
      '  font-weight: 700;',
      '  letter-spacing: 0.01em;',
      '  cursor: pointer;',
      '  box-shadow: 0 10px 26px rgba(13, 27, 42, 0.28);',
      '  transition: transform 0.16s ease, box-shadow 0.16s ease;',
      '}',
      '#tmPwaFab:hover { transform: translateY(-2px); box-shadow: 0 14px 30px rgba(13, 27, 42, 0.36); }',
      '#tmPwaFab svg { color: #F59E0B; flex-shrink: 0; }',
      '#tmPwaRoot {',
      '  position: fixed;',
      '  left: 12px;',
      '  bottom: calc(16px + env(safe-area-inset-bottom, 0px));',
      '  z-index: 9550;',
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
    var fab = document.getElementById('tmPwaFab');
    if (fab && isPublicWebsitePage()) {
      fab.style.display = 'inline-flex';
    }
  }

  function showPopup(forceManual) {
    if (!document.body || isStandaloneApp()) return;
    if (!forceManual) {
      if (!isPublicWebsitePage() || isInstalledOnDevice() || hasSeenInstallPrompt()) return;
    }
    if (!popupRoot) renderPopup();
    if (!popupRoot) return;
    if (document.getElementById('tmHelpRoot')) {
      document.body.classList.add('tm-has-help');
    }
    popupRoot.classList.add('is-visible');
    var fab = document.getElementById('tmPwaFab');
    if (fab) fab.style.display = 'none';
    if (!forceManual) {
      markInstallPromptShown();
    }
  }

  function renderDownloadAppFab() {
    if (!document.body || !isPublicWebsitePage()) return;
    if (document.getElementById('tmPwaFab')) return;
    injectStyles();
    var fab = document.createElement('button');
    fab.type = 'button';
    fab.id = 'tmPwaFab';
    fab.setAttribute('aria-label', 'Download TripMozy App');
    fab.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg><span>Download App</span>';
    fab.addEventListener('click', function () {
      window.tmShowInstallPopup();
    });
    document.body.appendChild(fab);
    if (popupRoot && popupRoot.classList.contains('is-visible')) {
      fab.style.display = 'none';
    }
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
      markInstallPromptShown();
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
                  markInstallPromptShown();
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
    if (!isPublicWebsitePage() || dismissedInPageView || isInstalledOnDevice() || hasSeenInstallPrompt()) return;
    if (navigator.getInstalledRelatedApps) {
      try {
        navigator.getInstalledRelatedApps().then(function (apps) {
          if (Array.isArray(apps) && apps.length > 0) {
            markInstalled(currentRunningVersion);
            hidePopup();
            return;
          }
          if (!isPublicWebsitePage() || dismissedInPageView || isInstalledOnDevice() || hasSeenInstallPrompt()) return;
          renderPopup();
          showPopup();
        }).catch(function () {
          if (!isPublicWebsitePage() || dismissedInPageView || isInstalledOnDevice() || hasSeenInstallPrompt()) return;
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
    renderDownloadAppFab();
    if (!isPublicWebsitePage() || dismissedInPageView || isInstalledOnDevice() || hasSeenInstallPrompt()) return;
    setTimeout(checkInstalledAndShow, SHOW_DELAY_MS);
  }

  function isWelcomePreviewRequested() {
    try {
      return /[?&]pwa-welcome=1(?:&|$)/.test(String(window.location && window.location.search ? window.location.search : ''));
    } catch (_) {
      return false;
    }
  }

  function hasPlayedWelcomeThisSession() {
    try {
      return window.sessionStorage.getItem(WELCOME_PLAYED_SESSION_KEY) === '1';
    } catch (_) {
      return false;
    }
  }

  function showPwaWelcomePage(forcePreview) {
    if (!document.body) return;
    if (document.getElementById('tmPwaWelcome')) return;
    if (!forcePreview) {
      if (!isStandaloneApp() || hasPlayedWelcomeThisSession()) return;
      try { window.sessionStorage.setItem(WELCOME_PLAYED_SESSION_KEY, '1'); } catch (_) {}
    }

    if (!document.getElementById('tmPwaWelcomeStyle')) {
      var ws = document.createElement('style');
      ws.id = 'tmPwaWelcomeStyle';
      ws.textContent = [
        '#tmPwaWelcome{position:fixed;inset:0;z-index:2147483647;background:#000000;display:flex;align-items:center;justify-content:center;overflow:hidden;opacity:1;transition:opacity .42s ease;}',
        '#tmPwaWelcome.is-leaving{opacity:0;pointer-events:none;}',
        '#tmPwaWelcomeVideo,#tmPwaWelcomeMedia{width:min(100vw,calc(100vh * 9 / 16));height:min(100vh,calc(100vw * 16 / 9));max-width:440px;max-height:782px;object-fit:contain;display:block;pointer-events:none;user-select:none;-webkit-user-select:none;}',
        '#tmPwaWelcomeSkip{position:fixed;top:max(16px,env(safe-area-inset-top));right:16px;z-index:2;border:1px solid rgba(158,107,48,.45);background:rgba(20,23,28,.72);color:#F7F5F0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:12px;font-weight:600;letter-spacing:.04em;padding:7px 14px;border-radius:999px;cursor:pointer;backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);}',
        '#tmPwaWelcomeSkip:hover{background:rgba(20,23,28,.9);}'
      ].join('');
      (document.head || document.documentElement).appendChild(ws);
    }

    var overlay = document.createElement('div');
    overlay.id = 'tmPwaWelcome';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-label', 'Welcome to TripMozy');
    overlay.innerHTML = [
      '<video id="tmPwaWelcomeVideo" src="' + WELCOME_VIDEO_URL + '" poster="' + WELCOME_ASSET_URL + '" autoplay muted playsinline preload="auto" aria-label="Welcome to TripMozy"></video>',
      '<button type="button" id="tmPwaWelcomeSkip">Skip</button>'
    ].join('');

    document.body.appendChild(overlay);

    var closed = false;
    var playTimer = null;
    var hardTimer = null;
    var closeWelcome = function () {
      if (closed) return;
      closed = true;
      if (playTimer) clearTimeout(playTimer);
      if (hardTimer) clearTimeout(hardTimer);
      overlay.classList.add('is-leaving');
      setTimeout(function () {
        if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
      }, 440);
    };

    var skipBtn = document.getElementById('tmPwaWelcomeSkip');
    if (skipBtn) {
      skipBtn.addEventListener('click', closeWelcome);
    }

    var vid = document.getElementById('tmPwaWelcomeVideo');
    var startCountdown = function () {
      if (playTimer || closed) return;
      playTimer = setTimeout(closeWelcome, WELCOME_DURATION_MS);
    };

    if (vid) {
      vid.muted = true;
      vid.addEventListener('ended', closeWelcome, { once: true });
      vid.addEventListener('loadeddata', startCountdown, { once: true });
      vid.addEventListener('error', function () {
        if (closed) return;
        vid.outerHTML = '<img id="tmPwaWelcomeMedia" src="' + WELCOME_ASSET_URL + '" alt="Welcome to TripMozy">';
        setTimeout(closeWelcome, 3000);
      }, { once: true });
      try {
        var playProm = vid.play();
        if (playProm && typeof playProm.catch === 'function') {
          playProm.catch(function () { startCountdown(); });
        }
      } catch (_) {
        startCountdown();
      }
      if (vid.readyState >= 2) startCountdown();
    } else {
      startCountdown();
    }

    hardTimer = setTimeout(closeWelcome, WELCOME_DURATION_MS + 2400);
  }

  function initWelcomeOnReady() {
    if (isWelcomePreviewRequested()) {
      showPwaWelcomePage(true);
      return;
    }
    showPwaWelcomePage(false);
  }

  window.tmShowInstallPopup = function () {
    dismissedInPageView = false;
    renderPopup();
    showPopup(true);
  };

  window.tmPlayPwaWelcome = function () {
    showPwaWelcomePage(true);
  };

  window.tmCheckForAppUpdate = function (manualTrigger) {
    return checkForAppUpdate(true, manualTrigger !== false);
  };

  registerServiceWorker();
  checkForAppUpdate(true);

  if (!window.TripMozyAnalytics && !document.querySelector('script[src*="tripmozy-analytics.js"]')) {
    var anScript = document.createElement('script');
    anScript.src = '/assets/tripmozy-analytics.js';
    anScript.defer = true;
    document.head.appendChild(anScript);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      initWelcomeOnReady();
      schedulePopup();
    }, { once: true });
  } else {
    initWelcomeOnReady();
    schedulePopup();
  }
})();
