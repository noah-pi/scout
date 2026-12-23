// Recipe filter: on a food blog, the recipe comes first. Bundled to
// dist/recipes.js.
//
// Parity with Recipe Filter: the site's own recipe card (found by the
// recipe plugins' class names) is copied to the top of the page, with the
// rest dimmed behind it; Close, a click outside or Esc puts the page back,
// and "Turn off on this site" remembers the site.
//
// Beyond it: pages that only describe their recipe in schema.org data get a
// clean card built from that data; the clean card scales servings, ticks off
// ingredients, keeps the screen awake while you cook, copies the shopping
// list and prints just the recipe. Closed recipes come back from the panel.
import { rangerNode } from '../shared/mark.js';
import { CARD_SELECTORS, NOTE_SELECTORS, formatMinutes, formatQuantity, isTipHeading, pickRecipe, scaleIngredient } from '../shared/recipes.js';
import { UI } from './ui.js';

const HOST_ID = 'scout-recipe';
let shown = null;
let wakeLock = null;

function jsonLd() {
  const blocks = [];
  for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      blocks.push(JSON.parse(s.textContent));
    } catch {
      // Some plugins emit broken JSON; the card selectors still apply.
    }
  }
  return blocks;
}

function findCard() {
  for (const selector of CARD_SELECTORS) {
    const all = [...document.querySelectorAll(selector)].filter((el) => !el.closest(`#${HOST_ID}`) && el.textContent.trim().length > 40);
    // Two cards of the same kind is a roundup; Recipe Filter took the first,
    // which on a roundup is an arbitrary one.
    if (all.length === 1) return all[0];
    if (all.length > 1) return null;
  }
  return null;
}

// --- Notes and tips ----------------------------------------------------------
// What the cook wrote around the recipe: the card's own notes box, schema.org
// tips, and the post's "Tips", "Notes", "Substitutions", "Storage" and FAQ
// sections. Kept as text and lists only, so no ads or embeds come along.

const SKIP = 'nav, footer, aside, header, form, [role="navigation"], [role="complementary"], #comments, .comments, .comment-list, [class*="related"], [class*="newsletter"], [class*="sidebar"], [class*="adthrive"], #scout-recipe';
const BLOCKS = 'p, ul, ol, dl, blockquote, table';
const MAX_SECTION = 2400;

// A block's text, with list items kept as items.
function blockItems(el) {
  if (el.matches('ul, ol')) return [...el.querySelectorAll(':scope > li')].map((li) => li.innerText.trim()).filter(Boolean).map((t) => ({ li: t }));
  if (el.matches('dl')) return [...el.querySelectorAll('dt')].map((dt) => ({ q: dt.innerText.trim(), a: dt.nextElementSibling?.matches('dd') ? dt.nextElementSibling.innerText.trim() : '' }));
  const t = el.innerText.trim();
  return t ? [{ p: t }] : [];
}

const level = (el) => Number(el.tagName[1]) || 7;

// The blocks after a heading, up to the next heading of the same rank or
// higher, wherever the theme has nested them.
function sectionAfter(heading, taken) {
  const items = [];
  let size = 0;
  let node = heading;
  const rank = level(heading);
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
  walker.currentNode = heading;
  while ((node = walker.nextNode())) {
    if (heading.contains(node)) continue;
    if (/^H[1-6]$/.test(node.tagName)) {
      if (level(node) <= rank) break;
      // A smaller heading inside the section: a question, a sub-tip.
      const t = node.innerText.trim();
      if (t) items.push({ h: t });
      taken.add(node);
      continue;
    }
    if (node.closest(SKIP) || node.closest(CARD_SELECTORS.join(','))) {
      if (node.matches(SKIP) || node.matches(CARD_SELECTORS.join(','))) break;
      continue;
    }
    if (!node.matches(BLOCKS) || node.parentElement?.closest(BLOCKS)) continue;
    for (const item of blockItems(node)) {
      size += JSON.stringify(item).length;
      items.push(item);
    }
    if (size > MAX_SECTION || items.length > 30) break;
  }
  return items;
}

