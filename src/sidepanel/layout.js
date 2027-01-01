// Builds the parts of the panel that come from data: the mark, the seats and
// the dock, the drawers and Find (from the tool registry), and the Settings
// home list (from the sub-pages in panel.html). Imported before panel.js runs,
// so every button panel.js binds to already exists.
import { TOOLS, TOOL_GROUPS, CAPTURE_SCOPES, icon } from '../shared/tools.js';
import { RANGER } from '../shared/mark.js';
import { DRAWERS, SEAT } from '../shared/desk.js';
import { contrast, parseHex } from '../shared/color.js';

const $ = (id) => document.getElementById(id);
const html = (s) => {
  const t = document.createElement('template');
  t.innerHTML = s.trim();
  return t.content.firstElementChild;
};
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const mac = /Mac/.test(navigator.platform);
export const keys = (s) => (mac ? s.replace('Alt+Shift+', '⌥⇧') : s);

$('mark').innerHTML = RANGER;

// Only what leaves the browser is marked, with who gets it; on-device is the
// default and goes unsaid. The tooltip has the detail.
const asks = ({ kind, to, text }) => (kind === 'local' ? '' : to ?? text);
const sendsMark = (sends) => (asks(sends) ? `<span class="sends ${sends.kind}" title="${esc(sends.text)}">${icon('up')}${esc(asks(sends))}</span>` : '');

// ---- The tiles ----------------------------------------------------------------
// Two kinds. Instruments show something: your last picture, what Scout stopped
// here, the last font and color you picked, the week. Buttons are an icon.
// Every one stays in its place; three buttons (Understand, Keep, Fix) change
// what they offer with the page, and wear blue when they do. Point at any of
// them and the tile that talks says what it is and who it contacts.
const TILES = [['understand', 'spark'], ['keep', 'save'], ['fix', 'zap'], ['design', 'dropper']];
const ENDS = [['today', 'history', 'Today'], ['settings', 'sliders', 'Settings'], ['find', 'tiles', 'All tools']];
const toolOf = (id) => TOOLS.find((t) => t.id === id);

const FIXED = [['full', 'cap-full'], ['rec', 'rec-tab'], ['ask', 'investigate'], ['cite', 'cite-open']];
// What each changing tile offers when the page suggests nothing, or suggests
// something that already has a tile of its own.
const USUAL = { understand: 'tech-scan', keep: 'evidence', fix: 'zap-open' };
const OWN_TILE = new Set([...FIXED.map(([, id]) => id), 'font-find', 'color-pick']);

const button = (area, id) => html(`<button type="button" class="tile" data-area="${area}" data-proxy="${id}"></button>`);
function fillButton(b, id, out = toolOf(id).sends.kind !== 'local') {
  if (b.dataset.proxy === id && b.dataset.out === String(out)) return;
  b.dataset.proxy = id;
  b.dataset.out = String(out);
  b.innerHTML = `${icon(toolOf(id).icon)}${out ? '<span class="out"></span>' : ''}`;
}

$('ends').append(...ENDS.map(([key, ic, name]) => html(`<button type="button" data-view="${key}" aria-label="${name}" title="${name}">${icon(ic, 18)}</button>`)));
$('seats').append(
  // Above Capture, so the way out comes first.
  html(`<button type="button" class="leave" id="leave" data-area="leave" hidden>${icon('back', 24)}<span class="label">Leave this page</span></button>`),
  html(`<div class="tile shot" data-area="shot"><button type="button" id="capture-run"><canvas id="last-shot" hidden></canvas><svg class="frame" viewBox="0 0 100 72" aria-hidden="true"><path d="M2 16V2h14M84 2h14v14M98 56v14H84M16 70H2V56"/></svg><span class="fab"></span><span class="label"></span></button><button type="button" id="capture-open" data-view="capture" aria-label="Every way to capture">${icon('list', 18)}</button></div>`),
  html(`<button type="button" class="tile dial" id="dial" data-area="dial" data-view="page"><svg viewBox="0 0 120 120" aria-hidden="true">${Array.from({ length: 40 }, (_, i) => `<path d="M60 6v9" transform="rotate(${i * 9} 60 60)"/>`).join('')}</svg><b></b><small></small></button>`),
  html('<div class="tile say" data-area="say"><p id="aside" hidden></p><div id="point" aria-hidden="true" hidden><b></b><p></p><small></small></div></div>'),
  ...FIXED.map(([area, id]) => button(area, id)),
  html(`<button type="button" class="tile type" id="specimen" data-area="type" data-proxy="font-find"><span class="ag" aria-hidden="true">Ag</span><small></small></button>`),
  html(`<button type="button" class="tile color" id="swatch" data-area="color" data-proxy="color-pick">${icon('dropper')}</button>`),
  html('<button type="button" class="tile week" id="week" data-area="week" data-proxy="open-report"><span></span></button>'),
  ...Object.entries(USUAL).map(([seat, id]) => Object.assign(button(seat, id), { id: `seat-${seat}` })),
);
for (const [area, id] of FIXED) fillButton($('seats').querySelector(`[data-area="${area}"]`), id);
$('dock').append(
  html('<button type="button" id="dock-capture"></button>'),
  ...[...TILES.map(([key, ic]) => [key, ic, DRAWERS[key][0]]), ...ENDS].map(([key, ic, name]) => html(`<button type="button" data-view="${key}" aria-label="${name}" title="${name}">${icon(ic, 20)}</button>`)),
);

