import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const Geo = require('./mapstage-geology.js');

// 1) Schema JSON parses and all 4 built-in templates validate cleanly
const schema = JSON.parse(readFileSync(join(here, '../../schemas/geology.schema.json'), 'utf8'));
assert.equal(schema.properties.version.const, 1);
const templates = Geo.listTemplates();
assert.equal(templates.length, 4, '4 built-in Chinese geological templates');
for (const meta of templates) {
  const tpl = Geo.getTemplate(meta.id);
  assert.ok(tpl, 'template exists: ' + meta.id);
  assert.equal(Geo.validateGeology(tpl), true, 'template validates: ' + meta.id);
  const compiled = Geo.compileModel(tpl);
  assert.ok(compiled.strata.length >= 4);
  assert.ok(compiled.region.spanXKm > 50);
  const synth = Geo.createSyntheticTopoGrid(compiled);
  assert.equal(synth.elevations.length, compiled.region.gridRes * compiled.region.gridRes);
}

// 2) Validation catches malformed models
assert.ok(Geo.lintGeology(null).length > 0);
{
  const bad = Geo.getTemplate('hexi-qilian');
  bad.strata[0].lithology = 'unobtainium';
  bad.strata.push(Object.assign({}, bad.strata[0])); // duplicate id
  bad.events.push({ type: 'fault', line: [[100, 38]], dip: 95 });
  const errs = Geo.lintGeology(bad);
  assert.ok(errs.some((e) => e.includes('lithology')));
  assert.ok(errs.some((e) => e.includes('重复')));
  assert.ok(errs.some((e) => e.includes('line')));
  assert.ok(errs.some((e) => e.includes('dip')));
  assert.throws(() => Geo.validateGeology(bad), /GeologyValidationError|未通过/);
}

// 3) Stratigraphic order & tectonic physics signs
function simpleModel(events, extra) {
  return Geo.compileModel(Object.assign({
    version: 1,
    id: 'test-model',
    region: { kind: 'bbox', bbox: [99.0, 38.0, 101.0, 40.0], baseElevation: -5000, datumElevation: 1000, verticalScale: 5, gridRes: 16 },
    strata: [
      { id: 'top', name: '顶层', age: 'Q', lithology: 'alluvium', thickness: 1000, color: '#d8c398' },
      { id: 'mid', name: '中层', age: 'K', lithology: 'sandstone', thickness: 1000, color: '#ba7454' },
      { id: 'bot', name: '底层', age: 'Pz', lithology: 'limestone', thickness: 4000, color: '#8d9388' },
    ],
    events: events || [],
  }, extra || {}));
}

// 3a) Flat stratigraphy: datum=1000 -> top:[0..1000], mid:[-1000..0], bot:[-5000..-1000]
{
  const m = simpleModel([]);
  assert.equal(Geo.evaluateField(m, 100.0, 39.0, 500).id, 'top');
  assert.equal(Geo.evaluateField(m, 100.0, 39.0, -500).id, 'mid');
  assert.equal(Geo.evaluateField(m, 100.0, 39.0, -2500).id, 'bot');
}

// 3b) Basin depresses younger strata deeper; Dome uplifts older strata shallower
{
  const mBasin = simpleModel([{ type: 'basin', center: [100.0, 39.0], radiusKm: 50, depth: 1500 }]);
  // At z=-500 (normally mid), basin brings top down by 1500m -> hits 'top'
  assert.equal(Geo.evaluateField(mBasin, 100.0, 39.0, -500).id, 'top');

  const mDome = simpleModel([{ type: 'dome', center: [100.0, 39.0], radiusKm: 50, depth: 1500 }]);
  // At z=500 (normally top), dome uplifts older strata by 1500m -> hits 'bot' or 'mid'
  assert.notEqual(Geo.evaluateField(mDome, 100.0, 39.0, 500).id, 'top');
  assert.equal(Geo.evaluateField(mDome, 100.0, 39.0, 200).id, 'bot');
}

