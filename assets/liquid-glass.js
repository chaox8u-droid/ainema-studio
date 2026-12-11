/* 液态玻璃 v2 · ainema.studio · 只改视觉，不改任何文字
   1) 桌面 Chromium（精确指针、未要求减少动效/透明度、非强制颜色）→ 为玻璃面按尺寸生成 SVG 位移图
      （圆角矩形斜面：边缘最强、内部为零，只向内采样），backdrop-filter:url(#lg-n) 做边缘折射；
      小控件再加三通道轻微色散；内部做与 L0 相同半径的磨砂。其他环境什么也不做，CSS 的 blur 即为降级。
   2) 大卡片与漂浮板：静止时也开单通道透镜（静态折射，没有色散）；指针下的那一张换成更强、带色散的透镜并“注入”回弹。
   3) 指针柔光：只在悬停期间、用 requestAnimationFrame 合并更新 --lg-x / --lg-y；离开即停，空闲零开销。
   4) 按压回弹：WAAPI 驱动独立的 scale 属性（阻尼弹簧关键帧），由合成器执行；按下点泛起一圈光纹。
   5) 液态动效（v3）：卡片入场（模糊→清晰、上浮、扫光，错峰）；玻璃里一层随滚动移动的柔和高光（CSS 滚动驱动动画，
      不支持时用被动滚动 + rAF 合并的回退）；空闲时偶尔一道扫光（CSS 合成器动画，离屏即停，循环几次后自停）；
      悬停时折射“注入”并回弹、卡片朝指针轻微倾斜；向下滚动时语言胶囊收缩、导航条变得更密。减少动效时全部关闭。
   位移图斜面曲线的思路参考 kube.io 对 liquid glass 的解析与 bilal 的 Liquid Glass UI（MIT 许可）。 */
