/**
 * MapStage Look：底图样式、皮肤配色、夜光底图与对比度判定（纯逻辑，无 Studio 面板 DOM）。
 *
 * 叙事运行时（mapstage-story.js）与 Studio 配色面板（tuner-vector.js）共同依赖此模块，
 * 避免 Story 反向加载 Studio 代码。
 *
 * Browser: window.MapStageLook
 * Node:    module.exports
 */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MapStageLook = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  var SCRIPT_DIR = (function () {
    try {
      if (typeof document !== 'undefined' && document.currentScript && document.currentScript.src) {
        return new URL('../', document.currentScript.src).href;
      }
    } catch (e) { /* ignore */ }
    return '';
  })();

  /** 面板不暴露的色值：境界线不画；建筑图层 Studio 不加载；其余水系色由「水系配色」驱动 */
  var SKIP_COLOR_KEYS = {
    boundary: true,
    boundaryProvince: true,
    building: true,
    water: true,
    waterRiver: true,
    waterPond: true,
    waterway: true,
    waterwayStream: true,
    waterwayCanal: true,
    waterwayDrain: true,
  };

  var RELIEF_ID = 'vl-relief';

  /**
   * 夜景灯光：不用卫星夜光图，全由 OpenFreeMap 矢量合成。
   * 地名点 → 城市光晕（heatmap，城 > 镇 > 村）；居民 / 商业用地 → 暖色灯区；干道 → 发光线。
   * 压在山影与水路之上（灯光不受山影明暗）。
   */
  var LIGHT_IDS = ['vl-lights-urban', 'vl-lights-roads', 'vl-lights-glow'];

  /** 有真实夜光栅格时，矢量光晕只在近景补细节（远景交给栅格） */
  function glowOpacity(nightRaster) {
    return nightRaster ? ['interpolate', ['linear'], ['zoom'], 5, 0, 7, 0.4, 9, 0.75] : 0.9;
  }

  /**
   * 夜光底图。数据源由 map-tiles.config 的 nightLights 决定：
   *   image + bounds：已是墨卡托的图（默认 = 自制夜光，scripts/bake-night-lights.mjs 由 GeoNames 居民点烘焙，带透明）；
   *   image 不带 bounds：等经纬（equirectangular）全球图，浏览器里重投影成墨卡托（如 NASA 低清城市灯光）；
   *   tiles：XYZ 栅格瓦片（如 NASA GIBS VIIRS_Black_Marble，maxzoom 8）。tiles 优先。
   */
  var NIGHT_SOURCE_ID = 'nightLights';
  var NIGHT_LAYER_ID = 'night-lights';
  var MERC_MAX_LAT = 85.0511287798066;
  var DEFAULT_NIGHT_IMAGE = 'assets/night-lights.png';
  var DEFAULT_NIGHT_BOUNDS = [60, -2, 150, 56];
  var NIGHT_LIGHT_BOUNDS = DEFAULT_NIGHT_BOUNDS;

  var TEN_DASH_INK = '#3b2e24';
  var TEN_DASH_LIGHT = '#e6d6ae';
  var TEN_DASH_MIN_CONTRAST = 1.65;

  var HILLSHADE_KEYS = ['exaggeration', 'shadowColor', 'highlightColor', 'accentColor'];
  var VECTOR_KEYS = ['relief', 'reliefOpacity', 'elevStops', 'landcover', 'lights', 'nightRaster', 'paint'];

  function vectorPaint() {
    if (root && (root.AntiqueVectorPaint || root.MapStageVectorPaint)) {
      return root.AntiqueVectorPaint || root.MapStageVectorPaint;
    }
    if (typeof module === 'object' && module.exports && typeof require === 'function') {
      return require('./vector-paint.js');
    }
    return null;
  }

  function resolveNightConfig(input) {
    if (input === false) return null;
    var c = input && typeof input === 'object' ? input : {};
    if (c.enabled === false) return null;
    var tiles = Array.isArray(c.tiles)
      ? c.tiles.filter(function (u) { return typeof u === 'string' && u.length > 0; })
      : [];
    var custom = typeof c.image === 'string' && c.image;
    var bounds = Array.isArray(c.bounds) && c.bounds.length === 4 && c.bounds.every(isFinite)
      ? c.bounds.map(Number)
      : (custom ? null : DEFAULT_NIGHT_BOUNDS);
    return {
      tiles: tiles,
      image: tiles.length ? '' : (custom ? c.image : DEFAULT_NIGHT_IMAGE),
      // bounds = 已是墨卡托、覆盖该范围；null = 等经纬全球图，需重投影
      bounds: tiles.length ? null : bounds,
      tileSize: c.tileSize || 256,
      maxzoom: c.maxzoom != null ? c.maxzoom : 8,
      attribution: c.attribution || (custom || tiles.length ? '' : 'Night lights simulated from GeoNames (CC BY 4.0)'),
    };
  }

  /** 墨卡托画布第 y 行（共 h 行，覆盖 ±85.05°）中心的纬度 */
  function mercatorRowLat(y, h) {
    var mercY = Math.PI * (1 - (2 * (y + 0.5)) / h);
    return (Math.atan(Math.sinh(mercY)) * 180) / Math.PI;
  }

  /** 等经纬图（高 srcH，覆盖 90°N..90°S）里该纬度对应的源行 */
  function equirectRowForLat(lat, srcH) {
    return Math.min(srcH - 1, Math.max(0, Math.floor(((90 - lat) / 180) * srcH)));
  }

  function nightSourceSpec(nightCfg, imageUrl) {
    if (nightCfg.tiles.length) {
      return {
        type: 'raster',
        tiles: nightCfg.tiles,
        tileSize: nightCfg.tileSize,
        maxzoom: nightCfg.maxzoom,
        attribution: nightCfg.attribution,
      };
    }
    var b = nightCfg.bounds || [-180, -MERC_MAX_LAT, 180, MERC_MAX_LAT];
    return {
      type: 'image',
      url: imageUrl || nightCfg.image,
      coordinates: [[b[0], b[3]], [b[2], b[3]], [b[2], b[1]], [b[0], b[1]]],
    };
  }

  /** 夜光栅格图层（叙事运行时与 Studio 共用）。before 由调用方决定：山影之上、水路之下 */
  function nightLayerSpec(visible) {
    return {
      id: NIGHT_LAYER_ID,
      type: 'raster',
      source: NIGHT_SOURCE_ID,
      layout: { visibility: visible === false ? 'none' : 'visible' },
      paint: {
        // 夜光图只有 z6 精度：z8 起淡出、z9.5 全交给矢量灯光（否则大城市成一片灰白雾）
        'raster-opacity': ['interpolate', ['linear'], ['zoom'], 6.5, 1, 8, 0.45, 9.5, 0],
        'raster-resampling': 'linear',
        'raster-fade-duration': 0,
      },
    };
  }

  /** 等经纬全球图（已加载的 <img>）→ 墨卡托 dataURL；doc 为浏览器 document */
  function equirectToMercator(img, doc) {
    var w = img.naturalWidth;
    var srcH = img.naturalHeight;
    var c = doc.createElement('canvas');
    c.width = w;
    c.height = w;
    var g = c.getContext('2d');
    for (var y = 0; y < w; y++) {
      g.drawImage(img, 0, equirectRowForLat(mercatorRowLat(y, w), srcH), w, 1, 0, y, w, 1);
    }
    return c.toDataURL('image/jpeg', 0.92);
  }

  function lightsParts(VP, params) {
    var v = (params && params.vector) || {};
    var vis = v.lights ? 'visible' : 'none';
    var src = VP.SOURCE_ID;
    return {
      layers: [
        {
          id: 'vl-lights-urban',
          type: 'fill',
          source: src,
          'source-layer': 'landuse',
          minzoom: 5,
          filter: ['match', ['get', 'class'], ['residential', 'commercial', 'industrial', 'retail'], true, false],
          layout: { visibility: vis },
          paint: {
            'fill-color': '#ffb24a',
            'fill-antialias': false,
            'fill-opacity': ['interpolate', ['linear'], ['zoom'], 5, 0.12, 9, 0.35, 13, 0.22],
          },
        },
        {
          id: 'vl-lights-roads',
          type: 'line',
          source: src,
          'source-layer': 'transportation',
          filter: ['match', ['get', 'class'], ['motorway', 'trunk', 'primary', 'secondary'], true, false],
          layout: { visibility: vis, 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': ['match', ['get', 'class'],
              'motorway', '#ffd27a', 'trunk', '#ffbf5a', 'primary', '#ff9f40', '#e88838'],
            'line-width': ['interpolate', ['linear'], ['zoom'], 4, 0.4, 8, 1.2, 12, 3],
            'line-blur': ['interpolate', ['linear'], ['zoom'], 4, 0.4, 12, 2],
            'line-opacity': ['interpolate', ['linear'], ['zoom'], 4, 0.35, 7, 0.75],
          },
        },
        {
          id: 'vl-lights-glow',
          type: 'heatmap',
          source: src,
          'source-layer': 'place',
          filter: ['match', ['get', 'class'], ['city', 'town', 'village'], true, false],
          layout: { visibility: vis },
          paint: {
            'heatmap-weight': ['match', ['get', 'class'],
              'city', ['interpolate', ['linear'], ['coalesce', ['get', 'rank'], 10], 1, 1.4, 10, 0.7],
              'town', 0.4,
              0.08],
            'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 3, 1, 8, 1.4, 12, 2],
            'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 3, 14, 6, 26, 9, 40, 12, 70],
            'heatmap-color': ['interpolate', ['linear'], ['heatmap-density'],
              0, 'rgba(0,0,0,0)',
              0.08, 'rgba(120,40,10,0.25)',
              0.25, 'rgba(200,90,20,0.55)',
              0.5, 'rgba(255,150,50,0.8)',
              0.8, 'rgba(255,210,120,0.95)',
              1, 'rgba(255,245,210,1)'],
            'heatmap-opacity': glowOpacity(!!v.nightRaster),
          },
        },
      ],
    };
  }

  /** 卫星底图同款山影（= DEFAULT_PARAMS.maplibre.hillshade 的配色与强度） */
  var SAT_HILLSHADE = { exaggeration: 0.42, shadowColor: '#2c2824', highlightColor: '#f0ece4', accentColor: '#6a6458' };

  /**
   * 底图样式：一键切换「卫星」或「不用卫星，只靠海拔设色 + 山影 + 皮肤」。
   * stops 为 [海拔 m, 色值] 升序，Terrarium 带海底高程，负值即海色；null = 默认色阶。
   * hillshade 只给强度与配色，光向仍归「光照」；skinId 指 AntiqueVectorPaint.SKINS。
   */
  var BASEMAP_STYLES = [
    { id: 'satellite', label: '卫星', blurb: 'Sentinel-2 卫星 + 山影', satellite: true, hillshade: SAT_HILLSHADE, skinId: 'parchment' },
    { id: 'natural', label: '自然', blurb: '默认色阶 · 仿卫星的沉稳地色', stops: null, hillshade: SAT_HILLSHADE, skinId: 'parchment' },
    {
      id: 'atlas', label: '设色', blurb: '地图集分层设色：绿平原 → 黄褐高原 → 雪峰',
      stops: [
        [-6000, '#1d3a5c'], [-200, '#3e6e94'], [-1, '#7fa8c4'], [0, '#6d9a5e'],
        [200, '#8fb06a'], [500, '#c2c27c'], [1000, '#d6c386'], [2000, '#c49a64'],
        [3000, '#a57650'], [4000, '#8c6a54'], [5000, '#a89c94'], [5800, '#e8e6e2'],
        [6500, '#ffffff'],
      ],
      hillshade: { exaggeration: 0.5, shadowColor: '#30302a', highlightColor: '#ffffff', accentColor: '#5a5040' },
      skinId: 'parchment',
    },
    {
      id: 'paper', label: '古卷', blurb: '宣纸褐调分层，海作淡青',
      stops: [
        [-4000, '#5a7680'], [-100, '#8aa0a0'], [-1, '#a9b6ac'], [0, '#d6cbb0'],
        [300, '#cfc29e'], [800, '#c4b28a'], [1500, '#b49c74'], [2500, '#9c8262'],
        [3500, '#8a7458'], [4500, '#7c6a56'], [5500, '#b8ae9e'], [6500, '#e6dfd0'],
      ],
      hillshade: { exaggeration: 0.55, shadowColor: '#3a3024', highlightColor: '#f6efe0', accentColor: '#6a5c48' },
      skinId: 'aged',
    },
    {
      id: 'ink', label: '水墨', blurb: '灰阶分层 + 重山影',
      stops: [
        [-4000, '#6e7276'], [-100, '#a4a8a8'], [-1, '#c4c6c2'], [0, '#e6e2d8'],
        [500, '#dcd8cc'], [1500, '#c4c0b4'], [3000, '#a09c92'], [4500, '#7c7a74'],
        [5500, '#9a9894'], [6500, '#f2f0ea'],
      ],
      hillshade: { exaggeration: 0.75, shadowColor: '#1a1a1a', highlightColor: '#fbfaf6', accentColor: '#3a3a38' },
      skinId: 'ink',
    },
    {
      id: 'qinglv', label: '青绿', blurb: '绢底平原，石绿山腰，石青高山',
      stops: [
        [-4000, '#2c5a64'], [-100, '#4c8486'], [-1, '#7aa69a'], [0, '#d8c69c'],
        [200, '#cdb98a'], [600, '#9fae7a'], [1200, '#6e9a72'], [2000, '#4a8a78'],
        [3000, '#3f7c74'], [4000, '#56786a'], [5000, '#7d8a80'], [5800, '#d8dcd4'],
        [6500, '#f4f2ea'],
      ],
      hillshade: { exaggeration: 0.5, shadowColor: '#2a2a22', highlightColor: '#f8f0dc', accentColor: '#4a5a48' },
      skinId: 'silk',
    },
    {
      id: 'nightlights', label: '夜景', blurb: '近黑地形 + 城市灯光（矢量合成，非卫星夜光图）',
      stops: [
        [-4000, '#040a1a'], [-100, '#071022'], [-1, '#0a1428'], [0, '#121418'],
        [500, '#15171b'], [1500, '#1a1b1f'], [3000, '#202024'], [4500, '#26262a'],
        [5500, '#3a3c42'], [6500, '#6a6e76'],
      ],
      hillshade: { exaggeration: 0.45, shadowColor: '#000000', highlightColor: '#4a5060', accentColor: '#101216' },
      skinId: 'night',
      lights: true,
      nightRaster: true,
      showRoads: false,
      showWater: false,
    },
    {
      id: 'dusk', label: '暗夜', blurb: '暗底，高原渐金',
      stops: [
        [-4000, '#0c1018'], [-100, '#18222c'], [-1, '#222a30'], [0, '#3a3226'],
        [500, '#463a2a'], [1500, '#5a4a34'], [3000, '#6e5a3e'], [4500, '#7e6a4a'],
        [5500, '#a08c66'], [6500, '#d8c49a'],
      ],
      hillshade: { exaggeration: 0.6, shadowColor: '#0a0806', highlightColor: '#e8d4a8', accentColor: '#3a3020' },
      skinId: 'night',
    },
  ];

  var BASEMAP_IDS = BASEMAP_STYLES
    .filter(function (b) { return !b.satellite; })
    .map(function (b) { return b.id; });

  function findBasemap(id) {
    return BASEMAP_STYLES.filter(function (s) { return s.id === id; })[0] || null;
  }

  /**
   * 把底图样式写进 params（不碰地图、不碰皮肤）：卫星开关、海拔设色、色阶、山影，
   * 并清掉自定义图层色。返回样式，调用方再按 skinId 换皮肤、写地图。
   */
  function applyBasemapParams(params, id) {
    var style = findBasemap(id);
    if (!style || !params) return null;
    var v = params.vector;
    v.paint = null;
    v.relief = !style.satellite;
    v.lights = !!style.lights;
    v.nightRaster = !!style.nightRaster;
    params.ui.showRoads = style.showRoads !== false;
    params.ui.showWater = style.showWater !== false;
    v.reliefOpacity = 1;
    v.elevStops = style.stops
      ? style.stops.map(function (s) { return { h: s[0], color: s[1], label: s[0] + ' m' }; })
      : null;
    params.maplibre.satellite.opacity = style.satellite ? 0.7 : 0;
    Object.keys(style.hillshade).forEach(function (k) { params.maplibre.hillshade[k] = style.hillshade[k]; });
    params.ui.basemapId = style.id;
    return style;
  }

  function clone(o) {
    return JSON.parse(JSON.stringify(o));
  }

  /** 查找皮肤：支持 findSkin(id) 或 findSkin(VP, id)；找不到回落首套默认皮肤 */
  function findSkin(vpOrId, maybeId) {
    var VP;
    var id;
    if (vpOrId && typeof vpOrId === 'object' && Array.isArray(vpOrId.SKINS)) {
      VP = vpOrId;
      id = maybeId;
    } else {
      VP = vectorPaint();
      id = vpOrId;
    }
    if (!VP || !Array.isArray(VP.SKINS)) return null;
    if (id) {
      for (var i = 0; i < VP.SKINS.length; i++) {
        if (VP.SKINS[i] && VP.SKINS[i].id === id) return VP.SKINS[i];
      }
    }
    return VP.SKINS[0] || null;
  }

  /** 生效配色：自定义 paint > 当前皮肤 > 默认 */
  function effectivePaint(VP, vector, skinId) {
    VP = VP || vectorPaint();
    if (vector && vector.paint) return VP.normalizePaint(vector.paint);
    var skin = skinId ? findSkin(VP, skinId) : null;
    return VP.normalizePaint(skin ? skin.paint : VP.DEFAULT_PAINT);
  }

  function effectiveStops(VP, vector) {
    VP = VP || vectorPaint();
    var src = vector && vector.elevStops ? vector.elevStops : VP.DEFAULT_ELEVATION_STOPS;
    return src.map(function (s) { return { h: s.h, color: s.color, label: s.label }; });
  }

  /** 面板里的颜色行（保持 COLOR_FIELDS 顺序，按组分） */
  function colorRows(VP) {
    VP = VP || vectorPaint();
    return (VP.COLOR_FIELDS || []).filter(function (f) {
      return f.key === 'waterOcean' || !SKIP_COLOR_KEYS[f.key];
    });
  }

  function isGlobe(params) {
    return !!(params && params.ui && params.ui.viewMode === 'globe');
  }

  /**
   * 海拔设色 + 图层颜色在 buildMapStyle 里的图层与数据源。
   * 图层顺序：relief → 地表（landcover / landuse）；放在卫星之上、山影之下。
   * 全部预先加进样式，只用 visibility 开关，未开启时不会请求瓦片。
   */
  function baseParts(VP, tileCfg, params) {
    VP = VP || vectorPaint();
    var vector = (params && params.vector) || {};
    var globe = isGlobe(params);
    var paint = effectivePaint(VP, vector, params && params.ui && (params.ui.skinId || params.ui.skin));
    var style = VP.buildStyle({ paint: paint, tileConfig: tileCfg, farLandcover: 'none' });
    var wanted = [RELIEF_ID].concat(VP.LANDCOVER_NATIVE_IDS);
    var layers = [];
    wanted.forEach(function (id) {
      var layer = style.layers.filter(function (l) { return l.id === id; })[0];
      if (!layer) return;
      layer = clone(layer);
      layer.layout = layer.layout || {};
      if (id === RELIEF_ID) {
        layer.paint['color-relief-color'] = VP.elevationColorExpr(effectiveStops(VP, vector));
        layer.paint['color-relief-opacity'] = vector.reliefOpacity != null ? vector.reliefOpacity : 1;
        layer.layout.visibility = vector.relief && !globe ? 'visible' : 'none';
      } else {
        layer.layout.visibility = vector.landcover ? 'visible' : 'none';
      }
      layers.push(layer);
    });
    var sources = {};
    [VP.TERRAIN_VISUAL_SOURCE_ID, VP.SOURCE_ID].forEach(function (id) {
      if (style.sources[id]) sources[id] = clone(style.sources[id]);
    });
    // 地形 DEM 没配置时不要凭空生成视觉 DEM 源，relief 也就不加
    if (!tileCfg || !tileCfg.terrain || !tileCfg.terrain.enabled) {
      delete sources[VP.TERRAIN_VISUAL_SOURCE_ID];
      layers = layers.filter(function (l) { return l.id !== RELIEF_ID; });
    }
    return { sources: sources, layers: layers };
  }

  /** WCAG 相对亮度（支持 #rgb、#rrggbb、rgb() / rgba()） */
  function luminance(color) {
    var s = String(color || '').trim();
    var rgb = null;
    var m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})(?:[0-9a-f]{2})?$/i.exec(s);
    if (m) {
      rgb = [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)];
    } else if ((m = /^#?([0-9a-f])([0-9a-f])([0-9a-f])[0-9a-f]?$/i.exec(s))) {
      rgb = [parseInt(m[1] + m[1], 16), parseInt(m[2] + m[2], 16), parseInt(m[3] + m[3], 16)];
    } else if ((m = /^rgba?\(\s*([0-9.]+%?)\s*[,\s]\s*([0-9.]+%?)\s*[,\s]\s*([0-9.]+%?)(?:\s*[,/]\s*[0-9.]+%?)?\s*\)$/i.exec(s))) {
      rgb = [m[1], m[2], m[3]].map(function (v) {
        return v.charAt(v.length - 1) === '%' ? parseFloat(v) * 2.55 : parseFloat(v);
      });
    }
    if (!rgb || !rgb.every(isFinite)) return 0;
    var c = rgb.map(function (v) {
      var x = Math.max(0, Math.min(255, v)) / 255;
      return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }

  /** 相对亮度 → 同亮度的灰（只用来回传 sea，便于检查） */
  function greyOf(y) {
    var x = y <= 0.0031308 ? y * 12.92 : 1.055 * Math.pow(y, 1 / 2.4) - 0.055;
    var h = Math.round(Math.max(0, Math.min(1, x)) * 255).toString(16);
    if (h.length < 2) h = '0' + h;
    return '#' + h + h + h;
  }

  function contrastRatio(a, b) {
    var la = luminance(a);
    var lb = luminance(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  }

  /** 按暗底标记 / resolveLook 结果 / 海面色返回对比度足够的十段线色 */
  function tenDashColor(lookOrDark) {
    if (typeof lookOrDark === 'boolean') return lookOrDark ? TEN_DASH_LIGHT : TEN_DASH_INK;
    if (typeof lookOrDark === 'string') {
      return contrastRatio(TEN_DASH_INK, lookOrDark) < TEN_DASH_MIN_CONTRAST ? TEN_DASH_LIGHT : TEN_DASH_INK;
    }
    if (lookOrDark && typeof lookOrDark === 'object') {
      if (typeof lookOrDark.dark === 'boolean') return lookOrDark.dark ? TEN_DASH_LIGHT : TEN_DASH_INK;
      if (lookOrDark.sea) return tenDashColor(lookOrDark.sea);
    }
    return TEN_DASH_INK;
  }

  /** 十段线（在海上）底下实际看到的颜色：画水系 → 海洋水面色；不画水系但开了海拔设色 → 色阶海面段；都没有 → 底色 */
  function seaColor(look, VP) {
    VP = VP || vectorPaint();
    var skin = findSkin(VP, look.skinId);
    var paint = VP.normalizePaint(look.paint || (skin ? skin.paint : VP.DEFAULT_PAINT));
    if (look.water) return paint.waterOcean || paint.water;
    if (look.relief) {
      var stops = look.elevStops || VP.DEFAULT_ELEVATION_STOPS;
      var sea = stops.filter(function (s) { return s.h < 0; });
      if (!sea.length) sea = stops.filter(function (s) { return s.h <= 0; });
      if (sea.length) {
        var y = sea.reduce(function (a, s) { return a + luminance(s.color); }, 0) / sea.length;
        return greyOf(y);
      }
    }
    return paint.background;
  }

  /** 这份 preset / story 是否用到底图样式 */
  function wantsBasemap(preset, story) {
    var look = (story && story.look) || {};
    var ui = (preset && preset.ui) || {};
    var v = preset && preset.vector;
    return !!(look.basemap || (ui.basemapId && ui.basemapId !== 'satellite') ||
      (v && (v.relief || v.lights || v.nightRaster)));
  }

  /**
   * preset + story → 叙事运行时的外观（纯函数）。
   * 底图来源：story.look.basemap > preset.ui.basemapId；没有底图但 preset.vector 开了海拔设色 / 灯光（Studio 里改过色阶）
   * 就照 preset.vector 原样画。都没有 → basemap: null，保持原来的皮肤外观（不碰 relief / 山影）。
   * 叙事运行时没有卫星栅格：'satellite' 一律按原外观处理。
   */
  function resolveLook(preset, story, customProvider) {
    preset = preset || {};
    var look = (story && story.look) || {};
    var ui = preset.ui || {};
    var presetSkin = ui.skinId || ui.skin || null;
    var pv = preset.vector || null;
    var hsIn = (preset.mapstage && preset.mapstage.hillshade) || (preset.maplibre && preset.maplibre.hillshade) || null;
    var id = look.basemap || ui.basemapId || null;
    if (id === 'satellite') id = null;
    var sameBasemap = !look.basemap || look.basemap === ui.basemapId;
    var fromPreset = sameBasemap && !!(pv || hsIn || typeof ui.showWater === 'boolean' || presetSkin);
    var custom = !id && !!pv && !!(pv.relief || pv.lights || pv.nightRaster);
    if (!id && !custom) {
      return { basemap: null, skinId: presetSkin || look.skin || 'parchment' };
    }
    var applyFn = (customProvider && typeof customProvider.applyBasemapParams === 'function')
      ? customProvider.applyBasemapParams
      : applyBasemapParams;
    var p = { vector: {}, ui: {}, maplibre: { satellite: {}, hillshade: {} } };
    var style = null;
    if (id) {
      style = applyFn(p, id);
      if (!style) throw new Error('look.basemap 不认识：' + id);
    }
    if (fromPreset || custom) {
      if (pv) VECTOR_KEYS.forEach(function (k) { if (pv[k] !== undefined) p.vector[k] = pv[k]; });
      var hs = hsIn || {};
      HILLSHADE_KEYS.forEach(function (k) { if (hs[k] != null) p.maplibre.hillshade[k] = hs[k]; });
      if (typeof ui.showWater === 'boolean') p.ui.showWater = ui.showWater;
    }
    var skinId = look.basemap
      ? look.skin || (fromPreset && presetSkin) || style.skinId
      : presetSkin || look.skin || (style && style.skinId) || 'parchment';
    var v = p.vector;
    var hsOut = {};
    HILLSHADE_KEYS.forEach(function (k) { if (p.maplibre.hillshade[k] != null) hsOut[k] = p.maplibre.hillshade[k]; });
    var out = {
      basemap: id,
      skinId: skinId,
      paint: v.paint || null,
      relief: !!v.relief,
      reliefOpacity: v.reliefOpacity != null ? v.reliefOpacity : 1,
      elevStops: v.elevStops || null,
      hillshade: Object.keys(hsOut).length ? hsOut : null,
      landcover: !!v.landcover,
      water: p.ui.showWater !== false,
      lights: !!v.lights,
      nightRaster: !!v.nightRaster,
    };
    // 暗底：按十段线底下实际的海面颜色判断（不看皮肤 id：夜景配别的皮肤，海面照样近黑）
    out.sea = seaColor(out);
    out.dark = contrastRatio(TEN_DASH_INK, out.sea) < TEN_DASH_MIN_CONTRAST;
    return out;
  }

  /** 夜光配置 → 数据源（同步）。等经纬全球图要在浏览器里重投影（见 prepareNight），这里返回 null */
  function nightSpec(input, base) {
    var cfg = resolveNightConfig(input);
    if (!cfg) return null;
    if (cfg.tiles.length) return nightSourceSpec(cfg);
    if (!cfg.bounds) return null;
    base = base || SCRIPT_DIR;
    return nightSourceSpec(cfg, base ? new URL(cfg.image, base).href : cfg.image);
  }

  /**
   * 把 resolveLook 的结果写进 VP.buildStyle 出来的 style（纯函数，就地改）。
   * opts.night = 夜光数据源（nightSpec / prepareNight 的结果），null = 不画夜光栅格（矢量灯光照画）。
   */
  function applyLookToStyle(style, look, opts) {
    opts = opts || {};
    if (!look || (!look.basemap && !look.relief && !look.lights && !look.nightRaster)) return style;
    var VP = opts.VP || vectorPaint();
    var hide = {};
    if (!look.landcover) VP.LANDCOVER_NATIVE_IDS.concat(['vl-building']).forEach(function (id) { hide[id] = true; });
    if (!look.water) {
      var waterIds = Array.isArray(VP.WATER_LAYER_IDS)
        ? VP.WATER_LAYER_IDS
        : VP.overlayParts({ groups: ['water'] }).ids.water;
      waterIds.forEach(function (id) { hide[id] = true; });
    }
    style.layers.forEach(function (l) {
      if (hide[l.id]) { l.layout = l.layout || {}; l.layout.visibility = 'none'; }
      if (l.id === 'vl-relief') {
        l.layout = l.layout || {};
        l.layout.visibility = look.relief ? 'visible' : 'none';
        l.paint['color-relief-color'] = VP.elevationColorExpr(look.elevStops || VP.DEFAULT_ELEVATION_STOPS);
        l.paint['color-relief-opacity'] = look.reliefOpacity;
      }
      if (l.id === 'vl-hillshade' && look.hillshade) {
        var h = look.hillshade;
        if (h.exaggeration != null) l.paint['hillshade-exaggeration'] = Math.min(1, Math.max(0, +h.exaggeration || 0));
        if (h.shadowColor) l.paint['hillshade-shadow-color'] = h.shadowColor;
        if (h.highlightColor) l.paint['hillshade-highlight-color'] = h.highlightColor;
        if (h.accentColor) l.paint['hillshade-accent-color'] = h.accentColor;
      }
    });
    var night = look.nightRaster ? opts.night || null : null;
    if (night) {
      // 夜光栅格：山影之上（不被山影压暗）、水路之下
      style.sources[NIGHT_SOURCE_ID] = night;
      var at = style.layers.map(function (l) { return l.id; }).indexOf('vl-hillshade');
      style.layers.splice(at >= 0 ? at + 1 : style.layers.length, 0, nightLayerSpec(true));
    }
    if (look.lights) {
      lightsParts(VP, { vector: { lights: true, nightRaster: !!night } }).layers.forEach(function (l) { style.layers.push(l); });
    }
    return style;
  }

  /**
   * 浏览器：建图前把夜光数据源准备好。图片源先整张载完（等经纬图顺带重投影），
   * 首帧 seek 时夜光已就位，不会出现「先暗后亮」的闪帧。失败 → null（只剩矢量灯光，逐帧仍确定）。
   */
  function prepareNight(input, base) {
    var cfg = resolveNightConfig(input);
    if (!cfg) return Promise.resolve(null);
    if (cfg.tiles.length) return Promise.resolve(nightSourceSpec(cfg));
    var url = new URL(cfg.image, base || SCRIPT_DIR).href;
    return new Promise(function (resolve) {
      var img = new root.Image();
      img.crossOrigin = 'anonymous';
      img.onload = function () {
        try {
          resolve(nightSourceSpec(cfg, cfg.bounds ? url : equirectToMercator(img, root.document)));
        } catch (e) {
          root.console.warn('[mapstage] 夜光图重投影失败', e);
          resolve(null);
        }
      };
      img.onerror = function () { root.console.warn('[mapstage] 夜光图加载失败：' + url); resolve(null); };
      img.src = url;
    });
  }

  return {
    SKIP_COLOR_KEYS: SKIP_COLOR_KEYS,
    RELIEF_ID: RELIEF_ID,
    LIGHT_IDS: LIGHT_IDS,
    NIGHT_SOURCE_ID: NIGHT_SOURCE_ID,
    NIGHT_LAYER_ID: NIGHT_LAYER_ID,
    DEFAULT_NIGHT_IMAGE: DEFAULT_NIGHT_IMAGE,
    DEFAULT_NIGHT_BOUNDS: DEFAULT_NIGHT_BOUNDS,
    NIGHT_LIGHT_BOUNDS: NIGHT_LIGHT_BOUNDS,
    SAT_HILLSHADE: SAT_HILLSHADE,
    BASEMAP_STYLES: BASEMAP_STYLES,
    BASEMAP_IDS: BASEMAP_IDS,
    TEN_DASH_INK: TEN_DASH_INK,
    TEN_DASH_LIGHT: TEN_DASH_LIGHT,
    TEN_DASH_MIN_CONTRAST: TEN_DASH_MIN_CONTRAST,
    glowOpacity: glowOpacity,
    resolveNightConfig: resolveNightConfig,
    mercatorRowLat: mercatorRowLat,
    equirectRowForLat: equirectRowForLat,
    nightSourceSpec: nightSourceSpec,
    nightLayerSpec: nightLayerSpec,
    equirectToMercator: equirectToMercator,
    lightsParts: lightsParts,
    findBasemap: findBasemap,
    applyBasemapParams: applyBasemapParams,
    findSkin: findSkin,
    effectivePaint: effectivePaint,
    effectiveStops: effectiveStops,
    colorRows: colorRows,
    baseParts: baseParts,
    luminance: luminance,
    contrastRatio: contrastRatio,
    tenDashColor: tenDashColor,
    wantsBasemap: wantsBasemap,
    resolveLook: resolveLook,
    applyLookToStyle: applyLookToStyle,
    nightSpec: nightSpec,
    prepareNight: prepareNight,
  };
});
