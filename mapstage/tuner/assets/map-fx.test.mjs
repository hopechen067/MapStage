import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const fx = require(join(dirname(fileURLToPath(import.meta.url)), 'map-fx.js'));

assert.equal(fx.quantizeTerrain(1.62), 1.6);
assert.equal(fx.quantizeTerrain(1.61), 1.6);
assert.equal(fx.quantizeTerrain(0.82), 0.8);
assert.equal(fx.quantizeTerrain(-1), 0);

assert.equal(fx.budgetTerrainEx(1.6, 4.2, 20), 1.6);
assert.equal(fx.budgetTerrainEx(1.6, 6.2, 40), 1.2);
assert.equal(fx.budgetTerrainEx(1.6, 8.1, 30), 0.8);
assert.equal(fx.budgetTerrainEx(1.6, 5, 52), 0.8);

const path = fx.samplePath(
  { center: [100, 38], zoom: 5, pitch: 20, bearing: 0 },
  { center: [102, 39], zoom: 7, pitch: 40, bearing: 10 },
  5
);
assert.equal(path.length, 5);
assert.deepEqual(path[0].center, [100, 38]);
assert.deepEqual(path[4].center, [102, 39]);

const style = {
  layers: [
    { id: 'satellite', type: 'raster', paint: { 'raster-opacity': 0.5 } },
    { id: 'hillshade', type: 'hillshade', paint: {} },
  ],
};
fx.applyRasterFadeDuration(style, 0);
assert.equal(style.layers[0].paint['raster-fade-duration'], 0);
assert.equal(style.layers[1].paint['raster-fade-duration'], undefined);

const rec = fx.mapOptions('record');
assert.equal(rec.pixelRatio, 1);
assert.equal(rec.fadeDuration, 0);
assert.equal(rec.validateStyle, false);
assert.equal(rec.refreshExpiredTiles, false);
assert.equal(rec.renderWorldCopies, false);
assert.equal(rec.maxTileCacheZoomLevels, 12);
assert.equal(rec.collectResourceTiming, false);

const tun = fx.mapOptions('tuner');
assert.equal(tun.pixelRatio, undefined);
assert.equal(tun.fadeDuration, 300);
assert.equal(tun.maxTileCacheZoomLevels, 12);
assert.equal(fx.createAntiqueMap, fx.createMap);

const cfgCalls = { parallel: 0, workers: 0 };
const fakeGl = {
  Map: function MapCtor(opts) {
    this.opts = opts;
  },
  setMaxParallelImageRequests: function (n) {
    cfgCalls.parallel = n;
  },
  getWorkerCount: function () {
    return 1;
  },
  setWorkerCount: function (n) {
    cfgCalls.workers = n;
  },
};
fx.createMap(fakeGl, {
  container: 'map',
  style: { version: 8, sources: {}, layers: [] },
  camera: { center: [104, 35], zoom: 4 },
});
assert.equal(cfgCalls.parallel, 32);
assert.ok(cfgCalls.workers >= 2);

const tunedCalls = { parallel: 0, workers: 0, mapOptions: null };
const tunedGl = {
  Map: function MapCtor(opts) {
    tunedCalls.mapOptions = opts;
  },
  setMaxParallelImageRequests: function (n) {
    tunedCalls.parallel = n;
  },
  getWorkerCount: function () {
    return 6;
  },
  setWorkerCount: function (n) {
    tunedCalls.workers = n;
  },
};
fx.createMap(tunedGl, {
  container: 'map',
  style: { version: 8, sources: {}, layers: [] },
  camera: { center: [104, 35], zoom: 4 },
  runtimeOptions: { workerCount: 1, maxParallelImageRequests: 16 },
  mapOptions: { maxTileCacheZoomLevels: 5 },
});
assert.equal(tunedCalls.parallel, 16);
assert.equal(tunedCalls.workers, 1);
assert.equal(tunedCalls.mapOptions.maxTileCacheZoomLevels, 5);

