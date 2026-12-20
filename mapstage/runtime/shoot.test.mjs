import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { frameFile, parseCli, parseLayers, resolveOptions } from './shoot.mjs';

// ── parseLayers ──
{
  assert.deepEqual(parseLayers(), ['full']);
  assert.deepEqual(parseLayers(''), ['full']);
  assert.deepEqual(parseLayers('full'), ['full']);
  assert.deepEqual(parseLayers('map,hud'), ['map', 'hud']);
  assert.deepEqual(parseLayers(' map , hud , map '), ['map', 'hud']);
  assert.deepEqual(parseLayers('hud'), ['hud']);

  assert.throws(() => parseLayers('full,map'), /不能和 map \/ hud 混用/);
  assert.throws(() => parseLayers('bogus'), /只能是 full \/ map \/ hud/);
  assert.throws(() => parseLayers(' , '), /不能为空/);
}

// ── frameFile ──
{
  assert.equal(frameFile('full', 0, 'jpg'), 'f00000.jpg');
  assert.equal(frameFile('full', 42, 'png'), 'f00042.png');
  assert.equal(frameFile('map', 7, 'jpg'), 'm00007.jpg');
  assert.equal(frameFile('hud', 7, 'jpg'), 'h00007.png'); // hud is always transparent png
  assert.equal(frameFile('hud', 123456, 'png'), 'h123456.png');
  assert.throws(() => frameFile('unknown', 0, 'jpg'), /未知图层/);
}

// ── resolveOptions ──
{
  const preview = resolveOptions({ out: 'out/hexi' });
  assert.equal(preview.mode, 'preview');
  assert.equal(preview.width, 960);
  assert.equal(preview.height, 540);
  assert.equal(preview.fps, 10);
  assert.equal(preview.quality, 80);
  assert.equal(preview.ext, 'jpg');
  assert.deepEqual(preview.layers, ['full']);
  assert.equal(preview.out, resolve('out/hexi'));
  assert.equal(preview.base, 'http://127.0.0.1:8770');
  assert.equal(preview.story, 'examples/story-hexi.json');
  assert.equal(preview.precache, true);
  assert.equal(preview.force, false);
  assert.equal(preview.swiftshader, false);

  const fin = resolveOptions({
    out: '/tmp/ms-final',
    mode: 'final',
    base: 'http://127.0.0.1:9000/',
    story: 'examples/play-sanguo.json',
    layers: 'map,hud',
    png: true,
    force: true,
    precache: false,
    swiftshader: true,
    i0: '10',
    i1: '20',
  });
  assert.equal(fin.mode, 'final');
  assert.equal(fin.width, 1920);
  assert.equal(fin.height, 1080);
  assert.equal(fin.fps, 30);
  assert.equal(fin.quality, 92);
  assert.equal(fin.ext, 'png');
  assert.equal(fin.base, 'http://127.0.0.1:9000');
  assert.deepEqual(fin.layers, ['map', 'hud']);
  assert.equal(fin.i0, 10);
  assert.equal(fin.i1, 20);
  assert.equal(fin.force, true);
  assert.equal(fin.precache, false);
  assert.equal(fin.swiftshader, true);

  assert.throws(() => resolveOptions({}), /缺少 --out/);
  assert.throws(() => resolveOptions({ out: 'x', mode: 'draft' }), /--mode/);
  assert.throws(() => resolveOptions({ out: 'x', width: 0 }), /--width/);
  assert.throws(() => resolveOptions({ out: 'x', height: -10 }), /--height/);
  assert.throws(() => resolveOptions({ out: 'x', fps: 'abc' }), /--fps/);
  assert.throws(() => resolveOptions({ out: 'x', quality: 0 }), /--quality/);
  assert.throws(() => resolveOptions({ out: 'x', i0: -1 }), /帧区间不合法/);
  assert.throws(() => resolveOptions({ out: 'x', i1: 0 }), /帧区间不合法/);
  assert.throws(() => resolveOptions({ out: 'x', i0: 5, i1: 5 }), /帧区间不合法/);
  assert.throws(() => resolveOptions({ out: 'x', i0: 1.5 }), /帧区间不合法/);
}

// ── parseCli ──
{
  const raw = parseCli([
    '--story', 'examples/story-hexi.json',
    '--out', '../out/hexi',
    '--mode=final',
    '--fps=24',
    '--layers', 'map,hud',
    '--force',
    '--png',
    '--swiftshader',
    '--no-precache',
  ]);
  assert.equal(raw.story, 'examples/story-hexi.json');
  assert.equal(raw.out, '../out/hexi');
  assert.equal(raw.mode, 'final');
  assert.equal(raw.fps, '24');
  assert.equal(raw.layers, 'map,hud');
  assert.equal(raw.force, true);
  assert.equal(raw.png, true);
  assert.equal(raw.swiftshader, true);
  assert.equal(raw.precache, false);

  const opts = resolveOptions(raw);
  assert.equal(opts.fps, 24);
  assert.equal(opts.ext, 'png');
  assert.equal(opts.precache, false);

  // Reject missing flag values, unknown flags, bare positionals
  assert.throws(() => parseCli(['--out']), /缺少值/);
  assert.throws(() => parseCli(['--out', '--force']), /缺少值/);
  assert.throws(() => parseCli(['--out=']), /缺少值/);
  assert.throws(() => parseCli(['--fps', '--png']), /缺少值/);
  assert.throws(() => parseCli(['--unknown', '1']), /不认识的参数/);
  assert.throws(() => parseCli(['positional']), /不认识的参数/);
}

console.log('shoot.test.mjs ok');