function articleTips(card) {
  const out = [];
  const taken = new Set();
  for (const hd of document.querySelectorAll('h2, h3, h4')) {
    if (out.length >= 6) break;
    if (taken.has(hd) || hd.closest(SKIP) || (card && card.contains(hd)) || hd.closest(CARD_SELECTORS.join(','))) continue;
    const title = hd.innerText.replace(/\s+/g, ' ').trim();
    if (!isTipHeading(title)) continue;
    const items = sectionAfter(hd, taken);
    if (items.length) out.push({ title, items });
  }
  return out;
}

function cardNotes(card) {
  if (!card) return null;
  for (const sel of NOTE_SELECTORS) {
    const el = card.querySelector(sel);
    if (!el) continue;
    const items = [];
    for (const b of el.querySelectorAll(BLOCKS)) if (!b.parentElement.closest(BLOCKS)) items.push(...blockItems(b));
    if (!items.length && el.innerText.trim()) items.push({ p: el.innerText.trim() });
    // The plugin's own "Notes" label is a heading the card already shows.
    const cleaned = items.filter((i) => !(i.p && /^(recipe )?notes:?$/i.test(i.p)));
    if (cleaned.length) return { title: 'Recipe notes', items: cleaned };
  }
  return null;
}

// The notes for the view: the card's notes box only when the card itself
// isn't shown (it already holds them).
function notesFor(found, mode) {
  const sections = [];
  if (mode === 'clean') {
    const n = cardNotes(found.card);
    if (n) sections.push(n);
    if (found.recipe?.tips?.length) sections.push({ title: 'Tips', items: found.recipe.tips.map((t) => ({ li: t })) });
  }
  sections.push(...articleTips(found.card));
  return sections;
}

function notesNode(sections) {
  if (!sections.length) return null;
  const body = sections.map((s) => {
    const kids = [];
    let list = null;
    for (const item of s.items) {
      if (item.li) {
        if (!list) kids.push((list = h('ul', { class: 'tips' })));
        list.append(h('li', {}, item.li));
        continue;
      }
      list = null;
      if (item.h) kids.push(h('h5', {}, item.h));
      else if (item.q) kids.push(h('p', {}, h('b', {}, item.q)), item.a && h('p', {}, item.a));
      else if (item.p) kids.push(h('p', {}, item.p));
    }
    return h('section', {}, h('h4', {}, s.title), ...kids);
  });
  return h('details', { class: 'notes', open: true }, h('summary', {}, 'Notes and tips'), ...body, h('p', { class: 'foot' }, 'Gathered by Scout from this page, as plain text.'));
}

function detect() {
  const recipe = pickRecipe(jsonLd());
  const card = findCard();
  return card || recipe ? { card, recipe } : null;
}

