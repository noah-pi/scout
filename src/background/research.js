// Research tools: the work five more single-purpose extensions used to do.
//   Citation snapper  (ZoteroBib, MyBib)          cite.js, here
//   Wayback one-click (Wayback Machine)           wayback.js, here
//   Transcript pull   (YouTube transcript tools)  transcript.js, here, src/transcript/
//   Element zapper    (uBO's zapper, Zap Element) src/content/zap.js, calm.js applies saved zaps
//   Clean links       (ClearURLs, Neat URL)       cleanurl.js, rules/clean-urls.json, guard.js, main-world.js
// Cookie banners (Consent-O-Matic) are the Doorman's job in service-worker.js;
// this adds the general "reject all" rule for banners no site rule knows.
import { savedPostFor } from './origin.js';
import { addReceipt, cached, updateTab } from './store.js';
import { addSpend, getSettings } from './settings.js';
import { offscreen } from './escalate.js';
import { logActivity, count } from './activity.js';
import { currentGuards } from './guards.js';
import { costOf } from '../shared/assessment.js';
import { itemFromMeta, mergeCsl, normalizeDate, normalizeItem } from '../shared/cite.js';
import { makeCleaner } from '../shared/cleanurl.js';
import { ARCHIVE, archiveLinks, parseAvailable, parseCdx, parseSparkline, askable, rescuable, tsToIso } from '../shared/wayback.js';
import { findQuote, forModel, parseGetTranscript, parseJson3, parseStamp, parseTimedtextXml, parseVtt } from '../shared/transcript.js';

const DAY = 86_400_000;
const loadJson = (path) => fetch(chrome.runtime.getURL(path)).then((res) => res.json());
// Test hooks: the e2e tests serve the archive and doi.org locally.
const bases = async () => {
  const { archiveBase, doiBase } = await chrome.storage.local.get(['archiveBase', 'doiBase']);
  return { archive: archiveBase || ARCHIVE, doi: doiBase || 'https://doi.org' };
};
const everyday = async () => (await chrome.storage.local.get('shields')).shields?.everyday ?? {};
const today = () => normalizeDate(new Date().toISOString());

// ---- Clean links ---------------------------------------------------------------

let cleaner = null;
const getCleaner = () => (cleaner ??= loadJson('data/clearurls.json').then(makeCleaner));

export async function cleanLink(href, { short = false } = {}) {
  const clean = await getCleaner();
  return clean(href, { referral: Boolean(currentGuards().stripAffiliate), short });
}

// Writes text to the clipboard from inside the tab you right-clicked in. The
// worker has no clipboard; the page's isolated world, with Scout's
// clipboardWrite permission, does.
async function copyInTab(tabId, frameId, text) {
  await chrome.scripting.executeScript({
    target: { tabId, frameIds: [frameId ?? 0] },
    args: [text],
    func: (value) => {
      const area = document.createElement('textarea');
      area.value = value;
      area.style.cssText = 'position:fixed;top:-1000px;opacity:0';
      document.documentElement.append(area);
      area.select();
      document.execCommand('copy');
      area.remove();
    },
  });
}

// ---- Citations -------------------------------------------------------------------

