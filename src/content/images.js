// Google Images: a "View image" button on the opened picture, which Google
// took away in 2018. The work of the View Image extension, written fresh.
// Bundled to dist/images.js; adds one link and changes nothing else.
import { fromImgres, isImageSearch, isOutside, isThumb, pairsIn } from '../shared/images.js';

let on = true;
let shown = null; // { link, button, url }

const visible = (el) => {
  const r = el.getBoundingClientRect();
  return r.width >= 160 && r.height >= 90 && getComputedStyle(el).visibility !== 'hidden' && !el.closest('[aria-hidden="true"]');
};

// The opened picture is the biggest image that links straight out to its
// page. Results in the grid link to Google's own /imgres instead.
function opened() {
  let best = null;
  for (const img of document.querySelectorAll('a[href] img')) {
    const link = img.closest('a');
    if (link.classList.contains('scout-view-image') || !isOutside(link.href) || !visible(img)) continue;
    const r = img.getBoundingClientRect();
    const size = r.width * r.height * (img.closest('[data-sci][aria-hidden="false"], [role="dialog"]') ? 10 : 1);
    if (!best || size > best.size) best = { link, size };
  }
  return best?.link ?? null;
}

const readScripts = new WeakSet();
const pairs = new Map();
function pairFor(thumb) {
  if (!pairs.has(thumb)) {
    for (const s of document.scripts) {
      if (s.src || readScripts.has(s) || !s.textContent.includes('encrypted-tbn')) continue;
      readScripts.add(s);
      for (const [k, v] of pairsIn(s.textContent)) pairs.set(k, v);
    }
  }
  return pairs.get(thumb) ?? null;
}

function original(link) {
  const imgs = [...link.querySelectorAll('img')];
  // Loaded already: Google swaps its small copy for the real one.
  const real = imgs.find((i) => !isThumb(i.currentSrc || i.src));
  if (real) return { url: real.currentSrc || real.src, width: real.naturalWidth, height: real.naturalHeight };
  // Not yet, or the site refuses to be shown inside Google.
  const page = link.href.split('#')[0];
  const matches = [...document.querySelectorAll('a[href*="/imgres?"]')].map((a) => fromImgres(a.href, location.href)).filter((m) => m && m.page.split('#')[0] === page);
  // Two pictures from one page: can't tell which without the thumbnail.
  if (new Set(matches.map((m) => m.url)).size === 1) return matches[0];
  for (const i of imgs) {
    const pair = pairFor(i.currentSrc || i.src);
    if (pair) return pair;
  }
  return null;
}

function clear() {
  shown?.button.remove();
  shown = null;
}
function update() {
  timer = null;
  const link = on && isImageSearch(location.href) ? opened() : null;
  const full = link && original(link);
  if (!full) return clear();
  const size = full.width && full.height ? ` · ${full.width} × ${full.height}` : '';
  if (shown?.link === link && shown.url === full.url && shown.button.isConnected && shown.size === size) return;
  clear();
  const button = document.createElement('a');
  button.className = 'scout-view-image';
  button.href = full.url;
  button.target = '_blank';
  // No referrer: many sites refuse a picture asked for from Google.
  button.rel = 'noopener noreferrer';
  button.textContent = `View image${size}`;
  button.title = 'Opens the picture itself in a new tab. Added by Scout.';
  button.style.cssText = `all: initial; position: absolute; z-index: 10; left: 0; top: 0; padding: 7px 14px; border-radius: 999px; background: rgba(32,33,36,.86); color: #fff; font: 500 13px/1.3 'Google Sans', Roboto, Arial, sans-serif; cursor: pointer; box-shadow: 0 1px 4px rgba(0,0,0,.4);`;
  for (const type of ['click', 'mousedown', 'pointerdown', 'auxclick']) button.addEventListener(type, (e) => e.stopPropagation());
  link.after(button);
  // Over the picture's top left corner, wherever the page measures from.
  const pic = [...link.querySelectorAll('img')].filter(visible).map((i) => i.getBoundingClientRect())[0] ?? link.getBoundingClientRect();
  const from = button.getBoundingClientRect();
  button.style.left = `${pic.left - from.left + 12}px`;
  button.style.top = `${pic.top - from.top + 12}px`;
  shown = { link, button, url: full.url, size };
}

let timer = null;
const schedule = () => (timer ??= setTimeout(update, 200));
const settings = (shields) => {
  on = shields?.everyday?.viewImage !== false;
  schedule();
};
chrome.storage.local.get('shields').then(({ shields }) => settings(shields));
chrome.storage.onChanged.addListener((c, area) => area === 'local' && c.shields && settings(c.shields.newValue));
new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'href', 'aria-hidden'] });
addEventListener('load', schedule, true); // a picture finishing, for its size
addEventListener('resize', schedule);
