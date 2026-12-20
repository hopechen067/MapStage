import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const root = dirname(fileURLToPath(import.meta.url));

const required = [
  'index.html',
  'map-tiles.config.js',
  'map-tiles.config.example.js',
  'assets/map-fx.js',
  'assets/region-isolate.js',
  'assets/region-isolate-data.js',
  'assets/terrain-island.js',
  'vendor/maplibre-gl.js',
  'vendor/maplibre-contour.min.js',
  'scripts/patch-maplibre-terrain-clip.mjs',
  'assets/han-city-3d.js',
  'assets/sample-sites.json',
  'presets/antique-default.json',
  'scenes.json',
  'assets/vector-paint.js',
  'assets/polar-ice.geojson',
  'assets/night-lights.png',
  'assets/site-nav.js',
  'assets/tokens.css',
  'assets/tuner.css',
  'assets/tuner-util.js',
  'assets/tuner-params.js',
  'assets/tuner-shell.js',
  'assets/tuner-isolate.js',
  'assets/tuner-map.js',
  'assets/tuner-vector.js',
  'assets/tuner-geology.js',
  'assets/tuner-app.js',
  'assets/mapstage-look.js',
  'assets/mapstage-story.js',
  'assets/mapstage-hosts.js',
  'assets/mapstage-play.js',
  'assets/mapstage-board.js',
  'assets/mapstage-geology.js',
  'assets/mapstage-geology-gl.js',
  '../schemas/story.schema.json',
  '../schemas/geology.schema.json',
  '../site/examples/story-hexi.json',
  '../site/examples/play-sanguo.json',
];

let ok = true;
for (const rel of required) {
  const p = join(root, rel);
  if (existsSync(p)) {
    console.log(`OK  ${rel}`);
  } else {
    console.error(`MISS ${rel}`);
    ok = false;
  }
}

const localCfg = join(root, 'map-tiles.config.local.js');
if (existsSync(localCfg)) {
  console.log('OK  map-tiles.config.local.js (optional local override present)');
} else {
  console.log('—   map-tiles.config.local.js (optional, not present)');
}

// Studio shared nav sanity check
{
  const navPath = join(root, 'assets/site-nav.js');
  try {
    const nav = readFileSync(navPath, 'utf8');
    const navCtx = { window: { location: { search: '' } } };
    vm.runInNewContext(nav, navCtx);
    const SiteNav = navCtx.window.AntiqueSiteNav;
    if (!SiteNav || typeof SiteNav.mount !== 'function') {
      console.error('FAIL site-nav.js missing AntiqueSiteNav.mount');
      ok = false;
    } else if (!Array.isArray(SiteNav.LINKS) || SiteNav.LINKS.length < 4) {
      console.error('FAIL site-nav.js LINKS invalid');
      ok = false;
    } else {
      const hrefs = SiteNav.LINKS.map((row) => row.href);
      const expectCore = ['../', '../docs/', '../examples/', 'index.html'];
      const missingCore = expectCore.filter((h) => !hrefs.includes(h));
      if (missingCore.length) {
        console.error('FAIL site-nav.js LINKS missing ' + JSON.stringify(missingCore) + ' (got ' + JSON.stringify(hrefs) + ')');
        ok = false;
      } else if (SiteNav.LINKS.some((row) => row.page === 'edit')) {
        console.error('FAIL site-nav.js still lists retired edit entry');
        ok = false;
      } else {
        console.log('OK  site-nav.js mount + LINKS (' + SiteNav.LINKS.length + ' entries)');
      }
    }
    const idxHtml = readFileSync(join(root, 'index.html'), 'utf8');
    if (!idxHtml.includes('id="chrome-nav"') || !idxHtml.includes('assets/tuner-shell.js')) {
      console.error('FAIL index.html missing #chrome-nav or tuner-shell.js (shared nav mount)');
      ok = false;
    } else {
      console.log('OK  index.html mounts the shared nav');
    }
  } catch (e) {
    console.error('FAIL site-nav check', e);
    ok = false;
  }
}

