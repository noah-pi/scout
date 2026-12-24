// Saves one video to a file. Bundled to dist/video.js with Mediabunny, and
// loaded by the offscreen document the first time you save one.
//
// A plain file is copied as the site serves it, byte for byte, so any Content
// Credentials inside survive. A stream is fetched piece by piece and joined
// into one MP4 without re-encoding, with the page's address and the date
// written in the file. Both go to disk as they arrive (the extension's private
// file system), so a two-hour hearing doesn't have to fit in memory.
import { ALL_FORMATS, BlobSource, Conversion, HLS_FORMATS, Input, Mp4OutputFormat, Output, StreamTarget, UrlSource } from 'mediabunny';
import { dashToHls, isManifest, isPlaylist, manifestKind, matchStreams, mediaFacts, oneVariant, parseMaster } from '../shared/video.js';

const DIR = 'videos';
const jobs = new Map(); // job -> { stop, name }
const fail = (kind, message) => Object.assign(new Error(message), { kind });
const PROTECTED = 'This video is protected (DRM), so it can’t be saved.';
const LIVE = 'This is live, so there’s no finished file to save yet.';

async function folder() {
  return (await navigator.storage.getDirectory()).getDirectoryHandle(DIR, { create: true });
}
// Leftovers from a save that Chrome closed in the middle of.
const swept = folder().then(async (dir) => {
  for await (const name of dir.keys()) if (!jobs.has(name)) await dir.removeEntry(name).catch(() => {});
}).catch(() => {});

export async function videoClear({ job }) {
  jobs.delete(job);
  await (await folder()).removeEntry(job).catch(() => {});
}
export async function videoCancel({ job }) {
  jobs.get(job)?.stop.abort();
}

// Many sites only answer when the request says it comes from their own page.
// The worker sets that for each server, before the first request to it.
function fetcher(job, signal) {
  const ready = new Map();
  return async (url, init = {}) => {
    const { host, protocol } = new URL(url);
    if (!/^https?:$/.test(protocol)) throw fail('bad', 'That isn’t a web address.');
    const known = (h) => {
      if (!ready.has(h)) ready.set(h, chrome.runtime.sendMessage({ type: 'videoHost', job, host: h }));
      return ready.get(h);
    };
    await known(host);
    const ask = () => fetch(url, { credentials: 'include', ...init, signal: init.signal ? AbortSignal.any([signal, init.signal]) : signal });
    const res = await ask();
    // Passed along to a server that also wants to know the page, and refused.
    const landed = res.redirected ? new URL(res.url).host : host;
    if (res.status !== 403 || ready.has(landed)) return res;
    await known(landed);
    return ask();
  };
}

async function text(get, url) {
  const res = await get(url);
  if (!res.ok) throw fail('http', `The site refused the video (HTTP ${res.status}).`);
  return { body: await res.text(), url: res.url || url, type: res.headers.get('content-type') ?? '' };
}

// ---- Plain files ---------------------------------------------------------------

async function probe(get, url) {
  try {
    const stop = new AbortController();
    const res = await get(url, { headers: { range: 'bytes=0-1023' }, signal: stop.signal });
    const type = (res.headers.get('content-type') ?? '').toLowerCase();
    const size = Number(res.headers.get('content-range')?.split('/')[1]) || (res.status === 200 ? Number(res.headers.get('content-length')) : 0) || 0;
    stop.abort();
    if (!res.ok) return { url, status: res.status };
    if (manifestKind(url, type)) return { url, manifest: true };
    if (!/^video\/|octet-stream|^application\/mp4/.test(type) && !(!type && /\.(mp4|m4v|mov|webm)(\?|$)/i.test(url))) return { url, status: res.status };
    return { url, size, ok: true, ext: /webm/.test(type) || (/octet/.test(type) && /\.webm(\?|$)/i.test(url)) ? 'webm' : /quicktime/.test(type) ? 'mov' : 'mp4' };
  } catch {
    return { url };
  }
}

