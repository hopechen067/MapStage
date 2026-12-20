# 路线图

2026-10-19 重新规划。起因：总结长征系列时发现，地图类视频的三条管线（cz_render、Remotion 四渡赤水、MapStage）各写一套，规则散在各集的 PROGRESS 里，MapStage 本身也有四个名字、两个编辑器入口、公私两版漂移。经验原文见 [长征系列地图经验](lessons-long-march.md)。

## 定位

**MapStage = 历史视频的地图舞台。** 一个 MapLibre 引擎 + 一个 agent skill，三层：

- **Look 底图**：preset v3，调参台导出。
- **Story 叙事**：story.json v1，地点 / 路线 / 地名节拍 / 镜头 / 字卡 / 合规。
- **Stage 舞台**：`seek(t)` 时间契约 + 截帧与 QA。

不做：交互式 Web 地图产品、付费货架、导航与测绘。

**例外：Play 游戏地图**（2026-10-24 起）。给做游戏、做互动页的人提供同一张古卷地图（`MapStageBoard`）：MapStage 只管地图，规则由使用者自己写。不做通用交互地图产品，完整商业游戏也不在 MapLibre 上做，见 [游戏地图](play.md)。

## 已定的决策

| 决策 | 结论 |
|---|---|
| 主线仓库 | 私有仓库为源，目录与 skill 改名 `mapstage`；公开仓库 hopechen067/MapStage 只做发布副本 |
| 名称 | 只叫 MapStage。「china-antique-maplibre」「古卷地图」「一卷山河」「古地图色调调参器」全部退役 |
| 官网 | 参考 MapLibre：首页 / 文档 / 示例 / 调参台。删除定价、目录、货架、成片页 |
| 文档来源 | 官网文档直接渲染 `references/*.md`，人和 agent 读同一份，不再维护两份 |
| 语言 | 中文为主，标题与 API 名附英文 |
| 构建 | 仍然没有打包器、没有 npm 运行时依赖；MapLibre 固定 5.6.0 |

## 站点结构

| 路径 | 内容 | 源 |
|---|---|---|
| `/` | 首页：活地图 hero（可拖时间轴）、三层、一句话出片、内置规则、示例、宿主、作品 | `site/index.html` |
| `/docs/?p=…` | 文档（侧栏 + 本页目录 + 翻页） | `site/docs/index.html` + `references/*.md` |
| `/examples/` | 示例库，按 Look / Story / Stage / Play 筛选，每个示例一页、带源码 | `site/examples/` |
| `/studio/` | 调参台（原 tuner），只调参不渲染 | `tuner/` |

本地：`node mapstage/site/serve.mjs` → `http://127.0.0.1:8770/`，布局与 Pages 一致。

## 阶段

### P0 · 规划 + 官网 + skill 重写

- [x] 长征 / 四渡赤水 / MAPSTAGE 教程地图经验总结
- [x] 新官网：首页、文档壳、示例库
- [x] 文档：介绍、快速上手、安装、Look、Story、镜头、合规、宿主、API、经验、路线图
- [x] `SKILL.md` 重写为路由式（三层 + 硬规则 + 引用）
- [x] 删除旧货架页（home / browse / fx / edit / install / pricing / legal / showcase、catalog）
- [x] Pages 部署改为 `site/` 为根、`tuner/` 进 `/studio/`、`references/` 随站发布

### P0.5 · 改名与同步

- [x] 目录 `china-antique-maplibre/` → `mapstage/`；校验脚本与 `AGENTS.md` 路径同步
- [x] v3 preset 与 schema 对齐（`mapstage` 主键 + `maplibre` 兼容读、`presets/antique-default.json` 单一真相、`DEFAULT_PARAMS` 同步；AWS Terrarium 默认 DEM + 可选 Mapterhorn、OpenFreeMap 矢量水系）
- [x] 默认 preset `vignetteStrength` 改 0（合规）
- [x] skill 同时装到 `~/.claude/skills`、`~/.grok/skills`、`~/.codex/skills`（`node mapstage/install-skill.mjs` 精简清单镜像同步）
- [x] 公开仓库同步（Natural Earth 中国轮廓解除许可阻塞，本地 `node mapstage/site/build.mjs` + 许可闸门）

### P1 · Story 运行时