// Patched MapLibre terrain-clip contract checks (individually named)
if (existsSync(join(root, 'vendor', 'maplibre-gl.js'))) {
  const vendor = readFileSync(join(root, 'vendor', 'maplibre-gl.js'), 'utf8');
  const bindIdx = vendor.indexOf('function bindAntiqueTerrainClip(');
  const bindSlice = bindIdx >= 0 ? vendor.slice(bindIdx, bindIdx + 1200) : '';
  const activeIdx = bindSlice.indexOf('context.activeTexture.set(gl.TEXTURE4)');
  const dummyIdx = bindSlice.indexOf('if (!context.__antiqueClipDummy)');

  const vendorChecks = [
    [
      'terrain clip patch marker & binder',
      vendor.includes('__ANTIQUE_TERRAIN_CLIP_PATCH') && vendor.includes('bindAntiqueTerrainClip'),
    ],
    [
      'globe clip coords uniform not duplicated',
      vendor.includes("var projectionMercatorVert = 'uniform vec4 u_projection_tile_mercator_coords;") &&
        !vendor.includes('uniform float u_ele_delta;uniform vec4 u_projection_tile_mercator_coords;'),
    ],
    [
      'bindAntiqueTerrainClip selects TEXTURE4 before dummy',
      activeIdx >= 0 && dummyIdx >= 0 && activeIdx < dummyIdx,
    ],
    [
      'clip uniforms & highp varyings present',
      vendor.includes('highp vec2 u_clip_origin') &&
        vendor.includes('u_clip_texels') &&
        vendor.includes('uniform highp float u_clip_drop;uniform vec4 u_clip_side_color') &&
        vendor.includes('out highp vec2 v_mercator') &&
        vendor.includes('in highp vec2 v_mercator') &&
        vendor.includes('out highp float v_drop_w') &&
        vendor.includes('in highp float v_drop_w') &&
        vendor.includes('out highp float v_clip_w') &&
        vendor.includes('in highp float v_clip_w'),
    ],
    [
      'rim bilinear + normalized multi-scale Sobel snap',
      vendor.includes('float antiqueClipBi(vec2 uv)') &&
        vendor.includes('antiqueClipSobel(cu,4.0*tex)') &&
        vendor.includes('g+=s1*inversesqrt(n1)') &&
        vendor.includes('for(int i=0;i<14;i++)') &&
        !vendor.includes('textureSize(u_clip'),
    ],
    [
      'outside verts & skirts drop cleanly',
      vendor.includes('if(!inside){ele_delta=max(ele_delta,u_clip_drop);v_drop=u_clip_drop;}') &&
        vendor.includes('(a_pos3d.z==1.0 && u_clip_enabled<0.5) ? u_ele_delta') &&
        vendor.includes('if(outside&&!mixed)discard'),
    ],
    [
      'affine 0-1 wall shade & strata palettes',
      vendor.includes('v_drop_w=(v_drop>80.0?1.0:0.0)*gl_Position.w') &&
        vendor.includes('float drop=v_drop_w/max(v_clip_w,1.0e-12)') &&
        vendor.includes('bool wall=u_clip_enabled>0.5&&drop>0.004') &&
        vendor.includes('if(wall){float uv=clamp(drop,0.0,1.0)') &&
        vendor.includes('b0=0.15;b1=0.40') &&
        vendor.includes('b0=0.10;b1=0.30') &&
        vendor.includes('if (!wall&&!u_is_globe_mode && v_fog_depth > u_fog_ground_blend)') &&
        !vendor.includes('noperspective'),
    ],
    [
      'outward tile skirts & RTT uv inset',
      vendor.includes('NORTH_POLE_Y : -delta') &&
        vendor.includes('vertexArray.emplaceBack(x * delta, y * delta, 0);') &&
        vendor.includes('clamp(p2/8192.0,vec2(0.002),vec2(0.998))'),
    ],
  ];

  let vendorOk = true;
  for (const [label, pass] of vendorChecks) {
    if (!pass) {
      console.error('FAIL vendor/maplibre-gl.js: ' + label);
      vendorOk = false;
    }
  }
  if (vendorOk) {
    console.log('OK  vendor/maplibre-gl.js (' + vendorChecks.length + ' terrain-clip contract checks)');
  } else {
    ok = false;
  }
}

// 许可闸门：region-isolate-data.js 不得含 geojson.cn 图集数据（与 site/build.mjs 保持一致）
{
  const isolateDataPath = join(root, 'assets', 'region-isolate-data.js');
  if (existsSync(isolateDataPath)) {
    const isolateData = readFileSync(isolateDataPath, 'utf8');
    if (/geojson\.cn/.test(isolateData)) {
      console.error('FAIL assets/region-isolate-data.js contains geojson.cn (unconfirmed license gate)');
      ok = false;
    } else {
      console.log('OK  assets/region-isolate-data.js passes geojson.cn license gate');
    }
  }
}

