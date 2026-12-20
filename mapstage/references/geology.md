# 地质建模 Geology

**MapStage Geology** 在 MapLibre GL JS 5.6.0（原生 WebGL2 Custom Layer，无 Three.js、无打包器、零 npm 运行时依赖）上叠加**三维隐式地质块模型**：真实 DEM 地表起伏 + 多层褶皱、逆/正/走滑断层、岩浆侵入体、不整合面 + 动态剖切、掀盖透视、分层爆裂 + 钻孔 IDW 残差插值 + 三维射线拾取，同时支持**交互网页探索**与 **`story.json` 逐帧确定性视频渲染**。

## 架构与模块

| 模块 | 全局名 | 职责 |
|---|---|---|
| `tuner/assets/mapstage-geology.js` | `MapStageGeology` | 纯数学与数据核心（UMD，无 DOM/WebGL）：Schema 校验、隐式地质场求值、钻孔 IDW 残差场、GeoJSON 断层解析、Sutherland-Hodgman 剖切、三维块体/断层面/钻孔网格生成、射线拾取与时间轴插值 |
| `tuner/assets/mapstage-geology-gl.js` | `MapStageGeologyGL`（并挂接 `MapStageGeology.attach` / `create`） | 原生 WebGL2 Custom Layer：GLSL ES 3.00 隐式地质场实时着色、8 种古卷岩性程序纹理、RGBA8 钻孔残差纹理、顶盖深度预渲染与交互控制器 |
| `tuner/assets/tuner-geology.js` | `AntiqueTunerGeology` | Studio「地质」建模面板（模板切换、拆出轮廓套用、地层与构造编辑器、钻孔/GeoJSON 导入、导出 `geology.json` 与 `story.geology`） |
| `schemas/geology.schema.json` | — | `geology.json` v1 JSON Schema（Draft 2020-12） |

## 典型构造模板 {#templates}

内置四套中国典型地质构造模板，可直接在代码、Studio「地质」面板或 `story.geology.template` 中调用：

| 模板 id | 名称 | 核心构造特征 |
|---|---|---|
| `hexi-qilian` | 河西走廊 · 祁连山前逆冲带 | 祁连山北缘逆冲断层、前陆不对称褶皱、深部花岗岩岩株与 2 口示例钻孔 |
| `sichuan-longmen` | 四川盆地 · 龙门山褶皱逆冲带 | 龙门山映秀—北川高角度逆冲、四川盆地沉降凹陷与多期红层/灰岩层序 |
| `loess-plateau` | 黄土高原 · 塬墚峁地层 | 厚层第四系黄土、新近系红粘土、区域角度不整合面与鄂尔多斯平缓倾伏基底 |
| `north-china-rift` | 华北裂谷 · 地堑正断层 | 太行山前与渤海湾共轭正断层地堑、新生代玄武岩穿刺与巨厚冲积层 |

## 叙事视频集成 `story.geology` {#story}

在 `story.json` 中增加可选的 `geology` 字段，即可由同一时刻 `t` 确定性驱动三维地质块与剖切/掀盖/爆裂动画；`MapStage.mount()` 会按需懒加载 `mapstage-geology.js` 与 `mapstage-geology-gl.js`，并在 `precache()` 阶段冻结 DEM 高程采样，保证正序、倒序与 `seek(t)` 逐帧完全一致：

```json
{
  "geology": {
    "template": "hexi-qilian",
    "initial": { "slice": 0, "sliceAzimuth": 35, "surfaceMode": "blend", "showFaults": true },
    "keyframes": [
      { "t": 0,   "slice": 0,    "lidLift": 0,    "explode": 0 },
      { "t": 5.5, "slice": 0.54, "lidLift": 0,    "explode": 0,    "ease": "smooth" },
      { "t": 8.0, "slice": 0.56, "lidLift": 2400, "lidOpacity": 0.72, "ease": "smooth" },
      { "t": 11,  "slice": 0.56, "lidLift": 2600, "explode": 0.34, "ease": "smooth" }
    ]
  }
}
```

