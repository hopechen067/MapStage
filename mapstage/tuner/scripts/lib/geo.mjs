/**
 * Shared geometry & region-isolate-data I/O helpers for tuner/scripts/*.mjs.
 *
 * Pure Node ESM (zero external deps, non-mutating geometry operations, unified
 * clamped-segment Douglas-Peucker simplification, and structured JS-wrapper
 * read/write for tuner/assets/region-isolate-data.js).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * Signed planar area of a 2D ring via shoelace formula.
 * Works identically on both closed and open rings.
 */
export function signedArea(ring) {
  if (!Array.isArray(ring) || ring.length < 3) return 0;
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    a += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  }
  return a / 2;
}

/**
 * Return a clean closed copy of a ring without mutating the input.
 * Returns null if fewer than minPts input points or fewer than minPts + 1
 * closed vertices (default minPts = 3 -> at least 4 closed vertices).
 */
export function closeRing(ring, minPts = 3) {
  if (!Array.isArray(ring) || ring.length < minPts) return null;
  const out = ring.map((p) => [Number(p[0]), Number(p[1])]);
  const a = out[0];
  const b = out[out.length - 1];
  if (a[0] !== b[0] || a[1] !== b[1]) out.push([a[0], a[1]]);
  return out.length >= minPts + 1 ? out : null;
}

/**
 * Exact distance from point p to finite line segment ab (clamped t in [0, 1]).
 */
export function pointToSegmentDist(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-18) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/**
 * Ramer-Douglas-Peucker simplification using clamped segment distance.
 * Options:
 *   minLen — stop recursing when pts.length <= minLen (default 2).
 */
export function douglasPeucker(pts, eps, opts = {}) {
  if (!Array.isArray(pts)) return [];
  const minLen = opts.minLen != null ? opts.minLen : 2;
  if (pts.length <= minLen) return pts.slice();
  const first = pts[0];
  const last = pts[pts.length - 1];
  let maxD = -1;
  let idx = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = pointToSegmentDist(pts[i], first, last);
    if (d > maxD) {
      maxD = d;
      idx = i;
    }
  }
  if (maxD > eps) {
    const left = douglasPeucker(pts.slice(0, idx + 1), eps, opts);
    const right = douglasPeucker(pts.slice(idx), eps, opts);
    return left.slice(0, -1).concat(right);
  }
  return [first, last];
}

export function roundPt(pt, decimals = 4) {
  const f = 10 ** decimals;
  return [Math.round(pt[0] * f) / f, Math.round(pt[1] * f) / f];
}

export function roundRing(ring, decimals = 4) {
  const f = 10 ** decimals;
  return ring.map((p) => [Math.round(p[0] * f) / f, Math.round(p[1] * f) / f]);
}

export function bboxOfRings(rings) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const ring of rings || []) {
    for (const p of ring || []) {
      if (p[0] < minX) minX = p[0];
      if (p[0] > maxX) maxX = p[0];
      if (p[1] < minY) minY = p[1];
      if (p[1] > maxY) maxY = p[1];
    }
  }
  return [minX, minY, maxX, maxY];
}

export function bboxOfPolys(polys) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const poly of polys || []) {
    for (const ring of poly || []) {
      for (const p of ring || []) {
        if (p[0] < minX) minX = p[0];
        if (p[0] > maxX) maxX = p[0];
        if (p[1] < minY) minY = p[1];
        if (p[1] > maxY) maxY = p[1];
      }
    }
  }
  return [minX, minY, maxX, maxY];
}

export function bboxCenter(bbox) {
  return [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2];
}

/**
 * Count coordinate vertices in a GeoJSON Feature, Geometry, or raw nested
 * coordinate array (ring, polygon rings, or multipolygon coordinates).
 */
export function countVerts(geomOrPolys) {
  if (!geomOrPolys) return 0;
  const coords =
    geomOrPolys.geometry ? geomOrPolys.geometry.coordinates
    : geomOrPolys.coordinates ? geomOrPolys.coordinates
    : geomOrPolys;
  let n = 0;
  const walk = (node) => {
    if (!Array.isArray(node) || !node.length) return;
    if (typeof node[0] === 'number') n += 1;
    else for (let i = 0; i < node.length; i++) walk(node[i]);
  };
  walk(coords);
  return n;
}

export function pointInRing(pt, ring) {
  if (!Array.isArray(ring) || ring.length < 3) return false;
  const x = pt[0];
  const y = pt[1];
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

export function pointInPolys(pt, polys) {
  for (const poly of polys || []) {
    if (!poly || !poly.length) continue;
    if (!pointInRing(pt, poly[0])) continue;
    let inHole = false;
    for (let h = 1; h < poly.length; h++) {
      if (pointInRing(pt, poly[h])) {
        inHole = true;
        break;
      }
    }
    if (!inHole) return true;
  }
  return false;
}

const DATA_HEADER_RE = /^(?:\s*(?:\/\*[\s\S]*?\*\/|\/\/[^\n]*)\s*)*window\.REGION_ISOLATE_DATA\s*=\s*/;

/**
 * Parse a `window.REGION_ISOLATE_DATA = {...};` catalog JS file into its JSON
 * object without executing arbitrary JS or relying on fragile indexOf slicing.
 */
export function readRegionIsolateData(filePath) {
  const raw = readFileSync(filePath, 'utf8');
  const m = raw.match(DATA_HEADER_RE);
  if (!m) {
    throw new Error('Unexpected region-isolate-data.js header in ' + filePath);
  }
  const jsonText = raw.slice(m[0].length).replace(/;\s*$/, '').trim();
  const data = JSON.parse(jsonText);
  if (!data || typeof data !== 'object' || !Array.isArray(data.regions)) {
    throw new Error('Invalid region-isolate-data.js payload (missing regions array): ' + filePath);
  }
  return data;
}

/**
 * Serialize a region-isolate-data object back to `window.REGION_ISOLATE_DATA = ...;`.
 * Returns the written file content string.
 */
export function writeRegionIsolateData(filePath, data, opts = {}) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.regions)) {
    throw new Error('Invalid region-isolate-data payload: missing regions array');
  }
  const header =
    opts.header ||
    '/* Auto-generated by tuner/scripts — do not hand-edit geometry. */\n';
  const normalizedHeader = header.endsWith('\n') ? header : header + '\n';
  mkdirSync(dirname(filePath), { recursive: true });
  const body = normalizedHeader + 'window.REGION_ISOLATE_DATA = ' + JSON.stringify(data) + ';\n';
  writeFileSync(filePath, body, 'utf8');
  return body;
}
