import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { patch, patchBindTextureOrder, verifyPatched } from './patch-maplibre-terrain-clip.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const vendorPath = join(here, '..', 'vendor', 'maplibre-gl.js');
const vendor = readFileSync(vendorPath, 'utf8');

// 1. Live vendor/maplibre-gl.js passes verifyPatched and is 100% byte-identical under patch()
assert.doesNotThrow(() => verifyPatched(vendor));
const repatched = patch(vendor);
assert.equal(repatched, vendor, 'patch(vendor) must be byte-identical and idempotent');

// 2. patchBindTextureOrder fixes legacy TEXTURE0 clobber ordering & rejects missing TEXTURE4
const buggy = `function bindAntiqueTerrainClip(context, gl, uniformValues) {
    const clip = typeof globalThis !== 'undefined' ? globalThis.__antiqueTerrainClip : null;
    if (!context.__antiqueClipDummy) {
        const dummy = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, dummy);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
        context.__antiqueClipDummy = dummy;
    }
    context.activeTexture.set(gl.TEXTURE4);
}`;
const fixed = patchBindTextureOrder(buggy);
assert.ok(
  fixed.indexOf('context.activeTexture.set(gl.TEXTURE4)') < fixed.indexOf('if (!context.__antiqueClipDummy)'),
  'patchBindTextureOrder must move TEXTURE4 before __antiqueClipDummy creation'
);
assert.throws(
  () => patchBindTextureOrder('function bindAntiqueTerrainClip(context, gl) { if (!context.__antiqueClipDummy) {} }'),
  /TEXTURE4/
);

// 3. verifyPatched catches regressions in key invariants
assert.throws(
  () => verifyPatched(vendor.replace('if(wall){float uv=clamp(drop,0.0,1.0)', 'if(wall){float shade=1.0')),
  /strata/
);
assert.throws(
  () => verifyPatched(vendor + '\nnoperspective in float v_drop;'),
  /affine 0-1 wall shade/
);
assert.throws(
  () => verifyPatched(vendor.replaceAll('context.activeTexture.set(gl.TEXTURE4);', '// removed')),
  /TEXTURE4/
);

