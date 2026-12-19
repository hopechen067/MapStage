# Region isolate · 局部拆出

Hide everything **outside** a polygon (country, corridor, province, city) so the viewer focuses on one geographic stage. Hillshade and satellite are worldwide rasters and cannot be `setFilter`’d by country:

- **Map projection (patched MapLibre 5.6.0, default in Studio):** **独立地形块** (`AntiqueTerrainIsland.setClip`) clips the terrain mesh directly in the GPU shader and drops the perimeter skirt cleanly into dark void.
- **Globe projection / unpatched MapLibre:** world fill mask (`REGION_ISOLATE.buildSimpleMaskGeoJSON` / `buildMaskGeoJSON`) — an outer world ring with the region polygons punched out as holes, plus a background-colored `region-edge-seal` line and optional `region-outline`.

This is a **narrative silhouette**, not an official boundary.

## Data object

Global: `window.REGION_ISOLATE_DATA` from [`tuner/assets/region-isolate-data.js`](../tuner/assets/region-isolate-data.js).

Helpers: `window.REGION_ISOLATE` (Node: `require('./region-isolate.js')`) from [`tuner/assets/region-isolate.js`](../tuner/assets/region-isolate.js).

```js
window.REGION_ISOLATE_DATA = {
  version: 1,
  defaultId: 'china',
  regions: [
    {
      id: 'china',
      label: '中国',
      attribution: 'Natural Earth 10m China POV (public domain). …',
      feature: { type: 'Feature', geometry: { type: 'MultiPolygon', coordinates: [/* … */] } }
    }
  ]
};
```

`null` / missing file: Studio shows a warning; **粘贴轮廓** still accepts GeoJSON.

## Rebuild pipeline

All data-pipeline scripts share unified geometry & catalog I/O helpers in [`tuner/scripts/lib/geo.mjs`](../tuner/scripts/lib/geo.mjs) (tested by `scripts/lib/geo.test.mjs`). Rebuild China (Natural Earth), 34 provinces, 336 prefecture cities, complete-territory outlines, and maritime island groups:

```bash
cd mapstage/tuner
node scripts/fetch-city-catalog.mjs           # Overpass admin_level=5 → scripts/city-catalog.mjs
node scripts/build-region-isolate.mjs         # NE 50m + OSM polygons → assets/region-isolate-data.js
node scripts/patch-china-boundaries.mjs       # NE 10m China POV → china, xizang, and inserts/updates zangnan
node scripts/patch-maritime-islands.mjs       # extracts haiyu + 7 SCS/Diaoyu island groups
```

- Catalog ids: `china`, 34 provinces (`beijing` … `taiwan`), `haiyu` + 7 maritime island groups, `zangnan`, and **336 prefecture-level divisions** (`c<OSM relation id>`, auto-fetched and assigned to parent provinces by vertex containment; `zhangye` stays curated).
- Raw downloads cache under `scripts/_ne_cache` (gitignored) — reruns retry only failures; `build-region-isolate.mjs` exits non-zero if any city fails so partial builds are caught.
- `patch-china-boundaries.mjs` handles clean rebuilds where `zangnan` does not yet exist in `region-isolate-data.js` by inserting it automatically under `xizang`.
- At isolate time, province/city rings smaller than 2% of the largest part are dropped so coastal OSM specks do not become detached blobs. Nation-scale China keeps rings ≥ 1 sq deg so **Hainan and Taiwan stay on the silhouette**; features with `properties.keepMaritimeIslands` / `completeTerritory` (bundled `china`, `xizang`, `zangnan`, `haiyu`) skip that cut and preserve Zangnan, Diaoyu, and South China Sea islets.

See root [`DATA-PROVENANCE.md`](../../DATA-PROVENANCE.md).

## Layer order

Insert **after** hillshade / optional satellite, **before** cities (and restack mask above vector overlays when using the world-mask path):

1. `background`
2. optional `satellite`
3. `hillshade`
4. OpenFreeMap vector water (`vl-*`) and roads (Studio only)
5. **`region-mask-fill`** (world − region holes, `fill-color` = `mapstage.backgroundColor`, hidden when terrain-island clip is active)
6. **`region-edge-seal`** & **`region-outline`**
7. city extrusions

## Preset fields

| Field | Default | Notes |
|-------|---------|--------|
| `ui.showRegionIsolate` | `false` | Off keeps existing national / corridor looks |
| `ui.regionIsolateId` | `"china"` | Catalog id, or `"custom"` after paste |
| `ui.islandSideColor` | `"#6d4a36"` | Terrain-island cliff / side tint |

## Terrain

