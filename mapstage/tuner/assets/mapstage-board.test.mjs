import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const B = require('./mapstage-board.js');
const sanguo = JSON.parse(readFileSync(join(here, '..', '..', 'site', 'examples', 'play-sanguo.json'), 'utf8'));
const byId = Object.fromEntries(sanguo.sites.map((s) => [s.id, s]));

// 校验：示例合法；坏引用、自环、重复都报出来
assert.deepEqual(B.lintBoard(sanguo), []);
{
  const errs = B.lintBoard({ sites: sanguo.sites, links: [['chengdu', 'nowhere'], ['ye', 'ye'], ['ye', 'luoyang'], ['luoyang', 'ye'], ['x']] });
  assert.ok(errs.some((e) => e.includes('nowhere')));
  assert.ok(errs.some((e) => e.includes('两端相同')));
  assert.ok(errs.some((e) => e.includes('重复')));
  assert.ok(errs.some((e) => e.includes('links[4]')));
  assert.deepEqual(B.lintBoard({ sites: [] }), ['sites 至少一个地点']);
}
assert.equal(B.linkKey('b', 'a'), 'a|b');

// 局部更新：合并字段、null 清掉、非法 label / ring 抛错、不改原对象
{
  const a = B.mergeCities({}, { chengdu: { color: '#b8432f', value: 28 } });
  const b = B.mergeCities(a, { chengdu: { ring: 'select' }, ye: { color: '#3f5f8a' } });
  assert.deepEqual(b.chengdu, { color: '#b8432f', value: 28, ring: 'select' });
  assert.equal(a.chengdu.ring, undefined);
  assert.equal(B.mergeCities(b, { ye: null }).ye, undefined);
  assert.throws(() => B.mergeCities(b, { ye: { label: 'hot' } }), /label/);
  assert.throws(() => B.mergeCities(b, { ye: { ring: 'glow' } }), /ring/);
}

// 城池圈：没给 color 的不画；半径随 value 增长；ring 决定描边
{
  const fc = B.cityFeatures(sanguo.sites, { chengdu: { color: '#b8432f', value: 25, ring: 'select' }, ye: { color: '#3f5f8a' }, wan: { value: 9 } });
  assert.equal(fc.features.length, 2);
  const cd = fc.features.find((f) => f.properties.id === 'chengdu').properties;
  const ye = fc.features.find((f) => f.properties.id === 'ye').properties;
  assert.equal(cd.r, 7 + 5 * 2.2);
  assert.equal(ye.r, 7);
  assert.equal(cd.stroke, B.RINGS.select.color);
  assert.deepEqual(fc.features[0].geometry.coordinates, byId[fc.features[0].properties.id].lngLat);
}

// 连线：style 回调决定颜色 / 粗细 / 隐藏，缺省中性色
{
  const fc = B.linkFeatures(byId, sanguo.links, (a, b) => (a === 'changan' ? { color: '#3f5f8a', width: 3 } : b === 'chengdu' ? { hidden: true } : null));
  assert.equal(fc.features.length, sanguo.links.length - 1);
  const ca = fc.features.find((f) => f.properties.a === 'changan' && f.properties.b === 'luoyang').properties;
  assert.deepEqual([ca.color, ca.w], ['#3f5f8a', 3]);
  assert.equal(fc.features.find((f) => f.properties.a === 'ye').properties.color, B.DEFAULTS.neutral);
}

// 点选：取半径内最近的，超出返回 null
{
  const pts = [{ id: 'a', x: 100, y: 100 }, { id: 'b', x: 120, y: 100 }];
  assert.equal(B.nearestSite(pts, { x: 112, y: 101 }, 28), 'b');
  assert.equal(B.nearestSite(pts, { x: 104, y: 99 }, 28), 'a');
  assert.equal(B.nearestSite(pts, { x: 300, y: 300 }, 28), null);
}

