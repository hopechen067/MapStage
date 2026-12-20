/**
 * Studio MapLibre lifecycle, tile config, style assembly, camera, projection,
 * city markers, and quantized terrain-rise controller.
 *
 * Pure helpers (Node-testable): VECTOR_WATER_FILLS, VECTOR_WATER_LINES,
 * vectorWidthMult, resolveTileConfig, buildMapStyle.
 * Browser controller: create(ctx) manages the MapLibre instance and map layer
 * mutations while preserving window.__tunerMap and window.__tunerTileConfig.
 *
 * Browser: window.AntiqueTunerMap
 * Node:    module.exports
 */
(function (root, factory) {
  var cjs = typeof module === 'object' && module.exports;
  var util = cjs ? require('./tuner-util.js') : root.AntiqueTunerUtil;
  var paramMod = cjs ? require('./tuner-params.js') : root.AntiqueTunerParams;
  var api = factory(root, util, paramMod);
  if (cjs) module.exports = api;
  if (root) root.AntiqueTunerMap = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root, util, paramMod) {
  'use strict';

  var DEFAULT_TERRAIN_TILES = [
    'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png',
    'https://elevation-tiles-prod.s3.amazonaws.com/terrarium/{z}/{x}/{y}.png',
  ];

  // 矢量水系颜色 / 线宽跟水系面板走：lakeFill → 湖 / 河面 / 池塘（海洋沿用皮肤色）；
  // riverLevel1/2/3 → waterway river / canal / stream+drain；
  // 线宽 = VP 基准线宽 × (面板值 / 默认值)，随 zoom 插值
  var VECTOR_WATER_FILLS = ['vl-water', 'vl-water-river', 'vl-water-pond'];
  var VECTOR_WATER_LINES = [
    ['vl-waterway', 'riverLevel1', 'riverL1Width'],
    ['vl-waterway-canal', 'riverLevel2', 'riverL2Width'],
    ['vl-waterway-stream', 'riverLevel3', 'riverL3Width'],
    ['vl-waterway-drain', 'riverLevel3', 'riverL3Width'],
  ];

  function vectorWidthMult(w, defW, key) {
    return defW[key] > 0 && w[key] > 0 ? w[key] / defW[key] : 1;
  }

  function resolveTileConfig(cfg, lookApi) {
    var src = cfg || root.MAP_TILE_CONFIG || {};
    var look = lookApi || root.MapStageLook || root.AntiqueTunerVector;
    var satIn = src.satellite || {};
    var terIn = src.terrain || {};
    var satTiles = Array.isArray(satIn.tiles)
      ? satIn.tiles.filter(function (u) { return typeof u === 'string' && u.length > 0; })
      : [];
    var terTiles = Array.isArray(terIn.tiles)
      ? terIn.tiles.filter(function (u) { return typeof u === 'string' && u.length > 0; })
      : DEFAULT_TERRAIN_TILES.slice();
    var satEnabled = satIn.enabled !== false && satTiles.length > 0;
    var terEnabled = terIn.enabled !== false && terTiles.length > 0;
    return {
      satellite: {
        enabled: satEnabled,
        tiles: satTiles,
        tileSize: satIn.tileSize || 256,
        maxzoom: satIn.maxzoom != null ? satIn.maxzoom : 18,
        attribution: satIn.attribution || '',
        sourceId: satIn.sourceId || 'basemapRaster',
        layerId: satIn.layerId || 'satellite',
      },
      terrain: {
        enabled: terEnabled,
        tiles: terTiles,
        tileSize: terIn.tileSize || 256,
        maxzoom: terIn.maxzoom != null ? terIn.maxzoom : 15,
        visualMaxzoom: terIn.visualMaxzoom,
        dualSource: terIn.dualSource,
        encoding: terIn.encoding || 'terrarium',
        attribution: terIn.attribution || '© AWS Terrain Tiles (Terrarium)',
        sourceId: terIn.sourceId || 'terrain',
      },
      nightLights: look && typeof look.resolveNightConfig === 'function'
        ? look.resolveNightConfig(src.nightLights)
        : null,
      uiAttribution:
        src.uiAttribution ||
        (satEnabled
          ? '底图：已配置栅格 · 地形 DEM：Terrarium'
          : '底图：未配置卫星 · 地形 DEM：Terrarium'),
    };
  }

  function buildMapStyle(tileCfg, params, opts) {
    opts = opts || {};
    var VP = opts.VP || root.MapStageVectorPaint || root.AntiqueVectorPaint;
    var look = opts.look || root.MapStageLook || root.AntiqueTunerVector;
    var sources = {};
    var layers = [
      {
        id: 'background',
        type: 'background',
        paint: {
          'background-color': params.maplibre.backgroundColor,
        },
      },
    ];
    var vectorOverlayIds = { water: [], roads: [] };

    if (tileCfg.terrain.enabled) {
      var demSpec = {
        type: 'raster-dem',
        tiles: tileCfg.terrain.tiles,
        tileSize: tileCfg.terrain.tileSize,
        maxzoom: tileCfg.terrain.maxzoom,
        encoding: tileCfg.terrain.encoding || 'terrarium',
        attribution: tileCfg.terrain.attribution,
      };
      var demId = tileCfg.terrain.sourceId;
      // MapLibre 5.x warns when hillshade + 3D terrain share one raster-dem
      // source (quality / flashing). Isolate drapes hillshade onto clipped
      // terrain RTT; a dedicated source keeps hillshade FBOs stable.
      // Set terrain.dualSource = false to share one DEM cache (fewer requests).
      sources[demId] = demSpec;
      var useDualHill = tileCfg.terrain.dualSource !== false;
      if (useDualHill) {
        sources[demId + '-hillshade'] = Object.assign({}, demSpec);
      }
    }

    if (tileCfg.satellite.enabled) {
      sources[tileCfg.satellite.sourceId] = {
        type: 'raster',
        tiles: tileCfg.satellite.tiles,
        tileSize: tileCfg.satellite.tileSize,
        maxzoom: tileCfg.satellite.maxzoom,
        attribution: tileCfg.satellite.attribution,
      };
      layers.push({
        id: tileCfg.satellite.layerId || 'satellite',
        type: 'raster',
        source: tileCfg.satellite.sourceId,
        paint: {
          'raster-opacity': params.maplibre.satellite.opacity,
          'raster-saturation': params.maplibre.satellite.saturation,
          'raster-contrast': params.maplibre.satellite.contrast,
          'raster-brightness-min': params.maplibre.satellite.brightnessMin,
          'raster-brightness-max': params.maplibre.satellite.brightnessMax,
          'raster-hue-rotate': params.maplibre.satellite.hueRotate,
          'raster-fade-duration': 0,
        },
      });
    }

    // 矢量配色（海拔设色 / 图层颜色）：卫星之上、山影之下；默认全隐藏，不请求瓦片。
    if (look && VP && typeof VP.buildStyle === 'function') {
      var base = look.baseParts(VP, tileCfg, params);
      Object.keys(base.sources).forEach(function (id) { sources[id] = base.sources[id]; });
      base.layers.forEach(function (layer) { layers.push(layer); });
    }

    // Hillshade above satellite so relief stays visible at 0.7 raster opacity.
    if (tileCfg.terrain.enabled) {
      var shadeId =
        tileCfg.terrain.dualSource === false
          ? tileCfg.terrain.sourceId
          : tileCfg.terrain.sourceId + '-hillshade';
      layers.push({
        id: 'hillshade',
        type: 'hillshade',
        source: shadeId,
        layout: { visibility: 'visible' },
        paint: {
          'hillshade-exaggeration': Math.min(1, Math.max(0, +params.maplibre.hillshade.exaggeration || 0)),
          'hillshade-illumination-direction': params.maplibre.hillshade.illuminationDirection,
          'hillshade-shadow-color': params.maplibre.hillshade.shadowColor,
          'hillshade-highlight-color': params.maplibre.hillshade.highlightColor,
          'hillshade-accent-color': params.maplibre.hillshade.accentColor,
          'hillshade-illumination-anchor': 'viewport',
        },
      });
    }

    // OpenFreeMap 矢量水系 / 道路：压在卫星与山影之上；region-mask / region-outline、
    // 城池等覆盖层都在 map ready 之后 addLayer，天然排在它们上面。
    if (VP && typeof VP.overlayParts === 'function') {
      var overlay = VP.overlayParts({
        groups: ['water', 'roads'],
        paint: look && typeof look.effectivePaint === 'function'
          ? look.effectivePaint(VP, params.vector, params.ui && params.ui.skinId)
          : null,
        visible: { water: !!params.ui.showWater, roads: params.ui.showRoads !== false },
      });
      sources[overlay.sourceId] = overlay.source;
      overlay.layers.forEach(function (layer) { layers.push(layer); });
      vectorOverlayIds = overlay.ids;
      // 夜景灯光：与水路同一矢量源，压在最上面
      if (look && typeof look.lightsParts === 'function') {
        look.lightsParts(VP, params).layers.forEach(function (layer) { layers.push(layer); });
      }
    }

    var style = { version: 8, sources: sources, layers: layers };
    // 等高线标注要字形
    if (VP && VP.GLYPHS_URL) style.glyphs = VP.GLYPHS_URL;
    return { style: style, vectorOverlayIds: vectorOverlayIds };
  }

  function create(ctx) {
    var doc = (ctx && ctx.doc) || root.document;
    var u = (ctx && ctx.util) || util;
    var pm = (ctx && ctx.paramMod) || paramMod;
    var round = u.round;
    var formatNum = u.formatNum;
    var DEFAULT_PARAMS = pm.DEFAULT_PARAMS;
    var VIEW_CHINA = pm.VIEW_CHINA;
    var VIEW_RELIEF = pm.VIEW_RELIEF;
    var MAP_MIN_ZOOM = pm.MAP_MIN_ZOOM;
    var GLOBE_MIN_ZOOM = pm.GLOBE_MIN_ZOOM;
    var GLOBE_CAM = pm.GLOBE_CAM;
    var globeSky = pm.globeSky;

    var map = null;
    var mapReady = false;
    var tileCfg = null;
    var vectorOverlayIds = { water: [], roads: [] };
    var vectorOverlayWidthSig = '';
    var hanCityLayer = null;
    var terrainRising = false;
    var applyMapStylesRaf = 0;
    var lastMapCam = null;

    function params() { return ctx.params(); }
    function isolate() { return ctx.isolate(); }
    function vector() { return ctx.vector(); }
    function fx() { return root.MapStageFx || root.AntiqueMapFx; }
    function maplibregl() { return (ctx && ctx.maplibregl) || root.maplibregl; }

    function safeSetPaint(layerId, prop, value) {
      if (!mapReady || !map || !map.getLayer(layerId)) return;
      try {
        map.setPaintProperty(layerId, prop, value);
      } catch (e) {
        root.console.warn('setPaint', layerId, prop, e);
      }
    }

    function updateFxStatus() {
      var el = doc && doc.getElementById('st-fx');
      if (!el || !map) return;
      var t = typeof map.getTerrain === 'function' ? map.getTerrain() : null;
      var ex = t && t.exaggeration != null ? t.exaggeration : 'off';
      el.textContent = '夸张 ' + ex + ' · 调用 setTerrain ×' + (map.__antiqueSetTerrainCount || 0);
    }

    function applyTerrain() {
      if (!mapReady || !map || terrainRising) return;
      var tcfg = tileCfg || root.__tunerTileConfig;
      var F = fx();
      try {
        if (tcfg && tcfg.terrain && tcfg.terrain.enabled) {
          if (F) {
            F.setTerrainEx(map, tcfg.terrain.sourceId || 'terrain', params().maplibre.terrainExaggeration, {
              budget: false,
            });
          } else {
            map.setTerrain({
              source: tcfg.terrain.sourceId || 'terrain',
              exaggeration: params().maplibre.terrainExaggeration,
            });
          }
          updateFxStatus();
        }
      } catch (e) {
        root.console.warn('setTerrain failed', e);
      }
    }

    function onMotionLodChange(moving) {
      if (moving) return;
      if (!terrainRising) applyTerrain();
    }

    function applyVectorWaterPaint(w) {
      if (!mapReady || !map) return;
      var VP = root.MapStageVectorPaint || root.AntiqueVectorPaint;
      VECTOR_WATER_FILLS.forEach(function (id) {
        safeSetPaint(id, 'fill-color', w.lakeFill);
      });
      var defW = DEFAULT_PARAMS.maplibre.water;
      var sig = '';
      VECTOR_WATER_LINES.forEach(function (row) {
        safeSetPaint(row[0], 'line-color', w[row[1]]);
        sig += row[0] + ':' + round(vectorWidthMult(w, defW, row[2]), 3) + ';';
      });
      if (!VP || typeof VP.overlayLineWidthFor !== 'function' || sig === vectorOverlayWidthSig) return;
      vectorOverlayWidthSig = sig;
      VECTOR_WATER_LINES.forEach(function (row) {
        var expr = VP.overlayLineWidthFor(row[0], vectorWidthMult(w, defW, row[2]));
        if (expr) safeSetPaint(row[0], 'line-width', expr);
      });
    }

    function setVectorOverlayVisibility(group, on) {
      if (!mapReady || !map) return;
      var vis = on ? 'visible' : 'none';
      (vectorOverlayIds[group] || []).forEach(function (id) {
        if (!map.getLayer(id)) return;
        if (map.getLayoutProperty(id, 'visibility') !== vis) map.setLayoutProperty(id, 'visibility', vis);
      });
    }

    function updateRoadsVisibility() {
      if (!mapReady) return;
      var p = params();
      setVectorOverlayVisibility('roads', p.ui.showRoads !== false);
      var btn = doc && doc.getElementById('btn-roads');
      if (btn) btn.classList.toggle('active', p.ui.showRoads !== false);
    }

    function updateCitiesVisibility() {
      var p = params();
      var iso = isolate();
      var show = p.ui.showCities !== false && p.ui.viewMode !== 'globe';
      if (hanCityLayer && typeof hanCityLayer.setKeepPoint === 'function') {
        hanCityLayer.setKeepPoint(p.ui.showRegionIsolate && iso ? iso.keepsPoint : null);
      }
      if (hanCityLayer && typeof hanCityLayer.setVisible === 'function') {
        hanCityLayer.setVisible(show);
      } else if (mapReady && map && map.getLayer('han-city-3d')) {
        try {
          map.setLayoutProperty('han-city-3d', 'visibility', show ? 'visible' : 'none');
        } catch (e) { /* ignore */ }
      }
      var btn = doc && doc.getElementById('btn-cities');
      if (btn) btn.classList.toggle('active', show);
    }

    function updateWaterVisibility() {
      if (!mapReady) return;
      var p = params();
      setVectorOverlayVisibility('water', !!p.ui.showWater);
      updateRoadsVisibility();
      var btn = doc && doc.getElementById('btn-water');
      if (btn) btn.classList.toggle('active', !!p.ui.showWater);
      updateCitiesVisibility();
    }

    function updatePaintSummary() {
      var el = doc && doc.getElementById('paint-summary');
      if (!el) return;
      var m = params().maplibre;
      var s = m.satellite;
      var h = m.hillshade;
      el.textContent =
        'bg ' + m.backgroundColor +
        ' · terrain ' + m.terrainExaggeration +
        '\nsat op ' + s.opacity +
        ' sat ' + s.saturation +
        ' con ' + s.contrast +
        ' hue ' + s.hueRotate +
        '\nbmin ' + s.brightnessMin +
        ' bmax ' + s.brightnessMax +
        '\nhill ex ' + h.exaggeration +
        ' dir ' + h.illuminationDirection +
        '\nshadow ' + h.shadowColor +
        ' hi ' + h.highlightColor +
        ' acc ' + h.accentColor +
        '\nlake ' + m.water.lakeFill +
        '\nriverL3 ' + m.water.riverLevel3 +
        ' w' + m.water.riverL3Width +
        '\nriverL1 ' + m.water.riverLevel1 +
        ' w' + m.water.riverL1Width;
    }

    function applyStylesNow() {
      if (!mapReady || !map) return;
      var p = params();
      var m = p.maplibre;
      var s = m.satellite;
      var h = m.hillshade;
      var w = m.water;
      var iso = isolate();

      safeSetPaint(
        'background',
        'background-color',
        iso && iso.usesIsland() ? iso.islandVoidColor() : m.backgroundColor
      );

      if (map.getLayer('region-mask-fill')) {
        map.setPaintProperty('region-mask-fill', 'fill-color', m.backgroundColor);
        map.setPaintProperty('region-mask-fill', 'fill-outline-color', m.backgroundColor);
      }
      if (map.getLayer('region-edge-seal')) {
        map.setPaintProperty('region-edge-seal', 'line-color', m.backgroundColor);
      }

      // 卫星
      safeSetPaint('satellite', 'raster-opacity', s.opacity);
      safeSetPaint('satellite', 'raster-saturation', s.saturation);
      safeSetPaint('satellite', 'raster-contrast', s.contrast);
      safeSetPaint('satellite', 'raster-brightness-min', s.brightnessMin);
      safeSetPaint('satellite', 'raster-brightness-max', s.brightnessMax);
      safeSetPaint('satellite', 'raster-hue-rotate', s.hueRotate);

      // 山影 — keep visible; isolate clip discards off-island mesh, not this layer
      if (map.getLayer && map.getLayer('hillshade')) {
        try {
          map.setLayoutProperty('hillshade', 'visibility', 'visible');
        } catch (eHillVis) { /* ignore */ }
      }
      safeSetPaint('hillshade', 'hillshade-exaggeration', Math.min(1, Math.max(0, +h.exaggeration || 0)));
      safeSetPaint('hillshade', 'hillshade-illumination-direction', h.illuminationDirection);
      safeSetPaint('hillshade', 'hillshade-shadow-color', h.shadowColor);
      safeSetPaint('hillshade', 'hillshade-highlight-color', h.highlightColor);
      safeSetPaint('hillshade', 'hillshade-accent-color', h.accentColor);

      // 水系
      applyVectorWaterPaint(w);

      updateWaterVisibility();
      updatePaintSummary();
    }

    function applyStyles() {
      if (!mapReady) return;
      if (applyMapStylesRaf) return;
      applyMapStylesRaf = root.requestAnimationFrame(function () {
        applyMapStylesRaf = 0;
        applyStylesNow();
      });
    }

    function applyCamera(animate) {
      if (!mapReady || !map) return;
      var c = params().camera;
      var cam = {
        center: c.center.slice(),
        zoom: c.zoom,
        pitch: c.pitch,
        bearing: c.bearing,
      };
      var F = fx();
      if (F) {
        F.applyCamera(map, cam, {
          animate: !!animate,
          duration: 900,
          lod: { onChange: onMotionLodChange },
        });
        return;
      }
      if (animate) {
        if (typeof map.stop === 'function') map.stop();
        map.easeTo(Object.assign({ duration: 900 }, cam));
      } else {
        map.jumpTo(cam);
      }
    }

    function applyViewMode(opts) {
      opts = opts || {};
      var p = params();
      var mode = p.ui.viewMode === 'globe' ? 'globe' : 'map';
      p.ui.viewMode = mode;
      if (typeof ctx.syncViewModeUi === 'function') ctx.syncViewModeUi();
      if (!mapReady || !map || typeof map.setProjection !== 'function') return;
      var cur = 'mercator';
      try {
        var proj = map.getProjection && map.getProjection();
        cur = (proj && proj.type) || 'mercator';
      } catch (e) { /* older builds */ }
      var want = mode === 'globe' ? 'globe' : 'mercator';
      if (cur !== want) {
        if (want === 'globe' && cur !== 'globe') {
          lastMapCam = {
            center: [map.getCenter().lng, map.getCenter().lat],
            zoom: map.getZoom(),
            pitch: map.getPitch(),
            bearing: map.getBearing(),
          };
        }
        try {
          map.setProjection({ type: want });
        } catch (eProj) {
          root.console.warn('setProjection', eProj);
        }
      }
      var iso = isolate();
      var F = fx();
      if (typeof map.setSky === 'function') {
        try {
          if (iso && iso.usesIsland()) map.setSky(root.AntiqueTerrainIsland.islandSky());
          else if (mode === 'globe') map.setSky(globeSky());
          else if (F && typeof F.antiqueSky === 'function') map.setSky(F.antiqueSky());
        } catch (e2) { /* ignore */ }
      }
      if (mode === 'globe') {
        try { map.setMinZoom(GLOBE_MIN_ZOOM); } catch (e3) { /* ignore */ }
        if (opts.frame !== false) {
          var z = map.getZoom();
          if (z < 1.2 || z > 5.5 || opts.forceFrame) {
            var c = map.getCenter();
            var cam = {
              center: [c.lng, c.lat],
              zoom: Math.min(2.4, Math.max(1.6, z > 6 ? 2.0 : z)),
              pitch: Math.min(map.getPitch(), 28),
              bearing: map.getBearing(),
            };
            if (opts.forceFrame) {
              cam.center = GLOBE_CAM.center.slice();
              cam.zoom = GLOBE_CAM.zoom;
              cam.pitch = GLOBE_CAM.pitch;
              cam.bearing = GLOBE_CAM.bearing;
            }
            if (F) F.jumpTo(map, cam);
            else map.jumpTo(cam);
            p.camera.center = cam.center;
            p.camera.zoom = cam.zoom;
            p.camera.pitch = cam.pitch;
            p.camera.bearing = cam.bearing;
          }
        }
      } else {
        try { map.setMinZoom(MAP_MIN_ZOOM); } catch (e4) { /* ignore */ }
        var zNow = map.getZoom();
        var leavingGlobe = cur === 'globe';
        if (opts.forceFrame || leavingGlobe || zNow < MAP_MIN_ZOOM) {
          var back = lastMapCam && lastMapCam.zoom >= MAP_MIN_ZOOM ? lastMapCam : {
            center: VIEW_CHINA.center.slice(),
            zoom: VIEW_CHINA.zoom,
            pitch: VIEW_CHINA.pitch,
            bearing: VIEW_CHINA.bearing,
          };
          if (back.zoom < MAP_MIN_ZOOM) back.zoom = VIEW_CHINA.zoom;
          if (F) F.jumpTo(map, back);
          else map.jumpTo(back);
          p.camera = {
            center: back.center.slice(),
            zoom: back.zoom,
            pitch: back.pitch,
            bearing: back.bearing,
          };
        }
      }
      ctx.applyCssOverlays();
      updateCitiesVisibility();
      if (p.ui.showRegionIsolate && iso) {
        try { iso.update(); } catch (eIso) { /* ignore */ }
      }
      var vctl = vector();
      if (vctl && mapReady) vctl.applyToMap();
      ctx.persist();
    }

    /**
     * 多级城池点位（大/中/小城 + 关卡 + 驿站 + 牙帐）
     * 加载 params.cities.dataFile（默认 assets/sample-sites.json）
     */
    async function addHanCityLayer() {
      if (!map) return;
      if (typeof root.HanCity3D === 'undefined') {
        root.console.warn('[han-city-3d] HanCity3D 未加载，跳过城池层');
        return;
      }
      if (map.getLayer('han-city-extrude-plinth') || map.getLayer('han-city-3d')) return;

      function normalizeSite(c) {
        return {
          id: c.id,
          name: c.name,
          lng: c.lng,
          lat: c.lat,
          tier: c.tier || 'medium',
          modelType: c.modelType,
          scale: c.scale,
          halfKm: c.halfKm,
          heightScale: c.heightScale,
          palette: c.palette,
          bearing: c.bearing,
          group: c.group,
          role: c.role,
          label: c.label,
          note: c.note,
        };
      }

      var p = params();
      var cities = null;
      var sitesUrl = (p.cities && p.cities.dataFile) || 'assets/sample-sites.json';
      try {
        var resN = await root.fetch(sitesUrl);
        if (resN.ok) {
          var dataN = await resN.json();
          var list = Array.isArray(dataN)
            ? dataN
            : dataN && Array.isArray(dataN.sites)
              ? dataN.sites
              : dataN && Array.isArray(dataN.cities)
                ? dataN.cities
                : null;
          if (list && list.length) {
            cities = list.map(normalizeSite);
            root.console.info('[han-city-3d] 加载 ' + sitesUrl + ' · ' + cities.length + ' 点');
          }
        }
      } catch (e) {
        root.console.info('[han-city-3d] ' + sitesUrl + ' 不可用，跳过城池点位');
      }

      try {
        var halfKmGlobal = p.cities && p.cities.halfKm != null ? p.cities.halfKm : 18;
        var cityList = cities || [];
        if (typeof root.HanCity3D.addExtrusionCities === 'function') {
          hanCityLayer = root.HanCity3D.addExtrusionCities(map, maplibregl(), {
            cities: cityList,
            halfKm: halfKmGlobal,
            visible: p.ui.showCities !== false,
          });
        } else {
          root.console.warn('[han-city-3d] addExtrusionCities 不可用，跳过');
          return;
        }
        updateCitiesVisibility();
        var iso = isolate();
        if (iso) iso.restackAboveOverlays();
        map.once('idle', function () {
          if (hanCityLayer && typeof hanCityLayer.repositionToTerrain === 'function') {
            hanCityLayer.repositionToTerrain();
          }
          if (iso) iso.restackAboveOverlays();
          map.triggerRepaint();
        });
      } catch (err) {
        root.console.warn('[han-city-3d] 添加城池层失败', err);
        hanCityLayer = null;
      }
    }

    function startTerrainRise() {
      var F = fx();
      var tcfg = tileCfg || root.__tunerTileConfig;
      var btn = doc && doc.getElementById('btn-terrain-rise');
      if (!F || !map || !tcfg || !tcfg.terrain || !tcfg.terrain.enabled) {
        ctx.toast('地形不可用');
        return;
      }
      if (terrainRising) {
        ctx.toast('正在隆起');
        return;
      }
      if (typeof ctx.clearRiseTimer === 'function') ctx.clearRiseTimer();

      var p = params();
      var iso = isolate();
      var targetEx = p.maplibre.terrainExaggeration;
      var sourceId = tcfg.terrain.sourceId || 'terrain';

      function setTerrainSliderUi(ex, opts) {
        params().maplibre.terrainExaggeration = ex;
        var wrap = doc && doc.querySelector('[data-key="terrainExaggeration"]');
        if (wrap) {
          var range = wrap.querySelector('input[type="range"]');
          var valEl = wrap.querySelector('.val');
          if (range) range.value = String(ex);
          if (valEl) valEl.textContent = formatNum(ex, range);
        }
        if (!(opts && opts.skipSummary)) updatePaintSummary();
        updateFxStatus();
      }

      function ensureRiseCamera() {
        var cam = null;
        if (params().ui.showRegionIsolate && iso && iso.hasFeature()) {
          cam = F.reliefCameraForFeature(map, iso.currentFeature(), { bearing: 12 });
        }
        if (!cam) {
          cam = {
            center: VIEW_RELIEF.center.slice(),
            zoom: VIEW_RELIEF.zoom,
            pitch: VIEW_RELIEF.pitch,
            bearing: VIEW_RELIEF.bearing,
          };
        }
        var cp = params().camera;
        cp.center = cam.center.slice();
        cp.zoom = cam.zoom;
        cp.pitch = cam.pitch;
        cp.bearing = cam.bearing;
        ctx.refreshCameraControlsOnly();
        return new Promise(function (resolve) {
          var done = false;
          function finish() {
            if (done) return;
            done = true;
            resolve();
          }
          map.once('moveend', finish);
          root.setTimeout(finish, 1000);
          F.applyCamera(map, cam, {
            animate: true,
            duration: 800,
            lod: { onChange: onMotionLodChange },
          });
        });
      }

      terrainRising = true;
      if (btn) btn.disabled = true;
      ctx.toast(
        p.ui.showRegionIsolate && iso && iso.hasFeature()
          ? '拆出区域内隆起地形…'
          : '飞到祁连北坡近景后隆起…'
      );
      ensureRiseCamera().then(function () {
        var curT = typeof map.getTerrain === 'function' ? map.getTerrain() : null;
        var fromEx = 0.2;
        if (params().ui.showRegionIsolate && curT && Number(curT.exaggeration) > 0.2) {
          fromEx = Number(curT.exaggeration);
        }
        var riseStep = 0;
        return F.terrainRise(map, {
          sourceId: sourceId,
          from: fromEx,
          to: targetEx,
          durationMs: fromEx >= targetEx - 0.05 ? 0 : 1400,
          maxSteps: 10,
          waitIdle: false,
          budget: false,
          onStep: function (ex, t) {
            riseStep++;
            setTerrainSliderUi(ex, { skipSummary: riseStep !== 10 && t < 1 });
            // 城池贴地重定位开销大:隆起期间每 3 步跟一次,末帧精确归位
            if (t >= 1 || riseStep % 3 === 0) {
              if (hanCityLayer && typeof hanCityLayer.repositionToTerrain === 'function') {
                try {
                  hanCityLayer.repositionToTerrain();
                } catch (e) {
                  root.console.warn('repositionToTerrain', e);
                }
              }
            }
          },
        });
      }).then(function (r) {
        F.setTerrainEx(map, sourceId, targetEx, { budget: false });
        setTerrainSliderUi(targetEx);
        ctx.persist();
        ctx.toast(
          r && r.aborted
            ? '隆起已中断，已强制套用滑杆夸张'
            : ('隆起 ' + (r && r.from) + '→' + targetEx + ' · setTerrain ×' + (map.__antiqueSetTerrainCount || 0))
        );
      }).catch(function (err) {
        root.console.warn(err);
        try {
          F.setTerrainEx(map, sourceId, targetEx, { budget: false });
          setTerrainSliderUi(targetEx);
        } catch (e2) { /* ignore */ }
        ctx.toast('隆起失败，已强制套用滑杆夸张');
      }).then(function () {
        terrainRising = false;
        if (btn) btn.disabled = false;
        updateFxStatus();
        if (params().ui.showRegionIsolate && iso) iso.applyIsland({ forceWalls: true });
      });
    }

    function cancelTerrainRise() {
      if (map) map.__antiqueRiseGen = (map.__antiqueRiseGen || 0) + 1;
      terrainRising = false;
    }

    function init() {
      tileCfg = resolveTileConfig();
      root.__tunerTileConfig = tileCfg;
      var attrEl = doc && doc.getElementById('attribution-note');
      if (attrEl) {
        attrEl.textContent =
          tileCfg.uiAttribution + ' · 水系/道路：OpenFreeMap © OpenMapTiles © OpenStreetMap' +
          (tileCfg.nightLights && tileCfg.nightLights.attribution ? ' · 夜光：' + tileCfg.nightLights.attribution : '');
      }
      if (!tileCfg.satellite.enabled) {
        root.console.info(
          '[tuner] satellite basemap disabled — set tiles in map-tiles.config.js ' +
            'or map-tiles.config.local.js (see map-tiles.config.example.js). ' +
            'This project does not grant map-tile rights.'
        );
      }
      if (!tileCfg.terrain.enabled) {
        root.console.warn('[tuner] terrain DEM disabled — hillshade/setTerrain unavailable');
      }

      var p = params();
      var cam = p.camera;
      var built = buildMapStyle(tileCfg, p);
      vectorOverlayIds = built.vectorOverlayIds;
      var F = fx();
      var ml = maplibregl();
      if (F) {
        map = F.createMap(ml, {
          container: 'map',
          style: built.style,
          camera: {
            center: cam.center,
            zoom: cam.zoom,
            pitch: cam.pitch,
            bearing: cam.bearing,
          },
          mode: 'tuner',
          maxPitch: 85,
          mapOptions: {
            minZoom: p.ui.viewMode === 'globe' ? GLOBE_MIN_ZOOM : MAP_MIN_ZOOM,
          },
          terrain: tileCfg.terrain.enabled
            ? {
                sourceId: tileCfg.terrain.sourceId,
                exaggeration: p.maplibre.terrainExaggeration,
              }
            : null,
        });
      } else {
        map = new ml.Map({
          container: 'map',
          style: built.style,
          center: cam.center,
          zoom: cam.zoom,
          pitch: cam.pitch,
          bearing: cam.bearing,
          maxPitch: 85,
          minZoom: p.ui.viewMode === 'globe' ? GLOBE_MIN_ZOOM : MAP_MIN_ZOOM,
          attributionControl: true,
        });
      }

      root.__tunerMap = map;

      map.addControl(new ml.NavigationControl({ visualizePitch: true }), 'top-right');
      map.addControl(
        new ml.ScaleControl({ maxWidth: 120, unit: 'metric' }),
        'bottom-left'
      );

      function onMapReady() {
        if (mapReady) return;
        mapReady = true;
        var iso = isolate();
        try {
          applyTerrain();
        } catch (e) {
          root.console.warn('setTerrain 失败（其余图层仍可用）', e);
        }
        try {
          if (iso) iso.addLayers();
        } catch (eIso) {
          root.console.warn('拆出蒙版添加失败', eIso);
        }
        addHanCityLayer().catch(function (eCity) {
          root.console.warn('城池层添加失败', eCity);
        });
        ctx.applyCssOverlays();
        applyStylesNow();
        ctx.syncVector();
        if (F && tileCfg.terrain.enabled && typeof map.setSky === 'function') {
          try {
            if (iso && iso.usesIsland()) map.setSky(root.AntiqueTerrainIsland.islandSky());
            else map.setSky(F.antiqueSky());
          } catch (eSky) {
            root.console.warn('setSky', eSky);
          }
        }
        try { applyViewMode({ frame: false }); } catch (eVm) { root.console.warn('viewMode', eVm); }
        updatePaintSummary();
        updateCitiesVisibility();
        ctx.updatePresetStatus();
        if (typeof ctx.onReady === 'function') ctx.onReady(map);
        if (F) {
          F.waitIdle(map, { timeoutMs: 15000 }).then(function () {
            if (hanCityLayer && typeof hanCityLayer.repositionToTerrain === 'function') {
              hanCityLayer.repositionToTerrain();
            }
            map.triggerRepaint();
            updateFxStatus();
            if (params().ui.showRegionIsolate && iso) iso.applyIsland({ forceWalls: true });
            if (typeof ctx.onIdle === 'function') ctx.onIdle(map);
          });
        }
      }

      // style.load 先于 load：不因 DEM 瓦片失败而一直卡在未就绪
      map.once('style.load', onMapReady);
      map.on('load', onMapReady);

      // 用户交互同步相机到面板
      map.on('movestart', function (e) {
        if (map.__antiqueMotionLod) return;
        var Fcur = fx();
        if (e && e.originalEvent && Fcur) {
          map.__antiqueUserDrag = true;
          Fcur.setMotionLod(map, true, { onChange: onMotionLodChange });
        }
      });

      // The clip window follows the camera while it moves. Applying only on
      // moveend left the lead edge of the land unrasterized mid-drag (a block
      // sliced off with a straight edge). The sig check is cheap; setClip only
      // runs when the view leaves the live window.
      map.on('move', function () {
        if (terrainRising) return;
        var iso = isolate();
        if (iso) iso.onMove();
      });

      map.on('moveend', function () {
        var c = map.getCenter();
        var cp = params();
        cp.camera.center = [round(c.lng, 4), round(c.lat, 4)];
        cp.camera.zoom = round(map.getZoom(), 2);
        cp.camera.pitch = round(map.getPitch(), 1);
        cp.camera.bearing = round(map.getBearing(), 1);
        ctx.refreshCameraControlsOnly();
        if (cp.ui.viewMode === 'globe') ctx.applyCssOverlays();
        var iso = isolate();
        if (iso) iso.onMoveEnd();
        var Fcur = fx();
        if (map.__antiqueUserDrag && Fcur) {
          map.__antiqueUserDrag = false;
          Fcur.setMotionLod(map, false, { onChange: onMotionLodChange });
        } else if (!map.__antiqueMotionLod) {
          applyTerrain();
        }
        ctx.persist();
      });

      map.on('error', function (e) {
        root.console.warn('MapLibre error', e && e.error);
      });
    }

    return {
      getMap: function () { return map; },
      isReady: function () { return mapReady; },
      getTileConfig: function () { return tileCfg; },
      isTerrainRising: function () { return terrainRising; },
      cancelTerrainRise: cancelTerrainRise,
      safeSetPaint: safeSetPaint,
      applyTerrain: applyTerrain,
      updateFxStatus: updateFxStatus,
      applyStyles: applyStyles,
      applyStylesNow: applyStylesNow,
      applyVectorWaterPaint: applyVectorWaterPaint,
      setVectorOverlayVisibility: setVectorOverlayVisibility,
      updateRoadsVisibility: updateRoadsVisibility,
      updateWaterVisibility: updateWaterVisibility,
      updateCitiesVisibility: updateCitiesVisibility,
      applyCamera: applyCamera,
      updatePaintSummary: updatePaintSummary,
      applyViewMode: applyViewMode,
      startTerrainRise: startTerrainRise,
      init: init,
    };
  }

  // 按实际瓦片配置预热连接(高德 webst / S3 Terrarium / EOX 任一组合),
  // 每组主机省 1-2 个 RTT;静态 head 里的 EOX preconnect 覆盖不到本地换源场景
  function preconnectTileHosts(cfg, doc) {
    try {
      var d = doc || root.document;
      if (!d || !d.head) return;
      var src = cfg || root.MAP_TILE_CONFIG;
      var seen = {};
      if (src) {
        [src.satellite, src.terrain].forEach(function (block) {
          if (block && block.enabled && Array.isArray(block.tiles)) {
            block.tiles.forEach(function (u) {
              try { seen[new URL(u).origin] = true; } catch (e) { /* ignore */ }
            });
          }
        });
      }
      Object.keys(seen).slice(0, 6).forEach(function (origin) {
        var link = d.createElement('link');
        link.rel = 'preconnect';
        link.href = origin;
        link.crossOrigin = 'anonymous';
        d.head.appendChild(link);
      });
    } catch (e) { /* ignore */ }
  }

  return {
    VECTOR_WATER_FILLS: VECTOR_WATER_FILLS,
    VECTOR_WATER_LINES: VECTOR_WATER_LINES,
    vectorWidthMult: vectorWidthMult,
    resolveTileConfig: resolveTileConfig,
    buildMapStyle: buildMapStyle,
    preconnectTileHosts: preconnectTileHosts,
    create: create,
  };
});
