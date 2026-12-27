// The panel's research tools: the citation card and the list, archive
// history, the transcript and zapper buttons, Copy clean link, and their
// settings in Shields. panel.js calls installResearchPanel() once with its
// helpers, then render() on every refresh.
import { STYLES, format, formatList, normalizeDate, parseNames, toCsl } from '../shared/cite.js';
import { cardHead } from './layout.js';
import { summarize } from '../shared/wayback.js';

export function installResearchPanel({ ask, $, el, li, linkButton, busy, activeTabId, card, saveEveryday }) {
  const status = (text) => ($('research-tool-status').textContent = text);
  let item = null; // the citation being edited
  let style = 'chicago-note';
  let lastTabUrl = null;

  for (const id of ['cite-style', 'cites-style', 'ev-citeStyle']) {
    $(id).replaceChildren(...Object.entries(STYLES).map(([value, name]) => Object.assign(el('option', '', name), { value })));
  }

  // Rich text and plain text together, so a paste into a document keeps the
  // italics and a paste into a plain field doesn't carry markup.
  async function copy({ text, html }) {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([text], { type: 'text/plain' }), 'text/html': new Blob([html ?? text], { type: 'text/html' }) })]);
    } catch {
      await navigator.clipboard.writeText(text);
    }
  }

  // ---- Citation card -----------------------------------------------------
  function preview() {
    if (!item) return;
    const out = format(item, style);
    const box = $('cite-preview');
    box.innerHTML = /bibtex|ris/.test(style) ? '' : out.html;
    if (/bibtex|ris/.test(style)) box.replaceChildren(el('pre', '', out.text));
    box.dataset.style = style;
    return out;
  }
  function fill() {
    $('cite-authors').value = item.authors.map((a) => a.literal ?? [a.given, a.family].filter(Boolean).join(' ')).join('; ');
    $('cite-title').value = item.title;
    $('cite-container').value = item.container;
    $('cite-issued').value = item.issued;
    $('cite-type').value = item.type;
    $('cite-style').value = style;
    $('cite-source').textContent = item.fromDoi ? 'From the DOI’s record' : item.authors.length ? '' : 'No byline found';
    $('cite-card').hidden = false;
    preview();
  }
  const edit = () => {
    if (!item) return;
    item.authors = $('cite-authors').value.split(/\s*;\s*/).flatMap((n) => parseNames(n, item.container));
    item.title = $('cite-title').value.trim();
    item.container = $('cite-container').value.trim();
    item.issued = normalizeDate($('cite-issued').value) || '';
    item.type = $('cite-type').value;
    preview();
  };
  for (const id of ['cite-authors', 'cite-title', 'cite-container', 'cite-issued', 'cite-type']) $(id).oninput = edit;
  $('cite-style').onchange = (e) => {
    style = e.target.value;
    preview();
  };

  async function openCite(button, { archive }) {
    await busy(button, async () => {
      const tabId = await activeTabId();
      style = (await ask({ type: 'panelState', tabId })).shields.everyday.citeStyle ?? style;
      if (archive) {
        status('Reading the page and asking the Internet Archive for a fresh copy. This can take half a minute.');
        const r = await ask({ type: 'cite', tabId });
        item = r.item;
        fill();
        await copy(preview());
        status(`Copied${r.archived ? ', with the archived copy' : ''}.${r.watching ? ' Scout is watching it for edits.' : ''}`);
      } else {
        status('');
        item = await ask({ type: 'citeItem', tabId });
        fill();
      }
    }, 'research-tool-status');
  }
  // The Tools row's one-click "Cite + archive" keeps its one click: cite,
  // archive, copy, watch. "Cite…" opens the card without archiving.
  $('cite').onclick = (e) => openCite(e.currentTarget, { archive: true });
  $('cite-open').onclick = (e) => openCite(e.currentTarget, { archive: false });
  $('cite-copy').onclick = async () => {
    const out = preview();
    if (out) await copy(out);
    status('Citation copied.');
  };
  $('cite-archive').onclick = (e) =>
    busy(e.currentTarget, async () => {
      if (!item) return;
      status('Asking the Internet Archive for a fresh copy…');
      const r = await ask({ type: 'archiveUrl', url: item.url });
      if (r.archived) item.archived = r.archived;
      preview();
      status(r.archived ? (r.fresh ? 'Archived just now; the link is in the citation.' : 'The archive didn’t take a fresh copy; its newest is linked.') : 'The Internet Archive didn’t answer.');
    }, 'research-tool-status');
  $('cite-add').onclick = async () => {
    if (!item) return;
    await ask({ type: 'citeAdd', item });
    status('Added to your citation list, under Tools → Keep.');
    renderCitations();
  };

  // ---- Citation list (Tools, under Keep) -------------------------------------------
  let list = [];
  async function renderCitations() {
    list = await ask({ type: 'citeList' });
    const s = $('cites-style').value || 'chicago-bib';
    $('cites-list').replaceChildren(
      ...(list.length
        ? list.map((c) => {
            const row = li('row cite-row');
            const text = el('span', 'grow');
            text.innerHTML = format(c, s === 'bibtex' || s === 'ris' ? 'chicago-bib' : s).html;
            row.append(text, linkButton('Remove', async () => ask({ type: 'citeRemove', url: c.url }).then(renderCitations), 'danger'));
            return row;
          })
        : []),
    );
    // An empty list says nothing; it appears with the first citation.
    $('citations-section').hidden = !list.length;
    $('cites-tools').hidden = !list.length;
  }
  $('cites-style').value = 'chicago-bib';
  $('cites-style').onchange = renderCitations;
  $('cites-copy').onclick = async () => {
    await copy(formatList(list, $('cites-style').value));
    $('cites-copy').textContent = 'Copied';
    setTimeout(() => ($('cites-copy').textContent = 'Copy all'), 1500);
  };
  const download = (name, type, text) => {
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([text], { type })), download: name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  $('cites-bib').onclick = () => download('scout-citations.bib', 'application/x-bibtex', formatList(list, 'bibtex').text);
  $('cites-ris').onclick = () => download('scout-citations.ris', 'application/x-research-info-systems', formatList(list, 'ris').text);
  $('cites-csl').onclick = () => download('scout-citations.json', 'application/json', JSON.stringify(list.map(toCsl), null, 2));
  $('cites-clear').onclick = () => ask({ type: 'citeRemove' }).then(renderCitations);

  // ---- Archive history ------------------------------------------------------
  function renderArchive(info) {
    const box = $('archive-card');
    card(box, { lead: summarize(info), tone: info.found ? '' : 'mixed', body: [info.found ? '' : 'Save it now to make the first copy.'] });
    box.firstChild.replaceWith(cardHead(summarize(info)));
    const links = el('p', 'links');
    const a = (text, href) => Object.assign(el('a', '', text), { href, target: '_blank', rel: 'noopener' });
    const l = info.links;
    if (info.found) links.append(a('Oldest', l.oldest), ' · ', a('Newest', l.newest), ' · ', a('Every copy', l.calendar), ' · ');
    links.append(a('archive.today', l.archiveToday));
    const row = el('div', 'tools');
    const save = Object.assign(el('button', 'btn secondary small', 'Save a copy now'), { type: 'button' });
    save.onclick = () =>
      busy(save, async () => {
        status('Asking the Internet Archive for a fresh copy…');
        const r = await ask({ type: 'archiveUrl', url: info.url });
        status(r.fresh ? `Saved: ${r.archived}` : r.archived ? `The archive didn’t take a fresh copy; its newest is ${r.archived}` : 'The Internet Archive didn’t answer.');
        renderArchive(await ask({ type: 'waybackInfo', url: info.url }));
      }, 'research-tool-status');
    const compare = Object.assign(el('button', 'btn secondary small', 'Changes since first copy'), { type: 'button', hidden: !info.found });
    compare.onclick = () => $('earliest-check').click();
    const today = Object.assign(el('button', 'btn link', 'Save on archive.today'), { type: 'button' });
    today.onclick = () => chrome.tabs.create({ url: l.archiveTodaySave });
    row.append(save, compare, today);
    box.append(links, row);
  }
  $('archive-open').onclick = (e) =>
    busy(e.currentTarget, async () => {
      status('');
      renderArchive(await ask({ type: 'waybackInfo', tabId: await activeTabId() }));
    }, 'research-tool-status');

  // ---- Transcript, zapper, clean link -----------------------------------------
  $('transcript-open').onclick = async () => {
    const tabId = await activeTabId();
    // The side panel switches to the transcript for this tab; Back to Scout
    // switches it back.
    await chrome.sidePanel.setOptions({ tabId, path: `src/transcript/transcript.html?tab=${tabId}`, enabled: true });
    location.href = `../transcript/transcript.html?tab=${tabId}`;
  };
  $('video-save').onclick = (e) =>
    busy(e.currentTarget, async () => {
      status('Finding the video…');
      const r = await ask({ type: 'videoSave', tabId: await activeTabId() });
      status(r.setup ? 'This site needs the video helper. Its setup page is open.' : 'Saving. The page shows how far along it is.');
    }, 'research-tool-status');
  $('zap-open').onclick = (e) =>
    busy(e.currentTarget, async () => {
      if (await globalThis.scoutPageTool('zap')) status('Click what you want gone from the page.');
    }, 'research-tool-status');
  $('clean-copy').onclick = (e) =>
    busy(e.currentTarget, async () => {
      const r = await ask({ type: 'cleanTabUrl', tabId: await activeTabId() });
      await navigator.clipboard.writeText(r.url);
      const what = [r.unwrapped && 'unwrapped', r.amp && 'off AMP', r.removed.length && `${r.removed.length} tracking ${r.removed.length === 1 ? 'parameter' : 'parameters'} removed (${r.removed.slice(0, 5).join(', ')}${r.removed.length > 5 ? '…' : ''})`].filter(Boolean);
      status(`Link copied${what.length ? `: ${what.join(', ')}` : ', already clean'}.`);
    }, 'research-tool-status');

  // ---- Settings and zaps (Shields) ---------------------------------------------
  $('ev-citeStyle').onchange = (e) => saveEveryday({ citeStyle: e.target.value });
  $('ev-citeArchive').onchange = (e) => saveEveryday({ citeArchive: e.target.checked });
  $('ev-waybackAuto').onchange = (e) => saveEveryday({ waybackAuto: e.target.checked });

  async function renderZaps() {
    const zaps = await ask({ type: 'getZaps' });
    const rows = [];
    const month = 30 * 86_400_000;
    for (const [site, rules] of Object.entries(zaps).sort()) {
      for (const z of rules) {
        const stale = Date.now() - (z.seen ?? z.added) > month;
        const text = el('span', 'grow', `${site}: ${z.label || z.selector}`);
        text.append(el('small', stale ? 'warn' : '', stale ? `Hasn’t matched since ${new Date(z.seen ?? z.added).toLocaleDateString()}` : z.selector));
        rows.push(li('row', text, linkButton('Remove', () => ask({ type: 'zapRemove', host: site, selector: z.selector }).then(renderZaps), 'danger')));
      }
    }
    $('zap-list').hidden = !rows.length;
    $('zap-head').hidden = $('zap-note').hidden = !rows.length;
    $('zap-list').replaceChildren(...rows);
  }

  return {
    async render(state, tab) {
      const e = state.shields.everyday;
      $('ev-citeStyle').value = e.citeStyle;
      $('ev-citeArchive').checked = e.citeArchive;
      $('ev-waybackAuto').checked = e.waybackAuto;
      const web = /^https?:/.test(tab.url ?? '');
      $('research-section').hidden = !web;
      $('zapped-row').hidden = !tab.zapped;
      $('zapped-row').querySelector('.v').textContent = tab.zapped ? `${tab.zapped} ${tab.zapped === 1 ? 'element' : 'elements'} you hid` : '';
      $('rescue-row').hidden = !tab.rescue;
      if (tab.rescue) {
        const v = $('rescue-row').querySelector('.v');
        v.replaceChildren(Object.assign(el('a', '', `From ${new Date(tab.rescue.copy.at).toLocaleDateString()}`), { href: tab.rescue.copy.url, target: '_blank', rel: 'noopener' }));
      }
      // A different page: the citation and archive cards were for the last one.
      if (tab.url !== lastTabUrl) {
        lastTabUrl = tab.url;
        item = null;
        $('cite-card').hidden = true;
        $('archive-card').hidden = true;
        if (web && e.waybackAuto) ask({ type: 'waybackInfo', url: tab.url.split('#')[0] }).then(renderArchive).catch(() => {});
      }
      renderCitations();
      renderZaps();
    },
  };
}
