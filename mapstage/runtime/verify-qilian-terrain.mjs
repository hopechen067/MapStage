/**
 * Compare Qilian terrain in Studio at real elevation 1.0 vs dramatic 1.6.
 *
 *   node runtime/verify-qilian-terrain.mjs http://127.0.0.1:8765
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { captureCdpShot, GL_ARGS, repoOutDir, withBrowser } from './lib/pw.mjs';
import { DEFAULT_TUNER_URL } from './lib/tuner-ui.mjs';

const base = (process.argv[2] || DEFAULT_TUNER_URL).replace(/\/$/, '');
const shotDir = process.env.VECTOR_SHOT_DIR || repoOutDir('fx-verify');
mkdirSync(shotDir, { recursive: true });

// Console errors that are environment noise rather than product bugs:
//  - map-tiles.config.local.js is optional and gitignored, so its 404 is expected when the file is absent;
//  - maplibre-gl prints a slow tile request as console.error(Error('timed out')); the text is just "Error".
// Anything else still fails the run.
async function isEnvNoise(msg) {
  const text = msg.text();
  if (/Failed to load resource/.test(text) && /\b404\b/.test(text) &&
      /map-tiles\.config\.local\.js/.test(msg.location().url || '')) return true;
  if (text === 'Error' || /timed out/.test(text)) {
    const detail = await Promise.all(msg.args().map((a) =>
      a.evaluate((v) => (v && v.message) || String(v)).catch(() => '')
    )).then((xs) => xs.join(' '));
    return /timed out/.test(text + ' ' + detail);
  }
  return false;
}

const errors = [];
const { real, drama } = await withBrowser({ headless: true, args: GL_ARGS }, async (browser) => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const cdp = await page.context().newCDPSession(page);
  try {
    const consoleChecks = [];
    page.on('pageerror', function (err) { errors.push(String(err && err.message || err)); });
    page.on('console', function (msg) {
      if (msg.type() !== 'error') return;
      const text = msg.text();
      consoleChecks.push(isEnvNoise(msg).then(function (noise) {
        if (!noise) errors.push('console:' + text);
      }));
    });

    await page.goto(base + '/?v=' + Date.now(), {
      waitUntil: 'domcontentloaded',
      timeout: 60000,
    });
    await page.waitForFunction(function () {
      return !!(window.__tunerMap && document.querySelector('#scene-list .scene-item[data-scene="terrain"]'));
    }, null, { timeout: 45000 });

    await page.click('#scene-list .scene-item[data-scene="terrain"]');
    await page.waitForFunction(function () {
      var map = window.__tunerMap;
      if (!map || typeof map.queryTerrainElevation !== 'function') return false;
      if (map.getZoom() < 10 || map.getPitch() < 65) return false;
      var c = map.getCenter();
      var raw = map.queryTerrainElevation([c.lng, c.lat], { exaggerated: false });
      return typeof raw === 'number' && raw > 500;
    }, null, { timeout: 60000 });

    async function snap(ex, name) {
      await page.evaluate(function (target) {
        var el = document.querySelector('[data-key="terrainExaggeration"] input[type="range"]');
        if (!el) throw new Error('missing terrainExaggeration slider');
        el.value = String(target);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }, ex);
      await page.waitForFunction(function (target) {
        var t = window.__tunerMap && window.__tunerMap.getTerrain && window.__tunerMap.getTerrain();
        return !!t && Math.abs(Number(t.exaggeration) - target) < 0.06;
      }, ex, { timeout: 15000 }).catch(function () { /* the assertions below report the value */ });
      const info = await page.evaluate(function () {
        var map = window.__tunerMap;
        var t = map.getTerrain && map.getTerrain();
        var c = map.getCenter();
        var el = document.querySelector('[data-key="terrainExaggeration"] input[type="range"]');
        var elev = null;
        try {
          if (typeof map.queryTerrainElevation === 'function') {
            elev = {
              exaggerated: map.queryTerrainElevation([c.lng, c.lat], { exaggerated: true }),
              raw: map.queryTerrainElevation([c.lng, c.lat], { exaggerated: false }),
            };
          }
        } catch (e) { /* DEM may still be loading */ }
        return {
          ui: el ? Number(el.value) : null,
          applied: t && t.exaggeration,
          zoom: map.getZoom(),
          pitch: map.getPitch(),
          center: [c.lng, c.lat],
          elev: elev,
        };
      });
      await page.waitForTimeout(1800);
      const file = join(shotDir, name);
      await captureCdpShot(cdp, file, { fromSurface: true });
      return { info: info, file: file };
    }

    const real = await snap(1, 'studio-qilian-real-1.0.png');
    const drama = await snap(1.6, 'studio-qilian-ex-1.6.png');
    await Promise.all(consoleChecks); // resolve console filter before the browser (and its message handles) closes
    return { real, drama };
  } finally {
    await cdp.detach().catch(() => {});
  }
});

assert.equal(errors.length, 0, 'page errors: ' + errors.join(' | '));
assert.ok(Math.abs(Number(real.info.applied) - 1) < 0.06, JSON.stringify(real.info));
assert.ok(Math.abs(Number(drama.info.applied) - 1.6) < 0.06, JSON.stringify(drama.info));
assert.ok(real.info.zoom >= 10);
assert.ok(real.info.pitch >= 65);

console.log('QILIAN TERRAIN OK');
console.log(JSON.stringify({ real: real, drama: drama, errors: errors }, null, 2));
