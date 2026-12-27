// Builds the parts of the panel that come from data: the mark, the Tools tab
// (from the tool registry), the Capture menu and strip, and the Settings home
// list (from the sub-pages in panel.html). Imported before panel.js runs, so
// every button panel.js binds to already exists.
import { TOOLS, TOOL_GROUPS, CAPTURE_SCOPES, icon } from '../shared/tools.js';
import { RANGER } from '../shared/mark.js';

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

// Only what leaves the browser is marked, with where it goes in a word or
// two; on-device is the default and goes unsaid. The tooltip has the detail.
const sendsMark = ({ kind, text, to }) => (kind === 'local' ? '' : `<span class="sends ${kind}" title="${esc(text)}">${icon('up')}${esc(to ?? text)}</span>`);

// ---- Tools tab ----------------------------------------------------------------
// One line per tool: icon, name, and where its data goes if anything leaves.
// Capture lives in the bar; its rows here appear only in search results.
const groups = $('tool-groups');
const capture = TOOLS.filter((t) => t.group === 'capture');
const row = (t) => {
  const b = html(`<button type="button" class="tool" id="${t.id}" title="${esc(t.about)}${t.sends.kind === 'local' ? '' : ` · ${esc(t.sends.text)}`}" data-search="${esc(`${t.label} ${t.about} ${t.sends.text} ${t.scope ?? ''} ${t.group}`)}" data-sends="${t.sends.kind}">${icon(t.icon)}<span class="t"><span class="label">${esc(t.label)}</span></span>${sendsMark(t.sends)}${t.shortcut ? `<kbd>${keys(t.shortcut)}</kbd>` : ''}</button>`);
  if (t.id === 'xray' || t.id === 'watch') b.setAttribute('aria-pressed', 'false');
  return b;
};
const section = (key, name, list) => {
  const sec = html(`<section data-group="${key}"><h3 class="group-title">${esc(name)}</h3><div class="group"></div></section>`);
  sec.querySelector('.group').append(...list.map(row));
  return sec;
};
const captureSection = html('<div id="capture-section" class="search-only"></div>');
for (const [scope, name] of CAPTURE_SCOPES) captureSection.append(section(`capture-${scope}`, name, capture.filter((t) => t.scope === scope)));
groups.append(captureSection);

const rest = html('<div id="tools"></div>');
for (const [key, name] of TOOL_GROUPS.filter(([k]) => k !== 'capture')) rest.append(section(key, name, TOOLS.filter((x) => x.group === key)));
groups.append(rest);
// Wrapping rows get borders from .group > * + *; buttons aren't li, so add them.
for (const g of groups.querySelectorAll('.group')) [...g.children].forEach((c, i) => i && (c.style.borderTop = '1px solid var(--border-soft)'));
// Tools that don't fit this page wait at the bottom; panel.js decides which.
const elsewhere = html('<section data-group="elsewhere" hidden><h3 class="group-title">Not on this page</h3><div class="group"></div></section>');
rest.append(elsewhere);
export function placeTools(misfits) {
  for (const t of TOOLS.filter((x) => x.group !== 'capture')) {
    const b = $(t.id);
    const home = rest.querySelector(`[data-group="${t.group}"] .group`);
    const dest = misfits.has(t.id) ? elsewhere.querySelector('.group') : home;
    if (b.parentElement !== dest) dest.append(b);
  }
  // Keep each group in registry order, and rule between rows.
  for (const g of rest.querySelectorAll('.group')) {
    const order = TOOLS.map((t) => t.id);
    [...g.children].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id)).forEach((c, i) => {
      g.append(c);
      c.style.borderTop = i ? '1px solid var(--border-soft)' : '';
    });
    g.closest('section').hidden = !g.children.length;
  }
}
// Shows what a tool already found here, in place of where its data goes.
export function setResult(id, text) {
  const b = $(id);
  let r = b?.querySelector('.result');
  if (!b) return;
  if (!text) return r?.remove();
  if (!r) b.querySelector('.t').append((r = html('<span class="result"></span>')));
  r.textContent = text;
}

// The citation list belongs to the Cite tools, under Keep.
elsewhere.after($('citations-section'));

