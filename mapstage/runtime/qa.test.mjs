import assert from 'node:assert/strict';
import { defaults, meanAbsDiff, parseCli, pickExportFrames, runs, summarize } from './qa.mjs';

// ── defaults ──
{
  const d = defaults();
  assert.equal(d.cut, 28);
  assert.equal(d.freeze, 3);
  assert.equal(d.void, 0.005);
  assert.equal(d.voidTol, 8);
  assert.equal(d.voidStep, 1);
  assert.equal(d.compliance, true);
  assert.equal(d.exports, true);
  assert.equal(d.voidColor, null);
  assert.equal(d.base, 'http://127.0.0.1:8770');
  assert.equal(d.story, null);

  // kebab-case aliases & trailing slash stripping
  const k = defaults({
    'void-step': '4',
    'void-tol': '12',
    'void-color': '200, 100, 50',
    base: 'http://127.0.0.1:9999/',
    compliance: false,
    exports: false,
    cut: '0',
    void: '0',
  });
  assert.equal(k.voidStep, 4);
  assert.equal(k.voidTol, 12);
  assert.deepEqual(k.voidColor, [200, 100, 50]);
  assert.equal(k.base, 'http://127.0.0.1:9999');
  assert.equal(k.compliance, false);
  assert.equal(k.exports, false);
  assert.equal(k.cut, 0);
  assert.equal(k.void, 0);

  // array voidColor
  assert.deepEqual(defaults({ voidColor: [10, 20, 30] }).voidColor, [10, 20, 30]);

  // invalid numeric / color options rejected
  assert.throws(() => defaults({ cut: -1 }), /--cut/);
  assert.throws(() => defaults({ cut: 'abc' }), /--cut/);
  assert.throws(() => defaults({ freeze: 0 }), /--freeze/);
  assert.throws(() => defaults({ void: 1.5 }), /--void/);
  assert.throws(() => defaults({ voidTol: -1 }), /--void-tol/);
  assert.throws(() => defaults({ voidStep: 0 }), /--void-step/);
  assert.throws(() => defaults({ voidStep: 1.5 }), /--void-step/);
  assert.throws(() => defaults({ voidColor: '256,0,0' }), /--void-color/);
  assert.throws(() => defaults({ voidColor: [1, 2] }), /voidColor/);
}

// ── parseCli ──
{
  // Bug (a): --void-step (kebab-case) maps to voidStep
  const r1 = parseCli(['out/hexi', '--void-step', '5', '--void-tol', '10', '--no-compliance', '--no-export']);
  assert.equal(r1.dir, 'out/hexi');
  assert.equal(r1.options.voidStep, 5);
  assert.equal(r1.options.voidTol, 10);
  assert.equal(r1.options.compliance, false);
  assert.equal(r1.options.exports, false);

  // --flag=value form and camelCase backwards compat
  const r2 = parseCli(['--void-step=3', '--voidColor=1,2,3', '--cut=15', '--freeze=2.5', '--void=0.01', 'frames']);
  assert.equal(r2.dir, 'frames');
  assert.equal(r2.options.voidStep, 3);
  assert.deepEqual(r2.options.voidColor, [1, 2, 3]);
  assert.equal(r2.options.cut, 15);
  assert.equal(r2.options.freeze, 2.5);
  assert.equal(r2.options.void, 0.01);

  const rCompat = parseCli(['frames', '--voidStep', '6', '--voidTol', '4']);
  assert.equal(rCompat.options.voidStep, 6);
  assert.equal(rCompat.options.voidTol, 4);

  // Bug (b): flag value preceding <frames-dir> must NOT be read as dir
  const r3 = parseCli(['--base', 'http://127.0.0.1:8771', '--cut', '20', '../out/hexi', '--void-step', '2']);
  assert.equal(r3.dir, '../out/hexi');
  assert.equal(r3.options.base, 'http://127.0.0.1:8771');
  assert.equal(r3.options.cut, 20);
  assert.equal(r3.options.voidStep, 2);

  // Flag with value ONLY (no positional dir) must NOT treat flag value as dir
  assert.throws(() => parseCli(['--base', 'http://127.0.0.1:8770']), /用法/);
  assert.throws(() => parseCli([]), /用法/);

  // -- end-of-options separator
  const rDash = parseCli(['--void-step', '2', '--', '-weird-dir']);
  assert.equal(rDash.dir, '-weird-dir');
  assert.equal(rDash.options.voidStep, 2);

  // Missing values, unknown flags, extra positionals
  assert.throws(() => parseCli(['out/hexi', '--void-step']), /缺少值/);
  assert.throws(() => parseCli(['out/hexi', '--base', '--no-export']), /缺少值/);
  assert.throws(() => parseCli(['out/hexi', '--base=']), /缺少值/);
  assert.throws(() => parseCli(['out/hexi', '--unknown-flag', '1']), /不认识的参数/);
  assert.throws(() => parseCli(['dir1', 'dir2']), /多余的位置参数/);
}

