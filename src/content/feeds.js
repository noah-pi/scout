// Feed sites. Bundled to dist/feeds.js. Three guards:
// - Feed limit: time on a feed site is counted while its tab is in front of
//   you; past your daily limit the page dims behind a note you can wave off
//   for five minutes or answer by leaving.
// - Sponsor reads (YouTube): skipped, see sponsorskip.js. On by default.
// - Honest titles (YouTube): video titles are replaced by DeArrow's
//   crowd-sourced, de-clickbaited ones where they exist. The original stays
//   in the tooltip.
import { effectiveGuards } from '../shared/modes.js';
import { TOOL_CSS } from './dom.js';
import { skipSponsors } from './sponsorskip.js';

if (window.top === window) {
  const send = (message) => chrome.runtime.sendMessage(message).then((r) => r?.value).catch(() => null);
  const NAMES = { 'youtube.com': 'YouTube', 'x.com': 'X', 'twitter.com': 'X', 'instagram.com': 'Instagram', 'facebook.com': 'Facebook', 'tiktok.com': 'TikTok', 'reddit.com': 'Reddit', 'threads.net': 'Threads', 'threads.com': 'Threads', 'linkedin.com': 'LinkedIn', 'bsky.app': 'Bluesky' };
  const site = Object.keys(NAMES).find((d) => location.hostname === d || location.hostname.endsWith(`.${d}`));

  // ---- Feed limit ---------------------------------------------------------
  let veil = null;
  function showVeil(total, limit) {
    if (veil?.isConnected) return;
    veil = document.createElement('scout-veil');
    veil.style.cssText = 'all: initial; position: fixed; inset: 0; z-index: 2147483646;';
    const root = veil.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>${TOOL_CSS}
      .back { position: fixed; inset: 0; display: grid; place-items: center; background: color-mix(in srgb, var(--paper) 72%, transparent); -webkit-backdrop-filter: blur(8px) saturate(.6); backdrop-filter: blur(8px) saturate(.6); }
      .card { position: static; width: min(380px, calc(100vw - 32px)); padding: 20px; }
      h2 { margin: 0 0 6px; font-size: 20px; line-height: 26px; font-weight: 600; letter-spacing: -.2px; }
      p { margin: 0 0 16px; color: var(--quiet); }
      .row { display: flex; justify-content: flex-end; gap: 8px; }
    </style>
    <div class="back"><div class="card">
      <h2>${Math.round(total / 60)} minutes on ${NAMES[site]} today</h2>
      <p>You asked Scout to stop you at ${limit / 60} minutes a day.</p>
      <div class="row"><button class="more" type="button">Five more minutes</button><button class="leave primary" type="button">Leave</button></div>
    </div></div>`;
    root.querySelector('.more').onclick = () => {
      send({ type: 'feedSnooze', minutes: 5 });
      veil.remove();
    };
    root.querySelector('.leave').onclick = () => send({ type: 'feedLeave' });
    document.documentElement.append(veil);
    document.querySelectorAll('video').forEach((v) => v.pause());
  }

  function feedClock() {
    setInterval(async () => {
      if (document.visibilityState !== 'visible' || !document.hasFocus()) return;
      const r = await send({ type: 'feedTick', seconds: 15 });
      if (r?.limit && r.total >= r.limit && Date.now() > (r.snoozeUntil ?? 0)) showVeil(r.total, r.limit);
    }, 15_000);
  }

  // ---- Honest titles ------------------------------------------------------
  const CARDS = 'ytd-rich-item-renderer, ytd-video-renderer, ytd-compact-video-renderer, ytd-grid-video-renderer, ytd-playlist-video-renderer, yt-lockup-view-model';
  const TITLES = '#video-title, #video-title-link yt-formatted-string, .yt-lockup-metadata-view-model-wiz__title span, .yt-lockup-metadata-view-model__title span, h3 a span';
  const titles = new Map(); // video id -> honest title, or '' for none
  const idOf = (href) => href?.match(/[?&]v=([\w-]{11})/)?.[1] ?? href?.match(/\/shorts\/([\w-]{11})/)?.[1] ?? null;

  function apply(el, id) {
    const honest = titles.get(id);
    if (!honest || !el || el.textContent === honest) return;
    if (!el.dataset.scoutOriginal) el.dataset.scoutOriginal = el.textContent.trim();
    el.textContent = honest;
    el.title = `Original title: ${el.dataset.scoutOriginal}\n(Honest title from DeArrow, via Scout)`;
  }

  async function honest() {
    const found = [];
    for (const card of document.querySelectorAll(CARDS)) {
      const id = idOf(card.querySelector('a[href*="watch?v="], a[href*="/shorts/"]')?.getAttribute('href'));
      if (id) found.push([card.querySelector(TITLES), id]);
    }
    const watchId = location.pathname === '/watch' ? new URLSearchParams(location.search).get('v') : null;
    const heading = document.querySelector('ytd-watch-metadata h1 yt-formatted-string, h1.ytd-watch-metadata');
    if (watchId && heading) found.push([heading, watchId]);
    const missing = [...new Set(found.map(([, id]) => id).filter((id) => !titles.has(id)))];
    if (missing.length) {
      for (const id of missing) titles.set(id, '');
      const got = (await send({ type: 'dearrow', ids: missing.slice(0, 40) })) ?? {};
      for (const [id, t] of Object.entries(got)) titles.set(id, t);
    }
    for (const [el, id] of found) apply(el, id);
  }

  async function start() {
    const { shields } = await chrome.storage.local.get('shields');
    const guards = effectiveGuards(shields);
    if (site && guards.feedLimit) feedClock();
    const paused = (shields?.paused ?? []).some((d) => location.hostname === d || location.hostname.endsWith(`.${d}`));
    if (site === 'youtube.com' && shields?.everyday?.skipSponsors !== false && !paused) skipSponsors(send);
    if (guards.honestTitles && /(^|\.)youtube\.com$/.test(location.hostname)) {
      let timer = null;
      new MutationObserver(() => (timer ??= setTimeout(() => ((timer = null), honest()), 800))).observe(document.documentElement, { childList: true, subtree: true });
      honest();
    }
  }
  if (site) start();
}
