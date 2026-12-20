import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const VP = require('./vector-paint.js');
const Look = require('./mapstage-look.js');
const TV = require('./tuner-vector.js');
const params = require('./tuner-params.js');

// ---- tuner-vector.js delegates all pure look/basemap/night helpers to mapstage-look.js ----
for (const k of [
  'SKIP_COLOR_KEYS', 'RELIEF_ID', 'BASEMAP_STYLES', 'LIGHT_IDS', 'lightsParts',
  'NIGHT_LAYER_ID', 'NIGHT_SOURCE_ID', 'nightLayerSpec', 'equirectToMercator',
  'glowOpacity', 'resolveNightConfig', 'mercatorRowLat', 'equirectRowForLat',
  'nightSourceSpec', 'applyBasemapParams', 'effectivePaint', 'effectiveStops',
  'colorRows', 'baseParts',
]) {
  assert.strictEqual(TV[k], Look[k], 'tuner-vector.' + k + ' delegates directly to mapstage-look.' + k);
}

const tileCfg = {
  terrain: {
    enabled: true,
    tiles: ['https://example.test/terrarium/{z}/{x}/{y}.png'],
    tileSize: 256,
    maxzoom: 15,
    encoding: 'terrarium',
  },
};

// ---- normalizeVector：默认全关，坏输入被清掉 ----
const d = params.DEFAULT_PARAMS.vector;
assert.equal(d.relief, false);
assert.equal(d.landcover, false);
assert.equal(d.contour, false);
assert.equal(d.paint, null);
assert.equal(d.elevStops, null);

const n = params.normalizeVector({
  relief: true,
  contour: 'yes',
  reliefOpacity: 7,
  paint: { wood: '#ABCDEF', grass: 'red', __proto__: { x: 1 }, constructor: '#000000' },
  elevStops: [
    { h: 100, color: '#111111', label: 'b' },
    { h: 0, color: '#222222' },
    { h: 100, color: '#333333' },
    { h: 'x', color: '#444444' },
    { h: 5, color: 'blue' },
  ],
});
assert.equal(n.relief, true);
assert.equal(n.contour, false, 'non-boolean switch ignored');
assert.equal(n.reliefOpacity, 1, 'opacity clamped to 1');
assert.deepEqual(n.paint, { wood: '#abcdef' }, 'only valid hex colors survive');
assert.deepEqual(
  n.elevStops.map((s) => s.h),
  [0, 100],
  'stops sorted, duplicates and junk dropped'
);
assert.equal(params.normalizeVector(null).relief, false);
assert.equal(params.normalizeVector({ elevStops: [{ h: 1, color: '#000000' }] }).elevStops, null, 'one stop is not a ramp');

// ---- mergeParams 带 vector 往返；旧预设没有该块 ----
const merged = params.mergeParams(params.DEFAULT_PARAMS, { vector: { landcover: true } });
assert.equal(merged.vector.landcover, true);
assert.equal(params.mergeParams(params.DEFAULT_PARAMS, {}).vector.landcover, false);
assert.equal(params.DEFAULT_PARAMS.vector.landcover, false, 'mergeParams does not mutate the base');

// ---- 色值行：不含境界 / 建筑 / 由水系面板驱动的水系色 ----
const keys = TV.colorRows(VP).map((f) => f.key);
['boundary', 'boundaryProvince', 'building', 'waterway', 'waterRiver'].forEach((k) =>
  assert.ok(!keys.includes(k), k + ' hidden from Studio color list')
);
['wood', 'waterOcean', 'highway', 'rail'].forEach((k) => assert.ok(keys.includes(k), k + ' shown'));

// ---- 生效配色：自定义 > 皮肤 > 默认 ----
const skin = VP.SKINS[1] || VP.SKINS[0];
assert.equal(TV.effectivePaint(VP, { paint: null }, skin.id).wood, VP.normalizePaint(skin.paint).wood);
assert.equal(TV.effectivePaint(VP, { paint: { wood: '#010203' } }, skin.id).wood, '#010203');
assert.equal(TV.effectivePaint(VP, null, '').wood, VP.normalizePaint(VP.DEFAULT_PAINT).wood);

