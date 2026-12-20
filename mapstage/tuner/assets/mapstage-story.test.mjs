import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const M = require('./mapstage-story.js');
const hexi = JSON.parse(readFileSync(join(here, '..', '..', 'site', 'examples', 'story-hexi.json'), 'utf8'));
const schema = JSON.parse(readFileSync(join(here, '..', '..', 'schemas', 'story.schema.json'), 'utf8'));
const clone = (x) => JSON.parse(JSON.stringify(x));

// 极简 JSON Schema 子集校验（type/enum/const/required/properties/items/min/max/pattern/oneOf/$ref）
function check(sch, v, path, errs) {
  if (sch.$ref) sch = sch.$ref.split('/').slice(1).reduce((o, k) => o[k], schema);
  if (sch.oneOf) {
    const hits = sch.oneOf.filter((s) => { const e = []; check(s, v, path, e); return !e.length; });
    if (hits.length !== 1) errs.push(path + ': oneOf matched ' + hits.length);
    return;
  }
  if ('const' in sch && v !== sch.const) errs.push(path + ': const');
  if (sch.enum && !sch.enum.includes(v)) errs.push(path + ': enum ' + v);
  if (sch.type) {
    const ok = sch.type === 'array' ? Array.isArray(v) : sch.type === 'object' ? v && typeof v === 'object' && !Array.isArray(v) : typeof v === sch.type;
    if (!ok) { errs.push(path + ': type ' + sch.type); return; }
  }
  if (typeof v === 'number') {
    if (sch.minimum != null && v < sch.minimum) errs.push(path + ': minimum');
    if (sch.maximum != null && v > sch.maximum) errs.push(path + ': maximum');
    if (sch.exclusiveMinimum != null && v <= sch.exclusiveMinimum) errs.push(path + ': exclusiveMinimum');
  }
  if (typeof v === 'string' && sch.pattern && !new RegExp(sch.pattern).test(v)) errs.push(path + ': pattern');
  if (Array.isArray(v)) {
    if (sch.minItems != null && v.length < sch.minItems) errs.push(path + ': minItems');
    if (sch.maxItems != null && v.length > sch.maxItems) errs.push(path + ': maxItems');
    if (sch.items) v.forEach((x, i) => check(sch.items, x, path + '[' + i + ']', errs));
  } else if (v && typeof v === 'object') {
    (sch.required || []).forEach((k) => { if (!(k in v)) errs.push(path + ': missing ' + k); });
    Object.keys(sch.properties || {}).forEach((k) => { if (k in v) check(sch.properties[k], v[k], path + '.' + k, errs); });
  }
}
function schemaErrors(story) { const e = []; check(schema, story, '$', e); return e; }

function rejects(story, re) {
  assert.throws(() => M.validateStory(story), (e) => {
    assert.equal(e.name, 'StoryValidationError');
    assert.ok(Array.isArray(e.errors) && e.errors.length > 0);
    assert.match(e.message, re, e.message);
    return true;
  });
}

// 示例 story 通过 schema 与 validateStory
assert.deepEqual(schemaErrors(hexi), [], 'hexi example matches story.schema.json');
assert.deepEqual(M.validateStory(hexi), { ok: true, errors: [] });
{
  const bad = clone(hexi);
  bad.routes[0].role = 'main';
  assert.ok(schemaErrors(bad).length > 0, 'schema catches bad role enum');
}

// 引用完整
{
  const s = clone(hexi); s.routes[0].via[1] = 'nowhere';
  rejects(s, /不存在的地点 nowhere/);
  const b = clone(hexi); b.beats[0].active = ['ghost-city'];
  rejects(b, /beats\[0\]\.active.*ghost-city/);
  const f = clone(hexi); f.shots[1].fit = ['wuwei', 'ghost-city'];
  rejects(f, /shots\[1\].*ghost-city/);
  const r = clone(hexi); r.shots[1].fit = 'route:nope';
  rejects(r, /不存在的路线 nope/);
}

// C 级必须 approx
{
  const s = clone(hexi);
  s.sites.find((x) => x.id === 'yumen-han').approx = false;
  rejects(s, /confidence C.*approx/);
  const t = clone(hexi);
  delete t.sites.find((x) => x.id === 'yumen-han').approx;
  rejects(t, /confidence C.*approx/);
}

// 同屏上限
{
  const s = clone(hexi);
  s.routes.push({ id: 'p2', side: 'red', role: 'primary', via: ['wuwei', 'zhangye'], draw: [2, 5], hold: 5 });
  rejects(s, /主线路线 同屏 2 个，上限 1/);
  const r = clone(hexi);
  ['a', 'b'].forEach((id) => r.routes.push({ id, side: 'enemy', role: 'reaction', via: ['wuwei', 'zhangye'], draw: [4.6, 6], hold: 6.2 }));
  rejects(r, /敌方反应路线 同屏 3 个，上限 2/);
  const a = clone(hexi);
  a.beats[2].active = ['jiuquan', 'jiayuguan', 'dunhuang'];
  rejects(a, /active 地名 同屏 3 个，上限 2/);
  const n = clone(hexi);
  for (let i = 0; i < 3; i++) n.cards.push({ t0: 14, t1: 15, kind: 'name', text: 'N' + i });
  rejects(n, /部队名牌 同屏 3 个，上限 2/);
}

