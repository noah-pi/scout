// Runs Scout's model calls: Claude through the Anthropic SDK, and Gemini Nano
// through Chrome's Prompt API. It lives in an offscreen document so the 300 KB
// SDK stays out of the service worker, and so slow calls outlive the worker's
// idle timer.
import { Anthropic } from '../../dist/anthropic.js';
import { Context, Reader, createC2pa, jsQR } from '../../dist/c2pa.js';
import { mentionsC2pa, sniffMetadata } from '../shared/provenance.js';
import { decodeTrustMark, trustMarkCrop, trustMarkInput } from '../shared/trustmark.js';
import { snapshotFromDocument } from '../shared/edits.js';
import { putClip } from '../shared/clipstore.js';
import { FORMATS, imageKind } from '../shared/save-image.js';

function describe(error) {
  if (typeof error?.kind === 'string') return { kind: error.kind, message: error.message };
  if (error instanceof Anthropic.AuthenticationError) return { kind: 'auth', message: 'The API key was rejected.' };
  if (error instanceof Anthropic.PermissionDeniedError) return { kind: 'permission', message: error.message };
  if (error instanceof Anthropic.RateLimitError) return { kind: 'rate', message: 'Rate limited; try again shortly.' };
  if (error instanceof Anthropic.BadRequestError) return { kind: 'bad-request', message: error.message };
  if (error instanceof Anthropic.APIConnectionError) return { kind: 'network', message: 'Could not reach the API.' };
  if (error instanceof Anthropic.APIError) return { kind: 'api', message: `API error ${error.status}: ${error.message}` };
  return { kind: 'unknown', message: String(error?.message ?? error) };
}

async function claude({ apiKey, baseURL, request }) {
  // dangerouslyAllowBrowser: the key is yours and lives only in this
  // extension's local storage; there is no server to proxy through.
  const client = new Anthropic({ apiKey, baseURL: baseURL || undefined, dangerouslyAllowBrowser: true, maxRetries: 1 });
  return client.beta.messages.create(request);
}

async function nanoAvailability() {
  if (typeof LanguageModel === 'undefined') return 'unsupported';
  try {
    return await LanguageModel.availability();
  } catch {
    return 'unavailable';
  }
}

async function nanoPrompt({ system, prompt, schema }) {
  if ((await nanoAvailability()) !== 'available') return null;
  const session = await LanguageModel.create({ initialPrompts: [{ role: 'system', content: system }] });
  try {
    return JSON.parse(await session.prompt(prompt, { responseConstraint: schema }));
  } finally {
    session.destroy();
  }
}

// c2pa-web starts its worker from a blob: URL, which extension pages may not
// load, and only accepts a replacement URL over https. Hand it the packaged
// copy of the same worker instead.
const C2PA_WORKER = chrome.runtime.getURL('dist/c2pa/c2pa_worker.js');
const NativeWorker = globalThis.Worker;
globalThis.Worker = class extends NativeWorker {
  constructor(url, options) {
    const s = String(url);
    super(s.startsWith('blob:') || s.startsWith('data:') ? C2PA_WORKER : url, s.startsWith('blob:') || s.startsWith('data:') ? { ...options, type: 'module' } : options);
  }
};

let c2paReady = null;
const c2pa = () =>
  (c2paReady ??= WebAssembly.compileStreaming(fetch(chrome.runtime.getURL('dist/c2pa/c2pa_bg.wasm'))).then((wasmSrc) => createC2pa({ wasmSrc })));

// The official C2PA trust list, refreshed monthly by scripts/update-lists.mjs.
// If the list is missing, signers simply go unchecked rather than the whole
// image check failing.
let trustPem = null;
const loadTrust = () =>
  (trustPem ??= fetch(chrome.runtime.getURL('data/c2pa-trust.pem'))
    .then((r) => (r.ok ? r.text() : null))
    .catch(() => null));

const MAX_IMAGE_BYTES = 40 * 1024 * 1024;

async function readStore(blob, type = blob.type) {
  try {
    const anchors = await loadTrust();
    const context = new Context(anchors ? { verify: { verifyTrust: true }, trust: { trustAnchors: anchors } } : { verify: { verifyTrust: false } });
    const reader = await Reader.fromBlob(await c2pa(), type || undefined, blob, context);
    if (!reader) return { store: null, c2paError: null };
    try {
      return { store: await reader.manifestStore(), c2paError: null };
    } finally {
      await reader.free();
    }
  } catch (error) {
    return { store: null, c2paError: String(error?.message ?? error) };
  }
}

