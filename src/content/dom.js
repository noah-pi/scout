import { UI } from './ui.js';

// Builds elements without markup, since some pages (YouTube, Gmail) enforce
// Trusted Types on innerHTML.
export function h(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'style') node.style.cssText = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k in node && k !== 'list' && !k.includes('-')) node[k] = v;
    else node.setAttribute(k, v);
  }
  node.append(...kids.filter((x) => x !== null && x !== undefined && x !== false));
  return node;
}

// The element under a point, looking into open shadow roots, with Scout's own
// overlay out of the way.
export function elementAt(x, y, overlay) {
  overlay.style.display = 'none';
  let el = document.elementFromPoint(x, y);
  while (el?.shadowRoot) {
    const inner = el.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === el) break;
    el = inner;
  }
  overlay.style.display = '';
  return el;
}

// Everything Scout floats over a page, tools and warnings alike, is drawn from
// these: one set of colors for light and dark, one button, one bar along the
// bottom edge, one card.
export const TOOL_CSS = `
  :host { color-scheme: light; --ink: #1f1f1f; --paper: #fff; --line: #dfe1e5; --edge: #c4c7c5; --quiet: #5e5e5e; --blue: #0b57d0; --on-blue: #fff; --blue-soft: rgba(26, 115, 232, .12); --field: #f3f5f9;
    --stop: #b3261e; --stop-paper: #fce8e6; --stop-line: #f2b8b5; --stop-ink: #8c1d18; --stop-title: #8c1d18; --warn: #8a5a00; --shadow: 0 1px 3px rgba(0,0,0,.14), 0 10px 28px -8px rgba(0,0,0,.28); }
  @media (prefers-color-scheme: dark) { :host { color-scheme: dark; --ink: #e3e3e3; --paper: #2a2a2b; --line: #48494b; --edge: #5f6368; --quiet: #b4b7bb; --blue: #a8c7fa; --on-blue: #062e6f; --blue-soft: rgba(168, 199, 250, .16); --field: #37393b;
    --stop: #f2b8b5; --stop-paper: #3b2220; --stop-line: #7d3a35; --stop-ink: #f9dedc; --stop-title: #f2b8b5; --warn: #f5c26b; --shadow: 0 1px 3px rgba(0,0,0,.4), 0 10px 28px -8px rgba(0,0,0,.6); } }
  * { box-sizing: border-box; font-family: ${UI.font}; -webkit-font-smoothing: antialiased; }
  [hidden] { display: none !important; }
  .bar { position: fixed; left: 50%; bottom: 16px; transform: translateX(-50%); display: flex; align-items: center; gap: 6px; max-width: calc(100vw - 24px); min-height: 46px; padding: 6px 8px 6px 16px;
    border-radius: 999px; background: var(--paper); color: var(--ink); border: 1px solid var(--line); box-shadow: var(--shadow); font-size: 13px; line-height: 1.3; white-space: nowrap; pointer-events: auto; }
  .bar b { font-weight: 600; margin-right: 4px; }
  .bar .hint { color: var(--quiet); margin-right: 8px; overflow: hidden; text-overflow: ellipsis; }
  .card { position: fixed; background: var(--paper); color: var(--ink); border: 1px solid var(--line); border-radius: 12px; box-shadow: var(--shadow); padding: 14px 16px; font-size: 13px; line-height: 1.45; pointer-events: auto; }
  button { all: unset; box-sizing: border-box; cursor: pointer; padding: 6px 14px; border-radius: 999px; border: 1px solid var(--edge); font-weight: 500; font-size: 13px; line-height: 1.3; white-space: nowrap; color: var(--ink); text-align: center; }
  button:hover { background: var(--blue-soft); }
  button.primary { background: var(--blue); border-color: var(--blue); color: var(--on-blue); }
  button.primary:hover { filter: brightness(1.08); }
  button:disabled { opacity: .45; cursor: default; }
  input[type=checkbox] { width: 16px; height: 16px; margin: 0; accent-color: var(--blue); }
  button.x { display: grid; place-items: center; width: 28px; height: 28px; padding: 0; border: 0; color: var(--quiet); font-size: 18px; line-height: 1; }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--blue); outline-offset: 2px; }`;
