// Where Instagram, Threads and TikTok keep a post's video, read from the data
// their own page loads (see src/content/origin-main.js). Those players stream
// in pieces the page can't hand over whole; this is the whole file. The field
// names are the sites' own and can change; then nothing is found and Scout
// falls back to the player's stream or the helper.
import { objects } from './platformlabels.js';

const web = (u) => typeof u === 'string' && /^https:\/\//.test(u);

function meta(json) {
  const out = [];
  for (const o of objects(json)) {
    if (typeof o.code !== 'string' || !/^[\w-]{5,}$/.test(o.code)) continue;
    // A carousel's first video stands for the post.
    const from = [o, ...(Array.isArray(o.carousel_media) ? o.carousel_media : [])].find((m) => Array.isArray(m?.video_versions) && m.video_versions.length);
    const urls = [...(from?.video_versions ?? [])].filter((v) => web(v.url)).sort((a, b) => (b.width ?? 0) - (a.width ?? 0)).map((v) => v.url);
    if (urls.length) out.push({ id: o.code, urls: [...new Set(urls)] });
  }
  return out;
}

function tiktok(json) {
  const out = [];
  for (const o of objects(json)) {
    if (!/^\d{8,}$/.test(o.id ?? '') || !o.video || typeof o.video !== 'object') continue;
    const versions = (Array.isArray(o.video.bitrateInfo) ? o.video.bitrateInfo : []).filter((b) => web(b?.PlayAddr?.UrlList?.[0]));
    const urls = [...versions].sort((a, b) => (b.PlayAddr.Height ?? 0) - (a.PlayAddr.Height ?? 0) || (b.Bitrate ?? 0) - (a.Bitrate ?? 0)).map((b) => b.PlayAddr.UrlList[0]);
    if (web(o.video.playAddr)) urls.push(o.video.playAddr);
    if (urls.length) out.push({ id: o.id, urls: [...new Set(urls)] });
  }
  return out;
}

const MARKERS = { Instagram: /video_versions/, Threads: /video_versions/, TikTok: /playAddr|PlayAddr/ };

export function videosInText(text, platform) {
  if (typeof text !== 'string' || !MARKERS[platform]?.test(text)) return [];
  const read = (s) => {
    try {
      return (platform === 'TikTok' ? tiktok : meta)(JSON.parse(s.trim().replace(/^for\s*\(;;\);/, '')));
    } catch {
      return null;
    }
  };
  return read(text) ?? text.split('\n').filter((l) => MARKERS[platform].test(l)).flatMap((l) => read(l) ?? []);
}
