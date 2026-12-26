// Everyday tools: the work five single-purpose extensions used to do.
//   Recipe filter   (Recipe Filter)      src/content/recipes.js
//   Wikipedia first (Make Wikipedia #1)  src/content/wiki.js
//   Ratings         (RateFlix)           src/content/ratings.js
//   Page capture    (FireShot)           full-page PDF and image, here
//   Screenshots and recording (Chrome Capture)  here, src/capture/, src/offscreen/
// The worker side: lookups with receipts, captures through the debugger
// protocol, and tab recording through the offscreen document. The work copy
// (scripts/work.mjs) has neither the debugger nor, until you allow it, tab
// recording; captures then scroll and join (scrollshot.js), and recording
// goes through Chrome's own picker.
import { addReceipt, cached, updateTab } from './store.js';
import { getSettings } from './settings.js';
import { offscreen } from './escalate.js';
import { logActivity } from './activity.js';
import { downloadOwn } from './guards.js';
import { clipName, putClip } from '../shared/clipstore.js';
import { omdbUrl, parseIndiewireGrade, parseOmdb, pickIndiewireReview, pickWikidata, wikidataRatings } from '../shared/ratings.js';
import { pdfPlan, tilePlan } from '../shared/capture.js';
import { scrollImage, scrollPdf } from './scrollshot.js';
import { EVERYDAY_DEFAULTS, cleanEveryday } from '../shared/everyday.js';

export { EVERYDAY_DEFAULTS, cleanEveryday };

async function everyday() {
  const { shields } = await chrome.storage.local.get('shields');
  return cleanEveryday(shields?.everyday);
}

// --- Ratings ---------------------------------------------------------------

const WEEK = 7 * 24 * 60 * 60 * 1000;

