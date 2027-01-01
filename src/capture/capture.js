// The capture page: edits screenshots, trims and converts recordings, records
// the screen, and joins several tabs' PDFs into one. Bundled to
// dist/capture.js with gifenc and pdf-lib, which load nowhere else.
//
// The address says what to show:
//   #<id>[,<id>…]   screenshots or a recording, from the capture store
//   #merge=<ids>    PDFs of several tabs, to join
//   #record         screen, window or tab recording
//   #shot           a screenshot of another window or the whole screen
import { GIFEncoder, applyPalette, quantize } from 'gifenc';
import { PDFDocument } from 'pdf-lib';
import { clipName, getClip, putClip } from '../shared/clipstore.js';

const $ = (id) => document.getElementById(id);
const mb = (bytes) => (bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1e3))} KB` : `${(bytes / 1e6).toFixed(1)} MB`);
const status = (text) => ($('status').textContent = text);

function show(view) {
  for (const v of ['image-view', 'video-view', 'record-view', 'shot-view', 'merge-view', 'empty-view']) $(v).hidden = v !== view;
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
  cropDrag: null,
  picked: null,
  moving: null,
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
  // Cropping has its own buttons; the drawing ones step aside.
  document.body.classList.toggle('cropping', tool === 'crop');
  canvas.style.cursor = tool === 'select' ? 'default' : 'crosshair';
  if (tool !== 'select') pick(null);
  if (tool === 'crop') startCrop();
  else cancelCrop();
}

// --- Crop --------------------------------------------------------------------
// Opens on the whole picture, so the quickest crop is pulling an edge in.
// Drag an edge or corner to resize, inside to move, outside to draw afresh;
// the shape menu holds a ratio; Enter or a double-click applies.

const screenScale = () => canvas.getBoundingClientRect().width / canvas.width;

function cropAspect() {
  const v = $('crop-aspect').value;
  if (v === 'orig') return canvas.width / canvas.height;
  return Number(v) || null;
}

function startCrop() {
  if (!ed.base) return;
  ed.crop = { x: 0, y: 0, w: canvas.width, h: canvas.height };
  if (cropAspect()) fitAspect('se');
  showCrop();
}

function cancelCrop() {
  ed.crop = null;
  ed.cropDrag = null;
  $('crop').hidden = true;
}

function clampCrop() {
  const c = ed.crop;
  c.w = Math.min(Math.max(c.w, 1), canvas.width);
  c.h = Math.min(Math.max(c.h, 1), canvas.height);
  c.x = Math.min(Math.max(c.x, 0), canvas.width - c.w);
  c.y = Math.min(Math.max(c.y, 0), canvas.height - c.h);
}

// Holds the chosen ratio, keeping the corner opposite the one being pulled.
function fitAspect(handle = 'se') {
  const ratio = cropAspect();
  const c = ed.crop;
  if (!ratio || !c) return;
  const right = c.x + c.w;
  const bottom = c.y + c.h;
  let w = c.w;
  let h = w / ratio;
  if (handle === 'n' || handle === 's') w = (h = c.h) * ratio;
  else if (handle.length === 2 && c.h * ratio > c.w) w = (h = c.h) * ratio;
  else h = w / ratio;
  const maxW = Math.min(canvas.width, canvas.height * ratio);
  if (w > maxW) w = maxW, h = w / ratio;
  c.w = w;
  c.h = h;
  if (handle.includes('w')) c.x = right - w;
  if (handle.includes('n')) c.y = bottom - h;
  clampCrop();
}

function showCrop() {
  const c = ed.crop;
  if (!c) return;
  const k = screenScale();
  const el = $('crop');
  Object.assign(el.style, { left: `${c.x * k}px`, top: `${c.y * k}px`, width: `${c.w * k}px`, height: `${c.h * k}px` });
  el.hidden = false;
  // Near the bottom of the window, the buttons move inside the frame.
  const stage = $('stage').getBoundingClientRect();
  el.classList.toggle('flip', stage.top + (c.y + c.h) * k + 50 > innerHeight && c.h * k > 90);
  $('crop-size').textContent = `${Math.round(c.w)} × ${Math.round(c.h)}`;
  $('crop-apply').disabled = c.w < 4 || c.h < 4;
}

// Which part of the crop frame a point (in picture pixels) is on.
function cropHit(x, y) {
  const c = ed.crop;
  if (!c) return null;
  const tol = 10 / screenScale();
  const nearL = Math.abs(x - c.x) < tol;
  const nearR = Math.abs(x - (c.x + c.w)) < tol;
  const nearT = Math.abs(y - c.y) < tol;
  const nearB = Math.abs(y - (c.y + c.h)) < tol;
  const inX = x > c.x - tol && x < c.x + c.w + tol;
  const inY = y > c.y - tol && y < c.y + c.h + tol;
  const v = nearT && inX ? 'n' : nearB && inX ? 's' : '';
  const h = nearL && inY ? 'w' : nearR && inY ? 'e' : '';
  if (v || h) return v + h;
  if (x > c.x && x < c.x + c.w && y > c.y && y < c.y + c.h) return 'move';
  return null;
}

const CROP_CURSOR = { n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', move: 'move' };

function cropDown(x, y) {
  const hit = cropHit(x, y);
  ed.cropDrag = { mode: hit ?? 'draw', ox: x, oy: y, start: { ...ed.crop } };
  if (!hit) ed.crop = { x, y, w: 0, h: 0 };
}

function cropMove(x, y) {
  const d = ed.cropDrag;
  if (!d) {
    canvas.style.cursor = CROP_CURSOR[cropHit(x, y)] ?? 'crosshair';
    return;
  }
  const s = d.start;
  const c = ed.crop;
  x = Math.min(Math.max(x, 0), canvas.width);
  y = Math.min(Math.max(y, 0), canvas.height);
  if (d.mode === 'move') {
    Object.assign(c, { x: s.x + x - d.ox, y: s.y + y - d.oy });
    clampCrop();
  } else if (d.mode === 'draw') {
    Object.assign(c, { x: Math.min(d.ox, x), y: Math.min(d.oy, y), w: Math.abs(x - d.ox), h: Math.abs(y - d.oy) });
    fitAspect(`${y < d.oy ? 'n' : 's'}${x < d.ox ? 'w' : 'e'}`);
  } else {
    let x1 = s.x;
    let y1 = s.y;
    let x2 = s.x + s.w;
    let y2 = s.y + s.h;
    if (d.mode.includes('w')) x1 = Math.min(x, x2 - 4);
    if (d.mode.includes('e')) x2 = Math.max(x, x1 + 4);
    if (d.mode.includes('n')) y1 = Math.min(y, y2 - 4);
    if (d.mode.includes('s')) y2 = Math.max(y, y1 + 4);
    Object.assign(c, { x: x1, y: y1, w: x2 - x1, h: y2 - y1 });
    fitAspect(d.mode);
  }
  showCrop();
}

async function applyCrop() {
  const c = ed.crop;
  if (!c || c.w < 4 || c.h < 4) return;
  if (c.x <= 0 && c.y <= 0 && c.w >= canvas.width && c.h >= canvas.height) return setTool('arrow');
  const flat = await flatten();
  ed.history.push({ base: ed.base, objects: ed.objects });
  const r = { x: Math.round(c.x), y: Math.round(c.y), w: Math.round(c.w), h: Math.round(c.h) };
  const tmp = new OffscreenCanvas(r.w, r.h);
  tmp.getContext('2d').drawImage(flat, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
  ed.base = await createImageBitmap(tmp);
  ed.objects = [];
  ed.undone = [];
  sizeCanvas();
  setTool('arrow');
  render();
  status(`${r.w} × ${r.h}`);
}

function sizeCanvas() {
  canvas.width = ed.base.width;
  canvas.height = ed.base.height;
  // Shown at its real size on screen: a 2× screenshot at half size.
  canvas.style.width = `${Math.round(ed.base.width / (devicePixelRatio || 1))}px`;
}

// --- Select: move or delete a mark ------------------------------------------

function bounds(o) {
  if (o.type === 'pen') {
    const xs = o.points.map((p) => p[0]);
    const ys = o.points.map((p) => p[1]);
    return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
  }
  if (o.type === 'text') {
    const size = Math.max(14, o.width * 5);
    ctx.save();
    ctx.font = `700 ${size}px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif`;
    const w = ctx.measureText(o.text).width;
    ctx.restore();
    return { x: o.x1, y: o.y1, w, h: size * 1.2 };
  }
  return norm(o);
}

function objectAt(x, y) {
  const pad = 8 / screenScale();
  for (let i = ed.objects.length - 1; i >= 0; i--) {
    const b = bounds(ed.objects[i]);
    if (x >= b.x - pad && x <= b.x + b.w + pad && y >= b.y - pad && y <= b.y + b.h + pad) return ed.objects[i];
  }
  return null;
}

function pick(o) {
  ed.picked = o;
  const el = $('picked');
  if (!o) return void (el.hidden = true);
  const b = bounds(o);
  const k = screenScale();
  Object.assign(el.style, { left: `${b.x * k}px`, top: `${b.y * k}px`, width: `${b.w * k}px`, height: `${b.h * k}px` });
  el.hidden = false;
}

function shift(o, dx, dy) {
  for (const key of ['x1', 'x2']) if (o[key] != null) o[key] += dx;
  for (const key of ['y1', 'y2']) if (o[key] != null) o[key] += dy;
  if (o.points) o.points = o.points.map(([x, y]) => [x + dx, y + dy]);
}

function deletePicked() {
  if (!ed.picked) return;
  ed.objects = ed.objects.filter((o) => o !== ed.picked);
  ed.undone = [];
  pick(null);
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

const KEYS = { v: 'select', a: 'arrow', b: 'box', h: 'highlight', p: 'pen', t: 'text', c: 'crop' };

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
      sizeCanvas();
    }
    pick(null);
    render();
  };
  $('redo').onclick = () => {
    if (ed.undone.length) ed.objects.push(ed.undone.pop());
    render();
  };
  $('crop-apply').onclick = applyCrop;
  $('crop-cancel').onclick = cancelCrop;

  $('crop-aspect').onchange = () => {
    fitAspect('se');
    showCrop();
  };
  canvas.addEventListener('dblclick', () => ed.tool === 'crop' && applyCrop());

  canvas.addEventListener('pointerdown', (e) => {
    if (!ed.base) return;
    const [x, y] = point(e);
    if (ed.tool === 'text') return startText(e, x, y);
    canvas.setPointerCapture(e.pointerId);
    if (ed.tool === 'crop') return cropDown(x, y);
    if (ed.tool === 'select') {
      const o = objectAt(x, y);
      pick(o);
      if (o) ed.moving = { o, x, y };
      return;
    }
    ed.drawing = { type: ed.tool, color: ed.color, width: ed.width, x1: x, y1: y, x2: x, y2: y, points: [[x, y]] };
  });
  canvas.addEventListener('pointermove', (e) => {
    const [x, y] = point(e);
    if (ed.tool === 'crop') return ed.crop && cropMove(x, y);
    if (ed.tool === 'select') {
      if (!ed.moving) return void (canvas.style.cursor = objectAt(x, y) ? 'move' : 'default');
      shift(ed.moving.o, x - ed.moving.x, y - ed.moving.y);
      Object.assign(ed.moving, { x, y });
      pick(ed.moving.o);
      return render();
    }
    if (!ed.drawing) return;
    Object.assign(ed.drawing, { x2: x, y2: y });
    if (ed.drawing.type === 'pen') ed.drawing.points.push([x, y]);
    render();
  });
  canvas.addEventListener('pointerup', () => {
    if (ed.tool === 'crop') {
      if (ed.cropDrag?.mode === 'draw' && (ed.crop.w < 4 || ed.crop.h < 4)) ed.crop = ed.cropDrag.start;
      ed.cropDrag = null;
      return showCrop();
    }
    if (ed.moving) {
      ed.moving = null;
      return;
    }
    if (!ed.drawing) return;
    const o = ed.drawing;
    ed.drawing = null;
    if (o.type === 'pen' ? o.points.length > 1 : Math.hypot(o.x2 - o.x1, o.y2 - o.y1) > 3) {
      ed.objects.push(o);
      ed.undone = [];
    }
    render();
  });
  addEventListener('resize', () => {
    showCrop();
    pick(ed.picked);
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
    } else if (!mod && KEYS[e.key]) {
      setTool(KEYS[e.key]);
    } else if (e.key === 'Enter' && ed.crop) applyCrop();
    else if ((e.key === 'Delete' || e.key === 'Backspace') && ed.picked) {
      e.preventDefault();
      deletePicked();
    } else if (e.key === 'Escape') {
      if (ed.tool === 'crop') setTool('arrow');
      pick(null);
    }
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
  sizeCanvas();
  render();
  if (ed.clip.startCrop) setTool('crop');
  status(`${bmp.width} × ${bmp.height}`);
  if (ed.clip.autoCopy) {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': ed.clip.blob })]);
      $('image-note').hidden = false;
      $('image-note').textContent = 'Copied to the clipboard. The page you took it from couldn’t, so it opened here.';
    } catch {
      // Not focused yet; the Copy button is right there.
    }
  }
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
  $('trim-start').value = '0.0';
  $('trim-end').value = video.duration.toFixed(1);
  // Never larger than the recording itself.
  if (video.videoWidth < Number($('gif-width').value)) $('gif-width').value = [...$('gif-width').options].map((o) => o.value).findLast((v) => Number(v) && Number(v) <= video.videoWidth) ?? '0';
  $('trim-start').max = $('trim-end').max = video.duration.toFixed(1);
  $('video-size').textContent = `${video.videoWidth} × ${video.videoHeight} · ${video.duration.toFixed(1)} s · ${mb(clip.blob.size)}`;
  const ext = clip.blob.type.includes('mp4') ? 'mp4' : 'webm';
  const range = () => {
    const start = Math.max(0, Number($('trim-start').value) || 0);
    const end = Math.min(video.duration, Number($('trim-end').value) || video.duration);
    return end > start ? { start, end } : { start: 0, end: video.duration };
  };
  // Once there's a trim, saving it is what you came for.
  const offer = () => {
    const { start, end } = range();
    const trimmed = start > 0.05 || end < video.duration - 0.05;
    $('save-trimmed').hidden = !trimmed;
    $('save-trimmed').className = trimmed ? 'primary' : '';
    $('save-video').className = trimmed ? '' : 'primary';
    $('save-video').textContent = trimmed ? 'Save full video' : 'Save video';
  };
  $('trim-start').oninput = $('trim-end').oninput = offer;
  $('mark-start').onclick = () => (($('trim-start').value = video.currentTime.toFixed(1)), offer());
  $('mark-end').onclick = () => (($('trim-end').value = video.currentTime.toFixed(1)), offer());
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

function openRecorder() {
  show('record-view');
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

// --- Screenshot of a window or the screen ------------------------------------
// One frame from Chrome's share picker, opened in the editor with the crop
// frame up, which is how you take part of the screen.

function openShot() {
  show('shot-view');
  document.title = 'Screenshot · Scout';
  $('shot-start').onclick = async () => {
    let display;
    try {
      display = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 5 }, audio: false, selfBrowserSurface: 'exclude', monitorTypeSurfaces: 'include' });
    } catch (error) {
      return status(error.name === 'NotAllowedError' ? 'Cancelled.' : `Couldn’t start: ${error.message}`);
    }
    try {
      const video = Object.assign(document.createElement('video'), { muted: true, playsInline: true, srcObject: display });
      await video.play();
      for (let s = Number($('shot-delay').value); s > 0; s--) {
        $('shot-time').textContent = `Taking it in ${s}…`;
        await new Promise((r) => setTimeout(r, 1000));
      }
      // A frame or two for the picture to settle after sharing starts.
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 150)));
      const c = new OffscreenCanvas(video.videoWidth, video.videoHeight);
      c.getContext('2d').drawImage(video, 0, 0);
      const blob = await c.convertToBlob({ type: 'image/png' });
      const label = display.getVideoTracks()[0]?.label || 'Screen';
      const id = await putClip({ blob, kind: 'image', url: '', title: label, startCrop: true });
      location.hash = id;
    } finally {
      display.getTracks().forEach((t) => t.stop());
    }
  };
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
  if (hash === 'record') return openRecorder();
  if (hash === 'shot') return openShot();
  if (hash.startsWith('merge=')) return openMerge(hash.slice(6).split(',').filter(Boolean));
  const clips = (await Promise.all(hash.split(',').filter(Boolean).map((id) => getClip(id).catch(() => null)))).filter(Boolean);
  if (!clips.length) return show('empty-view');
  if (clips[0].kind === 'video') return openVideo(clips[0]);
  return openImages(clips);
}

addEventListener('hashchange', () => location.reload());
route().catch((error) => status(String(error.message ?? error)));

$('close-tab').addEventListener('click', () => window.close());
