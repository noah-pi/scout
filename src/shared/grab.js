// Table grabber: finding the table or repeating list you point at, reading it
// into rows, and writing those as CSV. The work of Instant Data Scraper.
//
// The finding and reading work on any document, live or fetched and parsed
// (for the next pages of a long list), so they never ask for layout and
// resolve every address against the page it came from. The CSV half is pure.

const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'svg', 'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'IFRAME', 'OBJECT', 'SCOUT-GRAB']);
const INLINE = new Set(['A', 'ABBR', 'B', 'BDI', 'BDO', 'BR', 'CITE', 'CODE', 'DATA', 'DEL', 'EM', 'FONT', 'I', 'INS', 'KBD', 'MARK', 'Q', 'S', 'SMALL', 'SPAN', 'STRONG', 'SUB', 'SUP', 'TIME', 'U', 'VAR', 'WBR']);
// Names made by build tools and state classes change; they name nothing.
const GENERATED = /[:[\]\/]|-\d+$|\d{4,}|^(css|sc|jsx|emotion|svelte|tw|styled)-|^_[\w-]{4,}$|^[a-z]{1,3}[A-Z0-9][\w-]{4,}$|[a-z][A-Z][a-z]*\d|__[\w]{5,}$|^[a-f0-9]{6,}$/;
const goodClass = (c) => c.length > 1 && c.length < 40 && !GENERATED.test(c);

const hiddenHere = (el) => el.hidden || el.style?.display === 'none' || el.style?.visibility === 'hidden';
export const tidy = (s) => String(s ?? '').replace(/[\s\u00a0\u200b]+/g, ' ').trim();

// The text a reader sees, near enough: no scripts, no elements hidden in
// place, no footnote markers, a space where a block or a line break was.
export function textOf(el) {
  let out = '';
  const walk = (node) => {
    for (const n of node.childNodes) {
      if (n.nodeType === 3) out += n.nodeValue;
      else if (n.nodeType === 1) {
        if (SKIP.has(n.tagName) || hiddenHere(n) || n.matches('sup.reference, .mw-editsection')) continue;
        const block = !INLINE.has(n.tagName) || n.tagName === 'BR';
        if (block) out += ' ';
        walk(n);
        if (block) out += ' ';
      }
    }
  };
  walk(el);
  return tidy(out);
}