// ---- baseParts：relief + 地表层，无境界线，开关只改 visibility ----
function parts(over) {
  const p = JSON.parse(JSON.stringify(params.DEFAULT_PARAMS));
  Object.assign(p.vector, over || {});
  return TV.baseParts(VP, tileCfg, p);
}
const off = parts();
const ids = off.layers.map((l) => l.id);
assert.equal(ids[0], 'vl-relief', 'relief first');
VP.LANDCOVER_NATIVE_IDS.forEach((id) => assert.ok(ids.includes(id), id + ' present'));
assert.ok(!ids.some((id) => /boundary|building|-far$|polar|hillshade/.test(id)), 'no boundary / far / building layers: ' + ids.join());
assert.ok(off.layers.every((l) => l.layout.visibility === 'none'), 'all hidden by default');
assert.ok(off.sources.terrainVisual && off.sources.openmaptiles, 'sources provided');
assert.equal(off.sources.terrainVisual.type, 'raster-dem');

const on = parts({ relief: true, landcover: true, reliefOpacity: 0.4 });
const relief = on.layers.find((l) => l.id === 'vl-relief');
assert.equal(relief.layout.visibility, 'visible');
assert.equal(relief.paint['color-relief-opacity'], 0.4);
assert.equal(relief.paint['color-relief-color'][0], 'interpolate');
assert.equal(on.layers.find((l) => l.id === 'vl-wood').layout.visibility, 'visible');

const customStops = [
  { h: 0, color: '#000000', label: 'a' },
  { h: 1000, color: '#ffffff', label: 'b' },
];
const custom = parts({ relief: true, elevStops: customStops });
assert.deepEqual(
  custom.layers[0].paint['color-relief-color'],
  ['interpolate', ['linear'], ['elevation'], 0, '#000000', 1000, '#ffffff']
);

// 地球投影：设色不画（与 vector-layers 页一致）
const globeParams = JSON.parse(JSON.stringify(params.DEFAULT_PARAMS));
globeParams.ui.viewMode = 'globe';
globeParams.vector.relief = true;
assert.equal(
  TV.baseParts(VP, tileCfg, globeParams).layers[0].layout.visibility,
  'none',
  'relief hidden on globe'
);

// 没有 DEM 时不凭空生成视觉 DEM / relief
const noDem = TV.baseParts(VP, { terrain: { enabled: false } }, JSON.parse(JSON.stringify(params.DEFAULT_PARAMS)));
assert.ok(!noDem.sources.terrainVisual && !noDem.layers.some((l) => l.id === 'vl-relief'));