- [x] `tuner/assets/mapstage-story.js`：`MapStage.mount(el, { preset, story })`、`seek(t)`、`precache()`、`check(t)`
- [x] `validateStory`：引用完整、C 级坐标必为 approx、同屏上限、hold 不越段、一句一动
- [x] 路线角色画法（primary / reaction / background / residual / callout）
- [x] 字卡 `cards[]`：place / name / stamp / pair / table / photo / telegram / doc（八种都有专门版式；table 逐格点亮、telegram 逐字出现，均只取决于 t）
- [x] `schemas/story.schema.json` + Node 单测
- [x] 退役 `MapStageKit`（`stage-kit.js`），首页 Hero 与全部示例迁到正式 `MapStage` 运行时

### P2 · 舞台：宿主适配与 QA

- [x] Playwright 截帧器：分层、断点续拍、`--i0/--i1` 局部重拍、GPU 光栅化关闭（`runtime/shoot.mjs` + `site/host.html`，验收 `runtime/verify-shoot.mjs`）
- [x] Remotion 组件模板（`templates/remotion/MapStageScene.tsx`，iframe + postMessage，实测与截帧同帧）；HyperFrames 实测不接活地图（`live_map_detected`、黑底），改走烘焙视频合成（`templates/hyperframes/index.html`，见 [hosts.md](hosts.md)）
- [x] QA：硬切 / 冻帧 / 露底检测、合规逐帧自检、四类导出帧（`runtime/qa.mjs`，验收 `runtime/verify-qa.mjs`）
- [x] 960 预览 → 1080 终版的两段流程（`runtime/render.mjs`，闸门验收 `runtime/verify-render.mjs`）

### 工程化重构（Phase 0–4，已完成）

- [x] **Phase 0（P0 修复与单测加固）**：修补引擎 / Studio / 官网 / CLI / MapLibre patch TEXTURE4 顺序等 P0 缺陷，新增 `mapstage-hosts`、`vector-paint`、`qa`、`shoot`、`render`、`site`、`serve`、`build` 单测并统一纳入 `verify.mjs`
- [x] **Phase 1（死代码与冗余资产清理）**：清理 `terrain-island.js` / `region-isolate.js` / `han-city-3d.js` 死代码、12 MB 废弃地理/视频资产、旧 `hexi-map-shot.html` / `vector-layers.html` / `stage-kit.js` 与 19 个一次性诊断脚本；首页 Hero 迁至 `MapStage.mount`
- [x] **Phase 2（架构解耦与模块化）**：抽出纯模块 `mapstage-look.js` 切断 Story → Studio 反向依赖；拆分 `tuner-app.js` 为 `tuner-isolate.js` + `tuner-map.js` + 精简 `tuner-app.js`；抽共用 `tokens.css` 与单源 `MapStage.hosts.fingerprint`；重写精简 `patch-maplibre-terrain-clip.mjs` + 幂等单测
- [x] **Phase 3（构建/安装/脚本/示例收口）**：收紧 `site/build.mjs` 与 `install-skill.mjs` 产物清单；加固全部 `runtime/verify-*.mjs` 浏览器清理与 `mapstage-studio-v1` 键；抽出 `tuner/scripts/lib/geo.mjs` 并修复 `zangnan` 首次重建崩溃；修复示例 `fitCamera` / XSS / 7 级地名 CSS
- [x] **Phase 4（Schema 与文档同步）**：`map-preset.schema.json` 用 `$defs` 去重、`story.schema.json` 与代码对齐；同步 `SKILL.md` / `references/*.md` / `AGENTS.md` / `README*` / `DATA-PROVENANCE.md` 并为 `verify.mjs` 加上 Markdown 相对链接完整性校验

### Geology · 三维地质建模（v1，已完成）

文档见 [geology.md](geology.md)。保持零打包器、零 npm 运行时依赖、无 Three.js，同时支持视频确定性渲染与交互网页探索：