// 3c) Fold creates periodic anticline/syncline zEff variation
{
  const mFold = simpleModel([{ type: 'fold', azimuth: 0, wavelengthKm: 60, amplitude: 600, phase: 0 }]);
  const zLeft = Geo.evaluateField(mFold, 99.83, 39.0, 0).zEff;  // ~-15km (quarter wave)
  const zRight = Geo.evaluateField(mFold, 100.17, 39.0, 0).zEff; // ~+15km
  assert.ok(zLeft > 400 && zRight < -400, 'fold creates opposite anticline/syncline offsets');
}

// 3d) Reverse fault uplifts hanging wall (older rock exposed); normal fault drops hanging wall (younger rock preserved)
{
  const rev = simpleModel([{
    type: 'fault', id: 'f-rev', name: '逆冲', kind: 'reverse',
    line: [[99.0, 39.0], [101.0, 39.0]], dip: 45, dipSide: 'south', throw: 1600, dragKm: 2,
  }]);
  // South side is hanging wall (dipSide: south) -> uplifted -> older stratum at z=200
  const southHit = Geo.evaluateField(rev, 100.0, 38.6, 200);
  const northHit = Geo.evaluateField(rev, 100.0, 39.4, 200);
  assert.equal(northHit.id, 'top');
  assert.equal(southHit.id, 'bot', 'reverse fault hanging wall exposes deep older rock');

  const norm = simpleModel([{
    type: 'fault', id: 'f-norm', name: '正断', kind: 'normal',
    line: [[99.0, 39.0], [101.0, 39.0]], dip: 60, dipSide: 'south', throw: 1600, dragKm: 2,
  }]);
  // South side is hanging wall -> dropped -> younger stratum preserved at z=-1200
  assert.equal(Geo.evaluateField(norm, 100.0, 38.6, -1200).id, 'top');
  assert.equal(Geo.evaluateField(norm, 100.0, 39.4, -1200).id, 'bot');
}

// 3e) Unconformity truncates ancient deformation above its elevation
{
  const unc = simpleModel([
    { type: 'dome', center: [100.0, 39.0], radiusKm: 80, depth: 2000 },
    { type: 'unconformity', elevation: 600, coverLayer: 'top' },
  ]);
  assert.equal(Geo.evaluateField(unc, 100.0, 39.0, 800).id, 'top', 'above unconformity is undeformed cover');
  assert.equal(Geo.evaluateField(unc, 100.0, 39.0, 300).id, 'bot', 'below unconformity keeps dome uplift');
}

// 3f) Intrusion crosscuts existing strata
{
  const intr = simpleModel([{
    type: 'intrusion', id: 'pluton-1', name: '花岗岩体', lithology: 'granite', color: '#9e5846',
    center: [100.0, 39.0], topElevation: 200, radiusKm: [20, 20], azimuth: 0,
  }]);
  const hitIn = Geo.evaluateField(intr, 100.0, 39.0, -500);
  assert.equal(hitIn.kind, 'intrusion');
  assert.equal(hitIn.id, 'pluton-1');
  assert.equal(hitIn.lithology, 'granite');
  const hitAbove = Geo.evaluateField(intr, 100.0, 39.0, 950);
  assert.equal(hitAbove.kind, 'stratum');
}

// 4) Real data adapters: borehole CSV/JSON + IDW residual field + surface GeoJSON
{
  const csv = [
    'id,name,lng,lat,collarElevation,layerId,topDepth,bottomDepth',
    'BH1,钻孔一,100.0,39.0,1000,top,0,1800',
    'BH1,钻孔一,100.0,39.0,1000,mid,1800,2800',
  ].join('\n');
  const bhs = Geo.parseBoreholes(csv);
  assert.equal(bhs.length, 1);
  assert.equal(bhs[0].intervals.length, 2);
  assert.equal(bhs[0].intervals[0].bottomDepth, 1800);

  // Without borehole, top ends at z=0 (depth 1000). With BH1 saying top goes to depth 1800 (z=-800),
  // z=-500 at BH1 should now resolve to 'top'!
  const withBh = simpleModel([], { sources: { boreholes: bhs } });
  assert.ok(withBh.residualGrid, 'residualGrid built from boreholes');
  assert.equal(Geo.evaluateField(withBh, 100.0, 39.0, -500).id, 'top');

  assert.throws(() => Geo.parseBoreholes('id,lng\nA,100'), /缺少必需列/);

  const fc = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { id: 'gf1', name: '实测逆冲', kind: 'reverse', dip: 42, throw: 1500 },
        geometry: { type: 'LineString', coordinates: [[99.2, 38.5], [100.8, 39.5]] },
      },
      {
        type: 'Feature',
        properties: { id: 'oc1', layerId: 'mid', lithology: 'sandstone' },
        geometry: { type: 'Polygon', coordinates: [[[99.5, 38.5], [100.5, 38.5], [100.5, 39.5], [99.5, 39.5], [99.5, 38.5]]] },
      },
    ],
  };
  const parsedGeo = Geo.fromSurfaceGeoJSON(fc);
  assert.equal(parsedGeo.faults.length, 1);
  assert.equal(parsedGeo.outcrops.length, 1);
  const mWithGeo = simpleModel([], { sources: { surfaceGeoJSON: fc } });
  assert.equal(mWithGeo.events.some((e) => e.id === 'gf1'), true);
}

