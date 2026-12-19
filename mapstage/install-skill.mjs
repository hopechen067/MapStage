// 把 mapstage skill 同步装到本机三个 agent 的 skills 目录：node mapstage/install-skill.mjs [--dry-run]
//   ~/.claude/skills/mapstage、~/.grok/skills/mapstage、~/.codex/skills/mapstage
// 只装 git 跟踪且 agent 运行所需的 skill / 运行时 / 规范 / 模板 / 示例文件（不带 out/、*.local.js、测试、
// 站点媒体与缩略图、构建与校验脚本）。目标目录是镜像：仓库里已删除或不再需要的文件会从目标删掉。
// 目标里只是安装副本，不要在那边改东西；改仓库，再跑一遍本脚本。
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const src = dirname(fileURLToPath(import.meta.url));
const TARGETS = ['.claude', '.grok', '.codex'].map((d) => join(homedir(), d, 'skills', 'mapstage'));

export const SKIP = [
  /^out\//,
  /(^|\/)\.DS_Store$/,
  /\.local\.js$/,
  /\.test\.(m?js|cjs)$/,
  /(^|\/)water-data\.js$/,
  /(^|\/)_serve\./,
  /(^|\/)_preview/,
  /^install-skill\.mjs$/,
  /^site\/build\.mjs$/,
  /^site\/examples\/thumbs\//,
  /^site\/media\//,
  /^tuner\/scripts\//,
  /^tuner\/verify\.mjs$/,
  /^tuner\/README\.md$/,
  /^tuner\/\.nojekyll$/,
  /^runtime\/verify-/,
  /^runtime\/site-thumbs\.mjs$/,
];

export function shouldInstallSkillFile(rel) {
  const norm = String(rel || '').replace(/\\/g, '/').replace(/^\.\//, '');
  if (!norm) return false;
  return !SKIP.some((re) => re.test(norm));
}

export function selectSkillFiles(srcDir = src) {
  return execFileSync('git', ['-c', 'core.quotepath=off', '-C', srcDir, 'ls-files', '-z', '.'], { encoding: 'utf8' })
    .split('\0')
    .filter(Boolean)
    .filter(shouldInstallSkillFile);
}

function walk(dir, base, out) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, base, out);
    else out.push(relative(base, p).split(sep).join('/'));
  }
  return out;
}

function pruneEmpty(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      pruneEmpty(p);
      if (!readdirSync(p).length) rmSync(p, { recursive: true });
    }
  }
}

export function syncSkillDir(srcDir, destDir, files, { dryRun = false } = {}) {
  const want = new Set(files);
  const stale = existsSync(destDir) ? walk(destDir, destDir, []).filter((p) => !want.has(p)) : [];
  if (!dryRun) {
    stale.forEach((p) => rmSync(join(destDir, p)));
    files.forEach((p) => {
      mkdirSync(dirname(join(destDir, p)), { recursive: true });
      copyFileSync(join(srcDir, p), join(destDir, p));
    });
    if (existsSync(destDir)) pruneEmpty(destDir);
  }
  return { copied: files.length, stale, files, dryRun };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isMain) {
  const dryRun = process.argv.includes('--dry-run');
  const list = selectSkillFiles(src);
  for (const dest of TARGETS) {
    if (!existsSync(dirname(dirname(dest)))) {
      console.log('skip ' + dest + '（' + dirname(dirname(dest)) + ' 不存在）');
      continue;
    }
    const { copied, stale } = syncSkillDir(src, dest, list, { dryRun });
    console.log(
      (dryRun ? '[dry-run] ' : '') + dest + '：装 ' + copied + ' 个文件，删旧文件 ' + stale.length + ' 个' +
        (stale.length ? '（' + stale.slice(0, 6).join(', ') + (stale.length > 6 ? ' …' : '') + '）' : '')
    );
  }
}
