/* TripMozy Universal PWA Registration & Cross-Device Install Popup */
(function () {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (window.__tmPwaLoaded) return;
  window.__tmPwaLoaded = true;

  var DISMISS_STORAGE_KEY = 'tm_pwa_dismissed_until';
  var DISMISS_DAYS_USER = 7;
  var DISMISS_DAYS_INSTALLED = 30;
  var SHOW_DELAY_MS = 1100;

  var deferredPrompt = null;
  var popupRoot = null;
  var swRegistration = null;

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

  function isDismissed() {
    try {
      var raw = window.localStorage.getItem(DISMISS_STORAGE_KEY);
      if (raw) {
        var until = parseInt(raw, 10);
        if (!isNaN(until) && Date.now() < until) return true;
      }
    } catch (_) {}
    try {
      if (window.sessionStorage.getItem(DISMISS_STORAGE_KEY) === '1') return true;
    } catch (_) {}
    return false;
  }

  function saveDismissed(days) {
    var ms = (days || DISMISS_DAYS_USER) * 24 * 60 * 60 * 1000;
    try {
      window.localStorage.setItem(DISMISS_STORAGE_KEY, String(Date.now() + ms));
    } catch (_) {}
    try {
      window.sessionStorage.setItem(DISMISS_STORAGE_KEY, '1');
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
    var isMacSafari =
      !isIOS &&
      ua.indexOf('macintosh') !== -1 &&
      ua.indexOf('safari') !== -1 &&
      ua.indexOf('chrome') === -1 &&
      ua.indexOf('crios') === -1 &&
      ua.indexOf('edg') === -1;
    var isFirefox = /firefox|fxios/.test(ua);
    var isCriOS = /crios/.test(ua);
    return {
      isIOS: isIOS,
      isAndroid: isAndroid,
      isMacSafari: isMacSafari,
      isFirefox: isFirefox,
      isCriOS: isCriOS
    };
  }

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    var isLocal =
      window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1' ||
      window.location.hostname === '[::1]';
    if (window.location.protocol !== 'https:' && !isLocal) return;

    var doRegister = function () {
      navigator.serviceWorker
        .register('/sw.js', { scope: '/' })
        .then(function (reg) {
          swRegistration = reg;
          if (reg && typeof reg.update === 'function') {
            setTimeout(function () {
              try { reg.update(); } catch (_) {}
            }, 4000);
          }
        })
        .catch(function () {});
    };

    if (document.readyState === 'complete') {
      doRegister();
    } else {
      window.addEventListener('load', doRegister, { once: true });
    }
  }

  // Capture browser install event as early as possible
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferredPrompt = e;
    syncButtonCopy();
    if (!popupRoot && !isStandaloneApp() && !isDismissed() && document.body) {
      renderPopup();
    }
  });

  window.addEventListener('appinstalled', function () {
    deferredPrompt = null;
    saveDismissed(DISMISS_DAYS_INSTALLED);
    hidePopup();
  });

  function injectStyles() {
    if (document.getElementById('tmPwaStyles')) return;
    var style = document.createElement('style');
    style.id = 'tmPwaStyles';
    style.textContent = [
      '#tmPwaRoot {',
      '  position: fixed;',
      '  left: 22px;',
      '  bottom: calc(20px + env(safe-area-inset-bottom, 0px));',
      '  z-index: 845;',
      '  width: min(352px, calc(100vw - 28px));',
      '  font-family: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;',
      '  color: #14171C;',
      '  line-height: 1.45;',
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
      '  border-radius: 2px;',
      '  box-shadow: 0 22px 48px rgba(17, 19, 23, 0.24);',
      '  overflow: hidden;',
      '}',
      '.tm-pwa-head {',
      '  padding: 14px 15px 12px;',
      '  background: #F7F5F0;',
      '  border-bottom: 1px solid #E2DDD3;',
      '  display: flex;',
      '  align-items: center;',
      '  gap: 12px;',
      '}',
      '.tm-pwa-icon {',
      '  width: 42px;',
      '  height: 42px;',
      '  border-radius: 50%;',
      '  background: #FFFFFF;',
      '  border: 1px solid #D9D2C5;',
      '  padding: 3px;',
      '  object-fit: contain;',
      '  flex-shrink: 0;',
      '}',
      '.tm-pwa-head-text { flex: 1; min-width: 0; }',
      '.tm-pwa-kicker {',
      '  font-family: "JetBrains Mono", ui-monospace, monospace;',
      '  font-size: 10px;',
      '  font-weight: 600;',
      '  letter-spacing: 0.13em;',
      '  text-transform: uppercase;',
      '  color: #7D5220;',
      '  margin-bottom: 2px;',
      '}',
      '.tm-pwa-title {',
      '  font-family: "Cormorant Garamond", Georgia, serif;',
      '  font-size: 21px;',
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
      '.tm-pwa-body { padding: 13px 15px 14px; }',
      '.tm-pwa-desc {',
      '  font-size: 12.5px;',
      '  color: #484E57;',
      '  margin: 0 0 11px;',
      '}',
      '.tm-pwa-badges {',
      '  display: flex;',
      '  flex-wrap: wrap;',
      '  gap: 6px;',
      '  margin-bottom: 12px;',
      '}',
      '.tm-pwa-badge {',
      '  font-family: "JetBrains Mono", ui-monospace, monospace;',
      '  font-size: 10px;',
      '  font-weight: 600;',
      '  letter-spacing: 0.04em;',
      '  padding: 3px 7px;',
      '  border-radius: 2px;',
      '  background: #F7F5F0;',
      '  border: 1px solid #E2DDD3;',
      '  color: #1B5E44;',
      '}',
      '.tm-pwa-guide {',
      '  display: none;',
      '  margin-bottom: 12px;',
      '  padding: 10px 11px;',
      '  background: #FDFCF9;',
      '  border: 1px solid #E2DDD3;',
      '  border-left: 3px solid #1B5E44;',
      '  border-radius: 2px;',
      '  font-size: 12px;',
      '  color: #14171C;',
      '}',
      '.tm-pwa-guide.is-open { display: block; }',
      '.tm-pwa-guide ol { margin: 5px 0 0; padding-left: 18px; }',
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
      '  font-weight: 600;',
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
      '@media (max-width: 640px) {',
      '  #tmPwaRoot {',
      '    left: 14px;',
      '    right: 14px;',
      '    width: auto;',
      '    bottom: calc(14px + env(safe-area-inset-bottom, 0px));',
      '  }',
      '  body.tm-has-help #tmPwaRoot {',
      '    bottom: calc(68px + env(safe-area-inset-bottom, 0px));',
      '  }',
      '}',
      '@media (prefers-reduced-motion: reduce) {',
      '  #tmPwaRoot.is-visible { animation: none; }',
      '  .tm-pwa-btn-install { transition: none; }',
      '}',
      '@media print {',
      '  #tmPwaRoot { display: none !important; }',
      '}'
    ].join('\n');
    document.head.appendChild(style);
  }

  function getDeviceInstructionsHtml() {
    var platform = detectPlatform();
    if (platform.isIOS) {
      if (platform.isCriOS) {
        return '<strong>Install on iPhone / iPad:</strong><ol><li>Tap the <strong>Share</strong> icon in the top-right address bar.</li><li>Scroll down and tap <strong>Add to Home Screen</strong> &rarr; <strong>Add</strong>.</li></ol>';
      }
      return '<strong>Install on iPhone / iPad Safari:</strong><ol><li>Tap the <strong>Share</strong> icon at the bottom (or top) bar.</li><li>Tap <strong>Add to Home Screen</strong> &rarr; <strong>Add</strong> to install TripMozy.</li></ol>';
    }
    if (platform.isMacSafari) {
      return '<strong>Install on Mac Safari:</strong><ol><li>Open <strong>File</strong> in the Safari top menu bar.</li><li>Click <strong>Add to Dock</strong> to launch TripMozy as a standalone app.</li></ol>';
    }
    if (platform.isAndroid) {
      return '<strong>Install on Android:</strong><ol><li>Tap your browser menu icon (<strong>&vellip;</strong>) in the corner.</li><li>Tap <strong>Install App</strong> or <strong>Add to Home Screen</strong>.</li></ol>';
    }
    if (platform.isFirefox) {
      return '<strong>Install on Desktop:</strong><ol><li>Open TripMozy in Chrome or Edge on Windows/Mac, or use Firefox Mobile <strong>Menu &rarr; Install</strong> on Android.</li></ol>';
    }
    return '<strong>Install on Desktop:</strong><ol><li>Click the <strong>Install</strong> icon inside your browser address bar, or open <strong>Menu (&vellip;) &rarr; Cast, save, and share &rarr; Install TripMozy</strong>.</li></ol>';
  }

  function syncButtonCopy() {
    if (!popupRoot) return;
    var installBtnLabel = popupRoot.querySelector('#tmPwaInstallText');
    var guideEl = popupRoot.querySelector('#tmPwaGuide');
    if (installBtnLabel) {
      installBtnLabel.textContent = deferredPrompt ? 'Download App' : 'Install App';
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
      '    <img class="tm-pwa-icon" src="/images/tripmozy-logo.png" alt="TripMozy logo" width="42" height="42">',
      '    <div class="tm-pwa-head-text">',
      '      <div class="tm-pwa-kicker">TripMozy App</div>',
      '      <h3 class="tm-pwa-title" id="tmPwaTitle">Install TripMozy</h3>',
      '    </div>',
      '    <button type="button" class="tm-pwa-close" id="tmPwaCloseBtn" aria-label="Close download popup">&times;</button>',
      '  </div>',
      '  <div class="tm-pwa-body">',
      '    <p class="tm-pwa-desc">Download TripMozy to your home screen or desktop for instant launches with the exact same layout &amp; live features.</p>',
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
      '        <span id="tmPwaInstallText">' + (deferredPrompt ? 'Download App' : 'Install App') + '</span>',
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
      saveDismissed(DISMISS_DAYS_USER);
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
                  saveDismissed(DISMISS_DAYS_INSTALLED);
                  hidePopup();
                } else {
                  saveDismissed(DISMISS_DAYS_USER);
                  hidePopup();
                }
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

  function schedulePopup() {
    if (isStandaloneApp() || isDismissed()) return;
    setTimeout(function () {
      if (isStandaloneApp() || isDismissed()) return;
      renderPopup();
      showPopup();
    }, SHOW_DELAY_MS);
  }

  window.tmShowInstallPopup = function () {
    renderPopup();
    showPopup();
  };

  registerServiceWorker();

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', schedulePopup, { once: true });
  } else {
    schedulePopup();
  }
})();
