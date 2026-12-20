import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const site = require('./site.js');
const here = dirname(fileURLToPath(import.meta.url));

// escHtml
{
  assert.equal(site.escHtml('plain text'), 'plain text');
  assert.equal(site.escHtml('a & b < c > d'), 'a &amp; b &lt; c &gt; d');
  assert.equal(site.escHtml('<script>alert("x")</script>'), '&lt;script&gt;alert("x")&lt;/script&gt;');
}

// highlight (JS / JSON / TS / plain fallback)
{
  const js = site.highlight('const n = 42; // comment\nreturn "hi";', 'js');
  assert.match(js, /<span class="tok-k">const<\/span>/);
  assert.match(js, /<span class="tok-n">42<\/span>/);
  assert.match(js, /<span class="tok-c">\/\/ comment<\/span>/);
  assert.match(js, /<span class="tok-k">return<\/span>/);
  assert.match(js, /<span class="tok-s">"hi"<\/span>/);

  // Escapes HTML inside JS strings and operators
  const xssJs = site.highlight('const s = "<img onerror=1>"; a < b && c > d;', 'javascript');
  assert.doesNotMatch(xssJs, /<img/);
  assert.match(xssJs, /&lt;img onerror=1&gt;/);
  assert.match(xssJs, /&amp;&amp;/);

  // JSON / mjs / ts recognized
  const json = site.highlight('{"fps": 30, "ok": true}', 'json');
  assert.match(json, /<span class="tok-s">"fps"<\/span>/);
  assert.match(json, /<span class="tok-n">30<\/span>/);
  assert.match(json, /<span class="tok-k">true<\/span>/);

  // Unknown / empty language only escapes HTML
  const bash = site.highlight('echo "<ok>" && ls', 'bash');
  assert.equal(bash, 'echo "&lt;ok&gt;" &amp;&amp; ls');
  assert.equal(site.highlight('<a>', ''), '&lt;a&gt;');
}

// highlightHtml (and highlight with lang='html')
{
  const src = '<!doctype html>\n<!-- note -->\n<div class="box" data-id=\'1\'>a & b</div>\n<script>const x = 1;</script>\n<style>.a > .b { color: red; }</style>';
  const out = site.highlightHtml(src);
  assert.equal(site.highlight(src, 'html'), out);
  assert.match(out, /<span class="tok-t">&lt;!doctype html&gt;<\/span>/);
  assert.match(out, /<span class="tok-c">&lt;!-- note --&gt;<\/span>/);
  assert.match(out, /<span class="tok-a">class<\/span>=<span class="tok-s">"box"<\/span>/);
  assert.match(out, /<span class="tok-a">data-id<\/span>=<span class="tok-s">'1'<\/span>/);
  assert.match(out, /a &amp; b/);
  // <script> inner JS highlighted
  assert.match(out, /<span class="tok-k">const<\/span> x = <span class="tok-n">1<\/span>;/);
  // <style> inner CSS escaped, not highlighted as JS
  assert.match(out, /\.a &gt; \.b \{ color: red; \}/);
}

// url resolution
{
  assert.equal(site.url('https://example.com/a?b=1'), 'https://example.com/a?b=1');
  assert.equal(site.url('http://127.0.0.1:8770/studio/'), 'http://127.0.0.1:8770/studio/');
  assert.equal(site.url('docs/', 'http://127.0.0.1:8770/'), 'http://127.0.0.1:8770/docs/');
  assert.equal(site.url('docs/?p=roadmap', 'https://hopechen067.github.io/MapStage/'), 'https://hopechen067.github.io/MapStage/docs/?p=roadmap');
  assert.equal(site.url('', 'https://hopechen067.github.io/MapStage/'), 'https://hopechen067.github.io/MapStage/');
  // Ignores non-string second argument (e.g. Array.prototype.map index)
  assert.deepEqual(['docs/', 'studio/'].map(site.url), [
    new URL('docs/', site.ROOT).href,
    new URL('studio/', site.ROOT).href,
  ]);
}

