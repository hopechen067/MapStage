# Runtime performance · terrain / tiles / camera

Use [`tuner/assets/map-fx.js`](../tuner/assets/map-fx.js) — the single MapLibre performance helper shared by Studio, [`site/host.html`](../site/host.html), and all standalone examples. Do **not** copy MapLibre defaults out of `tuner/index.html`.

Browser globals: `window.MapStageFx` (alias `window.AntiqueMapFx`). Node: `require('./map-fx.js')`.

## Modes

| mode | When | Notes |
|------|------|--------|
| `record` | `site/host.html` + `runtime/shoot.mjs` / `render.mjs` captured frames | `pixelRatio: 1`, `fadeDuration: 0`, `validateStyle: false` |
| `tuner` | Live Studio sliders | Same tile cache / no expired refresh; keeps interactive feel |

Shared defaults: `maxTileCacheZoomLevels: 12`, `refreshExpiredTiles: false`, `cancelPendingTileRequestsWhileZooming: true`, `renderWorldCopies: false`, `raster-fade-duration: 0` on raster layers, `powerPreference: 'high-performance'`. Before `new Map()`, `setMaxParallelImageRequests(32)` and `setWorkerCount` 2–6 (`0.75 × cores`, cap 6).

Boot speed & Studio responsiveness:

- Water and roads come from **OpenFreeMap vector tiles** (`openmaptiles`, `vl-*`), so there is zero local hydrography GeoJSON parse at boot.
- `tuner-map.js` injects dynamic `<link rel="preconnect">` tags from the resolved `MAP_TILE_CONFIG` origins at startup (works for EOX / AWS Terrarium / local overrides alike).
- Studio debounces `localStorage` persistence (`mapstage-studio-v1`), coalesces paint & elevation ramp updates on `requestAnimationFrame`, and refreshes controls once per basemap switch.

## Hard rules

- **Recorded camera:** `MapStage.mount` + `stage.seek(t)` (which calls `MapStageFx.jumpTo` then `waitIdle`, serialized with generation guards). Never `easeTo` / `flyTo` on the capture path.
- **Interpolated legs:** compute deterministic camera poses from `t` via `MapStage.cameraAt` (shortest-arc bearing interpolation) or `MapStageFx.samplePath`. Studio interactive `easeTo` must `map.stop()` first — `easeToCamera` does this.
- **Terrain:** `encoding: 'terrarium'`. Mutate exaggeration with `setTerrainEx` / `terrainRise` / `flattenTerrain`. **Never** call `setTerrain` from a generic paint update.
- **LOD budget** (`budgetTerrainEx`): zoom &lt; 6 → cap 1.6; zoom ≥ 6 → cap 1.2; zoom ≥ 8 **or** pitch ≥ 50 → cap 0.8. **Record path only.** Studio slider / `terrainRise({ budget: false })` apply the requested value so close-up relief bulge still works.
- **Rise FX:** `terrainRise` is clock-paced (`waitPaint` = timeout + `triggerRepaint`). Do **not** wait on MapLibre `render` or `waitIdle` before a close-up rise — DEM tiles at zoom 11 stall those waits and leave exaggeration near `0.1`. Studio passes `waitIdle: false, budget: false, maxSteps: 10`, throttles city reposition, and snaps exact on settle.
- **Visible mesh:** MapLibre's 3D relief becomes dramatic at zoom ~11 / pitch ~70 (`maxPitch: 85` in Studio, `80` in Story). A China overview at pitch 28 looks mostly flat even at `1.6`. Studio **地形隆起** flies to the Qilian front (`VIEW_RELIEF`) before raising exaggeration.
- **Tiles:** call `stage.precache()` (or `precacheViewports(map, cameras)`) before seeking frames. `waitIdle` times out (default 12s) instead of hanging.
- **Motion LOD:** `setMotionLod(map, moving)` is idempotent and toggles `.antique-lod-labels` (plus optional `opts.l3LayerId` if explicitly passed).
- **Cities:** rendered via MapLibre native `fill-extrusion` (`HanCity3D.addExtrusionCities`), zero Three.js runtime overhead.
- **CSS sepia / warm tint:** applied on the canvas wrapper has a GPU cost; keep `vignetteStrength: 0` (recording path always ignores vignette).

## Production render pipeline

Video production does **not** run live MapLibre inside HyperFrames. Use the deterministic Stage pipeline instead (full details in [`hosts.md`](hosts.md)):

```js
// Inside site/host.html (driven by runtime/shoot.mjs & runtime/render.mjs):
const stage = await MapStage.mount(document.getElementById('stage'), {
  preset,
  story,
  mode: 'record',
  pixelRatio: 1,
});
await stage.precache();
await stage.seek(t); // jumpTo + waitIdle + route/beat/card render
```

CLI two-stage capture + QA (`960p` preview → approve → `1080p` final MP4):

```bash
node mapstage/runtime/render.mjs --story <story.json> --out <dir>
node mapstage/runtime/render.mjs approve --out <dir>
node mapstage/runtime/render.mjs final --out <dir>
```

Then composite the baked MP4 in HyperFrames ([`templates/hyperframes/index.html`](../templates/hyperframes/index.html)), or mount `site/host.html` in Remotion via [`templates/remotion/MapStageScene.tsx`](../templates/remotion/MapStageScene.tsx).

## Verify

```bash
cd mapstage/tuner
node assets/map-fx.test.mjs
node verify.mjs
```
