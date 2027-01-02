import { assess } from '../shared/ladder.js';
import { ownerIndex, trackerFor } from '../shared/trackers.js';
import { registrableDomain } from '../shared/tripwire.js';
import { addReceipt, dropTab, emptyTab, getReceipts, getTab, updateTab } from './store.js';
import { ageFlags, localFlags, registrationOf } from './tripwire.js';
import * as memory from './memory.js';
import { analyzeThread, askAboutText, checkSpoilers, escalate, investigate, nanoStatus, offscreen, readFinePrint } from './escalate.js';
import { policyLinks } from '../shared/fineprint.js';
import { linkFindings } from '../shared/links.js';
import { auditAll } from '../shared/extensions.js';
import { shopFlags } from '../shared/shops.js';
import { installMoney, markFlagged, refreshWalletLists, rememberShop, shopExtras } from './money.js';
import { validateRules } from '../shared/pagerules.js';
import { ageInDays } from '../shared/tripwire.js';
import { mentionsAi, originalUrl, summarizeProvenance } from '../shared/provenance.js';
import { getSpend, publicSettings, saveSettings } from './settings.js';
import { pageFlags } from '../shared/assessment.js';
import { deskFor } from '../shared/desk.js';
import { impostorRuns, swapLine } from '../shared/impostor.js';
import { normalizeEntry } from '../shared/spoilers.js';
import { GUARD_KEYS, MODES, effectiveGuards, keptAcrossModes } from '../shared/modes.js';
import { evalSnippets, filterCompactRules } from '../../dist/consent-lib.js';
import { currentGuards, installGuards, researchStatus } from './guards.js';
import { installWatch } from './watch.js';
import { installRot, ruleRot } from './rot.js';
import { clashFor, installOrigin, isSavedPost } from './origin.js';
import { count, logActivity, onLog } from './activity.js';
import { clearUnread, hasUnread, installAlerts, isInView, markUnread, notify, onRepaint, unreadBadge } from './alerts.js';
import { isTrackerRule, listForRule } from '../shared/rulesets.js';
import { EVERYDAY_DEFAULTS, cleanEveryday, iconPressed, installKit } from './kit.js';
import { installResearch } from './research.js';
import { installTech, stackOf } from './tech.js';
import { installGrab } from './grab.js';
import { installVideo } from './video.js';
import { installPapers } from './papers.js';
import { installSaveImage } from './save-image.js';
import { installRothko } from './rothko.js';

// Reject everything a banner offers; cosmetic rules hide banners that can't be
// answered. Heuristic detection stays off: it guesses at buttons.
const CONSENT_CONFIG = { autoAction: 'optOut', enableCosmeticRules: true };

// Large data files load on first use, keeping service-worker start-up short.
// A slow start is when Chrome drops early tracker events.
const loadJson = (path) => fetch(chrome.runtime.getURL(path)).then((res) => res.json());
let consentRules = null;
const loadConsentRules = () => (consentRules ??= loadJson('dist/consent-rules.json'));
let owners = null;
const loadOwners = () => (owners ??= loadJson('data/entities.json').then(ownerIndex));

// Chrome's own count of blocks on a tab, to catch matches that arrived while
// the worker was starting. Rate-limited by Chrome, so cached briefly.
const blockCounts = new Map();
async function blockedSince(tabId, since) {
  const cached = blockCounts.get(tabId);
  if (cached && cached.since === since && Date.now() - cached.at < 15_000) return cached.count;
  try {
    const { rulesMatchedInfo } = await chrome.declarativeNetRequest.getMatchedRules({ tabId, minTimeStamp: since });
    const count = rulesMatchedInfo.filter((m) => isTrackerRule(m.rule)).length;
    blockCounts.set(tabId, { since, at: Date.now(), count });
    return count;
  } catch {
    return cached?.count ?? null;
  }
}

// What Chrome itself is doing. Extensions can read whether Safe Browsing is on,
// but not whether it's the Enhanced mode, so the panel links to the setting.
async function chromeProtection() {
  try {
    const { value } = await chrome.privacy.services.safeBrowsingEnabled.get({});
    return { safeBrowsing: value };
  } catch {
    return { safeBrowsing: null };
  }
}

const BADGE = {
  quiet: { text: '', color: '#00000000' },
  note: { text: '•', color: '#A4741C' },
  stop: { text: '!', color: '#C03527' },
};

// Chrome can open the panel by itself when the icon is pressed, but then the
// press doesn't count as leave to record the tab. Opened from here, it does.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
chrome.action.onClicked.addListener(iconPressed);

// The toolbar icon is a bare glyph in Chrome's own toolbar-icon gray, so it
// sits beside the puzzle piece like one of Chrome's. Pages and the panel
// report Chrome's light or dark mode; the last one seen is kept.
const ICONS = {
  light: { 16: 'icons/icon-16.png', 32: 'icons/icon-32.png' },
  dark: { 16: 'icons/dark/icon-16.png', 32: 'icons/dark/icon-32.png' },
};
// Light glyphs for a dark toolbar by default, since Scout's user is nearly
// always in dark mode. Settings → Privacy can pick the light-toolbar set, or
// Automatic, which follows what pages report.
let toolbarDark = null;
let reportedDark = false;
let iconScheme = 'dark';
async function applyIcon() {
  const dark = iconScheme === 'auto' ? reportedDark : iconScheme === 'dark';
  if (dark === toolbarDark) return false;
  toolbarDark = dark;
  await chrome.action.setIcon({ path: dark ? ICONS.dark : ICONS.light }).catch(() => {});
  await chrome.storage.local.set({ toolbarDark: dark });
  return true;
}
async function setScheme(dark) {
  reportedDark = Boolean(dark);
  await chrome.storage.local.set({ reportedDark });
  return applyIcon();
}
async function setIconScheme(value) {
  iconScheme = ['light', 'dark', 'auto'].includes(value) ? value : 'dark';
  await chrome.storage.local.set({ iconScheme });
  return applyIcon();
}
const iconReady = chrome.storage.local.get(['reportedDark', 'iconScheme']).then(({ reportedDark: dark, iconScheme: pinned }) => {
  reportedDark = Boolean(dark);
  iconScheme = pinned ?? 'dark';
  return applyIcon();
});
installAlerts();