// Scout's line sits in its tile on a quiet page, and on top when it's a
// warning with reasons to read. Moved only when that changes.
export function setTone(tone) {
  document.body.dataset.tone = tone;
  const home = tone ? document.querySelector('main[data-panel="desk"]') : $('seats').querySelector('.say');
  if ($('hero').parentElement === home) return;
  home.prepend($('hero'));
  if (tone) $('lede').after($('notes'));
  else document.querySelector('.report-head').append($('notes'));
  point(null);
}
// Small doubts that don't make a page a warning: counted in the tile, listed
// under What Scout saw here.
export function setAside(n) {
  $('aside').hidden = !n || Boolean(document.body.dataset.tone);
  $('aside').textContent = n === 1 ? 'One thing to check' : `${n} things to check`;
}

// What the changing tiles offer on this page: { understand: 'free-copy', … },
// '' for nothing. A tile presses the real button in its drawer, and is off
// whenever that one is.
let citeAsks = false;
export function setSeats(seats, { doi = false } = {}) {
  citeAsks = doi;
  for (const [seat, usual] of Object.entries(USUAL)) {
    const wanted = seats[seat] && !OWN_TILE.has(seats[seat]) ? seats[seat] : '';
    const b = $(`seat-${seat}`);
    fillButton(b, wanted || usual);
    b.classList.toggle('for-here', Boolean(wanted) && wanted !== usual);
  }
  fillButton($('seats').querySelector('[data-area="cite"]'), 'cite-open', doi);
  for (const b of $('seats').querySelectorAll('[data-proxy]')) {
    const real = $(b.dataset.proxy);
    b.disabled = real.disabled;
    const pressed = real.getAttribute('aria-pressed');
    if (pressed === null) b.removeAttribute('aria-pressed');
    else b.setAttribute('aria-pressed', pressed);
    const says = b.id === 'capture-run' ? null : caption(b);
    if (says) b.setAttribute('aria-label', `${says.name}. ${says.about}${says.to ? `. ${says.to}` : ''}`);
  }
}

// ---- Pointing: the tile that talks names what you point at --------------------
function caption(b) {
  if (b.id === 'dial') return { name: 'What Scout saw here', about: b.dataset.says ?? '' };
  if (b.id === 'week') return { name: 'Your week', about: b.dataset.says ?? '' };
  if (b.id === 'capture-open') return { name: 'Every way to capture', about: DRAWERS.capture[1] };
  const t = toolOf(b.dataset.proxy);
  if (!t) return null;
  if (b.classList.contains('recording')) return { name: 'Stop recording', about: 'The video opens when it’s ready' };
  const out = t.sends.kind !== 'local' && (t.id !== 'cite-open' || citeAsks);
  return { name: t.bar ?? SEAT[t.id] ?? t.label, about: b.dataset.says ?? t.about, to: out ? `Sends: ${t.sends.text}` : '', out };
}
function point(b) {
  const box = $('point');
  const says = b && caption(b);
  box.hidden = !says;
  box.parentElement.classList.toggle('pointing', Boolean(says));
  if (!says) return;
  box.querySelector('b').textContent = says.name;
  box.querySelector('p').textContent = says.about;
  box.querySelector('small').textContent = says.to ?? '';
}
const pointed = (e) => point(e.target.closest?.('#seats button:not(#leave)'));
$('seats').addEventListener('pointerover', pointed);
$('seats').addEventListener('pointerleave', () => point(null));
$('seats').addEventListener('focusin', (e) => e.target.matches(':focus-visible') && pointed(e));
$('seats').addEventListener('focusout', () => point(null));

