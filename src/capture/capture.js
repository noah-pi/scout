// The capture page: edits screenshots, trims and converts recordings, records
// the screen, and joins several tabs' PDFs into one. Bundled to
// dist/capture.js with gifenc and pdf-lib, which load nowhere else.
//
// The address says what to show:
//   #<id>[,<id>…]   screenshots or a recording, from the capture store
//   #merge=<ids>    PDFs of several tabs, to join
//   #record         screen, window or tab recording
//   #record=tab     the same, when this copy can't record a tab directly
import { GIFEncoder, applyPalette, quantize } from 'gifenc';
import { PDFDocument } from 'pdf-lib';
import { clipName, getClip, putClip } from '../shared/clipstore.js';

const $ = (id) => document.getElementById(id);
const mb = (bytes) => (bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1e3))} KB` : `${(bytes / 1e6).toFixed(1)} MB`);
const status = (text) => ($('status').textContent = text);

function show(view) {
  for (const v of ['image-view', 'video-view', 'record-view', 'merge-view', 'empty-view']) $(v).hidden = v !== view;
}

async function save(blob, name) {
  const url = URL.createObjectURL(blob);
  try {
    const res = await chrome.runtime.sendMessage({ type: 'saveCapture', url, filename: name });
    if (!res?.ok) throw new Error(res?.error ?? 'Couldn’t save');
    status(`Saved to Downloads/${name.split('/').slice(0, -1).join('/')}`);
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}

// --- Image editor ------------------------------------------------------------

// A canvas this size is safe in every Chrome; past it, the image is shown
// and saved as it is, without editing.
const CANVAS_MAX_SIDE = 32767;
const CANVAS_MAX_AREA = 200_000_000;

const ed = {
  clip: null,
  base: null, // ImageBitmap
  objects: [],
  undone: [],
  history: [], // for crops: earlier { base, objects }
  tool: 'arrow',
  color: '#e5484d',
  width: 4,
  drawing: null,
  crop: null,
};

const canvas = $('canvas');
const ctx = canvas.getContext('2d');

function arrowHead(c, x1, y1, x2, y2, size) {
  const a = Math.atan2(y2 - y1, x2 - x1);
  c.beginPath();
  c.moveTo(x2, y2);
  c.lineTo(x2 - size * Math.cos(a - Math.PI / 7), y2 - size * Math.sin(a - Math.PI / 7));
  c.lineTo(x2 - size * Math.cos(a + Math.PI / 7), y2 - size * Math.sin(a + Math.PI / 7));
  c.closePath();
  c.fill();
}

const norm = (o) => ({ x: Math.min(o.x1, o.x2), y: Math.min(o.y1, o.y2), w: Math.abs(o.x2 - o.x1), h: Math.abs(o.y2 - o.y1) });

function drawObject(c, o, base) {
  c.save();
  c.strokeStyle = o.color;
  c.fillStyle = o.color;
  c.lineWidth = o.width;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  const r = norm(o);
  switch (o.type) {
    case 'arrow': {
      const head = Math.max(12, o.width * 4);
      const a = Math.atan2(o.y2 - o.y1, o.x2 - o.x1);
      c.beginPath();
      c.moveTo(o.x1, o.y1);
      c.lineTo(o.x2 - head * 0.6 * Math.cos(a), o.y2 - head * 0.6 * Math.sin(a));
      c.stroke();
      arrowHead(c, o.x1, o.y1, o.x2, o.y2, head);
      break;
    }
    case 'box':
      c.strokeRect(r.x, r.y, r.w, r.h);
      break;
    case 'highlight':
      c.globalAlpha = 0.35;
      c.fillStyle = o.color === '#111111' || o.color === '#ffffff' ? '#f5d524' : o.color;
      c.fillRect(r.x, r.y, r.w, r.h);
      break;
    case 'redact':
      c.fillStyle = '#000';
      c.fillRect(r.x, r.y, r.w, r.h);
      break;
    case 'blur': {
      if (r.w < 2 || r.h < 2) break;
      // Pixelated from the original pixels, in blocks big enough that text
      // underneath can't be read back.
      const block = Math.max(10, Math.round(Math.min(r.w, r.h) / 6));
      const sw = Math.max(1, Math.round(r.w / block));
      const sh = Math.max(1, Math.round(r.h / block));
      const tmp = new OffscreenCanvas(sw, sh);
      tmp.getContext('2d').drawImage(base, r.x, r.y, r.w, r.h, 0, 0, sw, sh);
      c.imageSmoothingEnabled = false;
      c.drawImage(tmp, 0, 0, sw, sh, r.x, r.y, r.w, r.h);
      break;
    }
    case 'pen':
      c.beginPath();
      o.points.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
      c.stroke();
      break;
    case 'text': {
      const size = Math.max(14, o.width * 5);
      c.font = `700 ${size}px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif`;
      c.textBaseline = 'top';
      // A halo in the opposite tone so it reads on any background.
      c.lineWidth = Math.max(3, size / 6);
      c.strokeStyle = o.color === '#ffffff' ? '#111' : '#fff';
      c.strokeText(o.text, o.x1, o.y1);
      c.fillText(o.text, o.x1, o.y1);
      break;
    }
  }
  c.restore();
}

function render() {
  if (!ed.base) return;
  ctx.drawImage(ed.base, 0, 0);
  // Blur and redact first, so arrows and text sit on top of them.
  const order = [...ed.objects].sort((a, b) => (['blur', 'redact'].includes(b.type) ? 1 : 0) - (['blur', 'redact'].includes(a.type) ? 1 : 0));
  for (const o of order) drawObject(ctx, o, ed.base);
  if (ed.drawing) drawObject(ctx, ed.drawing, ed.base);
  $('undo').disabled = !ed.objects.length && !ed.history.length;
  $('redo').disabled = !ed.undone.length;
}

function point(e) {
  const r = canvas.getBoundingClientRect();
  return [((e.clientX - r.left) * canvas.width) / r.width, ((e.clientY - r.top) * canvas.height) / r.height];
}

function setTool(tool) {
  ed.tool = tool;
  for (const b of document.querySelectorAll('[data-tool]')) b.setAttribute('aria-pressed', String(b.dataset.tool === tool));
  if (tool !== 'crop') cancelCrop();
}

function cancelCrop() {
  ed.crop = null;
  $('crop').hidden = true;
}

function showCrop() {
  const r = norm(ed.crop);
  const scale = canvas.getBoundingClientRect().width / canvas.width;
  Object.assign($('crop').style, { left: `${r.x * scale}px`, top: `${r.y * scale}px`, width: `${r.w * scale}px`, height: `${r.h * scale}px` });
  $('crop').hidden = r.w < 4 || r.h < 4;
}

async function applyCrop() {
  const r = norm(ed.crop);
  if (r.w < 4 || r.h < 4) return cancelCrop();
  const flat = await flatten();
  ed.history.push({ base: ed.base, objects: ed.objects });
  const tmp = new OffscreenCanvas(Math.round(r.w), Math.round(r.h));
  tmp.getContext('2d').drawImage(flat, Math.round(r.x), Math.round(r.y), Math.round(r.w), Math.round(r.h), 0, 0, Math.round(r.w), Math.round(r.h));
  ed.base = await createImageBitmap(tmp);
  ed.objects = [];
  ed.undone = [];
  canvas.width = ed.base.width;
  canvas.height = ed.base.height;
  cancelCrop();
  setTool('arrow');
  render();
}

async function flatten() {
  const tmp = new OffscreenCanvas(ed.base.width, ed.base.height);
  const c = tmp.getContext('2d');
  c.drawImage(ed.base, 0, 0);
  const order = [...ed.objects].sort((a, b) => (['blur', 'redact'].includes(b.type) ? 1 : 0) - (['blur', 'redact'].includes(a.type) ? 1 : 0));
  for (const o of order) drawObject(c, o, ed.base);
  return createImageBitmap(tmp);
}

// The finished picture, with the address and time underneath if asked:
// what FireShot calls page info.
async function finished(type = 'image/png') {
  const flat = ed.base ? await flatten() : await createImageBitmap(ed.clip.blob);
  const stamp = $('stamp').checked;
  const band = stamp ? Math.max(28, Math.round(flat.width / 60)) : 0;
  const out = new OffscreenCanvas(flat.width, flat.height + band);
  const c = out.getContext('2d');
  c.fillStyle = '#fff';
  c.fillRect(0, 0, out.width, out.height);
  c.drawImage(flat, 0, 0);
  if (stamp) {
    c.fillStyle = '#f2f2f4';
    c.fillRect(0, flat.height, out.width, band);
    c.fillStyle = '#444';
    c.font = `${Math.round(band * 0.45)}px Menlo, ui-monospace, monospace`;
    c.textBaseline = 'middle';
    const when = new Date(ed.clip.at ?? Date.now()).toString().replace(/\s\(.*\)$/, '');
    c.fillText(`${ed.clip.url ?? ''}  ·  ${when}`.slice(0, 400), Math.round(band * 0.4), flat.height + band / 2);
  }
  return out.convertToBlob({ type, quality: 0.92 });
}

async function imagePdf(blob) {
  const doc = await PDFDocument.create();
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const img = await doc.embedPng(bytes);
  // One point per CSS pixel at 96 dpi; scaled down only past Acrobat's
  // 200-inch page limit.
  let w = img.width * 0.75;
  let h = img.height * 0.75;
  const fit = Math.min(1, 14400 / Math.max(w, h));
  w *= fit;
  h *= fit;
  const page = doc.addPage([w, h]);
  page.drawImage(img, { x: 0, y: 0, width: w, height: h });
  doc.setTitle(ed.clip.title || 'Scout capture');
  doc.setProducer(`Scout ${chrome.runtime.getManifest().version}`);
  if (ed.clip.url) doc.setSubject(ed.clip.url);
  return new Blob([await doc.save()], { type: 'application/pdf' });
}

function wireEditor() {
  for (const b of document.querySelectorAll('[data-tool]')) b.onclick = () => setTool(b.dataset.tool);
  for (const b of document.querySelectorAll('[data-color]')) {
    b.style.background = b.dataset.color;
    b.onclick = () => {
      ed.color = b.dataset.color;
      for (const x of document.querySelectorAll('[data-color]')) x.setAttribute('aria-pressed', String(x === b));
    };
  }
  $('width').onchange = (e) => (ed.width = Number(e.target.value));
  $('undo').onclick = () => {
    if (ed.objects.length) ed.undone.push(ed.objects.pop());
    else if (ed.history.length) {
      const prev = ed.history.pop();
      ed.base = prev.base;
      ed.objects = prev.objects;
      canvas.width = ed.base.width;
      canvas.height = ed.base.height;
    }
    render();
  };
  $('redo').onclick = () => {
    if (ed.undone.length) ed.objects.push(ed.undone.pop());
    render();
  };
  $('crop-apply').onclick = applyCrop;
  $('crop-cancel').onclick = cancelCrop;

  canvas.addEventListener('pointerdown', (e) => {
    if (!ed.base) return;
    const [x, y] = point(e);
    if (ed.tool === 'text') return startText(e, x, y);
    canvas.setPointerCapture(e.pointerId);
    if (ed.tool === 'crop') {
      ed.crop = { x1: x, y1: y, x2: x, y2: y };
      return showCrop();
    }
    ed.drawing = { type: ed.tool, color: ed.color, width: ed.width, x1: x, y1: y, x2: x, y2: y, points: [[x, y]] };
  });
  canvas.addEventListener('pointermove', (e) => {
    const [x, y] = point(e);
    if (ed.tool === 'crop' && ed.crop && e.buttons) {
      Object.assign(ed.crop, { x2: x, y2: y });
      return showCrop();
    }
    if (!ed.drawing) return;
    Object.assign(ed.drawing, { x2: x, y2: y });
    if (ed.drawing.type === 'pen') ed.drawing.points.push([x, y]);
    render();
  });
  canvas.addEventListener('pointerup', () => {
    if (!ed.drawing) return;
    const o = ed.drawing;
    ed.drawing = null;
    if (o.type === 'pen' ? o.points.length > 1 : Math.hypot(o.x2 - o.x1, o.y2 - o.y1) > 3) {
      ed.objects.push(o);
      ed.undone = [];
    }
    render();
  });

  addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      (e.shiftKey ? $('redo') : $('undo')).click();
    } else if (mod && e.key.toLowerCase() === 'c' && !getSelection().toString()) {
      e.preventDefault();
      $('copy-image').click();
    } else if (!mod && { a: 'arrow', b: 'box', h: 'highlight', p: 'pen', t: 'text', c: 'crop' }[e.key]) {
      setTool({ a: 'arrow', b: 'box', h: 'highlight', p: 'pen', t: 'text', c: 'crop' }[e.key]);
    } else if (e.key === 'Enter' && ed.crop) applyCrop();
    else if (e.key === 'Escape') cancelCrop();
  });

  const base = () => clipName(ed.clip.url, ed.clip.title, 'x').slice(0, -2);
  $('copy-image').onclick = async () => {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': finished('image/png') })]);
      status('Copied to the clipboard');
    } catch (error) {
      status(`Couldn’t copy: ${error.message}`);
    }
  };
  $('save-png').onclick = async () => save(await finished('image/png'), `${base()}.png`);
  $('save-jpg').onclick = async () => save(await finished('image/jpeg'), `${base()}.jpg`);
  $('save-pdf').onclick = async () => save(await imagePdf(await finished('image/png')), `${base()}.pdf`);
  $('print').onclick = () => window.print();
}

function startText(e, x, y) {
  const input = $('text-input');
  const r = canvas.getBoundingClientRect();
  const stage = $('stage').getBoundingClientRect();
  Object.assign(input.style, { left: `${e.clientX - stage.left}px`, top: `${e.clientY - stage.top - 14}px`, color: ed.color === '#ffffff' ? '#111' : ed.color });
  input.value = '';
  input.hidden = false;
  setTimeout(() => input.focus(), 0);
  const commit = () => {
    input.hidden = true;
    input.onkeydown = input.onblur = null;
    if (input.value.trim()) {
      ed.objects.push({ type: 'text', text: input.value.trim(), color: ed.color, width: ed.width * (canvas.width / r.width), x1: x, y1: y });
      ed.undone = [];
      render();
    }
  };
  input.onkeydown = (ev) => {
    if (ev.key === 'Enter') commit();
    if (ev.key === 'Escape') {
      input.value = '';
      commit();
    }
  };
  input.onblur = commit;
}

async function openImages(clips) {
  show('image-view');
  ed.clip = clips[0];
  $('source').textContent = ed.clip.url ?? '';
  document.title = `Capture · ${ed.clip.title || ed.clip.url || 'Scout'}`;
  wireEditor();
  if (clips.length > 1) {
    // A page too tall for one image: shown and saved part by part.
    $('stage').hidden = true;
    document.querySelector('.toolbar').hidden = true;
    $('image-note').hidden = false;
    $('image-note').textContent = `This page is taller than a browser can make into one image, so it was saved in ${clips.length} parts. For one file, use Full page PDF.`;
    $('parts').hidden = false;
    const all = Object.assign(document.createElement('button'), { className: 'primary', textContent: `Save all ${clips.length} parts` });
    all.onclick = async () => {
      for (const [i, c] of clips.entries()) await save(c.blob, clipName(c.url, `${c.title} part ${i + 1}`, c.blob.type === 'image/jpeg' ? 'jpg' : 'png'));
    };
    $('parts').append(all, ...clips.map((c) => Object.assign(document.createElement('img'), { src: URL.createObjectURL(c.blob), alt: c.part })));
    return;
  }
  const bmp = await createImageBitmap(ed.clip.blob);
  if (Math.max(bmp.width, bmp.height) > CANVAS_MAX_SIDE || bmp.width * bmp.height > CANVAS_MAX_AREA) {
    $('stage').hidden = true;
    for (const b of document.querySelectorAll('.tools button, .swatches button, #width, #undo, #redo, #save-pdf, #stamp')) b.disabled = true;
    $('image-note').hidden = false;
    $('image-note').textContent = 'This capture is too large to edit in the browser. Save or copy it as it is.';
    $('parts').hidden = false;
    $('parts').append(Object.assign(document.createElement('img'), { src: URL.createObjectURL(ed.clip.blob), alt: '' }));
    return;
  }
  ed.base = bmp;
  canvas.width = bmp.width;
  canvas.height = bmp.height;
  // Shown at its real size on screen: a 2× screenshot at half size.
  const dpr = devicePixelRatio || 1;
  canvas.style.width = `${Math.round(bmp.width / dpr)}px`;
  render();
  status(`${bmp.width} × ${bmp.height}`);
}

// --- Video -------------------------------------------------------------------

async function loadVideo(blob) {
  const video = $('video');
  video.src = URL.createObjectURL(blob);
  await new Promise((r) => (video.onloadedmetadata = r));
  // MediaRecorder's WebM files don't say how long they are; seeking far
  // ahead makes Chrome work it out.
  if (!Number.isFinite(video.duration)) {
    video.currentTime = 1e9;
    await new Promise((r) => (video.ondurationchange = () => Number.isFinite(video.duration) && r()));
    video.currentTime = 0;
  }
  return video;
}

const seek = (video, t) =>
  new Promise((resolve) => {
    video.onseeked = () => resolve();
    video.currentTime = t;
  });

async function makeGif(video, { start, end, fps, width, speed, boomerang }) {
  const w = width ? Math.min(width, video.videoWidth) : video.videoWidth;
  const h = Math.round((video.videoHeight * w) / video.videoWidth);
  const c = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true });
  const gif = GIFEncoder();
  const step = speed / fps; // seconds of video per frame
  const delay = Math.round(1000 / fps);
  const times = [];
  for (let t = start; t < end; t += step) times.push(t);
  const frames = boomerang ? [...times, ...times.slice(1, -1).reverse()] : times;
  const cache = new Map();
  $('progress').hidden = false;
  for (const [i, t] of frames.entries()) {
    let data = cache.get(t);
    if (!data) {
      await seek(video, t);
      c.drawImage(video, 0, 0, w, h);
      data = c.getImageData(0, 0, w, h).data;
      if (boomerang) cache.set(t, data);
    }
    const palette = quantize(data, 256, { format: 'rgb565' });
    gif.writeFrame(applyPalette(data, palette, 'rgb565'), w, h, { palette, delay, repeat: 0 });
    $('progress').value = (i + 1) / frames.length;
    if (i % 5 === 0) await new Promise((r) => setTimeout(r));
  }
  gif.finish();
  $('progress').hidden = true;
  return new Blob([gif.bytes()], { type: 'image/gif' });
}

// Trimming without a muxer: the chosen stretch plays once into a new
// recorder, in real time.
async function trimmed(video, start, end) {
  const stream = video.captureStream();
  const rec = new MediaRecorder(stream, { mimeType: MediaRecorder.isTypeSupported(ed.clip.mime) ? ed.clip.mime : 'video/webm', videoBitsPerSecond: 6_000_000 });
  const chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  await seek(video, start);
  const done = new Promise((r) => (rec.onstop = r));
  rec.start(500);
  video.muted = false;
  await video.play();
  $('progress').hidden = false;
  await new Promise((resolve) => {
    const tick = () => {
      $('progress').value = (video.currentTime - start) / (end - start);
      if (video.currentTime >= end || video.ended) return resolve();
      requestAnimationFrame(tick);
    };
    tick();
  });
  video.pause();
  rec.stop();
  await done;
  $('progress').hidden = true;
  return new Blob(chunks, { type: rec.mimeType });
}

async function openVideo(clip) {
  show('video-view');
  ed.clip = clip;
  $('source').textContent = clip.url ?? '';
  document.title = `Recording · ${clip.title || 'Scout'}`;
  const video = await loadVideo(clip.blob);
  $('trim-end').value = video.duration.toFixed(1);
  $('trim-start').max = $('trim-end').max = video.duration.toFixed(1);
  status(`${video.videoWidth} × ${video.videoHeight} · ${video.duration.toFixed(1)} s · ${mb(clip.blob.size)}`);
  const ext = clip.blob.type.includes('mp4') ? 'mp4' : 'webm';
  const range = () => {
    const start = Math.max(0, Number($('trim-start').value) || 0);
    const end = Math.min(video.duration, Number($('trim-end').value) || video.duration);
    return end > start ? { start, end } : { start: 0, end: video.duration };
  };
  $('mark-start').onclick = () => ($('trim-start').value = video.currentTime.toFixed(1));
  $('mark-end').onclick = () => ($('trim-end').value = video.currentTime.toFixed(1));
  $('save-video').onclick = () => save(clip.blob, clipName(clip.url, clip.title, ext));
  $('save-trimmed').onclick = async (e) => {
    e.target.disabled = true;
    status('Trimming: the clip plays once through…');
    const { start, end } = range();
    try {
      await save(await trimmed(video, start, end), clipName(clip.url, `${clip.title} trimmed`, ext));
    } finally {
      e.target.disabled = false;
    }
  };
  $('save-gif').onclick = async (e) => {
    e.target.disabled = true;
    const { start, end } = range();
    status('Making the GIF…');
    try {
      const gif = await makeGif(video, { start, end, fps: Number($('gif-fps').value), width: Number($('gif-width').value), speed: Number($('gif-speed').value), boomerang: $('gif-boomerang').checked });
      await save(gif, clipName(clip.url, clip.title, 'gif'));
      status(`GIF saved: ${mb(gif.size)}`);
    } catch (error) {
      status(`Couldn’t make the GIF: ${error.message}`);
    } finally {
      e.target.disabled = false;
    }
  };
}

// --- Screen recording ----------------------------------------------------------

function openRecorder(pickTab = false) {
  show('record-view');
  $('rec-pick-tab').hidden = !pickTab;
  let rec = null;
  let timer = null;
  $('rec-start').onclick = async () => {
    try {
      const display = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: $('rec-audio').checked, selfBrowserSurface: 'exclude', systemAudio: 'include', surfaceSwitching: 'include' });
      const tracks = [...display.getVideoTracks()];
      const sources = [];
      if (display.getAudioTracks().length) sources.push(display);
      if ($('rec-mic').checked) sources.push(await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }));
      let audioCtx = null;
      if (sources.length) {
        audioCtx = new AudioContext();
        const dest = audioCtx.createMediaStreamDestination();
        for (const s of sources) audioCtx.createMediaStreamSource(s).connect(dest);
        tracks.push(...dest.stream.getAudioTracks());
      }
      const { capture } = (await chrome.storage.local.get('shields')).shields?.everyday ?? {};
      const types = capture?.mp4 === false ? ['video/webm;codecs=vp9,opus', 'video/webm'] : ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'];
      const mimeType = types.find((t) => MediaRecorder.isTypeSupported(t)) ?? '';
      rec = new MediaRecorder(new MediaStream(tracks), { mimeType, videoBitsPerSecond: 8_000_000 });
      const chunks = [];
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      const started = Date.now();
      rec.onstop = async () => {
        clearInterval(timer);
        display.getTracks().forEach((t) => t.stop());
        sources.forEach((s) => s.getTracks().forEach((t) => t.stop()));
        audioCtx?.close();
        const blob = new Blob(chunks, { type: rec.mimeType || mimeType });
        const id = await putClip({ blob, kind: 'video', mime: blob.type, url: '', title: 'Screen recording', duration: (Date.now() - started) / 1000 });
        location.hash = id;
      };
      display.getVideoTracks()[0].addEventListener('ended', () => rec.state !== 'inactive' && rec.stop());
      rec.start(1000);
      $('rec-start').hidden = true;
      $('rec-stop').hidden = false;
      timer = setInterval(() => {
        const s = Math.round((Date.now() - started) / 1000);
        $('rec-time').textContent = `● ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
      }, 500);
    } catch (error) {
      status(error.name === 'NotAllowedError' ? 'Recording cancelled.' : `Couldn’t start: ${error.message}`);
    }
  };
  $('rec-stop').onclick = () => rec?.state !== 'inactive' && rec.stop();
}