const CSS = `
  :host { all: initial; }
  * { box-sizing: border-box; }
  .bar { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; padding: 9px 10px; border-bottom: 1px solid rgba(120,120,125,.25);
    background: #f6f7f6; font: 600 12px/1.3 -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #2b2d2c; }
  .mark { width: 14px; height: 14px; flex: none; }
  .mark path { fill: currentColor; }
  .title { letter-spacing: .6px; text-transform: uppercase; font-size: 10.5px; color: #6b6d6c; margin-right: auto; }
  button { all: initial; cursor: pointer; font: 600 12px/1 -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
    color: #2b2d2c; padding: 6px 10px; border-radius: 999px; border: 1px solid rgba(120,120,125,.35); background: #fff; }
  button:hover { border-color: ${UI.blue}; }
  button:focus-visible { outline: 2px solid ${UI.blue}; outline-offset: 2px; }
  button[aria-pressed="true"] { background: ${UI.blue}; border-color: ${UI.blue}; color: #fff; }
  .clean { padding: 18px 20px 22px; background: #fff; color: #1d1f1e;
    font: 15px/1.55 -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; }
  h2 { font: 700 24px/1.2 Georgia, 'Times New Roman', serif; margin: 0 0 6px; }
  .by { color: #6b6d6c; font-size: 13px; margin: 0 0 10px; }
  .desc { margin: 0 0 14px; color: #3a3c3b; }
  .hero { width: 100%; max-height: 280px; object-fit: cover; border-radius: 6px; margin: 0 0 14px; display: block; }
  .facts { display: flex; flex-wrap: wrap; gap: 6px 18px; margin: 0 0 16px; padding: 10px 0; border-top: 1px solid #e6e8e7; border-bottom: 1px solid #e6e8e7; font-size: 13px; }
  .facts b { display: block; font-size: 10.5px; letter-spacing: .6px; text-transform: uppercase; color: #6b6d6c; }
  .scale { display: inline-flex; align-items: center; gap: 6px; }
  .scale button { padding: 3px 9px; }
  h3 { font: 700 11px/1 -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; letter-spacing: .8px; text-transform: uppercase; color: #6b6d6c; margin: 18px 0 8px; }
  h4 { font-size: 13px; margin: 12px 0 4px; }
  ul, ol { margin: 0; padding: 0 0 0 4px; list-style: none; }
  li { margin: 0 0 6px; }
  .ing label { display: flex; gap: 9px; align-items: baseline; cursor: pointer; }
  .ing input { accent-color: ${UI.blue}; }
  .ing input:checked + span { color: #9a9c9b; text-decoration: line-through; }
  ol { counter-reset: step; }
  ol li { counter-increment: step; display: grid; grid-template-columns: 26px 1fr; gap: 6px; padding: 6px 8px; border-radius: 6px; cursor: pointer; }
  ol li::before { content: counter(step); font-weight: 700; color: ${UI.blue}; }
  ol li.on { background: rgba(46,158,102,.1); }
  .foot { margin-top: 14px; font-size: 12px; color: #8a8c8b; }
  .notes { padding: 14px 20px 18px; background: #fbfaf6; color: #1d1f1e; border-top: 1px solid #e6e8e7;
    font: 15px/1.55 -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; }
  .notes summary { cursor: pointer; font: 700 11px/1 -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; letter-spacing: .8px; text-transform: uppercase; color: #6b6d6c; padding: 4px 0; }
  .notes h4 { font-size: 14px; margin: 14px 0 4px; }
  .notes h5 { font-size: 13px; margin: 10px 0 2px; }
  .notes p { margin: 0 0 8px; }
  .notes ul.tips { list-style: disc; padding-left: 20px; margin: 0 0 8px; }
  .notes ul.tips li { margin: 0 0 4px; }
  @media (prefers-color-scheme: dark) {
    .bar { background: #1f2120; color: #e6e8e7; border-color: rgba(255,255,255,.12); }
    button { background: #2a2c2b; color: #e6e8e7; border-color: rgba(255,255,255,.2); }
    .clean { background: #161817; color: #e6e8e7; }
    .desc { color: #c8cac9; }
    .facts { border-color: #2c2e2d; }
    .notes { background: #1b1d1c; color: #e6e8e7; border-color: #2c2e2d; }
  }`;

const mark = () => rangerNode('mark');

function h(tag, attrs = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'on') for (const [ev, fn] of Object.entries(v)) node.addEventListener(ev, fn);
    else if (v != null && v !== false) node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...kids.flat().filter((k) => k != null && k !== false));
  return node;
}

