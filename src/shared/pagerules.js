// Page rules: what the calm layer hides and how AI-labeled posts are found.
// The bundled copy (data/page-rules.json) is refreshed daily from the repo;
// anything fetched passes through validateRules first. Rules can only hide:
// CSS selectors and short text patterns, never code. Pure.

const MAX = { selectors: 60, selector: 300, texts: 40, text: 80, sites: 40, listings: 12 };

const strings = (list, maxItems, maxLen) =>
  (Array.isArray(list) ? list : []).filter((s) => typeof s === 'string' && s.length > 0 && s.length <= maxLen).slice(0, maxItems);

// A selector is accepted only if the browser (or a test stand-in) can parse
// it; isValidSelector is injected so this stays pure.
export function validateRules(raw, isValidSelector = () => true) {
  if (!raw || typeof raw !== 'object' || !Number.isInteger(raw.version) || raw.version < 1) throw new Error('page rules: bad version');
  const sel = (list) => strings(list, MAX.selectors, MAX.selector).filter((s) => isValidSelector(s));
  const calm = {};
  for (const [key, rule] of Object.entries(raw.calm ?? {}).slice(0, 30)) {
    if (!/^[a-zA-Z][\w-]{0,30}$/.test(key) || typeof rule !== 'object') continue;
    calm[key] = {
      label: strings([rule.label], 1, 80)[0] ?? key,
      sites: strings(rule.sites, MAX.sites, 80),
      selectors: sel(rule.selectors),
      exempt: strings(rule.exempt, MAX.sites, 80),
      behavior: rule.behavior === 'pause-autoplay' ? 'pause-autoplay' : undefined,
      textBlocks: rule.textBlocks
        ? {
            texts: strings(rule.textBlocks.texts, MAX.texts, MAX.text),
            container: sel([rule.textBlocks.container])[0] ?? null,
            boundary: sel([rule.textBlocks.boundary])[0] ?? null,
            protect: sel([rule.textBlocks.protect])[0] ?? null,
            note: strings([rule.textBlocks.note], 1, 80)[0] ?? null,
          }
        : undefined,
      // Sponsored listings among a shop's results: which elements are results
      // (item), what marks one as an ad, and what must never be hidden (keep).
      listings: (Array.isArray(rule.listings) ? rule.listings : []).slice(0, MAX.listings).map((l) => ({
        sites: strings(l?.sites, MAX.sites, 80),
        paths: strings(l?.paths, 10, 40),
        item: sel([l?.item])[0] ?? null,
        anchor: sel([l?.anchor])[0] ?? null,
        card: sel([l?.card])[0] ?? null,
        ad: sel(l?.ad),
        labels: strings(l?.labels, MAX.texts, MAX.text),
        scrambled: l?.scrambled === true, // the site hides stray letters in its label
        flat: l?.flat === true, // flatten instead of removing
        note: strings([l?.note], 1, 80)[0] ?? null, // leave a line that brings them back
        blocks: sel(l?.blocks),
        keep: sel(l?.keep),
      })).filter((l) => l.sites.length && (l.item || l.anchor) && (l.ad.length || l.labels.length)),
    };
  }
  const labels = raw.aiLabels ?? {};
  const platforms = {};
  for (const [name, p] of Object.entries(labels.platforms ?? {}).slice(0, 20)) {
    const container = sel([p?.container])[0];
    const sites = strings(p?.sites, MAX.sites, 80);
    if (container && sites.length) platforms[strings([name], 1, 40)[0] ?? 'platform'] = { sites, container };
  }
  return {
    version: raw.version,
    updated: strings([raw.updated], 1, 40)[0] ?? null,
    calm,
    aiLabels: { label: strings([labels.label], 1, 80)[0] ?? 'Hide AI-labeled posts', texts: strings(labels.texts, MAX.texts, MAX.text), platforms },
  };
}

// "youtube.com" matches it and its subdomains; "google.*" any Google
// country domain; "*" everything.
export function siteMatches(pattern, host) {
  host = host.toLowerCase();
  if (pattern === '*') return true;
  if (pattern.endsWith('.*')) {
    const base = pattern.slice(0, -2);
    return new RegExp(`(^|\\.)${base.replace(/\./g, '\\.')}\\.[a-z]{2,3}(\\.[a-z]{2})?$`).test(host);
  }
  return host === pattern || host.endsWith(`.${pattern}`);
}

export const onSite = (sites, host) => (sites ?? []).some((p) => siteMatches(p, host));

// Exact, case-insensitive match on a short label's whole text. A text ending
// in * matches labels that start with the rest of it ("Promoted by *").
export function labelMatcher(texts) {
  const tidy = texts.map((t) => t.toLowerCase().replace(/\s+/g, ' ').trim());
  const set = new Set(tidy);
  const starts = tidy.filter((t) => t.length > 5 && t.endsWith('*')).map((t) => t.slice(0, -1));
  return (text) => {
    const t = String(text).toLowerCase().replace(/\s+/g, ' ').trim();
    return t.length > 0 && t.length <= 60 && (set.has(t) || starts.some((s) => t.length > s.length && t.startsWith(s)));
  };
}
