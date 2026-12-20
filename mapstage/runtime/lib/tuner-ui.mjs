/**
 * Small UI helpers shared by the tuner verify scripts.
 *
 * The tuner opens with its side panel collapsed (#panel.collapsed is
 * translated off-screen with pointer-events:none), so panel buttons such as
 * 拆出 / 全国视角 / 地形隆起 are only clickable after the chrome's 调参
 * button opens it.
 */

export const DEFAULT_TUNER_URL = 'http://127.0.0.1:8765';
export const DEFAULT_SITE_URL = 'http://127.0.0.1:8770';
export const STORAGE_KEYS = ['mapstage-studio-v1', 'china-antique-maplibre-tuner-v1'];

/** Clear current and legacy Studio localStorage keys on the active page. */
export async function clearTunerStorage(page) {
  await page.evaluate((keys) => {
    try {
      for (const k of keys) localStorage.removeItem(k);
    } catch { /* ignore */ }
  }, STORAGE_KEYS);
}

/** Read parsed Studio state from primary (or legacy fallback) localStorage key. */
export function readTunerStorage(page) {
  return page.evaluate((keys) => {
    for (const k of keys) {
      try {
        const raw = localStorage.getItem(k);
        if (raw) return JSON.parse(raw);
      } catch { /* ignore */ }
    }
    return null;
  }, STORAGE_KEYS);
}

/** Navigate to Studio, clear persisted keys, reload cleanly, and wait for map ready (+ optional idle). */
export async function bootCleanTuner(page, url, opts = {}) {
  const timeout = opts.timeout != null ? opts.timeout : 60000;
  const idleTimeoutMs = opts.idleTimeoutMs != null ? opts.idleTimeoutMs : 20000;
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout });
  await page.waitForFunction(() => !!window.__tunerMap, null, { timeout });
  await clearTunerStorage(page);
  await page.reload({ waitUntil: 'domcontentloaded', timeout });
  await page.waitForFunction(
    opts.readyFn || (() => !!window.__tunerMap),
    null,
    { timeout }
  );
  if (opts.waitIdle !== false) {
    await page.evaluate(
      (ms) => (window.AntiqueMapFx ? window.AntiqueMapFx.waitIdle(window.__tunerMap, { timeoutMs: ms, force: true }) : Promise.resolve()),
      idleTimeoutMs
    );
  }
}

/** Open the tuner side panel the way a user does (idempotent). */
export async function openTunerPanel(page) {
  const collapsed = await page.evaluate(() => {
    const p = document.getElementById('panel');
    return !!(p && p.classList.contains('collapsed'));
  });
  if (collapsed) await page.click('#btn-tuner');
  await page.waitForFunction(() => {
    const p = document.getElementById('panel');
    return !!(p && !p.classList.contains('collapsed'));
  }, null, { timeout: 5000 });
  // panel slides in over 0.2s; wait until it is actually hit-testable
  await page.waitForFunction(() => {
    const b = document.querySelector('#panel-tabs a');
    if (!b) return false;
    const r = b.getBoundingClientRect();
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return !!top && (top === b || b.contains(top));
  }, null, { timeout: 5000 });
}

/**
 * How the current isolate (拆出) is being rendered.
 *   'island' - terrain mesh clip (default whenever terrain is on); the
 *              parchment overlay layers stay hidden by design
 *   'mask'   - legacy overlay: region-mask-fill + region-edge-seal visible
 *   'off'    - neither, i.e. isolate is not actually applied
 */
export function isolateMode(page) {
  return page.evaluate(() => {
    const map = window.__tunerMap;
    const vis = (id) => (map.getLayer(id) ? map.getLayoutProperty(id, 'visibility') : null);
    const last = window.__islandLast;
    if (window.__tunerMaskKind === 'island' && last && last.ok && last.enabled) return 'island';
    if (vis('region-mask-fill') === 'visible' && vis('region-edge-seal') === 'visible') return 'mask';
    return 'off';
  });
}
