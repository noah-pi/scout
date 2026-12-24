// Climbs the ladder for one page: Gemini Nano on the device first (free),
// then a quick Claude check if the page is still in the uncertain middle,
// cloud checks are on, and today's budget allows it. "Investigate" is the
// user-initiated deep check.
import {
  NANO_BRAND_PROMPT, buildEvidence, buildMessageRequest, buildRequest, costOf, nanoFlags, parseVerdict, verdictFlags,
} from '../shared/assessment.js';
import { buildSpoilerRequest, parseSpoilerResults } from '../shared/spoilers.js';
import { buildThreadRequest, parseThreadVerdict } from '../shared/census.js';
import { buildPolicyRequest, parsePolicy } from '../shared/fineprint.js';
import { registrableDomain } from '../shared/tripwire.js';
import { addReceipt } from './store.js';
import { addSpend, getSettings, getSpend } from './settings.js';

let creating = null;

async function ensureOffscreen() {
  const existing = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  if (existing.length) return;
  creating ??= chrome.offscreen
    .createDocument({
      url: 'src/offscreen/offscreen.html',
      reasons: ['DOM_PARSER', 'USER_MEDIA', 'BLOBS'],
      justification: 'Runs model calls (Anthropic SDK, Chrome Prompt API) and records tabs and saves videos you ask Scout to, outside the service worker.',
    })
    .finally(() => (creating = null));
  await creating;
}

export async function offscreen(op, args) {
  await ensureOffscreen();
  const res = await chrome.runtime.sendMessage({ target: 'offscreen', op, args });
  if (!res?.ok) throw Object.assign(new Error(res?.error?.message ?? 'offscreen call failed'), { kind: res?.error?.kind });
  return res.value;
}

export async function nanoStatus() {
  try {
    return await offscreen('nanoAvailability');
  } catch {
    return 'unavailable';
  }
}

async function askNano(state, page) {
  if ((await nanoStatus()) !== 'available') return [];
  const evidence = buildEvidence(state, page);
  const prompt = JSON.stringify({ host: evidence.host, page: evidence.page });
  try {
    const result = await offscreen('nanoPrompt', { ...NANO_BRAND_PROMPT, prompt });
    return nanoFlags(result?.brand ?? null, registrableDomain(state.host));
  } catch {
    return [];
  }
}

async function askClaude(state, page, { deep }) {
  const settings = await getSettings();
  const model = deep ? settings.deepModel : settings.quickModel;
  const evidence = buildEvidence(state, page, { deep });
  const request = buildRequest(model, evidence, { deep });
  const response = await offscreen('claude', { apiKey: settings.apiKey, baseURL: settings.baseURL, request });
  const usd = costOf(model, response.usage);
  await addSpend(usd);
  await addReceipt({
    service: `claude (${model})`,
    sent: `${state.host}: ${Object.keys(evidence.page).length} page fields${deep ? ' + visible text' : ''}`,
    reason: deep ? 'You asked Scout to investigate' : 'Login or payment page with mixed signals',
    usd,
  });
  return parseVerdict(response);
}

// Returns why the quick cloud check can't run now, or null when it can.
export async function cloudBlocker() {
  const settings = await getSettings();
  if (!settings.cloud) return 'cloud checks are off';
  if (!settings.apiKey) return 'no API key';
  if ((await getSpend()).calls >= settings.dailyCap) return `daily cap of ${settings.dailyCap} reached`;
  return null;
}

// Runs tiers 2 and 3 for a page. `apply` merges new flags into the tab's
// state and returns the reassessed state.
export async function escalate(state, page, apply) {
  const fromNano = await askNano(state, page);
  if (fromNano.length) state = await apply(fromNano);
  if (state.escalate !== 'tier3') return;

  const blocked = await cloudBlocker();
  if (blocked) {
    await addReceipt({ service: 'tier3', sent: state.host, reason: `${state.flags.map((f) => f.kind).join(', ')} (skipped: ${blocked})`, dryRun: true });
    return;
  }
  try {
    await apply(verdictFlags(await askClaude(state, page, { deep: false }), 'Claude'));
  } catch (error) {
    await apply([{ kind: 'claude:error', severity: 'info', text: `Cloud check failed: ${error.message}` }]);
  }
}

const SPOILER_TTL = 30 * 86_400_000;

