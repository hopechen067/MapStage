import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { selectSkillFiles, shouldInstallSkillFile, syncSkillDir } from './install-skill.mjs';

const pkgDir = dirname(fileURLToPath(import.meta.url));

// 1. Unit tests for shouldInstallSkillFile
{
  // Must KEEP
  for (const keep of [
    'SKILL.md',
    'agents/openai.yaml',
    'references/overview.md',
    'references/参数列表说明.md',
    'schemas/story.schema.json',
    'templates/hyperframes/index.html',
    'templates/remotion/MapStageScene.tsx',
    'runtime/render.mjs',
    'runtime/shoot.mjs',
    'runtime/qa.mjs',
    'runtime/lib/pw.mjs',
    'runtime/lib/fingerprint.mjs',
    'site/host.html',
    'site/serve.mjs',
    'site/examples/story-hexi.html',
    'site/examples/story-hexi.json',
    'site/assets/site.js',
    'tuner/index.html',
    'tuner/assets/mapstage-story.js',
    'tuner/assets/mapstage-look.js',
    'tuner/assets/tokens.css',
    'tuner/presets/antique-default.json',
    'tuner/vendor/maplibre-gl.js',
    'tuner/scenes.json',
    'tuner/map-tiles.config.js',
    'tuner/map-tiles.config.example.js',
  ]) {
    assert.equal(shouldInstallSkillFile(keep), true, 'expected KEEP: ' + keep);
  }

  // Must EXCLUDE
  for (const drop of [
    '',
    'out/foo.png',
    'tuner/map-tiles.config.local.js',
    'tuner/assets/water-data.js',
    'tuner/assets/map-fx.test.mjs',
    'tuner/assets/foo.test.js',
    'tuner/assets/foo.test.cjs',
    'runtime/qa.test.mjs',
    'runtime/lib/runtime-lib.test.mjs',
    'runtime/verify-qa.mjs',
    'runtime/verify-tuner-chrome.mjs',
    'runtime/site-thumbs.mjs',
    'install-skill.mjs',
    'install-skill.test.mjs',
    'site/build.mjs',
    'site/build.test.mjs',
    'site/serve.test.mjs',
    'site/examples/thumbs/story-hexi.jpg',
    'site/media/long-march-ep14-demo.mp4',
    'tuner/scripts/patch-maplibre-terrain-clip.mjs',
    'tuner/scripts/lib/geo.mjs',
    'tuner/verify.mjs',
    'tuner/README.md',
    'tuner/.nojekyll',
  ]) {
    assert.equal(shouldInstallSkillFile(drop), false, 'expected EXCLUDE: ' + drop);
  }
}

// 2. selectSkillFiles against the real repo
{
  const files = selectSkillFiles(pkgDir);
  const set = new Set(files);
  assert.ok(files.length > 50, 'expected >50 skill files, got ' + files.length);

  for (const req of [
    'SKILL.md',
    'agents/openai.yaml',
    'references/story-spec.md',
    'references/参数列表说明.md',
    'schemas/story.schema.json',
    'templates/hyperframes/index.html',
    'templates/remotion/MapStageScene.tsx',
    'runtime/render.mjs',
    'runtime/shoot.mjs',
    'runtime/qa.mjs',
    'runtime/lib/pw.mjs',
    'site/host.html',
    'site/serve.mjs',
    'site/examples/story-hexi.html',
    'site/examples/story-hexi.json',
    'tuner/index.html',
    'tuner/assets/mapstage-story.js',
    'tuner/assets/mapstage-look.js',
    'tuner/assets/tokens.css',
    'tuner/presets/antique-default.json',
    'tuner/vendor/maplibre-gl.js',
    'tuner/scenes.json',
    'tuner/map-tiles.config.js',
  ]) {
    assert.ok(set.has(req), 'missing required skill file: ' + req);
  }

  for (const f of files) {
    assert.ok(!/\.test\.(m?js|cjs)$/.test(f), 'test file selected: ' + f);
    assert.ok(!/^site\/media\//.test(f), 'site/media selected: ' + f);
    assert.ok(!/^site\/examples\/thumbs\//.test(f), 'site/examples/thumbs selected: ' + f);
    assert.ok(!/^tuner\/scripts\//.test(f), 'tuner/scripts selected: ' + f);
    assert.ok(!/^runtime\/verify-/.test(f), 'runtime/verify-* selected: ' + f);
    assert.notEqual(f, 'runtime/site-thumbs.mjs');
    assert.notEqual(f, 'install-skill.mjs');
    assert.notEqual(f, 'site/build.mjs');
    assert.notEqual(f, 'tuner/verify.mjs');
    assert.notEqual(f, 'tuner/README.md');
    assert.notEqual(f, 'tuner/.nojekyll');
  }
}

// 3. syncSkillDir against a temp target dir: dry-run, copy, stale deletion, and empty dir pruning
{
  const work = mkdtempSync(join(tmpdir(), 'mapstage-install-skill-test-'));
  try {
    const dest = join(work, 'target-skill');
    // Seed pre-existing stale files (including nested dirs that should become empty & pruned)
    mkdirSync(join(dest, 'site', 'media'), { recursive: true });
    mkdirSync(join(dest, 'old', 'nested'), { recursive: true });
    writeFileSync(join(dest, 'site', 'media', 'old.mp4'), 'stale', 'utf8');
    writeFileSync(join(dest, 'old', 'nested', 'junk.txt'), 'junk', 'utf8');

    const sample = ['SKILL.md', 'references/overview.md', 'references/参数列表说明.md'];

    // Dry-run: reports counts & stale list without mutating filesystem
    const dry = syncSkillDir(pkgDir, dest, sample, { dryRun: true });
    assert.equal(dry.dryRun, true);
    assert.equal(dry.copied, 3);
    assert.deepEqual([...dry.stale].sort(), ['old/nested/junk.txt', 'site/media/old.mp4']);
    assert.ok(!existsSync(join(dest, 'SKILL.md')), 'dry-run must not copy files');
    assert.ok(existsSync(join(dest, 'site', 'media', 'old.mp4')), 'dry-run must not delete stale files');

    // Real sync: copies selected files, deletes stale files, prunes empty dirs
    const real = syncSkillDir(pkgDir, dest, sample, { dryRun: false });
    assert.equal(real.dryRun, false);
    assert.equal(real.copied, 3);
    assert.deepEqual([...real.stale].sort(), ['old/nested/junk.txt', 'site/media/old.mp4']);

    for (const rel of sample) {
      assert.ok(existsSync(join(dest, rel)), 'synced file missing: ' + rel);
      assert.equal(readFileSync(join(dest, rel), 'utf8'), readFileSync(join(pkgDir, rel), 'utf8'));
    }
    assert.ok(!existsSync(join(dest, 'site', 'media', 'old.mp4')), 'stale media file not removed');
    assert.ok(!existsSync(join(dest, 'site')), 'empty site/ dir not pruned');
    assert.ok(!existsSync(join(dest, 'old')), 'nested empty old/ dir not pruned');

    // Second sync is idempotent with 0 stale files
    const again = syncSkillDir(pkgDir, dest, sample, { dryRun: false });
    assert.equal(again.copied, 3);
    assert.deepEqual(again.stale, []);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

console.log('install-skill.test ok');
