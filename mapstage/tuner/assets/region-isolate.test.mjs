import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const api = require(join(here, 'region-isolate.js'));
assert.equal(api, globalThis.REGION_ISOLATE, 'UMD export matches global REGION_ISOLATE');

// Dead hydrography clipper & trapezoid tessellator removed
assert.equal(api.filterCollection, undefined);
assert.equal(api.clipLineString, undefined);
assert.equal(api.tessellationForBox, undefined);

const square = {
  type: 'Feature',
  properties: { id: 'box' },
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [100, 36],
        [102, 36],
        [102, 38],
        [100, 38],
        [100, 36],
      ],
    ],
  },
};

// ── Ring winding, area, bbox, featureFromUnknown ──
{
  const open = [[0, 0], [2, 0], [2, 2], [0, 2]];
  const closed = api.closeRing(open);
  assert.equal(closed.length, 5);
  assert.deepEqual(closed[0], closed[4]);
  assert.equal(api.closeRing([[0, 0], [1, 1]]), null);

  assert.equal(api.signedArea(closed), 4, 'CCW ring has positive area');
  const cw = api.ensureWinding(open, true);
  assert.ok(api.signedArea(cw) < 0, 'clockwise winding has negative area');
  const ccw = api.ensureWinding(cw, false);
  assert.ok(api.signedArea(ccw) > 0, 'counter-clockwise winding has positive area');

  assert.deepEqual(api.geometryBbox(square.geometry), [100, 36, 102, 38]);
  assert.deepEqual(api.featureBbox(square), [100, 36, 102, 38]);
  assert.equal(api.bboxIntersects([100, 36, 102, 38], [101, 37, 103, 39]), true);
  assert.equal(api.bboxIntersects([100, 36, 102, 38], [103, 37, 104, 39]), false);

  assert.equal(api.featureFromUnknown(square), square);
  assert.equal(api.featureFromUnknown(square.geometry).type, 'Feature');
  assert.equal(api.featureFromUnknown({ type: 'FeatureCollection', features: [square] }), square);
  assert.equal(api.featureFromUnknown({ feature: square }), square);
  assert.equal(api.featureFromUnknown({ type: 'Point', coordinates: [0, 0] }), null);
  assert.equal(api.featureFromUnknown(null), null);
}

// ── Point-in-polygon (including holes) ──
{
  assert.equal(api.pointInFeature(101, 37, square), true);
  assert.equal(api.pointInFeature(99, 37, square), false);
  assert.equal(api.pointInFeature(101, 35, square), false);

  const donut = {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'Polygon',
      coordinates: [
        [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]],
        [[3, 3], [3, 7], [7, 7], [7, 3], [3, 3]],
      ],
    },
  };
  assert.equal(api.pointInFeature(1, 1, donut), true, 'point in outer ring outside hole');
  assert.equal(api.pointInFeature(5, 5, donut), false, 'point inside hole is excluded');
}

// ── Catalog lookup (listRegions / findRegion) ──
{
  assert.deepEqual(api.listRegions(null), []);
  assert.equal(api.findRegion({ regions: [] }, 'x'), null);
  const catalog = {
    defaultId: 'b',
    regions: [
      { id: 'a', label: 'A' },
      { id: 'b', label: 'B' },
    ],
  };
  assert.equal(api.findRegion(catalog, 'a').id, 'a');
  assert.equal(api.findRegion(catalog, 'missing').id, 'b', 'falls back to defaultId');
  assert.equal(api.findRegion({ regions: catalog.regions }, 'missing').id, 'a', 'falls back to first region');
}

// ── buildSimpleMaskGeoJSON & buildMaskGeoJSON compatibility wrapper ──
{
  const mask = api.buildMaskGeoJSON(square);
  const simple = api.buildSimpleMaskGeoJSON(square);
  assert.deepEqual(mask, simple, 'buildMaskGeoJSON delegates to buildSimpleMaskGeoJSON');
  assert.equal(mask.type, 'FeatureCollection');
  assert.equal(mask.features.length, 1);
  const rings = mask.features[0].geometry.coordinates;
  assert.equal(rings.length, 2, 'world outer ring + 1 region hole');
  assert.ok(api.signedArea(rings[0]) > 0, 'outer world ring is CCW');
  assert.ok(api.signedArea(rings[1]) < 0, 'region hole ring is CW');
  assert.equal(api.pointInFeature(101, 37, mask.features[0]), false, 'inside region stays open');
  assert.equal(api.pointInFeature(99, 37, mask.features[0]), true, 'outside region is masked');
  assert.equal(api.pointInFeature(0, 0, mask.features[0]), true, 'far world is masked');
  assert.equal(api.buildSimpleMaskGeoJSON(null), null);
}