// items: [{ id, text, titles }] from one page. Returns { id: isSpoiler }.
// Without cloud checks, or past the cap, everything stays hidden.
export async function checkSpoilers(items, watchlist, host) {
  const { spoilerCache = {} } = await chrome.storage.local.get('spoilerCache');
  const now = Date.now();
  const verdicts = {};
  const todo = [];
  for (const item of items) {
    const hit = spoilerCache[item.id];
    if (hit && now - hit.at < SPOILER_TTL) verdicts[item.id] = hit.spoiler;
    else todo.push(item);
  }
  if (!todo.length) return verdicts;

  const settings = await getSettings();
  const spend = await getSpend();
  if (!settings.cloud || !settings.apiKey || spend.spoilerCalls >= settings.spoilerCap) {
    for (const item of todo) verdicts[item.id] = true;
    return verdicts;
  }

  const model = settings.quickModel;
  const request = buildSpoilerRequest(model, todo, watchlist);
  let fresh;
  try {
    const response = await offscreen('claude', { apiKey: settings.apiKey, baseURL: settings.baseURL, request });
    const usd = costOf(model, response.usage);
    await addSpend(usd, 'spoilerCalls');
    const shows = [...new Set(todo.flatMap((i) => i.titles))].join(', ');
    await addReceipt({ service: `claude (${model})`, sent: `${host}: ${todo.length} passage${todo.length === 1 ? '' : 's'} mentioning ${shows}`, reason: 'Spoiler shield', usd });
    fresh = parseSpoilerResults(response, todo.map((i) => i.id));
  } catch {
    fresh = Object.fromEntries(todo.map((i) => [i.id, true]));
  }

  // Keep the cache bounded: drop expired entries, then the oldest.
  const next = { ...spoilerCache };
  for (const [id, spoiler] of Object.entries(fresh)) next[id] = { spoiler, at: now };
  const kept = Object.entries(next).filter(([, v]) => now - v.at < SPOILER_TTL).sort((a, b) => b[1].at - a[1].at).slice(0, 5000);
  await chrome.storage.local.set({ spoilerCache: Object.fromEntries(kept) });
  return { ...verdicts, ...fresh };
}

// Census: the thread pattern, judged by the critical-reasoning model.
export async function analyzeThread(evidence, host) {
  const settings = await getSettings();
  if (!settings.apiKey) throw new Error('Add an API key in Settings first.');
  const model = settings.deepModel;
  const response = await offscreen('claude', { apiKey: settings.apiKey, baseURL: settings.baseURL, request: buildThreadRequest(model, evidence) });
  const usd = costOf(model, response.usage);
  await addSpend(usd);
  await addReceipt({ service: `claude (${model})`, sent: `${host}: ${evidence.comments.length} comments, authors pseudonymized`, reason: 'You asked Scout to analyze the thread', usd });
  return { ...parseThreadVerdict(response), model, at: Date.now() };
}

async function needKey() {
  const settings = await getSettings();
  if (!settings.apiKey) throw new Error('Add an API key in Settings first.');
  return settings;
}

async function call(settings, model, request, receipt) {
  const response = await offscreen('claude', { apiKey: settings.apiKey, baseURL: settings.baseURL, request });
  const usd = costOf(model, response.usage);
  await addSpend(usd);
  await addReceipt({ ...receipt, service: `claude (${model})`, usd });
  return response;
}

// Fine print: fetch the policy pages and pull out what matters.
export async function readFinePrint(site, urls) {
  const settings = await needKey();
  const docs = [];
  for (const url of urls) {
    const doc = await offscreen('fetchText', { url }).catch(() => null);
    if (doc?.text?.length > 200) docs.push(doc);
  }
  if (!docs.length) throw new Error("Couldn't load this site's privacy policy or terms.");
  await addReceipt({ service: new URL(docs[0].url).hostname, sent: `fetched ${docs.length} policy page${docs.length > 1 ? 's' : ''}, no cookies`, reason: 'Fine print' });
  const model = settings.quickModel;
  const response = await call(settings, model, buildPolicyRequest(model, site, docs), {
    sent: `${site}: ${docs.map((d) => new URL(d.url).pathname).join(', ')} (${Math.round(docs.reduce((n, d) => n + d.text.length, 0) / 1000)}k chars)`,
    reason: 'You asked Scout to read the fine print',
  });
  return { ...parsePolicy(response, docs), sources: docs.map((d) => d.url), model, at: Date.now() };
}

// Ask Scout about selected text: is this message a scam?
export async function askAboutText(text, host) {
  const settings = await needKey();
  const model = settings.quickModel;
  const response = await call(settings, model, buildMessageRequest(model, text), {
    sent: `${host}: ${Math.min(text.length, 4000)} characters you selected`,
    reason: 'You asked whether a message is a scam',
  });
  return parseVerdict(response);
}

export async function investigate(state, page) {
  const settings = await getSettings();
  if (!settings.apiKey) throw new Error('Add an API key in Settings first.');
  const result = await askClaude(state, page, { deep: true });
  return { result, flags: verdictFlags(result, 'Claude'), model: settings.deepModel, at: Date.now() };
}
