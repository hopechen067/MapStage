import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSite, checkLicenseGate, MOUNTS, shouldIncludeFile } from './build.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const buildScript = join(here, 'build.mjs');

function walkFiles(dir, root = dir, acc = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walkFiles(p, root, acc);
    else acc.push(relative(root, p).split(sep).join('/'));
  }
  return acc;
}

const work = mkdtempSync(join(tmpdir(), 'mapstage-build-test-'));
try {
  // 1. Standard public CLI build
  const outDir = join(work, 'site');
  const res = spawnSync(process.execPath, [buildScript, outDir], { encoding: 'utf8' });
  assert.equal(res.status, 0, 'build.mjs failed:\n' + res.stderr + res.stdout);
  assert.match(res.stdout, /^site built: \d+ files → /);

  // Expected files present
  for (const rel of [
    'index.html',
    'host.html',
    'docs/index.html',
    'examples/index.html',
    'examples/examples.js',
    'assets/site.js',
    'assets/site.css',
    'assets/md.js',
    'studio/index.html',
    'studio/assets/tokens.css',
    'studio/assets/mapstage-look.js',
    'studio/assets/mapstage-story.js',
    'studio/assets/vector-paint.js',
    'studio/presets/antique-default.json',
    'studio/vendor/maplibre-gl.js',
    'studio/scenes.json',
    'studio/map-tiles.config.js',
    'references/overview.md',
    'references/roadmap.md',
    'references/参数列表说明.md',
    '.nojekyll',
    'DEPLOYED_AT.txt',
  ]) {
    assert.ok(existsSync(join(outDir, rel)), 'missing expected output: ' + rel);
  }

  assert.equal(readFileSync(join(outDir, '.nojekyll'), 'utf8'), '');
  const deployed = readFileSync(join(outDir, 'DEPLOYED_AT.txt'), 'utf8');
  assert.match(deployed, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z [0-9a-f]+\n$/);
  assert.ok(!deployed.includes('PRIVATE-PREVIEW'));

  // Exclusions enforced across entire output tree
  const all = walkFiles(outDir);
  assert.ok(all.length > 30, 'expected substantial built file count, got ' + all.length);
  for (const f of all) {
    assert.ok(!/\.test\.(mjs|cjs)$/.test(f), 'test file leaked into build: ' + f);
    assert.ok(!/\.local\.js$/.test(f), 'local config leaked into build: ' + f);
    assert.ok(!/(^|\/)water-data\.js$/.test(f), 'water-data.js leaked into build: ' + f);
    assert.ok(!/(^|\/)_serve\./.test(f), '_serve file leaked into build: ' + f);
    assert.ok(!/(^|\/)_preview/.test(f), '_preview file leaked into build: ' + f);
    assert.ok(!/^studio\/scripts\//.test(f), 'studio/scripts/ leaked into build: ' + f);
    if (f.startsWith('references/')) {
      assert.ok(f.endsWith('.md'), 'non-markdown file in references/: ' + f);
    }
  }
  for (const excluded of [
    'serve.mjs',
    'build.mjs',
    'studio/verify.mjs',
    'studio/README.md',
    'studio/.nojekyll',
    'studio/scripts',
  ]) {
    assert.ok(!existsSync(join(outDir, excluded)), 'excluded path present in build: ' + excluded);
  }
  assert.doesNotMatch(readFileSync(buildScript, 'utf8'), /showcases.*hexi-ep07/);

  // Direct filter checks on synthetic studio paths
  const studioMount = MOUNTS.find((m) => m.dest === 'studio');
  assert.equal(shouldIncludeFile('scripts/patch-maplibre-terrain-clip.mjs', studioMount), false);
  assert.equal(shouldIncludeFile('README.md', studioMount), false);
  assert.equal(shouldIncludeFile('.nojekyll', studioMount), false);
  assert.equal(shouldIncludeFile('assets/foo.test.cjs', studioMount), false);
  assert.equal(shouldIncludeFile('assets/foo.test.mjs', studioMount), false);
  assert.equal(shouldIncludeFile('assets/water-data.js', studioMount), false);
  assert.equal(shouldIncludeFile('map-tiles.config.local.js', studioMount), false);
  assert.equal(shouldIncludeFile('assets/tokens.css', studioMount), true);
  assert.equal(shouldIncludeFile('vendor/maplibre-gl.js', studioMount), true);

  // 2. --private preview build marker
  const privDir = join(work, 'private-site');
  const priv = spawnSync(process.execPath, [buildScript, privDir, '--private'], { encoding: 'utf8' });
  assert.equal(priv.status, 0, 'build.mjs --private failed:\n' + priv.stderr + priv.stdout);
  assert.match(priv.stdout, /^private preview site built: \d+ files → /);
  const privDeployed = readFileSync(join(privDir, 'DEPLOYED_AT.txt'), 'utf8');
  assert.match(privDeployed, / PRIVATE-PREVIEW\n$/);

  // 3. License gate: geojson.cn refuses public build while --private allows preview (using temp fixture)
  const realIsolate = join(here, '..', 'tuner', 'assets', 'region-isolate-data.js');
  assert.deepEqual(checkLicenseGate(realIsolate, { privateBuild: false }), { ok: true });

  const tainted = join(work, 'tainted-isolate-data.js');
  writeFileSync(tainted, '// source: geojson.cn 100000.json\nwindow.REGION_ISOLATE_DATA = {};\n', 'utf8');
  const blocked = checkLicenseGate(tainted, { privateBuild: false });
  assert.equal(blocked.ok, false);
  assert.match(blocked.reason, /geojson\.cn/);
  assert.deepEqual(checkLicenseGate(tainted, { privateBuild: true }), { ok: true });

  const blockedOut = join(work, 'blocked-out');
  assert.throws(
    () => buildSite({ outDir: blockedOut, privateBuild: false, isolateDataPath: tainted }),
    /geojson\.cn/
  );
  assert.ok(!existsSync(join(blockedOut, 'index.html')), 'blocked build must not write site files');

  const allowedOut = join(work, 'allowed-private-out');
  const built = buildSite({ outDir: allowedOut, privateBuild: true, isolateDataPath: tainted });
  assert.ok(built.count > 30);
  assert.ok(existsSync(join(allowedOut, 'index.html')));
  assert.match(readFileSync(join(allowedOut, 'DEPLOYED_AT.txt'), 'utf8'), / PRIVATE-PREVIEW\n$/);
} finally {
  rmSync(work, { recursive: true, force: true });
}

console.log('build.test ok');
