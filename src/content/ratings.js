// Ratings: Rotten Tomatoes, Metacritic and IndieWire's grade beside a film
// or show. Bundled to dist/ratings.js.
//
// Parity with RateFlix: on Netflix, the expanded title card (the hover card
// and the More Info view) shows the scores, each linking out. RateFlix showed
// IMDb as well; Scout shows critics only: Rotten Tomatoes, Metacritic and
// IndieWire's letter grade.
//
// Beyond it: every major streaming service (Prime Video, Disney+, HBO Max,
// Hulu, Apple TV, Paramount+, Peacock) on each title's page; the show's
// scores on Netflix's player when paused; a tone that says good, mixed or
// poor on each site's own scale; and, if you opt in, the same strip on any
// page that describes one film or show in schema.org data (Letterboxd,
// JustWatch…). Lookups are cached for a week, so a title costs one request
// however often you pass it.
import { cleanTitle, firstYearGuess, isSeriesText, platformFor, streamingTitle, tone } from '../shared/ratings.js';
import { findOfType } from '../shared/recipes.js';
import { UI } from './ui.js';

const STRIP = 'scout-ratings';
const onNetflix = /(^|\.)netflix\.com$/.test(location.hostname);

const CSS = `
  :host { all: initial; display: inline-flex; vertical-align: middle; margin: 6px 0; }
  .strip { display: inline-flex; align-items: center; flex-wrap: wrap; gap: 6px; font: 600 12.5px/1 -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; }
  a, span.s { all: initial; display: inline-flex; align-items: center; gap: 5px; padding: 4px 8px; border-radius: 999px; cursor: pointer;
    font: inherit; color: #f2f2f2; background: rgba(20,20,20,.78); border: 1px solid rgba(255,255,255,.22); white-space: nowrap; }
  a:hover { border-color: rgba(255,255,255,.6); }
  a:focus-visible { outline: 2px solid ${UI.blue}; outline-offset: 2px; }
  b { all: initial; font: 800 10.5px/1 -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; letter-spacing: .4px; color: #c9c9c9; }
  i { all: initial; font: 500 11px/1 -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #a9a9a9; }
  .dot { width: 7px; height: 7px; border-radius: 50%; flex: none; }
  .good .dot { background: #3fbf7f; } .mixed .dot { background: #e3b341; } .poor .dot { background: #e0604f; }
  .x { all: initial; cursor: pointer; color: #a9a9a9; font: 600 13px/1 -apple-system, sans-serif; padding: 0 4px; }
  :host(.light) a, :host(.light) span.s { color: #1d1f1e; background: rgba(255,255,255,.92); border-color: rgba(0,0,0,.18); }
  :host(.light) b { color: #555; } :host(.light) i { color: #6b6d6c; }
  :host(.float) { position: fixed; right: 16px; bottom: 16px; z-index: 2147483646; margin: 0; filter: drop-shadow(0 6px 18px rgba(0,0,0,.35)); }`;

function pill(kind, label, value, extra, href) {
  const node = document.createElement(href ? 'a' : 'span');
  if (href) {
    node.href = href;
    node.target = '_blank';
    node.rel = 'noopener noreferrer';
    // Streaming sites open the title on any click inside their cards.
    node.addEventListener('click', (e) => e.stopPropagation(), true);
  } else node.className = 's';
  node.classList.add(tone(kind, value));
  node.append(Object.assign(document.createElement('span'), { className: 'dot' }), Object.assign(document.createElement('b'), { textContent: label }), document.createTextNode(String(value)));
  if (extra) node.append(Object.assign(document.createElement('i'), { textContent: extra }));
  return node;
}

