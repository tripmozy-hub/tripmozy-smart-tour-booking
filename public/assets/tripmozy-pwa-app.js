/* TripMozy Standalone PWA Mobile App UI Shell */
(function () {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (window.__tmPwaAppLoaded) return;
  window.__tmPwaAppLoaded = true;

  function isMarketplaceHomepage() {
    try {
      var p = (window.location && window.location.pathname) ? String(window.location.pathname) : '/';
      return p === '/' || p === '/index.html';
    } catch (_) {
      return false;
    }
  }

  function isStandaloneApp() {
    try {
      if (window.navigator && window.navigator.standalone === true) return true;
      if (window.matchMedia) {
        if (window.matchMedia('(display-mode: standalone)').matches) return true;
        if (window.matchMedia('(display-mode: fullscreen)').matches) return true;
        if (window.matchMedia('(display-mode: minimal-ui)').matches) return true;
      }
    } catch (_) {}
    return false;
  }

  function isPreviewRequested() {
    try {
      return /[?&]pwa-app=1(?:&|$)/.test(String(window.location && window.location.search ? window.location.search : ''));
    } catch (_) {
      return false;
    }
  }

  function shouldActivateAppShell() {
    if (!isMarketplaceHomepage()) return false;
    try {
      if (window.sessionStorage.getItem('tm_pwa_force_web') === '1' && !isPreviewRequested()) {
        return false;
      }
    } catch (_) {}
    return isStandaloneApp() || isPreviewRequested();
  }

  if (!shouldActivateAppShell()) return;

  try {
    window.sessionStorage.setItem('tm_pwa_in_app', '1');
    if (isPreviewRequested()) window.sessionStorage.setItem('tm_pwa_preview', '1');
  } catch (_) {}

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function injectAppStyles() {
    if (document.getElementById('tmPwaAppStyle')) return;
    var style = document.createElement('style');
    style.id = 'tmPwaAppStyle';
    style.textContent = [
      'body.tm-pwa-app-active{background:#F7F5F0 !important;color:#14171C !important;font-family:"Plus Jakarta Sans",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif !important;padding-bottom:84px !important;margin:0 !important;}',
      'body.tm-pwa-app-active > *:not(#tmPwaAppShell):not(#tmaAuthGate):not(#tmaResetModal):not(#tmPwaWelcome):not(#tmPwaRoot):not(#tmUpdateBanner):not(#tmHelpRoot):not(.toast){display:none !important;}',
      'body.tm-pwa-app-active #tmHelpRoot{bottom:86px !important;}',
      'body.tm-pwa-app-active.tm-pwa-auth-locked #tmHelpRoot{bottom:20px !important;}',
      'body.tm-pwa-app-active.tm-pwa-auth-locked #tmPwaAppShell{opacity:0;pointer-events:none;max-height:100vh;overflow:hidden;}',
      '#tmaAuthGate{position:fixed;inset:0;z-index:2147482000;background:#F7F5F0;overflow-y:auto;display:none;flex-direction:column;font-family:"Plus Jakarta Sans",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#14171C;}',
      'body.tm-pwa-auth-locked #tmaAuthGate{display:flex !important;}',
      '.tma-auth-hero{position:relative;height:158px;background:#111317;overflow:hidden;display:flex;align-items:flex-end;justify-content:space-between;padding:18px 20px;flex-shrink:0;}',
      '.tma-auth-hero img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;filter:brightness(0.75) contrast(1.04);}',
      '.tma-auth-hero::after{content:"";position:absolute;inset:0;background:linear-gradient(180deg,rgba(17,19,23,0.45) 0%,rgba(17,19,23,0.88) 100%);}',
      '.tma-auth-hero-top{position:relative;z-index:2;width:100%;display:flex;align-items:center;justify-content:space-between;gap:12px;}',
      '.tma-auth-logo{font-family:"Cormorant Garamond",Georgia,serif;font-size:28px;font-weight:700;color:#F7F5F0;letter-spacing:-0.3px;line-height:1;}',
      '.tma-auth-logo span{color:#C9A467;font-style:italic;font-weight:600;}',
      '.tma-auth-pill{font-family:"JetBrains Mono",monospace;font-size:10px;letter-spacing:0.9px;text-transform:uppercase;color:#E2DDD3;border-bottom:1px solid rgba(255,255,255,0.35);padding-bottom:2px;background:none;border-top:none;border-left:none;border-right:none;cursor:pointer;text-decoration:none;}',
      '.tma-auth-body{width:100%;max-width:450px;margin:0 auto;padding:22px 20px 38px;flex:1;display:flex;flex-direction:column;}',
      '.tma-auth-tabs{display:grid;grid-template-columns:1fr 1fr;border-bottom:1px solid #C9C2B4;margin-bottom:22px;}',
      '.tma-auth-tab{padding:11px 10px;border:none;border-bottom:2px solid transparent;background:transparent;font-size:13.5px;font-weight:600;color:#767B84;cursor:pointer;font-family:inherit;margin-bottom:-1px;}',
      '.tma-auth-tab.is-active{color:#14171C;border-bottom-color:#14171C;font-weight:700;}',
      '.tma-auth-badge{display:inline-block;width:fit-content;font-family:"JetBrains Mono",monospace;font-size:10px;font-weight:600;letter-spacing:1px;text-transform:uppercase;padding:4px 10px;border-radius:2px;margin-bottom:10px;background:#F6EFE6;color:#7D5220;border:1px solid #DFCBB0;}',
      '.tma-auth-h1{font-family:"Cormorant Garamond",Georgia,serif;font-size:30px;font-weight:600;line-height:1.15;color:#14171C;margin:0 0 6px;}',
      '.tma-auth-sub{font-size:13px;color:#484E57;line-height:1.55;margin:0 0 18px;}',
      '.tma-auth-alert{padding:11px 13px;border-radius:2px;font-size:12.5px;line-height:1.45;margin-bottom:14px;display:none;}',
      '.tma-auth-alert.is-error{display:block;background:#FBF0F0;border:1px solid #E5B7B7;color:#9B2C2C;}',
      '.tma-auth-alert.is-success{display:block;background:#EBF3EF;border:1px solid #BFD8CE;color:#1B5E44;}',
      '.tma-auth-alert.is-info{display:block;background:#F6EFE6;border:1px solid #DFCBB0;color:#7D5220;}',
      '.tma-auth-field{margin-bottom:15px;}',
      '.tma-auth-label{display:block;font-size:12px;font-weight:600;margin-bottom:6px;color:#484E57;}',
      '.tma-auth-input{width:100%;box-sizing:border-box;padding:12px 13px;border:1px solid #C9C2B4;border-radius:2px;font-size:15px;font-family:inherit;color:#14171C;background:#FFFFFF;outline:none;}',
      '.tma-auth-input:focus{border-color:#9E6B30;box-shadow:0 0 0 3px rgba(158,107,48,0.12);}',
      '.tma-auth-pass-wrap{position:relative;display:flex;align-items:center;}',
      '.tma-auth-pass-wrap .tma-auth-input{padding-right:42px;}',
      '.tma-auth-eye{position:absolute;right:8px;top:50%;transform:translateY(-50%);background:none;border:none;cursor:pointer;color:#767B84;padding:6px;display:inline-flex;}',
      '.tma-auth-btn{width:100%;padding:13px 18px;border:1px solid #111317;border-radius:2px;font-size:14px;font-weight:600;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:8px;background:#111317;color:#F7F5F0;font-family:inherit;}',
      '.tma-auth-btn:disabled{opacity:0.6;cursor:not-allowed;}',
      '.tma-auth-role-grid{display:grid;grid-template-columns:1fr 1fr;gap:9px;margin-bottom:15px;}',
      '.tma-auth-role{padding:11px 10px;border:1px solid #C9C2B4;border-radius:2px;cursor:pointer;background:#FFFFFF;text-align:left;}',
      '.tma-auth-role.is-active{border-color:#14171C;box-shadow:inset 0 0 0 1px #14171C;}',
      '.tma-auth-otp-grid{display:grid;grid-template-columns:repeat(6,1fr);gap:7px;margin-bottom:18px;}',
      '.tma-auth-otp-box{width:100%;box-sizing:border-box;height:48px;text-align:center;font-size:18px;font-weight:700;border:1px solid #C9C2B4;border-radius:2px;background:#FFFFFF;color:#14171C;font-family:"JetBrains Mono",monospace;}',
      '.tma-auth-footer{margin-top:auto;padding-top:16px;border-top:1px solid #E2DDD3;display:flex;justify-content:space-between;font-family:"JetBrains Mono",monospace;font-size:10px;color:#767B84;}',
      '#tmaResetModal{position:fixed;inset:0;z-index:2147482500;background:rgba(17,19,23,0.72);display:none;align-items:center;justify-content:center;padding:16px;font-family:"Plus Jakarta Sans",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;}',
      '#tmaResetModal.is-open{display:flex;}',
      '.tma-reset-card{background:#FFFFFF;border:1px solid #C9C2B4;border-radius:4px;padding:26px 22px;max-width:410px;width:100%;position:relative;color:#14171C;}',
      '#tmPwaAppShell{max-width:520px;margin:0 auto;min-height:100vh;background:#F4F7FC url(\'/images/app-bg.jpg\') center/cover no-repeat fixed;position:relative;padding-bottom:125px;}',
      '.tma-header{position:sticky;top:0;z-index:40;background:rgba(247,245,240,0.92);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);border-bottom:1px solid rgba(20,23,28,0.07);padding:calc(12px + env(safe-area-inset-top)) 16px 11px;display:flex;align-items:center;justify-content:space-between;gap:10px;}',
      '.tma-brand{display:flex;flex-direction:column;justify-content:center;text-decoration:none;color:#14171C;min-width:0;}',
      '.tma-brand-title{font-family:"Cormorant Garamond",Georgia,serif;font-size:26px;font-weight:700;line-height:1;letter-spacing:-0.4px;color:#14171C;}',
      '.tma-brand-title span{color:#9E6B30;font-style:italic;font-weight:600;}',
      '.tma-brand-sub{font-size:10.5px;font-weight:500;color:#6E727B;margin-top:3px;}',
      '.tma-header-actions{display:flex;align-items:center;gap:8px;}',
      '.tma-icon-btn{width:36px;height:36px;border-radius:999px;border:1px solid rgba(20,23,28,0.09);background:#FFFFFF;color:#14171C;display:grid;place-items:center;cursor:pointer;position:relative;box-shadow:0 2px 8px rgba(20,23,28,0.04);}',
      '.tma-bell-dot{position:absolute;top:8px;right:8px;width:6px;height:6px;border-radius:50%;background:#9E6B30;border:1.5px solid #fff;}',
      '.tma-avatar-btn{display:inline-flex;align-items:center;gap:7px;padding:5px 12px 5px 5px;border-radius:999px;background:#14171C;color:#F7F5F0;border:none;font-size:12px;font-weight:600;text-decoration:none;cursor:pointer;box-shadow:0 3px 10px rgba(20,23,28,0.12);}',
      '.tma-avatar-circle{width:24px;height:24px;border-radius:999px;background:#9E6B30;color:#FFFFFF;display:grid;place-items:center;font-size:11px;font-weight:700;}',
      '.tma-pane{display:none;padding:14px 16px 26px;perspective:1100px;perspective-origin:50% 45%;}',
      '.tma-pane.is-active{display:block;}',
      '.tma-3d-card,.tma-hero,.tma-service-card,.tma-dest-card,.tma-inspire-big,.tma-mini-card,.tma-planner-card,.tma-trip-card,.tma-offer-item,.tma-member-card,.tma-qa-tile,.tma-vac-nav,.tma-place-card,.tma-cap-card{transform-style:preserve-3d;will-change:transform;transition:transform 0.28s cubic-bezier(0.22,1,0.36,1),box-shadow 0.28s cubic-bezier(0.22,1,0.36,1);box-shadow:0 10px 24px -6px rgba(6,29,85,0.14),0 2px 6px rgba(6,29,85,0.08),inset 0 1px 0 rgba(255,255,255,0.65);}',
      '.tma-quick-icon{box-shadow:0 6px 0 #E6DFD3,0 10px 18px rgba(20,23,28,0.10),inset 0 1px 0 rgba(255,255,255,0.9) !important;transition:transform 0.16s cubic-bezier(0.22,1,0.36,1),border-color 0.16s ease,box-shadow 0.16s ease !important;}',
      '.tma-quick-item:active .tma-quick-icon{transform:translateY(3px) scale(0.95) !important;box-shadow:0 2px 0 #E6DFD3,0 4px 8px rgba(20,23,28,0.08) !important;}',
      '.tma-service-card:active,.tma-dest-card:active,.tma-mini-card:active,.tma-qa-tile:active,.tma-place-card:active{transform:perspective(900px) scale(0.97) translateZ(-6px) !important;}',
      '.tma-hero-bg{will-change:transform;transition:transform 0.18s ease-out;}',
      '@media (prefers-reduced-motion: reduce){.tma-3d-card,.tma-hero,.tma-service-card,.tma-dest-card,.tma-inspire-big,.tma-mini-card,.tma-planner-card,.tma-trip-card,.tma-offer-item,.tma-member-card,.tma-qa-tile,.tma-vac-nav,.tma-place-card,.tma-cap-card{transform:none !important;transition:none !important;}}',
      '.tma-hero{position:relative;border-radius:16px;overflow:hidden;height:224px;background:#14171C;box-shadow:0 12px 28px rgba(20,23,28,0.12);margin-bottom:16px;}',
      '.tma-hero-track{display:flex;width:100%;height:100%;transition:transform 0.45s cubic-bezier(0.22,1,0.36,1);}',
      '.tma-hero-slide{position:relative;overflow:hidden;box-sizing:border-box;flex:0 0 100%;width:100%;min-width:100%;height:100%;display:flex;flex-direction:column;justify-content:flex-end;padding:18px 16px 26px;text-decoration:none;color:#FFFFFF;}',
      '.tma-hero-bg{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:center 38%;}',
      '.tma-hero-scrim{position:absolute;inset:0;background:linear-gradient(180deg,rgba(20,23,28,0.06) 20%,rgba(20,23,28,0.45) 55%,rgba(20,23,28,0.88) 100%);}',
      '.tma-hero-content{position:relative;z-index:2;color:#FFFFFF;display:flex;align-items:flex-end;justify-content:space-between;gap:12px;}',
      '.tma-hero-h1{font-family:"Cormorant Garamond",Georgia,serif;font-size:26px;font-weight:700;line-height:1.08;letter-spacing:-0.01em;margin:5px 0 3px;color:#FFFFFF;}',
      '.tma-hero-sub{font-size:12px;font-weight:500;color:rgba(255,255,255,0.88);margin:0;}',
      '.tma-hero-arrow{position:absolute;top:50%;transform:translateY(-50%);z-index:3;width:30px;height:30px;border-radius:999px;border:none;background:rgba(20,23,28,0.42);backdrop-filter:blur(6px);color:#FFFFFF;display:grid;place-items:center;cursor:pointer;font-size:16px;line-height:1;}',
      '.tma-hero-arrow.is-prev{left:10px;}',
      '.tma-hero-arrow.is-next{right:10px;}',
      '.tma-hero-dots{position:absolute;left:0;right:0;bottom:9px;z-index:3;display:flex;justify-content:center;gap:5px;}',
      '.tma-hero-dot{width:6px;height:6px;border-radius:999px;border:none;padding:0;background:rgba(255,255,255,0.42);cursor:pointer;transition:width .2s ease,background .2s ease;}',
      '.tma-hero-dot.is-active{width:18px;background:#FFFFFF;}',
      '.tma-quick-row{display:grid;grid-template-columns:repeat(3,1fr);gap:10px 6px;margin-bottom:20px;}',
      '.tma-quick-item{display:flex;flex-direction:column;align-items:center;gap:6px;background:none;border:none;padding:2px;cursor:pointer;text-decoration:none;color:#14171C;}',
      '.tma-quick-icon{width:48px;height:48px;border-radius:14px;background:#FFFFFF;border:1px solid rgba(20,23,28,0.06);box-shadow:0 4px 12px rgba(20,23,28,0.05);display:grid;place-items:center;color:#9E6B30;overflow:hidden;position:relative;transition:transform 0.18s ease,border-color 0.18s ease,box-shadow 0.18s ease;}',
      '.tma-quick-item:hover .tma-quick-icon{transform:translateY(-2px);border-color:#FF7900;box-shadow:0 8px 18px rgba(255,121,0,0.16);}',
      '@keyframes tmaFlyUp{0%{transform:translateY(0) scale(1);opacity:1;}55%{transform:translateY(-16px) scale(1.15);opacity:0.9;}100%{transform:translateY(-24px) scale(0.95);opacity:0;}}',
      '@keyframes tmaDriveForward{0%{transform:translateX(0);}40%{transform:translateX(-4px);}100%{transform:translateX(26px);opacity:0.2;}}',
      '@keyframes tmaBlast{0%{transform:scale(1);background:#FFFFFF;}35%{transform:scale(1.28);background:#FFF3E0;box-shadow:0 0 0 10px rgba(255,121,0,0.45);}70%{transform:scale(1.12);box-shadow:0 0 0 18px rgba(255,121,0,0);}100%{transform:scale(1);background:#FFFFFF;box-shadow:0 0 0 24px rgba(255,121,0,0);}}',
      '@keyframes tmaSpark{0%{transform:translate(0,0) scale(1);opacity:1;}100%{transform:translate(var(--tx),var(--ty)) scale(0.2);opacity:0;}}',
      '.tma-blast-spark{position:absolute;width:6px;height:6px;border-radius:50%;background:#FF7900;pointer-events:none;animation:tmaSpark 0.36s ease-out forwards;}',
      '@keyframes tmaCrack{0%,100%{transform:rotate(0) scale(1);}20%{transform:rotate(-10deg) scale(1.08);}45%{transform:rotate(9deg) scale(1.1);}70%{transform:rotate(-7deg) scale(1.04);}85%{transform:rotate(4deg);}}',
      '@keyframes tmaVibrate{0%,100%{transform:translate(0,0);}20%{transform:translate(-3px,1px);}40%{transform:translate(3px,-1px);}60%{transform:translate(-3px,-1px);}80%{transform:translate(3px,1px);}}',
      '@keyframes tmaPop{0%{transform:scale(1);}50%{transform:scale(1.22);}100%{transform:scale(1);}}',
      '.tma-anim-fly-up svg{animation:tmaFlyUp 0.36s cubic-bezier(0.22,1,0.36,1) forwards;}',
      '.tma-anim-drive-forward svg{animation:tmaDriveForward 0.36s cubic-bezier(0.22,1,0.36,1) forwards;}',
      '.tma-anim-blast{animation:tmaBlast 0.42s ease-out forwards;}',
      '@keyframes tmaCrackLine{0%{stroke-dashoffset:40;opacity:1;}65%{stroke-dashoffset:0;opacity:1;}100%{stroke-dashoffset:0;opacity:0;}}',
      '.tma-crack-overlay{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;}',
      '.tma-crack-overlay path{stroke:#FF7900;stroke-width:2.5;fill:none;stroke-linecap:round;stroke-linejoin:round;stroke-dasharray:40;stroke-dashoffset:40;animation:tmaCrackLine 0.42s ease-out forwards;}',
      '.tma-anim-crack svg:first-child{animation:tmaCrack 0.38s ease-in-out forwards;}',
      '@keyframes tmaRobotHi{0%{opacity:0;transform:translate(-50%,4px) scale(0.7);}30%{opacity:1;transform:translate(-50%,-4px) scale(1.08);}80%{opacity:1;transform:translate(-50%,-6px) scale(1);}100%{opacity:0;transform:translate(-50%,-10px) scale(0.9);}}',
      '.tma-robot-hi-bubble{position:absolute;top:-16px;left:50%;transform:translateX(-50%);background:#061D55;color:#FFFFFF;font-size:10px;font-weight:800;padding:2px 7px;border-radius:999px;white-space:nowrap;box-shadow:0 4px 10px rgba(6,29,85,0.28);pointer-events:none;z-index:20;animation:tmaRobotHi 0.55s ease-out forwards;}',
      '.tma-anim-vibrate svg{animation:tmaVibrate 0.32s linear infinite;}',
      '@keyframes tmaGiftLidOpen{0%{transform:translateY(0) rotate(0);}45%{transform:translateY(-6px) rotate(-16deg);}75%{transform:translateY(-5px) rotate(-12deg);}100%{transform:translateY(0) rotate(0);}}',
      '.tma-gift-lid{transform-origin:4px 11px;transition:transform 0.25s ease;}',
      '.tma-anim-open-box .tma-gift-lid{animation:tmaGiftLidOpen 0.42s cubic-bezier(0.22,1,0.36,1) forwards;}',
      '.tma-anim-pop svg{animation:tmaPop 0.32s ease-out forwards;}',
      '.tma-quick-icon.is-gold{background:#F6EFE6;color:#7D5220;border-color:rgba(158,107,48,0.22);}',
      '.tma-quick-label{font-size:11px;font-weight:600;line-height:1.2;text-align:center;color:#2B2F36;}',
      '.tma-sec-head{display:flex;align-items:baseline;justify-content:space-between;margin:20px 2px 10px;}',
      '.tma-sec-title{font-family:"Cormorant Garamond",Georgia,serif;font-size:22px;font-weight:700;color:#14171C;letter-spacing:-0.01em;line-height:1.1;}',
      '.tma-sec-sub{font-size:12px;color:#6E727B;font-weight:400;margin-top:2px;}',
      '.tma-sec-link{font-size:12px;font-weight:600;color:#9E6B30;text-decoration:none;background:none;border:none;cursor:pointer;padding:0;}',
      '.tma-badge-off{display:inline-block;background:rgba(158,107,48,0.92);color:#FFFFFF;font-size:10.5px;font-weight:700;padding:3px 9px;border-radius:999px;margin-bottom:4px;letter-spacing:0.01em;}',
      '.tma-pill-cta{display:inline-flex;align-items:center;gap:5px;background:#FFFFFF;color:#14171C;border:1px solid rgba(20,23,28,0.12);font-size:12px;font-weight:600;padding:8px 14px;border-radius:999px;text-decoration:none;cursor:pointer;white-space:nowrap;}',
      '.tma-pill-cta.is-blue{background:#14171C;color:#FFFFFF;border-color:#14171C;}',
      '.tma-pill-cta.is-amber{background:#9E6B30;color:#FFFFFF;border-color:#9E6B30;}',
      '.tma-services-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:18px;}',
      '.tma-service-card{background:#FFFFFF;border-radius:14px;overflow:hidden;border:1px solid rgba(20,23,28,0.06);box-shadow:0 4px 16px rgba(20,23,28,0.05);display:flex;flex-direction:column;cursor:pointer;}',
      '.tma-service-card.is-featured{grid-column:1 / -1;}',
      '.tma-service-img{width:100%;height:102px;object-fit:cover;display:block;}',
      '.tma-service-card.is-featured .tma-service-img{height:124px;}',
      '.tma-service-body{padding:13px 14px 14px;display:flex;flex-direction:column;gap:4px;flex:1;}',
      '.tma-service-title{font-family:"Cormorant Garamond",Georgia,serif;font-size:19px;font-weight:700;color:#14171C;line-height:1.15;}',
      '.tma-service-desc{font-size:12px;color:#5A5F68;line-height:1.45;}',
      '.tma-service-link{font-size:12px;font-weight:600;color:#9E6B30;text-decoration:none;display:inline-flex;align-items:center;gap:4px;margin-top:4px;}',
      '.tma-sub-hotel-box{margin-top:10px;padding:11px 12px;border-radius:10px;background:#F7F5F0;border:1px solid rgba(158,107,48,0.22);display:flex;align-items:center;justify-content:space-between;gap:10px;}',
      '.tma-sub-hotel-tag{font-size:10.5px;font-weight:600;color:#9E6B30;margin-bottom:1px;}',
      '.tma-sub-hotel-title{font-family:"Cormorant Garamond",Georgia,serif;font-size:17px;font-weight:700;color:#14171C;line-height:1.15;}',
      '.tma-sub-hotel-sub{font-size:11.5px;color:#5A5F68;}',
      '.tma-planner-card{background:#FFFFFF;border-radius:14px;border:1px solid rgba(20,23,28,0.07);box-shadow:0 4px 18px rgba(20,23,28,0.05);padding:16px;margin-bottom:16px;}',
      '.tma-dest-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:16px;}',
      '.tma-dest-card{position:relative;border-radius:14px;overflow:hidden;height:134px;color:#FFFFFF;text-decoration:none;display:flex;align-items:flex-end;box-shadow:0 6px 16px rgba(20,23,28,0.08);}',
      '.tma-dest-card img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block;}',
      '.tma-dest-card::after{content:"";position:absolute;inset:0;background:linear-gradient(180deg,rgba(20,23,28,0.05) 35%,rgba(20,23,28,0.82) 100%);}',
      '.tma-dest-card-body{position:relative;z-index:2;padding:10px 12px;}',
      '.tma-dest-name{font-family:"Cormorant Garamond",Georgia,serif;font-size:18px;font-weight:700;line-height:1.1;}',
      '.tma-dest-tag{font-size:11px;color:rgba(255,255,255,0.86);margin-top:1px;}',
      '.tma-inspire-big{position:relative;border-radius:14px;overflow:hidden;height:136px;display:flex;align-items:flex-end;padding:14px 16px;color:#FFFFFF;text-decoration:none;margin-bottom:10px;box-shadow:0 6px 18px rgba(20,23,28,0.09);}',
      '.tma-inspire-big img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;}',
      '.tma-inspire-big::after{content:"";position:absolute;inset:0;background:linear-gradient(180deg,rgba(20,23,28,0.08) 25%,rgba(20,23,28,0.82) 100%);}',
      '.tma-inspire-big > span{position:relative;z-index:2;font-family:"Cormorant Garamond",Georgia,serif;font-size:20px;font-weight:700;}',
      '.tma-inspire-3{display:grid;grid-template-columns:repeat(3,1fr);gap:9px;margin-bottom:12px;}',
      '.tma-mini-card{background:#FFFFFF;border-radius:12px;overflow:hidden;border:1px solid rgba(20,23,28,0.06);text-decoration:none;color:#14171C;box-shadow:0 3px 10px rgba(20,23,28,0.04);}',
      '.tma-mini-card img{width:100%;height:70px;object-fit:cover;display:block;}',
      '.tma-mini-card div{padding:8px 6px;font-size:11px;font-weight:600;text-align:center;line-height:1.25;}',
      '.tma-offers-hero{border-radius:16px;background:linear-gradient(135deg,#14171C 0%,#262A32 100%);color:#F7F5F0;padding:18px 16px;margin-bottom:14px;box-shadow:0 8px 24px rgba(20,23,28,0.14);}',
      '.tma-trips-tabs{display:flex;gap:6px;overflow-x:auto;padding-bottom:6px;margin-bottom:12px;}',
      '.tma-trips-tab{border:1px solid #C9C2B4;background:#FFFFFF;color:#484E57;border-radius:999px;padding:7px 13px;font-size:12px;font-weight:700;white-space:nowrap;cursor:pointer;}',
      '.tma-trips-tab.is-active{background:#14171C;color:#F7F5F0;border-color:#14171C;}',
      '.tma-trip-card{background:#FFFFFF;border:1px solid #E2DDD3;border-radius:14px;padding:14px;margin-bottom:10px;box-shadow:0 4px 14px rgba(20,23,28,0.05);}',
      '.tma-trip-top{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;}',
      '.tma-trip-cat{font-size:10.5px;font-weight:800;text-transform:uppercase;letter-spacing:0.06em;padding:3px 8px;border-radius:999px;background:#F6EFE6;color:#7D5220;}',
      '.tma-trip-cat.is-cab{background:#E8F4FF;color:#0F4C81;}',
      '.tma-trip-cat.is-travel{background:#EEEBF9;color:#4B2E83;}',
      '.tma-trip-cat.is-vacation{background:#EBF3EF;color:#1B5E44;}',
      '.tma-trip-status{font-size:11px;font-weight:700;color:#1B5E44;text-transform:capitalize;}',
      '.tma-offer-item{background:#FFFFFF;border-radius:14px;border:1px solid rgba(20,23,28,0.06);padding:10px;display:flex;gap:12px;align-items:center;margin-bottom:10px;box-shadow:0 4px 14px rgba(20,23,28,0.05);}',
      '.tma-offer-item img{width:92px;height:82px;border-radius:10px;object-fit:cover;flex-shrink:0;}',
      '.tma-offer-title{font-size:15px;font-weight:700;color:#14171C;}',
      '.tma-offer-caption{font-size:11.5px;color:#5A5F68;margin:2px 0 4px;}',
      '.tma-offer-unit{font-size:11px;color:#6E727B;}',
      '.tma-offer-empty{background:#fff;border-radius:14px;padding:24px;text-align:center;color:#6E727B;}',
      '.tma-offer-price{font-size:15px;font-weight:700;color:#1B5E44;}',
      '.tma-offer-strike{font-size:11.5px;color:#8E929B;text-decoration:line-through;margin-left:6px;}',
      '.tma-member-card{border-radius:14px;background:linear-gradient(135deg,#14171C 0%,#252932 100%);color:#F7F5F0;padding:16px;display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:14px;box-shadow:0 10px 24px rgba(20,23,28,0.14);}',
      '.tma-quick-access{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-bottom:16px;}',
      '.tma-qa-tile{background:#FFFFFF;border:1px solid rgba(20,23,28,0.07);border-radius:12px;padding:11px 6px;text-align:center;text-decoration:none;color:#14171C;font-size:11.5px;font-weight:600;cursor:pointer;box-shadow:0 2px 8px rgba(20,23,28,0.03);}',
      '.tma-bottom-nav{position:fixed;left:50%;transform:translateX(-50%);bottom:0;width:100%;max-width:520px;z-index:120;pointer-events:auto;touch-action:manipulation;background:rgba(255,255,255,0.95);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);border-top:1px solid rgba(20,23,28,0.08);display:grid;grid-template-columns:repeat(5,1fr);padding:7px 4px calc(9px + env(safe-area-inset-bottom));box-shadow:0 -4px 20px rgba(20,23,28,0.05);}',
      '.tma-nav-btn{border:none;background:none;display:flex;flex-direction:column;align-items:center;gap:3px;font-size:10.5px;font-weight:600;color:#7C8089;cursor:pointer;padding:4px 0;font-family:inherit;touch-action:manipulation;}',
      '.tma-nav-btn.is-active{color:#9E6B30;}',
      '.tma-nav-btn svg{width:20px;height:20px;stroke-width:1.75;}',
      '.tma-embed-bar{position:fixed;bottom:calc(16px + env(safe-area-inset-bottom));left:14px;z-index:2147483001;}',
      'body.tma-app-active #tmHelpRoot{display:none !important;}',
      '.tma-embed-back{display:inline-flex;align-items:center;gap:6px;background:#14171C;color:#F7F5F0;border:none;border-radius:999px;padding:9px 15px;font-size:12px;font-weight:600;cursor:pointer;box-shadow:0 8px 22px rgba(20,23,28,0.28);}',
      '.tma-pane[data-tma-pane="ai-planner"].is-active{position:fixed;inset:0;z-index:2147483000;padding:0;margin:0;width:100vw;height:100dvh;background:#FFFFFF;}',
      '.tma-pane[data-tma-pane="inapp-view"].is-active{position:fixed;inset:0;z-index:2147483000;padding:0;margin:0;width:100vw;height:100dvh;background:#FFFFFF;display:flex;flex-direction:column;}',
      '.tma-inapp-topbar{display:flex;align-items:center;gap:10px;padding:10px 14px;background:#0D1B2A;color:#FFFFFF;flex-shrink:0;box-shadow:0 2px 10px rgba(13,27,42,0.18);}',
      '.tma-inapp-back{border:none;background:rgba(255,255,255,0.14);color:#FFFFFF;width:34px;height:34px;border-radius:999px;font-size:17px;font-weight:700;cursor:pointer;display:grid;place-items:center;}',
      '.tma-inapp-title{font-size:14.5px;font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:1;}',
      '.tma-embed-frame{width:100%;height:100%;border:none;border-radius:0;background:#FFFFFF;display:block;flex:1;}',
      'body.tm-pwa-app-active{overscroll-behavior-y:contain;}',
      '.tma-nav-btn,.tma-quick-item,.tma-service-card,.tma-place-card,.tma-dest-card,.tma-fav-btn,.tma-pill-cta,.tma-back-pill{-webkit-touch-callout:none;user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent;}',
      '@keyframes tmaPaneIn{from{opacity:0;transform:translateY(8px);}to{opacity:1;transform:translateY(0);}}',
      '.tma-pane.is-active{animation:tmaPaneIn 0.18s cubic-bezier(.22,1,.36,1);}',
      '@keyframes tmaShimmer{0%{background-position:-200% 0;}100%{background-position:200% 0;}}',
      '.tma-skeleton{background:linear-gradient(90deg,#F1F5F9 25%,#E2E8F0 50%,#F1F5F9 75%);background-size:200% 100%;animation:tmaShimmer 1.3s infinite linear;border-radius:14px;}',
      '.tma-pull-pill{position:fixed;top:64px;left:50%;transform:translate(-50%,-16px);z-index:200;background:#0D1B2A;color:#FFFFFF;padding:6px 14px;border-radius:999px;font-size:11.5px;font-weight:700;box-shadow:0 8px 20px rgba(13,27,42,0.24);opacity:0;pointer-events:none;transition:opacity 0.18s,transform 0.18s;}',
      '.tma-pull-pill.is-visible{opacity:1;transform:translate(-50%,0);}',
      '.tma-sheet-backdrop{position:fixed;inset:0;z-index:2147483500;background:rgba(13,27,42,0.52);backdrop-filter:blur(4px);display:none;align-items:flex-end;justify-content:center;}',
      '.tma-sheet-backdrop.is-open{display:flex;}',
      '.tma-sheet-card{width:100%;max-width:520px;background:#FFFFFF;border-radius:22px 22px 0 0;padding:18px 18px calc(22px + env(safe-area-inset-bottom));box-shadow:0 -12px 32px rgba(13,27,42,0.22);}',
      '.tma-subpage-bar{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:14px;}',
      '.tma-back-pill{display:inline-flex;align-items:center;gap:6px;background:#FFFFFF;color:#14171C;border:1px solid rgba(20,23,28,0.12);border-radius:999px;padding:7px 14px;font-size:12px;font-weight:600;cursor:pointer;box-shadow:0 2px 8px rgba(20,23,28,0.04);}',
      '.tma-filter-row{display:flex;gap:7px;overflow-x:auto;padding-bottom:6px;margin-bottom:14px;scrollbar-width:none;}',
      '.tma-filter-row::-webkit-scrollbar{display:none;}',
      '.tma-filter-chip{border:1px solid rgba(20,23,28,0.12);background:#FFFFFF;color:#484E57;border-radius:999px;padding:6px 13px;font-size:11.5px;font-weight:600;white-space:nowrap;cursor:pointer;}',
      '.tma-filter-chip.is-active{background:#14171C;color:#F7F5F0;border-color:#14171C;}',
      '.tma-place-card{background:#FFFFFF;border-radius:14px;overflow:hidden;border:1px solid rgba(20,23,28,0.07);box-shadow:0 4px 16px rgba(20,23,28,0.05);margin-bottom:12px;cursor:pointer;}',
      '.tma-place-img{width:100%;height:136px;object-fit:cover;display:block;}',
      '.tma-place-body{padding:13px 14px 14px;}',
      '.tma-place-meta{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px;}',
      '.tma-place-tag{font-size:10.5px;font-weight:700;color:#9E6B30;text-transform:uppercase;letter-spacing:0.04em;}',
      '.tma-place-dur{font-size:11px;font-weight:600;color:#6E727B;}',
      '.tma-place-title{font-family:"Cormorant Garamond",Georgia,serif;font-size:20px;font-weight:700;color:#14171C;line-height:1.15;margin-bottom:4px;}',
      '.tma-place-desc{font-size:12px;color:#5A5F68;line-height:1.45;margin-bottom:10px;}',
      '.tma-place-foot{display:flex;align-items:center;justify-content:space-between;gap:10px;padding-top:10px;border-top:1px solid rgba(20,23,28,0.06);}',
      '.tma-place-price{font-size:15px;font-weight:700;color:#14171C;}',
      '.tma-place-price span{display:block;font-size:10px;font-weight:500;color:#6E727B;}',
      '.tma-vac-nav{background:linear-gradient(135deg,#0B2239 0%,#153452 100%);color:#FFFFFF;border-radius:16px;padding:16px;margin-bottom:14px;box-shadow:0 8px 22px rgba(11,34,57,0.18);}',
      '.tma-vac-search{display:flex;align-items:center;gap:8px;background:#FFFFFF;border:1px solid rgba(20,23,28,0.12);border-radius:12px;padding:10px 12px;margin-bottom:12px;}',
      '.tma-vac-search input{border:none;outline:none;width:100%;font-size:13.5px;font-family:inherit;color:#14171C;background:transparent;}',
      '.tma-vac-badge-off{position:absolute;top:10px;right:10px;background:#F59E0B;color:#FFFFFF;font-size:10.5px;font-weight:800;padding:4px 9px;border-radius:999px;box-shadow:0 2px 8px rgba(0,0,0,0.22);}',
      '.tma-vac-hero-wrap{position:relative;border-radius:16px;overflow:hidden;margin-bottom:14px;background:#0B2239;}',
      '.tma-vac-hero-img{width:100%;height:210px;object-fit:cover;display:block;}',
      '.tma-vac-inc-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:14px 0;}',
      '.tma-vac-inc-item{background:#FFFFFF;border:1px solid #E2DDD3;border-radius:12px;padding:10px 6px;text-align:center;font-size:11px;font-weight:700;color:#14171C;}',
      '.tma-vac-stepper{display:inline-flex;align-items:center;gap:12px;border:1px solid #C9C2B4;border-radius:999px;padding:5px 12px;background:#FFFFFF;}',
      '.tma-vac-step-btn{width:28px;height:28px;border-radius:50%;border:1px solid #D5CFC3;background:#FAF8F3;font-size:16px;font-weight:700;cursor:pointer;display:grid;place-items:center;color:#14171C;}',
      '.tma-vac-orange-btn{width:100%;background:linear-gradient(135deg,#F59E0B 0%,#EA580C 100%);color:#FFFFFF;border:none;border-radius:999px;padding:14px;font-size:15px;font-weight:800;cursor:pointer;box-shadow:0 6px 18px rgba(234,88,12,0.28);}',
      '.tma-vac-navy-btn{width:100%;background:#0B2239;color:#FFFFFF;border:none;border-radius:999px;padding:14px;font-size:15px;font-weight:800;cursor:pointer;}',
      '.tma-vac-conf-check{width:64px;height:64px;border-radius:50%;background:#10B981;color:#FFFFFF;display:grid;place-items:center;margin:8px auto 14px;font-size:32px;box-shadow:0 8px 22px rgba(16,185,129,0.28);}',
      '.tma-vac-ref-box{background:#F0F6FC;border:1.5px dashed #0B2239;border-radius:14px;padding:14px;margin:14px 0;text-align:center;}',
      'body.tm-captain-mode #tmaBottomNav,body.tm-captain-mode #tmaBellBtn{display:none !important;}',
      'body.tm-captain-mode #tmPwaAppShell{padding-bottom:28px !important;}',
      '.tma-cap-hero{border-radius:16px;background:linear-gradient(135deg,#0B2239 0%,#14395B 100%);color:#FFFFFF;padding:16px;margin-bottom:14px;box-shadow:0 10px 24px rgba(11,34,57,0.22);}',
      '.tma-cap-status-btn{border:none;border-radius:999px;padding:7px 14px;font-size:12px;font-weight:800;cursor:pointer;display:inline-flex;align-items:center;gap:6px;}',
      '.tma-cap-status-btn.is-online{background:#10B981;color:#FFFFFF;}',
      '.tma-cap-status-btn.is-offline{background:#475569;color:#F8FAFC;}',
      '.tma-cap-card{background:#FFFFFF;border:1px solid #E2DDD3;border-radius:14px;padding:14px;margin-bottom:12px;box-shadow:0 4px 14px rgba(20,23,28,0.06);}',
      '.tma-cap-btn-row{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:12px;}',
      '.tma-cap-accept{border:none;border-radius:10px;padding:11px 12px;font-size:13px;font-weight:800;cursor:pointer;background:#1B5E44;color:#FFFFFF;}',
      '.tma-cap-reject{border:1px solid #E5B7B7;border-radius:10px;padding:11px 12px;font-size:13px;font-weight:700;cursor:pointer;background:#FDF1F1;color:#9B2C2C;}',
      '.tma-cap-step-btn{width:100%;border:none;border-radius:10px;padding:12px;font-size:13.5px;font-weight:800;cursor:pointer;background:#0B2239;color:#FFFFFF;margin-top:10px;}',
      'body.tm-dark-mode,html.tm-dark-mode body{background:#061124 !important;color:#F8FAFC !important;}',
      'body.tm-dark-mode #tmPwaAppShell{background:linear-gradient(180deg,rgba(6,17,36,0.92),rgba(10,25,52,0.94)),url(\'/images/app-bg.jpg\') center/cover no-repeat fixed !important;color:#F8FAFC !important;}',
      'body.tm-dark-mode .tma-header{background:rgba(8,19,40,0.94) !important;border-bottom-color:rgba(255,255,255,0.12) !important;}',
      'body.tm-dark-mode .tma-brand-title,body.tm-dark-mode .tma-sec-title,body.tm-dark-mode .tma-service-title{color:#F8FAFC !important;}',
      'body.tm-dark-mode .tma-brand-sub,body.tm-dark-mode .tma-sec-sub,body.tm-dark-mode .tma-service-desc,body.tm-dark-mode .tma-quick-label{color:#CBD5E1 !important;}',
      'body.tm-dark-mode .tma-quick-icon,body.tm-dark-mode .tma-service-card,body.tm-dark-mode .tma-icon-btn,body.tm-dark-mode .tma-avatar-btn,body.tm-dark-mode .tma-vac-inc-item,body.tm-dark-mode .tma-cap-card{background:#0F1D36 !important;color:#F8FAFC !important;border-color:rgba(255,255,255,0.12) !important;}',
      'body.tm-dark-mode #tmaBottomNav,body.tm-dark-mode .tma-nav{background:rgba(8,19,40,0.96) !important;border-top-color:rgba(255,255,255,0.12) !important;}',
      'body.tm-dark-mode .tma-nav-btn{color:#94A3B8 !important;}',
      'body.tm-dark-mode .tma-nav-btn.is-active{color:#FF7900 !important;}',
      'body.tm-dark-mode details{background:#0F1D36 !important;color:#E2E8F0 !important;border-color:rgba(255,255,255,0.12) !important;}',
      'body.tm-dark-mode input,body.tm-dark-mode select,body.tm-dark-mode textarea{background:#0B172E !important;color:#F8FAFC !important;border-color:rgba(255,255,255,0.18) !important;}',
      '.tma-legal-footer{margin-top:20px;padding:16px 14px;border-radius:16px;background:rgba(255,255,255,0.72);backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px);border:1px solid rgba(11,34,57,0.1);box-shadow:0 6px 20px rgba(13,27,42,0.06);}',
      '.tma-legal-links{display:flex;flex-wrap:wrap;justify-content:center;gap:10px 14px;margin-bottom:10px;}',
      '.tma-legal-links a{font-size:12px;font-weight:700;color:#0B2239;text-decoration:none;padding:4px 8px;border-radius:999px;background:rgba(11,34,57,0.06);}',
      '.tma-cancel-box{background:rgba(255,247,237,0.88);border:1px solid rgba(251,146,60,0.35);border-radius:12px;padding:11px 12px;font-size:11.5px;line-height:1.5;color:#334155;}',
      '.tma-cancel-box strong{color:#0B2239;}',
      'body.tm-dark-mode .tma-legal-footer{background:rgba(15,29,54,0.82) !important;border-color:rgba(255,255,255,0.14) !important;color:#E2E8F0 !important;}',
      'body.tm-dark-mode .tma-legal-links a{background:rgba(255,255,255,0.1) !important;color:#F8FAFC !important;}',
      'body.tm-dark-mode .tma-cancel-box{background:rgba(30,41,59,0.88) !important;border-color:rgba(251,146,60,0.4) !important;color:#E2E8F0 !important;}',
      'body.tm-dark-mode .tma-cancel-box strong{color:#FDBA74 !important;}',
      '.tma-dev-credit{text-align:center;font-size:11px;font-weight:600;color:#475569;margin-top:4px;letter-spacing:0.2px;}',
      'body.tm-dark-mode .tma-dev-credit{color:#94A3B8 !important;}',
      // ── iPhone Liquid Glass 3D Theme Layer ──────────────────────────────
      'body.tm-pwa-app-active{background:#E8EFF9 !important;}',
      '#tmPwaAppShell{background:transparent !important;position:relative;overflow-x:clip;}',
      '#tmPwaAppShell::before{content:"";position:fixed;inset:-10%;z-index:-1;pointer-events:none;background:radial-gradient(ellipse 52% 42% at 14% 12%,rgba(96,165,250,0.34) 0%,transparent 68%),radial-gradient(ellipse 46% 38% at 88% 18%,rgba(196,181,253,0.32) 0%,transparent 66%),radial-gradient(ellipse 48% 42% at 80% 82%,rgba(110,231,183,0.26) 0%,transparent 66%),radial-gradient(ellipse 52% 42% at 18% 86%,rgba(253,212,168,0.34) 0%,transparent 66%),linear-gradient(160deg,#ECF3FF 0%,#F5F0FC 52%,#EAF7F3 100%);animation:tmaGlassDrift 22s ease-in-out infinite alternate;will-change:transform;}',
      '@keyframes tmaGlassDrift{0%{transform:translate3d(0,0,0) scale(1);}100%{transform:translate3d(-1.6%,1.5%,0) scale(1.04);}}',
      '.tma-header{position:sticky;top:0;z-index:50;background:linear-gradient(180deg,rgba(255,255,255,0.72),rgba(246,249,255,0.48)) !important;backdrop-filter:blur(28px) saturate(195%) !important;-webkit-backdrop-filter:blur(28px) saturate(195%) !important;border-bottom:1px solid rgba(255,255,255,0.86) !important;box-shadow:0 10px 28px rgba(15,23,42,0.06),inset 0 1px 0 rgba(255,255,255,0.96) !important;}',
      '.tma-pane{padding:16px 15px 30px !important;}',
      '.tma-icon-btn{background:linear-gradient(150deg,rgba(255,255,255,0.82),rgba(241,245,255,0.52)) !important;backdrop-filter:blur(16px) saturate(180%);-webkit-backdrop-filter:blur(16px) saturate(180%);border:1px solid rgba(255,255,255,0.92) !important;box-shadow:0 6px 16px rgba(15,23,42,0.08),inset 0 1px 0 rgba(255,255,255,0.98) !important;transition:transform 0.18s cubic-bezier(0.22,1,0.36,1),box-shadow 0.18s ease !important;}',
      '.tma-icon-btn:active{transform:scale(0.92);}',
      '.tma-avatar-btn{background:linear-gradient(145deg,rgba(20,23,28,0.90),rgba(38,44,58,0.82)) !important;backdrop-filter:blur(18px) saturate(180%);-webkit-backdrop-filter:blur(18px) saturate(180%);border:1px solid rgba(255,255,255,0.28) !important;box-shadow:0 8px 20px rgba(15,23,42,0.20),inset 0 1px 0 rgba(255,255,255,0.26) !important;}',
      '.tma-hero{border-radius:26px !important;border:1px solid rgba(255,255,255,0.72) !important;box-shadow:0 22px 44px -10px rgba(15,23,42,0.22),0 6px 16px rgba(37,99,235,0.10),inset 0 1.5px 0 rgba(255,255,255,0.68) !important;}',
      '.tma-hero-arrow{top:34% !important;background:rgba(255,255,255,0.24) !important;backdrop-filter:blur(14px) saturate(180%) !important;-webkit-backdrop-filter:blur(14px) saturate(180%) !important;border:1px solid rgba(255,255,255,0.45) !important;box-shadow:0 4px 14px rgba(0,0,0,0.18),inset 0 1px 0 rgba(255,255,255,0.45) !important;}',
      '.tma-quick-icon{border-radius:18px !important;background:linear-gradient(155deg,rgba(255,255,255,0.84),rgba(241,246,255,0.52)) !important;backdrop-filter:blur(22px) saturate(190%) !important;-webkit-backdrop-filter:blur(22px) saturate(190%) !important;border:1px solid rgba(255,255,255,0.92) !important;box-shadow:0 12px 24px -6px rgba(15,23,42,0.12),0 5px 0 rgba(255,255,255,0.45),inset 0 1.5px 0 rgba(255,255,255,0.98) !important;}',
      '.tma-quick-icon.is-gold{background:linear-gradient(155deg,rgba(255,244,227,0.86),rgba(248,229,198,0.56)) !important;border-color:rgba(255,255,255,0.90) !important;}',
      '.tma-service-card,.tma-dest-card,.tma-mini-card,.tma-planner-card,.tma-trip-card,.tma-offer-item,.tma-qa-tile,.tma-place-card,.tma-cap-card,.tma-vac-inc-item{background:linear-gradient(145deg,rgba(255,255,255,0.74),rgba(244,248,255,0.48)) !important;backdrop-filter:blur(24px) saturate(185%) !important;-webkit-backdrop-filter:blur(24px) saturate(185%) !important;border:1px solid rgba(255,255,255,0.88) !important;border-radius:22px !important;box-shadow:0 16px 34px -8px rgba(15,23,42,0.11),0 4px 12px rgba(37,99,235,0.05),inset 0 1.5px 0 rgba(255,255,255,0.96),inset 0 -1px 0 rgba(148,163,184,0.14) !important;position:relative;overflow:hidden;}',
      '.tma-service-card::after,.tma-dest-card::after,.tma-place-card::after,.tma-offer-item::after,.tma-trip-card::after,.tma-qa-tile::after,.tma-planner-card::after{content:"";position:absolute;inset:0;border-radius:inherit;pointer-events:none;z-index:2;opacity:var(--glare-op,0.22);background:radial-gradient(circle 200px at var(--mx,50%) var(--my,18%),rgba(255,255,255,0.58) 0%,rgba(255,255,255,0.12) 40%,transparent 72%);transition:opacity 0.24s ease;}',
      '.tma-service-body,.tma-place-body,.tma-dest-card-body{position:relative;z-index:3;}',
      '.tma-sub-hotel-box{background:rgba(255,255,255,0.62) !important;backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);border:1px solid rgba(255,255,255,0.85) !important;border-radius:14px !important;box-shadow:inset 0 1px 0 rgba(255,255,255,0.92);}',
      '.tma-vac-nav{margin-top:2px !important;transform:none !important;}',
      '.tma-vac-nav,.tma-cap-hero,.tma-member-card{background:linear-gradient(145deg,rgba(11,34,57,0.86),rgba(22,56,96,0.74)) !important;backdrop-filter:blur(26px) saturate(185%) !important;-webkit-backdrop-filter:blur(26px) saturate(185%) !important;border:1px solid rgba(255,255,255,0.28) !important;border-radius:22px !important;box-shadow:0 18px 36px -8px rgba(11,34,57,0.32),inset 0 1.5px 0 rgba(255,255,255,0.36) !important;}',
      '.tma-vac-search{background:linear-gradient(145deg,rgba(255,255,255,0.78),rgba(244,248,255,0.54)) !important;backdrop-filter:blur(20px) saturate(180%) !important;-webkit-backdrop-filter:blur(20px) saturate(180%) !important;border:1px solid rgba(255,255,255,0.92) !important;border-radius:999px !important;padding:11px 15px !important;box-shadow:0 8px 20px rgba(15,23,42,0.06),inset 0 1.5px 0 rgba(255,255,255,0.95) !important;}',
      '.tma-filter-chip,.tma-back-pill{background:linear-gradient(155deg,rgba(255,255,255,0.78),rgba(241,245,255,0.48)) !important;backdrop-filter:blur(16px) saturate(180%) !important;-webkit-backdrop-filter:blur(16px) saturate(180%) !important;border:1px solid rgba(255,255,255,0.90) !important;color:#0F172A !important;box-shadow:0 5px 14px rgba(15,23,42,0.06),inset 0 1px 0 rgba(255,255,255,0.96) !important;transition:transform 0.18s cubic-bezier(0.22,1,0.36,1),background 0.18s ease !important;}',
      '.tma-filter-chip.is-active{background:linear-gradient(150deg,rgba(15,23,42,0.92),rgba(30,41,59,0.86)) !important;color:#FFFFFF !important;border-color:rgba(255,255,255,0.30) !important;box-shadow:0 8px 18px rgba(15,23,42,0.22),inset 0 1px 0 rgba(255,255,255,0.26) !important;}',
      '.tma-pill-cta{background:linear-gradient(155deg,rgba(255,255,255,0.86),rgba(244,248,255,0.58)) !important;backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);border:1px solid rgba(255,255,255,0.9) !important;box-shadow:0 6px 14px rgba(15,23,42,0.08),inset 0 1px 0 rgba(255,255,255,0.95) !important;}',
      '.tma-pill-cta.is-amber,.tma-vac-orange-btn{background:linear-gradient(150deg,#B57C3A 0%,#8E5B23 100%) !important;color:#FFFFFF !important;border:1px solid rgba(255,255,255,0.40) !important;box-shadow:0 8px 20px rgba(142,91,35,0.30),inset 0 1.5px 0 rgba(255,255,255,0.42) !important;}',
      '.tma-pill-cta.is-blue,.tma-vac-navy-btn{background:linear-gradient(150deg,#1B3458 0%,#0B2239 100%) !important;color:#FFFFFF !important;border:1px solid rgba(255,255,255,0.30) !important;box-shadow:0 8px 20px rgba(11,34,57,0.26),inset 0 1.5px 0 rgba(255,255,255,0.30) !important;}',
      '.tma-vac-badge-off{backdrop-filter:blur(12px) saturate(180%);-webkit-backdrop-filter:blur(12px) saturate(180%);border:1px solid rgba(255,255,255,0.42);box-shadow:0 6px 16px rgba(0,0,0,0.22),inset 0 1px 0 rgba(255,255,255,0.45) !important;}',
      '.tma-vac-hero-wrap{border-radius:24px !important;border:1px solid rgba(255,255,255,0.75);box-shadow:0 18px 36px -8px rgba(11,34,57,0.24);}',
      '.tma-vac-stepper{background:rgba(255,255,255,0.72) !important;backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);border:1px solid rgba(255,255,255,0.92) !important;box-shadow:0 6px 16px rgba(15,23,42,0.08),inset 0 1px 0 #fff;}',
      // Floating iOS 26 Liquid Glass Bottom Tab Dock
      '.tma-bottom-nav{bottom:calc(10px + env(safe-area-inset-bottom)) !important;width:calc(100% - 20px) !important;max-width:492px !important;border-radius:30px !important;background:linear-gradient(155deg,rgba(255,255,255,0.74),rgba(244,248,255,0.50)) !important;backdrop-filter:blur(32px) saturate(210%) !important;-webkit-backdrop-filter:blur(32px) saturate(210%) !important;border:1px solid rgba(255,255,255,0.90) !important;padding:7px 6px 7px !important;box-shadow:0 18px 40px rgba(15,23,42,0.16),0 4px 12px rgba(37,99,235,0.06),inset 0 1.5px 0 rgba(255,255,255,0.98) !important;}',
      '.tma-nav-btn{border-radius:22px !important;padding:6px 2px !important;transition:background 0.2s ease,color 0.18s ease,transform 0.18s cubic-bezier(0.22,1,0.36,1) !important;}',
      '.tma-nav-btn.is-active{background:linear-gradient(150deg,rgba(255,255,255,0.88),rgba(245,234,218,0.68)) !important;color:#8E5B23 !important;box-shadow:0 6px 14px rgba(15,23,42,0.08),inset 0 1px 0 rgba(255,255,255,0.98) !important;transform:translateY(-1px);}',
      '.tma-reset-card{border-radius:26px !important;background:linear-gradient(150deg,rgba(255,255,255,0.88),rgba(243,247,255,0.72)) !important;backdrop-filter:blur(30px) saturate(195%);-webkit-backdrop-filter:blur(30px) saturate(195%);border:1px solid rgba(255,255,255,0.92) !important;box-shadow:0 28px 64px rgba(15,23,42,0.28),inset 0 1.5px 0 #fff;}',
      // Dark Mode Liquid Glass overrides
      'body.tm-dark-mode #tmPwaAppShell::before{background:radial-gradient(ellipse 52% 42% at 14% 12%,rgba(37,99,235,0.28) 0%,transparent 68%),radial-gradient(ellipse 46% 38% at 88% 18%,rgba(124,58,237,0.22) 0%,transparent 66%),radial-gradient(ellipse 48% 42% at 80% 82%,rgba(16,185,129,0.16) 0%,transparent 66%),linear-gradient(160deg,#050D1D 0%,#0B1830 55%,#071326 100%) !important;}',
      'body.tm-dark-mode #tmPwaAppShell{background:transparent !important;}',
      'body.tm-dark-mode .tma-header{background:linear-gradient(180deg,rgba(10,20,40,0.72),rgba(8,16,34,0.52)) !important;border-bottom-color:rgba(255,255,255,0.14) !important;box-shadow:0 10px 28px rgba(0,0,0,0.34),inset 0 1px 0 rgba(255,255,255,0.12) !important;}',
      'body.tm-dark-mode .tma-quick-icon,body.tm-dark-mode .tma-service-card,body.tm-dark-mode .tma-dest-card,body.tm-dark-mode .tma-place-card,body.tm-dark-mode .tma-offer-item,body.tm-dark-mode .tma-trip-card,body.tm-dark-mode .tma-qa-tile,body.tm-dark-mode .tma-planner-card,body.tm-dark-mode .tma-icon-btn,body.tm-dark-mode .tma-vac-search,body.tm-dark-mode .tma-filter-chip,body.tm-dark-mode .tma-back-pill,body.tm-dark-mode .tma-vac-inc-item,body.tm-dark-mode .tma-cap-card{background:linear-gradient(145deg,rgba(19,35,64,0.72),rgba(11,22,44,0.52)) !important;border-color:rgba(255,255,255,0.16) !important;color:#F8FAFC !important;box-shadow:0 16px 32px -8px rgba(0,0,0,0.42),inset 0 1px 0 rgba(255,255,255,0.16) !important;}',
      'body.tm-dark-mode .tma-place-title,body.tm-dark-mode .tma-place-price,body.tm-dark-mode .tma-dest-name,body.tm-dark-mode .tma-qa-tile,body.tm-dark-mode .tma-offer-title{color:#F8FAFC !important;}',
      'body.tm-dark-mode .tma-place-desc,body.tm-dark-mode .tma-place-dur,body.tm-dark-mode .tma-place-price span,body.tm-dark-mode .tma-offer-caption,body.tm-dark-mode .tma-offer-unit,body.tm-dark-mode .tma-offer-strike{color:#CBD5E1 !important;}',
      'body.tm-dark-mode .tma-offer-price{color:#34D399 !important;}',
      'body.tm-dark-mode .tma-offer-item .tma-service-link{color:#FBBF24 !important;}',
      'body.tm-dark-mode .tma-offer-empty{background:rgba(15,29,54,0.82) !important;color:#CBD5E1 !important;}',
      'body.tm-dark-mode #tmaBottomNav{background:linear-gradient(155deg,rgba(14,26,50,0.78),rgba(9,18,36,0.58)) !important;border-color:rgba(255,255,255,0.18) !important;box-shadow:0 18px 40px rgba(0,0,0,0.48),inset 0 1px 0 rgba(255,255,255,0.18) !important;}',
      'body.tm-dark-mode .tma-nav-btn.is-active{background:rgba(255,121,0,0.18) !important;color:#FF9A3C !important;box-shadow:inset 0 1px 0 rgba(255,255,255,0.16) !important;}',
      'body.tm-dark-mode .tma-service-card::after,body.tm-dark-mode .tma-dest-card::after,body.tm-dark-mode .tma-place-card::after,body.tm-dark-mode .tma-offer-item::after,body.tm-dark-mode .tma-trip-card::after,body.tm-dark-mode .tma-qa-tile::after,body.tm-dark-mode .tma-planner-card::after{background:radial-gradient(circle 200px at var(--mx,50%) var(--my,18%),rgba(255,255,255,0.18) 0%,transparent 70%) !important;}',
      // Pure Native APK Touch, Overscroll & Tap-Press Polish
      '.tma-fav-btn{position:absolute;top:10px;left:10px;z-index:5;width:32px;height:32px;border-radius:999px;border:1px solid rgba(255,255,255,0.85);background:rgba(255,255,255,0.9);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);color:#475569;font-size:16px;line-height:1;display:grid;place-items:center;cursor:pointer;box-shadow:0 3px 10px rgba(15,23,42,0.2);padding:0;}',
      '.tma-fav-btn.is-fav{background:#FFF1F2;color:#E11D48;border-color:#FECDD3;}',
      '.tma-wish-card{background:#FFFFFF;border:1px solid #E2E8F0;border-radius:14px;padding:12px;margin-bottom:10px;display:flex;align-items:center;gap:12px;box-shadow:0 4px 12px rgba(13,27,42,0.04);}',
      'body.tm-dark-mode .tma-wish-card{background:rgba(15,29,54,0.86) !important;border-color:rgba(255,255,255,0.16) !important;color:#F8FAFC !important;}',
      'body.tm-dark-mode .tma-wish-card strong{color:#F8FAFC !important;}',
      'body.tm-dark-mode .tma-wish-card .tma-wish-sub{color:#CBD5E1 !important;}',
      '.tma-toast{position:fixed;left:50%;bottom:88px;transform:translateX(-50%);z-index:2147482000;background:#0B2239;color:#FFFFFF;padding:9px 16px;border-radius:999px;font-size:12.5px;font-weight:700;box-shadow:0 10px 26px rgba(11,34,57,0.35);pointer-events:none;}',
      'html,body.tm-pwa-app-active{overscroll-behavior-y:contain;-webkit-tap-highlight-color:transparent;touch-action:manipulation;}',
      'body.tm-pwa-app-active button,body.tm-pwa-app-active a,body.tm-pwa-app-active .tma-header,body.tm-pwa-app-active .tma-bottom-nav,body.tm-pwa-app-active .tma-service-card,body.tm-pwa-app-active .tma-dest-card,body.tm-pwa-app-active .tma-place-card,body.tm-pwa-app-active .tma-offer-item,body.tm-pwa-app-active .tma-trip-card,body.tm-pwa-app-active .tma-mini-card,body.tm-pwa-app-active .tma-inspire-big,body.tm-pwa-app-active .tma-quick-item{-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;}',
      'body.tm-pwa-app-active .tma-nav-btn:active,body.tm-pwa-app-active .tma-quick-item:active,body.tm-pwa-app-active .tma-pill-cta:active,body.tm-pwa-app-active .tma-service-card:active,body.tm-pwa-app-active .tma-dest-card:active,body.tm-pwa-app-active .tma-place-card:active,body.tm-pwa-app-active .tma-mini-card:active{transform:scale(0.97) !important;transition:transform 0.08s ease !important;}',
      '@media (prefers-reduced-motion:reduce){#tmPwaAppShell::before{animation:none !important;}}'
    ].join('\n');
    (document.head || document.documentElement).appendChild(style);
  }

  function buildAppShell() {
    if (!document.body || document.getElementById('tmPwaAppShell')) return;
    injectAppStyles();
    document.body.classList.add('tm-pwa-app-active');
    document.documentElement.classList.remove('tm-pwa-booting');

    var today = new Date().toISOString().split('T')[0];
    var shell = document.createElement('div');
    shell.id = 'tmPwaAppShell';
    shell.innerHTML = [
      '<header class="tma-header">',
      '  <a class="tma-brand" id="tmaBrandLink" href="/?pwa-app=1" aria-label="TripMozy Home">',
      '    <div class="tma-brand-title">Trip<span>Mozy</span></div>',
      '    <div class="tma-brand-sub">Memories Begin With a Booking</div>',
      '  </a>',
      '  <div class="tma-header-actions">',
      '    <button type="button" class="tma-icon-btn" id="tmaThemeToggleBtn" aria-label="Switch Dark or Bright Mode" title="Switch Dark / Bright Mode" style="font-size:15px;">&#9790;</button>',
      '    <button type="button" class="tma-icon-btn" id="tmaHeaderWishlistBtn" data-tma-tab="wishlist" aria-label="My Wishlist" title="My Wishlist" style="font-size:15px;">&#9825;<span id="tmaHeaderWishDot" style="display:none;position:absolute;top:7px;right:7px;width:6px;height:6px;border-radius:50%;background:#E11D48;border:1.5px solid #fff;"></span></button>',
      '    <button type="button" class="tma-icon-btn" id="tmaBellBtn" aria-label="Offers & Notifications">',
      '      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>',
      '      <span class="tma-bell-dot"></span>',
      '    </button>',
      '    <button type="button" class="tma-avatar-btn" id="tmaUserPill">',
      '      <span class="tma-avatar-circle" id="tmaUserInitial">T</span>',
      '      <span id="tmaUserLabel">Sign In</span>',
      '    </button>',
      '  </div>',
      '</header>',
      '<div class="tma-pull-pill" id="tmaPullIndicator">&#8635; Refreshing TripMozy...</div>',
      '<div class="tma-pull-pill" id="tmaNetPill" style="top:64px;background:#B45309;">Offline &mdash; showing cached data</div>',

      // TAB 1: HOME
      '<main class="tma-pane is-active" data-tma-pane="home">',
      '  <div style="position:relative;margin-bottom:12px;">',
      '    <div style="display:flex;align-items:center;gap:8px;background:#FFFFFF;border:1px solid rgba(13,27,42,0.12);border-radius:14px;padding:10px 13px;box-shadow:0 4px 14px rgba(13,27,42,0.05);">',
      '      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#64748B" stroke-width="2.2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>',
      '      <input type="search" id="tmaHomeSearchInput" placeholder="Search Goa, Kashmir, Treks, Cabs..." autocomplete="off" style="border:none;outline:none;background:transparent;font-size:13.5px;font-weight:600;color:#0D1B2A;width:100%;font-family:inherit;">',
      '    </div>',
      '    <div id="tmaHomeSearchResults" style="display:none;position:absolute;left:0;right:0;top:48px;z-index:80;background:#FFFFFF;border:1px solid #E2E8F0;border-radius:14px;box-shadow:0 14px 32px rgba(13,27,42,0.16);max-height:290px;overflow-y:auto;padding:6px;"></div>',
      '  </div>',
      '  <div id="tmaHomeActiveTrip" style="display:none;margin-bottom:14px;"></div>',
      '  <section class="tma-hero" id="tmaHeroSlider" aria-label="Featured Offers Slider">',
      '    <div class="tma-hero-track" id="tmaHeroTrack">',
      '      <a class="tma-hero-slide" href="/smart-hotel-booking">',
      '        <img class="tma-hero-bg" src="/images/hero-himalaya.jpg" alt="Festive Special 5% OFF">',
      '        <div class="tma-hero-scrim"></div>',
      '        <div class="tma-hero-content">',
      '          <div><span class="tma-badge-off">5% OFF · FESTIVE SPECIAL</span><h1 class="tma-hero-h1">Explore. Book. Travel.</h1><p class="tma-hero-sub">Smart Hotels &amp; Auto Tour Packages</p></div>',
      '          <span class="tma-pill-cta is-amber">Book Now &rarr;</span>',
      '        </div>',
      '      </a>',
      '      <a class="tma-hero-slide" href="/smart-tour-booking?destination=Ajodhya%20Hills">',
      '        <img class="tma-hero-bg" src="/images/circuit-rajasthan.jpg" alt="Ajodhya Hills Offer">',
      '        <div class="tma-hero-scrim"></div>',
      '        <div class="tma-hero-content">',
      '          <div><span class="tma-badge-off">SAVE 5% · &#8377;4,499</span><div class="tma-hero-h1">Ajodhya Hills</div><p class="tma-hero-sub">Weekend Heritage &amp; Nature Retreat</p></div>',
      '          <span class="tma-pill-cta is-amber">Grab Offer &rarr;</span>',
      '        </div>',
      '      </a>',
      '      <a class="tma-hero-slide" href="/smart-tour-booking?destination=Andaman">',
      '        <img class="tma-hero-bg" src="/images/circuit-goa.jpg" alt="Andaman Tour Offer">',
      '        <div class="tma-hero-scrim"></div>',
      '        <div class="tma-hero-content">',
      '          <div><span class="tma-badge-off">SAVE 7% · &#8377;18,500</span><div class="tma-hero-h1">Andaman Tour</div><p class="tma-hero-sub">Beaches &amp; Island Escapes</p></div>',
      '          <span class="tma-pill-cta is-amber">Grab Offer &rarr;</span>',
      '        </div>',
      '      </a>',
      '      <a class="tma-hero-slide" href="/smart-tour-booking?destination=Kashmir">',
      '        <img class="tma-hero-bg" src="/images/circuit-kashmir.jpg" alt="Kashmir and Gulmarg Offer">',
      '        <div class="tma-hero-scrim"></div>',
      '        <div class="tma-hero-content">',
      '          <div><span class="tma-badge-off">SAVE 10% · &#8377;24,900</span><div class="tma-hero-h1">Kashmir &amp; Gulmarg</div><p class="tma-hero-sub">Valley of Lakes &amp; Alpine Trails</p></div>',
      '          <span class="tma-pill-cta is-amber">Grab Offer &rarr;</span>',
      '        </div>',
      '      </a>',
      '    </div>',
      '    <button type="button" class="tma-hero-arrow is-prev" id="tmaHeroPrev" aria-label="Previous offer">&lsaquo;</button>',
      '    <button type="button" class="tma-hero-arrow is-next" id="tmaHeroNext" aria-label="Next offer">&rsaquo;</button>',
      '    <div class="tma-hero-dots" id="tmaHeroDots">',
      '      <button type="button" class="tma-hero-dot is-active" data-hero-dot="0" aria-label="Offer 1"></button>',
      '      <button type="button" class="tma-hero-dot" data-hero-dot="1" aria-label="Offer 2"></button>',
      '      <button type="button" class="tma-hero-dot" data-hero-dot="2" aria-label="Offer 3"></button>',
      '      <button type="button" class="tma-hero-dot" data-hero-dot="3" aria-label="Offer 4"></button>',
      '    </div>',
      '  </section>',

      '  <section class="tma-quick-row" aria-label="Quick Actions">',
      '    <a class="tma-quick-item" href="/smart-tour-booking?pwa=1" data-qa-anim="fly-up">',
      '      <span class="tma-quick-icon"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5V2.5h6V5"/><rect x="6" y="5" width="12" height="14" rx="2"/><path d="M10 9h4"/><path d="M10 13h4"/><circle cx="8.5" cy="20.5" r="1.5"/><circle cx="15.5" cy="20.5" r="1.5"/></svg></span>',
      '      <span class="tma-quick-label">Auto Tour<br>Booking</span>',
      '    </a>',
      '    <a class="tma-quick-item" href="/cab-service?pwa=1" data-qa-anim="drive-forward">',
      '      <span class="tma-quick-icon"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="11" width="18" height="6" rx="2"/><path d="M5 11l2-5h10l2 5"/><circle cx="7.5" cy="17" r="1.5"/><circle cx="16.5" cy="17" r="1.5"/></svg></span>',
      '      <span class="tma-quick-label">Cab<br>Service</span>',
      '    </a>',
      '    <button type="button" class="tma-quick-item" data-tma-tab="vacation-escape" data-qa-anim="blast">',
      '      <span class="tma-quick-icon"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/></svg></span>',
      '      <span class="tma-quick-label">Vacation<br>Escape</span>',
      '    </button>',
      '    <button type="button" class="tma-quick-item" data-tma-tab="trekkings" data-qa-anim="crack">',
      '      <span class="tma-quick-icon"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m8 3 4 8 5-5 5 15H2L8 3z"/></svg></span>',
      '      <span class="tma-quick-label">Trekkings</span>',
      '    </button>',
      '    <button type="button" class="tma-quick-item" id="tmaAiQuickBtn" data-qa-anim="vibrate">',
      '      <span class="tma-quick-icon"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2v3"/><circle cx="12" cy="2" r="1"/><rect x="6" y="5" width="12" height="8" rx="3"/><circle cx="9.5" cy="9" r="1"/><circle cx="14.5" cy="9" r="1"/><rect x="7" y="14" width="10" height="7" rx="2"/><path d="M7 16l-3-2"/><path d="M17 16l3-3"/><path d="M10 21v1M14 21v1"/></svg></span>',
      '      <span class="tma-quick-label">AI Trip<br>Planner</span>',
      '    </button>',
      '    <button type="button" class="tma-quick-item" data-tma-tab="offers" data-qa-anim="open-box">',
      '      <span class="tma-quick-icon is-gold"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 12 20 22 4 22 4 12"/><line x1="12" y1="22" x2="12" y2="12"/><g class="tma-gift-lid"><rect x="2" y="7" width="20" height="5"/><line x1="12" y1="12" x2="12" y2="7"/><path d="M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z"/><path d="M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z"/></g></svg></span>',
      '      <span class="tma-quick-label">Offers</span>',
      '    </button>',
      '  </section>',

      '  <div class="tma-sec-head">',
      '    <div><div class="tma-sec-title">Book Your Trip With Your Budget</div><div class="tma-sec-sub">Direct bookings with local Indian specialists</div></div>',
      '  </div>',
      '  <section class="tma-services-grid">',
      '    <div class="tma-service-card is-featured" data-tma-href="/smart-tour-booking?pwa=1">',
      '      <img class="tma-service-img" src="/images/hero-jaipur-palace.jpg" alt="Auto Tour Planner & Smart Hotel Booking">',
      '      <div class="tma-service-body">',
      '        <div class="tma-service-title">Auto Tour Planner</div>',
      '        <div class="tma-service-desc">Share your dates and route once — verified local operators compete with tailored quotes.</div>',
      '        <a class="tma-service-link" href="/smart-tour-booking?pwa=1">Plan a tour &rarr;</a>',
      '        <div class="tma-sub-hotel-box" data-tma-stop="1">',
      '          <div>',
      '            <div class="tma-sub-hotel-tag">Under Auto Tour Planner</div>',
      '            <div class="tma-sub-hotel-title">Smart Hotel Booking</div>',
      '            <div class="tma-sub-hotel-sub">Handpicked stays, resorts &amp; homestays</div>',
      '          </div>',
      '          <a class="tma-pill-cta is-blue" href="/smart-hotel-booking?pwa=1">Explore</a>',
      '        </div>',
      '      </div>',
      '    </div>',
      '    <div class="tma-service-card" data-tma-href="/cab-service?pwa=1">',
      '      <img class="tma-service-img" src="/images/service-cab.jpg" alt="Cab Service">',
      '      <div class="tma-service-body">',
      '        <div class="tma-service-title">Cab Service</div>',
      '        <div class="tma-service-desc">Live map pickup, real road distance &amp; two-way cab fare bargaining.</div>',
      '        <a class="tma-service-link" href="/cab-service?pwa=1">Book a cab &rarr;</a>',
      '      </div>',
      '    </div>',
      '    <div class="tma-service-card" data-tma-href="/travel-booking?pwa=1">',
      '      <img class="tma-service-img" src="/images/circuit-rajasthan.jpg" alt="Travel Booking">',
      '      <div class="tma-service-body">',
      '        <div class="tma-service-title">Travel Booking</div>',
      '        <div class="tma-service-desc">Dedicated airport transfers, intercity rides &amp; charter scheduling.</div>',
      '        <a class="tma-service-link" href="/travel-booking?pwa=1">Book travel &rarr;</a>',
      '      </div>',
      '    </div>',
      '    <div class="tma-service-card" data-tma-tab="vacation-escape">',
      '      <img class="tma-service-img" src="/images/circuit-kerala.jpg" alt="Vacation Escape">',
      '      <div class="tma-service-body">',
      '        <div class="tma-service-title">Vacation Escape</div>',
      '        <div class="tma-service-desc">Best vacation places across India.</div>',
      '        <button type="button" class="tma-service-link" style="background:none;border:none;padding:0;cursor:pointer;text-align:left;" data-tma-tab="vacation-escape">Explore places &rarr;</button>',
      '      </div>',
      '    </div>',
      '    <div class="tma-service-card" data-tma-tab="trekkings">',
      '      <img class="tma-service-img" src="/images/hero-himalaya.jpg" alt="Trekkings">',
      '      <div class="tma-service-body">',
      '        <div class="tma-service-title">Trekkings</div>',
      '        <div class="tma-service-desc">Guided Himalayan passes, snow peaks &amp; alpine ridge trails.</div>',
      '        <button type="button" class="tma-service-link" style="background:none;border:none;padding:0;cursor:pointer;text-align:left;" data-tma-tab="trekkings">Explore treks &rarr;</button>',
      '      </div>',
      '    </div>',
      '    <div class="tma-service-card is-featured" id="tmaAiCardWrap">',
      '      <div class="tma-service-body" style="flex-direction:row;align-items:center;justify-content:space-between;gap:12px;">',
      '        <div>',
      '          <div class="tma-service-title">AI Trip Planner</div>',
      '          <div class="tma-service-desc">Build a day-by-day India itinerary in seconds</div>',
      '        </div>',
      '        <button type="button" class="tma-pill-cta is-amber" id="tmaAiCardBtn">Open &rarr;</button>',
      '      </div>',
      '    </div>',
      '  </section>',

      // POPULAR VACATION PACKAGES PREVIEW
      '  <div class="tma-sec-head">',
      '    <div><div class="tma-sec-title">Popular Vacation Packages</div><div class="tma-sec-sub">Handpicked getaway retreats across India</div></div>',
      '    <button type="button" class="tma-sec-link" data-tma-tab="vacation-escape">View All &rarr;</button>',
      '  </div>',
      '  <div id="tmaHomeVacPreview"></div>',

      // POPULAR TREKKINGS PREVIEW
      '  <div class="tma-sec-head">',
      '    <div><div class="tma-sec-title">Popular Trekkings</div><div class="tma-sec-sub">Guided Himalayan &amp; ridge expeditions</div></div>',
      '    <button type="button" class="tma-sec-link" data-tma-tab="trekkings">View All &rarr;</button>',
      '  </div>',
      '  <div id="tmaHomeTrekPreview"></div>',

      // POPULAR TOUR PACKAGES PREVIEW
      '  <div class="tma-sec-head">',
      '    <div><div class="tma-sec-title">Tour Packages</div><div class="tma-sec-sub">Curated India tour packages</div></div>',
      '    <a class="tma-sec-link" href="/smart-tour-booking?pwa=1#featured-circuits">Browse All &rarr;</a>',
      '  </div>',
      '  <div id="tmaHomeToursPreview" style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:16px;"></div>',

      // MAIN TOURIST ATTRACTIONS
      '  <div class="tma-sec-head">',
      '    <div><div class="tma-sec-title">Popular Destinations</div><div class="tma-sec-sub">India\'s most requested routes</div></div>',
      '    <button type="button" class="tma-sec-link" data-tma-tab="popular-destinations">See all &rarr;</button>',
      '  </div>',
      '  <section class="tma-dest-grid">',
      '    <a class="tma-dest-card" href="/smart-tour-booking?destination=Kedarnath&nights=4&budget=22000&pwa=1"><button type="button" class="tma-fav-btn" data-fav-id="dest-kedarnath" data-fav-title="Kedarnath" data-fav-sub="Himalayan shrines" data-fav-img="/images/covers/kedarnath-temple.jpg" data-fav-href="/smart-tour-booking?destination=Kedarnath&nights=4&budget=22000&pwa=1" data-fav-kind="dest" aria-label="Add Kedarnath to Wishlist">&#9825;</button><img src="/images/covers/kedarnath-temple.jpg" alt="Kedarnath"><div class="tma-dest-card-body"><div class="tma-dest-name">Kedarnath</div><div class="tma-dest-tag">Himalayan shrines</div></div></a>',
      '    <a class="tma-dest-card" href="/smart-tour-booking?destination=Goa&nights=4&budget=38000&pwa=1"><button type="button" class="tma-fav-btn" data-fav-id="dest-goa" data-fav-title="Goa" data-fav-sub="Sun & coastline" data-fav-img="/images/circuit-goa.jpg" data-fav-href="/smart-tour-booking?destination=Goa&nights=4&budget=38000&pwa=1" data-fav-kind="dest" aria-label="Add Goa to Wishlist">&#9825;</button><img src="/images/circuit-goa.jpg" alt="Goa"><div class="tma-dest-card-body"><div class="tma-dest-name">Goa</div><div class="tma-dest-tag">Sun &amp; coastline</div></div></a>',
      '    <a class="tma-dest-card" href="/smart-tour-booking?destination=Darjeeling&nights=4&budget=26000&pwa=1"><button type="button" class="tma-fav-btn" data-fav-id="dest-darjeeling" data-fav-title="Darjeeling" data-fav-sub="Tea estates & hills" data-fav-img="/images/covers/darjeeling-hills.jpg" data-fav-href="/smart-tour-booking?destination=Darjeeling&nights=4&budget=26000&pwa=1" data-fav-kind="dest" aria-label="Add Darjeeling to Wishlist">&#9825;</button><img src="/images/covers/darjeeling-hills.jpg" alt="Darjeeling"><div class="tma-dest-card-body"><div class="tma-dest-name">Darjeeling</div><div class="tma-dest-tag">Tea estates &amp; hills</div></div></a>',
      '    <a class="tma-dest-card" href="/smart-tour-booking?destination=Kashmir&nights=5&budget=45000&pwa=1"><button type="button" class="tma-fav-btn" data-fav-id="dest-kashmir" data-fav-title="Kashmir" data-fav-sub="Lakes & meadows" data-fav-img="/images/covers/kashmir-alpine.jpg" data-fav-href="/smart-tour-booking?destination=Kashmir&nights=5&budget=45000&pwa=1" data-fav-kind="dest" aria-label="Add Kashmir to Wishlist">&#9825;</button><img src="/images/covers/kashmir-alpine.jpg" alt="Kashmir"><div class="tma-dest-card-body"><div class="tma-dest-name">Kashmir</div><div class="tma-dest-tag">Lakes &amp; meadows</div></div></a>',
      '  </section>',

      // TRAVEL INSPIRATION
      '  <div class="tma-sec-head">',
      '    <div><div class="tma-sec-title">Travel Inspiration</div><div class="tma-sec-sub">Plan. Pack. Explore.</div></div>',
      '    <button type="button" class="tma-sec-link" data-tma-tab="popular-destinations">View All &rarr;</button>',
      '  </div>',
      '  <button type="button" class="tma-inspire-big" style="width:100%;border:none;padding:14px 16px;text-align:left;cursor:pointer;" data-tma-tab="popular-destinations"><img src="/images/circuit-kashmir.jpg" alt="Top 10 Places in India"><span>Top Places to Visit in India &rarr;</span></button>',
      '  <div class="tma-inspire-3">',
      '    <a class="tma-mini-card" href="/smart-tour-booking?destination=Darjeeling&nights=4&budget=26000"><img src="/images/hero-himalaya.jpg" alt="Hill Stations"><div>Best Hill Stations</div></a>',
      '    <a class="tma-mini-card" href="/smart-tour-booking?destination=Kedarnath&nights=4&budget=22000"><img src="/images/circuit-rajasthan.jpg" alt="Spiritual Tours"><div>Spiritual Tours</div></a>',
      '    <a class="tma-mini-card" href="/smart-tour-booking?destination=Goa&nights=4&budget=38000"><img src="/images/circuit-goa.jpg" alt="Beach Getaways"><div>Beach Getaways</div></a>',
      '  </div>',
      '  <footer class="tma-legal-footer" aria-label="Policies and Legal">',
      '    <div class="tma-legal-links" style="margin-bottom:4px;">',
      '      <a href="/privacy-policy">Privacy Policy</a>',
      '      <a href="/terms">Terms &amp; Conditions</a>',
      '      <a href="/cancellation-policy">Cancellation Policy</a>',
      '    </div>',
      '    <div style="text-align:center;font-size:10.5px;color:#64748B;margin-top:6px;">&copy; 2026 TripMozy Private Limited. All rights reserved.</div>',
      '    <div class="tma-dev-credit">Developed by Aman Vishwakarma</div>',
      '  </footer>',
      '</main>',

      // TAB 2: MY TRIPS (UNIFIED HISTORY: All / Cab / Tour / Travel / Vacation)
      '<main class="tma-pane" data-tma-pane="trips">',
      '  <div class="tma-offers-hero">',
      '    <div style="font-size:20px;font-weight:800;">My Trips &amp; Unified History</div>',
      '    <div style="font-size:12.5px;color:rgba(255,255,255,0.88);margin-top:4px;">Live tracking across Cabs, Auto Tours, Travel Transfers &amp; Vacations.</div>',
      '    <div style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap;">',
      '      <button type="button" class="tma-pill-cta is-amber" id="tmaTripsHeroSignInBtn">Sign In &rarr;</button>',
      '      <a class="tma-pill-cta is-amber" href="/cab-service?pwa=1">Book Cab</a>',
      '      <a class="tma-pill-cta" href="/smart-tour-booking?pwa=1">Plan Tour</a>',
      '      <button type="button" class="tma-pill-cta" data-tma-tab="companion" id="tmaOpenCompanionTopBtn" style="background:#EFF6FF;color:#1D4ED8;">Travel Companion &rarr;</button>',
      '    </div>',
      '  </div>',
      '  <div class="tma-trips-tabs" id="tmaTripsTabs">',
      '    <button type="button" class="tma-trips-tab is-active" data-trip-cat="all">All (<span id="tmaCntAll">0</span>)</button>',
      '    <button type="button" class="tma-trips-tab" data-trip-cat="cab">Cab (<span id="tmaCntCab">0</span>)</button>',
      '    <button type="button" class="tma-trips-tab" data-trip-cat="tour">Tour (<span id="tmaCntTour">0</span>)</button>',
      '    <button type="button" class="tma-trips-tab" data-trip-cat="travel">Travel (<span id="tmaCntTravel">0</span>)</button>',
      '    <button type="button" class="tma-trips-tab" data-trip-cat="vacation">Vacation (<span id="tmaCntVac">0</span>)</button>',
      '  </div>',
      '  <div id="tmaMyTripsList"><div style="padding:20px;text-align:center;color:#767B84;font-size:13px;">Loading your unified trips...</div></div>',
      '</main>',

      // TAB 2B: TRACK MY CAB
      '<main class="tma-pane" data-tma-pane="track-cab">',
      '  <div class="tma-subpage-bar">',
      '    <button type="button" class="tma-back-pill" data-tma-tab="trips">&larr; My Trips</button>',
      '    <span class="tma-place-tag" id="tmaTrackStatusBadge">LIVE</span>',
      '  </div>',
      '  <div class="tma-planner-card" style="margin-bottom:12px;">',
      '    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px;">',
      '      <div><div style="font-size:11px;color:#6E727B;font-weight:700;" id="tmaTrackRefTxt">—</div><div style="font-size:18px;font-weight:800;color:#0B2239;" id="tmaTrackStatusTitle">Loading tracking...</div></div>',
      '      <div style="text-align:right;"><div style="font-size:16px;font-weight:800;color:#2563EB;" id="tmaTrackEtaTxt">ETA: —</div><div style="font-size:11.5px;color:#5A5F68;" id="tmaTrackDistTxt">—</div></div>',
      '    </div>',
      '    <div id="tmaTrackMap" style="width:100%;height:240px;border-radius:12px;border:1px solid #E2DDD3;background:#F1F5F9;display:flex;align-items:center;justify-content:center;color:#64748B;font-size:12.5px;">Loading live map...</div>',
      '    <div id="tmaTrackCaptainBox" style="margin-top:10px;padding:10px 12px;background:#F7F5F0;border:1px solid #E2DDD3;border-radius:10px;font-size:12.5px;"></div>',
      '    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:10px;">',
      '      <button type="button" class="tma-pill-cta is-blue" id="tmaShareTripBtn" style="justify-content:center;">Share Live Link</button>',
      '      <button type="button" class="tma-pill-cta" id="tmaTravelerSosBtn" style="justify-content:center;background:#DC2626;color:#FFFFFF;">Emergency SOS</button>',
      '    </div>',
      '    <div id="tmaShareResultBox" style="display:none;margin-top:8px;padding:8px 10px;background:#EFF6FF;border:1px solid #BFDBFE;border-radius:8px;font-size:12px;word-break:break-all;"></div>',
      '  </div>',
      '</main>',

      // TAB 2C: SMART TRAVEL COMPANION
      '<main class="tma-pane" data-tma-pane="companion">',
      '  <div class="tma-subpage-bar">',
      '    <button type="button" class="tma-back-pill" data-tma-tab="trips">&larr; My Trips</button>',
      '    <span class="tma-place-tag" id="tmaCompNetBadge">ONLINE</span>',
      '  </div>',
      '  <div class="tma-offers-hero" style="margin-bottom:12px;">',
      '    <div style="font-size:19px;font-weight:800;">TripMozy Travel Companion</div>',
      '    <div style="font-size:12px;color:rgba(255,255,255,0.86);margin-top:2px;">Before, During &amp; After Travel assistant + Offline Voucher</div>',
      '  </div>',
      '  <div id="tmaCompanionBody"></div>',
      '</main>',

      // TAB 3: OFFERS
      '<main class="tma-pane" data-tma-pane="offers">',
      '  <div class="tma-offers-hero">',
      '    <div style="font-size:20px;font-weight:800;">TripMozy Offers</div>',
      '    <div style="font-size:12.5px;color:rgba(255,255,255,0.88);margin-top:2px;">Travel More, Save More!</div>',
      '  </div>',
      '  <div id="tmaOffersList"></div>',
      '</main>',

      // TAB 4: SUPPORT
      '<main class="tma-pane" data-tma-pane="support">',
      '  <div class="tma-offers-hero" style="margin-bottom:14px;">',
      '    <div style="font-size:20px;font-weight:800;">TripMozy Support &amp; Help</div>',
      '    <div style="font-size:12.5px;color:rgba(255,255,255,0.88);margin-top:2px;">24x7 Concierge Assistance &amp; Escrow Protection</div>',
      '  </div>',
      '  <div class="tma-planner-card" style="margin-bottom:14px;">',
      '    <div class="tma-sec-title" style="margin-bottom:4px;">Contact Details</div>',
      '    <div class="tma-sec-sub" style="margin-bottom:12px;">Reach our concierge desk directly for bookings, cancellations, or live trip help.</div>',
      '    <div style="display:grid;gap:10px;font-size:13px;">',
      '      <div style="display:flex;justify-content:space-between;align-items:center;padding:10px 12px;background:#F7F5F0;border:1px solid #E2DDD3;border-radius:10px;">',
      '        <div><div style="font-size:11px;color:#6E727B;font-weight:700;text-transform:uppercase;">24x7 Helpline</div><div style="font-weight:800;color:#14171C;">+91 96418 66181</div></div>',
      '        <div style="display:flex;gap:6px;">',
      '          <a href="tel:+919641866181" class="tma-pill-cta is-blue" style="padding:7px 11px;font-size:12px;">Call</a>',
      '          <a href="https://wa.me/919641866181?text=Hi%20TripMozy%20Support%2C%20I%20need%20help%20with%20my%20trip." target="_blank" rel="noopener" class="tma-pill-cta is-amber" style="padding:7px 11px;font-size:12px;">WhatsApp</a>',
      '        </div>',
      '      </div>',
      '      <div style="display:flex;justify-content:space-between;align-items:center;padding:10px 12px;background:#F7F5F0;border:1px solid #E2DDD3;border-radius:10px;">',
      '        <div><div style="font-size:11px;color:#6E727B;font-weight:700;text-transform:uppercase;">Support Email</div><div style="font-weight:800;color:#14171C;">tripmozy@gmail.com</div></div>',
      '        <a href="mailto:tripmozy@gmail.com?subject=TripMozy%20Support" class="tma-pill-cta" style="padding:7px 11px;font-size:12px;">Email &rarr;</a>',
      '      </div>',
      '    </div>',
      '    <div style="margin-top:12px;">',
      '      <a class="tma-pill-cta" href="/booking" style="width:100%;justify-content:center;">Check Booking Status &rarr;</a>',
      '    </div>',
      '  </div>',
      '  <div class="tma-planner-card" style="margin-bottom:14px;">',
      '    <div class="tma-sec-title" style="margin-bottom:4px;">Send a Message</div>',
      '    <div class="tma-sec-sub" style="margin-bottom:12px;">Send us your query and our team will get back to you shortly.</div>',
      '    <div class="tma-auth-alert" id="tmaSupAlert"></div>',
      '    <form id="tmaSupportMsgForm">',
      '      <div class="tma-auth-field"><label class="tma-auth-label" for="tmaSupName">Name *</label><input class="tma-auth-input" type="text" id="tmaSupName" placeholder="Your full name" required></div>',
      '      <div class="tma-auth-field"><label class="tma-auth-label" for="tmaSupEmail">Email *</label><input class="tma-auth-input" type="email" id="tmaSupEmail" placeholder="you@example.com" required></div>',
      '      <div class="tma-auth-field"><label class="tma-auth-label" for="tmaSupTopic">Topic</label><select class="tma-auth-input" id="tmaSupTopic"><option value="Tour Booking">Tour Booking</option><option value="Cab Service">Cab Service</option><option value="Trekkings & Vacation">Trekkings &amp; Vacation</option><option value="Refund & Escrow">Refund &amp; Escrow</option><option value="Other">Other</option></select></div>',
      '      <div class="tma-auth-field"><label class="tma-auth-label" for="tmaSupMessage">Message *</label><textarea class="tma-auth-input" id="tmaSupMessage" rows="3" placeholder="Describe how we can help..." required></textarea></div>',
      '      <button type="submit" class="tma-vac-navy-btn" id="tmaSupSubmitBtn">Send Message</button>',
      '    </form>',
      '  </div>',
      '  <div class="tma-planner-card">',
      '    <div class="tma-sec-title" style="margin-bottom:10px;">Frequently Asked Questions</div>',
      '    <div style="display:grid;gap:8px;font-size:13px;color:#14171C;">',
      '      <details style="background:#F7F5F0;border:1px solid #E2DDD3;border-radius:10px;padding:10px 12px;">',
      '        <summary style="font-weight:700;cursor:pointer;">How does TripMozy escrow protection work?</summary>',
      '        <div style="margin-top:6px;color:#5A5F68;line-height:1.5;">Your booking deposit stays protected in TripMozy escrow and is only released to the verified local operator or captain once your trip check-in or ride is confirmed.</div>',
      '      </details>',
      '      <details style="background:#F7F5F0;border:1px solid #E2DDD3;border-radius:10px;padding:10px 12px;">',
      '        <summary style="font-weight:700;cursor:pointer;">How do I book a Tour, Trek, or Vacation Escape?</summary>',
      '        <div style="margin-top:6px;color:#5A5F68;line-height:1.5;">Tap Auto Tour &amp; Hotels to receive competing quotes from local operators, or pick a curated package from Vacation Escape or Trekkings to book instantly with per-person pricing.</div>',
      '      </details>',
      '      <details style="background:#F7F5F0;border:1px solid #E2DDD3;border-radius:10px;padding:10px 12px;">',
      '        <summary style="font-weight:700;cursor:pointer;">How is Cab Service fare calculated?</summary>',
      '        <div style="margin-top:6px;color:#5A5F68;line-height:1.5;">Cab Service calculates real road distance between your pickup and drop points at the live per-km rate with no hidden surge fees.</div>',
      '      </details>',
      '      <details style="background:#F7F5F0;border:1px solid #E2DDD3;border-radius:10px;padding:10px 12px;">',
      '        <summary style="font-weight:700;cursor:pointer;">Can I cancel or reschedule my booking?</summary>',
      '        <div style="margin-top:6px;color:#5A5F68;line-height:1.5;">Yes. <strong>Tours &amp; Hotels (30% Advance):</strong> 15+ days before check-in &rarr; <strong>75% refund</strong> of advance; 7&ndash;14 days &rarr; <strong>50% refund</strong>; within 7 days &rarr; <strong>No refund</strong> (service charges non-refundable; 7&ndash;10 working days). <strong>Cabs / Instant:</strong> Before 24 hrs &rarr; <strong>50%</strong>; 3 hrs before &rarr; <strong>25%</strong>; Instant &rarr; <strong>No refund</strong>.</div>',
      '      </details>',
      '      <details style="background:#F7F5F0;border:1px solid #E2DDD3;border-radius:10px;padding:10px 12px;">',
      '        <summary style="font-weight:700;cursor:pointer;">How can Tour Operators or Cab Captains register?</summary>',
      '        <div style="margin-top:6px;color:#5A5F68;line-height:1.5;">Travelers can create an account directly from the TripMozy App, while Tour Operators and Cab Captains register on the TripMozy Auto Tour Planner website to create their account.</div>',
      '      </details>',
      '    </div>',
      '  </div>',
      '</main>',

      // TAB 5: MORE
      '<main class="tma-pane" data-tma-pane="more">',
      '  <div style="margin-bottom:14px;">',
      '    <div style="font-size:21px;font-weight:800;color:#0D1B2A;letter-spacing:-0.01em;" id="tmaMoreGreeting">Hello, Traveler!</div>',
      '    <div style="font-size:12.5px;color:#5A6475;margin-top:2px;">Ready for your next journey?</div>',
      '  </div>',
      '  <div id="tmaMoreAccountCard" style="display:none;background:#FFFFFF;border:1px solid #E2E8F0;border-radius:16px;padding:15px;margin-bottom:14px;box-shadow:0 8px 22px rgba(13,27,42,0.06);">',
      '    <div style="display:flex;align-items:center;gap:12px;">',
      '      <div id="tmaMoreAccInitial" style="width:46px;height:46px;border-radius:999px;background:linear-gradient(135deg,#0D1B2A 0%,#1B365D 100%);color:#F59E0B;font-weight:800;font-size:18px;display:flex;align-items:center;justify-content:center;flex-shrink:0;">T</div>',
      '      <div style="min-width:0;flex:1;">',
      '        <div id="tmaMoreAccName" style="font-size:15.5px;font-weight:800;color:#0D1B2A;">Traveler</div>',
      '        <div id="tmaMoreAccEmail" style="font-size:12.5px;color:#475569;word-break:break-word;"></div>',
      '        <div id="tmaMoreAccMeta" style="font-size:11.5px;color:#64748B;margin-top:2px;"></div>',
      '      </div>',
      '      <span style="font-size:10px;font-weight:800;text-transform:uppercase;letter-spacing:0.06em;padding:4px 9px;border-radius:999px;background:#ECFDF5;color:#065F46;border:1px solid #A7F3D0;white-space:nowrap;">Signed In</span>',
      '    </div>',
      '  </div>',
      '  <div class="tma-member-card" style="background:linear-gradient(135deg,#0D1B2A 0%,#1B365D 100%);border:1px solid rgba(245,158,11,0.32);border-radius:16px;padding:16px;margin-bottom:16px;box-shadow:0 10px 24px rgba(13,27,42,0.16);">',
      '    <div>',
      '      <div style="font-size:15.5px;font-weight:800;color:#FFFFFF;">TripMozy Member</div>',
      '      <div style="font-size:12px;color:rgba(255,255,255,0.85);margin-top:2px;">Explore more, save more on your next trip!</div>',
      '    </div>',
      '    <button type="button" class="tma-pill-cta is-amber" data-tma-tab="offers" style="background:#F59E0B;color:#0D1B2A;font-weight:800;">View Benefits &rarr;</button>',
      '  </div>',
      '  <div style="background:#FFFFFF;border:1px solid #E2E8F0;border-radius:16px;overflow:hidden;box-shadow:0 6px 20px rgba(13,27,42,0.05);">',
      '    <button type="button" data-tma-tab="trips" style="width:100%;display:flex;align-items:center;gap:12px;padding:14px 16px;background:#FFFFFF;border:none;border-bottom:1px solid #F1F5F9;cursor:pointer;text-align:left;">',
      '      <span style="width:36px;height:36px;border-radius:10px;background:#EFF6FF;color:#1D4ED8;display:flex;align-items:center;justify-content:center;flex-shrink:0;"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/></svg></span>',
      '      <span style="flex:1;min-width:0;"><strong style="display:block;font-size:14px;color:#0D1B2A;">My Bookings</strong><small style="display:block;font-size:11.5px;color:#64748B;">Track rides, vouchers &amp; active trips</small></span>',
      '      <span style="color:#94A3B8;font-size:16px;">&#8250;</span>',
      '    </button>',
      '    <button type="button" data-tma-tab="wishlist" id="tmaOpenWishlistBtn" style="width:100%;display:flex;align-items:center;gap:12px;padding:14px 16px;background:#FFFFFF;border:none;border-bottom:1px solid #F1F5F9;cursor:pointer;text-align:left;">',
      '      <span style="width:36px;height:36px;border-radius:10px;background:#FFF7ED;color:#EA580C;display:flex;align-items:center;justify-content:center;flex-shrink:0;"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg></span>',
      '      <span style="flex:1;min-width:0;"><strong style="display:block;font-size:14px;color:#0D1B2A;">My Wishlist <span id="tmaWishlistCountBadge" style="margin-left:5px;background:#FFF1F2;color:#E11D48;padding:1px 7px;border-radius:999px;font-size:11px;font-weight:800;">0</span></strong><small style="display:block;font-size:11.5px;color:#64748B;">Saved destinations &amp; tours</small></span>',
      '      <span style="color:#94A3B8;font-size:16px;">&#8250;</span>',
      '    </button>',
      '    <button type="button" data-tma-tab="offers" style="width:100%;display:flex;align-items:center;gap:12px;padding:14px 16px;background:#FFFFFF;border:none;border-bottom:1px solid #F1F5F9;cursor:pointer;text-align:left;">',
      '      <span style="width:36px;height:36px;border-radius:10px;background:#FFFBEB;color:#D97706;display:flex;align-items:center;justify-content:center;flex-shrink:0;"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/></svg></span>',
      '      <span style="flex:1;min-width:0;"><strong style="display:block;font-size:14px;color:#0D1B2A;">Offers &amp; Discounts</strong><small style="display:block;font-size:11.5px;color:#64748B;">Seasonal deals &amp; member savings</small></span>',
      '      <span style="color:#94A3B8;font-size:16px;">&#8250;</span>',
      '    </button>',
      '    <button type="button" data-tma-tab="support" style="width:100%;display:flex;align-items:center;gap:12px;padding:14px 16px;background:#FFFFFF;border:none;border-bottom:1px solid #F1F5F9;cursor:pointer;text-align:left;">',
      '      <span style="width:36px;height:36px;border-radius:10px;background:#EFF6FF;color:#1B365D;display:flex;align-items:center;justify-content:center;flex-shrink:0;"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 18v-6a9 9 0 0 1 18 0v6"/><path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z"/></svg></span>',
      '      <span style="flex:1;min-width:0;"><strong style="display:block;font-size:14px;color:#0D1B2A;">Customer Support</strong><small style="display:block;font-size:11.5px;color:#64748B;">FAQs, helpline &amp; direct message</small></span>',
      '      <span style="color:#94A3B8;font-size:16px;">&#8250;</span>',
      '    </button>',
      '    <button type="button" id="tmaMoreProfileBtn" style="width:100%;display:flex;align-items:center;gap:12px;padding:14px 16px;background:#FFFFFF;border:none;cursor:pointer;text-align:left;">',
      '      <span style="width:36px;height:36px;border-radius:10px;background:#F1F5F9;color:#0D1B2A;display:flex;align-items:center;justify-content:center;flex-shrink:0;"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg></span>',
      '      <span style="flex:1;min-width:0;"><strong style="display:block;font-size:14px;color:#0D1B2A;" id="tmaMoreSettingsTitle">App Settings</strong><small style="display:block;font-size:11.5px;color:#64748B;">Profile, saved address &amp; security</small></span>',
      '      <span style="color:#94A3B8;font-size:16px;">&#8250;</span>',
      '    </button>',
      '  </div>',
      '  <button type="button" id="tmaLogoutBtn" style="width:100%;margin-top:14px;padding:13px 16px;border-radius:14px;background:#FFFFFF;border:1px solid #FECACA;color:#B91C1C;font-size:14px;font-weight:700;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:8px;box-shadow:0 4px 12px rgba(13,27,42,0.04);">Sign Out of App &rarr;</button>',
      '  <footer class="tma-legal-footer" aria-label="Policies and Legal">',
      '    <div class="tma-legal-links" style="margin-bottom:0;">',
      '      <a href="/privacy-policy">Privacy Policy</a>',
      '      <a href="/terms">Terms &amp; Conditions</a>',
      '      <a href="/cancellation-policy">Cancellation Policy</a>',
      '    </div>',
      '    <div class="tma-dev-credit" style="margin-top:8px;">Developed by Aman Vishwakarma</div>',
      '  </footer>',
      '</main>',
      '<main class="tma-pane" data-tma-pane="wishlist">',
      '  <div class="tma-subpage-bar">',
      '    <button type="button" class="tma-back-pill" data-tma-tab="more">&larr; Back to More</button>',
      '  </div>',
      '  <div class="tma-sec-head"><div><div class="tma-sec-title">My Wishlist</div><div class="tma-sec-sub">Your saved trips and destinations</div></div></div>',
      '  <div id="tmaWishlistWrap"></div>',
      '</main>',
      '<main class="tma-pane" data-tma-pane="app-settings">',
      '  <div class="tma-subpage-bar">',
      '    <button type="button" class="tma-back-pill" data-tma-tab="more">&larr; Back to More</button>',
      '  </div>',
      '  <div class="tma-sec-head"><div><div class="tma-sec-title">App Settings</div><div class="tma-sec-sub">Notifications, offline trips &amp; account preferences</div></div></div>',
      '  <div id="tmaAppSetStatus" style="display:none;margin-bottom:12px;padding:10px 14px;border-radius:12px;background:#ECFDF5;border:1px solid #A7F3D0;color:#065F46;font-size:12.5px;font-weight:700;"></div>',
      '  <div style="background:#FFFFFF;border:1px solid #E2E8F0;border-radius:16px;padding:15px;margin-bottom:14px;box-shadow:0 6px 18px rgba(13,27,42,0.05);">',
      '    <div style="font-size:13px;font-weight:800;color:#0D1B2A;margin-bottom:10px;">Account &amp; Security</div>',
      '    <button type="button" id="tmaAppSetProfileBtn" style="width:100%;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 14px;border-radius:12px;background:#F8FAFC;border:1px solid #E2E8F0;cursor:pointer;text-align:left;">',
      '      <span><strong style="display:block;font-size:13.5px;color:#0D1B2A;" id="tmaAppSetProfileTitle">Profile, Address &amp; Password</strong><small style="display:block;font-size:11.5px;color:#64748B;" id="tmaAppSetProfileSub">Manage your personal details and password</small></span>',
      '      <span style="color:#F59E0B;font-weight:800;font-size:14px;">&rarr;</span>',
      '    </button>',
      '  </div>',
      '  <div style="background:#FFFFFF;border:1px solid #E2E8F0;border-radius:16px;padding:15px;margin-bottom:14px;box-shadow:0 6px 18px rgba(13,27,42,0.05);">',
      '    <div style="font-size:13px;font-weight:800;color:#0D1B2A;margin-bottom:10px;">Notifications &amp; Offline</div>',
      '    <label style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 0;border-bottom:1px solid #F1F5F9;cursor:pointer;">',
      '      <span><strong style="display:block;font-size:13.5px;color:#0D1B2A;">Live Trip &amp; Cab Alerts</strong><small style="display:block;font-size:11.5px;color:#64748B;">Captain arrival, ETA &amp; trip status updates</small></span>',
      '      <input type="checkbox" id="tmaSetNotifTrips" checked style="width:18px;height:18px;accent-color:#0D1B2A;">',
      '    </label>',
      '    <label style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 0;border-bottom:1px solid #F1F5F9;cursor:pointer;">',
      '      <span><strong style="display:block;font-size:13.5px;color:#0D1B2A;">Offers &amp; Member Deals</strong><small style="display:block;font-size:11.5px;color:#64748B;">Seasonal discounts &amp; curated package drops</small></span>',
      '      <input type="checkbox" id="tmaSetNotifOffers" checked style="width:18px;height:18px;accent-color:#0D1B2A;">',
      '    </label>',
      '    <label style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 0;border-bottom:1px solid #F1F5F9;cursor:pointer;">',
      '      <span><strong style="display:block;font-size:13.5px;color:#0D1B2A;">Offline Trip &amp; Voucher Cache</strong><small style="display:block;font-size:11.5px;color:#64748B;">Keep confirmed itineraries available offline</small></span>',
      '      <input type="checkbox" id="tmaSetOfflineCache" checked style="width:18px;height:18px;accent-color:#0D1B2A;">',
      '    </label>',
      '    <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 0 2px;">',
      '      <span><strong style="display:block;font-size:13.5px;color:#0D1B2A;">Real-Time Push Notifications</strong><small id="tmaSetPushSub" style="display:block;font-size:11.5px;color:#64748B;">Instant alerts for quotes, cab arrival &amp; refunds</small></span>',
      '      <button type="button" id="tmaSetPushBtn" style="padding:7px 12px;border-radius:999px;background:#EFF6FF;color:#1D4ED8;border:1px solid #BFDBFE;font-size:12px;font-weight:800;cursor:pointer;white-space:nowrap;">Enable</button>',
      '    </div>',
      '  </div>',
      '  <div style="background:#FFFFFF;border:1px solid #E2E8F0;border-radius:16px;padding:15px;box-shadow:0 6px 18px rgba(13,27,42,0.05);">',
      '    <div style="font-size:13px;font-weight:800;color:#0D1B2A;margin-bottom:10px;">App &amp; Storage</div>',
      '    <div style="display:flex;justify-content:space-between;align-items:center;font-size:12.5px;color:#475569;margin-bottom:12px;">',
      '      <span>App Mode</span>',
      '      <strong id="tmaAppSetModeBadge" style="color:#0D1B2A;">TripMozy PWA</strong>',
      '    </div>',
      '    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">',
      '      <button type="button" id="tmaAppSetUpdateBtn" style="padding:11px 12px;border-radius:12px;background:#0D1B2A;color:#FFFFFF;border:none;font-size:12.5px;font-weight:700;cursor:pointer;">Check for Updates</button>',
      '      <button type="button" id="tmaAppSetClearCacheBtn" style="padding:11px 12px;border-radius:12px;background:#FFF7ED;color:#C2410C;border:1px solid #FED7AA;font-size:12.5px;font-weight:700;cursor:pointer;">Clear Cache</button>',
      '    </div>',
      '  </div>',
      '</main>',

      // TAB 9: PROFILE & ACCOUNT SETTINGS (Shown when clicking Profile Icon while logged in)
      '<main class="tma-pane" data-tma-pane="profile">',
      '  <div class="tma-subpage-bar">',
      '    <button type="button" class="tma-back-pill" data-tma-tab="home">&larr; Back to Home</button>',
      '    <button type="button" class="tma-back-pill" id="tmaProfTopLogoutBtn" style="color:#9B2C2C;border-color:rgba(155,44,44,0.3);">Sign Out</button>',
      '  </div>',
      '  <div class="tma-member-card" style="margin-bottom:16px;">',
      '    <div style="display:flex;align-items:center;gap:12px;">',
      '      <span class="tma-avatar-circle" id="tmaProfHeroInitial" style="width:44px;height:44px;font-size:18px;flex-shrink:0;">T</span>',
      '      <div>',
      '        <div style="font-size:18px;font-weight:800;" id="tmaProfHeroName">TripMozy Traveler</div>',
      '        <div style="font-size:12px;color:rgba(255,255,255,0.85);" id="tmaProfHeroEmail">traveler@tripmozy.com</div>',
      '        <div style="font-size:11.5px;color:#F4C27F;margin-top:2px;" id="tmaProfHeroMeta">Verified Account</div>',
      '      </div>',
      '    </div>',
      '  </div>',
      '  <div class="tma-planner-card" style="margin-bottom:14px;">',
      '    <div class="tma-sec-title" style="margin-bottom:4px;">Profile, Address &amp; Contact Details</div>',
      '    <div class="tma-sec-sub" style="margin-bottom:12px;">Keep your Gmail, phone, and address updated for faster cab &amp; tour dispatch.</div>',
      '    <div class="tma-auth-alert" id="tmaProfAlert"></div>',
      '    <form id="tmaProfileForm">',
      '      <div class="tma-auth-field"><label class="tma-auth-label" for="tmaProfName">Full Name</label><input class="tma-auth-input" type="text" id="tmaProfName" required></div>',
      '      <div class="tma-auth-field"><label class="tma-auth-label" for="tmaProfEmail">Gmail / Email Address</label><input class="tma-auth-input" type="email" id="tmaProfEmail" required></div>',
      '      <div class="tma-auth-field"><label class="tma-auth-label" for="tmaProfPhone">Contact Number</label><input class="tma-auth-input" type="tel" id="tmaProfPhone" placeholder="+91 98765 43210"></div>',
      '      <div class="tma-auth-field"><label class="tma-auth-label" for="tmaProfAddress">Saved Address</label><input class="tma-auth-input" type="text" id="tmaProfAddress" placeholder="House / Street / Landmark"></div>',
      '      <div class="tma-auth-field"><label class="tma-auth-label" for="tmaProfCity">City / State</label><input class="tma-auth-input" type="text" id="tmaProfCity" placeholder="e.g. Kolkata, West Bengal"></div>',
      '      <button type="submit" class="tma-auth-btn" id="tmaProfSaveBtn">Save Profile Details</button>',
      '    </form>',
      '  </div>',
      '  <div class="tma-planner-card" style="margin-bottom:14px;">',
      '    <div class="tma-sec-title" style="margin-bottom:4px;">Password Settings</div>',
      '    <div class="tma-sec-sub" style="margin-bottom:12px;">Change your TripMozy account password at any time.</div>',
      '    <div class="tma-auth-alert" id="tmaPassAlert"></div>',
      '    <form id="tmaPasswordForm">',
      '      <div class="tma-auth-field"><label class="tma-auth-label" for="tmaProfCurrPass">Current Password</label><input class="tma-auth-input" type="password" id="tmaProfCurrPass" placeholder="Enter current password"></div>',
      '      <div class="tma-auth-field"><label class="tma-auth-label" for="tmaProfNewPass">New Password</label><input class="tma-auth-input" type="password" id="tmaProfNewPass" minlength="6" placeholder="Minimum 6 characters" required></div>',
      '      <div class="tma-auth-field"><label class="tma-auth-label" for="tmaProfConfPass">Confirm New Password</label><input class="tma-auth-input" type="password" id="tmaProfConfPass" minlength="6" placeholder="Re-enter new password" required></div>',
      '      <button type="submit" class="tma-auth-btn" id="tmaPassSaveBtn" style="background:#9E6B30;">Update Password</button>',
      '    </form>',
      '  </div>',
      '  <div class="tma-planner-card" style="text-align:center;">',
      '    <button type="button" id="tmaProfLogoutBtn" class="tma-auth-btn" style="background:#9B2C2C;">Sign Out of TripMozy</button>',
      '  </div>',
      '</main>',

      // TAB 6 (IN-APP FULL SCREEN): AI TRIP PLANNER
      '<main class="tma-pane" data-tma-pane="ai-planner">',
      '  <div class="tma-embed-bar">',
      '    <button type="button" class="tma-embed-back" data-tma-tab="home">&larr; Back to Home</button>',
      '  </div>',
      '  <iframe id="tmaAiPlannerFrame" class="tma-embed-frame" title="TripMozy AI Trip Planner" src="about:blank" data-src="/ai-trip-planner/"></iframe>',
      '</main>',

      // TAB 6B (IN-APP NATIVE VIEWER): CAB, AUTO TOUR, TRAVEL & POLICIES WITHOUT PAGE RELOAD
      '<main class="tma-pane" data-tma-pane="inapp-view">',
      '  <div class="tma-embed-bar" id="tmaInAppBackWrap" style="display:none;">',
      '    <button type="button" class="tma-embed-back" id="tmaInAppBackBtn">&larr; Back to Home</button>',
      '  </div>',
      '  <iframe id="tmaInAppFrame" class="tma-embed-frame" title="TripMozy In-App View" src="about:blank"></iframe>',
      '</main>',

      '<div class="tma-sheet-backdrop" id="tmaConfirmSheet" role="dialog" aria-modal="true">',
      '  <div class="tma-sheet-card">',
      '    <div style="width:38px;height:4px;border-radius:999px;background:#CBD5E1;margin:0 auto 14px;"></div>',
      '    <h3 id="tmaSheetTitle" style="margin:0 0 6px;font-size:17px;font-weight:800;color:#0D1B2A;">Confirm Action</h3>',
      '    <p id="tmaSheetMsg" style="margin:0 0 16px;font-size:13.5px;color:#475569;line-height:1.5;"></p>',
      '    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">',
      '      <button type="button" id="tmaSheetCancelBtn" style="padding:11px;border-radius:12px;border:1px solid #CBD5E1;background:#F8FAFC;color:#0D1B2A;font-size:13px;font-weight:700;cursor:pointer;">Cancel</button>',
      '      <button type="button" id="tmaSheetOkBtn" style="padding:11px;border-radius:12px;border:none;background:#0D1B2A;color:#FFFFFF;font-size:13px;font-weight:800;cursor:pointer;">Confirm</button>',
      '    </div>',
      '  </div>',
      '</div>',

      // TAB 7 (DEDICATED CATALOG): VACATION PACKAGES
      '<main class="tma-pane" data-tma-pane="vacation-escape">',
      '  <div class="tma-vac-nav">',
      '    <div style="display:flex;align-items:center;gap:10px;">',
      '      <button type="button" class="tma-back-pill" data-tma-tab="home" style="padding:5px 11px;">&larr;</button>',
      '      <div>',
      '        <div style="font-size:19px;font-weight:800;">Vacation Packages</div>',
      '        <div style="font-size:11.5px;color:rgba(255,255,255,0.82);">Discover Dream Destinations with TripMozy</div>',
      '      </div>',
      '    </div>',
      '  </div>',
      '  <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:12px;">',
      '    <button type="button" data-tma-tab="vacation-escape" style="padding:10px 12px;border-radius:12px;border:1px solid #061D55;background:#061D55;color:#FFFFFF;font-size:13px;font-weight:700;cursor:pointer;">India Escapes</button>',
      '    <button type="button" data-tma-tab="international" style="padding:10px 12px;border-radius:12px;border:1px solid rgba(6,29,85,0.18);background:#FFFFFF;color:#061D55;font-size:13px;font-weight:700;cursor:pointer;box-shadow:0 2px 8px rgba(20,23,28,0.05);">International Destinations &rarr;</button>',
      '  </div>',
      '  <div class="tma-vac-search">',
      '    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#6E727B" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>',
      '    <input type="text" id="tmaVacSearch" placeholder="Search India destinations (Andaman, Manali, Goa, Kashmir)...">',
      '  </div>',
      '  <div class="tma-filter-row" id="tmaVacFilters">',
      '    <button type="button" class="tma-filter-chip is-active" data-vac-cat="All">All</button>',
      '    <button type="button" class="tma-filter-chip" data-vac-cat="Beach">Beach</button>',
      '    <button type="button" class="tma-filter-chip" data-vac-cat="Hill Station">Hill Station</button>',
      '    <button type="button" class="tma-filter-chip" data-vac-cat="Heritage">Heritage</button>',
      '    <button type="button" class="tma-filter-chip" data-vac-cat="Adventure">Adventure</button>',
      '    <button type="button" class="tma-filter-chip" data-vac-cat="Pilgrimage">Pilgrimage</button>',
      '  </div>',
      '  <div id="tmaVacationList"></div>',
      '</main>',

      // TAB 7D: INTERNATIONAL DESTINATIONS CATALOG
      '<main class="tma-pane" data-tma-pane="international">',
      '  <div class="tma-vac-nav">',
      '    <div style="display:flex;align-items:center;gap:10px;">',
      '      <button type="button" class="tma-back-pill" data-tma-tab="vacation-escape" style="padding:5px 11px;">&larr;</button>',
      '      <div>',
      '        <div style="font-size:19px;font-weight:800;">International Destinations</div>',
      '        <div style="font-size:11.5px;color:rgba(255,255,255,0.82);">Dubai, Bali, Vietnam, Thailand, Nepal, Singapore &amp; more</div>',
      '      </div>',
      '    </div>',
      '  </div>',
      '  <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:12px;">',
      '    <button type="button" data-tma-tab="vacation-escape" style="padding:10px 12px;border-radius:12px;border:1px solid rgba(6,29,85,0.18);background:#FFFFFF;color:#061D55;font-size:13px;font-weight:700;cursor:pointer;box-shadow:0 2px 8px rgba(20,23,28,0.05);">&larr; India Escapes</button>',
      '    <button type="button" data-tma-tab="international" style="padding:10px 12px;border-radius:12px;border:1px solid #061D55;background:#061D55;color:#FFFFFF;font-size:13px;font-weight:700;cursor:pointer;">International Destinations</button>',
      '  </div>',
      '  <div class="tma-vac-search">',
      '    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#6E727B" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>',
      '    <input type="text" id="tmaIntlSearch" placeholder="Search international trips (Dubai, Bali, Vietnam, Nepal)...">',
      '  </div>',
      '  <div class="tma-filter-row" id="tmaIntlFilters">',
      '    <button type="button" class="tma-filter-chip is-active" data-intl-country="All">All</button>',
      '    <button type="button" class="tma-filter-chip" data-intl-country="Dubai">Dubai</button>',
      '    <button type="button" class="tma-filter-chip" data-intl-country="Nepal">Nepal</button>',
      '    <button type="button" class="tma-filter-chip" data-intl-country="Vietnam">Vietnam</button>',
      '    <button type="button" class="tma-filter-chip" data-intl-country="Thailand">Thailand</button>',
      '    <button type="button" class="tma-filter-chip" data-intl-country="Bali">Bali</button>',
      '    <button type="button" class="tma-filter-chip" data-intl-country="Singapore">Singapore</button>',
      '    <button type="button" class="tma-filter-chip" data-intl-country="Malaysia">Malaysia</button>',
      '    <button type="button" class="tma-filter-chip" data-intl-country="Sri Lanka">Sri Lanka</button>',
      '  </div>',
      '  <div id="tmaIntlList"></div>',
      '</main>',

      // TAB 7E: TREKKINGS CATALOG
      '<main class="tma-pane" data-tma-pane="trekkings">',
      '  <div class="tma-vac-nav">',
      '    <div style="display:flex;align-items:center;gap:10px;">',
      '      <button type="button" class="tma-back-pill" data-tma-tab="home" style="padding:5px 11px;">&larr;</button>',
      '      <div>',
      '        <div style="font-size:19px;font-weight:800;">Trekkings &amp; Expeditions</div>',
      '        <div style="font-size:11.5px;color:rgba(255,255,255,0.82);">Guided mountain trails with alpine camps &amp; permits</div>',
      '      </div>',
      '    </div>',
      '  </div>',
      '  <div class="tma-vac-search">',
      '    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#6E727B" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>',
      '    <input type="text" id="tmaTrekSearch" placeholder="Search treks (Hampta Pass, Kedarkantha, Triund)...">',
      '  </div>',
      '  <div class="tma-filter-row" id="tmaTrekFilters">',
      '    <button type="button" class="tma-filter-chip is-active" data-trek-diff="All">All</button>',
      '    <button type="button" class="tma-filter-chip" data-trek-diff="Easy">Easy</button>',
      '    <button type="button" class="tma-filter-chip" data-trek-diff="Moderate">Moderate</button>',
      '    <button type="button" class="tma-filter-chip" data-trek-diff="Challenging">Challenging</button>',
      '    <button type="button" class="tma-filter-chip" data-trek-diff="Expedition">Expedition</button>',
      '  </div>',
      '  <div id="tmaTrekList"></div>',
      '</main>',

      // TAB 7B: VACATION PACKAGE DETAIL
      '<main class="tma-pane" data-tma-pane="vacation-detail">',
      '  <div class="tma-vac-hero-wrap">',
      '    <img class="tma-vac-hero-img" id="tmaVacDetImg" src="/images/circuit-goa.jpg" alt="Vacation Package">',
      '    <button type="button" class="tma-back-pill" id="tmaVacDetBackBtn" data-tma-tab="vacation-escape" style="position:absolute;top:12px;left:12px;">&larr; Packages</button>',
      '    <span class="tma-vac-badge-off" id="tmaVacDetBadge">5% OFF</span>',
      '  </div>',
      '  <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;">',
      '    <div>',
      '      <h2 id="tmaVacDetTitle" style="font-family:\'Cormorant Garamond\',Georgia,serif;font-size:26px;font-weight:700;color:#14171C;margin:0;">Andaman Paradise</h2>',
      '      <div id="tmaVacDetRating" style="font-size:12.5px;color:#9E6B30;font-weight:700;margin-top:2px;">&#9733; 4.8 (2.5k+ reviews)</div>',
      '    </div>',
      '    <div style="text-align:right;">',
      '      <div id="tmaVacDetPrice" style="font-size:22px;font-weight:800;color:#EA580C;">&#8377;18,500</div>',
      '      <div style="font-size:11px;color:#6E727B;">/person</div>',
      '    </div>',
      '  </div>',
      '  <div class="tma-vac-inc-grid" id="tmaVacDetInclusions"></div>',
      '  <div class="tma-planner-card" style="margin-bottom:14px;">',
      '    <div style="font-size:15px;font-weight:800;color:#14171C;margin-bottom:8px;">Package Highlights</div>',
      '    <div id="tmaVacDetHighlights" style="font-size:13px;color:#2B2F36;line-height:1.8;"></div>',
      '  </div>',
      '  <div class="tma-planner-card" style="margin-bottom:16px;">',
      '    <div style="font-size:14px;font-weight:800;color:#14171C;margin-bottom:6px;">Select Travel Date</div>',
      '    <input type="date" id="tmaVacDetDate" class="tma-auth-input" style="margin-bottom:12px;">',
      '    <div style="display:flex;justify-content:space-between;align-items:center;">',
      '      <div>',
      '        <div style="font-size:14px;font-weight:800;color:#14171C;">Number of Travelers</div>',
      '        <div id="tmaVacDetTotalTxt" style="font-size:12px;color:#1B5E44;font-weight:700;">Total: &#8377;37,000</div>',
      '      </div>',
      '      <div class="tma-vac-stepper">',
      '        <button type="button" class="tma-vac-step-btn" id="tmaVacStepMinus">-</button>',
      '        <strong id="tmaVacStepCount" style="font-size:15px;min-width:18px;text-align:center;">2</strong>',
      '        <button type="button" class="tma-vac-step-btn" id="tmaVacStepPlus">+</button>',
      '      </div>',
      '    </div>',
      '  </div>',
      '  <button type="button" class="tma-vac-orange-btn" id="tmaVacBookPkgBtn">Book This Package &rarr;</button>',
      '</main>',

      // TAB 7C: VACATION BOOKING FORM
      '<main class="tma-pane" data-tma-pane="vacation-booking">',
      '  <div class="tma-vac-nav">',
      '    <div style="display:flex;align-items:center;gap:10px;">',
      '      <button type="button" class="tma-back-pill" data-tma-tab="vacation-detail" style="padding:5px 11px;">&larr;</button>',
      '      <div>',
      '        <div style="font-size:19px;font-weight:800;">Vacation Booking</div>',
      '        <div style="font-size:11.5px;color:rgba(255,255,255,0.82);">Fill in the details to book your vacation package</div>',
      '      </div>',
      '    </div>',
      '  </div>',
      '  <div class="tma-planner-card">',
      '    <div id="tmaVacFormPkgSummary" style="background:#F7F5F0;border:1px solid #E2DDD3;border-radius:10px;padding:10px 12px;margin-bottom:12px;font-size:12.5px;font-weight:700;color:#14171C;"></div>',
      '    <div class="tma-auth-alert" id="tmaVacBookAlert"></div>',
      '    <form id="tmaVacBookingForm">',
      '      <div class="tma-auth-field"><label class="tma-auth-label" for="tmaVacFullName">Full Name *</label><input class="tma-auth-input" type="text" id="tmaVacFullName" placeholder="Enter your name" required></div>',
      '      <div class="tma-auth-field"><label class="tma-auth-label" for="tmaVacAge">Age *</label><input class="tma-auth-input" type="number" id="tmaVacAge" min="1" max="120" placeholder="Enter your age" required></div>',
      '      <div class="tma-auth-field"><label class="tma-auth-label" for="tmaVacPhone">Contact Number *</label><input class="tma-auth-input" type="tel" id="tmaVacPhone" placeholder="+91 9876543210" required></div>',
      '      <div class="tma-auth-field"><label class="tma-auth-label" for="tmaVacPeople">Number of People *</label><select class="tma-auth-input" id="tmaVacPeople"><option value="1">1 Person</option><option value="2" selected>2 People</option><option value="3">3 People</option><option value="4">4 People</option><option value="5">5 People</option><option value="6">6 People</option><option value="8">8 People</option></select></div>',
      '      <div class="tma-auth-field"><label class="tma-auth-label" for="tmaVacPickup">Pickup Address *</label><input class="tma-auth-input" type="text" id="tmaVacPickup" placeholder="Enter pickup address" required></div>',
      '      <div class="tma-auth-field"><label class="tma-auth-label" for="tmaVacDest">Destination *</label><input class="tma-auth-input" type="text" id="tmaVacDest" required></div>',
      '      <div class="tma-auth-field"><label class="tma-auth-label" for="tmaVacFormDate">Travel Date *</label><input class="tma-auth-input" type="date" id="tmaVacFormDate" required></div>',
      '      <div class="tma-auth-field"><label class="tma-auth-label" for="tmaVacSpecial">Special Requirements (Optional)</label><textarea class="tma-auth-input" id="tmaVacSpecial" rows="2" placeholder="Any special request..."></textarea></div>',
      '      <button type="submit" class="tma-vac-navy-btn" id="tmaVacConfirmBtn">Confirm Booking</button>',
      '    </form>',
      '  </div>',
      '</main>',

      // TAB 7D: BOOKING CONFIRMED SCREEN
      '<main class="tma-pane" data-tma-pane="vacation-confirmed">',
      '  <div class="tma-planner-card" style="text-align:center;padding:24px 18px;">',
      '    <div class="tma-vac-conf-check">&#10003;</div>',
      '    <h2 style="font-size:24px;font-weight:800;color:#14171C;margin-bottom:6px;">Booking Confirmed!</h2>',
      '    <p style="font-size:13px;color:#5C626D;margin:0 0 10px;">Your vacation booking has been successfully created.</p>',
      '    <div class="tma-vac-ref-box">',
      '      <div style="font-size:11px;font-weight:700;color:#5C626D;text-transform:uppercase;">Booking ID</div>',
      '      <div id="tmaVacConfRef" style="font-size:21px;font-weight:800;color:#0B2239;font-family:monospace;margin-top:2px;">TMVAC20260001</div>',
      '      <button type="button" id="tmaVacCopyRefBtn" style="margin-top:6px;background:none;border:none;color:#9E6B30;font-size:11.5px;font-weight:700;cursor:pointer;text-decoration:underline;">Copy Booking ID</button>',
      '    </div>',
      '    <div id="tmaVacConfDetails" style="text-align:left;font-size:13px;color:#14171C;background:#F7F5F0;border-radius:12px;padding:12px;line-height:1.8;margin-bottom:16px;"></div>',
      '    <button type="button" class="tma-vac-navy-btn" id="tmaVacViewTripsBtn" style="margin-bottom:10px;">View My Trips</button>',
      '    <button type="button" class="tma-back-pill" data-tma-tab="home" style="width:100%;justify-content:center;padding:12px;">Back to Home</button>',
      '  </div>',
      '</main>',

      // TAB 8 (DEDICATED PAGE): CAB SERVICE — PRIVATE CHAUFFEUR FLEET
      '<main class="tma-pane" data-tma-pane="cab-service">',
      '  <div class="tma-subpage-bar">',
      '    <button type="button" class="tma-back-pill" data-tma-tab="home">&larr; Back to Home</button>',
      '    <span class="tma-place-tag">Verified Fleet</span>',
      '  </div>',
      '  <div class="tma-offers-hero">',
      '    <div style="font-family:\'Cormorant Garamond\',Georgia,serif;font-size:24px;font-weight:700;">Private Cab &amp; Chauffeur Service</div>',
      '    <div style="font-size:12px;color:rgba(255,255,255,0.86);margin-top:4px;">Outstation, sightseeing &amp; airport transfers across India with verified drivers.</div>',
      '  </div>',
      '  <div id="tmaCabList"></div>',
      '</main>',

      // TAB 9 (DEDICATED PAGE): ALL POPULAR DESTINATIONS IN INDIA
      '<main class="tma-pane" data-tma-pane="popular-destinations">',
      '  <div class="tma-subpage-bar">',
      '    <button type="button" class="tma-back-pill" data-tma-tab="home">&larr; Back to Home</button>',
      '    <span class="tma-place-tag">All India</span>',
      '  </div>',
      '  <div class="tma-sec-head" style="margin-top:4px;">',
      '    <div><div class="tma-sec-title">Popular Destinations in India</div><div class="tma-sec-sub">Choose any destination to register your tour</div></div>',
      '  </div>',
      '  <div class="tma-filter-row" id="tmaDestFilters">',
      '    <button type="button" class="tma-filter-chip is-active" data-dest-cat="all">All</button>',
      '    <button type="button" class="tma-filter-chip" data-dest-cat="mountains">Mountains</button>',
      '    <button type="button" class="tma-filter-chip" data-dest-cat="beaches">Beaches</button>',
      '    <button type="button" class="tma-filter-chip" data-dest-cat="heritage">Heritage</button>',
      '    <button type="button" class="tma-filter-chip" data-dest-cat="spiritual">Spiritual</button>',
      '  </div>',
      '  <div id="tmaAllDestList"></div>',
      '</main>',

      // TAB: CAPTAIN DASHBOARD (Dedicated Phone-Login Cab Drivers Only)
      '<main class="tma-pane" data-tma-pane="captain">',
      '  <div class="tma-cap-hero">',
      '    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap;">',
      '      <div>',
      '        <div style="font-size:10px;text-transform:uppercase;letter-spacing:0.12em;color:#FBBF24;font-weight:800;">TripMozy Captain Desk · Cab Service Only</div>',
      '        <h2 style="font-family:\'Cormorant Garamond\',serif;font-size:24px;margin:3px 0 2px;color:#fff;" id="tmaCapDriverName">TripMozy Captain</h2>',
      '        <div style="font-size:12px;color:rgba(255,255,255,0.82);" id="tmaCapVehicleMeta">Loading vehicle &amp; phone...</div>',
      '      </div>',
      '      <button type="button" class="tma-cap-status-btn is-online" id="tmaCapStatusToggle">ONLINE · ACCEPTING</button>',
      '    </div>',
      '    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:12px;padding-top:10px;border-top:1px solid rgba(255,255,255,0.14);flex-wrap:wrap;">',
      '      <span style="font-size:11.5px;color:#E2E8F0;" id="tmaCapCancelBadge">Cancellations: 0 / 3</span>',
      '      <div style="display:flex;gap:8px;">',
      '        <button type="button" class="tma-pill-cta" id="tmaCapRefreshBtn" style="padding:6px 12px;font-size:11.5px;">&#8635; Refresh</button>',
      '        <button type="button" class="tma-pill-cta" id="tmaCapLogoutBtn" style="padding:6px 12px;font-size:11.5px;background:#FDF1F1;color:#9B2C2C;border-color:rgba(229,183,183,0.6);">Sign Out</button>',
      '      </div>',
      '    </div>',
      '  </div>',
      '  <div class="tma-auth-alert" id="tmaCapAlert"></div>',
      '  <div id="tmaCapActiveWrap"></div>',
      '  <div class="tma-sec-head" style="margin-top:14px;"><div><div class="tma-sec-title">Live Cab Requests</div><div class="tma-sec-sub">First driver to accept gets the ride</div></div></div>',
      '  <div id="tmaCapRequestsWrap"><div class="tma-cap-card" style="text-align:center;color:#767B84;font-size:13px;">Loading live cab requests...</div></div>',
      '  <div class="tma-sec-head" style="margin-top:16px;"><div><div class="tma-sec-title">Recent Rides</div></div></div>',
      '  <div id="tmaCapHistoryWrap"></div>',
      '</main>',

      // BOTTOM NAVIGATION
      '<nav class="tma-bottom-nav" id="tmaBottomNav" aria-label="App Navigation">',
      '  <button type="button" class="tma-nav-btn is-active" data-tma-tab="home"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 10.5 12 3l9 7.5V21a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/></svg><span>Home</span></button>',
      '  <button type="button" class="tma-nav-btn" data-tma-tab="trips"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/></svg><span>My Trips</span></button>',
      '  <button type="button" class="tma-nav-btn" data-tma-tab="offers"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/></svg><span>Offers</span></button>',
      '  <button type="button" class="tma-nav-btn" data-tma-tab="support"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 18v-6a9 9 0 0 1 18 0v6"/><path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z"/></svg><span>Support</span></button>',
      '  <button type="button" class="tma-nav-btn" data-tma-tab="more"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg><span>More</span></button>',
      '</nav>'
    ].join('\n');

    document.body.appendChild(shell);

    function getCustomerToken() {
      try {
        return window.sessionStorage.getItem('tm_customer_session_token') || window.localStorage.getItem('tm_customer_session_token') || '';
      } catch (_) { return ''; }
    }

    function getCaptainToken() {
      try {
        return window.sessionStorage.getItem('tm_captain_session_token') || window.localStorage.getItem('tm_captain_session_token') || window.sessionStorage.getItem('tm_vendor_session_token') || '';
      } catch (_) { return ''; }
    }

    function getCaptainVendorId() {
      try {
        return window.sessionStorage.getItem('tm_captain_vendor_id') || window.localStorage.getItem('tm_captain_vendor_id') || window.localStorage.getItem('tm_vendor_id') || '';
      } catch (_) { return ''; }
    }

    function hasCachedCaptainAuth() {
      try {
        return (window.sessionStorage.getItem('tm_captain_auth_ok') === '1' || window.localStorage.getItem('tm_captain_auth_ok') === '1') && Boolean(getCaptainToken()) && Boolean(getCaptainVendorId());
      } catch (_) { return false; }
    }

    function persistCaptainAuth(user, vendor, token) {
      try {
        window.sessionStorage.setItem('tm_captain_auth_ok', '1');
        window.localStorage.setItem('tm_captain_auth_ok', '1');
        if (token) {
          window.sessionStorage.setItem('tm_captain_session_token', token);
          window.localStorage.setItem('tm_captain_session_token', token);
          window.sessionStorage.setItem('tm_vendor_session_token', token);
        }
        if (vendor && vendor.id) {
          window.sessionStorage.setItem('tm_captain_vendor_id', vendor.id);
          window.localStorage.setItem('tm_captain_vendor_id', vendor.id);
          window.localStorage.setItem('tm_vendor_id', vendor.id);
          window.localStorage.setItem('tm_captain_vendor', JSON.stringify(vendor));
        }
        if (user) {
          window.localStorage.setItem('tm_captain_user', JSON.stringify(user));
        }
      } catch (_) {}
    }

    function clearCaptainAuth() {
      ['tm_captain_auth_ok', 'tm_captain_session_token', 'tm_captain_vendor_id', 'tm_captain_vendor', 'tm_captain_user', 'tm_vendor_session_token'].forEach(function (k) {
        try { window.sessionStorage.removeItem(k); } catch (_) {}
        try { window.localStorage.removeItem(k); } catch (_) {}
      });
    }

    function hasCachedCustomerAuth() {
      try {
        return (window.sessionStorage.getItem('tm_customer_auth_ok') === '1' && window.sessionStorage.getItem('tm_customer_role') === 'customer')
          || (window.localStorage.getItem('tm_customer_auth_ok') === '1' && window.localStorage.getItem('tm_customer_role') === 'customer');
      } catch (_) { return false; }
    }

    function persistCustomerAuth(user, role, token) {
      var finalRole = role || 'customer';
      try {
        window.sessionStorage.setItem('tm_customer_auth_ok', '1');
        window.localStorage.setItem('tm_customer_auth_ok', '1');
        window.sessionStorage.setItem('tm_customer_role', finalRole);
        window.localStorage.setItem('tm_customer_role', finalRole);
        if (token) {
          window.sessionStorage.setItem('tm_customer_session_token', token);
        }
        if (user) {
          var uJson = JSON.stringify(user);
          window.sessionStorage.setItem('tm_customer_user', uJson);
          window.localStorage.setItem('tm_customer_user', uJson);
        }
      } catch (_) {}
    }

    function clearCustomerAuth() {
      ['tm_customer_auth_ok', 'tm_customer_session_token', 'tm_customer_role', 'tm_customer_user'].forEach(function (k) {
        try { window.sessionStorage.removeItem(k); } catch (_) {}
        try { window.localStorage.removeItem(k); } catch (_) {}
      });
      clearCaptainAuth();
    }

    var SVG_PROFILE_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>';

    function hydrateUserProfile(user) {
      if (!user) return;
      var name = String(user.displayName || user.name || user.fullName || 'Traveler').trim();
      var first = name.split(/\s+/)[0] || 'Traveler';
      var initial = first.charAt(0).toUpperCase();
      var initEl = document.getElementById('tmaUserInitial');
      var lblEl = document.getElementById('tmaUserLabel');
      var greetEl = document.getElementById('tmaMoreGreeting');
      var logoutBtnEl = document.getElementById('tmaLogoutBtn');
      var moreProfBtn = document.getElementById('tmaMoreProfileBtn');
      if (initEl) initEl.innerHTML = SVG_PROFILE_ICON;
      if (lblEl) lblEl.textContent = first;
      if (greetEl) greetEl.textContent = 'Hello, ' + first + '!';
      if (logoutBtnEl) {
        logoutBtnEl.textContent = 'Sign Out of App →';
        logoutBtnEl.style.color = '#B91C1C';
        logoutBtnEl.style.borderColor = '#FECACA';
      }
      if (moreProfBtn) {
        var stTitle = document.getElementById('tmaMoreSettingsTitle');
        if (stTitle) stTitle.textContent = 'App Settings';
      }

      var setVal = function (id, val) { var el = document.getElementById(id); if (el) el.value = val || ''; };
      var setTxt = function (id, txt) { var el = document.getElementById(id); if (el) el.textContent = txt || ''; };
      setTxt('tmaProfHeroInitial', initial);
      setTxt('tmaProfHeroName', name);
      setTxt('tmaProfHeroEmail', user.email || '');
      setTxt('tmaProfHeroMeta', [user.phone || '', user.city || ''].filter(Boolean).join(' · ') || 'Signed In Member');
      setTxt('tmaMoreAccInitial', initial);
      setTxt('tmaMoreAccName', name);
      setTxt('tmaMoreAccEmail', user.email || '');
      setTxt('tmaMoreAccMeta', [user.phone || '', user.city || ''].filter(Boolean).join(' · ') || 'Verified TripMozy Account');
      var accCard = document.getElementById('tmaMoreAccountCard');
      if (accCard) accCard.style.display = 'block';
      setVal('tmaProfName', name);
      setVal('tmaProfEmail', user.email || '');
      setVal('tmaProfPhone', user.phone || '');
      setVal('tmaProfAddress', user.address || '');
      setVal('tmaProfCity', user.city || '');
    }

    function resetGuestProfileHeader() {
      var initEl = document.getElementById('tmaUserInitial');
      var lblEl = document.getElementById('tmaUserLabel');
      var greetEl = document.getElementById('tmaMoreGreeting');
      var logoutBtnEl = document.getElementById('tmaLogoutBtn');
      var moreProfBtn = document.getElementById('tmaMoreProfileBtn');
      if (initEl) initEl.innerHTML = SVG_PROFILE_ICON;
      if (lblEl) lblEl.textContent = 'Sign In';
      if (greetEl) greetEl.textContent = 'Hello, Traveler!';
      if (logoutBtnEl) {
        logoutBtnEl.textContent = 'Sign In to TripMozy →';
        logoutBtnEl.style.color = '#0D1B2A';
        logoutBtnEl.style.borderColor = '#CBD5E1';
      }
      if (moreProfBtn) {
        var stTitle = document.getElementById('tmaMoreSettingsTitle');
        if (stTitle) stTitle.textContent = 'App Settings';
      }
      var accCard = document.getElementById('tmaMoreAccountCard');
      if (accCard) accCard.style.display = 'none';
    }

    // Build Mandatory In-PWA Marketplace Sign-In Gate (matches Smart Hotel Booking Marketplace /login)
    var authGate = document.createElement('section');
    authGate.id = 'tmaAuthGate';
    authGate.setAttribute('aria-label', 'TripMozy App Sign In');
    authGate.innerHTML = [
      '<div class="tma-auth-hero">',
      '  <img src="/images/login-heritage.jpg" alt="TripMozy India Journeys">',
      '  <div class="tma-auth-hero-top">',
      '    <button type="button" class="tma-auth-pill" id="tmaAuthBackBtn">&larr; Back</button>',
      '    <div class="tma-auth-logo">Trip<span>Mozy</span></div>',
      '    <span style="width:60px;" aria-hidden="true"></span>',
      '  </div>',
      '</div>',
      '<div class="tma-auth-body">',
      '  <div class="tma-auth-tabs" role="tablist">',
      '    <button type="button" class="tma-auth-tab is-active" id="tmaAuthTabLogin">Sign In</button>',
      '    <button type="button" class="tma-auth-tab" id="tmaAuthTabSignup">Create Account</button>',
      '  </div>',
      '  <div class="tma-auth-alert" id="tmaAuthAlert"></div>',
      '  <div id="tmaAuthStep1">',
      '    <div class="tma-auth-badge" id="tmaAuthBadge">Returning Account</div>',
      '    <h1 class="tma-auth-h1" id="tmaAuthTitle">Sign in to TripMozy</h1>',
      '    <p class="tma-auth-sub" id="tmaAuthSub">Sign in once to unlock the TripMozy app, tour bookings, and escrow offers.</p>',
      '    <form id="tmaAuthForm">',
      '      <div id="tmaLoginFields">',
      '        <div class="tma-auth-field">',
      '          <label class="tma-auth-label" for="tmaSigninEmail">Email Address or Phone Number</label>',
      '          <input class="tma-auth-input" type="text" id="tmaSigninEmail" placeholder="yourname@gmail.com or +91 98765 43210" autocomplete="username" required>',
      '        </div>',
      '        <div class="tma-auth-field">',
      '          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">',
      '            <label class="tma-auth-label" for="tmaSigninPassword" style="margin-bottom:0;">Account Password</label>',
      '            <button type="button" id="tmaForgotPassBtn" style="background:none;border:none;padding:0;font-size:12px;font-weight:600;color:#7D5220;cursor:pointer;">Forgot / Reset Password</button>',
      '          </div>',
      '          <div class="tma-auth-pass-wrap">',
      '            <input class="tma-auth-input" type="password" id="tmaSigninPassword" placeholder="Enter account password" autocomplete="current-password" required>',
      '            <button type="button" class="tma-auth-eye" data-eye="tmaSigninPassword" aria-label="Toggle password">&#128065;</button>',
      '          </div>',
      '        </div>',
      '      </div>',
      '      <div id="tmaSignupFields" style="display:none;">',
      '        <div style="margin-bottom:12px;padding:9px 11px;background:#FFFBEB;border:1px solid #FCD34D;border-radius:4px;font-size:12px;color:#92400E;line-height:1.45;"><strong>Traveler Registration Only:</strong> Only Traveler accounts can be created in the app. Tour Operators &amp; Cab Captains: please create your account on the TripMozy website first, then sign in here with your registered email/phone and password.</div>',
      '        <div style="background:#F6EFE6;border:1px solid #DFCBB0;border-radius:8px;padding:10px 12px;margin-bottom:14px;font-size:12px;color:#5C4018;line-height:1.45;">',
      '          <strong>Traveler Account Only:</strong> Tour Operators &amp; Cab Captains create their accounts on the <button type="button" id="tmaWebSignupRedirect" style="background:none;border:none;padding:0;color:#0B2239;font-weight:800;text-decoration:underline;cursor:pointer;font-size:12px;">Auto Tour Planner website &rarr;</button>',
      '        </div>',
      '        <div class="tma-auth-field"><label class="tma-auth-label" for="tmaSignupName">Full Name</label><input class="tma-auth-input" type="text" id="tmaSignupName" placeholder="Your Full Name" autocomplete="name"></div>',
      '        <div class="tma-auth-field"><label class="tma-auth-label" for="tmaSignupEmail">Email Address</label><input class="tma-auth-input" type="email" id="tmaSignupEmail" placeholder="yourname@gmail.com" autocomplete="email"></div>',
      '        <div class="tma-auth-field"><label class="tma-auth-label" for="tmaSignupPhone">Mobile Phone Number</label><input class="tma-auth-input" type="tel" id="tmaSignupPhone" placeholder="+91 98765 43210" autocomplete="tel"></div>',
      '        <div class="tma-auth-field"><label class="tma-auth-label" for="tmaSignupPassword">Create Password (8+ chars)</label><div class="tma-auth-pass-wrap"><input class="tma-auth-input" type="password" id="tmaSignupPassword" placeholder="Minimum 8 characters" minlength="8" autocomplete="new-password"><button type="button" class="tma-auth-eye" data-eye="tmaSignupPassword" aria-label="Toggle password">&#128065;</button></div></div>',
      '        <div class="tma-auth-field"><label class="tma-auth-label" for="tmaSignupConfirm">Confirm Password</label><div class="tma-auth-pass-wrap"><input class="tma-auth-input" type="password" id="tmaSignupConfirm" placeholder="Re-enter password" minlength="8" autocomplete="new-password"><button type="button" class="tma-auth-eye" data-eye="tmaSignupConfirm" aria-label="Toggle password">&#128065;</button></div></div>',
      '      </div>',
      '      <button type="submit" class="tma-auth-btn" id="tmaAuthSubmitBtn">Sign In with Password</button>',
      '    </form>',
      '    <div style="text-align:center;margin-top:16px;font-size:12.5px;color:#767B84;" id="tmaAuthSwitchNote">',
      '      New to TripMozy? <button type="button" id="tmaQuickSwitchBtn" style="background:none;border:none;padding:0;color:#14171C;font-weight:700;text-decoration:underline;cursor:pointer;font-size:12.5px;">Create an account</button>',
      '    </div>',
      '  </div>',
      '  <div id="tmaAuthStep2" style="display:none;">',
      '    <div class="tma-auth-badge" id="tmaOtpBadge">Verification</div>',
      '    <h1 class="tma-auth-h1">Enter 6-Digit Code</h1>',
      '    <p class="tma-auth-sub" id="tmaOtpSubtitle">We sent a verification code to your email.</p>',
      '    <form id="tmaOtpForm">',
      '      <div class="tma-auth-otp-grid">',
      '        <input type="text" class="tma-auth-otp-box" maxlength="1" inputmode="numeric" pattern="[0-9]*" autocomplete="one-time-code">',
      '        <input type="text" class="tma-auth-otp-box" maxlength="1" inputmode="numeric" pattern="[0-9]*">',
      '        <input type="text" class="tma-auth-otp-box" maxlength="1" inputmode="numeric" pattern="[0-9]*">',
      '        <input type="text" class="tma-auth-otp-box" maxlength="1" inputmode="numeric" pattern="[0-9]*">',
      '        <input type="text" class="tma-auth-otp-box" maxlength="1" inputmode="numeric" pattern="[0-9]*">',
      '        <input type="text" class="tma-auth-otp-box" maxlength="1" inputmode="numeric" pattern="[0-9]*">',
      '      </div>',
      '      <button type="submit" class="tma-auth-btn" id="tmaOtpSubmitBtn">Verify &amp; Enter App</button>',
      '    </form>',
      '    <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:14px;">',
      '      <button type="button" id="tmaOtpBackBtn" style="background:none;border:none;color:#484E57;font-size:12.5px;font-weight:600;cursor:pointer;">&larr; Change Details</button>',
      '      <button type="button" id="tmaOtpResendBtn" style="background:none;border:none;color:#9E6B30;font-size:12.5px;font-weight:700;cursor:pointer;text-decoration:underline;">Resend OTP</button>',
      '    </div>',
      '  </div>',
      '  <div class="tma-auth-footer"><span>OTP &amp; Password Protected</span><span>TripMozy Escrow Standard</span></div>',
      '</div>'
    ].join('\n');
    document.body.appendChild(authGate);

    var resetModal = document.createElement('div');
    resetModal.id = 'tmaResetModal';
    resetModal.innerHTML = [
      '<div class="tma-reset-card">',
      '  <button type="button" id="tmaResetCloseBtn" style="position:absolute;top:10px;right:12px;background:none;border:none;font-size:22px;cursor:pointer;color:#767B84;">&times;</button>',
      '  <div class="tma-auth-badge">Account Recovery</div>',
      '  <h2 class="tma-auth-h1" style="font-size:24px;">Reset Password</h2>',
      '  <div class="tma-auth-alert" id="tmaResetAlert"></div>',
      '  <div id="tmaResetStepA">',
      '    <p class="tma-auth-sub">Enter your registered email to receive a 6-digit password reset code.</p>',
      '    <div class="tma-auth-field"><label class="tma-auth-label" for="tmaResetEmail">Registered Email</label><input class="tma-auth-input" type="email" id="tmaResetEmail" placeholder="yourname@gmail.com"></div>',
      '    <button type="button" class="tma-auth-btn" id="tmaSendResetBtn">Send 6-Digit Reset Code</button>',
      '  </div>',
      '  <div id="tmaResetStepB" style="display:none;">',
      '    <div class="tma-auth-field"><label class="tma-auth-label" for="tmaResetOtp">6-Digit Code</label><input class="tma-auth-input" type="text" id="tmaResetOtp" maxlength="6" placeholder="123456"></div>',
      '    <div class="tma-auth-field"><label class="tma-auth-label" for="tmaResetNewPass">New Password</label><input class="tma-auth-input" type="password" id="tmaResetNewPass" placeholder="Minimum 6 characters"></div>',
      '    <button type="button" class="tma-auth-btn" id="tmaConfirmResetBtn">Update Password</button>',
      '    <button type="button" id="tmaResetResendBtn" style="background:none;border:none;color:#9E6B30;font-size:12.5px;font-weight:700;margin-top:10px;cursor:pointer;text-decoration:underline;width:100%;text-align:center;">Resend OTP</button>',
      '  </div>',
      '</div>'
    ].join('\n');
    document.body.appendChild(resetModal);

    var showAuthAlert = function (msg, kind) {
      var al = document.getElementById('tmaAuthAlert');
      if (!al) return;
      if (!msg) {
        al.className = 'tma-auth-alert';
        al.textContent = '';
        return;
      }
      al.className = 'tma-auth-alert ' + (kind === 'success' ? 'is-success' : (kind === 'info' ? 'is-info' : 'is-error'));
      al.textContent = msg;
    };

    var activeTripCategory = 'all';
    var cachedMyTrips = [];

    function renderMyTripsList() {
      var listEl = document.getElementById('tmaMyTripsList');
      if (!listEl) return;
      var items = activeTripCategory === 'all'
        ? cachedMyTrips
        : cachedMyTrips.filter(function (t) { return t.category === activeTripCategory; });

      if (!items.length) {
        listEl.innerHTML = '<div style="background:#fff;border:1px solid #E2DDD3;border-radius:14px;padding:22px;text-align:center;color:#767B84;font-size:13px;">No bookings in this category yet. Choose a service from Home to book your trip.</div>';
        return;
      }

      listEl.innerHTML = items.map(function (t) {
        var catClass = t.category === 'cab' ? 'is-cab' : (t.category === 'travel' ? 'is-travel' : (t.category === 'vacation' ? 'is-vacation' : ''));
        var priceTxt = t.amountINR ? '₹' + Number(t.amountINR).toLocaleString('en-IN') : '';
        var canCancelVac = t.bookingType === 'vacation_package' && t.cancellable;
        return [
          '<article class="tma-trip-card">',
          '  <div class="tma-trip-top">',
          '    <span class="tma-trip-cat ' + catClass + '">' + esc(t.category) + ' · ' + esc(t.reference) + '</span>',
          '    <span class="tma-trip-status">' + esc(String(t.status || '').replace(/_/g, ' ')) + '</span>',
          '  </div>',
          '  <div style="font-size:15px;font-weight:700;color:#14171C;">' + esc(t.title) + '</div>',
          '  <div style="font-size:12px;color:#5C626D;margin-top:3px;">' + esc(t.subtitle || '') + '</div>',
          (t.partnerName ? '  <div style="font-size:12px;color:#1B5E44;font-weight:600;margin-top:4px;">Partner/Driver: ' + esc(t.partnerName) + '</div>' : ''),
          '  <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:10px;padding-top:8px;border-top:1px solid #F0ECE3;flex-wrap:wrap;">',
          '    <strong style="font-size:14px;color:#14171C;">' + esc(priceTxt) + '</strong>',
          '    <div style="display:flex;gap:6px;flex-wrap:wrap;">',
          (t.category === 'cab' ? '      <button type="button" class="tma-pill-cta is-amber" data-track-cab-id="' + esc(t.id) + '">Track My Cab</button>' : ''),
          '      <button type="button" class="tma-pill-cta" data-comp-ref="' + esc(t.reference) + '" style="background:#EFF6FF;color:#1D4ED8;">Companion</button>',
          (canCancelVac ? '      <button type="button" class="tma-pill-cta" data-cancel-vac-id="' + esc(t.id) + '" style="background:#FDF1F1;color:#9B2C2C;border:1px solid rgba(155,44,44,0.3);">Cancel Booking</button>' : ''),
          '      <a class="tma-pill-cta is-blue" href="' + esc(t.actionUrl || '/booking') + '">Details &rarr;</a>',
          '    </div>',
          '  </div>',
          '</article>'
        ].join('');
      }).join('');

      listEl.querySelectorAll('[data-track-cab-id]').forEach(function (tbtn) {
        tbtn.addEventListener('click', function () {
          openCabTrackingPane(tbtn.getAttribute('data-track-cab-id'));
        });
      });

      listEl.querySelectorAll('[data-comp-ref]').forEach(function (cbtn) {
        cbtn.addEventListener('click', function () {
          openCompanionPane(cbtn.getAttribute('data-comp-ref'));
        });
      });

      listEl.querySelectorAll('[data-cancel-vac-id]').forEach(function (cbtn) {
        cbtn.addEventListener('click', function () {
          var bid = cbtn.getAttribute('data-cancel-vac-id');
          if (!bid) return;
          cbtn.disabled = true;
          cbtn.textContent = 'Cancelling...';
          var tok = getCustomerToken();
          var hdrs = { 'Content-Type': 'application/json' };
          if (tok) hdrs['Authorization'] = 'Bearer ' + tok;
          fetch('/api/vacation-bookings/' + encodeURIComponent(bid) + '/cancel', {
            method: 'POST',
            headers: hdrs,
            credentials: 'same-origin',
            body: JSON.stringify({ reason: 'Cancelled by traveler from My Trips' })
          }).then(function () { loadMyTripsFeed(); }).catch(function () { cbtn.disabled = false; });
        });
      });
    }

    function renderGuestMyTripsCard() {
      var listEl = document.getElementById('tmaMyTripsList');
      if (!listEl) return;
      listEl.innerHTML = [
        '<div style="background:#FFFFFF;border:1px solid #E2DDD3;border-radius:16px;padding:24px 18px;text-align:center;box-shadow:0 6px 20px rgba(13,27,42,0.06);">',
        '  <div style="font-size:16px;font-weight:800;color:#0B2239;margin-bottom:6px;">Sign in to view My Trips</div>',
        '  <div style="font-size:13px;color:#5A6475;line-height:1.5;margin-bottom:14px;">Access your booked Cabs, Auto Tours, Travel Transfers &amp; Vacation Packages anytime.</div>',
        '  <button type="button" id="tmaMyTripsSignInBtn" class="tma-vac-orange-btn" style="width:100%;max-width:260px;margin:0 auto 10px;">Sign In / Create Account &rarr;</button>',
        '  <div><button type="button" id="tmaMyTripsRetryBtn" style="background:none;border:none;color:#1D4ED8;font-size:12px;font-weight:700;cursor:pointer;text-decoration:underline;">Already signed in? Refresh Trips</button></div>',
        '</div>'
      ].join('');
      var siBtn = document.getElementById('tmaMyTripsSignInBtn');
      if (siBtn) siBtn.addEventListener('click', function () { openSignInPage(); });
      var rtBtn = document.getElementById('tmaMyTripsRetryBtn');
      if (rtBtn) rtBtn.addEventListener('click', loadMyTripsFeed);
    }

    function loadMyTripsFeed() {
      var listEl = document.getElementById('tmaMyTripsList');
      var setCnt = function (id, val) { var el = document.getElementById(id); if (el) el.textContent = String(val || 0); };
      var tok = getCustomerToken();
      if (!isSessionAuthenticated && !tok) {
        cachedMyTrips = [];
        ['tmaCntAll', 'tmaCntCab', 'tmaCntTour', 'tmaCntTravel', 'tmaCntVac'].forEach(function (id) { setCnt(id, 0); });
        renderGuestMyTripsCard();
        return;
      }
      var hdrs = {};
      if (tok) hdrs['Authorization'] = 'Bearer ' + tok;
      if (listEl && !cachedMyTrips.length) {
        listEl.innerHTML = [
          '<div class="tma-skeleton" style="height:86px;margin-bottom:10px;"></div>',
          '<div class="tma-skeleton" style="height:86px;margin-bottom:10px;"></div>',
          '<div class="tma-skeleton" style="height:86px;"></div>'
        ].join('');
      }
      fetch('/api/customer/my-trips', { headers: hdrs, credentials: 'same-origin', cache: 'no-store' })
        .then(function (r) {
          if (r && (r.status === 401 || r.status === 403)) return { authRequired: true };
          if (!r || !r.ok) return { failed: true };
          return r.json();
        })
        .then(function (d) {
          if (d && d.authRequired) {
            cachedMyTrips = [];
            ['tmaCntAll', 'tmaCntCab', 'tmaCntTour', 'tmaCntTravel', 'tmaCntVac'].forEach(function (id) { setCnt(id, 0); });
            renderGuestMyTripsCard();
            return;
          }
          if (!d || !d.success || d.failed) {
            if (listEl) {
              listEl.innerHTML = [
                '<div style="background:#FFFFFF;border:1px solid #FECACA;border-radius:16px;padding:22px 18px;text-align:center;">',
                '  <div style="font-size:15px;font-weight:800;color:#991B1B;margin-bottom:6px;">Could not load your trips</div>',
                '  <div style="font-size:12.5px;color:#5A6475;margin-bottom:12px;">Please check your connection and try again.</div>',
                '  <button type="button" id="tmaMyTripsRetryBtn" class="tma-vac-navy-btn" style="max-width:200px;margin:0 auto;">Try Again</button>',
                '</div>'
              ].join('');
              var rtBtn2 = document.getElementById('tmaMyTripsRetryBtn');
              if (rtBtn2) rtBtn2.addEventListener('click', loadMyTripsFeed);
            }
            return;
          }
          cachedMyTrips = Array.isArray(d.trips) ? d.trips : [];
          try { window.localStorage.setItem('tm_pwa_offline_trips_v1', JSON.stringify(cachedMyTrips)); } catch (_) {}
          var c = d.counts || {};
          setCnt('tmaCntAll', c.all);
          setCnt('tmaCntCab', c.cab);
          setCnt('tmaCntTour', c.tour);
          setCnt('tmaCntTravel', c.travel);
          setCnt('tmaCntVac', c.vacation);
          renderMyTripsList();
          if (typeof renderHomeActiveTripBanner === 'function') renderHomeActiveTripBanner(cachedMyTrips);
          if (typeof window.tmRefreshPwa3D === 'function') window.tmRefreshPwa3D();
        })
        .catch(function () {
          try {
            var offlineTrips = JSON.parse(window.localStorage.getItem('tm_pwa_offline_trips_v1') || '[]');
            if (Array.isArray(offlineTrips) && offlineTrips.length) {
              cachedMyTrips = offlineTrips;
              setCnt('tmaCntAll', offlineTrips.length);
              renderMyTripsList();
              if (typeof renderHomeActiveTripBanner === 'function') renderHomeActiveTripBanner(offlineTrips);
              showTmaToast('Offline mode: showing cached trips');
              return;
            }
          } catch (_) {}
          if (listEl) {
            listEl.innerHTML = '<div style="background:#FFFFFF;border:1px solid #FECACA;border-radius:16px;padding:22px 18px;text-align:center;"><div style="font-size:14px;font-weight:700;color:#991B1B;margin-bottom:10px;">Unable to load trips right now.</div><button type="button" id="tmaMyTripsRetryBtn" class="tma-vac-navy-btn" style="max-width:180px;margin:0 auto;">Retry</button></div>';
            var rtBtn3 = document.getElementById('tmaMyTripsRetryBtn');
            if (rtBtn3) rtBtn3.addEventListener('click', loadMyTripsFeed);
          }
        });
    }

    function renderHomeActiveTripBanner(trips) {
      var box = document.getElementById('tmaHomeActiveTrip');
      if (!box) return;
      var active = (trips || []).find(function (t) {
        var st = String(t.status || '').toLowerCase();
        return st && st !== 'cancelled' && st !== 'completed';
      });
      if (!active) {
        box.style.display = 'none';
        box.innerHTML = '';
        return;
      }
      box.style.display = 'block';
      box.innerHTML = [
        '<div style="background:linear-gradient(135deg,#061D55 0%,#0B2D7A 100%);color:#FFFFFF;border-radius:16px;padding:13px 15px;display:flex;align-items:center;justify-content:space-between;gap:12px;box-shadow:0 8px 22px rgba(6,29,85,0.22);">',
        '  <div style="min-width:0;flex:1;">',
        '    <div style="font-size:10px;font-weight:800;letter-spacing:0.08em;text-transform:uppercase;color:#FCD34D;">Active / Upcoming Trip</div>',
        '    <div style="font-size:14px;font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:2px;">' + esc(active.title || active.destination || active.reference || 'TripMozy Booking') + '</div>',
        '    <div style="font-size:11.5px;color:rgba(255,255,255,0.82);margin-top:2px;">' + esc(active.reference || '') + ' · ' + esc(String(active.status || 'Active').replace(/_/g, ' ')) + '</div>',
        '  </div>',
        '  <button type="button" data-tma-tab="trips" style="padding:8px 13px;border-radius:999px;border:none;background:#FF7900;color:#FFFFFF;font-size:12px;font-weight:800;cursor:pointer;white-space:nowrap;">View Trip &rarr;</button>',
        '</div>'
      ].join('');
    }

    var captainPollTimer = null;
    var activeCaptainState = { user: null, vendor: null, online: true };

    function showCaptainAlert(msg, kind) {
      var el = document.getElementById('tmaCapAlert');
      if (!el) return;
      if (!msg) { el.className = 'tma-auth-alert'; el.textContent = ''; return; }
      el.className = 'tma-auth-alert ' + (kind === 'success' ? 'is-success' : 'is-error');
      el.textContent = msg;
    }

    function captainApiFetch(path, options) {
      var tok = getCaptainToken();
      var hdrs = Object.assign({}, (options && options.headers) || {});
      if (tok) hdrs['Authorization'] = 'Bearer ' + tok;
      return fetch(path, Object.assign({}, options || {}, { headers: hdrs, credentials: 'same-origin', cache: 'no-store' }))
        .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, status: r.status, d: d }; }); });
    }

    function renderCaptainDashboard(feed) {
      var dp = (feed && feed.driverProfile) || {};
      var vid = dp.id || dp.vendorId || getCaptainVendorId();
      var nmEl = document.getElementById('tmaCapDriverName');
      var metaEl = document.getElementById('tmaCapVehicleMeta');
      var togBtn = document.getElementById('tmaCapStatusToggle');
      var canEl = document.getElementById('tmaCapCancelBadge');

      var displayName = dp.contactPerson || dp.driverName || dp.businessName || (activeCaptainState.vendor && activeCaptainState.vendor.businessName) || (activeCaptainState.user && activeCaptainState.user.displayName) || 'TripMozy Captain';
      var phoneStr = dp.contactPhone || dp.phone || (activeCaptainState.user && activeCaptainState.user.phone) || '';
      if (nmEl) nmEl.textContent = displayName;
      if (metaEl) metaEl.textContent = [dp.vehicleType || 'Cab', dp.vehicleNumber || '', phoneStr].filter(Boolean).join(' · ');

      activeCaptainState.online = dp.isDriverOnline !== false;
      if (togBtn) {
        togBtn.className = 'tma-cap-status-btn ' + (activeCaptainState.online ? 'is-online' : 'is-offline');
        togBtn.textContent = activeCaptainState.online ? 'ONLINE · ACCEPTING' : 'OFFLINE · PAUSED';
      }
      if (canEl) {
        var cCnt = Number(dp.cancelCount || 0);
        var cMax = Number(dp.cancelLimit || 3);
        canEl.textContent = 'Cancellations: ' + cCnt + ' / ' + cMax + (dp.isCancelBlocked ? ' (Limit Reached)' : '');
      }

      var activeWrap = document.getElementById('tmaCapActiveWrap');
      var activeRides = (feed && Array.isArray(feed.activeRides)) ? feed.activeRides : [];
      if (activeWrap) {
        if (!activeRides.length) {
          activeWrap.innerHTML = '';
        } else {
          activeWrap.innerHTML = '<div class="tma-sec-head" style="margin-top:4px;"><div><div class="tma-sec-title">Active Assigned Ride</div></div></div>' +
            activeRides.map(function (r) {
              var fareAmt = Number(r.estimatedFareINR || r.fareINR || 0);
              var nextAction = r.status === 'accepted' ? { status: 'navigating_to_pickup', label: 'Navigate to Pickup' }
                : r.status === 'navigating_to_pickup' ? { status: 'arrived_at_pickup', label: 'Arrived at Pickup' }
                : r.status === 'arrived_at_pickup' ? { status: 'in_progress', label: 'Start Ride' }
                : r.status === 'in_progress' ? { status: 'navigating_to_destination', label: 'Navigate to Destination' }
                : { status: 'completed', label: 'Complete Ride' };
              var canCancel = !dp.isCancelBlocked;
              return [
                '<article class="tma-cap-card" style="border-color:#0B2239;background:#F8FAFC;">',
                '  <div class="tma-trip-top"><span class="tma-trip-cat is-cab">CAB · ' + esc(r.rideReference || r.id) + '</span><span class="tma-trip-status">' + esc(String(r.status || '').replace(/_/g, ' ')) + '</span></div>',
                '  <div style="font-size:14px;font-weight:800;color:#14171C;">' + esc(r.pickupAddress) + ' &rarr; ' + esc(r.destinationAddress) + '</div>',
                '  <div style="font-size:12px;color:#484E57;margin-top:4px;">Distance: <strong>' + Number(r.distanceKm || 0).toFixed(1) + ' km</strong> · Fare: <strong>&#8377;' + fareAmt.toLocaleString('en-IN') + '</strong></div>',
                '  <div style="font-size:12px;color:#484E57;margin-top:3px;">Customer: <strong>' + esc(r.customerName || 'Traveler') + '</strong> · ' + esc(r.customerPhone || '') + '</div>',
                '  <button type="button" class="tma-cap-step-btn" data-cap-transition="' + esc(r.id) + '" data-next-status="' + esc(nextAction.status) + '">' + esc(nextAction.label) + ' &rarr;</button>',
                '  <button type="button" class="tma-pill-cta" style="width:100%;justify-content:center;margin-top:8px;" data-cap-gps="1">Share Live GPS to Passenger</button>',
                (canCancel ? '  <button type="button" class="tma-cap-reject" style="width:100%;margin-top:8px;" data-cap-cancel="' + esc(r.id) + '">Cancel Ride</button>' : ''),
                '</article>'
              ].join('');
            }).join('');
        }
      }

      var reqWrap = document.getElementById('tmaCapRequestsWrap');
      var incoming = (feed && Array.isArray(feed.incomingRequests)) ? feed.incomingRequests : [];
      if (reqWrap) {
        if (!incoming.length) {
          reqWrap.innerHTML = '<div class="tma-cap-card" style="text-align:center;color:#767B84;font-size:13px;">' + (activeCaptainState.online ? 'No pending Cab Service requests right now. Auto-refreshing every 4 seconds...' : 'You are currently Offline. Switch Online to receive Cab requests.') + '</div>';
        } else {
          reqWrap.innerHTML = incoming.map(function (r) {
            var fareAmt = Number(r.estimatedFareINR || r.fareINR || 0);
            return [
              '<article class="tma-cap-card">',
              '  <div class="tma-trip-top"><span class="tma-trip-cat is-cab">CAB REQUEST · ' + esc(r.rideReference || r.id) + '</span><strong style="font-size:15px;color:#1B5E44;">&#8377;' + fareAmt.toLocaleString('en-IN') + '</strong></div>',
              '  <div style="font-size:13.5px;font-weight:700;color:#14171C;margin-bottom:4px;">Pickup: ' + esc(r.pickupAddress) + '</div>',
              '  <div style="font-size:13.5px;font-weight:700;color:#14171C;margin-bottom:6px;">Destination: ' + esc(r.destinationAddress) + '</div>',
              '  <div style="font-size:12px;color:#5A5F68;">Distance: <strong>' + Number(r.distanceKm || 0).toFixed(1) + ' km</strong> · Passenger: <strong>' + esc(r.customerName || 'Customer') + '</strong> (' + esc(r.customerPhone || 'N/A') + ')</div>',
              '  <div class="tma-cap-btn-row">',
              '    <button type="button" class="tma-cap-accept" data-cap-accept="' + esc(r.id) + '">Accept Ride</button>',
              '    <button type="button" class="tma-cap-reject" data-cap-reject="' + esc(r.id) + '">Reject</button>',
              '  </div>',
              '</article>'
            ].join('');
          }).join('');
        }
      }

      var histWrap = document.getElementById('tmaCapHistoryWrap');
      if (histWrap) {
        var combinedHist = ((feed && feed.completedRides) || []).concat((feed && feed.cancelledRides) || []).slice(0, 6);
        if (!combinedHist.length) {
          histWrap.innerHTML = '<div class="tma-cap-card" style="text-align:center;color:#767B84;font-size:12.5px;">No completed or cancelled cab rides yet.</div>';
        } else {
          histWrap.innerHTML = combinedHist.map(function (r) {
            var fareAmt = Number(r.estimatedFareINR || r.fareINR || 0);
            return '<div class="tma-cap-card" style="padding:11px 13px;"><div class="tma-trip-top"><span class="tma-trip-cat is-cab">' + esc(r.rideReference || r.id) + '</span><span class="tma-trip-status">' + esc(r.status) + '</span></div><div style="font-size:12.5px;font-weight:700;color:#14171C;">' + esc(r.pickupAddress) + ' &rarr; ' + esc(r.destinationAddress) + '</div><div style="font-size:11.5px;color:#5A5F68;margin-top:2px;">' + Number(r.distanceKm || 0).toFixed(1) + ' km · &#8377;' + fareAmt.toLocaleString('en-IN') + '</div></div>';
          }).join('');
        }
      }

      shell.querySelectorAll('[data-cap-accept]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var rid = btn.getAttribute('data-cap-accept');
          btn.disabled = true; btn.textContent = 'Accepting...';
          showCaptainAlert('');
          captainApiFetch('/api/vendor/cab-rides/' + encodeURIComponent(rid) + '/accept?vendorId=' + encodeURIComponent(vid), { method: 'POST' })
            .then(function (res) {
              if (!res.ok) {
                var card = btn.closest('.tma-cap-card');
                if (card) card.remove();
                showCaptainAlert(((res.d && res.d.error) || 'Ride already accepted') + ' — removed automatically.', 'error');
              } else {
                showCaptainAlert('Ride accepted! Navigate to pickup location.', 'success');
              }
              loadCaptainFeed();
            }).catch(function () { btn.disabled = false; });
        });
      });

      shell.querySelectorAll('[data-cap-reject]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var rid = btn.getAttribute('data-cap-reject');
          btn.disabled = true; btn.textContent = 'Skipping...';
          captainApiFetch('/api/vendor/cab-rides/' + encodeURIComponent(rid) + '/reject?vendorId=' + encodeURIComponent(vid), { method: 'POST' })
            .then(function () { loadCaptainFeed(); })
            .catch(function () { btn.disabled = false; });
        });
      });

      shell.querySelectorAll('[data-cap-transition]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var rid = btn.getAttribute('data-cap-transition');
          var nextSt = btn.getAttribute('data-next-status');
          btn.disabled = true;
          captainApiFetch('/api/vendor/cab-rides/' + encodeURIComponent(rid) + '/transition?vendorId=' + encodeURIComponent(vid), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status: nextSt })
          }).then(function (res) {
            if (!res.ok) showCaptainAlert((res.d && res.d.error) || 'Status update failed', 'error');
            else showCaptainAlert('Ride status updated to ' + nextSt.replace(/_/g, ' '), 'success');
            loadCaptainFeed();
          }).catch(function () { btn.disabled = false; });
        });
      });

      shell.querySelectorAll('[data-cap-gps]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          if (!navigator.geolocation) { showCaptainAlert('GPS not available on this device.', 'error'); return; }
          btn.disabled = true; btn.textContent = 'Sending GPS...';
          navigator.geolocation.getCurrentPosition(function (pos) {
            captainApiFetch('/api/vendor/driver/location?vendorId=' + encodeURIComponent(vid), {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ lat: pos.coords.latitude, lng: pos.coords.longitude })
            }).then(function (res) {
              if (!res.ok) showCaptainAlert((res.d && res.d.error) || 'Failed to share GPS', 'error');
              else showCaptainAlert('Live GPS shared with passenger!', 'success');
              btn.disabled = false; btn.textContent = 'Share Live GPS to Passenger';
            }).catch(function () { btn.disabled = false; });
          }, function (err) {
            showCaptainAlert('GPS error: ' + err.message, 'error');
            btn.disabled = false; btn.textContent = 'Share Live GPS to Passenger';
          }, { enableHighAccuracy: true, timeout: 8000 });
        });
      });

      shell.querySelectorAll('[data-cap-cancel]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var rid = btn.getAttribute('data-cap-cancel');
          var reason = window.prompt('Reason for cancelling this cab ride:', 'Driver unavailable / traffic issue');
          if (!reason) return;
          btn.disabled = true;
          captainApiFetch('/api/vendor/cab-rides/' + encodeURIComponent(rid) + '/cancel?vendorId=' + encodeURIComponent(vid), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ reason: reason })
          }).then(function (res) {
            if (!res.ok) showCaptainAlert((res.d && res.d.error) || 'Cancellation blocked', 'error');
            else showCaptainAlert('Ride cancelled and logged.', 'success');
            loadCaptainFeed();
          }).catch(function () { btn.disabled = false; });
        });
      });
    }

    function loadCaptainFeed() {
      var vid = getCaptainVendorId();
      if (!vid || !getCaptainToken()) return;
      captainApiFetch('/api/vendor/cab-feed?vendorId=' + encodeURIComponent(vid))
        .then(function (res) {
          if (res.ok && res.d && res.d.success) {
            renderCaptainDashboard(res.d);
          } else if (res.status === 401 || res.status === 403) {
            performCustomerLogout();
          }
        }).catch(function () {});
    }

    var isSessionAuthenticated = false;
    var unlockCaptainMode = function (user, vendor, token) {
      isSessionAuthenticated = true;
      activeCaptainState.user = user;
      activeCaptainState.vendor = vendor;
      persistCaptainAuth(user, vendor, token);
      window.location.href = '/captain-dashboard';
    };

    var unlockApp = function (user, role, token) {
      isSessionAuthenticated = true;
      document.body.classList.remove('tm-captain-mode');
      if (captainPollTimer) { clearInterval(captainPollTimer); captainPollTimer = null; }
      persistCustomerAuth(user, role || 'customer', token);
      hydrateUserProfile(user);
      var heroSi = document.getElementById('tmaTripsHeroSignInBtn');
      if (heroSi) heroSi.style.display = 'none';
      document.body.classList.remove('tm-pwa-auth-locked');
      loadMyTripsFeed();
      if (typeof syncServerWishlistOnLogin === 'function') syncServerWishlistOnLogin();
    };

    var openSignInPage = function () {
      document.body.classList.add('tm-pwa-auth-locked');
      var step1 = document.getElementById('tmaAuthStep1');
      var step2 = document.getElementById('tmaAuthStep2');
      if (step1) step1.style.display = 'block';
      if (step2) step2.style.display = 'none';
      showAuthAlert('');
    };

    var setGuestState = function (preserveAuthGate) {
      isSessionAuthenticated = false;
      clearCustomerAuth();
      resetGuestProfileHeader();
      var heroSi = document.getElementById('tmaTripsHeroSignInBtn');
      if (heroSi) heroSi.style.display = 'inline-flex';
      if (!preserveAuthGate) {
        document.body.classList.remove('tm-pwa-auth-locked');
      }
    };

    var lockApp = function () {
      clearCustomerAuth();
      resetGuestProfileHeader();
      openSignInPage();
    };

    // Initial state: show Profile pill if logged in, or Sign In button cleanly on top right until tapped
    if (hasCachedCustomerAuth()) {
      try {
        var cachedU = JSON.parse(window.sessionStorage.getItem('tm_customer_user') || window.localStorage.getItem('tm_customer_user') || 'null');
        if (cachedU) hydrateUserProfile(cachedU);
      } catch (_) {}
    } else {
      resetGuestProfileHeader();
    }

    (function initAuthHandlers() {
      var mode = 'login';
      var signupRole = 'customer';
      var challengeToken = '';
      var pendingMfaToken = '';
      var activeId = '';
      var activeRole = 'customer';
      var pendingPwd = '';
      var lastOtpReqPayload = null;
      var lastAdminMfaCreds = null;

      function startResendCooldown(btn, label) {
        if (!btn) return;
        var sec = 45;
        if (btn._cdTimer) clearInterval(btn._cdTimer);
        btn.disabled = true;
        btn.style.opacity = '0.55';
        btn.textContent = label + ' (' + sec + 's)';
        btn._cdTimer = setInterval(function () {
          sec -= 1;
          if (sec <= 0) {
            clearInterval(btn._cdTimer);
            btn._cdTimer = null;
            btn.disabled = false;
            btn.style.opacity = '1';
            btn.textContent = label;
          } else {
            btn.textContent = label + ' (' + sec + 's)';
          }
        }, 1000);
      }

      var tabLogin = document.getElementById('tmaAuthTabLogin');
      var tabSignup = document.getElementById('tmaAuthTabSignup');
      var badge = document.getElementById('tmaAuthBadge');
      var title = document.getElementById('tmaAuthTitle');
      var sub = document.getElementById('tmaAuthSub');
      var loginFields = document.getElementById('tmaLoginFields');
      var signupFields = document.getElementById('tmaSignupFields');
      var submitBtn = document.getElementById('tmaAuthSubmitBtn');
      var switchNote = document.getElementById('tmaAuthSwitchNote');

      var setMode = function (next) {
        mode = next;
        showAuthAlert('');
        if (next === 'login') {
          tabLogin.classList.add('is-active');
          tabSignup.classList.remove('is-active');
          badge.textContent = 'Returning Account';
          title.textContent = 'Sign in to TripMozy';
          sub.textContent = 'Sign in once to unlock the TripMozy app, tour bookings, and escrow offers.';
          loginFields.style.display = 'block';
          signupFields.style.display = 'none';
          document.getElementById('tmaSigninEmail').required = true;
          document.getElementById('tmaSigninPassword').required = true;
          document.getElementById('tmaSignupName').required = false;
          document.getElementById('tmaSignupEmail').required = false;
          document.getElementById('tmaSignupPhone').required = false;
          document.getElementById('tmaSignupPassword').required = false;
          document.getElementById('tmaSignupConfirm').required = false;
          submitBtn.textContent = 'Sign In with Password';
          switchNote.innerHTML = 'New to TripMozy? <button type="button" id="tmaQuickSwitchBtn" style="background:none;border:none;padding:0;color:#14171C;font-weight:700;text-decoration:underline;cursor:pointer;font-size:12.5px;">Create a Traveler account</button>';
        } else {
          tabSignup.classList.add('is-active');
          tabLogin.classList.remove('is-active');
          badge.textContent = 'Traveler Registration';
          title.textContent = 'Create Traveler Account';
          sub.textContent = 'Create your TripMozy Traveler account with a secure password and 6-digit email verification code.';
          loginFields.style.display = 'none';
          signupFields.style.display = 'block';
          document.getElementById('tmaSigninEmail').required = false;
          document.getElementById('tmaSigninPassword').required = false;
          document.getElementById('tmaSignupName').required = true;
          document.getElementById('tmaSignupEmail').required = true;
          document.getElementById('tmaSignupPhone').required = true;
          document.getElementById('tmaSignupPassword').required = true;
          document.getElementById('tmaSignupConfirm').required = true;
          submitBtn.textContent = 'Register Traveler & Send Code';
          switchNote.innerHTML = 'Already registered? <button type="button" id="tmaQuickSwitchBtn" style="background:none;border:none;padding:0;color:#14171C;font-weight:700;text-decoration:underline;cursor:pointer;font-size:12.5px;">Sign in here</button>';
        }
        var qBtn = document.getElementById('tmaQuickSwitchBtn');
        if (qBtn) qBtn.addEventListener('click', function () { setMode(mode === 'login' ? 'signup' : 'login'); });
      };

      if (tabLogin) tabLogin.addEventListener('click', function () { setMode('login'); });
      if (tabSignup) tabSignup.addEventListener('click', function () { setMode('signup'); });
      var qBtnInit = document.getElementById('tmaQuickSwitchBtn');
      if (qBtnInit) qBtnInit.addEventListener('click', function () { setMode('signup'); });

      var webSignupRedirect = document.getElementById('tmaWebSignupRedirect');
      if (webSignupRedirect) webSignupRedirect.addEventListener('click', function () {
        try { window.sessionStorage.setItem('tm_pwa_force_web', '1'); } catch (_) {}
        window.location.href = '/login?mode=signup';
      });

      authGate.querySelectorAll('[data-eye]').forEach(function (eye) {
        eye.addEventListener('click', function () {
          var inp = document.getElementById(eye.getAttribute('data-eye'));
          if (inp) inp.type = inp.type === 'password' ? 'text' : 'password';
        });
      });

      var otpInputs = authGate.querySelectorAll('.tma-auth-otp-box');
      otpInputs.forEach(function (box, idx) {
        box.addEventListener('input', function () {
          box.value = box.value.replace(/\D/g, '').slice(0, 1);
          if (box.value && idx < otpInputs.length - 1) otpInputs[idx + 1].focus();
        });
        box.addEventListener('keydown', function (ev) {
          if (ev.key === 'Backspace' && !box.value && idx > 0) otpInputs[idx - 1].focus();
        });
      });


      var backGateBtn = document.getElementById('tmaAuthBackBtn');
      if (backGateBtn) backGateBtn.addEventListener('click', function () {
        document.body.classList.remove('tm-pwa-auth-locked');
      });

      var userPill = document.getElementById('tmaUserPill');
      if (userPill) userPill.addEventListener('click', function (e) {
        e.preventDefault();
        if (hasCachedCaptainAuth() && getCaptainToken()) {
          window.location.href = '/captain-dashboard';
        } else if (isSessionAuthenticated || hasCachedCustomerAuth()) {
          setTab('more');
        } else {
          openSignInPage();
        }
      });

      var moreProfBtn = document.getElementById('tmaMoreProfileBtn');
      if (moreProfBtn) moreProfBtn.addEventListener('click', function () {
        if (typeof renderAppSettingsPane === 'function') renderAppSettingsPane();
        setTab('app-settings');
      });

      var brandLink = document.getElementById('tmaBrandLink');
      if (brandLink) brandLink.addEventListener('click', function (e) {
        e.preventDefault();
        setTab('home');
      });

      var authForm = document.getElementById('tmaAuthForm');
      if (authForm) {
        authForm.addEventListener('submit', function (e) {
          e.preventDefault();
          showAuthAlert('');
          if (mode === 'login') {
            var em = (document.getElementById('tmaSigninEmail').value || '').trim();
            var pw = document.getElementById('tmaSigninPassword').value || '';
            var emDigits = em.replace(/\D/g, '');
            if (!em || (!em.includes('@') && emDigits.length < 10)) { showAuthAlert('Please enter your registered email address or 10-digit phone number', 'error'); return; }
            if (!pw) { showAuthAlert('Please enter your account password', 'error'); return; }
            var isAdm = em.toLowerCase() === 'tripmozy@gmail.com' || em.toLowerCase() === 'admin@tripmozy.com';
            submitBtn.disabled = true;
            submitBtn.textContent = 'Authenticating...';
            lastAdminMfaCreds = isAdm ? { identifier: em, email: em, password: pw } : null;
            fetch(isAdm ? '/api/auth/admin-login' : '/api/auth/login', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              credentials: 'same-origin',
              body: JSON.stringify({ identifier: em, email: em, password: pw })
            }).then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
              .then(function (res) {
                var d = res.d || {};
                if (res.ok && d.mfaRequired && d.mfaToken) {
                  pendingMfaToken = d.mfaToken;
                  activeRole = 'admin';
                  activeId = d.identifier || em;
                  document.getElementById('tmaAuthStep1').style.display = 'none';
                  document.getElementById('tmaAuthStep2').style.display = 'block';
                  document.getElementById('tmaOtpBadge').textContent = 'Executive 2FA';
                  document.getElementById('tmaOtpSubtitle').textContent = 'Enter the 6-digit verification code sent to ' + activeId + '.';
                  otpInputs.forEach(function (b) { b.value = ''; });
                  if (otpInputs[0]) otpInputs[0].focus();
                  startResendCooldown(document.getElementById('tmaOtpResendBtn'), 'Resend OTP');
                  return;
                }
                if (res.ok && (d.success || d.role)) {
                  var rRole = d.role || (d.user && d.user.role) || 'customer';
                  var tok = d.token || d.sessionToken || '';
                  if (rRole === 'admin') {
                    if (tok) window.sessionStorage.setItem('tm_admin_session_token', tok);
                    window.location.href = d.redirectUrl || '/admin';
                    return;
                  }
                  if (d.isCaptain || rRole === 'captain' || (d.vendor && d.vendor.accountScope === 'cab_only')) {
                    unlockCaptainMode(d.user, d.vendor, tok);
                    return;
                  }
                  if (rRole === 'vendor') {
                    if (tok) window.sessionStorage.setItem('tm_vendor_session_token', tok);
                    if (d.vendor && d.vendor.id) {
                      window.localStorage.setItem('tm_vendor_id', d.vendor.id);
                    }
                    window.location.href = d.redirectUrl || '/partner/dashboard';
                    return;
                  }
                  unlockApp(d.user || { displayName: em.split('@')[0], email: em }, 'customer', tok);
                  return;
                }
                showAuthAlert(d.error || 'Invalid email or password', 'error');
              })
              .catch(function (err) { showAuthAlert('Login error: ' + err.message, 'error'); })
              .finally(function () {
                submitBtn.disabled = false;
                if (mode === 'login') submitBtn.textContent = 'Sign In with Password';
              });
          } else {
            var nm = (document.getElementById('tmaSignupName').value || '').trim();
            var sem = (document.getElementById('tmaSignupEmail').value || '').trim();
            var sph = (document.getElementById('tmaSignupPhone').value || '').trim();
            var spw = document.getElementById('tmaSignupPassword').value || '';
            var scf = document.getElementById('tmaSignupConfirm').value || '';
            if (!nm) { showAuthAlert('Please enter your full name', 'error'); return; }
            if (!sem || !sem.includes('@')) { showAuthAlert('Please enter a valid email address', 'error'); return; }
            if (!sph || sph.replace(/\D/g, '').length < 10) { showAuthAlert('Please enter a valid 10-digit mobile number', 'error'); return; }
            if (spw.trim().length < 8) { showAuthAlert('Password must be at least 8 characters', 'error'); return; }
            if (spw !== scf) { showAuthAlert('Passwords do not match', 'error'); return; }
            pendingPwd = spw.trim();
            submitBtn.disabled = true;
            submitBtn.textContent = 'Sending code to email...';
            var signupPayload = {
              mode: 'signup',
              role: 'customer',
              name: nm,
              fullName: nm,
              email: sem,
              phone: sph,
              identifier: sem,
              password: pendingPwd,
              businessName: null
            };
            lastOtpReqPayload = signupPayload;
            lastAdminMfaCreds = null;
            fetch('/api/auth/send-otp', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              credentials: 'same-origin',
              body: JSON.stringify(signupPayload)
            }).then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
              .then(function (res) {
                var d = res.d || {};
                if (!res.ok) { showAuthAlert(d.error || 'Could not send verification code', 'error'); return; }
                challengeToken = d.challengeToken || '';
                pendingMfaToken = '';
                activeId = d.identifier || sem;
                activeRole = d.role || signupRole;
                document.getElementById('tmaOtpBadge').textContent = activeRole === 'vendor' ? 'Partner Verification' : 'Traveler Verification';
                document.getElementById('tmaOtpSubtitle').textContent = 'Enter the 6-digit code sent to ' + activeId + '.';
                document.getElementById('tmaAuthStep1').style.display = 'none';
                document.getElementById('tmaAuthStep2').style.display = 'block';
                otpInputs.forEach(function (b) { b.value = ''; });
                if (otpInputs[0]) otpInputs[0].focus();
                startResendCooldown(document.getElementById('tmaOtpResendBtn'), 'Resend OTP');
              })
              .catch(function (err) { showAuthAlert(err.message || 'Verification error', 'error'); })
              .finally(function () {
                submitBtn.disabled = false;
                if (mode === 'signup') submitBtn.textContent = 'Register & Send Verification Code';
              });
          }
        });
      }

      var otpForm = document.getElementById('tmaOtpForm');
      if (otpForm) {
        otpForm.addEventListener('submit', function (e) {
          e.preventDefault();
          var code = Array.from(otpInputs).map(function (b) { return b.value.trim(); }).join('');
          if (code.length !== 6) { showAuthAlert('Please enter all 6 verification digits', 'error'); return; }
          var otpBtn = document.getElementById('tmaOtpSubmitBtn');
          otpBtn.disabled = true;
          otpBtn.textContent = 'Verifying...';
          var url = pendingMfaToken ? '/api/auth/admin-mfa-verify' : '/api/auth/verify-otp';
          var body = pendingMfaToken
            ? { mfaToken: pendingMfaToken, otpCode: code }
            : { identifier: activeId, otpCode: code, role: activeRole, challengeToken: challengeToken, password: pendingPwd || undefined };
          fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify(body)
          }).then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
            .then(function (res) {
              var d = res.d || {};
              if (!res.ok) { showAuthAlert(d.error || 'Invalid or expired verification code', 'error'); return; }
              pendingPwd = '';
              pendingMfaToken = '';
              var tok = d.token || d.sessionToken || '';
              if (d.role === 'admin') {
                if (tok) window.sessionStorage.setItem('tm_admin_session_token', tok);
                window.location.href = d.redirectUrl || '/admin';
                return;
              }
              if (d.isCaptain || d.role === 'captain' || (d.vendor && d.vendor.accountScope === 'cab_only')) {
                unlockCaptainMode(d.user, d.vendor, tok);
                return;
              }
              if (d.role === 'vendor') {
                if (tok) window.sessionStorage.setItem('tm_vendor_session_token', tok);
                if (d.vendor && d.vendor.id) window.localStorage.setItem('tm_vendor_id', d.vendor.id);
                window.location.href = d.redirectUrl || '/partner/dashboard';
                return;
              }
              unlockApp(d.user || { displayName: 'Traveler', email: activeId }, 'customer', tok);
            })
            .catch(function (err) { showAuthAlert(err.message || 'Verification failed', 'error'); })
            .finally(function () {
              otpBtn.disabled = false;
              otpBtn.textContent = 'Verify & Enter App';
            });
        });
      }

      var otpBack = document.getElementById('tmaOtpBackBtn');
      if (otpBack) otpBack.addEventListener('click', function () {
        document.getElementById('tmaAuthStep2').style.display = 'none';
        document.getElementById('tmaAuthStep1').style.display = 'block';
        showAuthAlert('');
      });

      var otpResendBtn = document.getElementById('tmaOtpResendBtn');
      if (otpResendBtn) otpResendBtn.addEventListener('click', function () {
        showAuthAlert('');
        if (pendingMfaToken && lastAdminMfaCreds) {
          otpResendBtn.disabled = true;
          fetch('/api/auth/admin-login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify(lastAdminMfaCreds)
          }).then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
            .then(function (res) {
              if (res.ok && res.d && res.d.mfaToken) {
                pendingMfaToken = res.d.mfaToken;
                showAuthAlert('A new 6-digit security code was sent to ' + activeId + '.', 'success');
                startResendCooldown(otpResendBtn, 'Resend OTP');
              } else {
                otpResendBtn.disabled = false;
                showAuthAlert((res.d && res.d.error) || 'Could not resend security code', 'error');
              }
            }).catch(function (err) { otpResendBtn.disabled = false; showAuthAlert(err.message || 'Resend failed', 'error'); });
          return;
        }
        if (!lastOtpReqPayload) {
          showAuthAlert('Please go back and submit your details again.', 'error');
          return;
        }
        otpResendBtn.disabled = true;
        fetch('/api/auth/send-otp', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify(lastOtpReqPayload)
        }).then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
          .then(function (res) {
            if (!res.ok) {
              otpResendBtn.disabled = false;
              showAuthAlert((res.d && res.d.error) || 'Could not resend OTP', 'error');
              return;
            }
            if (res.d && res.d.challengeToken) challengeToken = res.d.challengeToken;
            showAuthAlert('New verification code sent to ' + activeId + '.', 'success');
            startResendCooldown(otpResendBtn, 'Resend OTP');
          }).catch(function (err) { otpResendBtn.disabled = false; showAuthAlert(err.message || 'Resend failed', 'error'); });
      });

      // Forgot / Reset Password Modal inside PWA
      var forgotBtn = document.getElementById('tmaForgotPassBtn');
      var resetClose = document.getElementById('tmaResetCloseBtn');
      var sendResetBtn = document.getElementById('tmaSendResetBtn');
      var confirmResetBtn = document.getElementById('tmaConfirmResetBtn');
      var showResetAlert = function (msg, kind) {
        var el = document.getElementById('tmaResetAlert');
        if (!el) return;
        if (!msg) { el.className = 'tma-auth-alert'; el.textContent = ''; return; }
        el.className = 'tma-auth-alert ' + (kind === 'success' ? 'is-success' : 'is-error');
        el.textContent = msg;
      };
      if (forgotBtn) forgotBtn.addEventListener('click', function () {
        document.getElementById('tmaResetEmail').value = (document.getElementById('tmaSigninEmail').value || '').trim();
        document.getElementById('tmaResetStepA').style.display = 'block';
        document.getElementById('tmaResetStepB').style.display = 'none';
        showResetAlert('');
        resetModal.classList.add('is-open');
      });
      if (resetClose) resetClose.addEventListener('click', function () { resetModal.classList.remove('is-open'); });
      if (sendResetBtn) sendResetBtn.addEventListener('click', function () {
        var rem = (document.getElementById('tmaResetEmail').value || '').trim();
        if (!rem || !rem.includes('@')) { showResetAlert('Enter your registered email', 'error'); return; }
        sendResetBtn.disabled = true;
        fetch('/api/auth/reset-password/request', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ identifier: rem, email: rem })
        }).then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
          .then(function (res) {
            if (!res.ok) { showResetAlert((res.d && res.d.error) || 'Failed to send reset code', 'error'); return; }
            showResetAlert('Reset code sent to ' + rem, 'success');
            document.getElementById('tmaResetStepA').style.display = 'none';
            document.getElementById('tmaResetStepB').style.display = 'block';
            startResendCooldown(document.getElementById('tmaResetResendBtn'), 'Resend OTP');
          })
          .finally(function () { sendResetBtn.disabled = false; });
      });
      var resetResendBtn = document.getElementById('tmaResetResendBtn');
      if (resetResendBtn) resetResendBtn.addEventListener('click', function () {
        var rem = (document.getElementById('tmaResetEmail').value || '').trim();
        if (!rem || !rem.includes('@')) { showResetAlert('Enter your registered email', 'error'); return; }
        resetResendBtn.disabled = true;
        fetch('/api/auth/reset-password/request', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ identifier: rem, email: rem })
        }).then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
          .then(function (res) {
            if (!res.ok) {
              resetResendBtn.disabled = false;
              showResetAlert((res.d && res.d.error) || 'Failed to resend reset code', 'error');
              return;
            }
            showResetAlert('New reset code sent to ' + rem, 'success');
            startResendCooldown(resetResendBtn, 'Resend OTP');
          }).catch(function (err) { resetResendBtn.disabled = false; showResetAlert(err.message || 'Resend failed', 'error'); });
      });
      if (confirmResetBtn) confirmResetBtn.addEventListener('click', function () {
        var rem = (document.getElementById('tmaResetEmail').value || '').trim();
        var code = (document.getElementById('tmaResetOtp').value || '').trim();
        var np = document.getElementById('tmaResetNewPass').value || '';
        if (code.length !== 6) { showResetAlert('Enter 6-digit code', 'error'); return; }
        if (np.length < 6) { showResetAlert('Password must be 6+ characters', 'error'); return; }
        confirmResetBtn.disabled = true;
        fetch('/api/auth/reset-password/confirm', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ identifier: rem, email: rem, otpCode: code, newPassword: np })
        }).then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
          .then(function (res) {
            if (!res.ok) { showResetAlert((res.d && res.d.error) || 'Reset failed', 'error'); return; }
            resetModal.classList.remove('is-open');
            document.getElementById('tmaSigninEmail').value = rem;
            showAuthAlert('Password updated! Sign in with your new password.', 'success');
          })
          .finally(function () { confirmResetBtn.disabled = false; });
      });
    })();

    function performCustomerLogout() {
      if (captainPollTimer) { clearInterval(captainPollTimer); captainPollTimer = null; }
      document.body.classList.remove('tm-captain-mode');
      var capTok = getCaptainToken();
      var hdrs = {};
      if (capTok) hdrs['Authorization'] = 'Bearer ' + capTok;
      fetch('/api/auth/logout', { method: 'POST', headers: hdrs, credentials: 'same-origin' })
        .catch(function () {})
        .finally(function () {
          setGuestState();
          setTab('home');
        });
    }

    document.getElementById('tmaCapStatusToggle')?.addEventListener('click', function () {
      var vid = getCaptainVendorId();
      if (!vid) return;
      var nextOnline = !activeCaptainState.online;
      captainApiFetch('/api/vendor/driver/status?vendorId=' + encodeURIComponent(vid), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isOnline: nextOnline })
      }).then(function () { loadCaptainFeed(); }).catch(function () {});
    });
    document.getElementById('tmaCapRefreshBtn')?.addEventListener('click', loadCaptainFeed);
    document.getElementById('tmaCapLogoutBtn')?.addEventListener('click', performCustomerLogout);

    function showTmaToast(msg) {
      var prev = document.getElementById('tmaToastEl');
      if (prev) prev.remove();
      var t = document.createElement('div');
      t.id = 'tmaToastEl';
      t.className = 'tma-toast';
      t.textContent = msg;
      document.body.appendChild(t);
      setTimeout(function () { if (t && t.parentNode) t.parentNode.removeChild(t); }, 2200);
    }

    function getWishlistItems() {
      try {
        var arr = JSON.parse(window.localStorage.getItem('tm_pwa_wishlist_v1') || '[]');
        return Array.isArray(arr) ? arr : [];
      } catch (_) { return []; }
    }

    function saveWishlistItems(items, skipRemoteSync) {
      try { window.localStorage.setItem('tm_pwa_wishlist_v1', JSON.stringify(items || [])); } catch (_) {}
      syncWishlistUI();
      if (!skipRemoteSync && isSessionAuthenticated) {
        var tok = getCustomerToken();
        var hdrs = { 'Content-Type': 'application/json' };
        if (tok) hdrs['Authorization'] = 'Bearer ' + tok;
        fetch('/api/customer/wishlist', {
          method: 'POST',
          headers: hdrs,
          credentials: 'same-origin',
          body: JSON.stringify({ items: items || [] })
        }).catch(function () {});
      }
    }
    function syncServerWishlistOnLogin() {
      var tok = getCustomerToken();
      var hdrs = tok ? { 'Authorization': 'Bearer ' + tok } : {};
      fetch('/api/customer/wishlist', { headers: hdrs, credentials: 'same-origin' })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (d) {
          if (!d || !Array.isArray(d.items)) return;
          var local = getWishlistItems();
          var seen = {};
          var merged = [];
          local.concat(d.items).forEach(function (it) {
            if (!it || !it.id || seen[String(it.id)]) return;
            seen[String(it.id)] = true;
            merged.push(it);
          });
          saveWishlistItems(merged, merged.length === d.items.length && local.length === 0);
          var wishPane = shell.querySelector('[data-tma-pane="wishlist"]');
          if (wishPane && wishPane.classList.contains('is-active')) renderWishlistPane();
        }).catch(function () {});
    }

    function isWishlistedId(id) {
      if (!id) return false;
      return getWishlistItems().some(function (it) { return String(it.id) === String(id); });
    }

    function favButtonHtml(item) {
      var fav = isWishlistedId(item.id);
      return '<button type="button" class="tma-fav-btn' + (fav ? ' is-fav' : '') + '" data-fav-id="' + esc(item.id) + '" data-fav-title="' + esc(item.title || '') + '" data-fav-sub="' + esc(item.subtitle || '') + '" data-fav-img="' + esc(item.image || '') + '" data-fav-href="' + esc(item.href || '/smart-tour-booking?pwa=1') + '" data-fav-kind="' + esc(item.kind || 'tour') + '" aria-label="Save to Wishlist" title="Add to Favorites">' + (fav ? '&#9829;' : '&#9825;') + '</button>';
    }

    function syncWishlistUI() {
      var items = getWishlistItems();
      var cnt = items.length;
      var badge = document.getElementById('tmaWishlistCountBadge');
      if (badge) badge.textContent = String(cnt);
      var dot = document.getElementById('tmaHeaderWishDot');
      if (dot) dot.style.display = cnt > 0 ? 'block' : 'none';
      var hdrBtn = document.getElementById('tmaHeaderWishlistBtn');
      if (hdrBtn && hdrBtn.firstChild && hdrBtn.firstChild.nodeType === 3) {
        hdrBtn.firstChild.nodeValue = cnt > 0 ? '♥' : '♡';
      }
      var idSet = {};
      items.forEach(function (it) { idSet[String(it.id)] = true; });
      shell.querySelectorAll('.tma-fav-btn[data-fav-id]').forEach(function (btn) {
        var isFav = Boolean(idSet[String(btn.getAttribute('data-fav-id'))]);
        btn.classList.toggle('is-fav', isFav);
        btn.innerHTML = isFav ? '&#9829;' : '&#9825;';
      });
    }

    shell.addEventListener('click', function (ev) {
      var favBtn = ev.target && ev.target.closest ? ev.target.closest('.tma-fav-btn') : null;
      if (!favBtn) return;
      ev.preventDefault();
      ev.stopPropagation();
      var fid = favBtn.getAttribute('data-fav-id');
      if (!fid) return;
      var items = getWishlistItems();
      var idx = items.findIndex(function (it) { return String(it.id) === String(fid); });
      if (idx !== -1) {
        items.splice(idx, 1);
        saveWishlistItems(items);
        showTmaToast('Removed from Wishlist');
      } else {
        items.unshift({
          id: fid,
          title: favBtn.getAttribute('data-fav-title') || 'Saved Tour',
          subtitle: favBtn.getAttribute('data-fav-sub') || '',
          image: favBtn.getAttribute('data-fav-img') || '/images/hero-himalaya.jpg',
          href: favBtn.getAttribute('data-fav-href') || '/smart-tour-booking?pwa=1',
          kind: favBtn.getAttribute('data-fav-kind') || 'tour'
        });
        saveWishlistItems(items);
        showTmaToast('Added to Wishlist ♥');
      }
      var wishPane = shell.querySelector('[data-tma-pane="wishlist"]');
      if (wishPane && wishPane.classList.contains('is-active')) renderWishlistPane();
    }, true);

    function renderWishlistPane() {
      var wrap = document.getElementById('tmaWishlistWrap');
      if (!wrap) return;
      var items = getWishlistItems();
      syncWishlistUI();
      if (!items.length) {
        wrap.innerHTML = [
          '<div class="tma-wish-card" style="display:block;padding:24px 18px;text-align:center;">',
          '  <div style="width:48px;height:48px;margin:0 auto 12px;border-radius:999px;background:#FFF1F2;color:#E11D48;display:flex;align-items:center;justify-content:center;font-size:22px;">&#9825;</div>',
          '  <div style="font-size:16px;font-weight:800;">Your Wishlist is Empty</div>',
          '  <p class="tma-wish-sub" style="font-size:13px;color:#64748B;margin:6px 0 16px;">Tap the heart icon on any tour, vacation, trek, or destination to save it here.</p>',
          '  <button type="button" data-tma-tab="home" style="display:inline-block;padding:10px 18px;border-radius:999px;background:#0D1B2A;color:#FFFFFF;font-size:13px;font-weight:700;border:none;cursor:pointer;">Explore Tour Packages &rarr;</button>',
          '</div>'
        ].join('');
        return;
      }
      wrap.innerHTML = items.map(function (it) {
        return [
          '<div class="tma-wish-card">',
          '  <img src="' + esc(it.image || '/images/hero-himalaya.jpg') + '" alt="' + esc(it.title || 'Saved Trip') + '" style="width:68px;height:68px;border-radius:10px;object-fit:cover;flex-shrink:0;">',
          '  <div style="flex:1;min-width:0;">',
          '    <strong style="display:block;font-size:14px;color:#0D1B2A;line-height:1.25;">' + esc(it.title || it.name || 'Saved Trip') + '</strong>',
          '    <div class="tma-wish-sub" style="font-size:12px;color:#64748B;margin-top:2px;">' + esc(it.subtitle || it.destination || '') + '</div>',
          '    <div style="display:flex;gap:8px;margin-top:8px;align-items:center;">',
          '      <button type="button" class="tma-wish-open-btn" data-wish-kind="' + esc(it.kind || 'tour') + '" data-wish-id="' + esc(it.id) + '" data-wish-href="' + esc(it.href || '/smart-tour-booking?pwa=1') + '" style="padding:6px 12px;border-radius:999px;background:#F59E0B;color:#0D1B2A;font-size:11.5px;font-weight:800;border:none;cursor:pointer;">Book / View &rarr;</button>',
          '      <button type="button" class="tma-wish-rm-btn" data-wish-rm="' + esc(it.id) + '" style="padding:6px 10px;border-radius:999px;background:#FEF2F2;color:#B91C1C;border:1px solid #FECACA;font-size:11px;font-weight:700;cursor:pointer;">Remove</button>',
          '    </div>',
          '  </div>',
          '</div>'
        ].join('');
      }).join('');

      wrap.querySelectorAll('.tma-wish-open-btn').forEach(function (b) {
        b.addEventListener('click', function () {
          var kind = b.getAttribute('data-wish-kind');
          var id = b.getAttribute('data-wish-id');
          var href = b.getAttribute('data-wish-href');
          if (kind === 'vacation' && typeof openVacationDetail === 'function') { openVacationDetail(id); return; }
          if (kind === 'trek' && typeof openTrekDetail === 'function') { openTrekDetail(id); return; }
          window.location.href = href;
        });
      });

      wrap.querySelectorAll('.tma-wish-rm-btn').forEach(function (b) {
        b.addEventListener('click', function () {
          var id = b.getAttribute('data-wish-rm');
          var next = getWishlistItems().filter(function (it) { return String(it.id) !== String(id); });
          saveWishlistItems(next);
          renderWishlistPane();
          showTmaToast('Removed from Wishlist');
        });
      });
    }
    document.getElementById('tmaOpenWishlistBtn')?.addEventListener('click', renderWishlistPane);
    document.getElementById('tmaHeaderWishlistBtn')?.addEventListener('click', renderWishlistPane);
    document.getElementById('tmaTripsHeroSignInBtn')?.addEventListener('click', openSignInPage);
    syncWishlistUI();

    function showAppSetStatus(msg) {
      var el = document.getElementById('tmaAppSetStatus');
      if (!el) return;
      el.textContent = msg;
      el.style.display = 'block';
      clearTimeout(el._t);
      el._t = setTimeout(function () { el.style.display = 'none'; }, 3500);
    }

    function renderAppSettingsPane() {
      var prefs = { notifTrips: true, notifOffers: true, offlineCache: true };
      try {
        var saved = JSON.parse(window.localStorage.getItem('tm_pwa_app_settings_v1') || 'null');
        if (saved && typeof saved === 'object') prefs = Object.assign(prefs, saved);
      } catch (_) {}
      var tEl = document.getElementById('tmaSetNotifTrips');
      var oEl = document.getElementById('tmaSetNotifOffers');
      var cEl = document.getElementById('tmaSetOfflineCache');
      if (tEl) tEl.checked = prefs.notifTrips !== false;
      if (oEl) oEl.checked = prefs.notifOffers !== false;
      if (cEl) cEl.checked = prefs.offlineCache !== false;

      var signedIn = isSessionAuthenticated || hasCachedCustomerAuth();
      var pTitle = document.getElementById('tmaAppSetProfileTitle');
      var pSub = document.getElementById('tmaAppSetProfileSub');
      if (pTitle) pTitle.textContent = signedIn ? 'Profile, Address & Password' : 'Sign In to Manage Account';
      if (pSub) pSub.textContent = signedIn ? 'Edit your personal details and password' : 'Sign in to update profile, address & security';

      var modeEl = document.getElementById('tmaAppSetModeBadge');
      if (modeEl) {
        var standalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
        modeEl.textContent = standalone ? 'Installed App' : 'Mobile Web App';
      }
      if (typeof syncPushUi === 'function') syncPushUi();
    }

    function urlBase64ToUint8Array(base64String) {
      var padding = '='.repeat((4 - base64String.length % 4) % 4);
      var base64 = (base64String + padding).replace(/\-/g, '+').replace(/_/g, '/');
      var rawData = window.atob(base64);
      var outputArray = new Uint8Array(rawData.length);
      for (var i = 0; i < rawData.length; ++i) outputArray[i] = rawData.charCodeAt(i);
      return outputArray;
    }

    function syncPushUi() {
      var pBtn = document.getElementById('tmaSetPushBtn');
      var pSub = document.getElementById('tmaSetPushSub');
      if (!pBtn) return;
      if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) {
        pBtn.textContent = 'Unavailable';
        pBtn.disabled = true;
        if (pSub) pSub.textContent = 'Push notifications require HTTPS / installed PWA.';
        return;
      }
      if (Notification.permission === 'granted') {
        pBtn.textContent = 'Enabled ✓';
        pBtn.style.background = '#ECFDF5';
        pBtn.style.color = '#047857';
        pBtn.style.borderColor = '#A7F3D0';
        if (pSub) pSub.textContent = 'Receiving live tour, cab & refund alerts.';
      } else if (Notification.permission === 'denied') {
        pBtn.textContent = 'Blocked';
        pBtn.style.background = '#FEF2F2';
        pBtn.style.color = '#B91C1C';
        pBtn.style.borderColor = '#FECACA';
        if (pSub) pSub.textContent = 'Enable notifications in browser/app settings.';
      } else {
        pBtn.textContent = 'Enable';
        pBtn.style.background = '#EFF6FF';
        pBtn.style.color = '#1D4ED8';
        pBtn.style.borderColor = '#BFDBFE';
      }
    }

    async function subscribeUserToPush(showConfirm) {
      if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) {
        throw new Error('Push notifications are not supported on this browser.');
      }
      var perm = Notification.permission;
      if (perm === 'default') perm = await Notification.requestPermission();
      if (perm !== 'granted') throw new Error('Notification permission was not granted.');

      var reg = await navigator.serviceWorker.ready;
      var keyRes = await fetch('/api/push/vapid-public-key', { credentials: 'same-origin' });
      var keyData = await keyRes.json();
      if (!keyRes.ok || !keyData.publicKey) throw new Error('Could not fetch push public key.');

      var sub = await reg.pushManager.getSubscription();
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(keyData.publicKey)
        });
      }
      var tok = getCustomerToken();
      var hdrs = { 'Content-Type': 'application/json' };
      if (tok) hdrs['Authorization'] = 'Bearer ' + tok;
      await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: hdrs,
        credentials: 'same-origin',
        body: JSON.stringify({ subscription: sub.toJSON ? sub.toJSON() : sub })
      });
      if (showConfirm && reg.showNotification) {
        reg.showNotification('TripMozy Push Enabled!', {
          body: 'You will now receive instant alerts for tour quotes, cab arrivals, and bookings.',
          icon: '/icons/icon-192.png'
        }).catch(function () {});
      }
      syncPushUi();
    }

    document.getElementById('tmaSetPushBtn')?.addEventListener('click', function () {
      var pBtn = document.getElementById('tmaSetPushBtn');
      if (pBtn) { pBtn.disabled = true; pBtn.textContent = 'Enabling...'; }
      subscribeUserToPush(true)
        .then(function () { showAppSetStatus('Real-time push notifications enabled!'); })
        .catch(function (err) { showAppSetStatus(err.message || 'Could not enable push notifications.', true); })
        .finally(function () { if (pBtn) pBtn.disabled = false; syncPushUi(); });
    });

    if ('Notification' in window && Notification.permission === 'granted' && 'serviceWorker' in navigator) {
      subscribeUserToPush(false).catch(function () {});
    }

    ['tmaSetNotifTrips', 'tmaSetNotifOffers', 'tmaSetOfflineCache'].forEach(function (id) {
      document.getElementById(id)?.addEventListener('change', function () {
        var nextPrefs = {
          notifTrips: Boolean(document.getElementById('tmaSetNotifTrips')?.checked),
          notifOffers: Boolean(document.getElementById('tmaSetNotifOffers')?.checked),
          offlineCache: Boolean(document.getElementById('tmaSetOfflineCache')?.checked)
        };
        try { window.localStorage.setItem('tm_pwa_app_settings_v1', JSON.stringify(nextPrefs)); } catch (_) {}
        showAppSetStatus('App preferences saved.');
      });
    });

    document.getElementById('tmaAppSetProfileBtn')?.addEventListener('click', function () {
      if (isSessionAuthenticated || hasCachedCustomerAuth()) {
        setTab('profile');
      } else {
        openSignInPage();
      }
    });

    document.getElementById('tmaAppSetUpdateBtn')?.addEventListener('click', function () {
      var ubtn = document.getElementById('tmaAppSetUpdateBtn');
      if (ubtn) { ubtn.disabled = true; ubtn.textContent = 'Checking...'; }
      var done = function (res) {
        if (ubtn) { ubtn.disabled = false; ubtn.textContent = 'Check for Updates'; }
        if (res && res.updated) {
          showAppSetStatus('New TripMozy update found! Applying & reloading...');
          setTimeout(function () { window.location.reload(); }, 600);
        } else {
          showAppSetStatus('You are on the latest TripMozy app version!');
        }
      };
      if (typeof window.tmCheckForAppUpdate === 'function') {
        Promise.resolve(window.tmCheckForAppUpdate(true)).then(done).catch(function () { done(null); });
      } else {
        done(null);
      }
    });

    document.getElementById('tmaAppSetClearCacheBtn')?.addEventListener('click', function () {
      try { window.localStorage.removeItem('tm_pwa_companion_cache_v1'); } catch (_) {}
      if ('caches' in window) {
        caches.keys().then(function (keys) {
          return Promise.all(keys.map(function (k) { return caches.delete(k); }));
        }).catch(function () {});
      }
      showAppSetStatus('Temporary offline cache cleared.');
    });

    var logoutBtn = document.getElementById('tmaLogoutBtn');
    if (logoutBtn) {
      logoutBtn.addEventListener('click', function () {
        if (isSessionAuthenticated || hasCachedCustomerAuth()) {
          performCustomerLogout();
        } else {
          openSignInPage();
        }
      });
    }

    var profLogoutBtn = document.getElementById('tmaProfLogoutBtn');
    if (profLogoutBtn) profLogoutBtn.addEventListener('click', performCustomerLogout);
    var profTopLogoutBtn = document.getElementById('tmaProfTopLogoutBtn');
    if (profTopLogoutBtn) profTopLogoutBtn.addEventListener('click', performCustomerLogout);

    // Profile Update & Password Update Forms
    var showBoxAlert = function (elId, msg, isOk) {
      var el = document.getElementById(elId);
      if (!el) return;
      if (!msg) { el.className = 'tma-auth-alert'; el.textContent = ''; return; }
      el.className = 'tma-auth-alert ' + (isOk ? 'is-success' : 'is-error');
      el.textContent = msg;
    };

    var profForm = document.getElementById('tmaProfileForm');
    if (profForm) {
      profForm.addEventListener('submit', function (e) {
        e.preventDefault();
        showBoxAlert('tmaProfAlert', '', false);
        var btn = document.getElementById('tmaProfSaveBtn');
        btn.disabled = true;
        btn.textContent = 'Saving...';
        var tok = getCustomerToken();
        var hdrs = { 'Content-Type': 'application/json' };
        if (tok) hdrs['Authorization'] = 'Bearer ' + tok;
        fetch('/api/customer/profile/update', {
          method: 'POST',
          headers: hdrs,
          credentials: 'same-origin',
          body: JSON.stringify({
            displayName: document.getElementById('tmaProfName').value.trim(),
            email: document.getElementById('tmaProfEmail').value.trim(),
            phone: document.getElementById('tmaProfPhone').value.trim(),
            address: document.getElementById('tmaProfAddress').value.trim(),
            city: document.getElementById('tmaProfCity').value.trim()
          })
        }).then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
          .then(function (res) {
            if (!res.ok) {
              showBoxAlert('tmaProfAlert', (res.d && res.d.error) || 'Could not update profile', false);
              return;
            }
            persistCustomerAuth(res.d.user, 'customer', res.d.sessionToken || tok);
            hydrateUserProfile(res.d.user);
            showBoxAlert('tmaProfAlert', 'Profile details saved!', true);
          })
          .catch(function (err) { showBoxAlert('tmaProfAlert', err.message, false); })
          .finally(function () { btn.disabled = false; btn.textContent = 'Save Profile Details'; });
      });
    }

    var passForm = document.getElementById('tmaPasswordForm');
    if (passForm) {
      passForm.addEventListener('submit', function (e) {
        e.preventDefault();
        showBoxAlert('tmaPassAlert', '', false);
        var curr = document.getElementById('tmaProfCurrPass').value || '';
        var nw = document.getElementById('tmaProfNewPass').value || '';
        var conf = document.getElementById('tmaProfConfPass').value || '';
        if (nw.length < 6) { showBoxAlert('tmaPassAlert', 'New password must be at least 6 characters', false); return; }
        if (nw !== conf) { showBoxAlert('tmaPassAlert', 'New password and confirmation do not match', false); return; }
        var btn = document.getElementById('tmaPassSaveBtn');
        btn.disabled = true;
        btn.textContent = 'Updating...';
        var tok = getCustomerToken();
        var hdrs = { 'Content-Type': 'application/json' };
        if (tok) hdrs['Authorization'] = 'Bearer ' + tok;
        fetch('/api/customer/password/update', {
          method: 'POST',
          headers: hdrs,
          credentials: 'same-origin',
          body: JSON.stringify({ currentPassword: curr, newPassword: nw })
        }).then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
          .then(function (res) {
            if (!res.ok) {
              showBoxAlert('tmaPassAlert', (res.d && res.d.error) || 'Could not update password', false);
              return;
            }
            if (res.d.sessionToken) persistCustomerAuth(null, 'customer', res.d.sessionToken);
            document.getElementById('tmaProfCurrPass').value = '';
            document.getElementById('tmaProfNewPass').value = '';
            document.getElementById('tmaProfConfPass').value = '';
            showBoxAlert('tmaPassAlert', 'Password updated successfully!', true);
          })
          .catch(function (err) { showBoxAlert('tmaPassAlert', err.message, false); })
          .finally(function () { btn.disabled = false; btn.textContent = 'Update Password'; });
      });
    }

    var currentActiveTab = 'home';
    var tabHistory = ['home'];
    try { window.history.replaceState({ tmaTab: 'home' }, ''); } catch (_) {}
    var setTab = function (tabName, opts) {
      if (tabName !== currentActiveTab && !(opts && opts.fromPopState)) {
        tabHistory.push(tabName);
        if (tabHistory.length > 25) tabHistory.shift();
        try { window.history.pushState({ tmaTab: tabName }, ''); } catch (_) {}
      }
      currentActiveTab = tabName;
      shell.querySelectorAll('[data-tma-pane]').forEach(function (p) {
        p.classList.toggle('is-active', p.getAttribute('data-tma-pane') === tabName);
      });
      shell.querySelectorAll('.tma-nav-btn').forEach(function (b) {
        b.classList.toggle('is-active', b.getAttribute('data-tma-tab') === tabName);
      });
      if (tabName === 'trips') loadMyTripsFeed();
      if (tabName === 'companion') openCompanionPane();
      if (tabName !== 'track-cab' && window.__tmTrackPollTimer) {
        clearInterval(window.__tmTrackPollTimer);
        window.__tmTrackPollTimer = null;
      }
      if (window.TripMozyAnalytics) {
        window.TripMozyAnalytics.trackPageView('/pwa/' + tabName, 'TripMozy App · ' + tabName);
      }
      window.scrollTo({ top: 0, behavior: 'auto' });
      if (typeof window.tmRefreshPwa3D === 'function') window.tmRefreshPwa3D();
    };

    function goBackTab() {
      if (tabHistory.length > 1) tabHistory.pop();
      var prevTab = tabHistory[tabHistory.length - 1] || 'home';
      if (prevTab === currentActiveTab) prevTab = 'home';
      if (currentActiveTab === 'inapp-view') {
        var f = document.getElementById('tmaInAppFrame');
        if (f) f.setAttribute('src', 'about:blank');
      }
      setTab(prevTab, { fromPopState: true });
    }

    window.addEventListener('popstate', function (ev) {
      var st = ev && ev.state;
      if (st && st.tmaTab && st.tmaTab !== currentActiveTab) {
        if (currentActiveTab === 'inapp-view') {
          var f = document.getElementById('tmaInAppFrame');
          if (f) f.setAttribute('src', 'about:blank');
        }
        if (tabHistory.length > 1) tabHistory.pop();
        setTab(st.tmaTab, { fromPopState: true });
      } else if (currentActiveTab !== 'home') {
        goBackTab();
      }
    });

    (function initEdgeSwipeBack() {
      var sx = 0, sy = 0, swiping = false;
      var attachSwipe = function (target) {
        if (!target) return;
        target.addEventListener('touchstart', function (e) {
          if (currentActiveTab === 'home') { swiping = false; return; }
          if (e.touches && e.touches.length === 1 && e.touches[0].clientX <= 42) {
            sx = e.touches[0].clientX;
            sy = e.touches[0].clientY;
            swiping = true;
          } else {
            swiping = false;
          }
        }, { passive: true });
        target.addEventListener('touchend', function (e) {
          if (!swiping || !e.changedTouches || !e.changedTouches.length) return;
          swiping = false;
          var dx = e.changedTouches[0].clientX - sx;
          var dy = Math.abs(e.changedTouches[0].clientY - sy);
          if (dx >= 65 && dy < 65 && currentActiveTab !== 'home') {
            if (window.history.length > 1) { try { window.history.back(); } catch (_) { goBackTab(); } }
            else { goBackTab(); }
          }
        }, { passive: true });
      };
      attachSwipe(shell);
      var aiFrame = document.getElementById('tmaAiPlannerFrame');
      if (aiFrame) {
        aiFrame.addEventListener('load', function () {
          try { if (aiFrame.contentWindow && aiFrame.contentWindow.document) attachSwipe(aiFrame.contentWindow.document); } catch (_) {}
        });
      }
      var inFrame = document.getElementById('tmaInAppFrame');
      if (inFrame) {
        inFrame.addEventListener('load', function () {
          try { if (inFrame.contentWindow && inFrame.contentWindow.document) attachSwipe(inFrame.contentWindow.document); } catch (_) {}
        });
      }
    })();

    function openInAppUrl(url, title) {
      var frame = document.getElementById('tmaInAppFrame');
      var backWrap = document.getElementById('tmaInAppBackWrap');
      if (!frame) { window.location.href = url; return; }
      if (backWrap) {
        var isPolicy = /^\/(privacy-policy|terms|cancellation-policy|delete-account)/.test(url);
        backWrap.style.display = isPolicy ? 'block' : 'none';
      }
      frame.setAttribute('src', url);
      setTab('inapp-view');
    }

    document.getElementById('tmaInAppBackBtn')?.addEventListener('click', function () {
      var frame = document.getElementById('tmaInAppFrame');
      if (frame) frame.setAttribute('src', 'about:blank');
      if (window.history.length > 1) { window.history.back(); } else { setTab('home', { fromPopState: true }); }
    });

    function closeInAppToHome() {
      var frame = document.getElementById('tmaInAppFrame');
      if (frame && frame.getAttribute('src') !== 'about:blank') frame.setAttribute('src', 'about:blank');
      if (currentActiveTab === 'inapp-view') {
        setTab('home', { fromPopState: true });
      }
    }

    document.getElementById('tmaInAppFrame')?.addEventListener('load', function () {
      try {
        var frame = document.getElementById('tmaInAppFrame');
        var src = frame && frame.getAttribute('src');
        if (!src || src === 'about:blank') return;
        var p = frame.contentWindow && frame.contentWindow.location && frame.contentWindow.location.pathname;
        if (p === '/' || p === '/index.html') {
          closeInAppToHome();
        }
      } catch (_) {}
    });

    window.addEventListener('message', function (ev) {
      if (ev && ev.data && ev.data.type === 'TM_CLOSE_INAPP') {
        closeInAppToHome();
      }
    });

    (function initNetAndHomeSearch() {
      var netPill = document.getElementById('tmaNetPill');
      if (netPill) {
        window.addEventListener('offline', function () {
          netPill.textContent = 'Offline — showing cached trips';
          netPill.style.background = '#B45309';
          netPill.classList.add('is-visible');
        });
        window.addEventListener('online', function () {
          netPill.textContent = 'Back online ✓';
          netPill.style.background = '#047857';
          netPill.classList.add('is-visible');
          setTimeout(function () { netPill.classList.remove('is-visible'); }, 2400);
          loadMyTripsFeed();
        });
      }

      var sInp = document.getElementById('tmaHomeSearchInput');
      var sRes = document.getElementById('tmaHomeSearchResults');
      if (!sInp || !sRes) return;
      var quickItems = [
        { title: 'Book Cab (Instant or Advance)', sub: 'Private chauffeur & bargaining', action: 'url', target: '/cab-service?pwa=1', label: 'TripMozy Cab' },
        { title: 'Auto Tour Booking', sub: 'Commission custom multi-day tours', action: 'url', target: '/smart-tour-booking?pwa=1', label: 'Auto Tour Booking' },
        { title: 'Kedarnath Temple Circuit', sub: 'Himalayan shrines · ₹22,000', action: 'url', target: '/smart-tour-booking?destination=Kedarnath&nights=4&budget=22000&pwa=1', label: 'Auto Tour Booking' },
        { title: 'Goa Sun & Coastline', sub: 'Beach getaway · ₹38,000', action: 'url', target: '/smart-tour-booking?destination=Goa&nights=4&budget=38000&pwa=1', label: 'Auto Tour Booking' },
        { title: 'Darjeeling Tea Estates & Hills', sub: 'Hill escape · ₹26,000', action: 'url', target: '/smart-tour-booking?destination=Darjeeling&nights=4&budget=26000&pwa=1', label: 'Auto Tour Booking' },
        { title: 'Kashmir Lakes & Meadows', sub: 'Alpine paradise · ₹45,000', action: 'url', target: '/smart-tour-booking?destination=Kashmir&nights=5&budget=45000&pwa=1', label: 'Auto Tour Booking' },
        { title: 'Vacation Escape Packages', sub: 'India & International curated holidays', action: 'tab', target: 'vacation-escape' },
        { title: 'Himalayan & Sahyadri Trekkings', sub: 'Guided group & solo treks', action: 'tab', target: 'trekkings' }
      ];
      var runSearch = function () {
        var q = (sInp.value || '').trim().toLowerCase();
        if (!q) { sRes.style.display = 'none'; sRes.innerHTML = ''; return; }
        var vacList = (typeof vacationPackages !== 'undefined' && Array.isArray(vacationPackages)) ? vacationPackages : [];
        var intlList = (typeof internationalPackages !== 'undefined' && Array.isArray(internationalPackages)) ? internationalPackages : [];
        var trekList = (typeof trekPackages !== 'undefined' && Array.isArray(trekPackages)) ? trekPackages : [];
        var vacMatches = vacList.map(function (p) { return Object.assign({}, p, { _hsAction: 'vac' }); })
          .concat(intlList.map(function (p) { return Object.assign({}, p, { _hsAction: 'intl' }); }))
          .filter(function (p) {
            return String(p.title || '').toLowerCase().includes(q) || String(p.destination || '').toLowerCase().includes(q) || String(p.category || '').toLowerCase().includes(q);
          }).slice(0, 5).map(function (p) {
            return { title: p.title, sub: (p.destination || 'Vacation') + ' · ₹' + Number(p.pricePerPersonINR || p.rateINR || 0).toLocaleString('en-IN'), action: p._hsAction, target: p.id };
          });
        var trekMatches = trekList.filter(function (t) {
          return String(t.title || '').toLowerCase().includes(q) || String(t.destination || '').toLowerCase().includes(q);
        }).slice(0, 3).map(function (t) {
          return { title: t.title, sub: (t.destination || 'Trek') + ' · ₹' + Number(t.pricePerPersonINR || t.rateINR || 0).toLocaleString('en-IN'), action: 'trek', target: t.id };
        });
        var qMatches = quickItems.filter(function (it) {
          return it.title.toLowerCase().includes(q) || it.sub.toLowerCase().includes(q);
        });
        var all = qMatches.concat(vacMatches).concat(trekMatches).slice(0, 8);
        if (!all.length) {
          sRes.innerHTML = '<div style="padding:12px;text-align:center;font-size:12.5px;color:#64748B;">No matching trips found. Try "Goa", "Kashmir", "Trek", or "Cab".</div>';
        } else {
          sRes.innerHTML = all.map(function (m, idx) {
            return '<button type="button" data-hs-idx="' + idx + '" style="width:100%;text-align:left;padding:9px 10px;border:none;border-bottom:1px solid #F1F5F9;background:transparent;cursor:pointer;display:block;border-radius:8px;">' +
              '<strong style="display:block;font-size:13px;color:#0D1B2A;">' + esc(m.title) + '</strong>' +
              '<small style="display:block;font-size:11.5px;color:#64748B;">' + esc(m.sub) + '</small></button>';
          }).join('');
          sRes.querySelectorAll('[data-hs-idx]').forEach(function (b) {
            b.addEventListener('click', function () {
              var picked = all[Number(b.getAttribute('data-hs-idx'))];
              sRes.style.display = 'none';
              sInp.value = '';
              if (!picked) return;
              if (picked.action === 'url') openInAppUrl(picked.target, picked.label);
              else if (picked.action === 'tab') setTab(picked.target);
              else if (picked.action === 'vac' && typeof openVacationDetail === 'function') openVacationDetail(picked.target);
              else if (picked.action === 'intl' && typeof openInternationalDetail === 'function') openInternationalDetail(picked.target);
              else if (picked.action === 'trek' && typeof openTrekDetail === 'function') openTrekDetail(picked.target);
            });
          });
        }
        sRes.style.display = 'block';
      };
      sInp.addEventListener('input', runSearch);
      document.addEventListener('click', function (ev) {
        if (ev.target !== sInp && !sRes.contains(ev.target)) sRes.style.display = 'none';
      });
    })();

    shell.addEventListener('click', function (ev) {
      if (ev.target && ev.target.closest && ev.target.closest('.tma-fav-btn')) return;
      var anchor = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
      if (!anchor) return;
      var href = anchor.getAttribute('href') || '';
      if (!href || href.startsWith('#') || href.startsWith('http') || href.startsWith('mailto:') || href.startsWith('tel:')) return;
      if (/^\/(smart-tour-booking|smart-hotel-booking|cab-service|travel-booking|privacy-policy|terms|cancellation-policy|delete-account|booking)(\?|$)/.test(href)) {
        ev.preventDefault();
        var cleanTitle = (anchor.textContent || 'TripMozy').replace(/\s+/g, ' ').trim().slice(0, 32) || 'TripMozy';
        if (href.startsWith('/cab-service')) cleanTitle = 'TripMozy Cab';
        else if (href.startsWith('/smart-tour-booking') || href.startsWith('/smart-hotel-booking')) cleanTitle = 'Auto Tour Booking';
        else if (href.startsWith('/travel-booking')) cleanTitle = 'Travel Booking';
        openInAppUrl(href, cleanTitle);
      }
    });

    (function initPullToRefresh() {
      var startY = 0;
      var pulling = false;
      var pill = document.getElementById('tmaPullIndicator');
      shell.addEventListener('touchstart', function (e) {
        if (window.scrollY <= 2 && e.touches && e.touches.length === 1) {
          startY = e.touches[0].clientY;
          pulling = true;
        } else {
          pulling = false;
        }
      }, { passive: true });
      shell.addEventListener('touchmove', function (e) {
        if (!pulling || !e.touches || !e.touches.length) return;
        var dy = e.touches[0].clientY - startY;
        if (dy > 65 && pill) pill.classList.add('is-visible');
      }, { passive: true });
      shell.addEventListener('touchend', function () {
        if (!pulling) return;
        pulling = false;
        if (pill && pill.classList.contains('is-visible')) {
          loadMyTripsFeed();
          setTimeout(function () { pill.classList.remove('is-visible'); }, 750);
        }
      }, { passive: true });
    })();

    var activeTrackedRideId = null;
    var tmaMap = null, tmaCapMarker = null, tmaPickMarker = null, tmaDropMarker = null;

    function ensureLeafletLoaded(cb) {
      if (window.L) { cb(); return; }
      if (!document.getElementById('tmLeafletCss')) {
        var lk = document.createElement('link');
        lk.id = 'tmLeafletCss'; lk.rel = 'stylesheet';
        lk.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
        document.head.appendChild(lk);
      }
      if (!document.getElementById('tmLeafletJs')) {
        var sc = document.createElement('script');
        sc.id = 'tmLeafletJs';
        sc.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
        sc.onload = cb;
        sc.onerror = cb;
        document.head.appendChild(sc);
      } else {
        setTimeout(cb, 500);
      }
    }

    function openCabTrackingPane(rideId) {
      activeTrackedRideId = rideId;
      setTab('track-cab');
      var tok = getCustomerToken();
      var hdrs = {};
      if (tok) hdrs['Authorization'] = 'Bearer ' + tok;

      function pollRide() {
        if (!activeTrackedRideId) return;
        fetch('/api/customer/cab-rides/' + encodeURIComponent(activeTrackedRideId) + '/tracking', { headers: hdrs, credentials: 'same-origin', cache: 'no-store' })
          .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
          .then(function (res) {
            if (!res.ok || !res.d || !res.d.tracking) return;
            var t = res.d.tracking;
            var setTxt = function (id, v) { var el = document.getElementById(id); if (el) el.textContent = v; };
            setTxt('tmaTrackRefTxt', 'Booking: ' + (t.bookingReference || t.rideId));
            setTxt('tmaTrackStatusTitle', t.statusLabel + (t.isStale ? ' (Signal Delayed)' : ''));
            setTxt('tmaTrackStatusBadge', t.isTrackingActive ? 'LIVE' : String(t.status || '').toUpperCase());
            setTxt('tmaTrackEtaTxt', t.etaMinutes ? ('ETA: ' + t.etaMinutes + ' min') : 'ETA: —');
            setTxt('tmaTrackDistTxt', t.distanceRemainingKm !== null ? (t.distanceRemainingKm + ' km remaining') : ('Total: ' + t.distanceKm + ' km'));

            var capBox = document.getElementById('tmaTrackCaptainBox');
            if (capBox) {
              capBox.innerHTML = (t.captain
                ? '<strong>Captain:</strong> ' + esc(t.captain.name) + (t.captain.rating ? ' (★ ' + t.captain.rating + ')' : '') +
                  '<br><strong>Vehicle:</strong> ' + esc([t.captain.vehicleType, t.captain.vehicleNumber].filter(Boolean).join(' · ')) +
                  (t.captain.phone ? '<br><strong>Call Captain:</strong> <a href="tel:' + esc(t.captain.phone) + '" style="color:#2563EB;font-weight:700;">' + esc(t.captain.phone) + '</a>' : '')
                : '<strong>Captain:</strong> Awaiting assignment') +
                '<br><strong>Support:</strong> <a href="tel:+919641866181" style="color:#2563EB;font-weight:700;">+91 96418 66181</a>';
            }

            ensureLeafletLoaded(function () {
              var mapEl = document.getElementById('tmaTrackMap');
              if (!window.L || !mapEl) {
                if (mapEl && t.captainLocation) {
                  mapEl.innerHTML = '<div style="padding:14px;text-align:center;">Captain Coordinates: <strong>' + t.captainLocation.lat.toFixed(5) + ', ' + t.captainLocation.lng.toFixed(5) + '</strong></div>';
                }
                return;
              }
              if (!tmaMap) {
                mapEl.innerHTML = '';
                tmaMap = window.L.map(mapEl).setView([t.captainLocation?.lat || t.pickupLat || 22.5726, t.captainLocation?.lng || t.pickupLng || 88.3639], 13);
                window.L.tileLayer('https://mt{s}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}', { subdomains: ['0', '1', '2', '3'], attribution: '&copy; Google Maps', maxZoom: 20 }).addTo(tmaMap);
              }
              setTimeout(function () { if (tmaMap) tmaMap.invalidateSize(); }, 150);
              if (!tmaPickMarker && Number.isFinite(t.pickupLat)) tmaPickMarker = window.L.marker([t.pickupLat, t.pickupLng]).addTo(tmaMap).bindPopup('Pickup');
              if (!tmaDropMarker && Number.isFinite(t.dropLat)) tmaDropMarker = window.L.marker([t.dropLat, t.dropLng]).addTo(tmaMap).bindPopup('Destination');
              if (t.captainLocation && Number.isFinite(t.captainLocation.lat)) {
                var ll = [t.captainLocation.lat, t.captainLocation.lng];
                if (!tmaCapMarker) tmaCapMarker = window.L.circleMarker(ll, { radius: 9, color: '#0B2239', fillColor: '#F59E0B', fillOpacity: 1, weight: 3 }).addTo(tmaMap).bindPopup('Captain');
                else tmaCapMarker.setLatLng(ll);
                tmaMap.panTo(ll, { animate: true });
              }
            });
          }).catch(function () {});
      }

      pollRide();
      if (window.__tmTrackPollTimer) clearInterval(window.__tmTrackPollTimer);
      window.__tmTrackPollTimer = setInterval(pollRide, 5000);

      var shareBtn = document.getElementById('tmaShareTripBtn');
      if (shareBtn) {
        shareBtn.onclick = function () {
          fetch('/api/customer/cab-rides/' + encodeURIComponent(activeTrackedRideId) + '/share', {
            method: 'POST', headers: hdrs, credentials: 'same-origin'
          }).then(function (r) { return r.json(); }).then(function (d) {
            var box = document.getElementById('tmaShareResultBox');
            if (box && d && d.sharePath) {
              var fullUrl = window.location.origin + d.sharePath;
              box.style.display = 'block';
              box.innerHTML = '<strong>Temporary Live Link (' + d.expiresInMinutes + 'm):</strong> <a href="' + esc(fullUrl) + '" target="_blank" style="color:#1D4ED8;font-weight:700;">' + esc(fullUrl) + '</a>';
            }
          });
        };
      }

      var sosBtn = document.getElementById('tmaTravelerSosBtn');
      if (sosBtn) {
        sosBtn.onclick = function () {
          if (!confirm('Trigger Emergency SOS alert to TripMozy Safety Desk?')) return;
          fetch('/api/safety/sos', {
            method: 'POST',
            headers: Object.assign({ 'Content-Type': 'application/json' }, hdrs),
            credentials: 'same-origin',
            body: JSON.stringify({ rideId: activeTrackedRideId, eventType: 'sos_alert', notes: 'Traveler triggered SOS from live cab tracking' })
          }).then(function (r) { return r.json(); }).then(function (d) {
            alert((d && d.message) || 'SOS Alert sent! Helpline: +91 96418 66181');
          });
        };
      }
    }

    function openCompanionPane(bookingRef) {
      if (bookingRef) setTab('companion');
      var bodyEl = document.getElementById('tmaCompanionBody');
      var netBadge = document.getElementById('tmaCompNetBadge');
      if (!bodyEl) return;
      var tok = getCustomerToken();
      var hdrs = {};
      if (tok) hdrs['Authorization'] = 'Bearer ' + tok;

      function renderCompData(comp, isOffline) {
        if (netBadge) netBadge.textContent = isOffline ? 'OFFLINE (Cached)' : 'ONLINE';
        var trip = comp && comp.selectedTrip;
        if (!trip) {
          bodyEl.innerHTML = '<div class="tma-planner-card">No active or upcoming trips found yet. Book a Cab, Tour, Trek, or Vacation to unlock your Travel Companion!</div>';
          return;
        }
        var stageLabel = trip.stage === 'after_travel' ? 'After Travel' : (trip.stage === 'during_travel' ? 'During Travel' : 'Before Travel');
        bodyEl.innerHTML = [
          '<div class="tma-planner-card" style="margin-bottom:12px;">',
          '  <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;">',
          '    <span class="tma-place-tag">' + esc(stageLabel) + '</span>',
          (trip.countdownDays > 0 ? '    <span style="font-size:12px;font-weight:800;color:#2563EB;">' + trip.countdownDays + ' days to go</span>' : ''),
          '  </div>',
          '  <div style="font-size:17px;font-weight:800;color:#0B2239;">' + esc(trip.title) + '</div>',
          '  <div style="font-size:12px;color:#5A5F68;margin-top:2px;">Ref: ' + esc(trip.bookingRef) + (trip.travelDate ? ' · Date: ' + esc(trip.travelDate) : '') + '</div>',
          (trip.rideId ? '  <button type="button" class="tma-pill-cta is-amber" style="margin-top:10px;" id="tmaCompTrackCabBtn">Open Live Cab Tracking &rarr;</button>' : ''),
          '</div>',
          '<div class="tma-planner-card" style="margin-bottom:12px;">',
          '  <div style="font-size:14px;font-weight:800;color:#0B2239;margin-bottom:8px;">Travel &amp; Packing Checklist <small style="color:#64748B;">(Syncs online)</small></div>',
          (trip.checklist || []).map(function (c) {
            return '<label style="display:flex;align-items:center;gap:8px;padding:6px 0;font-size:13px;cursor:pointer;"><input type="checkbox" data-chk-key="' + esc(c.itemKey) + '" ' + (c.isDone ? 'checked' : '') + '> <span>' + esc(c.label) + '</span></label>';
          }).join(''),
          '</div>',
          '<div class="tma-planner-card" style="margin-bottom:12px;">',
          '  <div style="font-size:14px;font-weight:800;color:#0B2239;margin-bottom:6px;">Destination Guide &amp; Weather <small style="color:#059669;">(Cached Offline)</small></div>',
          '  <div style="font-size:12.5px;color:#334155;line-height:1.6;">',
          '    <div><strong>Weather:</strong> ' + esc(trip.guide?.climate || '') + '</div>',
          '    <div><strong>Nearby Highlights:</strong> ' + esc((trip.guide?.highlights || []).join(' · ')) + '</div>',
          '    <div><strong>Dining Picks:</strong> ' + esc((trip.guide?.restaurants || []).join(' · ')) + '</div>',
          '  </div>',
          '</div>',
          '<div class="tma-planner-card" style="margin-bottom:12px;">',
          '  <div style="font-size:14px;font-weight:800;color:#0B2239;margin-bottom:6px;">Offline Booking Voucher</div>',
          '  <div style="font-size:12px;background:#F7F5F0;border:1px solid #E2DDD3;border-radius:8px;padding:10px;line-height:1.65;">',
          '    <strong>Ref:</strong> ' + esc(trip.offlineVoucher?.bookingRef || trip.bookingRef) + '<br>',
          '    <strong>Amount:</strong> ₹' + Number(trip.amountINR || 0).toLocaleString('en-IN') + '<br>',
          '    <strong>24x7 Helpline:</strong> +91 96418 66181',
          '  </div>',
          '</div>',
          '<div class="tma-planner-card">',
          '  <div style="font-size:14px;font-weight:800;color:#0B2239;margin-bottom:6px;">Rate Your Experience</div>',
          '  <form id="tmaCompReviewForm">',
          '    <select id="tmaRevTarget" class="tma-auth-input" style="margin-bottom:8px;"><option value="captain">Cab Captain</option><option value="operator">Tour Operator</option><option value="hotel">Hotel / Stay</option></select>',
          '    <select id="tmaRevRating" class="tma-auth-input" style="margin-bottom:8px;"><option value="5">5 Stars — Excellent</option><option value="4">4 Stars — Great</option><option value="3">3 Stars — Good</option><option value="2">2 Stars — Fair</option><option value="1">1 Star — Poor</option></select>',
          '    <textarea id="tmaRevComment" class="tma-auth-input" rows="2" placeholder="Share feedback..." style="margin-bottom:8px;"></textarea>',
          '    <button type="submit" class="tma-vac-navy-btn">Submit Review</button>',
          '  </form>',
          '</div>'
        ].join('');

        document.getElementById('tmaCompTrackCabBtn')?.addEventListener('click', function () {
          openCabTrackingPane(trip.rideId);
        });

        bodyEl.querySelectorAll('[data-chk-key]').forEach(function (cb) {
          cb.addEventListener('change', function () {
            fetch('/api/customer/companion/checklist', {
              method: 'POST',
              headers: Object.assign({ 'Content-Type': 'application/json' }, hdrs),
              credentials: 'same-origin',
              body: JSON.stringify({ bookingRef: trip.bookingRef, itemKey: cb.getAttribute('data-chk-key'), isDone: cb.checked })
            }).catch(function () {});
          });
        });

        document.getElementById('tmaCompReviewForm')?.addEventListener('submit', function (e) {
          e.preventDefault();
          fetch('/api/customer/companion/reviews', {
            method: 'POST',
            headers: Object.assign({ 'Content-Type': 'application/json' }, hdrs),
            credentials: 'same-origin',
            body: JSON.stringify({
              bookingRef: trip.bookingRef,
              targetType: document.getElementById('tmaRevTarget').value,
              rating: document.getElementById('tmaRevRating').value,
              comment: document.getElementById('tmaRevComment').value.trim()
            })
          }).then(function (r) {
            if (r.ok) { alert('Thank you! Your review has been submitted.'); document.getElementById('tmaRevComment').value = ''; }
          });
        });
      }

      fetch('/api/customer/companion' + (bookingRef ? ('?bookingRef=' + encodeURIComponent(bookingRef)) : ''), { headers: hdrs, credentials: 'same-origin', cache: 'no-store' })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (d) {
          if (d && d.companion) {
            try { window.localStorage.setItem('tm_companion_offline_v1', JSON.stringify(d.companion)); } catch (_) {}
            renderCompData(d.companion, !navigator.onLine);
          } else {
            throw new Error('offline');
          }
        })
        .catch(function () {
          try {
            var cached = JSON.parse(window.localStorage.getItem('tm_companion_offline_v1') || 'null');
            renderCompData(cached, true);
          } catch (_) {
            renderCompData(null, true);
          }
        });
    }

    var tripTabBar = document.getElementById('tmaTripsTabs');
    if (tripTabBar) {
      tripTabBar.querySelectorAll('[data-trip-cat]').forEach(function (tabBtn) {
        tabBtn.addEventListener('click', function () {
          tripTabBar.querySelectorAll('[data-trip-cat]').forEach(function (x) { x.classList.remove('is-active'); });
          tabBtn.classList.add('is-active');
          activeTripCategory = tabBtn.getAttribute('data-trip-cat') || 'all';
          renderMyTripsList();
        });
      });
    }

    function syncHashTabFromLocation() {
      var h = String(window.location.hash || '').toLowerCase();
      var sp = new URLSearchParams(window.location.search || '');
      var qTab = String(sp.get('tab') || sp.get('view') || '').toLowerCase();
      if (h === '#my-trips' || h === '#trips' || qTab === 'trips' || qTab === 'my-trips') {
        setTab('trips');
      } else if (h === '#offers' || qTab === 'offers') {
        setTab('offers');
      } else if (h === '#support' || qTab === 'support') {
        setTab('support');
      } else if (h === '#more' || qTab === 'more') {
        setTab('more');
      } else if (h === '#vacation-escape' || qTab === 'vacation-escape') {
        setTab('vacation-escape');
      } else if (h === '#international' || qTab === 'international') {
        setTab('international');
      }
    }
    syncHashTabFromLocation();
    window.addEventListener('hashchange', syncHashTabFromLocation);

    shell.querySelectorAll('[data-tma-tab]').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        var tabTarget = btn.getAttribute('data-tma-tab');
        if (btn.hasAttribute('data-qa-anim')) {
          setTimeout(function () { setTab(tabTarget); }, 300);
        } else {
          setTab(tabTarget);
        }
      });
    });

    shell.querySelectorAll('[data-tma-href]').forEach(function (card) {
      card.addEventListener('click', function (e) {
        if (e.target && e.target.closest && e.target.closest('[data-tma-stop="1"], a, button')) return;
        window.location.href = card.getAttribute('data-tma-href');
      });
    });

    shell.addEventListener('click', function (e) {
      var a = e.target && e.target.closest ? e.target.closest('a[href^="/smart-tour-booking"], a[href^="/smart-hotel-booking"], a[href^="/cab-service"], a[href^="/travel-booking"], a[href^="/vacation-escape"]') : null;
      if (a) {
        var href = a.getAttribute('href') || '';
        if (href && !/[?&]pwa=1(?:&|$)/.test(href)) {
          a.setAttribute('href', href + (href.indexOf('?') === -1 ? '?pwa=1' : '&pwa=1'));
        }
      }
      var placeCard = e.target && e.target.closest ? e.target.closest('.tma-place-card') : null;
      if (!placeCard) return;
      if (e.target.closest('a, button')) return;
      var cta = placeCard.querySelector('a.tma-pill-cta');
      if (cta && cta.getAttribute('href')) {
        var cHref = cta.getAttribute('href');
        window.location.href = /[?&]pwa=1(?:&|$)/.test(cHref) ? cHref : (cHref + (cHref.indexOf('?') === -1 ? '?pwa=1' : '&pwa=1'));
      }
    });

    // Render full Vacation Escape Catalog -> Detail -> Booking Form -> Confirmed Flow
    (function initSubpages() {
      var vacationPackages = [
        { id: 'andaman-paradise', title: 'Andaman Paradise', destination: 'Andaman & Nicobar', category: 'Beach', durationLabel: '4 Nights / 5 Days', nights: 4, pricePerPersonINR: 18500, discountBadge: '5% OFF', rating: 4.8, reviewsLabel: '2.5k+ reviews', image: '/images/covers/andaman-paradise.jpg', inclusions: ['Flight Included', 'Hotel Stay', 'Meals Included', 'Transfers'], highlights: ['4 Nights / 5 Days', 'Visit Cellular Jail, Radhanagar Beach', 'Premium Beachfront Hotel Stay', 'Makruzz Cruise Ferry & Coral Transfers'] },
        { id: 'himachal-adventure', title: 'Himachal Adventure', destination: 'Manali, Himachal Pradesh', category: 'Hill Station', durationLabel: '5 Nights / 6 Days', nights: 5, pricePerPersonINR: 14999, discountBadge: '10% OFF', rating: 4.7, reviewsLabel: '1.8k+ reviews', image: '/images/covers/himachal-adventure.jpg', inclusions: ['Volvo / Cab', 'Hotel Stay', 'Meals Included', 'Transfers'], highlights: ['5 Nights / 6 Days', 'Solang Valley, Atal Tunnel & Sissu Snow Points', 'Riverside Boutique Mountain Cottage Stay'] },
        { id: 'kerala-backwaters', title: 'Kerala Backwaters & Munnar', destination: 'Alleppey & Munnar, Kerala', category: 'Beach', durationLabel: '4 Nights / 5 Days', nights: 4, pricePerPersonINR: 16500, discountBadge: '8% OFF', rating: 4.9, reviewsLabel: '2.1k+ reviews', image: '/images/covers/kerala-backwaters.jpg', inclusions: ['Private Cab', 'Houseboat Stay', 'Meals Included', 'Transfers'], highlights: ['4 Nights / 5 Days', 'Private AC Houseboat in Alleppey Backwaters', 'Munnar Tea Estates & Spice Plantation Tour'] },
        { id: 'kashmir-alpine', title: 'Kashmir Alpine Escape', destination: 'Srinagar & Gulmarg, J&K', category: 'Hill Station', durationLabel: '5 Nights / 6 Days', nights: 5, pricePerPersonINR: 22500, discountBadge: '5% OFF', rating: 4.9, reviewsLabel: '1.9k+ reviews', image: '/images/covers/kashmir-alpine.jpg', inclusions: ['Flight Assist', 'Houseboat + Hotel', 'Meals Included', 'Transfers'], highlights: ['5 Nights / 6 Days', 'Dal Lake Shikara Ride & Gulmarg Gondola', 'Pahalgam Betaab Valley & Mughal Gardens'] },
        { id: 'goa-coastal', title: 'Goa Sun & Catamaran Retreat', destination: 'North & South Goa', category: 'Beach', durationLabel: '4 Nights / 5 Days', nights: 4, pricePerPersonINR: 15800, discountBadge: '10% OFF', rating: 4.8, reviewsLabel: '3.1k+ reviews', image: '/images/covers/goa-coastal.jpg', inclusions: ['Resort Stay', 'Cruise Pass', 'Breakfast Included', 'Transfers'], highlights: ['4 Nights / 5 Days', 'Mandovi Sunset Cruise & Old Goa Heritage', 'Dudhsagar Falls Excursion & Beach Resort'] },
        { id: 'udaipur-heritage', title: 'Udaipur & Jaipur Royal Tour', destination: 'Udaipur & Jaipur, Rajasthan', category: 'Heritage', durationLabel: '4 Nights / 5 Days', nights: 4, pricePerPersonINR: 19500, discountBadge: '7% OFF', rating: 4.8, reviewsLabel: '1.4k+ reviews', image: '/images/covers/udaipur-heritage.jpg', inclusions: ['Chauffeur Cab', 'Heritage Haveli', 'Meals Included', 'Transfers'], highlights: ['4 Nights / 5 Days', 'Lake Pichola Sunset Boat & City Palace', 'Amber Fort & Authentic Rajasthani Dinner'] },
        { id: 'coorg-ooty', title: 'Coorg & Ooty Mist Hills', destination: 'Coorg & Ooty, South India', category: 'Hill Station', durationLabel: '3 Nights / 4 Days', nights: 3, pricePerPersonINR: 12900, discountBadge: '5% OFF', rating: 4.7, reviewsLabel: '1.2k+ reviews', image: '/images/covers/coorg-ooty.jpg', inclusions: ['Private AC Cab', 'Estate Villa', 'Breakfast Included', 'Transfers'], highlights: ['3 Nights / 4 Days', 'Abbey Falls, Dubare Camp & Botanical Gardens', 'Tranquil Coffee Plantation Stay'] }
      ];
      var internationalPackages = [
        { id: 'dubai-international', title: 'Dubai Skyline & Desert Retreat', destination: 'Dubai, UAE', category: 'International', durationLabel: '4 Nights / 5 Days', nights: 4, pricePerPersonINR: 34500, discountBadge: '12% OFF', rating: 4.9, reviewsLabel: '1.6k+ reviews', image: '/images/covers/dubai-international.jpg', inclusions: ['Flight Included', '4-Star Hotel', 'Breakfast & Safari', 'Airport Transfers'], highlights: ['4 Nights / 5 Days', 'Burj Khalifa 124th Floor & Dhow Cruise', 'Red Dunes Desert Safari with BBQ Dinner'] }
      ];
      var activeIntlCountry = 'All';
      var INTL_PWA_REGEX = /\b(nepal|kathmandu|pokhara|vietnam|hanoi|phu\s*quoc|ho\s*chi\s*minh|da\s*nang|singapore|sri\s*lanka|colombo|kandy|malaysia|kuala\s*lumpur|langkawi|thailand|bangkok|pattaya|phuket|krabi|dubai|uae|abu\s*dhabi|bali|indonesia|maldives|mauritius|bhutan|paro|thimphu|europe|switzerland|paris|london|italy|rome|japan|tokyo|south\s*korea|seoul|kazakhstan|almaty|azerbaijan|baku|tbilisi|oman|muscat|turkey|istanbul|egypt|cairo|australia|new\s*zealand|international|overseas|abroad)\b/i;
      function isInternationalPkg(row) {
        if (!row) return false;
        var c = String(row.category || '').toLowerCase();
        if (c.indexOf('international') !== -1) return true;
        return INTL_PWA_REGEX.test(String(row.destination || '') + ' ' + String(row.title || ''));
      }

      var selectedVacPkg = vacationPackages[0];
      var selectedPkgMode = 'vacation';
      var selectedVacTravelers = 2;
      var activeVacCat = 'All';
      var trekPackages = [
        {
          id: 'trek-hampta-pass',
          title: 'Hampta Pass Crossover Trek',
          destination: 'Manali to Chandra Valley, Himachal Pradesh',
          difficulty: 'Moderate',
          altitudeFt: '14,039 ft',
          durationLabel: '4 Nights / 5 Days',
          nights: 4,
          pricePerPersonINR: 8999,
          discountBadge: '10% OFF',
          rating: 4.9,
          reviewsLabel: '1.6k+ trekkers',
          image: '/images/hero-himalaya.jpg',
          inclusions: ['Trek Leader & Guides', 'Alpine Tents & Sleeping Bags', 'All Nutritious Meals', 'Forest Permits'],
          highlights: ['4 Nights / 5 Days · Max Altitude 14,039 ft', 'Cross-over from green Kullu Valley to barren Lahaul', 'Optional drive to crescent-shaped Chandratal Lake']
        }
      ];
      var activeTrekDiff = 'All';
      var vacDateDefault = new Date(Date.now() + 7 * 86400000).toISOString().split('T')[0];

      function updateDetailTotals() {
        var totEl = document.getElementById('tmaVacDetTotalTxt');
        var cntEl = document.getElementById('tmaVacStepCount');
        if (cntEl) cntEl.textContent = String(selectedVacTravelers);
        if (totEl && selectedVacPkg) {
          var total = selectedVacPkg.pricePerPersonINR * selectedVacTravelers;
          totEl.textContent = 'Total: ₹' + total.toLocaleString('en-IN') + ' (' + selectedVacTravelers + ' travelers)';
        }
      }

      function openPackageDetail(found, mode) {
        selectedVacPkg = found;
        selectedPkgMode = mode || 'vacation';
        var backBtn = document.getElementById('tmaVacDetBackBtn');
        if (backBtn) {
          backBtn.setAttribute('data-tma-tab', selectedPkgMode === 'trek' ? 'trekkings' : (selectedPkgMode === 'international' ? 'international' : 'vacation-escape'));
          backBtn.innerHTML = selectedPkgMode === 'trek' ? '&larr; Treks' : (selectedPkgMode === 'international' ? '&larr; International' : '&larr; Packages');
        }
        var bookBtn = document.getElementById('tmaVacBookPkgBtn');
        if (bookBtn) {
          bookBtn.innerHTML = selectedPkgMode === 'trek' ? 'Book This Trek &rarr;' : 'Book This Package &rarr;';
        }
        var imgEl = document.getElementById('tmaVacDetImg');
        var badgeEl = document.getElementById('tmaVacDetBadge');
        var titleEl = document.getElementById('tmaVacDetTitle');
        var ratEl = document.getElementById('tmaVacDetRating');
        var prEl = document.getElementById('tmaVacDetPrice');
        var incEl = document.getElementById('tmaVacDetInclusions');
        var hlEl = document.getElementById('tmaVacDetHighlights');
        var dtEl = document.getElementById('tmaVacDetDate');

        if (imgEl) imgEl.src = found.image;
        if (badgeEl) {
          var badgeTxt = found.discountBadge || (selectedPkgMode === 'trek' ? (found.difficulty || 'TREK') : (found.durationLabel || 'VERIFIED'));
          badgeEl.textContent = badgeTxt;
          badgeEl.style.display = badgeTxt ? 'inline-block' : 'none';
        }
        if (titleEl) titleEl.textContent = found.title;
        if (ratEl) {
          var altTxt = found.altitudeFt ? (' · ' + esc(found.altitudeFt)) : '';
          ratEl.innerHTML = '&#9733; ' + found.rating + ' (' + esc(found.reviewsLabel || 'Verified') + ') · ' + esc(found.destination) + altTxt;
        }
        if (prEl) {
          var origAmt = Number(found.baseRatePerPersonINR || 0);
          var sellAmt = Number(found.pricePerPersonINR || 0);
          prEl.innerHTML = '&#8377;' + sellAmt.toLocaleString('en-IN') +
            (origAmt > sellAmt ? ' <small style="font-size:13px;color:#6E727B;text-decoration:line-through;font-weight:500;margin-left:6px;">&#8377;' + origAmt.toLocaleString('en-IN') + '</small>' : '');
        }
        if (incEl) {
          var incArr = Array.isArray(found.inclusions) ? found.inclusions : [];
          incEl.style.display = incArr.length ? 'grid' : 'none';
          incEl.innerHTML = incArr.map(function (inc) {
            return '<div class="tma-vac-inc-item">' + esc(inc) + '</div>';
          }).join('');
        }
        if (hlEl) {
          var hlArr = Array.isArray(found.highlights) ? found.highlights : [];
          if (hlArr.length) {
            hlEl.innerHTML = hlArr.map(function (h) {
              return '<div><span style="color:#10B981;font-weight:800;">&#10003;</span> ' + esc(h) + '</div>';
            }).join('');
          } else if (found.overview) {
            hlEl.innerHTML = '<div style="line-height:1.6;">' + esc(found.overview) + '</div>';
          } else {
            hlEl.innerHTML = '<div>' + esc(found.durationLabel || '') + ' · ' + esc(found.destination || '') + '</div>';
          }
        }
        if (dtEl) {
          dtEl.min = today;
          if (!dtEl.value) dtEl.value = vacDateDefault;
        }
        updateDetailTotals();
        setTab('vacation-detail');
      }

      function openVacationDetail(pkgId) {
        var found = vacationPackages.find(function (p) { return p.id === pkgId; }) || vacationPackages[0];
        openPackageDetail(found, 'vacation');
      }

      function openInternationalDetail(pkgId) {
        var found = internationalPackages.find(function (p) { return p.id === pkgId; }) || internationalPackages[0];
        openPackageDetail(found, 'international');
      }

      function openTrekDetail(trekId) {
        var found = trekPackages.find(function (t) { return t.id === trekId; }) || trekPackages[0];
        openPackageDetail(found, 'trek');
      }

      function openVacationBookingForm() {
        var pkg = selectedVacPkg || vacationPackages[0];
        var dtVal = document.getElementById('tmaVacDetDate')?.value || vacDateDefault;
        var sumEl = document.getElementById('tmaVacFormPkgSummary');
        var total = pkg.pricePerPersonINR * selectedVacTravelers;
        if (sumEl) {
          sumEl.textContent = pkg.title + ' (' + pkg.durationLabel + ') · ₹' + total.toLocaleString('en-IN') + ' Total';
        }

        // Prefill signed-in profile details if available
        try {
          var u = JSON.parse(window.sessionStorage.getItem('tm_customer_user') || window.localStorage.getItem('tm_customer_user') || 'null');
          if (u) {
            if (u.displayName && !document.getElementById('tmaVacFullName').value) document.getElementById('tmaVacFullName').value = u.displayName;
            if (u.phone && !document.getElementById('tmaVacPhone').value) document.getElementById('tmaVacPhone').value = u.phone;
            if (u.address && !document.getElementById('tmaVacPickup').value) document.getElementById('tmaVacPickup').value = [u.address, u.city].filter(Boolean).join(', ');
          }
        } catch (_) {}

        var pplSel = document.getElementById('tmaVacPeople');
        if (pplSel) pplSel.value = String(selectedVacTravelers);
        var destIn = document.getElementById('tmaVacDest');
        if (destIn) destIn.value = pkg.destination;
        var dtIn = document.getElementById('tmaVacFormDate');
        if (dtIn) { dtIn.min = today; dtIn.value = dtVal; }

        var al = document.getElementById('tmaVacBookAlert');
        if (al) { al.className = 'tma-auth-alert'; al.textContent = ''; }
        setTab('vacation-booking');
      }

      function matchesVacationCategory(pkgCat, filterCat) {
        if (!filterCat || filterCat === 'All') return true;
        var c = String(pkgCat || '').toLowerCase();
        var f = String(filterCat).toLowerCase();
        if (c === f) return true;
        if (f === 'beach') return c.indexOf('beach') !== -1 || c.indexOf('coastal') !== -1;
        if (f === 'hill station') return c.indexOf('hill') !== -1 || c.indexOf('himalaya') !== -1 || c.indexOf('mountain') !== -1 || c.indexOf('trek') !== -1;
        if (f === 'heritage') return c.indexOf('heritage') !== -1 || c.indexOf('circuit') !== -1;
        if (f === 'adventure') return c.indexOf('adventure') !== -1 || c.indexOf('wildlife') !== -1 || c.indexOf('trek') !== -1;
        if (f === 'pilgrimage') return c.indexOf('pilgrimage') !== -1 || c.indexOf('spiritual') !== -1;
        if (f === 'international') return c.indexOf('international') !== -1;
        return false;
      }

      function renderVacationCatalog() {
        var vacEl = document.getElementById('tmaVacationList');
        if (!vacEl) return;
        var q = (document.getElementById('tmaVacSearch')?.value || '').trim().toLowerCase();
        var domesticVacs = vacationPackages.filter(function (v) { return !isInternationalPkg(v); });
        var filtered = domesticVacs.filter(function (v) {
          if (!matchesVacationCategory(v.category, activeVacCat)) return false;
          if (!q) return true;
          return (v.title + ' ' + v.destination + ' ' + v.category + ' ' + (v.overview || '')).toLowerCase().indexOf(q) !== -1;
        });

        if (!filtered.length) {
          vacEl.innerHTML = '<div style="background:#fff;border-radius:14px;padding:24px;text-align:center;color:#6E727B;">No matching vacation packages found. Try clearing your search.</div>';
          return;
        }

        vacEl.innerHTML = filtered.map(function (v) {
          var badgeHtml = v.discountBadge ? ('<span class="tma-vac-badge-off">' + esc(v.discountBadge) + '</span>') : '';
          var origPrice = Number(v.baseRatePerPersonINR || 0);
          var sellPrice = Number(v.pricePerPersonINR || 0);
          var origHtml = origPrice > sellPrice ? ('<small style="font-size:11px;color:#6E727B;text-decoration:line-through;margin-right:4px;">&#8377;' + origPrice.toLocaleString('en-IN') + '</small>') : '';
          return [
            '<article class="tma-place-card" data-vac-pkg-id="' + esc(v.id) + '" style="position:relative;">',
            '  <div style="position:relative;">',
            '    <img class="tma-place-img" src="' + esc(v.image || '/images/circuit-goa.jpg') + '" alt="' + esc(v.title) + '" loading="lazy">',
            favButtonHtml({ id: v.id, title: v.title, subtitle: v.destination + ' · ₹' + sellPrice.toLocaleString('en-IN') + '/person', image: v.image || '/images/circuit-goa.jpg', href: '/vacation-escape?pwa=1', kind: 'vacation' }),
            badgeHtml,
            '  </div>',
            '  <div class="tma-place-body">',
            '    <div class="tma-place-meta"><span class="tma-place-tag">' + esc(v.category) + '</span><span class="tma-place-dur">' + esc(v.durationLabel) + '</span></div>',
            '    <div class="tma-place-title">' + esc(v.title) + '</div>',
            '    <div class="tma-place-desc">' + esc(v.destination) + ' · &#9733; ' + esc(String(v.rating || '4.8')) + ' (' + esc(v.reviewsLabel || 'Verified') + ')</div>',
            '    <div class="tma-place-foot">',
            '      <div class="tma-place-price">' + origHtml + '&#8377;' + sellPrice.toLocaleString('en-IN') + '<span>/person</span></div>',
            '      <button type="button" class="tma-pill-cta is-amber" data-open-vac-pkg="' + esc(v.id) + '">Book / View &rarr;</button>',
            '    </div>',
            '  </div>',
            '</article>'
          ].join('');
        }).join('');

        vacEl.querySelectorAll('[data-vac-pkg-id]').forEach(function (card) {
          card.addEventListener('click', function () {
            openVacationDetail(card.getAttribute('data-vac-pkg-id'));
          });
        });

        var homePreviewEl = document.getElementById('tmaHomeVacPreview');
        if (homePreviewEl) {
          homePreviewEl.innerHTML = domesticVacs.slice(0, 2).map(function (v) {
            return [
              '<article class="tma-place-card" data-home-vac-id="' + esc(v.id) + '" style="position:relative;">',
              '  <div style="position:relative;">',
              '    <img class="tma-place-img" src="' + v.image + '" alt="' + esc(v.title) + '">',
              favButtonHtml({ id: v.id, title: v.title, subtitle: v.destination + ' · ₹' + v.pricePerPersonINR.toLocaleString('en-IN') + '/person', image: v.image, href: '/vacation-escape?pwa=1', kind: 'vacation' }),
              '    <span class="tma-vac-badge-off">' + esc(v.discountBadge) + '</span>',
              '  </div>',
              '  <div class="tma-place-body">',
              '    <div class="tma-place-title">' + esc(v.title) + '</div>',
              '    <div class="tma-place-desc">' + esc(v.destination) + ' · &#9733; ' + v.rating + ' (' + esc(v.reviewsLabel) + ')</div>',
              '    <div class="tma-place-foot">',
              '      <div class="tma-place-price">&#8377;' + v.pricePerPersonINR.toLocaleString('en-IN') + '<span>/person</span></div>',
              '      <span class="tma-pill-cta is-amber">View Package &rarr;</span>',
              '    </div>',
              '  </div>',
              '</article>'
            ].join('');
          }).join('');
          homePreviewEl.querySelectorAll('[data-home-vac-id]').forEach(function (card) {
            card.addEventListener('click', function () {
              openVacationDetail(card.getAttribute('data-home-vac-id'));
            });
          });
        }
      }

      function renderInternationalCatalog() {
        var intlEl = document.getElementById('tmaIntlList');
        if (intlEl) {
          var q = (document.getElementById('tmaIntlSearch')?.value || '').trim().toLowerCase();
          var filtered = internationalPackages.filter(function (v) {
            if (activeIntlCountry !== 'All') {
              var hay = (String(v.destination || '') + ' ' + String(v.title || '')).toLowerCase();
              var key = activeIntlCountry.toLowerCase();
              if (key === 'thailand') {
                if (!/thailand|bangkok|pattaya|phuket|krabi/.test(hay)) return false;
              } else if (key === 'dubai') {
                if (!/dubai|uae|abu dhabi/.test(hay)) return false;
              } else if (key === 'bali') {
                if (!/bali|indonesia/.test(hay)) return false;
              } else if (hay.indexOf(key) === -1) {
                return false;
              }
            }
            if (!q) return true;
            return (v.title + ' ' + v.destination + ' ' + v.category + ' ' + (v.overview || '')).toLowerCase().indexOf(q) !== -1;
          });
          if (!filtered.length) {
            intlEl.innerHTML = '<div style="background:#fff;border-radius:14px;padding:24px;text-align:center;color:#6E727B;">No matching international packages found. Try clearing your search.</div>';
          } else {
            intlEl.innerHTML = filtered.map(function (v) {
              var badgeHtml = v.discountBadge ? ('<span class="tma-vac-badge-off">' + esc(v.discountBadge) + '</span>') : '';
              var origPrice = Number(v.baseRatePerPersonINR || 0);
              var sellPrice = Number(v.pricePerPersonINR || 0);
              var origHtml = origPrice > sellPrice ? ('<small style="font-size:11px;color:#6E727B;text-decoration:line-through;margin-right:4px;">&#8377;' + origPrice.toLocaleString('en-IN') + '</small>') : '';
              return [
                '<article class="tma-place-card" data-intl-pkg-id="' + esc(v.id) + '" style="position:relative;">',
                '  <div style="position:relative;">',
                '    <img class="tma-place-img" src="' + esc(v.image || '/images/circuit-golden-triangle.jpg') + '" alt="' + esc(v.title) + '" loading="lazy">',
                favButtonHtml({ id: v.id, title: v.title, subtitle: v.destination + ' · ₹' + sellPrice.toLocaleString('en-IN') + '/person', image: v.image || '/images/circuit-golden-triangle.jpg', href: '/vacation-escape?pwa=1', kind: 'vacation' }),
                badgeHtml,
                '  </div>',
                '  <div class="tma-place-body">',
                '    <div class="tma-place-meta"><span class="tma-place-tag">International</span><span class="tma-place-dur">' + esc(v.durationLabel) + '</span></div>',
                '    <div class="tma-place-title">' + esc(v.title) + '</div>',
                '    <div class="tma-place-desc">' + esc(v.destination) + ' · &#9733; ' + esc(String(v.rating || '4.8')) + ' (' + esc(v.reviewsLabel || 'Verified') + ')</div>',
                '    <div class="tma-place-foot">',
                '      <div class="tma-place-price">' + origHtml + '&#8377;' + sellPrice.toLocaleString('en-IN') + '<span>/person</span></div>',
                '      <button type="button" class="tma-pill-cta is-amber">Book / View &rarr;</button>',
                '    </div>',
                '  </div>',
                '</article>'
              ].join('');
            }).join('');
            intlEl.querySelectorAll('[data-intl-pkg-id]').forEach(function (card) {
              card.addEventListener('click', function () {
                openInternationalDetail(card.getAttribute('data-intl-pkg-id'));
              });
            });
          }
        }

        var homeIntlEl = document.getElementById('tmaHomeIntlPreview');
        if (homeIntlEl) {
          homeIntlEl.innerHTML = internationalPackages.slice(0, 2).map(function (v) {
            return [
              '<article class="tma-place-card" data-home-intl-id="' + esc(v.id) + '" style="position:relative;">',
              '  <div style="position:relative;">',
              '    <img class="tma-place-img" src="' + esc(v.image || '/images/circuit-golden-triangle.jpg') + '" alt="' + esc(v.title) + '">',
              '    <span class="tma-vac-badge-off">' + esc(v.discountBadge || 'INTL') + '</span>',
              '  </div>',
              '  <div class="tma-place-body">',
              '    <div class="tma-place-title">' + esc(v.title) + '</div>',
              '    <div class="tma-place-desc">' + esc(v.destination) + ' · &#9733; ' + esc(String(v.rating || '4.9')) + ' (' + esc(v.reviewsLabel || 'Verified') + ')</div>',
              '    <div class="tma-place-foot">',
              '      <div class="tma-place-price">&#8377;' + Number(v.pricePerPersonINR || 0).toLocaleString('en-IN') + '<span>/person</span></div>',
              '      <span class="tma-pill-cta is-amber">View Package &rarr;</span>',
              '    </div>',
              '  </div>',
              '</article>'
            ].join('');
          }).join('');
          homeIntlEl.querySelectorAll('[data-home-intl-id]').forEach(function (card) {
            card.addEventListener('click', function () {
              openInternationalDetail(card.getAttribute('data-home-intl-id'));
            });
          });
        }
      }

      function renderTrekCatalog() {
        var trekEl = document.getElementById('tmaTrekList');
        if (trekEl) {
          var q = (document.getElementById('tmaTrekSearch')?.value || '').trim().toLowerCase();
          var filtered = trekPackages.filter(function (t) {
            if (activeTrekDiff !== 'All' && String(t.difficulty || '').toLowerCase() !== activeTrekDiff.toLowerCase()) return false;
            if (!q) return true;
            return (t.title + ' ' + t.destination + ' ' + (t.difficulty || '') + ' ' + (t.altitudeFt || '')).toLowerCase().indexOf(q) !== -1;
          });
          if (!filtered.length) {
            trekEl.innerHTML = '<div style="background:#fff;border-radius:14px;padding:24px;text-align:center;color:#6E727B;">No matching treks found. Try clearing your search.</div>';
          } else {
            trekEl.innerHTML = filtered.map(function (t) {
              var badgeTxt = t.discountBadge || t.difficulty || 'TREK';
              var origP = Number(t.baseRatePerPersonINR || 0);
              var sellP = Number(t.pricePerPersonINR || 0);
              var origHtml = origP > sellP ? ('<small style="font-size:11px;color:#6E727B;text-decoration:line-through;margin-right:4px;">&#8377;' + origP.toLocaleString('en-IN') + '</small>') : '';
              return [
                '<article class="tma-place-card" data-trek-pkg-id="' + esc(t.id) + '" style="position:relative;">',
                '  <div style="position:relative;">',
                '    <img class="tma-place-img" src="' + esc(t.image || '/images/hero-himalaya.jpg') + '" alt="' + esc(t.title) + '" loading="lazy">',
                favButtonHtml({ id: t.id, title: t.title, subtitle: t.destination + ' · ₹' + sellP.toLocaleString('en-IN') + '/person', image: t.image || '/images/hero-himalaya.jpg', href: '/smart-tour-booking?pwa=1', kind: 'trek' }),
                (badgeTxt ? '    <span class="tma-vac-badge-off">' + esc(badgeTxt) + '</span>' : ''),
                '  </div>',
                '  <div class="tma-place-body">',
                '    <div class="tma-place-meta"><span class="tma-place-tag">' + esc(t.difficulty || 'Moderate') + (t.altitudeFt ? ' · ' + esc(t.altitudeFt) : '') + '</span><span class="tma-place-dur">' + esc(t.durationLabel) + '</span></div>',
                '    <div class="tma-place-title">' + esc(t.title) + '</div>',
                '    <div class="tma-place-desc">' + esc(t.destination) + ' · &#9733; ' + esc(String(t.rating || '4.8')) + ' (' + esc(t.reviewsLabel || 'Verified') + ')</div>',
                '    <div class="tma-place-foot">',
                '      <div class="tma-place-price">' + origHtml + '&#8377;' + sellP.toLocaleString('en-IN') + '<span>/person</span></div>',
                '      <button type="button" class="tma-pill-cta is-amber">Book / View &rarr;</button>',
                '    </div>',
                '  </div>',
                '</article>'
              ].join('');
            }).join('');
            trekEl.querySelectorAll('[data-trek-pkg-id]').forEach(function (card) {
              card.addEventListener('click', function () {
                openTrekDetail(card.getAttribute('data-trek-pkg-id'));
              });
            });
          }
        }

        var homeTrekEl = document.getElementById('tmaHomeTrekPreview');
        if (homeTrekEl) {
          homeTrekEl.innerHTML = trekPackages.slice(0, 2).map(function (t) {
            return [
              '<article class="tma-place-card" data-home-trek-id="' + esc(t.id) + '" style="position:relative;">',
              '  <div style="position:relative;">',
              '    <img class="tma-place-img" src="' + t.image + '" alt="' + esc(t.title) + '">',
              favButtonHtml({ id: t.id, title: t.title, subtitle: t.destination + ' · ₹' + t.pricePerPersonINR.toLocaleString('en-IN') + '/person', image: t.image, href: '/smart-tour-booking?pwa=1', kind: 'trek' }),
              '    <span class="tma-vac-badge-off">' + esc(t.discountBadge || t.difficulty || 'TREK') + '</span>',
              '  </div>',
              '  <div class="tma-place-body">',
              '    <div class="tma-place-meta"><span class="tma-place-tag">' + esc(t.difficulty || 'Moderate') + (t.altitudeFt ? ' · ' + esc(t.altitudeFt) : '') + '</span><span class="tma-place-dur">' + esc(t.durationLabel) + '</span></div>',
              '    <div class="tma-place-title">' + esc(t.title) + '</div>',
              '    <div class="tma-place-desc">' + esc(t.destination) + '</div>',
              '    <div class="tma-place-foot">',
              '      <div class="tma-place-price">&#8377;' + t.pricePerPersonINR.toLocaleString('en-IN') + '<span>/person</span></div>',
              '      <span class="tma-pill-cta is-amber">View Trek &rarr;</span>',
              '    </div>',
              '  </div>',
              '</article>'
            ].join('');
          }).join('');
          homeTrekEl.querySelectorAll('[data-home-trek-id]').forEach(function (card) {
            card.addEventListener('click', function () {
              openTrekDetail(card.getAttribute('data-home-trek-id'));
            });
          });
        }
      }

      // Wire Vacation Catalog controls
      renderVacationCatalog();
      renderInternationalCatalog();
      renderTrekCatalog();
      fetch('/api/international-packages')
        .then(function (r) { return r && r.ok ? r.json() : null; })
        .then(function (d) {
          if (d && Array.isArray(d.packages) && d.packages.length) {
            internationalPackages = d.packages;
            renderInternationalCatalog();
          }
        }).catch(function () {});

      var intlSearchEl = document.getElementById('tmaIntlSearch');
      if (intlSearchEl) intlSearchEl.addEventListener('input', renderInternationalCatalog);

      var intlFilterRow = document.getElementById('tmaIntlFilters');
      if (intlFilterRow) {
        intlFilterRow.querySelectorAll('[data-intl-country]').forEach(function (chip) {
          chip.addEventListener('click', function () {
            intlFilterRow.querySelectorAll('[data-intl-country]').forEach(function (c) { c.classList.remove('is-active'); });
            chip.classList.add('is-active');
            activeIntlCountry = chip.getAttribute('data-intl-country') || 'All';
            renderInternationalCatalog();
          });
        });
      }
      fetch('/api/treks')
        .then(function (r) { return r && r.ok ? r.json() : null; })
        .then(function (d) {
          if (d && Array.isArray(d.treks) && d.treks.length) {
            trekPackages = d.treks;
            renderTrekCatalog();
          }
        }).catch(function () {});

      var trekSearchEl = document.getElementById('tmaTrekSearch');
      if (trekSearchEl) trekSearchEl.addEventListener('input', renderTrekCatalog);

      var trekFilterRow = document.getElementById('tmaTrekFilters');
      if (trekFilterRow) {
        trekFilterRow.querySelectorAll('[data-trek-diff]').forEach(function (chip) {
          chip.addEventListener('click', function () {
            trekFilterRow.querySelectorAll('[data-trek-diff]').forEach(function (c) { c.classList.remove('is-active'); });
            chip.classList.add('is-active');
            activeTrekDiff = chip.getAttribute('data-trek-diff') || 'All';
            renderTrekCatalog();
          });
        });
      }
      fetch('/api/vacation-packages')
        .then(function (r) { return r && r.ok ? r.json() : null; })
        .then(function (d) {
          if (d && Array.isArray(d.packages) && d.packages.length) {
            vacationPackages = d.packages;
            renderVacationCatalog();
          }
        }).catch(function () {});

      var vacSearchEl = document.getElementById('tmaVacSearch');
      if (vacSearchEl) vacSearchEl.addEventListener('input', renderVacationCatalog);

      var vacFilterRow = document.getElementById('tmaVacFilters');
      if (vacFilterRow) {
        vacFilterRow.querySelectorAll('[data-vac-cat]').forEach(function (chip) {
          chip.addEventListener('click', function () {
            vacFilterRow.querySelectorAll('[data-vac-cat]').forEach(function (c) { c.classList.remove('is-active'); });
            chip.classList.add('is-active');
            activeVacCat = chip.getAttribute('data-vac-cat') || 'All';
            renderVacationCatalog();
          });
        });
      }

      document.getElementById('tmaVacStepMinus')?.addEventListener('click', function () {
        selectedVacTravelers = Math.max(1, selectedVacTravelers - 1);
        updateDetailTotals();
      });
      document.getElementById('tmaVacStepPlus')?.addEventListener('click', function () {
        selectedVacTravelers = Math.min(20, selectedVacTravelers + 1);
        updateDetailTotals();
      });
      document.getElementById('tmaVacBookPkgBtn')?.addEventListener('click', openVacationBookingForm);

      var vacBookForm = document.getElementById('tmaVacBookingForm');
      if (vacBookForm) {
        vacBookForm.addEventListener('submit', function (e) {
          e.preventDefault();
          var al = document.getElementById('tmaVacBookAlert');
          if (al) { al.className = 'tma-auth-alert'; al.textContent = ''; }
          if (!isSessionAuthenticated && !hasCachedCustomerAuth()) {
            if (al) {
              al.className = 'tma-auth-alert is-error';
              al.textContent = 'Please sign in or log in first to confirm your booking.';
            }
            openSignInPage();
            showAuthAlert('Please sign in or log in first to confirm your booking.', 'info');
            return;
          }
          var btn = document.getElementById('tmaVacConfirmBtn');
          if (!isSessionAuthenticated && !hasCachedCustomerAuth()) {
            if (al) {
              al.className = 'tma-auth-alert is-error';
              al.textContent = 'Please sign in first to confirm your booking.';
            }
            openSignInPage();
            return;
          }
          btn.disabled = true;
          btn.textContent = 'Checking Payment...';

          var tok = getCustomerToken();
          var hdrs = { 'Content-Type': 'application/json' };
          if (tok) hdrs['Authorization'] = 'Bearer ' + tok;

          var bookingPayload = {
            packageId: selectedVacPkg ? selectedVacPkg.id : 'andaman-paradise',
            trekId: selectedVacPkg ? selectedVacPkg.id : undefined,
            passengerName: document.getElementById('tmaVacFullName').value.trim(),
            age: document.getElementById('tmaVacAge').value,
            contactNumber: document.getElementById('tmaVacPhone').value.trim(),
            numPeople: document.getElementById('tmaVacPeople').value,
            pickupAddress: document.getElementById('tmaVacPickup').value.trim(),
            destination: document.getElementById('tmaVacDest').value.trim(),
            travelDate: document.getElementById('tmaVacFormDate').value,
            specialRequirements: document.getElementById('tmaVacSpecial').value.trim()
          };
          var bookingEndpoint = selectedPkgMode === 'trek' ? '/api/trek-bookings' : '/api/vacation-bookings';
          if (window.TripMozyAnalytics) window.TripMozyAnalytics.track('booking_submitted', { pagePath: '/pwa/' + (selectedPkgMode === 'trek' ? 'trekkings' : (selectedPkgMode === 'international' ? 'international' : 'vacation-booking')) });

          var submitFinalBooking = function (paymentMeta) {
            btn.textContent = 'Confirming Booking...';
            var payload = Object.assign({}, bookingPayload, paymentMeta || {});
            return fetch(bookingEndpoint, {
              method: 'POST',
              headers: hdrs,
              credentials: 'same-origin',
              body: JSON.stringify(payload)
            }).then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
              .then(function (res) {
                if (!res.ok) {
                  if (al) {
                    al.className = 'tma-auth-alert is-error';
                    al.textContent = (res.d && res.d.error) || 'Could not confirm vacation booking';
                  }
                  return;
                }
                var b = res.d.booking;
                if (window.TripMozyAnalytics) window.TripMozyAnalytics.track('booking_confirmed', { pagePath: '/pwa/' + (selectedPkgMode === 'trek' ? 'trekkings' : (selectedPkgMode === 'international' ? 'international' : 'vacation-confirmed')) });
                var refEl = document.getElementById('tmaVacConfRef');
                if (refEl) refEl.textContent = b.bookingReference;
                var detEl = document.getElementById('tmaVacConfDetails');
                if (detEl) {
                  detEl.innerHTML =
                    '<div><strong>Package:</strong> ' + esc(b.packageTitle) + '</div>' +
                    '<div><strong>Destination:</strong> ' + esc(b.destination) + '</div>' +
                    '<div><strong>Travel Date:</strong> ' + esc(b.travelDate) + ' – ' + esc(b.returnDate) + '</div>' +
                    '<div><strong>Guests:</strong> ' + esc(String(b.numTravelers)) + ' People</div>' +
                    '<div><strong>Total Amount:</strong> ₹' + Number(b.totalAmountINR).toLocaleString('en-IN') + '</div>';
                }
                setTab('vacation-confirmed');
              });
          };

          fetch('/api/payment/config', { credentials: 'same-origin' })
            .then(function (r) { return r.ok ? r.json() : { isPaused: true }; })
            .catch(function () { return { isPaused: true }; })
            .then(function (cfg) {
              if (!cfg || cfg.isPaused) return submitFinalBooking({});
              return fetch('/api/payments/razorpay/package-order', {
                method: 'POST',
                headers: hdrs,
                credentials: 'same-origin',
                body: JSON.stringify({
                  packageId: bookingPayload.packageId,
                  trekId: bookingPayload.trekId,
                  numPeople: bookingPayload.numPeople,
                  mode: selectedPkgMode === 'trek' ? 'trek' : 'vacation'
                })
              }).then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
                .then(function (ordRes) {
                  if (!ordRes.ok || !ordRes.d || !ordRes.d.orderId) {
                    throw new Error((ordRes.d && ordRes.d.error) || 'Could not start Razorpay payment');
                  }
                  var ensureRzp = function () {
                    if (window.Razorpay) return Promise.resolve();
                    return new Promise(function (resolve, reject) {
                      var s = document.createElement('script');
                      s.src = 'https://checkout.razorpay.com/v1/checkout.js';
                      s.onload = resolve;
                      s.onerror = function () { reject(new Error('Could not load Razorpay Checkout')); };
                      document.head.appendChild(s);
                    });
                  };
                  return ensureRzp().then(function () {
                    return new Promise(function (resolve, reject) {
                      var rzp = new window.Razorpay({
                        key: ordRes.d.keyId,
                        amount: ordRes.d.amountPaise,
                        currency: ordRes.d.currency || 'INR',
                        name: 'TripMozy',
                        description: '30% Advance Booking Deposit',
                        order_id: ordRes.d.orderId,
                        prefill: { name: bookingPayload.passengerName, contact: bookingPayload.contactNumber },
                        upi: { flow: 'intent' },
                        config: {
                          display: {
                            blocks: {
                              upi: { name: 'Pay via UPI (GPay / PhonePe / Paytm)', instruments: [{ method: 'upi' }] }
                            },
                            sequence: ['block.upi'],
                            preferences: { show_default_blocks: true }
                          }
                        },
                        handler: function (resp) {
                          resolve({
                            razorpayOrderId: resp.razorpay_order_id,
                            razorpayPaymentId: resp.razorpay_payment_id,
                            razorpaySignature: resp.razorpay_signature,
                            orderToken: ordRes.d.orderToken
                          });
                        },
                        modal: { ondismiss: function () { reject(new Error('Payment cancelled before completion.')); } }
                      });
                      rzp.open();
                    });
                  }).then(submitFinalBooking);
                });
            })
            .catch(function (err) {
              if (al) {
                al.className = 'tma-auth-alert is-error';
                al.textContent = err.message || 'Booking failed';
              }
            })
            .finally(function () {
              btn.disabled = false;
              btn.textContent = 'Confirm Booking';
            });
        });
      }

      document.getElementById('tmaVacCopyRefBtn')?.addEventListener('click', function () {
        var refTxt = document.getElementById('tmaVacConfRef')?.textContent || '';
        if (refTxt && navigator.clipboard) {
          navigator.clipboard.writeText(refTxt).catch(function () {});
        }
        this.textContent = 'Copied!';
      });

      document.getElementById('tmaVacViewTripsBtn')?.addEventListener('click', function () {
        activeTripCategory = 'vacation';
        if (tripTabBar) {
          tripTabBar.querySelectorAll('[data-trip-cat]').forEach(function (x) {
            x.classList.toggle('is-active', x.getAttribute('data-trip-cat') === 'vacation');
          });
        }
        setTab('trips');
      });

      var cabFleet = [
        { name: 'AC Sedan (Dzire / Etios)', tag: 'Up to 4 Guests', dur: 'From ₹12/km', price: 8000, nights: 2, desc: 'Comfortable AC sedan for couples, small families, airport pickups & city tours.' },
        { name: 'AC SUV (Innova Crysta / Ertiga)', tag: 'Up to 7 Guests', dur: 'From ₹18/km', price: 15000, nights: 3, desc: 'Spacious highway & hill-ready SUV with luggage carrier and verified chauffeur.' },
        { name: 'Hill-Specialist Mountain Cab', tag: '4 Guests · Mountain', dur: 'From ₹3,500/day', price: 14000, nights: 4, desc: 'Experienced mountain drivers for Shimla, Manali, Darjeeling, Sikkim & Ladakh.' },
        { name: 'Tempo Traveller (12–17 Seater)', tag: 'Group & Family', dur: 'From ₹26/km', price: 25000, nights: 4, desc: 'Pushback recliner seats for large families, pilgrimages & corporate retreats.' }
      ];

      var cabEl = document.getElementById('tmaCabList');
      if (cabEl) {
        cabEl.innerHTML = cabFleet.map(function (c) {
          var url = '/smart-tour-booking?service=cab&vehicle=' + encodeURIComponent(c.name) + '&nights=' + c.nights + '&budget=' + c.price;
          return [
            '<article class="tma-place-card">',
            '  <img class="tma-place-img" src="/images/service-cab.jpg" alt="' + esc(c.name) + '">',
            '  <div class="tma-place-body">',
            '    <div class="tma-place-meta"><span class="tma-place-tag">' + esc(c.tag) + '</span><span class="tma-place-dur">' + esc(c.dur) + '</span></div>',
            '    <div class="tma-place-title">' + esc(c.name) + '</div>',
            '    <div class="tma-place-desc">' + esc(c.desc) + '</div>',
            '    <div class="tma-place-foot">',
            '      <div class="tma-place-price">From &#8377;' + c.price.toLocaleString('en-IN') + '<span>Multi-day estimate</span></div>',
            '      <a class="tma-pill-cta is-blue" href="' + url + '">Book This Cab &rarr;</a>',
            '    </div>',
            '  </div>',
            '</article>'
          ].join('');
        }).join('');
      }

      var allDests = [
        { name: 'Kedarnath', cat: 'spiritual', tag: 'Spiritual · Uttarakhand', dur: '5 Days / 4 Nights', nights: 4, price: 22000, img: '/images/hero-himalaya.jpg', desc: 'Sacred Himalayan Jyotirlinga yatra with verified stays & chopper/trek guidance.' },
        { name: 'Goa', cat: 'beaches', tag: 'Beaches · West India', dur: '5 Days / 4 Nights', nights: 4, price: 38000, img: '/images/circuit-goa.jpg', desc: 'North & South Goa coastline, Dudhsagar falls, forts & beachside resorts.' },
        { name: 'Darjeeling', cat: 'mountains', tag: 'Mountains · West Bengal', dur: '5 Days / 4 Nights', nights: 4, price: 26000, img: '/images/circuit-kashmir.jpg', desc: 'Tiger Hill sunrise, toy train, emerald tea gardens & Kalimpong ridge.' },
        { name: 'Kashmir', cat: 'mountains', tag: 'Mountains · J&K', dur: '6 Days / 5 Nights', nights: 5, price: 45000, img: '/images/circuit-kashmir.jpg', desc: 'Srinagar Dal Lake houseboats, Gulmarg Gondola & Pahalgam snow valleys.' },
        { name: 'Jaipur & Rajasthan', cat: 'heritage', tag: 'Heritage · Rajasthan', dur: '6 Days / 5 Nights', nights: 5, price: 42000, img: '/images/circuit-rajasthan.jpg', desc: 'Royal forts, Jaipur Pink City, Udaipur lakes & Thar desert camp.' },
        { name: 'Kerala', cat: 'beaches', tag: 'Backwaters · South India', dur: '5 Days / 4 Nights', nights: 4, price: 36000, img: '/images/circuit-kerala.jpg', desc: 'Munnar tea estates, Thekkady wildlife & Alleppey private houseboat.' },
        { name: 'Manali', cat: 'mountains', tag: 'Mountains · Himachal', dur: '5 Days / 4 Nights', nights: 4, price: 29500, img: '/images/hero-himalaya.jpg', desc: 'Solang Valley, Atal Tunnel, Rohtang snow points & Old Manali cafes.' },
        { name: 'Leh & Ladakh', cat: 'mountains', tag: 'Mountains · Ladakh', dur: '7 Days / 6 Nights', nights: 6, price: 52000, img: '/images/hero-himalaya.jpg', desc: 'Pangong Lake, Nubra Valley dunes, Khardung La & ancient monasteries.' },
        { name: 'Andaman', cat: 'beaches', tag: 'Beaches · Islands', dur: '6 Days / 5 Nights', nights: 5, price: 44000, img: '/images/circuit-goa.jpg', desc: 'Cellular Jail, Radhanagar Beach, Neil Island & coral reef water sports.' },
        { name: 'Varanasi', cat: 'spiritual', tag: 'Spiritual · Uttar Pradesh', dur: '3 Days / 2 Nights', nights: 2, price: 16500, img: '/images/circuit-rajasthan.jpg', desc: 'Kashi Vishwanath corridor, sunrise Ganga boat ride & Sarnath heritage.' },
        { name: 'Rishikesh', cat: 'spiritual', tag: 'Spiritual & Adventure', dur: '4 Days / 3 Nights', nights: 3, price: 18500, img: '/images/hero-himalaya.jpg', desc: 'Triveni Ghat Ganga Aarti, Lakshman Jhula, rafting & yoga retreats.' },
        { name: 'Ajodhya Hills', cat: 'mountains', tag: 'Hills · Purulia', dur: '3 Days / 2 Nights', nights: 2, price: 9500, img: '/images/circuit-rajasthan.jpg', desc: 'Bamni Falls, Upper Dam, Chhau heritage & tranquil forest hilltops.' }
      ];

      var renderAllDests = function (cat) {
        var listEl = document.getElementById('tmaAllDestList');
        if (!listEl) return;
        var items = cat === 'all' ? allDests : allDests.filter(function (d) { return d.cat === cat; });
        listEl.innerHTML = items.map(function (d) {
          var url = '/smart-tour-booking?destination=' + encodeURIComponent(d.name) + '&nights=' + d.nights + '&budget=' + d.price;
          return [
            '<article class="tma-place-card">',
            '  <img class="tma-place-img" src="' + d.img + '" alt="' + esc(d.name) + '">',
            '  <div class="tma-place-body">',
            '    <div class="tma-place-meta"><span class="tma-place-tag">' + esc(d.tag) + '</span><span class="tma-place-dur">' + esc(d.dur) + '</span></div>',
            '    <div class="tma-place-title">' + esc(d.name) + '</div>',
            '    <div class="tma-place-desc">' + esc(d.desc) + '</div>',
            '    <div class="tma-place-foot">',
            '      <div class="tma-place-price">&#8377;' + d.price.toLocaleString('en-IN') + '<span>Est. package · 30% advance</span></div>',
            '      <a class="tma-pill-cta is-amber" href="' + url + '">Register Tour &rarr;</a>',
            '    </div>',
            '  </div>',
            '</article>'
          ].join('');
        }).join('');
      };

      renderAllDests('all');
      var filterRow = document.getElementById('tmaDestFilters');
      if (filterRow) {
        filterRow.querySelectorAll('[data-dest-cat]').forEach(function (chip) {
          chip.addEventListener('click', function () {
            filterRow.querySelectorAll('[data-dest-cat]').forEach(function (c) { c.classList.remove('is-active'); });
            chip.classList.add('is-active');
            renderAllDests(chip.getAttribute('data-dest-cat') || 'all');
          });
        });
      }
    })();

    var bellBtn = document.getElementById('tmaBellBtn');
    if (bellBtn) bellBtn.addEventListener('click', function () { setTab('offers'); });

    // Offers Hero Slider (auto-advance + arrows + dots + touch swipe)
    (function initHeroSlider() {
      var slider = document.getElementById('tmaHeroSlider');
      var track = document.getElementById('tmaHeroTrack');
      if (!slider || !track) return;
      var slideCount = track.children.length;
      if (slideCount < 2) return;
      var idx = 0;
      var timer = null;
      var touchStartX = 0;

      var goTo = function (next) {
        idx = ((next % slideCount) + slideCount) % slideCount;
        track.style.transform = 'translateX(-' + (idx * 100) + '%)';
        slider.querySelectorAll('.tma-hero-dot').forEach(function (dot, i) {
          dot.classList.toggle('is-active', i === idx);
        });
      };

      var resetTimer = function () {
        if (timer) clearInterval(timer);
        timer = setInterval(function () { goTo(idx + 1); }, 4200);
      };

      var prevBtn = document.getElementById('tmaHeroPrev');
      var nextBtn = document.getElementById('tmaHeroNext');
      if (prevBtn) prevBtn.addEventListener('click', function () { goTo(idx - 1); resetTimer(); });
      if (nextBtn) nextBtn.addEventListener('click', function () { goTo(idx + 1); resetTimer(); });

      slider.querySelectorAll('[data-hero-dot]').forEach(function (dot) {
        dot.addEventListener('click', function () {
          goTo(Number(dot.getAttribute('data-hero-dot') || 0));
          resetTimer();
        });
      });

      slider.addEventListener('touchstart', function (e) {
        if (e.touches && e.touches[0]) touchStartX = e.touches[0].clientX;
      }, { passive: true });
      slider.addEventListener('touchend', function (e) {
        if (!e.changedTouches || !e.changedTouches[0]) return;
        var dx = e.changedTouches[0].clientX - touchStartX;
        if (Math.abs(dx) > 36) {
          goTo(dx < 0 ? idx + 1 : idx - 1);
          resetTimer();
        }
      }, { passive: true });

      resetTimer();
    })();

    var openAiPlanner = function () {
      var frame = document.getElementById('tmaAiPlannerFrame');
      if (frame && (!frame.getAttribute('src') || frame.getAttribute('src') === 'about:blank')) {
        frame.setAttribute('src', frame.getAttribute('data-src') || '/ai-trip-planner/');
      }
      setTab('ai-planner');
    };
    var aiQuick = document.getElementById('tmaAiQuickBtn');
    var aiCard = document.getElementById('tmaAiCardBtn');
    var aiCardWrap = document.getElementById('tmaAiCardWrap');
    if (aiQuick) aiQuick.addEventListener('click', function () { setTimeout(openAiPlanner, 480); });

    function applyPwaTheme(mode) {
      var isDark = mode === 'dark';
      document.documentElement.classList.toggle('tm-dark-mode', isDark);
      document.body.classList.toggle('tm-dark-mode', isDark);
      var tBtn = document.getElementById('tmaThemeToggleBtn');
      if (tBtn) {
        tBtn.innerHTML = isDark ? '&#9728;' : '&#9790;';
        tBtn.title = isDark ? 'Switch to Bright Mode' : 'Switch to Dark Mode';
      }
      try { localStorage.setItem('tm_app_theme', isDark ? 'dark' : 'light'); } catch (_) {}
    }
    var savedTheme = 'light';
    try { savedTheme = localStorage.getItem('tm_app_theme') || 'light'; } catch (_) {}
    applyPwaTheme(savedTheme);
    var tToggle = document.getElementById('tmaThemeToggleBtn');
    if (tToggle) {
      tToggle.addEventListener('click', function () {
        var next = document.body.classList.contains('tm-dark-mode') ? 'light' : 'dark';
        applyPwaTheme(next);
      });
    }

    document.querySelectorAll('.tma-quick-item[data-qa-anim]').forEach(function (el) {
      el.addEventListener('click', function (e) {
        var anim = el.getAttribute('data-qa-anim');
        var iconEl = el.querySelector('.tma-quick-icon');
        if (!iconEl || !anim) return;
        var cls = 'tma-anim-' + anim;
        iconEl.classList.remove(cls);
        void iconEl.offsetWidth;
        iconEl.classList.add(cls);
        if (anim === 'vibrate') {
          iconEl.style.overflow = 'visible';
          var hi = document.createElement('span');
          hi.className = 'tma-robot-hi-bubble';
          hi.textContent = 'Hi!';
          iconEl.appendChild(hi);
          setTimeout(function () {
            if (hi.parentNode) hi.parentNode.removeChild(hi);
            iconEl.style.overflow = 'hidden';
          }, 560);
        }
        if (anim === 'crack') {
          var crackSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
          crackSvg.setAttribute('viewBox', '0 0 48 48');
          crackSvg.setAttribute('class', 'tma-crack-overlay');
          var crackPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
          crackPath.setAttribute('d', 'M24 8 L20 18 L27 23 L21 32 L26 40');
          crackSvg.appendChild(crackPath);
          iconEl.appendChild(crackSvg);
          setTimeout(function () { if (crackSvg.parentNode) crackSvg.parentNode.removeChild(crackSvg); }, 430);
        }
        if (anim === 'blast' || anim === 'open-box') {
          iconEl.style.overflow = 'visible';
          var dirs = anim === 'open-box' ? [[-14,-20],[14,-20],[0,-24]] : [[-22,-18],[22,-18],[-24,12],[24,12],[0,-26],[0,24]];
          dirs.forEach(function (d) {
            var sp = document.createElement('span');
            sp.className = 'tma-blast-spark';
            sp.style.setProperty('--tx', d[0] + 'px');
            sp.style.setProperty('--ty', d[1] + 'px');
            iconEl.appendChild(sp);
            setTimeout(function () { if (sp.parentNode) sp.parentNode.removeChild(sp); }, 380);
          });
        }
        setTimeout(function () {
          iconEl.classList.remove(cls);
          if (anim === 'blast' || anim === 'open-box') iconEl.style.overflow = 'hidden';
        }, 440);
        if (el.tagName === 'A' && el.getAttribute('href')) {
          e.preventDefault();
          var targetHref = el.getAttribute('href');
          setTimeout(function () {
            if (/^\/(smart-tour-booking|smart-hotel-booking|cab-service|travel-booking|privacy-policy|terms|cancellation-policy|delete-account|booking)(\?|$)/.test(targetHref)) {
              var tLabel = targetHref.startsWith('/cab-service') ? 'TripMozy Cab'
                : (targetHref.startsWith('/smart-tour-booking') || targetHref.startsWith('/smart-hotel-booking')) ? 'Auto Tour Booking'
                : targetHref.startsWith('/travel-booking') ? 'Travel Booking' : 'TripMozy';
              openInAppUrl(targetHref, tLabel);
            } else {
              window.location.href = targetHref;
            }
          }, 260);
        }
      });
    });
    if (aiCard) aiCard.addEventListener('click', function (e) { e.stopPropagation(); openAiPlanner(); });
    if (aiCardWrap) aiCardWrap.addEventListener('click', openAiPlanner);

    var helpBtn = document.getElementById('tmaOpenHelpBtn');
    if (helpBtn) {
      helpBtn.addEventListener('click', function () {
        if (typeof window.tmOpenHelp === 'function') {
          window.tmOpenHelp();
        } else {
          window.location.href = '/booking';
        }
      });
    }

  

    // Support Message Form Handler
    var supForm = document.getElementById('tmaSupportMsgForm');
    if (supForm) {
      try {
        var su = JSON.parse(window.sessionStorage.getItem('tm_customer_user') || window.localStorage.getItem('tm_customer_user') || 'null');
        if (su) {
          if (su.displayName && !document.getElementById('tmaSupName').value) document.getElementById('tmaSupName').value = su.displayName;
          if (su.email && !String(su.email).endsWith('@tripmozy.local') && !document.getElementById('tmaSupEmail').value) document.getElementById('tmaSupEmail').value = su.email;
        }
      } catch (_) {}
      supForm.addEventListener('submit', function (e) {
        e.preventDefault();
        var al = document.getElementById('tmaSupAlert');
        var btn = document.getElementById('tmaSupSubmitBtn');
        if (al) { al.className = 'tma-auth-alert'; al.textContent = ''; }
        btn.disabled = true;
        btn.textContent = 'Sending...';
        fetch('/api/support-messages', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: document.getElementById('tmaSupName').value.trim(),
            email: document.getElementById('tmaSupEmail').value.trim(),
            topic: document.getElementById('tmaSupTopic').value,
            message: document.getElementById('tmaSupMessage').value.trim()
          })
        }).then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
          .then(function (res) {
            if (!res.ok) {
              if (al) { al.className = 'tma-auth-alert is-error'; al.textContent = (res.d && res.d.error) || 'Could not send message'; }
              return;
            }
            if (al) {
              al.className = 'tma-auth-alert is-success';
              al.textContent = 'Message sent! Ticket ' + (res.d.ticketId || '') + ' — our team will reply shortly.';
            }
            document.getElementById('tmaSupMessage').value = '';
          })
          .catch(function (err) {
            if (al) { al.className = 'tma-auth-alert is-error'; al.textContent = err.message || 'Network error'; }
          })
          .finally(function () {
            btn.disabled = false;
            btn.textContent = 'Send Message';
          });
      });
    }

    // Dynamic Offers Loader
    (function loadDynamicOffers() {
      var listEl = document.getElementById('tmaOffersList');
      if (!listEl) return;
      var fallbackOffers = [
        { title: 'Ajodhya Hills', destination: 'Ajodhya Hills', badge: '5% OFF', offerPriceINR: 4499, originalPriceINR: 4999, imageUrl: '/images/circuit-rajasthan.jpg', ctaHref: '/smart-tour-booking?destination=Ajodhya%20Hills' },
        { title: 'Andaman Tour', destination: 'Andaman', badge: 'SAVE 7%', offerPriceINR: 18500, originalPriceINR: 20000, imageUrl: '/images/circuit-goa.jpg', ctaHref: '/smart-tour-booking?destination=Andaman' },
        { title: 'Kashmir & Gulmarg', destination: 'Kashmir', badge: 'SAVE 10%', offerPriceINR: 24900, originalPriceINR: 27800, imageUrl: '/images/circuit-kashmir.jpg', ctaHref: '/smart-tour-booking?destination=Kashmir' }
      ];
      function renderOffersList(items) {
        if (!items || !items.length) {
          listEl.innerHTML = '<div class="tma-offer-empty">No active offers at the moment. Check back soon!</div>';
          return;
        }
        listEl.innerHTML = items.map(function (o) {
          var href = o.ctaHref || ('/smart-tour-booking?destination=' + encodeURIComponent(o.destination || o.title));
          var origHtml = (o.originalPriceINR && Number(o.originalPriceINR) > Number(o.offerPriceINR))
            ? ('<span class="tma-offer-strike">&#8377;' + Number(o.originalPriceINR).toLocaleString('en-IN') + '</span>')
            : '';
          return [
            '<div class="tma-offer-item" style="position:relative;">',
            favButtonHtml({ id: 'offer-' + (o.id || o.title), title: o.title, subtitle: '₹' + Number(o.offerPriceINR || 0).toLocaleString('en-IN') + ' / person', image: o.imageUrl || '/images/circuit-rajasthan.jpg', href: href, kind: 'offer' }),
            '  <img src="' + esc(o.imageUrl || '/images/circuit-rajasthan.jpg') + '" alt="' + esc(o.title) + '">',
            '  <div style="flex:1;min-width:0;">',
            (o.badge ? '    <span class="tma-badge-off">' + esc(o.badge) + '</span>' : ''),
            '    <div class="tma-offer-title">' + esc(o.title) + '</div>',
            (o.caption ? '    <div class="tma-offer-caption">' + esc(o.caption) + '</div>' : ''),
            '    <div><span class="tma-offer-price">&#8377;' + Number(o.offerPriceINR || 0).toLocaleString('en-IN') + '</span> <span class="tma-offer-unit">/ person</span>' + origHtml + '</div>',
            '    <a class="tma-service-link" href="' + esc(href) + '">Book Now &rarr;</a>',
            '  </div>',
            '</div>'
          ].join('');
        }).join('');
      }
      renderOffersList(fallbackOffers);
      fetch('/api/offers', { cache: 'no-store' })
        .then(function (r) { return r && r.ok ? r.json() : null; })
        .then(function (d) { if (d && Array.isArray(d.offers)) renderOffersList(d.offers); })
        .catch(function () {});
    })();

    // App Launch Ad Popup Loader
    (function loadLaunchAdPopup() {
      fetch('/api/app-popups/active', { cache: 'no-store' })
        .then(function (r) { return r && r.ok ? r.json() : null; })
        .then(function (d) {
          var pop = d && d.popup;
          if (!pop || !pop.title) return;
          var seenKey = 'tm_popup_seen_' + pop.id + '_' + (pop.updatedAt || '');
          try { if (window.sessionStorage.getItem(seenKey) === '1') return; } catch (_) {}

          var overlay = document.createElement('div');
          overlay.id = 'tmaLaunchAdModal';
          overlay.style.cssText = 'position:fixed;inset:0;z-index:2147483000;background:rgba(15,17,21,0.72);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:18px;';
          overlay.innerHTML = [
            '<div style="width:100%;max-width:380px;background:#FFFFFF;border-radius:18px;overflow:hidden;box-shadow:0 24px 60px rgba(0,0,0,0.4);position:relative;color:#14171C;">',
            '  <button type="button" id="tmaCloseAdPopup" aria-label="Close ad" style="position:absolute;top:10px;right:10px;width:32px;height:32px;border-radius:50%;border:none;background:rgba(15,17,21,0.72);color:#fff;font-size:18px;font-weight:700;cursor:pointer;z-index:2;display:flex;align-items:center;justify-content:center;">&times;</button>',
            (pop.imageUrl ? '  <img src="' + esc(pop.imageUrl) + '" alt="' + esc(pop.title) + '" style="width:100%;height:190px;object-fit:cover;display:block;">' : ''),
            '  <div style="padding:18px 18px 20px;">',
            (pop.badge ? '    <span class="tma-badge-off" style="margin-bottom:8px;display:inline-block;">' + esc(pop.badge) + '</span>' : ''),
            '    <div style="font-family:\'Cormorant Garamond\',Georgia,serif;font-size:24px;font-weight:700;line-height:1.15;color:#14171C;margin-bottom:6px;">' + esc(pop.title) + '</div>',
            (pop.subtitle ? '    <div style="font-size:13px;color:#5A5F68;line-height:1.5;margin-bottom:14px;">' + esc(pop.subtitle) + '</div>' : ''),
            '    <div style="display:flex;gap:10px;align-items:center;">',
            '      <a href="' + esc(pop.ctaHref || '/smart-tour-booking?pwa=1') + '" id="tmaAdCtaBtn" style="flex:1;text-align:center;padding:12px 16px;border-radius:10px;background:#0B2239;color:#F7F5F0;font-size:13.5px;font-weight:700;text-decoration:none;">' + esc(pop.ctaLabel || 'Explore Now') + ' &rarr;</a>',
            '      <button type="button" id="tmaAdDismissBtn" style="padding:12px 14px;border-radius:10px;border:1px solid #E2DDD3;background:#F7F5F0;color:#5A5F68;font-size:12.5px;font-weight:600;cursor:pointer;">Close</button>',
            '    </div>',
            '  </div>',
            '</div>'
          ].join('');
          document.body.appendChild(overlay);

          function dismissAd() {
            try { window.sessionStorage.setItem(seenKey, '1'); } catch (_) {}
            if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
          }
          overlay.addEventListener('click', function (ev) { if (ev.target === overlay) dismissAd(); });
          document.getElementById('tmaCloseAdPopup')?.addEventListener('click', dismissAd);
          document.getElementById('tmaAdDismissBtn')?.addEventListener('click', dismissAd);
          document.getElementById('tmaAdCtaBtn')?.addEventListener('click', function () {
            try { window.sessionStorage.setItem(seenKey, '1'); } catch (_) {}
          });
        })
        .catch(function () {});
    })();

    // 3D Scroll Depth & Interactive Tilt Engine for PWA
    (function initPwa3DScrollAndTilt() {
      var prefersReduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (prefersReduced) return;

      var selector3d = '.tma-service-card,.tma-dest-card,.tma-inspire-big,.tma-mini-card,.tma-planner-card,.tma-trip-card,.tma-offer-item,.tma-member-card,.tma-place-card,.tma-cap-card,.tma-offers-hero';
      var rafId = 0;

      function apply3DScroll() {
        rafId = 0;
        var activePane = shell.querySelector('.tma-pane.is-active');
        if (!activePane) return;
        var vh = window.innerHeight || document.documentElement.clientHeight || 800;
        var centerY = vh * 0.48;
        var scrollY = window.scrollY || window.pageYOffset || 0;

        // Hero 3D parallax
        var hero = activePane.querySelector('.tma-hero');
        if (hero) {
          var heroRect = hero.getBoundingClientRect();
          if (heroRect.bottom > 0 && heroRect.top < vh) {
            var hProgress = Math.max(-1, Math.min(1, (centerY - (heroRect.top + heroRect.height * 0.5)) / vh));
            hero.style.transform = 'perspective(1100px) rotateX(' + (hProgress * -4.5).toFixed(2) + 'deg) scale(' + (1 - Math.abs(hProgress) * 0.025).toFixed(3) + ')';
            hero.querySelectorAll('.tma-hero-bg').forEach(function (img) {
              var py = Math.min(28, Math.max(-18, scrollY * 0.14));
              img.style.transform = 'translate3d(0,' + py.toFixed(1) + 'px,0) scale(1.08)';
            });
          }
        }

        // Scroll-linked 3D card perspective wave
        activePane.querySelectorAll(selector3d).forEach(function (card) {
          if (card.dataset.tmTilting === '1') return;
          var rect = card.getBoundingClientRect();
          if (rect.height <= 0) return;
          var cardMid = rect.top + rect.height * 0.5;
          var norm = (cardMid - centerY) / (vh * 0.65);
          norm = Math.max(-1.25, Math.min(1.25, norm));

          var absN = Math.abs(norm);
          var rotX = norm * 6.5; // entering from bottom tilts smoothly into view, top tilts back
          var scale = Math.max(0.93, 1 - absN * 0.042);
          var tz = (1 - Math.min(1, absN)) * 12;
          var ty = norm > 0.35 ? (norm - 0.35) * 14 : 0;
          card.style.setProperty('--my', (50 - norm * 32).toFixed(1) + '%');
          card.style.setProperty('--glare-op', (0.12 + (1 - Math.min(1, absN)) * 0.24).toFixed(2));
          card.style.transform = 'perspective(1050px) translate3d(0,' + ty.toFixed(1) + 'px,' + tz.toFixed(1) + 'px) rotateX(' + rotX.toFixed(2) + 'deg) scale(' + scale.toFixed(3) + ')';
        });
      }

      function schedule3DScroll() {
        if (!rafId) rafId = window.requestAnimationFrame(apply3DScroll);
      }

      window.addEventListener('scroll', schedule3DScroll, { passive: true });
      window.addEventListener('resize', schedule3DScroll, { passive: true });
      window.tmRefreshPwa3D = schedule3DScroll;

      // Tactile 3D pointer/touch tilt on cards & quick tiles
      var tiltSel = '.tma-hero,.tma-service-card,.tma-dest-card,.tma-mini-card,.tma-member-card,.tma-qa-tile,.tma-place-card';
      shell.addEventListener('pointermove', function (ev) {
        if (ev.pointerType === 'touch' && ev.buttons === 0) return;
        var card = ev.target && ev.target.closest ? ev.target.closest(tiltSel) : null;
        if (!card) return;
        var rect = card.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        var px = ((ev.clientX - rect.left) / rect.width - 0.5) * 2;
        var py = ((ev.clientY - rect.top) / rect.height - 0.5) * 2;
        card.dataset.tmTilting = '1';
        card.style.setProperty('--mx', (((ev.clientX - rect.left) / rect.width) * 100).toFixed(1) + '%');
        card.style.setProperty('--my', (((ev.clientY - rect.top) / rect.height) * 100).toFixed(1) + '%');
        card.style.setProperty('--glare-op', '0.72');
        card.style.transform = 'perspective(950px) translateZ(16px) rotateX(' + (-py * 5.5).toFixed(2) + 'deg) rotateY(' + (px * 5.5).toFixed(2) + 'deg) scale(1.015)';
      }, { passive: true });

      ['pointerout', 'pointercancel', 'touchend'].forEach(function (evtName) {
        shell.addEventListener(evtName, function (ev) {
          var card = ev.target && ev.target.closest ? ev.target.closest(tiltSel) : null;
          if (card) {
            delete card.dataset.tmTilting;
            card.style.setProperty('--glare-op', '0.18');
            schedule3DScroll();
          }
        }, { passive: true });
      });

      setTimeout(apply3DScroll, 80);
      setTimeout(apply3DScroll, 400);
    })();

    (function loadPwaHomeTours() {
      var wrap = document.getElementById('tmaHomeToursPreview');
      if (!wrap) return;
      fetch('/api/tours?featuredOnly=1')
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (data) {
          var list = ((data && (data.tours || data.featuredTours)) || []).filter(function (t) {
            var c = String(t.category || '').toLowerCase();
            if (c.indexOf('international') !== -1) return false;
            return !/\b(nepal|vietnam|hanoi|phu\s*quoc|singapore|sri\s*lanka|malaysia|thailand|bangkok|pattaya|phuket|krabi|dubai|uae|bali|indonesia|maldives|mauritius|bhutan)\b/i.test(String(t.destination || '') + ' ' + String(t.title || ''));
          });
          if (!list.length) return;
          wrap.innerHTML = list.slice(0, 6).map(function (t) {
            var orig = Number(t.originalPriceINR || t.starting_price_inr || 0);
            var sell = Number(t.sellingPriceINR || t.priceINR || orig);
            var disc = Number(t.discountPercent || 0);
            var href = '/tour-package?id=' + encodeURIComponent(t.id) + '&pwa=1';
            return [
              '<a href="' + href + '" class="tma-service-card" style="text-decoration:none;color:inherit;position:relative;">',
              favButtonHtml({ id: 'tour-' + t.id, title: t.title, subtitle: (t.destination || '') + ' · ₹' + sell.toLocaleString('en-IN'), image: t.image_url || '/images/hero-himalaya.jpg', href: href, kind: 'tour' }),
              '  <img class="tma-service-img" src="' + esc(t.image_url || '/images/hero-himalaya.jpg') + '" alt="' + esc(t.title) + '" style="height:92px;">',
              '  <div class="tma-service-body" style="padding:10px 10px 11px;">',
              '    <div style="font-size:10px;font-weight:700;color:#9E6B30;text-transform:uppercase;">' + esc(t.destination) + ' · ' + esc(t.duration) + '</div>',
              '    <div style="font-family:\'Cormorant Garamond\',Georgia,serif;font-size:15.5px;font-weight:700;line-height:1.15;margin:2px 0;">' + esc(t.title) + '</div>',
              '    <div style="margin-top:auto;padding-top:4px;font-size:12.5px;font-weight:800;color:#061D55;">₹' + sell.toLocaleString('en-IN') + ' <del style="font-size:10.5px;color:#6E727B;font-weight:500;">₹' + orig.toLocaleString('en-IN') + '</del>' + (disc > 0 ? ' <span style="color:#C2410C;font-size:10px;">-' + disc + '%</span>' : '') + '</div>',
              '  </div>',
              '</a>'
            ].join('');
          }).join('');
          if (typeof window.tmRefreshPwa3D === 'function') window.tmRefreshPwa3D();
        })
        .catch(function () {});
    })();

    // Verify session state across HttpOnly cookie & saved customer/captain token so signed-in users stay signed in permanently
    try {
      var capTok = hasCachedCaptainAuth() ? getCaptainToken() : '';
      var tok = capTok || getCustomerToken();
      var meHeaders = {};
      if (tok) meHeaders['Authorization'] = 'Bearer ' + tok;
      fetch('/api/auth/me', { headers: meHeaders, credentials: 'same-origin', cache: 'no-store' })
        .then(function (r) { return r && r.ok ? r.json() : null; })
        .then(function (data) {
          if (data && data.authenticated && data.user) {
            if (data.isCaptain || data.role === 'captain' || (data.vendor && data.vendor.accountScope === 'cab_only')) {
              unlockCaptainMode(data.user, data.vendor, tok);
            } else {
              unlockApp(data.user, data.role || 'customer', tok);
            }
          } else {
            document.body.classList.remove('tm-captain-mode');
            setGuestState(true);
          }
        })
        .catch(function () {
          if (!hasCachedCustomerAuth() && !hasCachedCaptainAuth()) setGuestState(true);
        });
    } catch (_) {}

    // Native APK feel: subtle tap haptic + idle background prefetching of key routes
    try {
      shell.addEventListener('click', function (ev) {
        var tap = ev.target && ev.target.closest('.tma-nav-btn, .tma-quick-item, .tma-pill-cta, .tma-back-pill');
        if (tap && navigator.vibrate) { try { navigator.vibrate(8); } catch (_) {} }
      }, { passive: true });

      var runPrefetch = function () {
        var routes = ['/smart-tour-booking?pwa=1', '/cab-service?pwa=1', '/booking?pwa=1'];
        if (navigator.serviceWorker && navigator.serviceWorker.controller) {
          navigator.serviceWorker.controller.postMessage({ type: 'PREFETCH_URLS', urls: routes });
        }
        routes.forEach(function (u) {
          if (!document.querySelector('link[rel="prefetch"][href="' + u + '"]')) {
            var lnk = document.createElement('link');
            lnk.rel = 'prefetch';
            lnk.href = u;
            document.head.appendChild(lnk);
          }
        });
      };
      if (typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(runPrefetch, { timeout: 2200 });
      } else {
        setTimeout(runPrefetch, 1200);
      }
    } catch (_) {}
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', buildAppShell, { once: true });
  } else {
    buildAppShell();
  }
})();
