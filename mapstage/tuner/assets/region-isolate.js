/**
 * Region isolate helpers: world polygon with selected region as holes,
 * catalog lookup, narrative silhouette filtering, bbox, and point-in-polygon.
 * Narrative cartography only — not an official boundary.
 *
 * Browser: window.REGION_ISOLATE
 * Node:    module.exports
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.REGION_ISOLATE = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  var WORLD_RING = [
    [-180, -85],
    [180, -85],
    [180, 85],
    [-180, 85],
    [-180, -85],
  ];

  function closeRing(ring) {
    if (!ring || ring.length < 3) return null;
    var out = [];
    for (var i = 0; i < ring.length; i++) {
      out.push([Number(ring[i][0]), Number(ring[i][1])]);
    }
    var a = out[0];
    var b = out[out.length - 1];
    if (a[0] !== b[0] || a[1] !== b[1]) out.push([a[0], a[1]]);
    if (out.length < 4) return null;
    return out;
  }

  function signedArea(ring) {
    var area = 0;
    for (var i = 0; i < ring.length - 1; i++) {
      area += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
    }
    return area / 2;
  }

  function ensureWinding(ring, clockwise) {
    var closed = closeRing(ring);
    if (!closed) return null;
    var area = signedArea(closed);
    var isClockwise = area < 0;
    if (isClockwise === clockwise) return closed;
    var rev = closed.slice().reverse();
    return closeRing(rev);
  }

  function extractOuterRings(geom) {
    var rings = [];
    if (!geom || !geom.coordinates) return rings;
    if (geom.type === 'Polygon') {
      if (geom.coordinates[0]) rings.push(geom.coordinates[0]);
    } else if (geom.type === 'MultiPolygon') {
      for (var i = 0; i < geom.coordinates.length; i++) {
        var poly = geom.coordinates[i];
        if (poly && poly[0]) rings.push(poly[0]);
      }
    }
    return rings;
  }

  /**
   * Drop OSM speck rings (Beijing/Tianjin coastal fragments, tiny islets).
   * Nation-scale silhouettes (China) must keep Hainan / Taiwan: they are ~0.3%
   * of the mainland, so the 2% city/province cut would erase them.
   */
  var NARRATIVE_MIN_FRAC = 0.02;
  var NARRATIVE_MIN_AREA = 0.002;
  var NARRATIVE_NATION_AREA = 100;
  var NARRATIVE_NATION_MIN_AREA = 1;
  // Features flagged properties.keepMaritimeIslands / completeTerritory keep South China
  // Sea / Diaoyu islets that the size cuts above would drop.
  var NARRATIVE_NATION_MARITIME_MIN_AREA = 1e-6;

  function dominantOuterRings(geom, opts) {
    opts = opts || {};
    var rings = extractOuterRings(geom);
    if (rings.length <= 1) return rings;
    var areas = [];
    var maxA = 0;
    var i;
    for (i = 0; i < rings.length; i++) {
      var closed = closeRing(rings[i]);
      var a = closed ? Math.abs(signedArea(closed)) : 0;
      areas.push(a);
      if (a > maxA) maxA = a;
    }
    var nation = maxA >= NARRATIVE_NATION_AREA;
    var keepMaritime = !!(opts.keepMaritimeIslands || opts.completeTerritory);
    // Complete-territory shapes (nation, Tibet incl. Zangnan, island groups) keep every
    // ring; island groups are ~0.1 deg wide, so the relative / 1 deg² cuts would drop them.
    var cut = keepMaritime
      ? NARRATIVE_NATION_MARITIME_MIN_AREA
      : nation
        ? NARRATIVE_NATION_MIN_AREA
        : Math.max(maxA * NARRATIVE_MIN_FRAC, NARRATIVE_MIN_AREA);
    var out = [];
    for (i = 0; i < rings.length; i++) {
      if (areas[i] >= cut) out.push(rings[i]);
    }
    if (out.length) return out;
    var best = 0;
    for (i = 1; i < areas.length; i++) if (areas[i] > areas[best]) best = i;
    return [rings[best]];
  }

  function featureFromUnknown(input) {
    if (!input || typeof input !== 'object') return null;
    if (input.type === 'Feature' && input.geometry) {
      var g = input.geometry.type;
      if (g === 'Polygon' || g === 'MultiPolygon') return input;
      return null;
    }
    if (input.type === 'Polygon' || input.type === 'MultiPolygon') {
      return { type: 'Feature', properties: {}, geometry: input };
    }
    if (input.type === 'FeatureCollection' && Array.isArray(input.features)) {
      for (var i = 0; i < input.features.length; i++) {
        var f = featureFromUnknown(input.features[i]);
        if (f) return f;
      }
    }
    if (input.feature) return featureFromUnknown(input.feature);
    return null;
  }

  function narrativeFeature(input) {
    var feat = featureFromUnknown(input);
    if (!feat) return null;
    var props = feat.properties || {};
    var rings = dominantOuterRings(feat.geometry, props);
    if (!rings.length) return null;
    var polys = [];
    var i;
    for (i = 0; i < rings.length; i++) {
      var closed = closeRing(rings[i]);
      if (closed) polys.push([closed]);
    }
    if (!polys.length) return null;
    return {
      type: 'Feature',
      properties: props,
      geometry:
        polys.length === 1
          ? { type: 'Polygon', coordinates: polys[0] }
          : { type: 'MultiPolygon', coordinates: polys },
    };
  }

  function geometryBbox(geom) {
    if (!geom || !geom.coordinates) return null;
    var minX = Infinity;
    var minY = Infinity;
    var maxX = -Infinity;
    var maxY = -Infinity;
    function walk(node) {
      if (!node) return;
      if (typeof node[0] === 'number') {
        var x = Number(node[0]);
        var y = Number(node[1]);
        if (!isFinite(x) || !isFinite(y)) return;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
        return;
      }
      for (var i = 0; i < node.length; i++) walk(node[i]);
    }
    walk(geom.coordinates);
    if (!isFinite(minX) || minX > maxX) return null;
    return [minX, minY, maxX, maxY];
  }

  function featureBbox(featureOrGeom) {
    var geom = featureOrGeom;
    if (geom && geom.type === 'Feature') geom = geom.geometry;
    return geometryBbox(geom);
  }

  function bboxIntersects(a, b) {
    if (!a || !b) return true;
    return a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
  }

  function polygonFeature(rings) {
    return {
      type: 'Feature',
      properties: {},
      geometry: { type: 'Polygon', coordinates: rings },
    };
  }

  /**
   * One world ring minus region holes. Cheap enough for globe subdivision
   * and fallback masking when terrain-island clip is inactive.
   */
  function buildSimpleMaskGeoJSON(featureOrGeom) {
    var feat = narrativeFeature(featureOrGeom) || featureFromUnknown(featureOrGeom);
    if (!feat) return null;
    var rings = extractOuterRings(feat.geometry);
    if (!rings.length) return null;
    var outer = ensureWinding(WORLD_RING, false);
    if (!outer) return null;
    var holes = [];
    for (var i = 0; i < rings.length; i++) {
      var hole = ensureWinding(rings[i], true);
      if (hole && Math.abs(signedArea(hole)) > 1e-12) holes.push(hole);
    }
    if (!holes.length) return null;
    return {
      type: 'FeatureCollection',
      features: [polygonFeature([outer].concat(holes))],
    };
  }

  /** Compatibility alias: delegates to buildSimpleMaskGeoJSON. */
  function buildMaskGeoJSON(featureOrGeom) {
    return buildSimpleMaskGeoJSON(featureOrGeom);
  }

  function listRegions(data) {
    if (!data || typeof data !== 'object') return [];
    if (Array.isArray(data.regions)) return data.regions;
    return [];
  }

  function findRegion(data, id) {
    var regions = listRegions(data);
    if (!regions.length) return null;
    if (id) {
      for (var i = 0; i < regions.length; i++) {
        if (regions[i] && regions[i].id === id) return regions[i];
      }
    }
    var fallbackId = data.defaultId;
    if (fallbackId) {
      for (var j = 0; j < regions.length; j++) {
        if (regions[j] && regions[j].id === fallbackId) return regions[j];
      }
    }
    return regions[0];
  }

  function pointInRing(lng, lat, ring) {
    if (!ring || ring.length < 3) return false;
    var inside = false;
    for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      var xi = Number(ring[i][0]);
      var yi = Number(ring[i][1]);
      var xj = Number(ring[j][0]);
      var yj = Number(ring[j][1]);
      var denom = yj - yi;
      if (denom === 0) continue;
      var intersect = yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / denom + xi;
      if (intersect) inside = !inside;
    }
    return inside;
  }

  function pointInPolygonCoords(lng, lat, coords) {
    if (!coords || !coords[0]) return false;
    if (!pointInRing(lng, lat, coords[0])) return false;
    for (var h = 1; h < coords.length; h++) {
      if (pointInRing(lng, lat, coords[h])) return false;
    }
    return true;
  }

  function pointInFeature(lng, lat, featureOrGeom) {
    var feat = featureFromUnknown(featureOrGeom);
    if (!feat || !feat.geometry) return false;
    var geom = feat.geometry;
    if (geom.type === 'Polygon') return pointInPolygonCoords(lng, lat, geom.coordinates);
    if (geom.type === 'MultiPolygon') {
      for (var i = 0; i < geom.coordinates.length; i++) {
        if (pointInPolygonCoords(lng, lat, geom.coordinates[i])) return true;
      }
    }
    return false;
  }

  return {
    WORLD_RING: WORLD_RING,
    closeRing: closeRing,
    signedArea: signedArea,
    ensureWinding: ensureWinding,
    narrativeFeature: narrativeFeature,
    featureFromUnknown: featureFromUnknown,
    geometryBbox: geometryBbox,
    featureBbox: featureBbox,
    bboxIntersects: bboxIntersects,
    buildMaskGeoJSON: buildMaskGeoJSON,
    buildSimpleMaskGeoJSON: buildSimpleMaskGeoJSON,
    listRegions: listRegions,
    findRegion: findRegion,
    pointInRing: pointInRing,
    pointInFeature: pointInFeature,
  };
});