// hold 不越段
{
  const s = clone(hexi);
  s.routes.push({ id: 'p2', side: 'red', role: 'primary', via: ['dunhuang', 'yumen-han'], draw: [12.5, 14], hold: 14 });
  s.routes[0].hold = 13; // 12.5 开始画下一段，上一段还没收
  rejects(s, /hold 13 越进下一段 p2/);
  const ok = clone(s); ok.routes[0].hold = 12.5;
  assert.equal(M.validateStory(ok).ok, true);
  const early = clone(hexi); early.routes[0].hold = 5;
  rejects(early, /hold \(5\) 不能早于画完时刻/);
}

// 一句一动
{
  const s = clone(hexi);
  s.shots[1].t = 1.5; // 与 t=0 只隔 1.5s < move 2.2
  rejects(s, /只隔 1\.50s，小于 move 2\.2s/);
  const m = clone(hexi); m.shots[2].move = 5; // 9.0-5.0=4.0 < 5
  rejects(m, /小于 move 5s/);
}

// 字卡专门版式的字段校验：四种卡都要通过 schema 与 validateStory，缺字段则拒绝
{
  const good = clone(hexi);
  good.cards.push(
    { t0: 1, t1: 5, kind: 'table', text: 'T', header: ['A', 'B'], rows: [['a1', 'b1'], ['a2', 'b2']] },
    { t0: 1, t1: 5, kind: 'photo', text: 'P', sub: '出处', src: 'x.jpg' },
    { t0: 1, t1: 5, kind: 'telegram', text: 'line1\nline2', sub: 'who · when' },
    { t0: 1, t1: 5, kind: 'doc', text: 'D', lines: ['l1', 'l2'], sub: '落款', seal: '章' },
  );
  assert.deepEqual(schemaErrors(good), [], 'new card fields match schema');
  assert.equal(M.validateStory(good).ok, true);

  const noSrc = clone(good); delete noSrc.cards[noSrc.cards.length - 3].src;
  rejects(noSrc, /photo 必须给 src/);
  const noRows = clone(good); delete noRows.cards[noRows.cards.length - 4].rows;
  rejects(noRows, /table 必须给 rows/);
  const ragged = clone(good); ragged.cards[ragged.cards.length - 4].rows[1] = ['only-one'];
  rejects(ragged, /table 每行列数必须一致/);
  const badHeader = clone(good); badHeader.cards[badHeader.cards.length - 4].header = ['A'];
  rejects(badHeader, /table\.header 必须是 2 个字符串/);
  const badLines = clone(good); badLines.cards[badLines.cards.length - 1].lines = 'not an array';
  rejects(badLines, /lines 必须是非空的字符串数组/);
}

// 一次列全
{
  const s = clone(hexi);
  s.routes[0].via = ['x1', 'x2'];
  s.shots[0].fit = ['x3'];
  try { M.validateStory(s); assert.fail('should throw'); } catch (e) { assert.ok(e.errors.length >= 3, 'every problem listed: ' + e.errors.length); }
  rejects({ version: 2, duration: 5 }, /version 必须是 1/);
  rejects(null, /story 必须是对象/);
}

// 地名三态
{
  const st0 = M.labelStates(hexi, 0);
  assert.equal(st0.wuwei, 'active');
  assert.equal(st0.zhangye, 'dim', 'not yet told');
  const st5 = M.labelStates(hexi, 5);
  assert.equal(st5.wuwei, 'normal', 'told labels stay');
  assert.equal(st5.zhangye, 'active');
  const st7 = M.labelStates(hexi, 7);
  assert.equal(st7.jiuquan, 'active');
  assert.equal(st7.jiayuguan, 'active');
  assert.equal(st7.zhangye, 'normal');
  assert.equal(M.labelStates(hexi, 15.9).wuwei, 'normal');
  assert.equal(M.labelStates(hexi, 15.9)['yumen-han'], 'active');
}

// 同屏计数 / 路线时间窗
{
  assert.deepEqual(M.countsAt(hexi, 0.5), { primary: 0, reaction: 0, active: 1, names: 1 });
  assert.equal(M.countsAt(hexi, 5).primary, 1);
  assert.equal(M.countsAt(hexi, 5).reaction, 1);
  assert.equal(M.countsAt(hexi, 12.5).primary, 0, 'hold 12 collected before 12.5');
  assert.deepEqual(M.routeWindow({ role: 'residual', draw: [2, 4] }, 10), [2, 11]);
  assert.equal(M.routeWindow({ role: 'callout', draw: [2, 4] }, 10), null);
}

// 几何（自 stage-kit 迁入）
{
  const w = [[102.64, 37.93], [100.45, 38.93], [98.49, 39.73], [94.66, 40.14]];
  const total = M.sliceRoute(w, 1).totalKm;
  assert.ok(total > 700 && total < 850);
  assert.ok(Math.abs(M.sliceRoute(w, 0.5).km - total / 2) < 1e-6, 'progress is by distance');
  assert.deepEqual(M.sliceRoute(w, 2).head, w[3]);
  assert.deepEqual(M.safePadding(1920, 1080), { left: 115, top: 238, right: 115, bottom: 238 });
  const shots = [{ t: 0, center: [100, 30], zoom: 4, push: 0.2 }, { t: 10, center: [110, 30], zoom: 6, move: 2 }];
  assert.ok(M.cameraAt(shots, 7.9).zoom > 4.19);
  const mid = M.cameraAt(shots, 9);
  assert.ok(mid.center[0] > 104 && mid.center[0] < 106);
  assert.deepEqual(M.cameraAt(shots, 99).center, [110, 30]);
  // curve:auto 只给两点 / 近共线加弧，真实线形不动
  assert.equal(M.shapeRoute([[100, 30], [110, 30]], 'auto').length, 33);
  assert.equal(M.shapeRoute(w, 'auto').length, 4);
  assert.equal(M.shapeRoute([[100, 30], [110, 30]], 'none').length, 2);
  assert.equal(M.shapeRoute([[100, 30], [105, 30.1], [110, 30]], 'auto').length, 33);
}