// One file of a whole-page check. Most files on a page carry nothing, so the
// bytes are searched for a manifest first and the full reader runs only on
// those that have one. A video is read from the start until its credentials
// would have appeared; only one that has them is fetched whole, because the
// signature covers all of it.
const VIDEO_HEAD = 4 * 1024 * 1024;
const MAX_VIDEO_BYTES = 250 * 1024 * 1024;
async function readMedia({ url, kind }) {
  if (kind !== 'video') {
    const res = await fetch(url, { credentials: 'include', cache: 'force-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    if (blob.size > MAX_IMAGE_BYTES) throw new Error('too large');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const meta = sniffMetadata(bytes);
    return { ...(mentionsC2pa(bytes) ? await readStore(blob) : { store: null }), meta };
  }
  const stop = new AbortController();
  const res = await fetch(url, { credentials: 'include', headers: { range: `bytes=0-${VIDEO_HEAD - 1}` }, signal: stop.signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const total = Number(res.headers.get('content-range')?.split('/')[1] ?? res.headers.get('content-length')) || 0;
  const parts = [];
  let size = 0;
  for (const reader = res.body.getReader(); size < VIDEO_HEAD; ) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    size += value.length;
  }
  stop.abort();
  const head = new Uint8Array(await new Blob(parts).arrayBuffer());
  if (!mentionsC2pa(head)) return { store: null, meta: {} };
  if (total > MAX_VIDEO_BYTES) return { store: null, meta: {}, unverified: true };
  const whole = await fetch(url, { credentials: 'include' });
  if (!whole.ok) throw new Error(`HTTP ${whole.status}`);
  return { ...(await readStore(await whole.blob())), meta: {} };
}

// Looks for a TrustMark watermark: the hidden message Adobe's apps put in
// pictures they sign, which outlives the credentials a platform strips. The
// decoder networks are Adobe's, fetched from Adobe the first time and kept.
let ortReady = null;
const ort = () =>
  (ortReady ??= import('../../dist/ort.js').then((m) => {
    m.env.wasm.numThreads = 1;
    m.env.wasm.wasmPaths = { mjs: chrome.runtime.getURL('dist/ort/ort-wasm-simd-threaded.mjs'), wasm: chrome.runtime.getURL('dist/ort/ort-wasm-simd-threaded.wasm') };
    return m;
  }));

async function modelBytes({ file, bytes, sha256 }, host) {
  const cache = await caches.open('scout-trustmark');
  const url = host + file;
  const kept = await cache.match(url);
  if (kept) return new Uint8Array(await kept.arrayBuffer());
  const res = await fetch(url, { credentials: 'omit' }).catch(() => null);
  if (!res?.ok) throw new Error(`Couldn't fetch the watermark reader from Adobe${res ? ` (HTTP ${res.status})` : ''}.`);
  const data = new Uint8Array(await res.arrayBuffer());
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map((b) => b.toString(16).padStart(2, '0')).join('');
  if (data.length !== bytes || hash !== sha256) throw new Error("Adobe’s watermark reader has changed since Scout was built, so Scout won’t run it.");
  await cache.put(url, new Response(data));
  return data;
}

async function readWatermark({ url, models, host }) {
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) throw new Error(`Couldn't fetch the image (HTTP ${res.status}).`);
  const bitmap = await createImageBitmap(await res.blob());
  const { InferenceSession, Tensor } = await ort();
  for (const model of models) {
    const { x, y, w, h } = trustMarkCrop(bitmap.width, bitmap.height, model.square);
    const canvas = new OffscreenCanvas(model.side, model.side);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, x, y, w, h, 0, 0, model.side, model.side);
    const input = new Tensor('float32', trustMarkInput(ctx.getImageData(0, 0, model.side, model.side).data), [1, 3, model.side, model.side]);
    const session = await InferenceSession.create(await modelBytes(model, host), { executionProviders: ['wasm'] });
    try {
      const out = await session.run({ [session.inputNames[0]]: input });
      const bits = Object.values(out).find((t) => t.data.length === 100);
      const mark = bits && decodeTrustMark(bits.data);
      if (mark) return { ...mark, variant: model.variant };
    } finally {
      await session.release();
    }
  }
  return null;
}

// Asks Adobe for the credentials a watermark points to. Sends a small copy of
// the picture and the watermark's message, with your own Adobe key.
async function recoverCredentials({ url, mark, key, matchBase, manifestBase }) {
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) throw new Error(`Couldn't fetch the image (HTTP ${res.status}).`);
  const bitmap = await createImageBitmap(await res.blob());
  const scale = Math.min(1, 512 / Math.max(bitmap.width, bitmap.height));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const body = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
  const query = new URLSearchParams({ alg: 'com.adobe.icn.dense', hintAlg: `com.adobe.trustmark.${mark.variant}`, hintValue: btoa(mark.value) });
  const found = await fetch(`${matchBase}/matches/byContent?${query}`, { method: 'POST', credentials: 'omit', headers: { 'x-api-key': key, 'content-type': 'image/jpeg' }, body });
  if (found.status === 401 || found.status === 403) throw new Error('Adobe rejected the key.');
  if (!found.ok) throw new Error(`Adobe answered HTTP ${found.status}.`);
  const { matches = [] } = await found.json();
  const best = matches.sort((a, b) => (b.similarityScore ?? 0) - (a.similarityScore ?? 0))[0];
  if (!best?.manifestId) return null;
  const manifest = await fetch(`${manifestBase}/manifests/${encodeURIComponent(best.manifestId)}`, { credentials: 'omit' });
  if (!manifest.ok) throw new Error(`Adobe found the credentials but didn't send them (HTTP ${manifest.status}).`);
  return { similarity: best.similarityScore ?? null, ...(await readStore(await manifest.blob(), 'application/c2pa')) };
}

