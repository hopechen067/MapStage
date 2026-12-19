import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const here = dirname(fileURLToPath(import.meta.url));
const hostsSrc = readFileSync(join(here, 'mapstage-hosts.js'), 'utf8');
const storySrc = readFileSync(join(here, 'mapstage-story.js'), 'utf8');

function createHarness(opts = {}) {
  const posted = [];
  const listeners = new Map();
  const parentWin = {
    postMessage(msg, targetOrigin) {
      posted.push({ msg: Object.assign({}, msg), targetOrigin });
    },
  };
  const win = {
    innerWidth: 1920,
    innerHeight: 1080,
    parent: opts.standalone ? null : parentWin,
    console,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      const set = listeners.get(type);
      if (set) set.delete(fn);
    },
  };
  if (opts.standalone) win.parent = win;
  win.window = win;
  win.globalThis = win;
  if (opts.loadStoryFirst) {
    vm.runInNewContext(storySrc, win);
    vm.runInNewContext(hostsSrc, win);
  } else {
    vm.runInNewContext(hostsSrc, win);
    if (opts.loadStoryAfter) vm.runInNewContext(storySrc, win);
  }
  function dispatchMessage(ev) {
    const set = listeners.get('message');
    if (!set) return;
    for (const fn of Array.from(set)) fn(ev);
  }
  return { win, parentWin, posted, listeners, dispatchMessage };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

// 1. 脚本加载顺序无关：hosts 先载入再载入 story，MapStage.hosts 必须保留
{
  const h1 = createHarness({ loadStoryAfter: true });
  assert.equal(typeof h1.win.MapStage.hosts.listen, 'function', 'hosts preserved after story loads');
  assert.equal(typeof h1.win.MapStage.mount, 'function', 'story API merged onto MapStage');
  const h2 = createHarness({ loadStoryFirst: true });
  assert.equal(typeof h2.win.MapStage.hosts.listen, 'function', 'hosts attached after story loads');
  assert.equal(typeof h2.win.MapStage.mount, 'function', 'story API intact');
}

// 2. ready / seek / seeked / error 基本协议
{
  const { win, parentWin, posted, dispatchMessage } = createHarness();
  const seenT = [];
  const stage = {
    duration: 12,
    fps: 30,
    seek(t) {
      seenT.push(t);
      if (t === 99) return Promise.reject(new Error('seek boom'));
      if (t === 88) throw new Error('sync boom');
      return Promise.resolve(t);
    },
  };
  const detach = win.MapStage.hosts.listen(stage, {
    info: { width: 1280, height: 720, hash: 'abc123' },
  });
  assert.equal(posted.length, 1);
  assert.deepEqual(posted[0], {
    msg: { source: 'mapstage', type: 'ready', duration: 12, fps: 30, width: 1280, height: 720, hash: 'abc123' },
    targetOrigin: '*',
  });

  dispatchMessage({ source: parentWin, origin: 'https://host.example', data: { source: 'mapstage-host', type: 'seek', id: 's1', t: 3.5 } });
  dispatchMessage({ source: parentWin, origin: 'https://host.example', data: { source: 'mapstage-host', type: 'seek', id: 's2', t: 99 } });
  dispatchMessage({ source: parentWin, origin: 'https://host.example', data: { source: 'mapstage-host', type: 'seek', id: 's3', t: 88 } });
  dispatchMessage({ source: parentWin, origin: 'https://host.example', data: { source: 'mapstage-host', type: 'seek', id: 's4', t: 'bad' } });
  // 无关消息被忽略
  dispatchMessage({ source: parentWin, origin: 'https://host.example', data: null });
  dispatchMessage({ source: parentWin, origin: 'https://host.example', data: { source: 'other', type: 'seek', id: 'x', t: 1 } });
  dispatchMessage({ source: parentWin, origin: 'https://host.example', data: { source: 'mapstage-host', type: 'ping', id: 'y' } });

  await flush();
  await flush();

  assert.deepEqual(seenT, [3.5, 99, 88, 0]);
  assert.deepEqual(posted.slice(1).map((p) => p.msg), [
    { source: 'mapstage', type: 'seeked', id: 's1', t: 3.5 },
    { source: 'mapstage', type: 'error', id: 's2', message: 'seek boom' },
    { source: 'mapstage', type: 'error', id: 's3', message: 'sync boom' },
    { source: 'mapstage', type: 'seeked', id: 's4', t: 0 },
  ]);
  detach();
}

