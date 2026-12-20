import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseRange, resolvePath, serve } from './serve.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const pkg = join(here, '..');

// 1. Mounts & index resolution
{
  assert.deepEqual(resolvePath('/'), { file: join(here, 'index.html') });
  assert.deepEqual(resolvePath('/docs/'), { file: join(here, 'docs', 'index.html') });
  assert.deepEqual(resolvePath('/docs/?p=look#camera'), { file: join(here, 'docs', 'index.html') });
  assert.deepEqual(resolvePath('/studio/'), { file: join(pkg, 'tuner', 'index.html') });
  assert.deepEqual(resolvePath('/studio/assets/map-fx.js'), { file: join(pkg, 'tuner', 'assets', 'map-fx.js') });
  assert.deepEqual(resolvePath('/references/overview.md'), { file: join(pkg, 'references', 'overview.md') });
  assert.deepEqual(
    resolvePath('/references/%E5%8F%82%E6%95%B0%E5%88%97%E8%A1%A8%E8%AF%B4%E6%98%8E.md'),
    { file: join(pkg, 'references', '参数列表说明.md') }
  );
}

// 2. Trailing-slash redirects for mounts and directories
{
  assert.deepEqual(resolvePath('/studio'), { redirect: '/studio/' });
  assert.deepEqual(resolvePath('/references'), { redirect: '/references/' });
  assert.deepEqual(resolvePath('/docs'), { redirect: '/docs/' });
  assert.deepEqual(resolvePath('/examples'), { redirect: '/examples/' });
}

// 3. Path traversal & sibling prefix escape & malformed URI
{
  assert.equal(resolvePath('/../package.json'), null);
  assert.equal(resolvePath('/%2e%2e/tuner/index.html'), null);
  assert.equal(resolvePath('/studio/../site/index.html'), null);
  assert.equal(resolvePath('/studio/a/../../secret.txt'), null);
  assert.equal(resolvePath('/references/../../AGENTS.md'), null);
  assert.equal(resolvePath('/../site-evil/secret.txt'), null);
  assert.equal(resolvePath('/studio/../tuner-evil/secret.txt'), null);
  assert.equal(resolvePath('//docs'), null);
  assert.equal(resolvePath('//evil.example/'), null);
  assert.equal(resolvePath('/%ZZ'), null);
  assert.equal(resolvePath('/docs/%E0%A4%A'), null);
  assert.equal(resolvePath('/assets/md.js%00.png'), null);
}

// 4. Explicit sibling-prefix directory test using real temp dirs
{
  const base = mkdtempSync(join(tmpdir(), 'mapstage-serve-test-'));
  try {
    const rootDir = join(base, 'app');
    const siblingDir = join(base, 'app-secret');
    mkdirSync(rootDir);
    mkdirSync(siblingDir);
    writeFileSync(join(rootDir, 'index.html'), 'ok');
    writeFileSync(join(siblingDir, 'leak.txt'), 'secret');

    const mounts = [['/', rootDir]];
    assert.deepEqual(resolvePath('/', mounts), { file: join(rootDir, 'index.html') });
    assert.equal(resolvePath('/../app-secret/leak.txt', mounts), null);
    assert.equal(resolvePath('/%2e%2e/app-secret/leak.txt', mounts), null);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}

// 5. parseRange unit tests
{
  assert.deepEqual(parseRange('bytes=0-99', 1000), { start: 0, end: 99 });
  assert.deepEqual(parseRange('bytes=0-0', 1000), { start: 0, end: 0 });
  assert.deepEqual(parseRange('bytes=0-9999', 1000), { start: 0, end: 999 });
  assert.deepEqual(parseRange('bytes=500-', 1000), { start: 500, end: 999 });
  assert.deepEqual(parseRange('bytes=-200', 1000), { start: 800, end: 999 });
  assert.deepEqual(parseRange('bytes=-5000', 1000), { start: 0, end: 999 });
  assert.equal(parseRange('bytes=-0', 1000), null);
  assert.equal(parseRange('bytes=1000-', 1000), null);
  assert.equal(parseRange('bytes=500-400', 1000), null);
  assert.equal(parseRange('bytes=-', 1000), null);
  assert.equal(parseRange('bytes=0-1', 0), null);
  assert.equal(parseRange('items=0-5', 1000), null);
}

// 6. Live HTTP test (200, 301, 404 on malformed URI, 206 Partial Content, 416 Range Not Satisfiable)
{
  const server = createServer(serve);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;
    const mdBytes = readFileSync(join(here, 'assets', 'md.js'));

    // Normal 200 with Accept-Ranges
    const full = await fetch(`${base}/assets/md.js`);
    assert.equal(full.status, 200);
    assert.equal(full.headers.get('accept-ranges'), 'bytes');
    assert.equal(Number(full.headers.get('content-length')), mdBytes.length);

    // 206 closed range
    const r1 = await fetch(`${base}/assets/md.js`, { headers: { Range: 'bytes=0-31' } });
    assert.equal(r1.status, 206);
    assert.equal(r1.headers.get('content-range'), `bytes 0-31/${mdBytes.length}`);
    assert.equal(Number(r1.headers.get('content-length')), 32);
    const b1 = Buffer.from(await r1.arrayBuffer());
    assert.deepEqual(b1, mdBytes.subarray(0, 32));

    // 206 suffix range
    const r2 = await fetch(`${base}/assets/md.js`, { headers: { Range: 'bytes=-16' } });
    assert.equal(r2.status, 206);
    assert.equal(r2.headers.get('content-range'), `bytes ${mdBytes.length - 16}-${mdBytes.length - 1}/${mdBytes.length}`);
    const b2 = Buffer.from(await r2.arrayBuffer());
    assert.deepEqual(b2, mdBytes.subarray(mdBytes.length - 16));

    // 416 unsatisfiable range
    const r3 = await fetch(`${base}/assets/md.js`, { headers: { Range: `bytes=${mdBytes.length + 10}-` } });
    assert.equal(r3.status, 416);
    assert.equal(r3.headers.get('content-range'), `bytes */${mdBytes.length}`);

    // 301 redirect
    const redir = await fetch(`${base}/studio`, { redirect: 'manual' });
    assert.equal(redir.status, 301);
    assert.equal(redir.headers.get('location'), '/studio/');

    // 404 on malformed % URI (must not crash server)
    const bad = await fetch(`${base}/%ZZ`);
    assert.equal(bad.status, 404);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

console.log('serve.test ok');