async function getJson(url, init) {
  const res = await fetch(url, { credentials: 'omit', ...init });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function fromOmdb(settings, q) {
  const base = settings.omdbBase || undefined;
  const type = q.series ? 'series' : q.series === false ? 'movie' : undefined;
  let r = parseOmdb(await getJson(omdbUrl(base, settings.omdbKey, q.imdbID ? { imdbID: q.imdbID } : { title: q.title, year: q.year, type })));
  // Netflix's year can be a re-release's or the latest season's; RateFlix
  // retried without it, and so does Scout.
  if (!r && q.year) r = parseOmdb(await getJson(omdbUrl(base, settings.omdbKey, { title: q.title, type })));
  if (!r && type) r = parseOmdb(await getJson(omdbUrl(base, settings.omdbKey, { title: q.title })));
  return r;
}

async function fromWikidata(settings, q) {
  const base = settings.wikidataBase || 'https://www.wikidata.org';
  const search = await getJson(`${base}/w/api.php?action=wbsearchentities&format=json&origin=*&type=item&limit=7&language=en&uselang=en&search=${encodeURIComponent(q.title)}`);
  const ids = (search.search ?? []).map((s) => s.id).filter((id) => /^Q\d+$/.test(id));
  if (!ids.length) return null;
  const got = await getJson(`${base}/w/api.php?action=wbgetentities&format=json&origin=*&props=claims|labels&languages=en&ids=${ids.join('|')}`);
  return wikidataRatings(pickWikidata(got.entities ?? {}, ids, { year: q.year }));
}

async function fromIndiewire(settings, { title, year }) {
  const base = settings.indiewireBase || 'https://www.indiewire.com';
  const posts = await getJson(`${base}/wp-json/wp/v2/posts?per_page=8&_fields=link,title,date,content&search=${encodeURIComponent(`${title} review`)}`);
  const post = pickIndiewireReview(Array.isArray(posts) ? posts : [], { title, year });
  const grade = post && parseIndiewireGrade(post.content?.rendered);
  return grade ? { value: grade, url: post.link, at: String(post.date ?? '').slice(0, 10) } : null;
}

async function ratings(q) {
  const title = String(q.title ?? '').trim().slice(0, 120);
  if (!title) return null;
  const query = {
    title,
    year: Number(q.year) || null,
    series: q.series == null ? undefined : Boolean(q.series),
    imdbID: /^tt\d+$/.test(q.imdbID ?? '') ? q.imdbID : null,
  };
  const settings = await getSettings();
  const source = settings.omdbKey ? 'omdb' : 'wikidata';
  const key = `ratings:${source}:${query.imdbID ?? `${title.toLowerCase()}|${query.year ?? ''}|${query.series ?? ''}`}`;
  const sent = `the title “${title}”${query.year ? ` (${query.year})` : ''}`;
  const reason = 'Ratings for a film or show you looked at';
  const show = await cached(key, WEEK, async () => {
    const r = source === 'omdb' ? await fromOmdb(settings, query) : await fromWikidata(settings, query);
    await addReceipt({ service: source === 'omdb' ? 'www.omdbapi.com' : 'www.wikidata.org', sent, reason });
    return r;
  }).catch(() => null);
  // IndieWire grades films and shows from their premiere; the year the
  // other source found is the better one to match on.
  const iwTitle = show?.title ?? title;
  const iwYear = Number(String(show?.year ?? '').slice(0, 4)) || query.year;
  const indiewire = await cached(`ratings:iw:${iwTitle.toLowerCase()}|${iwYear ?? ''}`, WEEK, async () => {
    const r = await fromIndiewire(settings, { title: iwTitle, year: iwYear });
    await addReceipt({ service: 'www.indiewire.com', sent: `a search for “${iwTitle} review”`, reason });
    return r;
  }).catch(() => null);
  if (!show && !indiewire) return null;
  return { ...(show ?? { title }), indiewire };
}

// --- Wikipedia summary card (opt in) ----------------------------------------

async function wikiSummary({ q, lang }) {
  const e = await everyday();
  if (!e.wikiCard) return null;
  const query = String(q ?? '').trim().slice(0, 200);
  const l = /^[a-z]{2,3}(-[a-z]+)?$/i.test(lang) ? lang.toLowerCase() : 'en';
  if (!query) return null;
  const settings = await getSettings();
  const base = settings.wikipediaBase || `https://${l}.wikipedia.org`;
  return cached(`wiki:${l}:${query.toLowerCase()}`, WEEK, async () => {
    const found = await getJson(`${base}/w/rest.php/v1/search/page?limit=1&q=${encodeURIComponent(query)}`);
    await addReceipt({ service: new URL(base).hostname, sent: `your search “${query.slice(0, 80)}”`, reason: 'Wikipedia card: page one had no Wikipedia result' });
    const page = found.pages?.[0];
    if (!page) return null;
    const summary = await getJson(`${base}/api/rest_v1/page/summary/${encodeURIComponent(page.key)}`).catch(() => null);
    return {
      title: summary?.title ?? page.title,
      description: summary?.description ?? page.description ?? '',
      extract: (summary?.extract ?? String(page.excerpt ?? '').replace(/<[^>]+>/g, '')).slice(0, 420),
      thumbnail: summary?.thumbnail?.source ?? (page.thumbnail?.url ? new URL(page.thumbnail.url, 'https:').href : ''),
      url: summary?.content_urls?.desktop?.page ?? `${base}/wiki/${encodeURIComponent(page.key)}`,
    };
  });
}

// --- Capture -----------------------------------------------------------------

const b64ToBlob = (b64, type) => new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type });

