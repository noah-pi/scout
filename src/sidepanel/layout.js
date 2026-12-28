// Builds the parts of the panel that come from data: the mark, the seats and
// the dock, the drawers and Find (from the tool registry), and the Settings
// home list (from the sub-pages in panel.html). Imported before panel.js runs,
// so every button panel.js binds to already exists.
import { TOOLS, TOOL_GROUPS, CAPTURE_SCOPES, icon } from '../shared/tools.js';
import { RANGER } from '../shared/mark.js';
import { DRAWERS, SEAT } from '../shared/desk.js';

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

// ---- The seats --------------------------------------------------------------
// Eight controls in a fixed order. Only the suggestion inside each of the four
// tiles changes with the page, so your hand can learn where things are.
const TILES = [['understand', 'spark'], ['keep', 'save'], ['fix', 'zap'], ['design', 'dropper']];
const ENDS = [['today', 'history', 'Today'], ['settings', 'shield', 'Settings'], ['find', 'search', 'Find']];

$('seats').append(
  // Above Capture, so a warning never takes Capture's place.
  html(`<button type="button" class="seat wide leave" id="leave" hidden>${icon('back', 22)}<span class="label">Leave this page</span></button>`),
  html(`<div class="capture-seat"><button type="button" class="seat wide" id="capture-run"></button><button type="button" class="seat more" id="capture-open" data-view="capture" aria-label="Every way to capture" title="Every way to capture">${icon('list', 20)}</button></div>`),
  html(`<div class="tiles">${TILES.map(([key, ic]) => `<div class="tile" data-seat="${key}"><button type="button" class="drawer" data-view="${key}" title="Everything under ${DRAWERS[key][0]}">${icon(ic)}<span>${DRAWERS[key][0]}</span>${icon('chev', 12)}</button><button type="button" class="suggest" hidden><span class="label"></span><small></small></button></div>`).join('')}</div>`),
  html(`<div class="ends">${ENDS.map(([key, ic, name]) => `<button type="button" class="seat" data-view="${key}">${icon(ic, 17)}<span>${name}</span></button>`).join('')}</div>`),
);
$('dock').append(
  html('<button type="button" id="dock-capture"></button>'),
  ...[...TILES.map(([key, ic]) => [key, ic, DRAWERS[key][0]]), ...ENDS].map(([key, ic, name]) => html(`<button type="button" data-view="${key}" aria-label="${name}" title="${name}">${icon(ic, 20)}</button>`)),
);

// What each tile offers on this page: { understand: 'cite-open', … }, '' for
// nothing. The button presses the real one in its drawer.
export function setSeats(seats, { doi = false } = {}) {
  for (const tile of document.querySelectorAll('[data-seat]')) {
    const id = seats[tile.dataset.seat];
    const b = tile.querySelector('.suggest');
    b.hidden = !id;
    tile.classList.toggle('empty', !id);
    if (!id) {
      delete b.dataset.proxy;
      continue;
    }
    const tool = TOOLS.find((t) => t.id === id);
    b.dataset.proxy = id;
    b.title = tool?.about ?? '';
    b.querySelector('.label').textContent = SEAT[id] ?? tool?.label ?? '';
    // A citation asks no one unless the page has a DOI to look up.
    const to = tool && (id !== 'cite-open' || doi) ? asks(tool.sends) : '';
    b.querySelector('small').textContent = !to ? '' : tool.sends.kind === 'ai' && id === 'investigate' ? 'sends the page’s text' : `asks ${to.replace(/^(The|This|Each) /, (w) => w.toLowerCase())}`;
    b.querySelector('small').hidden = !to;
  }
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
  $('where').hidden = name !== 'desk';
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
// The seat repeats your last capture, or takes an area. On a page Chrome keeps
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
    b.title = recording ? label : `${t.about}${t.shortcut ? ` (${keys(t.shortcut)})` : ''}`;
    b.classList.toggle('recording', recording);
  }
  $('capture-run').innerHTML = `${icon(t.icon, 22)}<span class="label">${esc(label)}</span>`;
  $('dock-capture').innerHTML = icon(t.icon, 20);
  $('dock-capture').setAttribute('aria-label', label);
}
setCapture();
// Whatever starts a capture here, the seat repeats it next time.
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
