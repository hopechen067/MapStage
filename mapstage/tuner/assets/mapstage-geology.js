/**
 * MapStage Geology 纯数学与数据内核（geology.json v1，规范见 references/geology.md）。
 *
 * 零 DOM、零 WebGL、零打包器依赖；CPU 隐式地质场求值与 GPU WebGL2 着色器（mapstage-geology-gl.js）
 * 使用完全同源的数学模型与 uniform 打包布局，保证点选拾取、单测和渲染逐像素一致。
 *
 * 能力：
 *   - 校验与规范化（lintGeology / validateGeology / normalizeModel）
 *   - 3D 隐式地质场求值（沉积层序 / 倾伏 / 盆地 / 隆起 / 褶皱 / 正逆走滑断层 / 不整合 / 侵入体 / 钻孔残差）
 *   - 真实数据适配（parseBoreholes CSV/JSON → IDW 残差场、fromSurfaceGeoJSON 断层与出露岩性）
 *   - 2D 半平面剖面裁剪（Sutherland-Hodgman）、水密 3D 地质块/掀盖/分层爆裂/断层面/钻孔柱网格生成
 *   - 3D 射线拾取（raycastMesh / pickAtRay）与确定性时间轴插值（geologyAt）
 *   - 内置 4 套中国典型地理地质模板（TEMPLATES）
 *
 * Browser: window.MapStageGeology
 * Node:    module.exports
 */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MapStageGeology = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  var MAX_STRATA = 16;
  var MAX_EVENTS = 12;
  var BOREHOLE_GRID = 32;
  var METERS_PER_DEG_LAT = 111320;
  var DEG2RAD = Math.PI / 180;

  var LITHOLOGIES = [
    { id: 'alluvium',  code: 0, label: '冲积砾石', defaultColor: '#d8c398' },
    { id: 'sandstone', code: 1, label: '砂岩',     defaultColor: '#c48b5c' },
    { id: 'shale',     code: 2, label: '页岩',     defaultColor: '#5f6866' },
    { id: 'limestone', code: 3, label: '灰岩',     defaultColor: '#8c9288' },
    { id: 'loess',     code: 4, label: '黄土',     defaultColor: '#d4b47c' },
    { id: 'granite',   code: 5, label: '花岗岩',   defaultColor: '#9e5846' },
    { id: 'basalt',    code: 6, label: '玄武岩',   defaultColor: '#3f434a' },
    { id: 'mudstone',  code: 7, label: '泥岩',     defaultColor: '#a66d52' },
  ];

  var LITHO_CODE = {};
  var LITHO_BY_ID = {};
  LITHOLOGIES.forEach(function (item) {
    LITHO_CODE[item.id] = item.code;
    LITHO_BY_ID[item.id] = item;
  });

  var EVENT_TYPES = ['tilt', 'basin', 'dome', 'fold', 'fault', 'unconformity', 'intrusion'];
  var EVENT_CODE = {
    tilt: 1,
    basin: 2,
    dome: 2,
    fold: 3,
    fault: 4,
    unconformity: 5,
    intrusion: 6,
  };
  var FAULT_KINDS = ['normal', 'reverse', 'strike-slip'];
  var FAULT_KIND_CODE = { normal: 0, reverse: 1, 'strike-slip': 2 };
  var SURFACE_MODES = ['map', 'lithology', 'blend'];
  var THEMES = ['parchment', 'natural', 'night'];

  var DEFAULT_STATE = {
    slice: 0,
    sliceAzimuth: 25,
    lidLift: 0,
    lidOpacity: 1,
    explode: 0,
    verticalScale: null,
    surfaceMode: null,
    highlightLayer: null,
    hiddenLayers: [],
    showFaults: true,
    showBoreholes: true,
    ghostCutHalf: true,
    faultPlaneOpacity: 0.35,
  };

  // ── 基础数学与颜色工具 ──────────────────────────────────────
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function clamp01(t) { return t < 0 ? 0 : t > 1 ? 1 : t; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function smoothstep(edge0, edge1, x) {
    if (edge1 === edge0) return x < edge0 ? 0 : 1;
    var t = clamp01((x - edge0) / (edge1 - edge0));
    return t * t * (3 - 2 * t);
  }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  function parseHexRgb(hex) {
    if (typeof hex !== 'string') return [0.55, 0.48, 0.38];
    var s = hex.trim();
    if (/^#[0-9a-f]{3}$/i.test(s)) {
      return [
        parseInt(s[1] + s[1], 16) / 255,
        parseInt(s[2] + s[2], 16) / 255,
        parseInt(s[3] + s[3], 16) / 255,
      ];
    }
    if (/^#[0-9a-f]{6}$/i.test(s)) {
      return [
        parseInt(s.slice(1, 3), 16) / 255,
        parseInt(s.slice(3, 5), 16) / 255,
        parseInt(s.slice(5, 7), 16) / 255,
      ];
    }
    return [0.55, 0.48, 0.38];
  }

  var EARTH_CIRCUMFERENCE_M = 40075016.68557849;

  function lngLatToMercator(lng, lat) {
    var x = (Number(lng) + 180) / 360;
    var sin = clamp(Math.sin(Number(lat) * DEG2RAD), -0.9999, 0.9999);
    var y = 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI);
    return [x, y];
  }

  function mercatorToLngLat(x, y) {
    var lng = Number(x) * 360 - 180;
    var n = Math.PI * (1 - 2 * Number(y));
    var lat = (180 / Math.PI) * Math.atan(Math.sinh(n));
    return [lng, lat];
  }

  function mercatorZ(altMeters, lat) {
    return Number(altMeters) / (EARTH_CIRCUMFERENCE_M * Math.max(0.05, Math.cos(Number(lat) * DEG2RAD)));
  }

  function invertMat4(m) {
    var out = new Float64Array(16);
    var a00 = m[0], a01 = m[1], a02 = m[2], a03 = m[3];
    var a10 = m[4], a11 = m[5], a12 = m[6], a13 = m[7];
    var a20 = m[8], a21 = m[9], a22 = m[10], a23 = m[11];
    var a30 = m[12], a31 = m[13], a32 = m[14], a33 = m[15];
    var b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10;
    var b03 = a01 * a12 - a02 * a11, b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12;
    var b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30, b08 = a20 * a33 - a23 * a30;
    var b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
    var det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
    if (!isFinite(det) || Math.abs(det) < 1e-30) return null;
    var inv = 1 / det;
    out[0]  = (a11 * b11 - a12 * b10 + a13 * b09) * inv;
    out[1]  = (a02 * b10 - a01 * b11 - a03 * b09) * inv;
    out[2]  = (a31 * b05 - a32 * b04 + a33 * b03) * inv;
    out[3]  = (a22 * b04 - a21 * b05 - a23 * b03) * inv;
    out[4]  = (a12 * b08 - a10 * b11 - a13 * b07) * inv;
    out[5]  = (a00 * b11 - a02 * b08 + a03 * b07) * inv;
    out[6]  = (a32 * b02 - a30 * b05 - a33 * b01) * inv;
    out[7]  = (a20 * b05 - a22 * b02 + a23 * b01) * inv;
    out[8]  = (a10 * b10 - a11 * b08 + a13 * b06) * inv;
    out[9]  = (a01 * b08 - a00 * b10 - a03 * b06) * inv;
    out[10] = (a30 * b04 - a31 * b02 + a33 * b00) * inv;
    out[11] = (a21 * b02 - a20 * b04 - a23 * b00) * inv;
    out[12] = (a11 * b07 - a10 * b09 - a12 * b06) * inv;
    out[13] = (a00 * b09 - a01 * b07 + a02 * b06) * inv;
    out[14] = (a31 * b01 - a30 * b03 - a32 * b00) * inv;
    out[15] = (a20 * b03 - a21 * b01 + a22 * b00) * inv;
    return out;
  }

  function unprojectNdc(invM, nx, ny, nz) {
    var x = invM[0] * nx + invM[4] * ny + invM[8] * nz + invM[12];
    var y = invM[1] * nx + invM[5] * ny + invM[9] * nz + invM[13];
    var z = invM[2] * nx + invM[6] * ny + invM[10] * nz + invM[14];
    var w = invM[3] * nx + invM[7] * ny + invM[11] * nz + invM[15];
    if (!isFinite(w) || Math.abs(w) < 1e-18) return null;
    return [x / w, y / w, z / w];
  }

  function screenPointToRay(mainMatrix, sx, sy, cssW, cssH) {
    if (!mainMatrix || !(cssW > 0 && cssH > 0)) return null;
    var invM = invertMat4(mainMatrix);
    if (!invM) return null;
    var nx = (sx / cssW) * 2 - 1;
    var ny = 1 - (sy / cssH) * 2;
    var pNear = unprojectNdc(invM, nx, ny, -1);
    var pFar = unprojectNdc(invM, nx, ny, 1);
    if (!pNear || !pFar) return null;
    var dx = pFar[0] - pNear[0];
    var dy = pFar[1] - pNear[1];
    var dz = pFar[2] - pNear[2];
    var len = Math.hypot(dx, dy, dz);
    if (!(len > 1e-15)) return null;
    return { origin: pNear, dir: [dx / len, dy / len, dz / len] };
  }

  // ── 区域多边形与局部坐标系 ───────────────────────────────────
  function ensureClosedRing(pts) {
    if (!Array.isArray(pts) || pts.length < 3) return null;
    var out = [];
    for (var i = 0; i < pts.length; i++) {
      var p = pts[i];
      if (!Array.isArray(p) || p.length < 2 || !isFinite(p[0]) || !isFinite(p[1])) return null;
      if (!out.length || out[out.length - 1][0] !== p[0] || out[out.length - 1][1] !== p[1]) {
        out.push([Number(p[0]), Number(p[1])]);
      }
    }
    if (out.length < 3) return null;
    var first = out[0];
    var last = out[out.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) out.push([first[0], first[1]]);
    if (out.length < 4) return null;
    return out;
  }

  function ringSignedArea(ring) {
    var sum = 0;
    for (var i = 0; i < ring.length - 1; i++) {
      sum += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
    }
    return sum * 0.5;
  }

  function ensureCCW(ring) {
    return ringSignedArea(ring) < 0 ? ring.slice().reverse() : ring.slice();
  }

  function bboxOfRing(ring) {
    var w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
    for (var i = 0; i < ring.length; i++) {
      var p = ring[i];
      if (p[0] < w) w = p[0];
      if (p[0] > e) e = p[0];
      if (p[1] < s) s = p[1];
      if (p[1] > n) n = p[1];
    }
    return [w, s, e, n];
  }

  function pointInRing(pt, ring) {
    var x = pt[0], y = pt[1], inside = false;
    for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      var xi = ring[i][0], yi = ring[i][1];
      var xj = ring[j][0], yj = ring[j][1];
      var intersect = ((yi > y) !== (yj > y)) && (x < ((xj - xi) * (y - yi)) / (yj - yi) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }

  function lookupRegionRing(regionId) {
    if (!regionId) return null;
    var data = root && root.REGION_ISOLATE_DATA;
    if (!data && typeof module === 'object' && module.exports && typeof require === 'function') {
      try {
        var iso = require('./region-isolate.js');
        if (iso && typeof iso.findRegion === 'function') {
          var found = iso.findRegion(regionId);
          if (found && found.feature) data = { regions: [found] };
        }
      } catch (e) { /* optional */ }
    }
    if (!data || !Array.isArray(data.regions)) return null;
    var rec = null;
    for (var i = 0; i < data.regions.length; i++) {
      if (data.regions[i].id === regionId) { rec = data.regions[i]; break; }
    }
    if (!rec || !rec.feature || !rec.feature.geometry) return null;
    var g = rec.feature.geometry;
    var best = null;
    var bestArea = -1;
    function consider(ring) {
      var closed = ensureClosedRing(ring);
      if (!closed) return;
      var a = Math.abs(ringSignedArea(closed));
      if (a > bestArea) { bestArea = a; best = closed; }
    }
    if (g.type === 'Polygon' && g.coordinates && g.coordinates[0]) consider(g.coordinates[0]);
    else if (g.type === 'MultiPolygon' && Array.isArray(g.coordinates)) {
      g.coordinates.forEach(function (poly) { if (poly && poly[0]) consider(poly[0]); });
    }
    if (!best) return null;
    // 轮廓降采样至合理顶点数（≤ 96）避免切块侧壁过密
    if (best.length > 97) {
      var step = Math.ceil((best.length - 1) / 88);
      var sub = [];
      for (var k = 0; k < best.length - 1; k += step) sub.push(best[k]);
      best = ensureClosedRing(sub) || best;
    }
    return ensureCCW(best);
  }

  function resolveRegion(region) {
    region = region || {};
    var ring = null;
    var bbox = null;
    var kind = region.kind || (region.polygon ? 'polygon' : region.regionId ? 'region' : 'bbox');
    if (kind === 'polygon' && Array.isArray(region.polygon)) {
      ring = ensureClosedRing(region.polygon);
      if (ring) { ring = ensureCCW(ring); bbox = bboxOfRing(ring); }
    } else if (kind === 'region' && region.regionId) {
      ring = lookupRegionRing(region.regionId);
      if (ring) bbox = bboxOfRing(ring);
    }
    if (!ring && Array.isArray(region.bbox) && region.bbox.length === 4) {
      var b = region.bbox.map(Number);
      if (b.every(isFinite) && b[2] > b[0] && b[3] > b[1]) {
        bbox = b;
        ring = ensureCCW([[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]], [b[0], b[1]]]);
      }
    }
    if (!ring || !bbox) return null;
    var centerLng = (bbox[0] + bbox[2]) * 0.5;
    var centerLat = (bbox[1] + bbox[3]) * 0.5;
    var kmPerDegLat = METERS_PER_DEG_LAT / 1000;
    var kmPerDegLng = kmPerDegLat * Math.max(0.05, Math.cos(centerLat * DEG2RAD));
    var spanXKm = (bbox[2] - bbox[0]) * kmPerDegLng;
    var spanYKm = (bbox[3] - bbox[1]) * kmPerDegLat;
    var m0 = lngLatToMercator(bbox[0], bbox[3]);
    var m1 = lngLatToMercator(bbox[2], bbox[1]);
    var baseElevation = isFinite(Number(region.baseElevation)) ? Number(region.baseElevation) : -5000;
    var verticalScale = isFinite(Number(region.verticalScale)) && Number(region.verticalScale) > 0 ? Number(region.verticalScale) : 6;
    var gridRes = clamp(Math.round(isFinite(Number(region.gridRes)) ? Number(region.gridRes) : 48), 8, 128);
    var datumElevation = region.datumElevation != null && isFinite(Number(region.datumElevation)) ? Number(region.datumElevation) : null;
    return {
      kind: kind,
      bbox: bbox,
      ring: ring,
      regionId: region.regionId || null,
      center: [centerLng, centerLat],
      kmPerDegLng: kmPerDegLng,
      kmPerDegLat: kmPerDegLat,
      spanXKm: spanXKm,
      spanYKm: spanYKm,
      merc: { x0: m0[0], y0: m0[1], x1: m1[0], y1: m1[1] },
      baseElevation: baseElevation,
      datumElevation: datumElevation,
      verticalScale: verticalScale,
      gridRes: gridRes,
    };
  }

  function lngLatToLocalKm(reg, lng, lat) {
    return [(lng - reg.center[0]) * reg.kmPerDegLng, (lat - reg.center[1]) * reg.kmPerDegLat];
  }

  function localKmToLngLat(reg, lx, ly) {
    return [reg.center[0] + lx / reg.kmPerDegLng, reg.center[1] + ly / reg.kmPerDegLat];
  }

  // ── 校验：lintGeology / validateGeology ──────────────────────
  function lintGeology(spec) {
    var errs = [];
    if (!spec || typeof spec !== 'object') return ['geology 模型必须是对象'];
    if (spec.version !== 1) errs.push('version 必须是 1');
    if (!spec.id || typeof spec.id !== 'string') errs.push('缺字符串 id');
    var reg = resolveRegion(spec.region);
    if (!reg) errs.push('region 必须提供合法 bbox [w,s,e,n]、polygon（≥3点）或有效 regionId');
    var strata = spec.strata;
    if (!Array.isArray(strata) || !strata.length) {
      errs.push('strata 至少包含 1 个地层');
    } else {
      if (strata.length > MAX_STRATA) errs.push('strata 最多 ' + MAX_STRATA + ' 层（当前 ' + strata.length + '）');
      var seen = {};
      strata.forEach(function (s, i) {
        if (!s || typeof s !== 'object') { errs.push('strata[' + i + '] 必须是对象'); return; }
        if (!s.id || typeof s.id !== 'string') errs.push('strata[' + i + '] 缺 id');
        else if (seen[s.id]) errs.push('strata[' + i + '] id 重复：' + s.id);
        else seen[s.id] = true;
        if (!s.name || typeof s.name !== 'string') errs.push('strata[' + i + '] 缺 name');
        if (LITHO_CODE[s.lithology] == null) errs.push('strata[' + i + '] 不支持的 lithology：' + s.lithology);
        if (!(Number(s.thickness) > 0)) errs.push('strata[' + i + '] thickness 必须 > 0');
        if (typeof s.color !== 'string' || !/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(s.color.trim())) {
          errs.push('strata[' + i + '] color 必须是 #rgb 或 #rrggbb');
        }
      });
    }
    var events = spec.events || [];
    if (!Array.isArray(events)) {
      errs.push('events 必须是数组');
    } else {
      if (events.length > MAX_EVENTS) errs.push('events 最多 ' + MAX_EVENTS + ' 个（当前 ' + events.length + '）');
      events.forEach(function (ev, i) {
        if (!ev || typeof ev !== 'object') { errs.push('events[' + i + '] 必须是对象'); return; }
        if (EVENT_TYPES.indexOf(ev.type) < 0) { errs.push('events[' + i + '] 不支持的 type：' + ev.type); return; }
        if (ev.type === 'fault') {
          if (ev.kind && FAULT_KINDS.indexOf(ev.kind) < 0) errs.push('events[' + i + '] 不支持的断层 kind：' + ev.kind);
          if (!Array.isArray(ev.line) || ev.line.length < 2) errs.push('events[' + i + '] fault 至少需要 2 个坐标点 line');
          if (ev.dip != null && !(Number(ev.dip) > 0 && Number(ev.dip) < 90)) errs.push('events[' + i + '] fault dip 必须在 (0, 90)');
        }
        if (ev.type === 'fold' && !(Number(ev.wavelengthKm) > 0)) {
          errs.push('events[' + i + '] fold 需要 wavelengthKm > 0');
        }
        if ((ev.type === 'basin' || ev.type === 'dome' || ev.type === 'intrusion') && (!Array.isArray(ev.center) || ev.center.length < 2)) {
          errs.push('events[' + i + '] ' + ev.type + ' 缺 center [lng, lat]');
        }
        if (ev.type === 'intrusion' && ev.lithology && LITHO_CODE[ev.lithology] == null) {
          errs.push('events[' + i + '] intrusion 不支持的 lithology：' + ev.lithology);
        }
      });
    }
    if (spec.style) {
      if (spec.style.surfaceMode && SURFACE_MODES.indexOf(spec.style.surfaceMode) < 0) {
        errs.push('style.surfaceMode 只能是 ' + SURFACE_MODES.join(' / '));
      }
      if (spec.style.theme && THEMES.indexOf(spec.style.theme) < 0) {
        errs.push('style.theme 只能是 ' + THEMES.join(' / '));
      }
    }
    if (spec.sources && spec.sources.boreholes) {
      if (!Array.isArray(spec.sources.boreholes)) {
        errs.push('sources.boreholes 必须是数组');
      } else {
        var stratumIds = {};
        (strata || []).forEach(function (s) { if (s && s.id) stratumIds[s.id] = true; });
        spec.sources.boreholes.forEach(function (bh, i) {
          if (!bh || !bh.id) errs.push('boreholes[' + i + '] 缺 id');
          if (!Array.isArray(bh && bh.lngLat) || bh.lngLat.length < 2) errs.push('boreholes[' + i + '] 缺 lngLat');
          if (!Array.isArray(bh && bh.intervals) || !bh.intervals.length) {
            errs.push('boreholes[' + i + '] 至少一段 intervals');
          } else {
            bh.intervals.forEach(function (iv, j) {
              if (!stratumIds[iv.layerId]) errs.push('boreholes[' + i + '].intervals[' + j + '] 未知 layerId：' + iv.layerId);
              if (!(Number(iv.bottomDepth) > Number(iv.topDepth))) errs.push('boreholes[' + i + '].intervals[' + j + '] bottomDepth 必须 > topDepth');
            });
          }
        });
      }
    }
    return errs;
  }

  function validateGeology(spec) {
    var errs = lintGeology(spec);
    if (errs.length) {
      var e = new Error('Geology 模型校验未通过（' + errs.length + ' 条）：\n' + errs.map(function (m, i) { return '  ' + (i + 1) + '. ' + m; }).join('\n'));
      e.name = 'GeologyValidationError';
      e.errors = errs;
      throw e;
    }
    return true;
  }

  // ── 真实数据适配：钻孔 CSV/JSON 与实测地质图 GeoJSON ─────────
  /**
   * 解析钻孔表：支持 JSON 数组或 CSV（表头：id,name,lng,lat,collarElevation,layerId,topDepth,bottomDepth）。
   */
  function parseBoreholes(input) {
    if (Array.isArray(input)) {
      return input.map(function (b, idx) {
        return {
          id: String(b.id || ('bh-' + (idx + 1))),
          name: String(b.name || b.id || ('钻孔 ' + (idx + 1))),
          lngLat: [Number(b.lngLat[0]), Number(b.lngLat[1])],
          collarElevation: isFinite(Number(b.collarElevation)) ? Number(b.collarElevation) : null,
          intervals: (b.intervals || []).map(function (iv) {
            return { layerId: String(iv.layerId), topDepth: Number(iv.topDepth), bottomDepth: Number(iv.bottomDepth) };
          }).sort(function (a, b2) { return a.topDepth - b2.topDepth; }),
        };
      });
    }
    if (typeof input !== 'string') return [];
    var trimmed = input.trim();
    if (!trimmed) return [];
    if (trimmed[0] === '[' || trimmed[0] === '{') {
      var parsed = JSON.parse(trimmed);
      return parseBoreholes(Array.isArray(parsed) ? parsed : (parsed.boreholes || []));
    }
    var lines = trimmed.replace(/\r\n?/g, '\n').split('\n').filter(function (l) { return l.trim() && !l.trim().startsWith('#'); });
    if (lines.length < 2) return [];
    var header = lines[0].split(',').map(function (s) { return s.trim(); });
    function col(name, aliases) {
      var list = [name].concat(aliases || []);
      for (var i = 0; i < list.length; i++) {
        var idx = header.indexOf(list[i]);
        if (idx >= 0) return idx;
      }
      return -1;
    }
    var iId = col('id', ['borehole', 'well']);
    var iName = col('name', ['label']);
    var iLng = col('lng', ['lon', 'longitude', 'x']);
    var iLat = col('lat', ['latitude', 'y']);
    var iCollar = col('collarElevation', ['collar', 'elevation', 'z']);
    var iLayer = col('layerId', ['layer', 'stratum']);
    var iTop = col('topDepth', ['top', 'from']);
    var iBot = col('bottomDepth', ['bottom', 'to']);
    if (iId < 0 || iLng < 0 || iLat < 0 || iLayer < 0 || iTop < 0 || iBot < 0) {
      throw new Error('钻孔 CSV 缺少必需列（id, lng, lat, layerId, topDepth, bottomDepth）');
    }
    var byId = {};
    var order = [];
    for (var r = 1; r < lines.length; r++) {
      var parts = lines[r].split(',').map(function (s) { return s.trim(); });
      var id = parts[iId];
      if (!id) continue;
      if (!byId[id]) {
        byId[id] = {
          id: id,
          name: iName >= 0 && parts[iName] ? parts[iName] : id,
          lngLat: [Number(parts[iLng]), Number(parts[iLat])],
          collarElevation: iCollar >= 0 && parts[iCollar] !== '' ? Number(parts[iCollar]) : null,
          intervals: [],
        };
        order.push(id);
      }
      byId[id].intervals.push({
        layerId: parts[iLayer],
        topDepth: Number(parts[iTop]),
        bottomDepth: Number(parts[iBot]),
      });
    }
    return order.map(function (id) {
      byId[id].intervals.sort(function (a, b) { return a.topDepth - b.topDepth; });
      return byId[id];
    });
  }

  /**
   * 从实测地质图 / 构造线 GeoJSON 提取事件（断层线）与地表出露多边形。
   */
  function fromSurfaceGeoJSON(fc) {
    var out = { faults: [], outcrops: [] };
    if (!fc || !Array.isArray(fc.features)) return out;
    fc.features.forEach(function (f, idx) {
      if (!f || !f.geometry) return;
      var p = f.properties || {};
      var g = f.geometry;
      if (g.type === 'LineString' && Array.isArray(g.coordinates) && g.coordinates.length >= 2) {
        out.faults.push({
          type: 'fault',
          id: String(p.id || ('geojson-fault-' + (idx + 1))),
          name: String(p.name || '实测断层'),
          kind: FAULT_KINDS.indexOf(p.kind) >= 0 ? p.kind : 'reverse',
          line: g.coordinates.map(function (c) { return [Number(c[0]), Number(c[1])]; }),
          dip: isFinite(Number(p.dip)) ? clamp(Number(p.dip), 10, 88) : 55,
          dipSide: p.dipSide || 'right',
          throw: isFinite(Number(p.throw)) ? Number(p.throw) : 1200,
          dragKm: isFinite(Number(p.dragKm)) ? Number(p.dragKm) : 8,
        });
      } else if ((g.type === 'Polygon' || g.type === 'MultiPolygon') && (p.layerId || p.lithology)) {
        out.outcrops.push({
          id: String(p.id || ('outcrop-' + (idx + 1))),
          layerId: p.layerId || null,
          lithology: p.lithology || null,
          color: p.color || null,
          geometry: g,
        });
      }
    });
    return out;
  }

  // ── 事件规范化与编译（保证 CPU/GPU 100% 同一套参数） ──────────
  function normalizeFaultLine(reg, line) {
    // 统一将任意长度折线规范为 3 点 2 段（p0, pm, p1）局部 km 坐标，CPU/GPU 完全一致
    var pts = line.map(function (ll) { return lngLatToLocalKm(reg, ll[0], ll[1]); });
    var p0 = pts[0];
    var p1 = pts[pts.length - 1];
    var pm;
    if (pts.length === 2) {
      pm = [(p0[0] + p1[0]) * 0.5, (p0[1] + p1[1]) * 0.5];
    } else {
      pm = pts[Math.floor(pts.length / 2)];
    }
    return [p0, pm, p1];
  }

  function resolveDipSign(p0, p1, dipSide) {
    // 线段方向 t = normalize(p1 - p0)，右侧法向 r = (ty, -tx)
    var dx = p1[0] - p0[0];
    var dy = p1[1] - p0[1];
    var len = Math.hypot(dx, dy) || 1;
    var rx = dy / len;
    var ry = -dx / len;
    if (dipSide === 'right') return 1;
    if (dipSide === 'left') return -1;
    if (dipSide === 'north') return ry >= 0 ? 1 : -1;
    if (dipSide === 'south') return ry <= 0 ? 1 : -1;
    if (dipSide === 'east') return rx >= 0 ? 1 : -1;
    if (dipSide === 'west') return rx <= 0 ? 1 : -1;
    return 1;
  }

  function pointToSegSigned(px, py, ax, ay, bx, by) {
    var vx = bx - ax;
    var vy = by - ay;
    var len2 = vx * vx + vy * vy;
    var len = Math.sqrt(len2) || 1e-6;
    var t = len2 > 1e-12 ? clamp01(((px - ax) * vx + (py - ay) * vy) / len2) : 0;
    var cx = ax + vx * t;
    var cy = ay + vy * t;
    var dx = px - cx;
    var dy = py - cy;
    var dist = Math.hypot(dx, dy);
    // 右侧法向 (vy/len, -vx/len)
    var side = (dx * vy - dy * vx) / len;
    var sign = side >= 0 ? 1 : -1;
    return { dist: dist, signed: sign * dist, tx: vx / len, ty: vy / len, t: t };
  }

  function pointToFaultSigned(px, py, p0, pm, p1) {
    var a = pointToSegSigned(px, py, p0[0], p0[1], pm[0], pm[1]);
    var b = pointToSegSigned(px, py, pm[0], pm[1], p1[0], p1[1]);
    return a.dist <= b.dist ? a : b;
  }

  /**
   * 将 geology.json 编译为运行时不可变模型（含规范化坐标、地层累计深度、编译事件与钻孔残差网格）。
   */
  function compileModel(spec, opts) {
    opts = opts || {};
    validateGeology(spec);
    var reg = resolveRegion(spec.region);
    var topoGrid = opts.topoGrid || (spec.sources && spec.sources.topoGrid) || null;
    var meanTopo = 0;
    if (topoGrid && topoGrid.elevations && topoGrid.elevations.length) {
      var sum = 0;
      for (var ti = 0; ti < topoGrid.elevations.length; ti++) sum += topoGrid.elevations[ti];
      meanTopo = sum / topoGrid.elevations.length;
    } else {
      meanTopo = Math.max(400, reg.baseElevation + 6000);
    }
    var datum = reg.datumElevation != null ? reg.datumElevation : meanTopo;

    var strata = [];
    var strataById = {};
    var cursor = datum;
    for (var i = 0; i < spec.strata.length; i++) {
      var s = spec.strata[i];
      var th = Number(s.thickness);
      var item = {
        index: i,
        id: s.id,
        name: s.name,
        age: s.age || '',
        lithology: s.lithology,
        lithologyCode: LITHO_CODE[s.lithology],
        thickness: th,
        topZ: cursor,
        bottomZ: cursor - th,
        color: s.color,
        rgb: parseHexRgb(s.color),
        patternScale: isFinite(Number(s.patternScale)) && Number(s.patternScale) > 0 ? Number(s.patternScale) : 1,
      };
      strata.push(item);
      strataById[item.id] = item;
      cursor -= th;
    }

    // 合并 GeoJSON 中的实测断层
    var extra = spec.sources && spec.sources.surfaceGeoJSON ? fromSurfaceGeoJSON(spec.sources.surfaceGeoJSON) : { faults: [], outcrops: [] };
    var rawEvents = (spec.events || []).concat(extra.faults).slice(0, MAX_EVENTS);
    var events = [];
    for (var eIdx = 0; eIdx < rawEvents.length; eIdx++) {
      var ev = rawEvents[eIdx];
      if (!ev || ev.enabled === false) continue;
      if (ev.type === 'tilt') {
        var azT = (Number(ev.azimuth) || 0) * DEG2RAD;
        var dipT = clamp(Number(ev.dip) || 0, 0, 75) * DEG2RAD;
        events.push({
          type: 'tilt',
          code: EVENT_CODE.tilt,
          id: ev.id || ('tilt-' + eIdx),
          name: ev.name || '区域倾伏',
          dirX: Math.sin(azT),
          dirY: Math.cos(azT),
          tanDip: Math.tan(dipT),
        });
      } else if (ev.type === 'basin' || ev.type === 'dome') {
        var bc = lngLatToLocalKm(reg, ev.center[0], ev.center[1]);
        var rxB = Array.isArray(ev.radiusKm) ? Number(ev.radiusKm[0]) : (Number(ev.radiusKm) || 60);
        var ryB = Array.isArray(ev.radiusKm) ? Number(ev.radiusKm[1]) : (rxB / Math.max(0.2, Number(ev.aspect) || 1));
        var axisB = (Number(ev.axisAngle) || 0) * DEG2RAD;
        var depthB = isFinite(Number(ev.depth)) ? Number(ev.depth) : 1200;
        if (ev.type === 'dome') depthB = -Math.abs(depthB);
        events.push({
          type: ev.type,
          code: EVENT_CODE.basin,
          id: ev.id || (ev.type + '-' + eIdx),
          name: ev.name || (ev.type === 'dome' ? '穹隆隆起' : '沉积盆地'),
          cx: bc[0],
          cy: bc[1],
          rx: Math.max(1, rxB),
          ry: Math.max(1, ryB),
          cosA: Math.cos(axisB),
          sinA: Math.sin(axisB),
          depth: depthB,
        });
      } else if (ev.type === 'fold') {
        var azF = (Number(ev.azimuth) || 0) * DEG2RAD;
        events.push({
          type: 'fold',
          code: EVENT_CODE.fold,
          id: ev.id || ('fold-' + eIdx),
          name: ev.name || '褶皱变形',
          perpX: Math.cos(azF),
          perpY: -Math.sin(azF),
          wavelengthKm: Math.max(1, Number(ev.wavelengthKm) || 50),
          amplitude: isFinite(Number(ev.amplitude)) ? Number(ev.amplitude) : 450,
          phase: isFinite(Number(ev.phase)) ? Number(ev.phase) : 0,
          asymmetry: clamp(isFinite(Number(ev.asymmetry)) ? Number(ev.asymmetry) : 0, -0.9, 0.9),
        });
      } else if (ev.type === 'fault') {
        var segs = normalizeFaultLine(reg, ev.line);
        var dipDeg = clamp(isFinite(Number(ev.dip)) ? Number(ev.dip) : 55, 10, 88);
        var dipRad = dipDeg * DEG2RAD;
        var fKind = FAULT_KINDS.indexOf(ev.kind) >= 0 ? ev.kind : 'reverse';
        var dipSign = resolveDipSign(segs[0], segs[2], ev.dipSide || 'right');
        var throwM = isFinite(Number(ev.throw)) ? Math.abs(Number(ev.throw)) : 1200;
        var slipKm = isFinite(Number(ev.slipKm)) ? Number(ev.slipKm) : (fKind === 'strike-slip' ? 12 : 0);
        var dragKm = isFinite(Number(ev.dragKm)) && Number(ev.dragKm) >= 0 ? Number(ev.dragKm) : 8;
        events.push({
          type: 'fault',
          code: EVENT_CODE.fault,
          id: ev.id || ('fault-' + eIdx),
          name: ev.name || '断裂带',
          kind: fKind,
          kindCode: FAULT_KIND_CODE[fKind],
          p0: segs[0],
          pm: segs[1],
          p1: segs[2],
          dipDeg: dipDeg,
          dipRad: dipRad,
          invTanDip: 1 / Math.tan(dipRad),
          sinDip: Math.sin(dipRad),
          dipSign: dipSign,
          throwM: throwM,
          slipKm: slipKm,
          dragKm: dragKm,
          refZ: datum,
        });
      } else if (ev.type === 'unconformity') {
        var coverIdx = 0;
        if (ev.coverLayer && strataById[ev.coverLayer]) coverIdx = strataById[ev.coverLayer].index;
        events.push({
          type: 'unconformity',
          code: EVENT_CODE.unconformity,
          id: ev.id || ('unconformity-' + eIdx),
          name: ev.name || '不整合面',
          elevation: isFinite(Number(ev.elevation)) ? Number(ev.elevation) : datum - 600,
          coverLayerIdx: coverIdx,
        });
      } else if (ev.type === 'intrusion') {
        var ic = lngLatToLocalKm(reg, ev.center[0], ev.center[1]);
        var rxI = Array.isArray(ev.radiusKm) ? Number(ev.radiusKm[0]) : (Number(ev.radiusKm) || 20);
        var ryI = Array.isArray(ev.radiusKm) ? Number(ev.radiusKm[1]) : rxI;
        var azI = (Number(ev.azimuth) || 0) * DEG2RAD;
        var lith = ev.lithology && LITHO_CODE[ev.lithology] != null ? ev.lithology : 'granite';
        var colI = ev.color || LITHO_BY_ID[lith].defaultColor;
        events.push({
          type: 'intrusion',
          code: EVENT_CODE.intrusion,
          id: ev.id || ('intrusion-' + eIdx),
          name: ev.name || '岩浆侵入体',
          age: ev.age || 'γ',
          lithology: lith,
          lithologyCode: LITHO_CODE[lith],
          color: colI,
          rgb: parseHexRgb(colI),
          cx: ic[0],
          cy: ic[1],
          rx: Math.max(1, rxI),
          ry: Math.max(1, ryI),
          cosA: Math.cos(azI),
          sinA: Math.sin(azI),
          topElevation: isFinite(Number(ev.topElevation)) ? Number(ev.topElevation) : datum - 1000,
          taper: clamp(isFinite(Number(ev.taper)) ? Number(ev.taper) : 0.15, 0, 2),
        });
      }
    }

    var boreholes = spec.sources && Array.isArray(spec.sources.boreholes) ? parseBoreholes(spec.sources.boreholes) : [];
    var compiled = {
      version: 1,
      id: spec.id,
      title: spec.title || spec.id,
      description: spec.description || '',
      region: reg,
      datum: datum,
      strata: strata,
      strataById: strataById,
      events: events,
      boreholes: boreholes,
      outcrops: extra.outcrops,
      residualGrid: null,
      style: Object.assign({
        theme: 'parchment',
        beddingLines: true,
        lithologyPattern: true,
        surfaceMode: 'blend',
        faultPlaneOpacity: 0.35,
        showFaults: true,
        showBoreholes: true,
        ghostCutHalf: true,
      }, spec.style || {}),
      camera: spec.camera ? clone(spec.camera) : null,
    };

    if (boreholes.length) {
      compiled.residualGrid = buildBoreholeResidualGrid(compiled, topoGrid);
    }
    return compiled;
  }

  // ── 核心隐式地质场求值（不带钻孔残差的基础求值 + 带残差完整求值） ──
  function evaluateEventsCore(model, lx, ly, z, residualOffset) {
    var events = model.events;
    var x = lx;
    var y = ly;
    var zEff = z + (residualOffset || 0);
    var minFaultDistKm = 1e9;
    var hitFault = null;
    var unconformityCoverIdx = -1;

    // 1) 后发侵入体先判定（侵入体切割并覆盖先存地层）
    for (var i = events.length - 1; i >= 0; i--) {
      var ev = events[i];
      if (ev.type !== 'intrusion') continue;
      var dx = x - ev.cx;
      var dy = y - ev.cy;
      var px = dx * ev.cosA + dy * ev.sinA;
      var py = -dx * ev.sinA + dy * ev.cosA;
      var domeH = clamp(Math.min(ev.rx, ev.ry) * 45, 350, 1800);
      var shoulderZ = ev.topElevation - domeH;
      var rScale = 1 + Math.max(0, (shoulderZ - z) / 1000) * ev.taper * 0.12;
      var dz = z > shoulderZ ? (z - shoulderZ) / domeH : 0;
      var dNorm = Math.hypot(px / (ev.rx * rScale), py / (ev.ry * rScale), dz) - 1;
      if (dNorm <= 0) {
        return {
          kind: 'intrusion',
          id: ev.id,
          name: ev.name,
          age: ev.age,
          lithology: ev.lithology,
          lithologyCode: ev.lithologyCode,
          color: ev.color,
          rgb: ev.rgb,
          layerIdx: -1,
          contactDist: -dNorm,
          faultDistKm: minFaultDistKm,
          fault: null,
          zEff: zEff,
        };
      }
    }

    // 2) 逆序反变形：不整合 → 断层 → 褶皱 → 盆地/穹隆 → 倾伏
    var stopAncient = false;
    for (var j = events.length - 1; j >= 0; j--) {
      var e = events[j];
      if (e.type === 'intrusion') continue;
      if (e.type === 'unconformity') {
        if (z > e.elevation) {
          unconformityCoverIdx = e.coverLayerIdx;
          stopAncient = true;
          break;
        }
        continue;
      }
      if (stopAncient) continue;
      if (e.type === 'fault') {
        var hit = pointToFaultSigned(x, y, e.p0, e.pm, e.p1);
        var sPlaneKm = ((e.refZ - z) / 1000) * e.invTanDip * e.dipSign;
        var relKm = (hit.signed - sPlaneKm) * e.dipSign;
        var fDist = Math.abs(relKm) * e.sinDip;
        if (fDist < minFaultDistKm) {
          minFaultDistKm = fDist;
          hitFault = e;
        }
        var w = e.dragKm > 0.05 ? smoothstep(-e.dragKm * 0.25, e.dragKm * 0.75, relKm) : (relKm >= 0 ? 1 : 0);
        if (e.kind === 'reverse') {
          zEff -= w * e.throwM;
        } else if (e.kind === 'normal') {
          zEff += w * e.throwM;
        } else if (e.kind === 'strike-slip') {
          x -= w * hit.tx * e.slipKm;
          y -= w * hit.ty * e.slipKm;
        }
      } else if (e.type === 'fold') {
        var dPerp = x * e.perpX + y * e.perpY;
        var k = (2 * Math.PI * dPerp) / e.wavelengthKm + e.phase;
        zEff -= e.amplitude * (Math.sin(k) + e.asymmetry * 0.25 * Math.sin(2 * k));
      } else if (e.type === 'basin' || e.type === 'dome') {
        var bx = x - e.cx;
        var by = y - e.cy;
        var rxp = (bx * e.cosA + by * e.sinA) / e.rx;
        var ryp = (-bx * e.sinA + by * e.cosA) / e.ry;
        var r2 = rxp * rxp + ryp * ryp;
        if (r2 < 12) zEff += e.depth * Math.exp(-r2);
      } else if (e.type === 'tilt') {
        zEff -= (x * e.dirX + y * e.dirY) * 1000 * e.tanDip;
      }
    }

    // 3) 确定命中的地层索引与距最近层面的距离
    var strata = model.strata;
    var chosen;
    var minBedDist = 1e9;
    if (unconformityCoverIdx >= 0 && strata[unconformityCoverIdx]) {
      chosen = strata[unconformityCoverIdx];
      minBedDist = Math.abs(z - model.events.filter(function (ev2) { return ev2.type === 'unconformity'; })[0].elevation);
    } else {
      chosen = strata[strata.length - 1];
      for (var sIdx = 0; sIdx < strata.length; sIdx++) {
        var st = strata[sIdx];
        var dTop = Math.abs(zEff - st.topZ);
        var dBot = Math.abs(zEff - st.bottomZ);
        if (dTop < minBedDist) minBedDist = dTop;
        if (dBot < minBedDist) minBedDist = dBot;
        if (zEff >= st.bottomZ) {
          chosen = st;
          break;
        }
      }
    }

    return {
      kind: 'stratum',
      id: chosen.id,
      name: chosen.name,
      age: chosen.age,
      lithology: chosen.lithology,
      lithologyCode: chosen.lithologyCode,
      color: chosen.color,
      rgb: chosen.rgb,
      layerIdx: chosen.index,
      bedDistM: minBedDist,
      faultDistKm: minFaultDistKm,
      fault: minFaultDistKm < Math.max(0.8, model.region.spanXKm * 0.025) ? hitFault : null,
      zEff: zEff,
    };
  }

  function sampleBoreholeResidual(model, lng, lat) {
    var g = model.residualGrid;
    if (!g) return 0;
    var b = model.region.bbox;
    var u = clamp01((lng - b[0]) / Math.max(1e-9, b[2] - b[0]));
    var v = clamp01((lat - b[1]) / Math.max(1e-9, b[3] - b[1]));
    var fx = u * (g.nx - 1);
    var fy = v * (g.ny - 1);
    var x0 = Math.floor(fx), y0 = Math.floor(fy);
    var x1 = Math.min(g.nx - 1, x0 + 1), y1 = Math.min(g.ny - 1, y0 + 1);
    var tx = fx - x0, ty = fy - y0;
    var v00 = g.values[y0 * g.nx + x0];
    var v10 = g.values[y0 * g.nx + x1];
    var v01 = g.values[y1 * g.nx + x0];
    var v11 = g.values[y1 * g.nx + x1];
    return lerp(lerp(v00, v10, tx), lerp(v01, v11, tx), ty);
  }

  function buildBoreholeResidualGrid(model, topoGrid) {
    // 计算每口钻孔最浅有效层底面的实测高程与参数模型预测 zEff 的残差，做 IDW 插值生成 32x32 网格
    var pts = [];
    var reg = model.region;
    model.boreholes.forEach(function (bh) {
      var collar = bh.collarElevation != null ? bh.collarElevation : sampleTopoElevation(topoGrid, reg, bh.lngLat[0], bh.lngLat[1]);
      var ll = lngLatToLocalKm(reg, bh.lngLat[0], bh.lngLat[1]);
      for (var i = 0; i < bh.intervals.length; i++) {
        var iv = bh.intervals[i];
        var st = model.strataById[iv.layerId];
        if (!st) continue;
        var obsBotZ = collar - iv.bottomDepth;
        var pred = evaluateEventsCore(model, ll[0], ll[1], obsBotZ, 0);
        // 目标：evaluateEventsCore(..., obsBotZ, residual) 的 zEff 应等于 st.bottomZ
        var res = clamp(st.bottomZ - pred.zEff, -3000, 3000);
        pts.push({ lx: ll[0], ly: ll[1], value: res });
        break;
      }
    });
    if (!pts.length) return null;
    var nx = BOREHOLE_GRID;
    var ny = BOREHOLE_GRID;
    var values = new Float32Array(nx * ny);
    var smooth2 = Math.pow(Math.max(4, Math.min(reg.spanXKm, reg.spanYKm) * 0.08), 2);
    var maxR2 = Math.pow(Math.max(reg.spanXKm, reg.spanYKm) * 0.45, 2);
    var b = reg.bbox;
    var maxAbs = 1;
    for (var j = 0; j < ny; j++) {
      var lat = lerp(b[1], b[3], j / (ny - 1));
      for (var k = 0; k < nx; k++) {
        var lng = lerp(b[0], b[2], k / (nx - 1));
        var loc = lngLatToLocalKm(reg, lng, lat);
        var wSum = 0;
        var vSum = 0;
        for (var p = 0; p < pts.length; p++) {
          var dx = loc[0] - pts[p].lx;
          var dy = loc[1] - pts[p].ly;
          var d2 = dx * dx + dy * dy;
          var falloff = Math.exp(-d2 / maxR2);
          var w = falloff / (d2 + smooth2);
          wSum += w;
          vSum += w * pts[p].value;
        }
        var val = wSum > 1e-12 ? vSum / wSum : 0;
        values[j * nx + k] = val;
        if (Math.abs(val) > maxAbs) maxAbs = Math.abs(val);
      }
    }
    return { nx: nx, ny: ny, values: values, maxAbs: maxAbs };
  }

  function evaluateField(model, lng, lat, z) {
    var loc = lngLatToLocalKm(model.region, lng, lat);
    var res = sampleBoreholeResidual(model, lng, lat);
    return evaluateEventsCore(model, loc[0], loc[1], z, res);
  }

  // ── 地形高程网格（确定性冻结快照 + 合成备选） ─────────────────
  function createFlatTopoGrid(reg, elevation) {
    var nx = reg.gridRes;
    var ny = reg.gridRes;
    var elev = new Float32Array(nx * ny);
    var z0 = isFinite(Number(elevation)) ? Number(elevation) : 1200;
    for (var i = 0; i < elev.length; i++) elev[i] = z0;
    return { nx: nx, ny: ny, bbox: reg.bbox.slice(), elevations: elev, min: z0, max: z0 };
  }

  function createSyntheticTopoGrid(model) {
    // 离线或无 DEM 瓦片时，用地质构造本身推导出自然合理的地表地形（逆冲山脉高、盆地低、褶皱微起伏）
    var reg = model.region;
    var nx = reg.gridRes;
    var ny = reg.gridRes;
    var elev = new Float32Array(nx * ny);
    var b = reg.bbox;
    var minZ = Infinity;
    var maxZ = -Infinity;
    var baseSurf = reg.datumElevation != null ? reg.datumElevation : 1400;
    for (var j = 0; j < ny; j++) {
      var lat = lerp(b[1], b[3], j / (ny - 1));
      for (var i = 0; i < nx; i++) {
        var lng = lerp(b[0], b[2], i / (nx - 1));
        var loc = lngLatToLocalKm(reg, lng, lat);
        var evOut = evaluateEventsCore(model, loc[0], loc[1], baseSurf, 0);
        // 构造抬升越多（zEff 越负），地表越隆起
        var uplift = clamp((baseSurf - evOut.zEff) * 0.28, -900, 2600);
        var micro = 90 * Math.sin(loc[0] * 0.08) * Math.cos(loc[1] * 0.09) + 45 * Math.sin((loc[0] + loc[1]) * 0.17);
        var z = Math.max(reg.baseElevation + 800, baseSurf + uplift + micro);
        elev[j * nx + i] = z;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
      }
    }
    return { nx: nx, ny: ny, bbox: b.slice(), elevations: elev, min: minZ, max: maxZ };
  }

  /** 从 MapLibre map 一次性采样冻结研究区 DEM 高程网格；无地形时退回合成起伏。 */
  function snapshotTopoGrid(map, model) {
    var reg = model.region;
    if (!map || typeof map.queryTerrainElevation !== 'function') {
      return createSyntheticTopoGrid(model);
    }
    var nx = reg.gridRes;
    var ny = reg.gridRes;
    var b = reg.bbox;
    var elev = new Float32Array(nx * ny);
    var valid = 0;
    var minZ = Infinity;
    var maxZ = -Infinity;
    for (var j = 0; j < ny; j++) {
      var lat = lerp(b[1], b[3], j / (ny - 1));
      for (var i = 0; i < nx; i++) {
        var lng = lerp(b[0], b[2], i / (nx - 1));
        var h = map.queryTerrainElevation([lng, lat], { exaggerated: false });
        if (typeof h === 'number' && isFinite(h)) {
          elev[j * nx + i] = h;
          valid++;
          if (h < minZ) minZ = h;
          if (h > maxZ) maxZ = h;
        } else {
          elev[j * nx + i] = NaN;
        }
      }
    }
    if (valid < nx * ny * 0.25) return createSyntheticTopoGrid(model);
    var fallback = (minZ + maxZ) * 0.5;
    for (var k = 0; k < elev.length; k++) {
      if (!isFinite(elev[k])) elev[k] = fallback;
    }
    return { nx: nx, ny: ny, bbox: b.slice(), elevations: elev, min: minZ, max: maxZ };
  }

  function sampleTopoElevation(topoGrid, reg, lng, lat) {
    if (!topoGrid || !topoGrid.elevations) return reg.datumElevation != null ? reg.datumElevation : 1200;
    var b = topoGrid.bbox || reg.bbox;
    var u = clamp01((lng - b[0]) / Math.max(1e-9, b[2] - b[0]));
    var v = clamp01((lat - b[1]) / Math.max(1e-9, b[3] - b[1]));
    var fx = u * (topoGrid.nx - 1);
    var fy = v * (topoGrid.ny - 1);
    var x0 = Math.floor(fx), y0 = Math.floor(fy);
    var x1 = Math.min(topoGrid.nx - 1, x0 + 1), y1 = Math.min(topoGrid.ny - 1, y0 + 1);
    var tx = fx - x0, ty = fy - y0;
    var e = topoGrid.elevations;
    var v00 = e[y0 * topoGrid.nx + x0];
    var v10 = e[y0 * topoGrid.nx + x1];
    var v01 = e[y1 * topoGrid.nx + x0];
    var v11 = e[y1 * topoGrid.nx + x1];
    return lerp(lerp(v00, v10, tx), lerp(v01, v11, tx), ty);
  }

  // ── 2D 半平面剖面裁剪（Sutherland-Hodgman） ───────────────────
  function clipPolygonHalfPlane(ring, nx, ny, c) {
    // 保留满足 nx * x + ny * y >= c 的半平面
    var pts = ring.slice(0, ring.length - 1);
    if (pts.length < 3) return null;
    var out = [];
    for (var i = 0; i < pts.length; i++) {
      var a = pts[i];
      var b = pts[(i + 1) % pts.length];
      var da = nx * a[0] + ny * a[1] - c;
      var db = nx * b[0] + ny * b[1] - c;
      var inA = da >= -1e-9;
      var inB = db >= -1e-9;
      if (inA && inB) {
        out.push(b);
      } else if (inA && !inB) {
        var t1 = da / (da - db);
        out.push([a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1]);
      } else if (!inA && inB) {
        var t2 = da / (da - db);
        out.push([a[0] + (b[0] - a[0]) * t2, a[1] + (b[1] - a[1]) * t2]);
        out.push(b);
      }
    }
    return ensureClosedRing(out);
  }

  /**
   * 沿方位角 sliceAzimuth 推进剖面刀（slice ∈ [0, 1]）。
   * 返回保留半块轮廓 keptRing、被切掉半块 ghostRing、以及新鲜剖面边 cutEdges。
   */
  function clipRegionBySlice(reg, slice, sliceAzimuth) {
    var s = clamp(Number(slice) || 0, 0, 0.96);
    var az = (Number(sliceAzimuth) || 0) * DEG2RAD;
    // 局部 km 空间做裁剪，保证方位角几何严格不畸变
    var ringKm = reg.ring.map(function (ll) { return lngLatToLocalKm(reg, ll[0], ll[1]); });
    var nx = Math.sin(az);
    var ny = Math.cos(az);
    var minP = Infinity;
    var maxP = -Infinity;
    for (var i = 0; i < ringKm.length; i++) {
      var pr = ringKm[i][0] * nx + ringKm[i][1] * ny;
      if (pr < minP) minP = pr;
      if (pr > maxP) maxP = pr;
    }
    if (s <= 1e-4) {
      return {
        keptRing: reg.ring.slice(),
        ghostRing: null,
        cutEdges: [],
        plane: { nx: nx, ny: ny, c: minP, minP: minP, maxP: maxP },
      };
    }
    var c = lerp(minP, maxP, s);
    var keptKm = clipPolygonHalfPlane(ringKm, nx, ny, c);
    var ghostKm = clipPolygonHalfPlane(ringKm, -nx, -ny, -c);
    var keptRing = keptKm ? ensureCCW(keptKm.map(function (p) { return localKmToLngLat(reg, p[0], p[1]); })) : null;
    var ghostRing = ghostKm ? ensureCCW(ghostKm.map(function (p) { return localKmToLngLat(reg, p[0], p[1]); })) : null;
    var cutEdges = [];
    if (keptKm) {
      var eps = Math.max(1e-4, (maxP - minP) * 1e-4);
      for (var k = 0; k < keptKm.length - 1; k++) {
        var a = keptKm[k];
        var b = keptKm[k + 1];
        if (Math.abs(a[0] * nx + a[1] * ny - c) < eps && Math.abs(b[0] * nx + b[1] * ny - c) < eps) {
          cutEdges.push([localKmToLngLat(reg, a[0], a[1]), localKmToLngLat(reg, b[0], b[1])]);
        }
      }
    }
    return {
      keptRing: keptRing,
      ghostRing: ghostRing,
      cutEdges: cutEdges,
      plane: { nx: nx, ny: ny, c: c, minP: minP, maxP: maxP },
    };
  }

  // ── 沿剖面线采样 2D 地质剖面（用于单测 / 联动 2D 剖面图 / 导出） ─
  function sampleSection(model, topoGrid, lineCoords, opts) {
    opts = opts || {};
    var cols = clamp(opts.cols || 64, 4, 256);
    var rows = clamp(opts.rows || 32, 4, 128);
    var a = lineCoords[0];
    var b = lineCoords[lineCoords.length - 1];
    var reg = model.region;
    var baseZ = reg.baseElevation;
    var samples = [];
    var profile = [];
    for (var i = 0; i < cols; i++) {
      var u = i / (cols - 1);
      var lng = lerp(a[0], b[0], u);
      var lat = lerp(a[1], b[1], u);
      var topZ = sampleTopoElevation(topoGrid, reg, lng, lat);
      profile.push({ u: u, lngLat: [lng, lat], topElevation: topZ });
      var colCells = [];
      for (var j = 0; j < rows; j++) {
        var v = j / (rows - 1);
        var z = lerp(topZ, baseZ, v);
        colCells.push(evaluateField(model, lng, lat, z));
      }
      samples.push(colCells);
    }
    return { cols: cols, rows: rows, baseElevation: baseZ, profile: profile, samples: samples };
  }

  // ── WebGL2 网格生成（实体地质块 / 掀盖 / 爆裂分层 / 断层面 / 钻孔柱） ──
  // 顶点格式：11 floats per vertex:
  //   0..2: mx, my, altM (Mercator X, Mercator Y, 渲染海拔米 = z * verticalScale + lift)
  //   3..5: lxKm, lyKm, zM (用于隐式地质场求值的真实局部 km 坐标与真实高程米)
  //   6..8: nx, ny, nz (世界空间法线，用于古卷侧壁柔和光照)
  //   9..10: faceType (0=外侧壁, 1=新鲜切面, 2=顶盖地表, 3=底面, 4=分层顶面, 5=分层侧壁), layerHint (-1=片元求值, >=0=指定层)
  var VERT_STRIDE = 11;

  function subdivideEdge(a, b, maxKm, reg) {
    var la = lngLatToLocalKm(reg, a[0], a[1]);
    var lb = lngLatToLocalKm(reg, b[0], b[1]);
    var dist = Math.hypot(lb[0] - la[0], lb[1] - la[1]);
    var steps = Math.max(1, Math.min(64, Math.ceil(dist / Math.max(1, maxKm))));
    var pts = [];
    for (var i = 0; i <= steps; i++) {
      var t = i / steps;
      pts.push([lerp(a[0], b[0], t), lerp(a[1], b[1], t)]);
    }
    return pts;
  }

  function isPointOnCutPlane(reg, ll, plane, slice) {
    if (!(slice > 1e-4) || !plane) return false;
    var loc = lngLatToLocalKm(reg, ll[0], ll[1]);
    var eps = Math.max(1e-3, (plane.maxP - plane.minP) * 1.5e-3);
    return Math.abs(loc[0] * plane.nx + loc[1] * plane.ny - plane.c) < eps;
  }

  function pushVert(buf, reg, lng, lat, zReal, altRender, nx, ny, nz, faceType, layerHint) {
    var m = lngLatToMercator(lng, lat);
    var mz = mercatorZ(altRender, lat);
    var loc = lngLatToLocalKm(reg, lng, lat);
    var idx = buf.length / VERT_STRIDE;
    buf.push(m[0], m[1], mz, loc[0], loc[1], zReal, nx, ny, nz, faceType, layerHint);
    return idx;
  }

  function buildSolidBlockGeometry(model, topoGrid, state) {
    var reg = model.region;
    var vScale = state.verticalScale != null ? state.verticalScale : reg.verticalScale;
    var lidLift = Math.max(0, Number(state.lidLift) || 0);
    var slice = clamp(Number(state.slice) || 0, 0, 0.96);
    var sliceAz = Number(state.sliceAzimuth) || 0;
    var clipped = clipRegionBySlice(reg, slice, sliceAz);
    var ring = clipped.keptRing;
    if (!ring || ring.length < 4) {
      return {
        vertices: new Float32Array(0),
        indices: new Uint32Array(0),
        bodyIndices: new Uint32Array(0),
        lidIndices: new Uint32Array(0),
        liftGuides: new Float32Array(0),
        clipped: clipped,
        mode: 'solid',
      };
    }

    var verts = [];
    var bodyIndices = [];
    var lidIndices = [];
    var liftGuides = [];
    var baseZ = reg.baseElevation;
    var stepKm = Math.max(2, Math.max(reg.spanXKm, reg.spanYKm) / 48);
    var zRows = 6;

    // 1) 四周侧壁 + 新鲜剖面墙
    for (var e = 0; e < ring.length - 1; e++) {
      var a = ring[e];
      var b = ring[e + 1];
      var la = lngLatToLocalKm(reg, a[0], a[1]);
      var lb = lngLatToLocalKm(reg, b[0], b[1]);
      var ex = lb[0] - la[0];
      var ey = lb[1] - la[1];
      var elen = Math.hypot(ex, ey);
      if (elen < 1e-6) continue;
      // CCW 环的外法向为 (ey, -ex)
      var fnx = ey / elen;
      var fny = -ex / elen;
      var mid = [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5];
      var isCut = isPointOnCutPlane(reg, mid, clipped.plane, slice);
      var fType = isCut ? 1 : 0;
      var pts = subdivideEdge(a, b, stepKm, reg);
      var startIdx = verts.length / VERT_STRIDE;
      for (var p = 0; p < pts.length; p++) {
        var ll = pts[p];
        var topZ = sampleTopoElevation(topoGrid, reg, ll[0], ll[1]);
        for (var r = 0; r <= zRows; r++) {
          var z = lerp(topZ, baseZ, r / zRows);
          pushVert(verts, reg, ll[0], ll[1], z, z * vScale, fnx, fny, 0, fType, -1);
        }
      }
      var stride = zRows + 1;
      for (var p2 = 0; p2 < pts.length - 1; p2++) {
        for (var r2 = 0; r2 < zRows; r2++) {
          var i00 = startIdx + p2 * stride + r2;
          var i10 = startIdx + (p2 + 1) * stride + r2;
          var i01 = i00 + 1;
          var i11 = i10 + 1;
          bodyIndices.push(i00, i01, i10, i10, i01, i11);
        }
      }
      // 掀盖导轨（在轮廓拐点画垂线）
      if (lidLift > 10 && (e % Math.max(1, Math.floor((ring.length - 1) / 8)) === 0)) {
        var zCorner = sampleTopoElevation(topoGrid, reg, a[0], a[1]);
        var mc = lngLatToMercator(a[0], a[1]);
        liftGuides.push(
          mc[0], mc[1], mercatorZ(zCorner * vScale, a[1]),
          mc[0], mc[1], mercatorZ((zCorner + lidLift) * vScale, a[1])
        );
      }
    }

    // 2) 地表顶盖网格（贴合真实 DEM，支持 lidLift 上抬与任意多边形/剖面裁剪）
    var capRes = clamp(Math.round(reg.gridRes * 0.75), 14, 56);
    var rb = bboxOfRing(ring);
    var capIdx = new Int32Array((capRes + 1) * (capRes + 1));
    var capTopZ = new Float32Array((capRes + 1) * (capRes + 1));
    for (var j = 0; j <= capRes; j++) {
      var lat = lerp(rb[1], rb[3], j / capRes);
      for (var i = 0; i <= capRes; i++) {
        var lng = lerp(rb[0], rb[2], i / capRes);
        var zT = sampleTopoElevation(topoGrid, reg, lng, lat);
        capTopZ[j * (capRes + 1) + i] = zT;
        capIdx[j * (capRes + 1) + i] = pushVert(
          verts, reg, lng, lat, zT, (zT + lidLift) * vScale, 0, 0, 1, 2, -1
        );
      }
    }
    for (var j2 = 0; j2 < capRes; j2++) {
      for (var i2 = 0; i2 < capRes; i2++) {
        var cLng = lerp(rb[0], rb[2], (i2 + 0.5) / capRes);
        var cLat = lerp(rb[1], rb[3], (j2 + 0.5) / capRes);
        if (!pointInRing([cLng, cLat], ring)) continue;
        var a0 = capIdx[j2 * (capRes + 1) + i2];
        var a1 = capIdx[j2 * (capRes + 1) + i2 + 1];
        var b0 = capIdx[(j2 + 1) * (capRes + 1) + i2];
        var b1 = capIdx[(j2 + 1) * (capRes + 1) + i2 + 1];
        lidIndices.push(a0, a1, b1, a0, b1, b0);
      }
    }

    // 3) 若开启掀盖（lidLift > 0），额外保留一层原位地下顶面，露出被掀盖覆盖的地层顶面！
    if (lidLift > 10) {
      var subIdx = new Int32Array((capRes + 1) * (capRes + 1));
      for (var sj = 0; sj <= capRes; sj++) {
        var slat = lerp(rb[1], rb[3], sj / capRes);
        for (var si = 0; si <= capRes; si++) {
          var slng = lerp(rb[0], rb[2], si / capRes);
          var sz = capTopZ[sj * (capRes + 1) + si] - 60;
          subIdx[sj * (capRes + 1) + si] = pushVert(verts, reg, slng, slat, sz, sz * vScale, 0, 0, 1, 4, -1);
        }
      }
      for (var sj2 = 0; sj2 < capRes; sj2++) {
        for (var si2 = 0; si2 < capRes; si2++) {
          var scLng = lerp(rb[0], rb[2], (si2 + 0.5) / capRes);
          var scLat = lerp(rb[1], rb[3], (sj2 + 0.5) / capRes);
          if (!pointInRing([scLng, scLat], ring)) continue;
          var sa0 = subIdx[sj2 * (capRes + 1) + si2];
          var sa1 = subIdx[sj2 * (capRes + 1) + si2 + 1];
          var sb0 = subIdx[(sj2 + 1) * (capRes + 1) + si2];
          var sb1 = subIdx[(sj2 + 1) * (capRes + 1) + si2 + 1];
          bodyIndices.push(sa0, sa1, sb1, sa0, sb1, sb0);
        }
      }
    }

    // 4) 底面封板
    var botIdx = new Int32Array((capRes + 1) * (capRes + 1));
    for (var bj = 0; bj <= capRes; bj++) {
      var blat = lerp(rb[1], rb[3], bj / capRes);
      for (var bi = 0; bi <= capRes; bi++) {
        var blng = lerp(rb[0], rb[2], bi / capRes);
        botIdx[bj * (capRes + 1) + bi] = pushVert(verts, reg, blng, blat, baseZ, baseZ * vScale, 0, 0, -1, 3, -1);
      }
    }
    for (var bj2 = 0; bj2 < capRes; bj2++) {
      for (var bi2 = 0; bi2 < capRes; bi2++) {
        var bcLng = lerp(rb[0], rb[2], (bi2 + 0.5) / capRes);
        var bcLat = lerp(rb[1], rb[3], (bj2 + 0.5) / capRes);
        if (!pointInRing([bcLng, bcLat], ring)) continue;
        var d0 = botIdx[bj2 * (capRes + 1) + bi2];
        var d1 = botIdx[bj2 * (capRes + 1) + bi2 + 1];
        var e0 = botIdx[(bj2 + 1) * (capRes + 1) + bi2];
        var e1 = botIdx[(bj2 + 1) * (capRes + 1) + bi2 + 1];
        bodyIndices.push(d0, e1, d1, d0, e0, e1);
      }
    }

    var allIndices = bodyIndices.concat(lidIndices);
    return {
      vertices: new Float32Array(verts),
      indices: new Uint32Array(allIndices),
      bodyIndices: new Uint32Array(bodyIndices),
      lidIndices: new Uint32Array(lidIndices),
      liftGuides: new Float32Array(liftGuides),
      clipped: clipped,
      mode: 'solid',
    };
  }

  /**
   * 求解在 (lng, lat) 处，第 k 层地层的实际顶底高程（通过沿 Z 轴扫描 1D 隐式场），供分层爆裂视图构建三明治网格。
   */
  function solveStratumBoundsAt(model, topoGrid, lng, lat, layerIdx) {
    var reg = model.region;
    var topSurf = sampleTopoElevation(topoGrid, reg, lng, lat);
    var baseZ = reg.baseElevation;
    var samples = 24;
    var zHi = -Infinity;
    var zLo = Infinity;
    for (var s = 0; s <= samples; s++) {
      var z = lerp(topSurf, baseZ, s / samples);
      var hit = evaluateField(model, lng, lat, z);
      if (hit.layerIdx === layerIdx) {
        if (z > zHi) zHi = z;
        if (z < zLo) zLo = z;
      }
    }
    if (!isFinite(zHi) || !isFinite(zLo) || zHi - zLo < 20) return null;
    return [zLo, zHi];
  }

  function buildExplodedBlockGeometry(model, topoGrid, state) {
    var reg = model.region;
    var vScale = state.verticalScale != null ? state.verticalScale : reg.verticalScale;
    var explode = clamp(Number(state.explode) || 0, 0, 2);
    var lidLift = Math.max(0, Number(state.lidLift) || 0);
    var slice = clamp(Number(state.slice) || 0, 0, 0.96);
    var clipped = clipRegionBySlice(reg, slice, Number(state.sliceAzimuth) || 0);
    var ring = clipped.keptRing;
    if (!ring || ring.length < 4) return { vertices: new Float32Array(0), indices: new Uint32Array(0), clipped: clipped, mode: 'exploded' };

    var hiddenSet = {};
    (state.hiddenLayers || []).forEach(function (id) { hiddenSet[id] = true; });
    var visible = model.strata.filter(function (s) { return !hiddenSet[s.id]; });
    var verts = [];
    var indices = [];
    var rb = bboxOfRing(ring);
    var res = clamp(Math.round(reg.gridRes * 0.45), 10, 28);
    var totalSpanZ = Math.max(2000, model.datum - reg.baseElevation);
    var gapM = totalSpanZ * 0.24 * explode;

    // 每层独立生成顶面 + 四周薄侧壁
    for (var vi = 0; vi < visible.length; vi++) {
      var st = visible[vi];
      var liftM = (visible.length - 1 - vi) * gapM;
      var topGrid = new Float32Array((res + 1) * (res + 1));
      var botGrid = new Float32Array((res + 1) * (res + 1));
      var hasCell = new Uint8Array((res + 1) * (res + 1));
      var topVIdx = new Int32Array((res + 1) * (res + 1));
      topVIdx.fill(-1);

      for (var j = 0; j <= res; j++) {
        var lat = lerp(rb[1], rb[3], j / res);
        for (var i = 0; i <= res; i++) {
          var lng = lerp(rb[0], rb[2], i / res);
          var cell = j * (res + 1) + i;
          var bnd = solveStratumBoundsAt(model, topoGrid, lng, lat, st.index);
          if (bnd) {
            botGrid[cell] = bnd[0];
            topGrid[cell] = bnd[1];
            hasCell[cell] = 1;
            topVIdx[cell] = pushVert(verts, reg, lng, lat, bnd[1], (bnd[1] + liftM) * vScale, 0, 0, 1, 4, st.index);
          }
        }
      }
      for (var j2 = 0; j2 < res; j2++) {
        for (var i2 = 0; i2 < res; i2++) {
          var cLng = lerp(rb[0], rb[2], (i2 + 0.5) / res);
          var cLat = lerp(rb[1], rb[3], (j2 + 0.5) / res);
          if (!pointInRing([cLng, cLat], ring)) continue;
          var c00 = j2 * (res + 1) + i2;
          var c10 = c00 + 1;
          var c01 = c00 + (res + 1);
          var c11 = c01 + 1;
          if (!hasCell[c00] || !hasCell[c10] || !hasCell[c01] || !hasCell[c11]) continue;
          indices.push(topVIdx[c00], topVIdx[c10], topVIdx[c11], topVIdx[c00], topVIdx[c11], topVIdx[c01]);
        }
      }
      // 沿外轮廓绘制该层独立侧壁
      var stepKm = Math.max(4, Math.max(reg.spanXKm, reg.spanYKm) / 24);
      for (var e = 0; e < ring.length - 1; e++) {
        var pa = ring[e], pb = ring[e + 1];
        var la = lngLatToLocalKm(reg, pa[0], pa[1]);
        var lb = lngLatToLocalKm(reg, pb[0], pb[1]);
        var elen = Math.hypot(lb[0] - la[0], lb[1] - la[1]);
        if (elen < 1e-6) continue;
        var fnx = (lb[1] - la[1]) / elen;
        var fny = -(lb[0] - la[0]) / elen;
        var pts = subdivideEdge(pa, pb, stepKm, reg);
        for (var p = 0; p < pts.length - 1; p++) {
          var ba = solveStratumBoundsAt(model, topoGrid, pts[p][0], pts[p][1], st.index);
          var bb = solveStratumBoundsAt(model, topoGrid, pts[p + 1][0], pts[p + 1][1], st.index);
          if (!ba || !bb) continue;
          var w0 = pushVert(verts, reg, pts[p][0], pts[p][1], ba[1], (ba[1] + liftM) * vScale, fnx, fny, 0, 5, st.index);
          var w1 = pushVert(verts, reg, pts[p][0], pts[p][1], ba[0], (ba[0] + liftM) * vScale, fnx, fny, 0, 5, st.index);
          var w2 = pushVert(verts, reg, pts[p + 1][0], pts[p + 1][1], bb[1], (bb[1] + liftM) * vScale, fnx, fny, 0, 5, st.index);
          var w3 = pushVert(verts, reg, pts[p + 1][0], pts[p + 1][1], bb[0], (bb[0] + liftM) * vScale, fnx, fny, 0, 5, st.index);
          indices.push(w0, w1, w2, w2, w1, w3);
        }
      }
    }

    var lidIndices = [];
    // 若同时开启了 lidLift，在最上方附加一块地表顶盖
    if (lidLift > 10) {
      var topLift = visible.length * gapM + lidLift;
      var capIdx = new Int32Array((res + 1) * (res + 1));
      for (var cj = 0; cj <= res; cj++) {
        var clat = lerp(rb[1], rb[3], cj / res);
        for (var ci = 0; ci <= res; ci++) {
          var clng = lerp(rb[0], rb[2], ci / res);
          var cz = sampleTopoElevation(topoGrid, reg, clng, clat);
          capIdx[cj * (res + 1) + ci] = pushVert(verts, reg, clng, clat, cz, (cz + topLift) * vScale, 0, 0, 1, 2, -1);
        }
      }
      for (var cj2 = 0; cj2 < res; cj2++) {
        for (var ci2 = 0; ci2 < res; ci2++) {
          var ccLng = lerp(rb[0], rb[2], (ci2 + 0.5) / res);
          var ccLat = lerp(rb[1], rb[3], (cj2 + 0.5) / res);
          if (!pointInRing([ccLng, ccLat], ring)) continue;
          var k0 = capIdx[cj2 * (res + 1) + ci2];
          var k1 = capIdx[cj2 * (res + 1) + ci2 + 1];
          var k2 = capIdx[(cj2 + 1) * (res + 1) + ci2];
          var k3 = capIdx[(cj2 + 1) * (res + 1) + ci2 + 1];
          lidIndices.push(k0, k1, k3, k0, k3, k2);
        }
      }
    }

    var allIdx = indices.concat(lidIndices);
    return {
      vertices: new Float32Array(verts),
      indices: new Uint32Array(allIdx),
      bodyIndices: new Uint32Array(indices),
      lidIndices: new Uint32Array(lidIndices),
      liftGuides: new Float32Array(0),
      clipped: clipped,
      mode: 'exploded',
    };
  }

  function buildBlockMesh(model, topoGrid, state) {
    var st = normalizeState(model, state);
    if (st.explode > 0.02) return buildExplodedBlockGeometry(model, topoGrid, st);
    return buildSolidBlockGeometry(model, topoGrid, st);
  }

  /** 生成 3D 断层面片网格（用于半透明构造叠加） */
  function buildFaultPlanesMesh(model, topoGrid, state) {
    var st = normalizeState(model, state);
    var reg = model.region;
    var vScale = st.verticalScale;
    var baseZ = reg.baseElevation;
    var clipped = clipRegionBySlice(reg, st.slice, st.sliceAzimuth);
    var ring = clipped.keptRing;
    var verts = [];
    var indices = [];
    if (!ring || !st.showFaults) return { vertices: new Float32Array(0), indices: new Uint32Array(0) };

    model.events.forEach(function (ev) {
      if (ev.type !== 'fault') return;
      var segPts = [ev.p0, ev.pm, ev.p1];
      for (var s = 0; s < 2; s++) {
        var a = segPts[s], b = segPts[s + 1];
        var dx = b[0] - a[0], dy = b[1] - a[1];
        var len = Math.hypot(dx, dy);
        if (len < 1e-4) continue;
        // 右侧法向
        var rx = dy / len, ry = -dx / len;
        var steps = 12;
        var start = verts.length / 6;
        for (var i = 0; i <= steps; i++) {
          var t = i / steps;
          var lx = lerp(a[0], b[0], t);
          var ly = lerp(a[1], b[1], t);
          var llTop = localKmToLngLat(reg, lx, ly);
          var topZ = sampleTopoElevation(topoGrid, reg, llTop[0], llTop[1]) + 40;
          var shiftTop = ((ev.refZ - topZ) / 1000) * ev.invTanDip * ev.dipSign;
          var shiftBot = ((ev.refZ - baseZ) / 1000) * ev.invTanDip * ev.dipSign;
          var ll0 = localKmToLngLat(reg, lx + rx * shiftTop, ly + ry * shiftTop);
          var ll1 = localKmToLngLat(reg, lx + rx * shiftBot, ly + ry * shiftBot);
          var m0 = lngLatToMercator(ll0[0], ll0[1]);
          var m1 = lngLatToMercator(ll1[0], ll1[1]);
          // 6 floats: mx, my, mz, u, v, kindCode
          verts.push(m0[0], m0[1], mercatorZ(topZ * vScale, ll0[1]), t, 0, ev.kindCode);
          verts.push(m1[0], m1[1], mercatorZ(baseZ * vScale, ll1[1]), t, 1, ev.kindCode);
        }
        for (var k = 0; k < steps; k++) {
          var i0 = start + k * 2;
          indices.push(i0, i0 + 1, i0 + 2, i0 + 2, i0 + 1, i0 + 3);
        }
      }
    });
    return { vertices: new Float32Array(verts), indices: new Uint32Array(indices) };
  }

  /** 生成 3D 钻孔柱状几何（每段按实测岩性着色） */
  function buildBoreholeMesh(model, topoGrid, state) {
    var st = normalizeState(model, state);
    var reg = model.region;
    var vScale = st.verticalScale;
    if (!st.showBoreholes || !model.boreholes.length) {
      return { vertices: new Float32Array(0), indices: new Uint32Array(0) };
    }
    var radiusKm = Math.max(1.2, Math.min(reg.spanXKm, reg.spanYKm) * 0.012);
    var sides = 8;
    var verts = [];
    var indices = [];
    model.boreholes.forEach(function (bh) {
      var collar = bh.collarElevation != null ? bh.collarElevation : sampleTopoElevation(topoGrid, reg, bh.lngLat[0], bh.lngLat[1]);
      var centerKm = lngLatToLocalKm(reg, bh.lngLat[0], bh.lngLat[1]);
      bh.intervals.forEach(function (iv) {
        var layer = model.strataById[iv.layerId];
        var rgb = layer ? layer.rgb : [0.7, 0.7, 0.7];
        var zTop = collar - iv.topDepth + 120; // 顶部微探出地表便于辨认
        var zBot = Math.max(reg.baseElevation, collar - iv.bottomDepth);
        var start = verts.length / 6;
        for (var s = 0; s <= sides; s++) {
          var ang = (s / sides) * Math.PI * 2;
          var ll = localKmToLngLat(reg, centerKm[0] + Math.cos(ang) * radiusKm, centerKm[1] + Math.sin(ang) * radiusKm);
          var m = lngLatToMercator(ll[0], ll[1]);
          // 6 floats: mx, my, mz, r, g, b
          verts.push(m[0], m[1], mercatorZ(zTop * vScale, ll[1]), rgb[0], rgb[1], rgb[2]);
          verts.push(m[0], m[1], mercatorZ(zBot * vScale, ll[1]), rgb[0], rgb[1], rgb[2]);
        }
        for (var k = 0; k < sides; k++) {
          var i0 = start + k * 2;
          indices.push(i0, i0 + 1, i0 + 2, i0 + 2, i0 + 1, i0 + 3);
        }
      });
    });
    return { vertices: new Float32Array(verts), indices: new Uint32Array(indices) };
  }

  /** 生成幽灵切半线框线段（切掉的那一半轮廓 + 垂线，用于可视化剖切位置） */
  function buildGhostWireframe(model, topoGrid, state) {
    var st = normalizeState(model, state);
    var reg = model.region;
    var vScale = st.verticalScale;
    var clipped = clipRegionBySlice(reg, st.slice, st.sliceAzimuth);
    var ghost = clipped.ghostRing;
    if (!ghost || !st.ghostCutHalf) return new Float32Array(0);
    var baseZ = reg.baseElevation;
    var lines = [];
    function pushSeg(aLL, az, bLL, bz) {
      var ma = lngLatToMercator(aLL[0], aLL[1]);
      var mb = lngLatToMercator(bLL[0], bLL[1]);
      lines.push(
        ma[0], ma[1], mercatorZ(az * vScale, aLL[1]),
        mb[0], mb[1], mercatorZ(bz * vScale, bLL[1])
      );
    }
    for (var i = 0; i < ghost.length - 1; i++) {
      var a = ghost[i], b = ghost[i + 1];
      var za = sampleTopoElevation(topoGrid, reg, a[0], a[1]);
      var zb = sampleTopoElevation(topoGrid, reg, b[0], b[1]);
      pushSeg(a, za, b, zb);
      pushSeg(a, baseZ, b, baseZ);
      pushSeg(a, za, a, baseZ);
    }
    return new Float32Array(lines);
  }

  // ── GPU Uniform 打包器（保证 CPU 与 GLSL 100% 一致） ──────────
  function packUniforms(model, state) {
    var st = normalizeState(model, state);
    var strataColors = new Float32Array(MAX_STRATA * 4);  // r, g, b, lithologyCode
    var strataBounds = new Float32Array(MAX_STRATA * 4);  // topZ, bottomZ, patternScale, hiddenFlag
    var hiddenSet = {};
    (st.hiddenLayers || []).forEach(function (id) { hiddenSet[id] = true; });
    var highlightIdx = -1;
    for (var i = 0; i < model.strata.length && i < MAX_STRATA; i++) {
      var s = model.strata[i];
      strataColors[i * 4 + 0] = s.rgb[0];
      strataColors[i * 4 + 1] = s.rgb[1];
      strataColors[i * 4 + 2] = s.rgb[2];
      strataColors[i * 4 + 3] = s.lithologyCode;
      strataBounds[i * 4 + 0] = s.topZ;
      strataBounds[i * 4 + 1] = s.bottomZ;
      strataBounds[i * 4 + 2] = s.patternScale;
      strataBounds[i * 4 + 3] = hiddenSet[s.id] ? 1 : 0;
      if (st.highlightLayer && st.highlightLayer === s.id) highlightIdx = i;
    }

    // 每个事件占 4 个 vec4（16 floats），共 MAX_EVENTS * 16 floats
    var evA = new Float32Array(MAX_EVENTS * 4);
    var evB = new Float32Array(MAX_EVENTS * 4);
    var evC = new Float32Array(MAX_EVENTS * 4);
    var evD = new Float32Array(MAX_EVENTS * 4);
    var evCount = Math.min(model.events.length, MAX_EVENTS);
    for (var j = 0; j < evCount; j++) {
      var ev = model.events[j];
      var o = j * 4;
      evA[o] = ev.code;
      if (ev.type === 'tilt') {
        evA[o + 1] = ev.dirX; evA[o + 2] = ev.dirY; evA[o + 3] = ev.tanDip;
      } else if (ev.type === 'basin' || ev.type === 'dome') {
        evA[o + 1] = ev.cx; evA[o + 2] = ev.cy; evA[o + 3] = ev.depth;
        evB[o + 0] = ev.rx; evB[o + 1] = ev.ry; evB[o + 2] = ev.cosA; evB[o + 3] = ev.sinA;
      } else if (ev.type === 'fold') {
        evA[o + 1] = ev.perpX; evA[o + 2] = ev.perpY; evA[o + 3] = ev.wavelengthKm;
        evB[o + 0] = ev.amplitude; evB[o + 1] = ev.phase; evB[o + 2] = ev.asymmetry;
      } else if (ev.type === 'fault') {
        evA[o + 1] = ev.kindCode; evA[o + 2] = ev.dipSign; evA[o + 3] = ev.invTanDip;
        evB[o + 0] = ev.p0[0]; evB[o + 1] = ev.p0[1]; evB[o + 2] = ev.pm[0]; evB[o + 3] = ev.pm[1];
        evC[o + 0] = ev.p1[0]; evC[o + 1] = ev.p1[1]; evC[o + 2] = ev.throwM; evC[o + 3] = ev.slipKm;
        evD[o + 0] = ev.dragKm; evD[o + 1] = ev.refZ; evD[o + 2] = ev.sinDip;
      } else if (ev.type === 'unconformity') {
        evA[o + 1] = ev.elevation; evA[o + 2] = ev.coverLayerIdx;
      } else if (ev.type === 'intrusion') {
        evA[o + 1] = ev.cx; evA[o + 2] = ev.cy; evA[o + 3] = ev.topElevation;
        evB[o + 0] = ev.rx; evB[o + 1] = ev.ry; evB[o + 2] = ev.cosA; evB[o + 3] = ev.sinA;
        evC[o + 0] = ev.rgb[0]; evC[o + 1] = ev.rgb[1]; evC[o + 2] = ev.rgb[2]; evC[o + 3] = ev.lithologyCode;
        evD[o + 0] = ev.taper;
      }
    }

    return {
      strataCount: Math.min(model.strata.length, MAX_STRATA),
      strataColors: strataColors,
      strataBounds: strataBounds,
      eventCount: evCount,
      evA: evA,
      evB: evB,
      evC: evC,
      evD: evD,
      highlightIdx: highlightIdx,
      surfaceModeCode: Math.max(0, SURFACE_MODES.indexOf(st.surfaceMode)),
      lidOpacity: st.lidOpacity,
      beddingLines: model.style.beddingLines !== false ? 1 : 0,
      lithologyPattern: model.style.lithologyPattern !== false ? 1 : 0,
      regionCenter: model.region.center,
      regionSpanKm: [model.region.spanXKm, model.region.spanYKm],
      kmPerDeg: [model.region.kmPerDegLng, model.region.kmPerDegLat],
      bbox: model.region.bbox,
      residualMaxAbs: model.residualGrid ? model.residualGrid.maxAbs : 0,
      faultPlaneOpacity: st.faultPlaneOpacity,
    };
  }

  // ── 3D 射线拾取（Möller–Trumbore 精确三角面求交） ────────────
  function rayTriangle(ro, rd, v0, v1, v2) {
    var e1x = v1[0] - v0[0], e1y = v1[1] - v0[1], e1z = v1[2] - v0[2];
    var e2x = v2[0] - v0[0], e2y = v2[1] - v0[1], e2z = v2[2] - v0[2];
    var hx = rd[1] * e2z - rd[2] * e2y;
    var hy = rd[2] * e2x - rd[0] * e2z;
    var hz = rd[0] * e2y - rd[1] * e2x;
    var a = e1x * hx + e1y * hy + e1z * hz;
    if (a > -1e-12 && a < 1e-12) return null;
    var f = 1 / a;
    var sx = ro[0] - v0[0], sy = ro[1] - v0[1], sz = ro[2] - v0[2];
    var u = f * (sx * hx + sy * hy + sz * hz);
    if (u < 0 || u > 1) return null;
    var qx = sy * e1z - sz * e1y;
    var qy = sz * e1x - sx * e1z;
    var qz = sx * e1y - sy * e1x;
    var v = f * (rd[0] * qx + rd[1] * qy + rd[2] * qz);
    if (v < 0 || u + v > 1) return null;
    var t = f * (e2x * qx + e2y * qy + e2z * qz);
    if (t <= 1e-9) return null;
    return { t: t, u: u, v: v, w: 1 - u - v };
  }

  /**
   * 给定 Mercator-海拔空间射线（ro = [mx, my, altM], rd = [dmx, dmy, dAltM]）拾取地质块表面点。
   */
  function pickAtRay(model, topoGrid, mesh, state, ro, rd) {
    if (!mesh || !mesh.indices || !mesh.indices.length) return null;
    var st = normalizeState(model, state);
    var hiddenSet = {};
    (st.hiddenLayers || []).forEach(function (id) { hiddenSet[id] = true; });
    var v = mesh.vertices;
    var idx = mesh.indices;
    var best = null;
    var v0 = [0, 0, 0], v1 = [0, 0, 0], v2 = [0, 0, 0];
    for (var t = 0; t < idx.length; t += 3) {
      var o0 = idx[t] * VERT_STRIDE;
      var o1 = idx[t + 1] * VERT_STRIDE;
      var o2 = idx[t + 2] * VERT_STRIDE;
      v0[0] = v[o0]; v0[1] = v[o0 + 1]; v0[2] = v[o0 + 2];
      v1[0] = v[o1]; v1[1] = v[o1 + 1]; v1[2] = v[o1 + 2];
      v2[0] = v[o2]; v2[1] = v[o2 + 1]; v2[2] = v[o2 + 2];
      var hit = rayTriangle(ro, rd, v0, v1, v2);
      if (!hit || (best && hit.t >= best.t)) continue;
      var lx = v[o0 + 3] * hit.w + v[o1 + 3] * hit.u + v[o2 + 3] * hit.v;
      var ly = v[o0 + 4] * hit.w + v[o1 + 4] * hit.u + v[o2 + 4] * hit.v;
      var zReal = v[o0 + 5] * hit.w + v[o1 + 5] * hit.u + v[o2 + 5] * hit.v;
      var ll = localKmToLngLat(model.region, lx, ly);
      var hint = Math.round(v[o0 + 10]);
      var field = hint >= 0 && model.strata[hint]
        ? {
            kind: 'stratum',
            id: model.strata[hint].id,
            name: model.strata[hint].name,
            age: model.strata[hint].age,
            lithology: model.strata[hint].lithology,
            lithologyCode: model.strata[hint].lithologyCode,
            color: model.strata[hint].color,
            rgb: model.strata[hint].rgb,
            layerIdx: hint,
            fault: null,
          }
        : evaluateField(model, ll[0], ll[1], zReal);
      if (field.kind === 'stratum' && hiddenSet[field.id]) continue;
      var surfZ = sampleTopoElevation(topoGrid, model.region, ll[0], ll[1]);
      var faceCode = Math.round(v[o0 + 9]);
      var faceNames = ['wall', 'cut', 'lid', 'bottom', 'stratum-top', 'stratum-wall'];
      best = {
        t: hit.t,
        lngLat: ll,
        elevation: Math.round(zReal),
        surfaceElevation: Math.round(surfZ),
        depth: Math.max(0, Math.round(surfZ - zReal)),
        layer: field.id,
        name: field.name,
        age: field.age,
        lithology: field.lithology,
        lithologyLabel: (LITHO_BY_ID[field.lithology] && LITHO_BY_ID[field.lithology].label) || field.lithology,
        color: field.color,
        kind: field.kind,
        layerIdx: field.layerIdx,
        fault: field.fault ? { id: field.fault.id, name: field.fault.name, kind: field.fault.kind } : null,
        faceType: faceNames[faceCode] || 'wall',
      };
    }
    return best;
  }

  // ── 状态规范化与确定性时间轴插值（seek(t) 契约） ──────────────
  function normalizeState(model, state) {
    state = state || {};
    var sty = (model && model.style) || {};
    var reg = (model && model.region) || {};
    return {
      slice: clamp(state.slice != null ? Number(state.slice) : DEFAULT_STATE.slice, 0, 0.96),
      sliceAzimuth: isFinite(Number(state.sliceAzimuth)) ? Number(state.sliceAzimuth) : DEFAULT_STATE.sliceAzimuth,
      lidLift: Math.max(0, isFinite(Number(state.lidLift)) ? Number(state.lidLift) : DEFAULT_STATE.lidLift),
      lidOpacity: clamp(state.lidOpacity != null ? Number(state.lidOpacity) : DEFAULT_STATE.lidOpacity, 0, 1),
      explode: clamp(state.explode != null ? Number(state.explode) : DEFAULT_STATE.explode, 0, 2),
      verticalScale: isFinite(Number(state.verticalScale)) && Number(state.verticalScale) > 0
        ? Number(state.verticalScale) : (reg.verticalScale || 6),
      surfaceMode: SURFACE_MODES.indexOf(state.surfaceMode) >= 0 ? state.surfaceMode : (sty.surfaceMode || 'blend'),
      highlightLayer: state.highlightLayer || null,
      hiddenLayers: Array.isArray(state.hiddenLayers) ? state.hiddenLayers.slice() : [],
      showFaults: state.showFaults != null ? !!state.showFaults : (sty.showFaults !== false),
      showBoreholes: state.showBoreholes != null ? !!state.showBoreholes : (sty.showBoreholes !== false),
      ghostCutHalf: state.ghostCutHalf != null ? !!state.ghostCutHalf : (sty.ghostCutHalf !== false),
      faultPlaneOpacity: clamp(state.faultPlaneOpacity != null ? Number(state.faultPlaneOpacity) : (sty.faultPlaneOpacity != null ? sty.faultPlaneOpacity : 0.35), 0, 1),
    };
  }

  function lerpAngleDeg(a, b, t) {
    var diff = ((b - a + 540) % 360) - 180;
    return a + diff * t;
  }

  /**
   * 给定 story.geology 块和时刻 t（秒），返回该帧的确定性三维地质状态。
   */
  function geologyAt(geoSpec, t, model) {
    var base = normalizeState(model, geoSpec && geoSpec.initial);
    var kfs = (geoSpec && Array.isArray(geoSpec.keyframes) ? geoSpec.keyframes : []).slice().sort(function (a, b) {
      return (Number(a.t) || 0) - (Number(b.t) || 0);
    });
    if (!kfs.length) return base;
    if (t <= (Number(kfs[0].t) || 0)) return normalizeState(model, Object.assign({}, base, kfs[0]));
    var last = kfs[kfs.length - 1];
    if (t >= (Number(last.t) || 0)) return normalizeState(model, Object.assign({}, base, last));

    var prev = kfs[0];
    var next = last;
    for (var i = 0; i < kfs.length - 1; i++) {
      if (t >= (Number(kfs[i].t) || 0) && t <= (Number(kfs[i + 1].t) || 0)) {
        prev = kfs[i];
        next = kfs[i + 1];
        break;
      }
    }
    var a = normalizeState(model, Object.assign({}, base, prev));
    var b = normalizeState(model, Object.assign({}, base, next));
    var span = (Number(next.t) || 0) - (Number(prev.t) || 0);
    var f = span > 1e-6 ? smoothstep(0, 1, (t - (Number(prev.t) || 0)) / span) : 1;
    return normalizeState(model, {
      slice: lerp(a.slice, b.slice, f),
      sliceAzimuth: lerpAngleDeg(a.sliceAzimuth, b.sliceAzimuth, f),
      lidLift: lerp(a.lidLift, b.lidLift, f),
      lidOpacity: lerp(a.lidOpacity, b.lidOpacity, f),
      explode: lerp(a.explode, b.explode, f),
      verticalScale: lerp(a.verticalScale, b.verticalScale, f),
      faultPlaneOpacity: lerp(a.faultPlaneOpacity, b.faultPlaneOpacity, f),
      surfaceMode: f < 0.999 ? a.surfaceMode : b.surfaceMode,
      highlightLayer: f < 0.999 ? a.highlightLayer : b.highlightLayer,
      hiddenLayers: f < 0.999 ? a.hiddenLayers : b.hiddenLayers,
      showFaults: f < 0.999 ? a.showFaults : b.showFaults,
      showBoreholes: f < 0.999 ? a.showBoreholes : b.showBoreholes,
      ghostCutHalf: f < 0.999 ? a.ghostCutHalf : b.ghostCutHalf,
    });
  }

  // ── 4 套中国典型地理地质模板 ─────────────────────────────────
  var TEMPLATES = {
    'hexi-qilian': {
      version: 1,
      id: 'hexi-qilian',
      title: '河西走廊 · 祁连山北缘逆冲前陆盆地',
      description: '祁连山沿北缘逆冲断裂向河西前陆盆地推覆，走廊内沉积厚层第四系冲积扇与白垩/侏罗系红层煤系，南缘伴生加里东期花岗岩基。',
      region: { kind: 'bbox', bbox: [98.2, 37.6, 102.6, 40.2], baseElevation: -6000, datumElevation: 1900, verticalScale: 7, gridRes: 48 },
      camera: { center: [100.4, 38.9], zoom: 6.4, pitch: 56, bearing: 26 },
      strata: [
        { id: 'alluvium',   name: '第四系冲积砾石层', age: 'Q',  lithology: 'alluvium',  thickness: 950,  color: '#d8c398' },
        { id: 'redbeds',    name: '白垩系红层砂泥岩', age: 'K',  lithology: 'sandstone', thickness: 1500, color: '#ba7454' },
        { id: 'coal-shale', name: '侏罗系含煤页岩',   age: 'J',  lithology: 'shale',     thickness: 1200, color: '#5c6664' },
        { id: 'limestone',  name: '古生界海相灰岩',   age: 'Pz', lithology: 'limestone', thickness: 1850, color: '#8d9388' },
        { id: 'basement',   name: '元古界结晶基底',   age: 'Pt', lithology: 'granite',   thickness: 6000, color: '#4d4138' },
      ],
      events: [
        { type: 'basin', id: 'hexi-foreland', name: '河西前陆拗陷', center: [100.5, 39.25], radiusKm: 120, depth: 1800, axisAngle: 122, aspect: 2.3 },
        { type: 'fold', id: 'qilian-fold', name: '走廊北翼褶皱', azimuth: 122, wavelengthKm: 75, amplitude: 480, phase: 0.3, asymmetry: 0.35 },
        { type: 'fault', id: 'qilian-thrust', name: '祁连山北缘逆冲断裂', kind: 'reverse',
          line: [[98.3, 39.15], [100.4, 38.6], [102.5, 37.95]], dip: 38, dipSide: 'south', throw: 2300, dragKm: 18 },
        { type: 'intrusion', id: 'qilian-pluton', name: '加里东期花岗岩基', age: 'γ', lithology: 'granite',
          color: '#9e5846', center: [99.7, 38.15], topElevation: 200, radiusKm: [36, 18], azimuth: 122, taper: 0.25 },
      ],
      sources: {
        boreholes: [
          { id: 'ZY-1', name: '张掖盆地钻孔 ZY-1', lngLat: [100.45, 38.95], collarElevation: 1480,
            intervals: [
              { layerId: 'alluvium', topDepth: 0, bottomDepth: 880 },
              { layerId: 'redbeds', topDepth: 880, bottomDepth: 2350 },
              { layerId: 'coal-shale', topDepth: 2350, bottomDepth: 3500 },
            ] },
          { id: 'JQ-2', name: '酒泉坳陷钻孔 JQ-2', lngLat: [98.75, 39.65], collarElevation: 1420,
            intervals: [
              { layerId: 'alluvium', topDepth: 0, bottomDepth: 1050 },
              { layerId: 'redbeds', topDepth: 1050, bottomDepth: 2600 },
            ] },
        ],
      },
      style: { theme: 'parchment', beddingLines: true, lithologyPattern: true, surfaceMode: 'blend', faultPlaneOpacity: 0.35 },
    },

    'sichuan-longmen': {
      version: 1,
      id: 'sichuan-longmen',
      title: '四川盆地 · 龙门山褶皱推覆带',
      description: '龙门山逆冲推覆带将松潘—甘孜古老灰岩推覆至盆地西缘，四川盆地内部发育红层砂泥岩与三叠系海相盐灰岩褶皱。',
      region: { kind: 'bbox', bbox: [102.6, 29.4, 107.4, 32.6], baseElevation: -7000, datumElevation: 900, verticalScale: 7, gridRes: 48 },
      camera: { center: [105.0, 31.0], zoom: 6.2, pitch: 55, bearing: -24 },
      strata: [
        { id: 'j-redbeds',  name: '侏罗系红色砂泥岩', age: 'J',  lithology: 'mudstone',  thickness: 1800, color: '#b86c52' },
        { id: 't-coal',     name: '上三叠统须家河组砂岩', age: 'T3', lithology: 'sandstone', thickness: 1100, color: '#c89b62' },
        { id: 't-lime',     name: '中下三叠统海相灰岩', age: 'T1-2', lithology: 'limestone', thickness: 1700, color: '#869087' },
        { id: 'p-basalt',   name: '二叠系玄武岩/页岩', age: 'P',  lithology: 'basalt',    thickness: 1200, color: '#454a52' },
        { id: 'yangtze',    name: '扬子克拉通结晶基底', age: 'Pt', lithology: 'granite',   thickness: 6000, color: '#4c3f37' },
      ],
      events: [
        { type: 'basin', id: 'sichuan-basin', name: '四川大型沉积盆地', center: [105.4, 30.8], radiusKm: 190, depth: 2600, axisAngle: 42, aspect: 1.5 },
        { type: 'fold', id: 'east-sichuan-folds', name: '川东平行岭谷褶皱', azimuth: 38, wavelengthKm: 58, amplitude: 620, phase: 0.8, asymmetry: 0.25 },
        { type: 'fault', id: 'longmenshan-thrust', name: '龙门山逆冲推覆断裂', kind: 'reverse',
          line: [[102.9, 30.1], [103.8, 31.3], [104.9, 32.4]], dip: 34, dipSide: 'west', throw: 3200, dragKm: 22 },
      ],
      sources: { boreholes: [] },
      style: { theme: 'parchment', beddingLines: true, lithologyPattern: true, surfaceMode: 'blend', faultPlaneOpacity: 0.35 },
    },

    'loess-plateau': {
      version: 1,
      id: 'loess-plateau',
      title: '黄土高原 · 鄂尔多斯不整合覆土',
      description: '古老的鄂尔多斯中生代微倾砂页岩与古生代灰岩经长期剥蚀形成平整不整合面，其上第四纪风成黄土层厚覆并具垂直节理。',
      region: { kind: 'bbox', bbox: [106.4, 34.8, 111.0, 37.8], baseElevation: -5000, datumElevation: 1450, verticalScale: 8, gridRes: 48 },
      camera: { center: [108.7, 36.3], zoom: 6.3, pitch: 54, bearing: 16 },
      strata: [
        { id: 'loess',     name: '第四系风成黄土', age: 'Q',  lithology: 'loess',     thickness: 750,  color: '#d9ba7f' },
        { id: 'k-sand',    name: '白垩系志丹群砂岩', age: 'K',  lithology: 'sandstone', thickness: 1300, color: '#be8958' },
        { id: 'j-shale',   name: '侏罗系含煤砂页岩', age: 'J',  lithology: 'shale',     thickness: 1200, color: '#5c6662' },
        { id: 'o-lime',    name: '奥陶系碳酸盐灰岩', age: 'O',  lithology: 'limestone', thickness: 1800, color: '#8b9188' },
        { id: 'archean',   name: '太古界变质基底', age: 'Ar', lithology: 'granite',   thickness: 5000, color: '#4d423a' },
      ],
      events: [
        { type: 'tilt', id: 'ordos-tilt', name: '鄂尔多斯缓西倾单斜', azimuth: 270, dip: 2.2 },
        { type: 'fold', id: 'loess-gentle-fold', name: '基底微褶皱', azimuth: 15, wavelengthKm: 130, amplitude: 380, phase: 0.2, asymmetry: 0.1 },
        { type: 'unconformity', id: 'pre-q-unc', name: '第四纪前侵蚀不整合面', elevation: 850, coverLayer: 'loess' },
      ],
      sources: { boreholes: [] },
      style: { theme: 'parchment', beddingLines: true, lithologyPattern: true, surfaceMode: 'blend', faultPlaneOpacity: 0.3 },
    },

    'north-china-rift': {
      version: 1,
      id: 'north-china-rift',
      title: '华北平原 · 太行山前断陷盆地',
      description: '太行山前正断层拉张陷落形成渤海湾—华北新生代断陷盆地，上覆巨厚冲积泥砂，深部发育燕山期花岗岩侵入。',
      region: { kind: 'bbox', bbox: [113.6, 36.4, 118.2, 39.6], baseElevation: -6500, datumElevation: 350, verticalScale: 7, gridRes: 48 },
      camera: { center: [115.9, 38.0], zoom: 6.3, pitch: 54, bearing: -18 },
      strata: [
        { id: 'q-alluv',   name: '第四系黄河海河冲积层', age: 'Q',  lithology: 'alluvium',  thickness: 1100, color: '#d7c399' },
        { id: 'n-mud',     name: '新近系河湖相泥砂岩',   age: 'N',  lithology: 'mudstone',  thickness: 1650, color: '#b5845d' },
        { id: 'e-shale',   name: '古近系生油暗色页岩',   age: 'E',  lithology: 'shale',     thickness: 1350, color: '#566060' },
        { id: 'pz-lime',   name: '古生界华北灰岩',       age: 'Pz', lithology: 'limestone', thickness: 1800, color: '#8a9189' },
        { id: 'nc-base',   name: '华北克拉通结晶基底',   age: 'Ar', lithology: 'granite',   thickness: 6000, color: '#4b4038' },
      ],
      events: [
        { type: 'fault', id: 'taihang-normal', name: '太行山前正断层', kind: 'normal',
          line: [[114.2, 36.5], [114.8, 38.0], [115.6, 39.5]], dip: 58, dipSide: 'east', throw: 2200, dragKm: 14 },
        { type: 'fault', id: 'cangxian-normal', name: '沧县凸起边缘正断层', kind: 'normal',
          line: [[116.5, 36.6], [117.1, 38.1], [117.6, 39.4]], dip: 62, dipSide: 'west', throw: 1400, dragKm: 12 },
        { type: 'basin', id: 'bohai-sag', name: '冀中—黄骅断陷拗陷', center: [116.0, 38.2], radiusKm: 130, depth: 1500, axisAngle: 22, aspect: 1.8 },
        { type: 'intrusion', id: 'yanshan-granite', name: '燕山期花岗岩侵入体', age: 'γ', lithology: 'granite',
          color: '#9b5948', center: [114.4, 38.6], topElevation: -600, radiusKm: [28, 22], azimuth: 30, taper: 0.2 },
      ],
      sources: { boreholes: [] },
      style: { theme: 'parchment', beddingLines: true, lithologyPattern: true, surfaceMode: 'blend', faultPlaneOpacity: 0.35 },
    },
  };

  function getTemplate(id) {
    return TEMPLATES[id] ? clone(TEMPLATES[id]) : null;
  }

  function listTemplates() {
    return Object.keys(TEMPLATES).map(function (id) {
      var t = TEMPLATES[id];
      return { id: t.id, title: t.title, description: t.description };
    });
  }

  return {
    MAX_STRATA: MAX_STRATA,
    MAX_EVENTS: MAX_EVENTS,
    BOREHOLE_GRID: BOREHOLE_GRID,
    VERT_STRIDE: VERT_STRIDE,
    LITHOLOGIES: LITHOLOGIES,
    LITHO_CODE: LITHO_CODE,
    LITHO_BY_ID: LITHO_BY_ID,
    EVENT_TYPES: EVENT_TYPES,
    EVENT_CODE: EVENT_CODE,
    FAULT_KINDS: FAULT_KINDS,
    SURFACE_MODES: SURFACE_MODES,
    THEMES: THEMES,
    DEFAULT_STATE: DEFAULT_STATE,
    TEMPLATES: TEMPLATES,
    getTemplate: getTemplate,
    listTemplates: listTemplates,
    parseHexRgb: parseHexRgb,
    lngLatToMercator: lngLatToMercator,
    mercatorToLngLat: mercatorToLngLat,
    mercatorZ: mercatorZ,
    invertMat4: invertMat4,
    screenPointToRay: screenPointToRay,
    lngLatToLocalKm: lngLatToLocalKm,
    localKmToLngLat: localKmToLngLat,
    resolveRegion: resolveRegion,
    pointInRing: pointInRing,
    lintGeology: lintGeology,
    validateGeology: validateGeology,
    parseBoreholes: parseBoreholes,
    fromSurfaceGeoJSON: fromSurfaceGeoJSON,
    compileModel: compileModel,
    evaluateField: evaluateField,
    createFlatTopoGrid: createFlatTopoGrid,
    createSyntheticTopoGrid: createSyntheticTopoGrid,
    snapshotTopoGrid: snapshotTopoGrid,
    sampleTopoElevation: sampleTopoElevation,
    clipRegionBySlice: clipRegionBySlice,
    sampleSection: sampleSection,
    buildBlockMesh: buildBlockMesh,
    buildFaultPlanesMesh: buildFaultPlanesMesh,
    buildBoreholeMesh: buildBoreholeMesh,
    buildGhostWireframe: buildGhostWireframe,
    packUniforms: packUniforms,
    pickAtRay: pickAtRay,
    normalizeState: normalizeState,
    geologyAt: geologyAt,
  };
});