// --- Joining PDFs ----------------------------------------------------------------

async function openMerge(ids) {
  show('merge-view');
  const clips = (await Promise.all(ids.map((id) => getClip(id).catch(() => null)))).filter(Boolean);
  if (!clips.length) return show('empty-view');
  $('merge-title').textContent = `${clips.length} tab${clips.length === 1 ? '' : 's'} as PDF`;
  $('merge-list').replaceChildren(
    ...clips.map((c) => {
      const li = document.createElement('li');
      const name = Object.assign(document.createElement('span'), { textContent: c.title || c.url, title: c.url });
      const b = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Save this one' });
      b.onclick = () => save(c.blob, clipName(c.url, c.title, 'pdf'));
      li.append(name, b);
      return li;
    }),
  );
  status('Joining…');
  const out = await PDFDocument.create();
  for (const c of clips) {
    const src = await PDFDocument.load(new Uint8Array(await c.blob.arrayBuffer()));
    for (const p of await out.copyPages(src, src.getPageIndices())) out.addPage(p);
  }
  out.setTitle(`${clips.length} tabs`);
  out.setProducer(`Scout ${chrome.runtime.getManifest().version}`);
  const merged = new Blob([await out.save()], { type: 'application/pdf' });
  status(`Joined: ${mb(merged.size)}`);
  $('merge-save').disabled = false;
  $('merge-save').onclick = () => save(merged, clipName('https://tabs', `${clips.length} tabs`, 'pdf'));
  $('merge-save').click();
}

// --- Start -----------------------------------------------------------------------

async function route() {
  const hash = decodeURIComponent(location.hash.slice(1));
  if (hash === 'record' || hash === 'record=tab') return openRecorder(hash === 'record=tab');
  if (hash.startsWith('merge=')) return openMerge(hash.slice(6).split(',').filter(Boolean));
  const clips = (await Promise.all(hash.split(',').filter(Boolean).map((id) => getClip(id).catch(() => null)))).filter(Boolean);
  if (!clips.length) return show('empty-view');
  if (clips[0].kind === 'video') return openVideo(clips[0]);
  return openImages(clips);
}

addEventListener('hashchange', () => location.reload());
route().catch((error) => status(String(error.message ?? error)));
