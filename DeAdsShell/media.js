/* DeAds media fix (all frames) — v5.1
   全帧注入（含 iframe 播放器）：
     1. 记录媒体候选（只认 .m3u8/.mpd，mp4 单独记），供原生播放兜底
     2. video 自动补 playsinline / webkit-playsinline
     3. 首次用户手势解锁媒体（iOS 有声自动播放必须）
     4. blob(MSE) 放不出来时，把 <video src> 换成抓到的 playlist → WKWebView 原生 HLS
     5. play() 被策略拒绝 → 静音重试
   MSE 能力降级交给主框架 inject.js 的两段式策略，这里不插手，
   否则 hls.js 提前放弃就不会去拉 playlist，也就抓不到 URL。 */
(function () {
  if (window.__deadsMediaV5) { return; }
  window.__deadsMediaV5 = 1;

  var PLAYLIST = [];
  var MP4 = [];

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
  function addMedia(u, isPlaylist) {
    try {
      if (!u) { return; }
      if (/\.mp4(\?|$)/i.test(u)) { push(MP4, u, 6); return; }
      if (isPlaylist || /\.m3u8(\?|$)/i.test(u) || /\.mpd(\?|$)/i.test(u)) {
        if (PLAYLIST.indexOf(u) < 0) { push(PLAYLIST, u, 8); window.__deadsHLS = PLAYLIST.slice(); }
      }
    } catch (e) {}
  }
  try {
    var of = window.fetch;
    if (of) {
      window.fetch = function (input) {
        var url = (typeof input === 'string') ? input : ((input && input.url) || '');
        var p = of.apply(this, arguments);
        try {
          if (url && (/\.m3u8(\?|$)/i.test(url) || /\.mpd(\?|$)/i.test(url))) { addMedia(url, true); }
        } catch (e) {}
        return p;
      };
    }
  } catch (e) {}
  try {
    var xo = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (m, u) {
      try { addMedia(u, false); } catch (e) {}
      return xo.apply(this, arguments);
    };
  } catch (e) {}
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
  function adopt(v) {
    var u = PLAYLIST.length ? PLAYLIST[PLAYLIST.length - 1] : (MP4.length ? MP4[MP4.length - 1] : '');
    if (!u) { return false; }
    try {
      while (v.firstChild) { v.removeChild(v.firstChild); }
      v.removeAttribute('src');
      v.src = u;
      v.load();
      v.muted = true;
      safePlay(v);
      v.__deadsFixed = 1;
      return true;
    } catch (e) { return false; }
  }
  function fixOne(v) {
    inline(v);
    if (v.__deadsFixed) { return; }
    var src = srcOf(v);
    var isBlob = /^blob:/i.test(src);
    var bad = v.error && v.error.code;
    var dead = v.readyState < 2;
    if (!PLAYLIST.length && !MP4.length) { return; }
    if (v.__deadsTries === undefined) { v.__deadsTries = 0; }
    if (v.__deadsTries > 1) { v.__deadsFixed = 1; return; }
    if (isBlob && (bad || dead)) {
      v.__deadsTries++;
      adopt(v);
      return;
    }
    if (!isBlob && (bad || (!src && PLAYLIST.length))) {
      v.__deadsTries++;
      adopt(v);
    }
  }
  function scan() {
    try {
      var vs = document.querySelectorAll('video');
      for (var i = 0; i < vs.length; i++) { fixOne(vs[i]); }
    } catch (e) {}
  }
  function unlock() {
    document.__deadsUnlocked = 1;
    try {
      var vs = document.querySelectorAll('video');
      for (var i = 0; i < vs.length; i++) {
        inline(vs[i]);
        if (vs[i].paused) { safePlay(vs[i]); }
      }
    } catch (e) {}
  }
  ['touchstart', 'touchend', 'click'].forEach(function (t) {
    try { document.addEventListener(t, unlock, { capture: true, passive: true, once: true }); }
    catch (e) { try { document.addEventListener(t, unlock, true); } catch (e2) {} }
  });
  try {
    document.addEventListener('loadedmetadata', function (ev) {
      if (ev.target && ev.target.tagName === 'VIDEO') { inline(ev.target); }
    }, true);
    document.addEventListener('error', function (ev) {
      var v = ev.target;
      if (v && v.tagName === 'VIDEO') { v.__deadsFixed = 0; setTimeout(scan, 700); }
    }, true);
  } catch (e) {}
  try {
    new MutationObserver(function () { scan(); }).observe(document.documentElement, { childList: true, subtree: true });
  } catch (e) {}
  setInterval(scan, 1200);
  setTimeout(scan, 300);
  try { window.__deadsMediaScan = scan; } catch (e) {}
  try {
    window.__deadsMediaReport = function () {
      return 'playlist=' + PLAYLIST.length + ' mp4=' + MP4.length + ' mse=' + (typeof window.MediaSource) +
             ' unlocked=' + (document.__deadsUnlocked ? 1 : 0) +
             ' last=' + (PLAYLIST[PLAYLIST.length - 1] || '').slice(0, 100);
    };
  } catch (e) {}
})();