async function blobToDataUrl(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${blob.type};base64,${btoa(s)}`;
}

function capturable(tab) {
  if (!/^(https?|file):/.test(tab?.url ?? '') || /^https:\/\/chrome(webstore)?\.google\.com\/(webstore|detail)/.test(tab.url)) {
    throw new Error('Chrome doesn’t let extensions capture this page. Web pages only.');
  }
}

// Absent when the manifest doesn't ask for the permission.
const hasDebugger = () => Boolean(chrome.debugger);

async function withDebugger(tabId, fn) {
  const target = { tabId };
  try {
    await chrome.debugger.attach(target, '1.3');
  } catch (error) {
    throw new Error(/already attached/i.test(error.message) ? 'Close DevTools’ device toolbar or another debugger on this tab, then try again.' : `Couldn’t capture this page: ${error.message}`);
  }
  const send = (method, params = {}) => chrome.debugger.sendCommand(target, method, params);
  try {
    return await fn(send);
  } finally {
    await chrome.debugger.detach(target).catch(() => {});
  }
}

// Scrolls through the page once so lazy images load, then back to where you
// were. Capped, so an endless feed doesn't scroll forever.
async function preload(tabId) {
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId },
    func: async () => {
      const el = document.scrollingElement ?? document.documentElement;
      const start = el.scrollTop;
      const step = Math.max(400, innerHeight * 0.9);
      const end = Math.min(el.scrollHeight, 60000);
      for (let y = step; y < end; y += step) {
        el.scrollTo({ top: y, behavior: 'instant' }); // whatever the page's own scroll-behavior
        await new Promise((r) => setTimeout(r, 90));
      }
      el.scrollTo({ top: 0, behavior: 'instant' });
      // Images that started loading on the way down.
      await Promise.race([
        Promise.all([...document.images].filter((i) => !i.complete).map((i) => new Promise((r) => i.addEventListener('load', r, { once: true }) || i.addEventListener('error', r, { once: true })))),
        new Promise((r) => setTimeout(r, 1500)),
      ]);
      return start;
    },
  });
  return result ?? 0;
}

const restoreScroll = (tabId, y) => chrome.scripting.executeScript({ target: { tabId }, func: (top) => (document.scrollingElement ?? document.documentElement).scrollTo({ top, behavior: 'instant' }), args: [y] }).catch(() => {});

// Printing to PDF lays the page out again at the paper's size, which breaks
// two things a screen capture shouldn't change: anything sized to the window
// (a 100vh hero would fill a 200-inch page) and fixed headers (repeated on
// every page). Scout measures which elements change height when the window
// does, pins them at their on-screen size, and turns fixed elements into
// absolutely placed ones for the print. Everything is put back afterwards.
async function pinForPrint(tabId, send, metrics) {
  const measure = () =>
    chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        const all = document.querySelectorAll('body *');
        const out = new Array(all.length);
        for (let i = 0; i < all.length; i++) out[i] = all[i].getBoundingClientRect().height;
        return out;
      },
    }).then((r) => r[0].result);
  const before = await measure();
  const { clientWidth: width, clientHeight: height } = metrics.cssLayoutViewport;
  await send('Emulation.setDeviceMetricsOverride', { width, height: height + 160, deviceScaleFactor: 0, mobile: false });
  const after = await measure().finally(() => send('Emulation.clearDeviceMetricsOverride'));
  const changed = before.map((h, i) => (Math.abs((after[i] ?? h) - h) > 2 ? i : -1)).filter((i) => i >= 0);
  await chrome.scripting.executeScript({
    target: { tabId },
    func: (changedIdx, heights) => {
      const all = document.querySelectorAll('body *');
      const pinned = [];
      const pin = (el, css) => {
        pinned.push([el, el.getAttribute('style')]);
        for (const [k, v] of Object.entries(css)) el.style.setProperty(k, v, 'important');
      };
      for (const i of changedIdx) if (all[i]) pin(all[i], { height: `${heights[i]}px`, 'min-height': '0', 'max-height': 'none' });
      for (const el of all) {
        const cs = getComputedStyle(el);
        if (cs.position === 'fixed' && cs.display !== 'none') {
          const r = el.getBoundingClientRect();
          pin(el, { position: 'absolute', top: `${r.top + scrollY}px`, left: `${r.left + scrollX}px`, bottom: 'auto', right: 'auto', width: `${r.width}px` });
        }
      }
      window.__scoutPinned = pinned;
    },
    args: [changed, before],
  });
}

const unpin = (tabId) =>
  chrome.scripting.executeScript({
    target: { tabId },
    func: () => {
      for (const [el, style] of (window.__scoutPinned ?? []).reverse()) {
        if (style == null) el.removeAttribute('style');
        else el.setAttribute('style', style);
      }
      delete window.__scoutPinned;
    },
  }).catch(() => {});

async function pagePdf(tabId, options) {
  const tab = await chrome.tabs.get(tabId);
  capturable(tab);
  const scrollY = options.lazyLoad ? await preload(tabId) : null;
  try {
    if (!hasDebugger()) return { ...(await scrollPdf(tabId, { layout: options.pdf, pageInfo: options.pageInfo, title: tab.title ?? '', url: tab.url })), tab };
    return await withDebugger(tabId, async (send) => {
      const metrics = await send('Page.getLayoutMetrics');
      await pinForPrint(tabId, send, metrics);
      try {
        const size = (await send('Page.getLayoutMetrics')).cssContentSize;
        await send('Emulation.setEmulatedMedia', { media: 'screen' });
        const plan = pdfPlan({ width: metrics.cssLayoutViewport.clientWidth, height: size.height, layout: options.pdf, pageInfo: options.pageInfo });
        const { data } = await send('Page.printToPDF', {
          ...plan,
          printBackground: true,
          preferCSSPageSize: false,
          generateTaggedPDF: true,
          generateDocumentOutline: true,
          ...(options.pageInfo
            ? {
                displayHeaderFooter: true,
                headerTemplate: '<div style="font:8px -apple-system,Helvetica,Arial,sans-serif;width:100%;padding:0 24px;color:#666;display:flex;justify-content:space-between"><span class="title"></span><span class="date"></span></div>',
                footerTemplate: '<div style="font:8px -apple-system,Helvetica,Arial,sans-serif;width:100%;padding:0 24px;color:#666;display:flex;justify-content:space-between"><span class="url"></span><span><span class="pageNumber"></span>/<span class="totalPages"></span></span></div>',
              }
            : { displayHeaderFooter: false }),
        });
        return { blob: b64ToBlob(data, 'application/pdf'), tab, pages: plan.pages };
      } finally {
        await send('Emulation.setEmulatedMedia', { media: '' }).catch(() => {});
        await unpin(tabId);
      }
    });
  } finally {
    if (scrollY != null) await restoreScroll(tabId, scrollY);
  }
}

// A full-page image, in tiles a GPU can hold, stitched together. Past what
// a canvas can hold (32,767 pixels tall), it comes back as several images.
async function pageImage(tabId, options, clip = null) {
  const tab = await chrome.tabs.get(tabId);
  capturable(tab);
  const scrollY = options.lazyLoad && !clip ? await preload(tabId) : null;
  try {
    if (!hasDebugger()) return { ...(await scrollImage(tabId, { format: options.image === 'jpeg' ? 'jpeg' : 'png', clip })), tab };
    return await withDebugger(tabId, async (send) => {
      const metrics = await send('Page.getLayoutMetrics');
      const [{ result: dpr }] = await chrome.scripting.executeScript({ target: { tabId }, func: () => devicePixelRatio });
      const area = clip ?? { x: 0, y: 0, width: metrics.cssLayoutViewport.clientWidth, height: metrics.cssContentSize.height };
      const plan = tilePlan({ ...area, dpr });
      const format = options.image === 'jpeg' ? 'jpeg' : 'png';
      const parts = [];
      for (const part of plan.parts) {
        const tiles = [];
        for (const t of part.tiles) {
          const { data } = await send('Page.captureScreenshot', { format, quality: format === 'jpeg' ? 92 : undefined, captureBeyondViewport: true, fromSurface: true, clip: { ...t, scale: 1 } });
          tiles.push({ ...t, blob: b64ToBlob(data, `image/${format}`) });
        }
        parts.push(tiles.length === 1 ? tiles[0].blob : await stitch(tiles, part, dpr, format));
      }
      return { parts, tab, dpr };
    });
  } finally {
    if (scrollY != null) await restoreScroll(tabId, scrollY);
  }
}

async function stitch(tiles, part, dpr, format) {
  const canvas = new OffscreenCanvas(Math.round(part.width * dpr), Math.round(part.height * dpr));
  const ctx = canvas.getContext('2d');
  for (const t of tiles) {
    const bmp = await createImageBitmap(t.blob);
    ctx.drawImage(bmp, 0, Math.round((t.y - part.y) * dpr));
    bmp.close();
  }
  return canvas.convertToBlob({ type: `image/${format}`, quality: 0.92 });
}

async function cropVisible(tab, rect, dpr) {
  const shot = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  const bmp = await createImageBitmap(await (await fetch(shot)).blob());
  const s = bmp.width / (rect.viewportWidth || bmp.width / dpr);
  const sx = Math.max(0, Math.round(rect.vx * s));
  const sy = Math.max(0, Math.round(rect.vy * s));
  const w = Math.min(bmp.width - sx, Math.round(rect.width * s));
  const h = Math.min(bmp.height - sy, Math.round(rect.height * s));
  const canvas = new OffscreenCanvas(Math.max(1, w), Math.max(1, h));
  canvas.getContext('2d').drawImage(bmp, sx, sy, w, h, 0, 0, w, h);
  bmp.close();
  return canvas.convertToBlob({ type: 'image/png' });
}

async function reencode(blob, type) {
  const bmp = await createImageBitmap(blob);
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(bmp, 0, 0);
  bmp.close();
  return c.convertToBlob({ type, quality: 0.92 });
}

// The worker has no clipboard; the page you were on does, and it still has
// focus from the click on Copy. True, or why not: when the page won't allow it, the
// capture then opens in the editor, whose Copy always works.
async function copyInTab(tabId, blob) {
  const dataUrl = await blobToDataUrl(blob);
  const [{ result } = {}] = await chrome.scripting.executeScript({
    target: { tabId },
    func: async (url) => {
      if (!navigator.clipboard?.write) return 'this page has no clipboard (not https)';
      try {
        // Decoded by hand: a page's security policy can refuse fetch('data:').
        const bin = atob(url.slice(url.indexOf(',') + 1));
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const png = new Blob([bytes], { type: 'image/png' });
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
        return true;
      } catch (error) {
        return String(error?.message ?? error);
      }
    },
    args: [dataUrl],
  }).catch((error) => [{ result: error.message }]);
  return result ?? 'no answer from the page';
}

function openEditor(tab, id) {
  return chrome.tabs.create({ url: chrome.runtime.getURL(`src/capture/capture.html#${id}`), index: tab ? tab.index + 1 : undefined, openerTabId: tab?.id, windowId: tab?.windowId });
}