// 十段线：10 段，都在南海 / 台湾以东；compliance.tenDash 只接受布尔
{
  assert.equal(M.TEN_DASH.length, 10, 'ten dashes');
  M.TEN_DASH.forEach(function (l, i) {
    assert.ok(l.length >= 2, 'dash ' + i + ' has a segment');
    l.forEach(function (p) { assert.ok(p[0] > 107 && p[0] < 124 && p[1] > 3 && p[1] < 25, 'dash ' + i + ' in SCS: ' + p); });
  });
  assert.ok(M.TEN_DASH.some(function (l) { return l[0][0] > 122.5 && l[0][1] > 23; }), 'dash east of Taiwan');
  assert.ok(M.TEN_DASH.some(function (l) { return l.some(function (p) { return p[1] < 4; }); }), 'southern dash near Zengmu');
  const s = clone(hexi);
  s.compliance = Object.assign({}, s.compliance, { tenDash: 'no' });
  rejects(s, /compliance.tenDash/);
  s.compliance.tenDash = false;
  assert.equal(M.validateStory(s).ok, true);
  assert.deepEqual(schemaErrors(s), []);
}

// fitCamera：计入俯仰 / 朝向，所有点落进安全区；确定性
{
  const W = 661, H = 371;
  const pad = M.safePadding(W, H);
  const hexiRoute = [[102.64, 37.93], [100.45, 38.93], [98.49, 39.73], [94.66, 40.14]];
  const cam0 = { center: [98, 38], zoom: 6, pitch: 50, bearing: 20 };
  const back = M.unprojectGround(M.projectGround([100, 39], cam0, 800, 600), cam0, 800, 600);
  assert.ok(Math.abs(back[0] - 100) < 1e-9 && Math.abs(back[1] - 39) < 1e-9, 'unproject inverts project');
  const c = M.projectGround(cam0.center, cam0, 800, 600);
  assert.ok(Math.abs(c.x - 400) < 1e-9 && Math.abs(c.y - 300) < 1e-9, 'center at screen center');
  for (const pitch of [0, 20, 40, 60, 75]) {
    for (const bearing of [0, 30, -120]) {
      const cam = M.fitCamera(hexiRoute, { width: W, height: H, padding: pad, pitch, bearing });
      assert.equal(cam.pitch, pitch);
      assert.equal(cam.bearing, bearing);
      const px = hexiRoute.map((p) => M.projectGround(p, cam, W, H));
      px.forEach((q, i) => {
        assert.ok(q && q.x >= pad.left - 0.5 && q.x <= W - pad.right + 0.5 && q.y >= pad.top - 0.5 && q.y <= H - pad.bottom + 0.5,
          'pitch ' + pitch + ' bearing ' + bearing + ' pt ' + i + ' in safe area: ' + JSON.stringify(q));
      });
      // 贴边：至少一侧顶住安全区（没有无谓地拉远）
      const xs = px.map((q) => q.x), ys = px.map((q) => q.y);
      const gap = Math.min(Math.min(...xs) - pad.left, W - pad.right - Math.max(...xs), Math.min(...ys) - pad.top, H - pad.bottom - Math.max(...ys));
      assert.ok(gap < 1, 'tight fit pitch ' + pitch + ' bearing ' + bearing + ' gap ' + gap);
      assert.deepEqual(M.fitCamera(hexiRoute, { width: W, height: H, padding: pad, pitch, bearing }), cam, 'deterministic');
    }
  }
  // 单点 / maxZoom 封顶
  const one = M.fitCamera([[100, 38]], { width: W, height: H, padding: pad, pitch: 40, maxZoom: 7 });
  assert.equal(one.zoom, 7);
  const p1 = M.projectGround([100, 38], one, W, H);
  assert.ok(Math.abs(p1.x - W / 2) < 0.01 && Math.abs(p1.y - H / 2) < 0.01, 'single point centred');
  assert.deepEqual(M.normPadding(10), { left: 10, top: 10, right: 10, bottom: 10 });
}

// fitCamera 边界：空点集、零尺寸视口、安全区坍塌不产生 NaN 或 -33.25
{
  const empty = M.fitCamera([], { width: 800, height: 600, pitch: 30, bearing: 15, maxZoom: 8 });
  assert.ok(Number.isFinite(empty.center[0]) && Number.isFinite(empty.center[1]), 'empty points center finite');
  assert.ok(Number.isFinite(empty.zoom) && empty.zoom > 0 && empty.zoom <= 8, 'empty points zoom sensible: ' + empty.zoom);
  assert.equal(empty.pitch, 30);
  assert.equal(empty.bearing, 15);

  const zeroW = M.fitCamera([[102, 37], [100, 39]], { width: 0, height: 600, pitch: 40 });
  assert.ok(Number.isFinite(zeroW.center[0]) && Math.abs(zeroW.center[0] - 101) < 0.01);
  assert.ok(Number.isFinite(zeroW.zoom) && zeroW.zoom >= 0, 'zero width zoom sensible: ' + zeroW.zoom);

  const zeroH = M.fitCamera([[102, 37], [100, 39]], { width: 800, height: 0, pitch: 40 });
  assert.ok(Number.isFinite(zeroH.zoom) && zeroH.zoom >= 0);

  const collapsed = M.fitCamera([[102, 37], [100, 39]], { width: 100, height: 100, padding: { left: 60, right: 60, top: 10, bottom: 10 } });
  assert.ok(Number.isFinite(collapsed.zoom) && collapsed.zoom >= 0);
}

