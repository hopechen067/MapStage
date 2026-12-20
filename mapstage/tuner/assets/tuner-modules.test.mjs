/**
 * tuner-util / tuner-params contract.
 *
 * tuner-app.js destructures these modules at the top of its IIFE; a name the
 * module forgot to export would be `undefined` at runtime and only fail when
 * that code path runs. Check every destructured name, then pin a few pure
 * behaviours the tuner relies on.
 */
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const util = require(join(here, 'tuner-util.js'));
const params = require(join(here, 'tuner-params.js'));
const modules = { AntiqueTunerUtil: util, AntiqueTunerParams: params };

// --- every name tuner-app.js pulls from a module is exported -------------
const app = readFileSync(join(here, 'tuner-app.js'), 'utf8');
const blocks = [...app.matchAll(/const \{([^}]+)\} = window\.(AntiqueTuner\w+);/g)];
assert.equal(blocks.length, 2, 'tuner-app.js destructures util and params');
for (const [, names, global] of blocks) {
  assert.ok(modules[global], 'unknown module ' + global);
  for (const name of names.split(',').map((s) => s.trim()).filter(Boolean)) {
    assert.notEqual(modules[global][name], undefined, global + '.' + name + ' is not exported');
  }
}

// --- index.html loads the modules before the app ---------------------------
const html = readFileSync(join(here, '..', 'index.html'), 'utf8');
const order = [
  'tuner-util.js',
  'tuner-params.js',
  'mapstage-look.js',
  'tuner-isolate.js',
  'tuner-map.js',
  'tuner-vector.js',
  'mapstage-geology.js',
  'mapstage-geology-gl.js',
  'tuner-geology.js',
  'tuner-app.js',
  'tuner-shell.js',
].map((f) => html.indexOf('assets/' + f));
assert.ok(order.every((i) => i > 0), 'index.html loads all tuner modules');
assert.deepEqual(
  order.slice().sort((a, b) => a - b),
  order,
  'util → params → look → isolate → map → vector → geology → app → shell'
);

// --- util ------------------------------------------------------------------
assert.equal(util.clamp(5, 0, 1), 1);
assert.equal(util.round(1.23456), 1.23);
assert.equal(util.round(1.23456, 3), 1.235);
assert.deepEqual(util.parseColor('rgba(201, 160, 106, 0.5)'), { hex: '#c9a06a', a: 0.5 });
assert.equal(util.toRgba('#c9a06a', 0.5), 'rgba(201,160,106,0.5)');
const cam = { camera: { center: [104, 35.5], zoom: 4, pitch: 0, bearing: 0 } };
util.setByPath(cam, 'camera.centerLat', 36);
assert.equal(util.getByPath(cam, 'camera.centerLat'), 36);
// ui.* controls (拆出侧面色) read and write params.ui
const withUi = { ui: { islandSideColor: '#6d4a36' } };
assert.equal(util.getByPath(withUi, 'ui.islandSideColor'), '#6d4a36');
util.setByPath(withUi, 'ui.islandSideColor', '#112233');
assert.equal(withUi.ui.islandSideColor, '#112233');
const clone = util.deepClone(cam);
clone.camera.center[0] = 0;
assert.equal(cam.camera.center[0], 104, 'deepClone does not share nested arrays');

// --- params ----------------------------------------------------------------
assert.equal(params.DEFAULT_PARAMS.id, params.PRESET_ID);
assert.equal(params.DEFAULT_PARAMS.version, 3, 'DEFAULT_PARAMS version matches v3 preset');
assert.equal(params.DEFAULT_PARAMS.css.vignetteStrength, 0, 'DEFAULT_PARAMS vignetteStrength defaults to 0 (compliance)');