// Fetches an image and returns its bytes' metadata plus any C2PA manifest
// store. Runs here, not in the page, so the page never sees the check.
async function readImage({ url }) {
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) throw new Error(`Couldn't fetch the image (HTTP ${res.status}).`);
  const blob = await res.blob();
  if (blob.size > MAX_IMAGE_BYTES) throw new Error('Image is too large to check.');
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const { store, c2paError } = await readStore(blob);
  return { url, type: blob.type, size: blob.size, store, c2paError, head: Array.from(bytes.subarray(0, 16)), meta: sniffMetadata(bytes), qr: await readQr(blob) };
}

// QR codes in the image, so a code's link gets the same checks as any link.
// Chrome's BarcodeDetector where it exists (macOS, ChromeOS), jsQR elsewhere.
async function readQr(blob) {
  try {
    const bitmap = await createImageBitmap(blob);
    if (globalThis.BarcodeDetector) {
      const found = await new BarcodeDetector({ formats: ['qr_code'] }).detect(bitmap).catch(() => []);
      if (found.length) return found.map((f) => f.rawValue).slice(0, 3);
    }
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = new OffscreenCanvas(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const code = jsQR(data, canvas.width, canvas.height);
    return code?.data ? [code.data] : [];
  } catch {
    return [];
  }
}

// Fetches a page (a privacy policy, say) without cookies and returns its
// readable text. Parsed with DOMParser, so none of its scripts run.
async function fetchText({ url }) {
  const res = await fetch(url, { credentials: 'omit', redirect: 'follow' });
  if (!res.ok) throw new Error(`Couldn't fetch ${url} (HTTP ${res.status}).`);
  const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
  doc.querySelectorAll('script, style, noscript, nav, header, footer, svg, form').forEach((el) => el.remove());
  const root = doc.querySelector('main, article, [role="main"]') ?? doc.body;
  return { url: res.url, title: doc.title, text: (root?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 120_000) };
}

// A story's snapshot for edit checks: fetched without cookies, parsed with
// DOMParser (no scripts run), reduced to headline, byline, dates and body.
async function storySnapshot({ url }) {
  const res = await fetch(url, { credentials: 'omit', redirect: 'follow', cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
  return { ...snapshotFromDocument(doc, url), finalUrl: res.url, at: Date.now() };
}

// Tab recording. The worker gets a stream ID for the tab (tabCapture) and
// this document records it, because a service worker can't hold a media
// stream. The tab's sound keeps playing while it's captured.
let recording = null;

function pickMime(preferMp4) {
  const options = preferMp4
    ? ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm']
    : ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'];
  return options.find((m) => MediaRecorder.isTypeSupported(m)) ?? '';
}

// The tab's stream is opened as you press Record area, because Chrome's ID for
// it lasts a few seconds and drawing a box can take longer. It's let go if you
// cancel, or after two minutes.
let ready = null; // { stream, last, emit, timer }

async function recReady({ streamId }) {
  if (recording) throw new Error('Already recording.');
  await recCancel();
  const source = { chromeMediaSource: 'tab', chromeMediaSourceId: streamId };
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { mandatory: source },
    video: { mandatory: { ...source, maxWidth: 3840, maxHeight: 2160, maxFrameRate: 30 } },
  });
  // Capturing a tab takes its sound away from you; this plays it back.
  const ctx = stream.getAudioTracks().length ? new AudioContext() : null;
  ctx?.createMediaStreamSource(stream).connect(ctx.destination);
  const mine = (ready = { stream, ctx, last: null, emit: null });
  mine.timer = setTimeout(() => ready === mine && recCancel(), 125_000);
  // Read from the start, so a still page has a frame to begin with.
  const reader = new MediaStreamTrackProcessor({ track: stream.getVideoTracks()[0] }).readable.getReader();
  (async () => {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      mine.last?.close();
      mine.last = value;
      mine.emit?.(value);
    }
    mine.last?.close();
    mine.last = null;
  })().catch(() => {});
  // The first picture, so the recording doesn't open on nothing.
  for (let i = 0; i < 40 && !mine.last; i++) await new Promise((r) => setTimeout(r, 25));
  return true;
}