// ── pure helpers: meanAbsDiff, runs, pickExportFrames ──
{
  assert.equal(meanAbsDiff([10, 20, 30], [10, 20, 30]), 0);
  assert.equal(meanAbsDiff([0, 0, 10], [0, 10, 10]), 10 / 3);
  assert.equal(meanAbsDiff([255, 0], [0, 255]), 255);

  assert.deepEqual(runs([]), []);
  assert.deepEqual(runs([false, false]), []);
  assert.deepEqual(runs([true, true, true]), [[0, 2]]);
  assert.deepEqual(runs([false, true, true, false, true]), [[1, 2], [4, 4]]);

  const story = {
    cards: [
      { t0: 2.0, t1: 4.0 },
      { t0: 0.2, t1: 3.6 },
    ],
    shots: [
      { t: 0, move: 0 },
      { t: 5.0, move: 2.2 },
    ],
  };
  const pickFull = pickExportFrames(story, 10, 100, false);
  assert.equal(pickFull.caption, 19);
  assert.equal(pickFull.handoff, 39);
  assert.equal(pickFull.peakCards, 2);
  assert.ok(pickFull.peak >= 20 && pickFull.peak <= 35);
  assert.equal(pickFull.nocaption, 0);

  const pickSplit = pickExportFrames(story, 10, 100, true);
  assert.equal(pickSplit.nocaption, pickSplit.caption);

  const minimal = pickExportFrames({}, 10, 40, false);
  assert.equal(minimal.caption, 0);
  assert.equal(minimal.nocaption, 0);
  assert.equal(minimal.peak, 19);
  assert.equal(minimal.handoff, 20);
  assert.equal(minimal.peakCards, 0);
}

// ── summarize ──
{
  const pass = summarize({
    fps: 10,
    total: 50,
    thresholds: { cut: 28, freezeSec: 3, voidFraction: 0.005, voidTol: 8 },
    missing: [],
    hardCuts: [],
    freezes: [],
    voids: [],
    compliance: [],
    maxDiff: 4.2,
    maxVoid: 0.001,
    voidMode: 'probe',
    exports: { dir: '/tmp/qa', frames: { caption: 1, nocaption: 0, peak: 2, handoff: 3 } },
  });
  assert.match(pass, /PASS 缺帧.*50 帧齐全/);
  assert.match(pass, /PASS 硬切.*最大相邻差 4\.2/);
  assert.match(pass, /PASS 冻帧.*无 ≥3s/);
  assert.match(pass, /PASS 露底.*最高占比 0\.001（probe）/);
  assert.match(pass, /PASS 合规.*逐帧通过/);
  assert.match(pass, /导出 \/tmp\/qa/);

  const complianceIssues = Array.from({ length: 8 }, (_, i) => ({ t: i * 0.5, label: '项' + i }));
  const fail = summarize({
    fps: 10,
    total: 50,
    thresholds: { cut: 28, freezeSec: 3, voidFraction: 0.005, voidTol: 8 },
    missing: [[5, 7]],
    hardCuts: [{ frame: 12, diff: 42.5 }],
    freezes: [{ from: 20, to: 49, seconds: 3.0 }],
    voids: [{ from: 3, to: 4, max: 0.12 }],
    compliance: complianceIssues,
    maxDiff: 42.5,
    maxVoid: 0.12,
    voidMode: 'pixel',
    exports: null,
  });
  assert.match(fail, /FAIL 缺帧.*5-7/);
  assert.match(fail, /FAIL 硬切.*t=1\.2s Δ42\.5/);
  assert.match(fail, /FAIL 冻帧.*2\.0s–4\.9s 3s/);
  assert.match(fail, /FAIL 露底.*0\.3s–0\.4s 最高 0\.12/);
  assert.match(fail, /FAIL 合规.*…共 8 条/);
  assert.doesNotMatch(fail, /导出 /);
}

console.log('qa.test.mjs ok');