Map projection isolate (**独立地形块**, `tuner/vendor/maplibre-gl.js` patched 5.6.0 + `tuner/assets/terrain-island.js`): **one terrain mesh**. Inside-rim vertices snap XY onto the clip 0.5 contour (region silhouette). Outside-rim vertices snap just short of 0.5 (`land=lo-0.12`) and drop in Z — including stitch skirts — so mixed triangles stay a thin vertical wall instead of a cell-wide ramp or a hole at DEM tile edges. Fully-outside floor discards. Surround is dark void. Globe isolate uses the world fill mask. Keep `setTerrainEx` on and frame with `MapStageFx.reliefCameraForFeature`. Do **not** call `setTerrain(null)` merely because isolate is on.

Rebuild or verify the patched MapLibre bundle from the unminified 5.6.0-dev download:

```bash
# place maplibre-gl-dev.js at mapstage/.cache/maplibre/maplibre-gl-dev.js
node mapstage/tuner/scripts/patch-maplibre-terrain-clip.mjs
node mapstage/tuner/scripts/patch-maplibre-terrain-clip.test.mjs
```

## Studio (`tuner-isolate.js`)

Isolate UI and terrain-island state live in [`tuner/assets/tuner-isolate.js`](../tuner/assets/tuner-isolate.js):

- **拆出** — toggle. Map projection activates `AntiqueTerrainIsland.setClip` and keeps the GeoJSON mask empty; globe uses `buildSimpleMaskGeoJSON`.
- Region `<select>` — optgroups per province (`甘肃（全省）` + its cities); `ui.regionIsolateId` takes province ids, maritime ids, or city ids (`c<relId>`).
- Province chip row — 全国 + 34 省 + 海域; selecting a province (or one of its cities) reveals a per-province **市级 chip row**.
- **粘贴轮廓** — clipboard GeoJSON: `Polygon` / `MultiPolygon` / `Feature` / `FeatureCollection` (first polygon). In-memory only (`id: custom`).
- **选中即飞**: every user region change eases the camera to the target — `reliefCameraForFeature` for provinces/cities/custom, `VIEW_CHINA` for `china`. Page-load preset restore does not move the camera.

## Production recipe

Do **not** render finals on Studio. On a patched MapLibre (`__ANTIQUE_TERRAIN_CLIP_PATCH`), map-projection isolate should clip the terrain mesh (`AntiqueTerrainIsland.setClip`) without populating a heavy mask. Globe / unpatched hosts use the simple world mask below:

```js
map.addSource('region-mask', {
  type: 'geojson',
  data: maskFeature,
  tolerance: 0,
  buffer: 256,
});
map.addSource('region-outline', {
  type: 'geojson',
  data: regionFeature,
  tolerance: 0,
  buffer: 256,
});
map.addLayer({
  id: 'region-mask-fill',
  type: 'fill',
  source: 'region-mask',
  paint: {
    'fill-color': preset.mapstage.backgroundColor,
    'fill-outline-color': preset.mapstage.backgroundColor,
    'fill-opacity': 1,
  },
});
map.addLayer({
  id: 'region-edge-seal',
  type: 'line',
  source: 'region-outline',
  layout: { 'line-join': 'round', 'line-cap': 'round' },
  paint: {
    'line-color': preset.mapstage.backgroundColor,
    'line-width': 5.5,
  },
});
map.addLayer({
  id: 'region-outline',
  type: 'line',
  source: 'region-outline',
  paint: { 'line-color': 'rgba(72, 58, 42, 0.5)', 'line-width': 1.15 },
});
if (preset.ui.showRegionIsolate) {
  fx.setTerrainEx(map, 'terrain', preset.mapstage.terrainExaggeration, { budget: false });
  var cam = fx.reliefCameraForFeature(map, regionFeature);
  if (cam) fx.jumpTo(map, cam);
}
```

`regionFeature` = `REGION_ISOLATE.narrativeFeature(raw)` (drops OSM speck rings). `maskFeature` = `REGION_ISOLATE.buildSimpleMaskGeoJSON(regionFeature)` (aliased as `buildMaskGeoJSON`). Camera: `jumpTo` + `waitIdle`.

## Water & overlays with isolate

Water and roads are served from **OpenFreeMap vector tiles** (`vl-*`) rather than a local hydrography file. When terrain-island clip is active, exterior terrain and draped vector tiles outside the silhouette are clipped on the GPU; on the world-mask path, `restackAboveOverlays` keeps `region-mask-fill` above water and road layers so exterior features stay hidden. City markers filter by anchor point via `keepsPoint` (`REGION_ISOLATE.pointInFeature`).
