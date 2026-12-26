// One provenance line per post, on social platforms. Bundled to
// dist/origin.js. origin-main.js hands over what the platform's data says
// about each post; this draws one line under the post naming the claim and
// who makes it, tells the worker (for the panel and for posts you saved), and
// answers "which post is this picture in?" for the credentials check.
// A post with no label gets no line: silence is all that proves.
import bundled from '../../data/page-rules.json';
import { labelMatcher, onSite } from '../shared/pagerules.js';
import { DATA_PLATFORMS, claimLine, cleanClaim, facebookNames, mergeClaims, platformOf, postKey, postOfUrl } from '../shared/platformlabels.js';
import { effectiveGuards } from '../shared/modes.js';
import { rangerNode } from '../shared/mark.js';
import { UI } from './ui.js';

const platform = window.top === window ? platformOf(location.hostname) : null;

// Where a post is on the page and where its line goes. `at` picks an element
// the line follows; with none on screen yet, the line waits for it.
const PLACES = {
  YouTube: { container: 'ytd-watch-metadata', at: '#title', own: true },
  TikTok: { container: '[data-e2e="recommend-list-item-container"], [data-e2e="browse-video"], [class*="DivVideoDetailContainer"], article', at: '[data-e2e="browse-video-desc"], [data-e2e="video-desc"]', link: 'a[href*="/video/"], a[href*="/photo/"]' },
  Instagram: { container: 'article', at: 'header', link: 'a[href*="/p/"], a[href*="/reel/"]' },
  Threads: { container: '[data-pressable-container="true"]', at: null, link: 'a[href*="/post/"]' },
  X: { container: 'article[data-testid="tweet"]', link: 'a[href*="/status/"]' },
  LinkedIn: { container: '[data-urn^="urn:li:activity"], .feed-shared-update-v2' },
  // Comments are articles too, inside the post's own box.
  Facebook: { container: '[aria-posinset], [role="article"], [role="dialog"]', named: true, header: 'h2, h3, h4, [data-ad-rendering-role="profile_name"]' },
  Pinterest: { container: '[data-test-id="pin"], [data-test-id="closeup-body"]', link: 'a[href*="/pin/"]' },
};

const claims = new Map(); // post key -> claim, including posts read with no label
const named = new Map(); // on Facebook, any other name of a post -> its key
const place = PLACES[platform];
const aiLabel = labelMatcher(bundled.aiLabels.texts);
const cameraLabel = labelMatcher(['Captured with a camera']);

const pagePost = () => postOfUrl(location.href);

function postIn(box) {
  if (!box) return null;
  if (place.own) return pagePost();
  if (place.named) return namedPost(box);
  for (const a of place.link ? box.querySelectorAll(place.link) : []) {
    const post = postOfUrl(a.href);
    if (post?.platform === platform) return post;
  }
  // An open post's own page may not link to itself.
  const here = pagePost();
  return here && document.querySelectorAll(place.container).length === 1 ? here : null;
}

// Facebook's links and pictures lead to the post's number by way of the names
// its data gave. Links first: a shared picture can be in two posts.
function namedPost(box) {
  for (const [selector, attribute] of [['a[href]', 'href'], ['img[src], image', 'src']])
    for (const el of box.querySelectorAll(selector))
      for (const name of facebookNames(el[attribute] || el.getAttribute('xlink:href') || '')) {
        const key = claims.has(`Facebook:${name}`) ? `Facebook:${name}` : named.get(name);
        if (key) return { platform, id: key.slice('Facebook:'.length) };
      }
  return null;
}

// A post's box, leaving out the comments and cards nested in another box.
const boxes = () => [...document.querySelectorAll(place.container)].filter((box) => !place.named || !box.parentElement?.closest(place.container));

// Facebook names no part of a post, so the line goes under the first row that
// holds the author and spans the post.
function underHeader(box) {
  const wide = box.getBoundingClientRect().width * 0.8;
  for (let el = box.querySelector(place.header); el && el !== box; el = el.parentElement) if (el.getBoundingClientRect().width >= wide && getComputedStyle(el.parentElement).display !== 'inline') return el;
  return null;
}

// The label as drawn, for platforms whose data doesn't carry it, and for
// Instagram's camera label, whose field isn't known.
function visibleLabel(box) {
  const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(), i = 0; n && i < 1500; n = walker.nextNode(), i++) {
    if (n.data.length > 60 || n.parentElement?.closest('scout-origin')) continue;
    if (cameraLabel(n.data)) return { says: 'camera', by: 'platform' };
    if (aiLabel(n.data)) return { says: 'ai', by: 'unstated' };
  }
  if (platform === 'LinkedIn' && box.querySelector('[aria-label*="content credentials" i], [alt*="content credentials" i]')) return { says: 'credentials', by: 'file' };
  return null;
}