async function download(blob, filename) {
  return downloadOwn(await blobToDataUrl(blob), filename);
}

// The area picker: a layer over the page that returns a rectangle you drew,
// or the element you clicked.
const snips = new Map();
async function pickArea(tabId) {
  await chrome.scripting.executeScript({ target: { tabId }, files: ['dist/snip.js'] });
  return new Promise((resolve) => {
    snips.get(tabId)?.(null);
    snips.set(tabId, resolve);
    setTimeout(() => snips.get(tabId) === resolve && (snips.delete(tabId), resolve(null)), 120_000);
  });
}

async function capture({ tabId, mode }) {
  const tab = await chrome.tabs.get(tabId);
  capturable(tab);
  const options = (await everyday()).capture;
  const meta = { url: tab.url, title: tab.title ?? '' };
  if (mode === 'pdf') {
    const { blob, pages } = await pagePdf(tabId, options);
    const name = clipName(tab.url, tab.title, 'pdf');
    await download(blob, name);
    logActivity({ kind: 'capture', host: new URL(tab.url).hostname, text: `Saved ${tab.title?.slice(0, 60) || tab.url} as a full-page PDF${pages > 1 ? ` (${pages} pages)` : ''}.` });
    return { saved: name, pages };
  }
  if (mode === 'visible') {
    const shot = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
    const id = await putClip({ blob: await (await fetch(shot)).blob(), kind: 'image', ...meta });
    await openEditor(tab, id);
    return { id };
  }
  if (mode === 'area') {
    const rect = await pickArea(tabId);
    if (!rect) return { cancelled: true };
    // Inside the window: Chrome's ordinary screenshot, no debugger banner.
    // Taller than the window (a long element): the full-page route.
    const fits = rect.vy >= 0 && rect.vx >= 0 && rect.vy + rect.height <= rect.viewportHeight + 1 && rect.vx + rect.width <= rect.viewportWidth + 1;
    let blob;
    if (fits) blob = await cropVisible(tab, rect, rect.dpr);
    else blob = (await pageImage(tabId, options, { x: rect.x, y: rect.y, width: rect.width, height: rect.height })).parts[0];
    // The picker's own buttons: straight to Downloads, straight to the
    // clipboard, or into the editor.
    if (rect.action === 'save') {
      const jpeg = options.image === 'jpeg';
      const name = clipName(tab.url, tab.title, jpeg ? 'jpg' : 'png');
      await download(jpeg ? await reencode(blob, 'image/jpeg') : blob, name);
      return { saved: name };
    }
    let copyFailed;
    if (rect.action === 'copy') {
      const copied = await copyInTab(tabId, blob);
      if (copied === true) {
        notify('Copied to the clipboard');
        return { copied: true };
      }
      copyFailed = copied;
    }
    // A page that can't copy (an http:// page has no clipboard) hands the
    // picture to the editor, which copies it as it opens.
    const id = await putClip({ blob, kind: 'image', ...meta, ...(copyFailed ? { autoCopy: true } : {}) });
    await openEditor(tab, id);
    return copyFailed ? { id, copyFailed } : { id };
  }
  if (mode === 'full') {
    const { parts } = await pageImage(tabId, options);
    const ids = [];
    for (const [i, blob] of parts.entries()) ids.push(await putClip({ blob, kind: 'image', part: parts.length > 1 ? `${i + 1} of ${parts.length}` : '', ...meta }));
    await openEditor(tab, ids.join(','));
    return { ids };
  }
  throw new Error(`Unknown capture: ${mode}`);
}

