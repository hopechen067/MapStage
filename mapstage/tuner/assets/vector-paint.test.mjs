import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const VP = require(join(here, 'vector-paint.js'));

function fakeMap(extraLayerIds = []) {
  const layers = {};
  const layout = {};
  const sources = {};
  const layerOrder = [];
  const addedLayers = [];
  const removedLayers = [];
  const removedSources = [];
  let terrain = null;
  VP.LAYER_DEFS.forEach(function (d) {
    layers[d.id] = {};
    layout[d.id] = { visibility: (d.layout && d.layout.visibility) || 'visible' };
    layerOrder.push(d.id);
  });
  extraLayerIds.forEach(function (id) {
    layers[id] = {};
    layout[id] = { visibility: 'visible' };
    layerOrder.push(id);
  });
  sources[VP.SOURCE_FAR_ID] = {
    lastData: null,
    setData: function (data) { this.lastData = data; },
  };
  return {
    layers,
    layout,
    sources,
    layerOrder,
    addedLayers,
    removedLayers,
    removedSources,
    getTerrain: function () { return terrain; },
    setTerrain: function (val) { terrain = val; },
    getLayer: function (id) { return layers[id] ? { id: id } : undefined; },
    removeLayer: function (id) {
      delete layers[id];
      delete layout[id];
      removedLayers.push(id);
    },
    addLayer: function (layer, beforeId) {
      layers[layer.id] = Object.assign({}, layer.paint || {});
      layout[layer.id] = Object.assign({ visibility: 'visible' }, layer.layout || {});
      addedLayers.push({ layer, beforeId });
    },
    getSource: function (id) { return sources[id]; },
    addSource: function (id, spec) { sources[id] = spec; },
    removeSource: function (id) {
      delete sources[id];
      removedSources.push(id);
    },
    setPaintProperty: function (id, prop, value) {
      if (!layers[id]) layers[id] = {};
      layers[id][prop] = value;
    },
    getPaintProperty: function (id, prop) {
      return layers[id] && layers[id][prop];
    },
    setLayoutProperty: function (id, prop, value) {
      if (!layout[id]) layout[id] = {};
      layout[id][prop] = value;
    },
    getLayoutProperty: function (id, prop) {
      return layout[id] && layout[id][prop];
    },
  };
}

