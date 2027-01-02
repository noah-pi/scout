// Everyday tools: the work five single-purpose extensions used to do.
//   Recipe filter   (Recipe Filter)      src/content/recipes.js
//   Wikipedia first (Make Wikipedia #1)  src/content/wiki.js
//   Ratings         (RateFlix)           src/content/ratings.js
//   Page capture    (FireShot)           full-page PDF and image, here
//   Screenshots and recording (Chrome Capture)  here, src/capture/, src/offscreen/
// The worker side: lookups with receipts, captures through the debugger
// protocol, and tab recording through the offscreen document.
import { addReceipt, cached, updateTab } from './store.js';
import { getSettings } from './settings.js';
import { offscreen } from './escalate.js';
import { logActivity } from './activity.js';
import { downloadOwn } from './guards.js';
import { saveNotarized } from './notarize.js';
import { canCapture, onScreen } from '../shared/area.js';
import { clipName, putClip } from '../shared/clipstore.js';
import { omdbUrl, parseIndiewireGrade, parseOmdb, pickIndiewireReview, pickWikidata, wikidataRatings } from '../shared/ratings.js';
import { pdfPlan, tilePlan } from '../shared/capture.js';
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
  if (!canCapture(tab?.url)) {
    throw new Error('Chrome doesn’t let extensions capture this page. Web pages only.');
  }
}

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
        el.scrollTo(0, y);
        await new Promise((r) => setTimeout(r, 90));
      }
      el.scrollTo(0, 0);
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

const restoreScroll = (tabId, y) => chrome.scripting.executeScript({ target: { tabId }, func: (top) => (document.scrollingElement ?? document.documentElement).scrollTo(0, top), args: [y] }).catch(() => {});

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

// A picture of the area. Inside the window: Chrome's ordinary screenshot, no
// debugger banner. Taller than the window (a long element): the full-page route.
async function pictureOf(tab, rect) {
  const options = (await everyday()).capture;
  const fits = rect.vy >= 0 && rect.vx >= 0 && rect.vy + rect.height <= rect.viewportHeight + 1 && rect.vx + rect.width <= rect.viewportWidth + 1;
  const blob = fits ? await cropVisible(tab, rect, rect.dpr) : (await pageImage(tab.id, options, { x: rect.x, y: rect.y, width: rect.width, height: rect.height })).parts[0];
  if (rect.action === 'copy') {
    const copied = await copyInTab(tab.id, blob);
    if (copied === true) {
      notify('Copied to the clipboard');
      return { copied: true };
    }
    // A page that can't copy (an http:// page has no clipboard) hands the
    // picture to the editor, which copies it as it opens.
    const id = await putClip({ blob, kind: 'image', url: tab.url, title: tab.title ?? '', autoCopy: true });
    await openEditor(tab, id);
    return { id, copyFailed: copied };
  }
  if (rect.action === 'edit') {
    const id = await putClip({ blob, kind: 'image', url: tab.url, title: tab.title ?? '' });
    await openEditor(tab, id);
    return { id };
  }
  const jpeg = options.image === 'jpeg';
  const name = clipName(tab.url, tab.title, jpeg ? 'jpg' : 'png');
  const downloadId = await download(jpeg ? await reencode(blob, 'image/jpeg') : blob, name);
  await justSaved('Picture', { downloadId });
  return { saved: name };
}