// DEFAULT_PARAMS stays aligned with presets/antique-default.json
const antiquePreset = JSON.parse(readFileSync(join(here, '..', 'presets', 'antique-default.json'), 'utf8'));
assert.equal(params.DEFAULT_PARAMS.version, antiquePreset.version, 'version aligned with antique-default.json');
assert.equal(params.DEFAULT_PARAMS.css.vignetteStrength, antiquePreset.css.vignetteStrength, 'vignetteStrength aligned');
assert.deepEqual(params.DEFAULT_PARAMS.camera, antiquePreset.camera, 'camera aligned with antique-default.json');
assert.deepEqual(params.DEFAULT_PARAMS.maplibre, antiquePreset.mapstage, 'maplibre/mapstage block aligned');
assert.deepEqual(params.DEFAULT_PARAMS.css, antiquePreset.css, 'css block aligned');
for (const k of Object.keys(antiquePreset.ui)) {
  assert.equal(params.DEFAULT_PARAMS.ui[k], antiquePreset.ui[k], 'ui.' + k + ' aligned with antique-default.json');
}

const merged = params.mergeParams(
  params.DEFAULT_PARAMS,
  JSON.parse(
    '{"css":{"sepia":0.5,"__proto__":{"polluted":1}},"ui":{"showQilian":true,"showHighlight":true,"showRiverLabels":true},' +
      '"maplibre":{"hillshade":{"exaggeration":4},"water":{"qilianRiver":"#123456"}}}'
  )
);
assert.equal(merged.css.sepia, 0.5);
assert.equal({}.polluted, undefined, 'mergeParams drops __proto__ keys');
assert.equal(merged.maplibre.hillshade.exaggeration, 1, 'hillshade exaggeration capped at 1');
assert.equal(merged.maplibre.water.qilianRiver, undefined, 'legacy qilianRiver key is dropped');
assert.equal(merged.ui.showQilian, undefined, 'retired showQilian key is dropped');
assert.equal(merged.ui.showHighlight, undefined, 'retired showHighlight key is dropped');
assert.equal(merged.ui.showRiverLabels, undefined, 'retired showRiverLabels key is dropped');
assert.equal('showQilian' in merged.ui, false, 'retired showQilian property removed');
assert.equal('showHighlight' in merged.ui, false, 'retired showHighlight property removed');
assert.equal('showRiverLabels' in merged.ui, false, 'retired showRiverLabels property removed');
assert.notEqual(params.DEFAULT_PARAMS.css.sepia, 0.5, 'mergeParams does not mutate the base');

// legacy ui.skin -> ui.skinId migration (skinId wins when both present)
{
  const migrated = params.mergeParams(params.DEFAULT_PARAMS, { ui: { skin: 'ink' } });
  assert.equal(migrated.ui.skinId, 'ink', 'legacy ui.skin migrates to ui.skinId');
  assert.equal('skin' in migrated.ui, false, 'legacy ui.skin key is stripped after migration');

  const prefersSkinId = params.mergeParams(params.DEFAULT_PARAMS, { ui: { skinId: 'aged', skin: 'ink' } });
  assert.equal(prefersSkinId.ui.skinId, 'aged', 'explicit ui.skinId wins over legacy ui.skin');
  assert.equal('skin' in prefersSkinId.ui, false, 'legacy ui.skin stripped when skinId present');

  const overBase = params.mergeParams(
    params.mergeParams(params.DEFAULT_PARAMS, { ui: { skinId: 'parchment' } }),
    { ui: { skin: 'silk' } }
  );
  assert.equal(overBase.ui.skinId, 'silk', 'legacy ui.skin overrides base skinId when override omits skinId');
}

