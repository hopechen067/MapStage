/**
 * Unit tests for tuner/scripts/lib/geo.mjs and patch-china-boundaries.mjs
 * clean-rebuild behavior. Pure Node, zero network, never mutates tracked data.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  bboxCenter,
  bboxOfPolys,
  bboxOfRings,
  closeRing,
  countVerts,
  douglasPeucker,
  pointInPolys,
  pointInRing,
  pointToSegmentDist,
  readRegionIsolateData,
  roundPt,
  roundRing,
  signedArea,
  writeRegionIsolateData,
} from './geo.mjs';
import { patchRegions } from '../patch-china-boundaries.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const realDataPath = join(here, '..', '..', 'assets', 'region-isolate-data.js');

// --- signedArea --------------------------------------------------------------
{
  const ccw = [[0, 0], [4, 0], [4, 3], [0, 3], [0, 0]];
  const ccwOpen = ccw.slice(0, -1);
  const cw = ccw.slice().reverse();
  assert.equal(signedArea(ccw), 12, 'CCW rectangle area is +12');
  assert.equal(signedArea(ccwOpen), 12, 'open ring matches closed ring area');
  assert.equal(signedArea(cw), -12, 'CW rectangle area is -12');
  assert.equal(signedArea([[0, 0], [1, 1]]), 0, '<3 vertices -> 0 area');
}

// --- closeRing (non-mutating) ------------------------------------------------
{
  const input = [[0, 0], [2, 0], [2, 2]];
  const closed = closeRing(input);
  assert.equal(input.length, 3, 'closeRing does not mutate input array');
  assert.deepEqual(closed, [[0, 0], [2, 0], [2, 2], [0, 0]]);
  closed[0][0] = 99;
  assert.equal(input[0][0], 0, 'closeRing clones coordinate tuples');

  const already = [[0, 0], [2, 0], [2, 2], [0, 0]];
  assert.deepEqual(closeRing(already), already);
  assert.equal(closeRing([[0, 0], [1, 0], [0, 0]]), null, 'degenerate 2-vertex closed ring rejected');
  assert.equal(closeRing([[0, 0], [1, 0]]), null, '<minPts rejected');
  assert.equal(closeRing([[0, 0], [1, 0], [1, 1]], 4), null, 'custom minPts enforced');
}

// --- pointToSegmentDist & douglasPeucker (clamped vs infinite-line) ----------
{
  // Point (-5, 0) lies collinearly BEYOND endpoint (0, 0) of segment (0,0)-(10,0):
  // infinite-line distance is 0, but clamped segment distance MUST be 5!
  assert.equal(pointToSegmentDist([-5, 0], [0, 0], [10, 0]), 5);
  assert.equal(pointToSegmentDist([15, 3], [0, 0], [10, 0]), Math.hypot(5, 3));
  assert.equal(pointToSegmentDist([5, 4], [0, 0], [10, 0]), 4);
  assert.equal(pointToSegmentDist([3, 4], [0, 0], [0, 0]), 5, 'zero-length segment falls back to endpoint distance');

  // Hairpin spike extending past segment start: clamped RDP keeps the spike,
  // whereas an unclamped infinite-line RDP would erroneously drop (-5, 0)!
  const hairpin = [[0, 0], [-5, 0], [10, 0]];
  assert.deepEqual(douglasPeucker(hairpin, 0.5), hairpin, 'clamped RDP preserves endpoint-overshoot vertex');

  // Collinear interior points on the segment are removed
  const straight = [[0, 0], [2, 0.01], [5, -0.01], [8, 0.005], [10, 0]];
  assert.deepEqual(douglasPeucker(straight, 0.05), [[0, 0], [10, 0]]);

  // minLen option stops splitting small rings
  const quad = [[0, 0], [5, 0.01], [10, 0], [10, 10]];
  assert.deepEqual(douglasPeucker(quad, 100, { minLen: 4 }), quad);
}

// --- roundPt & roundRing -----------------------------------------------------
{
  assert.deepEqual(roundPt([104.123456, 35.987654]), [104.1235, 35.9877]);
  assert.deepEqual(roundPt([104.123456, 35.987654], 2), [104.12, 35.99]);
  assert.deepEqual(
    roundRing([[1.11119, 2.22221], [3.33334, 4.44446]], 3),
    [[1.111, 2.222], [3.333, 4.444]]
  );
}

// --- bboxOfRings, bboxOfPolys, bboxCenter ------------------------------------
{
  const rings = [
    [[10, 20], [14, 20], [14, 26], [10, 26], [10, 20]],
    [[11, 21], [13, 21], [13, 25], [11, 25], [11, 21]],
  ];
  assert.deepEqual(bboxOfRings(rings), [10, 20, 14, 26]);
  assert.deepEqual(bboxCenter([10, 20, 14, 26]), [12, 23]);

  const polys = [
    [[[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]]],
    [[[8, -4], [10, -4], [10, 6], [8, 6], [8, -4]]],
  ];
  assert.deepEqual(bboxOfPolys(polys), [0, -4, 10, 6]);
  assert.deepEqual(bboxCenter(bboxOfPolys(polys)), [5, 1]);
}

// --- countVerts --------------------------------------------------------------
{
  const ring = [[0, 0], [1, 0], [1, 1], [0, 0]];
  assert.equal(countVerts(ring), 4);
  assert.equal(countVerts([ring, ring]), 8);
  assert.equal(countVerts({ type: 'Polygon', coordinates: [ring] }), 4);
  assert.equal(countVerts({ type: 'Feature', geometry: { type: 'MultiPolygon', coordinates: [[ring], [ring]] } }), 8);
  assert.equal(countVerts(null), 0);
}

// --- pointInRing & pointInPolys (with hole) ----------------------------------
{
  const outer = [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]];
  const hole = [[3, 3], [7, 3], [7, 7], [3, 7], [3, 3]];
  const second = [[20, 20], [25, 20], [25, 25], [20, 25], [20, 20]];
  assert.equal(pointInRing([5, 5], outer), true);
  assert.equal(pointInRing([15, 5], outer), false);

  const polys = [[outer, hole], [second]];
  assert.equal(pointInPolys([1, 1], polys), true, 'inside outer ring outside hole');
  assert.equal(pointInPolys([5, 5], polys), false, 'inside hole returns false');
  assert.equal(pointInPolys([22, 22], polys), true, 'inside second polygon returns true');
  assert.equal(pointInPolys([15, 15], polys), false, 'outside all polygons returns false');
}

// --- readRegionIsolateData / writeRegionIsolateData --------------------------
{
  const real = readRegionIsolateData(realDataPath);
  assert.ok(Array.isArray(real.regions) && real.regions.length > 350, 'parses real region-isolate-data.js');
  const ids = new Set(real.regions.map((r) => r.id));
  for (const req of ['china', 'xizang', 'zangnan', 'haiyu', 'gansu']) {
    assert.ok(ids.has(req), 'real data contains ' + req);
  }

  const tmp = mkdtempSync(join(tmpdir(), 'mapstage-geo-test-'));
  try {
    const tmpFile = join(tmp, 'nested', 'region-isolate-data.js');
    const sample = {
      version: 1,
      defaultId: 'china',
      regions: [{ id: 'china', label: '中国', kind: 'nation' }],
    };
    writeRegionIsolateData(tmpFile, sample, {
      header: '/* comment with { braces }; should not break parser */\n// line comment\n',
    });
    const roundTripped = readRegionIsolateData(tmpFile);
    assert.deepEqual(roundTripped, sample, 'write -> read round-trips cleanly even with braces in header comment');

    const badFile = join(tmp, 'bad.js');
    writeFileSync(badFile, 'window.OTHER = {};\n', 'utf8');
    assert.throws(() => readRegionIsolateData(badFile), /Unexpected region-isolate-data\.js header/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

// --- patch-china-boundaries.mjs clean-rebuild missing zangnan fix ------------
{
  const sq = (x0, y0, x1, y1) => [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]];
  const freshData = {
    version: 1,
    defaultId: 'china',
    regions: [
      { id: 'china', label: '中国', kind: 'nation' },
      { id: 'xizang', label: '西藏', kind: 'province', group: 'southwest' },
      { id: 'gansu', label: '甘肃', kind: 'province', group: 'northwest' },
    ],
  };
  const chinaBuilt = {
    land: { type: 'Feature', properties: { id: 'china' }, geometry: { type: 'MultiPolygon', coordinates: [sq(73, 18, 135, 53)] } },
    maritimeLines: { type: 'Feature', properties: { id: 'china-ten-dash' }, geometry: { type: 'MultiLineString', coordinates: [[[110, 4], [115, 10]]] } },
    vertexCount: 5,
    bbox: [73, 18, 135, 53],
    polyCount: 1,
  };
  const built = {
    xizang: { type: 'Feature', properties: { id: 'xizang' }, geometry: { type: 'Polygon', coordinates: sq(78, 27, 99, 36) } },
    zangnan: { type: 'Feature', properties: { id: 'zangnan' }, geometry: { type: 'Polygon', coordinates: sq(91, 27, 97, 29) } },
  };

  // Fresh rebuild without zangnan must NOT throw; it inserts zangnan cleanly
  const first = patchRegions(freshData, chinaBuilt, built);
  assert.equal(first.zangnan.id, 'zangnan');
  assert.equal(first.zangnan.parentId, 'xizang');
  assert.equal(first.zangnan.kind, 'city');
  assert.equal(first.zangnan.group, 'southwest');
  assert.equal(first.zangnan.vertexCount, 5);
  assert.equal(freshData.regions.filter((r) => r.id === 'zangnan').length, 1);

  // Re-patching when zangnan already exists updates it in place (no duplicate)
  const second = patchRegions(freshData, chinaBuilt, built);
  assert.equal(second.zangnan.id, 'zangnan');
  assert.equal(freshData.regions.filter((r) => r.id === 'zangnan').length, 1);
}

console.log('geo.test.mjs ok');