let lodClass = '';
const lodMap = {
  getLayer: function () {
    return { id: 'river-l3' };
  },
  getLayoutProperty: function () {
    return 'visible';
  },
  setLayoutProperty: function () {},
  getContainer: function () {
    return {
      classList: {
        add: function (c) {
          lodClass = c;
        },
        remove: function () {
          lodClass = '';
        },
      },
    };
  },
};
fx.setMotionLod(lodMap, true);
assert.equal(lodClass, 'antique-lod-labels');
assert.equal(lodMap.__antiqueMotionLod, true);
fx.setMotionLod(lodMap, false);
assert.equal(lodClass, '');

const styled = { version: 8, sources: {}, layers: [] };
fx.enableStyleTerrain(styled, { sourceId: 'terrain', exaggeration: 1.6 });
assert.equal(styled.terrain.source, 'terrain');
assert.equal(styled.terrain.exaggeration, 1.6);
assert.ok(styled.sky, 'style.sky must exist so pitched views get a horizon');

let setCount = 0;
const fakeMap = {
  __antiqueSetTerrainCount: 0,
  getZoom: function () { return 4; },
  getPitch: function () { return 20; },
  getTerrain: function () { return this._t || null; },
  setTerrain: function (t) {
    setCount += 1;
    this._t = t;
  },
};
fx.setTerrainEx(fakeMap, 'terrain', 1.6);
fx.setTerrainEx(fakeMap, 'terrain', 1.62);
fx.setTerrainEx(fakeMap, 'terrain', 1.6);
assert.equal(setCount, 1, 'duplicate setTerrain must be skipped');
assert.equal(fakeMap.__antiqueSetTerrainCount, 1);
fakeMap.getZoom = function () { return 8.2; };
fakeMap.getPitch = function () { return 52; };
fx.setTerrainEx(fakeMap, 'terrain', 1.66);
assert.equal(fakeMap._t.exaggeration, 0.8);
fx.setTerrainEx(fakeMap, 'terrain', 1.66, { budget: false });
assert.equal(fakeMap._t.exaggeration, 1.65);
fx.flattenTerrain(fakeMap);
fx.flattenTerrain(fakeMap);
assert.equal(setCount, 4, 'flatten once then skip');

let stopN = 0;
let easeN = 0;
const camMap = {
  stop: function () { stopN += 1; },
  easeTo: function () { easeN += 1; },
  once: function () {},
  getLayer: function () { return null; },
};
fx.easeToCamera(camMap, { center: [104, 35], zoom: 4.2 }, 900);
fx.easeToCamera(camMap, { center: [102, 38], zoom: 7 }, 900);
assert.equal(stopN, 2, 'easeToCamera must map.stop() first');
assert.equal(easeN, 2);

const riseSteps = [];
const riseMap = {
  getZoom: function () { return 4.2; },
  getPitch: function () { return 20; },
  getTerrain: function () { return this._t || null; },
  setTerrain: function (t) { this._t = t; },
};
await fx.terrainRise(riseMap, {
  sourceId: 'terrain',
  from: 0,
  to: 1.6,
  durationMs: 80,
  waitIdle: false,
  useTimeout: true,
  onStep: function (ex) { riseSteps.push(ex); },
});
assert.ok(riseSteps.length >= 3, 'terrainRise must emit start/mid/end steps');
assert.equal(riseSteps[0], 0);
assert.equal(riseSteps[riseSteps.length - 1], 1.6);
assert.ok(riseSteps.length <= 22, 'rise must not dump 0.05 steps on a raw clock');

const chinaFeat = {
  type: 'Feature',
  geometry: {
    type: 'Polygon',
    coordinates: [[[70, 18], [136, 18], [136, 54], [70, 54], [70, 18]]],
  },
};
const chinaBox = fx.featureBbox(chinaFeat);
assert.deepEqual(chinaBox, [70, 18, 136, 54]);
const cityBox = fx.featureBbox({
  type: 'Polygon',
  coordinates: [[[100.4, 38.9], [100.5, 38.9], [100.5, 39.0], [100.4, 39.0], [100.4, 38.9]]],
});
assert.ok(cityBox[2] - cityBox[0] < 0.2);
let camBounds = null;
const fakeCamMap = {
  cameraForBounds: function (b, o) {
    camBounds = { b: b, o: o };
    return { center: { lng: 103, lat: 36 }, zoom: 5.1, pitch: o.pitch, bearing: o.bearing };
  },
};
const countryCam = fx.reliefCameraForFeature(fakeCamMap, chinaFeat);
assert.equal(countryCam.zoom, 5.1);
assert.equal(countryCam.pitch, 48);
assert.ok(camBounds.o.maxZoom <= 6.2);
const cityCam = fx.reliefCameraForFeature(fakeCamMap, {
  type: 'Feature',
  geometry: { type: 'Polygon', coordinates: [[[100.4, 38.9], [100.5, 38.9], [100.5, 39.0], [100.4, 39.0], [100.4, 38.9]]] },
});
assert.equal(cityCam.pitch, 66);