async function capture({ tabId, mode }) {
  const tab = await chrome.tabs.get(tabId);
  capturable(tab);
  const options = (await everyday()).capture;
  const meta = { url: tab.url, title: tab.title ?? '' };
  if (mode === 'pdf') {
    const { blob, pages } = await pagePdf(tabId, options);
    const name = clipName(tab.url, tab.title, 'pdf');
    const href = await blobToDataUrl(blob);
    const out = options.notarizePdf
      ? await saveNotarized({ href, name, what: 'PDF', hash: new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())) })
      : { saved: name, downloadId: await downloadOwn(href, name) };
    logActivity({ kind: 'capture', host: new URL(tab.url).hostname, text: `Saved ${tab.title?.slice(0, 60) || tab.url} as a PDF${pages > 1 ? ` (${pages} pages)` : ''}${out.notarized ? `, notarized by ${out.service}` : ''}.` });
    await justSaved('PDF', out);
    return { ...out, pages };
  }
  if (mode === 'visible') {
    const shot = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
    const id = await putClip({ blob: await (await fetch(shot)).blob(), kind: 'image', ...meta });
    await openEditor(tab, id);
    return { id };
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
        const { blob } = await pagePdf(tab.id, { ...options, lazyLoad: false });
        results.push(await putClip({ blob, kind: 'pdf', url: tab.url, title: tab.title ?? '' }));
      } catch (error) {
        results.push(`error:${tab.url}:${String(error.message).slice(0, 80)}`);
      }
    }
  } finally {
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

// What was just saved, for the panel to say when it's next open.
async function justSaved(what, { notarized, unnotarized, downloadId }) {
  const at = notarized && new Date(notarized).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const text = `${what} saved${at ? `, notarized at ${at}` : unnotarized ? ', not notarized: no answer' : ''}`;
  await chrome.storage.session.set({ lastSaved: { text, downloadId, at: Date.now() } });
  return text;
}

// Record area: draw a box on the page, then record it or take its picture.
// Pressed again while recording, it stops. The box needs nobody's leave, so it
// always comes first.
async function recordArea({ tabId }) {
  const tab = await chrome.tabs.get(tabId);
  capturable(tab);
  if (await offscreen('recStatus')) return stopRecording();
  if (waiting.has(tabId)) return film(tab, waiting.get(tabId));
  return boxDrawn(tab, await pickArea(tabId));
}

async function boxDrawn(tab, rect) {
  if (!rect) return { cancelled: true };
  if (rect.action !== 'record') return pictureOf(tab, rect);
  const area = onScreen(rect);
  if (!area) throw new Error('That area is off the screen. Scroll to it and draw the box again.');
  return film(tab, area);
}

// Chrome lends Scout a tab to record only after a click on Scout's toolbar
// icon, its right-click menu or its shortcut, on that tab. A press in the side
// panel or on the page doesn't count. The icon's click lasts until the tab
// goes to another site, so it has usually happened already. When it hasn't,
// the box waits on the page for it.
const waiting = new Map(); // tabId → the box

async function film(tab, area) {
  const tabId = tab.id;
  let streamId;
  try {
    streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });
  } catch (error) {
    if (!/invoked|activeTab/i.test(error.message)) throw error;
    waiting.set(tabId, area);
    const keys = (await chrome.commands.getAll()).find((c) => c.name === 'record-tab')?.shortcut || '';
    showRecBar({ tabId, area, waiting: true, keys });
    return { waiting: true };
  }
  waiting.delete(tabId);
  await hideRecBar(tabId);
  await offscreen('recReady', { streamId });
  const options = (await everyday()).capture;
  const { started, mime } = await offscreen('recStart', { area, mp4: options.mp4, notarize: options.notarizeRecording, meta: { tabId, url: tab.url, title: tab.title ?? '' } });
  const recording = { tabId, started, mime, area, pausedAt: 0, pausedFor: 0 };
  await chrome.storage.session.set({ recording });
  chrome.action.setBadgeText({ tabId, text: 'REC' }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ tabId, color: '#b3261e' }).catch(() => {});
  showRecBar(recording);
  return { recording: true, started, mime };
}

async function pauseRecording() {
  const status = await offscreen('recPause');
  const { recording } = await chrome.storage.session.get('recording');
  if (!status || !recording) return null;
  Object.assign(recording, status);
  await chrome.storage.session.set({ recording });
  showRecBar(recording);
  return status;
}

async function stopRecording() {
  const id = await offscreen('recStop').catch(() => null);
  return { recording: false, id };
}