function release({ stream, ctx, timer }) {
  clearTimeout(timer);
  stream.getTracks().forEach((t) => t.stop());
  ctx?.close();
}
async function recCancel() {
  if (ready) release(ready);
  ready = null;
  return true;
}

// Only the area you drew, cut from each frame of the tab. The box stays where
// it was in the window while the page scrolls under it.
function cutTo(area, from) {
  const track = new MediaStreamTrackGenerator({ kind: 'video' });
  const writer = track.writable.getWriter();
  let canvas = null;
  let pen = null;
  let scale = 1;
  let at = 0; // the newest frame's timestamp, and when it was written
  let wrote = 0;
  const send = (timestamp) => {
    at = Math.max(at + 1, timestamp);
    wrote = performance.now();
    writer.write(new VideoFrame(canvas, { timestamp: at })).catch(() => {});
  };
  from.emit = (frame) => {
    if (!canvas) {
      // Frames are the window's size in real pixels, or less on a huge screen.
      scale = Math.min(frame.displayWidth / area.viewportWidth, frame.displayHeight / area.viewportHeight);
      // Chrome can send more detail than the screen shows; the file keeps the screen's.
      const size = Math.min(scale, Math.max(1, area.dpr || 1));
      const even = (n) => Math.max(16, Math.round((n * size) / 2) * 2);
      canvas = new OffscreenCanvas(even(area.width), even(area.height));
      pen = canvas.getContext('2d', { alpha: false });
    }
    pen.fillRect(0, 0, canvas.width, canvas.height);
    pen.drawImage(frame, area.x * scale, area.y * scale, area.width * scale, area.height * scale, 0, 0, canvas.width, canvas.height);
    send(frame.timestamp);
  };
  if (from.last) from.emit(from.last);
  // A page that isn't moving sends nothing, and the video would end early.
  const still = setInterval(() => canvas && performance.now() - wrote > 400 && send(at + (performance.now() - wrote) * 1000), 500);
  return { track, stop: () => (clearInterval(still), (from.emit = null), writer.close().catch(() => {})) };
}

async function recStart({ area, mp4, notarize = false, meta = {} }) {
  if (recording) throw new Error('Already recording.');
  if (!ready) throw new Error('The tab was let go. Press Record area again.');
  const from = ready;
  ready = null;
  clearTimeout(from.timer);
  const cut = cutTo(area, from);
  const mimeType = pickMime(mp4);
  const recorder = new MediaRecorder(new MediaStream([cut.track, ...from.stream.getAudioTracks()]), { mimeType, videoBitsPerSecond: 6_000_000 });
  const chunks = [];
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const done = new Promise((resolve) => {
    recorder.onstop = async () => {
      const { started, pausedAt, pausedFor } = recording;
      cut.stop();
      release(from);
      const blob = new Blob(chunks, { type: recorder.mimeType || mimeType });
      const id = await putClip({ blob, kind: 'video', mime: blob.type, duration: ((pausedAt || Date.now()) - started - pausedFor) / 1000, ...meta });
      recording = null;
      // The hash and a link to the file, for the worker to have notarized.
      const file = notarize ? { hash: [...new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))], href: URL.createObjectURL(blob), ext: blob.type.includes('mp4') ? 'mp4' : 'webm' } : null;
      if (file) setTimeout(() => URL.revokeObjectURL(file.href), 300_000);
      chrome.runtime.sendMessage({ type: 'recordingSaved', id, tabId: meta.tabId, url: meta.url, title: meta.title, file }).catch(() => {});
      resolve(id);
    };
  });
  // The tab closed or navigated somewhere capture can't follow.
  from.stream.getVideoTracks()[0].addEventListener('ended', () => recorder.state !== 'inactive' && recorder.stop());
  const started = Date.now();
  recording = { recorder, done, started, pausedAt: 0, pausedFor: 0 };
  recorder.start(1000);
  return { mime: recorder.mimeType || mimeType, started };
}

