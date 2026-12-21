// Builds the parts of the panel that come from data: the mark, the Tools tab
// (from the tool registry), the Capture menu and strip, and the Settings home
// list (from the sub-pages in panel.html). Imported before panel.js runs, so
// every button panel.js binds to already exists.
import { TOOL_GROUPS, icon, toolsFor } from '../shared/tools.js';
import { RANGER } from '../shared/mark.js';

const manifest = chrome.runtime.getManifest();
const TOOLS = toolsFor(manifest);
const workCopy = !manifest.permissions.includes('debugger');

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

const chip = ({ kind, text }) => `<span class="chip ${kind}">${icon(kind === 'local' ? 'device' : 'up')}${esc(text)}</span>`;

// ---- Tools tab ----------------------------------------------------------------
const groups = $('tool-groups');
const capture = TOOLS.filter((t) => t.group === 'capture');
const captureSection = html(`<section id="capture-section" data-group="capture"><h3 class="group-title">Capture</h3><div class="strip tiles"></div><div class="more-tools"></div></section>`);
for (const t of capture) {
  const b = t.tile
    ? html(`<button type="button" class="tile" id="${t.id}" title="${esc(t.about)}${t.shortcut ? ` · ${keys(t.shortcut)}` : ''}" data-search="${esc(`${t.label} ${t.about} capture`)}">${icon(t.icon, 20)}<span class="label">${esc(t.label)}</span></button>`)
    : html(`<button type="button" class="btn outline small" id="${t.id}" title="${esc(t.about)} · ${esc(t.sends.text)}" data-search="${esc(`${t.label} ${t.about} capture`)}"><span class="label">${esc(t.label)}</span></button>`);
  captureSection.querySelector(t.tile ? '.tiles' : '.more-tools').append(b);
}
captureSection.append(html(`<p class="footnote">The panel steps aside while a capture runs, so the page is clear. Also on the toolbar icon's right-click menu, the page's right-click menu, and ${keys('Alt+Shift+')}S, C and R. Captures stay on this device.</p>`));
if (workCopy) {
  captureSection.append(html(`<p class="footnote" id="work-note">Work copy: made without Chrome's debugger permission. Full-page captures scroll the page and join screenshots, so PDFs are pictures. For a PDF with selectable text, use Chrome's Print (${mac ? '⌘P' : 'Ctrl+P'}) and Save as PDF.</p>`));
  $('debugger-note').textContent = "This is the work copy, made without Chrome's debugger permission. Full-page captures scroll through the page and join screenshots, so keep the tab in front until they finish.";
}
groups.append(captureSection);

const rest = html('<div id="tools"></div>');
for (const [key, name] of TOOL_GROUPS.filter(([k]) => k !== 'capture')) {
  const section = html(`<section data-group="${key}"><h3 class="group-title">${esc(name)}</h3><div class="group"></div></section>`);
  for (const t of TOOLS.filter((x) => x.group === key)) {
    const row = html(`<button type="button" class="tool" id="${t.id}" data-search="${esc(`${t.label} ${t.about} ${t.sends.text}`)}">${icon(t.icon)}<span class="t"><span class="label">${esc(t.label)}</span>${t.shortcut ? `<kbd>${keys(t.shortcut)}</kbd>` : ''}<span class="about">${esc(t.about)}</span>${chip(t.sends)}</span></button>`);
    // A tool that changes state says so to assistive tech.
    if (t.id === 'xray' || t.id === 'watch') row.setAttribute('aria-pressed', 'false');
    section.querySelector('.group').append(row);
  }
  rest.append(section);
}
groups.append(rest);
// Wrapping rows get borders from .group > * + *; buttons aren't li, so add them.
for (const g of groups.querySelectorAll('.group')) [...g.children].forEach((c, i) => i && (c.style.borderTop = '1px solid var(--border-soft)'));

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
  for (const section of groups.querySelectorAll('section')) {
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
});

// ---- Capture: the strip on This page and the menu in the bar ----------------
// Both press the real buttons in the Tools tab, so there's one code path.
for (const t of capture.filter((x) => x.tile)) {
  $('capture-strip').append(html(`<button type="button" class="tile" data-proxy="${t.id}" title="${esc(t.about)}${t.shortcut ? ` · ${keys(t.shortcut)}` : ''}">${icon(t.icon, 20)}<span class="label">${esc(t.label)}</span></button>`));
}
const pop = $('capture-pop');
capture.forEach((t, i) => {
  if (i && !capture[i - 1].tile !== !t.tile) pop.append(html('<hr>'));
  pop.append(html(`<button type="button" role="menuitem" data-proxy="${t.id}">${icon(t.icon)}<span class="label">${esc(t.label)}</span>${t.shortcut ? `<kbd>${keys(t.shortcut)}</kbd>` : ''}</button>`));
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
  page.prepend(html(`<div class="sub-head"><button type="button" class="icon-btn" data-back aria-label="Back to settings">${icon('back')}</button><h2>${esc(page.dataset.title)}</h2></div>`));
}

export function openSub(key) {
  $('settings-home').hidden = Boolean(key);
  for (const page of pages) page.hidden = page.dataset.sub !== key;
  scrollTo(0, 0);
  if (key) document.querySelector(`.sub-page[data-sub="${key}"] [data-back]`)?.focus();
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
    const titleHit = page.dataset.title.toLowerCase().includes(q);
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
    for (const f of page.querySelectorAll('.footnote, .footer-actions')) hide(f, !titleHit && !f.textContent.toLowerCase().includes(q));
    if (!inPage) hide(page, true);
    else if (page.dataset.searchHidden) hide(page, false);
    total += inPage;
  }
  $('settings-empty').hidden = total > 0;
});
