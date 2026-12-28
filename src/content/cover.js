// The cover over a page posing as someone else. Part of dist/guard.js. It
// hides the page, takes the keyboard away from its fields, and shows the
// address with the letters that give it away. Leaving is one press; trusting
// the site takes two, the second a beat after the first.
import { rangerNode } from '../shared/mark.js';
import { h } from './dom.js';

const CSS = `
  :host { color-scheme: light; --bg: #a81c19; --ink: #fff; --dim: #ffd9d4; --wash: #8a1311; --go: #fff; --on-go: #8a1311; }
  @media (prefers-color-scheme: dark) { :host { --bg: #6d1411; --ink: #fff1ef; --dim: #f6c2bc; --wash: #530c0a; --go: #ffe4e0; --on-go: #6d1411; } }
  * { box-sizing: border-box; margin: 0; }
  [hidden] { display: none !important; }
  .cover { position: fixed; inset: 0; overflow: auto; display: flex; flex-direction: column; padding: clamp(28px, 9vh, 96px) clamp(24px, 8vw, 112px); background: var(--bg); color: var(--ink); font: 400 16px/1.45 system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; -webkit-font-smoothing: antialiased; }
  .mark { width: 36px; height: 36px; fill: currentColor; flex: none; }
  h1, .address, .why { font-family: ui-serif, 'New York', Georgia, serif; font-weight: 500; }
  h1 { margin-top: 20px; font-size: clamp(30px, 4.6vw, 56px); line-height: 1.06; letter-spacing: -.02em; text-wrap: balance; }
  .address { margin: clamp(24px, 5vh, 52px) 0; font-size: clamp(24px, var(--fit), 88px); line-height: 1.15; letter-spacing: -.02em; overflow-wrap: anywhere; }
  .address mark { padding: 0 .08em; border-radius: .06em; background: var(--go); color: var(--on-go); }
  .why { display: grid; gap: 6px; max-width: 34em; padding: 0; list-style: none; font-size: 20px; font-weight: 400; line-height: 1.4; color: var(--dim); }
  .row { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-top: 36px; }
  .row p { flex: 0 0 100%; }
  button { appearance: none; min-height: 52px; padding: 0 26px; border: 0; border-radius: 26px; background: var(--wash); color: var(--ink); font: 600 17px/1 system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; cursor: pointer; }
  button.go { background: var(--go); color: var(--on-go); }
  button.quiet { padding: 0 12px; background: none; color: var(--dim); font-size: 15px; font-weight: 400; text-decoration: underline; text-underline-offset: 3px; }
  button:focus-visible { outline: 3px solid var(--ink); outline-offset: 3px; }
`;

let up = null;

// Keys go to the cover and stop there. Listening from document_start, on the
// window, puts Scout ahead of anything the page adds later.
for (const type of ['keydown', 'keypress', 'keyup', 'beforeinput', 'input', 'paste']) window.addEventListener(type, (e) => up && e.stopImmediatePropagation(), true);

export function hideCover() {
  if (!up) return;
  const { host, watch } = up;
  up = null;
  watch.disconnect();
  host.remove();
  if (document.body) document.body.inert = false;
}

// runs: the address in pieces, `off` where a piece gives it away. Worked out in
// the worker, which has the Public Suffix List.
export function showCover({ head, runs, swap = '', reasons = [] }, send) {
  hideCover();
  const name = location.hostname;
  const host = document.createElement('scout-cover');
  host.style.cssText = 'all: initial !important; position: fixed !important; inset: 0 !important; width: auto !important; height: auto !important; z-index: 2147483647 !important;';
  // Closed, and deaf to clicks the page makes up: the page can't press Trust.
  const root = host.attachShadow({ mode: 'closed' });
  const press = (fn) => (e) => e.isTrusted && fn();

  const address = h('p', { class: 'address' });
  address.style.setProperty('--fit', `${Math.min(8, 135 / name.length)}vw`);
  for (const run of runs ?? [{ text: name }]) address.append(run.off ? h('mark', {}, run.text) : run.text);

  const leave = h('button', { type: 'button', class: 'go', onclick: press(() => send({ type: 'coverLeave' })) }, 'Leave this page');
  const trust = h('button', { type: 'button', class: 'quiet' }, 'I know this site');
  const first = h('div', { class: 'row' }, leave, trust);
  const back = h('button', { type: 'button', class: 'go' }, 'Keep it covered');
  const sure = h('button', { type: 'button' }, 'Trust it');
  const second = h('div', { class: 'row', hidden: true }, h('p', {}, `Turn off all warnings on ${name}?`), back, sure);
  let asked = 0;
  trust.addEventListener('click', press(() => {
    asked = Date.now();
    first.hidden = true;
    second.hidden = false;
    back.focus();
  }));
  back.addEventListener('click', press(() => {
    second.hidden = true;
    first.hidden = false;
    leave.focus();
  }));
  sure.addEventListener('click', press(() => Date.now() - asked > 1000 && send({ type: 'coverTrust' })));

  const lines = [...(swap ? [swap] : []), ...reasons.slice(0, 4), 'Scout has covered the page, so nothing you type can reach it.'];
  const box = h('div', { class: 'cover', role: 'alertdialog', 'aria-modal': 'true', 'aria-label': head }, rangerNode('mark'), h('h1', {}, head), address, h('ul', { class: 'why' }, ...lines.map((t) => h('li', {}, t))), first, second);
  root.append(h('style', {}, CSS), box);

  const place = () => {
    if (!host.isConnected) document.documentElement.append(host);
    if (document.body && !document.body.inert) document.body.inert = true;
  };
  // A page that pulls the cover off gets it back, up to a point: a script
  // that fights forever would only freeze the tab.
  let tries = 0;
  const watch = new MutationObserver(() => {
    if (tries < 200 && (!host.isConnected || !document.body?.inert)) tries++, place();
  });
  up = { host, watch };
  document.activeElement?.blur?.();
  place();
  watch.observe(document.documentElement, { childList: true, subtree: false });
  if (document.body) watch.observe(document.body, { attributes: true, attributeFilter: ['inert'] });
  leave.focus({ preventScroll: true });
}
