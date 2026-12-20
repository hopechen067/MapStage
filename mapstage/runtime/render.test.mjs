import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { approve, final, parseCli, preview, readState, status } from './render.mjs';

// ── parseCli ──
{
  const p = parseCli([
    'preview',
    '--story', 'examples/story-hexi.json',
    '--out', '../out/hexi',
    '--base=http://127.0.0.1:8771',
    '--layers', 'map,hud',
    '--audio', 'voice.mp3',
  ]);
  assert.equal(p.cmd, 'preview');
  assert.equal(p.story, 'examples/story-hexi.json');
  assert.equal(p.out, '../out/hexi');
  assert.equal(p.base, 'http://127.0.0.1:8771');
  assert.equal(p.layers, 'map,hud');
  assert.equal(p.audio, 'voice.mp3');

  const a = parseCli(['approve', '--out', '../out/hexi', '--allow-qa-fail']);
  assert.equal(a.cmd, 'approve');
  assert.equal(a.out, '../out/hexi');
  assert.equal(a.allowQaFail, true);
  assert.equal(a.base, 'http://127.0.0.1:8770');

  const f = parseCli(['final', '--out=../out/hexi']);
  assert.equal(f.cmd, 'final');
  assert.equal(f.out, '../out/hexi');

  const s = parseCli(['status', '--out', '../out/hexi']);
  assert.equal(s.cmd, 'status');
  assert.equal(s.out, '../out/hexi');

  // Invalid subcommand / missing required flags / missing values / unknown flags
  assert.throws(() => parseCli([]), /用法/);
  assert.throws(() => parseCli(['unknown', '--out', 'x']), /用法/);
  assert.throws(() => parseCli(['--out', 'x']), /用法/);
  assert.throws(() => parseCli(['status']), /缺少 --out/);
  assert.throws(() => parseCli(['preview', '--out', 'x']), /preview 需要 --story/);
  assert.throws(() => parseCli(['status', '--out']), /缺少值/);
  assert.throws(() => parseCli(['status', '--out', '--base', 'http://x']), /缺少值/);
  assert.throws(() => parseCli(['status', '--out=']), /缺少值/);
  assert.throws(() => parseCli(['approve', '--out', 'x', '--base']), /缺少值/);
  assert.throws(() => parseCli(['approve', '--out', 'x', '--base', '--allow-qa-fail']), /缺少值/);
  assert.throws(() => parseCli(['status', '--out', 'x', '--bogus', '1']), /不认识的参数/);
  assert.throws(() => parseCli(['status', '--out', 'x', 'extra']), /不认识的参数/);
}

// ── status / readState / approve / pre-render gates (pure fs, no Chromium/ffmpeg) ──
const dir = mkdtempSync(join(tmpdir(), 'ms-render-unit-'));
try {
  // Missing state
  assert.equal(readState(dir), null);
  assert.equal(status({ out: dir }), null);
  assert.throws(() => status({}), /缺少 --out/);
  assert.throws(() => approve({ out: dir }), /还没有预览/);
  await assert.rejects(final({ out: dir }), /还没有预览/);
  await assert.rejects(preview({ out: dir }), /preview 需要 --story/);

  // Preview completed with QA fail: approve rejected unless allowQaFail
  const failState = {
    story: 'examples/story-hexi.json',
    base: 'http://127.0.0.1:8770',
    hash: 'abc123',
    layers: ['full'],
    preview: { mp4: join(dir, 'preview.mp4'), qaOk: false, frames: 10, at: '2026-10-20T00:00:00.000Z' },
    approved: false,
    final: null,
    audio: null,
  };
  writeFileSync(join(dir, 'state.json'), JSON.stringify(failState, null, 2) + '\n', 'utf8');
  assert.deepEqual(status({ out: dir }), failState);
  assert.throws(() => approve({ out: dir }), /预览 QA 没过/);
  await assert.rejects(final({ out: dir }), /预览还没被确认/);

  // Approve with --allow-qa-fail succeeds and persists approvedHash + timestamp
  const approvedFail = approve({ out: dir, allowQaFail: true });
  assert.equal(approvedFail.approved, true);
  assert.equal(approvedFail.approvedHash, 'abc123');
  assert.ok(typeof approvedFail.approvedAt === 'string' && approvedFail.approvedAt.length > 0);
  assert.equal(status({ out: dir }).approved, true);

  // Preview with QA pass: approve succeeds without allowQaFail
  const okState = { ...failState, hash: 'def456', preview: { ...failState.preview, qaOk: true }, approved: false };
  writeFileSync(join(dir, 'state.json'), JSON.stringify(okState, null, 2) + '\n', 'utf8');
  const approvedOk = approve({ out: dir });
  assert.equal(approvedOk.approved, true);
  assert.equal(approvedOk.approvedHash, 'def456');
  assert.equal(readState(dir).approvedHash, 'def456');
} finally {
  rmSync(dir, { recursive: true, force: true });
}

console.log('render.test.mjs ok');
