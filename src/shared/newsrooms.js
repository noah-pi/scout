// Front pages, besides the Times', that leave out who wrote what: which
// addresses are stories, and how to read a story's writers from its own page.
// Pure.
import { decodeEntities } from './bylines.js';
import { parseNames } from './cite.js';

// story: matches a story's path. query: an address parameter that is part of
// the story's address. Opinion and wire copy need no special case: whatever a
// story's page says is what Scout shows.
const NEWSROOMS = [
  { name: 'AP', sites: ['apnews.com'], story: /^\/article\/[\w-]+$/ },
  { name: 'CNN', sites: ['cnn.com'], story: /^\/20\d\d\/\d\d\/\d\d\/(?!.*\b(video|live-news|gallery)\/)[\w-]+(\/[\w-]+)*(\/index\.html)?$/ },
  { name: 'BBC', sites: ['bbc.com', 'bbc.co.uk'], story: /^\/(\w+\/)+articles\/\w+$/ },
  { name: 'The Guardian', sites: ['theguardian.com'], story: /^\/(?!.*\/(live|gallery|video|audio|crosswords)\/)[\w-]+(\/[\w-]+)*\/20\d\d\/[a-z]{3}\/\d\d\/[\w-]+$/ },
  { name: 'NPR', sites: ['npr.org'], story: /^\/(\w[\w-]*\/)*20\d\d\/\d\d\/\d\d\/[\w-]+(\/[\w-]+)*$/ },
  { name: 'USA Today', sites: ['usatoday.com'], story: /^\/story\/[\w-]+(\/[\w-]+)*\/\d{6,}$/ },
  { name: 'NBC News', sites: ['nbcnews.com'], story: /^\/(?!.*\b(video|live-blog)\/)[\w-]+(\/[\w-]+)*\/[\w-]+-(rcna|n)\d+$/ },
  { name: 'CBS News', sites: ['cbsnews.com'], story: /^\/(\w+\/)?news\/[\w-]{12,}$/ },
  { name: 'ABC News', sites: ['abcnews.go.com', 'abcnews.com'], story: /^\/[\w-]+(\/[\w-]+)*\/(story|[\w-]+-\d{6,})$/, query: 'id' },
  { name: 'Fox News', sites: ['foxnews.com'], story: /^\/(?!video|shows|category|person)[\w-]+\/[a-z\d]+(-[a-z\d]+){3,}$/ },
  { name: 'Al Jazeera', sites: ['aljazeera.com'], story: /^\/[\w-]+\/(longform\/)?20\d\d\/\d{1,2}\/\d{1,2}\/[\w-]+$/ },
  { name: 'The Washington Post', sites: ['washingtonpost.com'], story: /^\/[\w-]+(\/[\w-]+)*\/20\d\d\/\d\d\/\d\d\/[\w-]+$/ },
  { name: 'Los Angeles Times', sites: ['latimes.com'], story: /^\/[\w-]+(\/[\w-]+)*\/story\/20\d\d-\d\d-\d\d\/[\w-]+$/ },
  { name: 'Politico', sites: ['politico.com', 'politico.eu'], story: /^\/(news\/(magazine\/)?20\d\d\/\d\d\/\d\d\/[\w-]+|article\/[\w-]+)$/ },
  { name: 'Le Monde', sites: ['lemonde.fr'], story: /^\/([a-z]{2}\/)?[\w-]+\/article\/20\d\d\/\d\d\/\d\d\/[\w-]+\.html$/ },
  { name: 'El País', sites: ['elpais.com'], story: /^\/[\w-]+(\/[\w-]+)*\/20\d\d-\d\d-\d\d\/[\w-]+\.html$/ },
  { name: 'Der Spiegel', sites: ['spiegel.de'], story: /^\/[\w-]+(\/[\w-]+)*\/[\w-]+-a-[\da-f-]{8,}$/ },
];

const onDomain = (host, d) => host === d || host.endsWith(`.${d}`);
export const newsroomOf = (host) => NEWSROOMS.find((n) => n.sites.some((d) => onDomain(host, d))) ?? null;

