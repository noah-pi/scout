// What a site is built with. Reads the fingerprints of enthec/webappanalyzer
// (GPL-3.0, the open continuation of Wappalyzer's), kept in data/tech.json,
// against facts gathered from one page: script addresses, JavaScript globals,
// meta tags, elements, cookie names and response headers. Pure.
//
// Also the "same build" test for sibling shops: a copied storefront keeps its
// theme, apps and plugins when it changes its name.

// "jquery-([0-9.]+)\\.js\\;version:\\1\\;confidence:50" -> { re, version, confidence }
export function parsePattern(pattern) {
  const [source, ...tags] = String(pattern ?? '').split('\\;');
  const out = { re: null, version: '', confidence: 100 };
  if (source) {
    try {
      out.re = new RegExp(source.replace(/^\(\?i\)/, ''), 'i');
    } catch {
      out.bad = true; // a pattern this engine can't read never matches
    }
  }
  for (const tag of tags) {
    const at = tag.indexOf(':');
    const key = tag.slice(0, at);
    if (key === 'version') out.version = tag.slice(at + 1);
    if (key === 'confidence') out.confidence = Number(tag.slice(at + 1)) || 0;
  }
  return out;
}

// Fills in "\1" and "\1?a:b" from a match.
export function resolveVersion(template, match) {
  if (!template || !match) return '';
  let v = template;
  for (let i = 1; i < 10; i++) {
    const got = match[i] ?? '';
    v = v.replace(new RegExp(`\\\\${i}\\?([^:]*):(.*)$`), (_, yes, no) => (got ? yes : no));
    v = v.replaceAll(`\\${i}`, got);
  }
  v = v.trim();
  return v.length <= 20 && /\d/.test(v) ? v : '';
}

