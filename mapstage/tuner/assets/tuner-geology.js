/**
 * MapStage Studio「地质」建模面板（#sec-geology）。
 *
 * 负责将 MapStageGeology / MapStageGeologyGL 接入 Studio 地图：
 * - 四套中国典型地质构造模板 + 一键套用「拆出」当前选中区域轮廓
 * - 实时调节剖切、方位角、掀盖、顶盖透明度、爆裂、垂向夸张、顶面模式、断层面、钻孔柱
 * - 地层序编辑器（增删、改名/岩性/厚度/颜色、显隐/高亮/排序）
 * - 地质构造事件编辑器（褶皱 / 逆断层 / 正断层 / 盆地 / 侵入体 / 不整合）
 * - 钻孔 CSV/JSON 与地表断层/露头 GeoJSON 粘贴导入
 * - 一键复制 / 下载 geology.json 与 story.geology 时间轴片段
 *
 * Browser: window.AntiqueTunerGeology (and window.MapStageTunerGeology)
 * Node:    module.exports
 */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) {
    root.AntiqueTunerGeology = api;
    root.MapStageTunerGeology = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  function getGeo() {
    if (root && root.MapStageGeology) return root.MapStageGeology;
    if (typeof module === 'object' && module.exports && typeof require === 'function') {
      return require('./mapstage-geology.js');
    }
    return null;
  }

  function getGeoGL() {
    if (root && root.MapStageGeologyGL) return root.MapStageGeologyGL;
    return null;
  }

  function clone(v) {
    return JSON.parse(JSON.stringify(v));
  }

  var EVENT_LABELS = {
    fold: '褶皱',
    fault: '断层',
    basin: '盆地/穹窿',
    intrusion: '侵入体',
    unconformity: '不整合',
    tilt: '倾伏',
  };

  /**
   * 为指定区域构造一个带默认几何参数的构造事件（纯函数，便于单测）。
   */
  function createDefaultEvent(type, region, index) {
    var Geo = getGeo();
    var resolved = Geo ? Geo.resolveRegion(region) : { center: [104, 35.5], bbox: [102, 34, 106, 37] };
    var cx = resolved.center[0];
    var cy = resolved.center[1];
    var dx = (resolved.bbox[2] - resolved.bbox[0]) * 0.28;
    var dy = (resolved.bbox[3] - resolved.bbox[1]) * 0.22;
    var suffix = String(index || 1);
    if (type === 'fold') {
      return {
        id: 'fold-' + suffix,
        type: 'fold',
        name: '背斜褶皱 ' + suffix,
        azimuth: 115,
        wavelengthKm: 55,
        amplitude: 900,
        asymmetry: 0.25,
        phase: 0,
      };
    }
    if (type === 'fault') {
      return {
        id: 'fault-' + suffix,
        type: 'fault',
        name: '逆冲断层 ' + suffix,
        kind: 'reverse',
        line: [[cx - dx, cy + dy * 0.5], [cx, cy], [cx + dx, cy - dy * 0.5]],
        dip: 42,
        dipSide: 'south',
        throw: 1400,
        dragKm: 16,
      };
    }
    if (type === 'intrusion') {
      return {
        id: 'intrusion-' + suffix,
        type: 'intrusion',
        name: '花岗岩岩株 ' + suffix,
        center: [Number((cx - dx * 0.25).toFixed(3)), Number((cy - dy * 0.15).toFixed(3))],
        radiusKm: [20, 14],
        topElevation: -400,
        lithology: 'granite',
        color: '#c48374',
      };
    }
    if (type === 'basin') {
      return {
        id: 'basin-' + suffix,
        type: 'basin',
        name: '沉积凹陷 ' + suffix,
        center: [Number(cx.toFixed(3)), Number(cy.toFixed(3))],
        radiusKm: [45, 32],
        depth: -1100,
      };
    }
    return {
      id: 'tilt-' + suffix,
      type: 'tilt',
      name: '单斜倾伏 ' + suffix,
      azimuth: 30,
      dip: 4,
    };
  }

  /**
   * 将当前拆出区域 id 写入 geology.json 副本的 region 字段（纯函数）。
   */
  function applyIsolateRegionToModel(spec, regionId) {
    if (!spec || !regionId) return null;
    var Geo = getGeo();
    var next = clone(spec);
    next.region = {
      kind: 'region',
      regionId: String(regionId),
      baseElevation: (spec.region && spec.region.baseElevation != null) ? spec.region.baseElevation : -4500,
    };
    if (spec.region && spec.region.datumElevation != null) {
      next.region.datumElevation = spec.region.datumElevation;
    }
    // 校验 regionId 在 REGION_ISOLATE_DATA 中可解析
    if (Geo) Geo.resolveRegion(next.region);
    delete next.camera;
    return next;
  }

  /**
   * 导出可直接粘贴进 story.json 的 story.geology 片段（纯函数）。
   */
  function buildStorySnippet(spec, state) {
    var st = state || {};
    var cleanSpec = clone(spec);
    return {
      geology: {
        model: cleanSpec,
        initial: {
          slice: Number((st.slice || 0).toFixed(3)),
          sliceAzimuth: Math.round(st.sliceAzimuth != null ? st.sliceAzimuth : 35),
          lidLift: Math.round(st.lidLift || 0),
          lidOpacity: Number((st.lidOpacity != null ? st.lidOpacity : 0.92).toFixed(2)),
          explode: Number((st.explode || 0).toFixed(2)),
          verticalScale: Number((st.verticalScale != null ? st.verticalScale : 7.0).toFixed(2)),
          surfaceMode: st.surfaceMode || 'blend',
          showFaults: st.showFaults !== false,
          showBoreholes: st.showBoreholes !== false,
          ghostCutHalf: st.ghostCutHalf !== false,
        },
        keyframes: [
          { t: 0, slice: 0, lidLift: 0, explode: 0 },
          {
            t: 5,
            slice: Number(Math.max(0.45, st.slice || 0.5).toFixed(2)),
            lidLift: Math.round(st.lidLift || 0),
            explode: 0,
            ease: 'smooth',
          },
          {
            t: 10,
            slice: Number(Math.max(0.5, st.slice || 0.55).toFixed(2)),
            lidLift: Math.round(Math.max(1800, st.lidLift || 1800)),
            explode: Number(Math.max(0.3, st.explode || 0.3).toFixed(2)),
            ease: 'smooth',
          },
        ],
      },
    };
  }

  function copyText(doc, text, toast, msg) {
    if (root && root.navigator && root.navigator.clipboard && typeof root.navigator.clipboard.writeText === 'function') {
      root.navigator.clipboard.writeText(text).then(function () {
        if (toast) toast(msg);
      }, function () {
        fallbackCopy(doc, text, toast, msg);
      });
    } else {
      fallbackCopy(doc, text, toast, msg);
    }
  }

  function fallbackCopy(doc, text, toast, msg) {
    var ta = doc.createElement('textarea');
    ta.value = text;
    doc.body.appendChild(ta);
    ta.select();
    try { doc.execCommand('copy'); } catch (e) { /* ignore */ }
    doc.body.removeChild(ta);
    if (toast) toast(msg);
  }

  function create(ctx) {
    var doc = (ctx && ctx.doc) || root.document;
    var Geo = getGeo();
    var GeoGL = getGeoGL();
    var toast = (ctx && ctx.toast) || function () {};
    var $ = function (id) { return doc ? doc.getElementById(id) : null; };

    var enabled = false;
    var activeSpec = Geo ? Geo.getTemplate('hexi-qilian') : null;
    var activeState = {
      slice: 0.28,
      sliceAzimuth: 35,
      lidLift: 0,
      lidOpacity: 0.92,
      explode: 0,
      verticalScale: 7.0,
      surfaceMode: 'blend',
      showFaults: true,
      showBoreholes: true,
      ghostCutHalf: true,
      highlightLayer: null,
      hiddenLayers: [],
    };
    var geoCtrl = null;
    var offPick = null;
    var lastPick = null;

    function map() { return ctx && typeof ctx.map === 'function' ? ctx.map() : null; }
    function isReady() { return !!(ctx && typeof ctx.isReady === 'function' && ctx.isReady()); }

    function setToggleEl(el, on) {
      if (!el) return;
      el.classList.toggle('active', !!on);
      el.setAttribute('aria-pressed', on ? 'true' : 'false');
    }

    function updatePickReadout(hit) {
      lastPick = hit || null;
      var box = $('geo-pick-readout');
      if (!box) return;
      box.textContent = '';
      if (!enabled) {
        box.textContent = '开启三维地质块后，点击侧壁或剖切面可查询岩性、年代与埋深。';
        return;
      }
      if (!hit) {
        box.textContent = '提示：点击三维岩块或剖切面读取地层信息。';
        return;
      }
      var title = hit.kind === 'intrusion'
        ? (hit.name || '侵入体') + ' (' + (hit.lithologyLabel || hit.lithology) + ')'
        : (hit.name || hit.layer || '基底') + (hit.age ? ' · ' + hit.age : '');
      var parts = [
        title,
        '高程 ' + Math.round(hit.elevation) + 'm',
        '埋深 ' + Math.max(0, Math.round(hit.depth)) + 'm',
      ];
      if (hit.fault) parts.push('断层带 ' + hit.fault.name);
      box.textContent = parts.join(' ｜ ');
    }

    function ensureAttached() {
      if (!enabled || !activeSpec || !Geo || !GeoGL) return;
      var m = map();
      if (!m || !isReady()) return;
      if (geoCtrl) {
        geoCtrl.setModel(activeSpec, { state: activeState });
        return;
      }
      geoCtrl = GeoGL.attach(m, activeSpec, { state: activeState });
      offPick = geoCtrl.on('pick', function (hit) {
        updatePickReadout(hit);
        if (hit && hit.kind === 'stratum' && hit.layer) {
          activeState.highlightLayer = activeState.highlightLayer === hit.layer ? null : hit.layer;
          geoCtrl.highlightLayer(activeState.highlightLayer);
          renderStrataEditor();
        }
      });
    }

    function detach() {
      if (offPick) { offPick(); offPick = null; }
      if (geoCtrl) {
        geoCtrl.destroy();
        geoCtrl = null;
      }
      updatePickReadout(null);
    }

    function syncModelToGl() {
      if (!enabled || !geoCtrl) return;
      try {
        Geo.validateGeology(activeSpec);
        geoCtrl.setModel(activeSpec, { state: activeState });
      } catch (e) {
        toast('模型校验未通过：' + e.message);
      }
    }

    function syncStateToGl() {
      if (enabled && geoCtrl) geoCtrl.setState(activeState);
    }

    function syncControlsUi() {
      setToggleEl($('btn-geo-enable'), enabled);
      setToggleEl($('geo-faults'), activeState.showFaults);
      setToggleEl($('geo-boreholes'), activeState.showBoreholes);
      setToggleEl($('geo-ghost'), activeState.ghostCutHalf);

      var setRange = function (id, val, fmt) {
        var el = $(id);
        var out = $(id + '-val');
        if (el) el.value = String(val);
        if (out) out.textContent = fmt(val);
      };
      setRange('geo-slice', activeState.slice, function (v) { return Math.round(v * 100) + '%'; });
      setRange('geo-azimuth', activeState.sliceAzimuth, function (v) { return Math.round(v) + '°'; });
      setRange('geo-lid-lift', activeState.lidLift, function (v) { return Math.round(v) + 'm'; });
      setRange('geo-lid-opacity', activeState.lidOpacity, function (v) { return Math.round(v * 100) + '%'; });
      setRange('geo-explode', activeState.explode, function (v) { return Math.round(v * 100) + '%'; });
      setRange('geo-vscale', activeState.verticalScale, function (v) { return Number(v).toFixed(1) + 'x'; });

      var modeEl = $('geo-surface-mode');
      if (modeEl) modeEl.value = activeState.surfaceMode;
      var tplEl = $('geo-template');
      if (tplEl && activeSpec && activeSpec.id) {
        var hasOpt = Array.prototype.some.call(tplEl.options, function (o) { return o.value === activeSpec.id; });
        if (hasOpt) tplEl.value = activeSpec.id;
      }
      updatePickReadout(lastPick);
    }

    function renderStrataEditor() {
      var host = $('geo-strata-list');
      if (!host || !activeSpec || !Geo) return;
      host.textContent = '';
      var hiddenSet = {};
      (activeState.hiddenLayers || []).forEach(function (id) { hiddenSet[id] = true; });
      var lithoList = Array.isArray(Geo.LITHOLOGIES) ? Geo.LITHOLOGIES : [];

      activeSpec.strata.forEach(function (s, idx) {
        var row = doc.createElement('div');
        row.className = 'geo-stratum-row' + (activeState.highlightLayer === s.id ? ' hi' : '');

        var vis = doc.createElement('input');
        vis.type = 'checkbox';
        vis.checked = !hiddenSet[s.id];
        vis.title = '显示 / 隐藏此层';
        vis.setAttribute('aria-label', '显示 ' + s.name);
        vis.addEventListener('change', function () {
          var next = (activeState.hiddenLayers || []).filter(function (x) { return x !== s.id; });
          if (!vis.checked) next.push(s.id);
          activeState.hiddenLayers = next;
          syncStateToGl();
        });

        var color = doc.createElement('input');
        color.type = 'color';
        color.value = s.color || '#c8b288';
        color.title = '岩层颜色';
        color.addEventListener('input', function () {
          s.color = color.value;
          syncModelToGl();
        });

        var nameIn = doc.createElement('input');
        nameIn.type = 'text';
        nameIn.className = 'geo-in-name';
        nameIn.value = s.name || '';
        nameIn.title = '地层名称';
        nameIn.addEventListener('change', function () {
          s.name = nameIn.value.trim() || s.id;
          syncModelToGl();
        });

        var lithoSel = doc.createElement('select');
        lithoSel.className = 'geo-in-litho';
        lithoSel.title = '岩性纹样';
        lithoList.forEach(function (item) {
          var opt = doc.createElement('option');
          opt.value = item.id;
          opt.textContent = item.label;
          if (s.lithology === item.id) opt.selected = true;
          lithoSel.appendChild(opt);
        });
        lithoSel.addEventListener('change', function () {
          s.lithology = lithoSel.value;
          syncModelToGl();
        });

        var thick = doc.createElement('input');
        thick.type = 'number';
        thick.className = 'geo-in-thick';
        thick.min = '50';
        thick.max = '12000';
        thick.step = '50';
        thick.value = String(Math.round(s.thickness || 500));
        thick.title = '厚度 (m)';
        thick.addEventListener('change', function () {
          var v = Number(thick.value);
          if (isFinite(v) && v >= 50) {
            s.thickness = v;
            syncModelToGl();
          }
        });

        var hiBtn = doc.createElement('button');
        hiBtn.type = 'button';
        hiBtn.className = 'btn mini' + (activeState.highlightLayer === s.id ? ' active' : '');
        hiBtn.textContent = '亮';
        hiBtn.title = '高亮此地层';
        hiBtn.addEventListener('click', function () {
          activeState.highlightLayer = activeState.highlightLayer === s.id ? null : s.id;
          syncStateToGl();
          renderStrataEditor();
        });

        var delBtn = doc.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn mini danger';
        delBtn.textContent = '×';
        delBtn.title = '删除地层';
        delBtn.disabled = activeSpec.strata.length <= 1;
        delBtn.addEventListener('click', function () {
          if (activeSpec.strata.length <= 1) return;
          activeSpec.strata.splice(idx, 1);
          if (activeState.highlightLayer === s.id) activeState.highlightLayer = null;
          renderStrataEditor();
          syncModelToGl();
        });

        row.append(vis, color, nameIn, lithoSel, thick, hiBtn, delBtn);
        host.appendChild(row);
      });
    }

    function renderEventsEditor() {
      var host = $('geo-events-list');
      if (!host || !activeSpec) return;
      host.textContent = '';
      var events = activeSpec.events || [];
      if (!events.length) {
        var empty = doc.createElement('p');
        empty.className = 'hint';
        empty.textContent = '暂无构造事件（当前为水平层状沉积）。可点击下方按钮添加褶皱、断层、侵入体或盆地。';
        host.appendChild(empty);
        return;
      }

      events.forEach(function (ev, idx) {
        var card = doc.createElement('div');
        card.className = 'geo-event-row';

        var top = doc.createElement('div');
        top.className = 'geo-event-head';

        var enCb = doc.createElement('input');
        enCb.type = 'checkbox';
        enCb.checked = ev.enabled !== false;
        enCb.title = '启用 / 暂停该构造事件';
        enCb.addEventListener('change', function () {
          ev.enabled = enCb.checked;
          syncModelToGl();
        });

        var badge = doc.createElement('span');
        badge.className = 'geo-ev-badge';
        badge.textContent = EVENT_LABELS[ev.type] || ev.type;

        var title = doc.createElement('span');
        title.className = 'geo-ev-name';
        title.textContent = ev.name || ev.id || ('事件 ' + (idx + 1));

        var del = doc.createElement('button');
        del.type = 'button';
        del.className = 'btn mini danger';
        del.textContent = '删';
        del.addEventListener('click', function () {
          activeSpec.events.splice(idx, 1);
          renderEventsEditor();
          syncModelToGl();
        });

        top.append(enCb, badge, title, del);
        card.appendChild(top);

        // 根据事件类型提供一个直观主参数滑块
        var paramSpec = null;
        if (ev.type === 'fold') paramSpec = { key: 'amplitude', label: '褶皱幅值', min: 100, max: 3200, step: 50, unit: 'm' };
        else if (ev.type === 'fault') paramSpec = { key: 'throw', label: '断距', min: 100, max: 4000, step: 50, unit: 'm' };
        else if (ev.type === 'basin') paramSpec = { key: 'depth', label: '凹陷/隆起', min: -3000, max: 3500, step: 50, unit: 'm' };
        else if (ev.type === 'intrusion') paramSpec = { key: 'topElevation', label: '顶高程', min: -3500, max: 2500, step: 100, unit: 'm' };
        else if (ev.type === 'unconformity') paramSpec = { key: 'elevation', label: '侵蚀面', min: -2500, max: 2500, step: 100, unit: 'm' };
        else if (ev.type === 'tilt') paramSpec = { key: 'dip', label: '倾角', min: 0, max: 25, step: 0.5, unit: '°' };

        if (paramSpec) {
          var sub = doc.createElement('div');
          sub.className = 'geo-event-slider';
          var lbl = doc.createElement('span');
          lbl.textContent = paramSpec.label;
          var rng = doc.createElement('input');
          rng.type = 'range';
          rng.min = String(paramSpec.min);
          rng.max = String(paramSpec.max);
          rng.step = String(paramSpec.step);
          rng.value = String(ev[paramSpec.key] != null ? ev[paramSpec.key] : 0);
          var val = doc.createElement('span');
          val.className = 'val';
          val.textContent = rng.value + paramSpec.unit;
          rng.addEventListener('input', function () {
            ev[paramSpec.key] = Number(rng.value);
            val.textContent = rng.value + paramSpec.unit;
            syncModelToGl();
          });
          sub.append(lbl, rng, val);
          card.appendChild(sub);
        }

        host.appendChild(card);
      });
    }

    function loadTemplate(id, opts) {
      if (!Geo) return;
      var tpl = Geo.getTemplate(id);
      if (!tpl) return;
      activeSpec = tpl;
      activeState.highlightLayer = null;
      activeState.hiddenLayers = [];
      if (tpl.region && tpl.region.verticalScale != null) activeState.verticalScale = tpl.region.verticalScale;
      if (tpl.style && tpl.style.surfaceMode) activeState.surfaceMode = tpl.style.surfaceMode;
      syncControlsUi();
      renderStrataEditor();
      renderEventsEditor();
      if (enabled) {
        ensureAttached();
        if (opts && opts.fit && geoCtrl) geoCtrl.fit({ duration: 650 });
      }
    }

    function setEnabled(on, opts) {
      enabled = !!on;
      setToggleEl($('btn-geo-enable'), enabled);
      if (enabled) {
        ensureAttached();
        if (opts && opts.fit && geoCtrl) geoCtrl.fit({ duration: 650 });
        toast('三维地质块已开启');
      } else {
        detach();
        toast('三维地质块已关闭');
      }
      updatePickReadout(null);
    }

    function bindControls() {
      if (!doc || !Geo) return;

      var tplSel = $('geo-template');
      if (tplSel) {
        tplSel.textContent = '';
        Geo.listTemplates().forEach(function (t) {
          var opt = doc.createElement('option');
          opt.value = t.id;
          opt.textContent = t.title;
          tplSel.appendChild(opt);
        });
        tplSel.addEventListener('change', function () {
          loadTemplate(tplSel.value, { fit: enabled });
          if (enabled) toast('已切换构造模板：' + activeSpec.title);
        });
      }

      var enBtn = $('btn-geo-enable');
      if (enBtn) {
        enBtn.addEventListener('click', function () {
          setEnabled(!enabled, { fit: !enabled });
        });
      }

      var fitBtn = $('btn-geo-fit');
      if (fitBtn) {
        fitBtn.addEventListener('click', function () {
          if (!enabled) setEnabled(true, { fit: true });
          else if (geoCtrl) geoCtrl.fit({ duration: 600 });
        });
      }

      var useIsoBtn = $('btn-geo-use-isolate');
      if (useIsoBtn) {
        useIsoBtn.addEventListener('click', function () {
          var p = ctx && typeof ctx.params === 'function' ? ctx.params() : null;
          var regionId = p && p.ui && p.ui.regionIsolateId;
          if (!regionId) {
            toast('请先在「拆出」面板选择一个省/市区域');
            return;
          }
          try {
            var next = applyIsolateRegionToModel(activeSpec, regionId);
            activeSpec = next;
            if (!enabled) setEnabled(true, { fit: true });
            else {
              syncModelToGl();
              if (geoCtrl) geoCtrl.fit({ duration: 650 });
            }
            toast('已套用「拆出」区域轮廓：' + regionId);
          } catch (e) {
            toast('无法套用区域轮廓：' + e.message);
          }
        });
      }

      var bindRange = function (id, key, fmt) {
        var el = $(id);
        var out = $(id + '-val');
        if (!el) return;
        el.addEventListener('input', function () {
          var v = Number(el.value);
          activeState[key] = v;
          if (out) out.textContent = fmt(v);
          syncStateToGl();
        });
      };
      bindRange('geo-slice', 'slice', function (v) { return Math.round(v * 100) + '%'; });
      bindRange('geo-azimuth', 'sliceAzimuth', function (v) { return Math.round(v) + '°'; });
      bindRange('geo-lid-lift', 'lidLift', function (v) { return Math.round(v) + 'm'; });
      bindRange('geo-lid-opacity', 'lidOpacity', function (v) { return Math.round(v * 100) + '%'; });
      bindRange('geo-explode', 'explode', function (v) { return Math.round(v * 100) + '%'; });
      bindRange('geo-vscale', 'verticalScale', function (v) { return Number(v).toFixed(1) + 'x'; });

      var modeEl = $('geo-surface-mode');
      if (modeEl) {
        modeEl.addEventListener('change', function () {
          activeState.surfaceMode = modeEl.value;
          syncStateToGl();
        });
      }

      var bindToggle = function (id, key) {
        var el = $(id);
        if (!el) return;
        el.addEventListener('click', function () {
          activeState[key] = !activeState[key];
          setToggleEl(el, activeState[key]);
          syncStateToGl();
        });
      };
      bindToggle('geo-faults', 'showFaults');
      bindToggle('geo-boreholes', 'showBoreholes');
      bindToggle('geo-ghost', 'ghostCutHalf');

      var addStratumBtn = $('btn-geo-add-stratum');
      if (addStratumBtn) {
        addStratumBtn.addEventListener('click', function () {
          if (activeSpec.strata.length >= Geo.MAX_STRATA) {
            toast('地层数量已达上限（' + Geo.MAX_STRATA + ' 层）');
            return;
          }
          var n = activeSpec.strata.length + 1;
          activeSpec.strata.push({
            id: 'layer-' + n,
            name: '新增岩层 ' + n,
            age: 'Mz',
            lithology: 'sandstone',
            color: '#c9a675',
            thickness: 700,
          });
          renderStrataEditor();
          syncModelToGl();
        });
      }

      doc.querySelectorAll('[data-geo-add-ev]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          activeSpec.events = activeSpec.events || [];
          if (activeSpec.events.length >= Geo.MAX_EVENTS) {
            toast('构造事件数量已达上限（' + Geo.MAX_EVENTS + ' 个）');
            return;
          }
          var ev = createDefaultEvent(btn.getAttribute('data-geo-add-ev'), activeSpec.region, activeSpec.events.length + 1);
          activeSpec.events.push(ev);
          renderEventsEditor();
          syncModelToGl();
        });
      });

      var importBhBtn = $('btn-geo-import-bh');
      if (importBhBtn) {
        importBhBtn.addEventListener('click', function () {
          var ta = $('geo-import-text');
          var raw = ta ? ta.value.trim() : '';
          if (!raw) { toast('请先粘贴钻孔 CSV 或 JSON'); return; }
          try {
            var boreholes = Geo.parseBoreholes(raw);
            if (!boreholes.length) throw new Error('未解析出有效钻孔');
            activeSpec.sources = Object.assign({}, activeSpec.sources, { boreholes: boreholes });
            activeState.showBoreholes = true;
            setToggleEl($('geo-boreholes'), true);
            syncModelToGl();
            toast('已导入 ' + boreholes.length + ' 口钻孔并更新 3D 残差场');
          } catch (e) {
            toast('钻孔导入失败：' + e.message);
          }
        });
      }

      var importGjBtn = $('btn-geo-import-gj');
      if (importGjBtn) {
        importGjBtn.addEventListener('click', function () {
          var ta = $('geo-import-text');
          var raw = ta ? ta.value.trim() : '';
          if (!raw) { toast('请先粘贴地表断层 / 露头 GeoJSON'); return; }
          try {
            var parsed = Geo.fromSurfaceGeoJSON(JSON.parse(raw));
            var faults = parsed.faults || [];
            activeSpec.events = activeSpec.events || [];
            faults.forEach(function (ev) {
              if (activeSpec.events.length < Geo.MAX_EVENTS) activeSpec.events.push(ev);
            });
            renderEventsEditor();
            syncModelToGl();
            toast('已导入 ' + faults.length + ' 条 GeoJSON 断层事件');
          } catch (e) {
            toast('GeoJSON 导入失败：' + e.message);
          }
        });
      }

      var clearSrcBtn = $('btn-geo-clear-src');
      if (clearSrcBtn) {
        clearSrcBtn.addEventListener('click', function () {
          if (activeSpec.sources) delete activeSpec.sources.boreholes;
          syncModelToGl();
          toast('已清空实测钻孔数据');
        });
      }

      var copyGeoBtn = $('btn-geo-copy');
      if (copyGeoBtn) {
        copyGeoBtn.addEventListener('click', function () {
          copyText(doc, JSON.stringify(activeSpec, null, 2), toast, '已复制 geology.json');
        });
      }

      var downloadGeoBtn = $('btn-geo-download');
      if (downloadGeoBtn) {
        downloadGeoBtn.addEventListener('click', function () {
          var json = JSON.stringify(activeSpec, null, 2);
          var blob = new Blob([json], { type: 'application/json' });
          var url = URL.createObjectURL(blob);
          var a = doc.createElement('a');
          a.href = url;
          a.download = (activeSpec.id || 'geology') + '.geology.json';
          a.click();
          URL.revokeObjectURL(url);
          toast('已下载 geology.json');
        });
      }

      var copyStoryBtn = $('btn-geo-copy-story');
      if (copyStoryBtn) {
        copyStoryBtn.addEventListener('click', function () {
          var snippet = buildStorySnippet(activeSpec, activeState);
          copyText(doc, JSON.stringify(snippet, null, 2), toast, '已复制 story.geology 片段');
        });
      }

      var pasteGeoBtn = $('btn-geo-paste');
      if (pasteGeoBtn) {
        pasteGeoBtn.addEventListener('click', async function () {
          try {
            var text = await root.navigator.clipboard.readText();
            var obj = JSON.parse(text);
            if (obj && obj.geology && obj.geology.model && typeof obj.geology.model === 'object') {
              obj = obj.geology.model;
            }
            Geo.validateGeology(obj);
            activeSpec = obj;
            renderStrataEditor();
            renderEventsEditor();
            if (!enabled) setEnabled(true, { fit: true });
            else {
              syncModelToGl();
              if (geoCtrl) geoCtrl.fit({ duration: 600 });
            }
            toast('已从剪贴板导入 geology.json');
          } catch (e) {
            toast('粘贴 geology.json 失败：' + e.message);
          }
        });
      }

      syncControlsUi();
      renderStrataEditor();
      renderEventsEditor();
    }

    return {
      bindControls: bindControls,
      setEnabled: setEnabled,
      isEnabled: function () { return enabled; },
      loadTemplate: loadTemplate,
      getSpec: function () { return activeSpec; },
      getState: function () { return activeState; },
      getController: function () { return geoCtrl; },
      onMapReady: function () {
        if (enabled) ensureAttached();
      },
      onMapIdle: function () {
        if (enabled && geoCtrl) geoCtrl.refreshTopo();
      },
      destroy: detach,
    };
  }

  return {
    EVENT_LABELS: EVENT_LABELS,
    createDefaultEvent: createDefaultEvent,
    applyIsolateRegionToModel: applyIsolateRegionToModel,
    buildStorySnippet: buildStorySnippet,
    create: create,
  };
});