// 5) Polygon region + REGION_ISOLATE_DATA integration + half-plane slicing
{
  const polyModel = Geo.compileModel({
    version: 1,
    id: 'poly-test',
    region: {
      kind: 'polygon',
      polygon: [[99.0, 38.0], [101.0, 38.2], [100.8, 39.9], [99.2, 39.7]],
      baseElevation: -4000,
    },
    strata: [{ id: 's1', name: '砂岩', lithology: 'sandstone', thickness: 5000, color: '#c48b5c' }],
  });
  assert.equal(polyModel.region.ring.length, 5);

  const sliced = Geo.clipRegionBySlice(polyModel.region, 0.5, 30);
  assert.ok(sliced.keptRing && sliced.keptRing.length >= 4);
  assert.ok(sliced.ghostRing && sliced.ghostRing.length >= 4);
  assert.ok(sliced.cutEdges.length >= 1, 'slice produces fresh cut edge');

  // REGION_ISOLATE_DATA region lookup (load data into globalThis like browser)
  const vm = require('node:vm');
  const isoDataSrc = readFileSync(join(here, 'region-isolate-data.js'), 'utf8');
  const ctx = { globalThis: {}, window: {} };
  vm.runInNewContext(isoDataSrc, ctx);
  globalThis.REGION_ISOLATE_DATA = ctx.window.REGION_ISOLATE_DATA || ctx.globalThis.REGION_ISOLATE_DATA;
  const gansuReg = Geo.resolveRegion({ kind: 'region', regionId: 'gansu', baseElevation: -5000 });
  assert.ok(gansuReg && gansuReg.ring.length >= 4, 'resolves gansu polygon from REGION_ISOLATE_DATA');
  assert.ok(gansuReg.spanXKm > 300);
  delete globalThis.REGION_ISOLATE_DATA;
}