const lower = (map) => Object.fromEntries(Object.entries(map ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
const isRegexName = (name) => /[*\\^$()+]/.test(name);
const nameTest = (name) => {
  const { re } = parsePattern(name.replace(/^([^\\(^]*)\*$/, '^$1.*'));
  return re ? (s) => re.test(s) : () => false;
};

// Compiled once per database; compiling eight thousand patterns takes a moment.
export function compile(db) {
  const each = (map, fold) => Object.entries(map ?? {}).map(([k, v]) => [fold ? k.toLowerCase() : k, [v].flat().map(parsePattern)]);
  const list = (v) => [v ?? []].flat().map(parsePattern);
  return db.tech.map(([name, t]) => ({
    name,
    cats: t.c ?? [],
    js: each(t.j),
    src: list(t.s),
    cookies: each(t.k).map(([k, p]) => [isRegexName(k) ? nameTest(k) : (s) => s === k, p]),
    headers: each(t.h, true),
    metas: each(t.m, true),
    url: list(t.u),
    xhr: list(t.x),
    dom: Object.entries(t.d ?? {}).map(([sel, w]) => ({ sel, exists: w.e === undefined ? null : parsePattern(w.e), text: w.t === undefined ? null : parsePattern(w.t), attrs: each(w.a) })),
    implies: t.i ?? [],
    requires: t.r ?? [],
    requiresCategory: t.q ?? [],
    excludes: t.x_ ?? [],
  }));
}

// What the page script has to look for.
export function probesFor(db) {
  const js = new Set();
  const dom = {};
  for (const [, t] of db.tech) {
    for (const chain of Object.keys(t.j ?? {})) js.add(chain);
    for (const [sel, w] of Object.entries(t.d ?? {})) {
      const p = (dom[sel] ??= { a: [], t: false });
      for (const a of Object.keys(w.a ?? {})) if (!p.a.includes(a)) p.a.push(a);
      if (w.t !== undefined) p.t = true;
    }
  }
  return { js: [...js], dom: Object.entries(dom).map(([sel, p]) => [sel, p.a, p.t]) };
}

const VIA = { src: 'a script it loads', js: 'its JavaScript', meta: 'a meta tag', dom: 'the page’s markup', cookie: 'a cookie name', header: 'a server header', url: 'its address', xhr: 'a server it calls' };
const ENOUGH = 50; // of 100; one weak hint isn't a finding

// facts: { url, scripts: [src], js: { chain: value }, metas: { name: [content] },
//   dom: { selector: { a: { attr: [value] }, t: text } }, cookies: { name: value },
//   headers: { name: [value] }, hosts: [hostname] }
export function detect(compiled, facts, cats = {}) {
  const metas = lower(facts.metas);
  const headers = lower(facts.headers);
  const cookies = Object.entries(facts.cookies ?? {});
  const scripts = (facts.scripts ?? []).filter((s) => !/^(data|blob):/.test(s)).map((s) => s.slice(0, 1000));

  const test = (t) => {
    let confidence = 0;
    let version = '';
    const via = new Set();
    const hit = (patterns, values, how) => {
      for (const p of patterns) {
        if (p.bad) continue;
        for (const value of values) {
          const m = p.re ? p.re.exec(value) : [''];
          if (!m) continue;
          confidence += p.confidence;
          via.add(how);
          const v = resolveVersion(p.version, m);
          if (v.length > version.length) version = v;
          break;
        }
      }
    };
    if (t.src.length) hit(t.src, scripts, 'src');
    if (t.url.length) hit(t.url, [facts.url ?? ''], 'url');
    if (t.xhr.length) hit(t.xhr, facts.hosts ?? [], 'xhr');
    for (const [chain, p] of t.js) if (Object.hasOwn(facts.js ?? {}, chain)) hit(p, [facts.js[chain]], 'js');
    for (const [name, p] of t.metas) if (Object.hasOwn(metas, name)) hit(p, metas[name], 'meta');
    for (const [name, p] of t.headers) if (Object.hasOwn(headers, name)) hit(p, headers[name], 'header');
    for (const [is, p] of t.cookies) {
      const found = cookies.filter(([name]) => is(name)).map(([, v]) => v);
      if (found.length) hit(p, found, 'cookie');
    }
    for (const { sel, exists, text, attrs } of t.dom) {
      const got = facts.dom?.[sel];
      if (!got) continue;
      if (exists) hit([exists], [''], 'dom');
      if (text) hit([text], [got.t ?? ''], 'dom');
      for (const [a, p] of attrs) if (got.a?.[a]?.length) hit(p, got.a[a], 'dom');
    }
    return confidence ? { confidence: Math.min(100, confidence), version, via: [...via] } : null;
  };

  const found = new Map();
  const byName = new Map(compiled.map((t) => [t.name, t]));
  const settle = (t) => {
    const r = test(t);
    if (r && r.confidence >= ENOUGH) found.set(t.name, { name: t.name, cats: t.cats, ...r });
  };
  const waiting = [];
  for (const t of compiled) (t.requires.length || t.requiresCategory.length ? waiting.push(t) : settle(t));

  // What one thing implies (WooCommerce means WordPress means PHP), and the
  // plugins that count only once their platform is there. Two rounds reach
  // everything in practice; five is a stop.
  for (let round = 0; round < 5; round++) {
    const before = found.size;
    for (const f of [...found.values()]) {
      for (const raw of byName.get(f.name)?.implies ?? []) {
        const [name] = raw.split('\\;');
        const { confidence, version } = parsePattern(`x${raw.slice(name.length)}`);
        const t = byName.get(name);
        if (!t || found.has(name) || Math.min(confidence, f.confidence) < ENOUGH) continue;
        found.set(name, { name, cats: t.cats, confidence: Math.min(confidence, f.confidence), version: /^[\d.]+$/.test(version) ? version : '', via: [], impliedBy: f.name });
      }
    }
    for (const t of waiting) {
      if (found.has(t.name)) continue;
      const cat = t.requiresCategory.some((c) => [...found.values()].some((f) => f.cats.includes(c)));
      if (t.requires.some((n) => found.has(n)) || cat) settle(t);
    }
    if (found.size === before) break;
  }
  for (const f of [...found.values()]) if (found.has(f.name)) for (const x of byName.get(f.name)?.excludes ?? []) found.delete(x);

  const rank = (f) => Math.min(...f.cats.map((c) => cats[c]?.[1] ?? 99));
  return [...found.values()]
    .map((f) => ({ ...f, via: f.via.map((v) => VIA[v]) }))
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

// The order a person asks in: what is it, what sells, what watches, what serves.
const GROUPS = [
  ['Built on', [1, 6, 11, 51, 57, 108, 21, 2, 8, 80, 81, 82]],
  ['Add-ons', [87, 100, 5, 59, 90, 84, 52, 110, 98, 102, 107]],
  ['Payments', [41, 91]],
  ['Tracking and ads', [10, 42, 36, 77, 32, 97, 78, 74, 76, 86, 83, 71, 94, 73, 53, 54]],
  ['Code', [12, 18, 66, 25, 26, 27, 17, 14, 35, 4, 47]],
  ['Runs on', [22, 23, 31, 62, 63, 64, 65, 88, 28, 34, 33, 60, 92, 16, 70]],
];
export function groupStack(found) {
  const left = new Set(found);
  const out = [];
  for (const [label, ids] of GROUPS) {
    const items = [...left].filter((f) => ids.includes(f.cats[0]));
    items.forEach((f) => left.delete(f));
    if (items.length) out.push({ label, items });
  }
  if (left.size) out.push({ label: 'Also', items: [...left] });
  return out;
}

// Two sites made of the same parts. Small stacks prove nothing (every plain
// Shopify store has the same five), so it takes six in common and four
// fifths of everything either one has. Returns how many they share, or 0.
export function sameBuild(a = [], b = []) {
  const x = new Set(a);
  const y = new Set(b);
  const common = [...x].filter((n) => y.has(n)).length;
  const all = new Set([...x, ...y]).size;
  return common >= 6 && common / all >= 0.8 ? common : 0;
}

// webappanalyzer's files -> the compact form Scout ships. Drops descriptions,
// icons and prices, and the kinds of evidence Scout doesn't gather (page
// source, script bodies, CSS, DNS, certificates, extra requests to the site).
export function compactTech(technologies, categories) {
  const strings = (v) => [v ?? []].flat().map(String);
  const tech = [];
  for (const [name, t] of Object.entries(technologies).sort(([a], [b]) => (a < b ? -1 : 1))) {
    const o = { c: t.cats };
    const map = (v) => (v && Object.keys(v).length ? v : undefined);
    o.j = map(t.js);
    o.s = t.scriptSrc ? strings(t.scriptSrc) : undefined;
    o.k = map(t.cookies);
    o.h = map(t.headers);
    o.m = map(t.meta);
    o.u = t.url ? strings(t.url) : undefined;
    o.x = t.xhr ? strings(t.xhr) : undefined;
    if (t.dom) {
      o.d = {};
      if (Array.isArray(t.dom) || typeof t.dom === 'string') for (const sel of strings(t.dom)) o.d[sel] = { e: '' };
      else {
        for (const [sel, w] of Object.entries(t.dom)) {
          const d = {};
          if (w.exists !== undefined) d.e = w.exists;
          if (w.text !== undefined) d.t = w.text;
          if (w.attributes) d.a = w.attributes;
          if (Object.keys(d).length) o.d[sel] = d;
        }
      }
      o.d = map(o.d);
    }
    if (t.implies) o.i = strings(t.implies);
    if (t.requires) o.r = strings(t.requires);
    if (t.requiresCategory) o.q = [t.requiresCategory].flat().map(Number);
    if (t.excludes) o.x_ = strings(t.excludes);
    tech.push([name, JSON.parse(JSON.stringify(o))]);
  }
  // Things nothing can detect, and nothing else implies, are dead weight.
  const implied = new Set(tech.flatMap(([, o]) => (o.i ?? []).map((s) => s.split('\\;')[0])));
  const useful = tech.filter(([name, o]) => implied.has(name) || ['j', 's', 'k', 'h', 'm', 'u', 'x', 'd'].some((k) => o[k]));
  return { cats: Object.fromEntries(Object.entries(categories).map(([id, c]) => [id, [c.name, c.priority]])), tech: useful };
}
