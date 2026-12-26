// Provenance beyond one image: what platforms say about posts, a check of
// every file on a page, watermark recovery, and a history of labels on posts
// you saved.
import { claimChange, claimLine, claimsInHtml, cleanClaim, contradiction, mergeClaims, postKey, postOfUrl, DATA_PLATFORMS } from '../shared/platformlabels.js';
import { mentionsAi, shortLabel, summarizeProvenance } from '../shared/provenance.js';
import { TRUSTMARK_HOST, TRUSTMARK_MODELS } from '../shared/trustmark.js';
import { addReceipt, getTab, updateTab } from './store.js';
import { logActivity } from './activity.js';
import { notify } from './alerts.js';
import { offscreen } from './escalate.js';
import { getSettings } from './settings.js';

const DAY = 86_400_000;
const KEEP_DAYS = 90;
const MAX_POSTS = 100;
// For tests, which serve Adobe and its models locally.
const testBase = async (key, real) => (await chrome.storage.local.get(key))[key] || real;

// ---- Label history ----------------------------------------------------------
// { [post key]: { platform, id, url, title, addedAt, until, checkedAt, error, states: [{ at, claim, via }] } }

let writing = Promise.resolve();
function editPosts(fn) {
  const next = writing.then(async () => {
    const { savedPosts = {} } = await chrome.storage.local.get('savedPosts');
    const value = await fn(savedPosts);
    await chrome.storage.local.set({ savedPosts });
    return value;
  });
  writing = next.catch(() => {});
  return next;
}

export const savedPostFor = (url) => {
  const post = postOfUrl(url);
  return post && DATA_PLATFORMS.has(post.platform) ? post : null;
};
export async function isSavedPost(url) {
  const post = savedPostFor(url);
  return Boolean(post && (await chrome.storage.local.get('savedPosts')).savedPosts?.[postKey(post)]);
}

// Records what a post says now. Only readings that found the post count: a
// page that wouldn't load is no evidence that a label is gone.
function record(entry, claim, via) {
  const last = entry.states.at(-1);
  entry.checkedAt = Date.now();
  entry.error = null;
  if (!last) {
    entry.states.push({ at: Date.now(), claim, via });
    return;
  }
  const change = claimChange(last.claim, claim);
  if (!change) return;
  entry.states = [...entry.states, { at: Date.now(), claim, via, change }].slice(-30);
  logActivity({ kind: 'edit', host: new URL(entry.url).hostname, text: `A ${entry.platform} post you saved: ${change} “${entry.title.slice(0, 70)}”` });
  notify({ kind: 'label', title: `A ${entry.platform} post you saved changed its label`, message: `${entry.title.slice(0, 90)}\n${change}`, context: entry.platform });
}

const summary = (posts) => Object.values(posts).sort((a, b) => b.addedAt - a.addedAt).map((p) => ({ ...p, now: claimLine(p.states.at(-1)?.claim), key: postKey(p) }));

async function savePost({ url, title, claim }) {
  const post = savedPostFor(url);
  return editPosts((posts) => {
    const key = postKey(post);
    if (!posts[key] && Object.keys(posts).length >= MAX_POSTS) throw new Error(`Scout keeps up to ${MAX_POSTS} saved posts. Stop watching one first.`);
    const now = Date.now();
    posts[key] ??= { ...post, url, title: title || url, addedAt: now, until: now + KEEP_DAYS * DAY, checkedAt: null, error: null, states: [] };
    if (claim) record(posts[key], claim, 'visit');
    return true;
  });
}

let checking = null;
const checkPosts = (force) => (checking ??= runCheck(force).finally(() => (checking = null)));

// Once a day, each saved post's page is fetched without cookies and its label
// read from the page's data. Sites that show strangers a login wall are
// checked only when you open the post yourself.
async function runCheck(force) {
  const { savedPosts = {} } = await chrome.storage.local.get('savedPosts');
  const due = Object.entries(savedPosts).filter(([, p]) => Date.now() < p.until && (force || Date.now() - (p.checkedAt ?? 0) > 20 * 3_600_000));
  for (const [i, [key, post]] of due.entries()) {
    if (i) await new Promise((r) => setTimeout(r, 1500));
    let claim = null;
    try {
      const res = await fetch(post.url, { credentials: 'omit', cache: 'no-store' });
      if (res.ok) claim = claimsInHtml(await res.text(), post.platform).find((c) => c.id === post.id) ?? null;
    } catch {}
    await editPosts((posts) => {
      if (!posts[key]) return;
      if (claim) record(posts[key], claim, 'daily');
      else posts[key].error = `${post.platform} didn’t show the post to a visitor who isn’t signed in, so Scout checks it when you open it.`;
    });
  }
  if (due.length) await addReceipt({ service: 'the platforms of posts you saved', sent: `nothing (fetched ${due.length} ${due.length === 1 ? 'post' : 'posts'} without cookies)`, reason: 'Daily label check for saved posts' });
}

