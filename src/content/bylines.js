// Bylines on news front pages that leave them out: the work of the New York
// Times Byline Restorer, written fresh, and the same for the newsrooms in
// shared/newsrooms.js. Finds stories by their addresses, never by a site's
// class names, which change.
import { READ_TIME, feedFor, isFront, plainByline, sameByline, storyPath } from '../shared/bylines.js';
import { isNewsFront, newsroomOf, storyUrl } from '../shared/newsrooms.js';

(() => {
  if (window !== window.top) return;
  const times = /(^|\.)nytimes\.com$/.test(location.hostname);
  if (!times && !newsroomOf(location.hostname)) return;
  const storyKey = times ? storyPath : (href) => storyUrl(href, location.href);
  // Elsewhere a front page also has to look like one: several stories.
  const front = () => (times ? isFront(location.pathname) : isNewsFront(location.href) && stories().size >= 5);
  let on = true;
  let hideTimes = false;
  const bylines = new Map(); // story -> "By …", the names alone, or ''
  const asked = new Set();
  const queue = new Set();
  let timer = null;
  let fed = false;

  const style = document.createElement('style');
  style.textContent = `
    .scout-byline { display: inline-block; width: 100%; vertical-align: top; margin: 5px 0; font: 400 13px/18px nyt-imperial, georgia, 'times new roman', times, serif; letter-spacing: normal; color: #727272; text-transform: none; }
    a:hover .scout-byline { opacity: .7; }
    html.scout-no-times .scout-readtime { display: none !important; }`;

  // The Times' look is matched by hand. Elsewhere: the type the site sets its
  // own dates in, and its headline color, faded.
  let face = null;
  function dress(line, head) {
    if (times) return;
    face ??= getComputedStyle(document.querySelector('main time, time') ?? head).fontFamily;
    line.style.fontFamily = face;
    const { color, marginBottom } = getComputedStyle(head);
    line.style.color = `color-mix(in srgb, ${color} 62%, transparent)`;
    // Sits as close under a headline that keeps its own space below.
    line.style.marginTop = `${5 - Math.min(parseFloat(marginBottom) || 0, 24)}px`;
  }

  // The words a link shows as its headline: a heading, or its longest line.
  const words = (el) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
  function headline(a) {
    const inside = a.querySelector('h1, h2, h3, h4');
    if (inside) return inside;
    const around = a.closest('h1, h2, h3, h4');
    if (around) return around;
    const lines = [...a.querySelectorAll('p, span, div')].filter((n) => !n.closest('figure, figcaption') && [...n.childNodes].some((c) => c.nodeType === 3 && c.nodeValue.trim().length > 12));
    if (times) return lines[0] ?? null;
    // Photo credits and "For subscribers" tags also run past a dozen letters;
    // the headline is the biggest type in the link.
    const size = (n) => parseFloat(getComputedStyle(n).fontSize) || 0;
    if (lines.length) return lines.reduce((best, n) => (size(n) > size(best) || (size(n) === size(best) && words(n).length > words(best).length) ? n : best));
    return [...a.childNodes].some((c) => c.nodeType === 3 && c.nodeValue.trim().length > 12) ? a : null;
  }

  // The largest box around a story that holds no other story.
  function storyBox(el, path) {
    let box = el;
    for (let n = el.parentElement, depth = 0; n && n !== document.body && depth < 8; n = n.parentElement, depth++) {
      if ([...n.querySelectorAll('a[href]')].some((a) => ((p) => p && p !== path)(storyKey(a.href)))) break;
      box = n;
    }
    return box;
  }
  // Already signed: the Times, or another extension, names the writer in this
  // story's box. Scout's own line doesn't count.
  function signed(box, by) {
    const own = box.querySelector('.scout-byline');
    const lines = [...box.querySelectorAll('p, span, div, a, li, address')].filter((n) => !own || (!own.contains(n) && !n.contains(own)));
    if (lines.some((n) => n.textContent.length < 240 && sameByline(words(n), by))) return true;
    if (lines.some((n) => !n.childElementCount && /(^|[.!?”"\s])By [A-Z][\p{L}'’.-]+ [A-Z]/u.test(words(n)))) return true;
    const first = plainByline(by).split(/,| and /)[0].trim().toLowerCase();
    if (lines.some((n) => !n.childElementCount && words(n).toLowerCase() === first)) return true;
    const last = plainByline(by).split(/,| and /)[0].trim().split(' ').pop();
    return last.length > 3 && lines.some((n) => !n.childElementCount && words(n).length < 80 && /^by\b/i.test(words(n)) && n.textContent.includes(last));
  }

  function stories() {
    const best = new Map(); // path -> { a, head }
    const heading = (n) => /^H[1-4]$/.test(n.tagName);
    // Shorter than a sentence, elsewhere, is a topic in a strip of links or a
    // credit on a picture.
    const least = times ? 12 : 24;
    for (const a of document.querySelectorAll('a[href]')) {
      if (a.closest('nav, footer, [data-testid*="masthead" i]')) continue;
      const path = storyKey(a.href);
      if (!path) continue;
      const head = headline(a);
      if (!head || words(head).length <= least) continue;
      const had = best.get(path);
      if (!had || (!times && heading(head) && !heading(had.head))) best.set(path, { a, head });
    }
    return best;
  }

  function place() {
    let shown = 0;
    for (const [path, { head }] of stories()) {
      const by = bylines.get(path);
      if (!by) continue;
      const box = storyBox(head, path);
      const own = box.querySelector('.scout-byline');
      // Checked again each time: another extension may sign the story later.
      if (signed(box, by)) {
        own?.remove();
        continue;
      }
      if (own) {
        shown++;
        continue;
      }
      const line = document.createElement('span');
      line.className = 'scout-byline';
      line.textContent = plainByline(by);
      line.title = 'Byline restored by Scout';
      dress(line, head);
      head.after(line);
      shown++;
    }
    if (shown !== place.last) chrome.runtime.sendMessage({ type: 'bylinesShown', count: shown }).catch(() => {});
    place.last = shown;
  }

  // Asked for as a story nears the screen, a batch at a time. The Times' feed
  // answers most at once; elsewhere every story is a page to fetch, so batches
  // are small and names appear as they come.
  const near = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      near.unobserve(e.target);
      const path = e.target.scoutPath;
      if (path && !bylines.has(path) && !asked.has(path)) queue.add(path);
    }
    if (queue.size) timer ??= setTimeout(send, 250);
  }, { rootMargin: '600px' });
  async function send() {
    timer = null;
    const paths = [...queue].slice(0, times ? 40 : 12);
    paths.forEach((p) => (queue.delete(p), asked.add(p)));
    const ask = times ? { type: 'nytBylines', paths, feed: fed ? null : feedFor(location.pathname) } : { type: 'newsBylines', urls: paths };
    const res = await chrome.runtime.sendMessage(ask).catch(() => null);
    fed = true;
    for (const [p, by] of Object.entries(res?.value ?? {})) bylines.set(p, by);
    place();
    if (queue.size) timer ??= setTimeout(send, 250);
  }

  function readTimes() {
    for (const n of document.querySelectorAll('span, p, div')) {
      if (!n.childElementCount && n.textContent.length < 20 && READ_TIME.test(n.textContent.trim())) n.classList.add('scout-readtime');
    }
  }

  let pending = null;
  function update() {
    pending = null;
    if (!front()) return;
    document.documentElement.classList.toggle('scout-no-times', times && hideTimes);
    if (times && hideTimes) readTimes();
    if (!on) return;
    for (const [path, { head }] of stories()) {
      if (bylines.has(path) || head.scoutPath === path) continue;
      head.scoutPath = path;
      near.observe(head);
    }
    place();
  }
  const schedule = () => (pending ??= setTimeout(update, 400));

  function settings(shields) {
    const e = shields?.everyday ?? {};
    on = (e.bylines ?? e.nytBylines) !== false;
    hideTimes = Boolean(e.nytHideTimes);
    if (!on) document.querySelectorAll('.scout-byline').forEach((n) => n.remove());
    schedule();
  }

  // The data the page carries for its own scripts, handed over by the worker,
  // which can read the page's main world.
  async function start() {
    const { shields } = await chrome.storage.local.get('shields');
    (document.head ?? document.documentElement).append(style);
    if (times && isFront(location.pathname) && (shields?.everyday?.bylines ?? shields?.everyday?.nytBylines) !== false) {
      const res = await chrome.runtime.sendMessage({ type: 'nytPageData' }).catch(() => null);
      for (const [p, by] of Object.entries(res?.value ?? {})) bylines.set(p, by);
    }
    settings(shields);
    chrome.storage.onChanged.addListener((c, area) => area === 'local' && c.shields && settings(c.shields.newValue));
    new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
  }
  // After the Times' own scripts have taken over the page, which would
  // otherwise throw out anything added early.
  if (document.readyState === 'complete') setTimeout(start, 300);
  else addEventListener('load', () => setTimeout(start, 300), { once: true });
})();
