/**
 * Studio 矢量配色面板控制器（纯 UI + 写地图）。
 *
 * 所有纯函数（底图样式、皮肤配色、色值行、夜光解析与重投影）统一由 mapstage-look.js
 * 提供；本模块只保留面板 mount(ctx)，并原样透传纯函数以保持向后兼容。
 *
 * Browser: window.AntiqueTunerVector
 * Node:    module.exports
 */
(function (root, factory) {
  var cjs = typeof module === 'object' && module.exports;
  var look = cjs ? require('./mapstage-look.js') : root.MapStageLook;
  var api = factory(root, look);
  if (cjs) module.exports = api;
  if (root) root.AntiqueTunerVector = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root, look) {
  'use strict';

  var RELIEF_ID = look.RELIEF_ID;
  var LIGHT_IDS = look.LIGHT_IDS;
  var NIGHT_SOURCE_ID = look.NIGHT_SOURCE_ID;
  var NIGHT_LAYER_ID = look.NIGHT_LAYER_ID;
  var BASEMAP_STYLES = look.BASEMAP_STYLES;
  var glowOpacity = look.glowOpacity;
  var nightSourceSpec = look.nightSourceSpec;
  var nightLayerSpec = look.nightLayerSpec;
  var equirectToMercator = look.equirectToMercator;
  var applyBasemapParams = look.applyBasemapParams;
  var effectivePaint = look.effectivePaint;
  var effectiveStops = look.effectiveStops;
  var colorRows = look.colorRows;

  function clone(o) {
    return JSON.parse(JSON.stringify(o));
  }

  function isGlobe(params) {
    return !!(params && params.ui && params.ui.viewMode === 'globe');
  }

  // ============================================================
  // 浏览器：面板 + 写入地图
  // ============================================================

  function mount(ctx) {
    var VP = root.MapStageVectorPaint || root.AntiqueVectorPaint;
    var doc = root.document;
    if (!VP || !doc) return null;

    var $ = function (id) { return doc.getElementById(id); };
    var rafId = 0;
    var persistTimer = 0;
    var destroyed = false;
    var pendingKeys = {};
    var pendingStops = false;
    var contourDem = null;
    var contourReady = false;

    function vec() { return ctx.params().vector; }
    function map() { return ctx.map(); }
    function mapOk() { var m = map(); return !!(m && ctx.isReady()); }
    function paintNow() { return effectivePaint(VP, vec(), ctx.params().ui.skinId); }

    function flush() {
      rafId = 0;
      if (destroyed || !mapOk()) return;
      var m = map();
      var keys = Object.keys(pendingKeys);
      pendingKeys = {};
      if (keys.length) {
        VP.applyVectorPaint(m, paintNow(), keys);
        if (typeof ctx.afterPaint === 'function') ctx.afterPaint();
      }
      if (pendingStops) {
        pendingStops = false;
        VP.applyElevationRamp(m, effectiveStops(VP, vec()));
      }
    }
    function schedule() {
      if (destroyed) return;
      if (!rafId) rafId = root.requestAnimationFrame(flush);
    }
    function schedulePersist() {
      if (destroyed) return;
      var setT = root.setTimeout || setTimeout;
      var clrT = root.clearTimeout || clearTimeout;
      if (persistTimer) clrT(persistTimer);
      persistTimer = setT(function () {
        persistTimer = 0;
        if (!destroyed) ctx.persist();
      }, 200);
    }
    function flushPersist() {
      var clrT = root.clearTimeout || clearTimeout;
      if (persistTimer) {
        clrT(persistTimer);
        persistTimer = 0;
      }
      if (!destroyed) ctx.persist();
    }

    // ---- 等高线（懒加载：maplibre-contour 的 DEM 源 + 矢量源） ----
    function ensureContours() {
      var m = map();
      if (contourReady || !mapOk() || !root.mlcontour || typeof root.maplibregl.addProtocol !== 'function') {
        return contourReady;
      }
      var tileCfg = ctx.tileConfig();
      if (!tileCfg || !tileCfg.terrain || !tileCfg.terrain.enabled) return false;
      try {
        contourDem = new root.mlcontour.DemSource({
          url: VP.demTileUrl(tileCfg),
          encoding: 'terrarium',
          maxzoom: VP.visualDemMaxzoom(tileCfg),
          worker: true,
        });
        contourDem.setupMaplibre(root.maplibregl);
        if (!m.getSource(VP.CONTOUR_SOURCE_ID)) {
          m.addSource(VP.CONTOUR_SOURCE_ID, {
            type: 'vector',
            tiles: [contourDem.contourProtocolUrl(VP.CONTOUR_OPTIONS)],
            maxzoom: 15,
          });
        }
        var before = m.getLayer('hillshade') ? 'hillshade' : undefined;
        VP.contourLayerDefs().forEach(function (layer) {
          if (!m.getLayer(layer.id)) m.addLayer(layer, before);
        });
        contourReady = true;
      } catch (e) {
        root.console.warn('等高线初始化失败', e);
        contourReady = false;
      }
      return contourReady;
    }

    // ---- 真实夜光（懒加载：第一次打开才拉图 / 重投影） ----
    var nightState = 'idle'; // idle | loading | ready

    function addNightLayer(spec) {
      var m = map();
      if (!mapOk() || m.getLayer(NIGHT_LAYER_ID)) return;
      if (!m.getSource(NIGHT_SOURCE_ID)) m.addSource(NIGHT_SOURCE_ID, spec);
      // 压在山影之上（灯光不被山影压暗）、水路与覆盖层之下
      var ids = m.getStyle().layers.map(function (l) { return l.id; });
      var hi = ids.indexOf('hillshade');
      var before = hi >= 0 && hi + 1 < ids.length ? ids[hi + 1] : undefined;
      m.addLayer(nightLayerSpec(!!vec().nightRaster), before);
    }

    function ensureNightRaster() {
      if (nightState !== 'idle' || !mapOk() || destroyed) return;
      var cfg = ctx.tileConfig() && ctx.tileConfig().nightLights;
      if (!cfg) return;
      if (cfg.tiles.length || cfg.bounds) {
        addNightLayer(nightSourceSpec(cfg));
        nightState = 'ready';
        return;
      }
      nightState = 'loading';
      var img = new root.Image();
      img.crossOrigin = 'anonymous';
      img.onload = function () {
        if (destroyed || !mapOk()) {
          nightState = 'idle';
          return;
        }
        try {
          addNightLayer(nightSourceSpec(cfg, equirectToMercator(img, doc)));
          nightState = 'ready';
        } catch (e) {
          nightState = 'idle';
          root.console.warn('夜光图重投影失败', e);
        }
      };
      img.onerror = function () {
        nightState = 'idle';
        if (!destroyed) ctx.toast('夜光图加载失败：' + cfg.image);
      };
      img.src = cfg.image;
    }

    /** 把 params.vector 的开关 / 色阶 / 颜色全部写到地图上 */
    function applyToMap() {
      if (!mapOk()) return;
      var m = map();
      var params = ctx.params();
      var v = params.vector;
      var globe = isGlobe(params);
      if (m.getLayer(RELIEF_ID)) {
        m.setLayoutProperty(RELIEF_ID, 'visibility', v.relief && !globe ? 'visible' : 'none');
        m.setPaintProperty(RELIEF_ID, 'color-relief-opacity', v.reliefOpacity);
        VP.applyElevationRamp(m, effectiveStops(VP, v));
      }
      VP.LANDCOVER_NATIVE_IDS.forEach(function (id) {
        if (m.getLayer(id)) m.setLayoutProperty(id, 'visibility', v.landcover ? 'visible' : 'none');
      });
      LIGHT_IDS.forEach(function (id) {
        if (m.getLayer(id)) m.setLayoutProperty(id, 'visibility', v.lights ? 'visible' : 'none');
      });
      if (m.getLayer('vl-lights-glow')) {
        m.setPaintProperty('vl-lights-glow', 'heatmap-opacity', glowOpacity(!!v.nightRaster));
      }
      if (v.nightRaster) ensureNightRaster();
      if (m.getLayer(NIGHT_LAYER_ID)) {
        m.setLayoutProperty(NIGHT_LAYER_ID, 'visibility', v.nightRaster ? 'visible' : 'none');
      }
      var wantContour = v.contour && !globe;
      if (wantContour) ensureContours();
      if (contourReady) VP.setContours(m, wantContour);
      VP.applyVectorPaint(m, paintNow());
      if (typeof ctx.afterPaint === 'function') ctx.afterPaint();
    }

    // ---- 面板渲染 ----
    function setTgl(id, on) {
      var el = $(id);
      if (!el) return;
      el.classList.toggle('active', !!on);
      el.setAttribute('aria-pressed', on ? 'true' : 'false');
    }

    function renderBasemaps() {
      var host = $('basemap-list');
      if (!host) return;
      host.innerHTML = '';
      var active = ctx.params().ui.basemapId || '';
      BASEMAP_STYLES.forEach(function (s) {
        var b = doc.createElement('button');
        b.type = 'button';
        b.className = 'chip' + (s.id === active ? ' active' : '');
        b.setAttribute('data-basemap', s.id);
        b.textContent = s.label;
        b.title = s.blurb;
        b.addEventListener('click', function () {
          var style = applyBasemapParams(ctx.params(), s.id);
          if (!style) return;
          if (style.skinId) ctx.applySkin(style.skinId, { skipRefresh: true, skipMap: true });
          applyToMap();
          if (typeof ctx.afterBasemap === 'function') ctx.afterBasemap();
          syncUi();
          ctx.persist();
        });
        host.appendChild(b);
      });
    }

    function renderBasemapActive() {
      var active = ctx.params().ui.basemapId || '';
      doc.querySelectorAll('#basemap-list .chip').forEach(function (b) {
        b.classList.toggle('active', b.getAttribute('data-basemap') === active);
      });
    }

    function renderSkins() {
      var host = $('skin-list');
      if (!host) return;
      host.innerHTML = '';
      var active = ctx.params().ui.skinId || '';
      VP.SKINS.forEach(function (s) {
        var b = doc.createElement('button');
        b.type = 'button';
        b.className = 'chip' + (s.id === active && !vec().paint ? ' active' : '');
        b.setAttribute('data-skin', s.id);
        b.textContent = s.label;
        if (s.blurb) b.title = s.blurb;
        b.addEventListener('click', function () {
          vec().paint = null;
          ctx.applySkin(s.id, { skipVectorSync: true });
          renderColors();
          renderSkins();
          ctx.persist();
        });
        host.appendChild(b);
      });
    }

    function renderColors() {
      var host = $('color-list');
      if (!host) return;
      host.innerHTML = '';
      var paint = paintNow();
      var group = '';
      colorRows(VP).forEach(function (f) {
        if (f.group !== group) {
          group = f.group;
          var lab = doc.createElement('div');
          lab.className = 'field-label';
          lab.textContent = group;
          host.appendChild(lab);
        }
        var row = doc.createElement('div');
        row.className = 'color-row';
        var name = doc.createElement('span');
        name.textContent = f.label;
        var inp = doc.createElement('input');
        inp.type = 'color';
        inp.value = paint[f.key];
        inp.setAttribute('data-key', f.key);
        inp.addEventListener('input', function () {
          var v = vec();
          var hadPaint = !!v.paint;
          if (!v.paint) v.paint = clone(paintNow());
          v.paint[f.key] = inp.value;
          pendingKeys[f.key] = true;
          schedule();
          if (!hadPaint) renderSkinActive();
          schedulePersist();
        });
        inp.addEventListener('change', flushPersist);
        row.appendChild(name);
        row.appendChild(inp);
        host.appendChild(row);
      });
    }

    function renderSkinActive() {
      doc.querySelectorAll('#skin-list .chip').forEach(function (b) {
        b.classList.toggle(
          'active',
          !vec().paint && b.getAttribute('data-skin') === (ctx.params().ui.skinId || '')
        );
      });
    }

    function renderStops() {
      var host = $('elev-list');
      if (!host) return;
      host.innerHTML = '';
      effectiveStops(VP, vec()).forEach(function (s, i) {
        var row = doc.createElement('div');
        row.className = 'color-row';
        var name = doc.createElement('span');
        name.textContent = s.label;
        var inp = doc.createElement('input');
        inp.type = 'color';
        inp.value = s.color;
        inp.setAttribute('data-elev', String(s.h));
        inp.addEventListener('input', function () {
          var v = vec();
          if (!v.elevStops) v.elevStops = effectiveStops(VP, v);
          v.elevStops[i].color = inp.value;
          if (ctx.params().ui.basemapId) {
            ctx.params().ui.basemapId = null;
            renderBasemapActive();
          }
          pendingStops = true;
          schedule();
          schedulePersist();
        });
        inp.addEventListener('change', flushPersist);
        row.appendChild(name);
        row.appendChild(inp);
        host.appendChild(row);
      });
    }

    function syncUi() {
      var v = vec();
      setTgl('btn-relief', v.relief);
      setTgl('btn-contour', v.contour);
      setTgl('btn-landcover', v.landcover);
      setTgl('btn-lights', v.lights);
      setTgl('btn-night-raster', v.nightRaster);
      var slider = $('relief-opacity');
      var val = $('relief-opacity-val');
      if (slider) slider.value = String(v.reliefOpacity);
      if (val) val.textContent = Number(v.reliefOpacity).toFixed(2);
      renderBasemaps();
      renderSkins();
      renderColors();
      renderStops();
    }

    function bindToggle(id, key) {
      var el = $(id);
      if (!el) return;
      el.addEventListener('click', function () {
        var v = vec();
        v[key] = !v[key];
        setTgl(id, v[key]);
        applyToMap();
        ctx.persist();
      });
    }
    bindToggle('btn-relief', 'relief');
    bindToggle('btn-contour', 'contour');
    bindToggle('btn-landcover', 'landcover');
    bindToggle('btn-lights', 'lights');
    bindToggle('btn-night-raster', 'nightRaster');

    var slider = $('relief-opacity');
    if (slider) {
      slider.addEventListener('input', function () {
        var v = vec();
        v.reliefOpacity = Math.min(1, Math.max(0, Number(slider.value)));
        var val = $('relief-opacity-val');
        if (val) val.textContent = v.reliefOpacity.toFixed(2);
        if (mapOk() && map().getLayer(RELIEF_ID)) {
          map().setPaintProperty(RELIEF_ID, 'color-relief-opacity', v.reliefOpacity);
        }
        schedulePersist();
      });
      slider.addEventListener('change', flushPersist);
    }

    var resetBtn = $('btn-vector-reset');
    if (resetBtn) {
      resetBtn.addEventListener('click', function () {
        var v = vec();
        v.paint = null;
        v.elevStops = null;
        pendingKeys = {};
        syncUi();
        applyToMap();
        ctx.persist();
        ctx.toast('配色已回到当前皮肤与默认色阶');
      });
    }

    function destroy() {
      destroyed = true;
      if (rafId) {
        if (typeof root.cancelAnimationFrame === 'function') root.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (persistTimer) {
        var clrT = root.clearTimeout || clearTimeout;
        clrT(persistTimer);
        persistTimer = 0;
      }
      pendingKeys = {};
      pendingStops = false;
    }

    return { syncUi: syncUi, applyToMap: applyToMap, effectivePaint: paintNow, destroy: destroy };
  }

  // 透传 mapstage-look.js 纯函数以保持 100% 向后兼容
  return {
    SKIP_COLOR_KEYS: look.SKIP_COLOR_KEYS,
    RELIEF_ID: look.RELIEF_ID,
    BASEMAP_STYLES: look.BASEMAP_STYLES,
    LIGHT_IDS: look.LIGHT_IDS,
    lightsParts: look.lightsParts,
    NIGHT_LAYER_ID: look.NIGHT_LAYER_ID,
    NIGHT_SOURCE_ID: look.NIGHT_SOURCE_ID,
    nightLayerSpec: look.nightLayerSpec,
    equirectToMercator: look.equirectToMercator,
    glowOpacity: look.glowOpacity,
    resolveNightConfig: look.resolveNightConfig,
    mercatorRowLat: look.mercatorRowLat,
    equirectRowForLat: look.equirectRowForLat,
    nightSourceSpec: look.nightSourceSpec,
    applyBasemapParams: look.applyBasemapParams,
    effectivePaint: look.effectivePaint,
    effectiveStops: look.effectiveStops,
    colorRows: look.colorRows,
    baseParts: look.baseParts,
    mount: mount,
  };
});