- [x] **M1 核心数学引擎与 Schema**：`schemas/geology.schema.json` + `tuner/assets/mapstage-geology.js`（隐式 3D 地质场、褶皱/逆正走滑断层/侵入体/不整合/盆地、钻孔 IDW 残差场、GeoJSON 断层解析、Sutherland-Hodgman 剖切、网格构建、射线拾取与四套中国构造模板）
- [x] **M2 原生 WebGL2 Custom Layer**：`tuner/assets/mapstage-geology-gl.js`（GLSL ES 3.00 隐式地质着色器、8 种古卷程序岩性纹样、RGBA8 钻孔残差纹理、顶盖深度遮罩、Float64 局部原点平移与完整 GL 资源释放）
- [x] **M3 叙事与交互集成**：`story.geology` 时间轴关键帧与 `MapStage.mount` 懒加载、`site/host.html` 外部地质模型指纹、4 个独立示例（`geology-block` / `geology-slice` / `geology-explode` / `geology-interactive`）
- [x] **M4 Studio 面板与文档**：`tuner/assets/tuner-geology.js`（Studio「地质」面板：模板切换、拆出轮廓复用、地层/构造事件编辑、钻孔/GeoJSON 导入、导出 `geology.json` 与 `story.geology`）+ 单测纳入 `verify.mjs`

## 下一步

顺序：P1 验收 → P3 → Play 演进。每项一个分支一个 PR；CI 只在本地跑（见 `AGENTS.md`）。

### 收口记录

1. [x] `runtime/` 浏览器校验脚本清理并加固（过时/一次性脚本已删，保留脚本统一 `try/finally` 与 `repoOutDir()`）。
2. [~] 合规与许可复核：中国轮廓已改为只用 Natural Earth（2026-10-25），geojson.cn 阻塞解除；剩审图号按发布场景判断与公开仓库历史处理。见 [compliance.md](compliance.md)。
3. [x] 发布方式：本地构建（`node mapstage/site/build.mjs` + 许可闸门，见 `AGENTS.md`「发布」）；推公开仓库仍需用户逐次明确同意。
4. [x] P0.5 余项：`node mapstage/install-skill.mjs` 精简同步三处，单测已纳入 `verify.mjs`。
5. [~] **#18 的拆出性能待用户亲手复测**，可与 P1 验收并行。

### P1 验收

- [ ] 用 story.json 重做「河西走廊 · 武威 → 敦煌」，与 MAPSTAGE 教程成片对比；同屏上限违规时拒绝渲染。跑通 Story → 截帧 → QA → 两段出片全链路。

### P3 · 表现力

- [ ] 三维窗协议：叠暗过渡、雾色一致、机位规划兜底
- [ ] 会师、包围、切尾等战役模板
- [ ] 季节皮肤（海拔 / 坡度 / 水体烘焙 + 日期关键帧）
- [ ] 拆出侧壁台阶与竖刺（来自地形网格单元）：只在海岸附近加密网格或接受现状。待定。

### Play · 游戏地图

重点是地图接口，游戏只是示例。文档见 [play.md](play.md)。

- [x] 地图接口 `tuner/assets/mapstage-board.js`：城池圈、连线、点选、行军动画、取景，复用 Story 运行时的底图与地名三态；单测 `mapstage-board.test.mjs` 进 verify
- [x] 示例「游戏地图 · 最小用法」（无规则）
- [x] 示例规则引擎 `tuner/assets/mapstage-play.js`：纯函数、seed 可回放；单测 `mapstage-play.test.mjs` 进 verify
- [x] 示例「三分天下 · 221 年」：17 城、魏蜀吴，征兵 / 调兵 / 攻城 / 电脑行动，存档 = seed + actions
- [ ] board 补齐：hover 提示框、多段路线（沿连线走多城）、地名之外的自定义图标、镜头跟随
- [ ] 地点数据：把常用朝代的城池坐标整理成可直接引用的数据包（坐标可信度照 Story 规则）
- [ ] 示例规则只在有人用时再加深（数值、难度、武将粮草）
- [ ] 对局回放成视频：actions → story 的 routes / beats → 现成截帧管线
- [ ] 决定是否另起 Godot / Unity 线（只在要做完整商业游戏时）：MapStage 改为导出古卷贴图、高度图、城池数据

## 遗留清理（已完成）

- [x] 调参台旧 `catalog.json` 深链与不存在的 `_ref_handdrawn_preview.jpg` 已清理
- [x] 退役并删除过时孤立文档（原 `maplibre-official-gap` / `maplibre-optimization-and-enablement`）

## 怎么提需求

在 GitHub 开 issue，写清楚：哪一层（Look / Story / Stage）、哪一集用到、期望画面（附截图或参考视频帧）。