// cameraAt：最短角路径朝向插值 + 单镜头 / 尾镜头 push/tilt 沿 [shot.t, duration] 平滑推进
{
  // 170° → -170° 最短弧为 +20°，中点经过 180° 而非 0°
  const bShots = [
    { t: 0, center: [100, 30], zoom: 5, bearing: 170 },
    { t: 10, center: [100, 30], zoom: 5, bearing: -170, move: 2 },
  ];
  const bMid = M.cameraAt(bShots, 9);
  assert.equal(Math.abs(bMid.bearing), 180, '170 -> -170 midpoint crosses 180, got ' + bMid.bearing);
  const bQ = M.cameraAt(bShots, 9.5);
  assert.ok(bQ.bearing < -170 && bQ.bearing > -180, '170 -> -170 3/4 wraps into [-180, 180], got ' + bQ.bearing);
  assert.equal(M.cameraAt(bShots, 10).bearing, -170);

  // -170° → 170° 最短弧为 -20°
  const bRev = [
    { t: 0, center: [100, 30], zoom: 5, bearing: -170 },
    { t: 10, center: [100, 30], zoom: 5, bearing: 170, move: 2 },
  ];
  assert.equal(Math.abs(M.cameraAt(bRev, 9).bearing), 180);
  assert.equal(M.cameraAt(bRev, 10).bearing, 170);

  // 350° → 10° 最短弧为 +20°，中点经过 0° 而非 180°
  const b360 = [
    { t: 0, center: [100, 30], zoom: 5, bearing: 350 },
    { t: 10, center: [100, 30], zoom: 5, bearing: 10, move: 2 },
  ];
  assert.equal(M.cameraAt(b360, 9).bearing, 0);
  assert.equal(M.cameraAt(b360, 10).bearing, 10);

  // 单镜头 push / tilt 沿 [shot.t, duration] 平滑推进，不再在 t > shot.t 时瞬跳 0→1
  const single = [{ t: 0, center: [100, 30], zoom: 5, pitch: 20, push: 0.4, tilt: 10 }];
  assert.equal(M.cameraAt(single, 0, 10).zoom, 5);
  assert.equal(M.cameraAt(single, 0, 10).pitch, 20);
  const midSingle = M.cameraAt(single, 5, 10);
  assert.ok(Math.abs(midSingle.zoom - 5.2) < 1e-9, 'single-shot midpoint zoom 5.2, got ' + midSingle.zoom);
  assert.ok(Math.abs(midSingle.pitch - 25) < 1e-9, 'single-shot midpoint pitch 25, got ' + midSingle.pitch);
  const earlySingle = M.cameraAt(single, 1, 10);
  assert.ok(earlySingle.zoom > 5 && earlySingle.zoom < 5.05, 'no instant snap at t=1: ' + earlySingle.zoom);
  assert.equal(M.cameraAt(single, 10, 10).zoom, 5.4);
  assert.equal(M.cameraAt(single, 10, 10).pitch, 30);

  // 多镜头尾镜头同样平滑推进
  const multi = [
    { t: 0, center: [100, 30], zoom: 4 },
    { t: 6, center: [104, 34], zoom: 5, pitch: 30, move: 2, push: 0.2, tilt: 6 },
  ];
  assert.equal(M.cameraAt(multi, 6, 10).zoom, 5);
  assert.ok(Math.abs(M.cameraAt(multi, 8, 10).zoom - 5.1) < 1e-9);
  assert.ok(Math.abs(M.cameraAt(multi, 8, 10).pitch - 33) < 1e-9);
  assert.equal(M.cameraAt(multi, 10, 10).zoom, 5.2);
}

// luminance：支持 #rgb、#rrggbb、rgb() / rgba()
{
  assert.ok(Math.abs(M.luminance('#fff') - 1) < 1e-9);
  assert.equal(M.luminance('#000'), 0);
  assert.ok(Math.abs(M.luminance('#abc') - M.luminance('#aabbcc')) < 1e-9);
  assert.ok(Math.abs(M.luminance('rgb(255, 255, 255)') - 1) < 1e-9);
  assert.equal(M.luminance('rgba(0, 0, 0, 0.5)'), 0);
  assert.ok(Math.abs(M.luminance('rgba(50,118,138,0.9)') - M.luminance('#32768a')) < 1e-9);
  assert.ok(Math.abs(M.luminance('rgb(255 255 255 / 0.4)') - 1) < 1e-9);
  assert.ok(Math.abs(M.luminance('rgb(100%, 100%, 100%)') - 1) < 1e-9);
  assert.equal(M.luminance('not-a-color'), 0);
  assert.ok(M.contrastRatio('#000', 'rgb(255,255,255)') > 20.9);
}