// Every web tab in the window, each as a PDF; the capture page joins them
// into one file and offers each on its own.
async function captureTabs({ windowId, urls }) {
  const options = (await everyday()).capture;
  const results = [];
  let tabs;
  const opened = [];
  // Without the debugger only the tab in front can be captured, so each one
  // comes forward in turn, and then the one you were on.
  const front = hasDebugger() ? null : (await chrome.tabs.query({ windowId, active: true }))[0];
  if (urls?.length) {
    // A list of addresses: each opens in a background tab, is captured once
    // it has loaded, and closes again.
    tabs = [];
    for (const url of urls.slice(0, 50)) {
      if (!/^https?:\/\//.test(url)) continue;
      const t = await chrome.tabs.create({ url, active: false, windowId });
      opened.push(t.id);
      await waitLoaded(t.id);
      tabs.push(await chrome.tabs.get(t.id));
    }
  } else {
    tabs = (await chrome.tabs.query({ windowId })).filter((t) => /^https?:/.test(t.url ?? ''));
  }
  try {
    for (const tab of tabs) {
      try {
        if (tab.discarded) await chrome.tabs.reload(tab.id).then(() => waitLoaded(tab.id));
        if (!hasDebugger()) await chrome.tabs.update(tab.id, { active: true });
        const { blob } = await pagePdf(tab.id, { ...options, lazyLoad: false });
        results.push(await putClip({ blob, kind: 'pdf', url: tab.url, title: tab.title ?? '' }));
      } catch (error) {
        results.push(`error:${tab.url}:${String(error.message).slice(0, 80)}`);
      }
    }
  } finally {
    if (front) await chrome.tabs.update(front.id, { active: true }).catch(() => {});
    for (const id of opened) chrome.tabs.remove(id).catch(() => {});
  }
  const ids = results.filter((r) => !r.startsWith('error:'));
  if (ids.length) await chrome.tabs.create({ url: chrome.runtime.getURL(`src/capture/capture.html#merge=${ids.join(',')}`), windowId });
  logActivity({ kind: 'capture', text: `Saved ${ids.length} tab${ids.length === 1 ? '' : 's'} as PDF${results.length > ids.length ? `; ${results.length - ids.length} couldn’t be captured` : ''}.` });
  return { captured: ids.length, failed: results.filter((r) => r.startsWith('error:')).map((r) => r.slice(6)) };
}

function waitLoaded(tabId, timeout = 30000) {
  return new Promise((resolve) => {
    const done = () => {
      chrome.tabs.onUpdated.removeListener(listener);
      clearTimeout(timer);
      // A beat for late images and fonts.
      setTimeout(resolve, 1200);
    };
    const listener = (id, info) => id === tabId && info.status === 'complete' && done();
    const timer = setTimeout(done, timeout);
    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs.get(tabId).then((t) => t.status === 'complete' && done(), done);
  });
}

// --- Recording ---------------------------------------------------------------

async function recordTab({ tabId, streamId }) {
  const tab = await chrome.tabs.get(tabId);
  capturable(tab);
  const status = await offscreen('recStatus');
  if (status) return stopRecording();
  if (!streamId && !chrome.tabCapture) {
    await openRecorder(tab);
    return { recording: false, picker: true };
  }
  const options = (await everyday()).capture;
  const id = streamId ?? (await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId }));
  const started = await offscreen('recStart', { streamId: id, mp4: options.mp4, meta: { tabId, url: tab.url, title: tab.title ?? '' } });
  await chrome.storage.session.set({ recording: { tabId, started: started.started, mime: started.mime } });
  chrome.action.setBadgeText({ tabId, text: 'REC' }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ tabId, color: '#b3261e' }).catch(() => {});
  showRecBar(tabId, started.started ?? Date.now());
  return { recording: true, ...started };
}

