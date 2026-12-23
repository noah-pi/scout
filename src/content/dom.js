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

// Tokens for Scout's on-page tools, light and dark.
export const TOOL_CSS = `
  :host { --ink: #1f1f1f; --paper: #fff; --line: #dfe1e5; --quiet: #5e5e5e; --blue: #0b57d0; --blue-soft: rgba(26, 115, 232, .12); --field: #f3f5f9; }
  @media (prefers-color-scheme: dark) { :host { --ink: #e3e3e3; --paper: #2a2a2b; --line: #48494b; --quiet: #b4b7bb; --blue: #a8c7fa; --blue-soft: rgba(168, 199, 250, .16); --field: #37393b; } }
  * { box-sizing: border-box; font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; -webkit-font-smoothing: antialiased; }
  [hidden] { display: none !important; }
  button { all: unset; box-sizing: border-box; cursor: pointer; padding: 6px 12px; border-radius: 999px; border: 1px solid var(--line); font-weight: 600; font-size: 12.5px; line-height: 1.3; white-space: nowrap; color: var(--ink); }
  button:hover { background: var(--blue-soft); }
  button.primary { background: var(--blue); border-color: var(--blue); color: var(--paper); }
  button:disabled { opacity: .45; cursor: default; }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--blue); outline-offset: 2px; }`;
