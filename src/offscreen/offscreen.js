// Runs Scout's model calls: Claude through the Anthropic SDK, and Gemini Nano
// through Chrome's Prompt API. It lives in an offscreen document so the 300 KB
// SDK stays out of the service worker, and so slow calls outlive the worker's
// idle timer.
import { Anthropic } from '../../dist/anthropic.js';
import { Context, Reader, createC2pa, jsQR } from '../../dist/c2pa.js';
import { sniffMetadata } from '../shared/provenance.js';
import { snapshotFromDocument } from '../shared/edits.js';
import { putClip } from '../shared/clipstore.js';

function describe(error) {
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

// Fetches an image and returns its bytes' metadata plus any C2PA manifest
// store. Runs here, not in the page, so the page never sees the check.
async function readImage({ url }) {
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) throw new Error(`Couldn't fetch the image (HTTP ${res.status}).`);
  const blob = await res.blob();
  if (blob.size > MAX_IMAGE_BYTES) throw new Error('Image is too large to check.');
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let store = null;
  let c2paError = null;
  try {
    const anchors = await loadTrust();
    const context = new Context(anchors ? { verify: { verifyTrust: true }, trust: { trustAnchors: anchors } } : { verify: { verifyTrust: false } });
    const reader = await Reader.fromBlob(await c2pa(), blob.type || undefined, blob, context);
    if (reader) {
      store = await reader.manifestStore();
      await reader.free();
    }
  } catch (error) {
    c2paError = String(error?.message ?? error);
  }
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

async function recStart({ streamId, mp4, audio = true, meta = {} }) {
  if (recording) throw new Error('Already recording.');
  const source = { chromeMediaSource: 'tab', chromeMediaSourceId: streamId };
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: audio ? { mandatory: source } : false,
    video: { mandatory: { ...source, maxWidth: 3840, maxHeight: 2160, maxFrameRate: 30 } },
  });
  let ctx = null;
  if (stream.getAudioTracks().length) {
    ctx = new AudioContext();
    ctx.createMediaStreamSource(stream).connect(ctx.destination);
  }
  const mimeType = pickMime(mp4);
  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 6_000_000 });
  const chunks = [];
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const done = new Promise((resolve) => {
    recorder.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      ctx?.close();
      const blob = new Blob(chunks, { type: recorder.mimeType || mimeType });
      const id = await putClip({ blob, kind: 'video', mime: blob.type, duration: (Date.now() - started) / 1000, ...meta });
      recording = null;
      chrome.runtime.sendMessage({ type: 'recordingSaved', id, tabId: meta.tabId }).catch(() => {});
      resolve(id);
    };
  });
  // The tab closed or navigated somewhere capture can't follow.
  stream.getVideoTracks()[0].addEventListener('ended', () => recorder.state !== 'inactive' && recorder.stop());
  const started = Date.now();
  recorder.start(1000);
  recording = { recorder, done, started };
  return { mime: recorder.mimeType || mimeType, started };
}

async function recStop() {
  if (!recording) return null;
  const { recorder, done } = recording;
  if (recorder.state !== 'inactive') recorder.stop();
  return done;
}

async function recStatus() {
  return recording ? { started: recording.started } : null;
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

const ops = { claude, nanoAvailability, nanoPrompt, nanoSummarize, readImage, fetchText, storySnapshot, recStart, recStop, recStatus };

chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  if (message?.target !== 'offscreen' || !ops[message.op]) return false;
  ops[message.op](message.args ?? {})
    .then((value) => reply({ ok: true, value }))
    .catch((error) => reply({ ok: false, error: describe(error) }));
  return true;
});
