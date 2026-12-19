# Tuner workflow · Studio 调参流程

Live parameter page (`mapstage/tuner/`, served at `/studio/`) for designing MapStage presets.

## Start (HTTP only)

Full site layout (recommended, matches GitHub Pages):

```bash
node mapstage/site/serve.mjs      # http://127.0.0.1:8770/studio/
```

Studio only:

```bash
cd mapstage/tuner
python -m http.server 8765        # http://127.0.0.1:8765/
```

The top bar provides site nav, **地图 | 地球** projection toggle, light/dark theme toggle, and **导出 JSON**. Scene pills sit at the top-left of the map; the right-hand panel holds tabs, sliders, isolate chips, and JSON import/export. Recorded video shots always stay on `map` projection + deterministic `seek(t)`.

Do **not** open `index.html` via `file://` — preset fetch and `assets/sample-sites.json` will fail.

### Tiles

- Default (`map-tiles.config.js`): **EOX Sentinel-2 cloudless** satellite + **AWS Terrarium** DEM + GeoNames simulated night-lights PNG (`assets/night-lights.png`).
- Personal basemap/keys: copy `map-tiles.config.example.js` to `map-tiles.config.local.js` (gitignored).
- Do not commit provider secrets. This project grants no tile license.

Static verification (from `mapstage/tuner/`):

```bash
node verify.mjs
```

Exits `0` (`verify ok`) when all required files, unit tests, schema/JSON checks, license gate, markdown links, and UTF-8 checks pass.

## Load default preset

On boot Studio loads (in order of preference):

1. Browser `localStorage` key `mapstage-studio-v1` (if absent, automatically migrates legacy `china-antique-maplibre-tuner-v1` and removes the old key)
2. [`presets/antique-default.json`](../tuner/presets/antique-default.json) (canonical v3 preset)
3. Built-in `DEFAULT_PARAMS` in `assets/tuner-params.js` (matching v3 defaults, `version: 3`, `css.vignetteStrength: 0`)

Use **重置** to clear cached state and return to `antique-default`.

## Sliders & toggles

| Panel / Tab | What it drives |
|-------------|----------------|
| **图层** | On/off switches: 卫星底图 (`#sw-sat`), 海拔设色 (`relief`), 等高线 (`contour`), 地表分类 (`landcover`), 矢量灯光 (`lights`), 夜光图 (`nightRaster`), 水系 (`showWater`), 道路 (`showRoads`), 城池 (`showCities`) |
| **风格** | Basemap style chips (`satellite` / `natural` / `atlas` / `paper` / `ink` / `qinglv` / `nightlights` / `dusk`), vector skin chips (`parchment` / `aged` / `ink` / `silk` / `night`), lighting chips, plus accordions: 卫星 · 山影与地形 · 滤镜 (CSS) · 海拔色阶 · 地表颜色 · 水系颜色 |
| **镜头** | China overview, quantized **地形隆起** (`terrainRise` on Qilian close-up), camera `lng` / `lat` / `zoom` / `pitch` / `bearing` |
| **拆出** | Region isolate toggle, nation / 34 provinces / 336 prefecture cities + maritime islands (`海域`), GeoJSON paste, terrain-island side color |
| **预设** | Copy / Download / Paste / Reset JSON, optional reference compare (`MAPSTAGE_REF_SRC`), parameter summary, clear `mapstage-studio-v1` cache |

`window.__studioShowTab('isolate')` switches panel tabs from scripts.

`vector` block (all optional, missing = off):

```json
{
  "relief": false,
  "reliefOpacity": 1,
  "contour": false,
  "landcover": false,
  "lights": false,
  "nightRaster": false,
  "paint": null,
  "elevStops": [
    { "h": 0, "color": "#d8ceb8", "label": "海平面" }
  ]
}
```

`paint` (`{ layerColorKey: "#hex" } | null`) and `elevStops` (`[{ h, color, label }] | null`) override the active skin (`ui.skinId`) and basemap elevation ramp; switching skin clears `paint`, and editing an elevation stop clears `ui.basemapId`. 海拔设色 needs a DEM and is hidden in globe projection. Layer colors never include provincial or national borders.

Camera defaults to China overview `[104.0, 35.5]`, zoom `4.2`, pitch `28`, bearing `0`.

## Export

1. Click **复制 JSON** or **下载 JSON** (calls `AntiqueTunerParams.exportParams(params)`).
2. Root shape (v3): `id`, `label`, `version` (`3`), `season`, `camera`, `mapstage`, `css`, `ui` (including `skinId` and `basemapId`), `cities`, `vector`.
3. Keep `css.vignetteStrength` at `0` (compliance rule — the recording runtime always forces vignette to `0`).

## Move from Studio to production (Stage)

Keep Studio as a parameter-design tool only — **never** host final renders on the Studio page.

1. Save the exported v3 preset JSON alongside your episode `story.json` (see [`story-spec.md`](story-spec.md)).
2. Preview locally through [`site/host.html`](../site/host.html) over `node mapstage/site/serve.mjs` (`MapStage.mount(el, { preset, story })`).
3. Render frames and run QA via [`runtime/render.mjs`](../runtime/render.mjs) (960p preview → `approve` → 1080p final, wrapping `shoot.mjs` + `qa.mjs`).
4. Compose the baked video in HyperFrames ([`templates/hyperframes/index.html`](../templates/hyperframes/index.html)) or embed live `iframe` + `postMessage` in Remotion ([`templates/remotion/MapStageScene.tsx`](../templates/remotion/MapStageScene.tsx)).

See [`hosts.md`](hosts.md), [`tested-config.md`](tested-config.md), and [`runtime-perf.md`](runtime-perf.md) for the full capture and host contracts.