// 导出合并安全 + loadScript 去重 + seek 串行 + mount/destroy 清理
{
  const vm = await import('node:vm');
  const storySrc = readFileSync(join(here, 'mapstage-story.js'), 'utf8');
  const VP = require('./vector-paint.js');
  const Look = require('./mapstage-look.js');
  const Fx = require('./map-fx.js');

  function makeEl(tag = 'div') {
    const classes = new Set();
    const attrs = {};
    const el = {
      tagName: tag.toUpperCase(),
      className: '',
      children: [],
      parentNode: null,
      clientWidth: 1280,
      clientHeight: 720,
      offsetHeight: 0,
      style: {
        setProperty(k, v) { this[k] = v; },
      },
      classList: {
        add(c) { classes.add(c); },
        remove(c) { classes.delete(c); },
        contains(c) { return classes.has(c); },
      },
      setAttribute(k, v) { attrs[k] = String(v); },
      getAttribute(k) { return attrs[k]; },
      appendChild(child) {
        child.parentNode = el;
        el.children.push(child);
        return child;
      },
      removeChild(child) {
        const i = el.children.indexOf(child);
        if (i >= 0) el.children.splice(i, 1);
        child.parentNode = null;
      },
      remove() {
        if (el.parentNode) el.parentNode.removeChild(el);
      },
      querySelector() { return null; },
    };
    return el;
  }

  function makeSandbox(opts = {}) {
    const head = makeEl('head');
    const scripts = [];
    const doc = {
      head: {
        appendChild(s) {
          if (s.tagName === 'SCRIPT') scripts.push(s);
          return head.appendChild(s);
        },
        children: head.children,
      },
      createElement(tag) { return makeEl(tag); },
      createTextNode(v) { return { nodeValue: v }; },
      getElementById() { return null; },
      fonts: { ready: Promise.resolve() },
    };
    const maps = [];
    class FakeMarker {
      constructor(o) { this.el = o.element; this.lngLat = null; }
      setLngLat(ll) { this.lngLat = ll; return this; }
      getLngLat() { return this.lngLat; }
      setRotation() { return this; }
      addTo() { return this; }
    }
    class FakeMap {
      constructor(cfg) {
        this.cfg = cfg;
        this.removed = false;
        this.listeners = {};
        this.layers = {};
        this.sources = {};
        this.style = { _loaded: false, layers: [], zoomHistory: { first: false } };
        this.jumpCalls = [];
        this._boundsOk = opts.boundsOk !== false;
        maps.push(this);
      }
      on(ev, fn) { (this.listeners[ev] ||= []).push({ fn, once: false }); }
      once(ev, fn) { (this.listeners[ev] ||= []).push({ fn, once: true }); }
      off(ev, fn) {
        if (!this.listeners[ev]) return;
        this.listeners[ev] = this.listeners[ev].filter((x) => x.fn !== fn);
      }
      emit(ev, payload) {
        const list = (this.listeners[ev] || []).slice();
        this.listeners[ev] = (this.listeners[ev] || []).filter((x) => !x.once);
        list.forEach((x) => x.fn(payload));
      }
      addSource(id, s) {
        this.sources[id] = {
          spec: s,
          setDataCalls: 0,
          setData(d) { this.setDataCalls += 1; this.data = d; },
        };
      }
      getSource(id) { return this.sources[id]; }
      isSourceLoaded() { return true; }
      addLayer(l) { this.layers[l.id] = l; }
      getLayer(id) { return this.layers[id]; }
      getLayoutProperty(id, k) { return this.layers[id] && this.layers[id].layout && this.layers[id].layout[k]; }
      setLayoutProperty(id, k, v) { if (this.layers[id]) { this.layers[id].layout = this.layers[id].layout || {}; this.layers[id].layout[k] = v; } }
      getStyle() { return { layers: Object.values(this.layers) }; }
      getContainer() { return this.cfg.container; }
      getBounds() { return { contains: () => this._boundsOk }; }
      jumpTo(o) { this.jumpCalls.push(o); }
      triggerRepaint() {}
      remove() { this.removed = true; }
    }
    const hostsSentinel = { listen() {} };
    const ctx = {
      console,
      URL,
      setTimeout,
      clearTimeout,
      Promise,
      document: doc,
      getComputedStyle: () => ({ position: 'static' }),
      location: { href: 'http://localhost/studio/' },
      MapStage: { hosts: hostsSentinel },
      maplibregl: { Map: FakeMap, Marker: FakeMarker },
    };
    if (opts.modernGlobalsOnly) {
      ctx.MapStageVectorPaint = VP;
      ctx.MapStageFx = Object.assign({}, Fx, opts.fxOverride || {});
    } else {
      ctx.AntiqueVectorPaint = VP;
      ctx.AntiqueMapFx = Object.assign({}, Fx, opts.fxOverride || {});
    }
    if (opts.withLook !== false) ctx.MapStageLook = Look;
    ctx.window = ctx;
    ctx.globalThis = ctx;
    vm.runInNewContext(storySrc, ctx);
    return { ctx, doc, scripts, maps, hostsSentinel, makeEl };
  }

  const miniStory = {
    version: 1,
    id: 'mini',
    duration: 10,
    sites: [{ id: 'a', name: '甲', lngLat: [104, 35] }],
    shots: [{ t: 0, center: [104, 35], zoom: 5, push: 0.4 }],
  };

  // 1) Export merge safety: pre-existing MapStage.hosts preserved
  {
    const { ctx, hostsSentinel } = makeSandbox();
    assert.equal(ctx.MapStage.hosts, hostsSentinel, 'pre-existing MapStage.hosts preserved');
    assert.equal(typeof ctx.MapStage.mount, 'function');
  }

  // 2) loadScript deduplicates concurrent in-flight loads of assets/mapstage-look.js (NOT tuner-vector.js)
  {
    const { ctx, scripts, maps, makeEl } = makeSandbox({ withLook: false });
    const sWithLook = Object.assign({}, miniStory, { look: { basemap: 'qinglv' } });
    const p1 = ctx.MapStage.mount(makeEl(), { story: sWithLook, assetBase: 'http://localhost/studio/' });
    const p2 = ctx.MapStage.mount(makeEl(), { story: sWithLook, assetBase: 'http://localhost/studio/' });
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(scripts.length, 1, 'concurrent mounts inject only 1 script tag');
    assert.match(scripts[0].src, /assets\/mapstage-look\.js$/, 'dynamically loads mapstage-look.js');
    ctx.MapStageLook = Look;
    scripts[0].onload();
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(maps.length, 2);
    maps.forEach((m) => m.emit('load'));
    const [st1, st2] = await Promise.all([p1, p2]);
    st1.destroy();
    st2.destroy();
  }

  // 2b) Plain non-basemap story mounts cleanly with modern aliases and without MapStageLook loaded
  {
    const { ctx, scripts, maps, makeEl } = makeSandbox({ withLook: false, modernGlobalsOnly: true });
    const p = ctx.MapStage.mount(makeEl(), { story: miniStory });
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(scripts.length, 0, 'non-basemap story does not dynamically load mapstage-look.js');
    maps[0].emit('load');
    const stage = await p;
    stage.destroy();
  }

  // 2c) mountRoute.render skips redundant setData when hidden/empty or progress unchanged
  {
    const { ctx, maps, makeEl } = makeSandbox();
    const routeStory = {
      version: 1,
      id: 'route-opt',
      duration: 10,
      sites: [
        { id: 'a', name: '甲', lngLat: [100, 36] },
        { id: 'b', name: '乙', lngLat: [104, 38] },
      ],
      routes: [
        { id: 'r1', side: 'red', role: 'primary', via: ['a', 'b'], draw: [2, 6], hold: 8 },
      ],
      shots: [{ t: 0, center: [102, 37], zoom: 5 }],
    };
    const p = ctx.MapStage.mount(makeEl(), { story: routeStory });
    await new Promise((r) => setTimeout(r, 0));
    maps[0].emit('load');
    const stage = await p;
    const progSrc = maps[0].getSource('ms-r-r1-prog');
    assert.equal(progSrc.setDataCalls, 0, 'hidden at t=0 skips redundant setData');
    stage.render(0.5);
    stage.render(1.0);
    assert.equal(progSrc.setDataCalls, 0, 'repeated hidden frames skip setData');
    stage.render(4.0); // p = 0.5
    assert.equal(progSrc.setDataCalls, 1, 'progress change updates source');
    stage.render(4.0); // same p = 0.5
    assert.equal(progSrc.setDataCalls, 1, 'identical progress skips setData');
    stage.render(6.5); // hold: p = 1
    stage.render(7.0); // hold: p = 1 unchanged
    stage.render(7.5); // hold: p = 1 unchanged
    assert.equal(progSrc.setDataCalls, 2, 'hold frames at p=1 only upload once');
    stage.render(9.0); // exits window -> clears once
    stage.render(9.5); // already cleared -> skips
    assert.equal(progSrc.setDataCalls, 3, 'exit resets once and subsequent hidden frames skip');
    stage.destroy();
  }

  // 3) Fatal style-load error rejects mount() and cleans up DOM + map.remove()
  {
    const { ctx, maps, makeEl } = makeSandbox();
    const container = makeEl();
    const p = ctx.MapStage.mount(container, { story: miniStory });
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(maps.length, 1);
    maps[0].emit('error', { error: new Error('bad style json') });
    await assert.rejects(p, /bad style json/);
    assert.equal(maps[0].removed, true, 'map.remove() called on fatal load error');
    assert.equal(container.classList.contains('ms-root'), false, 'ms-root removed on error');
    assert.equal(container.children.length, 0, 'created DOM children removed on error');
  }

  // 4) Non-fatal tile error does NOT abort mount()
  {
    const { ctx, maps, makeEl } = makeSandbox();
    const container = makeEl();
    const p = ctx.MapStage.mount(container, { story: miniStory });
    await new Promise((r) => setTimeout(r, 0));
    maps[0].emit('error', { sourceId: 'openmaptiles', tile: {}, error: new Error('tile 404') });
    maps[0].emit('load');
    const stage = await p;
    assert.equal(maps[0].removed, false);
    stage.destroy();
  }

  // 5) Compliance failure rejects with StoryComplianceError and cleans up DOM + map.remove()
  {
    const { ctx, maps, makeEl } = makeSandbox({ boundsOk: false });
    const container = makeEl();
    const compStory = Object.assign({}, miniStory, { compliance: { full: [[0, 2]] } });
    const p = ctx.MapStage.mount(container, { story: compStory });
    await new Promise((r) => setTimeout(r, 0));
    maps[0].emit('load');
    await assert.rejects(p, (e) => e.name === 'StoryComplianceError');
    assert.equal(maps[0].removed, true, 'map.remove() called on compliance error');
    assert.equal(container.classList.contains('ms-root'), false, 'ms-root removed on compliance error');
    assert.equal(container.children.length, 0, 'created DOM children removed on compliance error');
  }

  // 6) Concurrent seek() calls are serialized so out-of-order async waits cannot corrupt final state
  {
    const idleResolvers = [];
    const { ctx, maps, makeEl } = makeSandbox({
      fxOverride: {
        waitIdle() {
          return new Promise((r) => { idleResolvers.push(() => r({ ok: true, reason: 'idle' })); });
        },
      },
    });
    const container = makeEl();
    const p = ctx.MapStage.mount(container, { story: miniStory });
    await new Promise((r) => setTimeout(r, 0));
    maps[0].emit('load');
    const stage = await p;
    maps[0].jumpCalls.length = 0;

    const s1 = stage.seek(2);
    const s2 = stage.seek(8);
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(idleResolvers.length, 1, 'second seek waits until first finishes');
    const zAt2 = maps[0].jumpCalls[maps[0].jumpCalls.length - 1].zoom;
    assert.ok(zAt2 > 5 && zAt2 < 5.1, 'first seek rendered t=2');

    idleResolvers[0]();
    assert.equal(await s1, 2);
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(idleResolvers.length, 2, 'second seek started after first resolved');
    idleResolvers[1]();
    assert.equal(await s2, 8);
    const zAt8 = maps[0].jumpCalls[maps[0].jumpCalls.length - 1].zoom;
    assert.ok(zAt8 > 5.3, 'final state is t=8, zoom=' + zAt8);

    // destroy() cleans up root.__mapstageSeek / __mapstageDuration only if owned by this stage
    assert.equal(ctx.__mapstageSeek, stage.seek);
    assert.equal(ctx.__mapstageDuration, 10);

    // Mount a second stage that takes over globals, then destroy first stage: second's globals stay intact
    const p2 = ctx.MapStage.mount(makeEl(), { story: Object.assign({}, miniStory, { duration: 20 }) });
    await new Promise((r) => setTimeout(r, 0));
    maps[1].emit('load');
    const stage2 = await p2;
    assert.equal(ctx.__mapstageSeek, stage2.seek);
    assert.equal(ctx.__mapstageDuration, 20);

    stage.destroy();
    assert.equal(ctx.__mapstageSeek, stage2.seek, 'destroying older stage does not clear newer stage globals');
    assert.equal(ctx.__mapstageDuration, 20);

    stage2.destroy();
    assert.equal(ctx.__mapstageSeek, undefined, 'destroying owning stage removes __mapstageSeek');
    assert.equal(ctx.__mapstageDuration, undefined, 'destroying owning stage removes __mapstageDuration');
    await assert.rejects(stage2.seek(1), /已销毁/);
  }
}

