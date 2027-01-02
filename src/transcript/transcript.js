// The transcript view: the video's words, timed, beside the video. Click a
// time to jump there; select words to copy them as a quote with a link to
// the moment; search; download as text, Markdown, SRT or WebVTT; ask for the
// key moments (Gemini Nano on the device, or Claude with your key, every
// quote checked against the transcript).
import { findQuote, paragraphs, quoteLine, stamp, timeLink, toMarkdown, toSrt, toText, toVtt } from '../shared/transcript.js';
import { closeOnIcon } from '../shared/close-on-icon.js';

closeOnIcon();

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const tabId = Number(params.get('tab'));
const inPanel = !params.has('popped');

const ask = async (message) => {
  const res = await chrome.runtime.sendMessage(message);
  if (!res?.ok) throw new Error(String(res?.error ?? 'No response').replace(/^Error: /, ''));
  return res.value;
};
const status = (text) => ($('status').textContent = text);

let data = null; // { video, segments, chapters, languages, auto }
let lines = []; // [{ el, start, end }]

function render() {
  const { video, segments, chapters, languages, auto } = data;
  document.title = `${video.title} · Transcript`;
  $('title').textContent = video.title;
  $('meta').textContent = [video.channel, video.published, video.length ? stamp(video.length) : '', `${segments.length} lines from ${data.methodName}`].filter(Boolean).join(' · ');
  $('auto').hidden = !auto;
  $('lang').hidden = languages.length < 2;
  $('lang').replaceChildren(
    ...languages.map((l, i) => {
      const o = Object.assign(document.createElement('option'), { value: String(i), textContent: l.name });
      o.selected = l.selected;
      return o;
    }),
  );

  const out = [];
  lines = [];
  for (const p of paragraphs(segments, chapters)) {
    if (p.chapter) out.push(Object.assign(document.createElement('h3'), { textContent: p.chapter }));
    const para = document.createElement('p');
    const t = Object.assign(document.createElement('button'), { type: 'button', className: 't-stamp', textContent: stamp(p.start) });
    t.dataset.t = String(p.start);
    t.title = 'Play from here';
    para.append(t);
    if (p.speaker) para.append(Object.assign(document.createElement('span'), { className: 't-speaker', textContent: `${p.speaker}:` }));
    for (const l of p.lines) {
      const span = Object.assign(document.createElement('span'), { className: 't-line', textContent: l.text });
      span.dataset.t = String(l.start);
      para.append(span, ' ');
      lines.push({ el: span, start: l.start, end: l.end });
    }
    out.push(para);
  }
  $('text').replaceChildren(...out);
  search();
}

async function load(extra = {}) {
  status('Reading the transcript…');
  try {
    data = await ask({ type: 'transcript', tabId, ...extra });
    status('');
    render();
  } catch (error) {
    $('title').textContent = 'No transcript';
    status(error.message);
  }
}

// ---- Following the video -------------------------------------------------------
let lastNow = null;
let userScrolled = 0;
addEventListener('wheel', () => (userScrolled = Date.now()), { passive: true });
addEventListener('touchmove', () => (userScrolled = Date.now()), { passive: true });
async function follow() {
  if (!data || document.hidden || !$('follow').checked) return;
  const where = await ask({ type: 'mediaTime', tabId }).catch(() => null);
  if (!where) return;
  if (data.video.kind === 'youtube' && where.id && where.id !== data.video.id) {
    status('This tab has moved to another video.');
    if (!$('status').querySelector('button')) {
      const b = Object.assign(document.createElement('button'), { type: 'button', className: 'btn link', textContent: 'Load its transcript' });
      b.onclick = () => load();
      $('status').append(' ', b);
    }
    return;
  }
  let now = null;
  for (const l of lines) {
    if (l.start <= where.t + 0.2) now = l;
    else break;
  }
  if (now === lastNow) return;
  lastNow?.el.classList.remove('now');
  now?.el.classList.add('now');
  lastNow = now;
  // Keep the line in view while the video plays, unless you've scrolled
  // away in the last few seconds to read something else.
  if (now && !where.paused && Date.now() - userScrolled > 4000) now.el.scrollIntoView({ block: 'center', behavior: 'smooth' });
}
setInterval(follow, 1000);

$('text').addEventListener('click', (e) => {
  const t = e.target.closest('.t-stamp, .t-line')?.dataset.t;
  if (t == null || (e.target.classList.contains('t-line') && String(getSelection()))) return;
  if (e.target.classList.contains('t-stamp') || e.altKey) ask({ type: 'mediaTime', tabId, seek: Number(t), play: true }).catch(() => {});
});
$('text').addEventListener('dblclick', (e) => {
  const t = e.target.closest('.t-line')?.dataset.t;
  if (t != null) ask({ type: 'mediaTime', tabId, seek: Number(t), play: true }).catch(() => {});
});