// ── Exports, color keys, skins ──
assert.equal(typeof VP.applyVectorPaint, 'function');
assert.equal(typeof VP.buildStyle, 'function');
assert.ok(VP.colorKeys().includes('highway'));
assert.ok(VP.colorKeys().includes('building'));
assert.ok(VP.colorKeys().includes('wood'));
assert.ok(VP.colorKeys().includes('water'));
assert.ok(VP.colorKeys().includes('sand'));
assert.ok(VP.colorKeys().includes('trunk'));
assert.ok(VP.colorKeys().includes('wetland'));
assert.ok(VP.colorKeys().includes('boundaryProvince'));
VP.COLOR_FIELDS.forEach(function (f) {
  assert.ok(VP.colorKeys().includes(f.key), 'missing color key ' + f.key);
});
assert.notEqual(VP.DEFAULT_PAINT.sand, VP.DEFAULT_PAINT.rock);
assert.notEqual(VP.DEFAULT_PAINT.trunk, VP.DEFAULT_PAINT.highway);
assert.ok(Array.isArray(VP.SKINS) && VP.SKINS.length >= 5);
VP.SKINS.forEach(function (skin) {
  assert.ok(skin.id && skin.label && skin.paint && skin.css, 'incomplete skin ' + skin.id);
  VP.colorKeys().forEach(function (k) {
    assert.match(skin.paint[k], /^#[0-9a-fA-F]{6}$/, 'skin ' + skin.id + ' invalid color for ' + k);
  });
});

// ── buildStyle & DEM presets ──
const style = VP.buildStyle({ paint: VP.DEFAULT_PAINT });
assert.equal(style.sources.openmaptiles.url, VP.TILEJSON_URL);
assert.equal(style.sources.terrain.encoding, 'terrarium');
assert.equal(style.sources.terrainVisual.encoding, 'terrarium');
assert.equal(style.terrain.exaggeration, 1.6);
assert.equal(style.terrain.source, 'terrain');
assert.equal(VP.TERRAIN_VISUAL_SOURCE_ID, 'terrainVisual');
assert.equal(VP.TERRAIN_REAL_EXAGGERATION, 1);
assert.ok(VP.SCENES.some(function (s) {
  return s.id === 'qilian' && s.camera.zoom >= 10 && s.camera.pitch >= 70;
}));
const hs = style.layers.filter(function (l) { return l.id === 'vl-hillshade'; })[0];
const relief = style.layers.filter(function (l) { return l.id === 'vl-relief'; })[0];
assert.equal(hs.source, VP.TERRAIN_VISUAL_SOURCE_ID);
assert.equal(relief.source, VP.TERRAIN_VISUAL_SOURCE_ID);
assert.notEqual(hs.source, style.terrain.source);
assert.notStrictEqual(style.sources.terrain, style.sources.terrainVisual);
assert.deepEqual(style.sources.terrain.tiles, style.sources.terrainVisual.tiles);
assert.equal(VP.TERRAIN_VISUAL_MAXZOOM, 12);
assert.ok(
  VP.VIEW_RELIEF.zoom <= VP.TERRAIN_VISUAL_MAXZOOM,
  'qilian must stay within native hillshade LOD'
);
assert.equal(style.sources.terrainVisual.maxzoom, VP.TERRAIN_VISUAL_MAXZOOM);
assert.ok(style.sources.terrain.maxzoom > style.sources.terrainVisual.maxzoom);
assert.equal(VP.DEFAULT_DEM_PRESET, 'mapterhorn');
assert.equal(typeof VP.withDemPreset, 'function');
assert.equal(typeof VP.replaceTerrainSources, 'function');
assert.equal(VP.DEM_PRESETS.mapterhorn.tileSize, 512);
assert.equal(VP.DEM_PRESETS.mapterhorn.encoding, 'terrarium');
assert.match(VP.DEM_PRESETS.mapterhorn.tiles[0], /tiles\.mapterhorn\.com/);
assert.ok(VP.SCENES.some(function (s) {
  return s.id === 'alps' && s.camera.zoom > 16 && s.camera.pitch >= 60;
}));
const mhStyle = VP.buildStyle({
  paint: VP.DEFAULT_PAINT,
  tileConfig: VP.withDemPreset({}, VP.DEFAULT_DEM_PRESET),
});
assert.equal(mhStyle.sources.terrain.tileSize, 512);
assert.equal(mhStyle.sources.terrain.maxzoom, 17);
assert.equal(mhStyle.sources.terrainVisual.maxzoom, 16);
assert.equal(mhStyle.sources.terrain.encoding, 'terrarium');
assert.match(mhStyle.sources.terrain.tiles[0], /tiles\.mapterhorn\.com/);
assert.match(mhStyle.sources.terrain.attribution, /Mapterhorn/);
assert.ok(
  mhStyle.sources.terrainVisual.maxzoom > VP.TERRAIN_VISUAL_MAXZOOM,
  'Mapterhorn visual LOD should exceed Terrarium 12'
);
const keptTerrarium = VP.withDemPreset({
  terrain: { tiles: ['/t/elevation-tiles-prod.s3.amazonaws.com/terrarium/{z}/{x}/{y}.png'] },
}, 'terrarium');
assert.match(keptTerrarium.terrain.tiles[0], /elevation-tiles-prod/);
assert.equal(keptTerrarium.demPreset, 'terrarium');
assert.match(VP.demTileUrl(keptTerrarium), /^https:\/\/elevation-tiles-prod/);
assert.equal(VP.visualDemMaxzoom({ terrain: { visualMaxzoom: 10, maxzoom: 15 } }), 10);
assert.equal(VP.visualDemMaxzoom({ terrain: { visualMaxzoom: 20, maxzoom: 15 } }), 15);
const visualOverride = VP.buildStyle({
  paint: VP.DEFAULT_PAINT,
  tileConfig: { terrain: { visualMaxzoom: 10, maxzoom: 15 } },
});
assert.equal(visualOverride.sources.terrainVisual.maxzoom, 10);
assert.equal(visualOverride.sources.terrain.maxzoom, 15);
const visualClamped = VP.buildStyle({
  paint: VP.DEFAULT_PAINT,
  tileConfig: { terrain: { visualMaxzoom: 20, maxzoom: 15 } },
});
assert.equal(visualClamped.sources.terrainVisual.maxzoom, 15);
assert.equal(visualClamped.sources.terrain.maxzoom, 15);
assert.equal(relief.paint['color-relief-opacity'], 1);
assert.equal((relief.layout && relief.layout.visibility) || 'visible', 'visible');
const meshDemLayerIds = style.layers
  .filter(function (l) { return l.source === VP.TERRAIN_SOURCE_ID; })
  .map(function (l) { return l.id; });
const visualDemLayerIds = style.layers
  .filter(function (l) { return l.source === VP.TERRAIN_VISUAL_SOURCE_ID; })
  .map(function (l) { return l.id; })
  .sort();
assert.deepEqual(meshDemLayerIds, []);
assert.deepEqual(visualDemLayerIds, ['vl-hillshade', 'vl-relief']);

// ── Contours ──
assert.equal(VP.CONTOUR_OPTIONS.multiplier, 1);
assert.deepEqual(VP.CONTOUR_THRESHOLDS[10], [50, 200]);
assert.ok(!style.sources.contours, 'contours stay opt-in via contourTiles');
assert.ok(!style.layers.some(function (l) { return l.id === 'vl-contour'; }));
const withContours = VP.buildStyle({
  paint: VP.DEFAULT_PAINT,
  contourTiles: ['mlcontour://{z}/{x}/{y}'],
});
assert.equal(withContours.sources.contours.type, 'vector');
assert.deepEqual(withContours.sources.contours.tiles, ['mlcontour://{z}/{x}/{y}']);
assert.equal(withContours.glyphs, VP.GLYPHS_URL);
const contourIds = withContours.layers.map(function (l) { return l.id; });
assert.ok(contourIds.indexOf('vl-contour') > contourIds.indexOf('vl-hillshade'));
assert.ok(contourIds.indexOf('vl-water') > contourIds.indexOf('vl-contour'));
assert.ok(contourIds.indexOf('vl-contour-label') > contourIds.indexOf('vl-contour'));
const cl = withContours.layers.filter(function (l) { return l.id === 'vl-contour'; })[0];
assert.equal(cl.type, 'line');
assert.equal(cl.source, 'contours');
assert.equal(cl['source-layer'], 'contours');
assert.equal(cl.minzoom, 4);
assert.deepEqual(cl.filter, ['>', ['get', 'ele'], 0]);
const visualDemWithContours = withContours.layers
  .filter(function (l) { return l.source === VP.TERRAIN_VISUAL_SOURCE_ID; })
  .map(function (l) { return l.id; })
  .sort();
assert.deepEqual(visualDemWithContours, ['vl-hillshade', 'vl-relief']);
assert.equal(hs.paint['hillshade-exaggeration'], 0.42);
assert.equal(hs.paint['hillshade-illumination-direction'], 315);

// ── absolutizeTileUrl & proxied terrain URLs ──
assert.equal(
  VP.absolutizeTileUrl('/t/s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'),
  'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'
);
assert.equal(
  VP.absolutizeTileUrl(
    '/t/s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png',
    'http://127.0.0.1:8780'
  ),
  'http://127.0.0.1:8780/t/s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'
);
assert.equal(
  VP.absolutizeTileUrl('https://tiles.mapterhorn.com/{z}/{x}/{y}.webp'),
  'https://tiles.mapterhorn.com/{z}/{x}/{y}.webp'
);
const proxiedStyle = VP.buildStyle({
  paint: VP.DEFAULT_PAINT,
  tileConfig: {
    terrain: {
      tiles: ['/t/elevation-tiles-prod.s3.amazonaws.com/terrarium/{z}/{x}/{y}.png'],
    },
  },
});
assert.match(proxiedStyle.sources.terrain.tiles[0], /^https:\/\//);
assert.match(proxiedStyle.sources.terrainVisual.tiles[0], /^https:\/\//);
assert.notStrictEqual(proxiedStyle.sources.terrain, proxiedStyle.sources.terrainVisual);
assert.deepEqual(proxiedStyle.sources.terrain.tiles, proxiedStyle.sources.terrainVisual.tiles);
assert.equal(proxiedStyle.sources.terrainVisual.maxzoom, VP.TERRAIN_VISUAL_MAXZOOM);
assert.equal(proxiedStyle.sources.terrain.maxzoom, 15);

// ── Landcover, far landcover, polar ice, layer ordering ──
const ids = style.layers.map(function (l) { return l.id; });
assert.ok(ids.includes('vl-highway'));
assert.ok(ids.includes('vl-building'));
assert.ok(ids.includes('vl-wood'));
assert.ok(ids.includes('vl-wood-far'));
assert.ok(ids.includes('vl-farmland-far'));
assert.deepEqual(VP.FAR_LAYER_IDS, [
  'vl-wood-far', 'vl-grass-far', 'vl-scrub-far', 'vl-farmland-far', 'vl-rock-far', 'vl-urban-far',
]);
assert.deepEqual(VP.LANDCOVER_LAYER_IDS, [
  'vl-wood', 'vl-grass', 'vl-farmland', 'vl-rock', 'vl-sand', 'vl-wetland', 'vl-ice',
  'vl-urban', 'vl-commercial', 'vl-industrial', 'vl-retail',
]);
assert.equal(typeof VP.setLandcover, 'function');
assert.equal(typeof VP.setFarLandcover, 'function');
assert.equal(style.sources.landcoverFar.type, 'geojson');
assert.equal(style.sources.landcoverFar.maxzoom, VP.LANDCOVER_NATIVE_MINZOOM);
assert.equal(style.sources.landcoverFar.data.type, 'FeatureCollection');
assert.deepEqual(style.sources.landcoverFar.data.features, []);
assert.equal(style.layers.filter(function (l) { return l.id === 'vl-wood-far'; })[0].layout.visibility, 'none');
const globeStyle = VP.buildStyle({ paint: VP.DEFAULT_PAINT, farLandcover: 'globe' });
assert.deepEqual(globeStyle.sources.landcoverFar.data.features, []);
const fullStyle = VP.buildStyle({ paint: VP.DEFAULT_PAINT, farLandcover: 'full' });
assert.match(String(fullStyle.sources.landcoverFar.data), /assets\/landcover-lowzoom\.geojson/);

const globeFc = JSON.parse(readFileSync(join(here, 'landcover-globe.geojson'), 'utf8'));
assert.ok(globeFc.features.length > 50, 'globe landcover too thin: ' + globeFc.features.length);
const globeKinds = {};
let globeVerts = 0;
globeFc.features.forEach(function (feat) {
  const k = (feat.properties && feat.properties.kind) || '?';
  globeKinds[k] = (globeKinds[k] || 0) + 1;
  const walk = function (c) {
    if (typeof c[0] === 'number') return 1;
    return c.reduce(function (n, x) { return n + walk(x); }, 0);
  };
  globeVerts += walk(feat.geometry.coordinates);
});
assert.ok(globeVerts < 80000, 'globe landcover still too dense: ' + globeVerts);
assert.ok(globeKinds.forest > 0 && globeKinds.grassland > 0 && globeKinds.farmland > 0);
assert.equal(globeStyle.sources.landcoverFar.tolerance, 0);
assert.equal(globeStyle.sources.landcoverFar.buffer, 256);
assert.equal(style.sources.landcoverFar.tolerance, 0);

function globePointInRing(lng, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const hit = ((yi > lat) !== (yj > lat)) &&
      (lng < (xj - xi) * (lat - yi) / ((yj - yi) || 1e-18) + xi);
    if (hit) inside = !inside;
  }
  return inside;
}
function globeCoverKinds(lng, lat) {
  const kinds = [];
  globeFc.features.forEach(function (feat) {
    const geom = feat.geometry;
    if (!geom) return;
    const polys = geom.type === 'Polygon' ? [geom.coordinates]
      : geom.type === 'MultiPolygon' ? geom.coordinates : [];
    polys.forEach(function (poly) {
      if (poly && poly[0] && globePointInRing(lng, lat, poly[0])) {
        kinds.push((feat.properties && feat.properties.kind) || '?');
      }
    });
  });
  return kinds;
}
assert.ok(globeCoverKinds(120.4, 23.5).length > 0, 'Taiwan west must stay filled on globe landcover');
assert.ok(globeCoverKinds(121.5, 23.5).indexOf('forest') >= 0, 'Taiwan east forest missing on globe landcover');
assert.ok(globeCoverKinds(118.1, 24.48).length > 0, 'Xiamen must stay filled on globe landcover');
assert.ok(globeCoverKinds(109.7, 19.2).length > 0, 'Hainan must stay filled on globe landcover');

const farFc = JSON.parse(readFileSync(join(here, 'landcover-lowzoom.geojson'), 'utf8'));
assert.ok(farFc.features.length > 200, 'far landcover should be global, got ' + farFc.features.length);
function firstLon(feat) {
  let c = feat.geometry && feat.geometry.coordinates;
  while (Array.isArray(c) && Array.isArray(c[0])) c = c[0];
  return Array.isArray(c) ? c[0] : null;
}
const lons = farFc.features.map(firstLon).filter(function (v) { return typeof v === 'number'; });
assert.ok(lons.some(function (v) { return v < 0; }), 'expected features west of Greenwich');
assert.ok(lons.some(function (v) { return v > 140; }), 'expected features east of 140E');

const woodFar = style.layers.filter(function (l) { return l.id === 'vl-wood-far'; })[0];
assert.equal(woodFar.source, 'landcoverFar');
assert.equal(woodFar.maxzoom, 7);
['wood', 'grass', 'farmland', 'rock', 'urban'].forEach(function (kind) {
  const farLayer = style.layers.filter(function (l) { return l.id === 'vl-' + kind + '-far'; })[0];
  const nativeLayer = style.layers.filter(function (l) { return l.id === 'vl-' + kind; })[0];
  assert.equal(farLayer.source, VP.SOURCE_FAR_ID);
  assert.equal(farLayer.maxzoom, VP.LANDCOVER_NATIVE_MINZOOM);
  assert.equal(nativeLayer.source, VP.SOURCE_ID);
  assert.equal(nativeLayer.minzoom, VP.LANDCOVER_NATIVE_MINZOOM);
});
assert.ok(ids.includes('vl-water'));
assert.ok(ids.includes('vl-water-ocean'));
assert.ok(ids.includes('vl-sand'));
assert.ok(ids.includes('vl-trunk'));
assert.ok(ids.includes('vl-boundary-province'));
assert.ok(ids.includes('vl-boundary'));
assert.ok(ids.includes('vl-polar-ice'));
assert.ok(ids.indexOf('vl-relief') > ids.indexOf('vl-background'));
assert.ok(ids.indexOf('vl-wood-far') > ids.indexOf('vl-relief'), 'landcover overlays elevation tint');
assert.ok(ids.indexOf('vl-water') > ids.indexOf('vl-relief'), 'water must cover relief at the coast');
assert.ok(ids.indexOf('vl-water') > ids.indexOf('vl-hillshade'));
assert.ok(ids.indexOf('vl-polar-ice') > ids.indexOf('vl-relief'));
assert.ok(ids.indexOf('vl-hillshade') > ids.indexOf('vl-polar-ice'));
assert.ok(ids.indexOf('vl-highway') > ids.indexOf('vl-water'));
assert.equal(style.sources.polarIce.type, 'geojson');
assert.match(String(style.sources.polarIce.data), /polar-ice\.geojson/);
const polarFc = JSON.parse(readFileSync(join(here, 'polar-ice.geojson'), 'utf8'));
assert.ok(polarFc.features.length >= 2);
const polarNames = polarFc.features.map(function (f) { return f.properties && f.properties.name; });
assert.ok(polarNames.indexOf('ATA') >= 0 && polarNames.indexOf('GRL') >= 0);
assert.ok(polarNames.indexOf('ARCTIC_W') < 0);
assert.ok(polarNames.indexOf('ARCTIC_E') < 0);
const ata = polarFc.features.filter(function (f) { return f.properties.name === 'ATA'; })[0];
const ataPolys = ata.geometry.type === 'Polygon' ? [ata.geometry.coordinates] : ata.geometry.coordinates;
assert.ok(ataPolys.some(function (poly) { return poly.length >= 2; }), 'Antarctica fill must punch a pole hole');

// ── Roads, splits, normalizePaint ──
const highway = style.layers.filter(function (l) { return l.id === 'vl-highway'; })[0];
assert.equal(highway['source-layer'], 'transportation');
assert.equal(highway.paint['line-color'], VP.DEFAULT_PAINT.highway);
assert.equal(JSON.stringify(highway.filter).indexOf('trunk') < 0, true);
assert.equal(highway.layout.visibility, 'none');
VP.ROAD_LAYER_IDS.forEach(function (id) {
  const layer = style.layers.filter(function (l) { return l.id === id; })[0];
  assert.equal(layer.layout.visibility, 'none', id + ' should start hidden');
});
const defaultRoads = fakeMap();
assert.equal(defaultRoads.getLayoutProperty('vl-highway', 'visibility'), 'none');
assert.equal(defaultRoads.getLayoutProperty('vl-rail', 'visibility'), 'none');
const rock = style.layers.filter(function (l) { return l.id === 'vl-rock'; })[0];
assert.equal(JSON.stringify(rock.filter).indexOf('sand') < 0, true);
const sand = style.layers.filter(function (l) { return l.id === 'vl-sand'; })[0];
assert.equal(sand.paint['fill-color'], VP.DEFAULT_PAINT.sand);
const ferry = style.layers.filter(function (l) { return l.id === 'vl-ferry'; })[0];
assert.equal(ferry.minzoom, 10);
const trunk = style.layers.filter(function (l) { return l.id === 'vl-trunk'; })[0];
assert.equal(trunk.paint['line-color'], VP.DEFAULT_PAINT.trunk);
const wood = style.layers.filter(function (l) { return l.id === 'vl-wood'; })[0];
assert.equal(wood['source-layer'], 'landcover');
const aliased = VP.normalizePaint({ rock: '#abcdef', highway: '#112233', water: '#004466' });
assert.equal(aliased.sand, '#abcdef');
assert.equal(aliased.trunk, '#112233');
assert.equal(aliased.wetland, '#004466');
assert.equal(aliased.waterOcean, '#004466');
const fullPaint = VP.normalizePaint(VP.DEFAULT_PAINT);
assert.equal(fullPaint.sand, VP.DEFAULT_PAINT.sand);
assert.notEqual(fullPaint.sand, fullPaint.rock);

// ── Live map setters: setFarLandcover, applyVectorPaint, setBuildingExtrusion, setHillshade, setRoads, setLandcover, setRelief, setContours ──
const map = fakeMap(['vl-contour', 'vl-contour-label']);
VP.setFarLandcover(map, 'none');
assert.equal(map.getLayoutProperty('vl-wood-far', 'visibility'), 'none');
assert.deepEqual(map.sources[VP.SOURCE_FAR_ID].lastData.features, []);
VP.setFarLandcover(map, 'globe');
assert.equal(map.getLayoutProperty('vl-wood-far', 'visibility'), 'none');
assert.deepEqual(map.sources[VP.SOURCE_FAR_ID].lastData.features, []);
VP.setFarLandcover(map, 'full');
assert.equal(map.getLayoutProperty('vl-wood-far', 'visibility'), 'visible');
assert.equal(map.sources[VP.SOURCE_FAR_ID].lastData, VP.LANDCOVER_FAR_URL);
VP.setFarLandcover(map, 'none');
assert.equal(map.getLayoutProperty('vl-wood-far', 'visibility'), 'none');

const next = VP.normalizePaint({ highway: '#ff00aa', water: '#113355' });
VP.applyVectorPaint(map, next);
assert.equal(map.getPaintProperty('vl-highway', 'line-color'), '#ff00aa');
assert.equal(map.getPaintProperty('vl-water', 'fill-color'), '#113355');
assert.equal(map.getPaintProperty('vl-wood', 'fill-color'), VP.DEFAULT_PAINT.wood);
assert.equal(map.getPaintProperty('vl-major', 'line-color'), VP.DEFAULT_PAINT.major);
assert.throws(() => VP.applyVectorPaint(null, next), /needs a MapLibre map/);

const selectiveMap = fakeMap();
VP.applyVectorPaint(selectiveMap, next, ['water']);
assert.equal(selectiveMap.getPaintProperty('vl-water', 'fill-color'), '#113355');
assert.equal(selectiveMap.getPaintProperty('vl-highway', 'line-color'), undefined);

VP.setBuildingExtrusion(map, true);
assert.equal(map.getLayoutProperty('vl-building-3d', 'visibility'), 'visible');
assert.equal(map.getLayoutProperty('vl-building', 'visibility'), 'none');
VP.setBuildingExtrusion(map, false);
assert.equal(map.getLayoutProperty('vl-building-3d', 'visibility'), 'none');
assert.equal(map.getLayoutProperty('vl-building', 'visibility'), 'visible');

VP.setHillshade(map, false);
assert.equal(map.getLayoutProperty('vl-hillshade', 'visibility'), 'none');
VP.setHillshade(map, true);
assert.equal(map.getLayoutProperty('vl-hillshade', 'visibility'), 'visible');

VP.setContours(map, false);
assert.equal(map.getLayoutProperty('vl-contour', 'visibility'), 'none');
assert.equal(map.getLayoutProperty('vl-contour-label', 'visibility'), 'none');
VP.setContours(map, true);
assert.equal(map.getLayoutProperty('vl-contour', 'visibility'), 'visible');
assert.equal(map.getLayoutProperty('vl-contour-label', 'visibility'), 'visible');

VP.setRoads(map, false);
assert.equal(map.getLayoutProperty('vl-highway', 'visibility'), 'none');
assert.equal(map.getLayoutProperty('vl-major', 'visibility'), 'none');
assert.equal(map.getLayoutProperty('vl-rail', 'visibility'), 'none');
VP.setRoads(map, true);
assert.equal(map.getLayoutProperty('vl-highway', 'visibility'), 'visible');
VP.setLandcover(map, false);
assert.equal(map.getLayoutProperty('vl-wood', 'visibility'), 'none');
assert.equal(map.getLayoutProperty('vl-farmland', 'visibility'), 'none');
assert.equal(map.getLayoutProperty('vl-wood-far', 'visibility'), 'none');
VP.setLandcover(map, true);
assert.equal(map.getLayoutProperty('vl-wood', 'visibility'), 'visible');
assert.equal(map.getLayoutProperty('vl-urban', 'visibility'), 'visible');
assert.equal(map.getLayoutProperty('vl-wood-far', 'visibility'), 'none');
assert.equal(map.getLayoutProperty('vl-relief', 'visibility'), 'visible');
VP.setRelief(map, false);
assert.equal(map.getLayoutProperty('vl-relief', 'visibility'), 'none');
assert.equal(map.getLayoutProperty('vl-wood', 'visibility'), 'visible');

// ── replaceTerrainSources ──
{
  const swapMap = fakeMap(['vl-contour', 'vl-contour-label']);
  swapMap.setTerrain({ source: 'terrain', exaggeration: 1.6 });
  swapMap.addSource(VP.CONTOUR_SOURCE_ID, { type: 'vector' });
  swapMap.addSource(VP.TERRAIN_VISUAL_SOURCE_ID, { type: 'raster-dem' });
  swapMap.addSource(VP.TERRAIN_SOURCE_ID, { type: 'raster-dem' });

  const cfg = VP.withDemPreset({}, 'mapterhorn');
  VP.replaceTerrainSources(swapMap, cfg, { reliefOn: false, hillshadeOn: true });
  assert.equal(swapMap.getTerrain(), null, 'replaceTerrainSources flattens terrain before removing sources');
  assert.deepEqual(swapMap.removedLayers, ['vl-contour-label', 'vl-contour', 'vl-hillshade', 'vl-relief']);
  assert.deepEqual(swapMap.removedSources, [VP.CONTOUR_SOURCE_ID, VP.TERRAIN_VISUAL_SOURCE_ID, VP.TERRAIN_SOURCE_ID]);
  assert.equal(swapMap.sources[VP.TERRAIN_SOURCE_ID].tileSize, 512);
  assert.equal(swapMap.sources[VP.TERRAIN_SOURCE_ID].maxzoom, 17);
  assert.equal(swapMap.sources[VP.TERRAIN_VISUAL_SOURCE_ID].maxzoom, 16);
  assert.equal(swapMap.addedLayers.length, 2);
  assert.equal(swapMap.addedLayers[0].layer.id, 'vl-relief');
  assert.equal(swapMap.addedLayers[0].beforeId, 'vl-wood-far');
  assert.equal(swapMap.getLayoutProperty('vl-relief', 'visibility'), 'none');
  assert.equal(swapMap.addedLayers[1].layer.id, 'vl-hillshade');
  assert.equal(swapMap.addedLayers[1].beforeId, 'vl-water-ocean');
  assert.equal(swapMap.getLayoutProperty('vl-hillshade', 'visibility'), 'visible');
}

// ── Elevation ramp ──
function elevRgb(s) {
  return [
    parseInt(s.color.slice(1, 3), 16),
    parseInt(s.color.slice(3, 5), 16),
    parseInt(s.color.slice(5, 7), 16),
  ];
}
function elevChroma(s) {
  const rgb = elevRgb(s);
  return (Math.max.apply(null, rgb) - Math.min.apply(null, rgb)) / 255;
}
const elevStops = VP.DEFAULT_ELEVATION_STOPS;
const ramp = VP.elevationColorExpr(elevStops);
assert.equal(ramp[0], 'interpolate');
assert.deepEqual(ramp[2], ['elevation']);
assert.ok(elevStops.length >= 16 && elevStops.length <= 20, 'keep 16–20 stops, got ' + elevStops.length);
elevStops.forEach(function (s, i) {
  assert.equal(typeof s.h, 'number');
  assert.match(s.color, /^#[0-9a-fA-F]{6}$/);
  assert.match(s.label, /\d+\s*m\s+\S+/);
  if (i > 0) assert.ok(s.h > elevStops[i - 1].h, 'stops must rise, ' + s.h);
});
assert.ok(elevStops.filter(function (s) { return s.h >= 0 && s.h <= 500; }).length >= 5);
assert.ok(elevStops.filter(function (s) { return s.h > 500 && s.h <= 3000; }).length >= 4);
assert.ok(elevStops.filter(function (s) { return s.h >= 3000 && s.h <= 5200; }).length >= 5, 'densify 3000–5200 m plateau');
assert.ok(elevStops.some(function (s) { return s.h < 0 && /海/.test(s.label); }));
assert.ok(elevStops.some(function (s) { return s.h === 0 && /潮滩/.test(s.label); }));
assert.ok(elevStops.some(function (s) { return s.h >= 200 && s.h <= 400 && /平原/.test(s.label); }));
assert.ok(elevStops.some(function (s) { return s.h >= 800 && s.h <= 1400 && /黄土/.test(s.label); }));
assert.ok(elevStops.some(function (s) { return /高原/.test(s.label); }));
assert.ok(elevStops.some(function (s) { return /前山/.test(s.label); }));
assert.ok(elevStops.some(function (s) { return s.h >= 3400 && s.h <= 4000 && /高寒草原|高原面/.test(s.label); }));
assert.ok(elevStops.some(function (s) { return s.h >= 5000 && s.h <= 5400 && /极高山/.test(s.label); }));
elevStops.filter(function (s) { return s.h < 5500; }).forEach(function (s) {
  assert.ok(!/雪/.test(s.label), 'no snow label below 5500 m, ' + s.label);
});
assert.ok(elevStops.some(function (s) { return s.h >= 5500 && s.h <= 6000 && /雪/.test(s.label); }));
assert.ok(elevStops.some(function (s) { return s.h >= 6200 && /雪峰/.test(s.label); }));
['#1a3f4a', '#2c4f54', '#b8a888', '#7a8a58', '#d5d2cd', '#f1f0eb', '#5da744', '#3397c1'].forEach(function (oldHex) {
  assert.ok(!elevStops.some(function (s) { return s.color.toLowerCase() === oldHex; }), 'retired hex ' + oldHex);
});
elevStops.filter(function (s) { return s.h < 0; }).forEach(function (s) {
  const rgb = elevRgb(s);
  assert.ok(rgb[2] > rgb[0] && rgb[2] > rgb[1], 'bathymetry must stay blue, ' + s.label + ' ' + s.color);
});
elevStops.filter(function (s) { return s.h >= 30 && s.h <= 200; }).forEach(function (s) {
  const rgb = elevRgb(s);
  assert.ok(rgb[1] > rgb[0] && rgb[1] > rgb[2], 'low plains must stay green, ' + s.label + ' ' + s.color);
  assert.ok(elevChroma(s) <= 0.32, 'plains chroma too high, ' + s.label + ' ' + s.color);
});
elevStops.filter(function (s) { return s.h >= 3000 && s.h <= 5200; }).forEach(function (s) {
  const rgb = elevRgb(s);
  assert.ok(Math.max.apply(null, rgb) < 180, 'plateau must not go snow-white, ' + s.label + ' ' + s.color);
});
const z0 = elevStops.filter(function (s) { return s.h === 0; })[0];
assert.ok(parseInt(z0.color.slice(3, 5), 16) >= parseInt(z0.color.slice(1, 3), 16), '0 m not brown parchment');
assert.equal(elevStops[0].color, '#0e1730');
assert.equal(elevStops[2].color, '#8a926c');
assert.equal(elevStops[5].color, '#576542');
assert.equal(elevStops[9].color, '#8a8470');
assert.equal(elevStops[elevStops.length - 1].color, '#eef0ee');
assert.ok(ramp.indexOf(0) >= 0);
assert.ok(ramp.indexOf(500) >= 0);
assert.ok(ramp.indexOf(1200) >= 0);
assert.ok(ramp.indexOf(1600) >= 0);
assert.ok(ramp.indexOf(3800) >= 0);
assert.ok(ramp.indexOf(5200) >= 0);
assert.ok(ramp.indexOf(5800) >= 0);
assert.ok(ramp.indexOf(6500) >= 0);
assert.equal(ramp.length, 3 + elevStops.length * 2);
VP.applyElevationRamp(map, elevStops);
assert.deepEqual(map.getPaintProperty('vl-relief', 'color-relief-color'), ramp);
VP.setRelief(map, true);
assert.equal(map.getLayoutProperty('vl-relief', 'visibility'), 'visible');
assert.ok(ids.includes('vl-relief'));

// ── overlayParts & overlayLineWidthFor ──
{
  const ov = VP.overlayParts({ groups: ['water', 'roads'], visible: { water: true, roads: false } });
  assert.equal(ov.sourceId, VP.SOURCE_ID);
  assert.ok(ov.ids.water.includes('vl-water'));
  assert.ok(ov.ids.roads.includes('vl-highway'));
  const ovWater = ov.layers.find((l) => l.id === 'vl-water');
  const ovRoad = ov.layers.find((l) => l.id === 'vl-highway');
  assert.equal(ovWater.layout.visibility, 'visible');
  assert.equal(ovRoad.layout.visibility, 'none');
  assert.equal(ovRoad.layout['line-cap'], 'round');
  assert.equal(ovRoad.paint['line-width'][0], 'interpolate');
  assert.equal(ovRoad.paint['line-opacity'][0], 'interpolate');
  assert.equal(VP.overlayLineWidthFor('vl-water', 1), null);
  const w2 = VP.overlayLineWidthFor('vl-highway', 2);
  assert.equal(w2[0], 'interpolate');
  assert.ok(w2[4] > VP.overlayLineWidthFor('vl-highway', 1)[4]);
}

// ── normalizeCss & exportPreset ──
{
  const css = VP.normalizeCss({ sepia: 0.5, warmTintColor: ' #123456 ', contrast: 'not-a-num' });
  assert.equal(css.sepia, 0.5);
  assert.equal(css.warmTintColor, '#123456');
  assert.equal(css.contrast, VP.DEFAULT_CSS.contrast);

  const exported = VP.exportPreset(next, { skin: 'ink', css: { sepia: 0.2 } });
  assert.equal(exported.vector.highway, '#ff00aa');
  assert.equal(exported.vector.water, '#113355');
  assert.equal(exported.skin, 'ink');
  assert.equal(exported.css.sepia, 0.2);
}

console.log('vector-paint.test.mjs ok');
