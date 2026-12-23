// Calm layer and AI-label filter. Bundled to dist/calm.js; the bundled
// page rules are the fallback, the daily-refreshed copy in storage wins.
// Selector rules hide by CSS from document_start, so nothing flashes; text
// rules (Google's AI Overviews, platforms' AI labels) fold the post or block
// to a one-line note you can click.
import bundled from '../../data/page-rules.json';
import { labelMatcher, onSite, validateRules } from '../shared/pagerules.js';
import { hideListings } from './listings.js';
import { NOTE_CSS as CAPSULE, makeNote } from './note.js';

const host = location.hostname;
let folded = 0;
let aiFolded = 0;
let paused = 0;
let hidden = {}; // rule key -> elements its selectors currently hide
const listings = []; // [rule key, its sponsored listings (listings.js)]

const report = () =>
  chrome.runtime.sendMessage({ type: 'calmCount', counts: { folded, aiFolded, paused, hidden } }).catch(() => {});

// CSS hides leave no trace, so count what each rule's selectors match; the
// panel shows it, and a rule that never matches anything is visibly broken.
function counter(active) {
  let timer = null;
  const count = () => {
    timer = null;
    const next = {};
    for (const [key, r] of active) {
      let n = 0;
      for (const sel of r.selectors) {
        try {
          n += document.querySelectorAll(sel).length;
        } catch {}
      }
      if (n) next[key] = n;
    }
    for (const [key, l] of listings) if (l.count()) next[key] = (next[key] ?? 0) + l.count();
    if (JSON.stringify(next) !== JSON.stringify(hidden)) {
      hidden = next;
      report();
    }
  };
  return () => (timer ??= setTimeout(count, 1500));
}

function css(text) {
  const style = document.createElement('style');
  style.dataset.scout = 'calm';
  style.textContent = text;
  (document.head ?? document.documentElement).append(style);
  return style;
}

// X-ray: lift the hiding rules and label what they caught, so you can see
// what Calm took away. Closing x-ray puts everything back.
function xrayable(hides, active) {
  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type !== 'xray') return;
    hides.disabled = Boolean(message.on);
    for (const [, r] of active) {
      for (const sel of r.selectors) {
        let els = [];
        try {
          els = document.querySelectorAll(sel);
        } catch {}
        for (const el of els) {
          if (message.on) el.dataset.scoutXray = `Hidden by Calm · ${r.label.replace(/^(Hide|Stop) /, '')}`;
          else delete el.dataset.scoutXray;
        }
      }
    }
  });
}

const NOTE_CSS = `[data-scout-calm] { display: none !important; }${CAPSULE}`;

function fold(block, why, counter) {
  if (!block || block.hasAttribute('data-scout-calm') || block.closest('[data-scout-calm]')) return false;
  block.setAttribute('data-scout-calm', '');
  block.before(makeNote('scout-calm-note', why, () => block.removeAttribute('data-scout-calm')));
  counter();
  return true;
}

const onScreen = (el) => el.getClientRects().length > 0;
const overlap = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

