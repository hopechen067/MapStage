/**
 * han-city-3d.js
 * 汉代墨线方城 · MapLibre fill-extrusion 程序化几何与标签控制器
 *
 * Browser: window.HanCity3D
 * Node:    module.exports
 */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.HanCity3D = api;
})(typeof window !== 'undefined' ? window : globalThis, function (root) {
  'use strict';

  /**
   * 五级默认尺度（halfKm=半边长 km 叙事足迹）
   * capital > large > medium > small；pass/station/ordos 为异形
   */
  var TIER_DEFAULTS = {
    capital: { modelType: 'commandery', halfKm: 30, heightScale: 1.35, labelSize: 13 },
    large: { modelType: 'commandery', halfKm: 22, heightScale: 1.15, labelSize: 12 },
    medium: { modelType: 'commandery', halfKm: 18, heightScale: 1.0, labelSize: 12 },
    small: { modelType: 'commandery', halfKm: 10, heightScale: 0.7, labelSize: 11 },
    pass: { modelType: 'pass', halfKm: 8, heightScale: 1.1, labelSize: 11 },
    station: { modelType: 'station', halfKm: 4, heightScale: 0.55, labelSize: 10 },
    ordos: { modelType: 'ordos', halfKm: 16, heightScale: 0.85, labelSize: 12 },
  };

  var PALETTES = {
    han: {
      wall: '#c4a878',
      tower: '#b89562',
      gate: '#5a4630',
      hall: '#3a2818',
      plinth: '#8a6a40',
    },
    foreign: {
      wall: '#a89878',
      tower: '#8f7a55',
      gate: '#4a3a28',
      hall: '#2e2418',
      plinth: '#7a6540',
    },
    ordos: {
      wall: '#6b5340',
      tower: '#5a4535',
      gate: '#3d2e22',
      hall: '#8b6914',
      plinth: '#5c4a38',
      tent: '#7a5c3a',
      tentDark: '#4a3828',
    },
  };

  function degLat(km) {
    return km / 110.574;
  }

  function degLng(km, lat) {
    return km / (111.32 * Math.max(0.01, Math.cos((lat * Math.PI) / 180)));
  }

  function rectRing(lng, lat, halfL, halfW) {
    var dLat = degLat(halfW);
    var dLng = degLng(halfL, lat);
    return [
      [lng - dLng, lat - dLat],
      [lng + dLng, lat - dLat],
      [lng + dLng, lat + dLat],
      [lng - dLng, lat + dLat],
      [lng - dLng, lat - dLat],
    ];
  }

  /** 绕中心旋转的矩形（关卡用） */
  function rotatedRectRing(lng, lat, halfL, halfW, bearingDeg) {
    var rad = ((bearingDeg || 0) * Math.PI) / 180;
    var cos = Math.cos(rad);
    var sin = Math.sin(rad);
    var corners = [
      [-halfL, -halfW],
      [halfL, -halfW],
      [halfL, halfW],
      [-halfL, halfW],
      [-halfL, -halfW],
    ];
    return corners.map(function (p) {
      var x = p[0] * cos - p[1] * sin;
      var y = p[0] * sin + p[1] * cos;
      return [lng + degLng(x, lat), lat + degLat(y)];
    });
  }

  function regularPolygonRing(lng, lat, radiusKm, sides, rotDeg) {
    var n = sides || 8;
    var rot = ((rotDeg || 0) * Math.PI) / 180;
    var ring = [];
    for (var i = 0; i <= n; i++) {
      var a = rot + (i / n) * Math.PI * 2;
      ring.push([lng + degLng(radiusKm * Math.cos(a), lat), lat + degLat(radiusKm * Math.sin(a))]);
    }
    return ring;
  }

  function resolveSiteParams(site, globalHalfKm) {
    var tier = site.tier || 'medium';
    var def = TIER_DEFAULTS[tier] || TIER_DEFAULTS.medium;
    var modelType = site.modelType || def.modelType || 'commandery';
    var halfKm =
      site.halfKm != null
        ? site.halfKm
        : def.halfKm != null
          ? def.halfKm
          : globalHalfKm != null
            ? globalHalfKm
            : 18;
    if (site.scale != null && site.halfKm == null) {
      halfKm = (def.halfKm != null ? def.halfKm : 18) * site.scale;
    }
    var heightScale =
      site.heightScale != null
        ? site.heightScale
        : def.heightScale != null
          ? def.heightScale
          : 1;
    var paletteKey = site.palette || (modelType === 'ordos' ? 'ordos' : 'han');
    var colors = PALETTES[paletteKey] || PALETTES.han;
    return {
      modelType: modelType,
      halfKm: halfKm,
      heightScale: heightScale,
      colors: colors,
      labelSize: site.labelSize || def.labelSize || 12,
      bearing: site.bearing != null ? site.bearing : 0,
    };
  }

  function feat(kind, height, color, name, id, ringCoords) {
    return {
      type: 'Feature',
      properties: {
        kind: kind,
        height: height,
        base: 0,
        color: color,
        name: name || '',
        id: id || '',
      },
      geometry: { type: 'Polygon', coordinates: [ringCoords] },
    };
  }

  /** 汉式 / 城郭国方城 */
  function buildCommanderyFeatures(site, p) {
    var features = [];
    var lng = site.lng;
    var lat = site.lat;
    var halfKm = p.halfKm;
    var hs = p.heightScale;
    var col = p.colors;
    var name = site.name;
    var id = site.id;

    function hollowWall(outerH, halfOuter) {
      var t = halfOuter * 0.12;
      var o = halfOuter;
      var parts = [
        { cx: 0, cy: o - t / 2, hx: o, hy: t / 2 },
        { cx: 0, cy: -(o - t / 2), hx: o, hy: t / 2 },
        { cx: o - t / 2, cy: 0, hx: t / 2, hy: o - t },
        { cx: -(o - t / 2), cy: 0, hx: t / 2, hy: o - t },
      ];
      return parts.map(function (part) {
        var clng = lng + degLng(part.cx, lat);
        var clat = lat + degLat(part.cy);
        return feat(
          'wall',
          outerH,
          col.wall,
          name,
          id,
          rectRing(clng, clat, part.hx, part.hy)
        );
      });
    }

    features = features.concat(hollowWall(Math.round(900 * hs), halfKm));

    // 首都加一层内城，强化规模
    if (site.tier === 'capital' || site.role === 'capital') {
      features = features.concat(hollowWall(Math.round(1050 * hs), halfKm * 0.55));
      features.push(
        feat(
          'hall',
          Math.round(1500 * hs),
          col.hall,
          name,
          id,
          rectRing(lng, lat + degLat(halfKm * 0.05), halfKm * 0.18, halfKm * 0.14)
        )
      );
    }

    var corner = halfKm * 0.78;
    var corners = [
      [corner, corner],
      [corner, -corner],
      [-corner, corner],
      [-corner, -corner],
    ];
    for (var k = 0; k < corners.length; k++) {
      var clng = lng + degLng(corners[k][0], lat);
      var clat = lat + degLat(corners[k][1]);
      features.push(
        feat(
          'tower',
          Math.round(1400 * hs),
          col.tower,
          name,
          id,
          rectRing(clng, clat, halfKm * 0.12, halfKm * 0.12)
        )
      );
    }

    features.push(
      feat(
        'gate',
        Math.round(1600 * hs),
        col.gate,
        name,
        id,
        rectRing(lng, lat - degLat(halfKm * 0.92), halfKm * 0.22, halfKm * 0.1)
      )
    );
    features.push(
      feat(
        'hall',
        Math.round(1100 * hs),
        col.hall,
        name,
        id,
        rectRing(lng, lat + degLat(halfKm * 0.08), halfKm * 0.28, halfKm * 0.18)
      )
    );
    features.push(
      feat(
        'plinth',
        Math.round(200 * hs),
        col.plinth,
        name,
        id,
        rectRing(lng, lat, halfKm * 1.08, halfKm * 1.08)
      )
    );
    return features;
  }

  /** 关卡：长墙 + 门墩 + 两侧墩台 */
  function buildPassFeatures(site, p) {
    var features = [];
    var lng = site.lng;
    var lat = site.lat;
    var halfKm = p.halfKm;
    var hs = p.heightScale;
    var col = p.colors;
    var bearing = p.bearing;
    var name = site.name;
    var id = site.id;
    var wallLen = halfKm * 2.2;
    var wallDepth = halfKm * 0.22;

    features.push(
      feat(
        'plinth',
        Math.round(120 * hs),
        col.plinth,
        name,
        id,
        rotatedRectRing(lng, lat, wallLen * 0.55, wallDepth * 1.4, bearing)
      )
    );
    features.push(
      feat(
        'wall',
        Math.round(900 * hs),
        col.wall,
        name,
        id,
        rotatedRectRing(lng, lat, wallLen * 0.5, wallDepth * 0.5, bearing)
      )
    );
    features.push(
      feat(
        'gate',
        Math.round(1500 * hs),
        col.gate,
        name,
        id,
        rotatedRectRing(lng, lat, halfKm * 0.28, wallDepth * 0.95, bearing)
      )
    );

    var rad = (bearing * Math.PI) / 180;
    var offset = halfKm * 0.85;
    var sideOffsets = [
      [offset * Math.cos(rad), offset * Math.sin(rad)],
      [-offset * Math.cos(rad), -offset * Math.sin(rad)],
    ];
    for (var i = 0; i < sideOffsets.length; i++) {
      var sx = sideOffsets[i][0];
      var sy = sideOffsets[i][1];
      features.push(
        feat(
          'tower',
          Math.round(1300 * hs),
          col.tower,
          name,
          id,
          rotatedRectRing(
            lng + degLng(sx, lat),
            lat + degLat(sy),
            halfKm * 0.18,
            halfKm * 0.18,
            bearing
          )
        )
      );
    }
    return features;
  }

  /** 驿站：小台基 + 厅 + 望楼 */
  function buildStationFeatures(site, p) {
    var features = [];
    var lng = site.lng;
    var lat = site.lat;
    var halfKm = p.halfKm;
    var hs = p.heightScale;
    var col = p.colors;
    var name = site.name;
    var id = site.id;

    features.push(
      feat(
        'plinth',
        Math.round(100 * hs),
        col.plinth,
        name,
        id,
        rectRing(lng, lat, halfKm * 1.1, halfKm * 0.85)
      )
    );
    features.push(
      feat(
        'wall',
        Math.round(450 * hs),
        col.wall,
        name,
        id,
        rectRing(lng, lat, halfKm * 0.95, halfKm * 0.7)
      )
    );
    features.push(
      feat(
        'hall',
        Math.round(700 * hs),
        col.hall,
        name,
        id,
        rectRing(lng, lat + degLat(halfKm * 0.05), halfKm * 0.45, halfKm * 0.28)
      )
    );
    features.push(
      feat(
        'tower',
        Math.round(950 * hs),
        col.tower,
        name,
        id,
        rectRing(lng + degLng(halfKm * 0.55, lat), lat - degLat(halfKm * 0.35), halfKm * 0.2, halfKm * 0.2)
      )
    );
    return features;
  }

  /** 毡帐营地：中心大帐 + 环帐 + 低台，非汉式方城 */
  function buildOrdosFeatures(site, p) {
    var features = [];
    var lng = site.lng;
    var lat = site.lat;
    var halfKm = p.halfKm;
    var hs = p.heightScale;
    var col = p.colors;
    var name = site.name;
    var id = site.id;

    features.push(
      feat(
        'plinth',
        Math.round(80 * hs),
        col.plinth,
        name,
        id,
        regularPolygonRing(lng, lat, halfKm * 1.05, 12, 0)
      )
    );
    // 中心大帐
    features.push(
      feat(
        'hall',
        Math.round(1100 * hs),
        col.hall || col.tent,
        name,
        id,
        regularPolygonRing(lng, lat, halfKm * 0.42, 10, 12)
      )
    );
    // 中帐略抬高尖顶感（第二层）
    features.push(
      feat(
        'tower',
        Math.round(1450 * hs),
        col.tentDark || col.gate,
        name,
        id,
        regularPolygonRing(lng, lat, halfKm * 0.22, 8, 20)
      )
    );
    // 环绕副帐
    var ringR = halfKm * 0.72;
    var n = 8;
    for (var i = 0; i < n; i++) {
      var a = (i / n) * Math.PI * 2;
      var clng = lng + degLng(ringR * Math.cos(a), lat);
      var clat = lat + degLat(ringR * Math.sin(a));
      features.push(
        feat(
          'wall',
          Math.round(650 * hs),
          col.tent || col.wall,
          name,
          id,
          regularPolygonRing(clng, clat, halfKm * 0.16, 8, i * 15)
        )
      );
    }
    // 外围低篱示意
    features.push(
      feat(
        'gate',
        Math.round(280 * hs),
        col.gate,
        name,
        id,
        regularPolygonRing(lng, lat, halfKm * 0.95, 16, 0)
      )
    );
    return features;
  }

  function filteredCities(cities, keepFn) {
    if (!Array.isArray(cities)) return [];
    if (typeof keepFn !== 'function') return cities.slice();
    var out = [];
    for (var i = 0; i < cities.length; i++) {
      var c = cities[i];
      if (c && keepFn(c.lng, c.lat)) out.push(c);
    }
    return out;
  }

  /**
   * 统一构建：按 site.modelType / tier 分发
   * 兼容旧调用 buildExtrusionFeatures(cities, halfKm)
   */
  function buildExtrusionFeatures(cities, halfKmOrOptions) {
    var globalHalfKm = 18;
    if (typeof halfKmOrOptions === 'number') globalHalfKm = halfKmOrOptions;
    else if (halfKmOrOptions && halfKmOrOptions.halfKm != null) globalHalfKm = halfKmOrOptions.halfKm;

    var list = Array.isArray(cities) ? cities : [];
    var features = [];
    for (var i = 0; i < list.length; i++) {
      var site = list[i];
      if (!site || site.lng == null || site.lat == null) continue;
      var p = resolveSiteParams(site, globalHalfKm);
      var part = [];
      if (p.modelType === 'pass') part = buildPassFeatures(site, p);
      else if (p.modelType === 'station') part = buildStationFeatures(site, p);
      else if (p.modelType === 'ordos') part = buildOrdosFeatures(site, p);
      else part = buildCommanderyFeatures(site, p);
      features = features.concat(part);
    }
    return { type: 'FeatureCollection', features: features };
  }

  function labelStyleForSite(site) {
    var p = resolveSiteParams(site, 18);
    var size = p.labelSize || 12;
    var isOrdos = p.modelType === 'ordos';
    var isPass = p.modelType === 'pass';
    var isStation = p.modelType === 'station';
    var bg = isOrdos
      ? 'rgba(40,28,18,0.78)'
      : isStation
        ? 'rgba(26,20,14,0.65)'
        : 'rgba(26,18,10,0.72)';
    var border = isOrdos
      ? 'rgba(160,120,60,0.5)'
      : isPass
        ? 'rgba(140,110,70,0.5)'
        : 'rgba(180,140,80,0.45)';
    return (
      'font:600 ' +
      size +
      'px/1.2 "Segoe UI","Microsoft YaHei",sans-serif;' +
      'color:#f0e0c0;padding:3px 8px;border-radius:4px;' +
      'background:' +
      bg +
      ';border:1px solid ' +
      border +
      ';' +
      'white-space:nowrap;pointer-events:none;letter-spacing:0.04em;' +
      'text-shadow:0 1px 2px rgba(0,0,0,0.6);transform:translateY(-10px);'
    );
  }

  /**
   * 在 map 上挂 extrusion 城池 + 标签
   * 返回 { type, setVisible, setKeepPoint, getVisible, getCities, remove, repositionToTerrain }
   */
  function addExtrusionCities(map, maplibregl, options) {
    options = options || {};
    var cities = Array.isArray(options.cities) ? options.cities : [];
    var halfKm = options.halfKm != null ? options.halfKm : 18;
    var sourceId = options.sourceId || 'han-city-extrude-src';
    var layerId = options.layerId || 'han-city-extrude';
    var visible = options.visible !== false;
    var keepFn = null;
    var fc = buildExtrusionFeatures(cities, halfKm);
    var markers = [];

    if (map.getSource(sourceId)) {
      map.getSource(sourceId).setData(fc);
    } else {
      map.addSource(sourceId, { type: 'geojson', data: fc });
    }

    function ensureLayer(id, filter, opacity) {
      if (map.getLayer(id)) return;
      map.addLayer({
        id: id,
        type: 'fill-extrusion',
        source: sourceId,
        filter: filter,
        paint: {
          'fill-extrusion-color': ['get', 'color'],
          'fill-extrusion-height': ['get', 'height'],
          'fill-extrusion-base': ['get', 'base'],
          'fill-extrusion-opacity': opacity,
        },
        layout: { visibility: visible ? 'visible' : 'none' },
      });
    }

    ensureLayer(layerId + '-plinth', ['==', ['get', 'kind'], 'plinth'], 0.88);
    ensureLayer(layerId + '-wall', ['==', ['get', 'kind'], 'wall'], 0.92);
    ensureLayer(
      layerId + '-tower',
      ['in', ['get', 'kind'], ['literal', ['tower', 'gate', 'hall']]],
      0.95
    );

    function clearMarkers() {
      for (var i = 0; i < markers.length; i++) {
        try {
          markers[i].remove();
        } catch (e) {
          /* ignore */
        }
      }
      markers = [];
    }

    function syncMarkers(show) {
      clearMarkers();
      if (!show) return;
      var doc = (root && root.document) || document;
      var list = filteredCities(cities, keepFn);
      for (var j = 0; j < list.length; j++) {
        var c = list[j];
        if (c.label === false) continue;
        var el = doc.createElement('div');
        el.className = 'han-city-label tier-' + (c.tier || 'medium');
        el.textContent = c.name || c.id;
        el.style.cssText = labelStyleForSite(c);
        markers.push(
          new maplibregl.Marker({ element: el, anchor: 'bottom' })
            .setLngLat([c.lng, c.lat])
            .addTo(map)
        );
      }
    }

    syncMarkers(visible);

    var layerIds = [layerId + '-plinth', layerId + '-wall', layerId + '-tower'];

    return {
      type: 'extrusion',
      setVisible: function (v) {
        visible = !!v;
        var vis = visible ? 'visible' : 'none';
        for (var i = 0; i < layerIds.length; i++) {
          if (map.getLayer(layerIds[i])) {
            map.setLayoutProperty(layerIds[i], 'visibility', vis);
          }
        }
        syncMarkers(visible);
      },
      setKeepPoint: function (fn) {
        keepFn = typeof fn === 'function' ? fn : null;
        if (map.getSource(sourceId)) {
          map.getSource(sourceId).setData(buildExtrusionFeatures(filteredCities(cities, keepFn), halfKm));
        }
        if (visible) syncMarkers(true);
      },
      getVisible: function () {
        return visible;
      },
      getCities: function () {
        return cities.slice();
      },
      remove: function () {
        clearMarkers();
        for (var i = 0; i < layerIds.length; i++) {
          if (map.getLayer(layerIds[i])) map.removeLayer(layerIds[i]);
        }
        if (map.getSource(sourceId)) map.removeSource(sourceId);
      },
      repositionToTerrain: function () {
        /* extrusion 自动贴地形 */
      },
    };
  }

  return {
    addExtrusionCities: addExtrusionCities,
    buildExtrusionFeatures: buildExtrusionFeatures,
    buildCommanderyFeatures: buildCommanderyFeatures,
    buildPassFeatures: buildPassFeatures,
    buildStationFeatures: buildStationFeatures,
    buildOrdosFeatures: buildOrdosFeatures,
    filteredCities: filteredCities,
    resolveSiteParams: resolveSiteParams,
    degLat: degLat,
    degLng: degLng,
    TIER_DEFAULTS: TIER_DEFAULTS,
    PALETTES: PALETTES,
  };
});