// ---- What the instruments show --------------------------------------------------
// stopped: trackers and ads kept off this page. off: why blocking isn't on.
export function setDial({ stopped = 0, off = '', says = '' }) {
  const d = $('dial');
  d.querySelector('b').textContent = off ? 'Off' : stopped.toLocaleString('en-US');
  d.querySelector('b').classList.toggle('long', Boolean(off) || stopped > 99);
  d.querySelector('small').textContent = off || 'stopped here';
  d.querySelectorAll('path').forEach((p, i) => p.classList.toggle('lit', !off && i < stopped));
  d.dataset.says = says;
  d.setAttribute('aria-label', `What Scout saw here. ${off || `${stopped} stopped`}`);
}

// Seven days of trackers and ads stopped, today last. History is kept by UTC
// day (background/activity.js), so the days are counted the same way.
export function setWeek(history = {}, now = Date.now()) {
  const days = Array.from({ length: 7 }, (_, i) => history[new Date(now - (6 - i) * 86_400_000).toISOString().slice(0, 10)]?.blocked ?? {}).map((d) => (d.trackers ?? 0) + (d.ads ?? 0));
  const most = Math.max(1, ...days);
  const total = days.reduce((a, n) => a + n, 0);
  const b = $('week');
  b.firstElementChild.replaceChildren(...days.map((n) => {
    const bar = document.createElement('i');
    bar.style.height = `${Math.max(7, Math.round((n / most) * 100))}%`;
    return bar;
  }));
  b.dataset.says = total ? `${total.toLocaleString('en-US')} trackers and ads stopped in seven days` : 'Nothing stopped yet';
  b.setAttribute('aria-label', `Your week. ${b.dataset.says}`);
}

// The last color you picked, on its own tile.
export function setSwatch(hex) {
  const rgb = hex && parseHex(hex);
  const b = $('swatch');
  b.classList.toggle('picked', Boolean(rgb));
  b.style.background = rgb ? hex : '';
  b.style.color = rgb ? (contrast(rgb, [255, 255, 255]) >= 3 ? '#fff' : '#14181a') : '';
  if (rgb) b.dataset.says = `Last: ${hex}. Any pixel on your screen, copied as hex`;
}

// The last font you found. Its letters are a picture drawn on the page where
// you found it, because the panel can't load another site's font.
export function setSpecimen(font) {
  const ag = $('specimen').querySelector('.ag');
  const drawn = /^data:image\/png;base64,[\w+/=]+$/.test(font?.glyphs ?? '');
  ag.style.maskImage = drawn ? `url(${font.glyphs})` : '';
  ag.classList.toggle('drawn', drawn);
  $('specimen').querySelector('small').textContent = drawn ? font.name : 'Find a font';
  if (drawn) $('specimen').dataset.says = `Last: ${font.name}, ${font.weight}, ${font.size}`;
}

// The last picture you took, while Scout still has it (a day).
let shown = '';
export async function setLastShot(clip) {
  const canvas = $('last-shot');
  if ((clip?.id ?? '') === shown) return;
  shown = clip?.id ?? '';
  canvas.hidden = true;
  if (!clip) return;
  try {
    const picture = await createImageBitmap(clip.blob, { resizeWidth: 420, resizeQuality: 'medium' });
    if (clip.id !== shown) return;
    canvas.width = 420;
    canvas.height = Math.min(picture.height, 420); // a long page shows its top
    canvas.getContext('2d').drawImage(picture, 0, 0);
    canvas.hidden = false;
  } catch {} // a picture that won't open leaves the empty frame
}