// Browser-like VM checks: enhanceCode XSS safety + copyText textarea fallback
{
  const src = readFileSync(join(here, 'site.js'), 'utf8');
  let copiedValue = null;
  let removedTextarea = false;
  const created = [];

  function makeEl(tag) {
    const el = {
      tagName: tag.toUpperCase(),
      className: '',
      type: '',
      value: '',
      textContent: '',
      innerHTML: '',
      style: {},
      attrs: {},
      children: [],
      listeners: {},
      setAttribute(k, v) { this.attrs[k] = String(v); },
      getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
      removeAttribute(k) { delete this.attrs[k]; },
      appendChild(c) { this.children.push(c); return c; },
      removeChild(c) {
        const i = this.children.indexOf(c);
        if (i >= 0) this.children.splice(i, 1);
        if (c.tagName === 'TEXTAREA') removedTextarea = true;
      },
      insertBefore(c, ref) {
        const i = this.children.indexOf(ref);
        if (i >= 0) this.children.splice(i, 0, c);
        else this.children.unshift(c);
        return c;
      },
      addEventListener(ev, fn) { this.listeners[ev] = fn; },
      select() { copiedValue = this.value; },
      setSelectionRange() {},
      querySelector(sel) {
        if (sel === 'pre') return this.children.find((c) => c.tagName === 'PRE') || null;
        return null;
      },
    };
    created.push(el);
    return el;
  }

  const body = makeEl('body');
  const box = makeEl('div');
  box.setAttribute('data-lang', 'js');
  box.setAttribute('data-title', '<img src=x onerror=alert(1)>');
  const pre = makeEl('pre');
  pre.textContent = '\nconst x = 1;\n';
  box.appendChild(pre);

  let execCmdCalls = 0;
  let execCmdResult = true;
  const doc = {
    currentScript: { src: 'http://127.0.0.1:8770/assets/site.js' },
    readyState: 'complete',
    documentElement: makeEl('html'),
    body,
    createElement: makeEl,
    querySelectorAll(sel) {
      if (sel === '.code:not([data-ready])') return box.getAttribute('data-ready') ? [] : [box];
      return [];
    },
    execCommand(cmd) {
      execCmdCalls++;
      return cmd === 'copy' && execCmdResult;
    },
  };

  const timers = [];
  const win = {
    location: { href: 'http://127.0.0.1:8770/docs/' },
    matchMedia: () => ({ matches: false }),
  };

  vm.runInNewContext(src, {
    window: win,
    document: doc,
    location: win.location,
    navigator: {}, // No navigator.clipboard -> must hit textarea + execCommand fallback
    URL,
    setTimeout: (fn) => { timers.push(fn); return 1; },
  });

  assert.equal(win.MapStageSite.ROOT, 'http://127.0.0.1:8770/');
  assert.equal(box.getAttribute('data-ready'), '1');

  // Verify head span used textContent (NOT innerHTML) for untrusted data-title
  const head = box.children[0];
  assert.equal(head.className, 'code-head');
  assert.equal(head.innerHTML, '');
  const titleSpan = head.children[0];
  assert.equal(titleSpan.tagName, 'SPAN');
  assert.equal(titleSpan.textContent, '<img src=x onerror=alert(1)>');
  assert.equal(titleSpan.innerHTML, '');

  // Trigger copy button and verify fallback copy via textarea + execCommand
  const copyBtn = head.children[1];
  assert.equal(copyBtn.textContent, '复制');
  copyBtn.listeners.click();
  assert.equal(execCmdCalls, 1);
  assert.equal(copiedValue, 'const x = 1;');
  assert.equal(removedTextarea, true);
  assert.equal(body.children.length, 0);
  assert.equal(copyBtn.textContent, '已复制');
  timers.splice(0).forEach((fn) => fn());
  assert.equal(copyBtn.textContent, '复制');

  // When execCommand returns false, button shows failure and textarea is still removed
  execCmdResult = false;
  copyBtn.listeners.click();
  assert.equal(execCmdCalls, 2);
  assert.equal(body.children.length, 0);
  assert.equal(copyBtn.textContent, '复制失败');
  timers.splice(0).forEach((fn) => fn());
  assert.equal(copyBtn.textContent, '复制');
}

console.log('site.test ok');
