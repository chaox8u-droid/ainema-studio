/* 液态玻璃 v2 · ainema.studio · 只改视觉，不改任何文字
   1) 桌面 Chromium（精确指针、未要求减少动效/透明度、非强制颜色）→ 为玻璃面按尺寸生成 SVG 位移图
      （圆角矩形斜面：边缘最强、内部为零，只向内采样），backdrop-filter:url(#lg-n) 做边缘折射；
      小控件再加三通道轻微色散；内部做与 L0 相同半径的磨砂。其他环境什么也不做，CSS 的 blur 即为降级。
   2) 大卡片同屏多、面积大：平时用 L0，只给指针下的那一张开透镜（位移图在空闲时预先生成）。
   3) 指针柔光：只在悬停期间、用 requestAnimationFrame 合并更新 --lg-x / --lg-y；离开即停，空闲零开销。
   4) 按压回弹：WAAPI 驱动独立的 scale 属性（阻尼弹簧关键帧），由合成器执行。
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
  function lensParams(node, box) {
    var w = Math.round(box ? box.inlineSize : node.offsetWidth), h = Math.round(box ? box.blockSize : node.offsetHeight);
    if (w < 8 || h < 8 || w * h > 2600000) return null;
    var cs = css(node), kind = cs.getPropertyValue('--lg-kind').trim();
    if (!cs.getPropertyValue('--lg-frost') || !tierAllows(kind)) return null;
    if (cs.backdropFilter === 'none' && !node.style.getPropertyValue('--lg-lens')) return null; /* 卡片里的按钮等：不叠玻璃 */
    var depth = num(cs, '--lg-depth', 24);
    if (depth <= 0) return null;
    var radii = radiiOf(cs, w, h);
    var bevel = Math.round(Math.min(num(cs, '--lg-bevel', 16), h / 2, w / 2));
    var sq = squircleOK && (cs.getPropertyValue('corner-shape') || '').indexOf('squircle') > -1 && Math.max.apply(null, radii) < h / 2;
    var chroma = isHoverKind(kind) || ((kind === 'btn' || kind === 'pill') && w * h <= 14000);
    return { w: w, h: h, radii: radii, bevel: bevel, depth: depth, frost: num(cs, '--lg-frost', 8), sq: sq, chroma: chroma };
  }
  function applyLens(node, box) {
    var p = lensParams(node, box);
    if (!p) { node.style.removeProperty('--lg-lens'); return; }
    node.style.setProperty('--lg-lens', 'url(#' + filterFor(p) + ')');
  }

  /* 自适应降级：第一次滚动时采样约 36 帧；中位帧间隔 > 20ms 说明透镜太贵（例如无 GPU 的软件渲染），
     先关掉导航条和宽输入框的透镜，仍然慢就整体退回 L0 磨砂。结论存进 sessionStorage，同一会话的其他页面直接沿用。
     采样只在滚动后的那一小段时间里运行，空闲时没有任何逐帧工作。 */
  var tier = 0, probes = 0, probing = false;
  try { tier = +(sessionStorage.getItem('lg-tier') || 0) || 0; } catch (e) {}
  function tierAllows(kind) { return tier < 2 && !(tier >= 1 && (kind === 'bar' || kind === 'field')); }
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
        if (tier >= 2) stopLens();
        else d.querySelectorAll('[style*="--lg-lens"]').forEach(function (n) { applyLens(n); });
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
      roPending.forEach(function (b, n) { if (n.isConnected && n.style.getPropertyValue('--lg-lens')) applyLens(n, b); });
      roPending.clear();
    }, 150);
  }
  /* 卡片：进入视口附近时，在浏览器空闲时预先生成位移图，悬停时直接命中缓存 */
  var idle = W.requestIdleCallback || function (f) { return setTimeout(f, 200); };
  function prewarm(n) {
    idle(function () { if (!lensOn || !n.isConnected) return; var p = lensParams(lensTargetOf(n) || n); if (p) filterFor(p); });
  }
  function startLens() {
    lensOn = true; root.setAttribute('data-glass', 'lens');
    W.addEventListener('scroll', onScrollProbe, { passive: true });
    ro = new ResizeObserver(onResize);
    io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        var n = en.target;
        if (!en.isIntersecting) return;
        io.unobserve(n);
        if (isHoverKind(kindOf(n)) || num(css(n), '--lg-depth', 24) <= 0) { prewarm(n); return; }
        applyLens(n); ro.observe(n, { box: 'border-box' });
      });
    }, { rootMargin: '400px 0px' });
    scan();
  }
  function stopLens() {
    setHoverLens(null); lensOn = false; root.removeAttribute('data-glass');
    W.removeEventListener('scroll', onScrollProbe);
    if (ro) ro.disconnect(); if (io) io.disconnect(); ro = io = null;
    observed.forEach(function (n) { n.style.removeProperty('--lg-lens'); });
    observed.clear();
  }
  function prune() {
    if (cur && !cur.isConnected) setCur(null);
    if (lensCur && !lensCur.isConnected) lensCur = null;
    observed.forEach(function (n) { if (!n.isConnected) { observed.delete(n); if (ro) ro.unobserve(n); if (io) io.unobserve(n); } });
  }
  function scan() {
    prune();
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
    if (lensCur) { lensCur.style.removeProperty('--lg-lens'); if (ro) ro.unobserve(lensCur); }
    lensCur = t;
    if (t) { applyLens(t); if (ro) ro.observe(t, { box: 'border-box' }); } /* 悬停期间尺寸变化也重算 */
  }

  /* ---------- 2. 指针柔光 ---------- */
  var cur = null, px = 0, py = 0, raf = 0;
  function paint() {
    raf = 0; if (!cur) return;
    var r = cur.getBoundingClientRect();
    cur.style.setProperty('--lg-x', (px - r.left).toFixed(1) + 'px');
    cur.style.setProperty('--lg-y', (py - r.top).toFixed(1) + 'px');
  }
  function onMove(e) { if (!cur) return; px = e.clientX; py = e.clientY; if (!raf) raf = requestAnimationFrame(paint); }
  function setCur(t, e) {
    if (t === cur) return;
    cur = t; setHoverLens(t);
    if (cur) { d.addEventListener('pointermove', onMove, { passive: true }); if (e) onMove(e); }
    else d.removeEventListener('pointermove', onMove);
  }
  function onOver(e) {
    if (e.pointerType && e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
    setCur(e.target.closest ? e.target.closest(SEL) : null, e);
  }
  function onOut(e) { if (!e.relatedTarget) setCur(null); } /* 指针离开窗口 */

  /* ---------- 3. 按压回弹（阻尼弹簧，水平/垂直略错相 → 轻微果冻感） ---------- */
  function springFrames(fromX, fromY, k, zeta, ms) {
    var frames = [], N = 30, wd = k * Math.sqrt(1 - zeta * zeta);
    for (var i = 0; i <= N; i++) {
      var t = (i / N) * ms / 1000, env = Math.exp(-zeta * k * t);
      var sx = 1 + (fromX - 1) * env * Math.cos(wd * t), sy = 1 + (fromY - 1) * env * Math.cos(wd * t + 0.55);
      frames.push({ scale: sx.toFixed(4) + ' ' + sy.toFixed(4), offset: i / N });
    }
    frames[N].scale = '1 1';
    return frames;
  }
  var pressed = null, pressAnim = null, touchTimer = 0;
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
    t.__lgTo = card ? [0.985, 0.985] : [1.04, 0.93];
    if (pressAnim) pressAnim.cancel();
    pressAnim = t.animate([{ scale: '1 1' }, { scale: t.__lgTo[0] + ' ' + t.__lgTo[1] }], { duration: card ? 180 : 140, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'forwards' });
    kick(pressAnim);
  }
  function onDown(e) {
    if (e.button !== 0 || reduceMotion.matches) return;
    var t = e.target.closest && e.target.closest(SEL);
    if (t && t.matches('.card-content')) t = t.parentElement;
    if (!t || t.matches('input,select,body>header,.site-header,.nav,.ainema-language')) return;
    d.addEventListener('pointerup', onUp, { once: true }); d.addEventListener('pointercancel', onCancel, { once: true });
    if (e.pointerType === 'touch') { clearTimeout(touchTimer); touchTimer = setTimeout(function () { startPress(t); }, 90); } /* 触屏：等一下，避免滚动时误触 */
    else startPress(t);
  }
  function onCancel() {
    clearTimeout(touchTimer); d.removeEventListener('pointerup', onUp);
    var t = pressed; pressed = null; if (!t || !pressAnim) return;
    var from = currentScale(t); pressAnim.cancel();
    pressAnim = t.animate([{ scale: from[0] + ' ' + from[1] }, { scale: '1 1' }], { duration: 160, easing: 'ease-out' }); kick(pressAnim);
  }
  function onUp() {
    clearTimeout(touchTimer); d.removeEventListener('pointercancel', onCancel);
    var t = pressed; pressed = null; if (!t) return;
    var card = isHoverKind(kindOf(t)) || kindOf(t) === '', from = currentScale(t);
    if (pressAnim) pressAnim.cancel();
    pressAnim = t.animate(springFrames(from[0], from[1], card ? 22 : 26, card ? 0.42 : 0.3, card ? 620 : 720), { duration: card ? 620 : 720, easing: 'linear' });
    kick(pressAnim);
  }

  /* ---------- 启动 ---------- */
  var motionOn = false;
  function syncMotion() {
    var want = !reduceMotion.matches;
    if (want && !motionOn) {
      d.addEventListener('pointerover', onOver, { passive: true }); d.addEventListener('pointerout', onOut, { passive: true });
      d.addEventListener('pointerdown', onDown, { passive: true }); motionOn = true;
    }
    if (!want && motionOn) {
      setCur(null); d.removeEventListener('pointerover', onOver); d.removeEventListener('pointerout', onOut);
      d.removeEventListener('pointerdown', onDown); motionOn = false;
    }
  }
  function syncLens() { var want = lensAllowed(); if (want && !lensOn) startLens(); else if (!want && lensOn) stopLens(); }
  function init() {
    syncMotion(); syncLens();
    [reduceMotion, finePointer, reduceTransp, forcedColors].forEach(function (m) {
      if (m.addEventListener) m.addEventListener('change', function () { syncMotion(); syncLens(); });
    });
    /* 文字档案列表由脚本生成：新卡片出现时补上观察（忽略本脚本自己插入的 svg；防抖 200ms） */
    var timer = 0;
    new MutationObserver(function (recs) {
      var relevant = recs.some(function (r) {
        if (defs && (r.target === defs || defs.contains(r.target))) return false; /* 本脚本自己的滤镜增删 */
        for (var i = 0; i < r.addedNodes.length; i++) { var n = r.addedNodes[i]; if (n.nodeType === 1 && !(n.hasAttribute && n.hasAttribute('data-lg')) && n.namespaceURI !== SVGNS) return true; }
        return r.removedNodes.length > 0;
      });
      if (relevant && !timer) timer = setTimeout(function () { timer = 0; scan(); }, 200);
    }).observe(d.body, { childList: true, subtree: true });
  }
  if (d.readyState === 'loading') d.addEventListener('DOMContentLoaded', init); else init();
})();
