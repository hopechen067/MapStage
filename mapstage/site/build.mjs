// MapStage 官网本地构建：node mapstage/site/build.mjs [outDir] [--private]
// 产物布局与 site/serve.mjs 一致：/ → site/，/studio/ → tuner/，/references/ → references/*.md。
// 默认输出到仓库根 out/_site（已 gitignore）。CI 不在 GitHub 上跑，发布用这份产物（见 AGENTS.md）。
//
// 只拷 git 跟踪的文件：本地瓦片配置、未提交脚本、缓存不会混进去。
// 许可闸门：许可未确认的数据不进公开产物（DATA-PROVENANCE.md）。
//   - water-data.js、*.local.js：任何情况下都不发布
//   - region-isolate-data.js 若含 geojson.cn 图集数据（现已换成 Natural Earth，闸门作防回退）：默认拒绝构建；--private 只用于本地预览
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const pkg = join(here, '..');
const repo = execFileSync('git', ['-C', here, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();

export const SKIP = [
  /(^|\/)\.DS_Store$/,
  /(^|\/)\.nojekyll$/,
  /\.test\.mjs$/,
  /\.test\.cjs$/,
  /(^|\/)_serve\./,
  /(^|\/)_preview/,
  /\.local\.js$/,
  /(^|\/)water-data\.js$/,
];
export const MOUNTS = [
  { src: here, dest: '', skip: [/^serve\.mjs$/, /^build\.mjs$/] },
  { src: join(pkg, 'references'), dest: 'references', only: /\.md$/ },
  { src: join(pkg, 'tuner'), dest: 'studio', skip: [/^verify\.mjs$/, /^scripts\//, /^README\.md$/] },
];

export function shouldIncludeFile(rel, mount = {}) {
  if (SKIP.some((re) => re.test(rel))) return false;
  if (mount.skip && mount.skip.some((re) => re.test(rel))) return false;
  if (mount.only && !mount.only.test(rel)) return false;
  return true;
}

export function checkLicenseGate(isolateDataPath, { privateBuild = false } = {}) {
  if (existsSync(isolateDataPath) && /geojson\.cn/.test(readFileSync(isolateDataPath, 'utf8')) && !privateBuild) {
    return {
      ok: false,
      reason:
        'tuner/assets/region-isolate-data.js 含 geojson.cn 图集数据，再分发许可未确认，不能进公开产物。\n' +
        '     先换成许可明确的数据（见 references/compliance.md「边界数据复核」），或用 --private 只做本地预览。',
    };
  }
  return { ok: true };
}

function tracked(dir) {
  const out = execFileSync('git', ['-C', repo, 'ls-files', '-z', '--', relative(repo, dir).split(sep).join('/')], { encoding: 'utf8' });
  return out.split('\0').filter(Boolean).map((p) => relative(dir, join(repo, p)).split(sep).join('/'));
}

export function buildSite({
  outDir = join(repo, 'out', '_site'),
  privateBuild = false,
  isolateDataPath = join(pkg, 'tuner', 'assets', 'region-isolate-data.js'),
} = {}) {
  const gate = checkLicenseGate(isolateDataPath, { privateBuild });
  if (!gate.ok) throw new Error(gate.reason);

  rmSync(outDir, { recursive: true, force: true });
  let count = 0;
  for (const m of MOUNTS) {
    for (const rel of tracked(m.src)) {
      if (!shouldIncludeFile(rel, m)) continue;
      const to = join(outDir, m.dest, rel);
      mkdirSync(dirname(to), { recursive: true });
      copyFileSync(join(m.src, rel), to);
      count++;
    }
  }

  writeFileSync(join(outDir, '.nojekyll'), '');
  const commit = execFileSync('git', ['-C', repo, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
  writeFileSync(join(outDir, 'DEPLOYED_AT.txt'), new Date().toISOString() + ' ' + commit + (privateBuild ? ' PRIVATE-PREVIEW' : '') + '\n');

  for (const bad of ['studio/assets/water-data.js', 'studio/map-tiles.config.local.js']) {
    if (existsSync(join(outDir, bad))) throw new Error(bad + ' 不能进产物');
  }
  return { count, outDir, privateBuild };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isMain) {
  const args = process.argv.slice(2);
  const privateBuild = args.includes('--private');
  const outDir = args.find((a) => !a.startsWith('--')) || join(repo, 'out', '_site');
  try {
    const { count } = buildSite({ outDir, privateBuild });
    console.log((privateBuild ? 'private preview ' : '') + 'site built: ' + count + ' files → ' + outDir);
  } catch (e) {
    console.error('FAIL ' + (e && e.message ? e.message : String(e)));
    process.exit(1);
  }
}
