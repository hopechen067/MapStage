/**
 * Tiny ice overlay for globe poles. DEM treats missing polar samples as 0 m (潮滩).
 *
 *   node tuner/scripts/build-polar-ice.mjs [ne_50m_admin_0_countries.geojson]
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeRing, countVerts, douglasPeucker, signedArea } from './lib/geo.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const nePath = process.argv[2]
  ? resolve(process.argv[2])
  : join(here, '_ne_cache', 'ne_50m_admin_0_countries.geojson');
const outPath = join(here, '..', 'assets', 'polar-ice.geojson');
const EPS = 0.35;
const LAT_MAX = 85;

if (!existsSync(nePath)) {
  console.error(
    'Natural Earth 50m file not found: ' + nePath + '\n' +
    'Run `node mapstage/tuner/scripts/build-region-isolate.mjs` first to populate _ne_cache,\n' +
    'or pass an explicit path: `node mapstage/tuner/scripts/build-polar-ice.mjs <path-to-ne_50m_admin_0_countries.geojson>`.'
  );
  process.exit(1);
}

function clampLat(lat) {
  return Math.max(-LAT_MAX, Math.min(LAT_MAX, lat));
}

function simplifyRing(ring) {
  if (!ring || ring.length < 4) return null;
  const closed = closeRing(ring.map((p) => [p[0], clampLat(p[1])]));
  if (!closed) return null;
  const body = closed.slice(0, -1);
  return closeRing(douglasPeucker(body, EPS, { minLen: 4 }));
}

function latRing(lat, steps, clockwise) {
  const ring = [];
  for (let i = 0; i <= steps; i++) {
    const t = clockwise ? (steps - i) : i;
    const lon = -180 + (360 * t) / steps;
    ring.push([lon, lat]);
  }
  return closeRing(ring);
}

function simplifyGeom(geom, punchPoleHole) {
  const polys = geom.type === 'Polygon' ? [geom.coordinates]
    : geom.type === 'MultiPolygon' ? geom.coordinates : [];
  const out = [];
  let largest = -1;
  let largestArea = 0;
  polys.forEach((poly) => {
    const outer = simplifyRing(poly[0]);
    if (!outer) return;
    const area = Math.abs(signedArea(outer));
    const rings = [outer];
    if (area > largestArea) {
      largestArea = area;
      largest = out.length;
    }
    out.push(rings);
  });
  if (!out.length) return null;
  if (punchPoleHole && largest >= 0) {
    const outer = out[largest][0];
    const hole = latRing(-84.6, 72, signedArea(outer) > 0);
    if (Math.sign(signedArea(hole)) === Math.sign(signedArea(outer))) {
      hole.reverse();
    }
    out[largest] = [outer, hole];
  }
  return out.length === 1
    ? { type: 'Polygon', coordinates: out[0] }
    : { type: 'MultiPolygon', coordinates: out };
}

const ne = JSON.parse(readFileSync(nePath, 'utf8'));
const keep = new Set(['ATA', 'GRL']);
const features = [];
ne.features.forEach((feat) => {
  const iso = feat.properties && (feat.properties.iso_a3 || feat.properties.adm0_a3);
  if (!keep.has(iso) || !feat.geometry) return;
  const geom = simplifyGeom(feat.geometry, iso === 'ATA');
  if (!geom) return;
  features.push({
    type: 'Feature',
    properties: { kind: 'ice', name: iso },
    geometry: geom,
  });
});

const out = { type: 'FeatureCollection', features: features };
const json = JSON.stringify(out);
writeFileSync(outPath, json, 'utf8');
const verts = features.reduce((n, f) => n + countVerts(f.geometry), 0);
console.log(JSON.stringify({
  features: features.length,
  names: features.map((f) => f.properties.name),
  verts: verts,
  bytes: Buffer.byteLength(json),
  outPath: outPath,
}, null, 2));