// NaN / non-finite guards on numeric fields
{
  const bad = params.mergeParams(params.DEFAULT_PARAMS, {
    camera: { center: ['bad', 35.5], zoom: 'NaN', pitch: Infinity, bearing: '' },
    mapstage: { terrainExaggeration: 'oops', hillshade: { exaggeration: 'nope' } },
  });
  assert.deepEqual(bad.camera.center, params.DEFAULT_PARAMS.camera.center, 'invalid camera.center keeps base');
  assert.equal(bad.camera.zoom, params.DEFAULT_PARAMS.camera.zoom, 'NaN camera.zoom keeps base');
  assert.equal(bad.camera.pitch, params.DEFAULT_PARAMS.camera.pitch, 'Infinity camera.pitch keeps base');
  assert.equal(bad.camera.bearing, params.DEFAULT_PARAMS.camera.bearing, 'empty camera.bearing keeps base');
  assert.equal(bad.maplibre.terrainExaggeration, params.DEFAULT_PARAMS.maplibre.terrainExaggeration, 'invalid terrainExaggeration keeps base');
  assert.equal(bad.maplibre.hillshade.exaggeration, params.DEFAULT_PARAMS.maplibre.hillshade.exaggeration, 'invalid hillshade.exaggeration keeps base');

  const badNulls = params.mergeParams(params.DEFAULT_PARAMS, {
    camera: { center: [104, null], zoom: NaN, pitch: null, bearing: -Infinity },
    maplibre: { terrainExaggeration: NaN, hillshade: { exaggeration: null } },
  });
  assert.deepEqual(badNulls.camera.center, params.DEFAULT_PARAMS.camera.center, 'null lat keeps base center');
  assert.equal(badNulls.camera.zoom, params.DEFAULT_PARAMS.camera.zoom, 'NaN zoom keeps base');
  assert.equal(badNulls.camera.bearing, params.DEFAULT_PARAMS.camera.bearing, '-Infinity bearing keeps base');
  assert.equal(badNulls.maplibre.terrainExaggeration, params.DEFAULT_PARAMS.maplibre.terrainExaggeration, 'NaN terrainExaggeration keeps base');
  assert.equal(badNulls.maplibre.hillshade.exaggeration, params.DEFAULT_PARAMS.maplibre.hillshade.exaggeration, 'null hillshade.exaggeration keeps base');

  const validStrings = params.mergeParams(params.DEFAULT_PARAMS, {
    camera: { center: ['101.5', '36.2'], zoom: '6.5', pitch: '40', bearing: '-15' },
    mapstage: { terrainExaggeration: '2.1', hillshade: { exaggeration: '-0.5' } },
  });
  assert.deepEqual(validStrings.camera.center, [101.5, 36.2]);
  assert.equal(validStrings.camera.zoom, 6.5);
  assert.equal(validStrings.camera.pitch, 40);
  assert.equal(validStrings.camera.bearing, -15);
  assert.equal(validStrings.maplibre.terrainExaggeration, 2.1);
  assert.equal(validStrings.maplibre.hillshade.exaggeration, 0, 'negative hillshade.exaggeration clamped to 0');
}

// tuner-params.js exportParams() behavioral tests + round-trip
{
  const withSkin = params.mergeParams(params.DEFAULT_PARAMS, { ui: { skinId: 'ink', basemapId: 'ink' } });
  const exported = params.exportParams(withSkin);
  assert.equal(exported.version, 3, 'exportParams defaults to v3');
  assert.equal(exported.css.vignetteStrength, 0, 'exportParams keeps vignetteStrength 0');
  assert.equal(exported.ui.skinId, 'ink', 'exportParams exports ui.skinId');
  assert.equal('skin' in exported.ui, false, 'exportParams no longer emits mismatched ui.skin');
  assert.equal(exported.ui.basemapId, 'ink');
  const roundTripped = params.mergeParams(params.DEFAULT_PARAMS, exported);
  assert.equal(roundTripped.ui.skinId, 'ink', 'exportParams -> mergeParams preserves ui.skinId');
  assert.equal(roundTripped.maplibre.terrainExaggeration, withSkin.maplibre.terrainExaggeration);
}

