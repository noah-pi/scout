// Bylines for the New York Times' front pages, which dropped most of them in
// August 2018. Finds story addresses and reads who wrote each, from what the
// Times publishes: its feeds, the data its pages carry, and the byline tag in
// each story's head. Pure.

const DATED = /^\/(?:[a-z]{2}\/)?(?:interactive\/)?(?:20\d\d)\/\d\d\/\d\d\/[\w\-/.]+$/;

// A story's path, or null: "https://www.nytimes.com/2026/12/23/us/x.html?smid=a" -> "/2026/12/23/us/x.html"
export function storyPath(href) {
  let u;
  try {
    u = new URL(href, 'https://www.nytimes.com');
  } catch {
    return null;
  }
  // Live blogs (/live/2026/…) have many writers and no one byline, so they don't match.
  const p = u.pathname;
  return DATED.test(p) && p.length < 300 ? p : null;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export const decodeEntities = (s) => s.replace(/&(#x?[\da-f]+|\w+);/gi, (all, e) => {
  if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? all;
  const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all;
});

export function tidyByline(raw) {
  const s = decodeEntities(String(raw ?? '')).replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
  if (!s || s.length > 200) return '';
  return /^(by|por|written by|photographs by|visuals by|video by|text by)\b/i.test(s) ? s.replace(/^by\b/i, 'By') : `By ${s}`;
}

// As shown under a headline: the names alone, unless the line says more
// ("Photographs by …").
export const plainByline = (by) => by.replace(/^by\s+/i, '');

// Whether a line of text is this byline, however it is punctuated or styled:
// "BY JANE DOE, JOHN ROE" is "By Jane Doe and John Roe".
const people = (s) => plainByline(String(s).replace(/\s+/g, ' ').trim()).toLowerCase().split(/\s*(?:,|&|\band\b)\s*/).filter(Boolean).sort().join('|');
export const sameByline = (text, by) => text.length <= by.length + 20 && people(text) === people(by) && people(by) !== '';

// From a story's HTML, as far as its head. '' when it names no one.
export function bylineFrom(html) {
  for (const [tag] of String(html).matchAll(/<meta\b[^>]*>/gi)) {
    if (!/\bname\s*=\s*["']byl["']/i.test(tag)) continue;
    return tidyByline(tag.match(/\bcontent\s*=\s*"([^"]*)"/i)?.[1] ?? tag.match(/\bcontent\s*=\s*'([^']*)'/i)?.[1] ?? '');
  }
  return '';
}

// From an RSS feed: <link> and <dc:creator> of each item.
export function feedBylines(xml) {
  const out = {};
  for (const [, item] of String(xml).matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
    const pick = (name) => item.match(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`, 'i'))?.[1].replace(/^\s*<!\[CDATA\[|\]\]>\s*$/g, '').trim() ?? '';
    const path = storyPath(decodeEntities(pick('link')));
    const by = tidyByline(pick('dc:creator'));
    if (path && by) out[path] = by;
  }
  return out;
}

// From the data a Times page carries for its own scripts: any record with a
// story address and bylines, whichever way that release nests them.
export function dataBylines(data) {
  const out = {};
  const seen = new Set();
  let left = 200_000;
  const stack = [data];
  while (stack.length && left-- > 0) {
    const o = stack.pop();
    if (!o || typeof o !== 'object' || seen.has(o)) continue;
    seen.add(o);
    const list = Array.isArray(o.bylines) ? o.bylines : null;
    const url = typeof o.url === 'string' ? o.url : typeof o.uri === 'string' && /^https?:/.test(o.uri) ? o.uri : null;
    if (list && url) {
      const path = storyPath(url);
      const by = tidyByline(list.map((b) => b?.renderedRepresentation).filter((s) => typeof s === 'string').join(' '));
      if (path && by) out[path] = by;
    }
    for (const v of Object.values(o)) if (v && typeof v === 'object') stack.push(v);
  }
  return out;
}

// The feed that covers a front page: "/" -> HomePage, "/section/world" -> World.
const FEEDS = { world: 'World', us: 'US', politics: 'Politics', nyregion: 'NYRegion', business: 'Business', technology: 'Technology', science: 'Science', health: 'Health', arts: 'Arts', books: 'Books', style: 'FashionandStyle', food: 'DiningandWine', travel: 'Travel', sports: 'Sports', opinion: 'Opinion', magazine: 'Magazine', realestate: 'RealEstate', climate: 'Climate', movies: 'Movies', theater: 'Theater', 't-magazine': 'tmagazine' };
export function feedFor(pathname) {
  if (/^\/(international\/?)?$/.test(pathname)) return 'HomePage';
  const last = pathname.match(/^\/section\/([\w\-/]+)/)?.[1].split('/').filter(Boolean).pop();
  return FEEDS[last] ?? null;
}
export const isFront = (pathname) => /^\/(international\/?|es\/?|ca\/?)?$/.test(pathname) || /^\/(section|spotlight|column|topic)\//.test(pathname);
export const READ_TIME = /^\d{1,3}\s*(min(ute)?s?)\.?\s*(read|listen|watch)?$/i;