// Chrome's own share window, which needs no permission. The page says to
// pick this tab.
const openRecorder = (tab) => chrome.tabs.create({ url: chrome.runtime.getURL('src/capture/capture.html#record=tab'), index: tab.index + 1, openerTabId: tab.id, windowId: tab.windowId });

async function stopRecording() {
  const id = await offscreen('recStop').catch(() => null);
  return { recording: false, id };
}

async function recordingSaved({ id, tabId }) {
  await chrome.storage.session.remove('recording');
  if (tabId) chrome.action.setBadgeText({ tabId, text: '' }).catch(() => {});
  if (tabId) hideRecBar(tabId);
  const tab = tabId ? await chrome.tabs.get(tabId).catch(() => null) : null;
  if (id) await openEditor(tab, id);
  logActivity({ kind: 'capture', text: 'Recorded a tab.' });
}

// While a tab records, a small bar on the page shows the time and a Stop
// button, so the panel can stay closed. It sits in a closed shadow root and
// is drawn into the recording; its × hides it (Alt+Shift+R still stops).
function showRecBar(tabId, started) {
  chrome.scripting.executeScript({ target: { tabId }, files: ['dist/recbar.js'] })
    .then(() => chrome.tabs.sendMessage(tabId, { type: 'recBar', show: true, started }, { frameId: 0 }))
    .catch(() => {});
}