// tuner-app.js / tuner-map.js contract checks
const tunerMapSrc = readFileSync(join(here, 'tuner-map.js'), 'utf8');
assert.doesNotMatch(app, /if \(obj\.ui\) Object\.assign\(params\.ui/, 'btn-paste does not bypass mergeParams retired-key stripping');
assert.match(tunerMapSrc, /addHanCityLayer\(\)\.catch\(/, 'async addHanCityLayer attaches .catch()');
assert.doesNotMatch(app, /b\.innerHTML\s*=\s*'<strong>'/, 'renderSceneList avoids unescaped innerHTML');

// STORAGE_KEY modernization + legacy migration
{
  assert.equal(params.STORAGE_KEY, 'mapstage-studio-v1');
  assert.equal(params.LEGACY_STORAGE_KEY, 'china-antique-maplibre-tuner-v1');
  const bag = new Map();
  const mockStorage = {
    getItem: (k) => (bag.has(k) ? bag.get(k) : null),
    setItem: (k, v) => { bag.set(k, String(v)); },
    removeItem: (k) => { bag.delete(k); },
  };
  bag.set(params.LEGACY_STORAGE_KEY, '{"id":"legacy"}');
  assert.equal(params.loadStoredRaw(mockStorage), '{"id":"legacy"}', 'reads legacy key when new key absent');
  assert.equal(bag.get(params.STORAGE_KEY), '{"id":"legacy"}', 'migrates legacy payload to STORAGE_KEY');
  assert.equal(bag.has(params.LEGACY_STORAGE_KEY), false, 'removes legacy key after migration');

  bag.set(params.STORAGE_KEY, '{"id":"current"}');
  bag.set(params.LEGACY_STORAGE_KEY, '{"id":"old"}');
  assert.equal(params.loadStoredRaw(mockStorage), '{"id":"current"}', 'prefers STORAGE_KEY over legacy key');
  params.clearStored(mockStorage);
  assert.equal(bag.size, 0, 'clearStored removes both current and legacy storage keys');
}

const v3 = params.mergeParams(params.DEFAULT_PARAMS, { mapstage: { terrainExaggeration: 2.5 } });
assert.equal(v3.maplibre.terrainExaggeration, 2.5, 'v3 `mapstage` preset key is read');
const both = params.mergeParams(params.DEFAULT_PARAMS, {
  mapstage: { terrainExaggeration: 2.5 },
  maplibre: { terrainExaggeration: 9 },
});
assert.equal(both.maplibre.terrainExaggeration, 2.5, '`mapstage` wins over legacy `maplibre`');
assert.equal(params.MAP_MIN_ZOOM, 3);
assert.equal(params.DEFAULT_PARAMS.ui.showRoads, true, 'roads default on');
assert.equal(
  params.mergeParams(params.DEFAULT_PARAMS, { ui: { showRoads: false } }).ui.showRoads,
  false,
  'showRoads round-trips through mergeParams'
);
assert.equal(params.mergeParams(params.DEFAULT_PARAMS, { ui: { showWater: false } }).ui.showRoads, true, 'old presets without showRoads keep roads on');
assert.ok(params.globeSky()['sky-color']);

// --- vector overlay (OpenFreeMap water + roads) ---------------------------
const VP = require(join(here, 'vector-paint.js'));
assert.equal(typeof VP.overlayParts, 'function');
const overlay = VP.overlayParts({ groups: ['water', 'roads'] });
assert.equal(overlay.sourceId, 'openmaptiles');
assert.equal(overlay.source.type, 'vector');
assert.equal(overlay.source.url, VP.TILEJSON_URL);
assert.match(overlay.source.attribution, /OpenFreeMap.*OpenMapTiles.*OpenStreetMap/);
assert.ok(overlay.layers.length > 0);
const overlayLayers = overlay.layers.map((l) => l.id);
assert.equal(new Set(overlayLayers).size, overlayLayers.length, 'overlay layer ids are unique');
const defById = Object.fromEntries(VP.LAYER_DEFS.map((d) => [d.id, d]));
for (const layer of overlay.layers) {
  assert.ok(layer.id.startsWith('vl-'), layer.id + ' keeps the vl- vector layer id');
  assert.ok(defById[layer.id], layer.id + ' comes from LAYER_DEFS');
  assert.equal(layer.source, 'openmaptiles');
  assert.ok(
    ['water', 'waterway', 'transportation'].includes(layer['source-layer']),
    layer.id + ' source-layer ' + layer['source-layer'] + ' is water / waterway / transportation only'
  );
  assert.ok(['fill', 'line'].includes(layer.type), layer.id + ' is a plain fill or line');
  assert.equal(layer.layout.visibility, 'visible');
}
for (const id of ['vl-water', 'vl-water-ocean', 'vl-waterway', 'vl-waterway-canal', 'vl-waterway-stream', 'vl-rail', 'vl-highway', 'vl-minor']) {
  assert.ok(overlayLayers.includes(id), id + ' is part of the overlay');
}
for (const id of ['vl-background', 'vl-building', 'vl-boundary', 'vl-wood', 'vl-hillshade', 'vl-relief', 'vl-contour-label']) {
  assert.ok(!overlayLayers.includes(id), id + ' is not part of the overlay');
}
assert.deepEqual(overlay.ids.water.concat(overlay.ids.roads), overlayLayers);
assert.ok(overlay.ids.water.every((id) => /^vl-water/.test(id)));
const waterOnly = VP.overlayParts({ groups: ['water'] });
assert.deepEqual(waterOnly.layers.map((l) => l.id), overlay.ids.water);
assert.deepEqual(waterOnly.ids.roads, undefined);
const hiddenRoads = VP.overlayParts({ visible: { roads: false } });
assert.ok(hiddenRoads.layers.filter((l) => hiddenRoads.ids.roads.includes(l.id)).every((l) => l.layout.visibility === 'none'));
assert.ok(hiddenRoads.layers.filter((l) => hiddenRoads.ids.water.includes(l.id)).every((l) => l.layout.visibility === 'visible'));
const inkWater = VP.overlayParts({ groups: ['water'], paint: { water: '#123456' } });
assert.equal(inkWater.layers.find((l) => l.id === 'vl-water').paint['fill-color'], '#123456', 'paint colors feed the layers');
const wl = overlay.layers.find((l) => l.id === 'vl-waterway');
assert.deepEqual(wl.paint['line-width'].slice(0, 3), ['interpolate', ['linear'], ['zoom']], 'lines get zoom-interpolated widths');
assert.deepEqual(VP.overlayLineWidthFor('vl-waterway', 1), wl.paint['line-width']);
const wide = VP.overlayLineWidthFor('vl-waterway', 2);
assert.equal(wide[4], wl.paint['line-width'][4] * 2, 'width multiplier scales every stop');
assert.equal(VP.overlayLineWidthFor('vl-water', 1), null, 'fill layers have no line width');

const roadMin = Object.fromEntries(overlay.layers.filter((l) => overlay.ids.roads.includes(l.id)).map((l) => [l.id, l.minzoom || 0]));
assert.equal(roadMin['vl-highway'], 0, 'motorways show at national zoom');
assert.equal(roadMin['vl-trunk'], 0, 'trunk roads show at national zoom');
assert.ok(roadMin['vl-major'] > 4.2 && roadMin['vl-major'] <= 6, 'primary roads wait for province zoom');
assert.ok(roadMin['vl-minor'] >= 10, 'minor roads wait for city zoom');
assert.ok(roadMin['vl-service'] >= 12 && roadMin['vl-path'] >= 12, 'service / path roads wait for street zoom');
const hwOp = overlay.layers.find((l) => l.id === 'vl-highway').paint['line-opacity'];
assert.deepEqual(hwOp.slice(0, 3), ['interpolate', ['linear'], ['zoom']], 'roads fade in from national zoom');
assert.ok(hwOp[4] < hwOp[6], 'roads are fainter at national zoom');
assert.equal(typeof overlay.layers.find((l) => l.id === 'vl-waterway').paint['line-opacity'], 'number', 'water keeps its opacity');
assert.equal(defById['vl-minor'].minzoom, 8, 'LAYER_DEFS keeps its own road minzoom');

// --- split modules: tuner-isolate.js & tuner-map.js ------------------------
const isolateMod = require(join(here, 'tuner-isolate.js'));
const mapMod = require(join(here, 'tuner-map.js'));
const lookMod = require(join(here, 'mapstage-look.js'));

assert.equal(isolateMod.GROUP_ORDER.length, 8, '8 geographic province groups');
assert.deepEqual(
  isolateMod.islandSideRgba('#ff0080').map((n) => Math.round(n * 255)),
  [255, 0, 128, 255],
  'islandSideRgba converts hex to normalized RGBA'
);
assert.equal(isolateMod.wantedMaskKind({ showRegionIsolate: false, hasFeature: true }), 'empty');
assert.equal(isolateMod.wantedMaskKind({ showRegionIsolate: true, hasFeature: true, usesIsland: true }), 'island');
assert.equal(isolateMod.wantedMaskKind({ showRegionIsolate: true, hasFeature: true, usesIsland: false, viewMode: 'globe' }), 'simple');
assert.equal(isolateMod.wantedMaskKind({ showRegionIsolate: true, hasFeature: true, usesIsland: false, viewMode: 'map', zoom: 3.5 }), 'simple');
assert.equal(isolateMod.wantedMaskKind({ showRegionIsolate: true, hasFeature: true, usesIsland: false, viewMode: 'map', zoom: 6 }), 'tiled');
assert.equal(isolateMod.clipSigFor({ usesIsland: false }), 'off');
assert.equal(
  isolateMod.clipSigFor({
    usesIsland: true,
    regionId: 'gansu',
    merc: { x0: 0.1, y0: 0.2, x1: 0.3, y1: 0.4 },
    feature: { geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] } },
  }),
  'on:gansu:0.10000,0.20000,0.30000,0.40000:4'
);

