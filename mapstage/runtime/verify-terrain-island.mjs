import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { captureCdpShot, GL_ARGS, repoOutDir, withBrowser } from './lib/pw.mjs';
import { clearTunerStorage, DEFAULT_TUNER_URL } from './lib/tuner-ui.mjs';

const BASE = (process.argv[2] || DEFAULT_TUNER_URL).replace(/\/$/, '');
const outDir = repoOutDir('fx-verify');
mkdirSync(outDir, { recursive: true });

await withBrowser({ headless: true, args: GL_ARGS }, async (browser) => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', (err) => console.error('pageerror', err.message));
  await page.goto(BASE + '/index.html?island-smoke=' + Date.now(), {
    waitUntil: 'domcontentloaded',
    timeout: 60000,
  });
  await page.waitForFunction(() => !!window.__tunerMap && !!window.maplibregl, null, { timeout: 60000 });
  const boot = await page.evaluate(() => ({
    patched: !!window.__ANTIQUE_TERRAIN_CLIP_PATCH,
    island: !!(window.AntiqueTerrainIsland && window.AntiqueTerrainIsland.patched()),
  }));
  console.log('boot', JSON.stringify(boot));
  if (!boot.patched) {
    throw new Error('FAIL maplibre patch not loaded');
  }

  await clearTunerStorage(page);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !!window.__tunerMap, null, { timeout: 60000 });
  await page.evaluate(() =>
    window.AntiqueMapFx.waitIdle(window.__tunerMap, { timeoutMs: 20000, force: true })
  );

  const timed = await page.evaluate(() => {
    const t0 = performance.now();
    const sel = document.getElementById('isolate-region');
    if (!sel || ![...sel.options].some((o) => o.value === 'gansu')) {
      return { ok: false, reason: 'no-gansu' };
    }
    sel.value = 'gansu';
    sel.dispatchEvent(new Event('change'));
    const btn = document.getElementById('btn-isolate');
    if (!btn) return { ok: false, reason: 'no-btn' };
    if (!btn.classList.contains('active')) btn.click();
    const t1 = performance.now();
    const src = window.__tunerMap && window.__tunerMap.getSource('region-mask');
    let maskFeatures = -1;
    try {
      const ser = src && typeof src.serialize === 'function' ? src.serialize() : null;
      maskFeatures = ser && ser.data && Array.isArray(ser.data.features) ? ser.data.features.length : -1;
    } catch (e) {
      maskFeatures = -2;
    }
    return {
      ok: true,
      active: btn.classList.contains('active'),
      ms: t1 - t0,
      maskFeatures: maskFeatures,
    };
  });
  console.log('toggle', JSON.stringify(timed));
  if (!timed.ok || !timed.active) {
    throw new Error('FAIL isolate did not turn on: ' + JSON.stringify(timed));
  }
  if (timed.ms > 4000) {
    throw new Error('FAIL isolate apply froze the main thread: ' + timed.ms);
  }
  if (timed.maskFeatures > 2) {
    throw new Error('FAIL island mode still uploaded tiled parchment mask: ' + timed.maskFeatures);
  }
  await page.evaluate(() =>
    window.AntiqueMapFx.waitIdle(window.__tunerMap, { timeoutMs: 20000, force: true })
  );

  const state = await page.evaluate(() => {
    const map = window.__tunerMap;
    const clip = window.__antiqueTerrainClip || {};
    const api = window.REGION_ISOLATE;
    const Island = window.AntiqueTerrainIsland;
    const region = api.findRegion(window.REGION_ISOLATE_DATA, 'gansu');
    const feat = region && api.narrativeFeature(region.feature);
    const merc = feat ? Island.mercatorBbox(feat) : null;
    let white = 0;
    let total = 0;
    if (feat && merc) {
      const image = Island.rasterizeClip(feat, merc);
      total = image.data.length / 4;
      for (let i = 0; i < image.data.length; i += 4) {
        if (image.data[i] > 128) white++;
      }
    }
    return {
      clipOn: !!clip.enabled,
      hasTex: !!clip.texture,
      origin: clip.origin,
      size: clip.size,
      merc: clip.merc,
      white: white,
      total: total,
      maskVis: map.getLayer('region-mask-fill')
        ? map.getLayoutProperty('region-mask-fill', 'visibility')
        : null,
      walls: !!map.getLayer('region-island-walls'),
      wallCount: map.__antiqueIslandWalls ? map.__antiqueIslandWalls.count : 0,
      last: window.__islandLast || null,
      paperSky: (function () {
        try {
          var sky = map.getSky && map.getSky();
          return sky && (sky['fog-color'] || sky.fogColor || null);
        } catch (e) {
          return null;
        }
      })(),
      bgPaint: map.getLayer('background')
        ? map.getPaintProperty('background', 'background-color')
        : null,
      wrapIsland: !!(document.getElementById('map-wrap') && document.getElementById('map-wrap').classList.contains('is-island')),
      terrain: map.getTerrain && map.getTerrain(),
      region: document.getElementById('isolate-region').value,
      zoom: map.getZoom(),
      pitch: map.getPitch(),
      center: [map.getCenter().lng, map.getCenter().lat],
    };
  });
  console.log('isolate', JSON.stringify(state));

  const cdp = await page.context().newCDPSession(page);
  try {
    await captureCdpShot(cdp, join(outDir, 'independent-island-gansu.png'));
  } finally {
    await cdp.detach().catch(() => {});
  }

  if (!state.clipOn || !state.hasTex) {
    throw new Error('FAIL clip not enabled');
  }
  if (state.bgPaint !== '#14110e' || state.paperSky !== '#14110e') {
    throw new Error('FAIL island void is not dark slab surround: ' + state.bgPaint + ' ' + state.paperSky);
  }
  if (state.maskVis === 'visible') {
    throw new Error('FAIL parchment mask still visible in island mode');
  }

  const afterDrag = await page.evaluate(async () => {
    const map = window.__tunerMap;
    const t0 = performance.now();
    const c = map.getCenter();
    map.panBy([120, -80], { duration: 0 });
    if (window.AntiqueMapFx) {
      await window.AntiqueMapFx.waitIdle(map, { timeoutMs: 8000, force: true });
    }
    return {
      ms: performance.now() - t0,
      clipOn: !!(window.__antiqueTerrainClip && window.__antiqueTerrainClip.enabled),
      moved: Math.abs(map.getCenter().lng - c.lng) + Math.abs(map.getCenter().lat - c.lat) > 0.01,
    };
  });
  console.log('drag', JSON.stringify(afterDrag));
  if (afterDrag.ms > 8000 || !afterDrag.clipOn || !afterDrag.moved) {
    throw new Error('FAIL isolate drag: ' + JSON.stringify(afterDrag));
  }

  const off = await page.evaluate(() => {
    const t0 = performance.now();
    const btn = document.getElementById('btn-isolate');
    btn.click();
    return {
      ms: performance.now() - t0,
      active: btn.classList.contains('active'),
      clipOn: !!(window.__antiqueTerrainClip && window.__antiqueTerrainClip.enabled),
    };
  });
  console.log('off', JSON.stringify(off));
  if (off.active || off.clipOn || off.ms > 4000) {
    throw new Error('FAIL isolate off froze or stayed on: ' + JSON.stringify(off));
  }
});

console.log('island smoke ok');