// Runs in the page's main world (so it can ask YouTube's player what it's
// playing, and where). Reads what the page says about itself: Highwire Press
// tags (Google Scholar's), Dublin Core, Open Graph, schema.org JSON-LD, and
// the byline and time elements a reader sees.
export function readCiteMeta() {
  const metas = {};
  for (const m of document.querySelectorAll('meta[name], meta[property], meta[itemprop]')) {
    const key = (m.getAttribute('name') || m.getAttribute('property') || m.getAttribute('itemprop') || '').toLowerCase();
    const value = m.getAttribute('content')?.trim();
    if (key && value) (metas[key] ??= []).push(value.slice(0, 500));
  }
  const one = (k) => metas[k]?.[0] ?? '';
  const many = (k) => (metas[k] ?? []).filter((v) => !/^https?:/.test(v));
  const ld = [];
  const pick = (o) => ({ '@type': o['@type'], headline: o.headline, name: o.name, author: o.author, publisher: o.publisher, datePublished: o.datePublished, dateModified: o.dateModified, uploadDate: o.uploadDate });
  const walk = (o, depth = 0) => {
    if (!o || typeof o !== 'object' || depth > 4 || ld.length > 12) return;
    if (Array.isArray(o)) return o.forEach((x) => walk(x, depth + 1));
    if (o['@type']) ld.push(pick(o));
    if (o['@graph']) walk(o['@graph'], depth + 1);
    if (o.mainEntity) walk(o.mainEntity, depth + 1);
  };
  for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      walk(JSON.parse(s.textContent));
    } catch {}
  }
  let youtube = null;
  if (/(^|\.)youtube\.com$/.test(location.hostname)) {
    const player = document.querySelector('#movie_player');
    const pr = player?.getPlayerResponse?.() ?? window.ytInitialPlayerResponse;
    const vd = pr?.videoDetails;
    const mf = pr?.microformat?.playerMicroformatRenderer ?? {};
    if (vd?.videoId) {
      const at = Math.floor(player?.getCurrentTime?.() ?? 0);
      youtube = { id: vd.videoId, title: vd.title, channel: vd.author, published: mf.publishDate || mf.uploadDate || '', length: Number(vd.lengthSeconds) || 0, at: at > 5 ? at : 0 };
    }
  }
  const byline = document.querySelector('[rel="author"], [itemprop="author"] [itemprop="name"], [itemprop="author"], .byline, [class*="byline" i], [data-testid*="byline" i]')?.textContent?.replace(/\s+/g, ' ').trim().slice(0, 200) ?? '';
  return {
    highwire: {
      title: one('citation_title'),
      authors: metas.citation_author ?? [],
      date: one('citation_publication_date') || one('citation_date') || one('citation_cover_date'),
      online_date: one('citation_online_date'),
      journal_title: one('citation_journal_title') || one('citation_conference_title') || one('citation_inbook_title'),
      volume: one('citation_volume'),
      issue: one('citation_issue'),
      firstpage: one('citation_firstpage'),
      lastpage: one('citation_lastpage'),
      doi: one('citation_doi'),
      publisher: one('citation_publisher'),
    },
    dc: { title: one('dc.title') || one('dcterms.title'), creator: many('dc.creator').length ? many('dc.creator') : many('dcterms.creator'), date: one('dc.date') || one('dcterms.date') || one('dcterms.issued'), publisher: one('dc.publisher') || one('dcterms.publisher'), identifier: one('dc.identifier') },
    og: { title: one('og:title'), site_name: one('og:site_name') || one('application-name'), type: one('og:type') },
    meta: { author: many('author'), 'article:author': many('article:author'), 'article:published_time': one('article:published_time') || one('og:article:published_time'), 'parsely-author': many('parsely-author'), 'sailthru.author': one('sailthru.author'), byl: one('byl'), date: one('date') || one('pubdate') || one('publish-date') || one('datepublished') || one('article.published'), 'parsely-pub-date': one('parsely-pub-date') },
    ld,
    byline,
    time: document.querySelector('article time[datetime], main time[datetime], time[datetime]')?.getAttribute('datetime') ?? '',
    title: document.title,
    h1: document.querySelector('h1')?.textContent?.replace(/\s+/g, ' ').trim().slice(0, 300) ?? '',
    youtube,
  };
}

async function doiRecord(doi) {
  const { doi: base } = await bases();
  return cached(`doi:${doi.toLowerCase()}`, 30 * DAY, async () => {
    const res = await fetch(`${base}/${encodeURI(doi)}`, { credentials: 'omit', headers: { accept: 'application/vnd.citationstyles.csl+json' } });
    if (!res.ok) throw new Error(`doi.org answered ${res.status}`);
    await addReceipt({ service: new URL(base).hostname, sent: `the DOI ${doi}`, reason: 'Citation: the publisher’s record' });
    return res.json();
  });
}

async function citeItem(tabId) {
  const tab = await chrome.tabs.get(tabId);
  if (!/^https?:/.test(tab.url ?? '')) throw new Error('Only web pages can be cited.');
  const [{ result: meta }] = await chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', func: readCiteMeta });
  const url = meta?.youtube ? `https://www.youtube.com/watch?v=${meta.youtube.id}` : (await cleanLink(tab.url)).url;
  let item = itemFromMeta(meta, { url, accessed: today() });
  if (item.doi) item = mergeCsl(item, await doiRecord(item.doi).catch(() => null));
  return item;
}

// A fresh copy from Save Page Now, or the newest existing one when the
// archive is slow or refuses (it rate-limits, and some sites block it).
async function archiveNow(url) {
  const { archive } = await bases();
  let archived = null;
  let fresh = false;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 45_000);
    const res = await fetch(`${archive}/save/${url}`, { credentials: 'omit', signal: ctrl.signal });
    clearTimeout(timer);
    if (res.ok && /\/web\/\d{14}/.test(res.url)) {
      archived = res.url.replace(/^http:\/\//, 'https://');
      fresh = true;
    }
  } catch {}
  if (!archived) {
    const res = await fetch(`${archive}/wayback/available?url=${encodeURIComponent(url)}`, { credentials: 'omit' }).catch(() => null);
    archived = parseAvailable(await res?.json().catch(() => null))?.url ?? null;
  }
  await addReceipt({ service: new URL(archive).hostname, sent: url, reason: 'Archive the page' });
  if (fresh) cachedInfo.delete(url);
  return { archived, fresh };
}

// ---- Wayback ---------------------------------------------------------------------

const cachedInfo = new Map(); // url -> { at, info }, for this worker's life

async function waybackInfo(url) {
  const hit = cachedInfo.get(url);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.info;
  const { archive } = await bases();
  let info = null;
  try {
    const res = await fetch(`${archive}/__wb/sparkline?output=json&collapse=digest&url=${encodeURIComponent(url)}`, { credentials: 'omit' });
    if (res.ok) info = parseSparkline(await res.json());
  } catch {}
  if (!info) {
    // The documented CDX API, for the first and the latest copy.
    const q = (extra) => fetch(`${archive}/cdx/search/cdx?url=${encodeURIComponent(url)}&output=json&fl=timestamp,original,statuscode${extra}`, { credentials: 'omit' }).then((r) => (r.ok ? r.json() : [])).then(parseCdx).catch(() => []);
    const [[first], latest] = await Promise.all([q('&limit=1'), q('&limit=-1&fastLatest=true')]);
    const last = latest.at(-1);
    info = first ? { found: true, first: first.timestamp, last: last?.timestamp ?? first.timestamp, firstAt: tsToIso(first.timestamp), lastAt: tsToIso(last?.timestamp ?? first.timestamp), versions: null } : { found: false };
  }
  await addReceipt({ service: new URL(archive).hostname, sent: url, reason: 'Archive history of a page' });
  info = { ...info, url, links: archiveLinks(url, ARCHIVE) };
  cachedInfo.set(url, { at: Date.now(), info });
  return info;
}

