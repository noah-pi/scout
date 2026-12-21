// Ratings: IMDb, Rotten Tomatoes and Metacritic beside a film or show.
// Bundled to dist/ratings.js.
//
// Parity with RateFlix: on Netflix, the expanded title card (the hover card
// and the More Info view) shows the three scores, and the IMDb score opens
// the title on IMDb.
//
// Beyond it: IMDb's vote count, so a 9.1 from 40 people reads as what it
// is; the episode's own IMDb score on the player when it's paused; links for
// all three; a tone that says good, mixed or poor on each site's own scale;
// and, if you opt in, the same strip on any page that describes one film or
// show in schema.org data (Letterboxd, JustWatch, Apple TV, Prime Video
// title pages, Netflix's public title pages). Lookups are cached for a week,
// so a title costs one request however often you pass it.
import { cleanTitle, firstYearGuess, formatVotes, isSeriesText, tone } from '../shared/ratings.js';
import { findOfType } from '../shared/recipes.js';

const STRIP = 'scout-ratings';
const onNetflix = /(^|\.)netflix\.com$/.test(location.hostname);

const CSS = `
  :host { all: initial; display: inline-flex; vertical-align: middle; margin: 6px 0; }
  .strip { display: inline-flex; align-items: center; flex-wrap: wrap; gap: 6px; font: 600 12.5px/1 -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; }
  a, span.s { all: initial; display: inline-flex; align-items: center; gap: 5px; padding: 4px 8px; border-radius: 999px; cursor: pointer;
    font: inherit; color: #f2f2f2; background: rgba(20,20,20,.72); border: 1px solid rgba(255,255,255,.22); white-space: nowrap; }
  a:hover { border-color: rgba(255,255,255,.6); }
  a:focus-visible { outline: 2px solid #2e9e66; outline-offset: 2px; }
  b { all: initial; font: 800 10.5px/1 -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; letter-spacing: .4px; color: #c9c9c9; }
  i { all: initial; font: 500 11px/1 -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #a9a9a9; }
  .dot { width: 7px; height: 7px; border-radius: 50%; flex: none; }
  .good .dot { background: #3fbf7f; } .mixed .dot { background: #e3b341; } .poor .dot { background: #e0604f; }
  .muted { color: #a9a9a9; font-weight: 500; }
  :host(.light) a, :host(.light) span.s { color: #1d1f1e; background: rgba(255,255,255,.9); border-color: rgba(0,0,0,.18); }
  :host(.light) b { color: #555; } :host(.light) i, :host(.light) .muted { color: #6b6d6c; }`;

function pill(kind, label, value, extra, href) {
  const node = document.createElement(href ? 'a' : 'span');
  if (href) {
    node.href = href;
    node.target = '_blank';
    node.rel = 'noopener noreferrer';
    // Netflix opens the card's title on any click inside it.
    node.addEventListener('click', (e) => e.stopPropagation(), true);
  } else node.className = 's';
  node.classList.add(tone(kind, value));
  const dot = Object.assign(document.createElement('span'), { className: 'dot' });
  node.append(dot, Object.assign(document.createElement('b'), { textContent: label }), document.createTextNode(String(value)));
  if (extra) node.append(Object.assign(document.createElement('i'), { textContent: extra }));
  return node;
}

