/* ============================================================
   DeAds shell v4 (generic) — 任意站点通用注入
   顶部安全区由原生层让位（WKWebView 退到状态栏下方），所以网页里
   env(safe-area-inset-top) 恒为 0，右上角按钮不可能压到电量。
   本脚本负责：
     1. navigator.standalone 伪装
     2. 跨域跳转拦截（window.open / a.click / a[href] / location）
     3. 回旋镖：跑偏立刻弹回主站（主站来自 window.__deadsTarget 或 location.origin）
     4. 状态栏配色上报（原生据此给顶部色块上色、切状态栏黑白字）
     5. 三连点诊断面板
   ============================================================ */
(function () {
  'use strict';
  if (window.__deadsInstalled) { return; }
  window.__deadsInstalled = 1;

  var __ring = [];
  function post(s) { try { window.webkit.messageHandlers.deadsLog.postMessage(s); } catch (e) {} }
  function log() {
    var s = [].slice.call(arguments).join(' ');
    try { __ring.push(s); if (__ring.length > 40) { __ring.shift(); } } catch (e) {}
    post(s);
  }

  function cfg() { return window.__deadsConfig || {}; }
  function homeURL() {
    var t = cfg().targets;
    if (t && t.length) { return t[0]; }
    if (window.__deadsTarget) { return window.__deadsTarget; }
    return location.origin + '/';
  }
  function allowedHosts() {
    var t = cfg().targets || [homeURL()], out = [];
    for (var i = 0; i < t.length; i++) { try { out.push(new URL(t[i]).host); } catch (e) {} }
    return out;
  }
  function sameHost(u) {
    try {
      var h = new URL(String(u), location.href).host;
      var list = allowedHosts();
      for (var i = 0; i < list.length; i++) { if (h === list[i]) { return true; } }
      return false;
    } catch (e) { return true; }
  }

  /* --- 1. standalone 伪装 --- */
  try {
    Object.defineProperty(window.navigator, 'standalone', { get: function () { return true; }, configurable: true });
  } catch (e) {}

  /* --- 2. 回旋镖 --- */
  try {
    var cur = location.host;
    if (cur && !sameHost(location.href)) {
      log('boomerang from ' + cur);
      location.replace(homeURL());
    }
  } catch (e) {}

  /* --- 3. 跨域跳转拦截 --- */
  try {
    var rawOpen = window.open;
    window.open = function (u) {
      try {
        if (u && String(u) !== 'about:blank' && /^https?:/i.test(String(u)) && !sameHost(u)) {
          log('BLOCK window.open ' + String(u).slice(0, 110));
          return null;
        }
      } catch (e) {}
      return rawOpen.apply(window, arguments);
    };
  } catch (e) {}

  try {
    var rawAClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      try {
        if (this.href && /^https?:/i.test(this.href) && !sameHost(this.href)) {
          log('BLOCK a.click ' + this.href.slice(0, 110));
          return;
        }
      } catch (e) {}
      return rawAClick.apply(this, arguments);
    };
  } catch (e) {}

  try {
    document.addEventListener('click', function (ev) {
      var a = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
      if (!a) { return; }
      var href = a.getAttribute('href') || '';
      if (!href || href.charAt(0) === '#' || a.target === '_self') { return; }
      try {
        var abs = new URL(href, location.href);
        if (abs.protocol.indexOf('http') !== 0) { return; }
        if (!sameHost(abs.href)) {
          ev.preventDefault();
          ev.stopPropagation();
          log('BLOCK link ' + abs.href.slice(0, 110));
        }
      } catch (e) {}
    }, true);
  } catch (e) {}

  try {
    var lp = Object.getPrototypeOf(window.location);
    var ra = lp.assign, rr = lp.replace;
    lp.assign = function (u) { if (!sameHost(u)) { log('BLOCK location.assign'); return; } return ra.call(this, u); };
    lp.replace = function (u) { if (!sameHost(u)) { log('BLOCK location.replace'); return; } return rr.call(this, u); };
  } catch (e) {}

  /* --- 4. 状态栏配色上报 --- */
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

  window.__deadsReportBar = function () {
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
      if (hex === window.__deadsBarHex) { return; }
      window.__deadsBarHex = hex;
      post('BAR ' + hex + ' ' + mode);
      log('bar ' + hex + ' ' + mode + ' lum=' + lum.toFixed(2));
    } catch (e) {}
  };

  function bootBar() {
    window.__deadsReportBar();
    setTimeout(window.__deadsReportBar, 260);
    setTimeout(window.__deadsReportBar, 1200);
    setTimeout(window.__deadsReportBar, 3200);
    try {
      var mo = new MutationObserver(function () { window.__deadsReportBar(); });
      mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style'] });
      if (document.body) { mo.observe(document.body, { attributes: true, attributeFilter: ['class', 'style'] }); }
    } catch (e) {}
  }

  try {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', bootBar);
    } else {
      bootBar();
    }
    window.addEventListener('load', bootBar);
    window.addEventListener('pageshow', function () { setTimeout(window.__deadsReportBar, 120); });
    window.addEventListener('orientationchange', function () { setTimeout(window.__deadsReportBar, 420); });
  } catch (e) { log('bar boot error ' + e); }

  /* --- 5. 三连点诊断 --- */
  window.__deadsReport = function () {
    var out = ['viewport ' + innerWidth + 'x' + innerHeight + '  dpr=' + (window.devicePixelRatio || 1)];
    try {
      var probe = document.createElement('div');
      probe.style.cssText = 'position:fixed;left:0;top:0;width:0;height:env(safe-area-inset-top,0px);visibility:hidden;pointer-events:none;';
      (document.body || document.documentElement).appendChild(probe);
      var envTop = Math.round(probe.getBoundingClientRect().height);
      probe.parentNode.removeChild(probe);
      out.push('url=' + location.href.slice(0, 150));
      out.push('env(safe-area-inset-top)=' + envTop + '  (原生已让位，这里应该是 0)');
      out.push('bar=' + (window.__deadsBarHex || '?') + '  target=' + homeURL());
      var hdr = document.querySelector('header.header') || document.querySelector('header');
      if (hdr) {
        var r = hdr.getBoundingClientRect();
        var cs = getComputedStyle(hdr);
        out.push('header rect=top:' + r.top.toFixed(1) + ' h:' + r.height.toFixed(1) + ' pos=' + cs.position + ' padTop=' + cs.paddingTop);
        var sbtn = document.querySelector('.main-search-btn, [class*=search]');
        if (sbtn) {
          var sr = sbtn.getBoundingClientRect();
          out.push('search-btn rect=top:' + sr.top.toFixed(1) + ' right-in:' + (innerWidth - sr.right).toFixed(1) + ' size:' + sr.width.toFixed(0) + 'x' + sr.height.toFixed(0));
        }
      } else {
        out.push('header NOT FOUND');
      }
      out.push('ua=' + (navigator.userAgent || '').slice(0, 56));
      out.push('title=' + (document.title || '').slice(0, 40));
      out.push('logs=' + __ring.slice(-10).join(' / '));
    } catch (e) { out.push('diag error: ' + e); }
    return out.join('\n');
  };

  try { window.__deadsReportBar(); } catch (e) {}
  log('deads injected (generic v4)');
})();