function strip(r, { title, light, float } = {}) {
  const host = document.createElement('span');
  host.className = [STRIP, light && 'light', float && 'float'].filter(Boolean).join(' ');
  host.dataset.scout = 'ratings';
  const root = host.attachShadow({ mode: 'open' });
  const box = Object.assign(document.createElement('span'), { className: 'strip' });
  const q = encodeURIComponent(r.title ?? title ?? '');
  if (r.rt) box.append(pill('rt', 'RT', r.rt.value, r.rt.at ? r.rt.at.slice(0, 4) : '', `https://www.rottentomatoes.com/search?search=${q}`));
  if (r.metacritic) box.append(pill('metacritic', 'MC', r.metacritic.value, r.metacritic.at ? r.metacritic.at.slice(0, 4) : '', `https://www.metacritic.com/search/${q}/`));
  if (r.indiewire) box.append(pill('indiewire', 'IW', r.indiewire.value, '', r.indiewire.url));
  if (!box.childElementCount) return null;
  box.title = r.source === 'wikidata'
    ? 'Rotten Tomatoes and Metacritic as recorded on Wikidata, with the year recorded; add a free OMDb key in Scout for live scores. IndieWire: the critic’s grade.'
    : 'Rotten Tomatoes and Metacritic from OMDb; IndieWire: the critic’s grade. From Scout.';
  if (float) {
    const x = Object.assign(document.createElement('button'), { className: 'x', textContent: '×', title: 'Hide' });
    x.addEventListener('click', () => host.remove());
    box.append(x);
  }
  const style = document.createElement('style');
  style.textContent = CSS;
  root.append(style, box);
  return host;
}

const pending = new Map();
function lookup(query) {
  const key = JSON.stringify(query);
  if (!pending.has(key)) pending.set(key, chrome.runtime.sendMessage({ type: 'ratings', ...query }).then((r) => (r?.ok ? r.value : null), () => null));
  return pending.get(key);
}

function jsonLdItem() {
  const blocks = [];
  for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      blocks.push(JSON.parse(s.textContent));
    } catch {
      // ignore broken blocks
    }
  }
  const items = [...findOfType(blocks, 'Movie'), ...findOfType(blocks, 'TVSeries')];
  return items.length === 1 ? items[0] : null;
}

const yearOf = (item) => Number(String(item?.datePublished ?? item?.startDate ?? item?.dateCreated ?? '').slice(0, 4)) || null;
const imdbOf = (item) => [item?.sameAs, item?.url].flat().filter(Boolean).map(String).map((u) => /imdb\.com\/title\/(tt\d+)/.exec(u)?.[1]).find(Boolean) ?? null;

// --- Netflix ---------------------------------------------------------------

function modalTitle(modal) {
  const logo = modal.querySelector('.previewModal--player-titleTreatment-logo[alt], img.previewModal--boxart[alt], .title-logo img[alt]');
  if (logo?.alt?.trim()) return logo.alt;
  const about = modal.querySelector('.about-header strong, .previewModal--section-header strong');
  if (about?.textContent.trim()) return about.textContent;
  const named = modal.querySelector('[data-uia="previewModal--player-title"], .previewModal--player-title, .video-artwork-title, .fallback-text');
  return named?.textContent ?? '';
}

async function decorateModal(modal) {
  if (modal.querySelector(`.${STRIP}`) || modal.dataset.scoutRatings === 'pending') return;
  const title = cleanTitle(modalTitle(modal));
  if (!title) return;
  const meta = modal.querySelector('.previewModal--detailsMetadata, .videoMetadata--container, .previewModal--info') ?? modal;
  const metaText = meta.textContent;
  const yearText = modal.querySelector('.year')?.textContent ?? /\b(19|20)\d{2}\b/.exec(metaText)?.[0];
  const durationText = modal.querySelector('.duration')?.textContent ?? metaText;
  const series = isSeriesText(durationText);
  modal.dataset.scoutRatings = 'pending';
  const r = await lookup({ title, year: series ? firstYearGuess(yearText, durationText) : Number(yearText) || null, series });
  delete modal.dataset.scoutRatings;
  if (!r || modal.querySelector(`.${STRIP}`)) return;
  const s = strip(r, { title });
  if (!s) return;
  const spot = modal.querySelector('.previewModal--detailsMetadata-left, .videoMetadata--container, .previewModal--metadatAndControls-info, .previewModal--info');
  (spot ?? modal).append(s);
}

