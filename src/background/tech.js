// "What it's built with": the work of Wappalyzer, from open fingerprints.
// Runs when you ask, and once a week per shop for the sibling-shop check.
// Nothing leaves the browser: the page is read as it stands, and the server's
// headers are noted as Chrome receives them.
import { compile, detect, groupStack, probesFor } from '../shared/techstack.js';
import { registrableDomain } from '../shared/tripwire.js';
import { logActivity } from './activity.js';
import { siblingsOf } from './money.js';

// Three quarters of a megabyte of patterns, loaded on first use.
let ready = null;
const load = () =>
  (ready ??= fetch(chrome.runtime.getURL('data/tech.json'))
    .then((res) => res.json())
    .then((db) => ({ cats: db.cats, compiled: compile(db), probes: probesFor(db) }))
    .catch((error) => {
      ready = null;
      throw error;
    }));

// ---- Response headers ----------------------------------------------------------
// Kept per tab until the next page, in session storage. Cookies by name only.
const headerKey = (tabId) => `headers:${tabId}`;
function noteHeaders({ tabId, url, responseHeaders }) {
  if (tabId < 0) return;
  const headers = {};
  const cookies = [];
  for (const { name, value = '' } of (responseHeaders ?? []).slice(0, 80)) {
    const n = name.toLowerCase();
    if (n === 'set-cookie') cookies.push(value.split('=')[0].trim().slice(0, 100));
    else (headers[n] ??= []).push(value.slice(0, 300));
  }
  chrome.storage.session.set({ [headerKey(tabId)]: { site: new URL(url).hostname, headers, cookies } }).catch(() => {});
}

// ---- The page ---------------------------------------------------------------------
// Runs in the page's main world, where its JavaScript globals are.
export function collectFacts(js, dom) {
  const out = { url: location.href.slice(0, 2000), scripts: [], js: {}, metas: {}, dom: {}, cookies: {}, hosts: [] };
  // A page element with id="Shopify" also answers to window.Shopify; only
  // what scripts put there counts.
  const markup = (v) => v instanceof Node || v instanceof HTMLCollection || v === window;
  for (const chain of js) {
    try {
      let v = window;
      for (const key of chain.split('.')) {
        v = v === null || v === undefined ? undefined : v[key];
        if (v === undefined || (v !== window && markup(v))) {
          v = undefined;
          break;
        }
      }
      if (v === undefined || v === null || v === false) continue;
      out.js[chain] = typeof v === 'string' || typeof v === 'number' ? String(v).slice(0, 200) : '';
    } catch {}
  }
  // React stopped leaving a global years ago; it marks the element it fills.
  for (const el of document.querySelectorAll('body, body > div, body > main, body > div > div')) {
    if (Object.keys(el).some((k) => k.startsWith('__reactContainer$') || k.startsWith('__reactFiber$') || k === '_reactRootContainer')) {
      out.react = true;
      break;
    }
  }
  for (const [sel, attrs, text] of dom) {
    try {
      const els = [...document.querySelectorAll(sel)].slice(0, 20);
      if (!els.length) continue;
      const hit = (out.dom[sel] = { a: {} });
      for (const a of attrs) hit.a[a] = els.map((el) => el.getAttribute(a)).filter((v) => v !== null).map((v) => v.slice(0, 500));
      if (text) hit.t = (els[0].textContent ?? '').slice(0, 500);
    } catch {}
  }
  out.scripts = [...document.scripts].map((s) => s.src).filter(Boolean).slice(0, 300);
  for (const m of [...document.querySelectorAll('meta[name], meta[property]')].slice(0, 200)) {
    const name = (m.getAttribute('name') || m.getAttribute('property')).toLowerCase();
    if (name !== '__proto__') (out.metas[name] ??= []).push((m.content ?? '').slice(0, 300));
  }
  try {
    for (const c of document.cookie.split(';')) {
      const at = c.indexOf('=');
      const name = c.slice(0, at).trim();
      if (at > 0 && name !== '__proto__') out.cookies[name.slice(0, 100)] = c.slice(at + 1, at + 200);
    }
  } catch {}
  const hosts = new Set();
  for (const e of performance.getEntriesByType('resource')) {
    if (e.initiatorType !== 'xmlhttprequest' && e.initiatorType !== 'fetch') continue;
    try {
      hosts.add(new URL(e.name).hostname);
    } catch {}
  }
  out.hosts = [...hosts].slice(0, 100);
  // For the sibling index: where the tracking IDs are, and the site's tokens.
  out.code = [...document.scripts].map((s) => s.src || s.textContent || '').join('\n').slice(0, 400_000);
  const tokens = (name) => [...document.querySelectorAll(`meta[name="${name}"]`)].map((m) => m.content).slice(0, 3);
  out.tokens = { gsv: tokens('google-site-verification'), fbdv: tokens('facebook-domain-verification') };
  return out;
}

async function scan(tabId) {
  const { cats, compiled, probes } = await load();
  const [{ result: facts }] = await chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', func: collectFacts, args: [probes.js, probes.dom] });
  if (!facts) throw new Error('Couldn’t read this page.');
  const host = new URL(facts.url).hostname;
  const key = headerKey(tabId);
  const noted = (await chrome.storage.session.get(key))[key];
  if (noted?.site === host) {
    facts.headers = noted.headers;
    for (const name of noted.cookies) facts.cookies[name] ??= '';
  }
  if (facts.react) facts.js.__isReactFizzContext ??= '';
  return { host, facts, cats, found: detect(compiled, facts, cats) };
}

// The names alone, for comparing one shop's build with another's. Null when
// the tab has moved on to another site.
export async function stackOf(tabId, domain) {
  const { host, found } = await scan(tabId);
  return registrableDomain(host) === domain ? found.map((f) => f.name) : null;
}

export function installTech({ handlers }) {
  handlers.techScan = async ({ tabId, quiet }) => {
    const tab = await chrome.tabs.get(tabId);
    if (!/^https?:/.test(tab.url ?? '')) throw new Error('Open a web page first.');
    const { host, facts, cats, found } = await scan(tabId);
    const siblings = await siblingsOf({ host, scripts: facts.code, metas: facts.tokens, stack: found.map((f) => f.name) });
    // The panel runs it by itself on opening; that isn't worth a Log line.
    if (!quiet) logActivity({ kind: 'tech', host, text: `Looked at what ${host} is built with (${found.length} ${found.length === 1 ? 'thing' : 'things'} recognized).` });
    const item = (f) => ({ name: f.name, version: f.version, what: cats[f.cats[0]]?.[0] ?? '', via: f.via, impliedBy: f.impliedBy ?? null });
    return { host, total: found.length, groups: groupStack(found).map((g) => ({ label: g.label, items: g.items.map(item) })), siblings, headers: Boolean(facts.headers) };
  };

  chrome.webRequest.onHeadersReceived.addListener(noteHeaders, { urls: ['http://*/*', 'https://*/*'], types: ['main_frame'] }, ['responseHeaders', 'extraHeaders']);
  chrome.tabs.onRemoved.addListener((tabId) => chrome.storage.session.remove(headerKey(tabId)).catch(() => {}));
}
