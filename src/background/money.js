// The service-worker side of Scout's money checks:
// - checkout integrity (a hijacked shop's skimmer: a hidden card frame with
//   the page's own card fields in its place, card numbers sent to a host that
//   isn't a processor or stashed in storage, test-blockchain loaders);
// - who gets paid (the business named on a hosted checkout vs. the shop you
//   came from, and checkouts that hop to an unrelated site);
// - sibling shops (a local index of tracking IDs, verification tokens and
//   image servers that shops share, plus markers of documented fake-shop kits);
// - wallet requests (decoded in the page; paused here when risky on a site
//   you haven't trusted, or on any site the public crypto-phishing lists name).
import { checkoutFlags, isProcessor } from '../shared/checkout.js';
import { hopFlags, payeeFlags } from '../shared/payee.js';
import { borrowedImages, describePrint, findSiblings, kitMatch, printsFrom, recordPrints, recordStack, renamedFrom, siblingFlags, twinsAmong } from '../shared/siblings.js';
import { parseMetaMask, parsePhantom, walletListed, walletVerdict } from '../shared/wallet.js';
import { ageInDays, registrableDomain } from '../shared/tripwire.js';
import { addReceipt, cached, updateTab } from './store.js';
import { count, logActivity } from './activity.js';
import { registrationOf } from './tripwire.js';
import * as memory from './memory.js';
import { effectiveGuards } from '../shared/modes.js';

const DAY = 86_400_000;
const METAMASK_URL = 'https://raw.githubusercontent.com/MetaMask/eth-phishing-detect/main/src/config.json';
const PHANTOM_URL = 'https://raw.githubusercontent.com/phantom/blocklist/master/blocklist.yaml';

// ---- Crypto-phishing lists ------------------------------------------------
let lists = null; // { block: Set, allow: Set, by: Map(host -> list name) }
let loading = null;

async function loadLists() {
  if (lists) return lists;
  loading ??= (async () => {
    const { walletLists } = await chrome.storage.local.get('walletLists');
    const block = new Set([...(walletLists?.metamask ?? []), ...(walletLists?.phantom ?? [])]);
    lists = { block, allow: new Set(walletLists?.allow ?? []), phantom: new Set(walletLists?.phantom ?? []), fetchedAt: walletLists?.fetchedAt ?? 0 };
    loading = null;
    return lists;
  })();
  return loading;
}

export async function refreshWalletLists(force = false) {
  const { walletLists } = await chrome.storage.local.get('walletLists');
  if (!force && walletLists?.fetchedAt && Date.now() - walletLists.fetchedAt < 6 * DAY) return walletLists;
  const get = async (url, cap) => {
    const res = await fetch(url, { cache: 'no-store', credentials: 'omit' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    if (text.length > cap) throw new Error('too large');
    return text;
  };
  const next = { ...(walletLists ?? {}), fetchedAt: Date.now() };
  try {
    const mm = parseMetaMask(await get(METAMASK_URL, 20_000_000));
    next.metamask = mm.block;
    next.allow = mm.allow;
    await addReceipt({ service: 'raw.githubusercontent.com', sent: 'nothing (fetched MetaMask eth-phishing-detect)', reason: 'Weekly crypto-phishing list refresh' });
  } catch (error) {
    next.error = `MetaMask list: ${error.message ?? error}`;
  }
  try {
    next.phantom = parsePhantom(await get(PHANTOM_URL, 5_000_000));
    await addReceipt({ service: 'raw.githubusercontent.com', sent: 'nothing (fetched Phantom blocklist)', reason: 'Weekly crypto-phishing list refresh' });
  } catch (error) {
    next.error = `${next.error ? `${next.error}; ` : ''}Phantom list: ${error.message ?? error}`;
  }
  await chrome.storage.local.set({ walletLists: next });
  lists = null;
  return next;
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.walletLists) lists = null;
});

async function listedBy(host) {
  const l = await loadLists();
  if (!walletListed(host, l)) return null;
  return walletListed(host, { block: l.phantom, allow: l.allow }) ? "Phantom's blocklist" : "MetaMask's phishing list";
}