async function recordingSaved({ id, tabId, url, title, file }) {
  await chrome.storage.session.remove('recording');
  if (tabId) chrome.action.setBadgeText({ tabId, text: '' }).catch(() => {});
  if (tabId) hideRecBar(tabId);
  const tab = tabId ? await chrome.tabs.get(tabId).catch(() => null) : null;
  if (id) await openEditor(tab, id);
  // Notarized as recorded, before any trim: an edit would break the proof.
  const out = file ? await saveNotarized({ href: file.href, hash: new Uint8Array(file.hash), name: clipName(url, title, file.ext), what: 'recording' }) : null;
  if (out) notify(`${await justSaved('Recording', out)}. It’s in Downloads/${out.saved}`);
  logActivity({ kind: 'capture', text: `Recorded part of a tab${out?.notarized ? `, notarized by ${out.service}` : ''}.` });
}

// While a tab records, a small bar on the page shows the time and a Stop
// button, so the panel can stay closed, and a line frames the area. The bar keeps
// out of the area when there's room; Hide puts it away (Alt+Shift+R still stops).
function showRecBar({ tabId, ...recording }) {
  chrome.scripting.executeScript({ target: { tabId }, files: ['dist/recbar.js'] })
    .then(() => chrome.tabs.sendMessage(tabId, { type: 'recBar', show: true, ...recording }, { frameId: 0 }))
    .catch(() => {});
}

function hideRecBar(tabId) {
  return chrome.tabs.sendMessage(tabId, { type: 'recBar', show: false }, { frameId: 0 }).catch(() => {});
}

// What went wrong, said on the page itself: a computer that keeps the
// browser's notifications off would otherwise hear nothing.
async function complain(tabId, error) {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['dist/recbar.js'] });
    await chrome.tabs.sendMessage(tabId, { type: 'recBar', says: error.message }, { frameId: 0 });
  } catch {
    notify(error.message);
  }
}

// The panel hands page tools over and closes, because a capture, an area
// pick or a zap needs the page clear and full width. The worker then runs
// the tool and reports through Chrome's own notifications.
const HANDOFF = {
  pdf: (tabId) => capture({ tabId, mode: 'pdf' }),
  full: (tabId) => capture({ tabId, mode: 'full' }),
  visible: (tabId) => capture({ tabId, mode: 'visible' }),
  record: (tabId) => recordArea({ tabId }),
};

const sayHow = (r) => r?.saved && notify(`Saved to Downloads/${r.saved}${r.pages > 1 ? ` (${r.pages} pages)` : ''}${r.notarized ? `. Notarized by ${r.service}` : r.unnotarized ? '. Not notarized: no timestamp service answered' : ''}`);

async function handoff({ tool, tabId, windowId }, handlers) {
  if (windowId != null) await chrome.sidePanel.close?.({ windowId }).catch(() => {});
  // Let the page take back the panel's width before measuring it.
  await new Promise((r) => setTimeout(r, 350));
  const starter = { zap: 'zapStart', grab: 'grabStart', font: 'fontStart' }[tool];
  const run = HANDOFF[tool] ?? (starter ? () => handlers[starter]({ tabId }) : null);
  if (!run) throw new Error(`Unknown tool ${tool}.`);
  try {
    const r = await run(tabId);
    sayHow(r);
    return r ?? true;
  } catch (error) {
    complain(tabId, error);
    throw error;
  }
}

// The toolbar icon's own right-click menu: the capture tools without
// opening anything. Chrome allows six items here.
const ACTION_MENU = [
  ['scout-act-pdf', 'Tab to PDF', 'pdf'],
  ['scout-act-record', 'Record area (again to stop)', 'record'],
  ['scout-act-zap', 'Zap an element', 'zap'],
];

// The toolbar icon, pressed: start the recording a box is waiting for, or
// open the panel. One already up in this window closes itself when it hears.
export function iconPressed(tab) {
  if (waiting.has(tab.id)) return void recordArea({ tabId: tab.id }).catch((error) => complain(tab.id, error));
  chrome.runtime.sendMessage({ type: 'iconPressed', windowId: tab.windowId }).catch(() => {});
  chrome.sidePanel.open({ tabId: tab.id }).catch(() => {});
}