// A page that's gone: offer the archive's copy. On the page for an HTTP
// error; as a notification when Chrome shows its own error page, which
// extensions can't draw on.
const rescued = new Map(); // tabId -> url already offered
async function rescue(tabId, dead, status) {
  if (!currentGuards().waybackRescue || !rescuable(dead, status) || rescued.get(tabId) === dead) return;
  rescued.set(tabId, dead);
  const url = askable((await cleanLink(dead)).url);
  if (!url) return;
  const { archive } = await bases();
  const res = await fetch(`${archive}/wayback/available?url=${encodeURIComponent(url)}`, { credentials: 'omit' }).catch(() => null);
  const copy = parseAvailable(await res?.json().catch(() => null));
  await addReceipt({ service: new URL(archive).hostname, sent: url, reason: `Dead page (${status}): looking for an archived copy` });
  if (!copy) return;
  await updateTab(tabId, (s) => ({ ...s, rescue: { url, status: String(status), copy } })).catch(() => {});
  const when = new Date(copy.at).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
  logActivity({ kind: 'wayback', host: safeHost(url), text: `A page was gone (${status}); the Internet Archive has a copy from ${when}.` });
  if (typeof status === 'number') {
    await chrome.scripting.executeScript({ target: { tabId }, func: showRescueBar, args: [copy.url, when, String(status)] }).catch(() => notifyRescue(tabId, copy, when, status));
  } else notifyRescue(tabId, copy, when, status);
}
const safeHost = (url) => {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
};
function notifyRescue(tabId, copy, when, status) {
  chrome.notifications.create(`scout-wb-${tabId}-${Date.now()}`, {
    type: 'basic',
    iconUrl: 'icons/icon-128.png',
    title: 'This page is gone, but archived',
    message: `The Internet Archive has a copy from ${when}.`,
    contextMessage: `${safeHost(copy.url.replace(/^.*?\/web\/\d+\//, ''))} · ${String(status).replace(/^net::/, '')}`,
    buttons: [{ title: 'Open the archived copy' }],
  });
  pendingRescue.set(tabId, copy.url);
}
const pendingRescue = new Map();