// ---- Views ------------------------------------------------------------------
// The desk, a drawer, Find, what Scout saw, Today, Settings. One at a time;
// away from the desk the seats fold into the dock.
let view = 'desk';
export const currentView = () => view;
export function showView(name) {
  view = name;
  const drawer = DRAWERS[name] ? name : '';
  const panel = drawer || name === 'find' ? 'tools' : name;
  for (const m of document.querySelectorAll('main[data-panel]')) m.hidden = m.dataset.panel !== panel;
  $('seats').hidden = name !== 'desk';
  $('dock').hidden = name === 'desk';
  $('where').hidden = $('ends').hidden = name !== 'desk';
  point(null);
  $('home').hidden = name === 'desk';
  for (const b of $('dock').children) b.setAttribute('aria-current', String((b.dataset.view ?? 'capture') === name));
  if (panel === 'tools') openDrawer(drawer);
  if (name === 'settings' && !$('settings-search').value) openSub(null);
  document.querySelector(`main[data-panel="${panel}"]`).scrollTop = 0;
  if (name === 'find') $('tool-search').focus();
}
// "What Scout saw here" shows everything; a tool's answer shows by itself.
export function showAnswer(cardId, waiting = '') {
  const page = document.querySelector('main[data-panel="page"]');
  page.classList.toggle('solo', Boolean(cardId));
  for (const c of $('results').querySelectorAll('.card')) c.classList.toggle('aside', Boolean(cardId) && c.id !== cardId);
  $('waiting').textContent = waiting;
  $('waiting').hidden = !waiting;
  showView('page');
}

// ---- Drawers and Find ---------------------------------------------------------
// One line per tool: icon, name, and who it contacts if anything leaves.
const groups = $('tool-groups');
const capture = TOOLS.filter((t) => t.group === 'capture');
const row = (t) => {
  const b = html(`<button type="button" class="tool" id="${t.id}" title="${esc(t.about)}${t.sends.kind === 'local' ? '' : ` · ${esc(t.sends.text)}`}" data-search="${esc(`${t.label} ${t.about} ${t.sends.text} ${t.scope ?? ''} ${t.group}`)}" data-sends="${t.sends.kind}">${icon(t.icon)}<span class="t"><span class="label">${esc(t.label)}</span></span>${sendsMark(t.sends)}${t.shortcut ? `<kbd>${keys(t.shortcut)}</kbd>` : ''}</button>`);
  if (t.id === 'xray' || t.id === 'watch') b.setAttribute('aria-pressed', 'false');
  return b;
};
const section = (key, drawer, name, list) => {
  const sec = html(`<section data-group="${key}" data-drawer="${drawer}"><h3 class="group-title">${esc(name)}</h3><div class="group"></div></section>`);
  sec.querySelector('.group').append(...list.map(row));
  return sec;
};
for (const [scope, name] of CAPTURE_SCOPES) groups.append(section(`capture-${scope}`, 'capture', name, capture.filter((t) => t.scope === scope)));
for (const [key, name] of TOOL_GROUPS.filter(([k]) => k !== 'capture')) groups.append(section(key, key, name, TOOLS.filter((x) => x.group === key)));
// The address box belongs to "Links as PDFs", the citation list to Keep.
$('cap-list-open').closest('section').append($('cap-list-form'));
groups.querySelector('[data-group="keep"]').after($('citations-section'));

function openDrawer(drawer) {
  $('find-box').hidden = Boolean(drawer);
  $('drawer-name').textContent = drawer ? DRAWERS[drawer][0] : 'Everything Scout can do.';
  $('drawer-says').textContent = drawer ? DRAWERS[drawer][1] : '';
  groups.dataset.open = drawer;
  $('tool-search').value = '';
  find('');
}

// Tools with nothing to work on here keep their place and say so.
export function placeTools(misfits) {
  for (const t of TOOLS) $(t.id).classList.toggle('misfit', misfits.has(t.id));
}
// Shows what a tool already found here.
export function setResult(id, text) {
  const b = $(id);
  if (!b) return;
  let r = b.querySelector('.result');
  if (!text) return r?.remove();
  if (!r) b.querySelector('.t').append((r = html('<span class="result"></span>')));
  r.textContent = text;
}
// Changes a tool's visible label without disturbing its icon and mark.
export function setLabel(id, text) {
  const node = $(id)?.querySelector('.label');
  if (node) node.textContent = text;
}

