import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const md = require('./md.js');

{
  const { html, toc } = md.render('# 镜头 Camera\n\n## 一句一动\n\n正文 `jumpTo` 与 **粗体**。');
  assert.match(html, /<h1 id="镜头-camera">镜头 Camera<\/h1>/);
  assert.match(html, /<h2 id="一句一动">/);
  assert.match(html, /<code>jumpTo<\/code>/);
  assert.match(html, /<strong>粗体<\/strong>/);
  assert.deepEqual(toc.map((t) => t.level), [1, 2]);
}

{
  const { html, toc } = md.render('## 皮肤 {#skins}');
  assert.match(html, /<h2 id="skins">皮肤<\/h2>/);
  assert.equal(toc[0].text, '皮肤');
}

{
  const { html } = md.render('同名\n\n## A\n\n## A');
  assert.match(html, /id="a"/);
  assert.match(html, /id="a-2"/);
}

{
  const { html } = md.render('- 一\n- 二\n  - 二·甲\n  - 二·乙\n- 三\n\n1. 第一\n2. 第二');
  assert.equal(html.split('<ul>').length - 1, 2, 'nested ul');
  assert.match(html, /<li>二<ul><li>二·甲<\/li><li>二·乙<\/li><\/ul><\/li><li>三<\/li>/);
  assert.match(html, /<ol><li>第一<\/li><li>第二<\/li><\/ol>/);
}

{
  const { html } = md.render('| 键 | 说明 |\n|---|:---:|\n| `a\\|b` | 竖线 |\n| x | <b> |');
  assert.match(html, /<th>键<\/th><th style="text-align:center">说明<\/th>/);
  assert.match(html, /<code>a\|b<\/code>/);
  assert.match(html, /&lt;b&gt;/, 'html escaped in cells');
}

{
  const { html } = md.render('```json\n{"a": "<x>"}\n```');
  assert.match(html, /<pre data-lang="json"><code>\{&quot;a&quot;: &quot;&lt;x&gt;&quot;\}<\/code><\/pre>/);
}

{
  const { html } = md.render('见 [镜头](camera.md#push) 与 [官网](https://maplibre.org)', {
    link: (h) => h.replace(/^(\w[\w-]*)\.md/, '?p=$1'),
  });
  assert.match(html, /<a href="\?p=camera#push">镜头<\/a>/);
  assert.match(html, /target="_blank"/);
}

{
  const { html } = md.render('> **注意** 不画省界\n> 第二行');
  assert.match(html, /<blockquote><p><strong>注意<\/strong> 不画省界 第二行<\/p><\/blockquote>/);
}

{
  const { meta, body } = md.frontMatter('---\nname: mapstage\ndescription: "x y"\n---\n# T');
  assert.equal(meta.name, 'mapstage');
  assert.equal(meta.description, 'x y');
  assert.equal(body, '# T');
}

{
  const { html } = md.render('- [x] 完成\n- [X] 大写完成\n- [~] 进行中\n- [ ] 未完');
  assert.match(html, /class="task done"><\/span>完成/);
  assert.match(html, /class="task done"><\/span>大写完成/);
  assert.match(html, /class="task wip"><\/span>进行中/);
  assert.match(html, /class="task"><\/span>未完/);
}

{
  // Ordered list with [~] task item (as used in roadmap.md)
  const { html } = md.render('1. [x] 已完成\n2. [~] 合规与许可复核');
  assert.match(html, /<ol><li><span class="task done"><\/span>已完成<\/li><li><span class="task wip"><\/span>合规与许可复核<\/li><\/ol>/);
}

{
  // GFM strikethrough ~~text~~ (as used in compliance.md & tables)
  const { html } = md.render('1. ~~十段线没有画出来~~ **已定**\n2. ~~`home.html` 展台文案~~ 与 ~~10~20~~ 保留 `~~代码内不动~~`');
  assert.match(html, /<del>十段线没有画出来<\/del> <strong>已定<\/strong>/);
  assert.match(html, /<del><code>home\.html<\/code> 展台文案<\/del>/);
  assert.match(html, /<del>10~20<\/del>/);
  assert.match(html, /<code>~~代码内不动~~<\/code>/);
}

