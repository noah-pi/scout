// The area picker for screenshots. Injected on demand (dist/snip.js), never
// loaded with pages. Drag to draw a rectangle; click to take the element
// under the pointer, whole, even past the bottom of the window; Esc cancels.
import { UI } from './ui.js';
(() => {
  if (document.getElementById('scout-snip')) return;
  const host = document.createElement('div');
  host.id = 'scout-snip';
  const root = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = `
    :host { all: initial; position: fixed; inset: 0; z-index: 2147483647; cursor: crosshair; }
    .shade { position: fixed; inset: 0; background: rgba(10,12,11,.28); }
    .box { position: fixed; border: 1.5px solid ${UI.blue}; background: rgba(26, 115, 232, .10); box-shadow: 0 0 0 99999px rgba(10,12,11,.38); display: none; }
    .hover { position: fixed; outline: 2px dashed ${UI.blue}; outline-offset: -1px; background: rgba(26, 115, 232, .08); display: none; pointer-events: none; }
    .size { position: fixed; padding: 3px 7px; border-radius: 4px; background: #1d1f1e; color: #fff; font: 600 11px/1.2 ui-monospace, Menlo, monospace; display: none; pointer-events: none; }
    .help { position: fixed; top: 14px; left: 50%; transform: translateX(-50%); padding: 7px 12px; border-radius: 999px; background: #1d1f1e; color: #f2f2f2;
      font: 600 12px/1.2 -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; pointer-events: none; }`;
  const shade = Object.assign(document.createElement('div'), { className: 'shade' });
  const box = Object.assign(document.createElement('div'), { className: 'box' });
  const hover = Object.assign(document.createElement('div'), { className: 'hover' });
  const size = Object.assign(document.createElement('div'), { className: 'size' });
  const help = Object.assign(document.createElement('div'), { className: 'help', textContent: 'Drag to capture an area · click an element to capture all of it · Esc to cancel' });
  root.append(style, shade, hover, box, size, help);
  document.documentElement.append(host);

  let start = null;
  let target = null;

  const finish = (rect) => {
    host.remove();
    removeEventListener('keydown', key, true);
    // Two frames so the picker is gone from the screenshot.
    requestAnimationFrame(() => requestAnimationFrame(() => chrome.runtime.sendMessage({ type: 'snipDone', rect }).catch(() => {})));
  };
  const key = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      finish(null);
    }
  };
  addEventListener('keydown', key, true);

  const elementAt = (x, y) => {
    host.style.pointerEvents = 'none';
    const el = document.elementFromPoint(x, y);
    host.style.pointerEvents = '';
    return el && el !== document.documentElement && el !== document.body ? el : null;
  };

  const place = (el, r) => Object.assign(el.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, display: 'block' });

  host.addEventListener('mousemove', (e) => {
    if (start) {
      const r = { left: Math.min(start.x, e.clientX), top: Math.min(start.y, e.clientY), width: Math.abs(e.clientX - start.x), height: Math.abs(e.clientY - start.y) };
      place(box, r);
      hover.style.display = 'none';
      shade.style.display = 'none';
      size.textContent = `${Math.round(r.width)} × ${Math.round(r.height)}`;
      Object.assign(size.style, { left: `${r.left}px`, top: `${Math.max(0, r.top - 24)}px`, display: 'block' });
      return;
    }
    target = elementAt(e.clientX, e.clientY);
    if (target) place(hover, target.getBoundingClientRect());
  });
  host.addEventListener('mousedown', (e) => {
    e.preventDefault();
    start = { x: e.clientX, y: e.clientY };
  });
  host.addEventListener('mouseup', (e) => {
    const s = start;
    start = null;
    const dragged = s && Math.abs(e.clientX - s.x) > 4 && Math.abs(e.clientY - s.y) > 4;
    let r;
    if (dragged) r = { left: Math.min(s.x, e.clientX), top: Math.min(s.y, e.clientY), width: Math.abs(e.clientX - s.x), height: Math.abs(e.clientY - s.y) };
    else if (target) r = target.getBoundingClientRect();
    if (!r || r.width < 2 || r.height < 2) return finish(null);
    finish({
      vx: r.left,
      vy: r.top,
      x: r.left + scrollX,
      y: r.top + scrollY,
      width: r.width,
      height: r.height,
      viewportWidth: innerWidth,
      viewportHeight: innerHeight,
      dpr: devicePixelRatio,
      element: !dragged,
    });
  });
})();