// Blocks found by a heading and bounded by real results: for Google,
// everything around "AI Overview" up to, not including, the first result.
// Survives Google renaming its classes, which it does often.
//
// Results matter more than hiding, so a block folds only while a result is on
// screen outside it. Google can send the heading before any result, or change
// how results are marked up; "no result inside" then says nothing, and
// climbing would take the whole page. Every change to the page checks again:
// a fold that has come to hold a result opens and folds tighter.
function boundedFolds(rule, onFold) {
  const labels = new Map(); // label -> its fold { block, note }, or null
  let shown = false; // Show brings back every block, for as long as the page is open

  const holdsContent = (block) => [rule.protect, rule.boundary].some((s) => s && (block.matches(s) || block.querySelector(s)));
  const resultOutside = (block, results) => results.some((r) => !block.contains(r) && onScreen(r));

  function climb(el) {
    let block = null;
    for (let up = el.parentElement; up && up !== document.body && !holdsContent(up); up = up.parentElement) block = up;
    return block;
  }

  // Google keeps the heading in panels it hasn't opened. Folding one of those
  // hides nothing and leaves a note about nothing. A block that Scout's own
  // selectors hide does count.
  const cssHidden = (el) =>
    rule.selectors.some((s) => {
      try {
        return el.closest(s);
      } catch {
        return false;
      }
    });
  const hasContent = (el, block) => cssHidden(el) || (onScreen(block) && block.innerText.trim() !== '');
  // Opening such a panel can change only styles; its size tells.
  const opened = new ResizeObserver(() => settle());

  // A block can run wider than the column of results, under a side rail;
  // line the note up with the results so it isn't covered. Where two notes
  // would land on each other, one is enough: Show opens every block.
  function place(results) {
    const left = Math.min(...results.filter(onScreen).map((r) => r.closest('a').getBoundingClientRect().left).filter((x) => x >= 0));
    const placed = [];
    for (const fold of labels.values()) {
      if (!fold) continue;
      const { style } = fold.note;
      style.marginLeft = '';
      style.display = '';
      if (!onScreen(fold.note)) continue;
      const gap = left - fold.note.getBoundingClientRect().left;
      if (gap > 0 && gap < innerWidth) style.marginLeft = `${gap}px`;
      const rect = fold.note.getBoundingClientRect();
      if (placed.some((p) => overlap(p, rect))) style.display = 'none';
      else placed.push(rect);
    }
  }

  function open(el, fold) {
    fold.block.removeAttribute('data-scout-calm');
    fold.note.remove();
    labels.set(el, null);
  }

  function showAll() {
    shown = true;
    document.documentElement.setAttribute('data-scout-shown', '');
    for (const [el, fold] of labels) if (fold) open(el, fold);
    labels.clear();
    opened.disconnect();
  }

  function settle() {
    if (!labels.size) return;
    const results = [...document.querySelectorAll(rule.boundary)];
    for (const [el, fold] of labels) {
      if (fold) {
        if (el.isConnected && fold.block.contains(el) && !holdsContent(fold.block) && resultOutside(fold.block, results)) continue;
        open(el, fold);
        onFold(-1);
      }
      if (!el.isConnected) {
        labels.delete(el);
        continue;
      }
      const block = climb(el);
      if (!block || block.closest('[data-scout-calm]') || !resultOutside(block, results)) continue;
      if (!hasContent(el, block)) {
        opened.observe(block);
        opened.observe(el);
        continue;
      }
      const note = makeNote('scout-calm-note', rule.note ?? 'Hidden by Calm', showAll);
      block.setAttribute('data-scout-calm', '');
      block.before(note);
      labels.set(el, { block, note });
      onFold(1);
    }
    place(results);
  }

  return {
    // A result can itself be titled "AI Overview"; its title stays.
    add: (el) => !shown && !labels.has(el) && !el.closest(rule.boundary) && labels.set(el, null),
    settle,
  };
}

// Short elements whose whole text matches, e.g. a label chip reading "AI info".
function* labelled(root, matches) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.data.length <= 60 && matches(n.data) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP),
  });
  for (let n = walker.nextNode(); n; n = walker.nextNode()) yield n.parentElement;
}

function pauseAutoplay(exempt) {
  if (onSite(exempt, host)) return;
  // Videos with the autoplay attribute lose it as they appear; scripts that
  // call play() on their own are caught by the listener below.
  const disarm = (v) => {
    if (!v.autoplay) return;
    v.autoplay = false;
    v.removeAttribute('autoplay');
    v.pause();
    paused++;
    report();
  };
  new MutationObserver((records) => {
    for (const r of records)
      for (const n of r.addedNodes) {
        if (n instanceof HTMLVideoElement) disarm(n);
        else if (n.querySelectorAll) n.querySelectorAll('video[autoplay]').forEach(disarm);
      }
  }).observe(document.documentElement, { childList: true, subtree: true });
  document.querySelectorAll('video[autoplay]').forEach(disarm);

  let lastGesture = 0;
  for (const type of ['pointerdown', 'keydown', 'touchstart']) addEventListener(type, () => (lastGesture = Date.now()), true);
  addEventListener(
    'play',
    (event) => {
      const v = event.target;
      // Players retry play() when paused, so nothing short of your own click
      // or key press lets a video start. Count each video once.
      if (!(v instanceof HTMLVideoElement) || Date.now() - lastGesture < 1500) return;
      v.pause();
      v.autoplay = false;
      if (!v.dataset.scoutPaused) {
        v.dataset.scoutPaused = '1';
        paused++;
        report();
      }
    },
    true,
  );
}