// Page rules (calm layer, AI labels) refresh daily from the public repo.
// One request, no personal data; the result is validated before use.
const PAGE_RULES_URL = 'https://raw.githubusercontent.com/noah-pi/scout/main/data/page-rules.json';

async function refreshPageRules(force = false) {
  const { pageRules, pageRulesUrl } = await chrome.storage.local.get(['pageRules', 'pageRulesUrl']);
  if (!force && pageRules?.fetchedAt && Date.now() - pageRules.fetchedAt < 20 * 3_600_000) return pageRules;
  const url = pageRulesUrl || PAGE_RULES_URL; // pageRulesUrl is for tests
  try {
    const res = await fetch(url, { cache: 'no-store', credentials: 'omit' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    if (text.length > 200_000) throw new Error('too large');
    const rules = validateRules(JSON.parse(text));
    const bundledVersion = (await (await fetch(chrome.runtime.getURL('data/page-rules.json'))).json()).version;
    if (rules.version < bundledVersion) throw new Error('older than the bundled rules');
    const next = { rules, fetchedAt: Date.now(), from: url };
    await chrome.storage.local.set({ pageRules: next });
    await addReceipt({ service: new URL(url).hostname, sent: 'nothing (fetched page-rules.json)', reason: 'Daily page-rules refresh' });
    return next;
  } catch (error) {
    await chrome.storage.local.set({ pageRules: { ...(pageRules ?? {}), fetchedAt: Date.now(), error: String(error.message ?? error) } });
    return null;
  }
}

// Created once: re-creating an alarm on every worker wake resets its timer.
chrome.alarms.get('page-rules').then((a) => a || chrome.alarms.create('page-rules', { periodInMinutes: 24 * 60, delayInMinutes: 1 }));
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'page-rules') refreshPageRules();
});

chrome.runtime.onInstalled.addListener(() => {
  refreshWalletLists().catch(() => {});
  chrome.contextMenus.create({ id: 'scout-image', title: 'Check image with Scout', contexts: ['image'] });
  chrome.contextMenus.create({ id: 'scout-link', title: 'Check this link with Scout', contexts: ['link'] });
  chrome.contextMenus.create({ id: 'scout-text', title: 'Is this a scam? Ask Scout', contexts: ['selection'] });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  // Capture menu items are handled in kit.js and leave the panel closed.
  if (!tab?.id || /^scout-(capture|record)/.test(String(info.menuItemId))) return;
  // Opening the panel needs the click's user gesture, so it comes first.
  chrome.sidePanel.open({ tabId: tab.id }).catch(() => {});
  if (info.menuItemId === 'scout-image' && info.srcUrl) handlers.checkImage({ tabId: tab.id, url: info.srcUrl }).catch(() => {});
  if (info.menuItemId === 'scout-link' && info.linkUrl) handlers.checkLink({ tabId: tab.id, url: info.linkUrl }).catch(() => {});
  if (info.menuItemId === 'scout-text' && info.selectionText) handlers.askText({ tabId: tab.id, text: info.selectionText }).catch(() => {});
});

function addAsked(tabId, entry) {
  return updateTab(tabId, (s) => {
    s.asked = [entry, ...(s.asked ?? [])].slice(0, 6);
    return s;
  }).then(() => entry);
}

async function freshTab(url, committedAt) {
  const state = emptyTab(url);
  if (committedAt) state.committedAt = Math.floor(committedAt);
  state.flags = await localFlags(state.host);
  return state;
}

// onCommitted can fire before a cold-starting service worker is listening,
// so messages from the page also carry its URL. If the state doesn't know the
// page yet, fill it in and keep whatever was already recorded for it.
async function atUrl(state, url, timeOrigin) {
  if (!url || !/^https?:/.test(url)) return state;
  const host = new URL(url).hostname;
  if (state.host === host) return state;
  const fresh = await freshTab(url, timeOrigin);
  if (!state.host) {
    fresh.trackers = state.trackers;
    fresh.fingerprinting = state.fingerprinting;
    fresh.stakes = state.stakes;
    fresh.consent = state.consent;
    fresh.flags.push(...state.flags.filter((f) => f.kind === 'fingerprinting'));
  }
  return fresh;
}

async function reassess(tabId, state) {
  const domain = state.host ? registrableDomain(state.host) : null;
  const trusted = domain && (await memory.isTrusted(domain, state.registeredAt));
  // Trust clears flags about the site itself. Flags that say a trusted site
  // has been hijacked (a card skimmer on its checkout) pierce it.
  const flags = trusted ? state.flags.filter((f) => f.pierceTrust) : state.flags;
  const result = assess({ stakes: state.stakes, flags, dismissals: await memory.dismissals() });

  const why = flags.find((f) => f.severity === 'hard');
  // Guards that stop a page log their own, more specific entry.
  if (result.level === 'stop' && state.level !== 'stop' && state.host && !why?.always) {
    logActivity({ kind: 'warning', host: state.host, tone: 'bad', text: `Warned you: ${why?.text ?? 'this page looks dangerous.'}` });
    count(['guards', 'warnings']);
  }
  // A stop in a tab you aren't looking at gets a native notification.
  if (result.level === 'stop' && state.level !== 'stop' && state.host && !(await isInView(tabId)))
    notify({ kind: 'stop', title: `Scout stopped ${state.host}`, message: why?.text ?? 'This page looks dangerous.', context: 'In a tab you weren’t looking at', tabId });
  state.level = result.level;
  state.escalate = result.escalate;
  state.trusted = Boolean(trusted);
  setBadge(tabId, state);
  cover(tabId, state);
  return state;
}

