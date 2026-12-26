// Save a video. The worker's part: noticing the streams a page loads, handing
// a save to the offscreen document (src/offscreen/video-entry.js) or, for
// YouTube and anything Scout can't read itself, to the helper on your Mac
// (helper/), and telling the page how it's going.
//
// Every save's details travel with its messages or sit in session storage,
// so the worker can stop and restart in the middle of one.
import { addReceipt } from './store.js';
import { offscreen } from './escalate.js';
import { logActivity } from './activity.js';
import { downloadOwn } from './guards.js';
import { isInView } from './alerts.js';
import { helperSave, helperState } from '../shared/helper.js';
import { findVideos } from '../shared/videofind.js';
import { manifestKind, videoName, youtubeUrl } from '../shared/video.js';

const RULE_BASE = 950_000;

// ---- Streams a tab has loaded ---------------------------------------------------

// One change at a time, so two playlists arriving together both stick.
let writing = Promise.resolve();
const change = (key, fn) =>
  (writing = writing.catch(() => {}).then(async () => {
    const next = fn((await chrome.storage.session.get(key))[key]);
    if (next === undefined) await chrome.storage.session.remove(key);
    else await chrome.storage.session.set({ [key]: next });
    return next;
  }));
const read = async (key) => (await chrome.storage.session.get(key))[key];

const streamsKey = (tabId) => `streams:${tabId}`;
function watchStreams() {
  chrome.webRequest?.onResponseStarted.addListener(
    ({ tabId, url, statusCode, responseHeaders }) => {
      if (tabId < 0 || statusCode >= 400) return;
      const type = responseHeaders?.find((h) => h.name.toLowerCase() === 'content-type')?.value ?? '';
      if (!manifestKind(url, type)) return;
      change(streamsKey(tabId), (list = []) => [...list.filter((u) => u !== url), url].slice(-40));
    },
    { urls: ['http://*/*', 'https://*/*'], types: ['xmlhttprequest', 'media', 'other'] },
    ['responseHeaders'],
  );
  chrome.webNavigation.onCommitted.addListener(({ tabId, frameId }) => frameId === 0 && change(streamsKey(tabId), () => undefined));
  chrome.tabs.onRemoved.addListener((tabId) => change(streamsKey(tabId), () => undefined));
}

// ---- Saves under way --------------------------------------------------------------

const jobKey = (job) => `video:${job}`;
const setJob = (job, more) => change(jobKey(job), (was) => ({ ...was, ...more }));
const newJob = () => `v${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

// Says it on the page, by the video. If the page can't show it (tools on the
// page are off, or it's gone), or you've looked away by the time it ends,
// Chrome's own notification says how it ended.
async function tell(job, state) {
  const info = await read(jobKey(job));
  if (!info) return;
  const shown = await chrome.tabs.sendMessage(info.tabId, { type: 'videoJob', job, ...state }, { frameId: 0 }).catch(() => false);
  if (!/^(saved|failed)$/.test(state.phase) || (shown && (await isInView(info.tabId)))) return;
  chrome.notifications.create(`scout-video-${job}`, { type: 'basic', iconUrl: chrome.runtime.getURL('icons/icon-128.png'), title: state.phase === 'saved' ? 'Video saved' : 'Video not saved', message: String(state.text).slice(0, 240) });
}

// The Referer a video server expects: the page's own site, never the page.
const ruleIds = async () => (await chrome.declarativeNetRequest.getSessionRules()).filter((r) => r.id >= RULE_BASE && r.id < RULE_BASE + 1000);
async function allowHost(job, host) {
  const info = await read(jobKey(job));
  if (!info) throw new Error('No such save.');
  const taken = new Set((await ruleIds()).map((r) => r.id));
  let id = RULE_BASE + Math.floor(Math.random() * 1000);
  while (taken.has(id)) id = RULE_BASE + ((id - RULE_BASE + 1) % 1000);
  await chrome.declarativeNetRequest.updateSessionRules({
    addRules: [{
      id,
      priority: 5,
      action: { type: 'modifyHeaders', requestHeaders: [{ header: 'referer', operation: 'set', value: `${new URL(info.frame).origin}/` }] },
      condition: { initiatorDomains: [chrome.runtime.id], requestDomains: [host.replace(/:\d+$/, '')], resourceTypes: ['xmlhttprequest'] },
    }],
  });
  await change(jobKey(job), (was) => was && { ...was, rules: [...(was.rules ?? []), id] });
}

async function finish(job) {
  const info = await read(jobKey(job));
  if (info?.rules?.length) await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: info.rules }).catch(() => {});
  await change(jobKey(job), () => undefined);
}

// ---- The helper on your Mac ---------------------------------------------------------

const running = new Map(); // job -> cancel. An open connection keeps the worker awake.
function recordHelper(url, cookies) {
  addReceipt({ service: new URL(url).hostname, sent: `a request for one video, from yt-dlp on your Mac${cookies ? ', with your sign-in for that site' : ''}`, reason: 'You asked Scout to save a video' });
}
function logSaved(page, file) {
  logActivity({ kind: 'video', host: new URL(page).hostname, text: `Saved a video from ${page} as ${file}.` });
}
async function startHelper(job, url, cookies = false) {
  const { page } = await read(jobKey(job));
  running.set(job, helperSave({ url, cookies }, async (state) => {
    if (state.phase === 'saved') logSaved(page, state.file);
    await tell(job, state);
    if (!/^(saved|failed)$/.test(state.phase)) return;
    running.delete(job);
    await finish(job);
  }));
  recordHelper(url, cookies);
}

const setupPage = (url) => chrome.tabs.create({ url: chrome.runtime.getURL(`src/video/setup.html#${encodeURIComponent(url)}`) });

