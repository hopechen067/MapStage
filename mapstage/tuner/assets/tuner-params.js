/**
 * Tuner parameter schema: preset id, storage key, DEFAULT_PARAMS and
 * mergeParams, plus the fixed camera / lighting / theme tables.
 *
 * Browser: window.AntiqueTunerParams
 * Node:    module.exports
 */
(function (root, factory) {
  var cjs = typeof module === 'object' && module.exports;
  var util = cjs ? require('./tuner-util.js') : root.AntiqueTunerUtil;
  var api = factory(util);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) root.AntiqueTunerParams = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (util) {
  'use strict';
  var deepClone = util.deepClone;

  const PRESET_ID = 'antique-default';

  const STORAGE_KEY = 'mapstage-studio-v1';
  const LEGACY_STORAGE_KEY = 'china-antique-maplibre-tuner-v1';

  /**
   * 从 storage 读本地缓存：优先读 STORAGE_KEY；没有时兼容读取并迁移 LEGACY_STORAGE_KEY。
   */
  function loadStoredRaw(storage) {
    if (!storage || typeof storage.getItem !== 'function') return null;
    const current = storage.getItem(STORAGE_KEY);
    if (current) return current;
    const legacy = storage.getItem(LEGACY_STORAGE_KEY);
    if (legacy) {
      try {
        if (typeof storage.setItem === 'function') storage.setItem(STORAGE_KEY, legacy);
        if (typeof storage.removeItem === 'function') storage.removeItem(LEGACY_STORAGE_KEY);
      } catch (e) { /* ignore quota/private mode */ }
      return legacy;
    }
    return null;
  }

  function clearStored(storage) {
    if (!storage || typeof storage.removeItem !== 'function') return;
    storage.removeItem(STORAGE_KEY);
    storage.removeItem(LEGACY_STORAGE_KEY);
  }

  // 默认 = antique-default v3（与 presets/antique-default.json 对齐）
  const DEFAULT_PARAMS = {
    id: PRESET_ID,
    label: '手绘古地图 · MapLibre + Terrarium 山影',
    version: 3,
    camera: {
      center: [104.0, 35.5],
      zoom: 4.2,
      pitch: 28,
      bearing: 0,
    },
    maplibre: {
      backgroundColor: '#000000',
      terrainExaggeration: 1.6,
      satellite: {
        opacity: 0.7,
        saturation: -0.08,
        contrast: 0.02,
        brightnessMin: 0.08,
        brightnessMax: 0.96,
        hueRotate: 12,
      },
      hillshade: {
        exaggeration: 0.42,
        illuminationDirection: 315,
        shadowColor: '#2c2824',
        highlightColor: '#f0ece4',
        accentColor: '#6a6458',
      },
      water: {
        lakeFill: 'rgba(50,118,138,0.9)',
        riverLevel3: 'rgba(48,112,128,0.55)',
        riverLevel2: 'rgba(45,110,125,0.88)',
        riverLevel1: 'rgba(42,105,120,0.95)',
        riverL3Width: 1.2,
        riverL2Width: 2,
        riverL1Width: 1.8,
      },
    },
    css: {
      sepia: 0.08,
      saturate: 0.98,
      contrast: 1.03,
      brightness: 1.0,
      hueRotate: -1,
      warmTintAlpha: 0.04,
      warmTintColor: '#9a8868',
      vignetteStrength: 0,
    },
    ui: {
      showWater: true,
      showRoads: true,
      showCities: true,
      showRef: false,
      showRegionIsolate: false,
      regionIsolateId: 'china',
      refMode: 'pip', // pip | split
      viewMode: 'map', // map | globe
      sceneId: 'china',
      lightingId: 'night',
      themeId: 'antique',
      islandSideColor: '#6d4a36',
    },
    cities: {
      dataFile: 'assets/sample-sites.json',
      halfKm: 18,
      renderMode: 'fill-extrusion',
    },
    season: null, // null | spring | summer | autumn | winter
    // 矢量配色（海拔设色 / 图层颜色 / 等高线）。默认全关，旧预设不受影响。
    // paint / elevStops 为 null 表示跟随当前皮肤 / 默认色阶。
    vector: {
      relief: false,
      reliefOpacity: 1,
      contour: false,
      landcover: false,
      lights: false,
      nightRaster: false,
      paint: null,
      elevStops: null,
    },
  };

  const HEX_COLOR = /^#[0-9a-f]{6}$/i;
  const VECTOR_BOOL_KEYS = ['relief', 'contour', 'landcover', 'lights', 'nightRaster'];

  /**
   * 粘贴 / 本地缓存里的 vector 块可能是任何东西：只留布尔开关、0–1 的设色不透明度、
   * 十六进制色值的 paint、形如 { h, color, label } 的色阶，其余丢弃。
   */
  function normalizeVector(input) {
    var out = deepClone(DEFAULT_PARAMS.vector);
    if (!input || typeof input !== 'object') return out;
    VECTOR_BOOL_KEYS.forEach(function (k) {
      if (typeof input[k] === 'boolean') out[k] = input[k];
    });
    var op = Number(input.reliefOpacity);
    if (input.reliefOpacity != null && isFinite(op)) out.reliefOpacity = Math.min(1, Math.max(0, op));
    if (input.paint && typeof input.paint === 'object' && !Array.isArray(input.paint)) {
      var paint = {};
      Object.keys(input.paint).forEach(function (k) {
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') return;
        var c = input.paint[k];
        if (typeof c === 'string' && HEX_COLOR.test(c)) paint[k] = c.toLowerCase();
      });
      if (Object.keys(paint).length) out.paint = paint;
    }
    if (Array.isArray(input.elevStops)) {
      var stops = [];
      input.elevStops.forEach(function (st) {
        if (!st || typeof st !== 'object') return;
        var h = Number(st.h);
        if (!isFinite(h) || typeof st.color !== 'string' || !HEX_COLOR.test(st.color)) return;
        stops.push({
          h: h,
          color: st.color.toLowerCase(),
          label: typeof st.label === 'string' ? st.label.slice(0, 40) : h + ' m',
        });
      });
      stops.sort(function (a, b) { return a.h - b.h; });
      // interpolate 需要严格递增的海拔
      var strict = stops.filter(function (st, i) { return i === 0 || st.h > stops[i - 1].h; });
      if (strict.length >= 2) out.elevStops = strict;
    }
    return out;
  }

  // 视角快捷
  const VIEW_CHINA = { center: [104.0, 35.5], zoom: 4.2, pitch: 28, bearing: 0 };

  // Same scale as MapLibre's 3D terrain example (zoom ~11–12, pitch ~70).
  // Look south from the Hexi corridor at the Qilian front, not the plateau interior.
  const VIEW_RELIEF = { center: [100.42, 38.48], zoom: 10.6, pitch: 70, bearing: 180 };

  // 对比用参考图：仓库不带图。想用就在 map-tiles.config.local.js 里设
  // window.MAPSTAGE_REF_SRC = 'xxx.jpg'（可选 MAPSTAGE_REF_LABEL）；没设则整块对比 UI 隐藏。
  const BASELINE_REF = {
    src: (typeof window !== 'undefined' && window.MAPSTAGE_REF_SRC) || '',
    label: (typeof window !== 'undefined' && window.MAPSTAGE_REF_LABEL) || '参考图',
  };

  const MAP_MIN_ZOOM = 3;

  const GLOBE_MIN_ZOOM = 0.8;

  function mergeParams(base, override) {
    const out = deepClone(base);
    if (!override || typeof override !== 'object') return out;

    // 只拷贝安全自有键：粘贴/本地的预设可能带 __proto__ / constructor，
    // Object.assign 会经 setter 触发原型替换
    function safeKeys(src) {
      const copy = {};
      if (!src || typeof src !== 'object') return copy;
      Object.keys(src).forEach(function (k) {
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') return;
        copy[k] = src[k];
      });
      return copy;
    }

    function toFiniteNum(v) {
      if (typeof v !== 'number' && typeof v !== 'string') return null;
      if (typeof v === 'string' && !v.trim()) return null;
      const n = Number(v);
      return isFinite(n) ? n : null;
    }

    if (override.camera && typeof override.camera === 'object') {
      if (Array.isArray(override.camera.center) && override.camera.center.length >= 2) {
        const lng = toFiniteNum(override.camera.center[0]);
        const lat = toFiniteNum(override.camera.center[1]);
        if (lng !== null && lat !== null) {
          out.camera.center = [lng, lat];
        }
      }
      const zoom = toFiniteNum(override.camera.zoom);
      if (zoom !== null) out.camera.zoom = zoom;
      const pitch = toFiniteNum(override.camera.pitch);
      if (pitch !== null) out.camera.pitch = pitch;
      const bearing = toFiniteNum(override.camera.bearing);
      if (bearing !== null) out.camera.bearing = bearing;
    }

    // v3 键 `mapstage`；旧键 `maplibre` 只读兼容（两者同时存在以 `mapstage` 为准）
    const lookBlock = override.mapstage || override.maplibre;
    if (lookBlock && typeof lookBlock === 'object') {
      const m = lookBlock;
      if (m.backgroundColor) out.maplibre.backgroundColor = m.backgroundColor;
      const terEx = toFiniteNum(m.terrainExaggeration);
      if (terEx !== null) out.maplibre.terrainExaggeration = terEx;
      if (m.satellite) Object.assign(out.maplibre.satellite, safeKeys(m.satellite));
      if (m.hillshade) {
        const prevHillEx = out.maplibre.hillshade.exaggeration;
        Object.assign(out.maplibre.hillshade, safeKeys(m.hillshade));
        // MapLibre hillshade-exaggeration 上限为 1；超限会导致 style 无法加载
        const hillEx = toFiniteNum(out.maplibre.hillshade.exaggeration);
        out.maplibre.hillshade.exaggeration = hillEx !== null
          ? Math.min(1, Math.max(0, hillEx))
          : prevHillEx;
      }
      if (m.water) Object.assign(out.maplibre.water, safeKeys(m.water));
      // 高亮水系 / 湖描边 / 河湖名依赖已移除的分级水系包，旧预设里的键直接丢弃
      ['qilianRiver', 'qilianWidth', 'highlightRiver', 'highlightWidth', 'lakeOutline'].forEach(function (k) {
        delete out.maplibre.water[k];
      });
    }

    if (override.css) Object.assign(out.css, safeKeys(override.css));
    if (override.ui && typeof override.ui === 'object') {
      const uiSafe = safeKeys(override.ui);
      Object.assign(out.ui, uiSafe);
      if (!uiSafe.skinId && typeof uiSafe.skin === 'string' && uiSafe.skin) {
        out.ui.skinId = uiSafe.skin;
      }
    }
    ['showQilian', 'showHighlight', 'showRiverLabels', 'skin'].forEach(function (k) {
      delete out.ui[k];
    });
    if (override.cities) {
      out.cities = Object.assign({}, out.cities || {}, safeKeys(override.cities));
    }
    if (override.vector) out.vector = normalizeVector(override.vector);
    if (override.id) out.id = override.id;
    if (override.label) out.label = override.label;
    if (override.version != null) out.version = override.version;
    if (Object.prototype.hasOwnProperty.call(override, 'season')) {
      out.season = override.season;
    }

    return out;
  }

  const GLOBE_CAM = { center: [104.0, 35.5], zoom: 1.9, pitch: 16, bearing: 18 };

  const LIGHTING = {
    dawn: { illuminationDirection: 70, shadowColor: '#3a3028', highlightColor: '#f4e8d0' },
    day: { illuminationDirection: 165, shadowColor: '#2a2824', highlightColor: '#fff8ec' },
    dusk: { illuminationDirection: 285, shadowColor: '#2c2018', highlightColor: '#f0dcc0' },
    night: { illuminationDirection: 315, shadowColor: '#2c2824', highlightColor: '#f0ece4' },
  };

  const THEMES = {
    antique: { sepia: 0.08, saturate: 0.98, contrast: 1.03, brightness: 1.0, hueRotate: -1 },
    aged: { sepia: 0.28, saturate: 0.85, contrast: 1.08, brightness: 0.96, hueRotate: 4 },
    ink: { sepia: 0.04, saturate: 0.35, contrast: 1.12, brightness: 0.92, hueRotate: 0 },
    cyan: { sepia: 0.02, saturate: 0.9, contrast: 1.05, brightness: 1.02, hueRotate: -18 },
    silk: { sepia: 0.16, saturate: 1.05, contrast: 1.0, brightness: 1.04, hueRotate: 8 },
    hard: { sepia: 0.04, saturate: 0.92, contrast: 1.18, brightness: 1.0, hueRotate: 0 },
  };

  function globeSky() {
    return {
      'sky-color': '#0a0806',
      'horizon-color': '#1c140c',
      'fog-color': '#000000',
      'sky-horizon-blend': 0.7,
      'horizon-fog-blend': 0.8,
      'fog-ground-blend': 0.35,
      'atmosphere-blend': [
        'interpolate', ['linear'], ['zoom'],
        0, 0.88, 3, 0.5, 6, 0.06, 7, 0,
      ],
    };
  }

  function exportVector(vector) {
    const v = vector || DEFAULT_PARAMS.vector;
    const round = util.round;
    const o = {
      relief: !!v.relief,
      reliefOpacity: round(v.reliefOpacity != null ? v.reliefOpacity : 1, 2),
      contour: !!v.contour,
      landcover: !!v.landcover,
      lights: !!v.lights,
      nightRaster: !!v.nightRaster,
    };
    if (v.paint) o.paint = deepClone(v.paint);
    if (v.elevStops) o.elevStops = deepClone(v.elevStops);
    return o;
  }

  function exportParams(params) {
    const round = util.round;
    // 导出结构与 presets/antique-default.json 对齐
    return {
      id: params.id || PRESET_ID,
      label: params.label || DEFAULT_PARAMS.label,
      version: params.version || DEFAULT_PARAMS.version,
      season: params.season || null,
      camera: {
        center: [round(params.camera.center[0], 4), round(params.camera.center[1], 4)],
        zoom: round(params.camera.zoom, 2),
        pitch: round(params.camera.pitch, 1),
        bearing: round(params.camera.bearing, 1),
      },
      mapstage: {
        backgroundColor: params.maplibre.backgroundColor,
        terrainExaggeration: round(params.maplibre.terrainExaggeration, 3),
        satellite: {
          opacity: round(params.maplibre.satellite.opacity, 3),
          saturation: round(params.maplibre.satellite.saturation, 3),
          contrast: round(params.maplibre.satellite.contrast, 3),
          brightnessMin: round(params.maplibre.satellite.brightnessMin, 3),
          brightnessMax: round(params.maplibre.satellite.brightnessMax, 3),
          hueRotate: round(params.maplibre.satellite.hueRotate, 1),
        },
        hillshade: {
          exaggeration: round(params.maplibre.hillshade.exaggeration, 3),
          illuminationDirection: Math.round(params.maplibre.hillshade.illuminationDirection),
          shadowColor: params.maplibre.hillshade.shadowColor,
          highlightColor: params.maplibre.hillshade.highlightColor,
          accentColor: params.maplibre.hillshade.accentColor,
        },
        water: {
          lakeFill: params.maplibre.water.lakeFill,
          riverLevel3: params.maplibre.water.riverLevel3,
          riverLevel2: params.maplibre.water.riverLevel2,
          riverLevel1: params.maplibre.water.riverLevel1,
          riverL3Width: round(params.maplibre.water.riverL3Width, 2),
          riverL2Width: round(params.maplibre.water.riverL2Width, 2),
          riverL1Width: round(params.maplibre.water.riverL1Width, 2),
        },
      },
      css: {
        sepia: round(params.css.sepia, 3),
        saturate: round(params.css.saturate, 3),
        contrast: round(params.css.contrast, 3),
        brightness: round(params.css.brightness, 3),
        hueRotate: round(params.css.hueRotate, 1),
        warmTintAlpha: round(params.css.warmTintAlpha, 3),
        warmTintColor: params.css.warmTintColor,
        vignetteStrength: round(params.css.vignetteStrength, 3),
      },
      ui: {
        showWater: !!(params.ui && params.ui.showWater),
        showRoads: !(params.ui && params.ui.showRoads === false),
        showCities: params.ui && params.ui.showCities !== false,
        showRef: !!(params.ui && params.ui.showRef),
        showRegionIsolate: !!(params.ui && params.ui.showRegionIsolate),
        regionIsolateId: (params.ui && params.ui.regionIsolateId) || 'china',
        viewMode: (params.ui && params.ui.viewMode) === 'globe' ? 'globe' : 'map',
        sceneId: (params.ui && params.ui.sceneId) || 'china',
        lightingId: (params.ui && params.ui.lightingId) || 'night',
        themeId: (params.ui && params.ui.themeId) || 'antique',
        islandSideColor: (params.ui && params.ui.islandSideColor) || '#6d4a36',
        skinId: (params.ui && params.ui.skinId) || undefined,
        basemapId: (params.ui && params.ui.basemapId) || undefined,
      },
      cities: {
        dataFile: (params.cities && params.cities.dataFile) || 'assets/sample-sites.json',
        halfKm: round((params.cities && params.cities.halfKm) != null ? params.cities.halfKm : 18, 2),
        renderMode: (params.cities && params.cities.renderMode) || 'fill-extrusion',
      },
      vector: exportVector(params.vector),
    };
  }

  return {
    PRESET_ID: PRESET_ID,
    STORAGE_KEY: STORAGE_KEY,
    LEGACY_STORAGE_KEY: LEGACY_STORAGE_KEY,
    loadStoredRaw: loadStoredRaw,
    clearStored: clearStored,
    DEFAULT_PARAMS: DEFAULT_PARAMS,
    VIEW_CHINA: VIEW_CHINA,
    VIEW_RELIEF: VIEW_RELIEF,
    BASELINE_REF: BASELINE_REF,
    mergeParams: mergeParams,
    exportParams: exportParams,
    normalizeVector: normalizeVector,
    MAP_MIN_ZOOM: MAP_MIN_ZOOM,
    GLOBE_MIN_ZOOM: GLOBE_MIN_ZOOM,
    GLOBE_CAM: GLOBE_CAM,
    LIGHTING: LIGHTING,
    THEMES: THEMES,
    globeSky: globeSky,
  };
});