const address = (value, base) => {
  if (!value || /^(#|javascript:|data:|blob:)/i.test(value.trim())) return '';
  try {
    return new URL(value, base).href;
  } catch {
    return '';
  }
};
const imageOf = (img, base) => address(img.getAttribute('src'), base) || address(img.getAttribute('data-src') || img.getAttribute('srcset')?.trim().split(/\s/)[0], base);

// ---- Tables -----------------------------------------------------------------
// Each row as a list of cells, with spanning cells repeated where they reach.
function gridOf(table) {
  const aria = table.tagName !== 'TABLE';
  const own = (el) => el.closest(aria ? '[role="table"], [role="grid"], [role="treegrid"]' : 'table') === table;
  const rows = [...table.querySelectorAll(aria ? '[role="row"]' : 'tr')].filter((r) => own(r) && !hiddenHere(r));
  const grid = [];
  const heads = [];
  const carry = []; // column -> { cell, left }
  for (const row of rows) {
    const cells = [...row.children].filter((c) => (aria ? /^(gridcell|cell|columnheader|rowheader)$/.test(c.getAttribute('role') ?? '') : /^T[DH]$/.test(c.tagName)));
    if (!cells.length) continue;
    const line = [];
    let col = 0;
    const fill = () => {
      while (carry[col]?.left > 0) {
        line[col] = carry[col].cell;
        carry[col].left--;
        col++;
      }
    };
    for (const cell of cells) {
      fill();
      const span = Math.min(Number(cell.getAttribute(aria ? 'aria-colspan' : 'colspan')) || 1, 60);
      const down = Math.min(Number(cell.getAttribute(aria ? 'aria-rowspan' : 'rowspan')) || 1, 2000);
      for (let i = 0; i < span; i++, col++) {
        line[col] = cell;
        if (down > 1) carry[col] = { cell, left: down - 1 };
      }
    }
    fill();
    grid.push(line);
    heads.push(row.closest('thead') !== null || cells.every((c) => c.tagName === 'TH' || c.getAttribute('role') === 'columnheader'));
  }
  return { grid, heads };
}

function readTable(table, base) {
  const { grid, heads } = gridOf(table);
  // Header rows are the leading ones; two stacked ("2024" over "Q1") join.
  let top = 0;
  while (top < grid.length - 1 && top < 3 && heads[top]) top++;
  const width = Math.max(0, ...grid.map((r) => r.length));
  const names = Array.from({ length: width }, (_, c) => [...new Set(grid.slice(0, top).map((r) => (r[c] ? textOf(r[c]) : '')).filter(Boolean))].join(' '));
  const body = grid.filter((r, i) => i >= top && !(heads[i] && top > 0)); // a header repeated halfway down is no row
  const columns = [];
  for (let c = 0; c < width; c++) {
    const cells = body.map((r) => r[c]);
    const values = cells.map((cell) => {
      if (!cell) return '';
      const text = textOf(cell);
      return text || tidy(cell.querySelector('img[alt]')?.getAttribute('alt'));
    });
    const links = cells.map((cell) => address(cell?.querySelector('a[href]')?.getAttribute('href'), base));
    const name = names[c] || '';
    if (values.some(Boolean)) columns.push({ name: name || `Column ${c + 1}`, values });
    if (links.some(Boolean)) columns.push({ name: `${name || `Column ${c + 1}`} link`, values: links });
  }
  return finish(columns, body.length);
}

// ---- Lists --------------------------------------------------------------------
const stepOf = (el) => {
  const cls = [...el.classList].find(goodClass);
  return `${el.localName}${cls ? `.${cls}` : ''}`;
};

function readItem(item, base) {
  const cells = new Map(); // path -> { value, el, kind }
  const put = (path, kind, value, el) => {
    if (!value) return;
    let key = `${path}@${kind}`;
    for (let n = 2; cells.has(key); n++) key = `${path}@${kind}#${n}`;
    cells.set(key, { value, el, kind });
  };
  const walk = (el, path) => {
    if (SKIP.has(el.tagName) || hiddenHere(el)) return;
    if (el.tagName === 'IMG') return put(path, 'image', imageOf(el, base), el);
    if (el.tagName === 'A') put(path, 'link', address(el.getAttribute('href'), base), el);
    const kids = [...el.children];
    const speaks = [...el.childNodes].some((n) => n.nodeType === 3 && tidy(n.nodeValue));
    if (speaks || !kids.length) {
      put(path, 'text', textOf(el), el);
      for (const a of el.querySelectorAll('a[href]')) put(`${path}>a`, 'link', address(a.getAttribute('href'), base), a);
      return;
    }
    for (const kid of kids) walk(kid, `${path}>${stepOf(kid)}`);
  };
  walk(item, '');
  return cells;
}

// What to call a column nobody named: what the page's own markup calls it.
function nameFor({ el, kind }) {
  const words = (s) => tidy(s.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_]+/g, ' ')).toLowerCase();
  const own = el.getAttribute('itemprop') || el.getAttribute('data-field') || el.getAttribute('data-column') || '';
  const cls = [...el.classList].filter(goodClass).sort((a, b) => b.length - a.length)[0] ?? '';
  let name = words(own);
  if (!name && /^H[1-6]$/.test(el.tagName)) name = 'title';
  if (!name && el.tagName === 'TIME') name = 'date';
  if (!name) name = words(cls);
  if (!name && kind === 'text' && el.closest('h1,h2,h3,h4,h5,h6')) name = 'title';
  if (kind === 'image') name = 'image';
  if (kind === 'link') name = name && name !== 'link' && !/\b(link|url)\b/.test(name) ? `${name} link` : name || 'link';
  name ||= 'text';
  return name[0].toUpperCase() + name.slice(1);
}

