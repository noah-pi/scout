// Your settings and today's cloud spend. Local only; the API key never syncs
// and never appears in receipts.
import { MODELS } from '../shared/assessment.js';

// Haiku 5.5 for routine work (quick page checks, spoiler context); Opus 5.5
// for critical reasoning (Investigate, bot-pattern analysis).
export const DEFAULTS = {
  apiKey: '',
  cloud: false,
  quickModel: 'claude-haiku-5-5',
  deepModel: 'claude-opus-5-5',
  dailyCap: 25,
  spoilerCap: 100, // batched spoiler checks per day
  baseURL: '', // for tests; empty means api.anthropic.com
  keyInSession: false, // keep the key only until Chrome closes
  omdbKey: '', // free key from omdbapi.com, for live Rotten Tomatoes and Metacritic scores
  omdbBase: '', // for tests; empty means www.omdbapi.com
  adobeKey: '', // from Adobe, to look up credentials a watermark points to
  wikidataBase: '', // for tests
  wikipediaBase: '', // for tests
  indiewireBase: '', // for tests
};

// Keys kept in a file beside the extension instead of in Settings:
// local-config.json at the extension's root, gitignored so it never leaves
// your machine. See local-config.example.json. A key typed into Settings
// wins over the file's.
let localConfig = null;
export function readLocalConfig() {
  localConfig ??= fetch(chrome.runtime.getURL('local-config.json'))
    .then((r) => (r.ok ? r.json() : {}))
    .then((c) => (c && typeof c === 'object' ? c : {}))
    .catch(() => ({}));
  return localConfig;
}

export async function getSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  const merged = { ...DEFAULTS, ...settings };
  if (merged.keyInSession) merged.apiKey = (await chrome.storage.session.get('apiKey')).apiKey ?? '';
  merged.omdbKeySource = merged.omdbKey ? 'settings' : '';
  if (!merged.omdbKey) {
    const fileKey = String((await readLocalConfig()).omdbKey ?? '').trim().replace(/[^A-Za-z0-9]/g, '').slice(0, 40);
    if (fileKey) Object.assign(merged, { omdbKey: fileKey, omdbKeySource: 'file' });
  }
  return merged;
}

export async function saveSettings(changes) {
  const { settings: stored } = await chrome.storage.local.get('settings');
  // The file's key stays in the file: only a key typed into Settings is stored.
  const current = await getSettings();
  if (current.omdbKeySource === 'file') current.omdbKey = stored?.omdbKey ?? '';
  delete current.omdbKeySource;
  const next = { ...current, ...changes };
  if (!MODELS.includes(next.quickModel)) next.quickModel = DEFAULTS.quickModel;
  if (!MODELS.includes(next.deepModel)) next.deepModel = DEFAULTS.deepModel;
  next.dailyCap = Math.max(0, Math.floor(Number(next.dailyCap) || 0));
  next.spoilerCap = Math.max(0, Math.floor(Number(next.spoilerCap) || 0));
  next.cloud = Boolean(next.cloud);
  next.keyInSession = Boolean(next.keyInSession);
  next.omdbKey = String(next.omdbKey ?? '').trim().replace(/[^A-Za-z0-9]/g, '').slice(0, 40);
  next.adobeKey = String(next.adobeKey ?? '').trim().slice(0, 200);
  if (next.keyInSession) {
    // The key lives in session storage (memory only) and leaves disk.
    await chrome.storage.session.set({ apiKey: next.apiKey });
    next.apiKey = '';
  } else {
    await chrome.storage.session.remove('apiKey');
  }
  await chrome.storage.local.set({ settings: next });
  return next;
}

// What the panel may see: everything except the key itself.
export async function publicSettings() {
  const { apiKey, omdbKey, adobeKey, ...rest } = await getSettings();
  // omdbKeySource ('settings' or 'file') stays in, so the panel can say where the key came from.
  return { ...rest, hasKey: Boolean(apiKey), hasOmdbKey: Boolean(omdbKey), hasAdobeKey: Boolean(adobeKey) };
}

const today = () => new Date().toISOString().slice(0, 10);

export async function getSpend() {
  const { spend } = await chrome.storage.local.get('spend');
  return spend?.date === today() ? { spoilerCalls: 0, ...spend } : { date: today(), calls: 0, spoilerCalls: 0, usd: 0 };
}

// counter: 'calls' (page checks and Investigate) or 'spoilerCalls'.
export async function addSpend(usd, counter = 'calls') {
  const spend = await getSpend();
  await chrome.storage.local.set({ spend: { ...spend, [counter]: spend[counter] + 1, usd: spend.usd + usd } });
}
