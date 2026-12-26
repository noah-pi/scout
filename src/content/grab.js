// Table grabber, injected on demand (dist/grab.js). Point at a table or a
// list and click: its rows come up in a sheet at the bottom of the page, to
// trim and save as CSV or copy into a spreadsheet. src/shared/grab.js does the
// finding and reading.
//
// Keys while picking: ↑ and ↓ choose between nested lists, Enter takes the
// outlined one, Esc quits.
import { alignRows, fileName, likeliest, mergeScroll, nextPage, read, readLike, sourcesAt, sourcesIn, toCsv, toTsv, uniqueNames, withSource, MAX_ROWS } from '../shared/grab.js';
import { TOOL_CSS, elementAt, h } from './dom.js';

const PAGES = 20; // per press of "Get more"
const PAUSE = 1200; // between pages, so a site isn't hammered

if (!globalThis.__scoutGrab) {
  globalThis.__scoutGrab = true;
  const base = document.baseURI;

  const host = document.createElement('scout-grab');
  host.style.cssText = 'all: initial; position: fixed; inset: 0; z-index: 2147483647; pointer-events: none;';
  const root = host.attachShadow({ mode: 'open' });
  const box = h('div', { className: 'box', hidden: true });
  const tag = h('div', { className: 'tag', hidden: true });
  const hint = h('span', { className: 'hint' }, 'Point at a table or list and click.');
  const bar = h('div', { className: 'bar', role: 'toolbar', 'aria-label': 'Scout table grabber' }, h('b', {}, 'Grab'), hint, h('button', { type: 'button', onclick: () => cycle(1) }, 'Bigger'), h('button', { type: 'button', onclick: () => cycle(-1) }, 'Smaller'), h('button', { type: 'button', onclick: () => done() }, 'Cancel'));
  root.append(
    h('style', {}, `${TOOL_CSS}
    .box { position: fixed; border: 2px solid var(--blue); background: var(--blue-soft); border-radius: 4px; }
    .tag { position: fixed; padding: 3px 8px; border-radius: 6px; background: #0b57d0; color: #fff; font-weight: 600; font-size: 11.5px; line-height: 1.4; white-space: nowrap; }
    .bar { position: fixed; left: 50%; bottom: 18px; transform: translateX(-50%); display: flex; align-items: center; gap: 8px; padding: 8px 10px 8px 14px; border-radius: 999px; background: var(--paper); color: var(--ink); border: 1px solid var(--line); box-shadow: 0 12px 34px -12px rgba(0,0,0,.4); font-size: 12.5px; pointer-events: auto; max-width: calc(100vw - 24px); }
    .hint { color: var(--quiet); }
    .sheet { position: fixed; left: 50%; bottom: 14px; transform: translateX(-50%); width: min(980px, calc(100vw - 28px)); max-height: min(52vh, 480px); display: flex; flex-direction: column; border-radius: 16px; background: var(--paper); color: var(--ink); border: 1px solid var(--line); box-shadow: 0 18px 50px -14px rgba(0,0,0,.45); pointer-events: auto; font-size: 12.5px; overflow: hidden; }
    .head, .foot { display: flex; align-items: center; gap: 8px; padding: 10px 14px; flex-wrap: wrap; }
    .head { border-bottom: 1px solid var(--line); } .foot { border-top: 1px solid var(--line); }
    .head strong { font-size: 14px; } .grow { flex: 1; min-width: 60px; }
    .status { color: var(--quiet); min-width: 0; }
    .scroll { overflow: auto; flex: 1; overscroll-behavior: contain; }
    table { border-collapse: separate; border-spacing: 0; font-size: 12px; min-width: 100%; }
    th { position: sticky; top: 0; background: var(--field); padding: 4px 4px 4px 6px; border-bottom: 1px solid var(--line); border-right: 1px solid var(--line); text-align: left; }
    th div { display: flex; align-items: center; gap: 2px; }
    th input { all: unset; font-weight: 600; font-size: 12px; color: var(--ink); width: 100%; min-width: 74px; padding: 3px 4px; border-radius: 5px; }
    th button { padding: 1px 6px; border: 0; color: var(--quiet); }
    td { max-width: 260px; padding: 5px 10px; border-bottom: 1px solid var(--line); border-right: 1px solid var(--line); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--ink); }
    label { display: inline-flex; align-items: center; gap: 6px; color: var(--ink); cursor: pointer; } label input { accent-color: var(--blue); margin: 0; }`),
    box,
    tag,
    bar,
  );

  // ---- Picking -----------------------------------------------------------------
  let options = []; // what the pointer could mean, nearest first
  let at = 0;
  let lastEl = null;

  function outline() {
    const s = options[at];
    box.hidden = tag.hidden = !s;
    if (!s) return;
    const r = s.el.getBoundingClientRect();
    const top = Math.max(2, r.top);
    Object.assign(box.style, { left: `${r.left}px`, top: `${top}px`, width: `${r.width}px`, height: `${Math.max(0, Math.min(innerHeight - 2, r.bottom) - top)}px` });
    const n = s.kind === 'table' ? s.el.querySelectorAll('tr, [role="row"]').length : s.items.length;
    tag.textContent = `${s.kind === 'table' ? 'Table' : 'List'} · ${n} ${s.kind === 'table' ? 'rows' : 'items'}`;
    Object.assign(tag.style, { left: `${Math.max(4, r.left)}px`, top: `${r.top > 28 ? r.top - 26 : top + 4}px` });
  }
  function consider(el) {
    if (!el || el === lastEl) return;
    lastEl = el;
    options = sourcesAt(el, base);
    // Bigger and Smaller reach the others.
    at = likeliest(options);
    outline();
  }
  function cycle(by) {
    if (!options.length) return;
    at = Math.min(options.length - 1, Math.max(0, at + by));
    outline();
  }
  const ours = (e) => e.composedPath().includes(host);
  const onMove = (e) => !ours(e) && consider(elementAt(e.clientX, e.clientY, host));
  const swallow = (e) => {
    if (ours(e)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  function onClick(e) {
    if (ours(e)) return;
    swallow(e);
    consider(elementAt(e.clientX, e.clientY, host));
    take();
  }
  function take() {
    const s = options[at];
    if (!s) return void (hint.textContent = 'Nothing repeats there. Try a row of the table or list.');
    const got = read(s, base);
    if (!got.rows.length || !got.columns.length) return void (hint.textContent = 'Couldn’t read rows from that one. Try Bigger.');
    stopPicking();
    openSheet(s, got);
  }
  const SWALLOWED = ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'auxclick', 'contextmenu'];
  function stopPicking() {
    removeEventListener('mousemove', onMove, true);
    removeEventListener('click', onClick, true);
    removeEventListener('scroll', outline, true);
    for (const t of SWALLOWED) removeEventListener(t, swallow, true);
    box.hidden = tag.hidden = bar.hidden = true;
  }

  // ---- The sheet ------------------------------------------------------------------
  let sheet = null;
  let busy = false; // getting more rows; a second press stops it

  function openSheet(source, got) {
    const stamp = () => ({ url: location.href.split('#')[0], at: new Date().toISOString(), archived: null });
    const first = stamp();
    let { columns, rows } = got;
    let from = rows.map(() => first);
    let next = nextPage(document, base);
    const original = [...columns]; // as read, for matching later pages
    let keep = columns.map((_, i) => i);
    let names = [...columns];

    const count = h('strong');
    const status = h('span', { className: 'status grow', role: 'status' });
    const table = h('table');
    const withSrc = h('input', { type: 'checkbox', checked: true });
    const withArchive = h('input', { type: 'checkbox', checked: true });
    withSrc.onchange = () => (withArchive.disabled = !withSrc.checked);
    const more = h('button', { type: 'button', onclick: () => (busy ? (busy = false) : getMore()) }, next ? 'Get next pages' : 'Scroll for more');
    const save = h('button', { type: 'button', className: 'primary', onclick: () => saveCsv() }, 'Save CSV');
    const copy = h('button', { type: 'button', onclick: () => copyRows() }, 'Copy');

    const chosen = () => ({ columns: uniqueNames(keep.map((i) => names[i])), rows: rows.map((r) => keep.map((i) => r[i] ?? '')) });

    function draw() {
      count.textContent = `${rows.length.toLocaleString('en-US')} rows, ${keep.length} columns`;
      save.disabled = copy.disabled = !keep.length;
      table.replaceChildren(
        h('thead', {}, h('tr', {}, ...keep.map((i) =>
          h('th', {}, h('div', {},
            h('input', { value: names[i], 'aria-label': `Name of column ${names[i]}`, spellcheck: false, oninput: (e) => (names[i] = e.target.value) }),
            h('button', { type: 'button', title: 'Leave this column out', 'aria-label': `Leave out ${names[i]}`, onclick: () => ((keep = keep.filter((k) => k !== i)), draw()) }, '×'))),
        ))),
        h('tbody', {}, ...rows.slice(0, 30).map((r) => h('tr', {}, ...keep.map((i) => h('td', { title: (r[i] ?? '').slice(0, 300) }, (r[i] ?? '').slice(0, 200)))))),
      );
    }

    async function getMore() {
      busy = true;
      more.textContent = 'Stop';
      const had = rows.length;
      try {
        if (next) await followPages();
        else await scrollOn();
        const gained = rows.length - had;
        status.textContent = `${gained ? `${gained.toLocaleString('en-US')} more rows.` : 'No more rows found.'}${next ? ' There are more pages.' : ''}`;
      } catch (error) {
        status.textContent = `Stopped: ${error.message}`;
      }
      busy = false;
      more.textContent = next ? 'Get next pages' : 'Scroll for more';
      draw();
    }

    // The next pages are fetched as you, from this site, and read without
    // running their scripts. Nothing on this page moves.
    async function followPages() {
      const seen = new Set([location.href.split('#')[0]]);
      for (let n = 1; busy && next && n <= PAGES && rows.length < MAX_ROWS; n++) {
        if (seen.has(next)) return void (next = null);
        seen.add(next);
        status.textContent = `Reading page ${n + 1}…`;
        const url = next;
        const res = await fetch(url, { credentials: 'include' });
        if (!res.ok) throw new Error(`the next page answered ${res.status}`);
        const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
        const page = readLike(doc, res.url || url, original);
        if (!page) {
          next = null;
          throw new Error('the next page is built by its scripts, so it can’t be read from here. Open it and grab it there.');
        }
        const source = { url, at: new Date().toISOString(), archived: null };
        const added = alignRows(original, page);
        rows = [...rows, ...added].slice(0, MAX_ROWS);
        from = [...from, ...added.map(() => source)].slice(0, MAX_ROWS);
        next = nextPage(doc, res.url || url);
        draw();
        if (next && busy) await new Promise((r) => setTimeout(r, PAUSE));
      }
    }

    async function scrollOn() {
      const scroller = (() => {
        for (let el = source.el; el && el !== document.body; el = el.parentElement) if (/auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + 20) return el;
        return document.scrollingElement;
      })();
      let still = 0;
      while (busy && still < 3 && rows.length < MAX_ROWS) {
        status.textContent = `Scrolling… ${rows.length.toLocaleString('en-US')} rows`;
        // A step at a time, so a list that recycles its rows shows them all.
        scroller.scrollBy({ top: Math.max(200, (scroller === document.scrollingElement ? innerHeight : scroller.clientHeight) * 0.8), behavior: 'instant' });
        await new Promise((r) => setTimeout(r, 700));
        if (!source.el.isConnected) throw new Error('the page replaced the list. Grab it again to go on.');
        const now = read(source, base);
        const merged = mergeScroll(rows, alignRows(original, now));
        const end = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4;
        still = merged.length > rows.length ? 0 : end ? still + 1 : still;
        rows = merged;
        from = rows.map((_, i) => from[i] ?? stamp());
        draw();
      }
    }

    async function saveCsv() {
      save.disabled = true;
      try {
        let out = chosen();
        if (withSrc.checked) {
          if (withArchive.checked && !first.archived) {
            status.textContent = 'Asking the Internet Archive for a copy. This can take half a minute.';
            const r = await chrome.runtime.sendMessage({ type: 'grabArchive' });
            first.archived = r?.value?.archived ?? null;
            if (!first.archived) status.textContent = r?.value?.reason ?? 'The Internet Archive didn’t answer; saved without its link.';
          }
          out = withSource(out.columns, out.rows, from);
        }
        const note = withSrc.checked && withArchive.checked && !first.archived ? ` ${status.textContent}` : '';
        const res = await chrome.runtime.sendMessage({ type: 'grabSave', csv: toCsv(out.columns, out.rows), name: fileName(location.hostname, document.title), rows: rows.length });
        if (!res?.ok) throw new Error(res?.error ?? 'Scout didn’t answer. Reload the page and try again.');
        status.textContent = `Saved to Downloads/${res.value.saved}.${note}`;
      } catch (error) {
        status.textContent = `Couldn’t save: ${error.message}`;
      }
      save.disabled = false;
    }

    async function copyRows() {
      let out = chosen();
      if (withSrc.checked) out = withSource(out.columns, out.rows, from);
      const area = h('textarea', { value: toTsv(out.columns, out.rows), style: 'position:fixed;top:-1000px;opacity:0' });
      root.append(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      status.textContent = ok ? 'Copied. Paste into a spreadsheet.' : 'Chrome didn’t allow the copy.';
    }

    sheet = h('div', { className: 'sheet', role: 'dialog', 'aria-label': 'Grabbed rows' },
      h('div', { className: 'head' }, count, status, more, h('button', { type: 'button', onclick: () => restart() }, 'Pick another'), h('button', { type: 'button', 'aria-label': 'Close', onclick: () => done() }, 'Close')),
      h('div', { className: 'scroll' }, table),
      h('div', { className: 'foot' },
        h('label', { title: 'Two columns on every row: the page’s address and when it was read' }, withSrc, 'Source and time'),
        h('label', { title: 'Sends this page’s address to the Internet Archive when you save' }, withArchive, 'Archived copy'),
        h('span', { className: 'grow' }), copy, save),
    );
    // The page's own shortcuts don't hear what's typed here.
    for (const t of ['keydown', 'keyup', 'keypress']) sheet.addEventListener(t, (e) => e.key !== 'Escape' && e.stopPropagation());
    root.append(sheet);
    status.textContent = rows.length > 30 ? 'First 30 shown.' : '';
    chrome.storage.local.get('shields').then(({ shields }) => (withArchive.checked = shields?.everyday?.citeArchive !== false));
    draw();
    save.focus();
  }

  function onKey(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      return done();
    }
    if (sheet) return;
    const fn = { ArrowUp: () => cycle(1), ArrowDown: () => cycle(-1), Enter: take }[e.key];
    if (!fn) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    fn();
  }

  function startPicking() {
    bar.hidden = false;
    lastEl = null;
    addEventListener('mousemove', onMove, true);
    addEventListener('click', onClick, true);
    addEventListener('scroll', outline, true);
    for (const t of SWALLOWED) addEventListener(t, swallow, true);
    // Before you move: the page's best table or list, preferring one on screen
    // unless the page's real one is further down.
    const shown = sourcesIn(document, base).map((s) => ({ s, r: s.el.getBoundingClientRect() })).filter(({ r }) => r.width > 80 && r.height > 30);
    const near = shown.find(({ r }) => r.bottom > 0 && r.top < innerHeight);
    const best = near && near.s.score * 3 >= shown[0].s.score ? near : shown[0];
    options = best ? [best.s] : [];
    if (best && best !== near) best.s.el.scrollIntoView({ block: 'start', behavior: 'instant' });
    at = 0;
    outline();
    if (options.length) hint.textContent = 'Click a table or list, or press Enter for the outlined one.';
  }
  function restart() {
    busy = false;
    sheet?.remove();
    sheet = null;
    startPicking();
  }
  function done() {
    busy = false;
    stopPicking();
    removeEventListener('keydown', onKey, true);
    host.remove();
    globalThis.__scoutGrab = false;
    globalThis.__scoutGrabFrom = null;
  }

  addEventListener('keydown', onKey, true);
  document.documentElement.append(host);
  startPicking();

  // Right-click → Grab this table or list: straight to the sheet.
  globalThis.__scoutGrabFrom = () => {
    const el = globalThis.__scoutContextTarget;
    if (!el?.isConnected || sheet) return;
    lastEl = null;
    consider(el);
    if (options.length) take();
  };
}

if (!globalThis.__scoutGrabListening) {
  globalThis.__scoutGrabListening = true;
  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === 'grabStart' && message.fromMenu) globalThis.__scoutGrabFrom?.();
  });
}
