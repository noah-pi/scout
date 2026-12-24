// The worker's half of the page tools that take something away with you: the
// table grabber (Instant Data Scraper), the font finder (WhatFont) and the
// front-page bylines. The finding and reading happen in the page.
import { addReceipt, updateTab } from './store.js';
import { logActivity } from './activity.js';
import { downloadOwn } from './guards.js';
import { rescuable } from '../shared/wayback.js';
import { newsroomOf, storyUrl, writersFrom, writersLine } from '../shared/newsrooms.js';
import { bylineFrom, dataBylines, feedBylines, storyPath } from '../shared/bylines.js';

async function startGrab(tabId, fromMenu = false) {
  const target = { tabId, frameIds: [0] };
  await chrome.scripting.executeScript({ target, files: ['dist/grab.js'] });
  if (fromMenu) await chrome.tabs.sendMessage(tabId, { type: 'grabStart', fromMenu }, { frameId: 0 }).catch(() => {});
}

// ---- Bylines ---------------------------------------------------------------------
// The Times' own feeds name the writers of what's on its front pages in one
// request; the rest are read from each story's own <meta name="byl">, without
// cookies. Kept for a month, since a byline rarely changes.
const NYT = 'https://www.nytimes.com';
const FEEDS = 'https://rss.nytimes.com/services/xml/rss/nyt';
const MONTH = 30 * 86_400_000;
const KEEP = 3000;
const bases = async () => {
  const { nytBase } = await chrome.storage.local.get('nytBase'); // for tests
  return { site: nytBase || NYT, feeds: nytBase ? `${nytBase}/rss` : FEEDS };
};

const refused = new Map(); // site -> until when; one that turns a request away is left alone a while
const mayAsk = (site) => Date.now() > (refused.get(site) ?? 0);
let chain = Promise.resolve();
// store: nytBylines (by path) or newsBylines (by address).
const known = async (store) => (await chrome.storage.local.get(store))[store] ?? {};
function remember(store, found) {
  chain = chain.then(async () => {
    const all = await known(store);
    for (const [path, by] of Object.entries(found)) all[path] = [by, Date.now()];
    const paths = Object.keys(all);
    if (paths.length > KEEP) for (const p of paths.sort((a, b) => all[a][1] - all[b][1]).slice(0, paths.length - KEEP)) delete all[p];
    await chrome.storage.local.set({ [store]: all });
  }).catch(() => {});
  return chain;
}

