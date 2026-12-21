// Citations: what a page says about itself, turned into a reference in the
// style you want. Pure, so the unit tests load it. The page's metadata comes
// from readCiteMeta() (in research.js, run in the page), and a DOI, when the
// page has one, is looked up at doi.org for the publisher's own record.
//
// The item is CSL-JSON-shaped, which is what Zotero and every reference
// manager import: { type, title, container, publisher, authors, issued,
// url, archived, accessed, doi, volume, issue, pages, duration, at }.

export const STYLES = {
  'chicago-note': 'Chicago, note',
  'chicago-bib': 'Chicago, bibliography',
  apa: 'APA 7',
  mla: 'MLA 9',
  ap: 'AP attribution',
  bibtex: 'BibTeX',
  ris: 'RIS',
  markdown: 'Markdown link',
};

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
// AP abbreviates months with a date except March through July; MLA keeps
// May, June and July whole and writes Sept.
const AP_MONTHS = ['Jan.', 'Feb.', 'March', 'April', 'May', 'June', 'July', 'Aug.', 'Sept.', 'Oct.', 'Nov.', 'Dec.'];
const MLA_MONTHS = ['Jan.', 'Feb.', 'Mar.', 'Apr.', 'May', 'June', 'July', 'Aug.', 'Sept.', 'Oct.', 'Nov.', 'Dec.'];

// Italics travel as markers until the end, so one formatter gives plain
// text, HTML for pasting into a document, and Markdown.
const I0 = '\u0001';
const I1 = '\u0002';
const it = (s) => (s ? `${I0}${s}${I1}` : '');

// ---- Dates -------------------------------------------------------------------