async function copyFile(get, { url, size }, handle, tell) {
  const out = await handle.createWritable();
  let at = 0;
  let total = size;
  try {
    for (let tries = 0; ; ) {
      try {
        const res = await get(url, at ? { headers: { range: `bytes=${at}-` } } : {});
        if (!res.ok) throw fail('http', `The site refused the video (HTTP ${res.status}).`);
        if (at && res.status !== 206) {
          // No picking up where it left off here; start over.
          at = 0;
          await out.truncate(0);
        }
        total ||= at + (Number(res.headers.get('content-length')) || 0);
        for (const reader = res.body.getReader(); ; ) {
          const { done, value } = await reader.read();
          if (done) break;
          await out.write({ type: 'write', position: at, data: value });
          at += value.length;
          tries = 0;
          tell(total ? at / total : null, at);
        }
        if (total && at < total) throw new Error('cut short');
        break;
      } catch (error) {
        if (error.name === 'AbortError' || error.kind === 'http' || ++tries > 4) throw error;
        await new Promise((r) => setTimeout(r, 700 * tries));
      }
    }
    await out.close();
  } catch (error) {
    await out.abort().catch(() => {});
    throw error;
  }
}

// ---- Streams ---------------------------------------------------------------------

// Reads a playlist far enough to know its length and whether it can be saved.
async function readStream(get, url) {
  const got = await text(get, url);
  if (isPlaylist(got.body)) {
    const master = parseMaster(got.body, got.url);
    if (!master.variants.length) return { url, ...mediaFacts(got.body), root: got.url, playlists: {} };
    const one = oneVariant(master);
    if (!one) return null;
    const facts = mediaFacts((await text(get, one.video)).body);
    return { url, ...facts, drm: facts.drm || master.drm, master: one.text, plain: oneVariant(master, { codecs: false }).text, height: one.height, children: [...master.variants, ...master.audio].map((v) => v.url), playlists: {} };
  }
  const dash = dashToHls(got.body, got.url);
  return dash && { url, ...dash };
}

const MASTER = 'https://scout.invalid/master.m3u8';
async function joinStream(get, stream, handle, { tags, tell, signal }) {
  let refused = null;
  const answer = { ...stream.playlists };
  const fetchFn = async (input, init) => {
    const url = typeof input === 'string' || input instanceof URL ? String(input) : input.url;
    if (answer[url]) return new Response(answer[url], { headers: { 'content-type': 'application/vnd.apple.mpegurl' } });
    const res = await get(url, init);
    if (!res.ok) refused = res.status;
    return res;
  };
  const open = () => new Input({
    source: new UrlSource(stream.master ? MASTER : stream.root, { fetchFn, getRetryDelay: (n) => (n >= 4 || signal.aborted || [401, 403, 404, 410].includes(refused) ? null : 0.7 * (n + 1)), parallelism: 4, handleUnhandledError: () => {} }),
    formats: HLS_FORMATS,
  });
  const build = async () => {
    const input = open();
    const writable = await handle.createWritable();
    const output = new Output({ format: new Mp4OutputFormat(), target: new StreamTarget(writable, { chunked: true }) });
    try {
      const conversion = await Conversion.init({ input, output, tags, showWarnings: false });
      const lost = conversion.discardedTracks.filter((d) => d.reason !== 'discarded_by_user');
      if (!conversion.isValid || !conversion.utilizedTracks.some((t) => t.isVideoTrack())) throw fail('format', 'Scout found the video but can’t read its format.');
      if (lost.some((d) => d.track.isAudioTrack())) throw fail('format', 'Scout can’t read this video’s sound, so it didn’t save a silent copy.');
      return { input, conversion, writable };
    } catch (error) {
      input.dispose();
      await writable.abort().catch(() => {});
      throw error;
    }
  };
  if (stream.master) answer[MASTER] = stream.master;
  let run;
  try {
    run = await build();
  } catch (error) {
    // Some sites list a codec their files don't have. Read the files instead.
    if (!stream.plain || signal.aborted || refused) throw refused ? fail('http', `The site refused the video (HTTP ${refused}).`) : error;
    answer[MASTER] = stream.plain;
    run = await build();
  }
  const { input, conversion, writable } = run;
  const stop = () => conversion.cancel().catch(() => {});
  signal.addEventListener('abort', stop, { once: true });
  conversion.onProgress = (p) => tell(p, 0);
  try {
    await conversion.execute();
  } catch (error) {
    await writable.abort().catch(() => {});
    if (refused && !signal.aborted) throw fail('http', `The site stopped sending the video (HTTP ${refused}).`);
    throw error;
  } finally {
    signal.removeEventListener('abort', stop);
    input.dispose();
  }
}

// ---- One save ---------------------------------------------------------------------

