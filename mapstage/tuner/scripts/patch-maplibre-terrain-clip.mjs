/**
 * Patch MapLibre GL JS 5.6.0-dev so terrain fragments outside a clip
 * texture are discarded, island side walls render geological strata,
 * and getRenderableTiles can skip exterior tiles.
 *
 * Input:  mapstage/.cache/maplibre/maplibre-gl-dev.js
 * Output: mapstage/tuner/vendor/maplibre-gl.js
 *
 * Usage:
 *   node mapstage/tuner/scripts/patch-maplibre-terrain-clip.mjs
 *   node mapstage/tuner/scripts/patch-maplibre-terrain-clip.mjs --vendor-only
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const src = join(root, '.cache', 'maplibre', 'maplibre-gl-dev.js');
const destDir = join(root, 'tuner', 'vendor');
const dest = join(destDir, 'maplibre-gl.js');

export const CLIP_FRAG_PREFIX =
  'uniform sampler2D u_clip;uniform highp float u_clip_enabled;uniform highp vec2 u_clip_origin;uniform highp vec2 u_clip_size;uniform highp float u_clip_drop;uniform vec4 u_clip_side_color;in highp vec2 v_mercator;in float v_clip;in float v_drop;in highp float v_drop_w;in highp float v_clip_w;in float v_skirt;';

const FOG_IF = 'if (!u_is_globe_mode && v_fog_depth > u_fog_ground_blend)';
const FOG_IF_SKIP_WALL = 'if (!wall&&!u_is_globe_mode && v_fog_depth > u_fog_ground_blend)';

// Discard fully-outside dropped floor; keep mixed triangles (incl. tile skirts
// straddling the clip contour) as visible side walls. Wall tint uses affine
// 0-1 shade = v_drop_w / v_clip_w (avoiding mediump overflow and gl_FragCoord.w).
const CLIP_DISCARD_SKIRT_WALL =
  'float dg=fwidth(v_drop);vec2 cuf=(v_mercator-u_clip_origin)/max(u_clip_size,vec2(1.0e-12));bool outside=u_clip_enabled>0.5&&(cuf.x<0.0||cuf.y<0.0||cuf.x>1.0||cuf.y>1.0||texture(u_clip,cuf).r<0.5);bool mixed=dg>0.05;if(outside&&!mixed)discard;float drop=v_drop_w/max(v_clip_w,1.0e-12);bool wall=u_clip_enabled>0.5&&drop>0.004;';
export const CLIP_DISCARD = CLIP_DISCARD_SKIRT_WALL;

// Location strata on mixed walls only. UV 0 = top rim, 1 = skirt bottom.
// Clip G = water-facing rim (mud/clay/bedrock vs residual/weathered/bedrock).
const CLIP_SIDE_TINT_SHADE01 =
  'if(wall){float uv=clamp(drop,0.0,1.0);vec2 e=max(fwidth(cuf),vec2(1.0e-5));vec2 gr=vec2(texture(u_clip,clamp(cuf+vec2(e.x,0.0),0.0,1.0)).r-texture(u_clip,clamp(cuf-vec2(e.x,0.0),0.0,1.0)).r,texture(u_clip,clamp(cuf+vec2(0.0,e.y),0.0,1.0)).r-texture(u_clip,clamp(cuf-vec2(0.0,e.y),0.0,1.0)).r);float g2=dot(gr,gr);vec2 od=g2>1.0e-12?-gr*inversesqrt(g2):vec2(0.0);float water=texture(u_clip,clamp(cuf+od*max(e,vec2(1.0e-4))*3.0,0.0,1.0)).g;float n=fract(sin(dot(cuf,vec2(127.1,311.7)))*43758.5453);uv=clamp(uv+0.044*(cuf.x+cuf.y*0.35-0.7)+0.02*(n-0.5),0.0,1.0);vec3 rock=vec3(58.0,46.0,36.0)/255.0;vec3 c;float b0;float b1;if(water>0.5){b0=0.15;b1=0.40;c=uv<b0?vec3(61.0,83.0,72.0)/255.0:uv<b1?vec3(166.0,124.0,82.0)/255.0:rock;}else{b0=0.10;b1=0.30;c=uv<b0?vec3(196.0,160.0,106.0)/255.0:uv<b1?vec3(139.0,115.0,85.0)/255.0:rock;}float fw=max(fwidth(uv),1.0e-6);float line=max(1.0-smoothstep(0.0,fw,abs(uv-b0)),1.0-smoothstep(0.0,fw,abs(uv-b1)));c=mix(c,vec3(26.0,20.0,16.0)/255.0,line);surface_color=vec4(c,1.0);}';
export const CLIP_SIDE_TINT = CLIP_SIDE_TINT_SHADE01;

export const CLIP_VERT_UNIFORMS =
  'uniform sampler2D u_clip;uniform highp vec2 u_clip_origin;uniform highp vec2 u_clip_size;uniform highp float u_clip_drop;uniform highp vec2 u_clip_texels;';

// Vertex textures often ignore LINEAR. 4-tap bilinear at texel centers +
// per-scale normalized 8-connected Sobel rebuilds the smooth 0.5 iso contour.
const CLIP_VERT_HELPER_BI =
  'float antiqueClipBi(vec2 uv){vec2 tsz=max(u_clip_texels,vec2(1.0));vec2 tex=1.0/tsz;vec2 p=clamp(uv,0.0,1.0)*tsz-0.5;vec2 i0=floor(p);vec2 f=fract(p);vec2 c0=(i0+0.5)*tex;float s00=texture(u_clip,clamp(c0,0.0,1.0)).r;float s10=texture(u_clip,clamp(c0+vec2(tex.x,0.0),0.0,1.0)).r;float s01=texture(u_clip,clamp(c0+vec2(0.0,tex.y),0.0,1.0)).r;float s11=texture(u_clip,clamp(c0+tex,0.0,1.0)).r;return mix(mix(s00,s10,f.x),mix(s01,s11,f.x),f.y);}';
const CLIP_VERT_HELPER_SOBEL =
  'vec2 antiqueClipSobel(vec2 uv,vec2 st){float tl=antiqueClipBi(uv+vec2(-st.x,-st.y));float t=antiqueClipBi(uv+vec2(0.0,-st.y));float tr=antiqueClipBi(uv+vec2(st.x,-st.y));float l=antiqueClipBi(uv+vec2(-st.x,0.0));float r=antiqueClipBi(uv+vec2(st.x,0.0));float bl=antiqueClipBi(uv+vec2(-st.x,st.y));float b=antiqueClipBi(uv+vec2(0.0,st.y));float br=antiqueClipBi(uv+vec2(st.x,st.y));return vec2((tr+2.0*r+br)-(tl+2.0*l+bl),(bl+2.0*b+br)-(tl+2.0*t+tr));}';
const CLIP_VERT_HELPER = CLIP_VERT_HELPER_BI + CLIP_VERT_HELPER_SOBEL;

const CLIP_VERT_SOBEL_ACCUM =
  'vec2 tex=1.0/max(u_clip_texels,vec2(1.0));vec2 g=vec2(0.0);vec2 s1=antiqueClipSobel(cu,tex);float n1=dot(s1,s1);if(n1>1.0e-12)g+=s1*inversesqrt(n1);vec2 s2=antiqueClipSobel(cu,2.0*tex);float n2=dot(s2,s2);if(n2>1.0e-12)g+=0.4*s2*inversesqrt(n2);vec2 s4=antiqueClipSobel(cu,4.0*tex);float n4=dot(s4,s4);if(n4>1.0e-12)g+=0.15*s4*inversesqrt(n4);';

const CLIP_VERT_SAMPLE_RIM_SMOOTH =
  'vec2 p2=a_pos3d.xy;v_skirt=a_pos3d.z;v_clip=1.0;v_drop=0.0;if(u_clip_enabled>0.5){vec2 orig=u_projection_tile_mercator_coords.xy;vec2 sc=max(u_projection_tile_mercator_coords.zw,vec2(1.0e-12));vec2 duv=(sc*64.0)/max(u_clip_size,vec2(1.0e-12));vec2 cu=(v_mercator-u_clip_origin)/max(u_clip_size,vec2(1.0e-12));bool nearBox=cu.x>=-duv.x&&cu.y>=-duv.y&&cu.x<=1.0+duv.x&&cu.y<=1.0+duv.y;float cr=antiqueClipBi(cu);float nMax=cr;float nMin=cr;if(nearBox){float nb;nb=antiqueClipBi(cu+vec2(duv.x,0.0));nMax=max(nMax,nb);nMin=min(nMin,nb);nb=antiqueClipBi(cu+vec2(-duv.x,0.0));nMax=max(nMax,nb);nMin=min(nMin,nb);nb=antiqueClipBi(cu+vec2(0.0,duv.y));nMax=max(nMax,nb);nMin=min(nMin,nb);nb=antiqueClipBi(cu+vec2(0.0,-duv.y));nMax=max(nMax,nb);nMin=min(nMin,nb);nb=antiqueClipBi(cu+vec2(duv.x,duv.y));nMax=max(nMax,nb);nMin=min(nMin,nb);nb=antiqueClipBi(cu+vec2(duv.x,-duv.y));nMax=max(nMax,nb);nMin=min(nMin,nb);nb=antiqueClipBi(cu+vec2(-duv.x,duv.y));nMax=max(nMax,nb);nMin=min(nMin,nb);nb=antiqueClipBi(cu+vec2(-duv.x,-duv.y));nMax=max(nMax,nb);nMin=min(nMin,nb);}bool inside=cr>=0.5;bool rim=nearBox&&nMin<0.5&&nMax>=0.5;v_clip=inside?1.0:0.0;if(rim){' +
  CLIP_VERT_SOBEL_ACCUM +
  'float g2=dot(g,g);vec2 dir=vec2(0.0);if(g2>1.0e-12){dir=g*inversesqrt(g2);if(inside)dir=-dir;}if(dot(dir,dir)<1.0e-12){vec2 o;float tt;o=vec2(duv.x,0.0);tt=antiqueClipBi(cu+o);if((inside&&tt<0.5)||(!inside&&tt>=0.5))dir=o;o=vec2(-duv.x,0.0);tt=antiqueClipBi(cu+o);if(dot(dir,dir)<1.0e-12&&((inside&&tt<0.5)||(!inside&&tt>=0.5)))dir=o;o=vec2(0.0,duv.y);tt=antiqueClipBi(cu+o);if(dot(dir,dir)<1.0e-12&&((inside&&tt<0.5)||(!inside&&tt>=0.5)))dir=o;o=vec2(0.0,-duv.y);tt=antiqueClipBi(cu+o);if(dot(dir,dir)<1.0e-12&&((inside&&tt<0.5)||(!inside&&tt>=0.5)))dir=o;o=vec2(duv.x,duv.y);tt=antiqueClipBi(cu+o);if(dot(dir,dir)<1.0e-12&&((inside&&tt<0.5)||(!inside&&tt>=0.5)))dir=o;o=vec2(duv.x,-duv.y);tt=antiqueClipBi(cu+o);if(dot(dir,dir)<1.0e-12&&((inside&&tt<0.5)||(!inside&&tt>=0.5)))dir=o;o=vec2(-duv.x,duv.y);tt=antiqueClipBi(cu+o);if(dot(dir,dir)<1.0e-12&&((inside&&tt<0.5)||(!inside&&tt>=0.5)))dir=o;o=vec2(-duv.x,-duv.y);tt=antiqueClipBi(cu+o);if(dot(dir,dir)<1.0e-12&&((inside&&tt<0.5)||(!inside&&tt>=0.5)))dir=o;float d2=dot(dir,dir);if(d2>1.0e-12)dir*=inversesqrt(d2);}if(dot(dir,dir)>1.0e-12){float lo=0.0;float hi=1.6;for(int i=0;i<14;i++){float mid=0.5*(lo+hi);vec2 t=cu+dir*(duv*mid);float s=antiqueClipBi(t);if(inside){if(s>=0.5)lo=mid;else hi=mid;}else{if(s<0.5)lo=mid;else hi=mid;}}float land=inside?hi:max(lo-0.12,0.0);cu=cu+dir*(duv*land);v_mercator=u_clip_origin+cu*u_clip_size;p2=(v_mercator-orig)/sc;}}if(!inside){ele_delta=max(ele_delta,u_clip_drop);v_drop=u_clip_drop;}}';
export const CLIP_VERT_SAMPLE = CLIP_VERT_SAMPLE_RIM_SMOOTH;

const ELE_DELTA_GATED =
  'float ele_delta=(a_pos3d.z==1.0 && u_clip_enabled<0.5) ? u_ele_delta : 0.0;';

const BIND_FN = `function bindAntiqueTerrainClip(context, gl, uniformValues) {
    const clip = typeof globalThis !== 'undefined' ? globalThis.__antiqueTerrainClip : null;
    context.activeTexture.set(gl.TEXTURE4);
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
    const tex = clip && clip.enabled && clip.texture ? clip.texture : context.__antiqueClipDummy;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    uniformValues.u_clip = 4;
    uniformValues.u_clip_enabled = clip && clip.enabled && clip.texture ? 1 : 0;
    uniformValues.u_clip_origin = clip && clip.origin ? clip.origin : [0, 0];
    uniformValues.u_clip_size = clip && clip.size ? clip.size : [1, 1];
    uniformValues.u_clip_drop = clip && clip.drop > 0 ? clip.drop : 12000;
    uniformValues.u_clip_texels = clip && clip._size ? clip._size : [1, 1];
    uniformValues.u_clip_side_color = clip && clip.sideColor ? clip.sideColor : [0.427, 0.29, 0.212, 1];
}

`;

function mustReplace(hay, needle, replacement, label) {
  if (!hay.includes(needle)) {
    throw new Error('patch miss: ' + label);
  }
  const next = hay.replace(needle, replacement);
  if (next === hay) throw new Error('patch no-op: ' + label);
  return next;
}

export function patchBindTextureOrder(s) {
  const buggyBind = `    if (!context.__antiqueClipDummy) {
        const dummy = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, dummy);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
        context.__antiqueClipDummy = dummy;
    }
    context.activeTexture.set(gl.TEXTURE4);`;
  const fixedBind = `    context.activeTexture.set(gl.TEXTURE4);
    if (!context.__antiqueClipDummy) {
        const dummy = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, dummy);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
        context.__antiqueClipDummy = dummy;
    }`;
  if (s.includes(buggyBind)) {
    s = s.split(buggyBind).join(fixedBind);
  }
  const fnStart = s.indexOf('function bindAntiqueTerrainClip(');
  if (fnStart < 0) {
    throw new Error('bindAntiqueTerrainClip missing');
  }
  const fnSlice = s.slice(fnStart, fnStart + 1200);
  const activeIdx = fnSlice.indexOf('context.activeTexture.set(gl.TEXTURE4)');
  const dummyIdx = fnSlice.indexOf('if (!context.__antiqueClipDummy)');
  if (activeIdx < 0 || dummyIdx < 0 || activeIdx > dummyIdx) {
    throw new Error('bindAntiqueTerrainClip must switch to TEXTURE4 before creating __antiqueClipDummy');
  }
  return s;
}

export function patchOutwardSkirts(s) {
  const replacements = [
    ['const northY = northPole ? performance$1.NORTH_POLE_Y : 0;', 'const northY = northPole ? performance$1.NORTH_POLE_Y : -delta;'],
    ['const southY = southPole ? performance$1.SOUTH_POLE_Y : performance$1.EXTENT;', 'const southY = southPole ? performance$1.SOUTH_POLE_Y : performance$1.EXTENT + delta;'],
    ['vertexArray.emplaceBack(x * performance$1.EXTENT, y * delta, z);', 'vertexArray.emplaceBack(x * performance$1.EXTENT + (z ? (x ? delta : -delta) : 0), y * delta, z);'],
    ["const key = `m_${northPole ? 'n' : ''}_${southPole ? 's' : ''}`;", "const key = `m_${this.meshSize}_${northPole ? 'n' : ''}_${southPole ? 's' : ''}`;"],
  ];
  for (const [from, to] of replacements) {
    if (s.includes(from)) s = s.split(from).join(to);
  }
  return s;
}

export function verifyPatched(s) {
  const fnStart = s.indexOf('function bindAntiqueTerrainClip(');
  const fnSlice = fnStart >= 0 ? s.slice(fnStart, fnStart + 1200) : '';
  const activeIdx = fnSlice.indexOf('context.activeTexture.set(gl.TEXTURE4)');
  const dummyIdx = fnSlice.indexOf('if (!context.__antiqueClipDummy)');

  const checks = [
    ['patch marker', s.includes('__ANTIQUE_TERRAIN_CLIP_PATCH')],
    ['bindAntiqueTerrainClip TEXTURE4 before dummy', activeIdx >= 0 && dummyIdx >= 0 && activeIdx < dummyIdx],
    ['globe clip coords uniform not duplicated', s.includes("var projectionMercatorVert = 'uniform vec4 u_projection_tile_mercator_coords;") && !s.includes('uniform float u_ele_delta;uniform vec4 u_projection_tile_mercator_coords;')],
    ['bilinear + normalized multi-scale Sobel rim snap', s.includes('float antiqueClipBi(vec2 uv)') && s.includes('antiqueClipSobel(cu,4.0*tex)') && s.includes('g+=s1*inversesqrt(n1)') && s.includes('for(int i=0;i<14;i++)') && !s.includes('textureSize(u_clip')],
    ['u_clip_texels uniform bound', s.includes('u_clip_texels') && s.includes('uniformValues.u_clip_texels')],
    ['rim snap inside/outside epsilon & clamped out-of-bbox', s.includes('bool nearBox=cu.x>=-duv.x') && s.includes('float land=inside?hi:max(lo-0.12,0.0)') && s.includes('clamp(uv,0.0,1.0)*tsz')],
    ['outside verts & skirts drop; stitch delta gated', s.includes('if(!inside){ele_delta=max(ele_delta,u_clip_drop);v_drop=u_clip_drop;}') && s.includes(ELE_DELTA_GATED)],
    ['mixed skirt discard & affine 0-1 wall shade', s.includes('if(outside&&!mixed)discard') && s.includes('v_drop_w=(v_drop>80.0?1.0:0.0)*gl_Position.w') && s.includes('v_clip_w=gl_Position.w') && s.includes('float drop=v_drop_w/max(v_clip_w,1.0e-12)') && s.includes('bool wall=u_clip_enabled>0.5&&drop>0.004') && !s.includes('noperspective')],
    ['highp varyings & clip origin precision', s.includes('highp vec2 u_clip_origin') && s.includes('out highp vec2 v_mercator') && s.includes('in highp vec2 v_mercator') && s.includes('out highp float v_drop_w') && s.includes('in highp float v_drop_w') && s.includes('out highp float v_clip_w') && s.includes('in highp float v_clip_w')],
    ['wall geological strata palettes & fog skip', s.includes('if(wall){float uv=clamp(drop,0.0,1.0)') && s.includes('b0=0.15;b1=0.40') && s.includes('b0=0.10;b1=0.30') && s.includes('vec3(61.0,83.0,72.0)/255.0') && s.includes('vec3(196.0,160.0,106.0)/255.0') && s.includes(FOG_IF_SKIP_WALL) && !s.includes(FOG_IF + ' {')],
    ['outward tile skirts & RTT uv inset', s.includes('NORTH_POLE_Y : -delta') && s.includes('EXTENT + delta') && s.includes('z ? (x ? delta : -delta)') && s.includes('vertexArray.emplaceBack(x * delta, y * delta, 0);') && s.includes('clamp(p2/8192.0,vec2(0.002),vec2(0.998))')],
    ['mesh cache key includes meshSize', s.includes('m_${this.meshSize}_')],
    ['no duplicate p2 declaration', !s.includes('vec2 p2=a_pos3d.xy;vec2 p2=a_pos3d.xy;')],
  ];
  for (const [label, ok] of checks) {
    if (!ok) throw new Error('patch verification failed: ' + label);
  }
}

export function patch(srcText) {
  let s = srcText;
  if (s.includes('__ANTIQUE_TERRAIN_CLIP_PATCH')) {
    s = patchOutwardSkirts(s);
    s = patchBindTextureOrder(s);
    verifyPatched(s);
    return s;
  }

  // 1. Fragment shaders: uniforms, mixed-skirt discard, strata wall tint, fog skip
  s = mustReplace(
    s,
    "var terrainFrag = 'uniform sampler2D u_texture;uniform vec4 u_fog_color;uniform vec4 u_horizon_color;uniform float u_fog_ground_blend;uniform float u_fog_ground_blend_opacity;uniform float u_horizon_fog_blend;uniform bool u_is_globe_mode;in vec2 v_texture_pos;in float v_fog_depth;",
    "var terrainFrag = 'uniform sampler2D u_texture;uniform vec4 u_fog_color;uniform vec4 u_horizon_color;uniform float u_fog_ground_blend;uniform float u_fog_ground_blend_opacity;uniform float u_horizon_fog_blend;uniform bool u_is_globe_mode;" +
      CLIP_FRAG_PREFIX +
      'in vec2 v_texture_pos;in float v_fog_depth;',
    'terrainFrag uniforms'
  );
  s = mustReplace(
    s,
    'void main() {vec4 surface_color=texture(u_texture,vec2(v_texture_pos.x,1.0-v_texture_pos.y));',
    'void main() {' +
      CLIP_DISCARD +
      'vec4 surface_color=texture(u_texture,clamp(vec2(v_texture_pos.x,1.0-v_texture_pos.y),vec2(0.002),vec2(0.998)));' +
      CLIP_SIDE_TINT,
    'terrainFrag discard + strata'
  );
  s = mustReplace(s, FOG_IF, FOG_IF_SKIP_WALL, 'terrainFrag fog skip on wall');

  s = mustReplace(
    s,
    "var terrainDepthFrag = 'in float v_depth;",
    "var terrainDepthFrag = '" + CLIP_FRAG_PREFIX + 'in float v_depth;',
    'terrainDepthFrag uniforms'
  );
  s = mustReplace(
    s,
    'void main() {fragColor=pack(v_depth);}',
    'void main() {' + CLIP_DISCARD + 'fragColor=pack(v_depth);}',
    'terrainDepthFrag discard'
  );

  s = mustReplace(
    s,
    "var terrainCoordsFrag = 'precision mediump float;uniform sampler2D u_texture;uniform float u_terrain_coords_id;in vec2 v_texture_pos;void main() {",
    "var terrainCoordsFrag = 'precision mediump float;uniform sampler2D u_texture;uniform float u_terrain_coords_id;" +
      CLIP_FRAG_PREFIX +
      'in vec2 v_texture_pos;void main() {' +
      CLIP_DISCARD,
    'terrainCoordsFrag'
  );

  // 2. Mercator prelude uniform (globe prelude already declares it)
  s = mustReplace(
    s,
    "var projectionMercatorVert = 'float projectLineThickness(float tileY) {return 1.0;}",
    "var projectionMercatorVert = 'uniform vec4 u_projection_tile_mercator_coords;float projectLineThickness(float tileY) {return 1.0;}",
    'projectionMercatorVert clip coords'
  );

  // 3. Vertex shaders: uniforms, varyings, bilinear+Sobel rim snap, affine drop varyings
  const mercatorVarying =
    'v_mercator=u_projection_tile_mercator_coords.xy+a_pos3d.xy*u_projection_tile_mercator_coords.zw;';
  const vertVaryingsAndHelpers =
    'out highp vec2 v_mercator;out float v_clip;out float v_drop;out highp float v_drop_w;out highp float v_clip_w;out float v_skirt;' +
    CLIP_VERT_HELPER;
  const affinePos =
    'gl_Position=projectTileFor3D(p2,get_elevation(p2)-ele_delta);v_drop_w=(v_drop>80.0?1.0:0.0)*gl_Position.w;v_clip_w=gl_Position.w;';
  const uvClamp = 'v_texture_pos=clamp(p2/8192.0,vec2(0.002),vec2(0.998));';

  s = mustReplace(
    s,
    "var terrainVert = 'in vec3 a_pos3d;uniform mat4 u_fog_matrix;uniform float u_ele_delta;out vec2 v_texture_pos;out float v_fog_depth;void main() {float ele=get_elevation(a_pos3d.xy);float ele_delta=a_pos3d.z==1.0 ? u_ele_delta : 0.0;v_texture_pos=a_pos3d.xy/8192.0;",
    "var terrainVert = 'in vec3 a_pos3d;uniform mat4 u_fog_matrix;uniform float u_ele_delta;uniform highp float u_clip_enabled;" +
      CLIP_VERT_UNIFORMS +
      'out vec2 v_texture_pos;out float v_fog_depth;' +
      vertVaryingsAndHelpers +
      'void main() {float ele=get_elevation(a_pos3d.xy);' +
      ELE_DELTA_GATED +
      mercatorVarying +
      CLIP_VERT_SAMPLE,
    'terrainVert'
  );
  s = mustReplace(
    s,
    "var terrainVertDepth = 'in vec3 a_pos3d;uniform float u_ele_delta;out float v_depth;void main() {float ele=get_elevation(a_pos3d.xy);float ele_delta=a_pos3d.z==1.0 ? u_ele_delta : 0.0;",
    "var terrainVertDepth = 'in vec3 a_pos3d;uniform float u_ele_delta;uniform highp float u_clip_enabled;" +
      CLIP_VERT_UNIFORMS +
      'out float v_depth;' +
      vertVaryingsAndHelpers +
      'void main() {float ele=get_elevation(a_pos3d.xy);' +
      ELE_DELTA_GATED +
      mercatorVarying +
      CLIP_VERT_SAMPLE,
    'terrainVertDepth'
  );
  s = mustReplace(
    s,
    "var terrainVertCoords = 'in vec3 a_pos3d;uniform float u_ele_delta;out vec2 v_texture_pos;void main() {float ele=get_elevation(a_pos3d.xy);float ele_delta=a_pos3d.z==1.0 ? u_ele_delta : 0.0;v_texture_pos=a_pos3d.xy/8192.0;",
    "var terrainVertCoords = 'in vec3 a_pos3d;uniform float u_ele_delta;uniform highp float u_clip_enabled;" +
      CLIP_VERT_UNIFORMS +
      'out vec2 v_texture_pos;' +
      vertVaryingsAndHelpers +
      'void main() {float ele=get_elevation(a_pos3d.xy);' +
      ELE_DELTA_GATED +
      mercatorVarying +
      CLIP_VERT_SAMPLE,
    'terrainVertCoords'
  );

  s = s.split('gl_Position=projectTileFor3D(a_pos3d.xy,get_elevation(a_pos3d.xy)-ele_delta);').join(uvClamp + affinePos);
  s = s.split('gl_Position=projectTileFor3D(a_pos3d.xy,ele-ele_delta);v_depth=').join(affinePos + 'v_depth=');
  s = s.split('gl_Position=projectTileFor3D(a_pos3d.xy,ele-ele_delta);}').join(uvClamp + affinePos + '}');
  s = s.split('gl_Position=projectTileFor3D(a_pos3d.xy,ele-ele_delta);vec4 pos=').join(uvClamp + affinePos + 'vec4 pos=');

  // 4. Uniform declarations & default values
  const clipUniforms = `'u_clip': new performance$1.Uniform1i(context, locations.u_clip),
    'u_clip_enabled': new performance$1.Uniform1f(context, locations.u_clip_enabled),
    'u_clip_origin': new performance$1.Uniform2f(context, locations.u_clip_origin),
    'u_clip_size': new performance$1.Uniform2f(context, locations.u_clip_size),
    'u_clip_drop': new performance$1.Uniform1f(context, locations.u_clip_drop),
    'u_clip_texels': new performance$1.Uniform2f(context, locations.u_clip_texels),
    'u_clip_side_color': new performance$1.Uniform4f(context, locations.u_clip_side_color),`;

  s = mustReplace(
    s,
    `const terrainUniforms = (context, locations) => ({
    'u_texture': new performance$1.Uniform1i(context, locations.u_texture),`,
    `const terrainUniforms = (context, locations) => ({
    ${clipUniforms}
    'u_texture': new performance$1.Uniform1i(context, locations.u_texture),`,
    'terrainUniforms'
  );
  s = mustReplace(
    s,
    `const terrainDepthUniforms = (context, locations) => ({
    'u_ele_delta': new performance$1.Uniform1f(context, locations.u_ele_delta)
});`,
    `const terrainDepthUniforms = (context, locations) => ({
    ${clipUniforms}
    'u_ele_delta': new performance$1.Uniform1f(context, locations.u_ele_delta)
});`,
    'terrainDepthUniforms'
  );
  s = mustReplace(
    s,
    `const terrainCoordsUniforms = (context, locations) => ({
    'u_texture': new performance$1.Uniform1i(context, locations.u_texture),`,
    `const terrainCoordsUniforms = (context, locations) => ({
    ${clipUniforms}
    'u_texture': new performance$1.Uniform1i(context, locations.u_texture),`,
    'terrainCoordsUniforms'
  );

  const clipValues = `'u_clip': 4,
    'u_clip_enabled': 0,
    'u_clip_origin': [0, 0],
    'u_clip_size': [1, 1],
    'u_clip_drop': 12000,
    'u_clip_texels': [1, 1],
    'u_clip_side_color': [0.427, 0.29, 0.212, 1],`;

  s = mustReplace(
    s,
    `const terrainUniformValues = (eleDelta, fogMatrix, sky, pitch, isGlobeMode) => ({
    'u_texture': 0,`,
    `const terrainUniformValues = (eleDelta, fogMatrix, sky, pitch, isGlobeMode) => ({
    ${clipValues}
    'u_texture': 0,`,
    'terrainUniformValues'
  );
  s = mustReplace(
    s,
    `const terrainDepthUniformValues = (eleDelta) => ({
    'u_ele_delta': eleDelta
});`,
    `const terrainDepthUniformValues = (eleDelta) => ({
    ${clipValues}
    'u_ele_delta': eleDelta
});`,
    'terrainDepthUniformValues'
  );
  s = mustReplace(
    s,
    `const terrainCoordsUniformValues = (coordsId, eleDelta) => ({
    'u_terrain_coords_id': coordsId / 255,`,
    `const terrainCoordsUniformValues = (coordsId, eleDelta) => ({
    ${clipValues}
    'u_terrain_coords_id': coordsId / 255,`,
    'terrainCoordsUniformValues'
  );

  // 5. Texture binding helper & draw call hooks
  s = mustReplace(s, 'function drawDepth(painter, terrain) {', BIND_FN + 'function drawDepth(painter, terrain) {', 'bindAntiqueTerrainClip');
  s = mustReplace(
    s,
    `        const uniformValues = terrainDepthUniformValues(terrain.getMeshFrameDelta(tr.zoom));
        program.draw(context, gl.TRIANGLES, depthMode, StencilMode.disabled, colorMode, CullFaceMode.backCCW, uniformValues, terrainData, projectionData, 'terrain', mesh.vertexBuffer, mesh.indexBuffer, mesh.segments);`,
    `        const uniformValues = terrainDepthUniformValues(terrain.getMeshFrameDelta(tr.zoom));
        bindAntiqueTerrainClip(context, gl, uniformValues);
        program.draw(context, gl.TRIANGLES, depthMode, StencilMode.disabled, colorMode, CullFaceMode.backCCW, uniformValues, terrainData, projectionData, 'terrain', mesh.vertexBuffer, mesh.indexBuffer, mesh.segments);`,
    'drawDepth bind'
  );
  s = mustReplace(
    s,
    `        const uniformValues = terrainCoordsUniformValues(255 - terrain.coordsIndex.length, terrain.getMeshFrameDelta(tr.zoom));
        const projectionData = tr.getProjectionData({ overscaledTileID: tile.tileID, applyTerrainMatrix: false, applyGlobeMatrix: true });
        program.draw(context, gl.TRIANGLES, depthMode, StencilMode.disabled, colorMode, CullFaceMode.backCCW, uniformValues, terrainData, projectionData, 'terrain', mesh.vertexBuffer, mesh.indexBuffer, mesh.segments);`,
    `        const uniformValues = terrainCoordsUniformValues(255 - terrain.coordsIndex.length, terrain.getMeshFrameDelta(tr.zoom));
        bindAntiqueTerrainClip(context, gl, uniformValues);
        const projectionData = tr.getProjectionData({ overscaledTileID: tile.tileID, applyTerrainMatrix: false, applyGlobeMatrix: true });
        program.draw(context, gl.TRIANGLES, depthMode, StencilMode.disabled, colorMode, CullFaceMode.backCCW, uniformValues, terrainData, projectionData, 'terrain', mesh.vertexBuffer, mesh.indexBuffer, mesh.segments);`,
    'drawCoords bind'
  );
  s = mustReplace(
    s,
    `        const uniformValues = terrainUniformValues(eleDelta, fogMatrix, painter.style.sky, tr.pitch, isRenderingGlobe);
        const projectionData = tr.getProjectionData({ overscaledTileID: tile.tileID, applyTerrainMatrix: false, applyGlobeMatrix: true });
        program.draw(context, gl.TRIANGLES, depthMode, StencilMode.disabled, colorMode, CullFaceMode.backCCW, uniformValues, terrainData, projectionData, 'terrain', mesh.vertexBuffer, mesh.indexBuffer, mesh.segments);`,
    `        const uniformValues = terrainUniformValues(eleDelta, fogMatrix, painter.style.sky, tr.pitch, isRenderingGlobe);
        bindAntiqueTerrainClip(context, gl, uniformValues);
        const projectionData = tr.getProjectionData({ overscaledTileID: tile.tileID, applyTerrainMatrix: false, applyGlobeMatrix: true });
        program.draw(context, gl.TRIANGLES, depthMode, StencilMode.disabled, colorMode, CullFaceMode.backCCW, uniformValues, terrainData, projectionData, 'terrain', mesh.vertexBuffer, mesh.indexBuffer, mesh.segments);`,
    'drawTerrain bind'
  );

  // 6. Exterior tile culling & outward tile skirts
  s = mustReplace(
    s,
    `    getRenderableTiles() {
        return this._renderableTilesKeys.map(key => this.getTileByID(key));
    }`,
    `    getRenderableTiles() {
        const tiles = this._renderableTilesKeys.map(key => this.getTileByID(key));
        const clip = typeof globalThis !== 'undefined' ? globalThis.__antiqueTerrainClip : null;
        if (clip && clip.enabled && typeof clip.filterTiles === 'function') {
            return clip.filterTiles(tiles);
        }
        return tiles;
    }`,
    'getRenderableTiles'
  );

  s = patchOutwardSkirts(s);
  s = patchBindTextureOrder(s);
  s =
    '/* maplibre-gl@5.6.0-dev + antique terrain clip patch */\n' +
    'globalThis.__ANTIQUE_TERRAIN_CLIP_PATCH = true;\n' +
    s;
  verifyPatched(s);
  return s;
}

const isMain = process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
  if (process.argv.includes('--vendor-only')) {
    if (!existsSync(dest)) {
      console.error('Missing ' + dest);
      process.exit(1);
    }
    const out = patch(readFileSync(dest, 'utf8'));
    writeFileSync(dest, out);
    console.log('updated', dest, out.length, 'bytes');
  } else {
    if (!existsSync(src)) {
      console.error('Missing ' + src);
      console.error('Download https://unpkg.com/maplibre-gl@5.6.0/dist/maplibre-gl-dev.js first.');
      process.exit(1);
    }
    const out = patch(readFileSync(src, 'utf8'));
    mkdirSync(destDir, { recursive: true });
    writeFileSync(dest, out);
    console.log('wrote', dest, out.length, 'bytes');
  }
}