// "2025-03-03T10:00:00-05:00", "March 3, 2025", "2025" → "2025-03-03" (or
// "2025-03", "2025"). The calendar date as the page states it, so a story
// dated late in the evening keeps its own day in any time zone.
export function normalizeDate(value) {
  if (!value) return '';
  const s = String(value).trim();
  let m = s.match(/^(\d{4})-(\d{2})(?:-(\d{2}))?/);
  if (m) return [m[1], m[2], m[3]].filter(Boolean).join('-');
  m = s.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  if (/^\d{4}$/.test(s)) return s;
  const t = Date.parse(s);
  if (Number.isNaN(t)) return '';
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const dateParts = (iso) => {
  const [y, m, d] = String(iso ?? '').split('-').map(Number);
  return { y: y || null, m: m || null, d: d || null };
};
const longDate = (iso) => {
  const { y, m, d } = dateParts(iso);
  if (!y) return '';
  if (!m) return String(y);
  return d ? `${MONTHS[m - 1]} ${d}, ${y}` : `${MONTHS[m - 1]} ${y}`;
};
const apDate = (iso) => {
  const { y, m, d } = dateParts(iso);
  if (!y) return '';
  if (!m) return String(y);
  return d ? `${AP_MONTHS[m - 1]} ${d}, ${y}` : `${MONTHS[m - 1]} ${y}`;
};
const mlaDate = (iso) => {
  const { y, m, d } = dateParts(iso);
  if (!y) return '';
  if (!m) return String(y);
  return d ? `${d} ${MLA_MONTHS[m - 1]} ${y}` : `${MLA_MONTHS[m - 1]} ${y}`;
};
const apaDate = (iso) => {
  const { y, m, d } = dateParts(iso);
  if (!y) return 'n.d.';
  if (!m) return String(y);
  return d ? `${y}, ${MONTHS[m - 1]} ${d}` : `${y}, ${MONTHS[m - 1]}`;
};

export const clock = (seconds) => {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  const h = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
};

// ---- Names -------------------------------------------------------------------

const PARTICLES = new Set(['van', 'von', 'de', 'der', 'den', 'del', 'della', 'di', 'da', 'dos', 'du', 'la', 'le', 'bin', 'ibn', 'al', 'el', 'ter', 'ten', 'st.']);
const SUFFIX = /^(jr\.?|sr\.?|ii|iii|iv|phd|md)$/i;
const ORG = /\b(staff|news|press|associated|reuters|bloomberg|agence|afp|editorial|editors|desk|team|board|inc\.?|llc|ltd|group|media|foundation|institute|university|council|committee|department|agency|ministry|office|society|association|times|post|journal|magazine|wire|correspondent|contributors?)\b/i;

// One name, as written on the page, into CSL's { family, given } or, for an
// organization, { literal }.
export function parseName(raw, site = '') {
  let s = String(raw ?? '').replace(/\s+/g, ' ').trim();
  s = s.replace(/^(by|written by|words by|from|von|par|por|di)\s+/i, '').replace(/\s*[|·•].*$/, '').replace(/,?\s*(staff writer|reporter|correspondent|contributor|editor|columnist)$/i, '').trim();
  if (!s || s.length > 80 || /^https?:/i.test(s)) return null;
  if (/^((senior|chief|staff|contributing|special|national|foreign|white house|washington|political|investigative)\s+)*(staff writer|writer|reporter|correspondent|contributor|editor|columnist|staff|photographer)s?$/i.test(s)) return null;
  if (ORG.test(s) || (site && s.toLowerCase() === site.toLowerCase()) || !/\s|,/.test(s)) return { literal: s };
  const comma = s.split(/\s*,\s*/);
  if (comma.length === 2 && !SUFFIX.test(comma[1])) return { family: comma[0], given: comma[1] };
  const words = s.split(' ');
  let suffix = '';
  if (words.length > 2 && SUFFIX.test(words.at(-1).replace(/^,/, ''))) suffix = words.pop().replace(/^,/, '');
  let i = words.length - 1;
  while (i > 1 && PARTICLES.has(words[i - 1].toLowerCase())) i--;
  const name = { family: words.slice(i).join(' '), given: words.slice(0, i).join(' ') };
  if (suffix) name.suffix = suffix;
  return name;
}

// "Jane Doe and John Roe", "Jane Doe, John Roe & Ann Poe", or a list.
export function parseNames(value, site = '') {
  const list = (Array.isArray(value) ? value : [value]).flatMap((v) => {
    const s = String(v ?? '').replace(/^(by|written by)\s+/i, '');
    // "Doe, Jane" is one name; "Jane Doe, John Roe" is two.
    if (/^[^,]+,\s*[^,\s]+(\s+[A-Z]\.?)?$/.test(s.trim()) && !/\band\b|&/.test(s)) return [s];
    return s.split(/\s*(?:,\s*and\s+|\band\b|&|;|,|\bund\b|\bet\b|\by\b|\be\b)\s*/i);
  });
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const n = parseName(raw, site);
    if (!n) continue;
    const key = JSON.stringify(n).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(n);
  }
  return out.slice(0, 30);
}

const full = (n) => n.literal ?? [n.given, n.family].filter(Boolean).join(' ') + (n.suffix ? `, ${n.suffix}` : '');
const inverted = (n) => n.literal ?? [n.family, n.given].filter(Boolean).join(', ') + (n.suffix ? `, ${n.suffix}` : '');
const initials = (given) =>
  String(given ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.split('-').map((p) => `${p[0]?.toUpperCase() ?? ''}.`).join('-'))
    .join(' ');
const apaName = (n) => n.literal ?? `${n.family}${n.given ? `, ${initials(n.given)}` : ''}`;

// ---- The item ------------------------------------------------------------------

const clean = (s, max = 400) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const host = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
};

// Sites whose own name in a title ("Story title | The Site") should go.
function stripSiteFromTitle(title, site) {
  if (!title) return '';
  const t = clean(title);
  const parts = t.split(/\s+[|–—-]\s+|\s+::\s+/);
  if (parts.length > 1) {
    const last = parts.at(-1).toLowerCase();
    if ((site && last === site.toLowerCase()) || last.length < 40) {
      const rest = parts.slice(0, -1).join(' – ');
      if (rest.length > 8) return rest;
    }
  }
  return t;
}