// JSON 文件解析 + presets/antique-default.json 与 DEFAULT_PARAMS 一致性校验
{
  const schemasDir = join(root, '..', 'schemas');
  const schemaFiles = existsSync(schemasDir)
    ? readdirSync(schemasDir).filter((f) => f.endsWith('.json')).sort().map((f) => '../schemas/' + f)
    : [];
  if (!schemaFiles.length) {
    console.error('FAIL ../schemas/*.json missing');
    ok = false;
  }
  const jsonFiles = [
    'scenes.json',
    'assets/sample-sites.json',
    'presets/antique-default.json',
    '../site/examples/story-hexi.json',
    '../site/examples/play-sanguo.json',
    ...schemaFiles,
  ];
  const parsed = {};
  let jsonOk = true;
  for (const rel of jsonFiles) {
    const p = join(root, rel);
    try {
      parsed[rel] = JSON.parse(readFileSync(p, 'utf8'));
    } catch (e) {
      console.error('FAIL JSON parse ' + rel + ': ' + e.message);
      jsonOk = false;
    }
  }
  const preset = parsed['presets/antique-default.json'];
  const presetSchema = parsed['../schemas/map-preset.schema.json'];
  if (preset) {
    const { DEFAULT_PARAMS } = require(join(root, 'assets', 'tuner-params.js'));
    if (preset.version !== 3 || DEFAULT_PARAMS.version !== 3) {
      console.error('FAIL presets/antique-default.json and DEFAULT_PARAMS must both be version 3');
      jsonOk = false;
    }
    if (!preset.css || preset.css.vignetteStrength !== 0 || DEFAULT_PARAMS.css.vignetteStrength !== 0) {
      console.error('FAIL presets/antique-default.json and DEFAULT_PARAMS must have css.vignetteStrength === 0');
      jsonOk = false;
    }
    if (presetSchema && Array.isArray(presetSchema.required)) {
      const missingReq = presetSchema.required.filter((k) => !(k in preset));
      if (missingReq.length) {
        console.error('FAIL presets/antique-default.json missing schema required keys: ' + JSON.stringify(missingReq));
        jsonOk = false;
      }
      if (!preset.mapstage || typeof preset.mapstage !== 'object') {
        console.error('FAIL presets/antique-default.json missing mapstage object');
        jsonOk = false;
      } else {
        const lookDef = (presetSchema.$defs && presetSchema.$defs.lookConfig) || (presetSchema.properties && presetSchema.properties.mapstage);
        if (lookDef && Array.isArray(lookDef.required)) {
          const missingLook = lookDef.required.filter((k) => !(k in preset.mapstage));
          if (missingLook.length) {
            console.error('FAIL presets/antique-default.json mapstage missing required keys: ' + JSON.stringify(missingLook));
            jsonOk = false;
          }
        }
      }
    }
  }
  if (jsonOk) {
    console.log('OK  ' + jsonFiles.length + ' JSON files valid; presets/antique-default.json matches DEFAULT_PARAMS & schema (v3)');
  } else {
    ok = false;
  }
}

function runUnitTest(label, absPath) {
  if (!existsSync(absPath)) {
    console.error('MISS ' + label);
    ok = false;
    return;
  }
  const run = spawnSync(process.execPath, [absPath], { encoding: 'utf8' });
  if (run.stdout) process.stdout.write(run.stdout);
  if (run.stderr) process.stderr.write(run.stderr);
  if (run.error || run.status !== 0) {
    console.error('FAIL ' + label);
    ok = false;
  }
}

const tunerAndRuntimeTests = [
  'assets/isolate-skirt-seam.test.mjs',
  'assets/map-fx.test.mjs',
  'assets/tuner-modules.test.mjs',
  'assets/tuner-vector.test.mjs',
  'assets/mapstage-story.test.mjs',
  'assets/mapstage-look.test.mjs',
  'assets/mapstage-play.test.mjs',
  'assets/mapstage-board.test.mjs',
  'assets/mapstage-hosts.test.mjs',
  'assets/mapstage-geology.test.mjs',
  'assets/han-city-3d.test.mjs',
  'assets/region-isolate.test.mjs',
  'assets/region-isolate-data.test.mjs',
  'assets/terrain-island.test.mjs',
  'assets/vector-paint.test.mjs',
  'scripts/patch-maplibre-terrain-clip.test.mjs',
  'scripts/lib/geo.test.mjs',
  '../runtime/lib/runtime-lib.test.mjs',
  '../runtime/qa.test.mjs',
  '../runtime/shoot.test.mjs',
  '../runtime/render.test.mjs',
  '../install-skill.test.mjs',
];
for (const rel of tunerAndRuntimeTests) {
  runUnitTest(rel, join(root, rel));
}

