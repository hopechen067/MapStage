import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const H = require(join(here, 'han-city-3d.js'));

// ── UMD export & dead Three.js stack removed ──
assert.equal(H, globalThis.HanCity3D, 'UMD export matches global HanCity3D');
assert.equal(H.createModel, undefined, 'dead Three.js createModel removed');
assert.equal(H.createCustomLayer, undefined, 'dead Three.js createCustomLayer removed');
assert.equal(H.FALLBACK_CITIES, undefined, 'dead empty FALLBACK_CITIES removed');

function assertValidFeatures(list, tag) {
  assert.ok(Array.isArray(list) && list.length > 0, tag + ' emits features');
  for (const f of list) {
    assert.equal(f.type, 'Feature');
    assert.equal(f.geometry.type, 'Polygon');
    const ring = f.geometry.coordinates[0];
    assert.ok(ring.length >= 4, tag + ' ring has >= 4 points');
    assert.deepEqual(ring[0], ring[ring.length - 1], tag + ' ring is closed');
    for (const pt of ring) {
      assert.ok(Number.isFinite(pt[0]) && Number.isFinite(pt[1]), tag + ' finite coords: ' + pt);
    }
    assert.ok(typeof f.properties.height === 'number' && f.properties.height > 0);
    assert.ok(typeof f.properties.color === 'string' && f.properties.color.startsWith('#'));
  }
}

// ── degLng polar safety ──
{
  const eq = H.degLng(111.32, 0);
  assert.ok(Math.abs(eq - 1) < 1e-9, 'equator ~1 deg per 111.32 km');
  const mid = H.degLng(111.32, 60);
  assert.ok(Math.abs(mid - 2) < 1e-6, '60 deg lat ~2 deg per 111.32 km');
  for (const lat of [89.9, 89.9999, 90, -90]) {
    const d = H.degLng(18, lat);
    assert.ok(Number.isFinite(d) && d > 0 && d <= 18 / (111.32 * 0.01) + 1e-9, 'polar degLng clamped finite at lat=' + lat);
  }
}

// ── resolveSiteParams ──
{
  const cap = H.resolveSiteParams({ id: 'changan', name: '长安', lng: 108.9, lat: 34.3, tier: 'capital' });
  assert.equal(cap.modelType, 'commandery');
  assert.equal(cap.halfKm, 30);
  assert.equal(cap.colors, H.PALETTES.han);

  const scaled = H.resolveSiteParams({ id: 'x', name: 'X', lng: 100, lat: 38, tier: 'medium', scale: 0.5 });
  assert.equal(scaled.halfKm, 9);

  const ordos = H.resolveSiteParams({ id: 'shanyu', name: '单于庭', lng: 106, lat: 42, tier: 'ordos' });
  assert.equal(ordos.modelType, 'ordos');
  assert.equal(ordos.colors, H.PALETTES.ordos);
}

// ── buildCommanderyFeatures ──
{
  const medSite = { id: 'wuwei', name: '武威', lng: 102.64, lat: 37.93, tier: 'medium' };
  const medFeats = H.buildCommanderyFeatures(medSite, H.resolveSiteParams(medSite));
  assertValidFeatures(medFeats, 'commandery-medium');
  // 4 outer walls + 4 corner towers + gate + hall + plinth = 11
  assert.equal(medFeats.length, 11);

  const capSite = { id: 'changan', name: '长安', lng: 108.9, lat: 34.3, tier: 'capital' };
  const capFeats = H.buildCommanderyFeatures(capSite, H.resolveSiteParams(capSite));
  assertValidFeatures(capFeats, 'commandery-capital');
  // capital adds 4 inner walls + inner hall = 16
  assert.equal(capFeats.length, 16);
}

// ── buildPassFeatures ──
{
  const pass0 = { id: 'yumen', name: '玉门关', lng: 93.86, lat: 40.35, tier: 'pass', bearing: 0 };
  const pass45 = { id: 'yumen', name: '玉门关', lng: 93.86, lat: 40.35, tier: 'pass', bearing: 45 };
  const f0 = H.buildPassFeatures(pass0, H.resolveSiteParams(pass0));
  const f45 = H.buildPassFeatures(pass45, H.resolveSiteParams(pass45));
  assertValidFeatures(f0, 'pass-0');
  assertValidFeatures(f45, 'pass-45');
  assert.equal(f0.length, 5, 'plinth + wall + gate + 2 flanking towers');
  assert.notDeepEqual(f0[1].geometry.coordinates, f45[1].geometry.coordinates, 'bearing rotates pass geometry');
}

// ── buildStationFeatures ──
{
  const st = { id: 'xuanquan', name: '悬泉置', lng: 95.33, lat: 40.16, tier: 'station' };
  const feats = H.buildStationFeatures(st, H.resolveSiteParams(st));
  assertValidFeatures(feats, 'station');
  assert.equal(feats.length, 4, 'plinth + wall + hall + tower');
  assert.deepEqual(feats.map((f) => f.properties.kind), ['plinth', 'wall', 'hall', 'tower']);
}

