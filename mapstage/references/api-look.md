# 运行时 API · 底图

底图层三个全局：`MapStageLook`（`tuner/assets/mapstage-look.js`，底图样式、夜光、外观解析与对比度判定，纯 UMD 无 DOM）、`AntiqueVectorPaint`（现代别名 `MapStageVectorPaint`，`tuner/assets/vector-paint.js`，古卷矢量底图的皮肤与图层）和 `AntiqueMapFx`（现代别名 `MapStageFx`，`tuner/assets/map-fx.js`，建图、地形、等 idle、预缓存）。做视频或游戏一般用不到它们，`MapStage.mount` / `MapStageBoard.create` 已经包好；需要细调底图时再直接用。

## MapStageLook {#mapstagelook}

纯逻辑模块（`tuner/assets/mapstage-look.js`），由叙事运行时（`mapstage-story.js`）与 Studio 配色面板（`tuner-vector.js`）共同依赖；`AntiqueTunerVector` 为保持兼容仍原样重导出其中全部纯函数。

| 导出 | 说明 |
|---|---|
| `BASEMAP_STYLES` / `BASEMAP_IDS` | 8 套 Studio 底图样式表（含 `satellite`）及 7 个叙事可用底图 id（不含卫星） |
| `SAT_HILLSHADE` / `NIGHT_LIGHT_BOUNDS` | 卫星同款山影常量、默认 GeoNames 夜光图范围 `[60, -2, 150, 56]` |
| `resolveLook(preset, story)` / `applyLookToStyle(style, look, opts)` | 解析 preset + story 外观并写进 `buildStyle` 产物（隐藏水系直接用 `VP.WATER_LAYER_IDS`） |
| `findSkin(vpOrId, id?)` / `effectivePaint(VP, vector, skinId)` / `colorRows(VP)` | 皮肤查找、生效配色与调色行 |
| `baseParts(VP, tileCfg, params)` / `lightsParts(VP, params)` / `applyBasemapParams(params, id)` | 构造海拔设色 / 地表 / 夜景矢量灯光图层，或把底图样式写入 Studio params |
| `resolveNightConfig(input)` / `nightSpec(input, base)` / `prepareNight(input, base)` | 夜光配置解析、同步数据源与浏览器等经纬重投影（`mercatorRowLat` / `equirectRowForLat` / `equirectToMercator`） |
| `luminance(color)` / `contrastRatio(a, b)` / `tenDashColor(lookOrDark)` | WCAG 相对亮度（支持 `#rgb` / `#rrggbb` / `rgb()` / `rgba()`）、对比度与十段线自动选色 |

## AntiqueVectorPaint

同时暴露现代别名 `window.MapStageVectorPaint`（Node 下 `require('./vector-paint.js')`）。

### AntiqueVectorPaint.SKINS {#antiquevectorpaint-skins}

五套皮肤，每套 `{ id, label, blurb, paint, css }`：`paint` 是矢量图层配色，`css` 是画布调色（sepia、饱和度、暖色叠层）。

| id | 名称 |
|---|---|
| `parchment` | 宣纸古卷（默认） |
| `aged` | 陈旧羊皮 |
| `ink` | 墨色山水 |
| `silk` | 绢本重彩 |
| `night` | 暗夜星图 |

```js
AntiqueVectorPaint.SKINS.map((s) => s.id);   // ['parchment', 'aged', 'ink', 'silk', 'night']
```