// ── Real catalog regions (Beijing / Jiangsu / Shanghai / China) ──
{
  globalThis.window = globalThis;
  require(join(here, 'region-isolate-data.js'));
  const data = globalThis.REGION_ISOLATE_DATA;

  const jiangsu = api.findRegion(data, 'jiangsu');
  assert.ok(jiangsu && jiangsu.feature);
  const jMask = api.buildMaskGeoJSON(jiangsu.feature);
  assert.equal(api.pointInFeature(118.78, 32.06, jiangsu.feature), true, 'Nanjing in Jiangsu');
  assert.equal(api.pointInFeature(118.78, 32.06, jMask.features[0]), false, 'Nanjing stays open');
  assert.equal(api.pointInFeature(117.28, 31.86, jMask.features[0]), true, 'Hefei is masked');

  const shanghai = api.findRegion(data, 'shanghai');
  assert.ok(shanghai && shanghai.feature);
  const sMask = api.buildMaskGeoJSON(shanghai.feature);
  assert.equal(api.pointInFeature(121.47, 31.23, shanghai.feature), true, 'Pudong in Shanghai');
  assert.equal(api.pointInFeature(121.47, 31.23, sMask.features[0]), false, 'Pudong stays open');
  assert.equal(api.pointInFeature(120.6, 31.3, sMask.features[0]), true, 'west of Shanghai is masked');

  const beijing = api.findRegion(data, 'beijing');
  assert.ok(beijing && beijing.feature);
  const bjNar = api.narrativeFeature(beijing.feature);
  assert.ok(bjNar);
  assert.equal(bjNar.geometry.type, 'Polygon', 'Beijing narrative drops OSM specks');
  assert.equal(api.pointInFeature(116.397, 39.909, bjNar), true, 'Tiananmen in Beijing');
  assert.equal(api.pointInFeature(117.667, 39.224, bjNar), false, 'Beijing narrative drops OSM speck');
  const bMask = api.buildMaskGeoJSON(beijing.feature);
  assert.equal(api.pointInFeature(116.397, 39.909, bMask.features[0]), false, 'Tiananmen stays open');
  assert.equal(api.pointInFeature(115.97, 39.49, bMask.features[0]), true, 'Zhuozhou is masked');
  assert.equal(api.pointInFeature(117.667, 39.224, bMask.features[0]), true, 'OSM speck is masked');

  const china = api.findRegion(data, 'china');
  const chinaNar = api.narrativeFeature(china.feature);
  assert.equal(api.pointInFeature(110.35, 19.2, chinaNar), true, 'Hainan stays on China isolate');
  assert.equal(api.pointInFeature(121.0, 23.7, chinaNar), true, 'Taiwan stays on China isolate');
  const chinaPolys = chinaNar.geometry.type === 'Polygon' ? 1 : chinaNar.geometry.coordinates.length;
  assert.ok(chinaPolys >= 3, 'China isolate keeps mainland + Hainan + Taiwan');
  const chinaMask = api.buildSimpleMaskGeoJSON(china.feature);
  assert.equal(chinaMask.features.length, 1);
  assert.ok(chinaMask.features[0].geometry.coordinates.length >= 4);
  assert.equal(api.pointInFeature(110.35, 19.2, chinaMask.features[0]), false, 'Hainan open in mask');
  assert.equal(api.pointInFeature(121.0, 23.7, chinaMask.features[0]), false, 'Taiwan open in mask');
  assert.equal(api.pointInFeature(0, 0, chinaMask.features[0]), true, 'open ocean masked');
}

// ── narrativeFeature：完整领土 / 海域岛群小岛保留策略 ──
{
  function rect(x, y, w, h) {
    return [[[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]]];
  }
  function polyCount(f) {
    return f.geometry.type === 'Polygon' ? 1 : f.geometry.coordinates.length;
  }

  const islandGeom = {
    type: 'MultiPolygon',
    coordinates: [rect(80, 20, 20, 20), [rect(114, 10, 0.05, 0.05)[0]]],
  };
  assert.equal(
    polyCount(api.narrativeFeature({ type: 'Feature', properties: {}, geometry: islandGeom })),
    1,
    'nation silhouette without flag drops islets'
  );
  assert.equal(
    polyCount(api.narrativeFeature({ type: 'Feature', properties: { keepMaritimeIslands: true }, geometry: islandGeom })),
    2,
    'keepMaritimeIslands keeps islets'
  );
  assert.equal(
    polyCount(api.narrativeFeature({ type: 'Feature', properties: { completeTerritory: true }, geometry: islandGeom })),
    2,
    'completeTerritory keeps islets'
  );

  const groupGeom = {
    type: 'MultiPolygon',
    coordinates: [
      [rect(111.46, 16.2, 0.13, 0.1)[0]],
      [rect(112.2, 16.99, 0.1, 0.04)[0]],
      [rect(112.22, 16.75, 0.002, 0.002)[0]],
    ],
  };
  assert.equal(
    polyCount(api.narrativeFeature({ type: 'Feature', properties: {}, geometry: groupGeom })),
    2,
    'island group without flag drops speck'
  );
  assert.equal(
    polyCount(api.narrativeFeature({ type: 'Feature', properties: { completeTerritory: true }, geometry: groupGeom })),
    3,
    'completeTerritory island group keeps every islet'
  );
}

console.log('region-isolate.test.mjs ok');
