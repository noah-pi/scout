// Tools on the page: one small chip that appears when you point at something
// a tool can use, and leaves when you move on. Nothing shows when a page
// loads. Hover a table for a second: Grab table. Select a sentence on an
// article: Cite, with the quote. Pause a YouTube video: Transcript, and Save
// video. Hover any other video: Save video. Point at a link that carries
// tracking: Copy clean link; a clean link gets nothing. Point at a paper's
// title: Find free copy; with Settings → Reading → Search and papers, a free copy shows by itself, the
// one chip that arrives unasked. Anything that sends data out says where on the
// chip and waits for the click.
//
// Bundled into dist/guard.js (top frame, http and https only). Off with
// Settings → Protection → Tools on the page, on a paused site, and while you
// see a site without Scout. Esc hides the chips on this page until reload.
import { format } from '../shared/cite.js';
import { findVideos } from '../shared/videofind.js';
import { pageDoi } from '../shared/papers.js';
import { TOOL_CSS, h } from './dom.js';

const HOVER_MS = 1000;
const MIN_ROWS = 3;

// Pages Scout recognizes as articles: they say so in their own metadata.
export function isArticle(doc = document) {
  const meta = (sel) => doc.querySelector(sel)?.getAttribute('content') ?? '';
  if (/article/i.test(meta('meta[property="og:type"]'))) return true;
  if (meta('meta[property="article:published_time"]') || meta('meta[name="citation_title"]')) return true;
  for (const s of doc.querySelectorAll('script[type="application/ld+json"]')) {
    if (/"@type"\s*:\s*\[?\s*"(News|Scholarly|Report|Tech)?Article"|"@type"\s*:\s*\[?\s*"BlogPosting"/.test(s.textContent ?? '')) return true;
  }
  return false;
}

// A table worth grabbing: real rows, and wide enough to be data.
const tableRows = (t) => t.querySelectorAll(':scope > tbody > tr, :scope > thead > tr, :scope > tr').length;
const grabbable = (t) => t && tableRows(t) >= MIN_ROWS && t.getBoundingClientRect().width >= 200;

// The video under a point, through whatever controls and posters lie over it.
function videoAt(x, y) {
  const look = (root, depth) => {
    for (const el of root.elementsFromPoint(x, y)) {
      if (el instanceof HTMLVideoElement) return el;
      const inner = depth && el.shadowRoot && el.shadowRoot !== root ? look(el.shadowRoot, depth - 1) : null;
      if (inner) return inner;
    }
    return null;
  };
  return look(document, 4);
}
// Big enough to be the thing you're looking at, and not a silent loop that
// decorates a page. In a post, a silent loop is the GIF someone shared.
function savable(v) {
  const r = v.getBoundingClientRect();
  if (r.width < 220 || r.height < 120) return false;
  return !(v.loop && v.muted && !v.controls) || Boolean(v.closest('article, [role="article"]'));
}
const youtube = () => /(^|\.)youtube\.com$/.test(location.hostname);
const youtubeWatch = () => /(^|\.)youtube\.com$/.test(location.hostname) && location.pathname === '/watch';

// What the panel marks as not on this page.
export function pageFacts(doc = document) {
  return {
    tables: [...doc.querySelectorAll('table')].filter(grabbable).length,
    article: isArticle(doc),
    doi: pageDoi(doc, location.href),
    video: youtubeWatch() || [...doc.querySelectorAll('video')].some((v) => v.duration > 0 || v.querySelector('track')),
  };
}

export function installChips({ enabled, send, papers = false }) {
  let off = false; // Esc: none on this page until reload
  // Quiet while one of Scout's own tools is open over the page.
  const busy = () => document.querySelector('scout-grab, scout-zap, scout-font, #scout-snip');
  const on = () => enabled() && !off && !busy();

  const host = document.createElement('scout-chip');
  host.style.cssText = 'all: initial; position: fixed; inset: 0; z-index: 2147483646; pointer-events: none;';
  const root = host.attachShadow({ mode: 'open' });
  const bar = h('div', { className: 'chip', role: 'toolbar', 'aria-label': 'Scout', hidden: true });
  root.append(
    h('style', {}, `${TOOL_CSS}
    .chip { position: fixed; display: flex; align-items: center; border-radius: 999px; background: var(--paper); border: 1px solid var(--line); box-shadow: 0 1px 3px rgba(0,0,0,.16); pointer-events: auto; font-size: 13px; overflow: hidden; }
    .chip button { padding: 6px 14px; border: 0; border-radius: 0; color: var(--blue); }
    .chip button.primary { background: none; color: var(--blue); filter: none; }
    .chip button:hover, .chip button.primary:hover { background: var(--blue-soft); }
    .chip button:focus-visible { outline-offset: -3px; border-radius: 999px; }
    .chip button + button, .chip .said + button { border-left: 1px solid var(--line); }
    .chip .to { font-weight: 400; color: var(--quiet); margin-left: 6px; }
    .chip .said { padding: 6px 14px; color: var(--ink); white-space: nowrap; }`),
    bar,
  );
  let attached = false;
  let kind = null; // 'grab' | 'cite' | 'transcript' | 'video' | 'clean' | 'saving' | 'paper' | 'free'
  let resting = null; // redraws the free-copy chip once another one leaves
  let target = null; // what the chip is about

  function button(label, to, onclick, primary = false) {
    const b = h('button', { type: 'button', className: primary ? 'primary' : '', onclick }, label);
    if (to) b.append(h('span', { className: 'to' }, `↗ ${to}`));
    return b;
  }
  function show(k, t, rect, ...buttons) {
    if (!attached) {
      document.documentElement.append(host);
      attached = true;
    }
    kind = k;
    target = t;
    bar.replaceChildren(...buttons);
    bar.hidden = false;
    // Beside what you pointed at, kept on screen.
    const w = bar.offsetWidth || 120;
    const left = Math.min(innerWidth - w - 8, Math.max(8, rect.right - w));
    const top = rect.below && rect.bottom + 44 < innerHeight ? rect.bottom + 8 : rect.top > 44 ? rect.top - 40 : Math.min(innerHeight - 40, rect.bottom + 6);
    Object.assign(bar.style, { left: `${left}px`, top: `${top}px` });
  }
  function hide() {
    bar.hidden = true;
    kind = target = null;
    if (!off) resting?.();
  }
  const say = (text, ms = 1800) => {
    bar.replaceChildren(h('span', { className: 'said', role: 'status' }, text));
    setTimeout(() => bar.textContent === text && hide(), ms);
  };
  const ours = (e) => e.composedPath().includes(host);

  addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !bar.hidden) {
      off = true;
      hide();
    }
  }, true);
  addEventListener('scroll', () => kind && !/^(transcript|saving|free)$/.test(kind) && hide(), { capture: true, passive: true });

  // ---- Tables ----------------------------------------------------------------
  let hoverTimer = null;
  let hovered = null;
  // Inside the table's top right corner, or the top of what's on screen of it.
  const corner = (t) => {
    const r = t.getBoundingClientRect();
    const top = Math.max(r.top, 0) + 46;
    return { top, bottom: top, right: Math.min(r.right, innerWidth) - 6 };
  };
  addEventListener('mouseover', (e) => {
    if (!on() || ours(e)) return;
    const t = e.target.closest?.('table');
    if (t === hovered) return;
    hovered = t;
    clearTimeout(hoverTimer);
    if (kind === 'grab' && t !== target) hide();
    if (!t || !grabbable(t) || /^(cite|saving)$/.test(kind)) return;
    hoverTimer = setTimeout(() => {
      if (hovered !== t || !on() || kind === 'saving') return;
      show('grab', t, corner(t), button('Grab table', null, grab, true));
    }, HOVER_MS);
  }, { passive: true });
  async function grab() {
    const t = target;
    hide();
    globalThis.__scoutContextTarget = t;
    await send({ type: 'pageChip', tool: 'grab' });
  }

  // ---- Citations ---------------------------------------------------------------
  let article = null;
  addEventListener('mouseup', (e) => {
    if (!on() || ours(e) || kind === 'saving') return;
    setTimeout(() => {
      const sel = getSelection();
      const text = sel?.toString().replace(/\s+/g, ' ').trim() ?? '';
      const editable = sel?.anchorNode?.parentElement?.closest('input, textarea, [contenteditable=""], [contenteditable="true"]');
      if (text.length < 12 || text.length > 1200 || editable || !(article ??= isArticle())) {
        if (kind === 'cite') hide();
        return;
      }
      // After the last words you selected, where the pointer already is.
      const last = [...sel.getRangeAt(0).getClientRects()].at(-1) ?? sel.getRangeAt(0).getBoundingClientRect();
      const rect = { top: last.top, bottom: last.bottom, right: last.right + 34, below: true };
      show('cite', text, rect, button('Cite', null, cite, true));
    }, 0);
  });
  addEventListener('selectionchange', () => kind === 'cite' && !getSelection()?.toString().trim() && hide());

  // http pages have no clipboard API; the old copy command still works there
  // while the click counts. Says so if neither does.
  async function copyRich(text, html) {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([text], { type: 'text/plain' }), 'text/html': new Blob([html], { type: 'text/html' }) })]);
      return true;
    } catch {}
    const onCopy = (e) => {
      e.clipboardData.setData('text/plain', text);
      e.clipboardData.setData('text/html', html);
      e.preventDefault();
    };
    document.addEventListener('copy', onCopy, true);
    try {
      return document.execCommand('copy');
    } finally {
      document.removeEventListener('copy', onCopy, true);
    }
  }
  const quoted = (quote, item, style) => {
    const c = format(item, style);
    const q = quote.replace(/[<>&]/g, (ch) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[ch]);
    return { text: `“${quote}” ${c.text}`, html: `“${q}” ${c.html}` };
  };
  async function cite() {
    const quote = target;
    bar.replaceChildren(h('span', { className: 'said' }, 'Citing…'));
    const r = await send({ type: 'pageChip', tool: 'cite' });
    if (!r?.ok) return say('Couldn’t read this page’s details.');
    const out = quoted(quote, r.value.item, r.value.style);
    if (!(await copyRich(out.text, out.html).catch(() => false))) return say('Chrome wouldn’t let Scout copy on this page.', 3000);
    bar.replaceChildren(h('span', { className: 'said', role: 'status' }, 'Copied with the quote'), button('Add archived link', 'Archive', () => archive(quote)));
    setTimeout(() => kind === 'cite' && target === quote && hide(), 6000);
  }
  async function archive(quote) {
    bar.replaceChildren(h('span', { className: 'said' }, 'Asking the Internet Archive…'));
    const r = await send({ type: 'pageChip', tool: 'citeArchive' });
    if (!r?.ok) return say('The Internet Archive didn’t answer.');
    const out = quoted(quote, r.value.item, r.value.style);
    if (!(await copyRich(out.text, out.html).catch(() => false))) return say('Chrome wouldn’t let Scout copy on this page.', 3000);
    say(r.value.archived ? 'Copied, with the archived link' : 'Copied; no archived copy came back');
  }

  // ---- Transcript ------------------------------------------------------------------
  // A pause on a YouTube video, not the end of one. Gone when it plays again.
  addEventListener('pause', (e) => {
    const v = e.target;
    if (!on() || kind === 'saving' || !(v instanceof HTMLVideoElement) || !youtubeWatch() || v.ended || v.currentTime < 1) return;
    const player = v.closest('#movie_player, .html5-video-player') ?? v;
    const r = player.getBoundingClientRect();
    show('transcript', v, { top: r.top + 52, bottom: r.top + 52, right: r.right - 12 }, button('Transcript', null, transcript, true), button('Save video', null, saveVideo));
  }, true);
  addEventListener('play', (e) => kind === 'transcript' && e.target === target && hide(), true);
  async function transcript() {
    hide();
    await send({ type: 'pageChip', tool: 'transcript' });
  }

  // ---- Save a video ------------------------------------------------------------------
  // Point at a video for a second. YouTube's own page keeps it beside
  // Transcript, on a pause, so thumbnails that play on hover stay clear.
  let videoTimer = null;
  let overVideo = null;
  const inside = (v) => {
    const r = v.getBoundingClientRect();
    return { top: Math.max(r.top, 0) + 48, bottom: r.top + 48, right: Math.min(r.right, innerWidth) - 10 };
  };
  addEventListener('mouseover', (e) => {
    if (!on() || ours(e) || (youtube() && !location.pathname.startsWith('/shorts/'))) return;
    const v = videoAt(e.clientX, e.clientY);
    if (v === overVideo) return;
    overVideo = v;
    clearTimeout(videoTimer);
    if (kind === 'video' && v !== target) hide();
    if (!v || !savable(v)) return;
    videoTimer = setTimeout(() => {
      if (overVideo !== v || !v.isConnected || !on() || /^(cite|saving)$/.test(kind)) return;
      show('video', v, inside(v), button('Save video', null, saveVideo, true));
    }, HOVER_MS);
  }, { passive: true });

  // Pages can reach into the chip, so only your own click counts.
  async function saveVideo(e) {
    if (!e.isTrusted) return;
    const v = target;
    saying(v, 'Finding the video…');
    const [video] = await findVideos(v);
    const r = await send({ type: 'videoSave', video });
    if (!r?.ok) return ended(v, String(r?.error ?? 'Scout was just updated. Reload the page and try again.').replace(/^Error: /, ''));
    if (r.value.setup) hide();
  }
  // One line by the video, and a button if there's something to press.
  function saying(v, text, ...buttons) {
    const rect = v?.isConnected ? inside(v) : { top: 54, bottom: 54, right: innerWidth - 12 };
    show('saving', v, rect, h('span', { className: 'said', role: 'status' }, text), ...buttons);
  }
  let endTimer = null;
  function ended(v, text, ...buttons) {
    saying(v, text, ...buttons);
    clearTimeout(endTimer);
    endTimer = setTimeout(() => kind === 'saving' && bar.textContent.startsWith(text) && hide(), buttons.length ? 20_000 : 6000);
  }
  function videoJob({ job, phase, part, bytes, text, kind: why, url }) {
    if (!enabled()) return false;
    const v = kind === 'saving' ? target : null;
    if (phase === 'saving' || phase === 'updating') {
      const how = phase === 'updating' ? 'Updating yt-dlp, then trying again…' : typeof part === 'number' ? `Saving… ${Math.min(99, Math.floor(part * 100))}%` : bytes ? `Saving… ${Math.round(bytes / 1e6)} MB` : 'Saving…';
      saying(v, how, button('Cancel', null, () => (send({ type: 'videoCancel', job }), hide())));
    } else if (phase === 'failed' && why === 'signin') {
      ended(v, text, button('Use my sign-in', null, (e) => e.isTrusted && (saying(v, 'Trying with your sign-in…'), send({ type: 'videoSignedIn', url }))));
    } else ended(v, text);
    return true;
  }

  // ---- Links --------------------------------------------------------------------------
  // Only a link that carries tracking, a redirect or AMP. The check is Scout's
  // own rules, on this computer.
  let link = null;
  let linkTimer = null;
  addEventListener('mouseover', (e) => {
    if (ours(e)) return;
    const a = e.target.closest?.('a[href]');
    if (a === link) return;
    link = a;
    clearTimeout(linkTimer);
    // Time to reach the chip, which sits just under the link.
    if (kind === 'clean' && a !== target) setTimeout(() => kind === 'clean' && !bar.matches(':hover') && link !== target && hide(), 900);
    if (!on() || !a || !/^https?:/.test(a.href) || (kind && kind !== 'clean')) return;
    linkTimer = setTimeout(async () => {
      const r = await send({ type: 'pageChip', tool: 'clean', href: a.href });
      if (!r?.ok || !r.value.tracked || link !== a || !on() || (kind && kind !== 'clean')) return;
      const at = [...a.getClientRects()].find((b) => e.clientY >= b.top && e.clientY <= b.bottom) ?? a.getBoundingClientRect();
      show('clean', a, { top: at.top, bottom: at.bottom - 2, right: Math.min(at.right, Math.max(at.left + 150, e.clientX + 80)), below: true }, button('Copy clean link', null, () => copyClean(r.value.url), true));
    }, HOVER_MS);
  }, { passive: true });
  async function copyClean(url) {
    say((await copyRich(url, url.replace(/&/g, '&amp;')).catch(() => false)) ? 'Copied, without the tracking' : 'Chrome wouldn’t let Scout copy on this page.');
  }

  // ---- Papers ------------------------------------------------------------------------
  let title = null;
  let titleTimer = null;
  addEventListener('mouseover', (e) => {
    if (!on() || ours(e) || resting) return;
    const t = e.target.closest?.('h1');
    if (t === title) return;
    title = t;
    clearTimeout(titleTimer);
    if (kind === 'paper' && t !== target) return void setTimeout(() => kind === 'paper' && !bar.matches(':hover') && title !== target && hide(), 1200);
    if (!t || /^(cite|saving)$/.test(kind)) return;
    titleTimer = setTimeout(() => {
      const doi = title === t && on() && pageDoi(document, location.href);
      if (doi && kind !== 'saving') show('paper', t, wordsOf(t), button('Find free copy', 'OpenAlex', () => findCopy(doi), true));
    }, HOVER_MS);
  }, { passive: true });
  // Beside the words of the title, which rarely fill its box.
  const wordsOf = (t) => {
    const range = document.createRange();
    range.selectNodeContents(t);
    return range.getBoundingClientRect();
  };
  const openCopy = (copy) => {
    const b = button(copy.pdf ? 'Free PDF' : 'Free copy', copy.where.length > 34 ? `${copy.where.slice(0, 32)}…` : copy.where, () => open(copy.url, '_blank', 'noopener,noreferrer'), true);
    b.title = [copy.where, copy.version, copy.license].filter(Boolean).join(' · ');
    return b;
  };
  async function findCopy(doi) {
    const t = target;
    bar.replaceChildren(h('span', { className: 'said' }, 'Asking OpenAlex…'));
    const r = await send({ type: 'freeCopy', doi });
    if (kind !== 'paper' || target !== t) return;
    if (!r?.ok) return say(r?.error?.replace(/^\w*Error: /, '') ?? 'OpenAlex didn’t answer.', 4000);
    if (!r.value.copy) return say('No free copy that OpenAlex knows of', 3000);
    show('paper', t, wordsOf(t), openCopy(r.value.copy));
  }
  async function findUnasked() {
    const doi = on() && pageDoi(document, location.href);
    const r = doi && (await send({ type: 'freeCopy', doi, auto: true }));
    const copy = r?.ok && r.value.copy;
    if (!copy || !on()) return;
    resting = () => on() && show('free', null, { top: innerHeight / 2, bottom: innerHeight / 2, right: innerWidth - 8 }, openCopy(copy));
    if (!kind) resting();
  }
  if (papers) {
    // Publishers' own scripts settle first; a tab you never look at asks nothing.
    const go = () => document.visibilityState === 'visible' && (document.removeEventListener('visibilitychange', go), setTimeout(findUnasked, 1200));
    document.addEventListener('visibilitychange', go);
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', go, { once: true });
    else go();
  }

  chrome.runtime.onMessage.addListener((message, _sender, reply) => {
    if (message?.type === 'videoJob') reply(videoJob(message));
    if (message?.type === 'scoutPageFacts') reply(pageFacts());
  });
}