function cleanCard(recipe) {
  let factor = 1;
  const base = recipe.servings;
  const ingredients = h('ul', { class: 'ing' });
  const servingsText = h('span');
  const draw = () => {
    servingsText.textContent = base ? `${formatQuantity(base * factor)} servings` : factor === 1 ? 'As written' : `× ${formatQuantity(factor)}`;
    ingredients.replaceChildren(...recipe.ingredients.map((line) => h('li', {}, h('label', {}, h('input', { type: 'checkbox' }), h('span', {}, scaleIngredient(line, factor))))));
  };
  const step = (dir) => {
    // By one serving when the recipe says how many; by halves otherwise.
    factor = base ? Math.max(1, base * factor + dir) / base : Math.max(0.5, factor + dir * 0.5);
    draw();
  };
  draw();
  let section = null;
  const steps = h('ol');
  const stepNodes = [];
  for (const s of recipe.steps) {
    if (s.section && s.section !== section) {
      section = s.section;
      stepNodes.push(h('h4', {}, s.section));
    }
    stepNodes.push(h('li', { on: { click: (e) => e.currentTarget.classList.toggle('on') } }, h('span', {}, s.text)));
  }
  steps.append(...stepNodes);
  const facts = [
    ['Prep', formatMinutes(recipe.prep)],
    ['Cook', formatMinutes(recipe.cook)],
    ['Total', formatMinutes(recipe.total)],
    ['Rating', recipe.rating?.value ? `${recipe.rating.value.toFixed(1)}${recipe.rating.count ? ` (${recipe.rating.count})` : ''}` : ''],
    ['Calories', recipe.calories],
  ].filter(([, v]) => v);
  return h(
    'div',
    { class: 'clean' },
    h('h2', {}, recipe.name),
    recipe.author && h('p', { class: 'by' }, `By ${recipe.author} · ${location.hostname.replace(/^www\./, '')}`),
    recipe.image && h('img', { class: 'hero', src: recipe.image, alt: '' }),
    recipe.description && h('p', { class: 'desc' }, recipe.description),
    h(
      'div',
      { class: 'facts' },
      h('div', {}, h('b', {}, 'Makes'), h('span', { class: 'scale' }, h('button', { type: 'button', 'aria-label': 'Fewer', on: { click: () => step(-1) } }, '−'), servingsText, h('button', { type: 'button', 'aria-label': 'More', on: { click: () => step(1) } }, '+'))),
      ...facts.map(([k, v]) => h('div', {}, h('b', {}, k), v)),
    ),
    recipe.ingredients.length && [h('h3', {}, 'Ingredients'), ingredients],
    recipe.steps.length && [h('h3', {}, 'Method'), steps],
    h('p', { class: 'foot' }, 'Built by Scout from the recipe data this page publishes. Tap a step to mark your place.'),
  );
}

function ingredientsText() {
  const lines = [...(shown?.root.querySelectorAll('.ing span') ?? [])].map((s) => `• ${s.textContent}`);
  if (lines.length) return lines.join('\n');
  const card = shown?.wrap.querySelector('[class*="ingredient"]');
  return card?.innerText ?? '';
}

async function setAwake(on, button) {
  try {
    if (on) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => button.setAttribute('aria-pressed', 'false'));
    } else {
      await wakeLock?.release();
      wakeLock = null;
    }
    button.setAttribute('aria-pressed', String(on));
  } catch {
    button.textContent = 'Can’t keep awake here';
  }
}

function hide() {
  if (!shown) return;
  const { wrap, cleanup } = shown;
  shown = null;
  cleanup();
  wakeLock?.release().catch(() => {});
  wakeLock = null;
  wrap.style.transition = 'opacity 300ms';
  wrap.style.opacity = '0';
  setTimeout(() => wrap.remove(), 300);
}