{
  // Fix double-escaping bug on link and image URLs with query params (& -> &amp;, NOT &amp;amp;)
  const { html } = md.render(
    '[搜索](https://example.com/q?a=1&b=2&c=3) ![图](https://example.com/i.png?w=100&h=200)'
  );
  assert.match(html, /<a href="https:\/\/example\.com\/q\?a=1&amp;b=2&amp;c=3" target="_blank" rel="noopener">搜索<\/a>/);
  assert.match(html, /<img src="https:\/\/example\.com\/i\.png\?w=100&amp;h=200" alt="图" loading="lazy">/);
  assert.doesNotMatch(html, /&amp;amp;/);
}

{
  // URL sanitization: block unsafe schemes on both links and images
  const unsafe = [
    '[bad1](javascript:alert(1))',
    '[bad2](JaVaScRiPt:alert(1))',
    '[bad3](vbscript:msgbox(1))',
    '[bad4](data:text/html,<script>alert(1)</script>)',
    '[bad5](file:///etc/passwd)',
    '![img1](javascript:alert(1))',
    '![img2](vbscript:msgbox(1))',
    '![img3](data:image/svg+xml,<svg/onload=alert(1)>)',
  ].join(' ');
  const { html } = md.render(unsafe, { link: (h) => 'https://example.com/' + h });
  assert.doesNotMatch(html, /<a\b/);
  assert.doesNotMatch(html, /<img\b/);
  assert.doesNotMatch(html, /javascript:|vbscript:|data:|file:/i);
  assert.match(html, /bad1/);
  assert.match(html, /img1/);

  // Control characters embedded in scheme
  assert.equal(md.safeUrl('java\tscript:alert(1)'), '');
  assert.equal(md.safeUrl('\u0001javascript:alert(1)'), '');
  assert.equal(md.safeUrl('  DATA:text/html,hi'), '');

  // Safe schemes and paths allowed
  assert.equal(md.safeUrl('https://maplibre.org/a?x=1&y=2'), 'https://maplibre.org/a?x=1&y=2');
  assert.equal(md.safeUrl('http://127.0.0.1:8770/'), 'http://127.0.0.1:8770/');
  assert.equal(md.safeUrl('mailto:hi@example.com'), 'mailto:hi@example.com');
  assert.equal(md.safeUrl('#section-1'), '#section-1');
  assert.equal(md.safeUrl('camera.md#push'), 'camera.md#push');
  assert.equal(md.safeUrl('../examples/view.html?id=hexi'), '../examples/view.html?id=hexi');
  assert.equal(md.safeUrl('./dir/a:b.png'), './dir/a:b.png');

  // Allowed schemes render properly
  const ok = md.render('[mail](mailto:a@b.com) [anchor](#top) [rel](docs/?p=look&x=1)');
  assert.match(ok.html, /<a href="mailto:a@b\.com">mail<\/a>/);
  assert.doesNotMatch(ok.html, /mailto:a@b\.com" target="_blank"/);
  assert.match(ok.html, /<a href="#top">anchor<\/a>/);
  assert.match(ok.html, /<a href="docs\/\?p=look&amp;x=1">rel<\/a>/);
}

{
  // Route ![alt](href) through opts.link AND block if opts.link returns an unsafe scheme
  const { html } = md.render('![地形](img/qilian.png?v=1&s=2)', {
    link: (h) => '/assets/' + h,
  });
  assert.match(html, /<img src="\/assets\/img\/qilian\.png\?v=1&amp;s=2" alt="地形" loading="lazy">/);

  const blockedAfterMap = md.render('[ok](safe.md) ![alt](pic.png)', {
    link: () => 'javascript:evil()',
  });
  assert.doesNotMatch(blockedAfterMap.html, /<a\b|<img\b|javascript:/i);
}

{
  // frontMatter tolerates CRLF (\r\n) line endings and empty blocks
  const crlf = md.frontMatter('---\r\nname: mapstage\r\ndescription: "x y"\r\n---\r\n# 标题\r\n正文');
  assert.equal(crlf.meta.name, 'mapstage');
  assert.equal(crlf.meta.description, 'x y');
  assert.equal(crlf.body, '# 标题\r\n正文');

  const eof = md.frontMatter('---\r\nname: only-meta\r\n---');
  assert.equal(eof.meta.name, 'only-meta');
  assert.equal(eof.body, '');

  const empty = md.frontMatter('---\r\n---\r\n# Body');
  assert.deepEqual(empty.meta, {});
  assert.equal(empty.body, '# Body');

  const none = md.frontMatter('# No Front Matter\r\n---\r\nText');
  assert.deepEqual(none.meta, {});
  assert.equal(none.body, '# No Front Matter\r\n---\r\nText');
}

console.log('md.test ok');
