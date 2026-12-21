// Wikipedia first: on a results page, the Wikipedia result moves to the top.
// Bundled to dist/wiki.js; runs on the same search pages as the slop filter.
//
// Parity with Make Wikipedia #1 (Google only, English only): the first
// Wikipedia result is lifted above the other results.
//
// Beyond it: Bing, DuckDuckGo, Brave Search and Startpage too; any
// Wikipedia language, or the one you prefer when several appear; your own
// list of sites to lift after it (a dictionary, a reference you trust); and,
// if you opt in, a Wikipedia summary card when page one has no Wikipedia
// result at all. That last one sends the search to Wikipedia, with a
// receipt; the rest happens on the page.
import { UI } from './ui.js';

const engineHost = location.hostname;
const engineRoot = engineHost.split('.').slice(-2).join('.');

const CONTAINERS = ['#rso', '#b_results', '[data-testid="mainline"]', 'ol.react-results--main', '#results', '.w-gl', '#main', 'main', '[role="main"]'];

function destination(a) {
  try {
    const url = new URL(a.href, location.href);
    if (url.hostname === engineHost || url.hostname.endsWith(`.${engineRoot}`)) {
      const q = url.searchParams.get('q') ?? url.searchParams.get('url') ?? url.searchParams.get('uddg') ?? url.searchParams.get('u');
      if (q && /^https?:/.test(q)) return new URL(q);
      // Bing wraps destinations as base64 after "a1".
      if (q && q.startsWith('a1')) {
        try {
          return new URL(atob(q.slice(2).replace(/-/g, '+').replace(/_/g, '/')));
        } catch {
          return null;
        }
      }
      return null;
    }
    return /^https?:$/.test(url.protocol) ? url : null;
  } catch {
    return null;
  }
}

const onSite = (host, site) => host === site || host.endsWith(`.${site}`);

function container() {
  for (const s of CONTAINERS) {
    const el = document.querySelector(s);
    if (el && el.querySelector('a[href]')) return el;
  }
  return document.body;
}

// A result's title link: inside or around a heading, or named as a title.
function titleLinks(root) {
  const links = [...root.querySelectorAll('a[href]')].filter((a) => !a.closest('#scout-wiki-card'));
  const titled = links.filter((a) => a.querySelector('h1, h2, h3') || a.closest('h1, h2, h3') || /title|heading/i.test(a.className) || a.dataset.testid === 'result-title-a');
  return (titled.length ? titled : links).map((a) => ({ a, url: destination(a) })).filter((r) => r.url);
}

// The block around a result: climb while the parent still points at this
// one site and stays inside the results.
function blockFor(a, host, root) {
  let el = a;
  while (el.parentElement && el.parentElement !== root && el.parentElement !== document.body) {
    const parent = el.parentElement;
    const other = [...parent.querySelectorAll('a[href]')].some((x) => {
      const d = destination(x);
      return d && d.hostname !== host;
    });
    if (other) break;
    el = parent;
  }
  return el;
}

function pickWikipedia(results, lang) {
  const wiki = results.filter((r) => onSite(r.url.hostname, 'wikipedia.org'));
  if (!wiki.length) return null;
  const preferred = lang && wiki.find((r) => r.url.hostname === `${lang}.wikipedia.org` || r.url.hostname === `${lang}.m.wikipedia.org`);
  return preferred || wiki[0];
}

let lifted = 0;
let cardShown = false;

function lift(settings) {
  const root = container();
  const results = titleLinks(root);
  if (!results.length) return false;
  const picks = [];
  const wiki = pickWikipedia(results, settings.wikiLang);
  if (wiki) picks.push(wiki);
  for (const site of settings.liftSites ?? []) {
    const r = results.find((x) => onSite(x.url.hostname, site) && !picks.includes(x));
    if (r) picks.push(r);
  }
  if (!picks.length) return false;
  const blocks = picks.map((p) => blockFor(p.a, p.url.hostname, root));
  const firstOther = results.find((r) => !blocks.some((b) => b.contains(r.a)));
  if (!firstOther) return true;
  const anchor = blockFor(firstOther.a, firstOther.url.hostname, root);
  // Each goes in just above the first other result, so they keep the
  // order they were picked in: Wikipedia, then your sites.
  for (const block of blocks) {
    if (block.dataset.scoutLifted || block.contains(anchor) || anchor.contains(block)) continue;
    if (anchor.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING) {
      anchor.before(block);
      block.dataset.scoutLifted = 'true';
      lifted++;
    }
  }
  if (lifted) chrome.runtime.sendMessage({ type: 'wikiLifted', count: lifted }).catch(() => {});
  return Boolean(wiki);
}

function query() {
  const p = new URLSearchParams(location.search);
  return (p.get('q') ?? p.get('query') ?? '').trim();
}

// The summary card for a page one with no Wikipedia result.
async function card(settings) {
  if (cardShown || !query()) return;
  cardShown = true;
  const res = await chrome.runtime.sendMessage({ type: 'wikiSummary', q: query(), lang: settings.wikiLang || (navigator.language || 'en').split('-')[0] }).catch(() => null);
  const s = res?.ok && res.value;
  if (!s?.title) return;
  const host = document.createElement('div');
  host.id = 'scout-wiki-card';
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = `
    :host { all: initial; display: block; margin: 0 0 18px; max-width: 652px; }
    a { all: initial; cursor: pointer; display: grid; grid-template-columns: 1fr auto; gap: 12px; padding: 12px 14px; border-radius: 10px;
      border: 1px solid rgba(120,120,125,.3); font: 14px/1.45 -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: inherit; }
    a:hover { border-color: ${UI.blue}; }
    .k { font-size: 11px; letter-spacing: .6px; text-transform: uppercase; color: #78787d; font-weight: 600; }
    .t { display: block; font-size: 18px; font-weight: 600; margin: 2px 0 4px; color: #1a0dab; }
    .d { display: block; color: #78787d; font-size: 13px; margin-bottom: 4px; }
    .x { display: block; }
    img { width: 84px; height: 84px; object-fit: cover; border-radius: 6px; }
    @media (prefers-color-scheme: dark) { .t { color: #8ab4f8; } a { color: #e8eaed; } }`;
  const a = document.createElement('a');
  a.href = s.url;
  const text = document.createElement('span');
  const k = Object.assign(document.createElement('span'), { className: 'k', textContent: 'Wikipedia · via Scout' });
  const t = Object.assign(document.createElement('span'), { className: 't', textContent: s.title });
  const d = Object.assign(document.createElement('span'), { className: 'd', textContent: s.description ?? '' });
  const x = Object.assign(document.createElement('span'), { className: 'x', textContent: s.extract ?? '' });
  text.append(k, t, d, x);
  a.append(text);
  if (s.thumbnail) a.append(Object.assign(document.createElement('img'), { src: s.thumbnail, alt: '' }));
  shadow.append(style, a);
  const root = container();
  root.prepend(host);
}

async function start() {
  const { shields } = await chrome.storage.local.get('shields');
  const settings = { wikiFirst: true, wikiLang: '', liftSites: [], wikiCard: false, ...(shields?.everyday ?? {}) };
  if (settings.wikiFirst === false) return;
  let found = lift(settings);
  if (!found && settings.wikiCard && document.querySelector('a[href]')) setTimeout(() => !found && card(settings), 1200);
  // Results that render late (DuckDuckGo, Brave) or load on scroll.
  let timer = null;
  const observer = new MutationObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!found) found = lift(settings);
    }, 250);
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
  setTimeout(() => observer.disconnect(), 8000);
}

start();
