# Tested config · Terrarium + optional basemap

Production-proven stack for the antique parchment look. No project-specific paths.

## Sources

### Satellite / raster basemap

- Type: `raster` tiles
- **Default public config:** EOX Sentinel-2 cloudless (`s2cloudless-2020`, template `{z}/{y}/{x}`, maxzoom ~14)
- Public EOX WMTS typically requires attribution and has use restrictions; for other basemaps use `map-tiles.config.local.js`
- Configure via `tuner/map-tiles.config.js` or gitignored `map-tiles.config.local.js`
- Layer id defaults to `satellite`; paint comes from preset `mapstage.satellite.*` (legacy `maplibre.satellite.*` supported on read)

### Terrain DEM (AWS Terrarium default; Mapterhorn optional)

- Type: `raster-dem`
- **Default (`map-tiles.config.js`):** AWS Terrain Tiles (`encoding: 'terrarium'`, `maxzoom: 15`; optional `visualMaxzoom: 12` for hillshade/relief LOD). Mapterhorn (CC-BY, commercial OK with attribution) can also be substituted via `map-tiles.config.local.js` or `MapStageVectorPaint.withDemPreset`.
- **Required:** `"encoding": "terrarium"`
- Wire with `map.setTerrain({ source, exaggeration })` using `mapstage.terrainExaggeration`
- Isolate on: **keep terrain**. Frame with `reliefCameraForFeature`. Do not `setTerrain(null)` for the mask.

Wrong or missing `encoding` produces incorrect elevation and broken hillshade.

### Hillshade

- Type: `hillshade` layer
- Studio defaults to a dedicated `terrain-hillshade` DEM source (`terrain.dualSource !== false`) so isolate terrain-RTT draping stays free of FBO flashing; set `terrain.dualSource: false` in `map-tiles.config.local.js` to share one `raster-dem` source for fewer DEM requests.
- Paint: `exaggeration`, `illumination-direction`, `shadow-color`, `highlight-color`, `accent-color` from preset `mapstage.hillshade.*`

### Local tile cache proxy (dev)

Optional local proxy `_serve.cjs` (gitignored, when present) serves `/t/<allowlisted-host>/<path>` — first hit forwards upstream and caches to `tuner/_tile_cache/` (gitignored), later hits return from disk with `Cache-Control: max-age=604800`. Point tile URLs at the relative proxy path in `map-tiles.config.local.js` for repeat-view tuning; remote/GitHub Pages keeps direct HTTPS URLs.

### Water and roads

- Layers: OpenFreeMap vector tiles (`openmaptiles`, `vl-*` layers — lakes/water polygons, `waterway` river/canal/stream/drain, and roads in Studio; Story runtime omits roads).
- No local hydrography pack is stored in this repository; see root [`DATA-PROVENANCE.md`](../../DATA-PROVENANCE.md) and [`water-overlay.md`](water-overlay.md).

## Layer order (bottom → top)

1. `background` (`mapstage.backgroundColor`, default `#000000`)
2. Optional satellite/raster basemap (when configured)
3. Vector base & elevation color-relief (`vl-relief` / landcover, when enabled)
4. Hillshade (when terrain enabled) — **above** satellite so shade is visible
5. Optional night-lights raster (`night-lights`, when enabled)
6. OpenFreeMap vector water (lakes, waterways) and roads (Studio only)
7. Region isolate mask (when `ui.showRegionIsolate` on globe/unpatched MapLibre) — world fill with region holes, edge seal, and outline; patched MapLibre clips terrain directly
8. City fill-extrusion + HTML labels

CSS antique filter + warm tint sit **outside** MapLibre paint (DOM overlay on the canvas wrapper).

## Compliance

- **`css.vignetteStrength` defaults to `0`** and is always ignored (`0`) on the recording path (`MapStage.mount` / `site/host.html`).
- Provincial and national border layers are stripped; no fog is added.
- Full-China shots keep Taiwan, Hainan, and South China Sea islands complete and draw the ten-dash line. See [`compliance.md`](compliance.md).

## Camera & tile readiness

Use [`tuner/assets/map-fx.js`](../tuner/assets/map-fx.js) (`MapStageFx` / `AntiqueMapFx`). Full contract: [`runtime-perf.md`](runtime-perf.md).

For recorded frames (driven by `MapStage.mount` + `runtime/shoot.mjs`):

1. `createMap(..., { mode: 'record' })` — `pixelRatio: 1`, `raster-fade-duration: 0`.
2. `precache()` / `precacheViewports(map, shots)` before seeking frames.
3. Set camera with **`jumpTo`**, then **`waitIdle`** before capture.
4. Terrain exaggeration: `setTerrainEx` / `terrainRise` only (never from a paint loop). Isolate keeps terrain; `reliefCameraForFeature` frames the hole.

**Avoid `easeTo` / `flyTo`** on the production path — animation timing is non-deterministic across machines and pollutes frame capture. Studio may `easeTo` after `map.stop()`.

## Checklist

- [ ] Terrain source has `encoding: 'terrarium'`
- [ ] Terrain exaggeration applied from preset `mapstage.terrainExaggeration`
- [ ] Basemap tiles (if any) come from a configured, authorized endpoint
- [ ] Layer order matches table above
- [ ] Water visibility respects `ui.showWater`
- [ ] `css.vignetteStrength` is `0`, no border layers, no fog
- [ ] Region isolate (if used) keeps `setTerrain` / `reliefCameraForFeature`
- [ ] Production camera uses `jumpTo` + `waitIdle` (via `MapStage` / `MapStageFx`)
- [ ] Final render host ≠ Studio page (use [`site/host.html`](../site/host.html) + [`runtime/render.mjs`](../runtime/render.mjs))
