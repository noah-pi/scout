// Paid entries among real ones, hidden: a shop's sponsored listings (what
// De-Sponsor does for Amazon), Google's sponsored results, sponsored posts in
// a feed. The selectors live in data/page-rules.json (listings), so a site's
// redesign is a data change.
//
// Real results matter more than hiding. A pass hides only while the page
// still shows results that aren't ads, and brings everything back the moment
// it doesn't: a shop that renames its markup gets its ads back, never a blank
// page.
import { labelMatcher, onSite } from '../shared/pagerules.js';
import { NOTE_CSS, makeNote } from './note.js';

const HIDDEN = 'data-scout-sponsored';
// Fewer real results than one in this many means Scout is misreading the page.
const MOST_ADS_PER_RESULT = 8;

const onScreen = (el) => el.getClientRects().length > 0;
const has = (el, sel) => Boolean(sel) && (el.matches(sel) || el.querySelector(sel) !== null);
// The words a reader sees. Some sites pad a label with hidden letters.
const seenText = (el) => el.innerText.replace(/\s+/g, '');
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
  // A feed that recycles its posts measures them, so there an ad is flattened
  // rather than removed.
  style.textContent = `[${HIDDEN}=''] { display: none !important; }
    [${HIDDEN}='flat'] { height: 0 !important; min-height: 0 !important; margin: 0 !important; padding: 0 !important; border: 0 !important; overflow: hidden !important; visibility: hidden !important; }`;
  (document.head ?? document.documentElement).append(style);

  // A label found by its words is remembered until the listing's text changes.
  const read = new WeakMap(); // listing -> { length, labelled }
  function labelled(el, { isLabel, scrambled }) {
    if (!isLabel) return false;
    const { length } = el.textContent;
    const before = read.get(el);
    if (before?.length === length) return before.labelled;
    let found = false;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n && !found; n = walker.nextNode()) found = n.data.length <= 60 && isLabel(n.data);
    if (!found && scrambled) {
      for (const n of el.querySelectorAll('span, div, a')) {
        const kids = n.childElementCount;
        if (kids < 5 || kids > 60 || n.textContent.length > 120 || n.querySelector('img, button')) continue;
        if ((found = isLabel(seenText(n)))) break;
      }
    }
    read.set(el, { length, labelled: found });
    return found;
  }

  // A carousel is an ad when it is marked as one itself, or when every card
  // in it is. One ad among real picks leaves the carousel alone.
  function adBlock(el, e, isAd) {
    if (!e.card) return isAd(el);
    if (e.ad && (el.matches(e.ad) || [...el.querySelectorAll(e.ad)].some((n) => !n.closest(e.card)))) return true;
    const cards = [...el.querySelectorAll(e.card)];
    return cards.length ? cards.every(isAd) : labelled(el, e);
  }

  function sponsored(e) {
    const isAd = (el) => has(el, e.ad) || labelled(el, e);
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
    if (!real.some(onScreen)) return new Set();
    // A fold says so, so there has to be something to fold.
    if (e.note) for (const el of [...ads]) if (!el.hasAttribute(HIDDEN) && (!onScreen(el) || !el.innerText.trim())) ads.delete(el);
    return ads;
  }

  let shown = 0;
  let lifted = false; // "Mark Scout's changes" is on
  const mark = (el) => (lifted ? (el.dataset.scoutXray = 'Hidden by Calm · sponsored') : delete el.dataset.scoutXray);
  function pass() {
    const ads = new Map(); // element -> its entry
    for (const e of here) if (!e.shown && inPath(e.paths)) for (const el of sponsored(e)) ads.set(el, e);
    for (const el of document.querySelectorAll(`[${HIDDEN}]`)) {
      if (ads.has(el)) continue;
      el.removeAttribute(HIDDEN);
      delete el.dataset.scoutXray;
    }
    for (const [el, e] of ads) {
      if (el.hasAttribute(HIDDEN)) continue;
      el.setAttribute(HIDDEN, e.flat ? 'flat' : '');
      if (lifted) mark(el);
    }
    for (const e of here) if (e.note) fold(e, [...ads].filter(([, of]) => of === e).map(([el]) => el));
    // One inside another counts once.
    const n = [...ads.keys()].filter((el) => !el.parentElement?.closest(`[${HIDDEN}]`)).length;
    if (n !== shown) {
      shown = n;
      onChange();
    }
  }

  // One note for a whole page's ads, where the first of them was. Show brings
  // them all back for as long as the page is open.
  function fold(e, els) {
    const first = els.filter((el) => !el.parentElement?.closest(`[${HIDDEN}]`)).sort((a, b) => (a.compareDocumentPosition(b) & 4 ? -1 : 1))[0];
    if (!first) {
      e.line?.remove();
      e.line = null;
      return;
    }
    e.line ??= makeNote('scout-listing-note', e.note, () => {
      e.shown = true;
      e.line = null;
      schedule();
    });
    if (e.line.nextElementSibling !== first) first.before(e.line);
  }
  if (here.some((e) => e.note)) style.textContent += NOTE_CSS;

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