// Hands the address to the helper, or shows how to set it up.
async function viaHelper(job, url, cookies) {
  if ((await helperState()).ready) {
    await startHelper(job, url, cookies);
    return { job, helper: true };
  }
  await finish(job);
  await setupPage(url);
  return { setup: true };
}

// ---- Saving ----------------------------------------------------------------------

// The video you'd mean: one that's playing with sound, then playing, then the
// one taking up the most of the window. Little decorative loops come last.
export function mainVideo(videos) {
  const real = videos.filter((v) => v.area > 20_000 || v.playing);
  const score = (v) => (v.playing && v.sound ? 4 : 0) + (v.playing && v.duration > 10 ? 2 : 0) + (v.seen > 0 ? 1 : 0);
  return [...real].sort((a, b) => score(b) - score(a) || b.seen - a.seen || b.area - a.area)[0] ?? null;
}

async function videosIn(tabId) {
  const frames = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: findVideos });
  // A player inside another site's frame still belongs to the page around it.
  return frames.flatMap((f) => (f.result ?? []).map((v) => ({ ...v, framed: f.frameId !== 0 })));
}

const clean = (v) => ({
  src: v.src ? String(v.src) : null,
  sources: (v.sources ?? []).map(String).slice(0, 20),
  site: (v.site ?? []).map(String).slice(0, 4),
  poster: String(v.poster ?? ''),
  duration: Number(v.duration) || 0,
  live: Boolean(v.live),
});

async function save({ tabId, video }) {
  const tab = await chrome.tabs.get(tabId);
  if (!/^https?:/.test(tab.url ?? '')) throw new Error('Scout saves videos from web pages only.');
  const v = video ?? mainVideo(await videosIn(tabId));
  const youtube = youtubeUrl(v?.frame ?? tab.url) ?? youtubeUrl(tab.url);
  if (!v && !youtube) throw new Error('Scout doesn’t see a video on this page. If it’s there, press play and try again.');
  const page = v && !v.framed ? v.page : tab.url;
  const title = (v && !v.framed && v.title) || tab.title || '';
  if (v?.isProtected) throw new Error('This video is protected (DRM), so it can’t be saved.');
  const job = newJob();
  await setJob(job, { tabId, page, frame: v?.frame ?? tab.url, title, at: Date.now() });
  if (youtube) return viaHelper(job, youtube, false);
  try {
    const streams = [...new Set([...(v.streams ?? []), ...((await read(streamsKey(tabId))) ?? [])])];
    const at = new Date();
    await offscreen('videoStart', { job, video: clean(v), streams, tags: { title, comment: `Saved by Scout from ${page} on ${at.toISOString().slice(0, 10)}`, date: at.toISOString() } });
    addReceipt({ service: new URL(v.frame).hostname, sent: 'a request for the video’s own file', reason: 'You asked Scout to save a video' });
    return { job };
  } catch (error) {
    // Not one Scout can read from the page. yt-dlp knows many more sites.
    if (/^(notfound|http|format)$/.test(error.kind) && (await helperState()).ready) return viaHelper(job, v.framed ? v.frame : page, false);
    await finish(job);
    throw error;
  }
}