// Reads a page only as far as its head, where writers are usually named, and
// further only when `more` says the head left them out. Returns read()'s
// answer, or null when the page couldn't be fetched.
async function bylineOf(url, site, read, more = () => false) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10_000);
  try {
    const res = await fetch(url, { credentials: 'omit', signal: ctrl.signal });
    if (res.status === 403 || res.status === 429) refused.set(site, Date.now() + 30 * 60_000);
    if (!res.ok || !res.body) return null;
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let html = '';
    let headRead = false;
    while (html.length < 600_000) {
      const { value, done } = await reader.read();
      if (done) break;
      html += value;
      if (headRead || !/<\/head>/i.test(html)) continue;
      headRead = true;
      if (read(html) || !more(html)) break;
    }
    ctrl.abort();
    return read(html);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const feedsRead = new Map(); // feed -> when, for this worker's life
async function readFeed(name) {
  if (Date.now() - (feedsRead.get(name) ?? 0) < 15 * 60_000) return;
  feedsRead.set(name, Date.now());
  const { feeds } = await bases();
  try {
    const res = await fetch(`${feeds}/${name}.xml`, { credentials: 'omit' });
    if (!res.ok) return;
    await addReceipt({ service: new URL(feeds).hostname, sent: `nothing (fetched the ${name} feed)`, reason: 'Bylines for the Times’ front pages' });
    await remember('nytBylines', feedBylines(await res.text()));
  } catch {}
}

// Fetches the stories in `missing` (key -> address), six at a time.
async function fetchBylines(site, missing, read, more) {
  const found = {};
  const queue = Object.entries(missing);
  const work = async () => {
    while (queue.length && mayAsk(site)) {
      const [key, url] = queue.shift();
      const by = await bylineOf(url, site, read, more);
      if (by !== null) found[key] = by;
    }
  };
  await Promise.all(Array.from({ length: 6 }, work));
  return found;
}
// What's already known of `asked`, and what isn't.
async function recall(store, asked) {
  const all = await known(store);
  const out = {};
  const missing = [];
  for (const k of asked) {
    if (all[k] && Date.now() - all[k][1] < MONTH) out[k] = all[k][0];
    else missing.push(k);
  }
  return { out, missing };
}

export function installGrab({ handlers }) {
  Object.assign(handlers, {
    async grabStart({ tabId, fromMenu }) {
      await startGrab(tabId, Boolean(fromMenu));
      return true;
    },
    // Archives the page the rows came from. Never an address that isn't public.
    async grabArchive(_, sender) {
      const url = sender.tab?.url?.split('#')[0];
      if (!url || !rescuable(url, 404)) return { archived: null, reason: 'This page isn’t public, so it wasn’t sent to the Internet Archive.' };
      return handlers.archiveUrl({ url });
    },
    async grabSave({ csv, name, rows }, sender) {
      if (!sender.tab || typeof csv !== 'string' || !/^Scout tables\/[^/\\]+\.csv$/.test(name ?? '')) throw new Error('Not a table.');
      const bytes = new TextEncoder().encode(csv);
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      await downloadOwn(`data:text/csv;base64,${btoa(binary)}`, name);
      logActivity({ kind: 'grab', host: new URL(sender.tab.url).hostname, text: `Saved a table of ${Number(rows) || 0} rows to Downloads/${name}.` });
      return { saved: name };
    },

    async fontStart({ tabId }) {
      await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, files: ['dist/fontfinder.js'] });
      return true;
    },

    // Bylines the page already carries in its own data, which costs nothing.
    async nytPageData(_, sender) {
      if (!sender.tab) return {};
      const [{ result }] = await chrome.scripting.executeScript({
        target: { tabId: sender.tab.id },
        world: 'MAIN',
        func: () => {
          try {
            const text = JSON.stringify(window.__preloadedData ?? null);
            return text.length < 30_000_000 ? text : null;
          } catch {
            return null;
          }
        },
      });
      const found = dataBylines(JSON.parse(result ?? 'null'));
      if (Object.keys(found).length) await remember('nytBylines', found);
      return found;
    },
    // paths: story addresses on the page. Returns { path: "By Jane Doe" },
    // with '' for a story that has no byline. feed: which feed to try first.
    async nytBylines({ paths, feed }, sender) {
      if (!sender.tab) return {};
      const asked = [...new Set((paths ?? []).map(storyPath).filter(Boolean))].slice(0, 40);
      if (/^[A-Za-z]{2,30}$/.test(feed ?? '')) await readFeed(feed);
      const { out, missing } = await recall('nytBylines', asked);
      if (missing.length && mayAsk(NYT)) {
        const { site } = await bases();
        const found = await fetchBylines(NYT, Object.fromEntries(missing.map((p) => [p, site + p])), bylineFrom);
        await addReceipt({ service: new URL(site).hostname, sent: `${missing.length} story ${missing.length === 1 ? 'address' : 'addresses'} from its own page, without cookies`, reason: 'Who wrote the stories on the Times’ front pages' });
        await remember('nytBylines', found);
        Object.assign(out, found);
      }
      return out;
    },
    // The same for the other newsrooms (shared/newsrooms.js). urls: stories on
    // the page, which must be the page's own newsroom's.
    async newsBylines({ urls }, sender) {
      const room = sender.tab?.url && newsroomOf(new URL(sender.tab.url).hostname);
      if (!room) return {};
      const asked = [...new Set((urls ?? []).map((u) => storyUrl(u)).filter((u) => u && newsroomOf(new URL(u).hostname) === room))].slice(0, 40);
      const { out, missing } = await recall('newsBylines', asked);
      if (missing.length && mayAsk(room.name)) {
        const read = (html) => writersLine(writersFrom(html, room.name));
        const found = await fetchBylines(room.name, Object.fromEntries(missing.map((u) => [u, u])), read, (html) => !/application\/ld\+json/i.test(html));
        await addReceipt({ service: new URL(missing[0]).hostname, sent: `${missing.length} story ${missing.length === 1 ? 'address' : 'addresses'} from its own page, without cookies`, reason: `Who wrote the stories on ${room.name}’s front pages` });
        await remember('newsBylines', found);
        Object.assign(out, found);
      }
      return out;
    },
    bylinesShown: ({ count }, sender) => sender.tab && updateTab(sender.tab.id, (s) => void (s.bylines = Number(count) || 0)).then(() => true),
  });

  chrome.runtime.onInstalled.addListener(() => {
    chrome.contextMenus.create({ id: 'scout-grab', title: 'Grab this table or list', contexts: ['page', 'link', 'image'] });
  });
  chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId === 'scout-grab' && tab?.id) startGrab(tab.id, info.frameId === 0).catch(() => {});
  });
}