// 7 级地点 tier 样式（capital / large / medium / small / pass / station / ordos）：各有独立字号与记号，且无 transition / animation
{
  const tiers = ['capital', 'large', 'medium', 'small', 'pass', 'station', 'ordos'];
  assert.equal(typeof M.LABEL_CSS, 'string');
  assert.ok(!/transition|animation/i.test(M.LABEL_CSS), 'LABEL_CSS must remain deterministic (no transition/animation)');
  const sizes = new Set();
  for (const tier of tiers) {
    const labelRe = new RegExp(`\\.ms-label\\[data-tier=${tier}\\]\\{([^}]+)\\}`);
    const m = labelRe.exec(M.LABEL_CSS);
    assert.ok(m, 'LABEL_CSS defines label rule for tier: ' + tier);
    const sz = /font-size:\s*([0-9.]+px)/.exec(m[1]);
    assert.ok(sz, 'tier ' + tier + ' defines explicit font-size');
    sizes.add(sz[1]);
    const iconRe = new RegExp(`\\.ms-label\\[data-tier=${tier}\\] i\\{([^}]+)\\}`);
    assert.ok(iconRe.test(M.LABEL_CSS), 'LABEL_CSS defines marker glyph rule for tier: ' + tier);
  }
  assert.equal(sizes.size, tiers.length, 'all 7 tiers use distinct font sizes');
}

