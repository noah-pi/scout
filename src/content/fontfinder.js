// Font finder, injected on demand (dist/fontfinder.js): the work of WhatFont.
// Point at any text and its face, size and weight follow the pointer; click
// to keep a card with the whole setting, ready to copy. Esc quits.
import { fromCss } from '../shared/color.js';
import { drawnFace, parseStack, sourceName, weightName } from '../shared/fonts.js';
import { TOOL_CSS, elementAt, h } from './dom.js';

if (!globalThis.__scoutFont) {
  globalThis.__scoutFont = true;
  const host = document.createElement('scout-font');
  host.style.cssText = 'all: initial; position: fixed; inset: 0; z-index: 2147483647; pointer-events: none;';
  const root = host.attachShadow({ mode: 'open' });
  const tip = h('div', { className: 'tip', hidden: true });
  const cards = h('div');
  const bar = h('div', { className: 'bar', role: 'toolbar', 'aria-label': 'Scout font finder' }, h('b', {}, 'Fonts'), h('span', { className: 'quiet' }, 'Point at text. Click to keep the details.'), h('button', { type: 'button', onclick: () => done() }, 'Done'));
  root.append(
    h('style', {}, `${TOOL_CSS}
    .tip { position: fixed; padding: 6px 10px; border-radius: 8px; background: #1f1f1f; color: #fff; font-size: 12.5px; line-height: 1.35; white-space: nowrap; box-shadow: 0 6px 18px -6px rgba(0,0,0,.5); max-width: 70vw; overflow: hidden; text-overflow: ellipsis; }
    .tip small { display: block; color: #c4c7c5; font-size: 11.5px; }
    .bar { position: fixed; left: 50%; bottom: 18px; transform: translateX(-50%); display: flex; align-items: center; gap: 10px; padding: 8px 10px 8px 14px; border-radius: 999px; background: var(--paper); color: var(--ink); border: 1px solid var(--line); box-shadow: 0 12px 34px -12px rgba(0,0,0,.4); font-size: 12.5px; pointer-events: auto; }
    .quiet { color: var(--quiet); }
    .card { position: fixed; width: 290px; padding: 12px 14px; border-radius: 14px; background: var(--paper); color: var(--ink); border: 1px solid var(--line); box-shadow: 0 14px 40px -14px rgba(0,0,0,.45); pointer-events: auto; font-size: 12.5px; line-height: 1.4; }
    .top { display: flex; gap: 8px; align-items: baseline; } .top strong { flex: 1; font-size: 16px; overflow-wrap: anywhere; }
    .sample { margin: 8px 0; font-size: 22px; line-height: 1.25; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
    dl { display: grid; grid-template-columns: auto 1fr; gap: 3px 12px; margin: 8px 0 10px; } dt { color: var(--quiet); } dd { margin: 0; overflow-wrap: anywhere; }
    .sw { display: inline-block; width: 11px; height: 11px; border-radius: 3px; border: 1px solid var(--line); vertical-align: -1px; margin-right: 5px; }
    .x { padding: 0 7px; border: 0; color: var(--quiet); }`),
    cards,
    tip,
    bar,
  );

  // ---- Reading a font ---------------------------------------------------------
  const canvas = document.createElement('canvas').getContext('2d');
  const faces = new Map(); // "stack|weight|style|text" -> face
  function face(el, cs) {
    const text = ((el.textContent || el.value || el.placeholder || '').replace(/\s+/g, ' ').trim() || 'Hamburgefonstiv 0123').slice(0, 60);
    const key = `${cs.fontFamily}|${cs.fontWeight}|${cs.fontStyle}|${text}`;
    if (!faces.has(key)) {
      const measure = (family) => {
        canvas.font = `${cs.fontStyle} ${cs.fontWeight} 72px ${family}`;
        return canvas.measureText(text).width;
      };
      faces.set(key, drawnFace(parseStack(cs.fontFamily), measure));
    }
    return faces.get(key);
  }

  // Where a web font came from: its @font-face rule when the stylesheet can be
  // read, or the service whose stylesheet names it. Style sheets from other
  // servers can't be read from a page.
  function origin(name) {
    const web = [...document.fonts].some((f) => f.family.replace(/^["']|["']$/g, '') === name);
    if (!web) return 'Installed on this computer';
    for (const sheet of document.styleSheets) {
      let rules = null;
      try {
        rules = sheet.cssRules;
      } catch {
        const service = sourceName(sheet.href ?? '', location.hostname);
        if (/Google|Bunny/.test(service) && new RegExp(`family=[^&]*${name.replace(/[^\w]+/g, '.{1,3}')}`, 'i').test(decodeURIComponent(sheet.href))) return `Web font from ${service}`;
        continue;
      }
      for (const rule of rules ?? []) {
        if (!(rule instanceof CSSFontFaceRule) || rule.style.getPropertyValue('font-family').replace(/^["']|["']$/g, '') !== name) continue;
        const url = rule.style.getPropertyValue('src').match(/url\(["']?([^"')]+)/)?.[1];
        if (url?.startsWith('data:')) return 'Web font, built into the page';
        if (url) return `Web font from ${sourceName(new URL(url, sheet.href ?? document.baseURI).href, location.hostname)}`;
      }
    }
    const services = new Set(performance.getEntriesByType('resource').map((e) => sourceName(e.name, location.hostname)).filter((s) => /Google Fonts|Adobe|Monotype|Hoefler|Bunny/.test(s)));
    return services.size === 1 ? `Web font, probably from ${[...services][0]}` : 'Web font';
  }

  const px = (v) => (/px$/.test(v) ? `${Number(parseFloat(v).toFixed(2))}px` : v);
  function describe(el) {
    const cs = getComputedStyle(el);
    const f = face(el, cs);
    const size = parseFloat(cs.fontSize);
    const lh = parseFloat(cs.lineHeight);
    return {
      name: f.generic ? `${f.name} (this computer’s default)` : f.name,
      f, cs,
      weight: `${cs.fontWeight}${weightName(cs.fontWeight) ? ` ${weightName(cs.fontWeight)}` : ''}${cs.fontStyle !== 'normal' ? ' italic' : ''}`,
      size: px(cs.fontSize),
      line: Number.isFinite(lh) ? `${px(cs.lineHeight)} (${(lh / size).toFixed(2)})` : 'normal',
      color: fromCss(cs.color),
    };
  }

  // The nearest element with words of its own.
  function speaker(el) {
    for (let n = el, depth = 0; n && n !== document.documentElement && depth < 4; n = n.parentElement, depth++) {
      if ([...n.childNodes].some((c) => c.nodeType === 3 && c.nodeValue.trim()) || /^(INPUT|TEXTAREA|SELECT)$/.test(n.tagName)) return n;
    }
    return null;
  }

  // ---- Pointing -------------------------------------------------------------------
  let current = null;
  const ours = (e) => e.composedPath().includes(host);
  function onMove(e) {
    if (ours(e)) return void (tip.hidden = true);
    const el = speaker(elementAt(e.clientX, e.clientY, host));
    if (el !== current) {
      current = el;
      if (el) {
        const d = describe(el);
        tip.replaceChildren(d.name, h('small', {}, `${d.size} · ${d.weight}`));
      }
    }
    tip.hidden = !el;
    if (!el) return;
    const r = tip.getBoundingClientRect();
    Object.assign(tip.style, { left: `${Math.min(e.clientX + 14, innerWidth - r.width - 8)}px`, top: `${e.clientY + 22 + r.height > innerHeight ? e.clientY - r.height - 12 : e.clientY + 20}px` });
  }
  const swallow = (e) => {
    if (ours(e)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  function onClick(e) {
    if (ours(e)) return;
    swallow(e);
    const el = speaker(elementAt(e.clientX, e.clientY, host));
    if (el) pin(el, e.clientX, e.clientY);
  }

  function pin(el, x, y) {
    const d = describe(el);
    const css = [`font-family: ${d.cs.fontFamily};`, `font-size: ${d.cs.fontSize};`, `font-weight: ${d.cs.fontWeight};`, d.cs.fontStyle !== 'normal' && `font-style: ${d.cs.fontStyle};`, `line-height: ${d.cs.lineHeight};`, d.cs.letterSpacing !== 'normal' && `letter-spacing: ${d.cs.letterSpacing};`, `color: ${d.color};`].filter(Boolean).join('\n');
    const sample = h('div', { className: 'sample' }, ((el.textContent || '').replace(/\s+/g, ' ').trim() || 'Hamburgefonstiv').slice(0, 40));
    Object.assign(sample.style, { fontFamily: d.cs.fontFamily, fontWeight: d.cs.fontWeight, fontStyle: d.cs.fontStyle });
    const copy = h('button', { type: 'button', onclick: () => copyText(css, copy) }, 'Copy CSS');
    const row = (k, ...v) => [h('dt', {}, k), h('dd', {}, ...v)];
    const card = h('div', { className: 'card', role: 'dialog', 'aria-label': `Font: ${d.name}` },
      h('div', { className: 'top' }, h('strong', {}, d.name), h('button', { type: 'button', className: 'x', 'aria-label': 'Close', onclick: () => card.remove() }, '×')),
      sample,
      h('dl', {},
        ...row('Size', d.size), ...row('Weight', d.weight), ...row('Line height', d.line),
        ...(d.cs.letterSpacing !== 'normal' ? row('Spacing', px(d.cs.letterSpacing)) : []),
        ...row('Color', h('span', { className: 'sw', style: `background:${d.color}` }), d.color),
        ...row('From', d.f.generic ? 'This computer’s own fonts' : origin(d.f.name)),
        ...row('Asked for', parseStack(d.cs.fontFamily).join(', '))),
      copy);
    cards.append(card);
    while (cards.childElementCount > 4) cards.firstElementChild.remove();
    const r = card.getBoundingClientRect();
    Object.assign(card.style, { left: `${Math.max(8, Math.min(x + 12, innerWidth - r.width - 8))}px`, top: `${Math.max(8, Math.min(y + 12, innerHeight - r.height - 8))}px` });
    tip.hidden = true;
  }

  function copyText(text, button) {
    const area = h('textarea', { value: text, style: 'position:fixed;top:-1000px;opacity:0' });
    root.append(area);
    area.select();
    button.textContent = document.execCommand('copy') ? 'Copied' : 'Couldn’t copy';
    area.remove();
    setTimeout(() => (button.textContent = 'Copy CSS'), 1500);
  }

  const SWALLOWED = ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'auxclick', 'contextmenu'];
  const onKey = (e) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopImmediatePropagation();
    done();
  };
  function done() {
    removeEventListener('mousemove', onMove, true);
    removeEventListener('click', onClick, true);
    removeEventListener('keydown', onKey, true);
    for (const t of SWALLOWED) removeEventListener(t, swallow, true);
    host.remove();
    globalThis.__scoutFont = false;
  }
  addEventListener('mousemove', onMove, true);
  addEventListener('click', onClick, true);
  addEventListener('keydown', onKey, true);
  for (const t of SWALLOWED) addEventListener(t, swallow, true);
  document.documentElement.append(host);
}
