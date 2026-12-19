/**
 * Isolate island skirt / seam / strata contract.
 *
 * Verifies the live MapLibre terrain-clip patch (vendor/maplibre-gl.js &
 * scripts/patch-maplibre-terrain-clip.mjs) and the live terrain-island.js
 * water-channel / strata / clip behavioral contracts.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const vendor = readFileSync(join(here, '..', 'vendor', 'maplibre-gl.js'), 'utf8');
const patch = readFileSync(join(here, '..', 'scripts', 'patch-maplibre-terrain-clip.mjs'), 'utf8');
const Island = require(join(here, 'terrain-island.js'));

// ── Live MapLibre terrain-clip patch contracts ──
const patchChecks = [
  ['vendor carries terrain clip patch marker', vendor.includes('__ANTIQUE_TERRAIN_CLIP_PATCH')],
  ['vendor binds terrain clip helper', vendor.includes('bindAntiqueTerrainClip')],
  ['TEXTURE4 activated before creating dummy clip texture',
    vendor.indexOf('context.activeTexture.set(gl.TEXTURE4)') > 0 &&
    vendor.indexOf('context.activeTexture.set(gl.TEXTURE4)') < vendor.indexOf('context.__antiqueClipDummy')],
  ['bilinear clip helper & texel uniform bound',
    vendor.includes('float antiqueClipBi(vec2 uv)') && vendor.includes('u_clip_texels')],
  ['multi-scale normalized Sobel rim snap',
    vendor.includes('vec2 antiqueClipSobel(vec2 uv,vec2 st)') &&
    vendor.includes('g+=s1*inversesqrt(n1)') &&
    vendor.includes('for(int i=0;i<14;i++)')],
  ['diagonal rim snap fallback present', vendor.includes('if(dot(dir,dir)<1.0e-12)')],
  ['outside verts and skirts drop by u_clip_drop',
    vendor.includes('if(!inside){ele_delta=max(ele_delta,u_clip_drop);v_drop=u_clip_drop;}') &&
    vendor.includes('gl_Position=projectTileFor3D(p2,get_elevation(p2)-ele_delta)')],
  ['affine 0-1 shade varyings (highp) reconstruct wall UV without noperspective',
    vendor.includes('out highp float v_drop_w') &&
    vendor.includes('in highp float v_drop_w') &&
    vendor.includes('v_drop_w=(v_drop>80.0?1.0:0.0)*gl_Position.w') &&
    vendor.includes('float drop=v_drop_w/max(v_clip_w,1.0e-12)') &&
    !vendor.includes('noperspective')],
  ['live discard keeps mixed mesh skirt walls',
    vendor.includes('if(outside&&!mixed)discard') &&
    !vendor.includes('if(outside)discard;')],
  ['wall skips fog/sky/horizon tint',
    vendor.includes('if (!wall&&!u_is_globe_mode && v_fog_depth > u_fog_ground_blend)')],
  ['water palette (mud/clay/bedrock) & land palette (residual/weathered/bedrock) in shader',
    vendor.includes('b0=0.15;b1=0.40') &&
    vendor.includes('b0=0.10;b1=0.30') &&
    vendor.includes('vec3(61.0,83.0,72.0)/255.0') &&
    vendor.includes('vec3(166.0,124.0,82.0)/255.0') &&
    vendor.includes('vec3(196.0,160.0,106.0)/255.0') &&
    vendor.includes('vec3(139.0,115.0,85.0)/255.0') &&
    vendor.includes('vec3(58.0,46.0,36.0)/255.0')],
  ['patch script live modes match vendor (SKIRT_WALL + RIM_SMOOTH + SHADE01)',
    patch.includes('const CLIP_DISCARD = CLIP_DISCARD_SKIRT_WALL') &&
    patch.includes('const CLIP_VERT_SAMPLE = CLIP_VERT_SAMPLE_RIM_SMOOTH') &&
    patch.includes('const CLIP_SIDE_TINT = CLIP_SIDE_TINT_SHADE01')],
];
for (const [name, ok] of patchChecks) {
  assert.ok(ok, 'FAIL ' + name);
}

// ── Live geological strata & water-channel behavioral contracts ──
function rgb255(arr) {
  return arr.map((v) => Math.round(v * 255));
}

assert.equal(Island.strataUv(0, 12000), 0, 'UV 0 is top rim');
assert.equal(Island.strataUv(12000, 12000), 1, 'UV 1 is skirt bottom');
assert.equal(Island.strataUv(-50, 12000), 0, 'negative drop clamps to 0');
assert.equal(Island.strataUv(50000, 12000), 1, 'excess drop clamps to 1');

// Bay (water-facing) strata stack: 0.00-0.15 mud, 0.15-0.40 clay, 0.40-1.00 bedrock
const bayTop = rgb255(Island.strataRgb(0.05, true));
const bayMid = rgb255(Island.strataRgb(0.25, true));
const bayBase = rgb255(Island.strataRgb(0.7, true));
assert.deepEqual(bayTop, [61, 83, 72], 'bay top is marine mud #3D5348');
assert.deepEqual(bayMid, [166, 124, 82], 'bay mid is gravel clay #A67C52');
assert.deepEqual(bayBase, [58, 46, 36], 'bay base is bedrock #3A2E24');
assert.ok(bayTop[1] > bayTop[0] && !(bayTop[2] > bayTop[0] && bayTop[2] > bayTop[1]), 'bay mud is green-tinted, not blue-gray');
assert.ok(bayBase[0] > bayBase[2], 'bedrock is warm brown R>B');

// Inland strata stack: 0.00-0.10 residual, 0.10-0.30 weathered, 0.30-1.00 bedrock
const landTop = rgb255(Island.strataRgb(0.05, false));
const landMid = rgb255(Island.strataRgb(0.2, false));
const landBase = rgb255(Island.strataRgb(0.7, false));
assert.deepEqual(landTop, [196, 160, 106], 'inland top is residual #C4A06A');
assert.deepEqual(landMid, [139, 115, 85], 'inland mid is weathered #8B7355');
assert.deepEqual(landBase, [58, 46, 36], 'inland base is shared bedrock #3A2E24');
assert.notDeepEqual(bayTop, landTop, 'bay and inland top palettes differ');

// Bedding contact line
assert.deepEqual(
  rgb255(Island.strataRgb(0.15, true, { lineWidth: 0.01 })),
  [26, 20, 16],
  'bedding line renders at water mud/clay contact'
);
assert.deepEqual(
  rgb255(Island.strataRgb(0.3, false, { lineWidth: 0.01 })),
  [26, 20, 16],
  'bedding line renders at land weathered/bedrock contact'
);

// Water vs inland rim classification
assert.equal(Island.isRimWaterLngLat(121.4, 36.8), true, 'Yellow Sea / Shandong bay is water rim');
assert.equal(Island.isRimWaterLngLat(103.7, 37.9), false, 'Gansu inland is land rim');

// No blue-gray band anywhere in either vertical strata column
for (const water of [true, false]) {
  for (let i = 0; i < 100; i++) {
    const [r, g, b] = rgb255(Island.strataRgb((i + 0.5) / 100, water));
    assert.ok(!(b > r && b > g), 'strata column must never emit blue-gray');
  }
}

// Dead overlay wall builder is removed; syncWalls is remove-only
assert.equal(Island.buildWallPositions, undefined, 'dead overlay wall builder removed');
assert.equal(Island.roundCornerArcs, undefined, 'dead rim arc-rounder removed');
let removedId = null;
let repaintCount = 0;
const fakeMap = {
  getLayer: (id) => (id === Island.WALL_LAYER_ID && !removedId ? { id } : null),
  removeLayer: (id) => { removedId = id; },
  triggerRepaint: () => { repaintCount += 1; },
};
Island.syncWalls(fakeMap);
assert.equal(removedId, Island.WALL_LAYER_ID, 'syncWalls removes legacy overlay wall if present');
assert.equal(repaintCount, 1);
Island.syncWalls(fakeMap);
assert.equal(repaintCount, 1, 'syncWalls skips repaint when already absent');

console.log('isolate-skirt-seam tests passed');