// ---- Sibling index ----------------------------------------------------------
let kits = null;
async function shopKits() {
  if (kits) return kits;
  try {
    kits = (await (await fetch(chrome.runtime.getURL('data/shop-kits.json'))).json()).kits ?? [];
  } catch {
    kits = [];
  }
  return kits;
}

// One chain for the index, so two shop tabs loading at once don't race.
let indexChain = Promise.resolve();
function withIndex(fn) {
  const next = indexChain.then(async () => {
    const { siblings = { prints: {}, flagged: {} } } = await chrome.storage.local.get('siblings');
    const value = await fn(siblings);
    await chrome.storage.local.set({ siblings });
    return value;
  });
  indexChain = next.catch(() => {});
  return next;
}

export const markFlagged = (domain, why) =>
  withIndex((index) => {
    index.flagged ??= {};
    if (!index.flagged[domain]) index.flagged[domain] = { at: Date.now(), why: String(why).slice(0, 100) };
    const domains = Object.keys(index.flagged);
    if (domains.length > 2000) for (const d of domains.sort((a, b) => index.flagged[a].at - index.flagged[b].at).slice(0, domains.length - 2000)) delete index.flagged[d];
  });

// DNS TXT records hold Search Console and Meta verification tokens that the
// page itself doesn't show. One DNS-over-HTTPS query to Google's resolver,
// cached for a week, and only for shops that already show a warning sign.
async function verificationRecords(domain) {
  return cached(`txt:${domain}`, 7 * DAY, async () => {
    await addReceipt({ service: 'dns.google', sent: domain, reason: 'Verification tokens shared with other shops (shop already showed a warning sign)' });
    try {
      const res = await fetch(`https://dns.google/resolve?name=${encodeURIComponent(domain)}&type=TXT`, { credentials: 'omit' });
      if (!res.ok) return [];
      const json = await res.json();
      return (json.Answer ?? []).map((a) => String(a.data ?? '').replace(/^"|"$/g, '').slice(0, 300)).slice(0, 30);
    } catch {
      return [];
    }
  });
}

// A shop's build, read at most once a week. Null if the page can't be read.
async function stackFor(domain, index, read) {
  const kept = index?.stacks?.[domain];
  if (kept && Date.now() - kept.at < 7 * DAY) return kept.names;
  const names = await read().catch(() => null);
  if (names?.length) withIndex((i) => recordStack(i, domain, names)).catch(() => {});
  return names;
}

// Shops you've visited that share this site's IDs, for the panel. Reads the
// index only; looking a site up doesn't put it there.
export async function siblingsOf({ host, scripts, metas, stack }) {
  const domain = registrableDomain(host);
  const { siblings: index } = await chrome.storage.local.get('siblings');
  const found = findSiblings(index, domain, printsFrom({ host, scripts, metas }));
  const twins = twinsAmong(found, index?.stacks, stack);
  return [...found].slice(0, 8).map(([d, keys]) => ({ domain: d, shares: keys.map(describePrint).slice(0, 3), sameParts: twins.get(d) ?? 0, renamed: renamedFrom(d, domain), flagged: index?.flagged?.[d]?.why ?? null }));
}

// Extra shop signals and flags for the fake-shop check. `suspicious` says
// whether the page already shows a sign, which gates the DNS lookup.
// `stack` reads what the shop is built with, when that's worth the work: to
// compare it with a sibling's, or to have it on file for the next one.
export async function shopExtras({ host, facts, suspicious, trusted, stack = async () => null }) {
  const domain = registrableDomain(host);
  const extra = [];
  const flags = [];
  const kit = kitMatch(await shopKits(), { title: facts.title, text: facts.text });
  if (kit) extra.push({ kind: 'shop:kit', text: `Built from the same kit as ${kit.name}.` });
  const borrowed = borrowedImages(host, facts.imageHosts);
  if (borrowed) extra.push({ kind: 'shop:borrowed-images', text: `Most product photos load straight from ${borrowed}, another site's servers.` });
  const txt = suspicious && !trusted ? await verificationRecords(domain) : [];
  const prints = printsFrom({ host, scripts: facts.scripts, metas: facts.metas, imageHosts: facts.imageHosts, txt });
  const siblings = prints.length ? await withIndex((index) => recordPrints(index, domain, prints)) : new Map();
  const { siblings: index } = await chrome.storage.local.get('siblings');
  let twins = new Map();
  if (siblings.size) {
    const names = await stackFor(domain, index, stack);
    twins = twinsAmong(siblings, index?.stacks, names ?? []);
  } else if (prints.length) stackFor(domain, index, stack);
  for (const f of siblingFlags({ domain, siblings, flagged: index?.flagged ?? {}, twins, suspicious: suspicious && !trusted })) {
    if (f.severity === 'soft') extra.push({ kind: f.kind, text: f.text });
    else flags.push(f);
  }
  return { extra, flags, prints: prints.length };
}

