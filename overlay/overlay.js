/*! Kilo Swarm Overlay 0.1.0 - multiplayer-style cursors for Kilo agents. Zero dependencies. */
(function () {
  'use strict';
  if (window.KiloSwarm) return;
  var win = window, doc = document;

  var clamp = function (v, a, b) { return v < a ? a : v > b ? b : v; };
  var now = function () { return performance.now(); };
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  var mqRM = win.matchMedia ? win.matchMedia('(prefers-reduced-motion: reduce)') : null;
  var RM = function () { return !!(mqRM && mqRM.matches); };
  var D = function (ms) { return RM() ? ms * 0.45 : ms; };
  function h(tag, cls, text) {
    var e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function svgEl(tag, attrs) {
    var e = doc.createElementNS('http://www.w3.org/2000/svg', tag);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    return e;
  }
  function play(el, kf, opts) {
    try { return el.animate(kf, opts).finished.catch(function () {}); } catch (e) { return Promise.resolve(); }
  }
  function vp() { return { w: doc.documentElement.clientWidth || win.innerWidth, h: win.innerHeight }; }

  function oklch(L, C, H) {
    var hr = H * Math.PI / 180, A = C * Math.cos(hr), B = C * Math.sin(hr);
    var l = Math.pow(L + 0.3963377774 * A + 0.2158037573 * B, 3);
    var m = Math.pow(L - 0.1055613458 * A - 0.0638541728 * B, 3);
    var s = Math.pow(L - 0.0894841775 * A - 1.2914855480 * B, 3);
    var rgb = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s];
    return rgb.map(function (v) {
      v = clamp(v, 0, 1);
      v = v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
      return Math.round(clamp(v, 0, 1) * 255);
    });
  }
  var rgba = function (c, a) { return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')'; };
  var rgbs = function (c) { return 'rgb(' + c[0] + ',' + c[1] + ',' + c[2] + ')'; };
  var MAIN_HUE = 268;
  var SUB_HUES = [24, 176, 84, 336, 222, 134, 304, 52];
  function makeColor(idx) {
    var hue = idx === 0 ? MAIN_HUE : (idx - 1 < SUB_HUES.length ? SUB_HUES[idx - 1] : ((idx * 137.5) % 360));
    var base_ = oklch(0.71, 0.19, hue), deep = oklch(0.5, 0.17, hue), soft = oklch(0.85, 0.1, hue);
    return { hue: hue, rgb: base_, base: rgbs(base_), deep: rgbs(deep), soft: rgbs(soft) };
  }

  var S;
  var raf = 0, epoch = 0;
  function freshState() {
    return {
      agents: new Map(), tomb: new Map(), tethers: [],
      connected: false, connecting: false, replay: false,
      t0: 0, tEnd: 0, colorIdx: 0, ended: false, sid: ''
    };
  }
  S = freshState();
  var connState = { connected: false, connecting: false, replay: false };

  var host, root, L = {}, ctx, canvasDpr = 1;
  var CSS = [
    ':host{all:initial}*{box-sizing:border-box}',
    '.root{position:fixed;inset:0;overflow:hidden;pointer-events:none;contain:layout paint style;',
    'font:500 12px/1.2 ui-sans-serif,system-ui,-apple-system,"SF Pro Text","Segoe UI",Roboto,sans-serif;-webkit-font-smoothing:antialiased;color:#fff}',
    '.root>*{pointer-events:none}',
    'canvas.trail,svg.teth{position:absolute;left:0;top:0;width:100%;height:100%}',
    '.fxl,.curs{position:absolute;inset:0}',
    '.cur{position:absolute;left:0;top:0;will-change:transform}',
    '.fx0{position:absolute;left:0;top:0;opacity:1;transform-origin:0 0}',
    '.drift{position:absolute;left:0;top:0;animation:drift var(--dd,7s) ease-in-out var(--dl,0s) infinite}',
    '@keyframes drift{0%,100%{transform:translate(0,0)}30%{transform:translate(2.4px,-2px)}62%{transform:translate(-1.8px,2.4px)}}',
    '.ptr{position:absolute;left:-1.5px;top:-1.5px;width:22px;height:26px;overflow:visible;transform-origin:2px 2px;',
    'filter:drop-shadow(0 1px 1px rgba(12,10,30,.22)) drop-shadow(0 5px 9px rgba(12,10,30,.2))}',
    '.stack{position:absolute;left:14px;top:18px;display:flex;flex-direction:column;align-items:flex-start;gap:5px;white-space:nowrap;transition:transform .28s cubic-bezier(.2,.8,.2,1)}',
    '.stack .chip{max-width:min(320px,72vw);overflow:hidden;text-overflow:ellipsis}',
    '.anch{position:absolute;left:0;top:0;width:0;height:0}',
    '.cur.fx-x .stack{left:auto;right:14px;align-items:flex-end}',
    '.cur.fx-y .stack{top:auto;bottom:18px;flex-direction:column-reverse}',
    '.pill{display:inline-flex;align-items:center;gap:6px;height:22px;padding:0 10px 0 8px;border-radius:11px;background:var(--cd);color:#fff;',
    'font-weight:600;font-size:11.5px;letter-spacing:.006em;box-shadow:0 0 0 1px rgba(255,255,255,.5),0 6px 14px -2px rgba(10,10,30,.28),0 1px 2px rgba(10,10,30,.3);transform-origin:0 0}',
    '.pill .pd{width:6px;height:6px;border-radius:50%;background:rgba(255,255,255,.92);flex:none}',
    '.cur.working .pd{animation:pdp 1s ease-in-out infinite}',
    '@keyframes pdp{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.35;transform:scale(.7)}}',
    '.nm{max-width:min(210px,46vw);overflow:hidden;text-overflow:ellipsis;display:inline-block}',
    '.cur.edge .stack{opacity:0;transition:opacity .35s}.cur.edge .ptr{opacity:.5;transition:opacity .35s}.cur .stack,.cur .ptr{transition:opacity .35s}',
    '.chip{position:absolute;left:0;top:0;display:inline-flex;align-items:center;gap:8px;height:26px;padding:0 12px 0 10px;border-radius:13px;',
    'background:rgba(15,16,23,.88);backdrop-filter:blur(10px) saturate(1.4);color:#f3f4f8;font-size:12px;font-weight:600;white-space:nowrap;',
    'box-shadow:0 0 0 1px rgba(255,255,255,.1),0 10px 26px -6px rgba(8,8,20,.45),0 1px 2px rgba(0,0,0,.3)}',
    '.stack .chip{position:static}',
    '.chip .sw{width:7px;height:7px;border-radius:50%;background:var(--c);flex:none;box-shadow:0 0 8px var(--c)}',
    '.chip .add{color:#6ee7a8;font-variant-numeric:tabular-nums;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px}',
    '.chip .del{color:#ff8f9b;font-variant-numeric:tabular-nums;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px}',
    '.chip .meta{color:rgba(255,255,255,.55);font-weight:500}',
    '.chip.dim{height:22px;background:rgba(22,23,31,.72);color:rgba(255,255,255,.82);font-weight:500;font-size:11.5px;padding:0 10px 0 8px}',
    '.chip.bad{background:rgba(70,16,26,.9)}',
    '.sel{position:absolute;border-radius:4px}',
    '.box{position:absolute}',
    '.rip{position:absolute;width:44px;height:44px;margin:-22px 0 0 -22px;border-radius:50%;border:1.5px solid var(--c)}',
    '.dock{position:absolute;left:50%;bottom:16px;transform:translateX(-50%);display:flex;gap:8px;align-items:flex-end;max-width:calc(100% - 28px)}',
    '.dock .chip{position:relative}',
    '.dock .chip.ghost{height:36px;padding:0 14px 0 11px;background:rgba(15,16,23,.5);box-shadow:none;border:1.5px dashed var(--c);',
    'animation:ghost 1.8s ease-in-out infinite}',
    '@keyframes ghost{0%,100%{background:rgba(15,16,23,.5)}50%{background:rgba(15,16,23,.72)}}',
    '@media (max-width:640px){.dock{bottom:56px}}',
    '.hud{position:absolute;left:14px;bottom:14px;display:flex;align-items:center;gap:10px;height:30px;padding:0 14px 0 12px;border-radius:15px;',
    'background:rgba(15,16,23,.8);backdrop-filter:blur(14px) saturate(1.5);color:rgba(255,255,255,.88);font-size:11.5px;font-weight:550;',
    'box-shadow:0 0 0 1px rgba(255,255,255,.09),0 12px 30px -8px rgba(8,8,20,.5);font-variant-numeric:tabular-nums;white-space:nowrap}',
    '.hud .cd{width:7px;height:7px;border-radius:50%;background:#7b8091;flex:none}',
    '.hud.live .cd{background:#3ddc97;box-shadow:0 0 0 0 rgba(61,220,151,.5);animation:live 2.4s ease-out infinite}',
    '.hud.conn .cd{background:#e9b44c;animation:pdp 1.1s ease-in-out infinite}',
    '.hud.replay .cd{background:#a99bff}',
    '@keyframes live{0%{box-shadow:0 0 0 0 rgba(61,220,151,.5)}70%,100%{box-shadow:0 0 0 7px rgba(61,220,151,0)}}',
    '.hud .sep{width:3px;height:3px;border-radius:50%;background:rgba(255,255,255,.28)}',
    '.hud .sws{display:inline-flex}.hud .sws i{width:9px;height:9px;border-radius:50%;margin-left:-3px;box-shadow:0 0 0 1.5px rgba(15,16,23,1)}.hud .sws i:first-child{margin-left:0}',
    '.hud .m{color:rgba(255,255,255,.55);font-weight:500}',
    '@media (prefers-reduced-motion:reduce){.stack{transition:none}.drift,.hud.live .cd,.cur.working .pd,.dock .chip.ghost{animation:none}}'
  ].join('');

  function mount() {
    if (host) return;
    host = doc.createElement('kilo-swarm-overlay');
    host.setAttribute('aria-hidden', 'true');
    host.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483647!important;display:block!important;contain:layout style!important;';
    root = host.attachShadow({ mode: 'closed' });
    var st = h('style'); st.textContent = CSS; root.appendChild(st);
    var r = h('div', 'root'); root.appendChild(r);
    L.trail = h('canvas', 'trail'); r.appendChild(L.trail);
    L.teth = svgEl('svg', { 'class': 'teth' }); r.appendChild(L.teth);
    L.dock = h('div', 'dock'); r.appendChild(L.dock);
    L.fx = h('div', 'fxl'); r.appendChild(L.fx);
    L.cur = h('div', 'curs'); r.appendChild(L.cur);
    L.chips = h('div', 'fxl'); r.appendChild(L.chips);
    L.hud = h('div', 'hud'); r.appendChild(L.hud);
    L.hCd = h('span', 'cd'); L.hSt = h('span', '', 'offline'); L.hSep1 = h('span', 'sep');
    L.hSws = h('span', 'sws'); L.hAg = h('span', '', '0 agents'); L.hSep2 = h('span', 'sep');
    L.hTm = h('span', 'm', '0:00');
    [L.hCd, L.hSt, L.hSep1, L.hSws, L.hAg, L.hSep2, L.hTm].forEach(function (e) { L.hud.appendChild(e); });
    ctx = L.trail.getContext('2d');
    sizeCanvas();
    (doc.documentElement || doc).appendChild(host);
    win.addEventListener('resize', sizeCanvas, { passive: true });
    doc.addEventListener('scroll', onScroll, { capture: true, passive: true });
    hudRender();
  }
  function sizeCanvas() {
    var v = vp(); canvasDpr = Math.min(win.devicePixelRatio || 1, 2);
    L.trail.width = Math.round(v.w * canvasDpr); L.trail.height = Math.round(v.h * canvasDpr);
    ctx.setTransform(canvasDpr, 0, 0, canvasDpr, 0, 0);
    S.agents.forEach(function (a) {
      if (a.dead) return;
      var nx = clamp(a.x, 6, Math.max(6, v.w - 10)), ny = clamp(a.y, 6, Math.max(6, v.h - 10));
      if (nx !== a.x || ny !== a.y) { a.x = nx; a.y = ny; if (a.move) { a.move.x = clamp(a.move.x, 6, Math.max(6, v.w - 10)); a.move.y = clamp(a.move.y, 6, Math.max(6, v.h - 10)); } place(a); }
      updateFlip(a);
    });
    declutter();
  }
  function onScroll() {
    if (!host) return;
    var x = win.scrollX || 0, y = win.scrollY || 0;
    [L.fx, L.chips].forEach(function (layer) {
      var kids = layer.children;
      for (var i = kids.length - 1; i >= 0; i--) {
        var w = kids[i]; if (w._sx == null) continue;
        if (!w.firstChild) { w.remove(); continue; }
        w.style.transform = 'translate(' + (w._sx - x) + 'px,' + (w._sy - y) + 'px)';
      }
    });
  }
  function anchored(layer, el) {
    var w = h('div', 'anch'); w._sx = win.scrollX || 0; w._sy = win.scrollY || 0;
    w.appendChild(el); layer.appendChild(w);
    if (layer.childElementCount > 40) { var kids = layer.children; for (var i = kids.length - 1; i >= 0; i--) if (kids[i]._sx != null && !kids[i].firstChild) kids[i].remove(); }
    return el;
  }

  var hudCache = {};
  function setTxt(el, key, v) { if (hudCache[key] !== v) { hudCache[key] = v; el.textContent = v; } }
  function hudRender() {
    if (!host) return;
    var rep = !!connState.replay, live = connState.connected && !rep, cls = 'hud ' + (rep ? 'replay' : live ? 'live' : connState.connecting ? 'conn' : '');
    if (hudCache.cls !== cls) { hudCache.cls = cls; L.hud.className = cls; }
    setTxt(L.hSt, 'st', rep ? 'replay' : live ? 'live' : connState.connecting ? 'connecting' : 'offline');
    var n = S.agents.size;
    setTxt(L.hAg, 'ag', n + (n === 1 ? ' agent' : ' agents'));
    var ids = [];
    S.agents.forEach(function (a) { ids.push(a.id + a.col.base); });
    var key = ids.join('|');
    if (hudCache.sw !== key) {
      hudCache.sw = key; L.hSws.textContent = '';
      var i = 0;
      S.agents.forEach(function (a) { if (i++ < 6) { var d = h('i'); d.style.background = a.col.base; L.hSws.appendChild(d); } });
    }
    L.hSws.style.display = n ? '' : 'none';
    var el = S.t0 ? Math.max(0, Math.floor(((S.tEnd || Date.now()) - S.t0) / 1000)) : 0;
    setTxt(L.hTm, 'tm', Math.floor(el / 60) + ':' + ('0' + (el % 60)).slice(-2));
  }
  function startClock() {
    if (!S.t0) S.t0 = Date.now();
    S.tEnd = 0;
  }
  function stopClock() { S.tEnd = Date.now(); }

  var POINTER = 'M0 0 L0 17.2 L4.5 13.1 L7.5 19.9 L10.4 18.6 L7.4 11.9 L13.6 11.7 Z';
  function buildCursor(a) {
    var c = h('div', 'cur'); c.style.setProperty('--c', a.col.base); c.style.setProperty('--cd', a.col.deep);
    var fx0 = h('div', 'fx0'), dr = h('div', 'drift');
    dr.style.setProperty('--dd', (6 + (a.idx % 5) * 0.9).toFixed(1) + 's'); dr.style.setProperty('--dl', (-a.idx * 1.7).toFixed(1) + 's');
    var svg = svgEl('svg', { 'class': 'ptr', viewBox: '0 0 14 20' });
    var p = svgEl('path', { d: POINTER, fill: a.col.base, stroke: '#fff', 'stroke-width': '1.6', 'stroke-linejoin': 'round' });
    svg.appendChild(p);
    var stack = h('div', 'stack'), pill = h('div', 'pill'), pd = h('i', 'pd'), nm = h('span', 'nm', a.label);
    pill.appendChild(pd); pill.appendChild(nm); stack.appendChild(pill);
    dr.appendChild(svg); dr.appendChild(stack); fx0.appendChild(dr); c.appendChild(fx0);
    a.cur = c; a.fx0 = fx0; a.ptr = svg; a.pill = pill; a.nm = nm; a.stack = stack;
    L.cur.appendChild(c); place(a);
    a.pillW = pill.offsetWidth; a.stackH = stack.offsetHeight || 22;
  }
  function measure(a) {
    if (a.dead) return;
    a.pillW = a.stack.offsetWidth || a.pillW; a.stackH = a.stack.offsetHeight || a.stackH;
    updateFlip(a); declutter();
  }
  var declutterAt = 0, declutterTm = 0;
  function declutter() {
    var n = now();
    if (n - declutterAt < 60) { if (!declutterTm) declutterTm = setTimeout(function () { declutterTm = 0; declutter(); }, 80); return; }
    declutterAt = n;
    if (!host) { S.agents.forEach(function (a) { if (a.dy || a.dx) { a.dy = 0; a.dx = 0; a.stack.style.transform = ''; } }); return; }
    var v = vp(), placed = [], list = [];
    S.agents.forEach(function (a) { if (!a.dead) list.push(a); });
    list.sort(function (p, q) { return p.idx - q.idx; });
    list.forEach(function (a) {
      var w = a.pillW || 120, hh = a.stackH || 22, x0 = a.fxX ? a.x - 14 - w : a.x + 14, y0 = a.fxY ? a.y - 18 - hh : a.y + 18;
      var cx = clamp(x0, 4, Math.max(4, v.w - w - 4)), dx = cx - x0; x0 = cx;
      var step = hh + 4, best = 0, ok = false;
      for (var i = 0; i < 49 && !ok; i++) {
        var dy = i === 0 ? 0 : (i % 2 ? 1 : -1) * Math.ceil(i / 2) * step, yy = y0 + dy;
        if (yy < 4 || yy + hh > v.h - 4) continue;
        var hit = placed.some(function (q) { return x0 < q.x + q.w + 4 && x0 + w + 4 > q.x && yy < q.y + q.h + 2 && yy + hh + 2 > q.y; });
        if (!hit) { best = dy; ok = true; }
      }
      placed.push({ x: x0, y: y0 + best, w: w, h: hh });
      dx = Math.round(dx);
      if (best !== (a.dy || 0) || dx !== (a.dx || 0)) { a.dy = best; a.dx = dx; a.stack.style.transform = best || dx ? 'translate(' + dx + 'px,' + best + 'px)' : ''; }
    });
  }
  function place(a) {
    a.cur.style.transform = 'translate3d(' + a.x.toFixed(2) + 'px,' + a.y.toFixed(2) + 'px,0)';
    var w = win.innerWidth, hh = win.innerHeight, e = a.id !== 'main' && (a.y < 30 || a.y > hh - 30 || a.x < 26 || a.x > w - 26);
    if (e !== !!a.atEdge) { a.atEdge = e; a.cur.classList.toggle('edge', e); }
  }
  function updateFlip(a) {
    var v = vp(), w = a.pillW || 120, ro = a.x + 14 + w + 10 > v.w, lo = a.x - 14 - w - 10 < 0, fx = ro && (!lo || a.x > v.w / 2), fy = a.y > v.h - Math.max(104, (a.stackH || 22) + 30);
    if (fx !== a.fxX) { a.fxX = fx; a.cur.classList.toggle('fx-x', fx); }
    if (fy !== a.fxY) { a.fxY = fy; a.cur.classList.toggle('fx-y', fy); }
  }
  function setLabel(a, label, animate) {
    if (!label || label === a.label) return;
    a.label = label; a.nm.textContent = label; measure(a);
    if (animate && !RM()) {
      play(a.nm, [{ opacity: 0, transform: 'translateY(4px)', filter: 'blur(2px)' }, { opacity: 1, transform: 'none', filter: 'none' }], { duration: 340, easing: 'cubic-bezier(.2,.8,.2,1)' });
      play(a.pill, [{ transform: 'scale(1.07)' }, { transform: 'scale(1)' }], { duration: 420, easing: 'cubic-bezier(.2,.9,.3,1.3)' });
    }
    hudRender();
  }
  function restPos(p, i) {
    var v = vp(), ang = (-68 + i * 52) * Math.PI / 180, d = 130 + (i % 2) * 34;
    return { x: clamp(p.x + Math.cos(ang) * d, 28, v.w - 28), y: clamp(p.y + Math.sin(ang) * d, 28, v.h - 90) };
  }
  function ensureAgent(info, spawn) {
    info = info || { id: 'main', type: 'main', label: 'main', parent: null };
    var id = info.id != null && info.id !== '' ? String(info.id) : 'main', a = S.agents.get(id);
    if (info.id !== id) info = Object.assign({}, info, { id: id });
    if (a) return a;
    var tb = S.tomb.get(id); if (tb && Date.now() - tb < 60000) return null;
    mount();
    var parent = null;
    if (info.parent && info.parent !== id) parent = S.agents.get(info.parent) || ensureAgent({ id: info.parent, type: info.parent === 'main' ? 'main' : 'agent', label: info.parent, parent: null }, false);
    var v = vp(), idx = id === 'main' ? 0 : (info.idx > 0 ? (S.colorIdx = Math.max(S.colorIdx, info.idx | 0), info.idx | 0) : (S.colorIdx = Math.max(S.colorIdx, 0) + 1));
    if (id === 'main') S.colorIdx = Math.max(S.colorIdx, 0);
    a = { id: id, type: info.type || id, label: info.label || info.type || id, parent: parent ? parent.id : (info.parent || null), idx: idx,
      col: makeColor(idx), x: v.w * 0.5, y: v.h * 0.3, move: null, dy: 0, trail: [], dead: false, kids: 0, bend: idx % 2 ? 1 : -1 };
    S.agents.set(id, a);
    buildCursor(a);
    if (parent && spawn !== false) { a.x = parent.x; a.y = parent.y; place(a); }
    else {
      if (parent) { var rp = restPos(parent, parent.kids++); a.x = rp.x; a.y = rp.y; }
      else if (id !== 'main') { var k = S.agents.size; a.x = v.w * (0.3 + 0.14 * (k % 4)); a.y = v.h * (0.34 + 0.1 * (k % 3)); }
      if (isFinite(info.x) && isFinite(info.y) && info.x !== null && info.y !== null) { a.x = clamp(+info.x, 6, Math.max(6, v.w - 10)); a.y = clamp(+info.y, 6, Math.max(6, v.h - 10)); }
      place(a);
    }
    updateFlip(a); declutter(); hudRender();
    return a;
  }

  var easeIO = function (t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; };
  var easeO = function (t) { return 1 - Math.pow(1 - t, 3); };
  function ensureLoop() { if (!raf) raf = requestAnimationFrame(tick); }
  function moveTo(a, x, y, o) {
    o = o || {};
    if (a.move) { var old = a.move; a.move = null; old.res(); }
    var sx = a.x, sy = a.y, dx = x - sx, dy = y - sy, dist = Math.hypot(dx, dy);
    if (dist < 1.5) { a.x = x; a.y = y; place(a); return Promise.resolve(); }
    var rm = RM(), f = o.f || 1;
    var dur = o.dur != null ? o.dur : (rm ? 170 : clamp(280 + dist * 0.5, 320, 820) / f);
    var k = (rm || o.straight) ? 0 : Math.min(dist * 0.2, 110) * a.bend * (dist < 60 ? 0.3 : 1);
    var cx = (sx + x) / 2 + (-dy / dist) * k, cy = (sy + y) / 2 + (dx / dist) * k;
    var ease = o.ease === 'out' ? easeO : easeIO;
    return new Promise(function (res) {
      a.move = { sx: sx, sy: sy, cx: cx, cy: cy, x: x, y: y, t0: now(), dur: Math.max(60, dur), ease: ease, res: res };
      ensureLoop();
    });
  }
  var TL = 440;
  function tick(n) {
    raf = 0; var act = false, movedAny = false;
    S.agents.forEach(function (a) {
      var m = a.move; if (!m) return;
      act = true;
      var t = Math.min(1, (n - m.t0) / m.dur), e = m.ease(t), u = 1 - e;
      a.x = u * u * m.sx + 2 * u * e * m.cx + e * e * m.x; a.y = u * u * m.sy + 2 * u * e * m.cy + e * e * m.y;
      place(a); updateFlip(a); movedAny = true;
      if (!RM()) a.trail.push({ x: a.x, y: a.y, t: n });
      if (t >= 1) { a.move = null; m.res(); }
    });
    if (movedAny) declutter();
    if (S.tethers.length) { act = true; updateTethers(Date.now()); }
    var tr = drawTrails(n);
    if (act || tr) raf = requestAnimationFrame(tick);
  }
  var trailDirty = false;
  function drawTrails(n) {
    var any = false, v = vp();
    if (trailDirty) ctx.clearRect(0, 0, v.w, v.h);
    S.agents.forEach(function (a) {
      var tr = a.trail; while (tr.length && n - tr[0].t > TL) tr.shift();
      if (!tr.length) return;
      any = true;
      if (tr.length < 2) return;
      ctx.lineCap = 'butt';
      for (var i = 1; i < tr.length; i++) {
        var q = tr[i], p = tr[i - 1], k = 1 - (n - q.t) / TL; if (k <= 0) continue;
        ctx.strokeStyle = rgba(a.col.rgb, (0.5 * k * k).toFixed(3)); ctx.lineWidth = 0.6 + 3.4 * k * k;
        ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
      }
    });
    trailDirty = any;
    return any;
  }
  function addTether(from, to, dur, col) {
    var p = svgEl('path', { fill: 'none', stroke: col.base, 'stroke-width': '1.6', 'stroke-linecap': 'round', 'stroke-dasharray': '1 5' });
    L.teth.appendChild(p);
    S.tethers.push({ p: p, from: from, to: to, t0: Date.now(), dur: dur });
    ensureLoop();
  }
  function updateTethers(t) {
    S.tethers = S.tethers.filter(function (th) {
      var k = (t - th.t0) / th.dur;
      if (k >= 1 || th.from.dead || th.to.dead) { th.p.remove(); return false; }
      var x1 = th.from.x, y1 = th.from.y, x2 = th.to.x, y2 = th.to.y, mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
      var dx = x2 - x1, dy = y2 - y1, d = Math.hypot(dx, dy) || 1, bend = Math.min(d * 0.18, 40);
      th.p.setAttribute('d', 'M' + x1.toFixed(1) + ' ' + y1.toFixed(1) + ' Q' + (mx - dy / d * bend).toFixed(1) + ' ' + (my + dx / d * bend).toFixed(1) + ' ' + x2.toFixed(1) + ' ' + y2.toFixed(1));
      th.p.setAttribute('stroke-opacity', (0.75 * (1 - k) * Math.min(1, k * 8)).toFixed(3));
      return true;
    });
  }

  function fxAdd(el, fixed) {
    if (fixed) L.fx.appendChild(el); else anchored(L.fx, el);
    while (L.fx.childElementCount > 70) L.fx.firstElementChild.remove();
    return el;
  }
  function ripple(x, y, col, big) {
    if (RM()) return;
    var r = h('div', 'rip'); r.style.left = x + 'px'; r.style.top = y + 'px'; r.style.setProperty('--c', col.base);
    fxAdd(r);
    play(r, [{ transform: 'scale(.25)', opacity: 0.85 }, { transform: 'scale(' + (big ? 1.7 : 1) + ')', opacity: 0 }], { duration: big ? 780 : 520, easing: 'cubic-bezier(.2,.7,.3,1)' }).then(function () { r.remove(); });
  }
  function press(a) {
    if (RM()) return;
    play(a.ptr, [{ transform: 'scale(1)' }, { transform: 'scale(.82)', offset: 0.35 }, { transform: 'scale(1)' }], { duration: 300, easing: 'ease-out' });
  }
  function chipEl(o) {
    var c = h('div', 'chip' + (o.cls ? ' ' + o.cls : ''));
    c.style.setProperty('--c', o.col.base);
    if (!o.noDot) c.appendChild(h('i', 'sw'));
    if (o.arrow) c.appendChild(h('span', 'meta', o.arrow));
    if (o.add != null) c.appendChild(h('span', 'add', '+' + o.add));
    if (o.del != null) c.appendChild(h('span', 'del', '−' + o.del));
    if (o.name) c.appendChild(h('span', '', o.name));
    if (o.meta) c.appendChild(h('span', 'meta', o.meta));
    return c;
  }
  function popChip(o, anchor, life, below) {
    var c = anchored(L.chips, chipEl(o)), v = vp(), w = c.offsetWidth;
    var x = clamp(anchor.x, 8, Math.max(8, v.w - w - 8));
    var y = below || anchor.y - 34 < 8 ? anchor.y + anchor.h + 8 : anchor.y - 34;
    y = clamp(y, 8, v.h - 34);
    c.style.transform = 'translate(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px)';
    var inn = RM() ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, transform: 'translate(' + x + 'px,' + (y + 7) + 'px) scale(.94)' }, { opacity: 1, transform: 'translate(' + x + 'px,' + y + 'px) scale(1)' }];
    play(c, inn, { duration: D(260), easing: 'cubic-bezier(.2,.9,.3,1.15)' }).then(function () {
      return sleep(life);
    }).then(function () {
      return play(c, [{ opacity: 1 }, { opacity: 0 }], { duration: 320, easing: 'ease-in' });
    }).then(function () { c.remove(); });
    c.style.opacity = 0; setTimeout(function () { c.style.opacity = ''; }, 0);
    return c;
  }
  function fadeRm(el, delay, dur) {
    sleep(delay).then(function () { return play(el, [{ opacity: 1 }, { opacity: 0 }], { duration: dur || 400, easing: 'ease-in' }); }).then(function () { el.remove(); });
  }

  // ---------------------------------------------------------- SSE connection
  var es = null;
  function connect() {
    var cfg = win.__KILO_SWARM__ || {};
    var conductor = cfg.conductor || 'http://127.0.0.1:7778';
    if (es) es.close();
    connState.connecting = true; hudRender();
    es = new EventSource(conductor + '/stream');
    es.addEventListener('swarm', function (m) {
      var ev; try { ev = JSON.parse(m.data); } catch (e) { return; }
      handleEvent(ev);
    });
    es.onerror = function () {
      connState.connecting = false;
      if (es && es.readyState === 2) setTimeout(connect, 2000);
    };
  }
  function handleEvent(ev) {
    if (ev.kind === 'hello') {
      if (ev.agent) ensureAgent(ev.agent, false);
      connState.connected = true; connState.connecting = false; connState.replay = ev.replay || false;
      startClock(); hudRender();
      if (ev.agents) {
        ev.agents.forEach(function (a) { if (a.id !== 'main') ensureAgent(a, false); });
      }
      return;
    }
    var a = S.agents.get(ev.agent?.id);
    if (!a && ev.agent) a = ensureAgent(ev.agent, true);
    if (!a) return;

    switch (ev.kind) {
      case 'agent.start':
      case 'agent.update':
        if (ev.agent) { setLabel(a, ev.agent.label); if (ev.agent.parent) a.parent = ev.agent.parent; }
        break;
      case 'agent.stop':
        a.dead = true; a.cur.remove(); S.agents.delete(a.id); S.tomb.set(a.id, Date.now()); hudRender();
        break;
      case 'session.start':
        S.t0 = Date.now(); epoch++;
        S.agents.forEach(function (ag) { if (ag.id !== 'main') { ag.dead = true; ag.cur.remove(); S.agents.delete(ag.id); } });
        hudRender();
        break;
      case 'tool.pre':
        a.cur.classList.add('working');
        showTool(a, String(ev.tool || 'tool'));
        break;
      case 'tool.post':
        a.cur.classList.remove('working');
        break;
      case 'session.end':
        stopClock(); break;
    }
  }

  // Tool calls have no screen position, so each kind of tool gets its own area.
  function showTool(a, tool) {
    var t = tool.toLowerCase(), v = vp();
    var spot = /edit|write|patch/.test(t) ? [0.68, 0.34] : /read|grep|glob|list|search/.test(t) ? [0.24, 0.3] :
      /bash|shell|command/.test(t) ? [0.3, 0.68] : /task|agent/.test(t) ? [0.5, 0.22] : [0.64, 0.66];
    var x = clamp(v.w * spot[0] + (a.idx % 4) * 46 + Math.random() * 40 - 20, 28, v.w - 28);
    var y = clamp(v.h * spot[1] + (a.idx % 3) * 40 + Math.random() * 40 - 20, 28, v.h - 90);
    moveTo(a, x, y).then(function () {
      if (a.dead) return;
      press(a); ripple(a.x, a.y, a.col);
      popChip({ col: a.col, name: tool }, { x: a.x + 14, y: a.y, h: 20 }, 1400);
    });
  }

  function reset() {
    if (es) { es.close(); es = null; }
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    S = freshState();
    connState = { connected: false, connecting: false, replay: false };
    if (host) { host.remove(); host = null; }
    L = {};
  }

  function ingest(ev) {
    handleEvent(ev);
  }

  doc.addEventListener('visibilitychange', function () { if (!doc.hidden && es && es.readyState === 2) connect(); });

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', connect); else connect();

  window.KiloSwarm = { ingest: ingest, reset: reset, connect: connect };
})();