// 3. ev.source 与 ev.origin 校验
{
  const { win, parentWin, posted, dispatchMessage } = createHarness();
  const otherWin = {};
  const calls = [];
  const stage = { duration: 10, fps: 24, seek: (t) => { calls.push(t); return Promise.resolve(t); } };
  const detach = win.MapStage.hosts.listen(stage, { origin: 'https://trusted.example' });
  assert.equal(posted[0].targetOrigin, 'https://trusted.example');

  // 错误 source 被拒绝
  dispatchMessage({ source: otherWin, origin: 'https://trusted.example', data: { source: 'mapstage-host', type: 'seek', id: 'bad-src', t: 1 } });
  dispatchMessage({ source: null, origin: 'https://trusted.example', data: { source: 'mapstage-host', type: 'seek', id: 'null-src', t: 1 } });
  // 错误 origin 被拒绝
  dispatchMessage({ source: parentWin, origin: 'https://evil.example', data: { source: 'mapstage-host', type: 'seek', id: 'bad-org', t: 2 } });
  dispatchMessage({ source: parentWin, origin: '', data: { source: 'mapstage-host', type: 'seek', id: 'empty-org', t: 2 } });
  // 正确 source + origin 被接受
  dispatchMessage({ source: parentWin, origin: 'https://trusted.example', data: { source: 'mapstage-host', type: 'seek', id: 'ok', t: 4 } });

  await flush();
  await flush();

  assert.deepEqual(calls, [4]);
  assert.equal(posted.length, 2);
  assert.deepEqual(posted[1], {
    msg: { source: 'mapstage', type: 'seeked', id: 'ok', t: 4 },
    targetOrigin: 'https://trusted.example',
  });
  detach();
}

// 4. 并发 seek 严格串行：前一个未完成前不启动后一个，seeked 严格按入队顺序回传
{
  const { win, parentWin, posted, dispatchMessage } = createHarness();
  const events = [];
  const resolvers = [];
  const stage = {
    duration: 10,
    fps: 30,
    seek(t) {
      events.push('start:' + t);
      return new Promise((resolve) => {
        resolvers.push(() => {
          events.push('end:' + t);
          resolve(t);
        });
      });
    },
  };
  const detach = win.MapStage.hosts.listen(stage);
  dispatchMessage({ source: parentWin, data: { source: 'mapstage-host', type: 'seek', id: 1, t: 1 } });
  dispatchMessage({ source: parentWin, data: { source: 'mapstage-host', type: 'seek', id: 2, t: 2 } });
  dispatchMessage({ source: parentWin, data: { source: 'mapstage-host', type: 'seek', id: 3, t: 3 } });

  await flush();
  assert.deepEqual(events, ['start:1'], 'second seek must not start while first is pending');
  assert.equal(resolvers.length, 1);

  resolvers[0]();
  await flush();
  assert.deepEqual(events, ['start:1', 'end:1', 'start:2']);
  assert.equal(posted.length, 2);
  assert.equal(posted[1].msg.id, 1);

  resolvers[1]();
  await flush();
  assert.deepEqual(events, ['start:1', 'end:1', 'start:2', 'end:2', 'start:3']);
  assert.equal(posted[2].msg.id, 2);

  resolvers[2]();
  await flush();
  assert.deepEqual(posted.slice(1).map((p) => [p.msg.id, p.msg.t]), [[1, 1], [2, 2], [3, 3]]);
  detach();
}

// 5. detach() 移除监听并阻止在途 / 排队中的 seek 再回发消息
{
  const { win, parentWin, posted, listeners, dispatchMessage } = createHarness();
  const started = [];
  let resolveFirst;
  const stage = {
    duration: 10,
    fps: 30,
    seek(t) {
      started.push(t);
      return new Promise((r) => { resolveFirst = () => r(t); });
    },
  };
  const detach = win.MapStage.hosts.listen(stage);
  assert.equal(listeners.get('message').size, 1);

  dispatchMessage({ source: parentWin, data: { source: 'mapstage-host', type: 'seek', id: 'a', t: 1 } });
  dispatchMessage({ source: parentWin, data: { source: 'mapstage-host', type: 'seek', id: 'b', t: 2 } });
  await flush();
  assert.deepEqual(started, [1]);

  detach();
  assert.equal(listeners.get('message').size, 0, 'message listener removed');

  // 解绑后的新消息不触发 seek
  dispatchMessage({ source: parentWin, data: { source: 'mapstage-host', type: 'seek', id: 'c', t: 3 } });
  // 在途 seek 完成后不再 postMessage，排队中的 b 也不会启动
  resolveFirst();
  await flush();
  await flush();

  assert.deepEqual(started, [1], 'queued seek cancelled after detach');
  assert.equal(posted.length, 1, 'only initial ready message was posted');
}

// 6. fingerprint() 输出与 host.html / runtime/lib/fingerprint.mjs 逐字节一致
{
  const { win } = createHarness();
  const fp = win.MapStage.hosts.fingerprint;
  assert.equal(typeof fp, 'function');
  assert.equal(fp(''), 'bdcb81aee8d83');
  assert.equal(fp('hello'), '106f3a63cd7226');
  assert.equal(fp('{"id":"hexi"}\n{}'), '3ec86a044f388');
  assert.equal(fp('河西走廊\n{"version":3}'), '1a7cb7984ca06c');
  assert.notEqual(fp('a'), fp('b'));
}

console.log('mapstage-hosts.test ok');