在 story 里用 `look.skin` 选皮肤；不用 story 时交给 [MapStage.buildStyle](api-story.md#mapstage-buildstyle) 的 `skin`。

### AntiqueVectorPaint.applyVectorPaint(map, paint, keys) {#antiquevectorpaint-applyvectorpaint}

只改矢量图层的颜色，不重建 style、不重新加载瓦片。`keys` 给颜色字段名数组时只改这几项。返回规范化后的完整配色。画布调色（`css`）不在这里改。

```js
const ink = AntiqueVectorPaint.SKINS.find((s) => s.id === 'ink');
AntiqueVectorPaint.applyVectorPaint(map, ink.paint);
```

### AntiqueVectorPaint.setHillshade(map, on) {#antiquevectorpaint-sethillshade}

山影开关。

### AntiqueVectorPaint.setRoads(map, on) {#antiquevectorpaint-setroads}

道路开关（OpenMapTiles `transportation` 全部图层）。历史题材一般关掉现代道路。

### AntiqueVectorPaint.setLandcover(map, on) {#antiquevectorpaint-setlandcover}

植被、农田、沙地等地表图层开关（远景地表改由海拔设色 `vl-relief` 承担，`setFarLandcover` 仅保留为空数据源兼容桩）。

### AntiqueVectorPaint.setBuildingExtrusion(map, on) {#antiquevectorpaint-setbuildingextrusion}

建筑拉伸（近景用），打开时隐藏平面建筑。

### AntiqueVectorPaint.buildStyle(opts) {#antiquevectorpaint-buildstyle}

底层的完整 style 生成器：`{ paint, tileConfig, contourTiles }`。**含境界线图层**，视频和公开页面请用 [MapStage.buildStyle](api-story.md#mapstage-buildstyle)，它会删掉境界线、去雾。

### AntiqueVectorPaint.overlayParts(opts) {#antiquevectorpaint-overlayparts}

只取水系 / 道路图层（`opts.groups: ['water', 'roads']`），叠到卫星图等其它底图上。返回 `sourceId` / `source` / `layers` / `ids` 字段，自己 `addSource` + `addLayer`。

### 常量 {#antiquevectorpaint-constants}

| 常量 | 说明 |
|---|---|
| `DEM_PRESETS` | `mapterhorn`（默认）/ `terrarium` 两套 DEM |
| `WATER_LAYER_IDS` / `ROAD_LAYER_IDS` / `LANDCOVER_NATIVE_IDS` | 各组矢量图层 id 列表 |
| `VIEW_RELIEF` | 祁连山前，看得出地形网格的机位 |
| `GLYPHS_URL` | 字体地址 |
| `TERRAIN_EXAGGERATION` / `TERRAIN_REAL_EXAGGERATION` | 默认夸张 / 真实海拔 |

## AntiqueMapFx

同时暴露现代别名 `window.MapStageFx`（Node 下 `require('./map-fx.js')`）。

### AntiqueMapFx.setTerrainEx(map, sourceId, ex, view) {#antiquemapfx-setterrainex}

设置地形夸张。会量化（避免每帧微小变化触发重算），值没变就跳过；默认按 zoom / pitch 自动限额（zoom ≥ 8 或 pitch ≥ 50 时不超过 0.8，zoom ≥ 6 时不超过 1.2），`view.budget: false` 关闭限额。`sourceId` 用 `'terrain'`（MapStage 底图的地形源）。

```js
AntiqueMapFx.setTerrainEx(map, 'terrain', 1.6, { budget: false });
```

### AntiqueMapFx.waitIdle(map, opts) {#antiquemapfx-waitidle}

等地图 idle（瓦片加载完）。`opts.timeoutMs` 默认 12000，超时 resolve `{ ok: false }` 并告警，不会永远挂住；`opts.force` 即使当前已就绪也再等一轮。

### AntiqueMapFx.precacheViewports(map, cameras, opts) {#antiquemapfx-precacheviewports}

逐个 `jumpTo` + `waitIdle`，把要录的机位提前走一遍。`opts.restore`（默认 `true`）结束后回到原机位。返回 `Promise<{ count, restored }>`。`stage.precache()` 就是用它。

### AntiqueMapFx.jumpTo(map, camera) {#antiquemapfx-jumpto}

`{ center, zoom, pitch, bearing }` → `map.jumpTo`，缺的字段不动。`cameraToOpts(camera)` 只做转换。

### AntiqueMapFx.readView(map) {#antiquemapfx-readview}

读当前机位 `{ center, zoom, pitch, bearing }`，可以直接贴进 story 的 `shots`。

```js
copy(JSON.stringify(AntiqueMapFx.readView(stage.map)));
```

### AntiqueMapFx.createMap(maplibregl, opts) {#antiquemapfx-createmap}

调参台用的建图函数：`{ container, style, camera, mode, terrain }`（浅拷贝传入的 `style`，不原地修改调用方对象）。`mode: 'record'` 时 `pixelRatio: 1`、关淡入。一般用 `MapStage.mount` 就够了。

### 只给交互预览用 {#antiquemapfx-preview-only}

`easeToCamera`、`setMotionLod`（运动时降级，支持可选 `opts.l3LayerId`）、`terrainRise`（地形升起动画）是调参台交互用的，**录制路径禁止**：它们依赖真实时间，逐帧不可复现。录制只用 `seek(t)` / `jumpTo`。
