import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fingerprint, storyFingerprint } from './fingerprint.mjs';
import { captureCdpShot, GL_ARGS, repoOutDir, SWIFTSHADER_ARGS } from './pw.mjs';
import { readPageCss, readPageSource } from './tuner-source.mjs';
import {
  bootCleanTuner,
  clearTunerStorage,
  DEFAULT_SITE_URL,
  DEFAULT_TUNER_URL,
  readTunerStorage,
  STORAGE_KEYS,
} from './tuner-ui.mjs';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');
const hosts = require('../../tuner/assets/mapstage-hosts.js');

// ── fingerprint.mjs ──
{
  assert.strictEqual(fingerprint, hosts.fingerprint, 'fingerprint reuses mapstage-hosts.js single implementation');
  assert.equal(fingerprint('hello world'), hosts.fingerprint('hello world'));
  assert.match(fingerprint('story\n{}'), /^[0-9a-f]+$/);
  assert.notEqual(fingerprint('a'), fingerprint('b'));

  // storyFingerprint with data: URL (no network needed)
  const story = { version: 1, duration: 12, fps: 24, sites: [{ id: 'x', name: '张掖', coord: [100.45, 38.93] }] };
  const dataUrl = 'data:application/json,' + encodeURIComponent(JSON.stringify(story));
  const fp1 = await storyFingerprint(DEFAULT_SITE_URL, dataUrl);
  const fp2 = await storyFingerprint(DEFAULT_SITE_URL, dataUrl);
  assert.equal(fp1.hash, fp2.hash, 'storyFingerprint hash is deterministic');
  assert.equal(fp1.hash, fingerprint(JSON.stringify(story) + '\n{}'));
  assert.equal(fp1.duration, 12);
  assert.equal(fp1.fps, 24);
}

// ── pw.mjs ──
{
  assert.ok(Array.isArray(GL_ARGS) && GL_ARGS.includes('--ignore-gpu-blocklist'));
  assert.ok(Array.isArray(SWIFTSHADER_ARGS) && SWIFTSHADER_ARGS.includes('--use-angle=swiftshader'));
  assert.equal(repoOutDir(), join(repoRoot, 'out'), 'repoOutDir resolves to <repo>/out, not mapstage/out');
  assert.equal(repoOutDir('fx-verify', 'a.png'), join(repoRoot, 'out', 'fx-verify', 'a.png'));
  assert.ok(!repoOutDir().includes(join('mapstage', 'out')));

  // captureCdpShot writes decoded PNG and creates parent directories
  const tmp = mkdtempSync(join(tmpdir(), 'ms-cdp-'));
  try {
    const outPath = join(tmp, 'nested', 'shot.png');
    const sample = Buffer.from('fake-png-bytes');
    let sentMethod = null;
    let sentParams = null;
    const fakeCdp = {
      send: async (method, params) => {
        sentMethod = method;
        sentParams = params;
        return { data: sample.toString('base64') };
      },
    };
    const returned = await captureCdpShot(fakeCdp, outPath, { fromSurface: true });
    assert.equal(returned, outPath);
    assert.equal(sentMethod, 'Page.captureScreenshot');
    assert.deepEqual(sentParams, { format: 'png', fromSurface: true });
    assert.ok(existsSync(outPath));
    assert.deepEqual(readFileSync(outPath), sample);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

// ── tuner-source.mjs ──
{
  const tunerHtml = join(repoRoot, 'mapstage', 'tuner', 'index.html');
  const src = readPageSource(tunerHtml);
  assert.ok(src.includes('id="chrome"'), 'readPageSource includes index.html');
  assert.ok(src.includes('function setPanelOpen'), 'readPageSource inlines local tuner-shell.js');
  const css = readPageCss(tunerHtml);
  assert.ok(css.includes('--map-bg'), 'readPageCss inlines local tuner.css');
}

// ── tuner-ui.mjs ──
{
  assert.equal(DEFAULT_TUNER_URL, 'http://127.0.0.1:8765');
  assert.equal(DEFAULT_SITE_URL, 'http://127.0.0.1:8770');
  assert.equal(STORAGE_KEYS[0], 'mapstage-studio-v1');
  assert.ok(STORAGE_KEYS.includes('china-antique-maplibre-tuner-v1'));
  assert.equal(typeof clearTunerStorage, 'function');
  assert.equal(typeof readTunerStorage, 'function');
  assert.equal(typeof bootCleanTuner, 'function');

  // Pure mock-page verification of clearTunerStorage / readTunerStorage
  const store = new Map([
    ['mapstage-studio-v1', JSON.stringify({ ui: { showRoads: false } })],
    ['china-antique-maplibre-tuner-v1', JSON.stringify({ ui: { showRoads: true } })],
  ]);
  const prevLS = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    removeItem: (k) => { store.delete(k); },
  };
  try {
    const fakePage = {
      evaluate: async (fn, arg) => fn(arg),
    };
    const read1 = await readTunerStorage(fakePage);
    assert.equal(read1.ui.showRoads, false, 'readTunerStorage prefers mapstage-studio-v1');
    await clearTunerStorage(fakePage);
    assert.equal(store.size, 0, 'clearTunerStorage removes both current and legacy keys');
    assert.equal(await readTunerStorage(fakePage), null);
  } finally {
    if (prevLS === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prevLS;
  }
}

console.log('runtime-lib.test.mjs ok');
