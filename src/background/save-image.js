// Right-click any image → Save image as PNG / JPG. The picture is asked for
// again from where the page got it, and converted on this computer.
import { FORMATS, imageFilename } from '../shared/save-image.js';
import { isImageSearch, isThumb } from '../shared/images.js';
import { offscreen } from './escalate.js';
import { downloadOwn } from './guards.js';

// In the page: what the picture is called, and on Google Images the full
// file's address, which the View image button there already worked out.
function describe() {
  const target = globalThis.__scoutContextTarget;
  const img = target?.closest?.('img, picture, a, figure');
  const alt = (img?.matches('img') ? img : img?.querySelector('img'))?.alt ?? '';
  const button = document.querySelector('a.scout-view-image');
  const b = button?.getBoundingClientRect();
  const t = target?.getBoundingClientRect?.();
  const on = b && t && b.left >= t.left && b.top >= t.top && b.left < t.right && b.top < t.bottom;
  return { alt, full: on ? button.href : null };
}

// Pictures a page made itself (blob:), and ones only its own site may read.
async function readInPage(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const blob = await res.blob();
  if (blob.size > 40 * 1024 * 1024) throw new Error('too large');
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

async function inPage(tabId, frameId, func, args = []) {
  const [r] = await chrome.scripting.executeScript({ target: { tabId, frameIds: [frameId] }, func, args });
  return r?.result ?? null;
}

async function convert({ url, format, tabId, frameId }) {
  if (!url.startsWith('blob:')) {
    try {
      return await offscreen('convertImage', { url, format });
    } catch (error) {
      if (!/^https?:/.test(url) || !/fetch/i.test(error.message)) throw error;
      const data = await inPage(tabId, frameId, readInPage, [url]).catch(() => null);
      if (!data) throw error;
      return offscreen('convertImage', { url: data, format });
    }
  }
  const data = await inPage(tabId, frameId, readInPage, [url]).catch(() => null);
  if (!data) throw new Error('The page wouldn’t hand over this image. Try Capture an area instead.');
  return offscreen('convertImage', { url: data, format });
}

async function saveImage({ url, format, tabId, frameId = 0, page = '' }) {
  if (!FORMATS[format]) throw new Error('Scout saves images as PNG or JPG.');
  if (!/^(https?|data|blob):/.test(url ?? '')) throw new Error('Scout can’t read this kind of image.');
  const about = (await inPage(tabId, frameId, describe).catch(() => null)) ?? {};
  const job = { format, tabId, frameId };
  let from = url;
  let made = null;
  let small = false;
  if (about.full && isThumb(url) && URL.canParse(page) && isImageSearch(page)) {
    made = await convert({ ...job, url: about.full }).catch(() => null);
    if (made) from = about.full;
    else small = true;
  }
  made ??= await convert({ ...job, url });
  const name = imageFilename({ url: from, format, alt: about.alt, page });
  await downloadOwn(made.url, name);
  return { saved: name, width: made.width, height: made.height, small };
}

const tell = (message) => chrome.notifications.create({ type: 'basic', iconUrl: chrome.runtime.getURL('icons/icon-128.png'), title: 'Scout', message: String(message).slice(0, 200) }).catch(() => {});

export function installSaveImage({ handlers }) {
  Object.assign(handlers, { saveImage });
  chrome.runtime.onInstalled.addListener(() => {
    for (const [format, { label }] of Object.entries(FORMATS)) chrome.contextMenus.create({ id: `scout-save-${format}`, title: `Save image as ${label}`, contexts: ['image'] });
  });
  // Chrome shows the download itself, so Scout speaks up only when the result
  // isn't what you'd expect.
  chrome.contextMenus.onClicked.addListener((info, tab) => {
    const format = /^scout-save-(\w+)$/.exec(info.menuItemId)?.[1];
    if (!format || !tab?.id) return;
    saveImage({ url: info.srcUrl, format, tabId: tab.id, frameId: info.frameId ?? 0, page: info.frameUrl || info.pageUrl }).then(
      (r) => r.small && tell('The original’s site refused, so this is Google’s small copy.'),
      (error) => tell(error.message),
    );
  });
}