function readList(items, base) {
  const rows = items.map((item) => readItem(item, base));
  const keys = [];
  const first = new Map();
  for (const row of rows) {
    // Keep page order: a column first seen in a later row goes after the
    // column it follows there.
    let after = -1;
    for (const [key, cell] of row) {
      const at = keys.indexOf(key);
      if (at >= 0) after = at;
      else {
        keys.splice(++after, 0, key);
        first.set(key, cell);
      }
    }
  }
  const need = Math.max(items.length > 4 ? 2 : 1, Math.ceil(items.length * 0.12));
  const columns = keys
    .map((key) => ({ name: nameFor(first.get(key)), values: rows.map((r) => r.get(key)?.value ?? '') }))
    .filter((c) => c.values.filter(Boolean).length >= need);
  return finish(columns, items.length);
}

function finish(columns, count) {
  const kept = [];
  for (const c of columns) if (!kept.some((k) => k.values.every((v, i) => v === c.values[i]))) kept.push(c);
  const names = uniqueNames(kept.slice(0, 60).map((c) => c.name));
  const rows = [];
  for (let i = 0; i < Math.min(count, MAX_ROWS); i++) {
    const row = kept.slice(0, 60).map((c) => c.values[i] ?? '');
    if (row.some(Boolean)) rows.push(row);
  }
  return { columns: names, rows };
}

// ---- Finding them ----------------------------------------------------------------
export const isTable = (el) => el?.matches?.('table, [role="table"], [role="grid"], [role="treegrid"]') ?? false;

// An article's paragraphs repeat too, but they aren't a list of anything.
const PROSE = /^(P|H[1-6]|BR|HR|BLOCKQUOTE|PRE)$/;
// The children of `parent` that repeat: the same tag, and the same class
// where they have one ("card" on every card, whatever else some carry).
export function repeatsIn(parent, member = null) {
  const kids = [...parent.children].filter((k) => !SKIP.has(k.tagName) && !PROSE.test(k.tagName) && !hiddenHere(k));
  if (kids.length < 3) return [];
  const byTag = Map.groupBy(kids, (k) => k.tagName);
  const tag = member?.tagName ?? [...byTag].sort((a, b) => b[1].length - a[1].length)[0][0];
  const same = byTag.get(tag) ?? [];
  if (same.length < 3) return [];
  const tally = {};
  for (const k of same) for (const c of k.classList) if (goodClass(c)) tally[c] = (tally[c] ?? 0) + 1;
  const common = Object.entries(tally).filter(([c, n]) => n >= 3 && (!member || member.classList.contains(c))).sort((a, b) => b[1] - a[1])[0]?.[0];
  if (common) return same.filter((k) => k.classList.contains(common));
  return same.filter((k) => ![...k.classList].some(goodClass)).length >= same.length * 0.6 ? same : [];
}

// A layout table (one cell, or a frame around other tables) isn't data.
function dataTable(el) {
  const rows = el.querySelectorAll('tr, [role="row"]');
  if (rows.length < 2) return false;
  if (el.querySelector('table')) return false;
  return [...rows].slice(0, 6).some((r) => r.children.length >= 2);
}

// The fields most of the items share. Real rows are alike; the sections of a
// page only look like a list, and share next to nothing.
function sharedFields(items, base) {
  const step = Math.max(1, Math.floor(items.length / 8));
  const sample = items.filter((_, i) => i % step === 0).slice(0, 8).map((i) => readItem(i, base));
  const seen = new Map(); // field -> { n, text }
  for (const cells of sample) {
    for (const [key, { kind, value }] of cells) {
      const f = seen.get(key) ?? { n: 0, text: 0 };
      f.n++;
      if (kind === 'text') f.text += value.length;
      seen.set(key, f);
    }
  }
  const shared = [...seen.values()].filter((f) => f.n >= sample.length / 2);
  return { fields: shared.length, text: shared.reduce((n, f) => n + f.text, 0) / sample.length };
}