(function () {
  'use strict';
  if (/^\/zero(\/|$)/.test(location.pathname)) return;
  var d = document, root = d.documentElement, W = window;
  var mq = function (q) { return W.matchMedia ? matchMedia(q) : { matches: false }; };
  var reduceMotion = mq('(prefers-reduced-motion: reduce)');
  var finePointer = mq('(hover: hover) and (pointer: fine)');
  var reduceTransp = mq('(prefers-reduced-transparency: reduce)');
  var forcedColors = mq('(forced-colors: active)');

  var PA = 'html:has(link[href^="/physical-ai/assets/style.css"])', EDU = 'html:has(link[href^="/education/assets/style.css"])';
  var SEL = [
    'body[data-reading-polish="home"] :is(.article,.topic,.bangkok-feature,.series a,.journal-hero :is(a.primary,a.secondary),.music-platforms .button,.writing .filters button)',
    'body[data-reading-polish="archive"] :is(.entry,.topic-index a,.prev-next a,.article-access-tools button,.tools :is(input,select))',
    'body[data-reading-polish="music"] :is(.catalog-track,.lyric-note,.song-listen,a.button)',
    PA + ' :is(.essay-card,.article-bottom a,.filterbar button,.motion-toggle,.search,.tools button,.tools a,.hero-actions .button,.site-header)',
    EDU + ' :is(.card,.card>.card-content,.note,.related a,.tools button,.nav)',
    'body[data-reading-polish]:is([data-reading-polish="archive"],[data-reading-polish="home"],[data-reading-polish="music"])>header',
    'body .ainema-language'
  ].join(',');
  try { d.querySelector(SEL); } catch (e) { return; } /* 不支持 :is/:has 的旧浏览器：只用 CSS */

  function css(n) { return getComputedStyle(n); }
  function num(cs, name, dflt) { var v = parseFloat(cs.getPropertyValue(name)); return isFinite(v) ? v : dflt; }
  function kindOf(n) { return css(n).getPropertyValue('--lg-kind').trim(); }
  function isHoverKind(k) { return k === 'card' || k === 'plate'; }

  /* ---------- 1. 透镜（L1） ---------- */
  function chromium() {
    var b = navigator.userAgentData && navigator.userAgentData.brands;
    if (b) return b.some(function (x) { return /Chromium|Google Chrome|Microsoft Edge/.test(x.brand); });
    return !!W.chrome && /Chrome\/\d+/.test(navigator.userAgent) && !/Firefox|FxiOS|CriOS/.test(navigator.userAgent);
  }
  function lensAllowed() {
    return tier < 2 && chromium() && finePointer.matches && !reduceMotion.matches && !reduceTransp.matches && !forcedColors.matches &&
      W.CSS && CSS.supports('backdrop-filter', 'url(#lg-test)') && W.ResizeObserver && W.IntersectionObserver;
  }

  var SVGNS = 'http://www.w3.org/2000/svg';
  var defs = null, seq = 0, ro = null, io = null, lensOn = false;
  var squircleOK = W.CSS && CSS.supports('corner-shape', 'squircle');
  var mapCache = new Map(), filterCache = new Map(), MAX_MAPS = 24, MAX_FILTERS = 48;
  var observed = new Set();

  function ensureDefs() {
    if (defs) return defs;
    var svg = d.createElementNS(SVGNS, 'svg');
    svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('focusable', 'false');
    svg.setAttribute('width', '0'); svg.setAttribute('height', '0'); svg.setAttribute('data-lg', '');
    svg.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none';
    defs = d.createElementNS(SVGNS, 'defs'); svg.appendChild(defs); d.body.appendChild(svg);
    return defs;
  }

  /* 位移图：灰 128 为不动；只有边缘带内向内采样（不会读到元素外面）。幅度 = 1 − √((2−t)·t)，t = 距边距离 / 斜面宽。
     每个角用自己的圆角半径；方向取自半径 ≥ 斜面宽的参考形状，避免角落折线；开启 squircle 时角部用 L4 范数（超椭圆）。
     第二张图（alpha）标出“内部”：内部做磨砂，边缘带保持清晰的折射。 */
  function buildMaps(w, h, radii, bevel, sq) {
    var c = d.createElement('canvas'); c.width = w; c.height = h;
    var cx = c.getContext('2d'), disp = cx.createImageData(w, h), dd = disp.data;
    var mc = d.createElement('canvas'); mc.width = w; mc.height = h;
    var mx = mc.getContext('2d'), mask = mx.createImageData(w, h), md = mask.data;
    var hw = w / 2, hh = h / 2, lim = Math.min(hw, hh);
    var rq = radii.map(function (r) { return Math.min(Math.max(r, bevel), lim); }); /* TL, TR, BR, BL */
    for (var y = 0; y < h; y++) {
      var py = y + 0.5 - hh, ay = Math.abs(py), sy = py < 0 ? -1 : 1;
      for (var x = 0; x < w; x++) {
        var px = x + 0.5 - hw, ax = Math.abs(px), sx = px < 0 ? -1 : 1;
        var rr = rq[sy < 0 ? (sx < 0 ? 0 : 1) : (sx < 0 ? 3 : 2)];
        var qx = ax - (hw - rr), qy = ay - (hh - rr), dist, nx, ny;
        if (qx > 0 && qy > 0) {
          var n;
          if (sq) { var x2 = qx * qx, y2 = qy * qy; n = Math.sqrt(Math.sqrt(x2 * x2 + y2 * y2)); var gx = x2 * qx, gy = y2 * qy, gl = Math.sqrt(gx * gx + gy * gy) || 1; nx = gx / gl; ny = gy / gl; }
          else { n = Math.sqrt(qx * qx + qy * qy); nx = qx / (n || 1); ny = qy / (n || 1); }
          dist = rr - n;
        } else if (qx > qy) { dist = hw - ax; nx = 1; ny = 0; }
        else { dist = hh - ay; nx = 0; ny = 1; }
        var t = dist <= 0 ? 0 : Math.min(dist / bevel, 1);
        var mag = t >= 1 ? 0 : 1 - Math.sqrt((2 - t) * t);
        var i = (y * w + x) * 4;
        dd[i] = 128 - Math.round(sx * nx * mag * 127); /* 向内采样：偏移 = −法线 */
        dd[i + 1] = 128 - Math.round(sy * ny * mag * 127);
        dd[i + 2] = 128; dd[i + 3] = 255;
        var a = t <= 0.2 ? 0 : t >= 1 ? 1 : (t - 0.2) / 0.8; a = a * a * (3 - 2 * a);
        md[i] = md[i + 1] = md[i + 2] = 255; md[i + 3] = Math.round(a * 255);
      }
    }
    cx.putImageData(disp, 0, 0); mx.putImageData(mask, 0, 0);
    return [c.toDataURL('image/png'), mc.toDataURL('image/png')];
  }
  /* 位移图按 4px 量化缓存（拉伸到真实尺寸，误差 < 1%），LRU 限量，避免无限增长 */
  function q4(v) { return Math.max(8, Math.round(v / 4) * 4); }
  function mapsFor(w, h, radii, bevel, sq) {
    var key = [q4(w), q4(h), radii.join('.'), bevel, sq ? 1 : 0].join('_');
    var m = mapCache.get(key);
    if (m) { mapCache.delete(key); mapCache.set(key, m); return m; }
    m = buildMaps(q4(w), q4(h), radii, bevel, sq);
    mapCache.set(key, m);
    if (mapCache.size > MAX_MAPS) mapCache.delete(mapCache.keys().next().value);
    return m;
  }

  function el(tag, attrs) { var e = d.createElementNS(SVGNS, tag); for (var k in attrs) e.setAttribute(k, attrs[k]); return e; }

  function filterFor(p) {
    var key = [p.w, p.h, p.radii.join('.'), p.bevel, p.depth, p.frost, p.sq ? 1 : 0, p.chroma ? 1 : 0].join('_');
    var hit = filterCache.get(key);
    if (hit) { filterCache.delete(key); filterCache.set(key, hit); return hit.id; }
    var maps = mapsFor(p.w, p.h, p.radii, p.bevel, p.sq), id = 'lg-' + (++seq), w = p.w, h = p.h;
    var f = el('filter', { id: id, x: 0, y: 0, width: w, height: h, filterUnits: 'userSpaceOnUse', primitiveUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB' });
    f.appendChild(el('feImage', { href: maps[0], x: 0, y: 0, width: w, height: h, preserveAspectRatio: 'none', result: 'map' }));
    f.appendChild(el('feImage', { href: maps[1], x: 0, y: 0, width: w, height: h, preserveAspectRatio: 'none', result: 'core' }));
    if (p.chroma) {
      /* 三次位移、略不同的强度 → 只在边缘带出现极轻的 RGB 分离；用 screen 合成三个单通道（背景不透明时与相加等价） */
      var ch = [['r', 1.05, '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0'], ['g', 1, '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0'], ['b', 0.95, '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0']];
      ch.forEach(function (c) {
        f.appendChild(el('feDisplacementMap', { in: 'SourceGraphic', in2: 'map', scale: (p.depth * c[1]).toFixed(2), xChannelSelector: 'R', yChannelSelector: 'G', result: 'd' + c[0] }));
        f.appendChild(el('feColorMatrix', { in: 'd' + c[0], type: 'matrix', values: c[2], result: c[0] }));
      });
      f.appendChild(el('feBlend', { in: 'r', in2: 'g', mode: 'screen', result: 'rg' }));
      f.appendChild(el('feBlend', { in: 'rg', in2: 'b', mode: 'screen', result: 'lens' }));
    } else {
      /* 导航条、宽输入框：单次位移（省三分之二的运算），不做色散 */
      f.appendChild(el('feDisplacementMap', { in: 'SourceGraphic', in2: 'map', scale: p.depth, xChannelSelector: 'R', yChannelSelector: 'G', result: 'lens' }));
    }
    /* 内部磨砂（与 L0 同半径；edgeMode=duplicate 避免边缘被透明像素拉暗），边缘带保持清晰的折射 */
    f.appendChild(el('feGaussianBlur', { in: 'lens', stdDeviation: p.frost, edgeMode: 'duplicate', result: 'frost' }));
    f.appendChild(el('feComposite', { in: 'frost', in2: 'core', operator: 'in', result: 'inner' }));
    f.appendChild(el('feComposite', { in: 'inner', in2: 'lens', operator: 'over' }));
    ensureDefs().appendChild(f);
    filterCache.set(key, { id: id, node: f });
    if (filterCache.size > MAX_FILTERS) evictFilters();
    return id;
  }
  function evictFilters() {
    var inUse = new Set();
    d.querySelectorAll('[style*="--lg-lens"]').forEach(function (n) { var m = /#(lg-\d+)/.exec(n.style.getPropertyValue('--lg-lens')); if (m) inUse.add(m[1]); });
    filterCache.forEach(function (v, k) {
      /* 一次降到 3/4，成批淘汰，避免每次预热都触发一次淘汰 */
      if (filterCache.size > MAX_FILTERS * 0.75 && !inUse.has(v.id)) { v.node.remove(); filterCache.delete(k); }
    });
  }

  function radiiOf(cs, w, h) {
    return ['borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomRightRadius', 'borderBottomLeftRadius'].map(function (p) {
      var v = cs[p] || '0', r = parseFloat(v) || 0;
      if (/%/.test(v)) r = r / 100 * Math.min(w, h);
      return Math.round(Math.min(r, w / 2, h / 2));
    });
  }

  /* 读取参数；返回 null 表示这个面不该开透镜 */
  function lensParams(node, box, hot) {
    var w = Math.round(box ? box.inlineSize : node.offsetWidth), h = Math.round(box ? box.blockSize : node.offsetHeight);
    if (w < 8 || h < 8 || w * h > 2600000) return null;
    var cs = css(node), kind = cs.getPropertyValue('--lg-kind').trim();
    if (!cs.getPropertyValue('--lg-frost') || !tierAllows(kind, hot)) return null;
    if (cs.backdropFilter === 'none' && !node.style.getPropertyValue('--lg-lens')) return null; /* 卡片里的按钮等：不叠玻璃 */
    var depth = num(cs, '--lg-depth', 24);
    if (depth <= 0) return null;
    var radii = radiiOf(cs, w, h);
    var bevel = Math.round(Math.min(num(cs, '--lg-bevel', 16), h / 2, w / 2));
    var sq = squircleOK && (cs.getPropertyValue('corner-shape') || '').indexOf('squircle') > -1 && Math.max.apply(null, radii) < h / 2;
    var chroma = (hot && isHoverKind(kind)) || ((kind === 'btn' || kind === 'pill') && w * h <= 14000);
    if (hot && isHoverKind(kind)) depth = Math.round(depth * 1.2); /* 悬停：折射更强 */
    return { w: w, h: h, radii: radii, bevel: bevel, depth: depth, frost: num(cs, '--lg-frost', 8), sq: sq, chroma: chroma };
  }
  function applyLens(node, box, hot) {
    var p = lensParams(node, box, hot);
    if (!p) { node.style.removeProperty('--lg-lens'); node.removeAttribute('data-lg-static'); return; }
    /* 卡片与玻璃板的静态透镜：滚动期间暂时退回同半径磨砂（CSS 用 html[data-lg-scrolling] 覆盖），停下 160ms 后恢复 */
    if (isHoverKind(kindOf(node)) && !hot) node.setAttribute('data-lg-static', ''); else node.removeAttribute('data-lg-static');
    node.style.setProperty('--lg-lens', 'url(#' + filterFor(p) + ')');
  }

  /* 自适应降级：第一次滚动时采样约 36 帧；中位帧间隔 > 20ms 说明透镜太贵（例如无 GPU 的软件渲染），
     先关掉导航条和宽输入框的透镜，仍然慢就整体退回 L0 磨砂。结论存进 sessionStorage，同一会话的其他页面直接沿用。
     采样只在滚动后的那一小段时间里运行，空闲时没有任何逐帧工作。 */
  var tier = 0, probes = 0, probing = false;
  try { tier = +(sessionStorage.getItem('lg-tier') || 0) || 0; } catch (e) {}
  if (tier >= 2) root.setAttribute('data-lg-lite', '');
  /* 第 1 档降级：关掉导航条、输入框和卡片的静态透镜（悬停的那一张仍保留）；第 2 档：全部退回磨砂 */
  function tierAllows(kind, hot) { return tier < 2 && !(tier >= 1 && (kind === 'bar' || kind === 'field' || (isHoverKind(kind) && !hot))); }
  var scrollingT = 0;
  function onScrollFlag() {
    if (!scrollingT) root.setAttribute('data-lg-scrolling', '');
    clearTimeout(scrollingT);
    scrollingT = setTimeout(function () { scrollingT = 0; root.removeAttribute('data-lg-scrolling'); }, 160);
  }
  function onScrollProbe() {
    if (probing || !lensOn || probes >= 2 || tier >= 2) return;
    probing = true; probes++;
    var last = 0, dts = [];
    function tick(t) {
      if (last) dts.push(t - last);
      last = t;
      if (dts.length < 36) { requestAnimationFrame(tick); return; }
      probing = false;
      dts.sort(function (a, b) { return a - b; });
      if (dts[18] > 20) {
        tier++;
        try { sessionStorage.setItem('lg-tier', String(tier)); } catch (e) {}
        if (tier >= 2) { stopLens(); root.setAttribute('data-lg-lite', ''); }
        else observed.forEach(function (n) { if (n.isConnected && n !== lensCur) applyLens(n); });
      }
    }
    requestAnimationFrame(tick);
  }

  /* 尺寸变化：防抖 150ms 后再重算 */
  var roPending = new Map(), roTimer = 0;
  function onResize(entries) {
    entries.forEach(function (en) {
      var b = en.borderBoxSize && (en.borderBoxSize[0] || en.borderBoxSize);
      roPending.set(en.target, b && b.inlineSize ? { inlineSize: b.inlineSize, blockSize: b.blockSize } : null);
    });
    clearTimeout(roTimer);
    roTimer = setTimeout(function () {
      roPending.forEach(function (b, n) { if (n.isConnected && n.style.getPropertyValue('--lg-lens')) applyLens(n, b, n === lensCur); });
      roPending.clear();
    }, 150);
  }
  /* 卡片：进入视口附近时，在浏览器空闲时预先生成位移图，悬停时直接命中缓存 */
  var idle = W.requestIdleCallback || function (f) { return setTimeout(f, 200); };
  function prewarm(n) {
    idle(function () { if (!lensOn || !n.isConnected) return; var p = lensParams(lensTargetOf(n) || n, null, true); if (p) filterFor(p); });
  }
  function startLens() {
    lensOn = true; root.setAttribute('data-glass', 'lens');
    W.addEventListener('scroll', onScrollProbe, { passive: true });
    W.addEventListener('scroll', onScrollFlag, { passive: true });
    ro = new ResizeObserver(onResize);
    io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        var n = en.target;
        if (!en.isIntersecting) return;
        io.unobserve(n);
        if (num(css(n), '--lg-depth', 24) <= 0) return; /* 教育卡片本身不是玻璃（玻璃板单独观察） */
        applyLens(n); ro.observe(n, { box: 'border-box' });
        if (isHoverKind(kindOf(n))) prewarm(n); /* 预先生成悬停用的强透镜 */
      });
    }, { rootMargin: '400px 0px' });
    scan();
  }
  function stopLens() {
    setHoverLens(null); lensOn = false; root.removeAttribute('data-glass');
    W.removeEventListener('scroll', onScrollProbe); W.removeEventListener('scroll', onScrollFlag);
    clearTimeout(scrollingT); scrollingT = 0; root.removeAttribute('data-lg-scrolling');
    if (ro) ro.disconnect(); if (io) io.disconnect(); ro = io = null;
    observed.forEach(function (n) { n.style.removeProperty('--lg-lens'); n.removeAttribute('data-lg-static'); });
    observed.clear();
  }
  function prune() {
    if (cur && !cur.isConnected) setCur(null);
    if (lensCur && !lensCur.isConnected) lensCur = null;
    observed.forEach(function (n) { if (!n.isConnected) { observed.delete(n); if (ro) ro.unobserve(n); if (io) io.unobserve(n); } });
  }
  function scan() {
    prune(); livePrune();
    if (!lensOn) return;
    d.querySelectorAll(SEL).forEach(function (n) { if (!observed.has(n)) { observed.add(n); io.observe(n); } });
  }

  /* 悬停透镜：同一时刻最多一张卡片；按钮在卡片里时，透镜仍留在卡片上 */
  function lensTargetOf(n) {
    while (n) {
      var cs = css(n), k = cs.getPropertyValue('--lg-kind').trim();
      if (num(cs, '--lg-depth', 24) <= 0) { var plate = n.querySelector(':scope > .card-content'); if (plate) return plate; }
      if (isHoverKind(k)) return n;
      n = n.parentElement && n.parentElement.closest(SEL);
    }
    return null;
  }
  var lensCur = null;
  function setHoverLens(n) {
    var t = lensOn && n ? lensTargetOf(n) : null;
    if (t === lensCur) return;
    var prev = lensCur; lensCur = t;
    if (prev && prev.isConnected) applyLens(prev); /* 离开：回到静态透镜（ResizeObserver 一直在观察它） */
    if (t) { applyLens(t, null, true); if (ro) ro.observe(t, { box: 'border-box' }); pourIn(t); }
  }

  /* 折射“注入”：悬停时位移强度从静态值弹到悬停值并略微过冲、回落（约 650ms，只在这一小段时间里逐帧更新） */
  var pourRaf = 0;
  function pourIn(t) {
    if (!motionOn) return;
    var m = /#(lg-\d+)/.exec(t.style.getPropertyValue('--lg-lens')), f = m && d.getElementById(m[1]);
    if (!f) return;
    var nodes = [].slice.call(f.querySelectorAll('feDisplacementMap')), base = nodes.map(function (n) { return n.__lgS || (n.__lgS = +n.getAttribute('scale')); });
    var t0 = 0; cancelAnimationFrame(pourRaf);
    function step(now) {
      if (!t0) t0 = now;
      var x = Math.min((now - t0) / 650, 1);
      /* 欠阻尼弹簧：1 − e^(−6x)·cos(9x) */
      var k = x >= 1 ? 1 : 1 - Math.exp(-6 * x) * Math.cos(9 * x);
      nodes.forEach(function (n, i) { n.setAttribute('scale', (base[i] * (0.83 + 0.17 * k)).toFixed(2)); }); /* 从静态强度（1/1.2）弹到悬停强度 */
      if (x < 1 && lensCur === t) pourRaf = requestAnimationFrame(step);
      else nodes.forEach(function (n, i) { n.setAttribute('scale', base[i]); });
    }
    pourRaf = requestAnimationFrame(step);
  }

  /* ---------- 2. 指针柔光 ---------- */
  var cur = null, px = 0, py = 0, raf = 0;
  function paint() {
    raf = 0; if (!cur) return;
    var r = cur.getBoundingClientRect();
    cur.style.setProperty('--lg-x', (px - r.left).toFixed(1) + 'px');
    cur.style.setProperty('--lg-y', (py - r.top).toFixed(1) + 'px');
    if (tiltT) { /* 卡片朝指针轻微倾斜（最多约 1.8°）；指针在卡片里的按钮上时，倾斜仍作用在卡片上 */
      var tr = tiltT === cur ? r : tiltT.getBoundingClientRect();
      var nx = (px - tr.left) / tr.width - 0.5, ny = (py - tr.top) / tr.height - 0.5;
      tiltT.style.setProperty('--lg-ry', (nx * 3.6).toFixed(2) + 'deg');
      tiltT.style.setProperty('--lg-rx', (-ny * 3.6).toFixed(2) + 'deg');
    }
  }
  var tiltT = null;
  function setTilt(t) {
    if (t === tiltT) return;
    if (tiltT) { tiltT.style.removeProperty('--lg-rx'); tiltT.style.removeProperty('--lg-ry'); }
    tiltT = t;
  }
  function onMove(e) { if (!cur) return; px = e.clientX; py = e.clientY; if (!raf) raf = requestAnimationFrame(paint); }
  function setCur(t, e) {
    if (t === cur) return;
    cur = t; setHoverLens(t);
    var tt = cur ? (lensTargetOf(cur) || cur) : null;
    setTilt(tt && motionOn && kindOf(tt) === 'card' && r3d(tt) ? tt : null);
    if (cur) { d.addEventListener('pointermove', onMove, { passive: true }); if (e) onMove(e); }
    else d.removeEventListener('pointermove', onMove);
  }
  function onOver(e) {
    if (e.pointerType && e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
    setCur(e.target.closest ? e.target.closest(SEL) : null, e); idleInteract();
  }
  function onOut(e) { if (!e.relatedTarget) setCur(null); } /* 指针离开窗口 */

  /* ---------- 3. 按压回弹（阻尼弹簧，水平/垂直略错相 → 轻微果冻感） ---------- */
  function springFrames(fromX, fromY, k, zeta, ms) {
    var frames = [], N = 40, wd = k * Math.sqrt(1 - zeta * zeta);
    for (var i = 0; i <= N; i++) {
      var t = (i / N) * ms / 1000, env = Math.exp(-zeta * k * t);
      var sx = 1 + (fromX - 1) * env * Math.cos(wd * t), sy = 1 + (fromY - 1) * env * Math.cos(wd * t + 0.55);
      frames.push({ scale: sx.toFixed(4) + ' ' + sy.toFixed(4), offset: i / N });
    }
    frames[N].scale = '1 1';
    return frames;
  }
  var pressed = null, touchTimer = 0, pendingT = null;
  function setPress(t, a) { if (t.__lgPress) t.__lgPress.cancel(); t.__lgPress = a; kick(a); } /* 每个元素各自的按压动画，互不打断 */
  /* 立即开始（不等下一次合成提交），按下的反馈不延迟 */
  function kick(a) { try { if (d.timeline && a.startTime == null) a.startTime = d.timeline.currentTime; } catch (e) {} }
  function currentScale(t) {
    var v = (css(t).scale || '').split(/\s+/).map(parseFloat);
    if (!isFinite(v[0])) return [1, 1];
    return [v[0], isFinite(v[1]) ? v[1] : v[0]];
  }
  function startPress(t) {
    pressed = t;
    var card = isHoverKind(kindOf(t)) || kindOf(t) === '';
    t.__lgTo = card ? [0.976, 0.962] : [1.08, 0.88]; /* 果冻：横向略胀、纵向压扁 */
    var from0 = currentScale(t);
    setPress(t, t.animate([{ scale: from0[0] + ' ' + from0[1] }, { scale: t.__lgTo[0] + ' ' + t.__lgTo[1] }], { duration: card ? 180 : 130, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'forwards' }));
    if (downAt && !t.hasAttribute('data-lg-light')) ripple(t, downAt[0], downAt[1]); /* 浅色文字的面不做光纹，保证对比度 */
  }
  /* 按下点泛起一圈光纹：一个合成器动画的圆环，结束即移除 */
  function ripple(t, x, y) {
    var s = t.__lgShine; if (!s || !s.isConnected) return;
    var r = t.getBoundingClientRect(), size = Math.max(r.width, r.height) * 2.2;
    var g = d.createElement('lg-ripple');
    g.style.cssText = 'left:' + (x - r.left - size / 2).toFixed(1) + 'px;top:' + (y - r.top - size / 2).toFixed(1) + 'px;width:' + size.toFixed(0) + 'px;height:' + size.toFixed(0) + 'px';
    s.appendChild(g);
    var a = g.animate([{ transform: 'scale(.04)', opacity: 0.9 }, { transform: 'scale(1)', opacity: 0 }], { duration: 760, easing: 'cubic-bezier(.15,.7,.3,1)' });
    kick(a);
    a.onfinish = a.oncancel = function () { g.remove(); };
  }
  var downAt = null;
  function onDown(e) {
    if (e.button !== 0 || reduceMotion.matches) return;
    downAt = [e.clientX, e.clientY];
    var t = e.target.closest && e.target.closest(SEL);
    if (t && t.matches('.card-content')) t = t.parentElement;
    if (!t || t.matches('input,select,body>header,.site-header,.nav,.ainema-language')) return;
    idleInteract();
    d.addEventListener('pointerup', onUp, { once: true }); d.addEventListener('pointercancel', onCancel, { once: true });
    if (e.pointerType === 'touch') { clearTimeout(touchTimer); pendingT = t; touchTimer = setTimeout(function () { pendingT = null; startPress(t); }, 90); } /* 触屏：等一下，避免滚动时误触 */
    else startPress(t);
  }
  function onCancel() {
    clearTimeout(touchTimer); pendingT = null; d.removeEventListener('pointerup', onUp);
    var t = pressed; pressed = null; if (!t || !t.__lgPress) return;
    var from = currentScale(t);
    setPress(t, t.animate([{ scale: from[0] + ' ' + from[1] }, { scale: '1 1' }], { duration: 160, easing: 'ease-out' }));
  }
  function onUp() {
    clearTimeout(touchTimer); d.removeEventListener('pointercancel', onCancel);
    var quick = false;
    if (pendingT && !pressed) { startPress(pendingT); quick = true; } /* 很快的轻点：也给一次完整的压扁 + 回弹 */
    pendingT = null;
    var t = pressed; pressed = null; if (!t) return;
    var card = isHoverKind(kindOf(t)) || kindOf(t) === '', from = quick ? t.__lgTo : currentScale(t);
    setPress(t, t.animate(springFrames(from[0], from[1], card ? 20 : 24, card ? 0.3 : 0.2, card ? 760 : 900), { duration: card ? 760 : 900, easing: 'linear' }));
  }


  /* ---------- 4. 液态动效（v3） ---------- */
  var SDA = !!(W.CSS && CSS.supports('animation-timeline', 'view()'));
  var vio = null, eio = null, liveOn = false, onSet = new Set(), liveObs = new Set(), liveSeen = new WeakSet(), netT = 0, endT = 0;
  function r3d(n) { return num(css(n), '--lg-depth', 24) > 0; }
  function shineOK(n) {
    if (/^(INPUT|SELECT|TEXTAREA|IMG)$/.test(n.tagName)) return false;
    var cs = css(n), k = cs.getPropertyValue('--lg-kind').trim();
    if (!k || k === 'field' || cs.position === 'static') return false;
    if (num(cs, '--lg-depth', 24) <= 0) return false; /* 教育卡片本身不是玻璃，高光放在玻璃板上 */
    if (k === 'pill') return false; /* 语言胶囊要求 ≥ 6:1，不叠高光层 */
    return true;
  }
  function lightText(cs) { var m = (cs.color.match(/[\d.]+/g) || []).map(Number); return m.length >= 3 && (0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]) / 255 > 0.6; }
  function addShine(n, light) {
    if (n.__lgShine && n.__lgShine.isConnected) return;
    var sh = d.createElement('lg-shine');
    sh.setAttribute('aria-hidden', 'true');
    sh.appendChild(d.createElement('lg-scroll')); sh.appendChild(d.createElement('lg-sweep'));
    n.appendChild(sh); n.__lgShine = sh; n.setAttribute('data-lg-shine', '');
    if (light) n.setAttribute('data-lg-light', ''); /* 浅色文字：高光压到很淡 */
  }
  function sweepOnce(n, delay) {
    var sw = n.__lgShine && n.__lgShine.lastChild; if (!sw) return;
    var a = sw.animate([
      { transform: 'translateX(-140%) skewX(-18deg)', opacity: 0 },
      { opacity: 1, offset: 0.2 },
      { transform: 'translateX(140%) skewX(-18deg)', opacity: 0 }
    ], { duration: 1250, delay: delay || 0, easing: 'cubic-bezier(.45,0,.2,1)' });
    kick(a);
  }
  /* 入场：轻微模糊 → 清晰、上浮并轻微过冲、随后一道扫光；同一批按位置错峰 70ms。
     先把整批的隐藏状态全部去掉，再逐个做动画（出错也不会有卡片留在隐藏状态）；入场期间静态透镜让位给磨砂。 */
  function reveal(list) {
    list.forEach(function (it) { it[0].removeAttribute('data-lg-in'); if (eio) eio.unobserve(it[0]); });
    list.sort(function (a, b) { return a[1].top - b[1].top || a[1].left - b[1].left; });
    list.forEach(function (it, i) {
      try {
        var n = it[0], delay = Math.min(i, 7) * 70;
        n.setAttribute('data-lg-entering', '');
        var opt = { duration: 820, delay: delay, easing: 'cubic-bezier(.2,.75,.25,1)', fill: 'backwards' };
        var a = n.animate([{ opacity: 0, filter: 'blur(6px)' }, { opacity: 1, filter: 'blur(0px)', offset: 0.7 }, { opacity: 1, filter: 'blur(0px)' }], opt);
        /* 位移用 composite:add 叠加在悬停抬起之上，不会抢掉 hover 的 translate */
        var b = n.animate([{ translate: '0 28px' }, { translate: '0 -3px', offset: 0.7 }, { translate: '0 0' }], { duration: 820, delay: delay, easing: opt.easing, fill: 'backwards', composite: 'add' });
        kick(a); kick(b);
        a.onfinish = a.oncancel = function () { n.removeAttribute('data-lg-entering'); };
        sweepOnce(n.__lgShine ? n : (n.querySelector(':scope > .card-content') || n), delay + 300);
      } catch (e) { it[0].removeAttribute('data-lg-entering'); }
    });
  }
  /* 兜底：滚动停下、页面从缓存恢复、加载 1.5 秒后，凡是已在屏幕内却仍在等待的卡片立即入场 */
  function revealIfOnScreen() {
    var vh = W.innerHeight, l = [];
    d.querySelectorAll('[data-lg-in]').forEach(function (n) { var r = n.getBoundingClientRect(); if (r.bottom > 0 && r.top < vh) l.push([n, r]); });
    if (l.length) reveal(l);
  }
  function onFocusIn(e) { var n = e.target.closest && e.target.closest('[data-lg-in]'); if (n) { n.removeAttribute('data-lg-in'); if (eio) eio.unobserve(n); } }
  function liveScan() {
    if (!liveOn) return;
    /* 先读（样式、尺寸），再统一写，避免逐个元素强制重排 */
    var vh = W.innerHeight, plan = [];
    d.querySelectorAll(SEL).forEach(function (n) {
      var lost = n.__lgShine && !n.__lgShine.isConnected; /* 站点脚本替换了内容：补回高光层 */
      if (liveSeen.has(n) && !lost) return;
      var cs = css(n), first = !liveSeen.has(n);
      plan.push({ n: n, first: first, shine: shineOK(n), light: lightText(cs), card: first && cs.getPropertyValue('--lg-kind').trim() === 'card', r: first ? n.getBoundingClientRect() : null });
    });
    var fresh = [];
    plan.forEach(function (it) {
      var n = it.n;
      if (it.shine) addShine(n, it.light);
      if (!it.first) return;
      liveSeen.add(n); vio.observe(n); liveObs.add(n);
      if (it.card) {
        if (it.r.top < vh && it.r.bottom > 0) { if (n.__lgShine) fresh.push(n); }
        else if (it.r.width || it.r.height) { n.setAttribute('data-lg-in', 'wait'); eio.observe(n); }
      }
    });
    /* 首屏的卡片不藏起来（避免闪一下），只给它们一道错峰扫光，让页面一打开就是“活”的 */
    fresh.forEach(function (n, i) { sweepOnce(n, 250 + Math.min(i, 7) * 140); });
  }
  function livePrune() {
    liveObs.forEach(function (n) { if (!n.isConnected) { liveObs.delete(n); onSet.delete(n); if (vio) vio.unobserve(n); if (eio) eio.unobserve(n); } });
  }
  function startLive() {
    if (liveOn || !W.IntersectionObserver) return;
    liveOn = true; root.setAttribute('data-lg-motion', '');
    vio = new IntersectionObserver(function (es) {
      es.forEach(function (en) {
        var n = en.target;
        if (en.isIntersecting) { n.setAttribute('data-lg-on', ''); onSet.add(n); }
        else { n.removeAttribute('data-lg-on'); onSet.delete(n); }
      });
      if (!SDA) scrollSheen();
    }, { rootMargin: '80px 0px' });
    eio = new IntersectionObserver(function (es) {
      var list = [];
      es.forEach(function (en) { if (en.isIntersecting && en.target.hasAttribute('data-lg-in')) list.push([en.target, en.boundingClientRect]); });
      if (list.length) reveal(list);
    });
    W.addEventListener('scroll', onScrollLive, { passive: true });
    W.addEventListener('pageshow', revealIfOnScreen);
    d.addEventListener('focusin', onFocusIn, true);
    netT = setTimeout(revealIfOnScreen, 1500);
    onScrollLive();
    liveScan();
    idleStart();
  }
  function stopLive() {
    if (!liveOn) return;
    liveOn = false; root.removeAttribute('data-lg-motion'); root.removeAttribute('data-lg-scroll');
    W.removeEventListener('scroll', onScrollLive); W.removeEventListener('pageshow', revealIfOnScreen);
    d.removeEventListener('focusin', onFocusIn, true); clearTimeout(netT); clearTimeout(endT);
    if (vio) vio.disconnect(); if (eio) eio.disconnect(); vio = eio = null; liveObs.clear();
    idleStop();
    d.querySelectorAll('[data-lg-in]').forEach(function (n) { n.removeAttribute('data-lg-in'); });
    d.querySelectorAll('[data-lg-on]').forEach(function (n) { n.removeAttribute('data-lg-on'); });
    onSet.clear(); liveSeen = new WeakSet();
  }
  /* 滚动：只在方向改变或越过顶部阈值时写一次属性（导航收缩）；不支持滚动驱动动画时，用 rAF 合并更新可见元素的高光位置 */
  var lastY = 0, dir = '', sRaf = 0;
  function onScrollLive() {
    var y = W.scrollY || 0, nd = dir;
    if (y < 64) { nd = 'top'; lastY = y; }
    else if (y > lastY + 8) { nd = 'down'; lastY = y; }
    else if (y < lastY - 8) { nd = 'up'; lastY = y; }
    if (nd !== dir) { dir = nd; root.setAttribute('data-lg-scroll', nd); }
    if (!SDA && !sRaf) sRaf = requestAnimationFrame(scrollSheen);
    idleInteract();
    clearTimeout(endT); endT = setTimeout(revealIfOnScreen, 200); /* 滚动停下后的兜底检查（一次） */
  }
  function scrollSheen() {
    sRaf = 0; if (!liveOn || tier >= 2) return;
    var vh = W.innerHeight, rs = [];
    onSet.forEach(function (n) { if (n.__lgShine) rs.push([n, n.getBoundingClientRect()]); });
    rs.forEach(function (it) {
      var r = it[1], p = Math.max(0, Math.min(1, (vh - r.top) / (vh + r.height)));
      it[0].__lgShine.firstChild.style.transform = 'translate(' + (-30 + 60 * p).toFixed(1) + '%,' + (-40 + 80 * p).toFixed(1) + '%) rotate(' + (-8 + 16 * p).toFixed(1) + 'deg)';
    });
  }

  /* 偶尔一次的随机流光（v3.1）：不再循环扫光。加载后至少约 15 秒才出现第一次，之后每 25–60 秒随机一次；
     每次只挑视口里一个随机的玻璃面（按钮/卡片/导航），柔和地扫过一次（1–1.4 秒，缓入缓出，透明度低，角度随机 ±6°）。
     用户正在悬停、按压或滚动时不扫；标签页隐藏时暂停计时；减少动效/减少透明度/强制配色/打印/第 2 档降级时不启用。
     只有一个 setTimeout，空闲时没有任何逐帧工作。调试：地址栏加 ?lgsheen=fast → 间隔 2–4 秒（仅供录屏）。 */
  var IDLE_FIRST = 15000, IDLE_MIN = 25000, IDLE_SPAN = 35000, IDLE_RETRY = 3000, IDLE_FAST = false;
  try { IDLE_FAST = new URLSearchParams(location.search).get('lgsheen') === 'fast'; } catch (e) {}
  if (IDLE_FAST) { IDLE_FIRST = 2000; IDLE_MIN = 2000; IDLE_SPAN = 2000; }
  var idleT = 0, idlePaused = false, idleLeft = 0, idleAt = 0, idleAnim = null, idleEl = null, lastInteract = -1e9;
  function idleAllowed() { return liveOn && tier < 2 && !reduceTransp.matches && !forcedColors.matches; }
  function idleClear(ms) { idleT = setTimeout(idleFire, ms); idleAt = performance.now(); idleLeft = ms; }
  function idleStart() {
    if (idleT || !idleAllowed()) return;
    d.addEventListener('visibilitychange', idleVis);
    idleClear(IDLE_FIRST + Math.random() * (IDLE_FAST ? 1000 : 10000));
  }
  function idleStop() {
    clearTimeout(idleT); idleT = 0; idlePaused = false; d.removeEventListener('visibilitychange', idleVis);
    if (idleAnim) { try { idleAnim.cancel(); } catch (e) {} idleAnim = null; }
  }
  function idleVis() {
    if (d.hidden) { if (idleT) { idleLeft = Math.max(0, idleLeft - (performance.now() - idleAt)); clearTimeout(idleT); idleT = 0; idlePaused = true; } }
    else if (idlePaused) { idlePaused = false; if (idleAllowed()) idleClear(idleLeft); }
  }
  function idleBusy(n) {
    if (scrollingT || pressed || pendingT) return true;
    if (performance.now() - lastInteract < 1200) return true;
    if (cur && (cur === n || cur.contains(n) || n.contains(cur))) return true;
    if (n.matches(':hover')) return true;
    return false;
  }
  function idlePick() {
    var vw = W.innerWidth, vh = W.innerHeight, pool = [];
    onSet.forEach(function (n) {
      if (!n.__lgShine || !n.__lgShine.isConnected || !n.hasAttribute('data-lg-on') || n.hasAttribute('data-lg-in') || n.hasAttribute('data-lg-entering')) return;
      var r = n.getBoundingClientRect();
      if (r.top < 0 || r.bottom > vh || r.left < 0 || r.right > vw || r.width < 24 || r.height < 16) return;
      if (idleBusy(n)) return;
      pool.push(n);
    });
    return pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
  }
  function idleSweep(n) {
    var sw = n.__lgShine.querySelector('lg-sweep'), ms = 1000 + Math.random() * 400, sk = (-18 + (Math.random() * 12 - 6)).toFixed(1) + 'deg';
    var a = sw.animate([
      { transform: 'translateX(-140%) skewX(' + sk + ')', opacity: 0 },
      { opacity: 0.55, offset: 0.35 },
      { opacity: 0.55, offset: 0.65 },
      { transform: 'translateX(360%) skewX(' + sk + ')', opacity: 0 }
    ], { duration: ms, easing: 'cubic-bezier(.4,0,.2,1)' });
    kick(a); idleAnim = a; idleEl = n;
    a.onfinish = a.oncancel = function () { if (idleAnim === a) { idleAnim = null; idleEl = null; } };
  }
  function idleFire() {
    idleT = 0;
    if (!idleAllowed()) return;
    var n = d.hidden ? null : idlePick();
    if (n) { idleSweep(n); idleClear(IDLE_MIN + Math.random() * IDLE_SPAN); }
    else idleClear(IDLE_RETRY + Math.random() * IDLE_RETRY); /* 没有合适的目标或用户正在操作：稍后再试 */
  }
  function idleInteract() { lastInteract = performance.now(); if (idleAnim && idleEl && (cur === idleEl || pressed === idleEl || scrollingT)) { try { idleAnim.cancel(); } catch (e) {} } }

  /* ---------- 启动 ---------- */
  var motionOn = false;
  function syncMotion() {
    var want = !reduceMotion.matches && !root.hasAttribute('data-motion-paused'); /* 也尊重站点自己的“暂停动态”开关 */
    if (want && !motionOn) {
      d.addEventListener('pointerover', onOver, { passive: true }); d.addEventListener('pointerout', onOut, { passive: true });
      d.addEventListener('pointerdown', onDown, { passive: true }); motionOn = true;
      startLive();
    }
    if (!want && motionOn) {
      setCur(null); d.removeEventListener('pointerover', onOver); d.removeEventListener('pointerout', onOut);
      d.removeEventListener('pointerdown', onDown); motionOn = false;
      stopLive();
    }
  }
  function syncLens() { var want = lensAllowed(); if (want && !lensOn) startLens(); else if (!want && lensOn) stopLens(); }
  function init() {
    syncMotion(); syncLens();
    new MutationObserver(function () { syncMotion(); }).observe(root, { attributes: true, attributeFilter: ['data-motion-paused'] });
    [reduceMotion, finePointer, reduceTransp, forcedColors].forEach(function (m) {
      if (m.addEventListener) m.addEventListener('change', function () { syncMotion(); syncLens(); });
    });
    /* 文字档案列表由脚本生成：新卡片出现时补上观察（忽略本脚本自己插入的 svg；防抖 200ms） */
    var timer = 0;
    new MutationObserver(function (recs) {
      var relevant = recs.some(function (r) {
        if (defs && (r.target === defs || defs.contains(r.target))) return false; /* 本脚本自己的滤镜增删 */
        if (/^LG-/.test(r.target.tagName)) return false;
        for (var i = 0; i < r.addedNodes.length; i++) { var n = r.addedNodes[i]; if (n.nodeType === 1 && !(n.hasAttribute && n.hasAttribute('data-lg')) && n.namespaceURI !== SVGNS && !/^LG-/.test(n.tagName)) return true; }
        for (var j = 0; j < r.removedNodes.length; j++) { var m = r.removedNodes[j]; if (!(m.nodeType === 1 && /^LG-/.test(m.tagName))) return true; }
        return false;
      });
      if (relevant && !timer) timer = setTimeout(function () { timer = 0; scan(); liveScan(); }, 200);
    }).observe(d.body, { childList: true, subtree: true });
  }
  if (d.readyState === 'loading') d.addEventListener('DOMContentLoaded', init); else init();
})();