async function start() {
  const { pageRules, shields } = await chrome.storage.local.get(['pageRules', 'shields']);
  let rules;
  try {
    rules = pageRules?.rules && pageRules.rules.version >= bundled.version ? pageRules.rules : validateRules(bundled);
  } catch {
    return;
  }
  if ((shields?.paused ?? []).some((d) => host === d || host.endsWith(`.${d}`))) return;
  const enabled = { ...Object.fromEntries(Object.keys(rules.calm).map((k) => [k, true])), ...(shields?.calm ?? {}) };
  const aiOn = shields?.aiLabels !== false;

  const active = Object.entries(rules.calm).filter(([k, r]) => enabled[k] && onSite(r.sites, host));
  const unlessShown = ':not([data-scout-shown] *)';
  const selectors = active.flatMap(([, r]) => (r.textBlocks ? r.selectors.map((s) => s + unlessShown) : r.selectors));
  // One rule per selector: an invalid selector then fails alone instead of
  // voiding the whole list. What you brought back with Show stays back.
  css(NOTE_CSS);
  const hides = css(selectors.map((s) => `\n${s} { display: none !important; }`).join(''));
  xrayable(hides, active.filter(([, r]) => r.selectors.length));
  for (const [, r] of active) if (r.behavior === 'pause-autoplay') pauseAutoplay(r.exempt);
  const recount = counter(active.filter(([, r]) => r.selectors.length));
  new MutationObserver(recount).observe(document.documentElement, { childList: true, subtree: true });
  recount();

  for (const [key, r] of active) {
    const found = r.listings.length ? hideListings(r.listings, recount) : null;
    if (found) listings.push([key, found]);
  }
  if (listings.length) chrome.runtime.onMessage.addListener((m) => void (m?.type === 'xray' && listings.forEach(([, l]) => l.xray(Boolean(m.on)))));

  const textRules = active.filter(([, r]) => r.textBlocks?.texts?.length && (r.textBlocks.container || r.textBlocks.boundary)).map(([, r]) => ({ ...r.textBlocks, selectors: r.selectors, matches: labelMatcher(r.textBlocks.texts), label: r.label }));
  const platform = aiOn ? Object.entries(rules.aiLabels.platforms).find(([, p]) => onSite(p.sites, host)) : null;
  const aiMatches = platform ? labelMatcher(rules.aiLabels.texts) : null;
  if (!textRules.length && !platform) return;

  const bounded = new Map(
    textRules
      .filter((r) => r.boundary)
      .map((r) => [
        r,
        boundedFolds(r, (n) => {
          folded += n;
          report();
        }),
      ]),
  );
  const settle = () => bounded.forEach((b) => b.settle());

  const scan = (root) => {
    if (!root?.querySelectorAll && root !== document) return;
    let changed = false;
    for (const rule of textRules) {
      for (const el of labelled(root, rule.matches)) {
        if (rule.boundary) bounded.get(rule).add(el);
        else changed = fold(el.closest(rule.container), rule.note ?? 'Hidden by Calm', () => folded++) || changed;
      }
    }
    if (platform) {
      const [name, p] = platform;
      for (const el of labelled(root, aiMatches)) {
        changed = fold(el.closest(p.container), `${name} labels this post as made with AI`, () => aiFolded++) || changed;
      }
    }
    if (changed) report();
  };

  const pending = new Set();
  let frame = null;
  new MutationObserver((records) => {
    for (const r of records) for (const n of r.addedNodes) pending.add(n.nodeType === 1 ? n : n.parentElement);
    frame ??= requestAnimationFrame(() => {
      frame = null;
      for (const n of pending) if (n?.isConnected) scan(n);
      pending.clear();
      settle();
    });
  }).observe(document.documentElement, { childList: true, subtree: true });
  const first = () => {
    scan(document.body);
    settle();
  };
  if (document.body) first();
  else addEventListener('DOMContentLoaded', first, { once: true });
  // Layout can shift with no change to the page's elements.
  if (bounded.size) for (const type of ['load', 'resize']) addEventListener(type, settle);
}

start();

// ---- Zapped elements (research tools) -------------------------------------
// What you zapped on this site, hidden by CSS from the first moment, like the
// calm rules. A zap that hid a page-covering overlay also lifts the scroll
// lock that came with it. The page reports which zaps matched, so one that
// stopped matching after a redesign shows its age in Shields.
const zapSite = host.replace(/^www\./, '');
let zapStyle = null;
function applyZaps(zaps) {
  const list = zaps?.[zapSite] ?? [];
  zapStyle ??= css('');
  const lines = list.map((z) => `${z.selector} { display: none !important; }`);
  if (list.some((z) => z.unlock)) lines.push('html, body { overflow: auto !important; overflow-y: auto !important; height: auto !important; }');
  zapStyle.textContent = lines.join('\n');
  if (!list.length) return;
  setTimeout(() => {
    const seen = list.filter((z) => {
      try {
        return document.querySelector(z.selector);
      } catch {
        return false;
      }
    }).map((z) => z.selector);
    chrome.runtime.sendMessage({ type: 'zapSeen', selectors: seen }).catch(() => {});
  }, 4000);
}
chrome.storage.local.get('zaps').then(({ zaps }) => applyZaps(zaps));
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.zaps) applyZaps(changes.zaps.newValue);
});
chrome.runtime.onMessage.addListener((message) => {
  if (message?.type !== 'xray' || !zapStyle) return;
  zapStyle.disabled = Boolean(message.on);
});
// Right-click → Zap this element starts from what you right-clicked. The
// zapper runs in this same isolated world, so it can read this.
addEventListener('contextmenu', (event) => (globalThis.__scoutContextTarget = event.composedPath()[0]), true);