// 底图样式：色阶升序且覆盖海与海岸，山影强度不超 MapLibre 上限，皮肤存在
TV.BASEMAP_STYLES.forEach((style) => {
  assert.ok(VP.SKINS.some((sk) => sk.id === style.skinId), style.id + ' skin exists');
  assert.ok(style.hillshade.exaggeration <= 1, style.id + ' hillshade within cap');
  if (!style.stops) return;
  const hs = style.stops.map((s) => s[0]);
  assert.ok(hs.every((h, i) => i === 0 || h > hs[i - 1]), style.id + ' stops ascend');
  assert.ok(hs[0] < 0 && hs.includes(0), style.id + ' stops cover sea and coast');
});
{
  const p = params.mergeParams(params.DEFAULT_PARAMS, {});
  const style = TV.applyBasemapParams(p, 'ink');
  assert.equal(style.skinId, 'ink');
  assert.equal(p.maplibre.satellite.opacity, 0, 'non-satellite basemap hides satellite');
  assert.equal(p.vector.relief, true);
  assert.equal(p.vector.elevStops[0].h, -4000);
  assert.equal(p.ui.basemapId, 'ink');
  assert.equal(params.mergeParams(params.DEFAULT_PARAMS, { vector: p.vector }).vector.elevStops.length, p.vector.elevStops.length, 'style stops survive normalizeVector');
  TV.applyBasemapParams(p, 'satellite');
  assert.equal(p.vector.relief, false);
  assert.equal(p.vector.elevStops, null);
  assert.equal(p.maplibre.satellite.opacity, 0.7);
  assert.equal(TV.applyBasemapParams(p, 'nope'), null);
}
// 夜景：开灯、关普通路网；切回其他样式灯光关闭、路网恢复
{
  const p = params.mergeParams(params.DEFAULT_PARAMS, {});
  assert.equal(p.vector.lights, false, 'lights default off');
  TV.applyBasemapParams(p, 'nightlights');
  assert.equal(p.vector.lights, true);
  assert.equal(p.ui.showRoads, false);
  assert.equal(params.mergeParams(params.DEFAULT_PARAMS, { vector: p.vector }).vector.lights, true, 'lights survives normalizeVector');
  const lp = TV.lightsParts(VP, p);
  assert.deepEqual(lp.layers.map((l) => l.id), TV.LIGHT_IDS);
  assert.ok(lp.layers.every((l) => l.source === VP.SOURCE_ID && l.layout.visibility === 'visible'));
  TV.applyBasemapParams(p, 'atlas');
  assert.equal(p.vector.lights, false);
  assert.equal(p.ui.showRoads, true);
  assert.ok(TV.lightsParts(VP, p).layers.every((l) => l.layout.visibility === 'none'));
}
// 真实夜光：配置解析、墨卡托重投影行映射、夜景样式开关
{
  const def = TV.resolveNightConfig(undefined);
  assert.equal(def.image, 'assets/night-lights.png', 'default night source is the baked GeoNames image');
  assert.deepEqual(def.bounds, [60, -2, 150, 56]);
  assert.deepEqual(TV.nightSourceSpec(def).coordinates, [[60, 56], [150, 56], [150, -2], [60, -2]]);
  const nasa = TV.resolveNightConfig({ image: 'https://x/earth_lights_2048.png' });
  assert.equal(nasa.bounds, null, 'custom image without bounds is reprojected as equirect');
  assert.equal(TV.nightSourceSpec(nasa, 'data:x').coordinates[0][1] > 85, true);
  assert.equal(TV.resolveNightConfig(false), null);
  assert.equal(TV.resolveNightConfig({ enabled: false }), null);
  const tiled = TV.resolveNightConfig({ tiles: ['https://x/{z}/{y}/{x}.png'], image: 'a.png' });
  assert.equal(tiled.image, '', 'tiles win over image');
  assert.equal(TV.nightSourceSpec(tiled).type, 'raster');
  assert.equal(TV.nightSourceSpec(def).type, 'image');
  assert.ok(Math.abs(TV.mercatorRowLat(0, 2048) - 85.05) < 0.2, 'top row near 85N');
  assert.ok(Math.abs(TV.mercatorRowLat(1024, 2048)) < 0.2, 'middle row near equator');
  assert.equal(TV.equirectRowForLat(90, 1024), 0);
  assert.equal(TV.equirectRowForLat(-90, 1024), 1023);
  assert.equal(TV.equirectRowForLat(0, 1024), 512);
  const p = params.mergeParams(params.DEFAULT_PARAMS, {});
  assert.equal(p.vector.nightRaster, false);
  TV.applyBasemapParams(p, 'nightlights');
  assert.equal(p.vector.nightRaster, true);
  assert.equal(p.ui.showWater, false);
  assert.equal(params.mergeParams(params.DEFAULT_PARAMS, { vector: p.vector }).vector.nightRaster, true);
  assert.notEqual(typeof TV.lightsParts(VP, p).layers[2].paint['heatmap-opacity'], 'number', 'glow fades in when raster is on');
  TV.applyBasemapParams(p, 'atlas');
  assert.equal(p.vector.nightRaster, false);
  assert.equal(p.ui.showWater, true);
}

