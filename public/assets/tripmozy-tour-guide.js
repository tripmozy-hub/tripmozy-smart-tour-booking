/* TripMozy On-Site Interactive Tour Commissioning Spotlight Guide
 * Opens automatically ONE time for first-time signed-in customers,
 * or anytime via ?guide=1 preview parameter.
 */
(function () {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  var params;
  try {
    params = new URLSearchParams(window.location.search || '');
  } catch (_) {
    return;
  }
  var isPreviewMode = params.get('guide') === '1';
  if (window.__tmTourGuideLoaded) return;
  window.__tmTourGuideLoaded = true;
  var activeSeenKey = '';

  var STEPS = [
    {
      findTarget: function () {
        var el = document.getElementById('destination');
        return el ? (el.closest('.form-group') || el) : null;
      },
      tag: 'Field 01 · Destination',
      title: 'Pick Your Destination',
      body: 'Type where you want to travel (for example Goa, Manali, Kashmir, or Jaipur) or pick from the suggested destinations.'
    },
    {
      findTarget: function () {
        var el = document.getElementById('propertyType');
        return el ? (el.closest('.form-group') || el) : null;
      },
      tag: 'Field 02 · Style',
      title: 'Choose Tour Package Style',
      body: 'Pick your preferred experience — Resort & Leisure, Standard Sightseeing, Heritage Homestay, or leave on Any Tour Style.'
    },
    {
      findTarget: function () {
        var el = document.getElementById('checkInDate');
        return el ? (el.closest('.grid-3') || el) : null;
      },
      tag: 'Section 01 · Schedule',
      title: 'Set Start Date, End Date & Duration',
      body: 'Choose when your trip starts and ends. TripMozy automatically calculates total Days and Nights for you.'
    },
    {
      findTarget: function () {
        var el = document.getElementById('numRooms');
        return el ? (el.closest('.grid-3') || el) : null;
      },
      tag: 'Section 02 · Party & Rooms',
      title: 'Select Rooms & Travelers',
      body: 'Choose how many Rooms you require along with Adult and Child counts so local operators quote accurately.'
    },
    {
      findTarget: function () {
        var el = document.getElementById('budgetSlider');
        return el ? (el.closest('.budget-box') || el) : null;
      },
      tag: 'Section 03 · Total Budget',
      title: 'Set Target Group Budget',
      body: 'Drag the slider or tap a quick budget chip. This covers your complete group package (stays, transfers, permits & taxes).'
    },
    {
      findTarget: function () {
        var el = document.getElementById('roomPreference');
        return el ? (el.closest('.grid-2') || el) : null;
      },
      tag: 'Section 04 · Mobility',
      title: 'Transport & Update Channel',
      body: 'Choose your cab preference (like Dedicated AC Cab) and how operators should send live quotes (WhatsApp, Email, or SMS).'
    },
    {
      findTarget: function () {
        return document.querySelector('#tourRequestForm .facilities-grid');
      },
      tag: 'Section 04 · Inclusions',
      title: 'Toggle Must-Have Inclusions',
      body: 'Select the inclusions you want covered — such as Dedicated Cab & Transfers, Daily Breakfast & Meals, or Scenic Excursions.'
    },
    {
      findTarget: function () {
        return document.getElementById('liveBriefDossier');
      },
      tag: 'Live Summary · Pricing',
      title: 'Watch Live Brief & 30% Escrow Split',
      body: 'This dossier updates live as you fill the form — showing your 30% + 5% GST escrow advance and the remaining 70% balance.'
    },
    {
      findTarget: function () {
        var el = document.getElementById('guestName');
        return el ? (el.closest('.grid-3') || el) : null;
      },
      tag: 'Section 05 · Privacy',
      title: 'Verify Your Contact Details',
      body: 'Check your Name, Email, and WhatsApp mobile. Your phone and email stay hidden from operators until you confirm a booking.'
    },
    {
      findTarget: function () {
        return document.getElementById('submitBtn');
      },
      tag: 'Final Step · Dispatch',
      title: 'Accept Terms & Request Quotes',
      body: 'Check the Booking Terms box just above and click Request Tour Quotes Now to notify verified local tour operators.'
    }
  ];

  var styleInjected = false;
  var spotlightEl = null;
  var badgeEl = null;
  var tooltipEl = null;
  var activeSteps = [];
  var currentIndex = 0;
  var isActive = false;
  var autoPlayTimer = null;
  var syncRafId = null;

  function injectStyles() {
    if (styleInjected) return;
    styleInjected = true;
    var style = document.createElement('style');
    style.id = 'tmTourGuideStyles';
    style.textContent = [
      'body.tm-tour-guide-active #tmPwaRoot,',
      'body.tm-tour-guide-active #tmHelpRoot {',
      '  display: none !important;',
      '}',
      '#tmTourGuideSpotlight {',
      '  position: fixed;',
      '  z-index: 10040;',
      '  pointer-events: none;',
      '  border-radius: 6px;',
      '  border: 2.5px solid #9E6B30;',
      '  box-shadow: 0 0 0 9999px rgba(17, 19, 23, 0.56), 0 0 0 5px rgba(158, 107, 48, 0.28);',
      '  transition: left 0.38s cubic-bezier(0.22, 1, 0.36, 1), top 0.38s cubic-bezier(0.22, 1, 0.36, 1), width 0.38s cubic-bezier(0.22, 1, 0.36, 1), height 0.38s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.22s ease;',
      '  opacity: 0;',
      '}',
      '#tmTourGuideSpotlight.is-open { opacity: 1; }',
      '#tmTourGuideSpotTag {',
      '  position: absolute;',
      '  top: -24px;',
      '  left: -2px;',
      '  background: #9E6B30;',
      '  color: #FFFFFF;',
      '  font-family: "JetBrains Mono", ui-monospace, monospace;',
      '  font-size: 10px;',
      '  font-weight: 700;',
      '  letter-spacing: 0.08em;',
      '  text-transform: uppercase;',
      '  padding: 3px 8px;',
      '  border-radius: 3px 3px 0 0;',
      '  white-space: nowrap;',
      '  box-shadow: 0 4px 10px rgba(17, 19, 23, 0.2);',
      '}',
      '#tmTourGuideTooltip {',
      '  position: fixed;',
      '  z-index: 10050;',
      '  width: min(352px, calc(100vw - 24px));',
      '  background: #FFFFFF;',
      '  color: #14171C;',
      '  border: 1px solid #C9C2B4;',
      '  border-top: 3px solid #9E6B30;',
      '  border-radius: 4px;',
      '  box-shadow: 0 20px 44px rgba(17, 19, 23, 0.3);',
      '  padding: 14px 15px 13px;',
      '  font-family: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;',
      '  transition: left 0.38s cubic-bezier(0.22, 1, 0.36, 1), top 0.38s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.22s ease;',
      '  opacity: 0;',
      '}',
      '#tmTourGuideTooltip.is-open { opacity: 1; }',
      '.tm-tg-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 6px; }',
      '.tm-tg-step { font-family: "JetBrains Mono", ui-monospace, monospace; font-size: 10.5px; font-weight: 700; letter-spacing: 0.09em; text-transform: uppercase; color: #7D5220; }',
      '.tm-tg-skip-top { background: none; border: none; color: #767B84; font-size: 12px; font-weight: 600; cursor: pointer; padding: 2px 4px; text-decoration: underline; text-underline-offset: 2px; }',
      '.tm-tg-skip-top:hover { color: #14171C; }',
      '.tm-tg-progress { display: flex; gap: 4px; margin-bottom: 10px; }',
      '.tm-tg-dot { flex: 1; height: 3px; border-radius: 2px; background: #E2DDD3; transition: background 0.2s ease; }',
      '.tm-tg-dot.is-active { background: #9E6B30; }',
      '.tm-tg-title { font-family: "Cormorant Garamond", Georgia, serif; font-size: 21px; font-weight: 600; line-height: 1.15; color: #14171C; margin: 0 0 5px; }',
      '.tm-tg-body { font-size: 12.5px; line-height: 1.5; color: #484E57; margin: 0 0 8px; }',
      '.tm-tg-hint { font-size: 11px; color: #1B5E44; background: #EBF3EF; border: 1px solid #C6DEC9; border-radius: 3px; padding: 5px 8px; margin-bottom: 11px; }',
      '.tm-tg-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding-top: 10px; border-top: 1px solid #E2DDD3; }',
      '.tm-tg-left-btns, .tm-tg-right-btns { display: flex; align-items: center; gap: 6px; }',
      '.tm-tg-btn { font-family: inherit; font-size: 12px; font-weight: 600; padding: 7px 11px; border-radius: 2px; cursor: pointer; transition: opacity 0.15s ease, background 0.15s ease; }',
      '.tm-tg-btn:disabled { opacity: 0.42; cursor: not-allowed; }',
      '.tm-tg-btn-ghost { background: #F7F5F0; color: #484E57; border: 1px solid #C9C2B4; }',
      '.tm-tg-btn-ghost:hover:not(:disabled) { color: #14171C; border-color: #14171C; }',
      '.tm-tg-btn-primary { background: #14171C; color: #F7F5F0; border: 1px solid #14171C; }',
      '.tm-tg-btn-primary:hover:not(:disabled) { background: #7D5220; border-color: #7D5220; }',
      '@media (max-width: 640px) {',
      '  #tmTourGuideTooltip { padding: 12px 13px 11px; }',
      '  .tm-tg-title { font-size: 19px; }',
      '  .tm-tg-btn { padding: 7px 9px; font-size: 11.5px; }',
      '}'
    ].join('\n');
    document.head.appendChild(style);
  }

  function buildSteps() {
    var list = [];
    for (var i = 0; i < STEPS.length; i++) {
      var target = STEPS[i].findTarget();
      if (target && target.offsetParent !== null) {
        list.push(STEPS[i]);
      }
    }
    return list;
  }

  function stopAutoPlay() {
    if (autoPlayTimer) {
      clearInterval(autoPlayTimer);
      autoPlayTimer = null;
    }
    var autoBtn = document.getElementById('tmTgAutoBtn');
    if (autoBtn) autoBtn.textContent = 'Auto-Play';
  }

  function updatePosition() {
    if (!isActive || !spotlightEl || !tooltipEl) return;
    var step = activeSteps[currentIndex];
    if (!step) return;
    var target = step.findTarget();
    if (!target) return;

    var rect = target.getBoundingClientRect();
    var vw = window.innerWidth || document.documentElement.clientWidth || 1280;
    var vh = window.innerHeight || document.documentElement.clientHeight || 800;
    var pad = 6;

    var spotLeft = Math.max(4, Math.round(rect.left - pad));
    var spotTop = Math.round(rect.top - pad);
    var spotWidth = Math.min(vw - 8, Math.round(rect.width + pad * 2));
    var spotHeight = Math.round(rect.height + pad * 2);

    spotlightEl.style.left = spotLeft + 'px';
    spotlightEl.style.top = spotTop + 'px';
    spotlightEl.style.width = spotWidth + 'px';
    spotlightEl.style.height = spotHeight + 'px';

    if (badgeEl) {
      badgeEl.style.display = spotTop < 32 ? 'none' : 'block';
    }

    var tipRect = tooltipEl.getBoundingClientRect();
    var tipW = tipRect.width || Math.min(352, vw - 24);
    var tipH = tipRect.height || 200;
    var edgeMargin = 12;
    var headerBottom = 76;

    // Choose best vertical/horizontal slot without overlapping the marked target when space exists
    var spaceBelow = vh - (spotTop + spotHeight) - edgeMargin;
    var spaceAbove = spotTop - headerBottom - edgeMargin;
    var tipLeft = Math.max(edgeMargin, Math.min(vw - tipW - edgeMargin, spotLeft));
    var tipTop;

    if (spaceBelow >= tipH + 10) {
      tipTop = spotTop + spotHeight + 10;
    } else if (spaceAbove >= tipH + 10) {
      tipTop = spotTop - tipH - 10;
    } else if (vw >= 960 && spotLeft > tipW + 24) {
      // Wide screen & tall target: place neatly to the left of the highlighted column
      tipLeft = Math.max(edgeMargin, spotLeft - tipW - 14);
      tipTop = Math.max(headerBottom + 8, Math.min(vh - tipH - edgeMargin, spotTop));
    } else if (vw >= 960 && vw - (spotLeft + spotWidth) > tipW + 24) {
      // Wide screen & tall left target (like Inclusions): place neatly to the right
      tipLeft = Math.min(vw - tipW - edgeMargin, spotLeft + spotWidth + 14);
      tipTop = Math.max(headerBottom + 8, Math.min(vh - tipH - edgeMargin, spotTop));
    } else {
      // Narrow / mobile viewport & tall block: pin cleanly below or at bottom with comfortable space
      tipLeft = Math.max(edgeMargin, Math.round((vw - tipW) / 2));
      tipTop = spaceBelow >= spaceAbove
        ? Math.max(headerBottom + 8, vh - tipH - edgeMargin)
        : headerBottom + 8;
    }

    tooltipEl.style.left = Math.round(tipLeft) + 'px';
    tooltipEl.style.top = Math.round(tipTop) + 'px';
  }

  function trackSmoothScrollFor(durationMs) {
    if (syncRafId) cancelAnimationFrame(syncRafId);
    var endAt = Date.now() + (durationMs || 520);
    function tick() {
      updatePosition();
      if (isActive && Date.now() < endAt) {
        syncRafId = requestAnimationFrame(tick);
      } else {
        syncRafId = null;
      }
    }
    syncRafId = requestAnimationFrame(tick);
  }

  function scrollTargetIntoView(target) {
    if (!target) return;
    var rect = target.getBoundingClientRect();
    var vh = window.innerHeight || document.documentElement.clientHeight || 800;
    var currentScroll = window.scrollY || window.pageYOffset || 0;
    // Leave comfortable room below sticky header (~115px) and enough viewport below for tooltip
    var desiredTop = currentScroll + rect.top - Math.max(120, Math.round(vh * 0.24));
    window.scrollTo({
      top: Math.max(0, desiredTop),
      behavior: 'smooth'
    });
    trackSmoothScrollFor(580);
  }

  function renderStep() {
    if (!isActive || !activeSteps.length) return;
    var step = activeSteps[currentIndex];
    var target = step.findTarget();
    if (!target) return;

    badgeEl.textContent = step.tag || ('Step ' + (currentIndex + 1));
    document.getElementById('tmTgStepCounter').textContent = 'Step ' + (currentIndex + 1) + ' of ' + activeSteps.length;
    document.getElementById('tmTgTitle').textContent = step.title;
    document.getElementById('tmTgBody').textContent = step.body;

    var dotsWrap = document.getElementById('tmTgProgress');
    if (dotsWrap) {
      var dotsHtml = '';
      for (var i = 0; i < activeSteps.length; i++) {
        dotsHtml += '<span class="tm-tg-dot' + (i <= currentIndex ? ' is-active' : '') + '"></span>';
      }
      dotsWrap.innerHTML = dotsHtml;
    }

    var prevBtn = document.getElementById('tmTgPrevBtn');
    var nextBtn = document.getElementById('tmTgNextBtn');
    if (prevBtn) prevBtn.disabled = currentIndex === 0;
    if (nextBtn) nextBtn.textContent = currentIndex === activeSteps.length - 1 ? 'Finish ✓' : 'Next →';

    scrollTargetIntoView(target);
    updatePosition();
  }

  function closeGuide(reason) {
    stopAutoPlay();
    isActive = false;
    if (syncRafId) cancelAnimationFrame(syncRafId);
    document.body.classList.remove('tm-tour-guide-active');

    window.removeEventListener('scroll', updatePosition);
    window.removeEventListener('resize', updatePosition);
    document.removeEventListener('keydown', onKeyDown);

    if (spotlightEl && spotlightEl.parentNode) spotlightEl.parentNode.removeChild(spotlightEl);
    if (tooltipEl && tooltipEl.parentNode) tooltipEl.parentNode.removeChild(tooltipEl);
    spotlightEl = null;
    badgeEl = null;
    tooltipEl = null;
  }

  function onKeyDown(e) {
    if (!isActive) return;
    if (e.key === 'Escape') {
      closeGuide('skipped');
    } else if (e.key === 'ArrowRight') {
      if (currentIndex < activeSteps.length - 1) {
        stopAutoPlay();
        currentIndex++;
        renderStep();
      } else {
        closeGuide('completed');
      }
    } else if (e.key === 'ArrowLeft' && currentIndex > 0) {
      stopAutoPlay();
      currentIndex--;
      renderStep();
    }
  }

  function startGuide(startIdx) {
    var formCard = document.getElementById('formCard');
    if (formCard && formCard.style.display === 'none') return;

    activeSteps = buildSteps();
    if (!activeSteps.length) return;

    injectStyles();
    closeGuide('reset');

    isActive = true;
    currentIndex = Math.max(0, Math.min(activeSteps.length - 1, startIdx || 0));
    document.body.classList.add('tm-tour-guide-active');

    spotlightEl = document.createElement('div');
    spotlightEl.id = 'tmTourGuideSpotlight';
    badgeEl = document.createElement('div');
    badgeEl.id = 'tmTourGuideSpotTag';
    spotlightEl.appendChild(badgeEl);

    tooltipEl = document.createElement('aside');
    tooltipEl.id = 'tmTourGuideTooltip';
    tooltipEl.setAttribute('role', 'dialog');
    tooltipEl.setAttribute('aria-label', 'Tour Commissioning Interactive Walkthrough');
    tooltipEl.innerHTML = [
      '<div class="tm-tg-head">',
      '  <span class="tm-tg-step" id="tmTgStepCounter">Step 1</span>',
      '  <button type="button" class="tm-tg-skip-top" id="tmTgSkipTopBtn">Skip</button>',
      '</div>',
      '<div class="tm-tg-progress" id="tmTgProgress"></div>',
      '<h3 class="tm-tg-title" id="tmTgTitle"></h3>',
      '<p class="tm-tg-body" id="tmTgBody"></p>',
      '<div class="tm-tg-hint">Tip: You can type directly inside the highlighted section right now, or press Next.</div>',
      '<div class="tm-tg-foot">',
      '  <div class="tm-tg-left-btns">',
      '    <button type="button" class="tm-tg-btn tm-tg-btn-ghost" id="tmTgAutoBtn">Auto-Play</button>',
      '    <button type="button" class="tm-tg-btn tm-tg-btn-ghost" id="tmTgSkipBtn">Skip</button>',
      '  </div>',
      '  <div class="tm-tg-right-btns">',
      '    <button type="button" class="tm-tg-btn tm-tg-btn-ghost" id="tmTgPrevBtn">Back</button>',
      '    <button type="button" class="tm-tg-btn tm-tg-btn-primary" id="tmTgNextBtn">Next →</button>',
      '  </div>',
      '</div>'
    ].join('\n');

    document.body.appendChild(spotlightEl);
    document.body.appendChild(tooltipEl);

    document.getElementById('tmTgSkipTopBtn').addEventListener('click', function () {
      closeGuide('skipped');
    });
    document.getElementById('tmTgSkipBtn').addEventListener('click', function () {
      closeGuide('skipped');
    });
    document.getElementById('tmTgPrevBtn').addEventListener('click', function () {
      stopAutoPlay();
      if (currentIndex > 0) {
        currentIndex--;
        renderStep();
      }
    });
    document.getElementById('tmTgNextBtn').addEventListener('click', function () {
      stopAutoPlay();
      if (currentIndex < activeSteps.length - 1) {
        currentIndex++;
        renderStep();
      } else {
        closeGuide('completed');
      }
    });
    document.getElementById('tmTgAutoBtn').addEventListener('click', function () {
      if (autoPlayTimer) {
        stopAutoPlay();
        return;
      }
      document.getElementById('tmTgAutoBtn').textContent = 'Pause';
      autoPlayTimer = setInterval(function () {
        if (!isActive) {
          stopAutoPlay();
          return;
        }
        if (currentIndex < activeSteps.length - 1) {
          currentIndex++;
          renderStep();
        } else {
          stopAutoPlay();
        }
      }, 2800);
    });

    window.addEventListener('scroll', updatePosition, { passive: true });
    window.addEventListener('resize', updatePosition);
    document.addEventListener('keydown', onKeyDown);

    renderStep();
    requestAnimationFrame(function () {
      if (spotlightEl) spotlightEl.classList.add('is-open');
      if (tooltipEl) tooltipEl.classList.add('is-open');
      updatePosition();
    });
  }

  window.tmStartTourGuide = function () {
    startGuide(0);
  };

  var demoStartedThisLoad = false;
  var demoCheckInFlight = false;

  function init() {
    if (isPreviewMode) {
      setTimeout(function () {
        if (!demoStartedThisLoad) {
          demoStartedThisLoad = true;
          startGuide(0);
        }
      }, 350);
      return;
    }

    if (demoCheckInFlight || demoStartedThisLoad) return;
    demoCheckInFlight = true;

    var custToken = '';
    try {
      custToken = sessionStorage.getItem('tm_customer_session_token') || '';
    } catch (_) {}

    var authHeaders = custToken ? { 'Authorization': 'Bearer ' + custToken } : {};

    // Always verify demo eligibility against server database (never localStorage/sessionStorage truth)
    fetch('/api/customer/demo-status', {
      method: 'GET',
      cache: 'no-store',
      credentials: 'same-origin',
      headers: authHeaders
    })
      .then(function (r) {
        if (!r.ok) return null;
        return r.json();
      })
      .then(function (statusData) {
        if (!statusData || statusData.eligible !== true || statusData.demoConsumed === true) {
          demoCheckInFlight = false;
          return null;
        }
        return fetch('/api/customer/demo-consume', {
          method: 'POST',
          cache: 'no-store',
          credentials: 'same-origin',
          headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders),
          body: '{}'
        }).then(function (cr) {
          if (!cr.ok) return null;
          return cr.json();
        });
      })
      .then(function (consumeData) {
        demoCheckInFlight = false;
        if (!consumeData || consumeData.consumedNow !== true || demoStartedThisLoad) return;
        demoStartedThisLoad = true;
        try { sessionStorage.removeItem('tm_is_new_customer_signup'); } catch (_) {}
        setTimeout(function () {
          startGuide(0);
        }, 350);
      })
      .catch(function () {
        demoCheckInFlight = false;
      });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
