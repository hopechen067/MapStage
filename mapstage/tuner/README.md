# MapStage Studio (`tuner/`)

Live Look / CSS / paint / isolate parameter tuner for **MapStage**, published under `/studio/` on the site.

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

Do **not** open `index.html` via `file://` — preset fetch and `assets/sample-sites.json` require HTTP.

Layout: top bar (site nav, **地图 | 地球** projection toggle, light/dark theme toggle, **导出**), scene pills over the map, and a right-hand panel with six tabs (**图层**, **风格**, **镜头**, **拆出**, **地质**, **预设**). Design tokens live in `assets/tokens.css` (shared with `site/assets/site.css`, theme persisted in `mapstage-site-theme`). Studio parameters persist in `localStorage` under `mapstage-studio-v1` (automatically migrating legacy `china-antique-maplibre-tuner-v1`).

## Architecture (modular assets)

No bundler and no npm runtime dependencies (MapLibre GL JS 5.6.0):

| File | Role |
|------|------|
| `assets/tokens.css`, `assets/tuner.css` | Shared light/dark design tokens + Studio styles |
| `assets/tuner-util.js`, `assets/tuner-params.js` | Stateless helpers, v3 `DEFAULT_PARAMS`, `mergeParams`, `exportParams`, storage migration |
| `assets/mapstage-look.js` | Pure basemap styles, skins, night-lights, contrast helpers (shared with `mapstage-story.js`) |
| `assets/mapstage-geology.js`, `assets/mapstage-geology-gl.js` | 3D implicit geological modeling engine & native WebGL2 Custom Layer (`window.MapStageGeology` / `MapStageGeologyGL`) |
| `assets/tuner-isolate.js` | Region isolate & terrain-island controller (`window.AntiqueTunerIsolate`) |
| `assets/tuner-map.js` | MapLibre lifecycle, tile config, style builder, camera/globe, cities, `terrainRise` (`window.AntiqueTunerMap`) |
| `assets/tuner-vector.js` | Studio vector color / elevation / skin / basemap panel UI (`window.AntiqueTunerVector`) |
| `assets/tuner-geology.js` | Studio 3D geological modeling panel controller (`window.AntiqueTunerGeology`) |
| `assets/tuner-app.js` | Top-level Studio coordinator (controls, scenes, preset import/export/reset) |
| `assets/tuner-shell.js`, `assets/site-nav.js` | Chrome nav, light/dark switch, panel tabs, canvas resize |

## Tile config

| File | Role |
|------|------|
| `map-tiles.config.js` | Default public config (**EOX Sentinel-2 cloudless** satellite + **AWS Terrarium** DEM + GeoNames simulated `assets/night-lights.png`) |
| `map-tiles.config.example.js` | Documented template matching the default schema (incl. `nightLights` and optional `MAPSTAGE_REF_SRC`) |
| `map-tiles.config.local.js` | Optional personal overrides (**gitignored**) |

Enable alternative raster basemaps only with tile URLs you are allowed to use. See repo root [`NOTICE.md`](../../NOTICE.md).

## Verify

```bash
cd mapstage/tuner
node verify.mjs
```

Runs all 26 unit test suites (engine, Studio modules, data scripts, runtime CLI, site/build/install-skill), schema/JSON checks, `geojson.cn` license gate, markdown relative-link guard, and UTF-8 / JS syntax checks. Ends with `verify ok`.

## Defaults & data

- Canonical preset: [`presets/antique-default.json`](./presets/antique-default.json) (v3: `mapstage` block, `backgroundColor: "#000000"`, `css.vignetteStrength: 0`)
- Basemap styles & skins (`assets/vector-paint.js` + `assets/mapstage-look.js`): 8 basemap styles (`satellite` / `natural` / `atlas` / `paper` / `ink` / `qinglv` / `nightlights` / `dusk`) and 5 vector skins (`parchment` / `aged` / `ink` / `silk` / `night`)
- Sites: `assets/sample-sites.json` (rendered via MapLibre native `fill-extrusion` in `assets/han-city-3d.js`)
- Water / roads: OpenFreeMap vector tiles, no local hydrography data file (see [`DATA-PROVENANCE.md`](../../DATA-PROVENANCE.md))
- Region isolate: `assets/region-isolate.js` + `assets/region-isolate-data.js` (Natural Earth 10m China POV + OSM provincial/city silhouettes; see [`DATA-PROVENANCE.md`](../../DATA-PROVENANCE.md))
- Public site: `node mapstage/site/build.mjs` publishes `mapstage/site/` at `/` and this `tuner/` runtime under `/studio/` (excluding `scripts/`, `README.md`, tests, and local configs)

Keep Studio as a parameter-design tool only — export v3 preset JSON and render video scenes via `site/host.html` + `runtime/render.mjs`.