// Changes a tool's visible label without disturbing its icon and chip.
export function setLabel(id, text) {
  const node = $(id)?.querySelector('.label');
  if (node) node.textContent = text;
  for (const proxy of document.querySelectorAll(`[data-proxy="${id}"] .label`)) proxy.textContent = text;
}

// Search filters rows and hides groups left empty.
$('tool-search').addEventListener('input', (e) => {
  const q = e.target.value.trim().toLowerCase();
  let any = false;
  for (const section of groups.querySelectorAll('section[data-group]')) {
    let shown = 0;
    for (const b of section.querySelectorAll('[data-search]')) {
      const hit = !q || b.dataset.search.toLowerCase().includes(q);
      b.hidden = !hit;
      shown += hit;
    }
    section.hidden = !shown;
    any ||= shown > 0;
  }
  $('tools-empty').hidden = any;
  $('tools-empty').textContent = `No tool matches “${e.target.value.trim()}”.`;
  groups.classList.toggle('searching', Boolean(q));
});

// ---- Capture: a split button in the bar, on every tab ----------------------
// The main half repeats your last capture; the arrow opens every kind,
// grouped by whose pixels they take. Both press the real buttons in Tools.
const pop = $('capture-pop');
for (const [scope, name] of CAPTURE_SCOPES) {
  if (pop.children.length) pop.append(html('<hr>'));
  pop.append(html(`<p class="pop-head">${esc(name)}</p>`));
  for (const t of capture.filter((x) => x.scope === scope))
    pop.append(html(`<button type="button" role="menuitem" data-proxy="${t.id}">${icon(t.icon)}<span class="label">${esc(t.label)}</span>${sendsMark(t.sends)}${t.shortcut ? `<kbd>${keys(t.shortcut)}</kbd>` : ''}</button>`));
}
const LAST = 'scout-capture-last';
let last = 'cap-area';
try {
  last = localStorage.getItem(LAST) || last;
} catch {}
function setRun(id) {
  const t = capture.find((x) => x.id === id) ?? capture.find((x) => x.id === 'cap-area');
  last = t.id;
  const run = $('capture-run');
  run.dataset.proxy = t.id;
  run.innerHTML = `${icon(t.icon)}<span class="label">${esc(t.bar)}</span>`;
  run.title = `${t.about}${t.shortcut ? ` (${keys(t.shortcut)})` : ''}. The arrow has every kind of capture.`;
}
setRun(last);
// Whatever starts a capture here, the bar's button repeats it next time.
for (const t of capture)
  $(t.id).addEventListener('click', () => {
    if (t.id === 'rec-tab' && $(t.id).classList.contains('recording')) return;
    setRun(t.id);
    try {
      localStorage.setItem(LAST, t.id);
    } catch {}
  });
document.addEventListener('click', (e) => {
  const proxy = e.target.closest('[data-proxy]');
  if (proxy) {
    closeMenu();
    $(proxy.dataset.proxy)?.click();
    return;
  }
  if (!e.target.closest('.capture-menu')) closeMenu();
});
function closeMenu() {
  pop.hidden = true;
  $('capture-open').setAttribute('aria-expanded', 'false');
}
$('capture-open').addEventListener('click', () => {
  const open = pop.hidden;
  pop.hidden = !open;
  $('capture-open').setAttribute('aria-expanded', String(open));
  if (open) pop.querySelector('button')?.focus();
});
pop.addEventListener('keydown', (e) => {
  const items = [...pop.querySelectorAll('button')];
  const i = items.indexOf(document.activeElement);
  if (e.key === 'Escape') {
    closeMenu();
    $('capture-open').focus();
  }
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (step) {
    e.preventDefault();
    items[(i + step + items.length) % items.length].focus();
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
  $('settings-home').hidden = Boolean(key);
  for (const page of pages) page.hidden = page.dataset.sub !== key;
  scrollTo(0, 0);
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
  $('settings-home').hidden = true;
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

// Cards a tool opened on This page close with ×.
document.addEventListener('click', (e) => {
  const x = e.target.closest('[data-close]');
  if (x) x.closest('.card').hidden = true;
});
export function cardHead(title) {
  return html(`<div class="card-head"><p class="lead">${esc(title)}</p><button type="button" class="icon-btn" data-close aria-label="Close">${icon('close')}</button></div>`);
}
