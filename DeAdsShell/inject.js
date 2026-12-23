/* ============================================================
   DeAds shell v5 (generic) — 任意站点通用注入
   针对 iOS 17/18 的三大顽症：
     A. 点视频卡片不跳 / 点了没反应（站点广告劫持吃掉 click、Next 路由被挡）
     B. 视频不播放（站点走 MSE(hls.js)，WKWebView 没有可用 MediaSource）
     C. 搜索点了半天才跳（广告劫持 + 主线程被注入脚本自身拖慢）
   做法：
     1. 白名单与原生完全一致（主域 + 子域），不再误拦子域
     2. 点站内链接 700ms 内没导航 → 自己跳（劫持兜底）；表单回车同理
     3. 视频：playsinline / 手势解锁 / 卡住时用抓到的 m3u8 原生播放
     4. 状态栏配色上报改为 rAF + 阈值节流，不再每条 class 变更都 getComputedStyle
     5. 三连点诊断面板
   ============================================================ */
(function () {
  'use strict';
  if (window.__deadsInstalled) { return; }
  window.__deadsInstalled = 'v5';

  var ring = [];
  function post(s) { try { window.webkit.messageHandlers.deadsLog.postMessage(s); } catch (e) {} }
  function log() {
    var s = [].slice.call(arguments).join(' ');
    try { ring.push(s); if (ring.length > 60) { ring.shift(); } } catch (e) {}
    post(s);
  }

  function cfg() { return window.__deadsConfig || {}; }
  function homeURL() {
    var t = cfg().targets;
    if (t && t.length) { return t[0]; }
    if (window.__deadsTarget) { return window.__deadsTarget; }
    return location.origin + '/';
  }
  function homeHost() {
    try { return new URL(homeURL()).host; } catch (e) { return location.host; }
  }
  // 主域 + 子域都算自己人（原生 isAllowedHost 就是这个口径）
  function sameHost(u) {
    try {
      var h = new URL(String(u), location.href).host;
      var base = homeHost();
      if (!h || !base) { return true; }
      return h === base || h.slice(-(base.length + 1)) === '.' + base;
    } catch (e) { return true; }
  }
  function abs(u) { try { return new URL(String(u), location.href).href; } catch (e) { return ''; } }
  function isHttp(u) { return /^https?:/i.test(String(u || '')); }

  /* ---------- 1. 视频增强 ---------- */
  var HLS = [];
  function addHLS(u) {
    try {
      u = String(u);
      if (/\.m3u8(\?|$)/i.test(u) && HLS.indexOf(u) < 0) {
        HLS.push(u);
        if (HLS.length > 12) { HLS.shift(); }
        window.__deadsHLS = HLS;
        log('hls ' + u.slice(0, 120));
      }
    } catch (e) {}
  }
  try {
    var of = window.fetch;
    if (of) { window.fetch = function (i) { addHLS((i && i.url) || i); return of.apply(this, arguments); }; }
  } catch (e) {}
  try {
    var xo = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (m, u) { addHLS(u); return xo.apply(this, arguments); };
  } catch (e) {}
  try {
    if (window.PerformanceObserver) {
      new PerformanceObserver(function (l) {
        try { l.getEntries().forEach(function (e) { addHLS(e.name); }); } catch (e) {}
      }).observe({ entryTypes: ['resource'] });
    }
  } catch (e) {}

  // 只在带 ManagedMediaSource 的 iOS WebKit 上把 MSE 能力探测打成不支持
  // （iOS 17.1+ hls.js 会选 ManagedMediaSource，但 WKWebView 里放不出来 → 回退原生 HLS）
  var __iosMSE = !!window.ManagedMediaSource;
  if (__iosMSE) {
    try { if (window.MediaSource && MediaSource.isTypeSupported) { MediaSource.isTypeSupported = function () { return false; }; } } catch (e) {}
    try { if (window.ManagedMediaSource && ManagedMediaSource.isTypeSupported) { ManagedMediaSource.isTypeSupported = function () { return false; }; } } catch (e) {}
  }

  function inline(v) {
    try {
      if (!v.hasAttribute('playsinline')) { v.setAttribute('playsinline', ''); }
      v.setAttribute('webkit-playsinline', '');
      v.setAttribute('x5-playsinline', '');
    } catch (e) {}
  }
  function safePlay(v, muted) {
    try {
      var p = v.play();
      if (p && p.catch) {
        p.catch(function () {
          try {
            if (!v.muted) {
              v.muted = true;
              var p2 = v.play();
              if (p2 && p2.catch) { p2.catch(function () {}); }
            }
          } catch (e) {}
        });
      }
    } catch (e) {}
  }
  function fixVideo(v) {
    inline(v);
    if (v.__deadsFixed) { return; }
    var src = v.currentSrc || v.getAttribute('src') || '';
    var isBlob = /^blob:/i.test(src);
    var bad = v.error && v.error.code;
    var stuck = v.readyState < 2;
    if (HLS.length && (isBlob || bad || stuck) && (isBlob || bad || (stuck && v.currentSrc))) {
      if (isBlob || bad) {
        try {
          v.__deadsFixed = 1;
          while (v.firstChild) { v.removeChild(v.firstChild); }
          v.removeAttribute('src');
          v.src = HLS[HLS.length - 1];
          v.load();
          v.muted = true;
          safePlay(v, true);
          log('blob->hls ' + v.src.slice(0, 100));
        } catch (e) {}
      }
    }
  }
  function scanVideos() {
    try {
      var vs = document.querySelectorAll('video');
      for (var i = 0; i < vs.length; i++) { fixVideo(vs[i]); }
    } catch (e) {}
  }
  function unlockMedia() {
    document.__deadsUnlocked = 1;
    log('media unlocked');
    try {
      var vs = document.querySelectorAll('video');
      for (var i = 0; i < vs.length; i++) {
        inline(vs[i]);
        if (vs[i].paused) { safePlay(vs[i], true); }
      }
    } catch (e) {}
  }
  ['touchstart', 'touchend', 'click', 'keydown'].forEach(function (t) {
    try { document.addEventListener(t, unlockMedia, { capture: true, passive: true, once: true }); } catch (e) {
      try { document.addEventListener(t, unlockMedia, true); } catch (e2) {}
    }
  });
  try {
    document.addEventListener('loadedmetadata', function (ev) {
      if (ev.target && ev.target.tagName === 'VIDEO') { inline(ev.target); }
    }, true);
    document.addEventListener('error', function (ev) {
      var v = ev.target;
      if (v && v.tagName === 'VIDEO') {
        v.__deadsFixed = 0;
        setTimeout(function () { try { addHLS(v.currentSrc || v.src); v.load(); } catch (e) {} }, 900);
      }
    }, true);
  } catch (e) {}

  /* ---------- 2. 点击/表单劫持兜底 ---------- */
  function navigate(u) {
    try {
      if (!u || !isHttp(u)) { return; }
      log('FORCE nav ' + u.slice(0, 120));
      location.href = u;
    } catch (e) {}
  }

  try {
    document.addEventListener('click', function (ev) {
      var a = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
      if (!a) { return; }
      var raw = a.getAttribute('href') || '';
      if (!raw || raw.charAt(0) === '#' || /^javascript:/i.test(raw)) { return; }
      var u = abs(raw);
      if (!isHttp(u) || !sameHost(u)) { return; }   // 站外交给原生（会丢系统浏览器）
      var before = location.href;
      setTimeout(function () {
        if (location.href === before) {
          // 站点自己的 click 处理器把导航吞了（广告劫持 / 路由异常）—— 自己跳
          navigate(u);
        }
      }, 700);
    }, true);
  } catch (e) {}

  try {
    document.addEventListener('submit', function (ev) {
      var f = ev.target;
      if (!f || f.tagName !== 'FORM') { return; }
      var action = abs(f.getAttribute('action') || location.href);
      var params = [];
      try {
        var fd = new FormData(f);
        fd.forEach(function (v, k) { if (typeof v === 'string' && v) { params.push(encodeURIComponent(k) + '=' + encodeURIComponent(v)); } });
      } catch (e) {}
      var target = action + (params.length ? (action.indexOf('?') < 0 ? '?' : '&') + params.join('&') : '');
      var before = location.href;
      setTimeout(function () {
        if (location.href === before) { navigate(target); }
      }, 900);
    }, true);
  } catch (e) {}

  // 站内 target=_blank / window.open：留在本 webView，不要弹空窗
  try {
    var rawOpen = window.open;
    window.open = function (u) {
      try {
        var s = String(u || '');
        if (s && s !== 'about:blank' && isHttp(s) && sameHost(s)) {
          navigate(abs(s));
          return window;
        }
      } catch (e) {}
      return rawOpen.apply(window, arguments);
    };
  } catch (e) {}

  try {
    var rawAClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      try {
        if (this.href && isHttp(this.href) && sameHost(this.href)) {
          var before = location.href;
          var u = this.href;
          setTimeout(function () { if (location.href === before) { navigate(u); } }, 700);
        }
      } catch (e) {}
      return rawAClick.apply(this, arguments);
    };
  } catch (e) {}

  /* ---------- 3. 状态栏配色（节流，绝不拖主线程） ---------- */
  function parseColor(str) {
    var m = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s\/]+([\d.]+%?))?\s*\)/i.exec(str || '');
    if (!m) { return null; }
    var a = 1;
    if (m[4] !== undefined) {
      a = m[4].charAt(m[4].length - 1) === '%' ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    }
    if (!isFinite(a)) { a = 1; }
    return { r: +m[1], g: +m[2], b: +m[3], a: Math.max(0, Math.min(1, a)) };
  }
  function h2(n) { n = Math.max(0, Math.min(255, Math.round(n))); var s = n.toString(16); return s.length < 2 ? '0' + s : s; }

  var barTimer = 0, lastBar = 0;
  function reportBarNow() {
    barTimer = 0;
    var now = Date.now();
    if (now - lastBar < 250) { return; }
    lastBar = now;
    try {
      var body = document.body;
      if (!body) { return; }
      var hdr = document.querySelector('header.header') || document.querySelector('header') ||
                document.querySelector('.navbar') || document.querySelector('nav');
      var bbc = parseColor(getComputedStyle(body).backgroundColor) || { r: 255, g: 255, b: 255, a: 1 };
      var bg = hdr ? parseColor(getComputedStyle(hdr).backgroundColor) : null;
      var c;
      if (bg && bg.a > 0.01) {
        c = {
          r: bg.r * bg.a + bbc.r * (1 - bg.a),
          g: bg.g * bg.a + bbc.g * (1 - bg.a),
          b: bg.b * bg.a + bbc.b * (1 - bg.a)
        };
      } else {
        c = { r: bbc.r, g: bbc.g, b: bbc.b };
      }
      var lum = (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) / 255;
      var hex = '#' + h2(c.r) + h2(c.g) + h2(c.b);
      var mode = lum < 0.55 ? 'dark' : 'light';
      if (hex === window.__deadsBarHex && mode === window.__deadsBarMode) { return; }
      window.__deadsBarHex = hex;
      window.__deadsBarMode = mode;
      post('BAR ' + hex + ' ' + mode);
    } catch (e) {}
  }
  window.__deadsReportBar = function () {
    if (barTimer) { return; }
    barTimer = setTimeout(function () { try { requestAnimationFrame(reportBarNow); } catch (e) { reportBarNow(); } }, 120);
  };

  function bootBar() {
    window.__deadsReportBar();
    setTimeout(window.__deadsReportBar, 400);
    setTimeout(window.__deadsReportBar, 1500);
    setTimeout(window.__deadsReportBar, 3500);
    try {
      var mo = new MutationObserver(function () { window.__deadsReportBar(); });
      mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style'] });
      if (document.body) { mo.observe(document.body, { attributes: true, attributeFilter: ['class', 'style'] }); }
    } catch (e) {}
  }

  /* ---------- 4. SPA 路由钩子 ---------- */
  try {
    ['pushState', 'replaceState'].forEach(function (k) {
      var orig = history[k];
      if (!orig) { return; }
      history[k] = function () {
        var r = orig.apply(this, arguments);
        setTimeout(function () {
          window.__deadsReportBar();
          scanVideos();
        }, 200);
        return r;
      };
    });
    window.addEventListener('popstate', function () {
      setTimeout(function () { window.__deadsReportBar(); scanVideos(); }, 200);
    });
  } catch (e) {}

  /* ---------- 5. 三连点诊断 ---------- */
  window.__deadsReport = function () {
    var out = ['viewport ' + innerWidth + 'x' + innerHeight + '  dpr=' + (window.devicePixelRatio || 1)];
    try {
      var probe = document.createElement('div');
      probe.style.cssText = 'position:fixed;left:0;top:0;width:0;height:env(safe-area-inset-top,0px);visibility:hidden;pointer-events:none;';
      (document.body || document.documentElement).appendChild(probe);
      var envTop = Math.round(probe.getBoundingClientRect().height);
      probe.parentNode.removeChild(probe);
      var vs = document.querySelectorAll('video');
      var vinfo = [];
      for (var i = 0; i < vs.length && i < 3; i++) {
        var v = vs[i];
        vinfo.push('v' + i + ' rs=' + v.readyState + ' ns=' + v.networkState + ' paused=' + v.paused +
                   ' muted=' + v.muted + ' src=' + String(v.currentSrc || v.src || '').slice(0, 60));
      }
      out.push('url=' + location.href.slice(0, 140));
      out.push('env(top)=' + envTop + ' bar=' + (window.__deadsBarHex || '?'));
      out.push('mse=' + (typeof MediaSource) + ' mst=' + (function () { try { return MediaSource.isTypeSupported('video/mp4; codecs="avc1.4d401f"'); } catch (e) { return 'err'; } })());
      out.push('hls=' + HLS.length + ' last=' + (HLS[HLS.length - 1] || '').slice(0, 90));
      out.push('unlocked=' + (document.__deadsUnlocked ? 1 : 0) + ' vids=' + vs.length);
      out.push(vinfo.join(' || ') || 'no video');
      out.push('ua=' + (navigator.userAgent || '').slice(0, 60));
      out.push('title=' + (document.title || '').slice(0, 40));
      out.push('logs=' + ring.slice(-8).join(' / '));
    } catch (e) { out.push('diag error: ' + e); }
    return out.join('\n');
  };
  window.__deadsMediaReport = function () {
    return 'mse=' + (typeof MediaSource) + ' hls=' + (HLS[HLS.length - 1] || 'none');
  };
  window.__deadsMediaScan = scanVideos;

  try {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', bootBar);
    } else {
      bootBar();
    }
    window.addEventListener('load', function () { bootBar(); scanVideos(); });
    window.addEventListener('pageshow', function () { window.__deadsReportBar(); scanVideos(); });
    window.addEventListener('orientationchange', function () { setTimeout(window.__deadsReportBar, 420); });
  } catch (e) { log('boot error ' + e); }

  try { window.__deadsReportBar(); } catch (e) {}
  log('deads injected (v5)');
})();
