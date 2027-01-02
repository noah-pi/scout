// Builds the parts of the panel that come from data: the mark, the icons, All
// tools (from the tool registry) and the Settings list (from the sub-pages in
// panel.html), and moves between screens. Imported before panel.js runs, so
// every button panel.js binds to already exists.
import { TOOLS, TOOL_GROUPS, icon } from '../shared/tools.js';
import { RANGER } from '../shared/mark.js';

const $ = (id) => document.getElementById(id);
const html = (s) => {
  const t = document.createElement('template');
  t.innerHTML = s.trim();
  return t.content.firstElementChild;
};
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const keys = (s) => (/Mac/.test(navigator.platform) ? s.replace('Alt+Shift+', '⌥⇧') : s);

$('mark').innerHTML = RANGER;
for (const node of document.querySelectorAll('[data-icon]:not(.sub-page)')) node.insertAdjacentHTML('afterbegin', icon(node.dataset.icon, 20));
for (const row of document.querySelectorAll('.check-row, .say')) row.insertAdjacentHTML('beforeend', icon('chev', 14).replace('class="ic', 'class="ic chev'));

// ---- Screens ----------------------------------------------------------------
// The main screen, what Scout did (this page, this week, by itself), All tools, Settings.
const NAMES = { page: 'What Scout did', week: 'What Scout did', silent: 'What Scout did', tools: 'All tools', settings: 'Settings' };
const pages = [...document.querySelectorAll('.sub-page')];
let view = 'home';
let sub = null; // the open Settings page
export const currentView = () => view;
export function showView(name, title = NAMES[name]) {
  view = document.body.dataset.screen = name;
  for (const m of document.querySelectorAll('main[data-panel]')) m.hidden = m.dataset.panel !== name;
  $('top-home').hidden = name !== 'home';
  $('top-back').hidden = name === 'home';
  $('title').textContent = title ?? '';
  if (name === 'settings') openSub(null);
  document.querySelector(`main[data-panel="${name}"]`).scrollTop = 0;
}
// "What Scout did" shows everything; a tool's answer shows by itself.
export function showAnswer(id, title, waiting = '') {
  const page = document.querySelector('main[data-panel="page"]');
  page.classList.toggle('solo', Boolean(id));
  for (const part of [...page.children, ...$('results').querySelectorAll('.card')]) part.classList.toggle('aside', id === '' ? part.id === 'fine-card' || part.id === 'trust-card' : part.id !== id && part.id !== 'waiting' && !part.querySelector(`#${id}`));
  $('waiting').textContent = waiting;
  $('waiting').hidden = !waiting;
  showView('page', title);
}
const back = () => (view === 'settings' && sub ? openSub(null, sub) : showView('home'));
$('back').onclick = back;
showView('home');

// Presses on this screen stand in for the real tool, which lives in All tools.
document.addEventListener('click', (e) => {
  const at = (key) => e.target.closest(`[data-${key}]`)?.getAttribute(`data-${key}`);
  if (at('proxy')) return $(at('proxy'))?.click();
  if (at('open-settings')) return showView('settings'), openSub(at('open-settings'));
  const to = at('view');
  if (to === 'page') showAnswer('');
  else if (to) showView(to);
});
document.addEventListener('keydown', (e) => e.key === 'Escape' && view !== 'home' && !e.target.closest?.('input:not([type=checkbox]), textarea, select') && back());

// ---- All tools ---------------------------------------------------------------
const tool = (t, color) => html(`<button type="button" class="tool" id="${t.id}" aria-describedby="hint"><span class="dot ${color}">${icon(t.icon, 20)}</span><span class="label">${esc(t.label)}</span>${t.on ? `<small>${esc(t.on)}</small>` : ''}</button>`);
for (const [key, name, purpose, color, span] of TOOL_GROUPS) {
  const sec = html(`<section data-group="${key}" style="grid-column: span ${span}"><h2>${esc(name)}${purpose ? ` <span>${esc(purpose)}</span>` : ''}</h2><div></div></section>`);
  sec.querySelector('div').append(...TOOLS.filter((t) => t.group === key).map((t) => tool(t, color)));
  $('tool-groups').append(sec);
}
// One line under the grid: what the tool you're pointing at does, and who it
// asks. Nothing moves when it changes.
const REST = `${TOOLS.length} tools. Point at one to see what it does and who it asks.`;
const notHere = new Map(); // tool id -> why it has nothing to do on this page
function hint(t) {
  if (!t) return ($('hint').textContent = REST);
  const asks = t.sends.kind === 'local' ? 'Stays on this computer.' : t.sends.kind === 'ai' ? `Sends the text to ${t.sends.to}.` : `Asks ${t.sends.to}.`;
  $('hint').replaceChildren(html(`<b>${esc(t.label)}</b>`), ` ${t.about} ${notHere.get(t.id) ?? asks}${t.shortcut ? ` ${keys(t.shortcut)}` : ''}`);
}
hint();
for (const t of TOOLS) {
  for (const type of ['mouseenter', 'focus']) $(t.id).addEventListener(type, () => hint(t));
  for (const type of ['mouseleave', 'blur']) $(t.id).addEventListener(type, () => hint());
}
// Tools with nothing to work on here keep their place, dimmed, and say why.
export function placeTools(misfits) {
  notHere.clear();
  for (const [id, why] of misfits) notHere.set(id, why);
  for (const t of TOOLS) $(t.id).classList.toggle('misfit', notHere.has(t.id));
}
export const setLabel = (id, text) => ($(id).querySelector('.label').textContent = text);
// The main screen's buttons can be pressed whenever the real ones can.
export function matchProxies() {
  for (const b of document.querySelectorAll('[data-proxy]')) b.disabled = $(b.dataset.proxy).disabled;
}

// ---- Settings ------------------------------------------------------------------
for (const { dataset: d } of pages) $('settings-nav').append(html(`<li><button type="button" class="nav-row" data-open="${d.sub}"><span class="dot sky">${icon(d.icon, 18)}</span><span class="t"><span class="label">${esc(d.title)}</span><span class="sum" id="sum-${d.sub}" data-about="${esc(d.about)}">${esc(d.about)}</span></span>${icon('chev', 14)}</button></li>`));
export function openSub(key, from = null) {
  sub = key;
  $('settings-home').hidden = Boolean(key);
  for (const page of pages) page.hidden = page.dataset.sub !== key;
  $('title').textContent = pages.find((p) => p.dataset.sub === key)?.dataset.title ?? NAMES.settings;
  document.querySelector('main[data-panel="settings"]').scrollTop = 0;
  if (key) $('title').focus();
  else if (from) $('settings-nav').querySelector(`[data-open="${from}"]`)?.focus();
}
$('settings-nav').addEventListener('click', (e) => {
  const row = e.target.closest('[data-open]');
  if (row) openSub(row.dataset.open);
});

export const cardHead = (title) => html(`<p class="lead">${esc(title)}</p>`);