// Find filters every tool, hides groups left empty, and looks in Settings too.
function find(text) {
  const q = text.trim().toLowerCase();
  const { open } = groups.dataset;
  let any = false;
  for (const sec of groups.querySelectorAll('section[data-group]')) {
    let shown = 0;
    for (const b of sec.querySelectorAll('[data-search]')) {
      const hit = open ? sec.dataset.drawer === open : !q || b.dataset.search.toLowerCase().includes(q);
      b.hidden = !hit;
      shown += hit;
    }
    sec.hidden = !shown;
    any ||= shown > 0;
  }
  groups.classList.toggle('no-list', open !== 'keep');
  const found = q.length > 1 ? settingsMatching(q) : [];
  $('found-settings').hidden = !found.length;
  $('found-list').replaceChildren(...found);
  $('tools-empty').hidden = any || found.length > 0;
  $('tools-empty').textContent = `Scout has nothing called “${text.trim()}”.`;
}
$('tool-search').addEventListener('input', (e) => find(e.target.value));

const labelOf = (li) => {
  const span = li.querySelector('span');
  const node = span && [...span.childNodes].find((n) => n.nodeType === 3 && n.data.trim());
  return (node?.data ?? span?.querySelector('span')?.textContent ?? '').trim();
};
function settingsMatching(q) {
  const out = [];
  for (const page of document.querySelectorAll('.sub-page')) {
    for (const li of page.querySelectorAll('ul.group > li')) {
      const label = labelOf(li);
      if (!label || !li.textContent.toLowerCase().includes(q)) continue;
      const item = html(`<li><button type="button" class="nav-row"><span class="t"><span class="label">${esc(label)}</span><span class="sum">${esc(page.dataset.title)}</span></span>${icon('chev')}</button></li>`);
      item.firstElementChild.onclick = () => {
        showView('settings');
        openSub(page.dataset.sub);
        li.scrollIntoView({ block: 'center' });
        li.classList.add('found');
        setTimeout(() => li.classList.remove('found'), 1600);
      };
      out.push(item);
    }
  }
  return out.slice(0, 6);
}

// ---- Capture ------------------------------------------------------------------
// The big tile repeats your last capture, or takes an area. On a page Chrome keeps
// extensions out of, it captures a window.
const LAST = 'scout-capture-last';
let last = 'cap-area';
try {
  last = localStorage.getItem(LAST) || last;
} catch {}
let here = 'cap-area'; // what this page allows
export function setCapture(kind = here, recording = false) {
  here = kind;
  const id = recording ? 'rec-tab' : here === 'cap-area' ? last : capture.find((t) => t.id === last)?.scope === 'tab' ? here : last;
  const t = capture.find((x) => x.id === id) ?? capture.find((x) => x.id === 'cap-area');
  const label = recording ? 'Stop recording' : t.bar;
  for (const b of [$('capture-run'), $('dock-capture')]) {
    b.dataset.proxy = t.id;
    b.classList.toggle('recording', recording);
  }
  $('capture-run').querySelector('.fab').innerHTML = icon(t.icon);
  $('capture-run').querySelector('.label').textContent = label;
  const rec = $('seats').querySelector('[data-area="rec"]');
  rec.classList.toggle('recording', recording);
  rec.setAttribute('aria-label', recording ? label : toolOf('rec-tab').bar);
  $('dock-capture').title = recording ? label : `${t.about}${t.shortcut ? ` (${keys(t.shortcut)})` : ''}`;
  $('dock-capture').innerHTML = icon(t.icon, 20);
  $('dock-capture').setAttribute('aria-label', label);
}
setCapture();
// Whatever starts a capture here, the big tile repeats it next time.
for (const t of capture)
  $(t.id).addEventListener('click', () => {
    if (t.id === 'rec-tab' && $(t.id).classList.contains('recording')) return;
    last = t.id;
    setCapture();
    try {
      localStorage.setItem(LAST, t.id);
    } catch {}
  });

document.addEventListener('click', (e) => {
  const proxy = e.target.closest('[data-proxy]');
  if (proxy) return $(proxy.dataset.proxy)?.click();
  const to = e.target.closest('[data-view]')?.dataset.view;
  if (to === 'page') showAnswer('');
  else if (to) showView(to);
});
// Esc puts you back at the desk; / finds anything.
document.addEventListener('keydown', (e) => {
  const typing = e.target.closest?.('input, textarea, select');
  if (e.key === 'Escape' && view !== 'desk' && !(typing && typing.value && typing.type === 'search')) showView('desk');
  if (e.key === '/' && !typing) {
    e.preventDefault();
    showView('find');
  }
});

