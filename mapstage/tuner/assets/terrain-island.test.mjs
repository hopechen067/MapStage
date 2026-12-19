import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const api = require(join(here, 'terrain-island.js'));

function lngLatFeature(lng, lat, d) {
  return {
    type: 'Feature',
    properties: { id: 't' },
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [lng - d, lat - d],
        [lng + d, lat - d],
        [lng + d, lat + d],
        [lng - d, lat + d],
        [lng - d, lat - d],
      ]],
    },
  };
}

function tileAt(lng, lat, z) {
  const m = api.lngLatToMercator(lng, lat);
  const scale = 1 << z;
  return {
    tileID: {
      canonical: {
        z,
        x: Math.floor(m[0] * scale),
        y: Math.floor(m[1] * scale),
      },
    },
  };
}

// ── Mercator & bbox ──
{
  const origin = api.lngLatToMercator(0, 0);
  assert.ok(Math.abs(origin[0] - 0.5) < 1e-9);
  assert.ok(Math.abs(origin[1] - 0.5) < 1e-9);
  const back = api.mercatorToLngLat(...api.lngLatToMercator(116.4, 39.9));
  assert.ok(Math.abs(back[0] - 116.4) < 1e-9);
  assert.ok(Math.abs(back[1] - 39.9) < 1e-9);

  const beijing = lngLatFeature(116.4, 39.9, 0.4);
  const box = api.mercatorBbox(beijing);
  assert.ok(box && box.x1 > box.x0 && box.y1 > box.y0);
  assert.equal(api.featureFitsClipTexture({ getZoom: () => 8.2 }, beijing), true);
  assert.equal(api.featureFitsClipTexture({ getZoom: () => 14 }, beijing), false);

  const closeMerc = api.clipMercatorBbox(
    {
      getZoom: () => 11,
      getBounds: () => ({
        getWest: () => 116.2,
        getEast: () => 116.6,
        getSouth: () => 39.7,
        getNorth: () => 40.1,
      }),
    },
    beijing
  );
  assert.ok(closeMerc && closeMerc.x1 - closeMerc.x0 < box.x1 - box.x0, 'zoomed clip bbox tighter than province bbox');

  const wide = lngLatFeature(116.4, 40.2, 4);
  const wideBox = api.mercatorBbox(wide);
  const pitchedClose = api.clipMercatorBbox(
    {
      getZoom: () => 10.6,
      getPitch: () => 62,
      getCenter: () => ({ lng: 116.4, lat: 39.5 }),
      getCanvas: () => ({ clientWidth: 1400, clientHeight: 800 }),
      getBounds: () => ({
        getWest: () => 70,
        getEast: () => 140,
        getSouth: () => 15,
        getNorth: () => 55,
      }),
    },
    wide
  );
  assert.ok(
    pitchedClose && pitchedClose.x1 - pitchedClose.x0 < (wideBox.x1 - wideBox.x0) * 0.55,
    'pitched close-up clip ignores horizon-sized bounds'
  );
}

// ── Tile SAT filtering ──
{
  const beijing = lngLatFeature(116.4, 39.9, 0.4);
  const box = api.mercatorBbox(beijing);
  const insideTile = tileAt(116.4, 39.9, 6);
  const farTile = { tileID: { canonical: { z: 6, x: 1, y: 1 } } };
  assert.equal(api.tileIntersectsMerc(insideTile, box), true);
  assert.equal(api.tileIntersectsMerc(farTile, box), false);

  // Build an 8x8 clip image where ONLY the top-left 2x2 pixels are inside (red=255)
  const w = 8;
  const h = 8;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < 2; y++) {
    for (let x = 0; x < 2; x++) {
      data[(y * w + x) * 4] = 255;
    }
  }
  const quadMerc = { x0: 0.5, y0: 0.25, x1: 0.75, y1: 0.5 };
  globalThis.__antiqueTerrainClip = {
    enabled: true,
    merc: quadMerc,
    _image: { width: w, height: h, data },
  };
  // z=3 tiles inside [0.5..0.75] x [0.25..0.5]:
  // (4, 2) covers [0.5..0.625] x [0.25..0.375] -> hits top-left inside pixels
  // (5, 3) covers [0.625..0.75] x [0.375..0.5] -> inside bbox, but 0 red pixels -> culled by SAT!
  const hitTile = { tileID: { canonical: { z: 3, x: 4, y: 2 } } };
  const emptyCornerTile = { tileID: { canonical: { z: 3, x: 5, y: 3 } } };
  assert.equal(api.tileHitsClip(hitTile), true, 'SAT keeps tile overlapping inside texels');
  assert.equal(api.tileHitsClip(emptyCornerTile), false, 'SAT culls bbox-intersecting tile with zero inside texels');
  assert.deepEqual(api.filterTiles([hitTile, emptyCornerTile, farTile]), [hitTile]);
  globalThis.__antiqueTerrainClip.enabled = false;
}

