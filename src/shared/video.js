// Saving a video: the parts that need no browser. Reads the two playlist
// formats sites stream with (HLS and DASH), picks the version to keep, says
// when one is protected or live, and names the file. Pure, so it runs in the
// offscreen document, in the worker and in tests.
//
// "Best" here means the largest version a Mac opens without extra software:
// H.264 or HEVC with AAC. VP9 and AV1 are kept only when there's nothing else.

export const isManifest = (url) => /\.(m3u8|mpd)(\?|#|$)/i.test(String(url)) || /[?&]format=(m3u8|mpd)/i.test(String(url));
export const manifestKind = (url, type = '') => (/mpegurl/i.test(type) || /\.m3u8(\?|#|$)|format=m3u8/i.test(url) ? 'hls' : /dash\+xml/i.test(type) || /\.mpd(\?|#|$)|format=mpd/i.test(url) ? 'dash' : null);

const plays = (codecs) => !codecs || /avc|hvc1|hev1|mp4v/i.test(codecs);

// ---- HLS --------------------------------------------------------------------

function attributes(text) {
  const out = {};
  for (const [, k, quoted, bare] of text.matchAll(/([A-Z0-9-]+)=(?:"([^"]*)"|([^,]*))/g)) out[k] = quoted ?? bare;
  return out;
}

const linesOf = (text) => String(text).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
export const isPlaylist = (text) => /^﻿?#EXTM3U/.test(String(text).trimStart());

// A key that only a protected player can use. AES-128 is plain HLS
// encryption: the key is a file the page itself fetches in the open.
const protectedKey = (a) => /^SAMPLE-AES/.test(a.METHOD ?? '') || Boolean(a.METHOD && a.METHOD !== 'NONE' && a.KEYFORMAT && a.KEYFORMAT !== 'identity');

export function parseMaster(text, base) {
  const variants = [];
  const audio = [];
  let drm = false;
  const lines = linesOf(text);
  lines.forEach((line, i) => {
    if (line.startsWith('#EXT-X-STREAM-INF:')) {
      const a = attributes(line.slice(18));
      const uri = lines.slice(i + 1).find((l) => !l.startsWith('#'));
      if (!uri) return;
      const [width, height] = (a.RESOLUTION ?? '').split('x').map(Number);
      variants.push({ url: new URL(uri, base).href, width: width || 0, height: height || 0, bandwidth: Number(a.BANDWIDTH) || 0, codecs: a.CODECS ?? '', audio: a.AUDIO ?? null });
    } else if (line.startsWith('#EXT-X-MEDIA:')) {
      const a = attributes(line.slice(13));
      if (a.TYPE === 'AUDIO') audio.push({ group: a['GROUP-ID'], url: a.URI ? new URL(a.URI, base).href : null, isDefault: a.DEFAULT === 'YES' });
    } else if (line.startsWith('#EXT-X-SESSION-KEY:')) drm ||= protectedKey(attributes(line.slice(19)));
  });
  return { variants, audio, drm };
}

export function pickVariant(variants) {
  // Audio-only variants have a codec list with no picture in it.
  const pictures = variants.filter((v) => v.height || !v.codecs || /avc|hvc|hev|vp0?9|av01|mp4v|dvh/i.test(v.codecs));
  const aac = (v) => !v.codecs || /mp4a/i.test(v.codecs);
  return [...pictures].sort((a, b) => plays(b.codecs) - plays(a.codecs) || b.height - a.height || aac(b) - aac(a) || b.bandwidth - a.bandwidth)[0] ?? null;
}

// A master playlist naming only the version to keep, so nothing else is fetched.
export function oneVariant({ variants, audio }, { codecs = true } = {}) {
  const v = pickVariant(variants);
  if (!v) return null;
  const group = audio.filter((a) => a.group === v.audio);
  const sound = (group.find((a) => a.isDefault) ?? group[0])?.url ?? null;
  const text = [
    '#EXTM3U',
    sound && `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="sound",NAME="sound",DEFAULT=YES,AUTOSELECT=YES,URI="${sound}"`,
    `#EXT-X-STREAM-INF:BANDWIDTH=${v.bandwidth || 1}${v.height ? `,RESOLUTION=${v.width}x${v.height}` : ''}${codecs && v.codecs ? `,CODECS="${v.codecs}"` : ''}${sound ? ',AUDIO="sound"' : ''}`,
    v.url,
  ];
  return { text: `${text.filter(Boolean).join('\n')}\n`, video: v.url, audio: sound, height: v.height };
}

export function mediaFacts(text) {
  let duration = 0;
  let drm = false;
  let segments = 0;
  for (const line of linesOf(text)) {
    if (line.startsWith('#EXTINF:')) {
      duration += parseFloat(line.slice(8)) || 0;
      segments += 1;
    } else if (line.startsWith('#EXT-X-KEY:')) drm ||= protectedKey(attributes(line.slice(11)));
  }
  return { duration, segments, drm, live: !/#EXT-X-ENDLIST|#EXT-X-PLAYLIST-TYPE:\s*VOD/.test(text) };
}

// ---- DASH ---------------------------------------------------------------------
// Rewritten as HLS, so one reader handles both. Only what sites use for
// finished videos: a template with a timeline or a fixed length, a segment
// list, or one whole file per version.

function parseXml(text) {
  const root = { name: '', attrs: {}, kids: [], text: '' };
  const stack = [root];
  const decode = (s) => s.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);/gi, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[e] ?? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))));
  for (const [, comment, close, open, attrs, self, chars] of String(text).matchAll(/(<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<![^>]*>)|<\/([\w:.-]+)\s*>|<([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g)) {
    if (comment) continue;
    if (close) stack.length > 1 && stack.pop();
    else if (open) {
      const node = { name: open.split(':').pop(), attrs: {}, kids: [], text: '' };
      for (const [, k, a, b] of attrs.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) node.attrs[k] = decode(a ?? b);
      stack.at(-1).kids.push(node);
      if (!self) stack.push(node);
    } else if (chars) stack.at(-1).text += decode(chars);
  }
  return root;
}
const kids = (n, name) => (n?.kids ?? []).filter((k) => k.name === name);
const kid = (n, name) => kids(n, name)[0];

export function isoSeconds(s) {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?)?$/.exec(s ?? '');
  return m ? (Number(m[1]) || 0) * 86400 + (Number(m[2]) || 0) * 3600 + (Number(m[3]) || 0) * 60 + (Number(m[4]) || 0) : 0;
}

const fill = (template, values) =>
  template.replace(/\$(?:(RepresentationID|Number|Time|Bandwidth)(?:%0(\d+)d)?)?\$/g, (_, key, width) => (key ? String(values[key]).padStart(Number(width) || 0, '0') : '$'));

function segmentsOf(rep, set, period, seconds, base) {
  const pick = (name) => {
    const [r, s, p] = [rep, set, period].map((n) => kid(n, name));
    if (!r && !s && !p) return null;
    return { attrs: { ...p?.attrs, ...s?.attrs, ...r?.attrs }, kids: [r, s, p].find((n) => n?.kids.length)?.kids ?? [] };
  };
  const t = pick('SegmentTemplate');
  const scale = Number(t?.attrs.timescale) || 1;
  if (t) {
    const values = { RepresentationID: rep.attrs.id, Bandwidth: rep.attrs.bandwidth };
    const first = Number(t.attrs.startNumber ?? 1);
    const out = [];
    const timeline = kid(t, 'SegmentTimeline');
    if (timeline) {
      let time = 0;
      let number = first;
      const end = seconds * scale + (Number(t.attrs.presentationTimeOffset) || 0);
      const list = kids(timeline, 'S');
      list.forEach((s, i) => {
        if (s.attrs.t !== undefined) time = Number(s.attrs.t);
        const d = Number(s.attrs.d);
        let repeat = Number(s.attrs.r ?? 0);
        if (repeat < 0) repeat = Math.max(0, Math.ceil(((Number(list[i + 1]?.attrs.t) || end) - time) / d) - 1);
        for (let k = 0; k <= repeat && out.length < 50_000; k++) {
          out.push({ url: new URL(fill(t.attrs.media, { ...values, Number: number, Time: time }), base).href, seconds: d / scale });
          number += 1;
          time += d;
        }
      });
    } else {
      const d = Number(t.attrs.duration) / scale;
      if (!(d > 0)) return null;
      const n = Math.min(50_000, Math.ceil(seconds / d - 1e-6));
      for (let i = 0; i < n; i++) out.push({ url: new URL(fill(t.attrs.media, { ...values, Number: first + i, Time: i * Number(t.attrs.duration) }), base).href, seconds: Math.min(d, seconds - i * d) });
    }
    return { init: t.attrs.initialization ? new URL(fill(t.attrs.initialization, values), base).href : null, segments: out };
  }
  const list = pick('SegmentList');
  if (list) {
    const d = Number(list.attrs.duration) / (Number(list.attrs.timescale) || 1) || 1;
    const init = kid(list, 'Initialization')?.attrs.sourceURL;
    return { init: init ? new URL(init, base).href : null, segments: kids(list, 'SegmentURL').filter((s) => s.attrs.media).map((s) => ({ url: new URL(s.attrs.media, base).href, seconds: d })) };
  }
  return { init: null, segments: [{ url: base, seconds }], whole: true };
}

// { drm, live, duration, master, playlists: { address: text } }. The addresses
// under scout.invalid are answered from `playlists` and never leave Scout.
export function dashToHls(xml, url) {
  const mpd = kid(parseXml(xml), 'MPD');
  if (!mpd) return null;
  const total = isoSeconds(mpd.attrs.mediaPresentationDuration);
  const drm = /<(?:\w+:)?ContentProtection\b/.test(xml);
  if (mpd.attrs.type === 'dynamic') return { live: true, drm, duration: 0 };
  if (drm) return { live: false, drm, duration: total };
  // With several periods (ads around the story), the longest is the story.
  const periods = kids(mpd, 'Period');
  const lengths = periods.map((p, i) => isoSeconds(p.attrs.duration) || (isoSeconds(periods[i + 1]?.attrs.start) || total) - isoSeconds(p.attrs.start));
  const at = lengths.indexOf(Math.max(...lengths));
  const period = periods[at];
  if (!period) return null;
  const seconds = lengths[at] || total;
  const from = (b, n) => (kid(n, 'BaseURL') ? new URL(kid(n, 'BaseURL').text.trim(), b).href : b);
  const periodBase = from(from(url, mpd), period);
  const variants = [];
  const sounds = [];
  for (const set of kids(period, 'AdaptationSet'))
    for (const rep of kids(set, 'Representation')) {
      const a = { ...set.attrs, ...rep.attrs };
      const type = a.contentType ?? a.mimeType?.split('/')[0] ?? '';
      const found = segmentsOf(rep, set, period, seconds, from(from(periodBase, set), rep));
      if (!found?.segments.length) continue;
      const entry = { ...found, width: Number(a.width) || 0, height: Number(a.height) || 0, bandwidth: Number(a.bandwidth) || 0, codecs: a.codecs ?? '' };
      if (type === 'video') variants.push(entry);
      else if (type === 'audio') sounds.push({ ...entry, lang: a.lang ?? '', main: kids(set, 'Role').some((k) => k.attrs.value === 'main') });
    }
  const video = pickVariant(variants);
  if (!video) return null;
  // The language marked as the main one, or the first listed; then its best.
  const lang = (sounds.find((s) => s.main) ?? sounds[0])?.lang;
  const sound = sounds.filter((s) => s.lang === lang).sort((a, b) => /mp4a/i.test(b.codecs) - /mp4a/i.test(a.codecs) || b.bandwidth - a.bandwidth)[0];
  const playlist = ({ init, segments }) =>
    ['#EXTM3U', '#EXT-X-VERSION:7', `#EXT-X-TARGETDURATION:${Math.ceil(Math.max(...segments.map((s) => s.seconds)))}`, '#EXT-X-PLAYLIST-TYPE:VOD', init && `#EXT-X-MAP:URI="${init}"`, ...segments.flatMap((s) => [`#EXTINF:${s.seconds.toFixed(5)},`, s.url]), '#EXT-X-ENDLIST', ''].filter((l) => l !== null).join('\n');
  const [v, a] = ['https://scout.invalid/video.m3u8', 'https://scout.invalid/audio.m3u8'];
  const codecs = [video.codecs, sound?.codecs].filter(Boolean).join(',');
  const { text: master } = oneVariant({ variants: [{ ...video, url: v, codecs: video.codecs && (!sound || sound.codecs) ? codecs : '', audio: sound ? 's' : null }], audio: sound ? [{ group: 's', url: a, isDefault: true }] : [] });
  return { live: false, drm, duration: seconds, height: video.height, master, playlists: { [v]: playlist(video), ...(sound ? { [a]: playlist(sound) } : {}) } };
}

// ---- Which stream belongs to which video ----------------------------------------
// A feed loads several streams at once. The still picture and the stream of
// one video usually share an ID in their addresses (X, Reddit, Bluesky); the
// running time settles the rest. Saving the wrong video is worse than saying
// Scout couldn't tell, so a stream that matches neither is refused.

const ids = (url) => {
  try {
    return new URL(url).pathname.split(/[/._-]+/).filter((t) => t.length >= 8 && /\d/.test(t));
  } catch {
    return [];
  }
};
export function sharesId(a, b) {
  const known = new Set(ids(a));
  return ids(b).some((t) => known.has(t));
}
export const sameLength = (a, b) => a > 0 && b > 0 && Math.abs(a - b) <= Math.max(1.5, 0.01 * Math.max(a, b));

// streams: [{ url, duration, live }]. The page's own player says how long
// its video is, unless it hasn't loaded.
export function matchStreams(streams, { poster = '', duration = 0 }) {
  const known = Number.isFinite(duration) && duration > 0;
  const byId = streams.filter((s) => sharesId(poster, s.url));
  if (byId.length) return byId;
  if (known) return streams.filter((s) => s.live || sameLength(s.duration, duration));
  return streams.length === 1 ? streams : [];
}

// ---- Names, addresses, commands ---------------------------------------------------

export function videoName({ title, url, at = new Date(), ext = 'mp4' }) {
  let host = 'video';
  try {
    host = new URL(url).hostname.replace(/^(www|m|mobile)\./, '');
  } catch {}
  const day = new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
  const clean = [...String(title ?? '').replace(/^\(\d+\+?\)\s*/, '').replace(/[\\/:*?"<>|~\u0000-\u001f\u200b-\u200f\u202a-\u202e]+/g, ' ').replace(/\s+/g, ' ').replace(/\.{2,}/g, '…').trim()].slice(0, 90).join('').trim().replace(/^\.+/, '');
  return `Scout videos/${[clean, host, day].filter(Boolean).join(' - ')}.${ext}`;
}

// The YouTube video an address shows, as its plain watch address. YouTube
// only serves its files to its own player, so these go to the helper.
export function youtubeUrl(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const id = /(^|\.)youtu\.be$/.test(u.hostname)
    ? u.pathname.slice(1)
    : /(^|\.)youtube(-nocookie)?\.com$/.test(u.hostname)
      ? u.pathname === '/watch' ? u.searchParams.get('v') : /^\/(?:shorts|embed|live)\/([\w-]{11})(?:\/|$)/.exec(u.pathname)?.[1]
      : null;
  return /^[\w-]{11}$/.test(id ?? '') ? `https://www.youtube.com/watch?v=${id}` : null;
}

export const INSTALL_COMMAND = 'curl -fsSL https://raw.githubusercontent.com/noah-pi/scout/main/helper/install.sh | bash';
export function terminalCommand(url) {
  const u = new URL(url);
  if (!/^https?:$/.test(u.protocol)) throw new Error('Not a web address.');
  return `~/.scout/scout-video '${u.href.replace(/'/g, '%27')}'`;
}