- `model`（字符串路径或内联 `geology.json` 对象）与 `template`（内置模板 id）二选一；
- 在 `site/host.html` 中使用外链 `model: "my-block.geology.json"` 时，宿主会自动将其内容纳入 `fingerprint`，修改地质模型后 `render.mjs` 审批闸门会感知变化；
- 详情参见 [Story 规范 · 地质块](story-spec.md#geology) 与 [geology.schema.json](../schemas/geology.schema.json)。

## 剖切、掀盖与分层爆裂 {#dissect}

三维地质块支持四种剖解手法，且可自由组合：

1. **任意方位角动态剖切（`slice` + `sliceAzimuth`）**：通过 Sutherland-Hodgman 半平面裁剪实时切开多边形地质块，露出完整地下地层、褶皱、断层错断与岩浆侵入体，同时可选保留切去半侧的虚线轮廓框（`ghostCutHalf`）。
2. **顶盖模式（`surfaceMode`）**：
   - `map`：未掀盖时用顶盖写深度不写颜色，顶部透出真实 MapLibre 底图与地形，四周与剖切面垂直切入地下；
   - `blend`：地图山影与浅层岩性露头半透明融合；
   - `lithology`：完整绘制浅层岩性露头与 8 种程序古卷岩性纹样。
3. **掀盖透视（`lidLift` + `lidOpacity`）**：将完整地形顶盖垂直抬升并附带角柱引导线，同时调节顶盖透明度，直接俯瞰深部断层面与侵入体。
4. **分层爆裂与显隐高亮（`explode` + `hiddenLayers` + `highlightLayer`）**：沿深度方向拉开各岩层壳体，并支持逐层开关显隐或高亮单层。

## 实测数据：钻孔插值与地表 GeoJSON {#boreholes}

除声明式构造参数外，还支持注入真实勘探数据，与参数化模型叠加：

- **钻孔数据（CSV / JSON）**：通过 `MapStageGeology.parseBoreholes(input)` 解析钻孔分层埋深，在编译阶段计算各井点相对隐式构造场的残差，经反距离加权（IDW）烘焙为 32×32 残差网格并上传 RGBA8 纹理，实时校正三维地层起伏，同时在场景中渲染三维钻孔柱。
  - CSV 列头：`id,lng,lat,collarElevation,layerId,topDepth,bottomDepth`（同一钻孔多行按自上而下分层排列，`collarElevation` 可选，缺省取地表高程）。
- **地表地质图 GeoJSON**：通过 `MapStageGeology.fromSurfaceGeoJSON(fc)` 读取断层 `LineString`（`kind: "reverse" | "normal" | "strike-slip"`，支持 `dip` / `dipSide` / `throw`）和露头 `Polygon`，返回 `{ faults, outcrops }`。

## 核心 API

### `MapStageGeology.create(el, opts)` {#mapstagegeology-create}

一步创建带 MapLibre 古卷底图的交互式三维地质舞台（返回 `Promise<geo>`），适合独立交互网页。

- `opts.model` / `opts.template`：`geology.json` 对象或内置模板 id（默认 `'hexi-qilian'`）
- `opts.state`：初始视效状态（`slice`、`sliceAzimuth`、`lidLift`、`lidOpacity`、`explode`、`verticalScale`、`surfaceMode`、`showFaults`、`showBoreholes`、`ghostCutHalf`）
- `opts.preset` / `opts.sites` / `opts.interactive` / `opts.preserve`：透传给 `MapStage.mount`

### `MapStageGeology.attach(map, spec, opts)` {#mapstagegeology-attach}

向已有 MapLibre 实例挂载三维地质 Custom Layer，返回同步控制器 `geo`（也可通过 `MapStageGeologyGL.attach` 调用）。适合接入自定义地图或 Studio。

### `MapStageGeology.getTemplate(id)` {#mapstagegeology-gettemplate}

按 id 返回内置地质构造模板的深拷贝（支持 `hexi-qilian` / `sichuan-longmen` / `loess-plateau` / `north-china-rift`）；配合 `MapStageGeology.listTemplates()` 枚举全部模板。

### `MapStageGeology.parseBoreholes(input)` {#mapstagegeology-parseboreholes}

解析钻孔 CSV 文本或 JSON 数组，输出规范化的 `sources.boreholes` 数组（含 `id`、`name`、`lngLat`、`collarElevation`、`intervals`）。

### `geo.setModel(spec, opts)` {#geo-setmodel}

热替换地质块模型（地层、构造事件、轮廓区域或钻孔数据），校验并重建三维网格与钻孔残差纹理。

### `geo.setSlice(progress, opts)` {#geo-setslice}

设置剖切进度（`0..0.96`），`opts` 可同时指定 `azimuth`（方位角 `0..360°`）与 `ghostCutHalf`（是否绘制切去半侧线框）。

### `geo.setLid(opts)` {#geo-setlid}

控制顶盖行为：`{ lift, opacity, surfaceMode }`（`lift` 为抬升高度米数，`opacity` 为 `0..1`，`surfaceMode` 为 `'map' | 'blend' | 'lithology'`）。

### `geo.setExplode(amount)` {#geo-setexplode}

设置分层爆裂间距（`0..1`），大于 `0.02` 时自动切换为独立岩层壳体网格以展示每层三维形态。

### `geo.setLayerVisible(id, visible)` {#geo-setlayervisible}

显示或隐藏指定 id 的地层（爆裂与实体剖切模式均生效）。

### `geo.highlightLayer(id)` {#geo-highlightlayer}

高亮指定 id 的地层（传入 `null` 取消高亮），在三维侧壁、剖切面与露头同步提亮。

### `geo.on(event, fn)` {#geo-on}

订阅三维射线拾取事件，返回取消订阅函数 `off()`：

- `'pick'`：点击地质块侧壁、剖切面或顶面时触发，回调收到 `{ kind, layer, name, age, lithology, lithologyLabel, color, elevation, surfaceElevation, depth, lngLat, fault, faceType }`（点击空白返回 `null`）；
- `'hover'`：鼠标悬停扫描时节流触发，数据结构同上。

### Studio 建模工作流

在调参台 `/studio/` 切换到 **「地质」** 分区即可零代码搭建地质块：

1. 开启「启用三维地质块」，任选内置模板或点击「套用『拆出』区域轮廓」复用 34 省/市轮廓；
2. 拖动剖切、方位角、掀盖、爆裂滑块，在「地层序」与「构造事件」折叠面板实时增删岩层、褶皱、断层与侵入体；
3. 如手头有勘探数据，展开「实测数据」粘贴钻孔 CSV 或断层 GeoJSON；
4. 点击「复制 `geology.json`」或「复制 `story.geology`」，直接粘进视频叙事脚本或交互页面。