assert.equal(mapMod.vectorWidthMult({ riverL1Width: 3.6 }, { riverL1Width: 1.8 }, 'riverL1Width'), 2);
assert.equal(mapMod.vectorWidthMult({ riverL1Width: 0 }, { riverL1Width: 1.8 }, 'riverL1Width'), 1);

const resolvedOff = mapMod.resolveTileConfig({ satellite: { tiles: [] }, terrain: { enabled: false } }, lookMod);
assert.equal(resolvedOff.satellite.enabled, false, 'empty satellite tiles disables satellite');
assert.equal(resolvedOff.terrain.enabled, false, 'terrain disabled propagates');
assert.ok(resolvedOff.nightLights && resolvedOff.nightLights.image === 'assets/night-lights.png', 'default nightLights resolved via mapstage-look');

const resolvedOn = mapMod.resolveTileConfig(
  {
    satellite: { enabled: true, tiles: ['https://example.test/{z}/{y}/{x}.jpg'] },
    terrain: { enabled: true, tiles: ['https://example.test/dem/{z}/{x}/{y}.png'] },
  },
  lookMod
);
const builtStyle = mapMod.buildMapStyle(resolvedOn, params.DEFAULT_PARAMS, { VP, look: lookMod });
assert.equal(builtStyle.style.version, 8);
assert.ok(builtStyle.style.sources.terrain && builtStyle.style.sources['terrain-hillshade'], 'dualSource creates dedicated hillshade DEM');
assert.ok(builtStyle.style.sources.basemapRaster && builtStyle.style.sources.openmaptiles);
const builtLayerIds = builtStyle.style.layers.map((l) => l.id);
assert.ok(builtLayerIds.includes('background') && builtLayerIds.includes('satellite') && builtLayerIds.includes('vl-relief') && builtLayerIds.includes('hillshade'));
assert.ok(builtStyle.vectorOverlayIds.water.length > 0 && builtStyle.vectorOverlayIds.roads.length > 0);
assert.equal(builtStyle.style.glyphs, VP.GLYPHS_URL);