// story.geology：schema、lintStory 与 mount 懒加载 / renderAt / precache / destroy 生命周期
{
  const Geo = require('./mapstage-geology.js');
  const geoStory = clone(hexi);
  geoStory.geology = {
    template: 'hexi-qilian',
    initial: { slice: 0, sliceAzimuth: 35, surfaceMode: 'blend', lidLift: 0, showFaults: true },
    keyframes: [
      { t: 0, slice: 0, lidLift: 0 },
      { t: 6, slice: 0.52, lidLift: 1200, ease: 'smooth' },
      { t: 12, slice: 0.58, explode: 0.35 },
    ],
  };
  assert.deepEqual(schemaErrors(geoStory), [], 'story.geology template+keyframes matches story.schema.json');
  assert.equal(M.validateStory(geoStory).ok, true);

  const inlineStory = clone(hexi);
  inlineStory.geology = { model: Geo.getTemplate('loess-plateau'), keyframes: [{ t: 0, slice: 0.1 }, { t: 8, slice: 0.5 }] };
  assert.deepEqual(schemaErrors(inlineStory), [], 'story.geology inline model matches schema');
  assert.equal(M.validateStory(inlineStory).ok, true);

  const missingModel = clone(hexi);
  missingModel.geology = { keyframes: [{ t: 0, slice: 0 }] };
  rejects(missingModel, /geology：需要提供 model.*或 template/);

  const badOrder = clone(geoStory);
  badOrder.geology.keyframes = [{ t: 6, slice: 0.3 }, { t: 4, slice: 0.5 }];
  rejects(badOrder, /geology\.keyframes\[1\]：t 必须按升序排列/);

  const outOfRange = clone(geoStory);
  outOfRange.geology.keyframes = [{ t: 0, slice: 0 }, { t: 99, slice: 0.5 }];
  rejects(outOfRange, /geology\.keyframes\[1\]：t 必须在 0\.\.duration/);

  const badInline = clone(hexi);
  badInline.geology = { model: { version: 2, strata: [] } };
  rejects(badInline, /geology\.model：/);

  // mount() 懒加载 mapstage-geology.js + mapstage-geology-gl.js 并驱动 renderAt / refreshTopo / destroy
  const vm = await import('node:vm');
  const storySrc = readFileSync(join(here, 'mapstage-story.js'), 'utf8');
  const VP = require('./vector-paint.js');
  const Look = require('./mapstage-look.js');
  const Fx = require('./map-fx.js');
  const makeEl = (tag = 'div') => {
    const classes = new Set();
    const el = {
      tagName: tag.toUpperCase(), className: '', children: [], parentNode: null,
      clientWidth: 1280, clientHeight: 720, offsetHeight: 0,
      style: { setProperty(k, v) { this[k] = v; } },
      classList: { add(c) { classes.add(c); }, remove(c) { classes.delete(c); }, contains(c) { return classes.has(c); } },
      setAttribute() {}, getAttribute() {},
      appendChild(c) { c.parentNode = el; el.children.push(c); return c; },
      removeChild(c) { const i = el.children.indexOf(c); if (i >= 0) el.children.splice(i, 1); c.parentNode = null; },
      remove() { if (el.parentNode) el.parentNode.removeChild(el); },
      querySelector() { return null; },
    };
    return el;
  };
  const scripts = [];
  const head = makeEl('head');
  const maps = [];
  class FakeMarker {
    constructor(o) { this.el = o.element; }
    setLngLat(ll) { this.ll = ll; return this; }
    getLngLat() { return this.ll; }
    setRotation() { return this; }
    addTo() { return this; }
  }
  class FakeMap {
    constructor(cfg) { this.cfg = cfg; this.listeners = {}; this.layers = {}; this.sources = {}; this.style = { _loaded: false, layers: [] }; maps.push(this); }
    on(e, fn) { (this.listeners[e] ||= []).push({ fn, once: false }); }
    once(e, fn) { (this.listeners[e] ||= []).push({ fn, once: true }); }
    off(e, fn) { this.listeners[e] = (this.listeners[e] || []).filter((x) => x.fn !== fn); }
    emit(e, p) { const l = (this.listeners[e] || []).slice(); this.listeners[e] = (this.listeners[e] || []).filter((x) => !x.once); l.forEach((x) => x.fn(p)); }
    addSource(id, s) { this.sources[id] = { spec: s, setData() {} }; }
    getSource(id) { return this.sources[id]; }
    addLayer(l) { this.layers[l.id] = l; }
    getLayer(id) { return this.layers[id]; }
    getLayoutProperty(id, k) { return this.layers[id]?.layout?.[k]; }
    setLayoutProperty(id, k, v) { if (this.layers[id]) { (this.layers[id].layout ||= {})[k] = v; } }
    getStyle() { return { layers: Object.values(this.layers) }; }
    getContainer() { return this.cfg.container; }
    getBounds() { return { contains: () => true }; }
    jumpTo() {}
    triggerRepaint() {}
    remove() { this.removed = true; }
  }
  const geoLog = { attachCount: 0, renderedTs: [], refreshCount: 0, destroyed: false };
  const fakeGeoGL = {
    attach(_map, model, opts) {
      geoLog.attachCount++;
      geoLog.modelId = model.id;
      geoLog.initialState = opts.state;
      return {
        renderAt(t) { geoLog.renderedTs.push(t); },
        refreshTopo() { geoLog.refreshCount++; },
        destroy() { geoLog.destroyed = true; },
      };
    },
  };
  const ctx = {
    console, URL, setTimeout, clearTimeout, Promise,
    document: {
      head: { appendChild(s) { if (s.tagName === 'SCRIPT') scripts.push(s); return head.appendChild(s); }, children: head.children },
      createElement: makeEl,
      createTextNode: (v) => ({ nodeValue: v }),
      getElementById: () => null,
      fonts: { ready: Promise.resolve() },
    },
    getComputedStyle: () => ({ position: 'static' }),
    location: { href: 'http://localhost/studio/' },
    maplibregl: { Map: FakeMap, Marker: FakeMarker },
    MapStageVectorPaint: VP,
    MapStageFx: Object.assign({}, Fx, {
      waitIdle: () => Promise.resolve({ ok: true }),
      precacheViewports: () => Promise.resolve(),
    }),
    MapStageLook: Look,
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.runInNewContext(storySrc, ctx);

  const miniGeoStory = {
    version: 1, id: 'mini-geo', duration: 10,
    sites: [{ id: 'a', name: '武威', lngLat: [102.64, 37.93] }],
    shots: [{ t: 0, center: [100.5, 38.6], zoom: 6, pitch: 55 }],
    geology: { template: 'hexi-qilian', keyframes: [{ t: 0, slice: 0 }, { t: 10, slice: 0.6 }] },
  };
  const mountP = ctx.MapStage.mount(makeEl(), { story: miniGeoStory, assetBase: 'http://localhost/studio/' });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(scripts.length, 1, 'first lazily loads mapstage-geology.js');
  assert.match(scripts[0].src, /assets\/mapstage-geology\.js$/);
  ctx.MapStageGeology = Geo;
  scripts[0].onload();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(scripts.length, 2, 'then lazily loads mapstage-geology-gl.js');
  assert.match(scripts[1].src, /assets\/mapstage-geology-gl\.js$/);
  ctx.MapStageGeologyGL = fakeGeoGL;
  scripts[1].onload();
  await new Promise((r) => setTimeout(r, 0));
  maps[0].emit('load');
  const stage = await mountP;
  assert.equal(geoLog.attachCount, 1);
  assert.equal(geoLog.modelId, 'hexi-qilian');
  assert.ok(stage.geology, 'stage exposes geology controller');
  assert.deepEqual(geoLog.renderedTs, [0], 'initial render(0) drove geology renderAt(0)');
  stage.render(5);
  assert.deepEqual(geoLog.renderedTs, [0, 5], 'stage.render(5) drove geology renderAt(5)');
  await stage.precache();
  assert.equal(geoLog.refreshCount, 1, 'precache refreshes frozen DEM topoGrid');
  stage.destroy();
  assert.equal(geoLog.destroyed, true, 'stage.destroy disposes geology controller');
}

console.log('mapstage-story.test ok');
