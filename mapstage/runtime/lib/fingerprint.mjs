/**
 * story + preset 指纹：复用 mapstage-hosts.js 的单一实现（与 site/host.html 逐字一致）。
 * 截帧前（终版开工前）不用开浏览器就能知道「预览确认的那份数据」有没有被改过。
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const hosts = require('../../tuner/assets/mapstage-hosts.js');

export const fingerprint = hosts.fingerprint;

/** 取 story 与 preset 原文并算指纹；story 是相对站点根的路径（或完整 URL / data: URL）。 */
export async function storyFingerprint(base, story) {
  const root = String(base).replace(/\/$/, '');
  const storyUrl = /^(https?|data):/.test(story) ? story : root + '/' + story.replace(/^\//, '');
  const storyText = await (await fetch(storyUrl)).text();
  const parsed = JSON.parse(storyText);
  let presetText = '{}';
  if (parsed.preset) presetText = await (await fetch(new URL(parsed.preset, storyUrl))).text();
  return { hash: fingerprint(storyText + '\n' + presetText), duration: parsed.duration, fps: parsed.fps || 30 };
}