// Drawn in the page, in its own shadow root so the page's CSS can't reach it.
// Colors are variables at the top, for the shared tokens to replace.
function showRescueBar(href, when, status) {
  if (document.querySelector('scout-rescue')) return;
  const host = document.createElement('scout-rescue');
  host.style.cssText = 'all: initial; position: fixed; z-index: 2147483646; left: 50%; top: 14px; transform: translateX(-50%);';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>
    :host { --scout-paper: #fff; --scout-ink: #1d1d1f; --scout-line: #e6e6eb; --scout-quiet: #78787d; --scout-accent: #1f6b45; }
    .bar { display: flex; align-items: center; gap: 12px; padding: 10px 12px 10px 14px; border-radius: 14px; background: var(--scout-paper);
      color: var(--scout-ink); border: 1px solid var(--scout-line); box-shadow: 0 10px 30px -12px rgba(0,0,0,.3);
      font: 13px/1.4 -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; }
    b { font-weight: 650; } small { color: var(--scout-quiet); display: block; }
    a { background: var(--scout-ink); color: var(--scout-paper); text-decoration: none; padding: 6px 11px; border-radius: 9px; font-weight: 600; white-space: nowrap; }
    button { all: unset; cursor: pointer; color: var(--scout-quiet); padding: 2px 6px; font-size: 16px; }
  </style><div class="bar" role="status"><div><b>This page is gone (${status}).</b><small>The Internet Archive has a copy from ${when}.</small></div><a></a><button type="button" aria-label="Dismiss">×</button></div>`;
  const a = root.querySelector('a');
  a.href = href;
  a.textContent = 'Open archived copy';
  root.querySelector('button').onclick = () => host.remove();
  document.documentElement.append(host);
}

// ---- Transcripts -----------------------------------------------------------------

// Runs in the page's main world, where YouTube's player and its session
// are. Tries, in order: YouTube's own transcript (the same request its
// "Show transcript" button makes), the caption file the player itself
// fetched (YouTube now signs those with a token only its player can make,
// so Scout reuses the player's own request, turning captions on for a moment
// if they were off), the caption file without a token, and last, the
// transcript panel on the page. On other sites: <track> caption files, or
// the cues the browser already holds.
export async function readTranscriptSource(params, lang) {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const notes = [];
  if (/(^|\.)youtube\.com$/.test(location.hostname)) {
    const player = document.querySelector('#movie_player');
    const pr = player?.getPlayerResponse?.() ?? window.ytInitialPlayerResponse;
    const vd = pr?.videoDetails ?? {};
    const id = vd.videoId ?? new URL(location.href).searchParams.get('v') ?? location.pathname.match(/\/(?:shorts|live|embed)\/([\w-]{11})/)?.[1];
    if (!id) return { error: 'Open a YouTube video first.' };
    const mf = pr?.microformat?.playerMicroformatRenderer ?? {};
    const out = {
      kind: 'youtube',
      video: { kind: 'youtube', id, title: vd.title ?? document.title.replace(/ - YouTube$/, ''), channel: vd.author ?? mf.ownerChannelName ?? '', published: (mf.publishDate || mf.uploadDate || '').slice(0, 10), length: Number(vd.lengthSeconds) || 0, url: `https://www.youtube.com/watch?v=${id}` },
      tracks: (pr?.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? []).map((t) => ({ baseUrl: t.baseUrl, lang: t.languageCode, name: t.name?.simpleText ?? (t.name?.runs ?? []).map((r) => r.text).join('') ?? t.languageCode, auto: t.kind === 'asr' })),
    };
    const cfg = (k) => window.ytcfg?.get?.(k);

    // 1. get_transcript
    try {
      let p = params;
      if (!p) {
        const find = (text) => text.match(/"getTranscriptEndpoint":\{"params":"([^"]+)"/)?.[1];
        const initial = window.ytInitialData;
        if (initial?.currentVideoEndpoint?.watchEndpoint?.videoId === id) p = find(JSON.stringify(initial));
        if (!p) p = find(await (await fetch(`/watch?v=${id}`, { credentials: 'include' })).text());
      }
      if (p) {
        const headers = { 'content-type': 'application/json', 'x-youtube-client-name': String(cfg('INNERTUBE_CONTEXT_CLIENT_NAME') ?? 1), 'x-youtube-client-version': String(cfg('INNERTUBE_CLIENT_VERSION') ?? '') };
        const sapisid = document.cookie.match(/(?:^|;\s*)(?:SAPISID|__Secure-3PAPISID)=([^;]+)/)?.[1];
        if (sapisid) {
          const ts = Math.floor(Date.now() / 1000);
          const digest = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(`${ts} ${sapisid} ${location.origin}`));
          headers.authorization = `SAPISIDHASH ${ts}_${[...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
          headers['x-origin'] = location.origin;
        }
        const key = cfg('INNERTUBE_API_KEY');
        const context = cfg('INNERTUBE_CONTEXT') ?? { client: { clientName: 'WEB', clientVersion: cfg('INNERTUBE_CLIENT_VERSION') ?? '2.20261201.00.00', hl: 'en' } };
        const res = await fetch(`/youtubei/v1/get_transcript?prettyPrint=false${key ? `&key=${key}` : ''}`, { method: 'POST', credentials: 'include', headers, body: JSON.stringify({ context, params: p }) });
        if (res.ok) {
          const raw = await res.json();
          if (JSON.stringify(raw).includes('transcriptSegmentRenderer')) return { ...out, method: 'transcript', raw };
          notes.push('YouTube’s transcript came back empty');
        } else notes.push(`YouTube’s transcript answered ${res.status}`);
      } else notes.push('this video has no YouTube transcript');
    } catch (e) {
      notes.push(`YouTube’s transcript failed (${e?.message ?? e})`);
    }

    // 2. The caption file the player fetched, with its token.
    const signed = () => performance.getEntriesByType('resource').map((e) => e.name).reverse().find((n) => n.includes('/api/timedtext') && n.includes(`v=${id}`) && n.includes('pot='));
    let url = signed();
    if (!url && out.tracks.length && player) {
      const was = player.isSubtitlesOn?.() ?? null;
      try {
        if (player.toggleSubtitlesOn) player.toggleSubtitlesOn();
        else player.toggleSubtitles?.();
        for (let i = 0; i < 30 && !url; i++) {
          await wait(100);
          url = signed();
        }
      } finally {
        if (was === false) {
          if (player.toggleSubtitlesOff) player.toggleSubtitlesOff();
          else player.toggleSubtitles?.();
        }
      }
    }
    const tryFetch = async (href, method) => {
      try {
        const u = new URL(href, location.href);
        u.searchParams.set('fmt', 'json3');
        if (lang) {
          const track = out.tracks.find((t) => t.lang === lang);
          if (track) {
            u.searchParams.set('lang', lang);
            if (track.auto) u.searchParams.set('kind', 'asr');
            else u.searchParams.delete('kind');
          } else u.searchParams.set('tlang', lang);
        }
        const text = await (await fetch(u, { credentials: 'include' })).text();
        if (text.trim()) return { ...out, method, lang: u.searchParams.get('lang'), auto: u.searchParams.get('kind') === 'asr', json3: text.trim().startsWith('{') ? JSON.parse(text) : null, xml: text.trim().startsWith('<') ? text : null };
      } catch {}
      return null;
    };
    if (url) {
      const got = await tryFetch(url, 'captions');
      if (got) return got;
    }
    // 3. The caption file without a token (older videos and some regions).
    const preferred = out.tracks.find((t) => t.lang === lang) ?? out.tracks.find((t) => !t.auto) ?? out.tracks[0];
    if (preferred?.baseUrl) {
      const got = await tryFetch(preferred.baseUrl, 'captions');
      if (got) return { ...got, lang: preferred.lang, auto: preferred.auto };
    }

    // 4. The transcript panel, read off the page.
    const rows = () => [...document.querySelectorAll('ytd-transcript-segment-renderer, transcript-segment-view-model')];
    if (!rows().length) {
      document.querySelector('ytd-video-description-transcript-section-renderer button, button[aria-label*="transcript" i]')?.click();
      for (let i = 0; i < 50 && !rows().length; i++) await wait(100);
    }
    const dom = rows().map((el) => ({ t: el.querySelector('.segment-timestamp, [class*="timestamp"]')?.textContent?.trim(), text: el.querySelector('.segment-text, [class*="segment-text"], span[role="text"]')?.textContent?.trim() ?? el.textContent.trim() }));
    if (dom.length) return { ...out, method: 'panel', dom };
    return { ...out, error: out.tracks.length ? `YouTube wouldn't hand over the captions (${notes.join('; ')}).` : 'This video has no captions or transcript.' };
  }

  const media = [...document.querySelectorAll('video, audio')].sort((a, b) => (b.duration || 0) - (a.duration || 0))[0];
  if (!media) return { error: 'There’s no video or audio on this page. (A player inside a frame from another site, like an embedded Vimeo, needs its own page.)' };
  const video = { kind: 'media', title: document.title, channel: location.hostname.replace(/^www\./, ''), url: location.href.split('#')[0], length: Number.isFinite(media.duration) ? media.duration : 0 };
  const files = [...media.querySelectorAll('track[src]')].filter((t) => /^(subtitles|captions|)$/.test(t.kind || ''));
  const tracks = files.map((t) => ({ lang: t.srclang || '', name: t.label || t.srclang || 'Captions', src: t.src }));
  const pickFile = files.find((t) => t.srclang === lang) ?? files.find((t) => t.default) ?? files[0];
  if (pickFile) {
    try {
      const text = await (await fetch(pickFile.src, { credentials: 'include' })).text();
      if (text.includes('-->')) return { kind: 'media', video, tracks, method: 'track', lang: pickFile.srclang, vtt: text };
    } catch {}
  }
  for (const tt of media.textTracks ?? []) {
    if (!['subtitles', 'captions'].includes(tt.kind)) continue;
    const before = tt.mode;
    if (tt.mode === 'disabled') tt.mode = 'hidden';
    for (let i = 0; i < 20 && !tt.cues?.length; i++) await wait(100);
    const cues = [...(tt.cues ?? [])].map((c) => ({ start: c.startTime, end: c.endTime, text: (c.text ?? '').replace(/<[^>]+>/g, ' ').trim() })).filter((c) => c.text);
    tt.mode = before;
    if (cues.length) return { kind: 'media', video, tracks: [{ lang: tt.language, name: tt.label || tt.language }], method: 'cues', lang: tt.language, cues };
  }
  return { error: 'This video has no captions Scout can read.' };
}

function parseSource(src) {
  if (src.method === 'transcript') return parseGetTranscript(src.raw);
  if (src.method === 'captions') return { segments: src.json3 ? parseJson3(src.json3) : parseTimedtextXml(src.xml), chapters: [], languages: [] };
  if (src.method === 'panel') {
    const segments = src.dom.map((r) => ({ start: parseStamp(r.t) ?? 0, end: 0, text: String(r.text ?? '').replace(/\s+/g, ' ').trim() })).filter((s) => s.text);
    segments.forEach((s, i) => (s.end = segments[i + 1]?.start ?? s.start + 4));
    return { segments, chapters: [], languages: [] };
  }
  if (src.method === 'track') return { segments: parseVtt(src.vtt), chapters: [], languages: [] };
  if (src.method === 'cues') return { segments: src.cues, chapters: [], languages: [] };
  return { segments: [], chapters: [], languages: [] };
}

async function transcript({ tabId, params, lang, quiet }) {
  const [{ result: src }] = await chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', func: readTranscriptSource, args: [params ?? null, lang ?? null] });
  if (!src || src.error) throw new Error(src?.error ?? 'Couldn’t read this page.');
  const parsed = parseSource(src);
  if (!parsed.segments.length) throw new Error('The captions came back empty.');
  const languages = parsed.languages.length
    ? parsed.languages.map((l) => ({ name: l.name, params: l.params, selected: l.selected, auto: l.auto }))
    : (src.tracks ?? []).map((t) => ({ name: t.name + (t.auto ? ' (auto-generated)' : ''), lang: t.lang, selected: t.lang === src.lang, auto: Boolean(t.auto) }));
  const auto = parsed.languages.find((l) => l.selected)?.auto ?? Boolean(src.auto) ?? false;
  const methodName = { transcript: 'YouTube’s transcript', captions: 'the caption file', panel: 'the transcript panel', track: 'the page’s caption file', cues: 'the player’s captions' }[src.method];
  if (!quiet) logActivity({ kind: 'transcript', host: safeHost(src.video.url), text: `Pulled the transcript of “${String(src.video.title).slice(0, 70)}” (${parsed.segments.length} lines, from ${methodName}).` });
  return { video: src.video, segments: parsed.segments, chapters: parsed.chapters, languages, auto, method: src.method, methodName };
}

// Where the video is, and putting it somewhere. The page's own player when
// it has one (YouTube's ignores direct changes to its <video> while ads or
// its own state machine run), the longest <video> otherwise.
function mediaControl(seek, play) {
  const yt = document.querySelector('#movie_player');
  const media = [...document.querySelectorAll('video, audio')].sort((a, b) => (b.duration || 0) - (a.duration || 0))[0];
  if (seek != null) {
    if (yt?.seekTo) yt.seekTo(seek, true);
    else if (media) media.currentTime = seek;
    if (play) (yt?.playVideo ? yt.playVideo() : media?.play?.())?.catch?.(() => {});
  }
  const t = yt?.getCurrentTime?.() ?? media?.currentTime ?? 0;
  const paused = yt?.getPlayerState ? yt.getPlayerState() !== 1 : media?.paused ?? true;
  const id = yt?.getVideoData?.()?.video_id ?? null;
  return { t, paused, id };
}

async function summarizeTranscript({ segments, video }) {
  const text = forModel(segments);
  const context = `A transcript of “${video?.title ?? 'a video'}”${video?.channel ? ` by ${video.channel}` : ''}.`;
  const nano = await offscreen('nanoSummarize', { text: text.replace(/^\[\d[\d:]*\] /gm, ''), context }).catch(() => null);
  if (nano?.points) return { by: 'Gemini Nano, on this device', points: nano.points.split(/\n+/).map((p) => p.replace(/^[-*•]\s*/, '').trim()).filter(Boolean).map((point) => ({ point })) };

  const settings = await getSettings();
  if (!settings.apiKey) throw new Error('Gemini Nano isn’t ready on this device, and there’s no API key in Settings for Claude.');
  const model = settings.quickModel;
  const request = {
    model,
    max_tokens: 3000,
    system: 'You summarize transcripts for a journalist. Give the key moments in order: what is said or shown, not your view of it. Each moment carries its [m:ss] time from the transcript and a short verbatim quote (8 to 25 words, copied exactly) that supports it. Use only the transcript.',
    messages: [{ role: 'user', content: `${context}\n\n${text}` }],
    output_config: {
      effort: 'low',
      format: {
        type: 'json_schema',
        schema: { type: 'object', additionalProperties: false, required: ['summary', 'moments'], properties: { summary: { type: 'string' }, moments: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['time', 'point', 'quote'], properties: { time: { type: 'string' }, point: { type: 'string' }, quote: { type: 'string' } } } } } },
      },
    },
  };
  const response = await offscreen('claude', { apiKey: settings.apiKey, baseURL: settings.baseURL, request });
  const usd = costOf(model, response.usage);
  await addSpend(usd);
  await addReceipt({ service: `claude (${model})`, sent: `the transcript of “${String(video?.title ?? '').slice(0, 60)}” (${Math.round(text.length / 1000)}k characters)`, reason: 'You asked for a transcript’s key moments', usd });
  if (response.stop_reason === 'refusal') throw new Error('Claude declined to summarize this transcript.');
  const parsed = JSON.parse((response.content ?? []).filter((b) => b.type === 'text').map((b) => b.text).join(''));
  // Each quote is checked against the transcript; its time comes from where
  // the words really are, not from what the model said.
  const moments = (parsed.moments ?? []).slice(0, 15).map((m) => {
    const at = findQuote(segments, m.quote);
    return { point: String(m.point), quote: String(m.quote), t: at ?? parseStamp(m.time), verified: at != null };
  });
  return { by: `Claude (${model})`, summary: String(parsed.summary ?? ''), points: moments };
}

