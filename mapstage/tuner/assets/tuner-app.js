/**
 * MapStage Studio (tuner/index.html) — top-level coordinator.
 *
 * Stateless helpers live in tuner-util.js / tuner-params.js / mapstage-look.js;
 * map & isolate controllers live in tuner-map.js / tuner-isolate.js / tuner-vector.js;
 * styles live in tokens.css / tuner.css.
 */
(function () {
  'use strict';

  const {
    deepClone, round, parseColor, toRgba, hexToRgb, getByPath, setByPath, formatNum,
  } = window.AntiqueTunerUtil;
  const {
    PRESET_ID, STORAGE_KEY, DEFAULT_PARAMS, VIEW_CHINA, GLOBE_CAM, BASELINE_REF,
    mergeParams, exportParams, loadStoredRaw, clearStored, LIGHTING, THEMES,
  } = window.AntiqueTunerParams;

  if (window.AntiqueTunerMap && typeof window.AntiqueTunerMap.preconnectTileHosts === 'function') {
    window.AntiqueTunerMap.preconnectTileHosts(window.MAP_TILE_CONFIG);
  }

  // ============================================================
  // 工具与核心状态
  // ============================================================

  function toast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () {
      el.classList.remove('show');
    }, 1800);
  }

  let params = deepClone(DEFAULT_PARAMS);
  let isolateCtl = null;
  let mapCtl = null;
  let vectorCtl = null;
  let geologyCtl = null;
  let SHOW_SCENES = [];
  let riseTimer = 0;

  function clearRiseTimer() {
    if (riseTimer) {
      clearTimeout(riseTimer);
      riseTimer = 0;
    }
  }

  /** 面板控件 + 地图都按 params.vector 重写一遍（预设导入 / 重置 / 投影切换后用） */
  function syncVector() {
    if (!vectorCtl) return;
    vectorCtl.syncUi();
    vectorCtl.applyToMap();
  }

  // 尝试从 localStorage 恢复（优先新键 STORAGE_KEY，平滑迁移旧键 LEGACY_STORAGE_KEY）
  let hadStoredAtStart = false;
  try {
    const raw = loadStoredRaw(localStorage);
    if (raw) {
      hadStoredAtStart = true;
      const saved = JSON.parse(raw);
      params = mergeParams(DEFAULT_PARAMS, saved);
      // 旧默认羊皮纸底 → 黑色；用户自定义过的其它底色不改
      var prevBg = params.maplibre && params.maplibre.backgroundColor;
      if (prevBg && String(prevBg).toLowerCase() === '#c8c2b4') {
        params.maplibre.backgroundColor = '#000000';
      }
    }
  } catch (e) {
    console.warn('localStorage 读取失败', e);
  }

  // ============================================================
  // 持久化
  // ============================================================

  let persistTimer = 0;
  function persistNow() {
    persistTimer = 0;
    try {
      const data = exportParams(params);
      data.ui = params.ui;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch (e) {
      console.warn('localStorage 写入失败', e);
    }
  }
  function persist() {
    if (persistTimer) clearTimeout(persistTimer);
    persistTimer = setTimeout(persistNow, 280);
  }
  window.addEventListener('pagehide', persistNow);

  // ============================================================
  // CSS 滤镜 & 叠层
  // ============================================================

  function applyCssOverlays() {
    const filterEl = document.getElementById('map-canvas-filter');
    const warmEl = document.getElementById('warm-tint');
    const vigEl = document.getElementById('vignette');
    const c = params.css;
    let sepia = c.sepia;
    let sat = c.saturate;
    let con = c.contrast;
    let bri = c.brightness;
    let hue = c.hueRotate;
    let warmA = c.warmTintAlpha;
    let vig = c.vignetteStrength;
    const map = mapCtl && mapCtl.getMap();
    if (params.ui.viewMode === 'globe' && map && typeof map.getZoom === 'function') {
      const z = map.getZoom();
      if (z < 5) {
        const t = Math.max(0, (z - 1.5) / 3.5);
        sepia = sepia * t;
        sat = 1 + (sat - 1) * t;
        con = 1 + (con - 1) * t;
        bri = 1 + (bri - 1) * t;
        hue = hue * t;
        warmA = warmA * (0.25 + 0.75 * t);
        vig = vig * (0.3 + 0.7 * t);
      }
    }
    filterEl.style.filter =
      'sepia(' + sepia + ') saturate(' + sat + ') contrast(' + con + ') brightness(' + bri +
      ') hue-rotate(' + hue + 'deg)';

    const rgb = hexToRgb(params.css.warmTintColor);
    warmEl.style.background =
      'rgba(' + rgb.r + ',' + rgb.g + ',' + rgb.b + ',' + warmA + ')';

    vigEl.style.background =
      'radial-gradient(ellipse at center, transparent 42%, rgba(46,28,16,' + vig + ') 100%)';

    const filterStr = filterEl.style.filter;
    const stCss = document.getElementById('st-css');
    if (stCss) stCss.textContent = filterStr;
    const cssSum = document.getElementById('css-summary');
    if (cssSum) {
      cssSum.textContent =
        'filter: ' + filterStr + ';\n' +
        'warm-tint: ' + warmEl.style.background + ' / soft-light;\n' +
        'vignette: strength ' + vig;
    }
  }

  // ============================================================
  // UI 绑定：控件 ↔ params
  // ============================================================

  function refreshAllControls(opts) {
    document.querySelectorAll('.ctrl').forEach(function (el) {
      const key = el.dataset.key;
      const type = el.dataset.type || 'number';
      const value = getByPath(params, key);

      if (type === 'color') {
        const parsed = parseColor(value);
        const colorInput = el.querySelector('input[type="color"]');
        const hexInput = el.querySelector('input.hex');
        if (colorInput) colorInput.value = parsed.hex;
        if (hexInput) hexInput.value = parsed.hex;
      } else if (type === 'rgba') {
        const parsed = parseColor(value);
        const colorInput = el.querySelector('input[type="color"]');
        const hexInput = el.querySelector('input.hex');
        const alphaInput = el.querySelector('input.alpha');
        const alphaVal = el.querySelector('.alpha-val');
        if (colorInput) colorInput.value = parsed.hex;
        if (hexInput) hexInput.value = parsed.hex;
        if (alphaInput) alphaInput.value = parsed.a;
        if (alphaVal) alphaVal.textContent = String(parsed.a);
      } else {
        const range = el.querySelector('input[type="range"]');
        const valEl = el.querySelector('.val');
        if (range && value != null) range.value = value;
        if (valEl && value != null) {
          valEl.textContent = formatNum(value, range);
        }
      }
    });

    if (vectorCtl && !(opts && opts.skipVectorSync)) vectorCtl.syncUi();
    document.getElementById('st-preset').textContent = params.id || PRESET_ID;
    document.getElementById('btn-ref').classList.toggle('active', !!params.ui.showRef);
    document.getElementById('btn-water').classList.toggle('active', !!params.ui.showWater);
    const rdBtn = document.getElementById('btn-roads');
    if (rdBtn) rdBtn.classList.toggle('active', params.ui.showRoads !== false);
    const cBtn = document.getElementById('btn-cities');
    if (cBtn) cBtn.classList.toggle('active', params.ui.showCities !== false);
    if (isolateCtl) isolateCtl.updateUi();
    updatePresetStatus();
    updateRefImage();
    updateRefCompare();
    applyCssOverlays();
  }

  function refreshCameraControlsOnly() {
    ['camera.centerLng', 'camera.centerLat', 'camera.zoom', 'camera.pitch', 'camera.bearing'].forEach(
      function (key) {
        const el = document.querySelector('.ctrl[data-key="' + key + '"]');
        if (!el) return;
        const range = el.querySelector('input[type="range"]');
        const valEl = el.querySelector('.val');
        const value = getByPath(params, key);
        if (range) range.value = value;
        if (valEl) valEl.textContent = formatNum(value, range);
      }
    );
  }

  function bindControls() {
    document.querySelectorAll('.ctrl').forEach(function (el) {
      const key = el.dataset.key;
      const type = el.dataset.type || 'number';

      if (type === 'color') {
        const colorInput = el.querySelector('input[type="color"]');
        const hexInput = el.querySelector('input.hex');

        function commit(hex) {
          const p = parseColor(hex);
          setByPath(params, key, p.hex);
          colorInput.value = p.hex;
          hexInput.value = p.hex;
          onParamChange(key);
        }

        colorInput.addEventListener('input', function () { commit(colorInput.value); });
        hexInput.addEventListener('change', function () { commit(hexInput.value); });
      } else if (type === 'rgba') {
        const colorInput = el.querySelector('input[type="color"]');
        const hexInput = el.querySelector('input.hex');
        const alphaInput = el.querySelector('input.alpha');
        const alphaVal = el.querySelector('.alpha-val');

        function commitRgba() {
          const hex = colorInput.value;
          const a = parseFloat(alphaInput.value);
          const rgba = toRgba(hex, a);
          setByPath(params, key, rgba);
          hexInput.value = parseColor(hex).hex;
          alphaVal.textContent = String(round(a, 2));
          onParamChange(key);
        }

        colorInput.addEventListener('input', commitRgba);
        alphaInput.addEventListener('input', commitRgba);
        hexInput.addEventListener('change', function () {
          const p = parseColor(hexInput.value);
          colorInput.value = p.hex;
          commitRgba();
        });
      } else {
        const range = el.querySelector('input[type="range"]');
        const valEl = el.querySelector('.val');
        range.addEventListener('input', function () {
          const v = parseFloat(range.value);
          setByPath(params, key, v);
          valEl.textContent = formatNum(v, range);
          onParamChange(key);
        });
      }
    });
  }

  function onParamChange(key) {
    if (key && key.indexOf('css.') === 0) {
      applyCssOverlays();
    }

    if (key && key.indexOf('camera.') === 0) {
      if (mapCtl) mapCtl.applyCamera(false);
    } else if (key === 'terrainExaggeration') {
      if (mapCtl) {
        mapCtl.cancelTerrainRise();
        mapCtl.applyTerrain();
      }
    } else if (key === 'ui.islandSideColor') {
      if (isolateCtl) isolateCtl.applySideColor();
    } else if (mapCtl) {
      mapCtl.applyStyles();
    }

    persist();
  }

  // ============================================================
  // 参考图对比 & 基线重置
  // ============================================================

  function updateRefImage() {
    const img = document.getElementById('ref-img');
    const label = document.getElementById('ref-label');
    if (!img || !label) return;
    if (!BASELINE_REF.src) {
      ['ref-compare', 'btn-ref', 'btn-ref-mode'].forEach(function (id) {
        const el = document.getElementById(id);
        if (el) el.style.display = 'none';
      });
      if (params && params.ui) params.ui.showRef = false;
      return;
    }
    img.src = BASELINE_REF.src;
    img.alt = '手绘古地图参考';
    label.textContent = BASELINE_REF.label;
    img.onerror = function () {
      img.style.display = 'none';
      const box = document.getElementById('ref-compare');
      if (box) box.style.display = 'none';
      if (params && params.ui) params.ui.showRef = false;
      const btn = document.getElementById('btn-ref');
      if (btn) btn.classList.remove('active');
    };
  }

  function updatePresetStatus() {
    const st = document.getElementById('st-preset');
    if (st) st.textContent = params.id || PRESET_ID;
  }

  function updateRefCompare() {
    const box = document.getElementById('ref-compare');
    const modeBtn = document.getElementById('btn-ref-mode');
    box.classList.toggle('visible', !!params.ui.showRef);
    box.classList.remove('pip', 'split');
    box.classList.add(params.ui.refMode === 'split' ? 'split' : 'pip');
    modeBtn.textContent =
      '对比模式：' + (params.ui.refMode === 'split' ? '左右分屏' : '画中画');
    document.getElementById('btn-ref').classList.toggle('active', !!params.ui.showRef);
    updateRefImage();
  }

  function applyBaseline() {
    clearRiseTimer();
    try { clearStored(localStorage); } catch (e) { /* ignore */ }
    params = deepClone(DEFAULT_PARAMS);
    params.season = null;
    updateRefImage();
    refreshAllControls({ skipVectorSync: true });
    applyCssOverlays();
    if (mapCtl) {
      mapCtl.applyStylesNow();
      mapCtl.applyCamera(true);
    }
    updatePresetStatus();
    updateRefCompare();
    syncVector();
    persist();
    toast('已回到 antique-default 基线');
  }

  // ============================================================
  // 按钮绑定
  // ============================================================

  function bindButtons() {
    document.getElementById('btn-reset').addEventListener('click', function () {
      applyBaseline();
    });

    document.getElementById('btn-copy').addEventListener('click', async function () {
      const json = JSON.stringify(exportParams(params), null, 2);
      try {
        await navigator.clipboard.writeText(json);
        toast('已复制 JSON 到剪贴板');
      } catch (e) {
        const ta = document.createElement('textarea');
        ta.value = json;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        toast('已复制 JSON');
      }
    });

    document.getElementById('btn-download').addEventListener('click', function () {
      const json = JSON.stringify(exportParams(params), null, 2);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'map-antique-params-' + Date.now() + '.json';
      a.click();
      URL.revokeObjectURL(url);
      toast('已下载 JSON');
    });

    document.getElementById('btn-paste').addEventListener('click', async function () {
      try {
        const text = await navigator.clipboard.readText();
        const obj = JSON.parse(text);
        if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
          throw new Error('preset must be a JSON object');
        }
        clearRiseTimer();
        params = mergeParams(DEFAULT_PARAMS, obj);
        updateRefImage();
        refreshAllControls({ skipVectorSync: true });
        applyCssOverlays();
        if (mapCtl) mapCtl.applyStylesNow();
        if (isolateCtl) isolateCtl.update();
        if (mapCtl) mapCtl.applyCamera(true);
        updatePresetStatus();
        updateRefCompare();
        syncVector();
        persist();
        toast('已从剪贴板应用参数');
      } catch (e) {
        toast('粘贴失败：剪贴板非有效 JSON');
        console.warn(e);
      }
    });

    document.getElementById('btn-ref').addEventListener('click', function () {
      params.ui.showRef = !params.ui.showRef;
      updateRefCompare();
      persist();
    });

    document.getElementById('btn-ref-mode').addEventListener('click', function () {
      params.ui.refMode = params.ui.refMode === 'split' ? 'pip' : 'split';
      if (!params.ui.showRef) params.ui.showRef = true;
      updateRefCompare();
      persist();
    });

    document.getElementById('btn-water').addEventListener('click', function () {
      params.ui.showWater = !params.ui.showWater;
      if (mapCtl) mapCtl.updateWaterVisibility();
      syncLookToggles();
      persist();
    });

    document.getElementById('btn-roads').addEventListener('click', function () {
      params.ui.showRoads = params.ui.showRoads === false;
      if (mapCtl) mapCtl.updateRoadsVisibility();
      syncLookToggles();
      persist();
    });

    document.getElementById('btn-cities').addEventListener('click', function () {
      params.ui.showCities = !(params.ui.showCities !== false);
      if (mapCtl) mapCtl.updateCitiesVisibility();
      persist();
      syncLookToggles();
      toast(params.ui.showCities !== false ? '城池点位开' : '城池点位关');
    });

    document.getElementById('btn-china').addEventListener('click', function () {
      params.camera = {
        center: VIEW_CHINA.center.slice(),
        zoom: VIEW_CHINA.zoom,
        pitch: VIEW_CHINA.pitch,
        bearing: VIEW_CHINA.bearing,
      };
      refreshCameraControlsOnly();
      if (mapCtl) mapCtl.applyCamera(true);
      persist();
      toast('全国视角');
    });

    document.getElementById('btn-terrain-rise').addEventListener('click', function () {
      if (mapCtl) mapCtl.startTerrainRise();
    });

    document.getElementById('btn-clear-storage').addEventListener('click', function () {
      clearStored(localStorage);
      toast('已清除本地缓存（当前参数仍保留在界面）');
    });
  }

  // ============================================================
  // Showcase：场景 / 投影 / 光照 / 主题 / 皮肤
  // ============================================================

  function syncViewModeUi() {
    const mode = params.ui.viewMode === 'globe' ? 'globe' : 'map';
    document.querySelectorAll('#viewmode-seg button').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-mode') === mode);
    });
    const proj = document.getElementById('chrome-proj');
    if (proj) proj.textContent = mode === 'globe' ? 'GLOBE' : 'MAP';
  }

  function syncLookToggles() {
    function setSw(id, on) {
      const el = document.getElementById(id);
      if (!el) return;
      el.classList.toggle('active', !!on);
      el.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    setSw('sw-sat', (params.maplibre.satellite.opacity || 0) > 0.05);
    document.querySelectorAll('#lighting-grid .chip').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-light') === (params.ui.lightingId || 'night'));
    });
    document.querySelectorAll('#theme-grid .chip').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-theme') === (params.ui.themeId || 'antique'));
    });
  }

  function syncSceneUi() {
    const id = params.ui.sceneId;
    document.querySelectorAll('#scene-list .scene-item').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-scene') === id);
    });
  }

  function applyLighting(id) {
    const spec = LIGHTING[id] || LIGHTING.night;
    params.ui.lightingId = LIGHTING[id] ? id : 'night';
    params.maplibre.hillshade.illuminationDirection = spec.illuminationDirection;
    params.maplibre.hillshade.shadowColor = spec.shadowColor;
    params.maplibre.hillshade.highlightColor = spec.highlightColor;
    if (mapCtl) mapCtl.applyStylesNow();
    refreshAllControls();
    syncLookToggles();
    persist();
  }

  function applyTheme(id) {
    const spec = THEMES[id] || THEMES.antique;
    params.ui.themeId = THEMES[id] ? id : 'antique';
    Object.keys(spec).forEach(function (k) { params.css[k] = spec[k]; });
    applyCssOverlays();
    refreshAllControls();
    syncLookToggles();
    persist();
  }

  function applySkinFromCatalog(id, opts) {
    opts = opts || {};
    var VP = window.MapStageVectorPaint || window.AntiqueVectorPaint;
    if (!VP || !id) return;
    var skin = VP.SKINS.filter(function (s) { return s.id === id; })[0];
    if (!skin) return;
    params.ui.skinId = id;
    if (params.vector) params.vector.paint = null;
    var c = skin.css || {};
    Object.keys(c).forEach(function (k) {
      if (Object.prototype.hasOwnProperty.call(params.css, k)) params.css[k] = c[k];
    });
    if (!opts.skipRefresh) applyCssOverlays();
    var map = mapCtl && mapCtl.getMap();
    if (!opts.skipMap && map && typeof VP.applyVectorPaint === 'function') {
      try { VP.applyVectorPaint(map, VP.normalizePaint(skin.paint)); } catch (eSk) { /* raster stack may lack vector layers */ }
    }
    if (skin.paint && skin.paint.water && params.maplibre && params.maplibre.water) {
      params.maplibre.water.lakeFill = skin.paint.water;
      // 矢量河道颜色由水系面板的 riverLevel1/2/3 驱动，皮肤要一并写回（保留原 alpha）
      var skinColors = VP.normalizePaint(skin.paint);
      [['riverLevel1', 'waterway'], ['riverLevel2', 'waterwayCanal'], ['riverLevel3', 'waterwayStream']].forEach(function (row) {
        var prevA = parseColor(params.maplibre.water[row[0]]).a;
        params.maplibre.water[row[0]] = toRgba(skinColors[row[1]], prevA);
      });
      if (!opts.skipMap && mapCtl) mapCtl.applyStylesNow();
    }
    if (!opts.skipRefresh) refreshAllControls({ skipVectorSync: !!opts.skipVectorSync });
  }

  function applyScene(id) {
    const scene = SHOW_SCENES.filter(function (s) { return s.id === id; })[0];
    if (!scene) return;
    clearRiseTimer();
    params.ui.sceneId = id;
    if (scene.viewMode) params.ui.viewMode = scene.viewMode;
    const u = scene.ui || {};
    if (u.showWater != null) params.ui.showWater = !!u.showWater;
    if (u.showRoads != null) params.ui.showRoads = !!u.showRoads;
    if (u.showCities != null) params.ui.showCities = !!u.showCities;
    if (scene.isolateId) {
      params.ui.showRegionIsolate = true;
      params.ui.regionIsolateId = scene.isolateId;
    } else if (u.showRegionIsolate != null) {
      params.ui.showRegionIsolate = !!u.showRegionIsolate;
    } else {
      params.ui.showRegionIsolate = false;
    }
    // 场景默认带卫星；当前是无卫星底图（选了无卫星样式，或改过色阶后样式取消选中、
    // 但卫星仍关着只看海拔设色）就保持无卫星，除非场景本身就是看卫星的
    const lookApi = window.MapStageLook || window.AntiqueTunerVector;
    const satScene = !!(scene.paintPatch && scene.paintPatch.satellite);
    const noSatStyle = params.ui.basemapId
      ? params.ui.basemapId !== 'satellite'
      : !!(params.vector && params.vector.relief) && (params.maplibre.satellite.opacity || 0) <= 0.05;
    if (satScene && noSatStyle && lookApi) {
      const satStyle = lookApi.applyBasemapParams(params, 'satellite');
      if (satStyle && satStyle.skinId) applySkinFromCatalog(satStyle.skinId, { skipVectorSync: true });
      syncVector();
      if (mapCtl) mapCtl.updateRoadsVisibility();
    }
    params.maplibre.satellite.opacity = noSatStyle && !satScene ? 0 : DEFAULT_PARAMS.maplibre.satellite.opacity;
    // 底图样式明确关掉的水系 / 路网（如夜景），场景不再打开
    const keepStyle = noSatStyle && !satScene && lookApi
      ? lookApi.BASEMAP_STYLES.filter(function (s) { return s.id === params.ui.basemapId; })[0]
      : null;
    if (keepStyle && keepStyle.showWater === false) params.ui.showWater = false;
    if (keepStyle && keepStyle.showRoads === false) params.ui.showRoads = false;
    if (mapCtl) mapCtl.updateRoadsVisibility();
    if (satScene) {
      Object.keys(scene.paintPatch.satellite).forEach(function (k) {
        params.maplibre.satellite[k] = scene.paintPatch.satellite[k];
      });
    }
    if (mapCtl) mapCtl.applyViewMode({ frame: false, forceFrame: scene.viewMode === 'globe' });
    if (isolateCtl) {
      isolateCtl.update();
      isolateCtl.updateUi();
    }
    if (scene.camera) {
      params.camera = {
        center: scene.camera.center.slice(),
        zoom: scene.camera.zoom,
        pitch: scene.camera.pitch,
        bearing: scene.camera.bearing,
      };
      if (mapCtl) mapCtl.applyCamera(true);
    } else if (params.ui.showRegionIsolate && isolateCtl) {
      isolateCtl.frameRegion();
    }
    if (mapCtl) {
      mapCtl.applyStylesNow();
      mapCtl.updateCitiesVisibility();
    }
    if (scene.rise && params.ui.viewMode !== 'globe') {
      const riseBtn = document.getElementById('btn-terrain-rise');
      if (riseBtn) {
        riseTimer = setTimeout(function () {
          riseTimer = 0;
          riseBtn.click();
        }, 1100);
      }
    }
    syncSceneUi();
    syncLookToggles();
    persist();
  }

  function renderSceneList() {
    const host = document.getElementById('scene-list');
    if (!host) return;
    host.innerHTML = '';
    SHOW_SCENES.forEach(function (s) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'scene-item';
      b.setAttribute('data-scene', s.id);
      const strong = document.createElement('strong');
      strong.textContent = s.title || '';
      const span = document.createElement('span');
      span.textContent = s.blurb || '';
      b.appendChild(strong);
      b.appendChild(span);
      if (s.blurb) b.title = s.blurb;
      b.addEventListener('click', function () { applyScene(s.id); });
      host.appendChild(b);
    });
    syncSceneUi();
  }

  function setPanelOpen(open) {
    const panel = document.getElementById('panel');
    panel.classList.toggle('collapsed', !open);
    const tuner = document.getElementById('btn-tuner');
    if (tuner) tuner.classList.toggle('active', !!open);
  }

  function bindShowcase() {
    document.querySelectorAll('#viewmode-seg button').forEach(function (b) {
      b.addEventListener('click', function () {
        const mode = b.getAttribute('data-mode');
        params.ui.viewMode = mode;
        if (mapCtl) mapCtl.applyViewMode({ forceFrame: mode === 'globe' });
      });
    });
    const tunerBtn = document.getElementById('btn-tuner');
    if (tunerBtn) {
      tunerBtn.addEventListener('click', function () {
        const panel = document.getElementById('panel');
        setPanelOpen(panel.classList.contains('collapsed'));
      });
    }
    // 窄屏上面板盖住地图，默认只露地图；宽屏默认展开
    if (window.matchMedia && window.matchMedia('(max-width: 900px)').matches) setPanelOpen(false);
    const copyBtn = document.getElementById('btn-chrome-copy');
    if (copyBtn) {
      copyBtn.addEventListener('click', function () {
        const real = document.getElementById('btn-copy');
        if (real) real.click();
      });
    }
    document.querySelectorAll('#lighting-grid .chip').forEach(function (b) {
      b.addEventListener('click', function () { applyLighting(b.getAttribute('data-light')); });
    });
    document.querySelectorAll('#theme-grid .chip').forEach(function (b) {
      b.addEventListener('click', function () { applyTheme(b.getAttribute('data-theme')); });
    });
    const satBtn = document.getElementById('sw-sat');
    if (satBtn) {
      satBtn.addEventListener('click', function () {
        const on = (params.maplibre.satellite.opacity || 0) <= 0.05;
        params.maplibre.satellite.opacity = on ? 0.7 : 0;
        if (mapCtl) mapCtl.applyStylesNow();
        syncLookToggles();
        persist();
      });
    }
  }

  async function loadScenes() {
    try {
      const res = await fetch('scenes.json');
      if (res.ok) {
        const json = await res.json();
        if (json && Array.isArray(json.scenes)) SHOW_SCENES = json.scenes;
      }
    } catch (e) {
      console.info('scenes.json 未加载');
    }
    if (!SHOW_SCENES.length) {
      SHOW_SCENES = [
        { id: 'china', title: '全国古卷', blurb: '倾角地形', camera: VIEW_CHINA, ui: { showWater: true, showCities: true } },
        { id: 'globe', title: '地球·古卷', blurb: '球面', viewMode: 'globe', camera: GLOBE_CAM, ui: { showCities: false } },
      ];
    }
    renderSceneList();
  }

  // ============================================================
  // 启动：优先尝试加载外部 preset JSON，再装配子模块并初始化地图
  // ============================================================

  async function boot() {
    const hasLocal = hadStoredAtStart || !!localStorage.getItem(STORAGE_KEY);
    if (!hasLocal) {
      try {
        const res = await fetch('presets/antique-default.json');
        if (res.ok) {
          const preset = await res.json();
          params = mergeParams(DEFAULT_PARAMS, preset);
          params.season = null;
        }
      } catch (e) {
        // file:// 或离线时忽略，使用内嵌 DEFAULT_PARAMS
        console.info('未加载外部 preset 文件，使用内嵌默认值');
      }
    }

    if (window.AntiqueTunerIsolate) {
      isolateCtl = window.AntiqueTunerIsolate.create({
        params: function () { return params; },
        map: function () { return mapCtl ? mapCtl.getMap() : null; },
        isReady: function () { return !!(mapCtl && mapCtl.isReady()); },
        persist: persist,
        toast: toast,
        applyTerrain: function () { if (mapCtl) mapCtl.applyTerrain(); },
        updateCitiesVisibility: function () { if (mapCtl) mapCtl.updateCitiesVisibility(); },
        syncLookToggles: syncLookToggles,
      });
    }

    if (window.AntiqueTunerMap) {
      mapCtl = window.AntiqueTunerMap.create({
        params: function () { return params; },
        isolate: function () { return isolateCtl; },
        vector: function () { return vectorCtl; },
        applyCssOverlays: applyCssOverlays,
        syncViewModeUi: syncViewModeUi,
        refreshCameraControlsOnly: refreshCameraControlsOnly,
        updatePresetStatus: updatePresetStatus,
        syncVector: syncVector,
        persist: persist,
        toast: toast,
        clearRiseTimer: clearRiseTimer,
        onReady: function () { if (geologyCtl) geologyCtl.onMapReady(); },
        onIdle: function () { if (geologyCtl) geologyCtl.onMapIdle(); },
      });
    }

    if (window.AntiqueTunerGeology) {
      geologyCtl = window.AntiqueTunerGeology.create({
        params: function () { return params; },
        map: function () { return mapCtl ? mapCtl.getMap() : null; },
        isReady: function () { return !!(mapCtl && mapCtl.isReady()); },
        toast: toast,
      });
      window.__tunerGeology = geologyCtl;
    }

    bindControls();
    bindButtons();
    bindShowcase();
    if (isolateCtl) isolateCtl.bindControls();
    if (geologyCtl) geologyCtl.bindControls();

    if (window.AntiqueTunerVector) {
      vectorCtl = window.AntiqueTunerVector.mount({
        params: function () { return params; },
        map: function () { return mapCtl ? mapCtl.getMap() : null; },
        isReady: function () { return !!(mapCtl && mapCtl.isReady()); },
        tileConfig: function () { return mapCtl ? mapCtl.getTileConfig() : window.__tunerTileConfig; },
        persist: persist,
        toast: toast,
        applySkin: applySkinFromCatalog,
        afterBasemap: function () {
          if (mapCtl) mapCtl.applyStylesNow();
          refreshAllControls({ skipVectorSync: true });
          syncLookToggles();
        },
        afterPaint: function () {
          if (mapCtl) mapCtl.applyVectorWaterPaint(params.maplibre.water);
        },
      });
    }

    await loadScenes();
    if (isolateCtl) {
      isolateCtl.updateSelect();
      isolateCtl.updateUi();
    }
    refreshAllControls();
    updatePresetStatus();
    updateRefImage();
    syncLookToggles();
    syncViewModeUi();
    if (mapCtl) mapCtl.init();
  }

  boot();
})();
