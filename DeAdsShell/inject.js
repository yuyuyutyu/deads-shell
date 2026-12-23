/* ============================================================
   DeAds shell v5.1 (generic) — 任意站点通用注入
   针对 iOS 17/18 的顽症：
     A. 点视频卡片不跳 / 点了没反应（站点广告劫持吃掉 click、路由被挡）
     B. 视频不播放：站点用 hls.js(MSE) 播 HLS，WKWebView 没有可用 MediaSource
        → 抓 playlist（可能是无 .m3u8 后缀的 token URL），改成原生 <video src> 播放
     C. 搜索点了半天才跳（广告劫持 + 注入脚本自身拖慢主线程）
   ============================================================ */
(function () {
  'use strict';
  if (window.__deadsInstalled) { return; }
  window.__deadsInstalled = 'v5.1';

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
  // 主域 + 子域都算自己人（原生 isAllowedHost 同口径）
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

  /* ================= 1. 媒体源捕获 + 原生播放兜底 ================= */
  var PLAYLIST = [];   // HLS / DASH playlist（可能没有 .m3u8 后缀）
  var MP4 = [];        // 直链 mp4
  function push(arr, u, cap) {
    try {
      u = String(u);
      if (!u || u.indexOf('blob:') === 0 || u.indexOf('data:') === 0) { return; }
      var i = arr.indexOf(u);
      if (i >= 0) { arr.splice(i, 1); }
      arr.push(u);
      while (arr.length > (cap || 8)) { arr.shift(); }
    } catch (e) {}
  }
  function looksPlaylist(u) {
    return /\.m3u8(\?|$)/i.test(u) || /\.mpd(\?|$)/i.test(u);
  }
  function isStaticAsset(u) {
    return /\.(js|css|png|jpe?g|webp|gif|svg|ico|woff2?|ttf|otf)(\?|$)/i.test(u);
  }
  function addMedia(u, isPlaylist) {
    try {
      if (!u) { return; }
      if (/\.mp4(\?|$)/i.test(u)) { push(MP4, u); return; }
      if (isPlaylist || looksPlaylist(u)) {
        if (PLAYLIST.indexOf(u) < 0) {
          push(PLAYLIST, u, 8);
          window.__deadsHLS = PLAYLIST.slice();
          log('playlist ' + String(u).slice(0, 120));
        }
      }
    } catch (e) {}
  }
  function sniffText(url, text) {
    try {
      if (!text) { return; }
      var head = text.slice(0, 32);
      if (head.indexOf('#EXTM3U') === 0 || text.indexOf('#EXT-X-STREAM-INF') > -1) {
        addMedia(url, true);
      }
    } catch (e) {}
  }
  // fetch 钩子：按 content-type / 内容判断 playlist
  try {
    var of = window.fetch;
    if (of) {
      window.fetch = function (input) {
        var url = (typeof input === 'string') ? input : ((input && input.url) || '');
        var p = of.apply(this, arguments);
        try {
          if (url && (looksPlaylist(url) || !isStaticAsset(url))) {
            p.then(function (res) {
              try {
                var ct = (res.headers && res.headers.get && res.headers.get('content-type')) || '';
                if (/mpegurl|dash\+xml|m3u8/i.test(ct)) {
                  addMedia(url, true);
                  return;
                }
                if (!isStaticAsset(url) && res.clone && /text|octet-stream|json|xml|^\s*$/i.test(ct + ' ')) {
                  res.clone().text().then(function (t) { sniffText(url, t); }).catch(function () {});
                }
              } catch (e) {}
            }).catch(function () {});
          }
        } catch (e) {}
        return p;
      };
    }
  } catch (e) {}
  // XHR 钩子
  try {
    var xo = XMLHttpRequest.prototype.open, xs = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (m, u) {
      try { this.__deadsURL = u; } catch (e) {}
      return xo.apply(this, arguments);
    };
    XMLHttpRequest.prototype.send = function () {
      var self = this;
      try {
        self.addEventListener('load', function () {
          try {
            var u = self.responseURL || self.__deadsURL || '';
            if (!u) { return; }
            if (looksPlaylist(u)) { addMedia(u, true); return; }
            try {
              if (typeof self.responseText === 'string' && self.responseText.length < 400000 && !isStaticAsset(u)) {
                sniffText(u, self.responseText);
              }
            } catch (e) {}
          } catch (e) {}
        });
      } catch (e) {}
      return xs.apply(this, arguments);
    };
  } catch (e) {}
  // 资源计时兜底
  try {
    if (window.PerformanceObserver) {
      new PerformanceObserver(function (l) {
        try {
          l.getEntries().forEach(function (e) {
            if (/\.m3u8(\.|\?|$)/i.test(e.name)) { addMedia(e.name, true); }
            else if (/\.mp4(\?|$)/i.test(e.name) && !/preview/i.test(e.name)) { addMedia(e.name, false); }
          });
        } catch (e) {}
      }).observe({ entryTypes: ['resource'] });
    }
  } catch (e) {}

  // iOS(ManagedMediaSource) 环境的两段式策略：
  //   第一段：不动 MSE，让 hls.js 正常拉 playlist —— 我们抓 URL 做原生兜底
  //   第二段：8 秒还抓不到且播放器卡死，打标记 reload 一次，本段把 MSE 打成不支持，
  //          让站点走自己的 <video src=m3u8> 原生分支
  var __iosMSE = !!window.ManagedMediaSource;
  var NO_MSE = false;
  try { NO_MSE = sessionStorage.getItem('__deadsNoMSE') === '1'; } catch (e) {}
  function disableMSE() {
    try { if (window.MediaSource && MediaSource.isTypeSupported) { MediaSource.isTypeSupported = function () { return false; }; } } catch (e) {}
    try { if (window.ManagedMediaSource && ManagedMediaSource.isTypeSupported) { ManagedMediaSource.isTypeSupported = function () { return false; }; } } catch (e) {}
    try { if (window.WebKitMediaSource && WebKitMediaSource.isTypeSupported) { WebKitMediaSource.isTypeSupported = function () { return false; }; } } catch (e) {}
  }
  if (NO_MSE) { disableMSE(); }

  function inline(v) {
    try {
      if (!v.hasAttribute('playsinline')) { v.setAttribute('playsinline', ''); }
      v.setAttribute('webkit-playsinline', '');
      v.setAttribute('x5-playsinline', '');
    } catch (e) {}
  }
  function safePlay(v) {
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
  function srcOf(v) { return String(v.currentSrc || v.getAttribute('src') || ''); }
  function pickNative(v) {
    // 1) 抓到的 playlist（HLS，正片）—— 优先，原生 WKWebView 直接能播
    if (PLAYLIST.length) { return PLAYLIST[PLAYLIST.length - 1]; }
    // 2) 同页别的 video 的完整 mp4（排除 preview 片段）
    try {
      var vs = document.querySelectorAll('video');
      for (var i = 0; i < vs.length; i++) {
        if (vs[i] === v) { continue; }
        var s = srcOf(vs[i]);
        if (/^https?:/i.test(s) && /\.mp4(\?|$)/i.test(s) && !/preview/i.test(s)) { return s; }
      }
    } catch (e) {}
    // 3) 抓到的 mp4
    if (MP4.length) { return MP4[MP4.length - 1]; }
    return '';
  }
  function adopt(v) {
    var u = pickNative(v);
    if (!u) { return false; }
    try {
      while (v.firstChild) { v.removeChild(v.firstChild); }
      v.removeAttribute('src');
      if (/\.mp4(\?|$)/i.test(u)) {
        v.src = u;
      } else {
        // HLS: 交给 WKWebView 原生播放；<source> 双写兼容老 WebKit
        v.src = u;
      }
      v.load();
      v.muted = true;
      safePlay(v);
      v.__deadsFixed = 1;
      log('native-src ' + u.slice(0, 110));
      return true;
    } catch (e) { return false; }
  }
  function fixVideo(v) {
    inline(v);
    if (v.__deadsFixed) { return; }
    var src = srcOf(v);
    var isBlob = /^blob:/i.test(src);
    var bad = v.error && v.error.code;
    var dead = v.readyState < 2;
    if (!PLAYLIST.length && !MP4.length) { return; }
    // blob（MSE）且放不出来：iOS 上没有 MediaSource，必然走这里
    if (isBlob && (bad || dead)) {
      if (v.__deadsTries === undefined) { v.__deadsTries = 0; }
      if (v.__deadsTries > 1) { v.__deadsFixed = 1; return; }
      v.__deadsTries++;
      if (adopt(v)) { return; }
    }
    // 没有 src / 有 src 但报错且是 http 直链 → 用候选重试一次
    if (!isBlob && (bad || (!src && PLAYLIST.length))) {
      if (v.__deadsTries === undefined) { v.__deadsTries = 0; }
      if (v.__deadsTries > 1) { v.__deadsFixed = 1; return; }
      v.__deadsTries++;
      adopt(v);
    }
  }
  var bootAt = Date.now();
  function scanVideos() {
    try {
      var vs = document.querySelectorAll('video');
      var playing = false;
      for (var i = 0; i < vs.length; i++) {
        fixVideo(vs[i]);
        if (vs[i].readyState >= 3 && !vs[i].paused) { playing = true; }
      }
      if (playing) {
        try { if (sessionStorage.getItem('__deadsNoMSE') === '1') { sessionStorage.removeItem('__deadsNoMSE'); } } catch (e) {}
      }
      // 第一段失败：iOS + 没抓到 playlist + 8 秒没有能播的视频 → 降级 reload 一次
      if (__iosMSE && !NO_MSE && !PLAYLIST.length && !playing && vs.length &&
          (Date.now() - bootAt) > 8000 &&
          (vs[0].readyState < 2 || (vs[0].error && vs[0].error.code))) {
        try { sessionStorage.setItem('__deadsNoMSE', '1'); } catch (e) {}
        log('no playlist in 8s -> reload with MSE off');
        try { location.reload(); } catch (e) {}
      }
    } catch (e) {}
  }
  function unlockMedia() {
    document.__deadsUnlocked = 1;
    log('media unlocked');
    try {
      var vs = document.querySelectorAll('video');
      for (var i = 0; i < vs.length; i++) { inline(vs[i]); if (vs[i].paused) { safePlay(vs[i]); } }
    } catch (e) {}
  }
  ['touchstart', 'touchend', 'click', 'keydown'].forEach(function (t) {
    try { document.addEventListener(t, unlockMedia, { capture: true, passive: true, once: true }); }
    catch (e) { try { document.addEventListener(t, unlockMedia, true); } catch (e2) {} }
  });
  try {
    document.addEventListener('loadedmetadata', function (ev) {
      if (ev.target && ev.target.tagName === 'VIDEO') { inline(ev.target); }
    }, true);
    document.addEventListener('stalled', function (ev) {
      var v = ev.target;
      if (v && v.tagName === 'VIDEO' && /^blob:/i.test(srcOf(v))) { setTimeout(scanVideos, 600); }
    }, true);
    document.addEventListener('error', function (ev) {
      var v = ev.target;
      if (v && v.tagName === 'VIDEO') { v.__deadsFixed = 0; setTimeout(scanVideos, 700); }
    }, true);
  } catch (e) {}

  /* ================= 2. 点击/表单劫持兜底 ================= */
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
      if (!isHttp(u) || !sameHost(u)) { return; }
      var before = location.href;
      setTimeout(function () {
        if (location.href === before) { navigate(u); }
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
      setTimeout(function () { if (location.href === before) { navigate(target); } }, 900);
    }, true);
  } catch (e) {}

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
          var before = location.href, u = this.href;
          setTimeout(function () { if (location.href === before) { navigate(u); } }, 700);
        }
      } catch (e) {}
      return rawAClick.apply(this, arguments);
    };
  } catch (e) {}

  /* ================= 3. 状态栏配色（节流） ================= */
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
    barTimer = setTimeout(function () {
      try { requestAnimationFrame(reportBarNow); } catch (e) { reportBarNow(); }
    }, 120);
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

  /* ================= 4. SPA 路由钩子 ================= */
  var spaPush = 0;
  try {
    ['pushState', 'replaceState'].forEach(function (k) {
      var orig = history[k];
      if (!orig) { return; }
      history[k] = function () {
        var r = orig.apply(this, arguments);
        if (k === 'pushState') { spaPush++; }
        setTimeout(function () { window.__deadsReportBar(); scanVideos(); }, 200);
        return r;
      };
    });
    window.addEventListener('popstate', function () {
      if (spaPush > 0) { spaPush--; }
      setTimeout(function () { window.__deadsReportBar(); scanVideos(); }, 200);
    });
  } catch (e) {}

  // 原生左边缘右滑手势会调这个：
  //   有 SPA 历史 → history.back()（Next.js 会正常回渲染上一页）
  //   没有 SPA 历史（首屏直接开详情页）→ 回主站首页，避免退到空白页
  window.__deadsGoBack = function () {
    try {
      if (spaPush > 0 && history.length > 1) {
        history.back();
        return 'spa-back';
      }
    } catch (e) {}
    try {
      var h = homeURL();
      if (h && abs(h) && abs(h) !== abs(location.href)) {
        location.href = h;
        return 'home';
      }
    } catch (e) {}
    return 'none';
  };

  /* ================= 5. 诊断 ================= */
  window.__deadsReport = function () {
    var out = ['viewport ' + innerWidth + 'x' + innerHeight + '  dpr=' + (window.devicePixelRatio || 1)];
    try {
      var envProbe = document.createElement('div');
      envProbe.style.cssText = 'position:fixed;left:0;top:0;width:0;height:env(safe-area-inset-top,0px);visibility:hidden;pointer-events:none;';
      (document.body || document.documentElement).appendChild(envProbe);
      var envTop = Math.round(envProbe.getBoundingClientRect().height);
      envProbe.parentNode.removeChild(envProbe);
      var vs = document.querySelectorAll('video');
      var vinfo = [];
      for (var i = 0; i < vs.length && i < 3; i++) {
        var v = vs[i];
        vinfo.push('v' + i + ' rs=' + v.readyState + ' ns=' + v.networkState + ' paused=' + v.paused +
                   ' muted=' + v.muted + ' src=' + srcOf(v).slice(0, 70));
      }
      out.push('url=' + location.href.slice(0, 140));
      out.push('env(top)=' + envTop + ' bar=' + (window.__deadsBarHex || '?'));
      out.push('mmse=' + (typeof ManagedMediaSource) + ' mst=' + (function () {
        try { return MediaSource.isTypeSupported('video/mp4; codecs="avc1.4d401f"'); } catch (e) { return 'err'; }
      })());
      out.push('playlist=' + PLAYLIST.length + ' mp4=' + MP4.length +
               ' last=' + (PLAYLIST[PLAYLIST.length - 1] || '').slice(0, 90));
      out.push('unlocked=' + (document.__deadsUnlocked ? 1 : 0) + ' vids=' + vs.length);
      out.push(vinfo.join(' || ') || 'no video');
      out.push('ua=' + (navigator.userAgent || '').slice(0, 60));
      out.push('title=' + (document.title || '').slice(0, 40));
      out.push('logs=' + ring.slice(-8).join(' / '));
    } catch (e) { out.push('diag error: ' + e); }
    return out.join('\n');
  };
  window.__deadsMediaReport = function () {
    return 'mmse=' + (typeof ManagedMediaSource) + ' playlist=' + PLAYLIST.length +
           ' last=' + (PLAYLIST[PLAYLIST.length - 1] || 'none').slice(0, 100);
  };
  window.__deadsMediaScan = scanVideos;
  window.__deadsPlaylist = PLAYLIST;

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
  setInterval(scanVideos, 1500);
  log('deads injected (v5.1)');
})();
