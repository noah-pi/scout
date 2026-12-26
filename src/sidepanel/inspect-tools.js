// The panel's inspecting tools: what a site is built with, the table grabber
// and font finder buttons, and the color picker. panel.js calls
// installInspectPanel() once with its helpers, then render() on every refresh.
import { contrast, formats, grade, parseHex } from '../shared/color.js';

const KEEP_COLORS = 12;
const SWITCHES = ['bylines', 'nytHideTimes', 'skipSponsors', 'viewImage', 'paperAuto'];

export function installInspectPanel({ ask, $, el, busy, activeTabId, saveEveryday }) {
  const status = (text) => ($('tool-status').textContent = text);
  const showPage = () => document.querySelector('[data-tab="page"]').click();
  let lastUrl = null;
  let lastHost = '';

  // ---- What it's built with --------------------------------------------------
  function renderTech(r) {
    const box = $('tech-card');
    const parts = [el('p', 'lead', r.total ? `${r.host} is built with ${r.total} ${r.total === 1 ? 'thing' : 'things'} Scout knows` : `Nothing Scout recognizes on ${r.host}`)];
    for (const s of r.siblings) {
      const line = el('p', s.flagged ? 'tech-kin bad' : 'tech-kin', `Shares its ${s.shares[0]} with ${s.domain}, a shop you’ve visited${s.sameParts ? `, and is built from the same ${s.sameParts} parts` : ''}.${s.flagged ? ` Scout flagged that one: ${s.flagged}` : ''}`);
      parts.push(line);
    }
    for (const g of r.groups) {
      const dl = el('div', 'tech-group');
      dl.append(el('h4', '', g.label));
      const list = el('p', 'tech-items');
      for (const i of g.items) {
        const chip = el('span', 'tech-item', i.name);
        if (i.version) chip.append(el('small', '', i.version));
        chip.title = [i.what, i.impliedBy ? `Comes with ${i.impliedBy}` : i.via.length && `Seen in ${i.via.join(', ')}`].filter(Boolean).join('. ');
        list.append(chip);
      }
      dl.append(list);
      parts.push(dl);
    }
    parts.push(el('p', 'meta', `Read on this device. Trackers Scout blocked still show, since the page asked for them.${r.headers ? '' : ' Reload the page to include its server.'}`));
    box.replaceChildren(...parts);
    box.hidden = false;
  }
  $('tech-scan').onclick = (e) =>
    busy(e.currentTarget, async () => {
      status('');
      const r = await ask({ type: 'techScan', tabId: await activeTabId() });
      renderTech(r);
      showPage();
      $('tech-card').scrollIntoView({ block: 'nearest' });
    }, 'tool-status');

  // ---- A free copy of this paper ---------------------------------------------
  const link = (text, href, cls = '') => Object.assign(el('a', cls, text), { href, target: '_blank', rel: 'noopener noreferrer' });
  function renderPaper({ doi, known, copy }) {
    const box = $('paper-card');
    if (copy) {
      const actions = el('div', 'actions');
      actions.append(link(copy.pdf ? 'Open PDF' : 'Open', copy.url, 'btn tonal small'));
      box.replaceChildren(el('p', 'lead', `Free at ${copy.where}`), el('p', 'meta', [copy.version, copy.license].filter(Boolean).join(' · ') || 'OpenAlex doesn’t say which version this is.'), actions);
      if (copy.others.length) {
        const also = el('p', 'meta', 'Also free at ');
        copy.others.forEach((c, i) => also.append(i ? ', ' : '', link(c.where, c.url)));
        box.append(also);
      }
    } else {
      const next = el('p', 'meta', 'Authors often share a copy if you ask. ');
      next.append(link('Look on Google Scholar', `https://scholar.google.com/scholar?q=${encodeURIComponent(doi)}`));
      box.replaceChildren(el('p', 'lead', known ? 'No free copy that OpenAlex knows of' : 'OpenAlex doesn’t list this paper'), next);
    }
    box.hidden = false;
  }
  $('free-copy').onclick = (e) =>
    busy(e.currentTarget, async () => {
      status('');
      const facts = await chrome.tabs.sendMessage(await activeTabId(), { type: 'scoutPageFacts' }, { frameId: 0 }).catch(() => null);
      renderPaper(await ask({ type: 'freeCopy', doi: facts?.doi, page: lastHost }));
      showPage();
      $('paper-card').scrollIntoView({ block: 'nearest' });
    }, 'tool-status');

  // ---- Grabber and font finder: both work on the page, so the panel steps aside.
  const onPage = (tool, text) => (e) =>
    busy(e.currentTarget, async () => {
      if (await globalThis.scoutPageTool(tool)) status(text);
    }, 'tool-status');
  $('grab-open').onclick = onPage('grab', 'Point at a table or list on the page and click.');
  $('font-find').onclick = onPage('font', 'Point at text on the page. Esc when done.');

  // ---- Color ------------------------------------------------------------------------
  const copy = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      status(`Copied ${text}`);
    } catch {
      status('Click a value to copy it.');
    }
  };
  const swatch = (hex, onclick) => {
    const b = Object.assign(el('button', 'swatch'), { type: 'button', title: hex, onclick });
    b.style.background = hex;
    b.setAttribute('aria-label', hex);
    return b;
  };
  async function renderColor(hex) {
    const { colors = [] } = await chrome.storage.local.get('colors');
    const f = formats(hex);
    const rgb = parseHex(hex);
    const box = $('color-card');
    const head = el('div', 'color-head');
    const big = el('span', 'swatch big');
    big.style.background = f.HEX;
    const values = el('div', 'color-values');
    for (const [name, value] of Object.entries(f)) {
      const row = Object.assign(el('button', 'color-value'), { type: 'button', title: 'Copy', onclick: () => copy(value) });
      row.append(el('span', 'k', name), el('code', '', value));
      values.append(row);
    }
    head.append(big, values);
    const [white, black] = [contrast(rgb, [255, 255, 255]), contrast(rgb, [0, 0, 0])];
    const lines = [`On white ${white.toFixed(1)}:1, ${grade(white)}. On black ${black.toFixed(1)}:1, ${grade(black)}.`];
    const before = colors.find((c) => c !== f.HEX);
    if (before) {
      const r = contrast(rgb, parseHex(before));
      lines.push(`Against ${before}, picked before it: ${r.toFixed(1)}:1, ${grade(r)}.`);
    }
    const past = el('div', 'swatches');
    past.append(...colors.map((c) => swatch(c, () => (renderColor(c), copy(c)))));
    const again = Object.assign(el('button', 'btn tonal small', 'Pick another'), { type: 'button', onclick: () => $('color-pick').click() });
    const actions = el('div', 'actions');
    actions.append(again);
    box.replaceChildren(head, el('p', 'meta', lines.join(' ')), past, actions);
    box.hidden = false;
  }
  $('color-pick').onclick = async () => {
    // Chrome's own eyedropper; it needs the click it was asked with, so
    // nothing may come before it.
    let hex;
    try {
      hex = (await new EyeDropper().open()).sRGBHex;
    } catch (error) {
      if (error.name !== 'AbortError') status(`Chrome couldn’t open its color picker (${error.message}).`);
      return;
    }
    hex = formats(hex)?.HEX ?? hex;
    const { colors = [] } = await chrome.storage.local.get('colors');
    await chrome.storage.local.set({ colors: [hex, ...colors.filter((c) => c !== hex)].slice(0, KEEP_COLORS) });
    await renderColor(hex);
    showPage();
    $('color-card').scrollIntoView({ block: 'nearest' });
    copy(hex);
  };

  // ---- Settings ------------------------------------------------------------------------
  for (const key of SWITCHES) $(`ev-${key}`).onchange = (e) => saveEveryday({ [key]: e.target.checked });

  return {
    render(state, tab) {
      for (const key of SWITCHES) $(`ev-${key}`).checked = state.shields.everyday[key];
      $('bylines-row').hidden = !tab.bylines;
      $('bylines-row').querySelector('.v').textContent = tab.bylines ? String(tab.bylines) : '';
      if (tab.url !== lastUrl) {
        lastUrl = tab.url;
        lastHost = tab.host ?? '';
        $('tech-card').hidden = true;
        $('paper-card').hidden = true;
      }
    },
  };
}