// 生命周期与交互回归：destroy 清理 RO / badge Marker / march，重叠 march 取消旧定时器，mousemove 去重 pickAt，空/未知 id 防护
{
  const vm = await import('node:vm');
  const boardSrc = readFileSync(join(here, 'mapstage-board.js'), 'utf8');
  const MS = require('./mapstage-story.js');

  const roInstances = [];
  const markerInstances = [];
  let rafIdSeq = 0;
  const rafCallbacks = new Map();
  const cancelledRafs = [];
  let nowMs = 0;

  class FakeRO {
    constructor(cb) { this.cb = cb; this.observed = null; this.disconnected = false; roInstances.push(this); }
    observe(el) { this.observed = el; }
    disconnect() { this.disconnected = true; }
  }
  class FakeMarker {
    constructor(opts) { this.opts = opts; this.removed = false; markerInstances.push(this); }
    setLngLat(ll) { this.lngLat = ll; return this; }
    addTo() { return this; }
    remove() { this.removed = true; }
  }

  let projectCalls = 0;
  let easeToCalls = [];
  let stageDestroyed = false;
  const mapListeners = {};
  const sources = {};
  const canvas = { style: { cursor: '' } };
  const container = { clientWidth: 1200, clientHeight: 800 };

  const fakeMap = {
    resize() {},
    dragRotate: { disable() {} },
    touchZoomRotate: { disableRotation() {} },
    addSource(id, spec) {
      sources[id] = { data: spec.data, setData(d) { this.data = d; } };
    },
    getSource(id) { return sources[id]; },
    addLayer() {},
    getContainer() { return container; },
    getCanvas() { return canvas; },
    getBearing() { return 0; },
    getZoom() { return 5; },
    project(lngLat) {
      projectCalls += 1;
      return { x: (lngLat[0] - 100) * 10, y: (40 - lngLat[1]) * 10 };
    },
    on(type, fn) { (mapListeners[type] ||= []).push(fn); },
    emit(type, ev) { (mapListeners[type] || []).forEach((fn) => fn(ev)); },
    easeTo(o) { easeToCalls.push(o); },
  };

  const makeLabelEl = () => ({ attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } });
  const fakeStage = {
    map: fakeMap,
    labels: Object.fromEntries(sanguo.sites.map((s) => [s.id, makeLabelEl()])),
    destroy() { stageDestroyed = true; },
  };

  const ctx = {
    console,
    setTimeout,
    clearTimeout,
    Promise,
    performance: { now: () => nowMs },
    requestAnimationFrame(cb) {
      const id = ++rafIdSeq;
      rafCallbacks.set(id, cb);
      return id;
    },
    cancelAnimationFrame(id) {
      cancelledRafs.push(id);
      rafCallbacks.delete(id);
    },
    ResizeObserver: FakeRO,
    document: {
      createElement() { return { className: '', style: {}, textContent: '' }; },
    },
    maplibregl: { Marker: FakeMarker },
    MapStage: Object.assign({}, MS, {
      mount() { return Promise.resolve(fakeStage); },
    }),
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.runInNewContext(boardSrc, ctx);

  const board = await ctx.MapStageBoard.create(container, { sites: sanguo.sites, links: sanguo.links });
  assert.equal(roInstances.length, 1);
  assert.equal(roInstances[0].observed, container);

  // 1) mousemove 只调一次 pickAt（map.project 次数 === sites.length，不是 2 * sites.length）
  const hovered = [];
  board.on('hover', (ev) => hovered.push(ev.id));
  projectCalls = 0;
  const cdPt = fakeMap.project(byId.chengdu.lngLat);
  projectCalls = 0;
  fakeMap.emit('mousemove', { point: cdPt, lngLat: byId.chengdu.lngLat });
  assert.equal(hovered.length, 1);
  assert.equal(hovered[0], 'chengdu');
  assert.equal(projectCalls, sanguo.sites.length, 'mousemove must call pickAt once, not twice');

  // 2) 空数组 / 未知 site ID 防护（fit / focus / march 均不抛错）
  easeToCalls = [];
  board.fit([]);
  board.fit(['ghost-a', 'ghost-b']);
  board.focus('ghost-a');
  assert.equal(easeToCalls.length, 0, 'unknown/empty fit and focus do not move map');
  board.fit(['chengdu', 'ghost-a']);
  assert.equal(easeToCalls.length, 1, 'mixed valid + unknown fit filters to valid sites');
  await board.march('ghost-a', 'chengdu');
  await board.march('chengdu', 'ghost-a');

  // 3) 重叠 march() 取消前一次 hold 定时器，防止提前清空 board-fx
  const m1 = board.march('chengdu', 'changan', { ms: 0, hold: 40 });
  // 运行第一次 march 的首帧，使其进入 40ms hold timer
  const firstRafId = Array.from(rafCallbacks.keys())[0];
  const firstCb = rafCallbacks.get(firstRafId);
  rafCallbacks.delete(firstRafId);
  firstCb(0);
  assert.equal(sources['board-fx'].data.type, 'Feature', 'first march drew line');

  // 在第一个 hold 定时器到期前启动第二个 march
  nowMs = 10;
  const m2 = board.march('ye', 'luoyang', { ms: 500, hold: 100 });
  await m1; // 第一个 promise 应被干净 resolve
  // 运行第二个 march 的一帧（未完成）
  const secondRafId = Array.from(rafCallbacks.keys())[0];
  const secondCb = rafCallbacks.get(secondRafId);
  rafCallbacks.delete(secondRafId);
  secondCb(110);
  assert.equal(sources['board-fx'].data.type, 'Feature', 'second march drew line');

  // 等 60ms（超过第一个 march 的 40ms hold），确认 board-fx 没被旧定时器清空！
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(sources['board-fx'].data.type, 'Feature', 'prior march timer was cancelled and did not clear board-fx');

  // 4) badge Marker 与 ResizeObserver、march rAF 在 destroy() 时全部释放
  board.setCities({ chengdu: { color: '#b8432f', badge: 12 }, ye: { color: '#3f5f8a', badge: 8 } });
  assert.equal(markerInstances.length, 2);
  assert.ok(rafCallbacks.size > 0, 'second march has pending rAF');

  board.destroy();
  await m2; // destroy 后未完成的 march promise 也干净结束
  assert.equal(roInstances[0].disconnected, true, 'ResizeObserver disconnected');
  assert.ok(markerInstances.every((m) => m.removed), 'all badge markers removed');
  assert.ok(cancelledRafs.length > 0, 'pending march rAF cancelled');
  assert.equal(stageDestroyed, true, 'stage.destroy() called');
}

console.log('mapstage-board ok');
