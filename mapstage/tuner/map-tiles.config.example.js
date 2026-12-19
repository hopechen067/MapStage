/**
 * Map tile configuration (EXAMPLE — copy to map-tiles.config.js).
 *
 * Defaults ship EOX Sentinel-2 in map-tiles.config.js. Do not hard-wire
 * vendor endpoints you are not allowed to redistribute.
 *
 * You may only enable satellite tiles if your use is allowed by that provider
 * (official key / contract / self-hosted cache). This project grants no tile license.
 *
 * Optional override file (gitignored): map-tiles.config.local.js
 * loaded after map-tiles.config.js if present — use for personal keys.
 *
 * Optional comparison image for the tuner's「参考图」pip / split view
 * (no image ships with the repo; the UI stays hidden unless this is set):
 *   window.MAPSTAGE_REF_SRC = 'my-reference.jpg';
 *   window.MAPSTAGE_REF_LABEL = '参考图 · 手绘古地图';
 */
window.MAP_TILE_CONFIG = {
  /**
   * Optional raster basemap (satellite or other).
   * Leave tiles empty / enabled:false for terrain + water + CSS-only demo.
   */
  satellite: {
    // OSS default (also in map-tiles.config.js): EOX Sentinel-2 cloudless
    enabled: true,
    tiles: [
      // Note {z}/{y}/{x} order for this WMTS template
      'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2020_3857/default/g/{z}/{y}/{x}.jpg',
    ],
    tileSize: 256,
    maxzoom: 14,
    attribution:
      'Sentinel-2 cloudless © <a href="https://s2maps.eu">EOX</a> · modified Copernicus Sentinel data 2020',
    // Source id used in MapLibre style (keep stable if you migrate presets)
    sourceId: 'basemapRaster',
    layerId: 'satellite',
    // Other basemaps (local only): tiles: ['https://YOUR-HOST/{z}/{x}/{y}.png'],
  },

  /**
   * Terrarium-encoded DEM (required for hillshade + setTerrain).
   * encoding MUST remain 'terrarium'.
   */
  terrain: {
    enabled: true,
    tiles: [
      'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png',
      'https://elevation-tiles-prod.s3.amazonaws.com/terrarium/{z}/{x}/{y}.png',
    ],
    tileSize: 256,
    maxzoom: 15,
    // Optional: hillshade + color-relief LOD (default 12). Mesh still uses maxzoom.
    // visualMaxzoom: 12,
    encoding: 'terrarium',
    attribution: '© AWS Terrain Tiles (Terrarium)',
    sourceId: 'terrain',
  },

  /**
   * 夜光（「夜景」底图）。默认 = 自制夜光：scripts/bake-night-lights.mjs 用 GeoNames 居民点烘焙的
   * 墨卡托 PNG（assets/night-lights.png，bounds 与脚本一致）。可换成：
   *   NASA 低清城市灯光（等经纬全球图，浏览器里重投影）：
   *     image: 'https://cdn.jsdelivr.net/gh/mrdoob/three.js@r160/examples/textures/planets/earth_lights_2048.png',
   *     attribution: 'City lights: NASA Earth Observatory',
   *   NASA GIBS 高清瓦片（公共领域，maxzoom 8）：
   *     tiles: ['https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/2016-01-01/GoogleMapsCompatible_Level8/{z}/{y}/{x}.png'],
   *     attribution: 'VIIRS Black Marble: NASA',
   */
  nightLights: {
    image: 'assets/night-lights.png',
    bounds: [60, -2, 150, 56],
    attribution: 'Night lights simulated from GeoNames (CC BY 4.0)',
  },

  /** Short label for the on-map attribution strip */
  uiAttribution: '底图：EOX Sentinel-2 cloudless · 地形 DEM：AWS Terrarium',
};