// ---- Settings: home rows that open sub-pages, and search across them -------
const pages = [...document.querySelectorAll('.sub-page')];
const nav = $('settings-nav');
for (const page of pages) {
  const key = page.dataset.sub;
  nav.append(html(`<li><button type="button" class="nav-row" data-open="${key}">${icon(page.dataset.icon)}<span class="t"><span class="label">${esc(page.dataset.title)}</span><span class="sum" id="sum-${key}"></span></span>${icon('chev')}</button></li>`));
  page.prepend(html(`<div class="sub-head"><button type="button" class="icon-btn" data-back aria-label="Back to settings">${icon('back')}</button><h2 tabindex="-1">${esc(page.dataset.title)}</h2></div>`));
}

export function openSub(key) {
  $('settings-home').hidden = $('settings-line').hidden = Boolean(key);
  for (const page of pages) page.hidden = page.dataset.sub !== key;
  document.querySelector('main[data-panel="settings"]').scrollTop = 0;
  if (key) document.querySelector(`.sub-page[data-sub="${key}"] h2`)?.focus();
}
nav.addEventListener('click', (e) => {
  const row = e.target.closest('[data-open]');
  if (row) openSub(row.dataset.open);
});
for (const back of document.querySelectorAll('[data-back]'))
  back.addEventListener('click', () => {
    const from = back.closest('.sub-page').dataset.sub;
    openSub(null);
    nav.querySelector(`[data-open="${from}"]`)?.focus();
  });

// Search shows every sub-page at once and hides what doesn't match: rows,
// then titles and footnotes whose group has nothing left.
const main = document.querySelector('main[data-panel="settings"]');
$('settings-search').addEventListener('input', (e) => {
  const q = e.target.value.trim().toLowerCase();
  main.classList.toggle('searching', Boolean(q));
  if (!q) {
    for (const node of main.querySelectorAll('[data-search-hidden]')) {
      node.hidden = false;
      delete node.dataset.searchHidden;
    }
    openSub(null);
    $('settings-empty').hidden = true;
    return;
  }
  $('settings-home').hidden = $('settings-line').hidden = true;
  const hide = (node, yes) => {
    if (yes) {
      node.hidden = true;
      node.dataset.searchHidden = '1';
    } else if (node.dataset.searchHidden) {
      node.hidden = false;
      delete node.dataset.searchHidden;
    }
  };
  let total = 0;
  for (const page of pages) {
    page.hidden = false;
    let inPage = 0;
    // A page's own name finds its settings only when that's the whole search.
    const titleHit = page.dataset.title.toLowerCase() === q;
    for (const list of page.querySelectorAll('ul.group, form.form')) {
      let inList = 0;
      for (const item of list.querySelectorAll(':scope > li')) {
        const hit = titleHit || item.textContent.toLowerCase().includes(q) || [...item.querySelectorAll('input, select')].some((f) => (f.getAttribute('aria-label') ?? '').toLowerCase().includes(q));
        hide(item, !hit);
        inList += hit;
      }
      if (list.matches('form.form')) inList = titleHit || list.textContent.toLowerCase().includes(q) ? 1 : 0;
      hide(list, !inList);
      inPage += inList;
    }
    // A group title stays when anything up to the next title is visible.
    for (const h of page.querySelectorAll('h3.group-title')) {
      let n = h.nextElementSibling;
      let visible = false;
      while (n && !n.matches('h3.group-title')) {
        if ((n.matches('ul.group, form') || n.querySelector?.('ul.group')) && !n.hidden) visible = true;
        n = n.nextElementSibling;
      }
      hide(h, !visible);
    }
    for (const f of page.querySelectorAll('.intro, .footnote, .footer-actions')) hide(f, !titleHit && !f.textContent.toLowerCase().includes(q));
    if (!inPage) hide(page, true);
    else if (page.dataset.searchHidden) hide(page, false);
    total += inPage;
  }
  $('settings-empty').hidden = total > 0;
  $('settings-empty').textContent = `No setting matches “${e.target.value.trim()}”.`;
});

// An answer closes with ×; alone on the screen, that's back to the desk.
document.addEventListener('click', (e) => {
  const x = e.target.closest('[data-close]');
  if (!x) return;
  x.closest('.card').hidden = true;
  if (document.querySelector('main[data-panel="page"]').classList.contains('solo')) showView('desk');
});
export function cardHead(title) {
  return html(`<div class="card-head"><p class="lead">${esc(title)}</p><button type="button" class="icon-btn" data-close aria-label="Close">${icon('close')}</button></div>`);
}