const singleDemCfg = mapMod.resolveTileConfig(
  { terrain: { enabled: true, dualSource: false, tiles: ['https://example.test/dem/{z}/{x}/{y}.png'] } },
  lookMod
);
const singleDemBuilt = mapMod.buildMapStyle(singleDemCfg, params.DEFAULT_PARAMS, { VP, look: lookMod });
assert.equal(singleDemBuilt.style.sources['terrain-hillshade'], undefined, 'dualSource=false shares one DEM');

// Phase 1 & 2 Studio hygiene guards
assert.doesNotMatch(html, /three@0\.160\.0/, 'index.html no longer loads unused Three.js');
assert.match(html, /mapstage-studio-v1/, 'index.html documents modernized storage key');
assert.match(app, /fetch\('presets\/antique-default\.json'\)/, 'tuner-app.js fetches canonical presets/antique-default.json');
assert.doesNotMatch(app, /preset-antique-default\.json/, 'tuner-app.js drops duplicate root preset path');
assert.ok(app.split('\n').length <= 900, 'tuner-app.js stays lean after module extraction (' + app.split('\n').length + ' lines)');
assert.match(readFileSync(join(here, 'tuner.css'), 'utf8'), /@import\s+url\(['"]tokens\.css['"]\)/, 'tuner.css imports shared tokens.css');
const scenesJson = JSON.parse(readFileSync(join(here, '..', 'scenes.json'), 'utf8'));
for (const sc of scenesJson.scenes) {
  assert.equal('showRiverLabels' in (sc.ui || {}), false, sc.id + ' has no retired showRiverLabels');
  assert.equal('showHighlight' in (sc.ui || {}), false, sc.id + ' has no retired showHighlight');
}

// --- Studio geology module (tuner-geology.js) ------------------------------
{
  const geoMod = require(join(here, 'mapstage-geology.js'));
  const tunerGeo = require(join(here, 'tuner-geology.js'));
  const tpl = geoMod.getTemplate('hexi-qilian');

  for (const kind of ['fold', 'fault', 'intrusion', 'basin', 'tilt']) {
    const ev = tunerGeo.createDefaultEvent(kind, tpl.region, 3);
    assert.equal(ev.type, kind, 'createDefaultEvent produces ' + kind);
    const copy = JSON.parse(JSON.stringify(tpl));
    copy.events.push(ev);
    assert.deepEqual(geoMod.lintGeology(copy), [], 'default ' + kind + ' passes lintGeology');
  }

  const snippet = tunerGeo.buildStorySnippet(tpl, { slice: 0.4, lidLift: 1200, surfaceMode: 'blend' });
  assert.ok(snippet.geology && snippet.geology.model && Array.isArray(snippet.geology.keyframes));
  assert.equal(snippet.geology.initial.slice, 0.4);
  assert.equal(snippet.geology.initial.lidLift, 1200);
  assert.ok(snippet.geology.keyframes.length >= 3);

  // applyIsolateRegionToModel uses REGION_ISOLATE_DATA when loaded
  const isoDataSrc = readFileSync(join(here, 'region-isolate-data.js'), 'utf8');
  const prevIso = globalThis.REGION_ISOLATE_DATA;
  try {
    (new Function('window', isoDataSrc))(globalThis);
    const byRegion = tunerGeo.applyIsolateRegionToModel(tpl, 'gansu');
    assert.equal(byRegion.region.kind, 'region');
    assert.equal(byRegion.region.regionId, 'gansu');
    assert.deepEqual(geoMod.lintGeology(byRegion), [], 'region-swapped model passes lintGeology');
  } finally {
    if (prevIso === undefined) delete globalThis.REGION_ISOLATE_DATA;
    else globalThis.REGION_ISOLATE_DATA = prevIso;
  }
}

console.log('tuner-modules.test.mjs ok');