// A page posing as someone else, asking for a password or a card, is covered
// where it stands (content/cover.js), so nothing can be typed into it. Only
// impersonation is covered: a young site or a strange shop still warns in
// the panel, because Scout can be wrong about those.
function impostor(host, fake) {
  if (!fake?.target || !/^lookalike:/.test(fake.kind)) return {};
  return { runs: impostorRuns(host, fake.target), swap: swapLine(host, fake.target) };
}
function cover(tabId, state) {
  const flags = state.trusted ? [] : state.flags;
  const has = (test) => flags.find((f) => test.test(f.kind));
  const fake = flags.find((f) => /^lookalike:/.test(f.kind) && f.severity === 'hard') ?? (has(/^form-elsewhere$/) && has(/^brand-mention$/)) ?? null;
  const why = has(/^seed-phrase$/) ?? fake;
  const on = Boolean(state.level === 'stop' && why && currentGuards().stopCover);
  if (on === Boolean(state.covered)) return;
  state.covered = on;
  const posed = impostor(state.host, fake);
  // The swapped letter, when there is one, already says how it imitates.
  const reasons = flags.filter((f) => f.severity !== 'info' && !(posed.swap && f === fake)).map((f) => f.text);
  chrome.tabs.sendMessage(tabId, on ? { type: 'cover', head: deskFor({ tab: state, url: state.url }).head, ...posed, reasons } : { type: 'uncover' }, { frameId: 0 }).catch(() => {});
}

// Notes and stops always show. A quiet tab shows a blue dot while the Log
// holds warnings you haven't seen, or, in Watchful mode, how many requests
// Scout blocked, in gray.
async function setBadge(tabId, state) {
  let badge = BADGE[state.level] ?? BADGE.quiet;
  if (state.level === 'quiet' || !state.level) {
    const n = Object.values(state.trackers ?? {}).reduce((a, t) => a + t.blocked, 0) + (state.ads ?? 0);
    if (await hasUnread()) badge = unreadBadge;
    else if (currentGuards().badgeCount && n) badge = { text: n > 999 ? '999+' : String(n), color: '#6E6E73' };
  }
  chrome.action.setBadgeText({ tabId, text: badge.text }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ tabId, color: badge.color }).catch(() => {});
}
onRepaint(async (tabId) => setBadge(tabId, await getTab(tabId)));
// Warnings, and edits to stories you watch, wait in the Log as unread.
onLog((entries) => {
  if (entries.some((e) => e.tone === 'bad' || e.kind === 'edit')) markUnread().catch(() => {});
});

// Replaces flags of the same kind, so a re-check updates its note in place.
function mergeFlags(flags, added) {
  const kinds = new Set(added.map((f) => f.kind));
  return [...flags.filter((f) => !kinds.has(f.kind)), ...added];
}

// Adds flags to a tab, unless it has since moved to another site.
function applyFlags(tabId, host) {
  return (added) =>
    updateTab(tabId, async (state) => {
      if (state.host !== host) return state;
      state.flags = mergeFlags(state.flags, added);
      return reassess(tabId, state);
    });
}

// Tiers 2 and 3 run at most once per page, after the stakes are known.
function maybeEscalate(tabId, state) {
  if (state.escalate !== 'tier3' || state.escalated) return state;
  state.escalated = true;
  const page = state.page ?? {};
  queueMicrotask(() => escalate(structuredClone(state), page, applyFlags(tabId, state.host)).catch(() => {}));
  return state;
}

// Shields: on/off switches and sites where blocking is paused.
const SHIELD_DEFAULTS = { slop: true, paused: [], calm: {}, aiLabels: true, mode: 'balanced', guards: {}, farble: [], research: false, everyday: EVERYDAY_DEFAULTS };
const PAUSE_RULE_BASE = 10_000;

function pauseRules(domain, id) {
  return [
    { id, priority: 1000, action: { type: 'allowAllRequests' }, condition: { requestDomains: [domain], resourceTypes: ['main_frame', 'sub_frame'] } },
    { id: id + 1, priority: 1000, action: { type: 'allow' }, condition: { initiatorDomains: [domain] } },
  ];
}

async function getShields() {
  const { shields } = await chrome.storage.local.get('shields');
  return { ...SHIELD_DEFAULTS, ...shields, everyday: cleanEveryday(shields?.everyday) };
}

// A paused site gets two high-priority rules: allowAllRequests for its
// frames, and a plain allow for anything it initiates. Chrome sometimes
// issues a page's requests without tying them to its tab (tabId -1), which
// the first rule alone would miss.
async function syncPauseRules(paused) {
  const existing = (await chrome.declarativeNetRequest.getDynamicRules()).filter((r) => r.id >= PAUSE_RULE_BASE && r.id < PAUSE_RULE_BASE + 9000).map((r) => r.id);
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: existing,
    addRules: paused.slice(0, 4499).flatMap((domain, i) => pauseRules(domain, PAUSE_RULE_BASE + 2 * i)),
  });
  await rulesSettle();
}

// updateDynamicRules resolves a moment before the network applies the new
// rules; a reload in that window would still be blocked.
const rulesSettle = () => new Promise((resolve) => setTimeout(resolve, 250));

async function pageRulesSummary() {
  const { pageRules } = await chrome.storage.local.get('pageRules');
  const rules = pageRules?.rules ?? validateRules(await (await fetch(chrome.runtime.getURL('data/page-rules.json'))).json());
  return {
    calm: Object.entries(rules.calm).map(([key, r]) => ({ key, label: r.label })),
    aiLabel: rules.aiLabels.label,
    platforms: Object.keys(rules.aiLabels.platforms),
    updated: rules.updated,
    fetchedAt: pageRules?.fetchedAt ?? null,
    error: pageRules?.error ?? null,
  };
}

let nanoCache = null;
async function cachedNanoStatus() {
  if (!nanoCache || Date.now() - nanoCache.at > 60_000) nanoCache = { at: Date.now(), value: await nanoStatus() };
  return nanoCache.value;
}

