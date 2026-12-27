// The area picker for screenshots. Injected on demand (dist/snip.js), never
// loaded with pages.
//
// Drag to draw a rectangle, or click to take the element under the pointer.
// Either way the selection stays on the page to adjust: pull its edges and
// corners, drag it to move it, nudge it with the arrow keys (Shift for ten
// pixels), or draw again outside it. Dragging past the top or bottom of the
// window scrolls the page, so an area can be taller than the screen, as in
// FireShot's "Capture selection". Then Edit (Enter or a double-click), Copy,
// Save, or Esc to cancel.
//
// The selection is kept in page coordinates; the worker takes it from the
// screen when it fits there, and through the full-page route when it doesn't.
import { TOOL_CSS } from './dom.js';
import { UI } from './ui.js';
(() => {
  if (document.getElementById('scout-snip')) return;
  const host = document.createElement('div');
  host.id = 'scout-snip';
  const root = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = `
${TOOL_CSS}
    :host { all: initial; position: fixed; inset: 0; z-index: 2147483647; cursor: crosshair; }
    .shade { position: fixed; inset: 0; background: rgba(0, 0, 0, .28); }
    .shade.clear { background: transparent; }
    .box { position: fixed; outline: 1.5px solid ${UI.blue}; box-shadow: 0 0 0 99999px rgba(0, 0, 0, .42); display: none; cursor: move; }
    .box.drawing { cursor: crosshair; }
    .h { position: absolute; width: 10px; height: 10px; margin: -5px 0 0 -5px; background: #fff; border: 1.5px solid ${UI.blue}; border-radius: 2px; }
    .box.drawing .h { display: none; }
    .h[data-h="nw"], .h[data-h="se"] { cursor: nwse-resize; }
    .h[data-h="ne"], .h[data-h="sw"] { cursor: nesw-resize; }
    .h[data-h="n"], .h[data-h="s"] { cursor: ns-resize; }
    .h[data-h="e"], .h[data-h="w"] { cursor: ew-resize; }
    .hover { position: fixed; outline: 2px solid ${UI.blue}; box-shadow: 0 0 0 99999px rgba(0, 0, 0, .28); display: none; pointer-events: none; }
    .size { position: fixed; padding: 3px 8px; border-radius: 6px; background: var(--paper); color: var(--ink); font-size: 12px; font-variant-numeric: tabular-nums; line-height: 1.3; display: none; pointer-events: none; white-space: nowrap; }
    .bar { cursor: default; }
    .actions { left: auto; bottom: auto; transform: none; display: none; padding: 6px 8px; }
    kbd { font: inherit; color: var(--quiet); margin-left: 6px; }`;
  const el = (cls, tag = 'div') => Object.assign(document.createElement(tag), { className: cls });
  const shade = el('shade');
  const box = el('box');
  for (const h of ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']) {
    const handle = el('h');
    handle.dataset.h = h;
    handle.style.left = h.includes('w') ? '0' : h.includes('e') ? '100%' : '50%';
    handle.style.top = h.includes('n') ? '0' : h.includes('s') ? '100%' : '50%';
    box.append(handle);
  }
  const hover = el('hover');
  const size = el('size');
  const help = el('bar help');
  const bar = el('bar actions');
  // Edit and Cancel carry no key on the button; Enter and Esc are what you'd try.
  const button = (label, action, key, primary) => {
    const b = el(primary ? 'primary' : '', 'button');
    b.type = 'button';
    b.dataset.action = action;
    b.append(label);
    if (key) b.append(Object.assign(document.createElement('kbd'), { textContent: key }));
    return b;
  };
  bar.append(button('Edit', 'edit', '', true), button('Copy', 'copy', ' '), button('Save', 'save', 'S'), button('Cancel', 'cancel'));
  root.append(style, shade, hover, box, size, help, bar);
  document.documentElement.append(host);

  const quit = el('', 'button');
  quit.type = 'button';
  quit.textContent = 'Cancel';
  quit.addEventListener('click', () => finish(null));
  help.append(Object.assign(document.createElement('b'), { textContent: 'Capture area' }), Object.assign(el('hint', 'span'), { textContent: 'Drag, or click an element' }), quit);
  if (/Mac/.test(navigator.platform)) bar.querySelector('[data-action="copy"] kbd').textContent = '⌘C';
  else bar.querySelector('[data-action="copy"] kbd').textContent = 'Ctrl+C';

  const scroller = () => document.scrollingElement ?? document.documentElement;
  const pageW = () => Math.max(scroller().scrollWidth, innerWidth);
  const pageH = () => Math.max(scroller().scrollHeight, innerHeight);

  // The selection, in page coordinates.
  let sel = null; // { x, y, w, h }
  let element = false;
  let drag = null; // { mode: 'draw'|'move'|handle, ox, oy, start: {...sel} }
  let pointer = { x: 0, y: 0 };
  let target = null;
  let rafId = 0;

  const toPage = (cx, cy) => ({ x: cx + scrollX, y: cy + scrollY });
  const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

  function draw() {
    help.hidden = Boolean(sel);
    if (!sel) {
      box.style.display = 'none';
      size.style.display = 'none';
      bar.style.display = 'none';
      shade.classList.remove('clear');
      return;
    }
    // Still there to catch the pointer, but the selection's frame does the
    // dimming now.
    shade.classList.add('clear');
    hover.style.display = 'none';
    const left = sel.x - scrollX;
    const top = sel.y - scrollY;
    Object.assign(box.style, { left: `${left}px`, top: `${top}px`, width: `${sel.w}px`, height: `${sel.h}px`, display: 'block' });
    box.classList.toggle('drawing', drag?.mode === 'draw');
    size.textContent = `${Math.round(sel.w)} × ${Math.round(sel.h)}${sel.h > innerHeight ? ' · taller than the screen' : ''}`;
    const sizeTop = top - 26 >= 4 ? top - 26 : top + 6;
    Object.assign(size.style, { left: `${clamp(left, 4, innerWidth - 220)}px`, top: `${clamp(sizeTop, 4, innerHeight - 24)}px`, display: 'block' });
    // The action bar: under the selection, else above it, else inside it.
    if (drag) {
      bar.style.display = 'none';
      return;
    }
    bar.style.display = 'flex';
    const bw = bar.offsetWidth;
    const bh = bar.offsetHeight;
    const bottom = top + sel.h;
    let by = bottom + 8;
    if (by + bh > innerHeight - 4) by = top - bh - 8 >= 4 ? top - bh - 8 : clamp(bottom - bh - 8, 4, innerHeight - bh - 4);
    Object.assign(bar.style, { left: `${clamp(left + sel.w - bw, 4, innerWidth - bw - 4)}px`, top: `${by}px` });
  }

  const finish = (action) => {
    cancelAnimationFrame(rafId);
    host.remove();
    removeEventListener('keydown', key, true);
    removeEventListener('scroll', draw, true);
    const rect = action && sel && sel.w >= 2 && sel.h >= 2
      ? {
        action,
        vx: sel.x - scrollX,
        vy: sel.y - scrollY,
        x: sel.x,
        y: sel.y,
        width: sel.w,
        height: sel.h,
        viewportWidth: innerWidth,
        viewportHeight: innerHeight,
        dpr: devicePixelRatio,
        element,
      }
      : null;
    // Two frames so the picker is gone from the screenshot.
    requestAnimationFrame(() => requestAnimationFrame(() => chrome.runtime.sendMessage({ type: 'snipDone', rect }).catch(() => {})));
  };

  function nudge(dx, dy, grow) {
    if (!sel) return;
    if (grow) {
      sel.w = clamp(sel.w + dx, 2, pageW() - sel.x);
      sel.h = clamp(sel.h + dy, 2, pageH() - sel.y);
    } else {
      sel.x = clamp(sel.x + dx, 0, pageW() - sel.w);
      sel.y = clamp(sel.y + dy, 0, pageH() - sel.h);
    }
    element = false;
    draw();
  }

  const key = (e) => {
    const k = e.key;
    const handled = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (k === 'Escape') {
      handled();
      // First Esc drops the selection, the second leaves.
      if (sel && !drag) {
        sel = null;
        return draw();
      }
      return finish(null);
    }
    if (!sel || drag) return;
    if (k === 'Enter') return handled(), finish('edit');
    if ((e.metaKey || e.ctrlKey) && k.toLowerCase() === 'c') return handled(), finish('copy');
    if (!e.metaKey && !e.ctrlKey && k.toLowerCase() === 's') return handled(), finish('save');
    const step = e.shiftKey ? 10 : 1;
    const arrows = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (arrows[k]) {
      handled();
      // Alt (Option) with an arrow resizes instead of moving.
      nudge(...arrows[k], e.altKey);
    }
  };
  addEventListener('keydown', key, true);
  addEventListener('scroll', draw, true);

  const elementAt = (x, y) => {
    host.style.pointerEvents = 'none';
    const found = document.elementFromPoint(x, y);
    host.style.pointerEvents = '';
    return found && found !== document.documentElement && found !== document.body ? found : null;
  };
  const place = (node, r) => Object.assign(node.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, display: 'block' });

  // Applies the pointer, in page coordinates, to whatever is being dragged.
  function apply() {
    if (!drag) return;
    const p = toPage(pointer.x, pointer.y);
    const s = drag.start;
    if (drag.mode === 'draw') {
      sel = { x: Math.min(drag.ox, p.x), y: Math.min(drag.oy, p.y), w: Math.abs(p.x - drag.ox), h: Math.abs(p.y - drag.oy) };
    } else if (drag.mode === 'move') {
      sel = { ...s, x: clamp(s.x + p.x - drag.ox, 0, pageW() - s.w), y: clamp(s.y + p.y - drag.oy, 0, pageH() - s.h) };
    } else {
      let { x, y } = s;
      let x2 = s.x + s.w;
      let y2 = s.y + s.h;
      if (drag.mode.includes('w')) x = p.x;
      if (drag.mode.includes('e')) x2 = p.x;
      if (drag.mode.includes('n')) y = p.y;
      if (drag.mode.includes('s')) y2 = p.y;
      sel = { x: Math.min(x, x2), y: Math.min(y, y2), w: Math.abs(x2 - x), h: Math.abs(y2 - y) };
    }
    sel.x = clamp(sel.x, 0, pageW());
    sel.y = clamp(sel.y, 0, pageH());
    draw();
  }

  // Near the top or bottom edge while dragging, the page scrolls under the
  // pointer, faster the closer it gets.
  function autoScroll() {
    rafId = 0;
    if (!drag) return;
    const edge = 36;
    let dy = 0;
    if (pointer.y < edge) dy = -Math.ceil((edge - pointer.y) / 2);
    else if (pointer.y > innerHeight - edge) dy = Math.ceil((pointer.y - (innerHeight - edge)) / 2);
    if (dy) {
      scroller().scrollBy({ top: dy, behavior: 'instant' });
      apply();
    }
    rafId = requestAnimationFrame(autoScroll);
  }

  // Listened for inside the shadow root, where the handles can be told apart.
  root.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.composedPath().some((n) => n === bar || n === help)) return;
    e.preventDefault();
    pointer = { x: e.clientX, y: e.clientY };
    const p = toPage(e.clientX, e.clientY);
    const handle = e.composedPath().find((n) => n.dataset?.h)?.dataset.h;
    const inside = sel && p.x >= sel.x && p.x <= sel.x + sel.w && p.y >= sel.y && p.y <= sel.y + sel.h;
    if (handle) drag = { mode: handle, start: { ...sel } };
    else if (inside) drag = { mode: 'move', ox: p.x, oy: p.y, start: { ...sel } };
    else drag = { mode: 'draw', ox: p.x, oy: p.y, start: null, at: { x: e.clientX, y: e.clientY }, target };
    e.target.setPointerCapture?.(e.pointerId);
    rafId ||= requestAnimationFrame(autoScroll);
  });

  root.addEventListener('pointermove', (e) => {
    pointer = { x: e.clientX, y: e.clientY };
    if (drag) {
      if (drag.mode === 'draw' && Math.hypot(e.clientX - drag.at.x, e.clientY - drag.at.y) < 5 && !drag.moved) return;
      drag.moved = true;
      if (drag.mode !== 'draw') element = false;
      return apply();
    }
    if (sel) return;
    target = e.composedPath().includes(help) ? null : elementAt(e.clientX, e.clientY);
    if (target) place(hover, target.getBoundingClientRect());
    else hover.style.display = 'none';
    // The hover box dims everything but itself, so what you'd get stays clear.
    shade.classList.toggle('clear', Boolean(target));
  });

  root.addEventListener('pointerup', () => {
    const d = drag;
    drag = null;
    cancelAnimationFrame(rafId);
    rafId = 0;
    if (!d) return;
    if (d.mode === 'draw' && !d.moved) {
      // A click: the element under the pointer, whole, even past the bottom
      // of the window. A click on the backdrop with a selection keeps it.
      const t = sel ? null : d.target;
      if (t) {
        const r = t.getBoundingClientRect();
        sel = { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height };
        element = true;
      }
    } else if (d.mode === 'draw') {
      element = false;
    }
    if (sel && (sel.w < 4 || sel.h < 4)) sel = null;
    draw();
  });

  root.addEventListener('dblclick', (e) => {
    if (sel && !e.composedPath().includes(bar)) finish('edit');
  });

  bar.addEventListener('click', (e) => {
    const action = e.target.closest?.('button')?.dataset.action;
    if (action) finish(action === 'cancel' ? null : action);
  });
})();
