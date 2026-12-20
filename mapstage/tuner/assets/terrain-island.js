/**
 * Independent terrain island: clip MapLibre terrain to a polygon using a
 * Mercator clip texture and drop-down skirt mesh. Requires the patched
 * maplibre-gl build (__ANTIQUE_TERRAIN_CLIP_PATCH).
 *
 * Browser: window.AntiqueTerrainIsland
 * Node:    module.exports
 */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.AntiqueTerrainIsland = api;
})(typeof window !== 'undefined' ? window : globalThis, function (root) {
  'use strict';

  var CLIP_MAX = 2048;
  var CLIP_MIN = 512;
  // Extra window kept ahead of the view (fraction of view span, per side).
  var CLIP_LEAD = 0.22;
  var WALL_LAYER_ID = 'region-island-walls';
  var VOID = '#14110e';
  var PAPER = VOID;

  var EARTH_M = 40075016.686;
  var DROP_MIN = 18000;
  var DROP_MAX = 100000;
  var DROP_TILE_FRAC = 0.16;

  var CHINA_SEAS = [
    { lng0: 117.0, lng1: 132.0, lat0: 21.2, lat1: 41.3 },
    { lng0: 105.5, lng1: 122.0, lat0: 3.0, lat1: 23.8 },
  ];
  var STRATA_LINE = [26 / 255, 20 / 255, 16 / 255];
  var STRATA_WATER = [
    { t: 0.15, rgb: [61 / 255, 83 / 255, 72 / 255] },
    { t: 0.4, rgb: [166 / 255, 124 / 255, 82 / 255] },
    { t: 1, rgb: [58 / 255, 46 / 255, 36 / 255] },
  ];
  var STRATA_LAND = [
    { t: 0.1, rgb: [196 / 255, 160 / 255, 106 / 255] },
    { t: 0.3, rgb: [139 / 255, 115 / 255, 85 / 255] },
    { t: 1, rgb: [58 / 255, 46 / 255, 36 / 255] },
  ];

  function regionApi() {
    if (root && root.REGION_ISOLATE) return root.REGION_ISOLATE;
    if (typeof module === 'object' && module.exports && typeof require === 'function') {
      try {
        return require('./region-isolate.js');
      } catch (e) {
        return null;
      }
    }
    return null;
  }

  function lngLatToMercator(lng, lat) {
    var x = (Number(lng) + 180) / 360;
    var sin = Math.sin((Number(lat) * Math.PI) / 180);
    sin = Math.min(Math.max(sin, -0.9999), 0.9999);
    var y = 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI);
    return [x, y];
  }

  function mercatorToLngLat(x, y) {
    var lng = Number(x) * 360 - 180;
    var n = Math.PI * (1 - 2 * Number(y));
    var lat = (180 / Math.PI) * Math.atan(Math.sinh(n));
    return [lng, lat];
  }

  function mercatorBbox(feature) {
    var api = regionApi();
    var box = api && feature ? api.featureBbox(feature) : null;
    if (!box) return null;
    var a = lngLatToMercator(box[0], box[3]);
    var b = lngLatToMercator(box[2], box[1]);
    var pad = Math.max((b[0] - a[0]) * 0.04, (b[1] - a[1]) * 0.04, 0.0004);
    return {
      x0: Math.max(0, Math.min(a[0], b[0]) - pad),
      y0: Math.max(0, Math.min(a[1], b[1]) - pad),
      x1: Math.min(1, Math.max(a[0], b[0]) + pad),
      y1: Math.min(1, Math.max(a[1], b[1]) + pad),
    };
  }

  function featureFitsClipTexture(map, feature) {
    var full = mercatorBbox(feature);
    if (!full) return false;
    var z = map && typeof map.getZoom === 'function' ? Number(map.getZoom()) : 0;
    if (!isFinite(z) || z < 0) z = 0;
    var world = 512 * Math.pow(2, z);
    return (full.x1 - full.x0) * world <= CLIP_MAX && (full.y1 - full.y0) * world <= CLIP_MAX;
  }

  function tileIntersectsMerc(tile, merc) {
    if (!tile || !tile.tileID || !merc) return true;
    var id = tile.tileID.canonical;
    var scale = 1 << id.z;
    var x0 = id.x / scale;
    var y0 = id.y / scale;
    var s = 1 / scale;
    return !(x0 + s < merc.x0 || x0 > merc.x1 || y0 + s < merc.y0 || y0 > merc.y1);
  }

  // Summed-area table of inside texels (red >= 128), built once per clip image.
  function clipSat(clip) {
    var img = clip && clip._image;
    if (!img || !img.data) return null;
    if (clip._sat && clip._satFor === img) return clip._sat;
    var w = img.width;
    var h = img.height;
    var W1 = w + 1;
    var sat = new Uint32Array(W1 * (h + 1));
    var d = img.data;
    for (var y = 0; y < h; y++) {
      var run = 0;
      var row = (y + 1) * W1;
      var prev = y * W1;
      for (var x = 0; x < w; x++) {
        if (d[(y * w + x) * 4] >= 128) run++;
        sat[row + x + 1] = sat[prev + x + 1] + run;
      }
    }
    clip._sat = sat;
    clip._satFor = img;
    return sat;
  }

  function tileHitsClip(tile) {
    var clip = root.__antiqueTerrainClip;
    if (!clip || !clip.enabled) return true;
    if (clip.merc && !tileIntersectsMerc(tile, clip.merc)) return false;
    if (!clip._image) return true;
    var id = tile && tile.tileID && tile.tileID.canonical;
    if (!id) return true;
    var scale = 1 << id.z;
    var x0 = id.x / scale;
    var y0 = id.y / scale;
    var s = 1 / scale;
    var merc = clip.merc;
    var img = clip._image;
    if (!merc || !img) return true;
    var sat = clipSat(clip);
    var w = img.width;
    var h = img.height;
    var sx = merc.x1 - merc.x0;
    var sy = merc.y1 - merc.y0;
    if (!sat || !(sx > 0) || !(sy > 0)) return true;
    // Exact test: any inside texel under the tile footprint keeps the tile.
    var px0 = Math.max(0, Math.floor(((x0 - merc.x0) / sx) * w) - 1);
    var py0 = Math.max(0, Math.floor(((y0 - merc.y0) / sy) * h) - 1);
    var px1 = Math.min(w, Math.ceil(((x0 + s - merc.x0) / sx) * w) + 1);
    var py1 = Math.min(h, Math.ceil(((y0 + s - merc.y0) / sy) * h) + 1);
    if (px1 <= px0 || py1 <= py0) return false;
    var W1 = w + 1;
    var inside = sat[py1 * W1 + px1] - sat[py0 * W1 + px1] - sat[py1 * W1 + px0] + sat[py0 * W1 + px0];
    return inside > 0;
  }

  function filterTiles(tiles) {
    var clip = root.__antiqueTerrainClip;
    if (!clip || !clip.enabled) return tiles;
    var out = [];
    for (var i = 0; i < tiles.length; i++) {
      if (tileHitsClip(tiles[i])) out.push(tiles[i]);
    }
    return out;
  }

  function unionMerc(a, b) {
    if (!a) return b;
    if (!b) return a;
    return {
      x0: Math.min(a.x0, b.x0),
      y0: Math.min(a.y0, b.y0),
      x1: Math.max(a.x1, b.x1),
      y1: Math.max(a.y1, b.y1),
    };
  }

  function viewMercatorFromUnproject(map, mid, minLim) {
    if (!map || typeof map.unproject !== 'function' || typeof map.getCanvas !== 'function') return null;
    var canvas = map.getCanvas();
    if (!canvas) return null;
    var cssW = canvas.clientWidth || canvas.width || 0;
    var cssH = canvas.clientHeight || canvas.height || 0;
    if (!(cssW > 8 && cssH > 8)) return null;
    var mercs = [];
    var dists = [];
    var nx = 5;
    var ny = 5;
    var ix;
    var iy;
    for (iy = 0; iy <= ny; iy++) {
      for (ix = 0; ix <= nx; ix++) {
        var ll = map.unproject([cssW * (ix / nx), cssH * (iy / ny)]);
        if (!ll || !isFinite(ll.lng) || !isFinite(ll.lat) || Math.abs(ll.lat) > 85) continue;
        var m = lngLatToMercator(ll.lng, ll.lat);
        mercs.push(m);
        if (mid) dists.push(Math.max(Math.abs(m[0] - mid[0]), Math.abs(m[1] - mid[1])));
      }
    }
    if (mercs.length < 4) return null;
    // Far-field rays at high pitch land hundreds of tiles away. Cap reach by
    // what one clip texture can hold at ~0.7 texel/px.
    var lim = minLim > 0 ? minLim : 0.05;
    if (dists.length) {
      var zNow = typeof map.getZoom === 'function' ? Number(map.getZoom()) : 0;
      var reach = (CLIP_MAX * 0.75) / (512 * Math.pow(2, Math.max(0, isFinite(zNow) ? zNow : 0)));
      lim = Math.max(reach, minLim > 0 ? minLim : 0.00008);
    }
    var x0 = 1;
    var y0 = 1;
    var x1 = 0;
    var y1 = 0;
    for (var i = 0; i < mercs.length; i++) {
      var mx = mercs[i][0];
      var my = mercs[i][1];
      if (mid) {
        mx = mid[0] + Math.max(-lim, Math.min(lim, mx - mid[0]));
        my = mid[1] + Math.max(-lim, Math.min(lim, my - mid[1]));
      }
      if (mx < x0) x0 = mx;
      if (my < y0) y0 = my;
      if (mx > x1) x1 = mx;
      if (my > y1) y1 = my;
    }
    if (!(x1 > x0 && y1 > y0)) return null;
    var pad = Math.max((x1 - x0) * 0.1, (y1 - y0) * 0.1, 0.00003);
    return { x0: x0 - pad, y0: y0 - pad, x1: x1 + pad, y1: y1 + pad };
  }

  // narrativeFeature allocates a fresh geometry per call; cache the last pair.
  var nfIn = null;
  var nfOut = null;
  function narrativeCached(feature) {
    if (!feature) return null;
    if (feature === nfOut) return feature;
    if (feature === nfIn) return nfOut;
    var api = regionApi();
    var out = api && api.narrativeFeature ? api.narrativeFeature(feature) : feature;
    nfIn = feature;
    nfOut = out;
    return out;
  }

  function mercKey(m) {
    return (
      m.x0.toFixed(6) + ',' + m.y0.toFixed(6) + ',' + m.x1.toFixed(6) + ',' + m.y1.toFixed(6)
    );
  }

  function clipMercatorBbox(map, feature) {
    feature = narrativeCached(feature);
    var full = mercatorBbox(feature);
    if (!full) return null;
    if (!map) return full;
    var pitch = typeof map.getPitch === 'function' ? map.getPitch() : 0;
    var view = null;
    var mid = null;
    var nadirHalf = 0;
    if (typeof map.getCenter === 'function' && typeof map.getZoom === 'function') {
      var z = map.getZoom();
      var c = map.getCenter();
      mid = lngLatToMercator(c.lng, c.lat);
      var canvas = typeof map.getCanvas === 'function' ? map.getCanvas() : null;
      var cssW = (canvas && (canvas.clientWidth || canvas.width)) || 1280;
      var cssH = (canvas && (canvas.clientHeight || canvas.height)) || 800;
      var tiles = Math.max(cssW, cssH) / 512;
      nadirHalf = ((tiles * 0.8) / Math.pow(2, Math.max(z, 0))) * 1.08;
      view = {
        x0: mid[0] - nadirHalf,
        y0: mid[1] - nadirHalf,
        x1: mid[0] + nadirHalf,
        y1: mid[1] + nadirHalf,
      };
    }
    view = unionMerc(view, viewMercatorFromUnproject(map, mid, nadirHalf));
    if (pitch <= 28 && typeof map.getBounds === 'function') {
      var b = map.getBounds();
      var sw = lngLatToMercator(b.getWest(), b.getSouth());
      var ne = lngLatToMercator(b.getEast(), b.getNorth());
      var bx0 = Math.min(sw[0], ne[0]);
      var by0 = Math.min(sw[1], ne[1]);
      var bx1 = Math.max(sw[0], ne[0]);
      var by1 = Math.max(sw[1], ne[1]);
      var px = Math.max((bx1 - bx0) * 0.08, 0.0002);
      var py = Math.max((by1 - by0) * 0.08, 0.0002);
      var boundsView = { x0: bx0 - px, y0: by0 - py, x1: bx1 + px, y1: by1 + py };
      if (!view) view = boundsView;
      else {
        view = {
          x0: Math.max(view.x0, boundsView.x0),
          y0: Math.max(view.y0, boundsView.y0),
          x1: Math.min(view.x1, boundsView.x1),
          y1: Math.min(view.y1, boundsView.y1),
        };
      }
    }
    if (!view) return full;
    var x0 = Math.max(full.x0, view.x0);
    var y0 = Math.max(full.y0, view.y0);
    var x1 = Math.min(full.x1, view.x1);
    var y1 = Math.min(full.y1, view.y1);
    if (x1 - x0 < 1e-8 || y1 - y0 < 1e-8) return full;
    var need = { x0: x0, y0: y0, x1: x1, y1: y1 };

    // Whole land fits one texture: never window it, panning cannot expose an edge.
    if (featureFitsClipTexture(map, feature)) return full;

    var zSnap = typeof map.getZoom === 'function' ? map.getZoom() : 4;
    var q = Math.pow(0.5, Math.floor(zSnap) + 5);
    var world = 512 * Math.pow(2, Math.max(0, isFinite(zSnap) ? zSnap : 0));
    var padX = (need.x1 - need.x0) * CLIP_LEAD;
    var padY = (need.y1 - need.y0) * CLIP_LEAD;
    var cand = {
      x0: Math.max(full.x0, Math.floor((need.x0 - padX) / q) * q),
      y0: Math.max(full.y0, Math.floor((need.y0 - padY) / q) * q),
      x1: Math.min(full.x1, Math.ceil((need.x1 + padX) / q) * q),
      y1: Math.min(full.y1, Math.ceil((need.y1 + padY) / q) * q),
    };

    // Hysteresis: keep the live window while it still covers the view and is
    // not much looser than a fresh one.
    var clip = root.__antiqueTerrainClip;
    var cur = clip && clip.enabled && clip.merc && clip._fullKey === mercKey(full) ? clip.merc : null;
    if (cur) {
      var eps = 1e-9;
      var covers =
        cur.x0 <= need.x0 + eps &&
        cur.y0 <= need.y0 + eps &&
        cur.x1 >= need.x1 - eps &&
        cur.y1 >= need.y1 - eps;
      var curSpan = Math.max(cur.x1 - cur.x0, cur.y1 - cur.y0);
      var candSpan = Math.max(cand.x1 - cand.x0, cand.y1 - cand.y0);
      var curRes = Math.min(1, CLIP_MAX / (curSpan * world));
      var candRes = Math.min(1, CLIP_MAX / (candSpan * world));
      if (covers && candRes <= curRes * 1.25) {
        return { x0: cur.x0, y0: cur.y0, x1: cur.x1, y1: cur.y1 };
      }
    }
    return cand;
  }

  function inChinaSeas(lng, lat) {
    for (var i = 0; i < CHINA_SEAS.length; i++) {
      var b = CHINA_SEAS[i];
      if (lng >= b.lng0 && lng <= b.lng1 && lat >= b.lat0 && lat <= b.lat1) return true;
    }
    return false;
  }

  function chinaLandFeature() {
    var data = root.REGION_ISOLATE_DATA;
    var api = regionApi();
    if (!data || !api || typeof api.findRegion !== 'function') return null;
    var r = api.findRegion(data, 'china');
    var feat = r && r.feature;
    if (feat && typeof api.narrativeFeature === 'function') feat = api.narrativeFeature(feat) || feat;
    return feat || null;
  }

  function isRimWaterLngLat(lng, lat, chinaFeat) {
    var api = regionApi();
    var land = chinaFeat || chinaLandFeature();
    if (land && api && typeof api.pointInFeature === 'function' && api.pointInFeature(lng, lat, land)) {
      return false;
    }
    return inChinaSeas(lng, lat);
  }

  function strataUv(drop, dropMax) {
    var d = Number(drop);
    var m = Number(dropMax);
    if (!(m > 0) || !isFinite(d)) return 0;
    var uv = d / m;
    if (uv < 0) return 0;
    if (uv > 1) return 1;
    return uv;
  }

  function strataRgb(uv, water, opts) {
    opts = opts || {};
    uv = Number(uv) + (opts.tilt || 0) + (opts.noise || 0);
    if (uv < 0) uv = 0;
    if (uv > 1) uv = 1;
    var layers = water ? STRATA_WATER : STRATA_LAND;
    var rgb = layers[layers.length - 1].rgb;
    var i;
    for (i = 0; i < layers.length; i++) {
      if (uv < layers[i].t || i === layers.length - 1) {
        rgb = layers[i].rgb;
        break;
      }
    }
    var lineW = opts.lineWidth || 0;
    if (lineW > 0) {
      for (i = 0; i < layers.length - 1; i++) {
        if (Math.abs(uv - layers[i].t) <= lineW) return STRATA_LINE.slice();
      }
    }
    return rgb.slice();
  }

  function fillFeatureMask(ctx, feature, merc, w, h) {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);
    if (!feature || !merc) return;
    var spanX = merc.x1 - merc.x0;
    var spanY = merc.y1 - merc.y0;
    if (!(spanX > 0) || !(spanY > 0)) return;
    ctx.fillStyle = '#fff';
    var geom = feature.geometry;
    var polys = !geom || !geom.coordinates
      ? []
      : geom.type === 'Polygon'
        ? [geom.coordinates]
        : geom.coordinates;
    for (var p = 0; p < polys.length; p++) {
      var rings = polys[p] || [];
      ctx.beginPath();
      for (var r = 0; r < rings.length; r++) {
        var ring = rings[r];
        if (!ring || ring.length < 3) continue;
        for (var i = 0; i < ring.length; i++) {
          var m = lngLatToMercator(ring[i][0], ring[i][1]);
          var x = ((m[0] - merc.x0) / spanX) * w;
          var y = ((m[1] - merc.y0) / spanY) * h;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
      }
      ctx.fill('evenodd');
    }
  }

  function seaBoxesTouchMerc(merc) {
    for (var i = 0; i < CHINA_SEAS.length; i++) {
      var b = CHINA_SEAS[i];
      var a = lngLatToMercator(b.lng0, b.lat1);
      var c = lngLatToMercator(b.lng1, b.lat0);
      if (!(c[0] < merc.x0 || a[0] > merc.x1 || c[1] < merc.y0 || a[1] > merc.y1)) return true;
    }
    return false;
  }

  function paintClipWater(image, merc) {
    if (!image || !merc || !image.data) return image;
    var w = image.width;
    var h = image.height;
    var data = image.data;
    var n = w * h;
    var i;
    // Window clear of every sea box: nothing to mark, skip the land raster.
    if (!seaBoxesTouchMerc(merc)) {
      for (i = 0; i < n; i++) data[i * 4 + 1] = 0;
      return image;
    }
    var land = null;
    try {
      var china = chinaLandFeature();
      var doc = (root && root.document) || (typeof document !== 'undefined' ? document : null);
      if (china && doc) {
        var canvas = doc.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        var ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
        fillFeatureMask(ctx, china, merc, w, h);
        land = ctx.getImageData(0, 0, w, h);
      }
    } catch (e) {
      land = null;
    }
    var spanX = merc.x1 - merc.x0;
    var spanY = merc.y1 - merc.y0;
    var landData = land && land.data;
    var lngs = new Float64Array(w);
    var lats = new Float64Array(h);
    var x;
    var y;
    for (x = 0; x < w; x++) lngs[x] = (merc.x0 + ((x + 0.5) / w) * spanX) * 360 - 180;
    for (y = 0; y < h; y++) lats[y] = mercatorToLngLat(0, merc.y0 + ((y + 0.5) / h) * spanY)[1];
    i = 0;
    for (y = 0; y < h; y++) {
      var lat = lats[y];
      for (x = 0; x < w; x++, i++) {
        var onLand = landData ? landData[i * 4] >= 128 : false;
        data[i * 4 + 1] = !onLand && inChinaSeas(lngs[x], lat) ? 255 : 0;
      }
    }
    return image;
  }

  function rasterizeClip(feature, merc) {
    var w = CLIP_MAX;
    var h = CLIP_MAX;
    var spanX = merc.x1 - merc.x0;
    var spanY = merc.y1 - merc.y0;
    if (spanX > spanY) h = Math.max(CLIP_MIN, Math.round(CLIP_MAX * (spanY / spanX)));
    else w = Math.max(CLIP_MIN, Math.round(CLIP_MAX * (spanX / spanY)));
    var doc = (root && root.document) || document;
    var canvas = doc.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    var ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
    fillFeatureMask(ctx, feature, merc, w, h);
    var image = ctx.getImageData(0, 0, w, h);
    paintClipWater(image, merc);
    return image;
  }

  function uploadTexture(gl, image) {
    var hasGet = typeof gl.getParameter === 'function';
    var prevTex = hasGet ? gl.getParameter(gl.TEXTURE_BINDING_2D) : null;
    var prevFlipY = hasGet ? gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL) : null;
    var tex = gl.createTexture();
    try {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    } catch (err) {
      try {
        if (tex && typeof gl.deleteTexture === 'function') gl.deleteTexture(tex);
      } catch (e2) {
        /* ignore */
      }
      throw err;
    } finally {
      if (hasGet) {
        if (prevFlipY != null) gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, prevFlipY);
        gl.bindTexture(gl.TEXTURE_2D, prevTex);
      }
    }
    return tex;
  }

  function dropMetersForMap(map) {
    var z = 7;
    if (map && typeof map.getZoom === 'function') {
      var zg = Number(map.getZoom());
      if (isFinite(zg) && zg > 0) z = zg;
    }
    var tileZ = Math.max(0, Math.floor(z));
    var drop = (EARTH_M / Math.pow(2, tileZ)) * DROP_TILE_FRAC;
    if (!isFinite(drop) || drop < DROP_MIN) drop = DROP_MIN;
    if (drop > DROP_MAX) drop = DROP_MAX;
    return drop;
  }

  function ensureClipState() {
    if (!root.__antiqueTerrainClip) {
      root.__antiqueTerrainClip = {
        enabled: false,
        texture: null,
        origin: [0, 0],
        size: [1, 1],
        merc: null,
        filterTiles: filterTiles,
      };
    }
    return root.__antiqueTerrainClip;
  }

  function getMapGl(map) {
    try {
      if (map && map.painter && map.painter.context && map.painter.context.gl) {
        return map.painter.context.gl;
      }
    } catch (e) {
      /* ignore */
    }
    try {
      var canvas = map && map.getCanvas && map.getCanvas();
      if (!canvas) return null;
      return canvas.getContext('webgl2') || canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
    } catch (e2) {
      return null;
    }
  }

  function destroyTexture(map, tex) {
    try {
      var gl = getMapGl(map);
      if (gl && tex) gl.deleteTexture(tex);
    } catch (e) {
      /* ignore */
    }
  }

  function resetClipBuffers(map, clip) {
    clip.enabled = false;
    destroyTexture(clip._map || map, clip.texture);
    clip.texture = null;
    clip.merc = null;
    clip._key = '';
    clip._fullKey = '';
    clip._size = null;
    clip._image = null;
    clip._sat = null;
    clip._satFor = null;
    clip._map = null;
  }

  function unbindClipRemoveHook(map) {
    if (!map || !map.__antiqueTerrainClipRemoveHook) return;
    if (typeof map.off === 'function') {
      try {
        map.off('remove', map.__antiqueTerrainClipRemoveHook);
      } catch (e) {
        /* ignore */
      }
    }
    map.__antiqueTerrainClipRemoveHook = null;
  }

  function bindClipRemoveHook(map) {
    if (!map || typeof map.once !== 'function' || map.__antiqueTerrainClipRemoveHook) return;
    var onRemove = function () {
      map.__antiqueTerrainClipRemoveHook = null;
      var c = root.__antiqueTerrainClip;
      if (!c || (c._map && c._map !== map)) return;
      resetClipBuffers(map, c);
      nfIn = null;
      nfOut = null;
    };
    map.__antiqueTerrainClipRemoveHook = onRemove;
    map.once('remove', onRemove);
  }

  function setClip(map, feature, opts) {
    opts = opts || {};
    var clip = ensureClipState();
    var patched = !!root.__ANTIQUE_TERRAIN_CLIP_PATCH;
    if (!map || !patched) {
      clip.enabled = false;
      return { ok: false, reason: patched ? 'no-map' : 'unpatched-maplibre' };
    }
    var feat = narrativeCached(feature);
    if (!feat) {
      unbindClipRemoveHook(map);
      resetClipBuffers(map, clip);
      if (map.triggerRepaint) map.triggerRepaint();
      return { ok: true, enabled: false };
    }
    var merc = clipMercatorBbox(map, feat);
    if (!merc) {
      clip.enabled = false;
      return { ok: false, reason: 'bbox' };
    }
    var gl = getMapGl(map);
    if (!gl) {
      clip.enabled = false;
      return { ok: false, reason: 'no-gl' };
    }
    var key = mercKey(merc);
    var drop = dropMetersForMap(map);
    if (!opts.force && clip.enabled && clip.texture && clip._key === key && (!clip._map || clip._map === map)) {
      clip._map = map;
      bindClipRemoveHook(map);
      if (clip.drop !== drop) {
        clip.drop = drop;
        if (map.triggerRepaint) map.triggerRepaint();
      }
      return { ok: true, enabled: true, skipped: true, size: clip._size || [0, 0], drop: drop };
    }
    var image = rasterizeClip(feat, merc);
    var prevMap = clip._map || map;
    var prev = clip.texture;
    clip.texture = uploadTexture(gl, image);
    destroyTexture(prevMap, prev);
    if (prevMap && prevMap !== map) unbindClipRemoveHook(prevMap);
    clip.origin = [merc.x0, merc.y0];
    clip.size = [merc.x1 - merc.x0, merc.y1 - merc.y0];
    clip.merc = merc;
    clip._key = key;
    var fullBox = mercatorBbox(feat);
    clip._fullKey = fullBox ? mercKey(fullBox) : '';
    clip._size = [image.width, image.height];
    clip._image = image;
    clip._sat = null;
    clip._satFor = null;
    clip._map = map;
    clip.drop = drop;
    clip.enabled = true;
    bindClipRemoveHook(map);
    if (map.triggerRepaint) map.triggerRepaint();
    return { ok: true, enabled: true, size: [image.width, image.height], drop: drop };
  }

  function islandSky() {
    return {
      'sky-color': VOID,
      'horizon-color': VOID,
      'fog-color': VOID,
      'sky-horizon-blend': 0,
      'horizon-fog-blend': 1,
      'fog-ground-blend': 1,
    };
  }

  function clearClip(map) {
    return setClip(map, null);
  }

  function removeWallLayer(map) {
    if (!map) return;
    var impl = map.__antiqueIslandWalls;
    if (impl || (typeof map.getLayer === 'function' && map.getLayer(WALL_LAYER_ID))) {
      try {
        if (typeof map.removeLayer === 'function') map.removeLayer(WALL_LAYER_ID);
      } catch (e0) {
        /* ignore */
      }
      map.__antiqueIslandWalls = null;
    }
  }

  /** Remove-only compatibility helper: visible rim is the patched terrain mesh drop-down. */
  function syncWalls(map) {
    if (!map) return;
    var had =
      !!map.__antiqueIslandWalls ||
      (typeof map.getLayer === 'function' && !!map.getLayer(WALL_LAYER_ID));
    removeWallLayer(map);
    if (had && typeof map.triggerRepaint === 'function') map.triggerRepaint();
  }

  ensureClipState();

  return {
    WALL_LAYER_ID: WALL_LAYER_ID,
    CLIP_MAX: CLIP_MAX,
    lngLatToMercator: lngLatToMercator,
    mercatorToLngLat: mercatorToLngLat,
    mercatorBbox: mercatorBbox,
    featureFitsClipTexture: featureFitsClipTexture,
    clipMercatorBbox: clipMercatorBbox,
    tileIntersectsMerc: tileIntersectsMerc,
    tileHitsClip: tileHitsClip,
    filterTiles: filterTiles,
    rasterizeClip: rasterizeClip,
    uploadTexture: uploadTexture,
    paintClipWater: paintClipWater,
    inChinaSeas: inChinaSeas,
    isRimWaterLngLat: isRimWaterLngLat,
    strataUv: strataUv,
    strataRgb: strataRgb,
    STRATA_WATER: STRATA_WATER,
    STRATA_LAND: STRATA_LAND,
    STRATA_LINE: STRATA_LINE,
    dropMetersForMap: dropMetersForMap,
    setClip: setClip,
    clearClip: clearClip,
    islandSky: islandSky,
    PAPER: PAPER,
    VOID: VOID,
    syncWalls: syncWalls,
    patched: function () {
      return !!root.__ANTIQUE_TERRAIN_CLIP_PATCH;
    },
  };
});
