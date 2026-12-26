// Full-page capture without the debugger permission, which some managed
// browsers don't allow: scroll through the page, take Chrome's ordinary
// screenshot of each screenful, and join them. The page has to stay in front
// while it runs. kit.js uses this only when chrome.debugger isn't there.
import { imagePdf } from '../shared/imagepdf.js';
import { pdfPlan, tilePlan } from '../shared/capture.js';

// Chrome allows two captureVisibleTab calls a second.
const SHOT_GAP = 520;
const PT = 72 / 96;
const JPEG = { type: 'image/jpeg', quality: 0.9 };

const inPage = (tabId, func, args = []) => chrome.scripting.executeScript({ target: { tabId }, func, args }).then((r) => r[0]?.result);

// Sticky elements stay in their place in the page; fixed ones show in the
// first screenful only, the way a header appears once in a full-page shot.
function setUp() {
  const el = document.scrollingElement ?? document.documentElement;
  const saved = [];
  const pin = (node, css) => {
    saved.push([node, node.getAttribute('style')]);
    for (const [k, v] of Object.entries(css)) node.style.setProperty(k, v, 'important');
  };
  window.__scoutShot = { saved, pin, x: el.scrollLeft, y: el.scrollTop, hidden: new Set() };
  pin(document.documentElement, { 'scroll-behavior': 'auto', 'scroll-snap-type': 'none' });
  if (document.body) pin(document.body, { 'scroll-behavior': 'auto', 'scroll-snap-type': 'none' });
  for (const node of document.querySelectorAll('body *')) {
    if (getComputedStyle(node).position === 'sticky') pin(node, { position: 'relative', top: 'auto', bottom: 'auto', left: 'auto', right: 'auto' });
  }
  const links = [];
  for (const a of document.querySelectorAll('a[href]')) {
    if (!/^(https?|mailto):/.test(a.href)) continue;
    for (const r of a.getClientRects()) if (r.width > 1 && r.height > 1) links.push({ url: a.href, x: r.left + scrollX, y: r.top + scrollY, width: r.width, height: r.height });
    if (links.length > 5000) break;
  }
  return { width: el.clientWidth, viewWidth: innerWidth, height: el.scrollHeight, dpr: devicePixelRatio, links };
}

async function scrollToY(y, hideFixed) {
  const el = document.scrollingElement ?? document.documentElement;
  const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  // A smooth scroll already under way can carry the page past an instant
  // one, so ask until it stays.
  for (let i = 0; i < 10; i++) {
    el.scrollTo({ left: el.scrollLeft, top: y, behavior: 'instant' });
    await frame();
    if (Math.abs(el.scrollTop - Math.min(y, el.scrollHeight - el.clientHeight)) <= 1) break;
  }
  if (hideFixed) {
    // Looked for again each time: many headers only turn fixed once you scroll.
    const { pin, hidden } = window.__scoutShot;
    for (const node of document.querySelectorAll('body *')) {
      if (hidden.has(node) || getComputedStyle(node).position !== 'fixed') continue;
      hidden.add(node);
      pin(node, { opacity: '0', transition: 'none', animation: 'none' });
    }
  }
  await frame();
  return { x: el.scrollLeft, y: el.scrollTop, viewHeight: el.clientHeight };
}

const measure = () => {
  const el = document.scrollingElement ?? document.documentElement;
  return { x: el.scrollLeft, y: el.scrollTop, viewHeight: el.clientHeight };
};

function putBack() {
  const s = window.__scoutShot;
  if (!s) return;
  delete window.__scoutShot;
  // The page's own scroll-behavior comes back last, so the jump isn't animated.
  (document.scrollingElement ?? document.documentElement).scrollTo({ left: s.x, top: s.y, behavior: 'instant' });
  for (const [node, style] of s.saved.reverse()) {
    node.setAttribute('style', style ?? ''); // set first: removing one changed through .style leaves style=""
    if (style == null) node.removeAttribute('style');
  }
}

let lastShot = 0;
async function shoot(tabId, windowId) {
  const wait = lastShot + SHOT_GAP - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  // The screenshot is of whatever tab is in front, so make sure, before and
  // after, that it's this one.
  const inFront = async () => {
    const tab = await chrome.tabs.get(tabId);
    if (!tab.active || tab.windowId !== windowId) throw new Error('The capture stopped because you switched tabs. Without the debugger permission, Scout can only capture the tab in front.');
  };
  await inFront();
  const url = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
  lastShot = Date.now();
  await inFront();
  return createImageBitmap(await (await fetch(url)).blob());
}