export function installKit({ handlers }) {
  Object.assign(handlers, {
    ratings: (message) => ratings(message),
    wikiSummary: (message) => wikiSummary(message),
    wikiLifted: ({ count }, sender) => sender.tab && updateTab(sender.tab.id, (s) => void (s.wikiLifted = Number(count) || 0)).then(() => true),
    recipeFound: ({ name, card, data, above }, sender) =>
      sender.tab && updateTab(sender.tab.id, (s) => void (s.recipe = { name: String(name ?? '').slice(0, 120), card: Boolean(card), data: Boolean(data), above: Math.min(Number(above) || 0, 99_999) })).then(() => true),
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
      if (resolve) resolve(rect ?? null);
      // Chrome rests an idle worker after half a minute. If that happened while
      // the box was being drawn, this takes it from here.
      else if (rect && sender.tab) boxDrawn(sender.tab, rect).then(sayHow, (error) => complain(sender.tab.id, error));
      return true;
    },
    // The page says every so often that a box still waits, which also keeps the
    // worker up to answer the icon's click at once.
    boxWaits: ({ area }, sender) => {
      if (sender.tab) area ? waiting.set(sender.tab.id, area) : waiting.delete(sender.tab.id);
      return true;
    },
    pauseRecording: () => pauseRecording(),
    stopRecording: () => stopRecording(),
    recordingSaved: (message) => recordingSaved(message),
    recordingState: async () => (await chrome.storage.session.get('recording')).recording ?? null,
  });

  // Right-click on a page: the same two captures as the panel.
  // A menu click also lets Chrome hand Scout the tab for recording.
  chrome.runtime.onInstalled.addListener(() => {
    chrome.contextMenus.create({ id: 'scout-capture', title: 'Capture with Scout', contexts: ['page'] });
    chrome.contextMenus.create({ id: 'scout-capture-pdf', parentId: 'scout-capture', title: 'Tab to PDF', contexts: ['page'] });
    chrome.contextMenus.create({ id: 'scout-capture-record', parentId: 'scout-capture', title: 'Record area (again to stop)', contexts: ['page'] });
    for (const [id, title] of ACTION_MENU) chrome.contextMenus.create({ id, title, contexts: ['action'] });
  });
  // A recorded tab that navigates gets its bar back on the new page.
  chrome.tabs.onUpdated.addListener(async (tabId, change) => {
    if (change.status === 'loading') waiting.delete(tabId);
    if (change.status !== 'complete') return;
    const { recording } = await chrome.storage.session.get('recording');
    if (recording?.tabId === tabId) showRecBar(recording);
  });
  chrome.contextMenus.onClicked.addListener((info, tab) => {
    const item = ACTION_MENU.find(([id]) => id === info.menuItemId);
    if (!item || !tab?.id) return;
    handoff({ tool: item[2], tabId: tab.id }, handlers).catch(() => {});
  });
  chrome.contextMenus.onClicked.addListener((info, tab) => {
    const run = { 'scout-capture-pdf': () => capture({ tabId: tab.id, mode: 'pdf' }), 'scout-capture-record': () => recordArea({ tabId: tab.id }) }[info.menuItemId];
    if (tab?.id) run?.().then(sayHow, (error) => complain(tab.id, error));
  });

  chrome.commands.onCommand.addListener(async (command, tab) => {
    if (!tab?.id) return;
    const run = {
      'capture-full': () => capture({ tabId: tab.id, mode: 'pdf' }),
      'record-tab': () => recordArea({ tabId: tab.id }),
    }[command];
    run?.().then(sayHow, (error) => complain(tab.id, error));
  });
}

function notify(message) {
  chrome.notifications.create({ type: 'basic', iconUrl: chrome.runtime.getURL('icons/icon-128.png'), title: 'Scout', message: String(message).slice(0, 200) }).catch(() => {});
}