// ---- Whole-page check -------------------------------------------------------

async function pool(items, size, work) {
  const queue = [...items.entries()];
  const out = Array(items.length);
  await Promise.all(Array.from({ length: size }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) out[next[0]] = await work(next[1]);
  }));
  return out;
}

export async function checkPage({ tabId }) {
  const tab = await chrome.tabs.get(tabId);
  if (!/^https?:/.test(tab.url ?? '')) throw new Error('Only web pages can be checked.');
  await chrome.scripting.executeScript({ target: { tabId }, files: ['dist/pagecheck.js'] });
  const { items, total, streamed } = await chrome.tabs.sendMessage(tabId, { type: 'pageCheckList' }, { frameId: 0 });
  let failed = 0;
  const read = await pool(items, 4, async (item) => {
    try {
      const file = await offscreen('readMedia', { url: item.url, kind: item.kind });
      if (file.unverified) return { ...item, tone: 'credentials', headline: 'Has Content Credentials, in a video too large for Scout to verify.', lines: [] };
      if (!file.store && !mentionsAi(file.meta)) return null;
      const said = summarizeProvenance({ ...file, kind: item.kind });
      if (said.tone === 'none') return null;
      return { ...item, ...said, contradiction: contradiction(said, item.post) ?? said.contradiction ?? null };
    } catch {
      failed++;
      return null;
    }
  });
  const found = read.filter(Boolean).map((f) => ({ ...f, short: shortLabel(f) }));
  await addReceipt({ service: new URL(tab.url).hostname, sent: `nothing (fetched ${items.length} of the page's own images and videos again)`, reason: 'You asked Scout to check every image' });
  const result = { url: tab.url, at: Date.now(), checked: items.length - failed, total, streamed, failed, found: found.slice(0, 40).map(({ url, kind, tone, headline, lines, contradiction: clash }) => ({ url, kind, tone, headline, lines, contradiction: clash })) };
  await updateTab(tabId, (s) => {
    s.pageCheck = result;
    return s;
  });
  await chrome.tabs.sendMessage(tabId, { type: 'pageCheckMark', found: found.map(({ url, tone, short, headline, contradiction: clash }) => ({ url, tone, short, headline: clash ?? headline, contradiction: Boolean(clash) })) }, { frameId: 0 }).catch(() => {});
  logActivity({ kind: 'provenance', host: new URL(tab.url).hostname, text: `Checked ${result.checked} images and videos for Content Credentials; ${found.length} had something to say.` });
  return result;
}

// Which post a checked image belongs to, so the two can be compared.
export async function clashFor(tabId, url, said) {
  const post = await chrome.tabs.sendMessage(tabId, { type: 'postForImage', url }, { frameId: 0 }).catch(() => null);
  return contradiction(said, post) ?? said.contradiction ?? null;
}

// ---- Watermark recovery -----------------------------------------------------

export async function findWatermark({ tabId, url }) {
  const settings = await getSettings();
  const mark = await offscreen('readWatermark', { url, models: await testBase('trustmarkModels', TRUSTMARK_MODELS), host: await testBase('trustmarkHost', TRUSTMARK_HOST) });
  let result;
  if (!mark) result = { tone: 'none', headline: 'No TrustMark watermark found.', lines: ['Pictures made outside Adobe’s apps rarely carry one, and heavy cropping can destroy it. Digimarc’s and Google’s watermarks need their own readers.'] };
  else {
    result = {
      tone: 'credentials',
      headline: 'A TrustMark watermark is hidden in this picture.',
      lines: ['It is the kind Adobe’s apps add when they sign a file, so the picture probably had Content Credentials that were stripped.'],
      watermark: mark.value,
    };
    if (settings.adobeKey) {
      try {
        const back = await offscreen('recoverCredentials', { url, mark, key: settings.adobeKey, matchBase: await testBase('adobeMatchBase', 'https://cai-msb.adobe.io/sbapi'), manifestBase: await testBase('adobeManifestBase', 'https://cai-manifests.adobe.com') });
        await addReceipt({ service: 'Adobe', sent: 'a 512-pixel copy of the image and its watermark', reason: 'You asked Scout to recover stripped credentials' });
        if (back?.store) result = { ...result, ...recovered(back.store) };
        else result.lines.push(back ? 'Adobe sent the credentials, but Scout couldn’t read them.' : 'Adobe has no credentials on file for it.');
      } catch (error) {
        result.lines.push(error.message);
      }
    } else result.lines.push('To see the original credentials, check the picture at Adobe’s inspect page, or add an Adobe key under Settings → AI and keys.');
  }
  await updateTab(tabId, (s) => {
    s.images = (s.images ?? []).map((i) => (i.url === url ? { ...i, recovery: result } : i));
    return s;
  });
  return result;
}