// ── Drop depth & strata / water-channel logic ──
{
  const beijing = lngLatFeature(116.4, 39.9, 0.4);
  assert.ok(api.dropMetersForMap({ getZoom: () => 7.15 }, beijing) > 20000);
  assert.ok(api.dropMetersForMap({ getZoom: () => 11 }, beijing) <= 40000);
  assert.ok(api.dropMetersForMap({ getZoom: () => 3.85 }, lngLatFeature(104, 36, 18)) > 80000);

  assert.equal(api.strataUv(0, 12000), 0);
  assert.equal(api.strataUv(12000, 12000), 1);
  assert.notEqual(api.strataRgb(0.05, true)[1], api.strataRgb(0.05, false)[1]);
  assert.equal(api.isRimWaterLngLat(121.4, 36.8), true, 'Shandong bay is water rim');
  assert.equal(api.isRimWaterLngLat(103.7, 37.9), false, 'Gansu inland is land rim');

  // Sample 1000 vertical UV steps via strataRgb to verify 15/25/60 bay & 10/20/70 inland proportions
  function sampleStrataBands(water) {
    const palette = water
      ? [['mud', 61, 83, 72], ['clay', 166, 124, 82], ['rock', 58, 46, 36]]
      : [['residual', 196, 160, 106], ['weathered', 139, 115, 85], ['rock', 58, 46, 36]];
    const counts = {};
    const order = [];
    let last = '';
    for (let i = 0; i < 1000; i++) {
      const [r, g, b] = api.strataRgb((i + 0.5) / 1000, water).map((v) => Math.round(v * 255));
      const hit = palette.find(([, pr, pg, pb]) => r === pr && g === pg && b === pb);
      const name = hit ? hit[0] : 'other';
      counts[name] = (counts[name] || 0) + 1;
      if (name !== last) { order.push(name); last = name; }
    }
    return { counts, order };
  }
  const bayWall = sampleStrataBands(true);
  assert.deepEqual(bayWall.order, ['mud', 'clay', 'rock']);
  assert.equal(bayWall.counts.mud, 150);
  assert.equal(bayWall.counts.clay, 250);
  assert.equal(bayWall.counts.rock, 600);

  const inlandWall = sampleStrataBands(false);
  assert.deepEqual(inlandWall.order, ['residual', 'weathered', 'rock']);
  assert.equal(inlandWall.counts.residual, 100);
  assert.equal(inlandWall.counts.weathered, 200);
  assert.equal(inlandWall.counts.rock, 700);

  // paintClipWater marks sea pixels in green channel and clears inland windows
  const seaMerc = {
    x0: api.lngLatToMercator(120, 38)[0],
    y0: api.lngLatToMercator(120, 38)[1],
    x1: api.lngLatToMercator(123, 35)[0],
    y1: api.lngLatToMercator(123, 35)[1],
  };
  const seaImg = { width: 4, height: 4, data: new Uint8ClampedArray(4 * 4 * 4) };
  api.paintClipWater(seaImg, seaMerc);
  let seaMarked = 0;
  for (let i = 0; i < 16; i++) if (seaImg.data[i * 4 + 1] === 255) seaMarked++;
  assert.ok(seaMarked > 0, 'sea window marks green water channel');

  const inlandMerc = {
    x0: api.lngLatToMercator(95, 42)[0],
    y0: api.lngLatToMercator(95, 42)[1],
    x1: api.lngLatToMercator(102, 36)[0],
    y1: api.lngLatToMercator(102, 36)[1],
  };
  const inlandImg = { width: 4, height: 4, data: new Uint8ClampedArray(4 * 4 * 4).fill(255) };
  api.paintClipWater(inlandImg, inlandMerc);
  for (let i = 0; i < 16; i++) assert.equal(inlandImg.data[i * 4 + 1], 0, 'inland window clears green channel');

  const sky = api.islandSky();
  assert.equal(sky['fog-color'], api.VOID);
  assert.equal(api.PAPER, api.VOID);
}

