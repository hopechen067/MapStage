# 运行时 API

所有核心运行时都是 UMD 脚本：浏览器挂到 `window.*`，Node 下 `module.exports`（纯函数部分可直接用 `node:assert` 单测，包括 `mapstage-look.js`、`mapstage-hosts.js`、`region-isolate.js`、`terrain-island.js`、`han-city-3d.js`）。依赖 MapLibre GL JS **5.6.0**，没有 npm 包、不用构建。

每个函数的签名、参数、返回值和用法分三页写，函数下面列出用到它的示例：

| 页面 | 全局名 | 用来做什么 |
|---|---|---|
| [Story](api-story.md) | `MapStage`、`MapStage.hosts` | 一份 story.json 挂成逐帧可复现的画面：mount / seek / precache / check，校验与合规，路线、镜头与宿主消息协议 |
| [Board](api-board.md) | `MapStageBoard` | 游戏与互动页：城池、连线、点选、行军动画 |
| [地质建模](geology.md) | `MapStageGeology`、`MapStageGeologyGL` | 三维立体地质块、褶皱断层侵入体、动态剖切、掀盖爆裂、钻孔插值与射线拾取 |
| [底图](api-look.md) | `MapStageLook`、`AntiqueVectorPaint`（`MapStageVectorPaint`）、`AntiqueMapFx`（`MapStageFx`） | 底图样式、夜光、皮肤、图层开关、地形夸张、等 idle、预缓存 |

想先看效果，去 [示例库](../site/examples/index.html)：每个功能一个能直接复制运行的页面。

## 全部全局名

| 全局名 | 文件 | 状态 |
|---|---|---|
| `MapStage` | `tuner/assets/mapstage-story.js` | 稳定（P1） |
| `MapStageLook` | `tuner/assets/mapstage-look.js` | 稳定（纯 UMD，无 Studio 面板 DOM） |
| `MapStage.hosts` | `tuner/assets/mapstage-hosts.js` | 稳定（iframe `listen` + 单源 `fingerprint`） |
| `MapStageBoard` | `tuner/assets/mapstage-board.js` | v0，接口名可能微调 |
| `MapStageGeology` | `tuner/assets/mapstage-geology.js` | v1（纯数学/网格/射线拾取 UMD，无 DOM/WebGL） |
| `MapStageGeologyGL` | `tuner/assets/mapstage-geology-gl.js` | v1（WebGL2 Custom Layer，`attach` / `create` 同挂 `MapStageGeology`） |
| `AntiqueVectorPaint` / `MapStageVectorPaint` | `tuner/assets/vector-paint.js` | 稳定（双别名并存） |
| `AntiqueMapFx` / `MapStageFx` | `tuner/assets/map-fx.js` | 稳定（双别名并存） |
| `REGION_ISOLATE` | `tuner/assets/region-isolate.js` | 稳定（UMD） |
| `AntiqueTerrainIsland` | `tuner/assets/terrain-island.js` | 需补丁版 MapLibre（`tuner/vendor/`，UMD） |
| `HanCity3D` | `tuner/assets/han-city-3d.js` | 纯 MapLibre `fill-extrusion` 城池几何（无需 Three.js，UMD） |

## 加载顺序

```html
<link rel="stylesheet" href="https://unpkg.com/maplibre-gl@5.6.0/dist/maplibre-gl.css">
<script src="https://unpkg.com/maplibre-gl@5.6.0/dist/maplibre-gl.js"></script>
<script src="studio/assets/vector-paint.js"></script>    <!-- AntiqueVectorPaint / MapStageVectorPaint -->
<script src="studio/assets/map-fx.js"></script>          <!-- AntiqueMapFx / MapStageFx -->
<script src="studio/assets/mapstage-look.js"></script>   <!-- MapStageLook（用底图样式 / 夜光时推荐预载；不写 mount 也会按需自动加载） -->
<script src="studio/assets/mapstage-story.js"></script>  <!-- MapStage -->
<script src="studio/assets/mapstage-hosts.js"></script>  <!-- MapStage.hosts，只有宿主 iframe 页需要 -->
<script src="studio/assets/mapstage-board.js"></script>  <!-- MapStageBoard，只有游戏页需要 -->
<script src="studio/assets/mapstage-geology.js"></script>    <!-- MapStageGeology，三维地质核心（story.geology 也会按需自动加载） -->
<script src="studio/assets/mapstage-geology-gl.js"></script> <!-- MapStageGeologyGL，WebGL2 三维地质层 -->
```

`studio/` 是官网上调参台的目录，脚本可以直接从官网引用，也可以拷到自己项目里。

## REGION_ISOLATE

区域拆出：把一个国家 / 走廊 / 自定义多边形之外的地方藏起来。

| 函数 | 说明 |
|---|---|
| `listRegions(data)` / `findRegion(data, id)` | 内置轮廓（`region-isolate-data.js`） |
| `narrativeFeature(feature)` | 过滤碎屑环、保留国家完整领土与海南 / 台湾 / 海域岛群 |
| `buildSimpleMaskGeoJSON(feature)` / `buildMaskGeoJSON(feature)` | 世界减多边形的遮罩（地球视角与非岛裁剪回退用；后者为兼容别名） |
| `pointInFeature(lng, lat, feature)` | 点是否在区域内（支持洞） |

平面投影下拆出走地形岛裁剪（补丁版 MapLibre），细节见 [区域拆出](region-isolate.md)。