chrome.webNavigation.onCommitted.addListener(({ tabId, frameId, url, timeStamp }) => {
  if (frameId !== 0 || !/^https?:/.test(url)) return;
  updateTab(tabId, async (current) => {
    // Already set up for this page by an event that arrived first: keep it.
    if (current.host === new URL(url).hostname && current.committedAt >= timeStamp - 50) {
      current.committedAt = Math.min(current.committedAt, Math.floor(timeStamp));
      // That event knew only the site, and the page's full address is needed to
      // tell whether you've moved on.
      current.url = url;
      return reassess(tabId, current);
    }
    return reassess(tabId, await freshTab(url, timeStamp));
  });
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  for (const [origin, id] of tabByOrigin) if (id === tabId) tabByOrigin.delete(origin);
  pageOrigin.delete(tabId);
  const state = await getTab(tabId);
  await guardHooks.onTabClosed(tabId, state).catch(() => {});
  dropTab(tabId);
});

// Fires only for unpacked extensions, which is how Scout runs. It powers the
// per-site tracker ledger.
// Chrome sometimes reports a page's request with no tab (tabId -1). Those
// are attributed by the request's initiator to the tab showing that origin.
// One can even arrive before Chrome has given the tab its new address; it
// waits a few seconds for that page to commit.
const tabByOrigin = new Map();
const waiting = new Map(); // origin -> [{ at, match }]
const pageOrigin = new Map(); // tabId -> origin of the page it last committed
chrome.webNavigation.onCommitted.addListener(({ tabId, frameId, url }) => {
  if (frameId !== 0 || !/^https?:/.test(url)) return;
  const origin = new URL(url).origin;
  tabByOrigin.set(origin, tabId);
  pageOrigin.set(tabId, origin);
  const held = (waiting.get(origin) ?? []).filter((w) => Date.now() - w.at < 10_000);
  waiting.delete(origin);
  for (const { match } of held) recordMatch(tabId, match.request, match.rule, true);
});

async function tabForRequest(request) {
  if (request.tabId >= 0) return request.tabId;
  if (!request.initiator?.startsWith('http')) return -1;
  // Match patterns can't carry a port, so search by host and compare origins.
  const { protocol, hostname } = new URL(request.initiator);
  const tabs = (await chrome.tabs.query({ url: `${protocol}//${hostname}/*` }).catch(() => [])).filter((t) => {
    try {
      return new URL(t.url).origin === request.initiator;
    } catch {
      return false;
    }
  });
  const best = tabs.find((t) => t.active) ?? tabs.sort((a, b) => b.id - a.id)[0];
  return best?.id ?? tabByOrigin.get(request.initiator) ?? -1;
}

chrome.declarativeNetRequest.onRuleMatchedDebug?.addListener(async (match) => {
  if (witnessOnly) return;
  witnessed(match.request);
  const tabId = await tabForRequest(match.request);
  if (tabId >= 0) return recordMatch(tabId, match.request, match.rule, match.request.tabId < 0);
  if (match.request.initiator?.startsWith('http')) hold(match.request, match.rule);
});

const hold = (request, rule) => waiting.set(request.initiator, [...(waiting.get(request.initiator) ?? []), { at: Date.now(), match: { request, rule } }].slice(-200));

// A second witness. Chrome now and then blocks a request without sending the
// rule-match event (seen in automated browsers, for requests it files under
// no tab). webRequest still reports the request failing with
// ERR_BLOCKED_BY_CLIENT. If no rule-match event for it arrives within a
// second, Scout asks Chrome which of its own rules the request matches and
// records that. Stand-in redirects are watched the same way. A block by another extension matches none of Scout's rules
// and is left alone.
const seenRequests = new Map(); // requestId or url -> when the rule-match event came
let witnessOnly = false; // tests only: ignore rule-match events to exercise the witness
chrome.storage.local.get('testWitnessOnly').then(({ testWitnessOnly }) => (witnessOnly = Boolean(testWitnessOnly)));
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.testWitnessOnly) witnessOnly = Boolean(changes.testWitnessOnly.newValue);
});

function witnessed(request) {
  const now = Date.now();
  seenRequests.set(`id:${request.requestId}`, now);
  seenRequests.set(`url:${request.url}`, now);
  if (seenRequests.size > 2000) for (const [k, at] of seenRequests) if (now - at > 10_000) seenRequests.delete(k);
}
const wasWitnessed = (details) => {
  const recent = (k) => Date.now() - (seenRequests.get(k) ?? 0) < 5_000;
  return recent(`id:${details.requestId}`) || recent(`url:${details.url}`);
};