// ---- Quotes ------------------------------------------------------------------------
function selectionInfo() {
  const sel = getSelection();
  const text = String(sel ?? '').replace(/\s+/g, ' ').trim();
  if (!text || !sel.rangeCount || !$('text').contains(sel.anchorNode)) return null;
  const startEl = (sel.getRangeAt(0).startContainer.parentElement ?? sel.anchorNode.parentElement)?.closest('.t-line');
  const t = startEl ? Number(startEl.dataset.t) : findQuote(data.segments, text) ?? 0;
  return { text: text.replace(/^\d+:\d{2}(:\d{2})?\s*/, ''), t };
}
document.addEventListener('selectionchange', () => {
  const info = selectionInfo();
  const box = $('quote');
  if (!info) return (box.hidden = true);
  const r = getSelection().getRangeAt(0).getBoundingClientRect();
  box.hidden = false;
  box.style.left = `${Math.max(8, Math.min(innerWidth - box.offsetWidth - 8, r.left))}px`;
  box.style.top = `${r.bottom + 8 + box.offsetHeight > innerHeight ? r.top - box.offsetHeight - 8 : r.bottom + 8}px`;
});
$('quote-copy').onclick = async () => {
  const info = selectionInfo();
  if (!info) return;
  await navigator.clipboard.writeText(quoteLine(info.text, data.video, info.t));
  status(`Copied the quote, timed at ${stamp(info.t)}.`);
  $('quote').hidden = true;
};
$('quote-link').onclick = async () => {
  const info = selectionInfo();
  if (!info) return;
  await navigator.clipboard.writeText(timeLink(data.video, info.t));
  status(`Copied a link to ${stamp(info.t)}.`);
  $('quote').hidden = true;
};

// ---- Search ----------------------------------------------------------------------------
let hits = [];
let hit = -1;
function search() {
  for (const m of $('text').querySelectorAll('mark')) m.replaceWith(...m.childNodes);
  $('text').normalize();
  hits = [];
  hit = -1;
  const q = $('search').value.trim().toLowerCase();
  if (q.length < 2) return ($('count').textContent = '');
  for (const l of lines) {
    const node = l.el.firstChild;
    const text = node?.data ?? '';
    const parts = [];
    let from = 0;
    for (let at = text.toLowerCase().indexOf(q); at >= 0; at = text.toLowerCase().indexOf(q, at + q.length)) {
      parts.push(text.slice(from, at));
      const m = Object.assign(document.createElement('mark'), { textContent: text.slice(at, at + q.length) });
      parts.push(m);
      hits.push(m);
      from = at + q.length;
    }
    if (parts.length) l.el.replaceChildren(...parts, text.slice(from));
  }
  $('count').textContent = hits.length ? `${hits.length} ${hits.length === 1 ? 'match' : 'matches'}` : 'No matches';
  if (hits.length) next();
}
function next(back = false) {
  if (!hits.length) return;
  hits[hit]?.classList.remove('here');
  hit = (hit + (back ? -1 : 1) + hits.length) % hits.length;
  hits[hit].classList.add('here');
  hits[hit].scrollIntoView({ block: 'center' });
  userScrolled = Date.now();
}
let searchTimer = null;
$('search').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(search, 150);
});
$('search').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    next(e.shiftKey);
  }
});

// ---- Copy, download, key moments --------------------------------------------------------
const opts = () => ({ times: $('times').checked, chapters: data.chapters });
$('copy').onclick = async () => {
  if (!data) return;
  await navigator.clipboard.writeText(`${data.video.title}\n${[data.video.channel, data.video.published, data.video.url].filter(Boolean).join(' · ')}\n\n${toText(data.segments, opts())}`);
  status('Copied the transcript.');
};
$('export').onchange = (e) => {
  const kind = e.target.value;
  e.target.value = '';
  if (!data || !kind) return;
  const body = { txt: () => toText(data.segments, opts()), md: () => toMarkdown(data.segments, data.video, data.chapters), srt: () => toSrt(data.segments), vtt: () => toVtt(data.segments) }[kind]();
  const name = `${data.video.title.replace(/[\\/:*?"<>|]+/g, '').slice(0, 80) || 'transcript'}.${kind}`;
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([body], { type: 'text/plain' })), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
};

$('moments').onclick = async (e) => {
  if (!data) return;
  const button = e.currentTarget;
  button.disabled = true;
  status('Finding the key moments…');
  try {
    const r = await ask({ type: 'summarizeTranscript', segments: data.segments, video: data.video });
    const box = $('summary');
    const parts = [Object.assign(document.createElement('p'), { className: 'lead', textContent: 'Key moments' })];
    if (r.summary) parts.push(Object.assign(document.createElement('p'), { textContent: r.summary }));
    const ul = document.createElement('ul');
    for (const m of r.points) {
      const row = document.createElement('li');
      if (m.t != null) {
        const t = Object.assign(document.createElement('button'), { type: 'button', className: 't-stamp', textContent: stamp(m.t) });
        t.onclick = () => ask({ type: 'mediaTime', tabId, seek: m.t, play: true }).catch(() => {});
        row.append(t);
      }
      const body = Object.assign(document.createElement('div'), { textContent: m.point });
      if (m.quote) {
        body.append(Object.assign(document.createElement('q'), { textContent: m.quote }));
        if (!m.verified) body.append(Object.assign(document.createElement('span'), { className: 'unverified', textContent: 'These words aren’t in the transcript as quoted.' }));
      }
      row.append(body);
      ul.append(row);
    }
    parts.push(ul, Object.assign(document.createElement('p'), { className: 'meta', textContent: `By ${r.by}.` }));
    box.replaceChildren(...parts);
    box.hidden = false;
    status('');
  } catch (error) {
    status(error.message);
  } finally {
    button.disabled = false;
  }
};

$('lang').onchange = (e) => {
  const l = data.languages[Number(e.target.value)];
  if (l) load(l.params ? { params: l.params } : { lang: l.lang });
};

// ---- Leaving -------------------------------------------------------------------------------
$('back').onclick = async () => {
  if (inPanel) {
    await ask({ type: 'closeTranscript', tabId }).catch(() => {});
    location.href = '../sidepanel/panel.html';
  } else window.close();
};
$('back').hidden = !inPanel;
$('pop').hidden = !inPanel;
$('pop').onclick = () => chrome.tabs.create({ url: `${location.pathname}?tab=${tabId}&popped=1` });

load();
