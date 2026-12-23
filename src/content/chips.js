// Tools on the page: one small chip that appears when you point at something
// a tool can use, and leaves when you move on. Nothing shows when a page
// loads. Hover a table for a second: Grab table. Select a sentence on an
// article: Cite, with the quote. Pause a YouTube video: Transcript. Anything
// that sends data out says where on the chip and waits for the click.
//
// Bundled into dist/guard.js (top frame, http and https only). Off with
// Settings → Protection → Tools on the page, on a paused site, and while you
// see a site without Scout. Esc hides the chips on this page until reload.
import { format } from '../shared/cite.js';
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

const youtubeWatch = () => /(^|\.)youtube\.com$/.test(location.hostname) && location.pathname === '/watch';

// What the panel's Tools tab sorts by.
export function pageFacts(doc = document) {
  return {
    tables: [...doc.querySelectorAll('table')].filter(grabbable).length,
    article: isArticle(doc),
    video: youtubeWatch() || [...doc.querySelectorAll('video')].some((v) => v.duration > 0 || v.querySelector('track')),
  };
}

export function installChips({ enabled, send }) {
  let off = false; // Esc: none on this page until reload
  const on = () => enabled() && !off;

  const host = document.createElement('scout-chip');
  host.style.cssText = 'all: initial; position: fixed; inset: 0; z-index: 2147483646; pointer-events: none;';
  const root = host.attachShadow({ mode: 'open' });
  const bar = h('div', { className: 'chip', role: 'toolbar', 'aria-label': 'Scout', hidden: true });
  root.append(
    h('style', {}, `${TOOL_CSS}
    .chip { position: fixed; display: flex; align-items: center; gap: 4px; padding: 3px; border-radius: 999px; background: var(--paper); border: 1px solid var(--line); box-shadow: 0 6px 18px -8px rgba(0,0,0,.35); pointer-events: auto; font-size: 12px; }
    .chip button { padding: 4px 10px; border: 0; font-size: 12px; }
    .chip .to { font-weight: 500; color: var(--quiet); margin-left: 4px; }
    .chip .said { padding: 4px 10px; color: var(--quiet); font-weight: 600; font-size: 12px; white-space: nowrap; }`),
    bar,
  );
  let attached = false;
  let kind = null; // 'grab' | 'cite' | 'transcript'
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
    const top = rect.top > 44 ? rect.top - 38 : Math.min(innerHeight - 40, rect.bottom + 6);
    Object.assign(bar.style, { left: `${left}px`, top: `${top}px` });
  }
  function hide() {
    bar.hidden = true;
    kind = target = null;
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
  addEventListener('scroll', () => kind && kind !== 'transcript' && hide(), { capture: true, passive: true });

  // ---- Tables ----------------------------------------------------------------
  let hoverTimer = null;
  let hovered = null;
  addEventListener('mouseover', (e) => {
    if (!on() || ours(e)) return;
    const t = e.target.closest?.('table');
    if (t === hovered) return;
    hovered = t;
    clearTimeout(hoverTimer);
    if (kind === 'grab' && t !== target) hide();
    if (!t || !grabbable(t) || kind === 'cite') return;
    hoverTimer = setTimeout(() => {
      if (hovered !== t || !on()) return;
      show('grab', t, t.getBoundingClientRect(), button('Grab table', null, grab, true));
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
    if (!on() || ours(e)) return;
    setTimeout(() => {
      const sel = getSelection();
      const text = sel?.toString().replace(/\s+/g, ' ').trim() ?? '';
      const editable = sel?.anchorNode?.parentElement?.closest('input, textarea, [contenteditable=""], [contenteditable="true"]');
      if (text.length < 12 || text.length > 1200 || editable || !(article ??= isArticle())) {
        if (kind === 'cite') hide();
        return;
      }
      const rect = sel.getRangeAt(0).getBoundingClientRect();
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
    if (!on() || !(v instanceof HTMLVideoElement) || !youtubeWatch() || v.ended || v.currentTime < 1) return;
    const player = v.closest('#movie_player, .html5-video-player') ?? v;
    const r = player.getBoundingClientRect();
    show('transcript', v, { top: r.top + 52, bottom: r.top + 52, right: r.right - 12 }, button('Transcript', null, transcript, true));
  }, true);
  addEventListener('play', (e) => kind === 'transcript' && e.target === target && hide(), true);
  async function transcript() {
    hide();
    await send({ type: 'pageChip', tool: 'transcript' });
  }

  chrome.runtime.onMessage.addListener((message, _sender, reply) => {
    if (message?.type === 'scoutPageFacts') reply(pageFacts());
  });
}