// The player: the show's or film's scores, while paused.
async function decoratePlayer() {
  const box = document.querySelector('[data-uia="video-title"]');
  if (!box || box.querySelector(`.${STRIP}`) || box.dataset.scoutRatings === 'pending') return;
  const show = cleanTitle(box.querySelector('h4')?.textContent ?? box.firstElementChild?.textContent ?? box.textContent);
  if (!show) return;
  const episode = /S\d+\s*:?\s*E\d+|(?:Season|Temporada|Staffel|Saison)\s*\d+/i.test(box.textContent);
  box.dataset.scoutRatings = 'pending';
  const r = await lookup({ title: show, series: episode || undefined });
  delete box.dataset.scoutRatings;
  if (!r || box.querySelector(`.${STRIP}`)) return;
  const s = strip(r, { title: show });
  if (s) box.append(s);
}

function scanNetflix() {
  for (const modal of document.querySelectorAll('.previewModal--container, .detail-modal, [data-uia="modal-motion-container-DETAIL_MODAL"]')) decorateModal(modal);
  if (location.pathname.startsWith('/watch')) decoratePlayer();
}

// --- Other streaming services ------------------------------------------------
//
// Their title pages are single-page apps: the address changes without a page
// load, and the title arrives after the page does. Scout watches the address
// and the tab title, and redraws the strip when either changes.

let shownFor = '';

function placeStrip(r, title, opts = {}) {
  const h1 = [...document.querySelectorAll('h1')].find((h) => h.offsetParent && h.textContent.trim() && cleanTitle(h.textContent).toLowerCase().includes(title.toLowerCase().slice(0, 12)));
  // Most services draw the title as a logo image, with no heading to sit
  // under; there the strip floats in the corner, with a × to put it away.
  const s = strip(r, { title, ...opts, float: !h1 });
  if (!s) return;
  chrome.runtime.sendMessage({ type: 'pageScores', title: r.title ?? title, rt: r.rt?.value, metacritic: r.metacritic?.value, indiewire: r.indiewire?.value }).catch(() => {});
  if (h1) h1.after(s);
  else document.documentElement.append(s);
}

async function decorateStreaming() {
  const item = jsonLdItem();
  const found = streamingTitle({
    host: location.hostname,
    path: location.pathname,
    ldName: item?.name,
    ldType: item ? JSON.stringify(item['@type']) : '',
    ogTitle: document.querySelector('meta[property="og:title"]')?.content,
    docTitle: document.title,
    h1: document.querySelector('h1')?.textContent,
  });
  const key = found ? `${location.pathname}|${found.title}` : '';
  if (key === shownFor) return;
  shownFor = key;
  for (const old of document.querySelectorAll(`.${STRIP}`)) old.remove();
  if (!found) return;
  const r = await lookup({ title: found.title, year: yearOf(item), series: found.series, imdbID: imdbOf(item) });
  if (!r || shownFor !== key) return;
  placeStrip(r, found.title);
}

// --- Any page describing one film or show (opt in) ---------------------------

async function decorateStructured() {
  if (document.querySelector(`.${STRIP}`)) return;
  const item = jsonLdItem();
  const title = cleanTitle(item?.name);
  if (!title) return;
  const r = await lookup({ title, year: yearOf(item), series: /TVSeries/.test(JSON.stringify(item['@type'])), imdbID: imdbOf(item) });
  if (!r) return;
  placeStrip(r, title, { light: !matchMedia('(prefers-color-scheme: dark)').matches });
}

function watch(fn) {
  let timer = null;
  new MutationObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(fn, 300);
  }).observe(document.documentElement, { childList: true, subtree: true });
  fn();
}

async function start() {
  const { shields } = await chrome.storage.local.get('shields');
  const everyday = { ratings: true, ratingsEverywhere: false, ...(shields?.everyday ?? {}) };
  if (onNetflix) {
    if (!everyday.ratings) return;
    watch(scanNetflix);
    // Logged-out title pages carry schema.org data too.
    decorateStructured();
    return;
  }
  if (platformFor(location.hostname)) {
    // On Amazon, only Prime Video's pages; the store is left alone.
    if (/(^|\.)amazon\./.test(location.hostname) && !location.pathname.startsWith('/gp/video')) return;
    if (everyday.ratings) watch(decorateStreaming);
    return;
  }
  if (everyday.ratingsEverywhere) decorateStructured();
}

if (window.top === window) start();
