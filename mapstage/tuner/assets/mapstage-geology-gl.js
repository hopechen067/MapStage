/**
 * MapStage Geology 原生 WebGL2 Custom Layer 渲染器（零 Three.js、零打包器）。
 * 兼容官方 CDN MapLibre GL JS 5.6.0 与 Studio 补丁版 MapLibre。
 *
 * 需先加载 mapstage-geology.js（window.MapStageGeology）。
 * Browser: window.MapStageGeologyGL（同时在 window.MapStageGeology 上挂载 attach / create）
 * Node:    module.exports
 */
(function (root, factory) {
  var cjs = typeof module === 'object' && module.exports;
  var Geo = cjs ? require('./mapstage-geology.js') : (root && root.MapStageGeology);
  var api = factory(root, Geo);
  if (cjs) module.exports = api;
  if (root) {
    root.MapStageGeologyGL = api;
    if (root.MapStageGeology) {
      root.MapStageGeology.attach = api.attach;
      root.MapStageGeology.create = api.create;
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root, Geo) {
  'use strict';

  var LAYER_ID_PREFIX = 'mapstage-geology-3d';

  // ── GLSL ES 3.00 着色器（与 mapstage-geology.js evaluateEventsCore 100% 同源） ──
  var BLOCK_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec3 a_local;
layout(location = 2) in vec3 a_normal;
layout(location = 3) in vec2 a_meta;

uniform mat4 u_matrix;
uniform vec4 u_bbox;
uniform vec2 u_center;
uniform vec2 u_kmPerDeg;

out vec3 v_local;
out vec3 v_normal;
out float v_faceType;
out float v_layerHint;
out vec2 v_uv;

void main() {
  gl_Position = u_matrix * vec4(a_pos, 1.0);
  v_local = a_local;
  v_normal = a_normal;
  v_faceType = a_meta.x;
  v_layerHint = a_meta.y;
  float lng = u_center.x + a_local.x / max(u_kmPerDeg.x, 1.0e-5);
  float lat = u_center.y + a_local.y / max(u_kmPerDeg.y, 1.0e-5);
  v_uv = vec2(
    clamp((lng - u_bbox.x) / max(u_bbox.z - u_bbox.x, 1.0e-6), 0.0, 1.0),
    clamp((lat - u_bbox.y) / max(u_bbox.w - u_bbox.y, 1.0e-6), 0.0, 1.0)
  );
}
`;

  var BLOCK_FRAG = `#version 300 es
precision highp float;

#define MAX_STRATA 16
#define MAX_EVENTS 12

in vec3 v_local;
in vec3 v_normal;
in float v_faceType;
in float v_layerHint;
in vec2 v_uv;

uniform int u_strataCount;
uniform vec4 u_strataColors[MAX_STRATA];
uniform vec4 u_strataBounds[MAX_STRATA];
uniform int u_eventCount;
uniform vec4 u_evA[MAX_EVENTS];
uniform vec4 u_evB[MAX_EVENTS];
uniform vec4 u_evC[MAX_EVENTS];
uniform vec4 u_evD[MAX_EVENTS];
uniform int u_highlightIdx;
uniform int u_passMode;       // 0=solid body, 1=depth-only lid mask, 2=visible lid
uniform int u_surfaceMode;    // 0=map, 1=lithology, 2=blend
uniform float u_lidOpacity;
uniform float u_beddingLines;
uniform float u_lithoPattern;
uniform float u_residualMaxAbs;
uniform sampler2D u_residualTex;
uniform vec2 u_regionSpanKm;

out vec4 fragColor;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

// 8 种古卷地质图例程序化岩性微纹（按地质坐标绘制，镜头移动零闪烁）
float lithoPattern(float code, vec2 pKm, float zM, float scale) {
  float s = max(scale, 0.25);
  vec2 g = vec2((pKm.x + pKm.y * 0.65) * 0.22, zM * 0.0028) * s;
  int c = int(code + 0.5);
  if (c == 0) {
    // alluvium: 冲积砾石圆点
    vec2 cell = floor(g * 3.5);
    vec2 f = fract(g * 3.5) - 0.5;
    float r = 0.16 + 0.12 * hash21(cell);
    vec2 off = (vec2(hash21(cell + 3.1), hash21(cell + 7.7)) - 0.5) * 0.45;
    return smoothstep(r, r - 0.07, length(f - off)) * 0.14;
  } else if (c == 1) {
    // sandstone: 细砂点纹
    vec2 cell = floor(g * 7.0);
    vec2 f = fract(g * 7.0) - 0.5;
    float h = hash21(cell);
    return step(0.45, h) * smoothstep(0.18, 0.08, length(f)) * 0.13;
  } else if (c == 2) {
    // shale: 细密水平层理
    float wave = abs(fract(g.y * 5.0 + 0.15 * sin(g.x * 2.0)) - 0.5);
    return smoothstep(0.14, 0.03, wave) * 0.15;
  } else if (c == 3) {
    // limestone: 错缝灰岩砖纹
    float row = floor(g.y * 2.6);
    float fy = abs(fract(g.y * 2.6) - 0.5);
    float fx = abs(fract(g.x * 1.4 + mod(row, 2.0) * 0.5) - 0.5);
    float hLine = smoothstep(0.08, 0.02, fy);
    float vLine = smoothstep(0.06, 0.015, fx);
    return max(hLine, vLine * 0.75) * 0.16;
  } else if (c == 4) {
    // loess: 垂直柱状节理
    float vJoint = abs(fract(g.x * 3.2 + 0.08 * sin(g.y * 2.0)) - 0.5);
    float grain = hash21(floor(g * 8.0)) * 0.06;
    return smoothstep(0.09, 0.02, vJoint) * 0.14 + grain;
  } else if (c == 5) {
    // granite: 花岗岩短十字斑
    vec2 cell = floor(g * 3.2);
    vec2 f = abs(fract(g * 3.2) - 0.5);
    float crossMark = max(
      smoothstep(0.06, 0.015, f.x) * smoothstep(0.24, 0.18, f.y),
      smoothstep(0.06, 0.015, f.y) * smoothstep(0.24, 0.18, f.x)
    );
    return crossMark * (0.12 + 0.08 * hash21(cell));
  } else if (c == 6) {
    // basalt: 柱状玄武岩竖纹
    float col = abs(fract(g.x * 4.5) - 0.5);
    return smoothstep(0.10, 0.02, col) * 0.17;
  } else {
    // mudstone: 稀疏短横线
    vec2 cell = floor(vec2(g.x * 2.4, g.y * 4.2));
    vec2 f = abs(fract(vec2(g.x * 2.4, g.y * 4.2)) - 0.5);
    float dash = smoothstep(0.08, 0.02, f.y) * smoothstep(0.32, 0.22, f.x);
    return dash * step(0.35, hash21(cell)) * 0.14;
  }
}

vec4 pointToSegSigned(vec2 p, vec2 a, vec2 b) {
  vec2 v = b - a;
  float len2 = dot(v, v);
  float len = sqrt(max(len2, 1.0e-12));
  float t = clamp(dot(p - a, v) / max(len2, 1.0e-12), 0.0, 1.0);
  vec2 d = p - (a + v * t);
  float dist = length(d);
  float side = (d.x * v.y - d.y * v.x) / len;
  float sgn = side >= 0.0 ? 1.0 : -1.0;
  return vec4(dist, sgn * dist, v.x / len, v.y / len);
}

void main() {
  if (u_passMode == 1) {
    // Depth-only lid mask: write depth cleanly, emit nothing to color buffer
    fragColor = vec4(0.0);
    return;
  }

  float x = v_local.x;
  float y = v_local.y;
  float z = v_local.z;
  float resOff = 0.0;
  if (u_residualMaxAbs > 0.001) {
    float enc = texture(u_residualTex, v_uv).r;
    resOff = (enc * 2.0 - 1.0) * u_residualMaxAbs;
  }
  float zEff = z + resOff;

  vec3 baseRgb = vec3(0.42, 0.35, 0.28);
  float lithoCode = 1.0;
  float patScale = 1.0;
  int hitLayer = -1;
  bool isIntrusion = false;
  float contactDist = 1.0e6;
  float minFaultDist = 1.0e6;
  float minBedDist = 1.0e6;

  // 若网格已明确指定地层（分层爆裂视图），直接使用该层，保留构造光照与纹理
  int hint = int(floor(v_layerHint + 0.5));
  if (hint >= 0 && hint < u_strataCount) {
    vec4 sc = u_strataColors[hint];
    vec4 sb = u_strataBounds[hint];
    if (sb.w > 0.5) discard;
    baseRgb = sc.rgb;
    lithoCode = sc.a;
    patScale = sb.z;
    hitLayer = hint;
    minBedDist = min(abs(z - sb.x), abs(z - sb.y));
  } else {
    // 1) 后发侵入体先判定（与 JS evaluateEventsCore 完全一致）
    for (int i = MAX_EVENTS - 1; i >= 0; i--) {
      if (i >= u_eventCount) continue;
      vec4 a = u_evA[i];
      if (abs(a.x - 6.0) > 0.5) continue;
      vec4 b = u_evB[i];
      vec4 c = u_evC[i];
      vec4 d = u_evD[i];
      vec2 dd = vec2(x - a.y, y - a.z);
      float px = dd.x * b.z + dd.y * b.w;
      float py = -dd.x * b.w + dd.y * b.z;
      float domeH = clamp(min(b.x, b.y) * 45.0, 350.0, 1800.0);
      float shoulderZ = a.w - domeH;
      float rScale = 1.0 + max(0.0, (shoulderZ - z) / 1000.0) * d.x * 0.12;
      float dz = z > shoulderZ ? (z - shoulderZ) / domeH : 0.0;
      float dNorm = length(vec3(px / max(b.x * rScale, 0.1), py / max(b.y * rScale, 0.1), dz)) - 1.0;
      if (dNorm <= 0.0) {
        isIntrusion = true;
        baseRgb = c.rgb;
        lithoCode = c.a;
        patScale = 1.1;
        contactDist = -dNorm;
        break;
      }
    }

    if (!isIntrusion) {
      int uncCoverIdx = -1;
      float uncElev = 0.0;
      bool stopAncient = false;

      // 2) 逆序反变形：不整合 → 断层 → 褶皱 → 盆地/穹隆 → 倾伏
      for (int j = MAX_EVENTS - 1; j >= 0; j--) {
        if (j >= u_eventCount || stopAncient) continue;
        vec4 a = u_evA[j];
        int code = int(a.x + 0.5);
        if (code == 6) continue;
        if (code == 5) {
          if (z > a.y) {
            uncCoverIdx = int(a.z + 0.5);
            uncElev = a.y;
            stopAncient = true;
          }
          continue;
        }
        vec4 b = u_evB[j];
        if (code == 4) {
          vec4 c = u_evC[j];
          vec4 d = u_evD[j];
          vec4 s1 = pointToSegSigned(vec2(x, y), b.xy, b.zw);
          vec4 s2 = pointToSegSigned(vec2(x, y), b.zw, c.xy);
          vec4 seg = s1.x <= s2.x ? s1 : s2;
          float sPlaneKm = ((d.y - z) / 1000.0) * a.w * a.z;
          float relKm = (seg.y - sPlaneKm) * a.z;
          float fDist = abs(relKm) * d.z;
          minFaultDist = min(minFaultDist, fDist);
          float w = d.x > 0.05 ? smoothstep(-d.x * 0.25, d.x * 0.75, relKm) : step(0.0, relKm);
          int fk = int(a.y + 0.5);
          if (fk == 1) zEff -= w * c.z;
          else if (fk == 0) zEff += w * c.z;
          else {
            x -= w * seg.z * c.w;
            y -= w * seg.w * c.w;
          }
        } else if (code == 3) {
          float dPerp = x * a.y + y * a.z;
          float k = (6.2831853 * dPerp) / max(a.w, 0.5) + b.y;
          zEff -= b.x * (sin(k) + b.z * 0.25 * sin(2.0 * k));
        } else if (code == 2) {
          vec2 dd = vec2(x - a.y, y - a.z);
          float rxp = (dd.x * b.z + dd.y * b.w) / max(b.x, 0.5);
          float ryp = (-dd.x * b.w + dd.y * b.z) / max(b.y, 0.5);
          float r2 = rxp * rxp + ryp * ryp;
          if (r2 < 12.0) zEff += a.w * exp(-r2);
        } else if (code == 1) {
          zEff -= (x * a.y + y * a.z) * 1000.0 * a.w;
        }
      }

      // 3) 确定命中的地层
      if (uncCoverIdx >= 0 && uncCoverIdx < u_strataCount) {
        hitLayer = uncCoverIdx;
        minBedDist = abs(z - uncElev);
      } else {
        hitLayer = max(0, u_strataCount - 1);
        for (int sIdx = 0; sIdx < MAX_STRATA; sIdx++) {
          if (sIdx >= u_strataCount) break;
          vec4 sb = u_strataBounds[sIdx];
          minBedDist = min(minBedDist, min(abs(zEff - sb.x), abs(zEff - sb.y)));
          if (zEff >= sb.y) {
            hitLayer = sIdx;
            break;
          }
        }
      }
      vec4 sc2 = u_strataColors[hitLayer];
      vec4 sb2 = u_strataBounds[hitLayer];
      if (sb2.w > 0.5) discard;
      baseRgb = sc2.rgb;
      lithoCode = sc2.a;
      patScale = sb2.z;
    }
  }

  vec3 col = baseRgb;

  // 古卷风岩性程序化纹理
  if (u_lithoPattern > 0.5) {
    float pat = lithoPattern(lithoCode, v_local.xy, zEff, patScale);
    col = mix(col, vec3(0.11, 0.085, 0.065), pat);
  }

  // 柔和博物馆方向光照（区分四周外壁、新鲜切面、顶盖、底面）
  vec3 nrm = normalize(v_normal);
  vec3 lightDir = normalize(vec3(-0.48, 0.36, 0.80));
  float ndl = dot(nrm, lightDir);
  float shade = 0.82 + 0.24 * max(ndl, 0.0) - 0.10 * max(-ndl, 0.0);
  if (abs(v_faceType - 1.0) < 0.3) {
    // 新鲜剖切面略提亮，凸显内部地质构造
    shade = max(shade, 0.96);
  } else if (abs(v_faceType - 3.0) < 0.3) {
    shade *= 0.68;
  }
  col *= shade;

  // 高亮选中地层（柔和鎏金提亮）
  if (u_highlightIdx >= 0 && hitLayer == u_highlightIdx) {
    col = mix(col, vec3(0.98, 0.88, 0.62), 0.26);
  }

  // 锐利墨线：层面线 + 断层线 + 侵入体接触带
  vec3 ink = vec3(0.12, 0.09, 0.07);
  if (u_beddingLines > 0.5 && abs(v_faceType - 3.0) > 0.3) {
    float fwBed = max(fwidth(zEff), 22.0);
    float bedLine = 1.0 - smoothstep(0.0, fwBed * 1.35, minBedDist);
    col = mix(col, ink, bedLine * 0.72);
  }
  if (minFaultDist < 1.0e5) {
    float fwFault = max(fwidth(minFaultDist), max(0.35, u_regionSpanKm.x * 0.004));
    float faultLine = 1.0 - smoothstep(0.0, fwFault * 1.4, minFaultDist);
    col = mix(col, vec3(0.56, 0.14, 0.10), faultLine * 0.88);
  }
  if (isIntrusion) {
    float fwC = max(fwidth(contactDist), 0.015);
    float rim = 1.0 - smoothstep(0.0, fwC * 1.8, contactDist);
    col = mix(col, ink, rim * 0.75);
  }

  // 顶盖透明度策略：blend 融合模式半透明透出古卷底图，lithology / 掀盖完全不透明
  float alpha = 1.0;
  if (u_passMode == 2) {
    if (u_surfaceMode == 2) alpha = 0.48 * u_lidOpacity;
    else if (u_surfaceMode == 1) alpha = u_lidOpacity;
    else alpha = 0.22 * u_lidOpacity;
  }
  fragColor = vec4(col, alpha);
}
`;

  var FAULT_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec3 a_uvKind;
uniform mat4 u_matrix;
out vec3 v_uvKind;
void main() {
  gl_Position = u_matrix * vec4(a_pos, 1.0);
  v_uvKind = a_uvKind;
}
`;

  var FAULT_FRAG = `#version 300 es
precision highp float;
in vec3 v_uvKind;
uniform float u_opacity;
out vec4 fragColor;
void main() {
  int k = int(v_uvKind.z + 0.5);
  vec3 c = k == 1 ? vec3(0.74, 0.23, 0.17) : (k == 0 ? vec3(0.28, 0.45, 0.58) : vec3(0.65, 0.46, 0.18));
  float stripe = 1.0 - smoothstep(0.02, 0.09, abs(fract(v_uvKind.x * 8.0) - 0.5));
  float edge = smoothstep(0.0, 0.06, v_uvKind.y) * smoothstep(1.0, 0.94, v_uvKind.y);
  float a = u_opacity * (0.65 + 0.35 * stripe) * (0.55 + 0.45 * edge);
  fragColor = vec4(mix(c, vec3(0.96, 0.90, 0.78), stripe * 0.28), a);
}
`;

  var BH_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec3 a_color;
uniform mat4 u_matrix;
out vec3 v_color;
void main() {
  gl_Position = u_matrix * vec4(a_pos, 1.0);
  v_color = a_color;
}
`;

  var BH_FRAG = `#version 300 es
precision highp float;
in vec3 v_color;
out vec4 fragColor;
void main() {
  fragColor = vec4(v_color, 1.0);
}
`;

  var LINE_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec3 a_pos;
uniform mat4 u_matrix;
void main() {
  gl_Position = u_matrix * vec4(a_pos, 1.0);
}
`;

  var LINE_FRAG = `#version 300 es
precision highp float;
uniform vec4 u_color;
out vec4 fragColor;
void main() {
  fragColor = u_color;
}
`;

  // ── WebGL2 辅助函数 ──────────────────────────────────────────
  function compileShader(gl, type, src) {
    var sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      var log = gl.getShaderInfoLog(sh) || 'unknown shader error';
      gl.deleteShader(sh);
      throw new Error('MapStageGeologyGL shader compile failed: ' + log);
    }
    return sh;
  }

  function createProgram(gl, vsSrc, fsSrc) {
    var vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
    var fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
    var prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      var log = gl.getProgramInfoLog(prog) || 'unknown link error';
      gl.deleteProgram(prog);
      throw new Error('MapStageGeologyGL program link failed: ' + log);
    }
    return prog;
  }

  /**
   * Float64 矩阵平移：返回 mainMatrix * translate(ox, oy, 0) 的 Float32Array(16)，
   * 避免 Mercator 坐标在 Float32 下出现高缩放抖动。
   */
  function shiftMatrix(mainMatrix, ox, oy) {
    var out = new Float32Array(16);
    for (var i = 0; i < 12; i++) out[i] = mainMatrix[i];
    out[12] = mainMatrix[12] + mainMatrix[0] * ox + mainMatrix[4] * oy;
    out[13] = mainMatrix[13] + mainMatrix[1] * ox + mainMatrix[5] * oy;
    out[14] = mainMatrix[14] + mainMatrix[2] * ox + mainMatrix[6] * oy;
    out[15] = mainMatrix[15] + mainMatrix[3] * ox + mainMatrix[7] * oy;
    return out;
  }

  function shiftPosBuffer(src, stride, ox, oy) {
    var out = new Float32Array(src.length);
    out.set(src);
    for (var i = 0; i < out.length; i += stride) {
      out[i] = src[i] - ox;
      out[i + 1] = src[i + 1] - oy;
    }
    return out;
  }

  function encodeResidualRGBA8(grid) {
    var nx = grid ? grid.nx : 2;
    var ny = grid ? grid.ny : 2;
    var data = new Uint8Array(nx * ny * 4);
    if (!grid || !grid.values || !(grid.maxAbs > 0)) {
      for (var i = 0; i < data.length; i += 4) {
        data[i] = 128; data[i + 1] = 128; data[i + 2] = 128; data[i + 3] = 255;
      }
      return { width: nx, height: ny, data: data };
    }
    var inv = 1 / grid.maxAbs;
    for (var k = 0; k < grid.values.length; k++) {
      var n = Math.max(-1, Math.min(1, grid.values[k] * inv));
      var b = Math.round((n * 0.5 + 0.5) * 255);
      data[k * 4] = b;
      data[k * 4 + 1] = b;
      data[k * 4 + 2] = b;
      data[k * 4 + 3] = 255;
    }
    return { width: nx, height: ny, data: data };
  }

  function uploadResidualTexture(gl, prevTex, grid) {
    var enc = encodeResidualRGBA8(grid);
    var tex = prevTex || gl.createTexture();
    var hasGet = typeof gl.getParameter === 'function';
    var prevBind = hasGet ? gl.getParameter(gl.TEXTURE_BINDING_2D) : null;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, enc.width, enc.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, enc.data);
    if (hasGet) gl.bindTexture(gl.TEXTURE_2D, prevBind);
    return tex;
  }

  function geomSignature(model, st) {
    return [
      model.id,
      st.slice.toFixed(4),
      st.sliceAzimuth.toFixed(2),
      st.lidLift.toFixed(1),
      st.explode.toFixed(4),
      st.verticalScale.toFixed(3),
      st.showFaults ? 1 : 0,
      st.showBoreholes ? 1 : 0,
      st.ghostCutHalf ? 1 : 0,
      st.explode > 0.02 ? (st.hiddenLayers || []).join(',') : '',
    ].join('|');
  }

  // ── 主控制器：attach(map, spec, opts) ─────────────────────────
  var nextInstanceId = 1;

  function attach(map, spec, opts) {
    if (!Geo) throw new Error('MapStageGeologyGL 需要先加载 mapstage-geology.js');
    if (!map) throw new Error('MapStageGeologyGL.attach 需要 MapLibre map 实例');
    opts = opts || {};

    var layerId = opts.layerId || (LAYER_ID_PREFIX + '-' + (nextInstanceId++));
    var rawSpec = spec;
    var compiled = Geo.compileModel(rawSpec, { topoGrid: opts.topoGrid || null });
    var topoGrid = opts.topoGrid || Geo.snapshotTopoGrid(map, compiled);
    if (compiled.boreholes.length && !opts.topoGrid) {
      compiled = Geo.compileModel(rawSpec, { topoGrid: topoGrid });
    }
    var state = Geo.normalizeState(compiled, opts.state || opts.initial);
    var timelineSpec = opts.timeline || null;

    var blockMesh = null;
    var faultMesh = null;
    var bhMesh = null;
    var ghostLines = null;
    var lastGeomSig = '';
    var lastMainMatrix = null;
    var dirtyBuffers = true;
    var dirtyTex = true;
    var destroyed = false;

    var glRes = {
      gl: null,
      blockProg: null,
      faultProg: null,
      bhProg: null,
      lineProg: null,
      uBlock: null,
      uFault: null,
      uBh: null,
      uLine: null,
      blockVao: null,
      blockVbo: null,
      bodyIbo: null,
      lidIbo: null,
      faultVao: null,
      faultVbo: null,
      faultIbo: null,
      bhVao: null,
      bhVbo: null,
      bhIbo: null,
      lineVao: null,
      lineVbo: null,
      residualTex: null,
      bodyCount: 0,
      lidCount: 0,
      faultCount: 0,
      bhCount: 0,
      ghostVertCount: 0,
      guideVertCount: 0,
      originX: 0,
      originY: 0,
    };

    function rebuildGeometryIfNeeded(force) {
      var sig = geomSignature(compiled, state);
      if (!force && sig === lastGeomSig && blockMesh) return;
      lastGeomSig = sig;
      blockMesh = Geo.buildBlockMesh(compiled, topoGrid, state);
      faultMesh = Geo.buildFaultPlanesMesh(compiled, topoGrid, state);
      bhMesh = Geo.buildBoreholeMesh(compiled, topoGrid, state);
      ghostLines = Geo.buildGhostWireframe(compiled, topoGrid, state);
      dirtyBuffers = true;
    }

    function uploadBuffers(gl) {
      if (!blockMesh) rebuildGeometryIfNeeded(true);
      var ox = compiled.region.merc.x0;
      var oy = compiled.region.merc.y0;
      glRes.originX = ox;
      glRes.originY = oy;

      // 1) Block VBO / IBOs
      gl.bindVertexArray(glRes.blockVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, glRes.blockVbo);
      var shiftedBlock = shiftPosBuffer(blockMesh.vertices, Geo.VERT_STRIDE, ox, oy);
      gl.bufferData(gl.ARRAY_BUFFER, shiftedBlock, gl.DYNAMIC_DRAW);
      var bStride = Geo.VERT_STRIDE * 4;
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, bStride, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, bStride, 12);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 3, gl.FLOAT, false, bStride, 24);
      gl.enableVertexAttribArray(3);
      gl.vertexAttribPointer(3, 2, gl.FLOAT, false, bStride, 36);

      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, glRes.bodyIbo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, blockMesh.bodyIndices, gl.DYNAMIC_DRAW);
      glRes.bodyCount = blockMesh.bodyIndices.length;

      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, glRes.lidIbo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, blockMesh.lidIndices, gl.DYNAMIC_DRAW);
      glRes.lidCount = blockMesh.lidIndices.length;
      gl.bindVertexArray(null);

      // 2) Fault planes
      gl.bindVertexArray(glRes.faultVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, glRes.faultVbo);
      gl.bufferData(gl.ARRAY_BUFFER, shiftPosBuffer(faultMesh.vertices, 6, ox, oy), gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, glRes.faultIbo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, faultMesh.indices, gl.DYNAMIC_DRAW);
      glRes.faultCount = faultMesh.indices.length;
      gl.bindVertexArray(null);

      // 3) Boreholes
      gl.bindVertexArray(glRes.bhVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, glRes.bhVbo);
      gl.bufferData(gl.ARRAY_BUFFER, shiftPosBuffer(bhMesh.vertices, 6, ox, oy), gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, glRes.bhIbo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, bhMesh.indices, gl.DYNAMIC_DRAW);
      glRes.bhCount = bhMesh.indices.length;
      gl.bindVertexArray(null);

      // 4) Lines (ghost wireframe + lift guides)
      var guides = blockMesh.liftGuides || new Float32Array(0);
      var combined = new Float32Array(ghostLines.length + guides.length);
      combined.set(ghostLines, 0);
      combined.set(guides, ghostLines.length);
      gl.bindVertexArray(glRes.lineVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, glRes.lineVbo);
      gl.bufferData(gl.ARRAY_BUFFER, shiftPosBuffer(combined, 3, ox, oy), gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);
      glRes.ghostVertCount = ghostLines.length / 3;
      glRes.guideVertCount = guides.length / 3;
      gl.bindVertexArray(null);

      dirtyBuffers = false;
    }

    function disposeGl(gl) {
      if (!gl) return;
      try {
        if (glRes.blockProg) gl.deleteProgram(glRes.blockProg);
        if (glRes.faultProg) gl.deleteProgram(glRes.faultProg);
        if (glRes.bhProg) gl.deleteProgram(glRes.bhProg);
        if (glRes.lineProg) gl.deleteProgram(glRes.lineProg);
        [glRes.blockVao, glRes.faultVao, glRes.bhVao, glRes.lineVao].forEach(function (v) { if (v) gl.deleteVertexArray(v); });
        [glRes.blockVbo, glRes.bodyIbo, glRes.lidIbo, glRes.faultVbo, glRes.faultIbo, glRes.bhVbo, glRes.bhIbo, glRes.lineVbo].forEach(function (b) { if (b) gl.deleteBuffer(b); });
        if (glRes.residualTex) gl.deleteTexture(glRes.residualTex);
      } catch (e) { /* context lost */ }
      glRes.gl = null;
      glRes.blockProg = glRes.faultProg = glRes.bhProg = glRes.lineProg = null;
      glRes.blockVao = glRes.faultVao = glRes.bhVao = glRes.lineVao = null;
      glRes.blockVbo = glRes.bodyIbo = glRes.lidIbo = glRes.faultVbo = glRes.faultIbo = glRes.bhVbo = glRes.bhIbo = glRes.lineVbo = null;
      glRes.residualTex = null;
    }

    var customLayer = {
      id: layerId,
      type: 'custom',
      renderingMode: '3d',

      onAdd: function (_map, gl) {
        glRes.gl = gl;
        glRes.blockProg = createProgram(gl, BLOCK_VERT, BLOCK_FRAG);
        glRes.faultProg = createProgram(gl, FAULT_VERT, FAULT_FRAG);
        glRes.bhProg = createProgram(gl, BH_VERT, BH_FRAG);
        glRes.lineProg = createProgram(gl, LINE_VERT, LINE_FRAG);

        glRes.uBlock = {
          matrix: gl.getUniformLocation(glRes.blockProg, 'u_matrix'),
          bbox: gl.getUniformLocation(glRes.blockProg, 'u_bbox'),
          center: gl.getUniformLocation(glRes.blockProg, 'u_center'),
          kmPerDeg: gl.getUniformLocation(glRes.blockProg, 'u_kmPerDeg'),
          strataCount: gl.getUniformLocation(glRes.blockProg, 'u_strataCount'),
          strataColors: gl.getUniformLocation(glRes.blockProg, 'u_strataColors[0]'),
          strataBounds: gl.getUniformLocation(glRes.blockProg, 'u_strataBounds[0]'),
          eventCount: gl.getUniformLocation(glRes.blockProg, 'u_eventCount'),
          evA: gl.getUniformLocation(glRes.blockProg, 'u_evA[0]'),
          evB: gl.getUniformLocation(glRes.blockProg, 'u_evB[0]'),
          evC: gl.getUniformLocation(glRes.blockProg, 'u_evC[0]'),
          evD: gl.getUniformLocation(glRes.blockProg, 'u_evD[0]'),
          highlightIdx: gl.getUniformLocation(glRes.blockProg, 'u_highlightIdx'),
          passMode: gl.getUniformLocation(glRes.blockProg, 'u_passMode'),
          surfaceMode: gl.getUniformLocation(glRes.blockProg, 'u_surfaceMode'),
          lidOpacity: gl.getUniformLocation(glRes.blockProg, 'u_lidOpacity'),
          beddingLines: gl.getUniformLocation(glRes.blockProg, 'u_beddingLines'),
          lithoPattern: gl.getUniformLocation(glRes.blockProg, 'u_lithoPattern'),
          residualMaxAbs: gl.getUniformLocation(glRes.blockProg, 'u_residualMaxAbs'),
          residualTex: gl.getUniformLocation(glRes.blockProg, 'u_residualTex'),
          regionSpanKm: gl.getUniformLocation(glRes.blockProg, 'u_regionSpanKm'),
        };
        glRes.uFault = {
          matrix: gl.getUniformLocation(glRes.faultProg, 'u_matrix'),
          opacity: gl.getUniformLocation(glRes.faultProg, 'u_opacity'),
        };
        glRes.uBh = {
          matrix: gl.getUniformLocation(glRes.bhProg, 'u_matrix'),
        };
        glRes.uLine = {
          matrix: gl.getUniformLocation(glRes.lineProg, 'u_matrix'),
          color: gl.getUniformLocation(glRes.lineProg, 'u_color'),
        };

        glRes.blockVao = gl.createVertexArray();
        glRes.blockVbo = gl.createBuffer();
        glRes.bodyIbo = gl.createBuffer();
        glRes.lidIbo = gl.createBuffer();

        glRes.faultVao = gl.createVertexArray();
        glRes.faultVbo = gl.createBuffer();
        glRes.faultIbo = gl.createBuffer();

        glRes.bhVao = gl.createVertexArray();
        glRes.bhVbo = gl.createBuffer();
        glRes.bhIbo = gl.createBuffer();

        glRes.lineVao = gl.createVertexArray();
        glRes.lineVbo = gl.createBuffer();

        dirtyBuffers = true;
        dirtyTex = true;
      },

      render: function (gl, args) {
        if (destroyed || !glRes.blockProg) return;
        var mainMat = args && args.defaultProjectionData && args.defaultProjectionData.mainMatrix;
        if (!mainMat) mainMat = args && args.modelViewProjectionMatrix;
        if (!mainMat) return;
        lastMainMatrix = new Float64Array(mainMat);

        rebuildGeometryIfNeeded(false);
        if (dirtyBuffers) uploadBuffers(gl);
        if (dirtyTex) {
          glRes.residualTex = uploadResidualTexture(gl, glRes.residualTex, compiled.residualGrid);
          dirtyTex = false;
        }

        var mat32 = shiftMatrix(mainMat, glRes.originX, glRes.originY);
        var u = Geo.packUniforms(compiled, state);

        // 保存并隔离 GL 状态，确保绝不污染 MapLibre
        var prevVao = typeof gl.getParameter === 'function' ? gl.getParameter(gl.VERTEX_ARRAY_BINDING) : null;
        var prevActiveTex = typeof gl.getParameter === 'function' ? gl.getParameter(gl.ACTIVE_TEXTURE) : gl.TEXTURE0;

        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LESS);
        gl.depthMask(true);
        gl.disable(gl.CULL_FACE);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        // 清空深度缓冲让地下剖面侧壁完整呈现，不被 z=0 周边底图截断
        gl.clearDepth(1.0);
        gl.clear(gl.DEPTH_BUFFER_BIT);

        // 绑定钻孔残差纹理
        gl.activeTexture(gl.TEXTURE5);
        gl.bindTexture(gl.TEXTURE_2D, glRes.residualTex);

        // ── Pass 1 & 2: 地质块主体与顶盖 ──
        gl.useProgram(glRes.blockProg);
        var ub = glRes.uBlock;
        gl.uniformMatrix4fv(ub.matrix, false, mat32);
        gl.uniform4f(ub.bbox, u.bbox[0], u.bbox[1], u.bbox[2], u.bbox[3]);
        gl.uniform2f(ub.center, u.regionCenter[0], u.regionCenter[1]);
        gl.uniform2f(ub.kmPerDeg, u.kmPerDeg[0], u.kmPerDeg[1]);
        gl.uniform1i(ub.strataCount, u.strataCount);
        gl.uniform4fv(ub.strataColors, u.strataColors);
        gl.uniform4fv(ub.strataBounds, u.strataBounds);
        gl.uniform1i(ub.eventCount, u.eventCount);
        gl.uniform4fv(ub.evA, u.evA);
        gl.uniform4fv(ub.evB, u.evB);
        gl.uniform4fv(ub.evC, u.evC);
        gl.uniform4fv(ub.evD, u.evD);
        gl.uniform1i(ub.highlightIdx, u.highlightIdx);
        gl.uniform1i(ub.surfaceMode, u.surfaceModeCode);
        gl.uniform1f(ub.lidOpacity, u.lidOpacity);
        gl.uniform1f(ub.beddingLines, u.beddingLines);
        gl.uniform1f(ub.lithoPattern, u.lithologyPattern);
        gl.uniform1f(ub.residualMaxAbs, u.residualMaxAbs);
        gl.uniform1i(ub.residualTex, 5);
        gl.uniform2f(ub.regionSpanKm, u.regionSpanKm[0], u.regionSpanKm[1]);

        gl.bindVertexArray(glRes.blockVao);

        // 当 surfaceMode === 'map' 且未掀盖时，先用顶盖写深度不写颜色，挡住背面侧壁同时透出真实 MapLibre 底图
        var mapMaskLid = u.surfaceModeCode === 0 && state.lidLift <= 10 && glRes.lidCount > 0;
        if (mapMaskLid) {
          gl.colorMask(false, false, false, false);
          gl.uniform1i(ub.passMode, 1);
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, glRes.lidIbo);
          gl.drawElements(gl.TRIANGLES, glRes.lidCount, gl.UNSIGNED_INT, 0);
          gl.colorMask(true, true, true, true);
        }

        // 绘制块体主体（四壁、新鲜切面、底面或爆裂分层）
        if (glRes.bodyCount > 0) {
          gl.uniform1i(ub.passMode, 0);
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, glRes.bodyIbo);
          gl.drawElements(gl.TRIANGLES, glRes.bodyCount, gl.UNSIGNED_INT, 0);
        }

        // 绘制可见顶盖（lithology / blend / 掀盖）
        if (!mapMaskLid && glRes.lidCount > 0 && u.lidOpacity > 0.01) {
          var translucentLid = u.surfaceModeCode !== 1 || u.lidOpacity < 0.99;
          if (translucentLid) gl.depthMask(false);
          gl.uniform1i(ub.passMode, 2);
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, glRes.lidIbo);
          gl.drawElements(gl.TRIANGLES, glRes.lidCount, gl.UNSIGNED_INT, 0);
          gl.depthMask(true);
        }

        // ── Pass 3: 3D 钻孔柱 ──
        if (glRes.bhCount > 0) {
          gl.useProgram(glRes.bhProg);
          gl.uniformMatrix4fv(glRes.uBh.matrix, false, mat32);
          gl.bindVertexArray(glRes.bhVao);
          gl.drawElements(gl.TRIANGLES, glRes.bhCount, gl.UNSIGNED_INT, 0);
        }

        // ── Pass 4: 半透明 3D 断层面 ──
        if (glRes.faultCount > 0 && u.faultPlaneOpacity > 0.01) {
          gl.depthMask(false);
          gl.useProgram(glRes.faultProg);
          gl.uniformMatrix4fv(glRes.uFault.matrix, false, mat32);
          gl.uniform1f(glRes.uFault.opacity, u.faultPlaneOpacity);
          gl.bindVertexArray(glRes.faultVao);
          gl.drawElements(gl.TRIANGLES, glRes.faultCount, gl.UNSIGNED_INT, 0);
          gl.depthMask(true);
        }

        // ── Pass 5: 幽灵切半线框与掀盖导轨 ──
        if (glRes.ghostVertCount > 0 || glRes.guideVertCount > 0) {
          gl.useProgram(glRes.lineProg);
          gl.uniformMatrix4fv(glRes.uLine.matrix, false, mat32);
          gl.bindVertexArray(glRes.lineVao);
          if (glRes.ghostVertCount > 0) {
            gl.uniform4f(glRes.uLine.color, 0.85, 0.78, 0.64, 0.42);
            gl.drawArrays(gl.LINES, 0, glRes.ghostVertCount);
          }
          if (glRes.guideVertCount > 0) {
            gl.uniform4f(glRes.uLine.color, 0.92, 0.84, 0.66, 0.65);
            gl.drawArrays(gl.LINES, glRes.ghostVertCount, glRes.guideVertCount);
          }
        }

        gl.bindVertexArray(prevVao);
        gl.activeTexture(prevActiveTex);
      },

      onRemove: function (_map, gl) {
        disposeGl(gl || glRes.gl);
      },
    };

    if (typeof map.addLayer === 'function') {
      map.addLayer(customLayer, opts.beforeId);
    }

    // ── 交互点选与悬停事件（与 MapStageBoard 同风格） ──
    var handlers = { pick: [], hover: [] };
    var lastHoverLayer = null;

    function pickAt(screenPt) {
      if (destroyed || !lastMainMatrix || !screenPt) return null;
      var canvas = map.getCanvas && map.getCanvas();
      var w = (canvas && (canvas.clientWidth || canvas.width)) || 1;
      var h = (canvas && (canvas.clientHeight || canvas.height)) || 1;
      var ray = Geo.screenPointToRay(lastMainMatrix, screenPt.x, screenPt.y, w, h);
      if (!ray) return null;
      rebuildGeometryIfNeeded(false);
      return Geo.pickAtRay(compiled, topoGrid, blockMesh, state, ray.origin, ray.dir);
    }

    function onMapClick(e) {
      if (!handlers.pick.length || destroyed) return;
      var hit = pickAt(e.point);
      handlers.pick.forEach(function (fn) { fn(hit, e); });
    }
    function onMapMove(e) {
      if (!handlers.hover.length || destroyed) return;
      var hit = pickAt(e.point);
      var key = hit ? hit.layer + '|' + hit.faceType : null;
      if (map.getCanvas && map.getCanvas()) map.getCanvas().style.cursor = hit ? 'pointer' : '';
      if (key !== lastHoverLayer) {
        lastHoverLayer = key;
        handlers.hover.forEach(function (fn) { fn(hit, e); });
      }
    }
    if (typeof map.on === 'function') {
      map.on('click', onMapClick);
      map.on('mousemove', onMapMove);
    }

    function trigger() {
      if (!destroyed && map && typeof map.triggerRepaint === 'function') map.triggerRepaint();
    }

    var ctrl = {
      layerId: layerId,
      customLayer: customLayer,
      getModel: function () { return compiled; },
      getTopoGrid: function () { return topoGrid; },
      getState: function () { return Object.assign({}, state, { hiddenLayers: state.hiddenLayers.slice() }); },
      setState: function (patch) {
        if (destroyed) return ctrl;
        state = Geo.normalizeState(compiled, Object.assign({}, state, patch || {}));
        rebuildGeometryIfNeeded(false);
        trigger();
        return ctrl;
      },
      setModel: function (nextSpec, mopts) {
        if (destroyed) return ctrl;
        mopts = mopts || {};
        rawSpec = nextSpec;
        compiled = Geo.compileModel(rawSpec, { topoGrid: mopts.topoGrid || null });
        topoGrid = mopts.topoGrid || Geo.snapshotTopoGrid(map, compiled);
        if (compiled.boreholes.length && !mopts.topoGrid) {
          compiled = Geo.compileModel(rawSpec, { topoGrid: topoGrid });
        }
        state = Geo.normalizeState(compiled, mopts.state || state);
        dirtyTex = true;
        rebuildGeometryIfNeeded(true);
        trigger();
        return ctrl;
      },
      refreshTopo: function () {
        if (destroyed) return ctrl;
        topoGrid = Geo.snapshotTopoGrid(map, compiled);
        if (compiled.boreholes.length) compiled = Geo.compileModel(rawSpec, { topoGrid: topoGrid });
        dirtyTex = true;
        rebuildGeometryIfNeeded(true);
        trigger();
        return ctrl;
      },
      setSlice: function (progress, sopts) {
        var patch = { slice: progress };
        if (sopts && sopts.azimuth != null) patch.sliceAzimuth = sopts.azimuth;
        if (sopts && sopts.ghostCutHalf != null) patch.ghostCutHalf = sopts.ghostCutHalf;
        return ctrl.setState(patch);
      },
      setLid: function (lopts) {
        lopts = lopts || {};
        var patch = {};
        if (lopts.lift != null) patch.lidLift = lopts.lift;
        if (lopts.opacity != null) patch.lidOpacity = lopts.opacity;
        if (lopts.surfaceMode != null) patch.surfaceMode = lopts.surfaceMode;
        return ctrl.setState(patch);
      },
      setExplode: function (amount) {
        return ctrl.setState({ explode: amount });
      },
      setLayerVisible: function (id, visible) {
        var cur = state.hiddenLayers.filter(function (x) { return x !== id; });
        if (!visible) cur.push(id);
        return ctrl.setState({ hiddenLayers: cur });
      },
      highlightLayer: function (id) {
        return ctrl.setState({ highlightLayer: id || null });
      },
      renderAt: function (t, specOverride) {
        var sp = specOverride || timelineSpec;
        if (!sp) return ctrl;
        var next = Geo.geologyAt(sp, t, compiled);
        state = next;
        rebuildGeometryIfNeeded(false);
        trigger();
        return ctrl;
      },
      pickAt: pickAt,
      on: function (type, fn) {
        if (!handlers[type]) throw new Error('MapStageGeology 只支持 pick / hover 事件');
        handlers[type].push(fn);
        return function off() {
          handlers[type] = handlers[type].filter(function (f) { return f !== fn; });
        };
      },
      fit: function (fopts) {
        fopts = fopts || {};
        var cam = compiled.camera || {
          center: compiled.region.center,
          zoom: 6.2,
          pitch: 56,
          bearing: 24,
        };
        if (typeof map.jumpTo === 'function' && fopts.duration === 0) map.jumpTo(cam);
        else if (typeof map.easeTo === 'function') map.easeTo(Object.assign({}, cam, { duration: fopts.duration != null ? fopts.duration : 600 }));
        return ctrl;
      },
      destroy: function () {
        if (destroyed) return;
        destroyed = true;
        handlers.pick = [];
        handlers.hover = [];
        if (typeof map.off === 'function') {
          map.off('click', onMapClick);
          map.off('mousemove', onMapMove);
        }
        try {
          if (typeof map.getLayer === 'function' && map.getLayer(layerId) && typeof map.removeLayer === 'function') {
            map.removeLayer(layerId);
          }
        } catch (e) { /* map already removed */ }
        disposeGl(glRes.gl);
        blockMesh = faultMesh = bhMesh = ghostLines = null;
        lastMainMatrix = null;
      },
    };
    return ctrl;
  }

  /**
   * 一步挂载独立交互式 3D 地质舞台（类似 MapStageBoard.create）。
   * opts: { preset, model, template, state, interactive = true, preserve = false, topoGrid }
   */
  function create(el, opts) {
    opts = opts || {};
    var MS = root && root.MapStage;
    if (!MS || !root.maplibregl) {
      return Promise.reject(new Error('MapStageGeology.create 需要先加载 maplibre-gl 5.6.0、vector-paint.js、map-fx.js、mapstage-story.js'));
    }
    var spec = opts.model || (opts.template ? Geo.getTemplate(opts.template) : Geo.getTemplate('hexi-qilian'));
    if (!spec) return Promise.reject(new Error('找不到指定的地质模型或模板'));
    try { Geo.validateGeology(spec); } catch (e) { return Promise.reject(e); }

    if (typeof el === 'string') el = document.getElementById(el);
    var cam = spec.camera || { center: Geo.resolveRegion(spec.region).center, zoom: 6.2, pitch: 56, bearing: 24 };
    var preset = Object.assign({}, opts.preset || {}, { camera: cam });
    var story = {
      version: 1,
      id: 'geology-' + spec.id,
      duration: 1,
      fps: 30,
      sites: opts.sites || [],
      compliance: { profile: 'cn-video' },
    };
    return MS.mount(el, {
      preset: preset,
      story: story,
      interactive: opts.interactive !== false,
      preserve: !!opts.preserve,
      expose: false,
    }).then(function (stage) {
      var map = stage.map;
      var ro = null;
      if (typeof ResizeObserver !== 'undefined' && el) {
        ro = new ResizeObserver(function () { try { map.resize(); } catch (e) {} });
        ro.observe(el);
      }
      var geo = attach(map, spec, { state: opts.state, topoGrid: opts.topoGrid, timeline: opts.timeline });
      geo.map = map;
      geo.stage = stage;
      var onFirstIdle = function () { geo.refreshTopo(); };
      if (!opts.topoGrid && typeof map.once === 'function') map.once('idle', onFirstIdle);
      var origDestroy = geo.destroy;
      geo.destroy = function () {
        if (typeof map.off === 'function') map.off('idle', onFirstIdle);
        if (ro) { ro.disconnect(); ro = null; }
        origDestroy();
        stage.destroy();
      };
      return geo;
    });
  }

  return {
    BLOCK_VERT: BLOCK_VERT,
    BLOCK_FRAG: BLOCK_FRAG,
    FAULT_VERT: FAULT_VERT,
    FAULT_FRAG: FAULT_FRAG,
    BH_VERT: BH_VERT,
    BH_FRAG: BH_FRAG,
    LINE_VERT: LINE_VERT,
    LINE_FRAG: LINE_FRAG,
    shiftMatrix: shiftMatrix,
    shiftPosBuffer: shiftPosBuffer,
    encodeResidualRGBA8: encodeResidualRGBA8,
    attach: attach,
    create: create,
  };
});