function hideRecBar(tabId) {
  chrome.tabs.sendMessage(tabId, { type: 'recBar', show: false }, { frameId: 0 }).catch(() => {});
}

// The panel hands page tools over and closes, because a capture, an area
// pick or a zap needs the page clear and full width. The worker then runs
// the tool and reports through Chrome's own notifications.
const HANDOFF = {
  pdf: (tabId) => capture({ tabId, mode: 'pdf' }),
  full: (tabId) => capture({ tabId, mode: 'full' }),
  visible: (tabId) => capture({ tabId, mode: 'visible' }),
  area: (tabId) => capture({ tabId, mode: 'area' }),
  record: (tabId, { streamId }) => recordTab({ tabId, ...(streamId ? { streamId } : {}) }),
};

async function handoff({ tool, tabId, windowId, streamId }, handlers) {
  if (windowId != null) await chrome.sidePanel.close?.({ windowId }).catch(() => {});
  // Let the page take back the panel's width before measuring it.
  await new Promise((r) => setTimeout(r, 350));
  const starter = { zap: 'zapStart', grab: 'grabStart', font: 'fontStart' }[tool];
  const run = HANDOFF[tool] ?? (starter ? () => handlers[starter]({ tabId }) : null);
  if (!run) throw new Error(`Unknown tool ${tool}.`);
  try {
    const r = await run(tabId, { streamId });
    if (r?.saved) notify(`Saved to Downloads/${r.saved}${r.pages > 1 ? ` (${r.pages} pages)` : ''}`);
    return r ?? true;
  } catch (error) {
    if (tool === 'record') chrome.tabs.create({ url: chrome.runtime.getURL('src/capture/capture.html#record') });
    notify(tool === 'record' ? `Chrome wouldn't let Scout record this tab directly (${error.message}). Pick the tab in the screen recorder instead.` : error.message);
    throw error;
  }
}

// The toolbar icon's own right-click menu: the capture tools without
// opening anything. Chrome allows six items here.
const ACTION_MENU = [
  ['scout-act-pdf', 'Save page as PDF', 'pdf'],
  ['scout-act-full', 'Capture full page', 'full'],
  ['scout-act-area', 'Capture an area', 'area'],
  ['scout-act-visible', 'Capture what\'s on screen', 'visible'],
  ['scout-act-record', 'Record this tab (again to stop)', 'record'],
  ['scout-act-zap', 'Zap an element', 'zap'],
];