// 6) Mesh generation (solid / lidLift / exploded / faults / boreholes / ghost) + ray picking + uniform packing
{
  const tpl = Geo.getTemplate('hexi-qilian');
  const m = Geo.compileModel(tpl);
  const topo = Geo.createSyntheticTopoGrid(m);

  for (const modeState of [
    { slice: 0, lidLift: 0, explode: 0 },
    { slice: 0.45, sliceAzimuth: 35, lidLift: 1600, explode: 0 },
    { slice: 0.3, sliceAzimuth: 20, lidLift: 800, explode: 0.6 },
  ]) {
    const mesh = Geo.buildBlockMesh(m, topo, modeState);
    assert.ok(mesh.vertices.length > 0 && mesh.vertices.length % Geo.VERT_STRIDE === 0);
    assert.ok(mesh.indices.length > 0 && mesh.indices.length % 3 === 0);
    const maxV = mesh.vertices.length / Geo.VERT_STRIDE;
    for (let i = 0; i < mesh.indices.length; i++) {
      assert.ok(mesh.indices[i] >= 0 && mesh.indices[i] < maxV, 'valid vertex index');
    }
  }

  const faultMesh = Geo.buildFaultPlanesMesh(m, topo, { showFaults: true });
  assert.ok(faultMesh.vertices.length > 0 && faultMesh.indices.length > 0);
  const bhMesh = Geo.buildBoreholeMesh(m, topo, { showBoreholes: true });
  assert.ok(bhMesh.vertices.length > 0 && bhMesh.indices.length > 0);
  const ghostLines = Geo.buildGhostWireframe(m, topo, { slice: 0.5, sliceAzimuth: 30, ghostCutHalf: true });
  assert.ok(ghostLines.length > 0 && ghostLines.length % 6 === 0);

  // Ray pick straight down onto center of simple flat block
  const flatM = simpleModel([]);
  const flatTopo = Geo.createFlatTopoGrid(flatM.region, 1000);
  const solidMesh = Geo.buildBlockMesh(flatM, flatTopo, { slice: 0, lidLift: 0, explode: 0 });
  const centerMerc = Geo.lngLatToMercator(100.0, 39.0);
  const hit = Geo.pickAtRay(flatM, flatTopo, solidMesh, {}, [centerMerc[0], centerMerc[1], 30000], [0, 0, -1]);
  assert.ok(hit, 'downward ray hits block lid');
  assert.equal(hit.layer, 'top');
  assert.equal(hit.faceType, 'lid');
  assert.ok(Math.abs(hit.elevation - 1000) < 5);

  // Hidden layer is skipped by ray picker (hits bottom/next visible)
  const hitHidden = Geo.pickAtRay(flatM, flatTopo, solidMesh, { hiddenLayers: ['top'] }, [centerMerc[0], centerMerc[1], 30000], [0, 0, -1]);
  assert.ok(hitHidden && hitHidden.layer !== 'top', 'hidden layer skipped in picking');

  // Uniform packer shapes
  const u = Geo.packUniforms(m, { highlightLayer: 'coal-shale', hiddenLayers: ['alluvium'], surfaceMode: 'lithology' });
  assert.equal(u.strataCount, m.strata.length);
  assert.equal(u.strataColors.length, Geo.MAX_STRATA * 4);
  assert.equal(u.strataBounds.length, Geo.MAX_STRATA * 4);
  assert.equal(u.evA.length, Geo.MAX_EVENTS * 4);
  assert.equal(u.highlightIdx, 2);
  assert.equal(u.strataBounds[0 * 4 + 3], 1, 'alluvium marked hidden');
  assert.equal(u.surfaceModeCode, 1, 'lithology mode code');

  // 2D cross-section sampler
  const sec = Geo.sampleSection(m, topo, [[98.5, 38.0], [102.2, 39.8]], { cols: 24, rows: 16 });
  assert.equal(sec.cols, 24);
  assert.equal(sec.rows, 16);
  assert.equal(sec.samples[0].length, 16);
}

// 7) Deterministic timeline interpolation geologyAt(spec, t)
{
  const m = Geo.compileModel(Geo.getTemplate('hexi-qilian'));
  const spec = {
    keyframes: [
      { t: 0, slice: 0, sliceAzimuth: 350, lidLift: 0, explode: 0, surfaceMode: 'blend' },
      { t: 4, slice: 0.6, sliceAzimuth: 10, lidLift: 2000, explode: 0, highlightLayer: 'coal-shale' },
      { t: 8, slice: 0.6, sliceAzimuth: 10, lidLift: 2000, explode: 0.8, hiddenLayers: ['alluvium'] },
    ],
  };
  const s0 = Geo.geologyAt(spec, 0, m);
  const sMid = Geo.geologyAt(spec, 2, m);
  const s4 = Geo.geologyAt(spec, 4, m);
  const s6 = Geo.geologyAt(spec, 6, m);
  const s8 = Geo.geologyAt(spec, 8, m);
  assert.equal(s0.slice, 0);
  assert.ok(Math.abs(sMid.slice - 0.3) < 1e-6, 'smoothstep midpoint at 0.5');
  assert.ok(Math.abs(((sMid.sliceAzimuth % 360) + 360) % 360) < 1e-6 || Math.abs(sMid.sliceAzimuth - 360) < 1e-6, 'shortest angle wrap 350->10 passes 0/360');
  assert.equal(s4.highlightLayer, 'coal-shale');
  assert.ok(Math.abs(s6.explode - 0.4) < 1e-6);
  assert.deepEqual(s8.hiddenLayers, ['alluvium']);
  // Forward & backward determinism
  assert.deepEqual(Geo.geologyAt(spec, 2.75, m), Geo.geologyAt(spec, 2.75, m));
}

