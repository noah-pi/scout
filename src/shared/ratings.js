// Film and TV ratings: Rotten Tomatoes, Metacritic and IndieWire's grade.
// (RateFlix showed IMDb too; Noah asked for critics, not IMDb.) Pure
// functions; the worker does the fetching.
//
// Two sources. OMDb (the one RateFlix uses) gives all three plus IMDb's vote
// count, and needs a free key. Without one, Wikidata gives the IMDb link and
// whatever Rotten Tomatoes and Metacritic scores its editors have recorded,
// with the date they were recorded.

export const OMDB = 'https://www.omdbapi.com/';

// Netflix's "(Hindi)", "– Limited Series" and the like aren't in the title.
export function cleanTitle(s) {
  return String(s ?? '')
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s*\((?:[^)]*\b(?:dub|dubbed|sub|subbed|subtitled|version)\b[^)]*|hindi|tamil|telugu|english|spanish|korean|japanese|french|german)\)\s*/gi, ' ')
    .replace(/\s*[-–:]\s*(?:limited series|the series|the movie)$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Netflix lists a show under its latest season's year; the show began
// (seasons − 1) years earlier, near enough. RateFlix's own heuristic.
export function firstYearGuess(year, durationText) {
  const y = Number(year);
  if (!y) return null;
  const m = /(\d+)\s+(?:Seasons?|Parts?|Volumes?|Temporadas?|Staffeln?|Saisons?)/i.exec(String(durationText ?? ''));
  return m ? y - (Number(m[1]) - 1) : y;
}

export function isSeriesText(text) {
  return /\b\d+\s+(?:Seasons?|Episodes?|Parts?|Volumes?)\b|Limited Series|Miniseries/i.test(String(text ?? ''));
}

export function omdbUrl(base, key, { title, year, type, imdbID }) {
  const url = new URL(base || OMDB);
  url.searchParams.set('apikey', key);
  if (imdbID) url.searchParams.set('i', imdbID);
  else {
    url.searchParams.set('t', title);
    if (year) url.searchParams.set('y', String(year));
    if (type) url.searchParams.set('type', type);
  }
  return url.href;
}

const na = (v) => (v && v !== 'N/A' ? v : null);

export function parseOmdb(json) {
  if (!json || json.Response === 'False') return null;
  const rt = (json.Ratings ?? []).find((r) => r.Source === 'Rotten Tomatoes')?.Value ?? null;
  const votes = na(json.imdbVotes);
  return {
    title: json.Title,
    year: json.Year,
    type: json.Type,
    imdbID: na(json.imdbID),
    imdb: na(json.imdbRating) ? { value: Number(json.imdbRating), votes: votes ? Number(votes.replace(/,/g, '')) : null } : null,
    rt: rt ? { value: rt } : null,
    metacritic: na(json.Metascore) ? { value: Number(json.Metascore) } : null,
    source: 'omdb',
  };
}

// Wikidata: items that are films or shows carry an IMDb ID (P345); some
// carry review scores (P444) qualified by who gave them (P447).
export const WD_RT = 'Q105584';
export const WD_METACRITIC = 'Q150248';
export const WD_IMDB = 'Q37312';

const claimValue = (c) => c?.mainsnak?.datavalue?.value;
const qualifier = (c, p) => c?.qualifiers?.[p]?.[0]?.datavalue?.value;

function yearOf(entity) {
  for (const p of ['P577', 'P580']) {
    for (const c of entity.claims?.[p] ?? []) {
      const t = claimValue(c)?.time;
      const m = t && /^[+-](\d{4})/.exec(t);
      if (m) return Number(m[1]);
    }
  }
  return null;
}

// The first search hit that is a film or show (has an IMDb title ID) and,
// when the year is known, started within a year of it.
export function pickWikidata(entities, ids, { year } = {}) {
  for (const id of ids) {
    const e = entities[id];
    const imdb = (e?.claims?.P345 ?? []).map(claimValue).find((v) => typeof v === 'string' && v.startsWith('tt'));
    if (!imdb) continue;
    const y = yearOf(e);
    if (year && y && Math.abs(y - year) > 1) continue;
    return e;
  }
  return null;
}

export function wikidataRatings(entity) {
  if (!entity) return null;
  const imdbID = (entity.claims?.P345 ?? []).map(claimValue).find((v) => typeof v === 'string' && v.startsWith('tt')) ?? null;
  const latest = (by) => {
    const scores = (entity.claims?.P444 ?? [])
      .filter((c) => qualifier(c, 'P447')?.id === by && c.rank !== 'deprecated')
      .map((c) => ({ value: claimValue(c), at: qualifier(c, 'P585')?.time?.slice(1, 11) ?? null, method: qualifier(c, 'P459')?.id ?? null }));
    // Rotten Tomatoes has a critics' score and an audience score. Editors
    // record the critics' score plainly and qualify the audience one with a
    // method (P459), so a score without a method is preferred.
    const critics = scores.filter((s) => !s.method);
    const pool = critics.length ? critics : scores;
    return pool.sort((a, b) => String(b.at).localeCompare(String(a.at)))[0] ?? null;
  };
  const rt = latest(WD_RT);
  const mc = latest(WD_METACRITIC);
  const mcValue = mc && /^(\d+)/.exec(String(mc.value))?.[1];
  return {
    title: entity.labels?.en?.value ?? Object.values(entity.labels ?? {})[0]?.value ?? null,
    year: yearOf(entity),
    imdbID,
    imdb: null,
    rt: rt ? { value: String(rt.value), at: rt.at } : null,
    metacritic: mcValue ? { value: Number(mcValue), at: mc.at } : null,
    wikidata: entity.id,
    source: 'wikidata',
  };
}

export function formatVotes(n) {
  if (!n) return '';
  if (n >= 1e6) return `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}k`;
  return String(n);
}

// good / mixed / poor, on each site's own scale.
export function tone(kind, value) {
  if (kind === 'indiewire') {
    const g = String(value)[0];
    return g === 'A' || value === 'B+' ? 'good' : g === 'B' || g === 'C' ? 'mixed' : 'poor';
  }
  const n = kind === 'imdb' ? Number(value) * 10 : parseInt(String(value), 10);
  if (!Number.isFinite(n)) return 'mixed';
  if (kind === 'metacritic') return n >= 61 ? 'good' : n >= 40 ? 'mixed' : 'poor';
  if (kind === 'rt') return n >= 60 ? 'good' : 'poor';
  return n >= 70 ? 'good' : n >= 55 ? 'mixed' : 'poor';
}

// --- Streaming services ------------------------------------------------------
//
// Each service's title pages, how its tab titles are worded, and which paths
// are shows. Scout reads the title from the page's schema.org data first, then
// its Open Graph title, then the tab title, then the main heading; the
// patterns below strip the service's own words ("Watch …", "| Hulu") from the
// last three. Matching is by address and wording, never by the services'
// class names, which change without notice.
export const PLATFORMS = [
  {
    name: 'Prime Video',
    hosts: ['primevideo.com', 'amazon.com', 'amazon.co.uk', 'amazon.de', 'amazon.ca', 'amazon.fr', 'amazon.es', 'amazon.it', 'amazon.co.jp', 'amazon.com.au'],
    // amazon.com hosts Prime Video only under /gp/video/.
    title: /^\/(?:-\/[a-z]{2}\/)?(?:detail|dp)\/|\/gp\/video\/detail\//i,
    strip: [/^(?:Prime Video|Amazon\.[a-z.]+):\s*/i, /^Watch\s+/i, /\s*\|\s*Prime Video$/i, /\s*[-|]\s*Prime Video$/i, /\s*-\s*(?:Season\s+\d+|Staffel\s+\d+|Saison\s+\d+)$/i],
  },
  {
    name: 'Disney+',
    hosts: ['disneyplus.com'],
    title: /\/(?:browse\/entity-|movies\/|series\/|[a-z-]+\/(?:movies|series)\/)/i,
    series: /\/series\//i,
    strip: [/^Watch\s+/i, /\s*\|\s*Disney\+$/i, /\s*\|\s*Full Movie$/i, /\s*\|\s*Disney\+\s*$/i],
  },
  {
    name: 'HBO Max',
    hosts: ['hbomax.com', 'max.com'],
    title: /\/(?:show|movie|series|mini-series|feature)\//i,
    series: /\/(?:show|series|mini-series)\//i,
    strip: [/^Watch\s+/i, /\s*[•|-]\s*(?:HBO\s*)?Max$/i, /\s*\|\s*Stream on (?:HBO\s*)?Max$/i, /\s*\((?:HBO|Max)\)$/i],
  },
  {
    name: 'Hulu',
    hosts: ['hulu.com'],
    title: /^\/(?:series|movie)\//i,
    series: /^\/series\//i,
    strip: [/^Watch\s+/i, /\s+Streaming(?: Online)?$/i, /\s*\|\s*Hulu(?:\s*\(Free Trial\))?$/i, /\s+Online$/i, /\s*-\s*Stream.*$/i],
  },
  {
    name: 'Apple TV',
    hosts: ['tv.apple.com'],
    title: /\/(?:show|movie)\//i,
    series: /\/show\//i,
    strip: [/\s*[-–|]\s*Apple TV\+?(?:\s*\(.*\))?$/i, /^Watch\s+/i],
  },
  {
    name: 'Paramount+',
    hosts: ['paramountplus.com'],
    title: /\/(?:shows|movies)\//i,
    series: /\/shows\//i,
    strip: [/^Watch\s+/i, /\s*[-|]\s*Paramount\+?$/i, /\s+Online$/i, /\s*[-|]\s*Stream.*$/i],
  },
  {
    name: 'Peacock',
    hosts: ['peacocktv.com'],
    title: /\/(?:watch\/asset|stream-tv|stream-movies|movies|tv)\//i,
    series: /\/(?:stream-tv|tv)\//i,
    strip: [/^Watch\s+/i, /\s*\|\s*Peacock$/i, /\s*[-|]\s*Peacock$/i, /\s+Online$/i, /\s*\|\s*Stream.*$/i],
  },
];

const onHost = (host, h) => host === h || host.endsWith(`.${h}`);

export function platformFor(host) {
  return PLATFORMS.find((p) => p.hosts.some((h) => onHost(host, h))) ?? null;
}

// The film or show a streaming page is about, from what the page says of
// itself, or null on pages that aren't one title's (home, browse, search).
export function streamingTitle({ host, path, ldName, ldType, ogTitle, docTitle, h1 }) {
  const p = platformFor(host);
  if (!p) return null;
  if (/amazon\./.test(host) && !/\/gp\/video\/detail\/|\/dp\//.test(path)) return null;
  if (!p.title.test(path) && !ldName) return null;
  const clean = (s) => {
    let t = String(s ?? '').trim();
    // Twice round, since the service's words can come in either order.
    for (let i = 0; i < 2; i++) for (const re of p.strip) t = t.replace(re, '').trim();
    return cleanTitle(t);
  };
  const title = [ldName, ogTitle, docTitle, h1].map(clean).find((t) => t && t.length <= 120 && !/^(?:Home|Browse|Search|Sign in|Hulu|Disney\+|Max|HBO Max|Peacock|Paramount\+|Prime Video|Apple TV\+?)$/i.test(t));
  if (!title) return null;
  const series = ldType ? /TVSeries|TVSeason|TVEpisode/.test(ldType) : p.series ? p.series.test(path) : undefined;
  return { platform: p.name, title, series };
}

// --- IndieWire -------------------------------------------------------------
//
// IndieWire's critics grade in letters and close each review with
// "Grade: B+". There's no API; Scout searches the site's WordPress index for
// the review and reads the grade from its text.

const GRADE = /\bGrade:\s*([A-F][+-]?)(?![A-Za-z])/;

export function parseIndiewireGrade(text) {
  const m = GRADE.exec(String(text ?? '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|\s+/g, ' '));
  return m ? m[1] : null;
}

const fold = (s) =>
  String(s ?? '')
    .replace(/<[^>]+>/g, '')
    .replace(/&#8217;|&#8216;|&rsquo;|&lsquo;|&#0?39;|['’‘]/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&#?\w+;/g, ' ')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9&]+/g, ' ')
    .trim();

// The review among search results: its headline names the title (IndieWire
// writes "'Title' Review: …"), it says Review, and when the year is known it
// was published within two years of it. Posts are newest first.
export function pickIndiewireReview(posts, { title, year }) {
  const want = fold(title);
  if (!want) return null;
  const wantRe = new RegExp(`(^| )${want.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( |$)`);
  return (
    posts.find((p) => {
      const head = fold(p.title?.rendered ?? p.title);
      if (!/\breview\b/.test(head) || !wantRe.test(head)) return false;
      const y = Number(String(p.date ?? '').slice(0, 4));
      return !year || !y || (y >= year - 1 && y <= year + 2);
    }) ?? null
  );
}

const LETTER = { 'A+': 98, A: 95, 'A-': 91, 'B+': 87, B: 83, 'B-': 80, 'C+': 77, C: 73, 'C-': 70, 'D+': 67, D: 63, 'D-': 60, F: 40, 'F+': 45, 'F-': 35 };
export const gradeScore = (g) => LETTER[g] ?? null;