// ── WebGL uploadTexture state save/restore + setClip / clearClip / remove cleanup + syncWalls ──
{
  const isolateSrc = readFileSync(join(here, 'region-isolate.js'), 'utf8');
  const islandSrc = readFileSync(join(here, 'terrain-island.js'), 'utf8');
  const ctx = { console };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  ctx.__ANTIQUE_TERRAIN_CLIP_PATCH = true;
  ctx.document = {
    createElement() {
      return {
        width: 0,
        height: 0,
        getContext() {
          return {
            fillStyle: '',
            fillRect() {},
            beginPath() {},
            moveTo() {},
            lineTo() {},
            closePath() {},
            fill() {},
            getImageData(_x, _y, w, h) {
              return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
            },
          };
        },
      };
    },
  };
  vm.runInNewContext(isolateSrc + '\n' + islandSrc, ctx);
  const Island = ctx.AntiqueTerrainIsland;
  assert.equal(Island.patched(), true);

  const prevTex = { id: 'prev-tex' };
  const deleted = [];
  let flipState = true;
  let boundTex = prevTex;
  let flipDuringUpload = null;
  let magFilter = null;
  let texSeq = 0;
  function makeMockGl(throwOnUpload = false) {
    return {
      TEXTURE_2D: 0x0de1,
      TEXTURE_BINDING_2D: 0x8069,
      UNPACK_FLIP_Y_WEBGL: 0x9240,
      TEXTURE_MIN_FILTER: 0x2801,
      TEXTURE_MAG_FILTER: 0x2800,
      TEXTURE_WRAP_S: 0x2802,
      TEXTURE_WRAP_T: 0x2803,
      LINEAR: 0x2601,
      CLAMP_TO_EDGE: 0x812f,
      RGBA: 0x1908,
      UNSIGNED_BYTE: 0x1401,
      getParameter(p) {
        if (p === this.TEXTURE_BINDING_2D) return boundTex;
        if (p === this.UNPACK_FLIP_Y_WEBGL) return flipState;
        return null;
      },
      createTexture() { return { id: 'tex-' + (++texSeq) }; },
      bindTexture(_target, t) { boundTex = t; },
      pixelStorei(p, v) { if (p === this.UNPACK_FLIP_Y_WEBGL) flipState = v; },
      texParameteri(_t, p, v) { if (p === this.TEXTURE_MAG_FILTER) magFilter = v; },
      texImage2D() {
        flipDuringUpload = flipState;
        if (throwOnUpload) throw new Error('upload failed');
      },
      deleteTexture(t) { deleted.push(t); },
    };
  }

  const gl = makeMockGl(false);
  const uploaded = Island.uploadTexture(gl, { width: 4, height: 4 });
  assert.ok(uploaded);
  assert.equal(magFilter, gl.LINEAR, 'clip texture uses LINEAR mag filter');
  assert.equal(flipDuringUpload, 0, 'UNPACK_FLIP_Y_WEBGL set to 0 during upload');
  assert.equal(flipState, true, 'UNPACK_FLIP_Y_WEBGL restored after upload');
  assert.equal(boundTex, prevTex, 'TEXTURE_2D binding restored after upload');

  const glThrow = makeMockGl(true);
  assert.throws(() => Island.uploadTexture(glThrow, { width: 4, height: 4 }), /upload failed/);
  assert.equal(flipState, true, 'UNPACK_FLIP_Y_WEBGL restored on error');
  assert.equal(boundTex, prevTex, 'TEXTURE_2D binding restored on error');
  assert.equal(deleted.length, 1, 'failed texture deleted on error');

  // setClip -> repeated setClip -> map 'remove' cleanup
  deleted.length = 0;
  const feat = lngLatFeature(116, 40, 1);
  function makeMockMap(glCtx) {
    let removeHandlers = [];
    let repaints = 0;
    let hasWall = false;
    let removedLayers = [];
    return {
      painter: { context: { gl: glCtx } },
      getZoom: () => 6,
      getPitch: () => 20,
      getCenter: () => ({ lng: 116, lat: 40 }),
      getCanvas: () => ({ clientWidth: 1280, clientHeight: 720 }),
      once(ev, fn) { if (ev === 'remove') removeHandlers.push(fn); },
      off(ev, fn) { if (ev === 'remove') removeHandlers = removeHandlers.filter((f) => f !== fn); },
      emitRemove() { const list = removeHandlers.splice(0); list.forEach((fn) => fn()); },
      removeListenerCount: () => removeHandlers.length,
      triggerRepaint() { repaints++; },
      repaints: () => repaints,
      getLayer(id) { return hasWall && id === Island.WALL_LAYER_ID ? { id } : null; },
      removeLayer(id) { if (id === Island.WALL_LAYER_ID) { hasWall = false; removedLayers.push(id); } },
      setHasWall(v) { hasWall = v; },
      removedLayers: () => removedLayers,
    };
  }

  const map1 = makeMockMap(gl);
  const r1 = Island.setClip(map1, feat);
  assert.equal(r1.ok, true);
  assert.equal(r1.enabled, true);
  assert.equal(map1.removeListenerCount(), 1);
  // Repeated setClip skips re-upload and never duplicates remove hook
  const r2 = Island.setClip(map1, feat);
  assert.equal(r2.skipped, true);
  assert.equal(map1.removeListenerCount(), 1);
  Island.setClip(map1, feat, { force: true });
  assert.equal(map1.removeListenerCount(), 1);

  const activeTex = ctx.__antiqueTerrainClip.texture;
  assert.ok(activeTex && ctx.__antiqueTerrainClip._image);
  // Trigger map removal without explicit clearClip(map1)
  map1.emitRemove();
  assert.equal(ctx.__antiqueTerrainClip.enabled, false);
  assert.equal(ctx.__antiqueTerrainClip.texture, null);
  assert.equal(ctx.__antiqueTerrainClip._image, null);
  assert.equal(ctx.__antiqueTerrainClip._sat, null);
  assert.ok(deleted.includes(activeTex), 'remove hook deletes GPU texture');

  // Explicit clearClip unbinds remove hook and cleans state
  Island.setClip(map1, feat);
  assert.equal(map1.removeListenerCount(), 1);
  const cleared = Island.clearClip(map1);
  assert.deepEqual(Object.assign({}, cleared), { ok: true, enabled: false });
  assert.equal(map1.removeListenerCount(), 0);
  assert.equal(ctx.__antiqueTerrainClip.texture, null);

  // syncWalls is remove-only: skips repaint if absent, removes & repaints if present
  const beforeRepaints = map1.repaints();
  Island.syncWalls(map1);
  assert.equal(map1.repaints(), beforeRepaints, 'syncWalls skips repaint when wall already absent');
  map1.setHasWall(true);
  Island.syncWalls(map1);
  assert.deepEqual(map1.removedLayers(), [Island.WALL_LAYER_ID]);
  assert.equal(map1.repaints(), beforeRepaints + 1, 'syncWalls removes stale wall layer and repaints');
}

console.log('terrain-island tests passed');