// 8) mercatorZ, invertMat4, screenPointToRay, and MapStageGeologyGL WebGL2 lifecycle
{
  const GeoGL = require('./mapstage-geology-gl.js');
  const mz = Geo.mercatorZ(4007.5, 0);
  assert.ok(Math.abs(mz - 0.0001) < 1e-7, 'mercatorZ at equator matches Earth circumference');
  assert.ok(Geo.mercatorZ(1000, 60) > Geo.mercatorZ(1000, 0) * 1.9, 'mercatorZ scales by 1/cos(lat)');

  // shiftMatrix(M, ox, oy) * (p - o) == M * p
  const M = new Float64Array([
    2, 0, 0, 0,
    0, 3, 0, 0,
    0, 0, 4, 0,
    10, 20, 30, 1,
  ]);
  const invM = Geo.invertMat4(M);
  assert.ok(invM && Math.abs(invM[0] - 0.5) < 1e-9 && Math.abs(invM[12] + 5) < 1e-9);
  const ray = Geo.screenPointToRay(M, 50, 50, 100, 100);
  assert.ok(ray && ray.origin.length === 3 && Math.abs(Math.hypot(ray.dir[0], ray.dir[1], ray.dir[2]) - 1) < 1e-9);

  const ox = 0.78, oy = 0.38;
  const shifted = GeoGL.shiftMatrix(M, ox, oy);
  const px = 0.785, py = 0.382, pz = 0.001;
  const fullX = M[0] * px + M[4] * py + M[8] * pz + M[12];
  const fullY = M[1] * px + M[5] * py + M[9] * pz + M[13];
  const shX = shifted[0] * (px - ox) + shifted[4] * (py - oy) + shifted[8] * pz + shifted[12];
  const shY = shifted[1] * (px - ox) + shifted[5] * (py - oy) + shifted[9] * pz + shifted[13];
  assert.ok(Math.abs(fullX - shX) < 1e-5 && Math.abs(fullY - shY) < 1e-5, 'shiftMatrix preserves clip position');

  // encodeResidualRGBA8
  const enc = GeoGL.encodeResidualRGBA8({ nx: 2, ny: 1, values: new Float32Array([-100, 100]), maxAbs: 100 });
  assert.equal(enc.data[0], 0);
  assert.equal(enc.data[4], 255);

  // Full mock WebGL2 context verifying programs, depth-only map-lid pre-pass, and zero resource leaks on destroy()
  let nextId = 1;
  const live = { shaders: new Set(), programs: new Set(), vaos: new Set(), buffers: new Set(), textures: new Set() };
  const calls = { colorMasks: [], drawElements: 0, drawArrays: 0 };
  const mockGl = {
    VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4,
    ARRAY_BUFFER: 5, ELEMENT_ARRAY_BUFFER: 6, DYNAMIC_DRAW: 7, FLOAT: 8, UNSIGNED_INT: 9,
    TRIANGLES: 10, LINES: 11, TEXTURE_2D: 12, TEXTURE_MIN_FILTER: 13, TEXTURE_MAG_FILTER: 14,
    TEXTURE_WRAP_S: 15, TEXTURE_WRAP_T: 16, LINEAR: 17, CLAMP_TO_EDGE: 18, RGBA: 19, UNSIGNED_BYTE: 20,
    DEPTH_TEST: 21, LESS: 22, CULL_FACE: 23, BLEND: 24, SRC_ALPHA: 25, ONE_MINUS_SRC_ALPHA: 26,
    DEPTH_BUFFER_BIT: 27, TEXTURE0: 28, TEXTURE5: 29, VERTEX_ARRAY_BINDING: 30, ACTIVE_TEXTURE: 31,
    TEXTURE_BINDING_2D: 32,
    createShader() { const id = nextId++; live.shaders.add(id); return id; },
    shaderSource() {},
    compileShader() {},
    getShaderParameter() { return true; },
    deleteShader(id) { live.shaders.delete(id); },
    createProgram() { const id = nextId++; live.programs.add(id); return id; },
    attachShader() {},
    linkProgram() {},
    getProgramParameter() { return true; },
    deleteProgram(id) { live.programs.delete(id); },
    getUniformLocation(_p, name) { return { name }; },
    createVertexArray() { const id = nextId++; live.vaos.add(id); return id; },
    deleteVertexArray(id) { live.vaos.delete(id); },
    bindVertexArray() {},
    createBuffer() { const id = nextId++; live.buffers.add(id); return id; },
    deleteBuffer(id) { live.buffers.delete(id); },
    bindBuffer() {},
    bufferData() {},
    enableVertexAttribArray() {},
    vertexAttribPointer() {},
    createTexture() { const id = nextId++; live.textures.add(id); return id; },
    deleteTexture(id) { live.textures.delete(id); },
    bindTexture() {},
    texParameteri() {},
    texImage2D() {},
    activeTexture() {},
    getParameter(p) { return p === 31 ? 28 : null; },
    enable() {}, disable() {}, depthFunc() {}, depthMask() {}, blendFunc() {},
    clearDepth() {}, clear() {}, useProgram() {},
    colorMask(r, g, b, a) { calls.colorMasks.push([r, g, b, a]); },
    uniformMatrix4fv() {}, uniform4f() {}, uniform2f() {}, uniform1i() {}, uniform1f() {}, uniform4fv() {},
    drawElements() { calls.drawElements++; },
    drawArrays() { calls.drawArrays++; },
  };

  const listeners = {};
  let addedLayer = null;
  const mockMap = {
    addLayer(layer) { addedLayer = layer; layer.onAdd(mockMap, mockGl); },
    getLayer(id) { return addedLayer && addedLayer.id === id ? addedLayer : null; },
    removeLayer(id) { if (addedLayer && addedLayer.id === id) { addedLayer.onRemove(mockMap, mockGl); addedLayer = null; } },
    on(ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn); },
    off(ev, fn) { listeners[ev] = (listeners[ev] || []).filter((f) => f !== fn); },
    getCanvas() { return { clientWidth: 800, clientHeight: 600, style: {} }; },
    triggerRepaint() {},
  };

  const ctrl = GeoGL.attach(mockMap, Geo.getTemplate('hexi-qilian'), {
    state: { surfaceMode: 'map', slice: 0.4, sliceAzimuth: 30, ghostCutHalf: true },
  });
  assert.ok(addedLayer && addedLayer.renderingMode === '3d');
  assert.equal(live.programs.size, 4);
  assert.equal(live.vaos.size, 4);
  assert.equal(live.buffers.size, 8);
  assert.equal(live.shaders.size, 0, 'temporary shaders deleted right after link');

  // Render in surfaceMode='map' -> triggers depth-only lid pre-pass (colorMask false -> true)
  addedLayer.render(mockGl, { defaultProjectionData: { mainMatrix: M } });
  assert.ok(calls.colorMasks.some((m) => m[0] === false), 'depth-only lid mask executed for map mode');
  assert.ok(calls.drawElements >= 3 && calls.drawArrays >= 1);

  // Switch to lidLift + explode + blend and render again
  ctrl.setLid({ lift: 1500, surfaceMode: 'blend' });
  ctrl.setExplode(0.5);
  ctrl.setLayerVisible('alluvium', false);
  ctrl.highlightLayer('coal-shale');
  addedLayer.render(mockGl, { defaultProjectionData: { mainMatrix: M } });
  assert.equal(live.textures.size, 1);

  // Destroy cleans up 100% of WebGL resources and map listeners
  ctrl.destroy();
  assert.equal(addedLayer, null);
  assert.equal(live.programs.size, 0, 'all GL programs deleted');
  assert.equal(live.vaos.size, 0, 'all GL VAOs deleted');
  assert.equal(live.buffers.size, 0, 'all GL buffers deleted');
  assert.equal(live.textures.size, 0, 'residual texture deleted');
  assert.equal((listeners.click || []).length, 0);
  assert.equal((listeners.mousemove || []).length, 0);
}

console.log('mapstage-geology.test ok');
