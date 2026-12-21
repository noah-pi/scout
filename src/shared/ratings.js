// Film and TV ratings: IMDb, Rotten Tomatoes and Metacritic, the three
// RateFlix shows. Pure functions; the worker does the fetching.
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
  const n = kind === 'imdb' ? Number(value) * 10 : parseInt(String(value), 10);
  if (!Number.isFinite(n)) return 'mixed';
  if (kind === 'metacritic') return n >= 61 ? 'good' : n >= 40 ? 'mixed' : 'poor';
  if (kind === 'rt') return n >= 60 ? 'good' : 'poor';
  return n >= 70 ? 'good' : n >= 55 ? 'mixed' : 'poor';
}