// 官网 site/：必需文件 + 纯函数单测（md 渲染、site / serve / build）
{
  const site = join(root, '..', 'site');
  const siteRequired = [
    'index.html', 'host.html', 'serve.mjs', 'build.mjs',
    'docs/index.html', 'examples/index.html', 'examples/view.html', 'examples/examples.js',
    'assets/site.css', 'assets/site.js', 'assets/md.js',
    'assets/favicon.svg', 'assets/logo.svg', 'assets/contour.svg',
  ];
  for (const rel of siteRequired) {
    if (!existsSync(join(site, rel))) {
      console.error('MISS site/' + rel);
      ok = false;
    }
  }
  // 示例注册表：浏览器脚本，用最小 window 桩读出来
  const winStub = {};
  vm.runInNewContext(readFileSync(join(site, 'examples', 'examples.js'), 'utf8'), { window: winStub });
  const Ex = winStub.MapStageExamples;
  for (const ex of Ex.list) {
    const file = join(site, 'examples', ex.id + '.html');
    if (!existsSync(file)) {
      console.error('MISS site/examples/' + ex.id + '.html (registered in examples.js)');
      ok = false;
      continue;
    }
    // 示例要能整份复制走：不引官网外壳
    const html = readFileSync(file, 'utf8');
    for (const bad of ['assets/site.js', 'assets/site.css', 'examples.js']) {
      if (html.includes(bad)) {
        console.error('BAD site/examples/' + ex.id + '.html references ' + bad + '（示例只用正式运行时）');
        ok = false;
      }
    }
    if (!Ex.group(ex.group)) {
      console.error('BAD examples.js ' + ex.id + ': unknown group ' + ex.group);
      ok = false;
    }
  }
  const docsShell = readFileSync(join(site, 'docs', 'index.html'), 'utf8');
  const docFile = {};
  for (const m of docsShell.matchAll(/\['([\w-]+)', '[^']+', '([^']+\.md)'\]/g)) {
    docFile[m[1]] = m[2];
    if (!existsSync(join(root, '..', 'references', m[2]))) {
      console.error('MISS references/' + m[2] + ' (listed in docs sidebar)');
      ok = false;
    }
  }
  // 示例的 api / spec 链接必须落到文档里真实存在的 {#锚点}
  for (const ex of Ex.list) {
    const hrefs = (ex.api || []).map((n) => [n, Ex.apiHref(n)]).concat([['spec ' + ex.spec, Ex.specHref(ex.spec)]]);
    for (const [name, href] of hrefs) {
      const m = /^docs\/\?p=([^#]+)(?:#(.+))?$/.exec(href);
      const md = m && docFile[m[1]];
      const text = md && existsSync(join(root, '..', 'references', md)) ? readFileSync(join(root, '..', 'references', md), 'utf8') : null;
      if (!text || (m[2] && !text.includes('{#' + m[2] + '}'))) {
        console.error('BAD examples.js ' + ex.id + ': ' + name + ' → ' + href + ' 在文档里没有对应锚点');
        ok = false;
      }
    }
  }
  for (const rel of ['assets/md.test.mjs', 'assets/site.test.mjs', 'serve.test.mjs', 'build.test.mjs']) {
    runUnitTest('site/' + rel, join(site, rel));
  }
  console.log('OK  site/ files, example pages, docs sources');
}

// Markdown relative-link integrity guard: SKILL.md + references/*.md
{
  const pkg = join(root, '..');
  const refsDir = join(pkg, 'references');
  const mdFiles = [
    join(pkg, 'SKILL.md'),
    ...(existsSync(refsDir)
      ? readdirSync(refsDir).filter((f) => f.endsWith('.md')).sort().map((f) => join(refsDir, f))
      : []),
  ].filter((p) => existsSync(p));
  let linksChecked = 0;
  let linksOk = true;
  for (const abs of mdFiles) {
    const relDoc = abs.slice(pkg.length + 1).replace(/\\/g, '/');
    const stripped = readFileSync(abs, 'utf8')
      .replace(/^(```|~~~)[\s\S]*?^\1[ \t]*$/gm, '')
      .replace(/`[^`]*`/g, '');
    for (const m of stripped.matchAll(/\[[^\]]*\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g)) {
      const target = m[1];
      if (/^(https?:|mailto:|tel:|data:|#|\?)/i.test(target) || /[<>]/.test(target)) continue;
      let clean = target.split('#')[0].split('?')[0];
      if (!clean) continue;
      try { clean = decodeURIComponent(clean); } catch { /* keep raw */ }
      linksChecked++;
      let resolved;
      if (clean.startsWith('/studio/')) resolved = join(pkg, 'tuner', clean.slice('/studio/'.length));
      else if (clean.startsWith('/references/')) resolved = join(pkg, 'references', clean.slice('/references/'.length));
      else if (clean.startsWith('/')) resolved = join(pkg, 'site', clean.slice(1));
      else resolved = resolve(dirname(abs), clean);
      if (!existsSync(resolved)) {
        console.error('FAIL broken markdown link in ' + relDoc + ': ' + target);
        linksOk = false;
      }
    }
  }
  if (linksOk) {
    console.log('OK  ' + mdFiles.length + ' markdown docs (' + linksChecked + ' relative links valid)');
  } else {
    ok = false;
  }
}

// Encoding guard: an editor round-trip (GBK / Latin-1) once turned CJK into
// U+FFFD or runs of '?' and ate the following quote or '<', silently breaking the
// whole inline tuner script. Catch that before it ships.
{
  // tuner/ + site/ + references/ + runtime/ + schemas/ + templates/ + agents/ + SKILL.md（含未提交的新文件），vendor 除外
  const pkg = join(root, '..');
  const gitRun = spawnSync(
    'git',
    ['-c', 'core.quotepath=off', 'ls-files', '--cached', '--others', '--exclude-standard', '--', '*.html', '*.js', '*.mjs', '*.cjs', '*.css', '*.json', '*.md', '*.yaml', '*.ts', '*.tsx'],
    { cwd: pkg, encoding: 'utf8' }
  );
  if (gitRun.error || gitRun.status !== 0) {
    console.error('FAIL git ls-files failed: ' + (gitRun.error ? gitRun.error.message : (gitRun.stderr || '').trim()));
    ok = false;
  } else {
    const textFiles = gitRun.stdout.split('\n').filter((f) =>
      f && existsSync(join(pkg, f)) &&
      (/^(tuner|site|references|runtime|schemas|templates|agents)\//.test(f) || f === 'SKILL.md' || f === 'install-skill.mjs' || f === 'install-skill.test.mjs') &&
      !f.startsWith('tuner/vendor/')
    );
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let encOk = true;
    let inlineScripts = 0;
    let jsFiles = 0;
    for (const rel of textFiles) {
      const buf = readFileSync(join(pkg, rel));
      let text;
      try {
        text = decoder.decode(buf);
      } catch (e) {
        console.error('FAIL ' + rel + ' is not valid UTF-8');
        encOk = false;
        continue;
      }
      if (text.includes(String.fromCharCode(0xfffd)) || /[?]{4}/.test(text)) {
        console.error('FAIL ' + rel + ' contains U+FFFD or a run of 4+ question marks (mangled CJK)');
        encOk = false;
      }
      if (rel.endsWith('.html')) {
        const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
        let m;
        while ((m = re.exec(text))) {
          const attrs = m[1] || '';
          if (/\bsrc\s*=/i.test(attrs)) continue;
          const typeMatch = /\btype\s*=\s*(['"]?)([^'"\s>]+)\1/i.exec(attrs);
          const mime = typeMatch ? typeMatch[2].toLowerCase() : '';
          if (mime === 'application/json' || mime === 'application/ld+json' || mime === 'importmap') {
            try {
              JSON.parse(m[2]);
            } catch (e) {
              console.error('FAIL ' + rel + ' inline JSON <script> does not parse: ' + e.message);
              encOk = false;
            }
            continue;
          }
          if (mime && mime !== 'text/javascript' && mime !== 'application/javascript' && mime !== 'module') continue;
          inlineScripts++;
          if (mime === 'module') {
            const chk = spawnSync(process.execPath, ['--input-type=module', '--check'], { input: m[2], encoding: 'utf8' });
            if (chk.error || chk.status !== 0) {
              console.error('FAIL ' + rel + ' inline module <script> does not parse: ' + (chk.stderr || '').trim());
              encOk = false;
            }
          } else {
            try {
              new vm.Script(m[2], { filename: rel });
            } catch (e) {
              console.error('FAIL ' + rel + ' inline <script> does not parse: ' + e.message);
              encOk = false;
            }
          }
        }
      } else if (rel.endsWith('.js') || rel.endsWith('.cjs')) {
        jsFiles++;
        try {
          new vm.Script(text, { filename: rel });
        } catch (e) {
          console.error('FAIL ' + rel + ' JS does not parse: ' + e.message);
          encOk = false;
        }
      }
    }
    if (encOk) console.log('OK  ' + textFiles.length + ' text files are clean UTF-8; ' + inlineScripts + ' inline scripts & ' + jsFiles + ' JS files parse');
    else ok = false;
  }
}

if (!ok) {
  console.error('verify failed');
  process.exit(1);
}
console.log('verify ok');
process.exit(0);