const fromOffscreen = (sender) => sender.url === chrome.runtime.getURL('src/offscreen/offscreen.html');

export function installVideo({ handlers }) {
  watchStreams();
  Object.assign(handlers, {
    // From the panel (tabId) or from the chip on the page (video).
    videoSave: ({ tabId, video }, sender) => save({ tabId: sender.tab && !sender.url?.startsWith(chrome.runtime.getURL('')) ? sender.tab.id : tabId, video }),
    async videoSignedIn({ url }, sender) {
      const page = youtubeUrl(url) ?? url;
      const job = newJob();
      await setJob(job, { tabId: sender.tab.id, page, frame: page, title: '', at: Date.now() });
      return viaHelper(job, page, true);
    },
    // The setup page saves by itself (src/shared/helper.js says why) and
    // reports here for the Log.
    async videoFromSetup({ url, file }, sender) {
      if (!sender.url?.startsWith(chrome.runtime.getURL('src/video/'))) throw new Error('Not the setup page.');
      if (file) logSaved(url, file);
      else recordHelper(url, false);
      return true;
    },
    async videoCancel({ job }) {
      if (running.has(job)) {
        running.get(job)();
        running.delete(job);
        return finish(job);
      }
      return offscreen('videoCancel', { job });
    },
    async videoHost({ job, host }, sender) {
      if (!fromOffscreen(sender)) throw new Error('Not from Scout.');
      await allowHost(job, host);
      return true;
    },
    videoProgress: ({ job, part, bytes }, sender) => fromOffscreen(sender) && tell(job, { phase: 'saving', part, bytes }),
    async videoReady({ job, url, ext, size, duration, height }, sender) {
      if (!fromOffscreen(sender)) throw new Error('Not from Scout.');
      const info = await read(jobKey(job));
      if (!info) return offscreen('videoClear', { job });
      const name = videoName({ title: info.title, url: info.page, ext });
      const id = await downloadOwn(url, name);
      await change('videoFiles', (files = {}) => ({ ...files, [id]: { job, name, size, duration, height } }));
      const [item] = await chrome.downloads.search({ id });
      if (item && item.state !== 'in_progress') await landed(id, item.state);
      return true;
    },
    async videoFailed({ job, cancelled, kind, error }, sender) {
      if (!fromOffscreen(sender)) throw new Error('Not from Scout.');
      const info = await read(jobKey(job));
      if (!info) return true;
      if (cancelled) return finish(job);
      if (/^(http|format|unknown|short)$/.test(kind) && (await helperState()).ready) {
        await startHelper(job, info.page);
        return true;
      }
      await tell(job, { phase: 'failed', kind, text: error });
      return finish(job);
    },
  });

  // Chrome has copied the file into Downloads (or couldn't).
  async function landed(id, state) {
    let file;
    await change('videoFiles', (files = {}) => ((file = files[id]), delete files[id], files));
    if (!file) return;
    const info = await read(jobKey(file.job));
    await offscreen('videoClear', { job: file.job }).catch(() => {});
    if (state === 'complete') {
      const [item] = await chrome.downloads.search({ id });
      const name = item?.filename ? `Scout videos/${item.filename.split(/[\\/]/).pop()}` : file.name;
      if (info) logSaved(info.page, name);
      await tell(file.job, { phase: 'saved', text: `Saved to Downloads/${name}`, height: file.height });
    } else await tell(file.job, { phase: 'failed', kind: 'disk', text: 'Chrome couldn’t write the file to Downloads.' });
    await finish(file.job);
  }
  chrome.downloads.onChanged.addListener(({ id, state }) => state && state.current !== 'in_progress' && landed(id, state.current));
}