// A story's address, trimmed to what identifies it, or null. Only stories on
// the newsroom's own site count.
export function storyUrl(href, base) {
  let u;
  try {
    u = new URL(href, base);
  } catch {
    return null;
  }
  const room = newsroomOf(u.hostname);
  if (!room || !/^https?:$/.test(u.protocol) || u.pathname.length > 300) return null;
  const path = u.pathname.replace(/\/$/, '');
  if (!room.story.test(path)) return null;
  const id = room.query && u.searchParams.get(room.query);
  if (room.query && path.endsWith('/story') && !/^\d+$/.test(id ?? '')) return null;
  return `${u.origin}${path}${/^\d+$/.test(id ?? '') ? `?${room.query}=${id}` : ''}`;
}

// The homepage or a section page: a short address that isn't itself a story.
export const isNewsFront = (url) => {
  const path = new URL(url).pathname.replace(/\/$/, '');
  return !storyUrl(url) && path.split('/').length <= 4 && !/\/(live|video|videos|search|account|login|profile|audio|sounds|iplayer)(\/|$)/.test(path);
};

const list = (v) => [].concat(v ?? []);
const ARTICLE = /Article|BlogPosting|Report|Review$/;

// Every record in a page's JSON-LD, however it is nested.
function* records(node, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 4) return;
  if (Array.isArray(node)) {
    for (const n of node) yield* records(n, depth + 1);
    return;
  }
  yield node;
  yield* records(node['@graph'], depth + 1);
}

const metaTag = (html, names) => {
  const found = [];
  for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
    const name = tag.match(/\b(?:name|property)\s*=\s*["']([^"']+)["']/i)?.[1].toLowerCase();
    if (!names.includes(name)) continue;
    const content = tag.match(/\bcontent\s*=\s*"([^"]*)"/i)?.[1] ?? tag.match(/\bcontent\s*=\s*'([^']*)'/i)?.[1];
    if (content) found.push(decodeEntities(content));
  }
  return found;
};

// "Jane Doe, CNN" is a person and an outlet, not a surname and a first name;
// "JANE DOE" is a wire's house style.
function tidyName(s) {
  const one = s.replace(/^([^,]+\s[^,]+),\s*[^,\s]+(\s(News|Press|Staff))?$/, (all, name) => (/\band\b|&/.test(all) ? all : name)).trim();
  const caps = one.replace(/\band\b/g, '');
  return caps === caps.toUpperCase() ? one.toLowerCase().replace(/(^|[\s'’.-])(\p{L})/gu, (_, gap, c) => gap + c.toUpperCase()).replace(/\bAnd\b/g, 'and') : one;
}

// The people a story's page names as its writers: ["Jane Doe", "John Roe"].
// A desk, a wire or the outlet itself isn't a person and is left out.
export function writersFrom(html, site = '') {
  const text = String(html);
  let raw = [];
  for (const [, json] of text.matchAll(/<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)) {
    let data;
    try {
      data = JSON.parse(json);
    } catch {
      continue;
    }
    for (const r of records(data)) {
      if (!list(r['@type']).some((t) => ARTICLE.test(t))) continue;
      raw = list(r.author).flatMap((a) => (typeof a === 'string' ? a : /Organization/.test(list(a?.['@type']).join()) ? [] : list(a?.name))).filter((s) => typeof s === 'string');
      if (raw.length) break;
    }
    if (raw.length) break;
  }
  if (!raw.length) raw = metaTag(text, ['author', 'byl', 'parsely-author', 'sailthru.author', 'article:author', 'dc.creator', 'cxenseparse:author']);
  const people = parseNames(raw.map((s) => tidyName(decodeEntities(s))), site).filter((n) => n.family && n.given);
  return [...new Set(people.map((n) => `${n.given} ${n.family}${n.suffix ? ` ${n.suffix}` : ''}`))].slice(0, 12);
}

// "Jane Doe", "Jane Doe and John Roe", "Jane Doe, John Roe, Ann Poe and 2 more"
export function writersLine(names) {
  if (names.length < 2) return names[0] ?? '';
  const shown = names.length > 4 ? [...names.slice(0, 3), `${names.length - 3} more`] : names;
  return `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`;
}