// ---- mount(ctx) 行为回归：夜光失败可重试、destroy 取消 RAF、调色不重建底图栏 / 不逐帧 persist、底图切换只刷一次 ----
{
  function makeEl(tag, id) {
    const attrs = {};
    const listeners = {};
    const classSet = new Set();
    const el = {
      tagName: tag.toUpperCase(),
      id: id || '',
      children: [],
      textContent: '',
      value: '',
      title: '',
      type: '',
      _innerHtmlSets: 0,
      get className() { return Array.from(classSet).join(' '); },
      set className(v) {
        classSet.clear();
        String(v || '').split(/\s+/).filter(Boolean).forEach((c) => classSet.add(c));
      },
      classList: {
        contains(c) { return classSet.has(c); },
        toggle(c, force) {
          const on = force === undefined ? !classSet.has(c) : !!force;
          if (on) classSet.add(c);
          else classSet.delete(c);
          return on;
        },
      },
      get innerHTML() { return ''; },
      set innerHTML(v) {
        el._innerHtmlSets += 1;
        if (v === '') el.children = [];
      },
      setAttribute(k, v) { attrs[k] = String(v); },
      getAttribute(k) { return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null; },
      appendChild(child) { el.children.push(child); return child; },
      addEventListener(type, fn) { (listeners[type] || (listeners[type] = [])).push(fn); },
      dispatch(type) { (listeners[type] || []).forEach((fn) => fn({ target: el })); },
    };
    return el;
  }

  function createEnv() {
    const byId = {};
    [
      'basemap-list', 'skin-list', 'color-list', 'elev-list',
      'btn-relief', 'btn-contour', 'btn-landcover', 'btn-lights', 'btn-night-raster',
      'relief-opacity', 'relief-opacity-val', 'btn-vector-reset',
    ].forEach((id) => { byId[id] = makeEl('div', id); });

    const doc = {
      getElementById(id) { return byId[id] || null; },
      createElement(tag) {
        if (tag === 'canvas') {
          return {
            width: 0,
            height: 0,
            getContext() { return { drawImage() {} }; },
            toDataURL() { return 'data:image/jpeg;base64,ok'; },
          };
        }
        return makeEl(tag);
      },
      querySelectorAll(sel) {
        if (sel === '#basemap-list .chip') return byId['basemap-list'].children;
        if (sel === '#skin-list .chip') return byId['skin-list'].children;
        return [];
      },
    };

    const rafQueue = new Map();
    const cancelledRafs = [];
    let nextRaf = 1;
    const timers = new Map();
    let nextTimer = 1;
    const images = [];
    function FakeImage() {
      const inst = { naturalWidth: 4, naturalHeight: 2, onload: null, onerror: null, src: '' };
      images.push(inst);
      return inst;
    }

    const sandbox = {
      document: doc,
      console: { warn() {} },
      Image: FakeImage,
      AntiqueVectorPaint: Object.assign({}, VP, {
        applyVectorPaint() { sandbox._paintCalls += 1; },
        applyElevationRamp() { sandbox._rampCalls += 1; },
      }),
      requestAnimationFrame(cb) {
        const id = nextRaf++;
        rafQueue.set(id, cb);
        return id;
      },
      cancelAnimationFrame(id) {
        cancelledRafs.push(id);
        rafQueue.delete(id);
      },
      setTimeout(cb) {
        const id = nextTimer++;
        timers.set(id, cb);
        return id;
      },
      clearTimeout(id) { timers.delete(id); },
      _paintCalls: 0,
      _rampCalls: 0,
    };
    sandbox.globalThis = sandbox;
    vm.runInNewContext(readFileSync(join(here, 'mapstage-look.js'), 'utf8'), sandbox);
    vm.runInNewContext(readFileSync(join(here, 'tuner-vector.js'), 'utf8'), sandbox);
    assert.strictEqual(sandbox.AntiqueTunerVector.BASEMAP_STYLES, sandbox.MapStageLook.BASEMAP_STYLES, 'browser tuner-vector delegates BASEMAP_STYLES to MapStageLook');
    assert.strictEqual(sandbox.AntiqueTunerVector.effectivePaint, sandbox.MapStageLook.effectivePaint, 'browser tuner-vector delegates effectivePaint to MapStageLook');
    assert.strictEqual(sandbox.AntiqueTunerVector.baseParts, sandbox.MapStageLook.baseParts, 'browser tuner-vector delegates baseParts to MapStageLook');

    const sources = {};
    const layers = { hillshade: { id: 'hillshade' } };
    const map = {
      getSource(id) { return sources[id] || null; },
      addSource(id, spec) { sources[id] = spec; },
      getLayer(id) { return layers[id] || null; },
      addLayer(spec) { layers[spec.id] = spec; },
      getStyle() { return { layers: Object.values(layers) }; },
      setLayoutProperty(id, k, v) {
        if (layers[id]) {
          layers[id].layout = layers[id].layout || {};
          layers[id].layout[k] = v;
        }
      },
      setPaintProperty() {},
    };

    const state = params.mergeParams(params.DEFAULT_PARAMS, {});
    const toasts = [];
    const applySkinCalls = [];
    let persistCalls = 0;
    let afterBasemapCalls = 0;
    let nightLights = TV.resolveNightConfig({ image: 'https://example.test/night.png' });

    const ctl = sandbox.AntiqueTunerVector.mount({
      params: () => state,
      map: () => map,
      isReady: () => true,
      tileConfig: () => ({ nightLights }),
      persist: () => { persistCalls += 1; },
      toast: (msg) => { toasts.push(msg); },
      applySkin: (id, opts) => {
        applySkinCalls.push({ id, opts });
        state.ui.skinId = id;
      },
      afterBasemap: () => { afterBasemapCalls += 1; },
    });

    return {
      byId, sandbox, map, sources, layers, state, ctl, images, toasts, applySkinCalls,
      rafQueue, cancelledRafs, timers,
      getPersistCalls: () => persistCalls,
      getAfterBasemapCalls: () => afterBasemapCalls,
      flushRafs() {
        for (const [id, cb] of Array.from(rafQueue.entries())) {
          rafQueue.delete(id);
          cb();
        }
      },
      flushTimers() {
        for (const [id, cb] of Array.from(timers.entries())) {
          timers.delete(id);
          cb();
        }
      },
    };
  }

  // 1) night-raster transient failure resets to idle and retries cleanly
  {
    const env = createEnv();
    env.state.vector.nightRaster = true;
    env.ctl.applyToMap();
    assert.equal(env.images.length, 1, 'first night raster attempt constructs Image');
    env.images[0].onerror();
    assert.equal(env.toasts.length, 1, 'transient failure toasts once');
    assert.equal(env.layers[TV.NIGHT_LAYER_ID], undefined, 'no night layer added on error');

    // retry when toggled back on / applied again
    env.state.vector.nightRaster = false;
    env.ctl.applyToMap();
    env.state.vector.nightRaster = true;
    env.ctl.applyToMap();
    assert.equal(env.images.length, 2, 'night raster retries after transient error instead of latching failed');
    env.images[1].onload();
    assert.ok(env.sources[TV.NIGHT_SOURCE_ID], 'retry adds nightLights source');
    assert.ok(env.layers[TV.NIGHT_LAYER_ID], 'retry adds night-lights layer');
    env.ctl.destroy();
  }

  // 2) color-picker input avoids #basemap-list rebuild and per-tick persist; updates via RAF & persists on change/debounce
  {
    const env = createEnv();
    env.state.ui.basemapId = 'atlas';
    env.ctl.syncUi();
    const buildsBefore = env.byId['basemap-list']._innerHtmlSets;
    const basemapButtonsBefore = env.byId['basemap-list'].children.slice();
    const atlasBtn = basemapButtonsBefore.find((b) => b.getAttribute('data-basemap') === 'atlas');
    assert.equal(atlasBtn.classList.contains('active'), true, 'atlas basemap chip starts active');

    const elevInputs = env.byId['elev-list'].children.map((row) => row.children[1]);
    for (let k = 0; k < 5; k++) {
      elevInputs[0].value = '#10203' + k;
      elevInputs[0].dispatch('input');
    }
    assert.equal(env.byId['basemap-list']._innerHtmlSets, buildsBefore, '#basemap-list is NOT rebuilt on elev input');
    assert.strictEqual(env.byId['basemap-list'].children[0], basemapButtonsBefore[0], 'basemap button nodes preserved');
    assert.equal(atlasBtn.classList.contains('active'), false, 'atlas chip active class toggled off in-place');
    assert.equal(env.state.ui.basemapId, null, 'customizing elevation stop clears basemapId');
    assert.equal(env.getPersistCalls(), 0, 'ctx.persist is not called synchronously on every elev input tick');
    assert.equal(env.rafQueue.size, 1, 'multiple elev input ticks coalesce into one RAF');
    env.flushRafs();
    assert.equal(env.sandbox._rampCalls, 1, 'RAF flushes elevation ramp once');

    elevInputs[0].dispatch('change');
    assert.equal(env.getPersistCalls(), 1, 'change flushes persist once');
    assert.equal(env.timers.size, 0, 'change clears pending debounce timer');

    // layer color input also debounces persist and persists after debounce timer
    const colorInputs = env.byId['color-list'].children
      .filter((n) => n.className === 'color-row')
      .map((row) => row.children[1]);
    colorInputs[0].value = '#112233';
    colorInputs[0].dispatch('input');
    colorInputs[0].value = '#445566';
    colorInputs[0].dispatch('input');
    assert.equal(env.getPersistCalls(), 1, 'color input does not persist synchronously');
    env.flushTimers();
    assert.equal(env.getPersistCalls(), 2, 'debounced timer persists once after color input settles');
    env.ctl.destroy();
  }

  // 3) destroy() cancels pending rafId and pending debounce timer
  {
    const env = createEnv();
    env.ctl.syncUi();
    const colorInputs = env.byId['color-list'].children
      .filter((n) => n.className === 'color-row')
      .map((row) => row.children[1]);
    colorInputs[0].value = '#abcdef';
    colorInputs[0].dispatch('input');
    assert.equal(env.rafQueue.size, 1, 'RAF pending before destroy');
    const pendingRafId = Array.from(env.rafQueue.keys())[0];
    assert.equal(env.timers.size, 1, 'debounce timer pending before destroy');
    assert.equal(typeof env.ctl.destroy, 'function', 'mount returns destroy()');
    env.ctl.destroy();
    assert.deepEqual(env.cancelledRafs, [pendingRafId], 'destroy cancels pending rafId');
    assert.equal(env.rafQueue.size, 0, 'RAF queue cleared by destroy');
    assert.equal(env.timers.size, 0, 'persist timer cleared by destroy');
  }

  // 4) basemap switch passes skipRefresh/skipMap to ctx.applySkin and rebuilds controls once
  {
    const env = createEnv();
    env.ctl.syncUi();
    const buildsBefore = env.byId['basemap-list']._innerHtmlSets;
    const inkBtn = env.byId['basemap-list'].children.find((b) => b.getAttribute('data-basemap') === 'ink');
    inkBtn.dispatch('click');
    assert.equal(env.applySkinCalls.length, 1);
    assert.equal(env.applySkinCalls[0].id, 'ink');
    assert.equal(env.applySkinCalls[0].opts.skipRefresh, true);
    assert.equal(env.applySkinCalls[0].opts.skipMap, true);
    assert.equal(env.getAfterBasemapCalls(), 1);
    assert.equal(env.byId['basemap-list']._innerHtmlSets, buildsBefore + 1, 'basemap switch rebuilds basemap list exactly once');
    env.ctl.destroy();
  }
}

console.log('tuner-vector.test.mjs ok');