const LD_TYPES = {
  NewsArticle: 'article-newspaper',
  ReportageNewsArticle: 'article-newspaper',
  AnalysisNewsArticle: 'article-newspaper',
  OpinionNewsArticle: 'article-newspaper',
  BackgroundNewsArticle: 'article-newspaper',
  LiveBlogPosting: 'article-newspaper',
  Article: 'article-magazine',
  BlogPosting: 'post-weblog',
  ScholarlyArticle: 'article-journal',
  Report: 'report',
  VideoObject: 'video',
  Book: 'book',
  WebPage: 'webpage',
};

const ldName = (v) => (typeof v === 'string' ? v : Array.isArray(v) ? v.map(ldName).filter(Boolean) : v?.name ?? '');

// meta: what readCiteMeta() found in the page. Returns the item.
export function itemFromMeta(meta, { url, accessed, archived } = {}) {
  const hw = meta?.highwire ?? {};
  const dc = meta?.dc ?? {};
  const og = meta?.og ?? {};
  const m = meta?.meta ?? {};
  const ld = (meta?.ld ?? []).find((o) => LD_TYPES[[].concat(o?.['@type'])[0]] && LD_TYPES[[].concat(o?.['@type'])[0]] !== 'webpage') ?? (meta?.ld ?? [])[0] ?? {};
  const ldType = LD_TYPES[[].concat(ld['@type'] ?? [])[0]];
  const yt = meta?.youtube;

  const site = clean(og.site_name || ldName(ld.publisher) || hw.journal_title || dc.publisher || (yt ? 'YouTube' : '') || host(url), 120);
  let type = yt ? 'video' : hw.journal_title || hw.doi ? 'article-journal' : ldType ?? (og.type === 'article' ? 'article-magazine' : og.type === 'video.other' ? 'video' : 'webpage');
  if (type === 'article-magazine' && /news|times|post|journal|herald|tribune|guardian|reuters|associated press|cnn|bbc|npr|gazette|daily/i.test(site)) type = 'article-newspaper';

  const rawTitle = hw.title || yt?.title || ld.headline || ld.name || og.title || dc.title || meta?.h1 || meta?.title || '';
  const title = stripSiteFromTitle(rawTitle, site);

  const authorSource = yt?.channel ? [yt.channel] : hw.authors?.length ? hw.authors : ldName(ld.author)?.length ? [].concat(ldName(ld.author)) : m.author || m['article:author'] || m['parsely-author'] || m['sailthru.author'] || m.byl || dc.creator || meta?.byline || '';
  // A channel is a name, not a person to invert.
  let authors = yt?.channel ? [{ literal: clean(yt.channel, 120) }] : parseNames(authorSource, site).filter((a) => !/^https?:/.test(a.literal ?? ''));
  // A byline that is only the site's own name isn't an author.
  if (authors.length === 1 && authors[0].literal && authors[0].literal.toLowerCase() === site.toLowerCase()) authors = [];

  const issued = normalizeDate(hw.publication_date || hw.date || hw.online_date || yt?.published || ld.datePublished || m['article:published_time'] || m.date || m['parsely-pub-date'] || dc.date || meta?.time || '');
  const doi = clean(hw.doi || dc.identifier?.match?.(/10\.\d{4,9}\/\S+/)?.[0] || (url ?? '').match(/10\.\d{4,9}\/[^?#\s]+/)?.[0] || '', 200).replace(/^doi:\s*/i, '');

  const item = {
    type,
    title: clean(title, 300),
    container: type === 'webpage' && site === host(url) ? '' : site,
    publisher: clean(hw.publisher || dc.publisher || (ldName(ld.publisher) !== site ? ldName(ld.publisher) : '') || '', 120),
    authors,
    issued,
    url: url ?? '',
    accessed: accessed ?? '',
  };
  if (!item.container) item.container = host(url);
  if (archived) item.archived = archived;
  if (doi) item.doi = doi;
  if (hw.volume) item.volume = clean(hw.volume, 20);
  if (hw.issue) item.issue = clean(hw.issue, 20);
  if (hw.firstpage) item.pages = clean(hw.lastpage ? `${hw.firstpage}–${hw.lastpage}` : hw.firstpage, 30);
  if (yt?.length) item.duration = Number(yt.length) || undefined;
  if (yt?.at) item.at = Number(yt.at) || undefined;
  if (yt) item.platform = 'YouTube';
  return item;
}

// A DOI's record from doi.org (CSL-JSON), merged over what the page said.
export function mergeCsl(item, csl) {
  if (!csl || typeof csl !== 'object') return item;
  const parts = csl.issued?.['date-parts']?.[0] ?? csl.published?.['date-parts']?.[0];
  const issued = parts?.length ? parts.map((p, i) => (i ? String(p).padStart(2, '0') : String(p))).join('-') : item.issued;
  const authors = (csl.author ?? []).map((a) => (a.literal ? { literal: a.literal } : { family: a.family ?? '', given: a.given ?? '' })).filter((a) => a.literal || a.family);
  const typeMap = { 'journal-article': 'article-journal', 'article-journal': 'article-journal', 'posted-content': 'article', 'proceedings-article': 'paper-conference', book: 'book', 'book-chapter': 'chapter', report: 'report' };
  return {
    ...item,
    type: typeMap[csl.type] ?? item.type,
    title: clean([].concat(csl.title ?? item.title)[0], 300) || item.title,
    container: clean([].concat(csl['container-title'] ?? [])[0] ?? '', 200) || item.container,
    publisher: clean(csl.publisher ?? item.publisher, 120),
    authors: authors.length ? authors : item.authors,
    issued,
    volume: csl.volume ? String(csl.volume) : item.volume,
    issue: csl.issue ? String(csl.issue) : item.issue,
    pages: csl.page ? String(csl.page).replace(/-/g, '–') : item.pages,
    doi: csl.DOI ?? item.doi,
    fromDoi: true,
  };
}

// ---- Styles ----------------------------------------------------------------------

const joinList = (names, sep = ', ', last = ', and ') => (names.length <= 2 ? names.join(names.length === 2 ? last.replace(/^,/, '') : '') : `${names.slice(0, -1).join(sep)}${last}${names.at(-1)}`);
const endsInMark = (s) => /[?!.]$/.test(s ?? '');
// “Title,” with the comma inside, unless the title ends in its own mark.
const q = (title, punct) => `“${title}${endsInMark(title) ? '' : punct}”`;
const dot = (s) => (endsInMark(s) ? s : `${s}.`);
const doiUrl = (doi) => `https://doi.org/${doi}`;
const link = (item) => (item.doi ? doiUrl(item.doi) : item.url);
const isPeriodical = (item) => ['article-newspaper', 'article-magazine', 'post-weblog', 'article-journal', 'article'].includes(item.type);
const archivedTail = (item) => (item.archived ? ` Archived at ${item.archived}.` : '');
const atTime = (item) => (item.at ? `, at ${clock(item.at)}` : '');

function chicagoNote(item) {
  const names = item.authors.map(full);
  const who = names.length > 2 ? `${names[0]} et al.` : joinList(names);
  const bits = [];
  if (item.type === 'article-journal') {
    const vol = [item.volume, item.issue && `no. ${item.issue}`].filter(Boolean).join(', ');
    const year = dateParts(item.issued).y;
    bits.push(`${who ? `${who}, ` : ''}${q(item.title, ',')} ${it(item.container)}${vol ? ` ${vol}` : ''}${year ? ` (${year})` : ''}${item.pages ? `: ${item.pages}` : ''}, ${link(item)}.`);
  } else if (item.type === 'video') {
    bits.push(`${who ? `${who}, ` : ''}${q(item.title, ',')} ${item.platform ?? item.container} video${item.duration ? `, ${clock(item.duration)}` : ''}${item.issued ? `, ${longDate(item.issued)}` : ''}${atTime(item)}, ${item.url}.`);
  } else {
    const when = item.issued ? longDate(item.issued) : `accessed ${longDate(item.accessed)}`;
    const container = isPeriodical(item) ? it(item.container) : item.container;
    bits.push(`${who ? `${who}, ` : ''}${q(item.title, ',')} ${container}, ${when}, ${item.url}.`);
  }
  return bits.join('') + archivedTail(item);
}

function chicagoBib(item) {
  const names = item.authors.length > 6 ? [...item.authors.slice(0, 3)] : item.authors;
  const listed = names.map((n, i) => (i === 0 ? inverted(n) : full(n)));
  // The first name is inverted, so even two names take the serial comma.
  let who = listed.length === 2 ? `${listed[0]}, and ${listed[1]}` : joinList(listed);
  if (item.authors.length > 6) who += ', et al';
  const head = who ? `${dot(who)} ` : '';
  if (item.type === 'article-journal') {
    const vol = [item.volume, item.issue && `no. ${item.issue}`].filter(Boolean).join(', ');
    const year = dateParts(item.issued).y;
    return `${head}${q(item.title, '.')} ${it(item.container)}${vol ? ` ${vol}` : ''}${year ? ` (${year})` : ''}${item.pages ? `: ${item.pages}` : ''}. ${link(item)}.${archivedTail(item)}`;
  }
  if (item.type === 'video') {
    return `${head}${q(item.title, '.')} ${item.platform ?? item.container} video${item.duration ? `, ${clock(item.duration)}` : ''}${item.issued ? `. ${longDate(item.issued)}` : ''}. ${item.url}.${archivedTail(item)}`;
  }
  const when = item.issued ? longDate(item.issued) : `Accessed ${longDate(item.accessed)}`;
  const container = isPeriodical(item) ? it(item.container) : item.container;
  return `${head}${q(item.title, '.')} ${container}, ${when}. ${item.url}.${archivedTail(item)}`;
}

function apa(item) {
  const names = item.authors.map(apaName);
  const who = names.length === 0 ? '' : names.length === 1 ? names[0] : names.length <= 20 ? `${names.slice(0, -1).join(', ')}, & ${names.at(-1)}` : `${names.slice(0, 19).join(', ')}, . . . ${names.at(-1)}`;
  const date = `(${apaDate(item.issued)})`;
  const titleItalic = !isPeriodical(item);
  const title = titleItalic ? it(item.title) : item.title;
  let out;
  if (item.type === 'article-journal') {
    const volume = item.volume ? `, ${it(item.volume)}${item.issue ? `(${item.issue})` : ''}` : '';
    out = `${who ? `${dot(who)} ` : ''}${who ? `${date}. ${dot(item.title)}` : `${dot(item.title)} ${date}.`} ${it(item.container)}${volume}${item.pages ? `, ${item.pages}` : ''}. ${link(item)}`;
  } else if (item.type === 'video') {
    out = `${who ? `${dot(who)} ` : ''}${date}. ${it(item.title)} [Video]. ${item.platform ?? item.container}. ${item.url}`;
  } else {
    const site = isPeriodical(item) ? it(item.container) : item.container;
    const sitePart = site && !(item.authors.length === 1 && item.authors[0].literal === item.container) ? ` ${dot(site)}` : '';
    const retrieved = item.issued ? '' : `Retrieved ${longDate(item.accessed)}, from `;
    out = who ? `${dot(who)} ${date}. ${dot(title)}${sitePart} ${retrieved}${item.url}` : `${dot(title)} ${date}.${sitePart} ${retrieved}${item.url}`;
  }
  return out + (item.archived ? ` (archived at ${item.archived})` : '');
}

function mla(item) {
  const a = item.authors;
  const who = a.length === 0 ? '' : a.length === 1 ? inverted(a[0]) : a.length === 2 ? `${inverted(a[0])}, and ${full(a[1])}` : `${inverted(a[0])}, et al`;
  const bareUrl = (item.doi ? doiUrl(item.doi) : item.url).replace(/^https?:\/\//, '');
  const accessed = item.issued ? '' : ` Accessed ${mlaDate(item.accessed)}.`;
  if (item.type === 'video') {
    return `${q(item.title, '.')} ${it(item.platform ?? item.container)}, uploaded by ${full(a[0] ?? { literal: item.container })}${item.issued ? `, ${mlaDate(item.issued)}` : ''}, ${bareUrl}.${accessed}`;
  }
  if (item.type === 'article-journal') {
    const vol = [item.volume && `vol. ${item.volume}`, item.issue && `no. ${item.issue}`, dateParts(item.issued).y, item.pages && `pp. ${item.pages}`].filter(Boolean).join(', ');
    return `${who ? `${dot(who)} ` : ''}${q(item.title, '.')} ${it(item.container)}${vol ? `, ${vol}` : ''}, ${bareUrl}.${accessed}`;
  }
  const container = isPeriodical(item) || item.container ? it(item.container) : '';
  return `${who ? `${dot(who)} ` : ''}${q(item.title, '.')} ${container}${item.issued ? `, ${mlaDate(item.issued)}` : ''}, ${bareUrl}.${accessed}`;
}

// AP has no citation format; reporters attribute in the sentence. This is
// that clause, ready to paste: no italics, AP's month abbreviations.
function ap(item) {
  const names = item.authors.filter((n) => !n.literal).map(full);
  const by = names.length ? ` by ${joinList(names, ', ', ' and ')}` : '';
  const what = item.type === 'video' ? 'video' : item.type === 'article-journal' ? 'study' : item.type === 'post-weblog' ? 'post' : isPeriodical(item) ? 'story' : 'page';
  const outlet = item.type === 'article-journal' ? `the journal ${item.container}` : item.container;
  const when = item.issued ? `${apDate(item.issued)}, ` : '';
  return `according to a ${when}${outlet} ${what}${by} headlined “${item.title}” (${item.url})`.replace(/^according to a ([AEIOU])/, 'according to an $1');
}

const bibEscape = (s) => String(s ?? '').replace(/([&%$#_{}])/g, '\\$1');
export function citeKey(item) {
  const who = (item.authors[0]?.family ?? item.authors[0]?.literal ?? item.container ?? 'anon').normalize('NFKD').replace(/[^\w]/g, '').toLowerCase();
  const year = dateParts(item.issued).y ?? 'nd';
  const word = (item.title ?? '').normalize('NFKD').toLowerCase().split(/\W+/).find((w) => w.length > 3 && !['this', 'that', 'with', 'from', 'what', 'when', 'have'].includes(w)) ?? '';
  return `${who}${year}${word}`.slice(0, 40) || 'cite';
}

function bibtex(item) {
  const kind = item.type === 'article-journal' ? 'article' : item.type === 'book' ? 'book' : item.type === 'report' ? 'report' : item.type === 'video' ? 'video' : 'online';
  const fields = [
    ['author', item.authors.map((n) => (n.literal ? `{${bibEscape(n.literal)}}` : bibEscape(inverted(n)))).join(' and ')],
    ['title', `{${bibEscape(item.title)}}`],
    [kind === 'article' ? 'journaltitle' : 'organization', bibEscape(item.container)],
    ['publisher', bibEscape(item.publisher)],
    ['date', item.issued],
    ['volume', item.volume],
    ['number', item.issue],
    ['pages', item.pages?.replace('–', '--')],
    ['doi', item.doi],
    ['url', item.url],
    ['urldate', item.accessed],
    ['note', item.archived ? `Archived at \\url{${item.archived}}` : ''],
  ].filter(([, v]) => v);
  return `@${kind}{${citeKey(item)},\n${fields.map(([k, v]) => `  ${k} = {${v}}`).join(',\n')}\n}`;
}

function ris(item) {
  const ty = { 'article-journal': 'JOUR', 'article-newspaper': 'NEWS', 'article-magazine': 'MGZN', 'post-weblog': 'BLOG', video: 'VIDEO', book: 'BOOK', report: 'RPRT' }[item.type] ?? 'ELEC';
  const lines = [['TY', ty], ...item.authors.map((n) => ['AU', inverted(n)]), ['TI', item.title], ['T2', item.container], ['PB', item.publisher], ['DA', item.issued.replace(/-/g, '/')], ['PY', String(dateParts(item.issued).y ?? '')], ['VL', item.volume], ['IS', item.issue], ['SP', item.pages], ['DO', item.doi], ['UR', item.url], ['Y2', item.accessed.replace(/-/g, '/')], ['N1', item.archived ? `Archived at ${item.archived}` : ''], ['ER', '']];
  return lines
    .filter(([k, v]) => v || k === 'ER')
    .map(([k, v]) => `${k}  - ${v}`)
    .join('\n');
}

function markdown(item) {
  const who = item.authors.length ? `${joinList(item.authors.map(full), ', ', ' and ')}, ` : '';
  const when = item.issued ? `, ${longDate(item.issued)}` : '';
  return `[${item.title.replace(/[[\]]/g, '')}](${item.url}) — ${who}${it(item.container)}${when}${atTime(item)}${item.archived ? ` ([archived](${item.archived}))` : ''}`;
}

const FORMATTERS = { 'chicago-note': chicagoNote, 'chicago-bib': chicagoBib, apa, mla, ap, bibtex, ris, markdown };

const escapeHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// Returns { text, html } for one item in one style. Styles with italics
// give HTML that keeps them when pasted into a document.
export function format(item, style = 'chicago-note') {
  let raw = (FORMATTERS[style] ?? chicagoNote)(normalizeItem(item));
  if (style !== 'bibtex' && style !== 'ris') raw = raw.replace(/\s+([,.])/g, '$1').replace(/ {2,}/g, ' ');
  const text = raw.replace(new RegExp(`[${I0}${I1}]`, 'g'), '');
  const html = escapeHtml(raw).replace(new RegExp(I0, 'g'), '<i>').replace(new RegExp(I1, 'g'), '</i>');
  const md = raw.replace(new RegExp(`[${I0}${I1}]`, 'g'), '*');
  return { text, html, markdown: style === 'markdown' ? md : text };
}

export function normalizeItem(item) {
  return {
    type: item?.type || 'webpage',
    title: clean(item?.title, 300) || clean(item?.url, 300),
    container: clean(item?.container, 200),
    publisher: clean(item?.publisher, 120),
    authors: Array.isArray(item?.authors) ? item.authors.filter((a) => a && (a.literal || a.family)) : [],
    issued: normalizeDate(item?.issued),
    url: String(item?.url ?? ''),
    accessed: normalizeDate(item?.accessed) || normalizeDate(new Date().toISOString()),
    ...(item?.archived ? { archived: String(item.archived) } : {}),
    ...(item?.doi ? { doi: String(item.doi) } : {}),
    ...(item?.volume ? { volume: String(item.volume) } : {}),
    ...(item?.issue ? { issue: String(item.issue) } : {}),
    ...(item?.pages ? { pages: String(item.pages) } : {}),
    ...(item?.duration ? { duration: Number(item.duration) } : {}),
    ...(item?.at ? { at: Number(item.at) } : {}),
    ...(item?.platform ? { platform: String(item.platform) } : {}),
  };
}

// A list, sorted the way the style sorts a bibliography.
export function formatList(items, style) {
  const sorted = ['chicago-bib', 'apa', 'mla'].includes(style)
    ? [...items].sort((a, b) => sortKey(a).localeCompare(sortKey(b)))
    : items;
  const parts = sorted.map((i) => format(i, style));
  const sep = style === 'bibtex' || style === 'ris' ? '\n\n' : '\n';
  return {
    text: parts.map((p, i) => (style === 'chicago-note' ? `${i + 1}. ${p.text}` : p.text)).join(sep),
    html: parts.map((p) => `<p>${p.html}</p>`).join(''),
  };
}
const sortKey = (i) => `${i.authors?.[0]?.family ?? i.authors?.[0]?.literal ?? i.title ?? ''}`.toLowerCase();

// CSL-JSON for Zotero, Mendeley, Pandoc.
export function toCsl(item, i = 0) {
  const n = normalizeItem(item);
  const date = (iso) => (iso ? { 'date-parts': [iso.split('-').map(Number)] } : undefined);
  return {
    id: `${citeKey(n)}${i ? `-${i}` : ''}`,
    type: n.type === 'video' ? 'motion_picture' : n.type,
    title: n.title,
    'container-title': n.container || undefined,
    publisher: n.publisher || undefined,
    author: n.authors.map((a) => (a.literal ? { literal: a.literal } : { family: a.family, given: a.given })),
    issued: date(n.issued),
    accessed: date(n.accessed),
    URL: n.url,
    DOI: n.doi,
    volume: n.volume,
    issue: n.issue,
    page: n.pages,
    note: n.archived ? `Archived at ${n.archived}` : undefined,
  };
}