// A recovered credential describes the original file, so it can't match this
// copy byte for byte. Its own signature still counts; the picture match is
// Adobe's.
export function recovered(store) {
  const about = (codes) => (codes ?? []).filter((c) => !/^assertion\.(dataHash|bmffHash|boxesHash|collectionHash)\./.test(c.code));
  const results = store.validation_results;
  const own = {
    ...store,
    validation_status: about(store.validation_status),
    ...(results ? { validation_results: { ...results, activeManifest: { ...results.activeManifest, failure: about(results.activeManifest?.failure) } } } : {}),
  };
  if (!own.validation_status.length && !own.validation_results?.activeManifest?.failure?.length) own.validation_state = 'Valid';
  const said = summarizeProvenance({ store: own });
  return { tone: said.tone, headline: `Recovered: ${said.headline}`, lines: [...said.lines, 'Adobe matched this picture to those credentials by its watermark and look. This copy may have been edited since.'] };
}

export function installOrigin({ handlers }) {
  const { watchStory, unwatchStory, checkWatched, saveEvidence } = handlers;
  Object.assign(handlers, {
    checkPage,
    findWatermark,

    // What the page's posts say, as origin.js read them.
    async originClaims({ claims, url }, sender) {
      if (!sender.tab || sender.frameId || !Array.isArray(claims)) return;
      const clean = claims.slice(0, 60).map(cleanClaim).filter(Boolean);
      await updateTab(sender.tab.id, (s) => {
        s.origin = mergeClaims(s.origin ?? [], clean).slice(-80);
        s.originUrl = String(url).slice(0, 500);
        return s;
      });
      const { savedPosts = {} } = await chrome.storage.local.get('savedPosts');
      const saved = clean.filter((c) => savedPosts[postKey(c)]);
      if (saved.length)
        await editPosts((posts) => {
          for (const c of saved) if (posts[postKey(c)]) record(posts[postKey(c)], c, 'visit');
        });
    },

    // A post is watched for its label; anything else for its words.
    async watchStory(args) {
      const tab = args.tabId ? await chrome.tabs.get(args.tabId).catch(() => null) : null;
      const url = args.url ?? tab?.url;
      const post = savedPostFor(url);
      if (!post) return watchStory(args);
      const claim = args.tabId ? ((await getTab(args.tabId)).origin ?? []).find((c) => postKey(c) === postKey(post)) : null;
      await savePost({ url, title: tab?.title, claim });
      return handlers.getWatched();
    },
    async unwatchStory({ url }) {
      const post = savedPostFor(url);
      if (!post) return unwatchStory({ url });
      await editPosts((posts) => void delete posts[postKey(post)]);
      return handlers.getWatched();
    },
    async checkWatched(args) {
      await checkPosts(Boolean(args?.force)).catch(() => {});
      return checkWatched(args);
    },
    async saveEvidence(args) {
      const out = await saveEvidence(args);
      // Saving evidence of a post also starts its label history.
      const { url } = await chrome.tabs.get(args.tabId);
      if (savedPostFor(url)) await handlers.watchStory({ tabId: args.tabId }).catch(() => {});
      return out;
    },
    getSavedPosts: async () => summary((await chrome.storage.local.get('savedPosts')).savedPosts ?? {}),
  });

  chrome.alarms.get('label-check').then((a) => a || chrome.alarms.create('label-check', { periodInMinutes: 24 * 60, delayInMinutes: 11 }));
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === 'label-check') checkPosts(false).catch(() => {});
  });
}
