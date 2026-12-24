// Sponsored listings in a shop's results, hidden: what De-Sponsor does for
// Amazon. The selectors live in data/page-rules.json (listings), so a site's
// redesign is a data change.
//
// Real results matter more than hiding. A pass hides only while the page
// still shows results that aren't ads, and brings everything back the moment
// it doesn't: a shop that renames its markup gets its ads back, never a blank
// page.
import { labelMatcher, onSite } from '../shared/pagerules.js';

const HIDDEN = 'data-scout-sponsored';
// Fewer real results than one in this many means Scout is misreading the page.
const MOST_ADS_PER_RESULT = 8;

const onScreen = (el) => el.getClientRects().length > 0;
const has = (el, sel) => Boolean(sel) && (el.matches(sel) || el.querySelector(sel) !== null);
const inPath = (paths) => !paths.length || location.pathname.split('/').some((part) => paths.includes(part));

// entries: a rule's `listings`. Returns null when none is for this site, or
// { count, xray }.
export function hideListings(entries, onChange) {
  const here = entries.filter((e) => onSite(e.sites, location.hostname)).map((e) => ({
    ...e,
    ad: e.ad.join(', '),
    blocks: e.blocks.join(', '),
    keep: e.keep.join(', '),
    isLabel: e.labels.length ? labelMatcher(e.labels) : null,
  }));
  if (!here.length) return null;

  const style = document.createElement('style');
  style.dataset.scout = 'listings';
  style.textContent = `[${HIDDEN}] { display: none !important; }`;
  (document.head ?? document.documentElement).append(style);

  // A label found by its words is remembered until the listing's text changes.
  const read = new WeakMap(); // listing -> { length, labelled }
  function labelled(el, isLabel) {
    if (!isLabel) return false;
    const { length } = el.textContent;
    const before = read.get(el);
    if (before?.length === length) return before.labelled;
    let found = false;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n && !found; n = walker.nextNode()) found = n.data.length <= 60 && isLabel(n.data);
    read.set(el, { length, labelled: found });
    return found;
  }

  // A carousel is an ad when it is marked as one itself, or when every card
  // in it is. One ad among real picks leaves the carousel alone.
  function adBlock(el, e, isAd) {
    if (!e.card) return isAd(el);
    if (e.ad && (el.matches(e.ad) || [...el.querySelectorAll(e.ad)].some((n) => !n.closest(e.card)))) return true;
    const cards = [...el.querySelectorAll(e.card)];
    return cards.length ? cards.every(isAd) : labelled(el, e.isLabel);
  }

  function sponsored(e) {
    const isAd = (el) => has(el, e.ad) || labelled(el, e.isLabel);
    const ads = new Set();
    const real = [];
    if (e.item) for (const el of document.querySelectorAll(e.item)) isAd(el) ? ads.add(el) : real.push(el);
    if (e.anchor) real.push(...document.querySelectorAll(e.anchor));
    if (!real.length || ads.size > real.length * MOST_ADS_PER_RESULT) return new Set();
    if (e.blocks) {
      for (const el of document.querySelectorAll(e.blocks)) {
        if (ads.has(el) || real.some((r) => el.contains(r) || r.contains(el))) continue;
        if (!has(el, e.keep) && adBlock(el, e, isAd)) ads.add(el);
      }
    }
    for (const el of [...ads]) if (has(el, e.keep) || real.some((r) => el.contains(r))) ads.delete(el);
    return real.some(onScreen) ? ads : new Set();
  }

  let shown = 0;
  let lifted = false; // "Mark Scout's changes" is on
  const mark = (el) => (lifted ? (el.dataset.scoutXray = 'Hidden by Calm · sponsored') : delete el.dataset.scoutXray);
  function pass() {
    const ads = new Set(here.filter((e) => inPath(e.paths)).flatMap((e) => [...sponsored(e)]));
    for (const el of document.querySelectorAll(`[${HIDDEN}]`)) {
      if (ads.has(el)) continue;
      el.removeAttribute(HIDDEN);
      delete el.dataset.scoutXray;
    }
    for (const el of ads) {
      if (el.hasAttribute(HIDDEN)) continue;
      el.setAttribute(HIDDEN, '');
      if (lifted) mark(el);
    }
    // One inside another counts once.
    const n = [...ads].filter((el) => !el.parentElement?.closest(`[${HIDDEN}]`)).length;
    if (n !== shown) {
      shown = n;
      onChange();
    }
  }

  let frame = null;
  const schedule = () => (frame ??= requestAnimationFrame(() => ((frame = null), pass())));
  new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true });
  addEventListener('load', schedule);
  schedule();

  return {
    count: () => shown,
    xray(on) {
      lifted = on;
      style.disabled = on;
      document.querySelectorAll(`[${HIDDEN}]`).forEach(mark);
    },
  };
}