// The transcript opens in the side panel, beside the video, for this tab
// only. Back to Scout puts the panel back.
async function openTranscriptPanel(tabId) {
  await chrome.sidePanel.setOptions({ tabId, path: `src/transcript/transcript.html?tab=${tabId}`, enabled: true });
  await chrome.sidePanel.open({ tabId }).catch(() => {});
}

// ---- Zapper ------------------------------------------------------------------------

const ZAP_MAX = 60; // per site
const zapHost = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
};
const getZaps = async () => (await chrome.storage.local.get('zaps')).zaps ?? {};

async function startZap(tabId, fromMenu = false) {
  // The top frame only: a frame from another site is zapped whole, from its parent.
  const frameId = 0;
  await chrome.scripting.executeScript({ target: { tabId, frameIds: [frameId] }, files: ['dist/zap.js'] });
  await chrome.tabs.sendMessage(tabId, { type: 'zapStart', fromMenu }, { frameId }).catch(() => {});
}

// ---- Wiring ----------------------------------------------------------------------------

export function installResearch({ handlers }) {
  Object.assign(handlers, {
    // Clean links: asked as your pointer goes down on a link, so the clean
    // address is ready by the time the click lands.
    async cleanLink({ href }) {
      if (!currentGuards().cleanLinks) return null;
      const r = await cleanLink(String(href ?? '').slice(0, 4000));
      return r.url !== href ? r : null;
    },
    async cleanTabUrl({ tabId, url }) {
      const target = url ?? (await chrome.tabs.get(tabId)).url;
      return cleanLink(target, { short: true });
    },

    // Citations. citeItem reads the page (and doi.org for a DOI); archiving is
    // its own step so the panel can show the citation at once.
    async citeItem({ tabId }) {
      return citeItem(tabId);
    },
    async archiveUrl({ url }) {
      if (!/^https?:/.test(url ?? '')) throw new Error('Only web pages can be archived.');
      const r = await archiveNow(url);
      logActivity({ kind: 'wayback', host: safeHost(url), text: r.fresh ? 'Saved a fresh copy to the Internet Archive.' : r.archived ? 'The Internet Archive didn’t take a fresh copy; linked its newest.' : 'The Internet Archive didn’t answer.' });
      return r;
    },
    // The one-click path the Cite button has always had: cite, archive,
    // watch. Returns the item; the panel formats it in your style.
    async cite({ tabId }) {
      const item = await citeItem(tabId);
      const e = await everyday();
      let archived = null;
      if (e.citeArchive !== false) archived = (await archiveNow(item.url).catch(() => ({}))).archived ?? null;
      if (archived) item.archived = archived;
      logActivity({ kind: 'cite', host: safeHost(item.url), text: archived ? 'Archived the page and copied a citation.' : 'Copied a citation.' });
      // A video on a social platform is watched for its label, not its words.
      const watching = item.type === 'video' && !savedPostFor(item.url) ? false : await handlers.watchStory({ tabId }).then(() => true, () => false);
      return { item, archived, watching };
    },
    async citeList() {
      return (await chrome.storage.local.get('citations')).citations ?? [];
    },
    async citeAdd({ item }) {
      const list = (await chrome.storage.local.get('citations')).citations ?? [];
      const clean = { ...normalizeItem(item), added: Date.now() };
      const next = [clean, ...list.filter((c) => c.url !== clean.url)].slice(0, 500);
      await chrome.storage.local.set({ citations: next });
      return next;
    },
    async citeRemove({ url }) {
      const list = (await chrome.storage.local.get('citations')).citations ?? [];
      const next = url ? list.filter((c) => c.url !== url) : [];
      await chrome.storage.local.set({ citations: next });
      return next;
    },

    // Wayback.
    async waybackInfo({ tabId, url }) {
      const target = url ?? (await chrome.tabs.get(tabId)).url;
      if (!/^https?:/.test(target ?? '')) throw new Error('Only web pages are archived.');
      return waybackInfo(target.split('#')[0]);
    },

    // Transcripts.
    transcript: (args) => transcript(args),
    async mediaTime({ tabId, seek, play }) {
      const [{ result }] = await chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', func: mediaControl, args: [seek ?? null, Boolean(play)] });
      return result;
    },
    summarizeTranscript: (args) => summarizeTranscript(args),
    async openTranscript({ tabId }) {
      await openTranscriptPanel(tabId);
      return true;
    },
    // The chips Scout shows on a page (src/content/chips.js). Each acts on the
    // tab that asked, and only on a click there.
    async pageChip({ tool, href }, sender) {
      const tabId = sender?.tab?.id;
      if (tabId == null || sender.frameId !== 0) throw new Error('Not from a page.');
      if (tool === 'clean') {
        const r = await cleanLink(String(href ?? ''), { short: true });
        return { url: r.url, tracked: Boolean(r.unwrapped || r.amp || r.removed.length) };
      }
      const style = (await everyday()).citeStyle ?? 'chicago-note';
      if (tool === 'grab') return handlers.grabStart({ tabId, fromMenu: true });
      if (tool === 'cite') return { item: await citeItem(tabId), style };
      if (tool === 'citeArchive') return { ...(await handlers.cite({ tabId })), style };
      if (tool === 'transcript') {
        await chrome.sidePanel.setOptions({ tabId, path: `src/transcript/transcript.html?tab=${tabId}`, enabled: true });
        try {
          await chrome.sidePanel.open({ tabId });
        } catch {
          // Chrome may not count the page's click as one for the panel.
          await chrome.sidePanel.setOptions({ tabId, path: 'src/sidepanel/panel.html', enabled: true });
          await chrome.tabs.create({ url: chrome.runtime.getURL(`src/transcript/transcript.html?tab=${tabId}&popped=1`), openerTabId: tabId });
        }
        return true;
      }
      throw new Error(`Unknown tool ${tool}.`);
    },
    async closeTranscript({ tabId }) {
      await chrome.sidePanel.setOptions({ tabId, path: 'src/sidepanel/panel.html', enabled: true });
      return true;
    },

    // Zapper.
    async zapStart({ tabId }) {
      await startZap(tabId);
      return true;
    },
    async zapSave({ rule }, sender) {
      const host = zapHost(sender.tab?.url ?? sender.url);
      if (!host || !rule?.selector) throw new Error('No site to remember this for.');
      const zaps = await getZaps();
      const clean = { selector: String(rule.selector).slice(0, 600), label: String(rule.label ?? '').slice(0, 80), unlock: Boolean(rule.unlock), all: Boolean(rule.all), added: Date.now(), seen: Date.now() };
      zaps[host] = [clean, ...(zaps[host] ?? []).filter((z) => z.selector !== clean.selector)].slice(0, ZAP_MAX);
      await chrome.storage.local.set({ zaps });
      count(['guards', 'zapped']);
      logActivity({ kind: 'zap', host, text: `Hid ${clean.label || 'an element'} on ${host} for good.` });
      return zaps[host];
    },
    async zapRemove({ host, selector }) {
      const zaps = await getZaps();
      zaps[host] = (zaps[host] ?? []).filter((z) => selector && z.selector !== selector);
      if (!zaps[host].length) delete zaps[host];
      await chrome.storage.local.set({ zaps });
      return zaps;
    },
    getZaps: () => getZaps(),
    // The page reports which saved zaps matched, so a rule that stopped
    // matching after a redesign shows its age in Shields.
    async zapSeen({ selectors }, sender) {
      const host = zapHost(sender.tab?.url ?? '');
      const zaps = await getZaps();
      if (!zaps[host]) return;
      const now = Date.now();
      let changed = false;
      for (const z of zaps[host]) if ((selectors ?? []).includes(z.selector) && now - (z.seen ?? 0) > DAY) (z.seen = now), (changed = true);
      if (changed) await chrome.storage.local.set({ zaps });
      if (sender.tab) await updateTab(sender.tab.id, (s) => ({ ...s, zapped: (selectors ?? []).length })).catch(() => {});
    },
  });

  chrome.runtime.onInstalled.addListener(() => {
    chrome.contextMenus.create({ id: 'scout-clean-link', title: 'Copy clean link', contexts: ['link'] });
    chrome.contextMenus.create({ id: 'scout-archived-link', title: 'Open archived copy of link', contexts: ['link'] });
    chrome.contextMenus.create({ id: 'scout-zap', title: 'Zap this element', contexts: ['page', 'image', 'video', 'link', 'frame'] });
    chrome.contextMenus.create({ id: 'scout-transcript', title: 'Transcript of this video', contexts: ['page', 'video'], documentUrlPatterns: ['*://*.youtube.com/watch*', '*://*.youtube.com/shorts/*', '*://*.youtube.com/live/*'] });
    chrome.contextMenus.create({ id: 'scout-transcript-media', title: 'Transcript of this video', contexts: ['video', 'audio'], documentUrlPatterns: ['http://*/*', 'https://*/*'] });
  });
  chrome.contextMenus.onClicked.addListener(async (info, tab) => {
    if (!tab?.id) return;
    if (info.menuItemId === 'scout-clean-link' && info.linkUrl) {
      const r = await cleanLink(info.linkUrl, { short: true });
      await copyInTab(tab.id, info.frameId, r.url).catch(() => {});
      if (r.removed.length || r.unwrapped || r.amp) count(['guards', 'unwrapped']);
    } else if (info.menuItemId === 'scout-archived-link' && info.linkUrl) {
      const { url } = await cleanLink(info.linkUrl);
      chrome.tabs.create({ url: archiveLinks(url).newest, index: tab.index + 1, openerTabId: tab.id });
      await addReceipt({ service: 'web.archive.org', sent: url, reason: 'You opened an archived copy of a link' });
    } else if (info.menuItemId === 'scout-zap') {
      startZap(tab.id, info.frameId === 0).catch(() => {});
    } else if (info.menuItemId === 'scout-transcript' || info.menuItemId === 'scout-transcript-media') {
      openTranscriptPanel(tab.id).catch(() => {});
    }
  });
  chrome.notifications.onButtonClicked.addListener((id) => {
    const m = id.match(/^scout-wb-(\d+)-/);
    if (!m) return;
    const url = pendingRescue.get(Number(m[1]));
    if (url) chrome.tabs.update(Number(m[1]), { url }).catch(() => chrome.tabs.create({ url }));
  });
  chrome.commands.onCommand.addListener(async (command, tab) => {
    if (!tab?.id) return;
    if (command === 'zap') startZap(tab.id).catch(() => {});
    if (command === 'transcript') openTranscriptPanel(tab.id).catch(() => {});
    if (command === 'clean-link' && /^https?:/.test(tab.url ?? '')) {
      const r = await cleanLink(tab.url, { short: true });
      copyInTab(tab.id, 0, r.url).catch(() => {});
    }
  });

  // Dead pages: an HTTP error on the page itself, or a page that never loaded.
  chrome.webRequest.onCompleted.addListener(
    (d) => {
      if (d.tabId >= 0 && d.statusCode >= 400) setTimeout(() => rescue(d.tabId, d.url, d.statusCode).catch(() => {}), 600);
    },
    { urls: ['http://*/*', 'https://*/*'], types: ['main_frame'] },
  );
  chrome.webNavigation.onErrorOccurred.addListener((d) => {
    if (d.frameId === 0 && !/ERR_ABORTED|ERR_BLOCKED_BY_CLIENT/.test(d.error)) rescue(d.tabId, d.url, d.error).catch(() => {});
  });
  chrome.webNavigation.onCommitted.addListener((d) => {
    if (d.frameId === 0 && rescued.get(d.tabId) !== d.url) rescued.delete(d.tabId);
  });
  chrome.tabs.onRemoved.addListener((tabId) => {
    rescued.delete(tabId);
    pendingRescue.delete(tabId);
  });
}
