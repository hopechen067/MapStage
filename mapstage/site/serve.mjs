// MapStage 官网本地预览：node site/serve.mjs（PORT=8770 默认）
// 与 GitHub Pages 布局一致：/ → site/，/studio/ → tuner/，/references/ → references/
import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const pkg = join(here, '..');
const MOUNTS = [
  ['/studio/', join(pkg, 'tuner')],
  ['/references/', join(pkg, 'references')],
  ['/', here],
];
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.geojson': 'application/geo+json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.bin': 'application/octet-stream',
};

export function resolvePath(urlPath, mounts = MOUNTS) {
  let clean;
  try {
    clean = decodeURIComponent(String(urlPath || '/').split('?')[0].split('#')[0]);
  } catch {
    return null;
  }
  if (!clean.startsWith('/') || clean.startsWith('//') || clean.includes('\0')) return null;
  for (const [prefix, rawDir] of mounts) {
    const dir = resolve(rawDir);
    if (prefix !== '/' && clean === prefix.slice(0, -1)) return { redirect: prefix };
    if (!clean.startsWith(prefix)) continue;
    const rel = normalize(clean.slice(prefix.length));
    if (rel === '..' || rel.startsWith('..' + sep) || rel.startsWith('../') || rel.startsWith('..\\')) return null;
    let file = resolve(dir, rel.replace(/^[/\\]+/, ''));
    if (file !== dir && !file.startsWith(dir + sep)) return null;
    if (existsSync(file) && statSync(file).isDirectory()) {
      if (!clean.endsWith('/')) return { redirect: clean + '/' };
      file = join(file, 'index.html');
    }
    return { file };
  }
  return null;
}

export function parseRange(header, size) {
  if (typeof header !== 'string' || !Number.isInteger(size) || size <= 0) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === '' && m[2] === '')) return null;
  let start;
  let end;
  if (m[1] === '') {
    const suffix = Number(m[2]);
    if (!Number.isFinite(suffix) || suffix <= 0) return null;
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= size || start > end) return null;
  return { start, end };
}

export function serve(req, res) {
  const hit = resolvePath(req.url || '/');
  if (hit && hit.redirect) {
    res.writeHead(301, { Location: hit.redirect });
    res.end();
    return;
  }
  if (!hit || !existsSync(hit.file) || hit.file.split(sep).some((p) => p === '.git')) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404 ' + req.url);
    return;
  }
  const st = statSync(hit.file);
  if (!st.isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404 ' + req.url);
    return;
  }
  const size = st.size;
  const baseHeaders = {
    'Content-Type': TYPES[extname(hit.file).toLowerCase()] || 'application/octet-stream',
    'Cache-Control': 'no-cache',
    'Accept-Ranges': 'bytes',
  };
  const rangeHeader = req.headers && req.headers.range;
  if (rangeHeader) {
    const parsed = parseRange(rangeHeader, size);
    if (!parsed) {
      res.writeHead(416, { ...baseHeaders, 'Content-Range': 'bytes */' + size });
      res.end();
      return;
    }
    const { start, end } = parsed;
    res.writeHead(206, {
      ...baseHeaders,
      'Content-Range': 'bytes ' + start + '-' + end + '/' + size,
      'Content-Length': end - start + 1,
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    createReadStream(hit.file, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, { ...baseHeaders, 'Content-Length': size });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  createReadStream(hit.file).pipe(res);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const port = Number(process.env.PORT || 8770);
  createServer(serve).listen(port, '127.0.0.1', () => {
    console.log('MapStage site → http://127.0.0.1:' + port + '/');
  });
}