// { platform, id, claim, read } for the post holding an element.
function postFor(el) {
  if (!place) return null;
  const box = place.own ? document.querySelector(place.container) : place.named ? boxes().find((b) => b.contains(el)) : el?.closest?.(place.container);
  const post = box ? postIn(box) : pagePost();
  if (!box && !post) return null;
  const held = post ? claims.get(postKey(post)) : null;
  const drawn = !held?.says && box ? visibleLabel(box) : null;
  const claim = held?.says ? held : drawn ? { platform, id: post?.id ?? '', signer: null, method: null, ...drawn } : null;
  return { platform, id: post?.id ?? null, claim, read: Boolean(held || claim || (box && !DATA_PLATFORMS.has(platform))) };
}
// The page check (pagecheck.js) is injected into this same isolated world.
globalThis.__scoutPostFor = postFor;

let drawLines = false;

function lineFor(claim) {
  const host = document.createElement('scout-origin');
  host.dataset.key = postKey(claim);
  host.dataset.text = claimLine(claim);
  host.style.cssText = 'all: initial; display: block; width: fit-content; max-width: 100%;';
  const root = host.attachShadow({ mode: 'open' });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`p { display: flex; align-items: center; gap: 6px; margin: 6px 0; font: 500 12.5px/1.4 ${UI.font}; color: #78787d; }
    svg { flex: none; width: 14px; height: 14px; } svg path { fill: currentColor; stroke: none; }`);
  root.adoptedStyleSheets = [sheet];
  const p = document.createElement('p');
  p.setAttribute('role', 'note');
  p.title = 'From the platform’s own data, read by Scout. Posts without a label may still be made with AI.';
  const text = document.createElement('span');
  text.textContent = host.dataset.text;
  p.append(rangerNode(''), text);
  root.append(p);
  return host;
}

const told = new Map(); // post key -> the line last sent to the worker
function draw() {
  const fresh = [];
  const report = (claim) => {
    const line = claimLine(claim) ?? '';
    if (told.get(postKey(claim)) === line) return;
    told.set(postKey(claim), line);
    fresh.push(claim);
  };
  const here = pagePost();
  if (here && claims.has(postKey(here))) report(claims.get(postKey(here)));

  for (const box of boxes()) {
    const post = postIn(box);
    const old = box.querySelector('scout-origin');
    let claim = post && claims.get(postKey(post));
    if ((post || place.named) && !claim?.says) {
      const drawn = visibleLabel(box);
      if (drawn) {
        // A Facebook post Scout can't place still shows its label.
        claim = { ...claim, ...(post ?? { platform, id: 'on-screen' }), signer: null, method: null, ...drawn };
        if (post) claims.set(postKey(post), claim);
      }
    }
    if (claim && post) report(claim);
    const text = claim && claimLine(claim);
    // Where only the visible label is known, a line would just repeat it.
    if (!text || !drawLines || !DATA_PLATFORMS.has(platform)) {
      old?.remove();
      continue;
    }
    if (old?.dataset.key === postKey(claim) && old.dataset.text === text) continue;
    old?.remove();
    const line = lineFor(claim);
    const anchor = place.named ? underHeader(box) : place.at ? box.querySelector(place.at) : null;
    if (place.named) line.style.padding = '0 16px';
    if (anchor) anchor.after(line);
    else if (!place.at) box.append(line);
  }
  if (fresh.length) chrome.runtime.sendMessage({ type: 'originClaims', claims: fresh.slice(0, 60).map(({ names, ...claim }) => claim), url: location.href }).catch(() => {});
}

let timer = null;
const soon = () => (timer ??= setTimeout(() => ((timer = null), draw()), 400));

async function start() {
  addEventListener('message', (event) => {
    if (event.source !== window || event.data?.__scout !== 'origin' || !Array.isArray(event.data.claims)) return;
    const added = event.data.claims.slice(0, 200).map(cleanClaim).filter((c) => c?.platform === platform);
    if (!added.length) return;
    for (const c of mergeClaims([...claims.values()], added)) {
      claims.set(postKey(c), c);
      for (const name of c.names ?? []) named.set(name, postKey(c));
    }
    while (named.size > 30_000) named.delete(named.keys().next().value);
    // Long sessions scroll past thousands of posts.
    while (claims.size > 3000) claims.delete(claims.keys().next().value);
    soon();
  });
  const { shields } = await chrome.storage.local.get('shields');
  if (onSite(shields?.paused, location.hostname)) return;
  drawLines = Boolean(effectiveGuards(shields).originLines);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.shields) return;
    drawLines = Boolean(effectiveGuards(changes.shields.newValue).originLines);
    soon();
  });
  new MutationObserver(soon).observe(document.documentElement, { childList: true, subtree: true });
  soon();
}

if (place) {
  start();
  // Right-click → Check image asks which post the picture was in.
  chrome.runtime.onMessage.addListener((message, _sender, reply) => {
    if (message?.type !== 'postForImage') return false;
    const img = [...document.images].find((i) => i.currentSrc === message.url || i.src === message.url);
    reply(postFor(img ?? null));
    return false;
  });
}