// ── Phase 0 regressions: map-fx.js ──────────────────────────

// 1) samplePath: shortest angular bearing interpolation
{
  const arcPos = fx.samplePath(
    { center: [100, 38], zoom: 5, pitch: 20, bearing: 170 },
    { center: [102, 39], zoom: 7, pitch: 40, bearing: -170 },
    5
  );
  assert.deepEqual(
    arcPos.map((c) => c.bearing),
    [170, 175, 180, -175, -170],
    '170 -> -170 takes +20° arc across 180°'
  );
  const arcNeg = fx.samplePath(
    { center: [100, 38], zoom: 5, bearing: -170 },
    { center: [102, 39], zoom: 7, bearing: 170 },
    5
  );
  assert.deepEqual(
    arcNeg.map((c) => c.bearing),
    [-170, -175, -180, 175, 170],
    '-170 -> 170 takes -20° arc across -180°'
  );
  const arc360 = fx.samplePath(
    { center: [100, 38], zoom: 5, bearing: 350 },
    { center: [102, 39], zoom: 7, bearing: 10 },
    3
  );
  assert.deepEqual(arc360.map((c) => c.bearing), [-10, 0, 10]);
}

// 2) setMotionLod(map, true) idempotent: calling twice must not clobber saved __antiqueL3Vis
{
  let curVis = 'visible';
  const idempMap = {
    getLayer: () => ({ id: 'river-l3' }),
    getLayoutProperty: () => curVis,
    setLayoutProperty: (_id, _prop, val) => { curVis = val; },
    getContainer: () => ({ classList: { add() {}, remove() {} } }),
  };
  fx.setMotionLod(idempMap, true);
  assert.equal(curVis, 'none');
  assert.equal(idempMap.__antiqueL3Vis, 'visible');
  fx.setMotionLod(idempMap, true);
  assert.equal(idempMap.__antiqueL3Vis, 'visible', 'second setMotionLod(true) must not clobber saved visibility');
  fx.setMotionLod(idempMap, false);
  assert.equal(curVis, 'visible', 'setMotionLod(false) restores original visibility');
  assert.equal(idempMap.__antiqueL3Vis, null);
  // After manual hide, a new cycle preserves 'none'
  curVis = 'none';
  fx.setMotionLod(idempMap, true);
  assert.equal(idempMap.__antiqueL3Vis, 'none');
  fx.setMotionLod(idempMap, false);
  assert.equal(curVis, 'none');
}

// 3) easeToCamera: attaches moveend BEFORE easeTo so synchronous duration:0 restores LOD
{
  let vis = 'visible';
  let hasLodClass = false;
  const moveendHandlers = [];
  const syncEaseMap = {
    stop() {},
    getLayer: () => ({ id: 'river-l3' }),
    getLayoutProperty: () => vis,
    setLayoutProperty: (_id, _prop, val) => { vis = val; },
    getContainer: () => ({
      classList: {
        add: () => { hasLodClass = true; },
        remove: () => { hasLodClass = false; },
      },
    }),
    once(ev, fn) { if (ev === 'moveend') moveendHandlers.push(fn); },
    easeTo(opts) {
      if (opts.duration === 0) {
        while (moveendHandlers.length) moveendHandlers.shift()();
      }
    },
  };
  fx.easeToCamera(syncEaseMap, { center: [104, 35], zoom: 5 }, 0);
  assert.equal(syncEaseMap.__antiqueMotionLod, false, 'duration:0 must clear motion LOD');
  assert.equal(vis, 'visible', 'duration:0 must restore river-l3 visibility');
  assert.equal(hasLodClass, false, 'duration:0 must remove LOD label class');
}