export function installKit({ handlers }) {
  Object.assign(handlers, {
    ratings: (message) => ratings(message),
    wikiSummary: (message) => wikiSummary(message),
    wikiLifted: ({ count }, sender) => sender.tab && updateTab(sender.tab.id, (s) => void (s.wikiLifted = Number(count) || 0)).then(() => true),
    recipeFound: ({ name, card, data }, sender) =>
      sender.tab && updateTab(sender.tab.id, (s) => void (s.recipe = { name: String(name ?? '').slice(0, 120), card: Boolean(card), data: Boolean(data) })).then(() => true),
    showRecipe: ({ tabId, view }) => chrome.tabs.sendMessage(tabId, { type: 'showRecipe', view }, { frameId: 0 }),
    async recipeSite({ host, off }) {
      const { shields } = await chrome.storage.local.get('shields');
      const e = cleanEveryday(shields?.everyday);
      const h = String(host ?? '').replace(/^www\./, '');
      e.recipeOff = off ? [...e.recipeOff, h] : e.recipeOff.filter((x) => x !== h);
      return handlers.saveShields({ changes: { everyday: e } });
    },
    async recipeView({ view }) {
      const { shields } = await chrome.storage.local.get('shields');
      return handlers.saveShields({ changes: { everyday: { ...cleanEveryday(shields?.everyday), recipeView: view } } });
    },
    capture: (message) => capture(message),
    handoff: (message) => handoff(message, handlers),
    // The capture page saves through here, so its files keep their names.
    saveCapture: ({ url, filename }, sender) => {
      if (!sender.url?.startsWith(chrome.runtime.getURL('src/capture/')) || !/^blob:chrome-extension:/.test(url)) throw new Error('Not a capture.');
      const name = String(filename ?? '').replace(/\.\.+/g, '.');
      if (!name.startsWith('Scout captures/')) throw new Error('Not a capture name.');
      return downloadOwn(url, name);
    },
    captureTabs: (message) => captureTabs(message),
    snipDone: ({ rect }, sender) => {
      const resolve = snips.get(sender.tab?.id);
      snips.delete(sender.tab?.id);
      resolve?.(rect ?? null);
      return true;
    },
    recordTab: (message) => recordTab(message),
    stopRecording: () => stopRecording(),
    recordingSaved: (message) => recordingSaved(message),
    recordingState: async () => (await chrome.storage.session.get('recording')).recording ?? null,
  });

  // Right-click on a page: the capture tools, the way FireShot offers them.
  // A menu click also lets Chrome hand Scout the tab for recording.
  chrome.runtime.onInstalled.addListener(() => {
    chrome.contextMenus.create({ id: 'scout-capture', title: 'Capture with Scout', contexts: ['page'] });
    chrome.contextMenus.create({ id: 'scout-capture-pdf', parentId: 'scout-capture', title: 'Full page as PDF', contexts: ['page'] });
    chrome.contextMenus.create({ id: 'scout-capture-full', parentId: 'scout-capture', title: 'Full page as image', contexts: ['page'] });
    chrome.contextMenus.create({ id: 'scout-capture-area', parentId: 'scout-capture', title: 'Area or element', contexts: ['page'] });
    chrome.contextMenus.create({ id: 'scout-capture-visible', parentId: 'scout-capture', title: 'Visible part', contexts: ['page'] });
    chrome.contextMenus.create({ id: 'scout-record-tab', parentId: 'scout-capture', title: 'Record this tab (again to stop)', contexts: ['page'] });
    for (const [id, title] of ACTION_MENU) chrome.contextMenus.create({ id, title, contexts: ['action'] });
  });
  // A recorded tab that navigates gets its bar back on the new page.
  chrome.tabs.onUpdated.addListener(async (tabId, change) => {
    if (change.status !== 'complete') return;
    const { recording } = await chrome.storage.session.get('recording');
    if (recording?.tabId === tabId) showRecBar(tabId, recording.started ?? Date.now());
  });
  chrome.contextMenus.onClicked.addListener((info, tab) => {
    const item = ACTION_MENU.find(([id]) => id === info.menuItemId);
    if (!item || !tab?.id) return;
    handoff({ tool: item[2], tabId: tab.id }, handlers).catch(() => {});
  });
  chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (!tab?.id || !String(info.menuItemId).startsWith('scout-capture-') && info.menuItemId !== 'scout-record-tab') return;
    const mode = String(info.menuItemId).replace('scout-capture-', '');
    (info.menuItemId === 'scout-record-tab' ? recordTab({ tabId: tab.id }) : capture({ tabId: tab.id, mode })).then(
      (r) => r?.saved && notify(`Saved to Downloads/${r.saved}`),
      (error) => notify(error.message),
    );
  });

  chrome.commands.onCommand.addListener(async (command, tab) => {
    if (!tab?.id) return;
    const run = {
      'capture-area': () => capture({ tabId: tab.id, mode: 'area' }),
      'capture-full': () => capture({ tabId: tab.id, mode: 'pdf' }),
      'capture-visible': () => capture({ tabId: tab.id, mode: 'visible' }),
      'record-tab': () => recordTab({ tabId: tab.id }),
    }[command];
    run?.().then((r) => r?.saved && notify(`Saved to Downloads/${r.saved}`), (error) => notify(error.message));
  });
}

function notify(message) {
  chrome.notifications.create({ type: 'basic', iconUrl: chrome.runtime.getURL('icons/icon-128.png'), title: 'Scout', message: String(message).slice(0, 200) }).catch(() => {});
}