// The last shop each tab showed, for the who-gets-paid checks on the pages
// that follow (a hosted checkout, or a hop to another site).
// Kept under one session key, so per-tab state stays the only thing stored
// by tab.
export async function rememberShop(tabId, shop) {
  const { lastShops = {} } = await chrome.storage.session.get('lastShops');
  lastShops[tabId] = { ...shop, at: Date.now() };
  for (const [id, s] of Object.entries(lastShops)) if (Date.now() - s.at > 2 * 3_600_000) delete lastShops[id];
  await chrome.storage.session.set({ lastShops });
}
async function lastShop(tab) {
  const { lastShops = {} } = await chrome.storage.session.get('lastShops');
  return lastShops[tab.id] ?? (tab.openerTabId != null ? lastShops[tab.openerTabId] : null) ?? null;
}

const CHECKOUT_KINDS = /^(skimmer:|loader:|payee-mismatch$|checkout-hop$)/;

export function installMoney({ handlers, mergeFlags, reassess, atUrl }) {
  const flagTab = (sender, fn) =>
    updateTab(sender.tab.id, async (current) => {
      const state = await atUrl(current, sender.tab.url);
      await fn(state);
      return reassess(sender.tab.id, state);
    });

  const recompute = async (state, tab) => {
    const c = state.checkout ?? {};
    const flags = checkoutFlags({ ...c, stakes: state.stakes });
    const shop = await lastShop(tab);
    if (c.payee) flags.push(...payeeFlags(shop, { provider: c.provider, payee: c.payee, host: state.host }));
    if (state.stakes?.payment && shop && registrableDomain(shop.host) !== registrableDomain(state.host)) {
      const page = { host: state.host, payment: true, processor: isProcessor(state.host) };
      if (hopFlags(shop, page).length && !(await memory.isTrusted(registrableDomain(state.host)))) {
        state.registeredAt ??= await registrationOf(state.host);
        page.ageDays = state.registeredAt ? ageInDays(state.registeredAt) : null;
      }
      flags.push(...hopFlags(shop, page));
    }
    for (const f of flags) {
      if (!state.flags.some((g) => g.kind === f.kind)) {
        if (f.severity === 'hard') count(['guards', f.kind.split(':')[0]]);
        logActivity({ kind: 'checkout', host: state.host, tone: f.severity === 'hard' ? 'bad' : 'info', text: f.text });
      }
    }
    state.flags = mergeFlags(state.flags.filter((f) => !CHECKOUT_KINDS.test(f.kind)), flags);
  };

  Object.assign(handlers, {
    async checkoutFacts({ facts }, sender) {
      if (!sender.tab || !facts) return;
      const frames = (facts.frames ?? []).slice(0, 10).map((f) => ({ provider: String(f.provider).slice(0, 20), hidden: Boolean(f.hidden) }));
      const rawCardInputs = Math.min(Number(facts.rawCardInputs) || 0, 20);
      return flagTab(sender, async (state) => {
        state.checkout = { ...(state.checkout ?? {}), frames, rawCardInputs };
        await recompute(state, sender.tab);
      });
    },

    async moneyEvent({ event }, sender) {
      if (!sender.tab || !event) return;
      const page = new URL(sender.tab.url).hostname;
      return flagTab(sender, async (state) => {
        const c = (state.checkout ??= {});
        if (event.what === 'leak') {
          // The page's own site and real processors are where card data goes.
          const host = String(event.host);
          if (host !== 'a WebRTC peer' && (registrableDomain(host) === registrableDomain(page) || isProcessor(host))) return;
          c.leaks = [...(c.leaks ?? []).filter((l) => l.host !== host), { host, via: String(event.via) }].slice(0, 5);
        } else if (event.what === 'stash') {
          c.stashed = [...new Set([...(c.stashed ?? []), event.via === 'cookie' ? 'cookie' : 'localStorage'])];
        } else if (event.what === 'rpc') {
          c.rpc = [...new Set([...(c.rpc ?? []), String(event.host)])].slice(0, 5);
        }
        await recompute(state, sender.tab);
      });
    },

    async payee({ provider, payee }, sender) {
      if (!sender.tab || !payee) return;
      return flagTab(sender, async (state) => {
        state.checkout = { ...(state.checkout ?? {}), provider: String(provider).slice(0, 20), payee: String(payee).slice(0, 80) };
        await recompute(state, sender.tab);
      });
    },

    async walletRequest({ method, decoded }, sender) {
      if (!sender.tab) return { pause: false };
      const host = new URL(sender.tab.url).hostname;
      const domain = registrableDomain(host);
      const by = await listedBy(host);
      const trusted = await memory.isTrusted(domain);
      const verdict = walletVerdict(decoded?.risk ? decoded : null, { trusted, listed: Boolean(by) });
      const { shields } = await chrome.storage.local.get('shields');
      if (!effectiveGuards(shields).walletPause && !by) verdict.pause = false;
      if (decoded?.text || by) {
        const text = by ? `${by} names this site as a crypto-wallet scam.${decoded?.text ? ` It asked: ${decoded.text}` : ''}` : decoded.text;
        logActivity({ kind: 'wallet', host, tone: verdict.pause ? 'bad' : 'info', text: `${verdict.pause ? 'Paused a wallet request' : 'Wallet request'} (${method}): ${text}` });
        await flagTab(sender, (state) => {
          state.flags = mergeFlags(state.flags, [{ kind: `wallet:${decoded?.kind || 'listed'}`, severity: verdict.severity ?? 'info', always: verdict.severity === 'hard', text }]);
        });
      }
      if (verdict.pause) count(['guards', 'wallet-paused']);
      return { pause: verdict.pause, listed: Boolean(by), listedBy: by };
    },

    async walletAnswer({ answer, kind, listed }, sender) {
      if (!sender.tab) return;
      const host = new URL(sender.tab.url).hostname;
      if (answer === 'cancel') count(['guards', 'wallet-cancelled']);
      logActivity({ kind: 'wallet', host, tone: answer === 'cancel' ? 'info' : listed ? 'bad' : 'info', text: answer === 'cancel' ? `You cancelled a ${kind || 'wallet'} request.` : `You let a ${kind || 'wallet'} request through to your wallet.` });
    },

    refreshWalletLists: () => refreshWalletLists(true).then((l) => ({ ok: !l.error, error: l.error ?? null, metamask: l.metamask?.length ?? 0, phantom: l.phantom?.length ?? 0, fetchedAt: l.fetchedAt })),

    async walletListStatus() {
      const { walletLists } = await chrome.storage.local.get('walletLists');
      return { metamask: walletLists?.metamask?.length ?? 0, phantom: walletLists?.phantom?.length ?? 0, fetchedAt: walletLists?.fetchedAt ?? null, error: walletLists?.error ?? null };
    },
  });

  // A site on the lists is flagged the moment it loads, before it asks
  // your wallet for anything.
  chrome.webNavigation.onCommitted.addListener(async ({ tabId, frameId, url }) => {
    if (frameId !== 0 || !/^https?:/.test(url)) return;
    const by = await listedBy(new URL(url).hostname).catch(() => null);
    if (!by) return;
    await updateTab(tabId, async (current) => {
      const state = await atUrl(current, url);
      state.flags = mergeFlags(state.flags, [{ kind: 'wallet-phishing', severity: 'hard', always: true, text: `${by} names this site as a crypto-wallet scam. Don't connect your wallet or sign anything here.` }]);
      return reassess(tabId, state);
    });
    logActivity({ kind: 'wallet', host: new URL(url).hostname, tone: 'bad', text: `Warned you: ${by} names this site as a crypto-wallet scam.` });
  });

  chrome.alarms.get('wallet-lists').then((a) => a || chrome.alarms.create('wallet-lists', { periodInMinutes: 24 * 60, delayInMinutes: 2 }));
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === 'wallet-lists') refreshWalletLists().catch(() => {});
  });
}