// Runs fn with a function that draws any stretch of the page to a canvas.
async function withPage(tabId, fn) {
  const { windowId } = await chrome.tabs.get(tabId);
  const page = await inPage(tabId, setUp);
  let shotHeight = 0; // of the shot before, in page pixels
  let last = null; // the latest screenful: { bmp, x, y, height }
  const strip = async (area, { fixedOnce = true } = {}) => {
    let canvas;
    let ctx;
    let scale;
    const bottom = area.y + area.height;
    for (let y = area.y; y < bottom - 0.5; y = last.y + last.height) {
      if (!last || y < last.y || y >= last.y + last.height - 0.5) {
        last?.bmp.close();
        last = null;
        for (let tries = 0; !last; tries++) {
          const at = await inPage(tabId, scrollToY, [y, !fixedOnce || y > 0]);
          const bmp = await shoot(tabId, windowId);
          const height = (bmp.height * page.viewWidth) / bmp.width;
          // If the page scrolled or its window changed size (an info bar
          // opening, say) around the shot, take it again. A size that differs
          // from the page's own but holds from shot to shot has settled.
          const now = await inPage(tabId, measure);
          const steady = now.y === at.y && now.viewHeight === at.viewHeight && (Math.abs(height - at.viewHeight) < 24 || Math.abs(height - shotHeight) < 1);
          shotHeight = height;
          if (steady || tries === 4) last = { ...at, bmp, height: Math.min(at.viewHeight, height) };
          else bmp.close();
        }
      }
      scale ??= last.bmp.width / page.viewWidth;
      canvas ??= new OffscreenCanvas(Math.max(1, Math.round(area.width * scale)), Math.max(1, Math.round(area.height * scale)));
      if (!ctx) {
        ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
      // The page got shorter on the way down; what's left stays white.
      if (last.y + last.height <= y) break;
      // From y down, so a screenful that overlaps the last one doesn't draw
      // over it, and never the scrollbar beside the page.
      const sy = Math.round((y - last.y) * scale);
      const sh = Math.round(last.height * scale) - sy;
      const sw = Math.min(Math.round(page.width * scale), last.bmp.width);
      if (sh > 0) ctx.drawImage(last.bmp, 0, sy, sw, sh, Math.round((last.x - area.x) * scale), Math.round((y - area.y) * scale), sw, sh);
    }
    return canvas;
  };
  try {
    return await fn({ page, strip });
  } finally {
    last?.bmp.close();
    await inPage(tabId, putBack).catch(() => {});
  }
}

// The whole page, or one tall rectangle of it, as images. Same shape of
// result as the debugger's route in kit.js.
export function scrollImage(tabId, { format, clip = null }) {
  return withPage(tabId, async ({ page, strip }) => {
    const area = clip ?? { x: 0, y: 0, width: page.width, height: page.height };
    const parts = [];
    for (const { x, y, width, height } of tilePlan({ ...area, dpr: page.dpr }).parts) {
      const canvas = await strip({ x, y, width, height }, { fixedOnce: !clip });
      parts.push(await canvas.convertToBlob({ type: `image/${format}`, quality: 0.92 }));
    }
    return { parts, dpr: page.dpr };
  });
}

// The whole page as a PDF of pictures, laid out the way Chrome's printer
// would: one long sheet, or Letter or A4. Links work; text is part of the
// picture.
export function scrollPdf(tabId, { layout, pageInfo, title, url }) {
  return withPage(tabId, async ({ page, strip }) => {
    const plan = pdfPlan({ width: page.width, height: page.height, layout, pageInfo });
    const [left, top] = [plan.marginLeft * 72, plan.marginTop * 72];
    const [sheetW, sheetH] = [plan.paperWidth * 72, plan.paperHeight * 72];
    const k = PT * plan.scale; // page pixels to points
    const perSheet = Math.floor((sheetH - top - plan.marginBottom * 72) / k);
    const count = Math.ceil(page.height / perSheet);
    const sheets = [];
    for (let i = 0; i < count; i++) {
      const from = i * perSheet;
      const height = Math.min(perSheet, page.height - from);
      const images = [];
      for (const part of tilePlan({ y: from, width: page.width, height, dpr: page.dpr }).parts) {
        const canvas = await strip(part);
        images.push({ ...(await jpeg(canvas)), x: left, y: top + (part.y - from) * k, width: part.width * k, height: part.height * k });
      }
      if (pageInfo) {
        const line = { width: sheetW - 36, height: 12, x: 18 };
        images.push({ ...(await caption(title, new Date().toLocaleDateString(), line)), ...line, y: Math.max(2, top / 2 - 6) });
        images.push({ ...(await caption(url, `${i + 1}/${count}`, line)), ...line, y: sheetH - Math.max(14, plan.marginBottom * 36 + 6) });
      }
      const links = page.links
        .filter((l) => l.y < from + height && l.y + l.height > from)
        .map((l) => {
          const y0 = Math.max(l.y, from);
          return { url: l.url, x: left + l.x * k, y: top + (y0 - from) * k, width: l.width * k, height: (Math.min(l.y + l.height, from + height) - y0) * k };
        });
      sheets.push({ width: sheetW, height: sheetH, images, links });
    }
    const bytes = imagePdf({ sheets, title, producer: `Scout ${chrome.runtime.getManifest().version}` });
    return { blob: new Blob([bytes], { type: 'application/pdf' }), pages: count };
  });
}

const jpeg = async (canvas) => ({ jpeg: new Uint8Array(await (await canvas.convertToBlob(JPEG)).arrayBuffer()), w: canvas.width, h: canvas.height });

// A header or footer line, drawn as a picture so any script comes out right.
function caption(start, end, { width, height }) {
  const s = 4;
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(width * s)), height * s);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(s, s);
  ctx.fillStyle = '#666';
  ctx.font = '8px -apple-system, Helvetica, Arial, sans-serif';
  ctx.textBaseline = 'middle';
  const endWidth = ctx.measureText(end).width;
  let shown = String(start ?? '');
  while (shown && ctx.measureText(shown).width > width - endWidth - 12) shown = `${shown.slice(0, -2)}…`.replace(/……$/, '…');
  ctx.fillText(shown, 0, height / 2);
  ctx.fillText(end, width - endWidth, height / 2);
  return jpeg(canvas);
}