// ── buildOrdosFeatures ──
{
  const ordos = { id: 'longcheng', name: '龙城', lng: 105.5, lat: 46.5, tier: 'ordos' };
  const feats = H.buildOrdosFeatures(ordos, H.resolveSiteParams(ordos));
  assertValidFeatures(feats, 'ordos');
  // plinth + central hall + inner tower + 8 surrounding tents + outer fence = 12
  assert.equal(feats.length, 12);
  assert.equal(feats.filter((f) => f.properties.kind === 'wall').length, 8);
}

// ── buildExtrusionFeatures & sample-sites.json ──
{
  const mixed = [
    { id: 'c1', name: '长安', lng: 108.9, lat: 34.3, tier: 'capital' },
    { id: 'p1', name: '玉门关', lng: 93.86, lat: 40.35, tier: 'pass', bearing: 30 },
    { id: 's1', name: '悬泉置', lng: 95.33, lat: 40.16, tier: 'station' },
    { id: 'o1', name: '龙城', lng: 105.5, lat: 46.5, tier: 'ordos' },
    { id: 'pole', name: '极北', lng: 100, lat: 90, tier: 'small' },
    { id: 'bad', name: '缺坐标' },
  ];
  const fc = H.buildExtrusionFeatures(mixed, { halfKm: 16 });
  assert.equal(fc.type, 'FeatureCollection');
  assertValidFeatures(fc.features, 'mixed-extrusion');
  assert.equal(fc.features.length, 16 + 5 + 4 + 12 + 11);

  const sampleRaw = JSON.parse(readFileSync(join(here, 'sample-sites.json'), 'utf8'));
  const sampleSites = Array.isArray(sampleRaw) ? sampleRaw : sampleRaw.cities || sampleRaw.sites || [];
  if (sampleSites.length) {
    const sampleFc = H.buildExtrusionFeatures(sampleSites, 18);
    assertValidFeatures(sampleFc.features, 'sample-sites');
  }
}

// ── filteredCities & addExtrusionCities controller ──
{
  const cities = [
    { id: 'a', name: '甲', lng: 100, lat: 38, tier: 'medium' },
    { id: 'b', name: '乙', lng: 120, lat: 30, tier: 'small', label: false },
    { id: 'c', name: '丙', lng: 102, lat: 39, tier: 'pass' },
  ];
  assert.equal(H.filteredCities(cities, null).length, 3);
  assert.deepEqual(
    H.filteredCities(cities, (lng) => lng < 110).map((c) => c.id),
    ['a', 'c']
  );

  // Controller lifecycle with minimal mock map + maplibregl + document
  const prevDoc = globalThis.document;
  globalThis.document = {
    createElement() { return { className: '', textContent: '', style: { cssText: '' } }; },
  };
  try {
    const sources = {};
    const layers = {};
    const markers = [];
    const mockMap = {
      getSource: (id) => sources[id],
      addSource: (id, spec) => { sources[id] = { data: spec.data, setData(d) { this.data = d; } }; },
      removeSource: (id) => { delete sources[id]; },
      getLayer: (id) => layers[id],
      addLayer: (l) => { layers[l.id] = l; },
      removeLayer: (id) => { delete layers[id]; },
      setLayoutProperty: (id, k, v) => { layers[id].layout[k] = v; },
    };
    class MockMarker {
      constructor(o) { this.el = o.element; this.removed = false; markers.push(this); }
      setLngLat(ll) { this.lngLat = ll; return this; }
      addTo() { return this; }
      remove() { this.removed = true; }
    }

    const ctrl = H.addExtrusionCities(mockMap, { Marker: MockMarker }, { cities, halfKm: 14 });
    assert.equal(ctrl.type, 'extrusion');
    assert.equal(ctrl.getVisible(), true);
    assert.equal(Object.keys(layers).length, 3);
    assert.equal(markers.length, 2, 'city b has label:false so only 2 markers added');

    ctrl.setKeepPoint((lng) => lng < 101);
    assert.equal(sources['han-city-extrude-src'].data.features.length, 11, 'only city a features remain');
    assert.equal(markers.filter((m) => !m.removed).length, 1, 'only 1 active marker after setKeepPoint');

    ctrl.setVisible(false);
    assert.equal(ctrl.getVisible(), false);
    assert.ok(Object.values(layers).every((l) => l.layout.visibility === 'none'));
    assert.ok(markers.every((m) => m.removed), 'all markers removed when hidden');

    ctrl.remove();
    assert.equal(Object.keys(layers).length, 0);
    assert.equal(Object.keys(sources).length, 0);
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
}

console.log('han-city-3d.test.mjs ok');