function show(found, view) {
  if (shown) hide();
  const { card, recipe } = found;
  const mode = view === 'clean' && recipe ? 'clean' : card ? 'card' : 'clean';
  // The wrapper lives in the page so the copied card keeps the site's own
  // styling, as Recipe Filter's did; Scout's bar and clean card sit in a
  // shadow root the page can't restyle.
  const wrap = h('div', { id: HOST_ID, 'aria-live': 'polite', role: 'dialog', 'aria-label': 'Recipe' });
  Object.assign(wrap.style, {
    position: 'absolute', top: '0', left: '50%', transform: 'translate(-50%, 0)', margin: '20px 0', width: 'min(800px, calc(100vw - 24px))',
    minWidth: '320px', zIndex: '2147483646', background: '#fff', boxShadow: 'rgba(0, 0, 0, 0.55) 0 0 0 9999999px', borderRadius: '8px',
    overflow: 'hidden', opacity: '0', transition: 'opacity 400ms', textAlign: 'left',
  });
  const barHost = h('div');
  const root = barHost.attachShadow({ mode: 'open' });
  root.append(h('style', {}, CSS));
  const awake = h('button', { type: 'button', 'aria-pressed': 'false', title: 'Stops the screen from dimming while this recipe is open' }, 'Keep screen on');
  awake.addEventListener('click', () => setAwake(awake.getAttribute('aria-pressed') !== 'true', awake));
  const copy = h('button', { type: 'button' }, 'Copy ingredients');
  copy.addEventListener('click', async () => {
    await navigator.clipboard.writeText(ingredientsText()).then(() => (copy.textContent = 'Copied'), () => (copy.textContent = 'Couldn’t copy'));
    setTimeout(() => (copy.textContent = 'Copy ingredients'), 1600);
  });
  const toggle = card && recipe && h('button', { type: 'button', on: { click: () => {
    const next = mode === 'clean' ? 'card' : 'clean';
    chrome.runtime.sendMessage({ type: 'recipeView', view: next }).catch(() => {});
    show(found, next);
  } } }, mode === 'clean' ? 'Site’s card' : 'Clean view');
  root.append(
    h(
      'div',
      { class: 'bar' },
      mark(),
      h('span', { class: 'title' }, 'Recipe · Scout'),
      toggle,
      awake,
      copy,
      h('button', { type: 'button', on: { click: () => printRecipe() } }, 'Print'),
      h('button', { type: 'button', on: { click: () => {
        chrome.runtime.sendMessage({ type: 'recipeSite', host: location.hostname, off: true }).catch(() => {});
        hide();
      } } }, 'Turn off on this site'),
      h('button', { type: 'button', on: { click: hide }, 'aria-label': 'Close recipe' }, 'Close'),
    ),
  );
  wrap.append(barHost);
  if (mode === 'clean') {
    root.append(cleanCard(recipe));
  } else {
    const clone = card.cloneNode(true);
    clone.removeAttribute('id');
    for (const el of clone.querySelectorAll('[id]')) el.removeAttribute('id');
    // Ads and video players inside a card don't survive copying; drop them.
    for (const el of clone.querySelectorAll('iframe, script, [class*="adthrive"], .mv-ad-box, .ad, .ads, [data-ad], [id^="ad_"], [id^="ad-"]')) el.remove();
    clone.style.display = 'block';
    clone.style.padding = clone.style.padding || '10px';
    wrap.append(clone);
  }
  // Below the recipe, in Scout's own styles: what the cook adds around it.
  const notes = notesNode(notesFor(found, mode));
  if (notes) {
    const notesHost = h('div');
    const notesRoot = notesHost.attachShadow({ mode: 'open' });
    notesRoot.append(h('style', {}, CSS), notes);
    wrap.append(notesHost);
  }
  document.body.insertBefore(wrap, document.body.firstChild);

  const outside = (e) => {
    if (!wrap.contains(e.target) && e.composedPath()[0] !== wrap) hide();
  };
  const esc = (e) => {
    if (e.key === 'Escape') hide();
  };
  // A beat before listening, so the click that asked for the recipe (from
  // the panel's page) doesn't close it.
  setTimeout(() => document.addEventListener('mouseup', outside), 50);
  document.addEventListener('keyup', esc);
  const cleanup = () => {
    document.removeEventListener('mouseup', outside);
    document.removeEventListener('keyup', esc);
  };
  shown = { wrap, root, cleanup };
  requestAnimationFrame(() => {
    wrap.style.opacity = '1';
    document.scrollingElement.scrollTop = 0;
  });
}

// Prints only the recipe: everything else on the page is hidden for the
// print and comes straight back.
function printRecipe() {
  const style = h('style', {}, `@media print { body > *:not(#${HOST_ID}) { display: none !important; } #${HOST_ID} { position: static !important; transform: none !important; box-shadow: none !important; margin: 0 auto !important; } }`);
  document.head.append(style);
  window.addEventListener('afterprint', () => style.remove(), { once: true });
  window.print();
}

let found = null;

async function start() {
  if (window.top !== window) return;
  const { shields } = await chrome.storage.local.get('shields');
  const everyday = shields?.everyday ?? {};
  found = detect();
  if (!found) {
    await new Promise((r) => setTimeout(r, 2000));
    found = detect();
  }
  if (!found) return;
  chrome.runtime.sendMessage({ type: 'recipeFound', name: found.recipe?.name ?? document.title, card: Boolean(found.card), data: Boolean(found.recipe) }).catch(() => {});
  if (everyday.recipes === false) return;
  const off = (everyday.recipeOff ?? []).some((h) => location.hostname === h || location.hostname.endsWith(`.${h}`));
  if (off) return;
  show(found, everyday.recipeView);
}

chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  if (message?.type !== 'showRecipe') return false;
  found ??= detect();
  if (found) show(found, message.view);
  reply({ ok: Boolean(found) });
  return false;
});

// Lazy-loaded recipe plugins and single-page sites put the card in late, so
// one more look after the page settles.
if (document.readyState === 'complete') start();
else window.addEventListener('load', () => start(), { once: true });