// 4) waitIdle({ force: true }) clears 80ms fallback timeout inside finish()
{
  let loadedPolls = 0;
  const idleListeners = [];
  const fastMap = {
    loaded() { loadedPolls += 1; return true; },
    areTilesLoaded() { return true; },
    once(ev, fn) { if (ev === 'idle') idleListeners.push(fn); },
    off(ev, fn) {
      const i = idleListeners.indexOf(fn);
      if (i >= 0) idleListeners.splice(i, 1);
    },
  };
  const p = fx.waitIdle(fastMap, { force: true, timeoutMs: 500 });
  const pollsBeforeIdle = loadedPolls;
  idleListeners.shift()();
  const res = await p;
  assert.deepEqual(res, { ok: true, reason: 'idle' });
  await new Promise((r) => setTimeout(r, 110));
  assert.equal(loadedPolls, pollsBeforeIdle, '80ms fallback timeout was cleared on idle finish');
}

// 5) createMap does not mutate caller opts.style in place
{
  const callerStyle = {
    version: 8,
    sources: { sat: { type: 'raster' } },
    layers: [
      { id: 'satellite', type: 'raster', paint: { 'raster-opacity': 0.7 } },
      { id: 'bg', type: 'background', paint: { 'background-color': '#000' } },
    ],
  };
  const snapshot = JSON.stringify(callerStyle);
  let receivedStyle = null;
  const spyGl = {
    Map: function MapCtor(opts) { receivedStyle = opts.style; },
  };
  fx.createMap(spyGl, {
    container: 'map',
    style: callerStyle,
    camera: { center: [104, 35], zoom: 4 },
    terrain: { sourceId: 'terrain', exaggeration: 1.4 },
  });
  assert.equal(JSON.stringify(callerStyle), snapshot, 'caller opts.style must not be mutated in place');
  assert.equal(callerStyle.terrain, undefined);
  assert.equal(callerStyle.sky, undefined);
  assert.equal(callerStyle.layers[0].paint['raster-fade-duration'], undefined);
  assert.equal(receivedStyle.layers[0].paint['raster-fade-duration'], 0);
  assert.deepEqual(receivedStyle.terrain, { source: 'terrain', exaggeration: 1.4 });
  assert.ok(receivedStyle.sky);
}