async function choose(get, video, streams) {
  const direct = [...new Set([...video.site, ...[video.src, ...video.sources].filter(Boolean)])];
  const files = await Promise.all(direct.filter((u) => !isManifest(u)).slice(0, 12).map((u) => probe(get, u)));
  const good = files.filter((f) => f.ok);
  // The site's own data lists its best file first. Otherwise the biggest,
  // and an MP4 ahead of a WebM, which QuickTime doesn't open.
  const file = good.find((f) => video.site.includes(f.url)) ?? good.sort((a, b) => (a.ext === 'webm') - (b.ext === 'webm') || b.size - a.size)[0];
  if (file) return { file };

  const exact = [...direct.filter(isManifest), ...files.filter((f) => f.manifest).map((f) => f.url)];
  const urls = exact.length ? exact : [...new Set(streams)].reverse().slice(0, 14);
  const read = (await Promise.all(urls.map((u) => readStream(get, u).catch(() => null)))).filter(Boolean);
  const children = new Set(read.flatMap((s) => s.children ?? []));
  const whole = read.filter((s) => !children.has(s.url));
  const matches = exact.length ? whole : matchStreams(whole, video);
  const open = matches.filter((s) => !s.drm && !s.live);
  if (open.length) return { streams: open.sort((a, b) => Boolean(b.master) - Boolean(a.master) || (b.height ?? 0) - (a.height ?? 0)) };
  if (matches.some((s) => s.drm)) throw fail('drm', PROTECTED);
  if (video.live || matches.some((s) => s.live)) throw fail('live', LIVE);
  const refused = files.find((f) => f.status >= 400);
  throw fail('notfound', refused ? `The site refused the video (HTTP ${refused.status}).` : 'Scout couldn’t find this video’s file.');
}

// Opens what was saved, so "Saved" means a video that plays through.
async function check(file, expected) {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error('no picture');
    const duration = await input.computeDuration();
    if (expected > 5 && duration < expected * 0.97) throw fail('short', `Only ${Math.round(duration)} of ${Math.round(expected)} seconds came through, so Scout didn’t keep it.`);
    return { duration, height: await track.getDisplayHeight(), width: await track.getDisplayWidth() };
  } catch (error) {
    if (error.kind) throw error;
    throw fail('format', 'What the site sent isn’t a video Scout can open.');
  } finally {
    input.dispose();
  }
}

export async function videoStart({ job, video, streams, tags }) {
  await swept;
  const stop = new AbortController();
  jobs.set(job, { stop });
  const get = fetcher(job, stop.signal);
  let last = 0;
  const tell = (part, bytes) => {
    if (Date.now() - last < 700) return;
    last = Date.now();
    chrome.runtime.sendMessage({ type: 'videoProgress', job, part, bytes }).catch(() => {});
  };
  try {
    const chosen = await choose(get, video, streams);
    const handle = await (await folder()).getFileHandle(job, { create: true });
    // Finding it is quick and its errors matter to the click; saving isn't.
    run().catch(() => {});
    return { found: chosen.file ? 'file' : 'stream' };

    async function run() {
      try {
        let ext = 'mp4';
        let expected = 0;
        if (chosen.file) {
          ext = chosen.file.ext;
          expected = video.site.length ? 0 : video.duration;
          await copyFile(get, chosen.file, handle, tell);
        } else {
          for (const [i, stream] of chosen.streams.entries()) {
            expected = stream.duration;
            try {
              await joinStream(get, stream, handle, { tags: { title: tags.title, comment: tags.comment, date: new Date(tags.date) }, tell, signal: stop.signal });
              break;
            } catch (error) {
              if (stop.signal.aborted || i === chosen.streams.length - 1) throw error;
            }
          }
        }
        const file = await handle.getFile();
        const facts = await check(file, expected);
        // Without a type, Chrome guesses one from the bytes and renames the file.
        const url = URL.createObjectURL(file.slice(0, file.size, { webm: 'video/webm', mov: 'video/quicktime' }[ext] ?? 'video/mp4'));
        await chrome.runtime.sendMessage({ type: 'videoReady', job, url, ext, size: file.size, ...facts });
      } catch (error) {
        const cancelled = stop.signal.aborted;
        await videoClear({ job });
        chrome.runtime.sendMessage({ type: 'videoFailed', job, cancelled, kind: error.kind ?? 'unknown', error: error.kind ? error.message : /quota|space/i.test(`${error.name} ${error.message}`) ? 'There isn’t enough disk space.' : 'The download broke off. Try again.', detail: String(error?.message ?? error).slice(0, 300) }).catch(() => {});
      }
    }
  } catch (error) {
    jobs.delete(job);
    if (stop.signal.aborted) throw fail('cancelled', 'Cancelled.');
    throw error;
  }
}