function strip(r, { title, light, episode } = {}) {
  const host = document.createElement('span');
  host.className = `${STRIP}${light ? ' light' : ''}`;
  host.dataset.scout = 'ratings';
  const root = host.attachShadow({ mode: 'open' });
  const box = Object.assign(document.createElement('span'), { className: 'strip' });
  const q = encodeURIComponent(r.title ?? title ?? '');
  const imdbHref = r.imdbID ? `https://www.imdb.com/title/${r.imdbID}/` : `https://www.imdb.com/find/?q=${q}`;
  if (r.imdb) box.append(pill('imdb', 'IMDb', r.imdb.value.toFixed(1), r.imdb.votes ? formatVotes(r.imdb.votes) : '', imdbHref));
  else if (r.imdbID) box.append(pill('imdb', 'IMDb', '↗', '', imdbHref));
  if (episode?.imdb) box.append(pill('imdb', 'EP', episode.imdb.value.toFixed(1), episode.label ?? '', episode.imdbID ? `https://www.imdb.com/title/${episode.imdbID}/` : imdbHref));
  if (r.rt) box.append(pill('rt', 'RT', r.rt.value, r.rt.at ? r.rt.at.slice(0, 4) : '', r.rtID ? `https://www.rottentomatoes.com/${r.rtID}` : `https://www.rottentomatoes.com/search?search=${q}`));
  if (r.metacritic) box.append(pill('metacritic', 'MC', r.metacritic.value, r.metacritic.at ? r.metacritic.at.slice(0, 4) : '', `https://www.metacritic.com/search/${q}/`));
  if (!box.childElementCount) return null;
  if (r.source === 'wikidata') box.title = 'Scores as recorded on Wikidata, with the year recorded. Add a free OMDb key in Scout for live IMDb scores.';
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

// The player: "Show", then "S2:E4" and the episode name, while paused.
async function decoratePlayer() {
  const box = document.querySelector('[data-uia="video-title"]');
  if (!box || box.querySelector(`.${STRIP}`) || box.dataset.scoutRatings === 'pending') return;
  const show = cleanTitle(box.querySelector('h4')?.textContent ?? box.firstElementChild?.textContent ?? box.textContent);
  if (!show) return;
  const ep = /S(\d+)\s*:?\s*E(\d+)/i.exec(box.textContent) ?? /(?:Season|Temporada|Staffel|Saison)\s*(\d+)\D+(\d+)/i.exec(box.textContent);
  box.dataset.scoutRatings = 'pending';
  const r = await lookup({ title: show, series: Boolean(ep), season: ep ? Number(ep[1]) : null, episode: ep ? Number(ep[2]) : null });
  delete box.dataset.scoutRatings;
  if (!r || box.querySelector(`.${STRIP}`)) return;
  const s = strip(r, { title: show, episode: r.episode && { ...r.episode, label: ep ? `S${ep[1]}E${ep[2]}` : '' } });
  if (s) box.append(s);
}

function scanNetflix() {
  for (const modal of document.querySelectorAll('.previewModal--container, .detail-modal, [data-uia="modal-motion-container-DETAIL_MODAL"]')) decorateModal(modal);
  if (location.pathname.startsWith('/watch')) decoratePlayer();
}

// --- Any page describing one film or show -----------------------------------

async function decorateStructured() {
  if (document.querySelector(`.${STRIP}`)) return;
  const blocks = [];
  for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      blocks.push(JSON.parse(s.textContent));
    } catch {
      // ignore broken blocks
    }
  }
  const items = [...findOfType(blocks, 'Movie'), ...findOfType(blocks, 'TVSeries')];
  if (items.length !== 1) return;
  const item = items[0];
  const title = cleanTitle(item.name);
  if (!title) return;
  const year = Number(String(item.datePublished ?? item.startDate ?? item.dateCreated ?? '').slice(0, 4)) || null;
  const sameAs = [item.sameAs, item.url].flat().filter(Boolean).map(String);
  const imdbID = sameAs.map((u) => /imdb\.com\/title\/(tt\d+)/.exec(u)?.[1]).find(Boolean) ?? null;
  const r = await lookup({ title, year, series: /TVSeries/.test(JSON.stringify(item['@type'])), imdbID });
  if (!r) return;
  const s = strip(r, { title, light: !matchMedia('(prefers-color-scheme: dark)').matches });
  if (!s) return;
  // Under the page's main heading when there is one; otherwise a small
  // strip in the corner.
  const h1 = [...document.querySelectorAll('h1')].find((h) => h.offsetParent && cleanTitle(h.textContent).toLowerCase().includes(title.toLowerCase().slice(0, 12)));
  if (h1) h1.after(s);
  else {
    Object.assign(s.style, { position: 'fixed', right: '14px', bottom: '14px', zIndex: '2147483646' });
    document.documentElement.append(s);
  }
}

async function start() {
  const { shields } = await chrome.storage.local.get('shields');
  const everyday = { ratings: true, ratingsEverywhere: false, ...(shields?.everyday ?? {}) };
  if (onNetflix) {
    if (!everyday.ratings) return;
    let timer = null;
    new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(scanNetflix, 250);
    }).observe(document.documentElement, { childList: true, subtree: true });
    scanNetflix();
    // Logged-out title pages carry schema.org data too.
    decorateStructured();
    return;
  }
  if (everyday.ratingsEverywhere) decorateStructured();
}

if (window.top === window) start();
