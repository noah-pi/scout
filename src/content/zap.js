// Element zapper. Injected on demand (dist/zap.js) when you pick "Zap an
// element", press its shortcut, or right-click → Zap this element. Point at
// something and click: it's hidden, on this visit and (by default) every
// visit after. calm.js applies saved zaps from the first moment a page loads.
//
// Keys while zapping: ↑ bigger, ↓ smaller, Enter hide, A hide all like it,
// Z undo, Esc done. Everything is drawn in one shadow root.

import { TOOL_CSS } from './dom.js';

if (!globalThis.__scoutZap) {
  globalThis.__scoutZap = true;

  const host = document.createElement('scout-zap');
  host.style.cssText = 'all: initial; position: fixed; inset: 0; z-index: 2147483647; pointer-events: none;';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>${TOOL_CSS}
    .box { position: fixed; border: 2px solid var(--stop); background: rgba(179, 38, 30, .12); border-radius: 4px; pointer-events: none; transition: all .06s linear; }
    .like { position: fixed; outline: 1px dashed var(--stop); pointer-events: none; }
    .tag { position: fixed; max-width: 60vw; padding: 3px 8px; border-radius: 6px; background: var(--stop); color: var(--stop-paper); font-weight: 500; font-size: 12px; line-height: 1.4; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; pointer-events: none; }
    label { display: flex; align-items: center; gap: 6px; padding: 0 6px; cursor: pointer; } label input { margin: 0; accent-color: var(--blue); }
  </style>
  <div class="box" hidden></div><div class="tag" hidden></div><div class="likes"></div>
  <div class="bar" role="toolbar" aria-label="Scout zapper">
    <b>Zap</b><span class="hint" role="status">Click what you want gone</span>
    <button type="button" data-do="bigger" title="Take in more (↑)">Bigger</button>
    <button type="button" data-do="smaller" title="Take in less (↓)">Smaller</button>
    <button type="button" data-do="all" title="Hide everything like it (A)" hidden>Hide all</button>
    <button type="button" data-do="undo" title="Put the last one back (Z)" hidden>Undo</button>
    <label title="Keep it hidden each time you come back"><input type="checkbox" checked> Every visit</label>
    <button type="button" class="primary" data-do="done" title="Esc">Done</button>
  </div>`;
  const $ = (s) => root.querySelector(s);
  const box = $('.box');
  const tag = $('.tag');
  const likes = $('.likes');
  const remember = $('input');
  const hint = $('.hint');

  const style = document.createElement('style');
  style.dataset.scout = 'zap-session';
  (document.head ?? document.documentElement).append(style);
  const hiddenNow = []; // { selector, saved }

  // ---- Selectors that survive a reload -------------------------------------
  // Generated names (css-1x2y3z, sc-aBcDe, _a1b2c, jsx-12345) change with
  // every deploy; state classes (open, active) change with every click.
  const GENERATED = /\d{4,}|^(css|sc|jsx|emotion|svelte|tw|styled)-|^_[\w-]{4,}$|^[a-z]{1,3}[A-Z0-9][\w-]{4,}$|[a-z][A-Z][a-z]*\d|__[\w]{5,}$|^[a-f0-9]{6,}$/;
  const STATE = /^(is-|has-|js-)|^(active|open|opened|show|shown|visible|hidden|hover|focus|focused|selected|current|expanded|collapsed|loaded|loading|sticky|fixed|in|fade|animated?)$/;
  const goodClass = (c) => c.length > 1 && c.length < 40 && !GENERATED.test(c) && !STATE.test(c);
  const goodId = (id) => id && id.length < 50 && !/^\d/.test(id) && !GENERATED.test(id) && !/[:.]/.test(id);
  const ATTRS = ['data-testid', 'data-test', 'data-qa', 'data-component', 'data-module', 'data-type', 'aria-label', 'role', 'name'];
  const esc = (s) => CSS.escape(s);
  const count = (sel) => {
    try {
      return document.querySelectorAll(sel).length;
    } catch {
      return Infinity;
    }
  };

  function part(el, { classes = 2 } = {}) {
    const name = el.localName;
    if (goodId(el.id)) return { sel: `#${esc(el.id)}`, anchored: true };
    for (const a of ATTRS) {
      const v = el.getAttribute(a);
      if (v && v.length < 60 && !GENERATED.test(v) && !(a === 'role' && /^(presentation|none|generic)$/.test(v))) return { sel: `${name}[${a}="${v.replace(/"/g, '\\"')}"]` };
    }
    const cls = [...el.classList].filter(goodClass).slice(0, classes);
    return { sel: `${name}${cls.map((c) => `.${esc(c)}`).join('')}` };
  }

  // The shortest selector, climbing at most six levels, that picks this
  // element alone; :nth-of-type only where nothing else tells it apart.
  function uniqueSelector(el) {
    const chain = [];
    for (let node = el, depth = 0; node && node !== document.documentElement && depth < 7; node = node.parentElement, depth++) {
      const p = part(node);
      chain.unshift(p.sel);
      const sel = chain.join(' > ');
      if (count(sel) === 1 && document.querySelector(sel) === el) return sel;
      if (p.anchored) break;
    }
    // Disambiguate the element itself by its position among its siblings.
    const parent = el.parentElement;
    const nth = parent ? [...parent.children].filter((c) => c.localName === el.localName).indexOf(el) + 1 : 1;
    chain[chain.length - 1] = `${chain.at(-1)}:nth-of-type(${nth})`;
    const sel = chain.join(' > ');
    return count(sel) >= 1 && document.querySelector(sel) === el ? sel : null;
  }

  // Everything like this element: its own tag and stable classes, inside the
  // nearest ancestor that has a stable name. "All the promo cards in the feed."
  function likeSelector(el) {
    const own = part(el, { classes: 3 }).sel.replace(/^#[^\s>]+$/, el.localName);
    if (own === el.localName) return null;
    for (let up = el.parentElement, depth = 0; up && up !== document.body && depth < 8; up = up.parentElement, depth++) {
      const p = part(up);
      if (p.anchored || p.sel.includes('[') || (p.sel.includes('.') && count(p.sel) === 1)) {
        const sel = `${p.sel} ${own}`;
        if (count(sel) > 1) return sel;
      }
    }
    return count(own) > 1 && count(own) < 200 ? own : null;
  }

  const label = (el) => {
    const text = (el.getAttribute('aria-label') || el.querySelector?.('h1,h2,h3,h4')?.textContent || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    const kind = el.localName === 'iframe' ? 'Embedded frame' : el.localName === 'video' ? 'Video' : el.localName === 'img' ? 'Image' : getComputedStyle(el).position === 'fixed' || getComputedStyle(el).position === 'sticky' ? 'Pinned box' : 'Box';
    return text ? `${kind === 'Box' ? '' : `${kind}: `}“${text}${text.length === 40 ? '…' : ''}”` : kind;
  };

  // An overlay that covers the page usually came with a scroll lock on
  // <html> or <body>; hiding the overlay alone would leave the page frozen.
  function locksScroll(el) {
    const cs = getComputedStyle(el);
    if (!/fixed|sticky/.test(cs.position)) return false;
    const r = el.getBoundingClientRect();
    const covers = (r.width * r.height) / (innerWidth * innerHeight) > 0.25;
    const locked = [document.documentElement, document.body].some((n) => n && /hidden|clip/.test(getComputedStyle(n).overflowY));
    return covers || locked;
  }

  // ---- Picking ---------------------------------------------------------------
  let hovered = null; // the element under the pointer
  let target = null; // what would be hidden: hovered, or a parent of it
  let picking = true;

  const pickable = (el) => el && el !== host && el !== document.documentElement && el !== document.body && !host.contains(el);
  function show(el) {
    target = el;
    likes.replaceChildren();
    if (!el) {
      box.hidden = tag.hidden = true;
      $('[data-do="all"]').hidden = true;
      return;
    }
    const r = el.getBoundingClientRect();
    Object.assign(box.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
    box.hidden = false;
    const like = likeSelector(el);
    const n = like ? count(like) : 0;
    tag.textContent = `${label(el)}${n > 1 ? ` · ${n} like it` : ''}`;
    Object.assign(tag.style, { left: `${Math.max(4, r.left)}px`, top: `${r.top > 26 ? r.top - 24 : Math.min(innerHeight - 24, r.bottom + 4)}px` });
    tag.hidden = false;
    $('[data-do="all"]').hidden = n < 2;
    $('[data-do="all"]').textContent = `Hide all ${n}`;
    if (n > 1) {
      for (const other of [...document.querySelectorAll(like)].slice(0, 60)) {
        if (other === el) continue;
        const o = other.getBoundingClientRect();
        if (!o.width || o.bottom < 0 || o.top > innerHeight) continue;
        const d = document.createElement('div');
        d.className = 'like';
        Object.assign(d.style, { left: `${o.left}px`, top: `${o.top}px`, width: `${o.width}px`, height: `${o.height}px` });
        likes.append(d);
      }
    }
  }

  const under = (x, y) => {
    host.style.display = 'none';
    const el = document.elementFromPoint(x, y);
    host.style.display = '';
    return el;
  };
  function onMove(e) {
    if (!picking) return;
    const el = under(e.clientX, e.clientY);
    if (pickable(el) && el !== hovered) {
      hovered = el;
      show(el);
    }
  }

  function bigger() {
    const up = target?.parentElement;
    if (pickable(up)) show(up);
  }
  function smaller() {
    if (!target || !hovered || target === hovered) return;
    let node = hovered;
    while (node.parentElement && node.parentElement !== target) node = node.parentElement;
    show(node);
  }

  async function hide(all) {
    const el = target;
    if (!el) return;
    const selector = all ? likeSelector(el) : uniqueSelector(el);
    if (!selector) {
      hint.textContent = 'Can’t hide just that. Try Bigger.';
      return;
    }
    const unlock = locksScroll(el);
    const n = count(selector);
    const rule = { selector, label: all ? `${n} × ${label(el)}` : label(el), unlock, all };
    const saved = remember.checked;
    hiddenNow.push({ selector, saved, unlock });
    applySession();
    if (saved) await chrome.runtime.sendMessage({ type: 'zapSave', rule }).catch(() => {});
    hint.textContent = saved ? `Hidden on every visit${unlock ? ', scrolling restored' : ''}` : 'Hidden until you reload';
    $('[data-do="undo"]').hidden = false;
    hovered = null;
    show(null);
  }

  function applySession() {
    const lines = hiddenNow.map((h) => `${h.selector} { display: none !important; }`);
    if (hiddenNow.some((h) => h.unlock)) lines.push('html, body { overflow: auto !important; overflow-y: auto !important; height: auto !important; }');
    style.textContent = lines.join('\n');
  }

  async function undo() {
    const last = hiddenNow.pop();
    if (!last) return;
    applySession();
    // A saved zap is applied by calm.js too; take it out of storage, which
    // calm.js follows.
    if (last.saved) await chrome.runtime.sendMessage({ type: 'zapRemove', host: location.hostname.replace(/^www\./, ''), selector: last.selector }).catch(() => {});
    hint.textContent = 'Put back';
    $('[data-do="undo"]').hidden = !hiddenNow.length;
  }

  function done() {
    picking = false;
    removeEventListener('mousemove', onMove, true);
    removeEventListener('click', onClick, true);
    removeEventListener('keydown', onKey, true);
    for (const t of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'auxclick', 'contextmenu']) removeEventListener(t, swallow, true);
    host.remove();
    globalThis.__scoutZap = false;
    globalThis.__scoutZapStart = null;
  }

  // While zapping, the page doesn't get the clicks meant for the zapper.
  const swallow = (e) => {
    if (e.composedPath().includes(host)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  function onClick(e) {
    if (e.composedPath().includes(host)) return;
    swallow(e);
    const el = under(e.clientX, e.clientY);
    if (pickable(el) && el !== hovered && !(target && target.contains(el))) {
      hovered = el;
      show(el);
    }
    hide(false);
  }
  function onKey(e) {
    const keys = { ArrowUp: bigger, w: bigger, ArrowDown: smaller, s: smaller, Enter: () => hide(false), a: () => hide(true), z: undo, Escape: done };
    const fn = keys[e.key] ?? keys[e.key.toLowerCase?.()];
    if (!fn || e.target?.isContentEditable || /input|textarea|select/i.test(e.target?.localName ?? '')) return;
    if ((e.key === 'z' || e.key === 'Z') && (e.metaKey || e.ctrlKey)) return undo();
    e.preventDefault();
    e.stopImmediatePropagation();
    fn();
  }

  root.addEventListener('click', (e) => {
    const action = e.target.closest?.('[data-do]')?.dataset.do;
    ({ bigger, smaller, hide: () => hide(false), all: () => hide(true), undo, done })[action]?.();
  });

  addEventListener('mousemove', onMove, true);
  addEventListener('click', onClick, true);
  addEventListener('keydown', onKey, true);
  for (const t of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'auxclick', 'contextmenu']) addEventListener(t, swallow, true);
  document.documentElement.append(host);

  // Right-click → Zap this element: start from what you right-clicked,
  // climbed to the box it sits in, ready to hide with Enter.
  globalThis.__scoutZapStart = (fromMenu) => {
    const t = fromMenu ? globalThis.__scoutContextTarget : null;
    if (!pickable(t)) return;
    hovered = t;
    let el = t;
    for (let up = t; pickable(up); up = up.parentElement) {
      const cs = getComputedStyle(up);
      if (/fixed|sticky/.test(cs.position)) {
        el = up;
        break;
      }
    }
    if (el === t) {
      while (pickable(el.parentElement) && el.getBoundingClientRect().height < 40) el = el.parentElement;
    }
    show(el);
    hint.textContent = 'Press Enter to hide it';
  };
}

if (!globalThis.__scoutZapListening) {
  globalThis.__scoutZapListening = true;
  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === 'zapStart') globalThis.__scoutZapStart?.(message.fromMenu);
  });
}