async function recPause() {
  if (!recording) return null;
  const { recorder } = recording;
  if (recorder.state === 'recording') {
    recorder.pause();
    recording.pausedAt = Date.now();
  } else if (recorder.state === 'paused') {
    recorder.resume();
    recording.pausedFor += Date.now() - recording.pausedAt;
    recording.pausedAt = 0;
  }
  return recStatus();
}

async function recStop() {
  if (!recording) return null;
  const { recorder, done } = recording;
  if (recorder.state !== 'inactive') recorder.stop();
  return done;
}

async function recStatus() {
  return recording ? { started: recording.started, pausedAt: recording.pausedAt, pausedFor: recording.pausedFor } : null;
}

// Transcript key points with Chrome's on-device Summarizer (Gemini Nano).
// A long transcript is summarized in pieces that fit the model's input
// quota, then the pieces' points are summarized together.
async function nanoSummarize({ text, context = '' }) {
  if (typeof Summarizer === 'undefined') return null;
  const ready = await Summarizer.availability().catch(() => 'unavailable');
  if (ready !== 'available') return null;
  const make = (length) => Summarizer.create({ type: 'key-points', format: 'plain-text', length, sharedContext: context.slice(0, 500) });
  const summarizer = await make('long');
  try {
    const quota = Math.max(2000, (summarizer.inputQuota ?? 4000) * 3 - 500);
    const pieces = [];
    for (let i = 0; i < text.length && pieces.length < 12; i += quota) pieces.push(text.slice(i, i + quota));
    const points = [];
    for (const piece of pieces) points.push(await summarizer.summarize(piece));
    if (points.length === 1) return { points: points[0], pieces: 1 };
    return { points: await summarizer.summarize(points.join('\n')), pieces: points.length };
  } finally {
    summarizer.destroy?.();
  }
}

// Any image Chrome can show, as PNG or JPG. A file that already is one is
// handed over untouched, with its quality and its Content Credentials.
async function convertImage({ url, format }) {
  const { mime } = FORMATS[format];
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) throw new Error(`Couldn't fetch the image (HTTP ${res.status}).`);
  const blob = await res.blob();
  if (blob.size > MAX_IMAGE_BYTES) throw new Error('This image is over 40 MB, too large to convert.');
  const kind = imageKind(new Uint8Array(await blob.slice(0, 16).arrayBuffer()));
  const { source, width, height } = await decode(blob, kind);
  let out = blob;
  if (kind !== mime) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    // JPG has no transparency; without this, clear areas turn black.
    if (format === 'jpg') {
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, width, height);
    }
    ctx.drawImage(source, 0, 0, width, height);
    out = await new Promise((resolve) => canvas.toBlob(resolve, mime, 0.95));
    if (!out) throw new Error('This image is too big for Chrome to convert.');
  }
  source.close?.();
  const made = URL.createObjectURL(new Blob([out], { type: mime }));
  setTimeout(() => URL.revokeObjectURL(made), 120_000);
  return { url: made, width, height, converted: kind !== mime };
}

async function decode(blob, kind) {
  const bitmap = await createImageBitmap(blob).catch(() => null);
  if (bitmap) return { source: bitmap, width: bitmap.width, height: bitmap.height };
  if (kind === 'image/heic') throw new Error('This is a HEIC photo, which Chrome can’t read.');
  // Drawings (SVG) have no pixels of their own, so small ones are drawn large.
  const text = kind ? '' : await blob.text();
  if (!/<svg[\s>]/i.test(text)) throw new Error('That address didn’t return an image Chrome can read.');
  const src = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = src;
    await img.decode().catch(() => {
      throw new Error('Chrome couldn’t draw this SVG.');
    });
    const w = img.naturalWidth || 300;
    const h = img.naturalHeight || 150;
    const scale = Math.max(1, 1024 / Math.max(w, h));
    return { source: img, width: Math.round(w * scale), height: Math.round(h * scale) };
  } finally {
    URL.revokeObjectURL(src);
  }
}

// Saving a video, with Mediabunny, loaded the first time you save one.
const video = (op) => async (args) => (await import('../../dist/video.js'))[op](args);

const ops = { convertImage, videoStart: video('videoStart'), videoCancel: video('videoCancel'), videoClear: video('videoClear'), readMedia, readWatermark, recoverCredentials, claude, nanoAvailability, nanoPrompt, nanoSummarize, readImage, fetchText, storySnapshot, recReady, recCancel, recStart, recPause, recStop, recStatus };

chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  if (message?.target !== 'offscreen' || !ops[message.op]) return false;
  ops[message.op](message.args ?? {})
    .then((value) => reply({ ok: true, value }))
    .catch((error) => reply({ ok: false, error: describe(error) }));
  return true;
});
