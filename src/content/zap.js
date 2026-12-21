// Element zapper. Injected on demand (dist/zap.js) when you pick "Zap an
// element", press its shortcut, or right-click → Zap this element. Point at
// something and click: it's hidden, on this visit and (by default) every
// visit after. calm.js applies saved zaps from the first moment a page loads.
//
// Keys while zapping: ↑ bigger, ↓ smaller, Enter hide, A hide all like it,
// Z undo, Esc done. Everything is drawn in one shadow root.

if (!globalThis.__scoutZap) {
  globalThis.__scoutZap = true;

  // Colors as variables, for the shared tokens to replace.
  const THEME = `
    :host { --zap-ink: #1d1d1f; --zap-paper: #fff; --zap-line: #e6e6eb; --zap-quiet: #78787d;
      --zap-target: #c0392b; --zap-target-fill: rgba(192, 57, 43, .12); --zap-like: rgba(164, 116, 28, .55); }`;
  const FONT = "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

  const host = document.createElement('scout-zap');
  host.style.cssText = 'all: initial; position: fixed; inset: 0; z-index: 2147483647; pointer-events: none;';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>${THEME}
    * { box-sizing: border-box; font-family: ${FONT}; -webkit-font-smoothing: antialiased; }
    .box { position: fixed; border: 2px solid var(--zap-target); background: var(--zap-target-fill); border-radius: 3px; pointer-events: none; transition: all .06s linear; }
    .like { position: fixed; outline: 1px dashed var(--zap-like); pointer-events: none; }
    .tag { position: fixed; max-width: 60vw; padding: 3px 7px; border-radius: 6px; background: var(--zap-target); color: #fff; font: 600 11px/1.3 ui-monospace, Menlo, monospace; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; pointer-events: none; }
    .bar { position: fixed; left: 50%; bottom: 18px; transform: translateX(-50%); display: flex; flex-wrap: wrap; align-items: center; gap: 6px; max-width: calc(100vw - 24px);
      padding: 8px; border-radius: 14px; background: var(--zap-paper); color: var(--zap-ink); border: 1px solid var(--zap-line);
      box-shadow: 0 12px 34px -12px rgba(0,0,0,.35); font-size: 12.5px; pointer-events: auto; }
    .bar b { font-size: 10px; letter-spacing: 1.6px; text-transform: uppercase; color: var(--zap-quiet); padding: 0 6px; }
    button { all: unset; cursor: pointer; padding: 6px 10px; border-radius: 9px; border: 1px solid var(--zap-line); font-weight: 600; white-space: nowrap; }
    button.primary { background: var(--zap-ink); color: var(--zap-paper); border-color: var(--zap-ink); }
    button:disabled { opacity: .4; cursor: default; }
    button:focus-visible { outline: 2px solid var(--zap-target); outline-offset: 2px; }
    label { display: flex; align-items: center; gap: 5px; color: var(--zap-quiet); padding: 0 4px; cursor: pointer; }
    .hint { color: var(--zap-quiet); padding: 0 4px; }
  </style>
  <div class="box" hidden></div><div class="tag" hidden></div><div class="likes"></div>
  <div class="bar" role="toolbar" aria-label="Scout zapper">
    <b>Zap</b>
    <button type="button" data-do="bigger" title="↑">Bigger</button>
    <button type="button" data-do="smaller" title="↓">Smaller</button>
    <button type="button" class="primary" data-do="hide" title="Enter">Hide</button>
    <button type="button" data-do="all" title="A">Hide all like it</button>
    <button type="button" data-do="undo" title="Z" disabled>Undo</button>
    <label><input type="checkbox" checked> Every visit</label>
    <button type="button" data-do="done" title="Esc">Done</button>
    <span class="hint">Point and click. Esc when done.</span>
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
    const kind = el.localName === 'iframe' ? 'a frame' : el.localName === 'video' ? 'a video' : el.localName === 'img' ? 'an image' : getComputedStyle(el).position === 'fixed' || getComputedStyle(el).position === 'sticky' ? 'a pinned box' : 'a box';
    return text ? `${kind}: “${text}${text.length === 40 ? '…' : ''}”` : kind;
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
      return;
    }
    const r = el.getBoundingClientRect();
    Object.assign(box.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
    box.hidden = false;
    const like = likeSelector(el);
    const n = like ? count(like) : 0;
    tag.textContent = `${el.localName}${goodId(el.id) ? `#${el.id}` : ''}${[...el.classList].filter(goodClass).slice(0, 2).map((c) => `.${c}`).join('')}${n > 1 ? `  ·  ${n} like it` : ''}`;
    Object.assign(tag.style, { left: `${Math.max(4, r.left)}px`, top: `${r.top > 26 ? r.top - 24 : Math.min(innerHeight - 24, r.bottom + 4)}px` });
    tag.hidden = false;
    $('[data-do="all"]').disabled = n < 2;
    $('[data-do="all"]').textContent = n > 1 ? `Hide all ${n} like it` : 'Hide all like it';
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
      hint.textContent = 'Couldn’t name that one so it sticks. Try Bigger.';
      return;
    }
    const unlock = locksScroll(el);
    const n = count(selector);
    const rule = { selector, label: all ? `${n} × ${label(el)}` : label(el), unlock, all };
    const saved = remember.checked;
    hiddenNow.push({ selector, saved, unlock });
    applySession();
    if (saved) await chrome.runtime.sendMessage({ type: 'zapSave', rule }).catch(() => {});
    hint.textContent = saved ? `Hidden on every visit${unlock ? ', and scrolling restored' : ''}.` : 'Hidden until you reload.';
    $('[data-do="undo"]').disabled = false;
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
    hint.textContent = 'Put back.';
    $('[data-do="undo"]').disabled = !hiddenNow.length;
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
    hint.textContent = 'Enter hides it. ↑ and ↓ change how much.';
  };
}

if (!globalThis.__scoutZapListening) {
  globalThis.__scoutZapListening = true;
  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === 'zapStart') globalThis.__scoutZapStart?.(message.fromMenu);
  });
}
