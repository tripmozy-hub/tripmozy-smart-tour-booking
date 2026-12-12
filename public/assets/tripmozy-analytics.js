/* TripMozy Privacy-Preserving First-Party Analytics & Optional GA4 Bridge */
(function () {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (window.TripMozyAnalytics) return;

  var SENSITIVE_PARAM_RE = /^(token|otp|password|pass|secret|key|auth|authorization|code|sig|signature|access_token|refresh_token)$/i;
  var pathname = (window.location && window.location.pathname) ? window.location.pathname : '/';
  if (/^\/(admin|tripmozy-admin)/i.test(pathname)) return;

  function isOptedOut() {
    try {
      if (window.navigator && (window.navigator.doNotTrack === '1' || window.navigator.doNotTrack === 'yes')) return true;
      if (window.localStorage && window.localStorage.getItem('tm_analytics_opt_out') === '1') return true;
    } catch (_) {}
    return false;
  }

  function uuidLike() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    return 'tm-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  function getVisitorId() {
    try {
      var v = window.localStorage.getItem('tm_anon_vid');
      if (!v) {
        v = uuidLike();
        window.localStorage.setItem('tm_anon_vid', v);
      }
      return v;
    } catch (_) {
      return uuidLike();
    }
  }

  function getSessionId() {
    try {
      var now = Date.now();
      var raw = window.sessionStorage.getItem('tm_anon_sid_obj');
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && parsed.id && (now - (parsed.ts || 0)) < 30 * 60 * 1000) {
          parsed.ts = now;
          window.sessionStorage.setItem('tm_anon_sid_obj', JSON.stringify(parsed));
          return parsed.id;
        }
      }
      var sid = uuidLike();
      window.sessionStorage.setItem('tm_anon_sid_obj', JSON.stringify({ id: sid, ts: now }));
      return sid;
    } catch (_) {
      return uuidLike();
    }
  }

  function sanitizeCurrentPath(customPath) {
    try {
      var u = new URL(customPath || (window.location.pathname + window.location.search), window.location.origin);
      var kept = new URLSearchParams();
      u.searchParams.forEach(function (v, k) {
        if (!SENSITIVE_PARAM_RE.test(k)) kept.set(k, v);
      });
      var qs = kept.toString();
      return (u.pathname || '/') + (qs ? '?' + qs : '');
    } catch (_) {
      return pathname || '/';
    }
  }

  function getUtmParams() {
    var out = { utmSource: '', utmMedium: '', utmCampaign: '', utmTerm: '', utmContent: '' };
    try {
      var sp = new URLSearchParams(window.location.search || '');
      var hasAny = false;
      var map = { utm_source: 'utmSource', utm_medium: 'utmMedium', utm_campaign: 'utmCampaign', utm_term: 'utmTerm', utm_content: 'utmContent' };
      Object.keys(map).forEach(function (k) {
        var val = sp.get(k);
        if (val) { out[map[k]] = val; hasAny = true; }
      });
      if (hasAny) {
        window.sessionStorage.setItem('tm_utm_cache', JSON.stringify(out));
        return out;
      }
      var cached = window.sessionStorage.getItem('tm_utm_cache');
      if (cached) return JSON.parse(cached) || out;
    } catch (_) {}
    return out;
  }

  function getApplicationSource() {
    try {
      var isStandalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
      var hasPwaParam = /[?&](pwa|pwa-app)=1/i.test(window.location.search || '');
      var hasPwaBody = document.body && document.body.classList && document.body.classList.contains('tma-app-active');
      return (isStandalone || hasPwaParam || hasPwaBody) ? 'pwa' : 'website';
    } catch (_) {
      return 'website';
    }
  }

  var queue = [];
  var flushTimer = null;
  var lastTrackedPath = '';
  var lastTrackedTs = 0;
  var pageEnteredAt = Date.now();
  var ga4Id = null;

  function flush(useBeacon) {
    if (!queue.length || isOptedOut()) { queue = []; return; }
    var batch = queue.splice(0, 20);
    var body = JSON.stringify({ events: batch });
    try {
      if (useBeacon && navigator.sendBeacon) {
        var blob = new Blob([body], { type: 'application/json' });
        if (navigator.sendBeacon('/api/analytics/collect', blob)) return;
      }
      fetch('/api/analytics/collect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: body,
        keepalive: true,
        credentials: 'same-origin'
      }).catch(function () {});
    } catch (_) {}
  }

  function scheduleFlush() {
    if (flushTimer) return;
    flushTimer = setTimeout(function () {
      flushTimer = null;
      flush(false);
    }, 600);
  }

  function enqueue(eventName, opts) {
    if (isOptedOut()) return;
    opts = opts || {};
    var utm = getUtmParams();
    var p = sanitizeCurrentPath(opts.pagePath);
    if (/^\/(admin|tripmozy-admin)/i.test(p)) return;

    queue.push({
      eventName: eventName,
      timestamp: new Date().toISOString(),
      visitorId: getVisitorId(),
      sessionId: getSessionId(),
      pagePath: p,
      pageTitle: opts.pageTitle || document.title || p,
      referrer: document.referrer || '',
      utmSource: utm.utmSource,
      utmMedium: utm.utmMedium,
      utmCampaign: utm.utmCampaign,
      utmTerm: utm.utmTerm,
      utmContent: utm.utmContent,
      applicationSource: opts.applicationSource || getApplicationSource(),
      engagementMs: opts.engagementMs || 0,
      consentStatus: 'granted',
      meta: opts.meta || undefined
    });

    if (ga4Id && typeof window.gtag === 'function') {
      try {
        if (eventName === 'page_view') {
          window.gtag('event', 'page_view', { page_path: p, page_title: opts.pageTitle || document.title });
        } else {
          window.gtag('event', eventName, { page_path: p, app_source: opts.applicationSource || getApplicationSource() });
        }
      } catch (_) {}
    }

    if (queue.length >= 5) flush(false);
    else scheduleFlush();
  }

  function trackPageView(customPath, customTitle) {
    if (isOptedOut()) return;
    var targetPath = sanitizeCurrentPath(customPath);
    var now = Date.now();
    if (targetPath === lastTrackedPath && (now - lastTrackedTs) < 4000) return;

    var prevEng = Math.max(0, now - pageEnteredAt);
    if (lastTrackedPath && prevEng > 500) {
      enqueue('page_engagement', { pagePath: lastTrackedPath, engagementMs: Math.min(prevEng, 1800000) });
    }

    lastTrackedPath = targetPath;
    lastTrackedTs = now;
    pageEnteredAt = now;
    enqueue('page_view', { pagePath: targetPath, pageTitle: customTitle || document.title });

    // Auto-emit booking_page_viewed for booking pages
    if (/^\/(smart-tour-booking|smart-hotel-booking|cab-service|travel-booking|vacation-escape)/i.test(targetPath) ||
        /^\/pwa\/(vacation-detail|vacation-booking|trekkings)/i.test(targetPath)) {
      enqueue('booking_page_viewed', { pagePath: targetPath });
    }
  }

  // Optional GA4 bootstrap (only if GA4_MEASUREMENT_ID is configured on backend)
  try {
    fetch('/api/analytics/config', { cache: 'no-store' })
      .then(function (r) { return r && r.ok ? r.json() : null; })
      .then(function (cfg) {
        if (!cfg || !cfg.ga4MeasurementId || isOptedOut()) return;
        ga4Id = cfg.ga4MeasurementId;
        window.dataLayer = window.dataLayer || [];
        window.gtag = function () { window.dataLayer.push(arguments); };
        window.gtag('js', new Date());
        window.gtag('config', ga4Id, { send_page_view: false, anonymize_ip: true });
        var s = document.createElement('script');
        s.async = true;
        s.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(ga4Id);
        document.head.appendChild(s);
      }).catch(function () {});
  } catch (_) {}

  // Non-invasive booking funnel observer on fetch
  if (typeof window.fetch === 'function') {
    var origFetch = window.fetch.bind(window);
    window.fetch = function (input, init) {
      var url = typeof input === 'string' ? input : (input && input.url ? input.url : '');
      var method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
      var p = sanitizeCurrentPath();

      if (method === 'GET' && /\/api\/(tours|properties\/search|vacation-packages|treks)/i.test(url)) {
        enqueue('search_initiated', { pagePath: p });
      } else if (method === 'POST' && /\/api\/(booking-requests|cab-bookings|travel-bookings)/i.test(url)) {
        enqueue('booking_submitted', { pagePath: p });
      } else if (method === 'POST' && /\/api\/payments\/create-order/i.test(url)) {
        enqueue('payment_initiated', { pagePath: p });
      }

      return origFetch(input, init).then(function (res) {
        try {
          if (res && res.ok) {
            if (method === 'GET' && /\/api\/(tours|properties\/search|vacation-packages|treks)/i.test(url)) {
              enqueue('search_results_displayed', { pagePath: p });
            } else if (method === 'POST' && /\/api\/(booking-requests|cab-bookings|travel-bookings)/i.test(url)) {
              enqueue('booking_confirmed', { pagePath: p });
            } else if (method === 'POST' && /\/api\/payments\/verify/i.test(url)) {
              enqueue('payment_successful', { pagePath: p });
              enqueue('booking_confirmed', { pagePath: p });
            }
          }
        } catch (_) {}
        return res;
      });
    };
  }

  // Track initial page view once DOM is ready
  function init() {
    trackPageView();
    var formStarted = false;
    document.addEventListener('focusin', function (e) {
      if (formStarted) return;
      var f = e.target && e.target.closest ? e.target.closest('form') : null;
      if (f && /booking|tour|cab|travel|vac/i.test(f.id || '') && !/login|auth|pass/i.test(f.id || '')) {
        formStarted = true;
        enqueue('booking_form_started', { pagePath: lastTrackedPath });
      }
    }, { passive: true });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }

  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') {
      var eng = Math.max(0, Date.now() - pageEnteredAt);
      if (lastTrackedPath && eng > 500) {
        enqueue('page_engagement', { pagePath: lastTrackedPath, engagementMs: Math.min(eng, 1800000) });
      }
      flush(true);
    }
  });
  window.addEventListener('pagehide', function () { flush(true); });

  window.TripMozyAnalytics = {
    track: function (eventName, opts) { enqueue(eventName, opts); },
    trackPageView: trackPageView,
    setOptOut: function (optOut) {
      try { window.localStorage.setItem('tm_analytics_opt_out', optOut ? '1' : '0'); } catch (_) {}
    },
    isOptedOut: isOptedOut,
    flush: function () { flush(false); }
  };
})();
