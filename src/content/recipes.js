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
import { CARD_SELECTORS, formatMinutes, formatQuantity, pickRecipe, scaleIngredient } from '../shared/recipes.js';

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
  .mark path { fill: none; stroke: #2e9e66; stroke-width: 1.8; stroke-linecap: round; }
  .mark circle { fill: #2e9e66; }
  .title { letter-spacing: .6px; text-transform: uppercase; font-size: 10.5px; color: #6b6d6c; margin-right: auto; }
  button { all: initial; cursor: pointer; font: 600 12px/1 -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
    color: #2b2d2c; padding: 6px 10px; border-radius: 999px; border: 1px solid rgba(120,120,125,.35); background: #fff; }
  button:hover { border-color: #2e9e66; }
  button:focus-visible { outline: 2px solid #2e9e66; outline-offset: 2px; }
  button[aria-pressed="true"] { background: #2e9e66; border-color: #2e9e66; color: #fff; }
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
  .ing input { accent-color: #2e9e66; }
  .ing input:checked + span { color: #9a9c9b; text-decoration: line-through; }
  ol { counter-reset: step; }
  ol li { counter-increment: step; display: grid; grid-template-columns: 26px 1fr; gap: 6px; padding: 6px 8px; border-radius: 6px; cursor: pointer; }
  ol li::before { content: counter(step); font-weight: 700; color: #2e9e66; }
  ol li.on { background: rgba(46,158,102,.1); }
  .foot { margin-top: 14px; font-size: 12px; color: #8a8c8b; }
  @media (prefers-color-scheme: dark) {
    .bar { background: #1f2120; color: #e6e8e7; border-color: rgba(255,255,255,.12); }
    button { background: #2a2c2b; color: #e6e8e7; border-color: rgba(255,255,255,.2); }
    .clean { background: #161817; color: #e6e8e7; }
    .desc { color: #c8cac9; }
    .facts { border-color: #2c2e2d; }
  }`;

const SVG = 'http://www.w3.org/2000/svg';
function mark() {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('class', 'mark');
  const p = document.createElementNS(SVG, 'path');
  p.setAttribute('d', 'M15.9 4.1A8.4 8.4 0 1 0 18.4 10');
  const c = document.createElementNS(SVG, 'circle');
  for (const [k, v] of [['cx', 10], ['cy', 10], ['r', 3.2]]) c.setAttribute(k, v);
  svg.append(p, c);
  return svg;
}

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