// How much a repeating group looks like data rather than a menu.
function scoreOf(source, base) {
  if (source.kind === 'table') return source.el.querySelectorAll('td, th, [role="gridcell"], [role="cell"]').length * 12;
  const { fields, text } = sharedFields(source.items, base);
  if (text < 3) return 0;
  return Math.min(source.items.length, 200) * Math.min(fields, 12) ** 1.6 * Math.min(Math.sqrt(text), 16);
}

// Everything the pointed-at element could be part of, nearest first:
// { kind: 'table' | 'list', el, items? }.
export function sourcesAt(el, base) {
  const out = [];
  for (let node = el; node && node !== node.ownerDocument.body && out.length < 8; node = node.parentElement) {
    if (isTable(node)) {
      if (dataTable(node)) out.push({ kind: 'table', el: node });
      continue;
    }
    const parent = node.parentElement;
    if (!parent || /^(TR|TBODY|THEAD|TFOOT|TABLE)$/.test(parent.tagName) || parent.closest('[role="row"], [role="rowgroup"]')) continue;
    const items = repeatsIn(parent, node);
    if (items.length >= 3 && items.includes(node)) out.push({ kind: 'list', el: parent, items });
  }
  return out.map((s) => ({ ...s, score: scoreOf(s, base) })).filter((s) => s.score > 0);
}

// The tables and lists of a whole page, best first.
export function sourcesIn(doc, base) {
  const out = [];
  for (const el of doc.querySelectorAll('table, [role="table"], [role="grid"], [role="treegrid"]')) if (dataTable(el)) out.push({ kind: 'table', el });
  let looked = 0;
  for (const el of doc.body?.querySelectorAll('ul, ol, div, section, main, article') ?? []) {
    if (el.childElementCount < 3 || el.closest('nav, header, footer, table, [role="grid"], [role="table"]')) continue;
    if (++looked > 3000) break;
    const items = repeatsIn(el);
    if (items.length >= 3) out.push({ kind: 'list', el, items });
  }
  return out.map((s) => ({ ...s, score: scoreOf(s, base) })).filter((s) => s.score > 40).sort((a, b) => b.score - a.score);
}

// Which of sourcesAt's answers to outline first. A real table says what it is;
// among lists, the richest.
export function likeliest(sources) {
  const table = sources.findIndex((s) => s.kind === 'table');
  return table >= 0 ? table : sources.reduce((best, s, i) => (s.score > sources[best].score ? i : best), 0);
}

export function read(source, base) {
  if (source.kind === 'table') return readTable(source.el, base);
  // Again from the parent, so rows added since the pick are in it.
  const items = repeatsIn(source.el, source.items.find((i) => i.isConnected) ?? null);
  return readList(items.length >= source.items.length ? items : source.items, base);
}

// The same table or list on another page: the one whose columns match.
export function readLike(doc, base, columns) {
  let best = null;
  let most = 0.5;
  for (const s of sourcesIn(doc, base).slice(0, 25)) {
    const got = read(s, base);
    const share = got.columns.filter((c) => columns.includes(c)).length / Math.max(columns.length, got.columns.length, 1);
    if (share > most) (most = share), (best = got);
  }
  return best;
}