// 4. Fresh patch on a minimal upstream MapLibre 5.6.0 fixture produces valid, idempotent output
const upstreamFixture = [
  "var terrainFrag = 'uniform sampler2D u_texture;uniform vec4 u_fog_color;uniform vec4 u_horizon_color;uniform float u_fog_ground_blend;uniform float u_fog_ground_blend_opacity;uniform float u_horizon_fog_blend;uniform bool u_is_globe_mode;in vec2 v_texture_pos;in float v_fog_depth;void main() {vec4 surface_color=texture(u_texture,vec2(v_texture_pos.x,1.0-v_texture_pos.y));if (!u_is_globe_mode && v_fog_depth > u_fog_ground_blend) {fragColor=surface_color;}}';",
  "var terrainDepthFrag = 'in float v_depth;void main() {fragColor=pack(v_depth);}';",
  "var terrainCoordsFrag = 'precision mediump float;uniform sampler2D u_texture;uniform float u_terrain_coords_id;in vec2 v_texture_pos;void main() {vec4 rgba=texture(u_texture,v_texture_pos);}';",
  "var projectionMercatorVert = 'float projectLineThickness(float tileY) {return 1.0;}';",
  "var terrainVert = 'in vec3 a_pos3d;uniform mat4 u_fog_matrix;uniform float u_ele_delta;out vec2 v_texture_pos;out float v_fog_depth;void main() {float ele=get_elevation(a_pos3d.xy);float ele_delta=a_pos3d.z==1.0 ? u_ele_delta : 0.0;v_texture_pos=a_pos3d.xy/8192.0;gl_Position=projectTileFor3D(a_pos3d.xy,ele-ele_delta);vec4 pos=u_fog_matrix*vec4(a_pos3d.xy,ele,1.0);}';",
  "var terrainVertDepth = 'in vec3 a_pos3d;uniform float u_ele_delta;out float v_depth;void main() {float ele=get_elevation(a_pos3d.xy);float ele_delta=a_pos3d.z==1.0 ? u_ele_delta : 0.0;gl_Position=projectTileFor3D(a_pos3d.xy,ele-ele_delta);v_depth=gl_Position.z/gl_Position.w;}';",
  "var terrainVertCoords = 'in vec3 a_pos3d;uniform float u_ele_delta;out vec2 v_texture_pos;void main() {float ele=get_elevation(a_pos3d.xy);float ele_delta=a_pos3d.z==1.0 ? u_ele_delta : 0.0;v_texture_pos=a_pos3d.xy/8192.0;gl_Position=projectTileFor3D(a_pos3d.xy,ele-ele_delta);}';",
  "const terrainUniforms = (context, locations) => ({\n    'u_texture': new performance$1.Uniform1i(context, locations.u_texture),\n});",
  "const terrainDepthUniforms = (context, locations) => ({\n    'u_ele_delta': new performance$1.Uniform1f(context, locations.u_ele_delta)\n});",
  "const terrainCoordsUniforms = (context, locations) => ({\n    'u_texture': new performance$1.Uniform1i(context, locations.u_texture),\n});",
  "const terrainUniformValues = (eleDelta, fogMatrix, sky, pitch, isGlobeMode) => ({\n    'u_texture': 0,\n});",
  "const terrainDepthUniformValues = (eleDelta) => ({\n    'u_ele_delta': eleDelta\n});",
  "const terrainCoordsUniformValues = (coordsId, eleDelta) => ({\n    'u_terrain_coords_id': coordsId / 255,\n});",
  "function drawDepth(painter, terrain) {\n        const uniformValues = terrainDepthUniformValues(terrain.getMeshFrameDelta(tr.zoom));\n        program.draw(context, gl.TRIANGLES, depthMode, StencilMode.disabled, colorMode, CullFaceMode.backCCW, uniformValues, terrainData, projectionData, 'terrain', mesh.vertexBuffer, mesh.indexBuffer, mesh.segments);\n}",
  "function drawCoords(painter, terrain) {\n        const uniformValues = terrainCoordsUniformValues(255 - terrain.coordsIndex.length, terrain.getMeshFrameDelta(tr.zoom));\n        const projectionData = tr.getProjectionData({ overscaledTileID: tile.tileID, applyTerrainMatrix: false, applyGlobeMatrix: true });\n        program.draw(context, gl.TRIANGLES, depthMode, StencilMode.disabled, colorMode, CullFaceMode.backCCW, uniformValues, terrainData, projectionData, 'terrain', mesh.vertexBuffer, mesh.indexBuffer, mesh.segments);\n}",
  "function drawTerrain(painter, terrain) {\n        const uniformValues = terrainUniformValues(eleDelta, fogMatrix, painter.style.sky, tr.pitch, isRenderingGlobe);\n        const projectionData = tr.getProjectionData({ overscaledTileID: tile.tileID, applyTerrainMatrix: false, applyGlobeMatrix: true });\n        program.draw(context, gl.TRIANGLES, depthMode, StencilMode.disabled, colorMode, CullFaceMode.backCCW, uniformValues, terrainData, projectionData, 'terrain', mesh.vertexBuffer, mesh.indexBuffer, mesh.segments);\n}",
  "    getRenderableTiles() {\n        return this._renderableTilesKeys.map(key => this.getTileByID(key));\n    }",
  "        const key = `m_${northPole ? 'n' : ''}_${southPole ? 's' : ''}`;\n        vertexArray.emplaceBack(x * delta, y * delta, 0);\n        const northY = northPole ? performance$1.NORTH_POLE_Y : 0;\n        const southY = southPole ? performance$1.SOUTH_POLE_Y : performance$1.EXTENT;\n        vertexArray.emplaceBack(x * performance$1.EXTENT, y * delta, z);",
].join('\n');

const freshPatched = patch(upstreamFixture);
assert.doesNotThrow(() => verifyPatched(freshPatched));
assert.equal(patch(freshPatched), freshPatched, 'freshly patched output must be idempotent');
assert.ok(freshPatched.includes('bindAntiqueTerrainClip(context, gl, uniformValues);'));
assert.ok(freshPatched.includes('clip.filterTiles(tiles)'));

console.log('patch-maplibre-terrain-clip.test.mjs ok');