// ── Phase 0 regressions: terrain-island.js ──────────────────
{
  const { readFileSync } = await import('node:fs');
  const vm = await import('node:vm');
  const here = dirname(fileURLToPath(import.meta.url));
  const isolateSrc = readFileSync(join(here, 'region-isolate.js'), 'utf8');
  const islandSrc = readFileSync(join(here, 'terrain-island.js'), 'utf8');

  const ctx = { console };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  ctx.__ANTIQUE_TERRAIN_CLIP_PATCH = true;
  ctx.document = {
    createElement() {
      return {
        width: 0,
        height: 0,
        getContext() {
          return {
            fillStyle: '',
            fillRect() {},
            beginPath() {},
            moveTo() {},
            lineTo() {},
            closePath() {},
            fill() {},
            getImageData(_x, _y, w, h) {
              return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
            },
          };
        },
      };
    },
  };
  vm.runInNewContext(isolateSrc + '\n' + islandSrc, ctx);
  const Island = ctx.AntiqueTerrainIsland;

  // 1) uploadTexture saves & restores UNPACK_FLIP_Y_WEBGL and TEXTURE_2D binding (normal + error)
  const prevTex = { id: 'prev-tex' };
  const deleted = [];
  let flipState = true;
  let boundTex = prevTex;
  let flipDuringUpload = null;
  let texSeq = 0;
  function makeMockGl(throwOnUpload = false) {
    return {
      TEXTURE_2D: 0x0de1,
      TEXTURE_BINDING_2D: 0x8069,
      UNPACK_FLIP_Y_WEBGL: 0x9240,
      TEXTURE_MIN_FILTER: 0x2801,
      TEXTURE_MAG_FILTER: 0x2800,
      TEXTURE_WRAP_S: 0x2802,
      TEXTURE_WRAP_T: 0x2803,
      LINEAR: 0x2601,
      CLAMP_TO_EDGE: 0x812f,
      RGBA: 0x1908,
      UNSIGNED_BYTE: 0x1401,
      getParameter(p) {
        if (p === this.TEXTURE_BINDING_2D) return boundTex;
        if (p === this.UNPACK_FLIP_Y_WEBGL) return flipState;
        return null;
      },
      createTexture() { return { id: 'tex-' + (++texSeq) }; },
      bindTexture(_target, t) { boundTex = t; },
      pixelStorei(p, v) { if (p === this.UNPACK_FLIP_Y_WEBGL) flipState = v; },
      texParameteri() {},
      texImage2D() {
        flipDuringUpload = flipState;
        if (throwOnUpload) throw new Error('upload failed');
      },
      deleteTexture(t) { deleted.push(t); },
    };
  }
  const gl = makeMockGl(false);
  const uploaded = Island.uploadTexture(gl, { width: 4, height: 4 });
  assert.equal(flipDuringUpload, 0, 'UNPACK_FLIP_Y_WEBGL set to 0 during upload');
  assert.equal(flipState, true, 'UNPACK_FLIP_Y_WEBGL restored after upload');
  assert.equal(boundTex, prevTex, 'TEXTURE_2D binding restored after upload');
  assert.ok(uploaded);

  const glThrow = makeMockGl(true);
  assert.throws(() => Island.uploadTexture(glThrow, { width: 4, height: 4 }), /upload failed/);
  assert.equal(flipState, true, 'UNPACK_FLIP_Y_WEBGL restored even when texImage2D throws');
  assert.equal(boundTex, prevTex, 'TEXTURE_2D binding restored even when texImage2D throws');
  assert.equal(deleted.length, 1, 'failed texture deleted on upload error');

  // 2) setClip registers one-time map.once('remove') hook that frees GPU/RAM buffers on map removal
  deleted.length = 0;
  const feat = {
    type: 'Feature',
    properties: { id: 'test-island' },
    geometry: {
      type: 'Polygon',
      coordinates: [[[115, 39], [117, 39], [117, 41], [115, 41], [115, 39]]],
    },
  };
  let removeHandlers = [];
  const mockMap = {
    painter: { context: { gl }, terrain: { meshSize: 128, _meshCache: {} } },
    getZoom: () => 6,
    getPitch: () => 20,
    getCenter: () => ({ lng: 116, lat: 40 }),
    getCanvas: () => ({ clientWidth: 1280, clientHeight: 720 }),
    once(ev, fn) { if (ev === 'remove') removeHandlers.push(fn); },
    off(ev, fn) { if (ev === 'remove') removeHandlers = removeHandlers.filter((f) => f !== fn); },
    triggerRepaint() {},
  };
  const r1 = Island.setClip(mockMap, feat);
  assert.equal(r1.ok, true);
  assert.equal(r1.enabled, true);
  assert.equal(removeHandlers.length, 1, 'setClip registers one remove listener');
  // Calling setClip repeatedly must not register duplicate remove listeners
  Island.setClip(mockMap, feat, { force: true });
  assert.equal(removeHandlers.length, 1, 'repeated setClip does not duplicate remove listener');
  assert.ok(ctx.__antiqueTerrainClip.texture);
  assert.ok(ctx.__antiqueTerrainClip._image);

  const activeTex = ctx.__antiqueTerrainClip.texture;
  // Simulate map.remove() without explicit clearClip(map)
  removeHandlers.shift()();
  assert.equal(ctx.__antiqueTerrainClip.enabled, false, 'remove hook disables clip');
  assert.equal(ctx.__antiqueTerrainClip.texture, null, 'remove hook clears texture ref');
  assert.equal(ctx.__antiqueTerrainClip._image, null, 'remove hook clears _image buffer');
  assert.equal(ctx.__antiqueTerrainClip._sat, null, 'remove hook clears _sat buffer');
  assert.ok(deleted.includes(activeTex), 'remove hook deletes active WebGL texture');
}

console.log('map-fx.test.mjs ok');