const NEXT = /^(next|next page|older|older posts|more results|weiter|nächste( seite)?|suivante?|page suivante|siguiente|próxima|próximo|successiva|avanti|volgende|nästa|次へ|次のページ|下一页|下一頁|다음)?\s*[›»→>]*$/i;
// The next page's address, same site only.
export function nextPage(doc, base) {
  const here = new URL(base);
  const tidyHref = (el) => {
    const href = address(el?.getAttribute('href'), base);
    if (!href) return null;
    const u = new URL(href);
    u.hash = '';
    return u.origin === here.origin && u.href !== here.href.split('#')[0] ? u.href : null;
  };
  for (const el of doc.querySelectorAll('link[rel~="next"], a[rel~="next"]')) {
    const href = tidyHref(el);
    if (href) return href;
  }
  for (const a of doc.querySelectorAll('a[href]')) {
    const label = tidy(a.getAttribute('aria-label') || a.textContent);
    if (label && label.length < 30 && NEXT.test(label) && a.getAttribute('aria-disabled') !== 'true') {
      const href = tidyHref(a);
      if (href) return href;
    }
  }
  return null;
}

// ---- Rows and files. Pure from here on. ---------------------------------------------
export const MAX_ROWS = 20_000;

export function uniqueNames(names) {
  const seen = new Map();
  return names.map((raw) => {
    const name = tidy(raw).slice(0, 80) || 'Column';
    const n = (seen.get(name.toLowerCase()) ?? 0) + 1;
    seen.set(name.toLowerCase(), n);
    return n === 1 ? name : `${name} ${n}`;
  });
}

// Another page's rows, put under this page's columns by name.
export function alignRows(columns, more) {
  const at = columns.map((c) => more.columns.indexOf(c));
  return more.rows.map((r) => at.map((i) => (i < 0 ? '' : r[i] ?? '')));
}

// After a scroll. A page that only grows gives back everything it had, so
// the new reading wins; one that recycles its rows (a virtual list) gives a
// window, whose new rows are added.
export function mergeScroll(before, after) {
  const key = (r) => JSON.stringify(r);
  if (after.length >= before.length && before.slice(0, 3).every((r, i) => key(r) === key(after[i]))) return after;
  const seen = new Set(before.map(key));
  return [...before, ...after.filter((r) => !seen.has(key(r)))].slice(0, MAX_ROWS);
}

// A cell a page wrote as "=HYPERLINK(…)" would run as a formula when the file
// opens in Excel or Sheets. An apostrophe makes it text; plain negative
// numbers ("-4.5%", "-2 m") and phone numbers stay as they are.
const PLAIN = /^[+-][\d\s.,()%$€£¥-]*$|^[+-]\s?[\d.,]+\s?[\p{L}°%/²³ ]*$/u;
export const safeCell = (v) => (/^[=@\t\r]/.test(v) || (/^[+-]/.test(v) && !PLAIN.test(v)) ? `'${v}` : v);

const quote = (v) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
// UTF-8 with a byte-order mark, which Excel needs to read accents.
export const toCsv = (columns, rows) => `\ufeff${[columns, ...rows].map((r) => r.map((v) => quote(safeCell(String(v ?? '')))).join(',')).join('\r\n')}\r\n`;
export const toTsv = (columns, rows) => [columns, ...rows].map((r) => r.map((v) => safeCell(String(v ?? '').replace(/[\t\r\n]+/g, ' '))).join('\t')).join('\n');

// Where each row came from, as columns, so it survives sorting and merging.
// sources: one { url, at, archived } per row index range: rowSource[i].
export function withSource(columns, rows, rowSource) {
  const archived = rowSource.some((s) => s.archived);
  return {
    columns: uniqueNames([...columns, 'Source', 'Captured', ...(archived ? ['Archived copy'] : [])]),
    rows: rows.map((r, i) => [...r, rowSource[i].url, rowSource[i].at, ...(archived ? [rowSource[i].archived ?? ''] : [])]),
  };
}

// "Scout tables/en.wikipedia.org List of lighthouses 2026-12-23.csv"
export function fileName(host, title, at = new Date()) {
  const clean = (s) => tidy(String(s).replace(/[\\/:*?"<>|\u0000-\u001f\u202a-\u202e\u2066-\u2069]+/g, ' ')).replace(/\.\.+/g, '.');
  const day = `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;
  return `Scout tables/${clean(`${host.replace(/^www\./, '')} ${title}`).slice(0, 90).trim()} ${day}.csv`;
}