chrome.webRequest?.onErrorOccurred.addListener(
  (details) => {
    if (details.error !== 'net::ERR_BLOCKED_BY_CLIENT' || !/^https?:/.test(details.url)) return;
    setTimeout(() => witness(details).catch(() => {}), 1000);
  },
  { urls: ['<all_urls>'] },
);
// A tracker swapped for one of Scout's stand-in files shows up as a redirect.
chrome.webRequest?.onBeforeRedirect.addListener(
  (details) => {
    if (!/^chrome-extension:\/\/[^/]+\/web_accessible_resources\//.test(details.redirectUrl) || !/^https?:/.test(details.url)) return;
    setTimeout(() => witness(details).catch(() => {}), 1000);
  },
  { urls: ['<all_urls>'] },
);

async function witness(details) {
  if (wasWitnessed(details)) return;
  const { matchedRules = [] } = await chrome.declarativeNetRequest.testMatchOutcome({
    url: details.url,
    type: details.type,
    method: String(details.method ?? 'get').toLowerCase(),
    initiator: details.initiator,
    tabId: details.tabId,
  });
  const rule = matchedRules.find((r) => (!r.extensionId || r.extensionId === chrome.runtime.id) && listForRule(r));
  if (!rule || wasWitnessed(details)) return;
  witnessed(details);
  count(['witnessed']);
  const request = { url: details.url, type: details.type, initiator: details.initiator, tabId: details.tabId, frameId: details.frameId, frameType: details.frameType, requestId: details.requestId };
  const tabId = await tabForRequest(request);
  if (tabId >= 0) recordMatch(tabId, request, rule, details.tabId < 0);
}

function recordMatch(tabId, request, rule, viaInitiator) {
  request = { ...request, tabId };
  const list = listForRule(rule);
  if (!list) return;
  // Chrome can report a page's first blocks before it reports the page, whose
  // commit event would then wipe them. Requests the page itself made name it
  // as their initiator, so ones for a page this tab hasn't reached wait for it.
  // Until a page commits, Chrome can give its top frame a passing number
  // instead of 0, so the frame's type is asked too.
  const topFrame = request.frameId === 0 || request.frameType === 'outermost_frame';
  if (!viaInitiator && topFrame && request.type !== 'main_frame' && request.initiator?.startsWith('http')) {
    const known = pageOrigin.get(tabId);
    if (known && known !== request.initiator) return hold(request, rule);
    // Nothing known yet: a new tab, or a worker that just started.
    viaInitiator = !known;
  }
  const url = new URL(request.url);
  updateTab(request.tabId, async (current) => {
    // A match can beat the page's commit event here; set the page up first so
    // the commit finds it and keeps what was recorded.
    const state = viaInitiator ? await atUrl(current, `${request.initiator}/`) : current;
    const tracker = trackerFor(url.hostname, await loadOwners());
    if (list === 'ads') state.ads = (state.ads ?? 0) + 1;
    else {
      const entry = state.trackers[tracker.domain] ?? { company: tracker.company, blocked: 0 };
      entry.blocked += 1;
      state.trackers[tracker.domain] = entry;
    }
    // The request log behind the panel's list and x-ray: host and path, no query.
    state.requests = [{ host: url.hostname, path: url.pathname.slice(0, 60), type: request.type, list, company: tracker.company }, ...(state.requests ?? [])].slice(0, 150);
    count(['blocked', list]);
    count(['companies', tracker.company]);
    if (state.host) count(['sites', registrableDomain(state.host)]);
    if (state.level === 'quiet') setBadge(request.tabId, state);
    return state;
  });
}

const handlers = {
  scheme: ({ dark }) => iconReady.then(() => setScheme(dark)),
  iconScheme: ({ value }) => iconReady.then(() => setIconScheme(value)),
  async stakes({ stakes, page, timeOrigin }, sender) {
    const tabId = sender.tab.id;
    return updateTab(tabId, async (current) => {
      const state = await atUrl(current, sender.tab.url, timeOrigin);
      const isNew = ['password', 'payment', 'otp', 'seed'].some((k) => stakes[k] && !state.stakes[k]);
      state.stakes = { ...state.stakes, ...stakes };
      if (isNew && state.host) {
        if (state.registeredAt === undefined) {
          state.registeredAt = await registrationOf(state.host);
          state.flags = mergeFlags(state.flags.filter((f) => !f.kind.endsWith('domain')), ageFlags(state.registeredAt));
        }
        if (page) {
          state.page = { ...page, formHosts: (page.formHosts ?? []).map(registrableDomain) };
          state.flags = mergeFlags(state.flags, pageFlags(registrableDomain(state.host), state.page, await memory.protectedDomains()));
        }
      }
      return maybeEscalate(tabId, await reassess(tabId, state));
    });
  },

  async fingerprint({ kind, timeOrigin }, sender) {
    const tabId = sender.tab.id;
    return updateTab(tabId, async (current) => {
      const state = await atUrl(current, sender.tab.url, timeOrigin);
      if (state.fingerprinting.includes(kind)) return reassess(tabId, state);
      state.fingerprinting.push(kind);
      if (!state.flags.some((f) => f.kind === 'fingerprinting')) {
        state.flags.push({ kind: 'fingerprinting', severity: 'info', text: 'This page fingerprinted your browser.' });
      }
      return reassess(tabId, state);
    });
  },

  // Autoconsent's content script talks to the worker through this one type:
  // it asks for rules, asks for main-world snippets to run, and reports results.
  async consent({ message, timeOrigin }, sender) {
    const tabId = sender.tab?.id;
    const frameId = sender.frameId ?? 0;
    if (tabId === undefined) return;
    const replyTo = (reply) =>
      chrome.tabs.sendMessage(tabId, { type: 'consentReply', message: reply }, { frameId }).catch(() => {});

    switch (message?.type) {
      case 'init': {
        const paused = (await getShields()).paused.includes(registrableDomain(new URL(sender.tab.url).hostname));
        return replyTo({
          type: 'initResp',
          // The general rule (autoconsent's heuristic) clicks "reject all" on
          // banners no site rule knows; top frame only, by autoconsent's design.
          config: paused ? { ...CONSENT_CONFIG, enabled: false } : { ...CONSENT_CONFIG, heuristicMode: currentGuards().bannerHeuristic === false ? 'off' : 'reject' },
          rules: { autoconsent: [], compact: filterCompactRules(await loadConsentRules(), { url: message.url, mainFrame: frameId === 0 }) },
        });
      }
      case 'eval': {
        // Only autoconsent's own named snippets run, never arbitrary code strings.
        const snippet = evalSnippets[message.snippetId];
        let result = false;
        if (snippet) {
          try {
            const [run] = await chrome.scripting.executeScript({ target: { tabId, frameIds: [frameId] }, world: 'MAIN', func: snippet });
            result = run?.result ?? false;
          } catch {}
        }
        return replyTo({ type: 'evalResp', id: message.id, result });
      }
      case 'autoconsentDone':
      case 'optOutResult':
        if (message.type === 'optOutResult' && message.result) return;
        return updateTab(tabId, async (current) => {
          const state = await atUrl(current, sender.tab.url, frameId === 0 ? timeOrigin : undefined);
          if (message.type === 'autoconsentDone' && !state.consent) count(['banners']);
          state.consent = message.type === 'autoconsentDone'
            ? { cmp: message.cmp, cosmetic: message.isCosmetic, clicks: message.totalClicks }
            : { cmp: message.cmp, failed: true };
          return state;
        });
    }
  },

  // The panel was opened: whatever waited in the Log has been seen.
  seen: () => clearUnread(),

  async panelState({ tabId }) {
    const tab = await getTab(tabId);
    // Chrome's count misses blocks from before the page's commit, which it files
    // under no tab; Scout's own misses any from before its worker was listening.
    const chromes = tab.committedAt ? await blockedSince(tabId, tab.committedAt) : null;
    const named = Object.values(tab.trackers).reduce((n, t) => n + t.blocked, 0);
    const blocked = chromes === null ? null : Math.max(chromes, named);
    return {
      tab,
      blocked,
      receipts: (await getReceipts()).slice(0, 200),
      chrome: await chromeProtection(),
      shields: await getShields(),
      pageRules: await pageRulesSummary(),
      rot: await ruleRot(),
      site: tab.host ? registrableDomain(tab.host) : null,
      trusted: await memory.listTrusted(),
      extensions: auditAll(await chrome.management.getAll().catch(() => []), chrome.runtime.id),
      settings: await publicSettings(),
      spend: await getSpend(),
      nano: await cachedNanoStatus(),
      guards: effectiveGuards(await getShields()),
      research: (await getShields()).research ? await researchStatus() : null,
      update: (await chrome.storage.local.get('update')).update ?? null,
      peek: (await chrome.storage.local.get('peek')).peek ?? null,
      xray: ((await chrome.storage.session.get('xrayTabs')).xrayTabs ?? []).includes(tabId),
      version: chrome.runtime.getManifest().version,
      recording: (await chrome.storage.session.get('recording')).recording ?? null,
      watching: tab.url ? Boolean((await chrome.storage.local.get('watched')).watched?.[tab.url.split('#')[0]]) || (await isSavedPost(tab.originUrl ?? tab.url)) : false,
    };
  },

  saveSettings: ({ changes }) => saveSettings(changes).then(() => publicSettings()),

  async spoilerCheck({ items }, sender) {
    if (!sender.tab || !Array.isArray(items)) return {};
    const { spoilers } = await chrome.storage.local.get('spoilers');
    if (!spoilers?.enabled) return {};
    const clean = items.slice(0, 12).map((i) => ({ id: String(i.id), text: String(i.text).slice(0, 700), titles: (i.titles ?? []).map(String) }));
    const host = new URL(sender.tab.url).hostname;
    const verdicts = await checkSpoilers(clean, spoilers.entries, host);
    const hidden = Object.values(verdicts).filter(Boolean).length;
    if (hidden) {
      updateTab(sender.tab.id, (state) => {
        state.spoilersHidden = (state.spoilersHidden ?? 0) + hidden;
        return state;
      });
    }
    return verdicts;
  },

  // Census: the Reddit content script reports the thread; the panel asks for
  // profile lookups and the Opus analysis.
  async census({ report }, sender) {
    if (!sender.tab) return;
    const keep = {
      level: ['none', 'some', 'notable'].includes(report?.level) ? report.level : 'none',
      notes: (report?.notes ?? []).slice(0, 8).map(String),
      authors: Number(report?.authors) || 0,
      comments: Number(report?.comments) || 0,
      checked: Number(report?.checked) || 0,
      clusters: (report?.clusters ?? []).length,
      thread: { subreddit: report?.thread?.subreddit ? String(report.thread.subreddit).slice(0, 60) : null },
    };
    return updateTab(sender.tab.id, async (current) => {
      const state = await atUrl(current, sender.tab.url);
      state.census = { ...state.census, ...keep };
      return state;
    });
  },

  async censusProfiles({ tabId }) {
    const result = await chrome.tabs.sendMessage(tabId, { type: 'censusProfiles' }, { frameId: 0 });
    if (result?.checked) await addReceipt({ service: 'reddit.com', sent: `${result.checked} public profiles, via your session`, reason: 'You asked Scout to check thread accounts' });
    return result;
  },

  async censusAnalyze({ tabId }) {
    const evidence = await chrome.tabs.sendMessage(tabId, { type: 'censusEvidence' }, { frameId: 0 });
    if (!evidence?.comments?.length) throw new Error('No thread to analyze on this page.');
    const state = await getTab(tabId);
    const analysis = await analyzeThread(evidence, state.host);
    return updateTab(tabId, (s) => {
      if (s.host === state.host) s.census = { ...s.census, analysis };
      return s;
    });
  },

  // Provenance: credentials and metadata for one image, on request.
  async checkImage({ tabId, url }) {
    const pending = { url, tone: 'pending', headline: 'Checking…', lines: [], at: Date.now() };
    const record = (entry) =>
      updateTab(tabId, (s) => {
        s.images = [entry, ...(s.images ?? []).filter((i) => i.url !== url)].slice(0, 5);
        return s;
      });
    await record(pending);
    let entry;
    try {
      let read = await offscreen('readImage', { url });
      let triedOriginal = false;
      const original = read.store ? null : originalUrl(url);
      if (original) {
        const better = await offscreen('readImage', { url: original }).catch(() => null);
        triedOriginal = true;
        if (better?.store || mentionsAi(better?.meta)) read = better;
      }
      entry = { url, ...summarizeProvenance({ ...read, triedOriginal }), at: Date.now() };
      const clash = await clashFor(tabId, url, entry);
      if (clash) entry.contradiction = clash;
      // A QR code's link gets the same checks as a link you right-click.
      for (const code of (read.qr ?? []).slice(0, 2)) {
        if (!/^https?:\/\//i.test(code)) {
          entry.lines = [...entry.lines, `QR code: ${String(code).slice(0, 120)}`];
          continue;
        }
        const { findings } = linkFindings(code, await memory.protectedDomains());
        const hard = findings.some((f) => f.severity === 'hard');
        entry.lines = [...entry.lines, `QR code links to ${code.slice(0, 120)}`, ...findings.map((f) => f.text)];
        if (hard) {
          entry.tone = 'tampered';
          entry.headline = `Careful: this image's QR code leads somewhere suspicious. ${entry.headline}`;
        }
      }
    } catch (error) {
      entry = { url, tone: 'none', headline: "Couldn’t check this image.", lines: [error.message], at: Date.now() };
    }
    await record(entry);
    return entry;
  },

  // Ask Scout: links and selected text, kept per tab as a short list.
  async checkLink({ tabId, url }) {
    const { host, domain, findings } = linkFindings(url, await memory.protectedDomains());
    if (domain && /[a-z]/i.test(domain) && !domain.startsWith('[') && !(await memory.isTrusted(domain))) {
      const registered = await registrationOf(host).catch(() => null);
      for (const f of ageFlags(registered)) findings.push({ severity: f.severity, text: f.text });
    }
    const hard = findings.some((f) => f.severity === 'hard');
    const entry = { kind: 'link', subject: url, tone: hard ? 'bad' : findings.length ? 'mixed' : 'ok', headline: hard ? 'Be careful with this link.' : findings.length ? 'Worth a look before you click.' : 'Nothing wrong found locally.', lines: findings.map((f) => f.text), at: Date.now() };
    return addAsked(tabId, entry);
  },

  async askText({ tabId, text }) {
    const state = await getTab(tabId);
    const result = await askAboutText(String(text), state.host || 'page');
    const headline = result.declined
      ? `The model couldn't assess this (${result.declined}).`
      : { likely_scam: `Likely a scam${result.impersonating ? `, posing as ${result.impersonating}` : ''}.`, unclear: "Can’t tell.", likely_safe: 'Nothing scam-like found.' }[result.verdict];
    const tone = result.verdict === 'likely_scam' ? 'bad' : result.verdict === 'unclear' ? 'mixed' : 'ok';
    return addAsked(tabId, { kind: 'text', subject: String(text).slice(0, 140), tone, headline, lines: result.reasons ?? [], at: Date.now() });
  },

  async finePrint({ tabId }) {
    const state = await getTab(tabId);
    if (!state.host) throw new Error('No page to read.');
    const { links = [] } = (await chrome.tabs.sendMessage(tabId, { type: 'extract', links: true }, { frameId: 0 }).catch(() => ({}))) ?? {};
    const urls = policyLinks(links, state.url);
    if (!urls.length) throw new Error("Couldn’t find a privacy policy or terms link on this page.");
    const found = await readFinePrint(registrableDomain(state.host), urls);
    return updateTab(tabId, (s) => {
      if (s.host === state.host) s.finePrint = found;
      return s;
    });
  },

  async slopCount({ count }, sender) {
    if (!sender.tab) return;
    return updateTab(sender.tab.id, (s) => {
      s.slopHidden = Math.max(0, Number(count) || 0);
      return s;
    });
  },

  async saveShields({ changes }) {
    const next = { ...(await getShields()), ...changes };
    next.slop = Boolean(next.slop);
    next.aiLabels = Boolean(next.aiLabels);
    next.research = Boolean(next.research);
    next.calm = Object.fromEntries(Object.entries(next.calm ?? {}).map(([k, v]) => [String(k).slice(0, 30), Boolean(v)]));
    next.paused = [...new Set((next.paused ?? []).map(String))].slice(0, 500);
    next.mode = MODES[next.mode] ? next.mode : 'balanced';
    // Changing the mode resets what modes set, and leaves your other choices.
    if (changes.mode && !changes.guards) next.guards = keptAcrossModes(next.guards);
    next.guards = Object.fromEntries(
      Object.entries(next.guards ?? {})
        .filter(([k]) => GUARD_KEYS.includes(k))
        .map(([k, v]) => [k, k === 'feedLimit' ? Math.max(0, Math.min(600, Number(v) || 0)) : k === 'toasts' ? (['off', 'first', 'always'].includes(v) ? v : 'first') : Boolean(v)]),
    );
    next.farble = [...new Set((next.farble ?? []).map(String).filter((d) => /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(d)))].slice(0, 200);
    next.everyday = cleanEveryday(next.everyday);
    await chrome.storage.local.set({ shields: next });
    await syncPauseRules(next.paused);
    return next;
  },

  async togglePause({ tabId }) {
    const state = await getTab(tabId);
    if (!state.host) throw new Error('No site to pause.');
    const domain = registrableDomain(state.host);
    const shields = await getShields();
    const paused = shields.paused.includes(domain) ? shields.paused.filter((d) => d !== domain) : [...shields.paused, domain];
    return handlers.saveShields({ changes: { paused } });
  },

  untrustDomain: ({ domain }) => memory.untrust(String(domain)),

  // Fake-shop check. The domain-age lookup leaves the browser, so it runs only
  // once the page already shows at least one warning sign.
  async shop({ facts, timeOrigin }, sender) {
    if (!sender.tab || !facts?.isShop) return;
    const str = (v, n) => String(v ?? '').slice(0, n);
    const clean = {
      isShop: true,
      title: str(facts.title, 200),
      brand: str(facts.brand, 60),
      scripts: str(facts.scripts, 400_000),
      metas: { gsv: [facts.metas?.gsv ?? []].flat().slice(0, 3).map((v) => str(v, 100)), fbdv: [facts.metas?.fbdv ?? []].flat().slice(0, 3).map((v) => str(v, 100)) },
      imageHosts: Object.fromEntries(Object.entries(facts.imageHosts ?? {}).slice(0, 30).map(([h, n]) => [str(h, 120), Math.min(Number(n) || 0, 500)])),
      legalLinks: Number(facts.legalLinks) || 0,
      contact: Boolean(facts.contact),
      seals: (facts.seals ?? []).slice(0, 10).map((s) => ({ name: String(s.name).slice(0, 40), linked: Boolean(s.linked) })),
      text: String(facts.text ?? '').slice(0, 20000),
      discounts: (facts.discounts ?? []).slice(0, 200).map(Number).filter(Number.isFinite),
    };
    const tabId = sender.tab.id;
    return updateTab(tabId, async (current) => {
      const state = await atUrl(current, sender.tab.url, timeOrigin);
      const trusted = state.host ? await memory.isTrusted(registrableDomain(state.host)) : false;
      const local = shopFlags(clean, null);
      const extras = state.host ? await shopExtras({ host: state.host, facts: clean, suspicious: local.length > 0, trusted, stack: () => stackOf(tabId, registrableDomain(state.host)) }).catch(() => ({ extra: [], flags: [] })) : { extra: [], flags: [] };
      let flags = shopFlags(clean, null, extras.extra);
      if (flags.length && state.host && !trusted) {
        state.registeredAt ??= await registrationOf(state.host);
        flags = shopFlags(clean, state.registeredAt ? ageInDays(state.registeredAt) : null, extras.extra);
      }
      flags.push(...extras.flags);
      state.flags = mergeFlags(state.flags.filter((f) => !/^(shop:|fake-shop)/.test(f.kind)), flags);
      const caught = flags.find((f) => f.severity === 'hard');
      if (caught && state.host && !trusted) markFlagged(registrableDomain(state.host), caught.kind === 'fake-shop' ? 'fake-shop pattern' : caught.text).catch(() => {});
      if (state.host) rememberShop(tabId, { host: state.host, brand: clean.brand, signs: flags.filter((f) => f.severity !== 'info').length }).catch(() => {});
      return reassess(tabId, state);
    });
  },

  async calmCount({ counts }, sender) {
    if (!sender.tab) return;
    return updateTab(sender.tab.id, (s) => {
      const hidden = Object.fromEntries(
        Object.entries(counts?.hidden ?? {})
          .filter(([k, n]) => /^[a-zA-Z][\w-]{0,30}$/.test(k) && Number(n) > 0)
          .slice(0, 30)
          .map(([k, n]) => [k, Math.min(Number(n), 9999)]),
      );
      s.calm = { folded: Number(counts?.folded) || 0, aiFolded: Number(counts?.aiFolded) || 0, paused: Number(counts?.paused) || 0, hidden };
      return s;
    });
  },

  refreshPageRules: () => refreshPageRules(true).then((r) => ({ ok: Boolean(r?.rules), updated: r?.rules?.updated ?? null })),

  getSpoilers: async () => (await chrome.storage.local.get('spoilers')).spoilers ?? { enabled: false, mode: 'ai', entries: [] },

  async saveSpoilers({ spoilers }) {
    const clean = {
      enabled: Boolean(spoilers.enabled),
      mode: spoilers.mode === 'keyword' ? 'keyword' : 'ai',
      entries: (spoilers.entries ?? []).map(normalizeEntry).filter((e) => e.title.length >= 2).slice(0, 200),
    };
    await chrome.storage.local.set({ spoilers: clean });
    return clean;
  },

  // Tier 4: you asked. Reads the page's visible text as well as its fields.
  async investigate({ tabId }) {
    const state = await getTab(tabId);
    if (!state.host) throw new Error('There’s no page here to ask about.');
    const page = await chrome.tabs.sendMessage(tabId, { type: 'extract', deep: true }, { frameId: 0 }).catch(() => state.page ?? {});
    const formHosts = (page.formHosts ?? state.page?.formHosts ?? []).map(registrableDomain);
    const found = await investigate(state, { ...(state.page ?? {}), ...page, formHosts });
    return updateTab(tabId, async (s) => {
      if (s.host !== state.host) return s;
      s.investigation = { verdict: found.result.verdict, summary: found.result.summary, reasons: found.result.reasons, declined: found.result.declined, model: found.model, at: found.at };
      s.flags = mergeFlags(s.flags, found.flags);
      return reassess(tabId, s);
    });
  },

  openChromeSecurity: () => chrome.tabs.create({ url: 'chrome://settings/security' }),

  async trust({ tabId }) {
    const state = await getTab(tabId);
    const registered = state.registeredAt ?? (await registrationOf(state.host));
    await memory.trust(registrableDomain(state.host), registered);
    return updateTab(tabId, (s) => reassess(tabId, { ...s, registeredAt: registered }));
  },

  // From the cover over a fake login: the page's own tab, and nothing else.
  async coverLeave(_, sender) {
    if (!sender.tab) return;
    await chrome.tabs.goBack(sender.tab.id).catch(() => chrome.tabs.update(sender.tab.id, { url: 'chrome://newtab/' }));
  },
  async coverTrust(_, sender) {
    if (!sender.tab || !(await getTab(sender.tab.id)).covered) return false;
    await handlers.trust({ tabId: sender.tab.id });
    return true;
  },

  // What the page's own scripts did there, for the panel to say.
  async sponsorSkipped({ seconds }, sender) {
    if (!sender.tab) return;
    return updateTab(sender.tab.id, (s) => {
      const before = s.skipped?.url === sender.tab.url ? s.skipped.seconds : 0;
      s.skipped = { url: sender.tab.url, seconds: Math.max(0, before + (Number(seconds) || 0)) };
    });
  },
  async pageScores({ title, rt, metacritic, indiewire }, sender) {
    if (!sender.tab) return;
    const str = (v) => (v ? String(v).slice(0, 12) : '');
    return updateTab(sender.tab.id, (s) => void (s.scores = { url: sender.tab.url, title: String(title ?? '').slice(0, 120), rt: str(rt), metacritic: str(metacritic), indiewire: str(indiewire) }));
  },

  async untrust({ tabId }) {
    const state = await getTab(tabId);
    await memory.untrust(registrableDomain(state.host));
    return updateTab(tabId, (s) => reassess(tabId, s));
  },

  async dismiss({ tabId, kind }) {
    await memory.dismiss(kind);
    return updateTab(tabId, (s) => reassess(tabId, s));
  },

  exportMemory: () => memory.exportMemory(),
  importMemory: ({ file }) => memory.importMemory(file),
};

const guardHooks = installGuards({ handlers, mergeFlags, reassess, atUrl, getShields });
installWatch({ handlers });
// After guards and watch: posts on social platforms are watched for their label.
installOrigin({ handlers });
installMoney({ handlers, mergeFlags, reassess, atUrl });
installRot({ getShields });
installKit({ handlers });
// After installGuards: its one-click cite is replaced by research.js's.
installResearch({ handlers });
installTech({ handlers });
installGrab({ handlers });
installRothko({ handlers });
installVideo({ handlers });
installPapers({ handlers });
installSaveImage({ handlers });

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command === 'toggle-xray' && tab?.id) handlers.xray({ tabId: tab.id });
});

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  const handler = handlers[message?.type];
  if (!handler) return false;
  Promise.resolve(handler(message, sender))
    .then((value) => reply({ ok: true, value }))
    .catch((error) => reply({ ok: false, error: String(error) }));
  return true;
});
