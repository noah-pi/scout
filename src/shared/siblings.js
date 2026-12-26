// Sibling shops. Every large fake-shop network found in 2026 was traced
// through one detail its sites share: a tab title (Malwarebytes, 20,000
// Sellvia shops), a typo in the support address and a Search Console token
// (NordVPN, 10,000 fashion clones), identical build files (Nebty's
// DoppelCart, 119,000 .shop domains). Scout collects the same details from
// the shops you visit, keeps a local index, and notices when two storefronts
// with different names share an operator, or when one shares an operator
// with a shop Scout already caught. Nothing here leaves the browser. Pure.
import { registrableDomain as rd } from './tripwire.js';
import { sameBuild } from './techstack.js';

const registrableDomain = (host) => (host ? rd(String(host)) : '');

export const PRINT_NAMES = {
  ga: 'Google Analytics ID',
  ua: 'Universal Analytics ID',
  gtm: 'Google Tag Manager container',
  aw: 'Google Ads account',
  fb: 'Meta pixel',
  tt: 'TikTok pixel',
  shopify: 'Shopify store',
  gsv: 'Google Search Console token',
  fbdv: 'Meta domain-verification token',
  img: 'image server',
};

const ID_PATTERNS = [
  ['ga', /\bG-[A-Z0-9]{8,12}\b/g, (m) => m[0]],
  ['ua', /\bUA-\d{4,10}-\d{1,4}\b/g, (m) => m[0]],
  ['gtm', /\bGTM-[A-Z0-9]{5,9}\b/g, (m) => m[0]],
  ['aw', /\bAW-\d{9,11}\b/g, (m) => m[0]],
  ['fb', /fbq\(\s*['"]init['"]\s*,\s*['"](\d{12,20})['"]/g, (m) => m[1]],
  ['tt', /ttq\.load\(\s*['"]([A-Z0-9]{16,24})['"]/g, (m) => m[1]],
  ['shopify', /Shopify\.shop\s*=\s*["']([\w-]+\.myshopify\.com)["']/g, (m) => m[1].toLowerCase()],
];

// Image hosts that serve many unrelated sites, so sharing one says nothing.
const SHARED_HOSTS = /(^|\.)(shopify\.com|shopifycdn\.(com|net)|cloudfront\.net|akamaihd\.net|akamaized\.net|imgix\.net|cloudinary\.com|fastly\.net|wp\.com|wordpress\.com|wixstatic\.com|squarespace(-cdn)?\.com|bigcommerce\.com|googleusercontent\.com|gstatic\.com|amazonaws\.com|jsdelivr\.net|unpkg\.com|imagekit\.io|b-cdn\.net|bunnycdn\.com|cdninstagram\.com|fbcdn\.net|ytimg\.com|alicdn\.com|aliexpress-media\.com|ebayimg\.com|media-amazon\.com|ssl-images-amazon\.com|cloudflare\.com|cloudflareimages\.com|imagedelivery\.net|gravatar\.com|githubusercontent\.com|twimg\.com|pinimg\.com|klaviyo\.com|sanity\.io|ctfassets\.net|storyblok\.com|prismic\.io|webflow\.com|website-files\.com|framerusercontent\.com|ucarecdn\.com|weebly\.com|godaddysites\.com|img1\.wsimg\.com|wsimg\.com|zyrosite\.com|hostinger\.com|unsplash\.com|pexels\.com|googleapis\.com|doubleclick\.net|facebook\.com|google\.com|trustpilot\.com|paypalobjects\.com|stripe\.com)$/i;

// facts: { host, scripts, metas: { gsv, fbdv }, imageHosts: { host: count }, txt: [records] }
export function printsFrom(facts = {}) {
  const prints = new Map();
  const add = (type, id) => {
    const value = String(id).slice(0, 120);
    if (value) prints.set(`${type}:${value}`, { type, id: value });
  };
  const code = String(facts.scripts ?? '').slice(0, 400_000);
  for (const [type, re, pick] of ID_PATTERNS) for (const m of code.matchAll(re)) add(type, pick(m));
  for (const v of [facts.metas?.gsv ?? []].flat()) if (/^[\w-]{20,80}$/.test(v)) add('gsv', v);
  for (const v of [facts.metas?.fbdv ?? []].flat()) if (/^[a-z0-9]{20,40}$/i.test(v)) add('fbdv', v);
  for (const txt of facts.txt ?? []) {
    const m = String(txt).match(/google-site-verification=([\w-]{20,80})/);
    if (m) add('gsv', m[1]);
    const f = String(txt).match(/facebook-domain-verification=([a-z0-9]{20,40})/i);
    if (f) add('fbdv', f[1]);
  }
  const own = registrableDomain(facts.host);
  for (const [host] of Object.entries(facts.imageHosts ?? {})) {
    const domain = registrableDomain(host);
    if (domain && domain !== own && !SHARED_HOSTS.test(host)) add('img', domain);
  }
  return [...prints.values()].slice(0, 40);
}

// Most product photos loading from one other site's own servers: a copied
// catalog, hotlinked from the real retailer (DoppelCart did this).
export function borrowedImages(host, imageHosts = {}) {
  const own = registrableDomain(host);
  const byDomain = {};
  let total = 0;
  for (const [h, n] of Object.entries(imageHosts)) {
    total += n;
    if (SHARED_HOSTS.test(h)) continue;
    const d = registrableDomain(h);
    if (d && d !== own) byDomain[d] = (byDomain[d] ?? 0) + n;
  }
  const [top, n] = Object.entries(byDomain).sort((a, b) => b[1] - a[1])[0] ?? [];
  return top && total >= 4 && n / total >= 0.5 ? top : null;
}

// Markers of documented fake-shop kits, from data/shop-kits.json. Plain
// lowercase substrings, never regexes, so a bad list entry can't hang a page.
export function kitMatch(kits = [], { title = '', text = '' } = {}) {
  const t = String(title).toLowerCase();
  const x = String(text).toLowerCase();
  return kits.find((k) => k?.pattern && String(k.pattern).length >= 5 && (k.where === 'title' ? t : x).includes(String(k.pattern).toLowerCase())) ?? null;
}

export const MAX_PRINTS = 6000;
export const MAX_DOMAINS_PER_PRINT = 30;
// A print on more sites than this is probably a platform's own (a theme
// vendor's analytics ID), not an operator's.
export const PLATFORM_WIDE = 25;

// index: { prints: { key: { [domain]: lastSeen } }, flagged: { [domain]: { at, why } } }
// Records this shop's prints and returns its siblings: domain -> [print keys].
export function recordPrints(index, domain, prints, now = Date.now()) {
  index.prints ??= {};
  const siblings = new Map();
  for (const { type, id } of prints) {
    const key = `${type}:${id}`;
    const seen = (index.prints[key] ??= {});
    seen[domain] = now;
    const others = Object.keys(seen).filter((d) => d !== domain);
    if (others.length + 1 > PLATFORM_WIDE) continue;
    for (const d of others) siblings.set(d, [...(siblings.get(d) ?? []), key]);
    // Keep the most recently seen domains for each print.
    const domains = Object.entries(seen);
    if (domains.length > MAX_DOMAINS_PER_PRINT) {
      domains.sort((a, b) => b[1] - a[1]);
      index.prints[key] = Object.fromEntries(domains.slice(0, MAX_DOMAINS_PER_PRINT));
    }
  }
  const keys = Object.keys(index.prints);
  if (keys.length > MAX_PRINTS) {
    const latest = (k) => Math.max(...Object.values(index.prints[k]));
    keys.sort((a, b) => latest(a) - latest(b));
    for (const k of keys.slice(0, keys.length - MAX_PRINTS)) delete index.prints[k];
  }
  return siblings;
}

const describe = (key) => {
  const [type, ...rest] = key.split(':');
  return `${PRINT_NAMES[type] ?? type} ${rest.join(':')}`;
};

const label = (domain) => domain.split('.')[0].replace(/-/g, '');

// Reads the index without adding to it: who else carries these prints.
export function findSiblings(index, domain, prints) {
  const siblings = new Map();
  for (const { type, id } of prints) {
    const key = `${type}:${id}`;
    const others = Object.keys(index?.prints?.[key] ?? {}).filter((d) => d !== domain);
    if (others.length + 1 > PLATFORM_WIDE) continue;
    for (const d of others) siblings.set(d, [...(siblings.get(d) ?? []), key]);
  }
  return siblings;
}

export const MAX_STACKS = 600;
// What each shop is built with, so a renamed copy can be told from a
// coincidence. index.stacks: { [domain]: { at, names } }
export function recordStack(index, domain, names, now = Date.now()) {
  index.stacks ??= {};
  index.stacks[domain] = { at: now, names: names.slice(0, 80) };
  const domains = Object.keys(index.stacks);
  if (domains.length > MAX_STACKS) for (const d of domains.sort((a, b) => index.stacks[a].at - index.stacks[b].at).slice(0, domains.length - MAX_STACKS)) delete index.stacks[d];
}

// Of these siblings, the ones made of the same parts: domain -> how many.
export function twinsAmong(siblings, stacks = {}, names = []) {
  const twins = new Map();
  for (const d of siblings.keys()) {
    const n = sameBuild(names, stacks[d]?.names);
    if (n) twins.set(d, n);
  }
  return twins;
}

export const describePrint = (key) => describe(key);
export const renamedFrom = (a, b) => label(a) !== label(b);

// twins: siblings built from the same parts. The same build never flags a
// shop by itself (thousands of honest stores share a theme and its apps); it
// backs up a shared ID. suspicious: the page already shows a warning sign.
export function siblingFlags({ domain, siblings, flagged = {}, twins = new Map(), suspicious = false }) {
  if (!siblings?.size) return [];
  const flags = [];
  const caught = [...siblings.keys()].find((d) => flagged[d]);
  if (caught) {
    const when = new Date(flagged[caught].at).toISOString().slice(0, 10);
    flags.push({
      kind: 'shop:sibling-of-flagged',
      severity: 'hard',
      text: `Shares its ${describe(siblings.get(caught)[0])} with ${caught}, which Scout flagged on ${when} (${String(flagged[caught].why ?? 'fake shop').slice(0, 80)}).${twins.has(caught) ? ` Built from the same ${twins.get(caught)} parts, too.` : ''} Same operator, new name.`,
    });
  }
  const renamed = [...siblings.keys()].filter((d) => label(d) !== label(domain));
  if (renamed.length >= 2) {
    const shared = siblings.get(renamed[0])[0];
    flags.push({
      kind: 'shop:network',
      severity: 'soft',
      text: `Shares its ${describe(shared)} with ${renamed.length} other shops you've visited under different names (${renamed.slice(0, 3).join(', ')}${renamed.length > 3 ? '…' : ''}). ${renamed.some((d) => twins.has(d)) ? 'At least one is built from the same parts. ' : ''}Fake-shop operators run many storefronts at once.`,
    });
  } else if (!caught) {
    const [d, keys] = [...siblings.entries()][0];
    const twin = renamed.find((r) => twins.has(r));
    if (twin && suspicious) {
      flags.push({
        kind: 'shop:twin',
        severity: 'soft',
        text: `The same shop as ${twin} under a new name: it shares its ${describe(siblings.get(twin)[0])} and is built from the same ${twins.get(twin)} parts.`,
      });
    } else flags.push({ kind: 'shop:sibling', severity: 'info', text: `Shares its ${describe(keys[0])} with ${d}, a shop you visited before.${twins.has(d) ? ` Both are built from the same ${twins.get(d)} parts.` : ''}` });
  }
  return flags;
}
