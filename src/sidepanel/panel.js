import { MODELS, modelName } from '../shared/assessment.js';
import { MODES, effectiveGuards } from '../shared/modes.js';
import { TOOLS, icon } from '../shared/tools.js';
import { claimLine, postKey, postOfUrl } from '../shared/platformlabels.js';
import { deskFor, numbersFor, todayFor, weekFor } from '../shared/desk.js';
import { impostorRuns, swapLine } from '../shared/impostor.js';
import { canCapture, clock } from '../shared/area.js';
import { currentView, matchProxies, placeTools, setLabel, showAnswer, showView } from './layout.js';
import { installResearchPanel } from './research-tools.js';
import { installInspectPanel } from './inspect-tools.js';
import { installSilent } from './silent.js';
import { closeOnIcon } from '../shared/close-on-icon.js';

closeOnIcon();

let researchPanel = null; // set at the end, once the helpers below exist
let inspectPanel = null;
let silentPanel = null;

const $ = (id) => document.getElementById(id);
const dollars = (usd) => (usd > 0 && usd < 0.0001 ? '<$0.0001' : `$${usd.toFixed(usd < 0.01 ? 4 : 2)}`);
const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
const time = (at) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

const ask = async (message) => {
  const res = await chrome.runtime.sendMessage(message);
  if (!res?.ok) throw new Error(res?.error ?? 'No response');
  return res.value;
};

const activeTabId = async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.id;

function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}
const li = (className, ...children) => {
  const node = el('li', className);
  node.append(...children);
  return node;
};
const linkButton = (text, onclick, extra = '') => Object.assign(el('button', `btn link ${extra}`.trim(), text), { type: 'button', onclick });
const empty = (text) => li('row empty', text);

// Tones from the worker, mapped onto the panel's three colors.
const TONE = { bad: 'bad', tampered: 'bad', mixed: 'mixed', ai: 'mixed', ok: 'good', captured: 'good', credentials: 'good' };

const COORDINATION = { none: 'No sign of coordination', weak: 'Weak signs of coordination', moderate: 'Moderate signs of coordination', strong: 'Strong signs of coordination' };
const COORDINATION_TONE = { none: 'good', weak: '', moderate: 'mixed', strong: 'bad' };
const NANO = {
  available: 'Gemini Nano is ready on this device',
  downloadable: 'Gemini Nano can run on this device',
  downloading: 'Gemini Nano is downloading',
  unavailable: "Gemini Nano isn’t available here",
  unsupported: "This Chrome doesn’t offer Gemini Nano",
};

function card(box, { lead, tone = '', body = [], list = [], meta }) {
  const parts = [el('p', `lead ${tone}`.trim(), lead)];
  for (const line of body.filter(Boolean)) parts.push(el('p', '', line));
  if (list.length) {
    const ul = el('ul');
    ul.append(...list.map((t) => el('li', '', t)));
    parts.push(ul);
  }
  if (meta) parts.push(el('p', 'meta', meta));
  box.replaceChildren(...parts);
  box.hidden = false;
}

const activeTab = async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
const isWeb = (url) => /^https?:/.test(url ?? '');

async function render() {
  const active = await activeTab();
  if (!active) return;
  const tabId = active.id;
  const state = await ask({ type: 'panelState', tabId });
  const { tab, blocked, receipts, chrome: protection, settings, spend, nano, shields, site, trusted, extensions, pageRules } = state;
  const url = active.url || tab.url || '';
  renderUpdate(state);
  renderTools(state, tab, url);
  renderEveryday(state, tab);
  researchPanel?.render(state, tab);
  inspectPanel?.render(state, tab);
  silentPanel?.render(state, url);
  renderGuards(state, tab, site);
  renderModeAndGuards(state.guards, shields, site);
  renderResearch(shields, state.research);
  renderActivity(receipts);
  renderOutlet(tab.outlet);
  renderDesk(state, tab, url, site);
  renderNotary(state.shields.everyday.capture);
  renderLive(state.recording);
  matchProxies();

  const level = !tab.host ? 'idle' : tab.trusted ? 'trusted' : tab.level;
  const warning = level === 'note' || level === 'stop';
  renderChecks(tab, receipts, site, warning);
  renderTrust(tab, warning);

  // Fingerprinting is reported in the label below, with what was read.
  const flags = (tab.trusted ? tab.flags.filter((f) => f.pierceTrust) : tab.flags).filter((f) => f.kind !== 'fingerprinting' && f.severity !== 'info')
    // The swapped letter, pointed out above, already says how it imitates.
    .filter((f) => !(/^lookalike:/.test(f.kind) && f.target && swapLine(tab.host, f.target)));
  $('notes').hidden = !flags.length;
  $('notes').replaceChildren(
    ...flags.map((flag) => {
      const row = li(`reason ${flag.severity}`, el('span', 'dot'), withHosts(flag.text));
      // A stop's reasons have no dismiss: a quiet × beside a phishing warning
      // is the wrong thing to make easy.
      if (flag.severity === 'soft' && level !== 'stop') {
        const x = Object.assign(el('button', 'icon-btn dismiss'), { type: 'button', title: 'Not useful. Three presses, on any site, and Scout stops raising this kind of note.', onclick: () => ask({ type: 'dismiss', tabId, kind: flag.kind }).then(render) });
        x.setAttribute('aria-label', 'Not useful');
        x.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/></svg>';
        row.append(x);
      }
      return row;
    }),
  );

  renderBlocked(tab, blocked);
  renderFinePrint(tab.finePrint, settings);
  renderCensus(tab.census);
  renderOrigin(tab);
  renderImages(tab.images ?? []);
  renderAsked(tab.asked ?? []);
  renderSpoilers(tab.spoilersHidden ?? 0);
  renderShields(tab, site, shields, trusted, extensions);
  renderCalm(tab, shields, pageRules);
  renderRot(state.rot ?? []);
  // Handled here appears only when Scout handled something.
  const handled = $('handled-head').nextElementSibling;
  $('handled-head').parentElement.hidden = ![...handled.children].some((r) => !r.hidden);

  $('chrome').textContent =
    protection.safeBrowsing === false
      ? 'Safe Browsing is off, so Chrome isn’t checking pages against its list of known scams'
      : protection.safeBrowsing
        ? 'Safe Browsing is on'
        : 'Chrome isn’t saying whether Safe Browsing is on';

  $('spend').textContent = settings.cloud
    ? `${dollars(spend.usd)} today · ${spend.calls} of ${settings.dailyCap} page checks · ${plural(spend.spoilerCalls ?? 0, 'spoiler check')}`
    : settings.hasKey
      ? `${dollars(spend.usd)} today`
      : 'Nothing yet. Asking Claude needs a key.';
  $('nano').textContent = NANO[nano] ?? `Gemini Nano: ${nano}`;
  $('nano-download').hidden = nano !== 'downloadable';
  fillSettings(settings);

  const sent = receipts.filter((r) => !r.dryRun);
  const group = (...rows) => {
    const ul = el('ul', 'group');
    ul.append(...rows);
    return ul;
  };
  $('receipts').replaceChildren(...(sent.length ? byDay(sent).flatMap(([day, rows]) => [el('p', 'act-day', day), group(...rows.map(receiptRow))]) : [group(empty('No outside site yet.'))]));
  renderSummaries(state);
  renderSaved();
}

// ---- The main screen -----------------------------------------------------------
let lastDesk = ''; // the page the sentence last spoke about
let answered = 0; // when the newest right-click answer came in
// Set only on a change, so a screen reader hears it once.
const set = (id, text) => $(id).textContent !== text && ($(id).textContent = text);
const ICON_OF = { trackers: 'shield', ads: 'close', cookies: 'check', sent: 'up' };
function renderDesk(state, tab, url, site) {
  const { shields, peek, blocked, receipts } = state;
  // A new page: what the last one's tools said is no longer about this one.
  if (url !== lastDesk) {
    if (lastDesk) {
      clearStatus();
      if (currentView() === 'page') showView('home');
    }
    lastDesk = url;
  }
  const recipes = shields.everyday.recipes && !shields.everyday.recipeOff.some((h) => tab.host === h || tab.host?.endsWith(`.${h}`));
  const peeking = Boolean(peek && peek.domain === site);
  const desk = deskFor({ tab, url, blocked, facts: facts?.url === url ? facts : null, paused: Boolean(site && shields.paused.includes(site)), peeking, recipes });
  const warning = Boolean(desk.tone);
  document.body.dataset.tone = desk.tone;
  set('verdict', desk.head);
  $('verdict').classList.toggle('long', desk.head.length > 31);
  set('report-title', desk.head);
  set('report-says', desk.body);
  const fake = warning && tab.flags.find((f) => /^lookalike:/.test(f.kind) && f.severity === 'hard' && f.target);
  $('address').hidden = !fake;
  if (fake) $('address').replaceChildren(...impostorRuns(tab.host, fake.target).map((r) => (r.off ? el('mark', '', r.text) : r.text)));
  const lede = warning ? (fake && swapLine(tab.host, fake.target)) || desk.body : '';
  set('lede', lede);
  $('lede').hidden = !lede;
  set('host', isWeb(url) ? tab.host || new URL(url).hostname : /^file:/.test(url) ? 'A file on this computer' : 'One of Chrome’s own pages');
  for (const id of ['numbers', 'captures', 'check', 'foot']) $(id).hidden = warning;
  for (const id of ['leave', 'mini']) $(id).hidden = !warning;
  $('say').disabled = $('numbers').disabled = !tab.host;
  const n = numbersFor({ tab, blocked, sent: pageReceipts(tab, receipts, site).length });
  const numbers = Object.entries(n).map(([key, [value, what]]) => {
    const b = el('b');
    b.innerHTML = icon(ICON_OF[key], 16);
    b.append(tab.host ? value : '–');
    const box = el('span', key);
    box.append(b, el('small', '', what));
    return box;
  });
  $('numbers').replaceChildren(...numbers);
  set('without-says', peeking ? 'Put Scout back' : 'Reload without Scout');
  // Asked with a right-click on the page: the answer is why the panel opened.
  const newest = Math.max(0, ...[...(tab.asked ?? []), ...(tab.images ?? [])].map((a) => a.at ?? 0));
  if (newest > answered && Date.now() - newest < 20_000) showAnswer('');
  answered = Math.max(answered, newest);
}

// ---- Notarize time --------------------------------------------------------------
const SEALS = [['seal-pdf', 'notarizePdf', 'page', 'pdf-says', 'The whole page'], ['seal-rec', 'notarizeRecording', 'video', 'rec-says', 'Draw a box']];
function renderNotary(capture) {
  for (const [id, key, what, says, plain] of SEALS) {
    const on = capture[key];
    $(id).setAttribute('aria-pressed', String(on));
    $(`${id}-tip`).replaceChildren(el('b', '', `Notarize time: ${on ? 'on' : 'off'}`), `DigiCert signs the date and time, so you can prove when you saved this ${what}. It gets a fingerprint of the file, never the file.`);
    set(says, `${plain}${on ? ', notarized' : key === 'notarizeRecording' ? ', with sound' : ''}`);
  }
}
for (const [id, key] of SEALS) $(id).onclick = () => saveEveryday({ capture: { ...lastEveryday.capture, [key]: !lastEveryday.capture[key] } });

// ---- While it records --------------------------------------------------------------
let ticking;
function renderLive(recording) {
  $('live').hidden = !recording;
  if (recording) $('captures').hidden = true;
  clearInterval(ticking);
  if (!recording) return;
  const tick = () => ($('live-time').textContent = clock(recording));
  tick();
  if (!recording.pausedAt) ticking = setInterval(tick, 1000);
  $('live').classList.toggle('paused', Boolean(recording.pausedAt));
  $('live-says').textContent = recording.pausedAt ? 'Paused' : 'Recording';
  $('live-pause').textContent = recording.pausedAt ? 'Resume' : 'Pause';
}
$('live-pause').onclick = () => ask({ type: 'pauseRecording' }).then(render);

function byDay(rows) {
  const days = new Map();
  for (const r of rows) {
    const day = new Date(r.at).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
    if (!days.has(day)) days.set(day, []);
    days.get(day).push(r);
  }
  return [...days];
}

function receiptRow(r) {
  // Why first, in words; then who got it and what they got.
  const claude = r.service.match(/^claude \((.+)\)$/);
  const to = claude ? `Claude ${modelName(claude[1])}` : r.service;
  const nothing = /^(nothing|no data)\b/i.test(r.sent);
  const row = li('row receipt', el('span', 'what', r.reason || to), el('span', 'when', time(r.at)), el('span', 'sent', `${r.reason ? `${to} · ` : ''}${nothing ? 'download only' : r.sent}`));
  if (nothing) row.title = r.sent;
  if (r.usd) row.querySelector('.when').textContent += ` · ${dollars(r.usd)}`;
  return row;
}

// What Scout checked here, and what left the browser because of this page.
// A quiet verdict with its work shown is one you can audit.
function pageReceipts(tab, receipts, site) {
  if (!site || !tab.committedAt) return [];
  return receipts.filter((r) => !r.dryRun && r.at >= tab.committedAt - 1000 && `${r.service} ${r.sent} ${r.page ?? ''}`.includes(site));
}
// On a quiet page, one line says what ran and whether anything left the
// browser. A warning skips it: a list of checks beside a failed one reads
// like a pass.
function renderChecks(tab, receipts, site, warning) {
  const checks = tab.host
    ? [
        'the address',
        Object.values(tab.stakes ?? {}).some(Boolean) && 'what it asks for',
        tab.registeredAt && 'its age',
        tab.checkout && 'the checkout',
        tab.census && 'the accounts in this thread',
      ].filter(Boolean)
    : [];
  const sent = pageReceipts(tab, receipts, site);
  $('checks').hidden = warning || tab.trusted || !checks.length;
  $('checks').textContent = checks.length ? `Checked ${checks.join(', ')}. ${sent.length ? `${plural(sent.length, 'lookup')} listed below.` : 'No outside site was contacted.'}` : '';
  $('left-section').hidden = !sent.length;
  $('page-receipts').replaceChildren(...sent.map(receiptRow));
}

// Trust turns warnings off for a site. On a page that's warning you, it opens a
// screen whose second press names the site.
function renderTrust(tab, warning) {
  const b = $('trust');
  b.hidden = b.disabled = !tab.host;
  b.textContent = tab.trusted ? 'Stop trusting this site' : 'Trust this site';
  b.dataset.warning = warning ? '1' : '';
  $('trust-card').hidden = !warning;
  set('trust-ask', `Scout will stop warning you about ${tab.host ?? 'this site'}.`);
  set('trust-yes', `Trust ${tab.host ?? 'this site'}`);
}

// A Settings row says what's inside, unless something in there wants a look.
function renderSummaries({ guards, extensions, chrome: protection }) {
  const sum = (key, warn) => {
    const node = $(`sum-${key}`);
    node.textContent = warn || node.dataset.about;
    node.classList.toggle('warn', Boolean(warn));
  };
  const off = GUARDS.protective.filter(([k]) => !guards[k]).length;
  sum('protection', off && `${plural(off, 'guard')} off`);
  const broad = extensions.filter((e) => e.broad).length;
  sum('privacy', protection.safeBrowsing === false ? 'Chrome’s Safe Browsing is off' : broad && `${plural(broad, 'other extension')} can read every site`);
}

function renderBlocked(tab, blocked) {
  const byCompany = {};
  for (const t of Object.values(tab.trackers)) byCompany[t.company] = (byCompany[t.company] ?? 0) + t.blocked;
  const companies = Object.entries(byCompany).sort((a, b) => b[1] - a[1]);
  const attributed = companies.reduce((n, [, count]) => n + count, 0);
  const unnamed = Math.max(0, blocked - attributed);
  const rows = [...companies];
  if (unnamed) rows.push(['Before Scout could name them', unnamed]);
  const trackers = attributed + unnamed;

  const value = (row, text, tone = '') => {
    const v = row.querySelector('.v');
    v.textContent = text;
    v.className = `v ${tone}`.trim();
  };
  // "2 · 2 companies" said the count twice; the companies are the news.
  value($('blocked-toggle'), companies.length ? `${trackers} from ${plural(companies.length, 'company', 'companies')}` : String(trackers));
  $('blocked-toggle').closest('li').hidden = !trackers;
  const toggle = $('blocked-toggle');
  toggle.disabled = !rows.length;
  if (!rows.length) {
    toggle.setAttribute('aria-expanded', 'false');
    $('trackers').hidden = true;
  }
  $('trackers').replaceChildren(...rows.map(([name, n]) => li('', el('span', '', name), el('span', 'count', String(n)))));

  $('fingerprinting').hidden = !tab.fingerprinting.length;
  value($('fingerprinting'), `${tab.fingerprinting.join(', ')} · seen`, 'dim');
  $('ads-row').hidden = !tab.ads;
  $('ads').textContent = String(tab.ads ?? 0);
  $('consent').hidden = !tab.consent;
  if (tab.consent)
    value(
      $('consent'),
      `${tab.consent.failed ? 'Couldn’t reject · try Zap' : tab.consent.cosmetic ? 'Hidden' : 'Rejected'} · ${/^HEURISTIC/.test(tab.consent.cmp) ? 'general rule' : tab.consent.cmp}`,
      tab.consent.failed ? 'warn' : '',
    );
  $('slop').hidden = !tab.slopHidden;
  value($('slop'), `${tab.slopHidden ?? 0} folded`);
}

$('blocked-toggle').onclick = () => {
  const toggle = $('blocked-toggle');
  const open = toggle.getAttribute('aria-expanded') !== 'true';
  toggle.setAttribute('aria-expanded', String(open));
  $('trackers').hidden = !open;
};

// A web address in a sentence stays in one piece: the address is what to look at.
function withHosts(text) {
  const span = el('span', 'grow');
  for (const part of text.split(/((?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?)/i)) span.append(/^(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?$/i.test(part) ? el('span', 'at', part) : part);
  return span;
}

function renderFinePrint(fp, settings) {
  $('fine-print').hidden = !settings.hasKey;
  $('fine-key').hidden = $('fine-needs').hidden = settings.hasKey;
  $('fine-sends').hidden = !settings.hasKey;
  const box = $('fine-print-result');
  if (!fp) return (box.hidden = true);
  if (fp.declined) return card(box, { lead: 'Couldn’t read these terms', body: [fp.declined] });
  const list = el('ul', 'fine-list');
  for (const point of fp.points) {
    const text = el('div', 'grow');
    const quote = el('blockquote', point.verified ? '' : 'unverified', `“${point.quote}”`);
    if (!point.verified) quote.title = 'Not found word for word in the text. Treat with caution.';
    text.append(el('p', '', point.text), quote);
    list.append(li(`fine-point ${{ bad: 'bad', good: 'good' }[point.verdict] ?? ''}`, el('span', 'dot'), text));
  }
  card(box, { lead: 'Fine print', body: [fp.summary], meta: `${modelName(fp.model)} · ${fp.sources.map((s) => new URL(s).pathname).join(', ')}` });
  box.lastChild.before(list);
}

function renderCensus(census) {
  $('census').hidden = !census;
  if (!census) return;
  const verdict = { none: 'Nothing unusual across accounts', some: 'Some patterns across accounts', notable: 'Several patterns line up' }[census.level];
  const summary = $('census-summary');
  summary.replaceChildren(el('strong', '', verdict), el('small', 'secondary', `${plural(census.comments, 'comment')} · ${plural(census.authors, 'account')}${census.checked ? ` · ${census.checked} checked` : ''}`));
  $('census-notes').closest('li').hidden = !census.notes.length;
  // Account lookups exist only on Reddit.
  $('census-profiles').hidden = !census.thread?.subreddit;
  $('census-notes').replaceChildren(...census.notes.map((n) => el('li', '', n)));
  const a = census.analysis;
  const box = $('census-analysis');
  if (!a) box.hidden = true;
  else if (a.declined) card(box, { lead: 'Couldn’t assess this thread', body: [a.declined], meta: `${modelName(a.model)} · ${time(a.at)}` });
  else card(box, { lead: COORDINATION[a.coordination], tone: COORDINATION_TONE[a.coordination], body: [a.summary], list: a.patterns, meta: `${modelName(a.model)} · ${time(a.at)}` });
}

function result(item, subject) {
  const row = li('row result', el('p', `headline ${TONE[item.tone] ?? ''}`.trim(), item.headline), ...(item.contradiction ? [el('p', 'headline bad', item.contradiction)] : []), ...item.lines.map((l) => el('p', '', l)));
  if (subject) row.append(el('p', 'where', subject));
  return row;
}

function renderImages(images) {
  $('images').hidden = !images.length;
  $('image-list').replaceChildren(
    ...images.map((img) => {
      let where = img.url;
      try {
        const u = new URL(img.url);
        where = `${u.hostname} · ${u.pathname.split('/').pop().slice(0, 40)}`;
      } catch {}
      const row = result(img, where);
      const back = img.recovery;
      if (back) row.append(el('p', `headline ${TONE[back.tone] ?? ''}`.trim(), back.headline), ...back.lines.map((l) => el('p', '', l)));
      if (back?.watermark) row.append(linkButton('Open Adobe’s inspect page', () => chrome.tabs.create({ url: 'https://contentauthenticity.adobe.com/inspect' })));
      // Only a file with nothing in it is worth searching for a watermark.
      if (!back && img.tone === 'none' && img.lines.length) row.append(watermarkButton(img.url));
      return row;
    }),
  );
}

function watermarkButton(url) {
  const button = linkButton('Look for a hidden watermark', (e) => busy(e.currentTarget, async () => ask({ type: 'findWatermark', tabId: await activeTabId(), url }), 'tool-status'));
  button.title = 'Runs on this device. The first time, Scout downloads Adobe’s two readers from Adobe, 95 MB in all.';
  return button;
}

// What the platform says about the post you're on, and what the files on the
// page say when you ask Scout to check them all.
function renderOrigin(tab) {
  const claims = tab.origin ?? [];
  const here = postOfUrl(tab.originUrl ?? '');
  const mine = here && claims.find((c) => postKey(c) === postKey(here));
  const others = claims.filter((c) => c !== mine);
  const labeled = others.filter((c) => c.says);
  const check = tab.pageCheck;
  $('origin').hidden = !mine && !others.length && !check;
  if ($('origin').hidden) return;
  const rows = [];
  if (mine) rows.push(li('row result', el('p', 'headline', claimLine(mine) ?? `No label from ${mine.platform}`)));
  // The count shows Scout is reading a feed whose posts carry no labels.
  if (others.length) rows.push(li('row', el('span', 'grow', `${labeled.length || 'None'} of the last ${plural(others.length, 'post')} read here ${labeled.length === 1 ? 'carries' : 'carry'} a label`)));
  if (check) {
    const left = [check.failed && `${check.failed} couldn’t be fetched`, check.streamed && `${plural(check.streamed, 'video')} streamed in pieces, with no file to read`, check.total > check.checked + check.failed && `only the first ${check.checked + check.failed} of ${check.total} were checked`].filter(Boolean);
    rows.push(li('row result', el('p', 'headline', !check.total ? 'No pictures or videos here to check' : check.found.length ? `${check.found.length} of ${plural(check.checked, 'file')} had something to say` : `Nothing in ${plural(check.checked, 'file')}`), ...left.map((t) => el('p', '', `${t[0].toUpperCase()}${t.slice(1)}.`))));
    for (const f of check.found) rows.push(result(f, f.url.split('?')[0].split('/').slice(-1)[0].slice(0, 60)));
  }
  $('origin-list').replaceChildren(...rows);
  $('origin-note').textContent = (mine && !mine.says) || (!mine && !labeled.length && !check) ? 'A missing label proves nothing: platforms miss a lot of AI, and posters don’t always say.' : 'Labels come from the platform’s own page data. Most files lose their credentials on upload, so an empty result proves nothing.';
}

function renderAsked(asked) {
  $('asked').hidden = !asked.length;
  $('asked-list').replaceChildren(...asked.map((a) => result(a, a.kind === 'link' ? a.subject : `“${a.subject}”`)));
}

const clearStatus = () => {
  for (const id of ['tool-status', 'capture-status', 'research-tool-status']) $(id).textContent = '';
  $('show-saved').hidden = true;
};
// The last file Scout saved, said once when the panel is next open, with a way
// to it. Gone after half a minute.
let saidSaved = 0;
async function renderSaved() {
  const { lastSaved } = await chrome.storage.session.get('lastSaved');
  if (!lastSaved || lastSaved.at === saidSaved || Date.now() - lastSaved.at > 300_000) return;
  saidSaved = lastSaved.at;
  clearStatus();
  captureStatus(lastSaved.text);
  $('show-saved').hidden = lastSaved.downloadId == null;
  $('show-saved').onclick = () => (chrome.downloads.show(lastSaved.downloadId), clearStatus());
  setTimeout(() => $('capture-status').textContent === lastSaved.text && clearStatus(), 30_000);
}

// Runs a button's work with a spinner in place of its label; errors land in
// the named box so nothing fails silently.
async function busy(button, work, errorBox) {
  // A button that stood in for this one shows the wait too.
  const others = [...document.querySelectorAll(`[data-proxy="${button.id}"]`)];
  button.disabled = true;
  clearStatus();
  let failed = false;
  for (const b of [button, ...others]) b.setAttribute('aria-busy', 'true');
  try {
    await work();
  } catch (error) {
    const box = $(errorBox);
    const why = /Failed to fetch|NetworkError/.test(error.message) ? 'Nobody answered. Check your connection and try again.' : error.message.replace(/^\w*Error: /, '');
    failed = true;
    if (box.classList.contains('card')) card(box, { lead: 'That didn’t work.', body: [why] });
    else {
      if (!$('waiting').hidden) $('waiting').textContent = 'That didn’t work.';
      box.textContent = why;
    }
    box.hidden = false;
  } finally {
    button.disabled = false;
    for (const b of [button, ...others]) b.removeAttribute('aria-busy');
    if (!failed || $(errorBox).classList.contains('card')) $('waiting').hidden = true;
    render();
  }
}

$('page-check').onclick = (e) => busy(e.currentTarget, async () => {
  await ask({ type: 'checkPage', tabId: await activeTabId() });
}, 'tool-status');
// The answer, if Scout has it; otherwise what it's for and what it sends.
$('fine-ask').onclick = async () => {
  const { tab } = await ask({ type: 'panelState', tabId: await activeTabId() });
  showAnswer(tab.finePrint ? 'fine-print-result' : 'fine-card', 'What am I agreeing to?');
};
$('fine-print').onclick = (e) => busy(e.currentTarget, async () => ask({ type: 'finePrint', tabId: await activeTabId() }), 'fine-print-result');
$('census-profiles').onclick = (e) => busy(e.currentTarget, async () => ask({ type: 'censusProfiles', tabId: await activeTabId() }), 'census-analysis');
$('census-analyze').onclick = (e) => busy(e.currentTarget, async () => ask({ type: 'censusAnalyze', tabId: await activeTabId() }), 'census-analysis');
$('rules-refresh').onclick = (e) => busy(e.currentTarget, () => ask({ type: 'refreshPageRules' }), 'rules-status');

let trustAsked = 0;
$('trust').onclick = async () => {
  if ($('trust').dataset.warning) {
    trustAsked = Date.now();
    return showAnswer('trust-card', 'Trust this site?');
  }
  const tabId = await activeTabId();
  const { tab } = await ask({ type: 'panelState', tabId });
  await ask({ type: tab.trusted ? 'untrust' : 'trust', tabId });
  render();
};
$('trust-yes').onclick = async () => {
  if (Date.now() - trustAsked < 1000) return; // a double click is one press
  await ask({ type: 'trust', tabId: await activeTabId() });
  showView('home');
  render();
};
// The way out of a page that's warning you: back if there's somewhere to go,
// a new tab page if not.
$('leave').onclick = async () => {
  const tabId = await activeTabId();
  try {
    await chrome.tabs.goBack(tabId);
  } catch {
    await chrome.tabs.update(tabId, { url: 'chrome://newtab/' });
  }
};

// Settings: filled once, so a refresh never clobbers what you're typing.
let settingsFilled = false;
function fillSettings(settings) {
  if (settingsFilled) return;
  settingsFilled = true;
  const form = $('settings-form');
  for (const name of ['quickModel', 'deepModel']) {
    form[name].replaceChildren(...MODELS.map((m) => Object.assign(el('option', '', modelName(m)), { value: m })));
    form[name].value = settings[name];
  }
  form.cloud.checked = settings.cloud;
  form.keyInSession.checked = settings.keyInSession;
  form.dailyCap.value = settings.dailyCap;
  form.spoilerCap.value = settings.spoilerCap;
  form.apiKey.placeholder = settings.hasKey ? 'Saved. Paste a new one to replace it' : 'Paste a key from console.anthropic.com';
  form.adobeKey.placeholder = settings.hasAdobeKey ? 'Saved. Paste a new one to replace it' : 'Paste a key from Adobe';
  $('omdb-clear').hidden = settings.omdbKeySource !== 'settings';
  form.omdbKey.placeholder = settings.omdbKeySource === 'file' ? 'From local-config.json. Paste one to override it' : settings.hasOmdbKey ? 'Saved. Paste a new one to replace it' : 'Paste a free key from omdbapi.com';
}

// Settings save as they change, the way system settings do. The key saves
// when you leave the field or press Return, and is never shown again.
let savedTimer;
async function saveSettings(form) {
  const changes = {
    cloud: form.cloud.checked,
    keyInSession: form.keyInSession.checked,
    quickModel: form.quickModel.value,
    deepModel: form.deepModel.value,
    dailyCap: form.dailyCap.value,
    spoilerCap: form.spoilerCap.value,
  };
  if (form.apiKey.value.trim()) changes.apiKey = form.apiKey.value.trim();
  if (form.adobeKey.value.trim()) changes.adobeKey = form.adobeKey.value.trim();
  if (form.omdbKey.value.trim()) changes.omdbKey = form.omdbKey.value.trim();
  await ask({ type: 'saveSettings', changes });
  form.apiKey.value = '';
  form.omdbKey.value = '';
  form.adobeKey.value = '';
  settingsFilled = false;
  $('saved').textContent = changes.apiKey ? 'Key saved.' : 'Saved.';
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => ($('saved').textContent = ''), 2000);
  render();
}
$('settings-form').onchange = (event) => saveSettings(event.currentTarget);
$('omdb-key').onchange = () => saveSettings($('settings-form'));
$('omdb-key').onkeydown = (e) => e.key === 'Enter' && saveSettings($('settings-form'));
$('settings-form').onsubmit = (event) => {
  event.preventDefault();
  saveSettings(event.currentTarget);
};

// Downloading Gemini Nano needs a click, so it starts here, not in the worker.
$('nano-download').onclick = async (e) => {
  const button = e.currentTarget;
  button.setAttribute('aria-busy', 'true');
  try {
    const session = await LanguageModel.create({
      monitor: (m) => m.addEventListener('downloadprogress', (ev) => ($('nano').textContent = `Downloading Gemini Nano · ${Math.round(ev.loaded * 100)}%`)),
    });
    session.destroy();
  } catch (error) {
    $('nano').textContent = `Download failed: ${error.message}`;
  } finally {
    button.removeAttribute('aria-busy');
  }
};

// Spoiler shield: the watchlist lives in extension storage; pages pick up
// changes on their next load.
let spoilers = { enabled: false, mode: 'ai', entries: [] };

async function saveSpoilers(next) {
  spoilers = await ask({ type: 'saveSpoilers', spoilers: next });
  renderSpoilers();
}

function renderSpoilers(hiddenHere = null) {
  $('spoiler-enabled').checked = spoilers.enabled;
  $('spoiler-mode').value = spoilers.mode;
  $('spoiler-list').hidden = !spoilers.entries.length;
  // Nothing to fill in until the shield is on.
  $('spoiler-mode-row').hidden = $('spoiler-form').hidden = !spoilers.enabled;
  $('spoiler-list').replaceChildren(
    ...spoilers.entries.map((entry, i) => {
      const detail = [entry.watched && `Watched ${entry.watched}`, entry.aliases.length && `Also ${entry.aliases.join(', ')}`].filter(Boolean).join(' · ');
      const text = el('span', 'grow', entry.title);
      if (detail) text.append(el('small', 'secondary', detail));
      return li('row', text, linkButton('Remove', () => saveSpoilers({ ...spoilers, entries: spoilers.entries.filter((_, j) => j !== i) }), 'danger'));
    }),
  );
  if (hiddenHere !== null)
    $('spoiler-status').textContent = !spoilers.enabled ? spoilers.mode === 'ai' ? 'Hides what gives away titles you list. Passages that mention one go to Claude to judge.' : 'Hides every passage that mentions a title you list.' : hiddenHere ? `${plural(hiddenHere, 'passage')} hidden on this page` : 'Nothing hidden on this page';
}

$('spoiler-enabled').onchange = (e) => saveSpoilers({ ...spoilers, enabled: e.target.checked });
$('spoiler-mode').onchange = (e) => saveSpoilers({ ...spoilers, mode: e.target.value });
$('spoiler-form').onsubmit = async (event) => {
  event.preventDefault();
  const f = event.target;
  await saveSpoilers({ ...spoilers, enabled: true, entries: [...spoilers.entries, { title: f.title.value, watched: f.watched.value, aliases: f.aliases.value }] });
  f.reset();
  f.title.focus();
};
ask({ type: 'getSpoilers' }).then((s) => {
  spoilers = s;
  renderSpoilers();
});

function renderShields(tab, site, shields, trusted, extensions) {
  $('slop-enabled').checked = shields.slop;

  $('site-on').checked = Boolean(tab.host) && !(site && shields.paused.includes(site));
  $('site-on').disabled = !tab.host;
  $('site-says').textContent = !tab.host ? 'No site on this tab' : $('site-on').checked ? site ?? tab.host : `Off on ${site ?? tab.host}. Scam checks still run.`;
  $('paused-head').hidden = $('paused-list').hidden = !shields.paused.length;
  $('paused-list').replaceChildren(...shields.paused.map((d) => li('row', el('span', 'grow', d), linkButton('Turn on', () => ask({ type: 'saveShields', changes: { paused: shields.paused.filter((x) => x !== d) } }).then(render)))));

  $('trusted-list').replaceChildren(
    ...(trusted.length
      ? trusted.map((t) => li('row', el('span', 'grow', t.domain), linkButton('Remove', () => ask({ type: 'untrustDomain', domain: t.domain }).then(render), 'danger')))
      : [empty('None yet')]),
  );

  $('extensions').replaceChildren(
    ...(extensions.length
      ? extensions.map((e) => {
          const text = el('span', 'grow', e.name);
          text.append(el('small', 'secondary', `${e.reasons.join('; ')}.`));
          return li('row finding', Object.assign(el('span', 'dot'), { style: `background: var(${e.risk >= 3 ? '--red' : e.risk >= 2 ? '--orange' : '--tertiary'})` }), text);
        })
      : [empty('None with broad access')]),
  );
}

function renderCalm(tab, shields, rules) {
  const calm = tab.calm ?? {};
  const names = Object.fromEntries(rules.calm.map(({ key, label }) => [key, label.replace(/^(Hide|Stop) /, '')]));
  const parts = [...Object.entries(calm.hidden ?? {}).map(([k, n]) => `${names[k] ?? k} ${n}`), calm.folded && `${calm.folded} folded`, calm.aiFolded && `${calm.aiFolded} AI-labeled`, calm.paused && `${plural(calm.paused, 'video')} paused`].filter(Boolean);
  $('calm-status').hidden = !parts.length;
  $('calm-status').querySelector('.v').textContent = parts.join(' · ');

  $('calm-toggles').replaceChildren(
    ...rules.calm.map(({ key, label }) => {
      const box = Object.assign(el('input'), { type: 'checkbox', checked: shields.calm?.[key] !== false });
      box.setAttribute('role', 'switch');
      box.onchange = () => ask({ type: 'saveShields', changes: { calm: { ...shields.calm, [key]: box.checked } } }).then(render);
      const row = el('label', 'row switch');
      row.append(el('span', '', label), box);
      return li('', row);
    }),
  );
  const calmOn = rules.calm.filter(({ key }) => shields.calm?.[key] !== false).length;
  $('calm-all').checked = calmOn > 0;
  $('calm-all').onchange = (e) => ask({ type: 'saveShields', changes: { calm: Object.fromEntries(rules.calm.map(({ key }) => [key, e.target.checked])) } }).then(render);
  $('ai-labels').checked = shields.aiLabels !== false;
  $('ai-platforms').textContent = `AI posts are hidden by each platform’s own label: ${rules.platforms.join(', ')}.`;
  const rulesDay = rules.updated ? new Date(`${String(rules.updated).slice(0, 10)}T12:00`).toLocaleDateString([], { month: 'long', day: 'numeric' }) : 'on an unknown date';
  $('rules-status').textContent = rules.error
    ? `Updated ${rulesDay}. The last check failed: ${rules.error}`
    : `Updated ${rulesDay}. Checked daily.`;
}

// Rules that keep missing on the sites they're written for: the site has
// probably changed its markup. The fix is an edit to data/page-rules.json.
function renderRot(stale) {
  const box = $('rule-rot');
  box.hidden = !stale.length;
  if (!stale.length) return;
  const since = (r) => (r.lastHit ? `last matched ${new Date(r.lastHit).toLocaleDateString()}` : 'never matched');
  box.replaceChildren(
    `May have stopped working: ${stale.map((r) => `${r.label} (${since(r)}, missed ${r.misses} visits in a row)`).join('; ')}. The site has probably changed its markup. `,
    Object.assign(el('a', '', 'Edit the page rules'), { href: 'https://github.com/noah-pi/scout/edit/main/data/page-rules.json', target: '_blank', rel: 'noopener' }),
  );
}

$('ai-labels').onchange = (e) => ask({ type: 'saveShields', changes: { aiLabels: e.target.checked } }).then(render);
$('slop-enabled').onchange = (e) => ask({ type: 'saveShields', changes: { slop: e.target.checked } }).then(render);
$('site-on').onchange = async () => {
  await ask({ type: 'togglePause', tabId: await activeTabId() });
  render();
};
$('chrome-settings').onclick = () => ask({ type: 'openChromeSecurity' });

$('export').onclick = async () => {
  const data = await ask({ type: 'exportMemory' });
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const a = Object.assign(el('a'), { href: url, download: `scout-memory-${data.exportedAt.slice(0, 10)}.json` });
  a.click();
  URL.revokeObjectURL(url);
};

$('import').onchange = async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  await ask({ type: 'importMemory', file: JSON.parse(await file.text()) });
  render();
};

// Tools that answer with a card: it opens by itself, with a line to read
// while it's on its way.
const ANSWERS = {
  'fine-print': ['fine-print-result', 'What am I agreeing to?', 'Claude is reading the fine print, so you needn’t.'],
  'outlet-lookup': ['outlet', 'Who runs this?', 'Asking Wikidata.'],
  'page-check': ['origin', 'Where are the images from?', 'Reading the pictures and videos here.'],
  'archive-open': ['archive-card', 'Earlier versions', 'Asking the Internet Archive.'],
  'cite-open': ['cite-card', 'Cite', 'Reading the byline.'],
  'free-copy': ['paper-card', 'Free copy', 'Asking OpenAlex.'],
  'tech-scan': ['tech-card', 'Built with', 'Looking under the hood.'],
};
for (const [id, [cardId, title, waiting]] of Object.entries(ANSWERS)) $(id).addEventListener('click', () => showAnswer(cardId, title, waiting));

// Opening the panel is seeing what waited: the icon's blue dot clears.
// The panel follows Chrome's mode too, so it can set the toolbar icon's.
const darkMode = matchMedia('(prefers-color-scheme: dark)');
const tellScheme = () => chrome.runtime.sendMessage({ type: 'scheme', dark: darkMode.matches }).catch(() => {});
tellScheme();
darkMode.addEventListener('change', tellScheme);
chrome.storage.local.get('iconScheme').then(({ iconScheme = 'dark' }) => ($('icon-scheme').value = iconScheme));
$('icon-scheme').onchange = (e) => chrome.runtime.sendMessage({ type: 'iconScheme', value: e.target.value }).catch(() => {});
const seen = () => document.visibilityState === 'visible' && chrome.runtime.sendMessage({ type: 'seen' }).catch(() => {});
seen();
document.addEventListener('visibilitychange', seen);

// Log filter: everything, or one kind of record.
const LOG_FILTERS = { all: ['watched', 'activity', 'sent'], warnings: ['activity'], sent: ['sent'], watched: ['watched'] };
let logFilter = 'all';
$('log-filter').onclick = (e) => {
  const b = e.target.closest('[data-filter]');
  if (!b) return;
  logFilter = b.dataset.filter;
  for (const x of $('log-filter').querySelectorAll('button')) x.setAttribute('aria-checked', String(x === b));
  applyLogFilter();
};
function applyLogFilter() {
  for (const section of document.querySelectorAll('[data-log]')) {
    const show = LOG_FILTERS[logFilter].includes(section.dataset.log);
    section.hidden = !show || (section.id === 'watched-section' && section.dataset.empty === '1');
  }
  $('clear-activity').hidden = logFilter !== 'all'; // it clears more than a filter shows
  for (const row of $('activity-list').querySelectorAll('.act')) row.hidden = logFilter === 'warnings' && !row.classList.contains('bad');
  for (const day of $('activity-list').querySelectorAll('.group')) {
    const any = [...day.children].some((r) => !r.hidden);
    day.hidden = !any;
    if (day.previousElementSibling?.classList.contains('act-day')) day.previousElementSibling.hidden = !any;
  }
}

chrome.tabs.onActivated.addListener(render);
// An app like YouTube changes pages without loading one.
chrome.tabs.onUpdated.addListener((_, change, t) => {
  if (!t.active || !(change.url || change.status === 'complete')) return;
  if (change.status === 'complete') fitUrl = null; // a story or a table may have come late
  render();
});
chrome.storage.onChanged.addListener(() => render());
render();

// ---- Updates: a dot on Settings, and the steps inside --------------------------
function renderUpdate({ update, version }) {
  $('open-settings').classList.toggle('has-news', Boolean(update?.newer));
  $('update-text').hidden = !update?.newer;
  $('update-text').textContent = update?.newer ? `Scout ${update.latest} is out. In Terminal, run git pull in the Scout folder, then reload Scout at chrome://extensions.` : '';
  $('version').textContent = `Scout ${version}${update?.checkedAt ? (update.newer ? '' : ', up to date') : ''}`;
}
$('check-update').onclick = (e) => busy(e.currentTarget, () => ask({ type: 'checkUpdate' }), 'tool-status');

// ---- Tools -------------------------------------------------------------------
// What fits this page, and what Scout already did for it, asked of the page
// once per address. Nothing here leaves the browser except the YouTube
// transcript, which goes to YouTube, already playing the video.
let fitUrl = null;
let facts = null; // { url, tables, article, doi, video }
async function renderFit(url) {
  if (url === fitUrl) return;
  fitUrl = url;
  const tabId = await activeTabId();
  const web = isWeb(url);
  const found = web ? await chrome.tabs.sendMessage(tabId, { type: 'scoutPageFacts' }, { frameId: 0 }).catch(() => null) : null;
  if (url !== fitUrl) return;
  facts = found && { ...found, url };
  const misfits = new Map();
  const no = (why, ...ids) => ids.forEach((id) => misfits.set(id, why));
  if (found) {
    if (!found.video) no('There’s no video here.', 'transcript-open', 'video-save');
    if (!found.tables) no('There’s no table here.', 'grab-open');
    if (!found.doi) no('This page isn’t a paper.', 'free-copy');
    if (!found.article && !postOfUrl(url)) no('This page isn’t a story or a post.', 'watch');
  }
  if (web && !(await ask({ type: 'cleanTabUrl', tabId, url }).then((r) => r.unwrapped || r.amp || r.removed.length, () => true))) no('This address is already clean.', 'clean-copy');
  if (url !== fitUrl) return;
  placeTools(misfits);
  render(); // the sentence follows what the page holds
}
function renderTools({ xray, peek, watching }, tab, url) {
  renderFit(url);
  const file = /^(https?|file):/.test(url);
  for (const t of TOOLS) $(t.id).disabled = t.group === 'capture' ? !file : t.id !== 'color-pick' && !tab.host;
  $('xray').setAttribute('aria-pressed', String(Boolean(xray)));
  $('peek').setAttribute('aria-pressed', String(Boolean(peek)));
  setLabel('peek', peek ? 'Put Scout back' : 'Without Scout');
  $('watch').setAttribute('aria-pressed', String(Boolean(watching)));
  setLabel('watch', watching ? 'Watching' : 'Watch for edits');
  renderEarliest(tab.earliest);
}

// One change record as lines a person can read: before and after.
function changeLines(changes) {
  const out = [];
  const cut = (t) => (t.length > 220 ? `${t.slice(0, 220)}…` : t);
  for (const c of changes) {
    if (['headline', 'description', 'byline'].includes(c.field)) out.push(`${{ headline: 'Headline', description: 'Summary', byline: 'Byline' }[c.field]}: “${cut(c.before)}” → “${cut(c.after)}”`);
    if (c.field === 'body') {
      for (const e of c.edited) out.push(`Edited: “${cut(e.before)}” → “${cut(e.after)}”`);
      for (const r of c.removed) out.push(`Removed: “${cut(r)}”`);
      for (const a of c.added) out.push(`Added: “${cut(a)}”`);
    }
    if (c.field === 'quotes') for (const q of c.removed) out.push(`Quote gone: “${cut(q)}”`);
  }
  return out;
}

function renderEarliest(e) {
  const box = $('earliest');
  if (!e) return (box.hidden = true);
  if (!e.found) return card(box, { lead: 'No archived copy', body: ['The Internet Archive has no earlier copy of this page.'] });
  const when = new Date(e.at).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });
  card(box, {
    lead: !e.readable ? 'Couldn’t compare' : e.changes.length ? `Changed since ${when}` : `Unchanged since ${when}`,
    tone: e.readable && e.changes.length ? 'mixed' : '',
    body: [e.sentence],
    list: e.readable ? changeLines(e.changes).slice(0, 12) : [],
    meta: `Earliest copy in the Internet Archive: ${e.archived}`,
  });
}
const toolStatus = (text) => ($('tool-status').textContent = text);
$('xray').onclick = async (e) => busy(e.currentTarget, async () => ask({ type: 'xray', tabId: await activeTabId() }), 'tool-status');
$('peek').onclick = async (e) => busy(e.currentTarget, async () => {
  const on = $('peek').getAttribute('aria-pressed') !== 'true';
  await ask({ type: 'peek', tabId: await activeTabId(), on });
  toolStatus(on ? 'This is the page as it comes, for five minutes.' : 'Scout is back.');
}, 'tool-status');
$('outlet-lookup').onclick = async (e) => busy(e.currentTarget, async () => ask({ type: 'outlet', tabId: await activeTabId() }), 'tool-status');
$('watch').onclick = async (e) => busy(e.currentTarget, async () => {
  const tabId = await activeTabId();
  const { watching, tab } = await ask({ type: 'panelState', tabId });
  if (watching) {
    await ask({ type: 'unwatchStory', url: tab.url });
    toolStatus('Stopped watching.');
  } else {
    await ask({ type: 'watchStory', tabId });
    toolStatus(postOfUrl(tab.originUrl ?? '') ? 'Watching this post’s label for 90 days.' : 'Watching this story for 90 days.');
  }
}, 'tool-status');
$('watch-check').onclick = (e) => busy(e.currentTarget, () => ask({ type: 'checkWatched', force: true }), 'tool-status');

function renderOutlet(o) {
  const box = $('outlet');
  if (!o) return (box.hidden = true);
  if (!o.found) return card(box, { lead: 'Not on Wikidata', body: [`Wikidata has no entry whose official website is ${o.domain}. Small and new sites often don't; so do some that would rather not be looked up.`] });
  const rows = [
    ['Owned by', o.owners.join(', ')],
    ['Part of', o.parents.join(', ')],
    ['Country', o.countries.join(', ')],
    ['Founded', o.founded ? String(o.founded) : ''],
    ['Kind', o.types.join(', ')],
    ['Leaning', o.leanings.join(', ')],
  ].filter(([, v]) => v);
  card(box, { lead: o.name, tone: o.state ? 'mixed' : '', body: [o.about && o.about[0].toUpperCase() + o.about.slice(1), o.state && 'Listed as state-run or government-funded media.'], meta: 'From Wikidata, which anyone can edit.' });
  const facts = el('ul', 'facts');
  facts.append(...rows.map(([n, v]) => li('', el('span', '', n), el('span', 'v', v))));
  box.lastChild.before(facts);
  if (o.wikipedia) {
    const a = Object.assign(el('a', '', 'Wikipedia'), { href: o.wikipedia, target: '_blank', rel: 'noopener' });
    box.lastChild.append(' · ', a);
  }
}

// ---- Label rows the guards fill ---------------------------------------------
function renderGuards({ shields }, tab, site) {
  const g = tab.guard ?? {};
  const row = (id, show, text, tone = '') => {
    $(id).hidden = !show;
    const v = $(id).querySelector('.v');
    v.textContent = text;
    v.className = `v ${tone}`.trim();
  };
  row('replay', g.replay?.length, `${g.replayBlocked ? 'Blocked' : 'Running'} · ${g.replay?.join(', ')}`, g.replayBlocked ? '' : 'warn');
  const networks = Object.keys(g.affiliates?.networks ?? {});
  $('affiliates').querySelector('.n').textContent = effectiveGuards(shields).affiliateMarks ? 'Affiliate links marked' : 'Affiliate links';
  row('affiliates', g.affiliates?.total, `${g.affiliates?.total} · ${networks.slice(0, 3).join(', ')}`);
  row('unwrapped', g.unwrapped, String(g.unwrapped));
  row('email', g.email?.messages, `${g.email?.messages}${g.email?.names?.length ? ` · ${g.email.names.slice(0, 3).join(', ')}` : ''}`, 'warn');
  $('farbled').hidden = !((site && (shields.farble ?? []).includes(site)) || shields.research);
}

// ---- Shields: mode and guards ----------------------------------------------
const GUARDS = {
  protective: [
    ['unwrap', 'Unwrap tracked links', 'Skips the redirects Google, Facebook and YouTube log clicks through.'],
    ['clipboard', 'Clipboard guard', 'Stops fake CAPTCHAs from planting a command for you to paste.'],
    ['addresses', 'Wallet address check', 'Warns if a pasted crypto address isn’t the one you copied.'],
    ['downloads', 'Download check', 'Holds disguised files from pages Scout flagged.'],
    ['notifications', 'Hold back notification prompts', 'Ones that arrive before you’ve clicked anything.'],
    ['replayBlock', 'Block session recording', 'Hotjar, FullStory, Clarity and the like.'],
    ['ipLoggers', 'Stop IP-logging links', 'Grabify and the like. You can still open one.'],
    // research-tools
    ['cleanLinks', 'Clean links', 'Strips tracking from links you click, type, paste or share. Gift links keep their token.'],
    ['deAmp', 'Skip AMP pages', 'Goes to the publisher’s real page.'],
    ['bannerHeuristic', 'Reject unfamiliar cookie banners', 'Finds the banner’s own “reject all”, in 18 languages.'],
    ['waybackRescue', 'Offer archived copies of dead pages', 'On a 404 or a dead site. Sends the address to the Internet Archive.'],
    // /research-tools
    ['stopCover', 'Cover fake logins', 'Hides a page that poses as someone else, or asks for a wallet’s recovery phrase, so you can’t type into it.'],
    ['walletPause', 'Pause risky wallet requests', 'Asks you before a site can empty your wallet.'],
  ],
  visible: [
    ['toasts', 'Note on arrival', 'One line on what Scout handled as a page opened.', 'select'],
    ['originLines', 'Say where posts came from', 'A line under posts a platform labels AI-made or camera-made.'],
    ['affiliateMarks', 'Mark affiliate links', 'A small $ on links that pay the site, and a count under “best of” headlines.'],
    ['dateNotes', 'Date old stories', 'On articles two or more years old.'],
    ['emailMarks', 'Mark tracked emails (Gmail)', 'Names the tracker that reports your opens.'],
    ['darkPatternMarks', 'Outline dark patterns', 'Fake countdowns and scarcity, pre-ticked extras.'],
    ['pageTools', 'Tools on the page', 'Grab table, Cite, Transcript or Find free copy when you point at a table, select text on an article, pause a video, or point at a paper’s title.'],
    ['badgeCount', 'Count blocks on the icon', 'A gray number on quiet pages.'],
    ['unreadDot', 'Blue dot for unseen warnings', 'Until you open the panel.'],
  ],
  always: [
    ['desktopAlerts', 'Desktop notifications', 'For a serious warning in a background tab, or an edit to a watched story. Six a day at most.'],
  ],
  optin: [
    ['forgetOnClose', 'Forget sites when you close them', 'Clears cookies a minute after a site’s last tab closes, which signs you out. Trusted sites are kept.'],
    ['stripAffiliate', 'Strip affiliate and referral codes', 'Amazon tags, Substack referrals and the like. They pay the site or a friend rather than track you.'],
  ],
  // Off until you ask, each beside the settings it belongs with.
  video: [
    ['honestTitles', 'Honest YouTube titles', 'Volunteers’ plainer titles, from DeArrow. It gets a 4-character code many videos share, never the video.'],
  ],
  news: [
    ['outletAuto', 'Look up who runs news sites', 'Automatically, on article pages. Sends the site’s domain to Wikidata.'],
  ],
  feeds: [
    ['feedLimit', 'Daily feed limit', 'Minutes a day on each feed site (YouTube, X, Instagram, TikTok, Reddit…).', 'number'],
  ],
};

function guardRow([key, label, about, kind], value) {
  const text = el('span', 'grow', label);
  text.append(el('small', '', about));
  const save = (v) => ask({ type: 'saveShields', changes: { guards: { ...(lastShields.guards ?? {}), [key]: v } } }).then(render);
  if (kind === 'select') {
    const sel = el('select', 'small');
    sel.setAttribute('aria-label', label);
    sel.append(...[['off', 'Never'], ['first', 'First visit'], ['always', 'Every new site']].map(([v, t]) => Object.assign(el('option', '', t), { value: v })));
    sel.value = value;
    sel.onchange = () => save(sel.value);
    return li('row', text, sel);
  }
  if (kind === 'number') {
    const input = Object.assign(el('input'), { type: 'number', min: 0, max: 600, step: 5, value: value || '', placeholder: 'Off' });
    input.setAttribute('aria-label', label);
    input.onchange = () => save(Number(input.value));
    return li('row', text, input);
  }
  const box = Object.assign(el('input'), { type: 'checkbox', checked: Boolean(value) });
  box.setAttribute('role', 'switch');
  box.onchange = () => save(box.checked);
  const row = el('label', 'row switch');
  row.append(text, box);
  return li('', row);
}

// Exactly what each mode turns on, read from the same table the worker uses.
const TOASTS = { off: 'Never', first: 'First visit', always: 'Always' };
function renderModeTable(mode) {
  if ($('mode-table').childElementCount) return markMode(mode);
  const modes = Object.entries(MODES);
  const head = el('thead');
  const hr = el('tr');
  hr.append(el('th', '', ''), ...modes.map(([, m]) => el('th', '', m.label)));
  head.append(hr);
  const body = el('tbody');
  for (const [key, label] of GUARDS.visible) {
    if (modes.every(([, m]) => m[key] === modes[0][1][key])) continue; // the same in all three
    const tr = el('tr');
    tr.append(el('th', '', label));
    for (const [, m] of modes) {
      const v = m[key];
      const td = el('td', v === false || v === 'off' ? 'off' : '', key === 'toasts' ? TOASTS[v] : v ? '✓' : '–');
      if (key !== 'toasts') td.setAttribute('aria-label', v ? 'On' : 'Off');
      tr.append(td);
    }
    body.append(tr);
  }
  $('mode-table').replaceChildren(head, body);
  markMode(mode);
}
// The column you're on.
function markMode(mode) {
  const at = Object.keys(MODES).indexOf(mode) + 1;
  for (const tr of $('mode-table').rows) [...tr.cells].forEach((c, i) => c.classList.toggle('here', i === at));
}

// Guards that do one job together, as one switch.
const TOGETHER = [
  ['Refuse every cookie banner', 'Unfamiliar ones too, in 18 languages', ['bannerHeuristic']],
  ['Tidy links', 'Removes tracking, redirects and AMP', ['unwrap', 'cleanLinks', 'deAmp', 'ipLoggers']],
  ['Clipboard and downloads', 'Stops pages slipping you something', ['clipboard', 'addresses', 'downloads']],
  ['Fake logins and wallets', 'Covers the page, or asks before you sign', ['stopCover', 'walletPause']],
  ['Recorders and prompts', 'No filming your visit, no early pop-ups', ['replayBlock', 'notifications']],
];
function togetherRow([label, about, list], guards) {
  const on = list.filter((k) => guards[k]).length;
  const text = el('span', 'grow', label);
  text.append(el('small', '', on && on < list.length ? `${on} of ${list.length} on` : about));
  const box = Object.assign(el('input'), { type: 'checkbox', checked: on > 0 });
  box.setAttribute('role', 'switch');
  box.onchange = () => ask({ type: 'saveShields', changes: { guards: { ...(lastShields.guards ?? {}), ...Object.fromEntries(list.map((k) => [k, box.checked])) } } }).then(render);
  const row = el('label', 'row switch');
  row.append(text, box);
  return li('', row);
}

const MODE_ICON = { quiet: 'moon', balanced: 'shield', watchful: 'eye' };
let lastShields = {};
function renderModeAndGuards(guards, shields, site) {
  lastShields = shields;
  $('modes').replaceChildren(
    ...Object.entries(MODES).map(([key, m]) => {
      const b = Object.assign(el('button'), { type: 'button' });
      b.innerHTML = icon(MODE_ICON[key], 20);
      b.append(el('span', '', m.label));
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(guards.mode === key));
      b.onclick = () => ask({ type: 'saveShields', changes: { mode: key } }).then(render);
      return b;
    }),
  );
  $('mode-about').textContent = MODES[guards.mode].about;
  $('visible-note').textContent = `${MODES[guards.mode].label} sets these. A change here lasts until you switch modes.`;
  renderModeTable(guards.mode);
  if (!$('group-guards').contains(document.activeElement)) $('group-guards').replaceChildren(...TOGETHER.map((g) => togetherRow(g, guards)));
  for (const [group, id] of [['protective', 'guard-protective'], ['visible', 'guard-visible'], ['always', 'guard-always'], ['optin', 'guard-optin']]) {
    if ($(id).contains(document.activeElement)) continue; // don't redraw under your cursor
    $(id).replaceChildren(...GUARDS[group].map((g) => guardRow(g, guards[g[0]])));
  }
  for (const [group, id] of [['video', 'youtube-list'], ['news', 'news-list'], ['feeds', 'feeds-list']]) {
    const old = $(id).querySelector('[data-guard]');
    if (old?.contains(document.activeElement)) continue;
    old?.remove();
    const row = guardRow(GUARDS[group][0], guards[GUARDS[group][0][0]]);
    row.dataset.guard = group;
    $(id).append(row);
  }
  $('farble').checked = Boolean(site && (shields.farble ?? []).includes(site)) || Boolean(shields.research);
  $('farble').disabled = !site || Boolean(shields.research);
  $('research').checked = Boolean(shields.research);
}

// Research mode: one switch; the worker applies its parts. The status line
// says if another extension or a policy holds one of the Chrome settings.
function renderResearch(shields, status) {
  $('research-row').hidden = !shields.research;
  const base = 'Sites still see your IP address. A VPN or Tor hides it.';
  const held = Object.entries(status ?? {}).filter(([, s]) => s?.blocked).map(([k]) => ({ webrtc: 'WebRTC', prediction: 'prefetching', auditing: 'link pings' })[k]);
  $('research-status').textContent = shields.research && held.length ? `Another extension or a policy controls ${held.join(' and ')}, so Scout can’t change it. ${base}` : base;
}
$('research').onchange = (e) => ask({ type: 'saveShields', changes: { research: e.target.checked } }).then(render);
$('farble').onchange = async (e) => {
  const { site, shields } = await ask({ type: 'panelState', tabId: await activeTabId() });
  if (!site) return;
  const farble = e.target.checked ? [...new Set([...(shields.farble ?? []), site])] : (shields.farble ?? []).filter((d) => d !== site);
  await ask({ type: 'saveShields', changes: { farble } });
  toolStatus(e.target.checked ? `Fingerprint defense is on for ${site}. Reload the page for it to take effect.` : `Fingerprint defense is off for ${site}.`);
  render();
};
$('shortcuts').onclick = () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
$('notify-settings').onclick = () => chrome.tabs.create({ url: 'chrome://settings/content/notifications' });

// ---- Activity ---------------------------------------------------------------
async function renderWatched() {
  const [watched, posts] = await Promise.all([ask({ type: 'getWatched' }), ask({ type: 'getSavedPosts' })]);
  $('watched-section').dataset.empty = watched.length || posts.length ? '' : '1';
  applyLogFilter();
  const day = (t) => new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' });
  $('watched-list').replaceChildren(
    ...watched.map((w) => {
      const last = w.changes.at(-1);
      const text = el('div', 'grow');
      const title = Object.assign(el('a', '', w.title), { href: w.url, target: '_blank', rel: 'noopener' });
      const status = Date.now() > w.until ? `Stopped watching ${day(w.until)}` : w.error ? w.error : last ? `${last.sentence} ${day(last.at)}` : `No changes as of ${day(w.checkedAt)}`;
      text.append(title, el('small', 'secondary', w.host), el('small', `secondary${last?.stealth ? ' warn' : ''}`, status));
      if (last) {
        const details = el('details');
        details.append(el('summary', '', `${plural(w.changes.length, 'change')}`), ...w.changes.slice(-5).reverse().flatMap((c) => [el('p', 'act-day', `${day(c.at)}${c.stealth ? ' · updated date unchanged' : ''}`), ...changeLines(c.changes).slice(0, 8).map((l) => el('p', '', l))]));
        text.append(details);
      }
      return li(`row${last?.stealth ? ' finding soft' : ''}`, text, linkButton('Stop watching', () => ask({ type: 'unwatchStory', url: w.url }).then(renderWatched), 'danger'));
    }),
    ...posts.map(savedPostRow),
  );
}

// A saved post: what its label says now, and each time that changed.
function savedPostRow(p) {
  const day = (t) => new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' });
  const changes = p.states.filter((s) => s.change);
  const text = el('span', 'grow');
  const title = Object.assign(el('a', '', p.title), { href: p.url, target: '_blank', rel: 'noopener' });
  const now = p.states.length ? p.now ?? 'No label' : 'Not read yet';
  text.append(title, el('small', `secondary${changes.length ? ' warn' : ''}`, `${p.platform} · ${now}${p.checkedAt ? ` · checked ${day(p.checkedAt)}` : ''}`));
  if (p.error) text.append(el('small', 'secondary', p.error));
  if (changes.length) {
    const details = el('details');
    details.append(el('summary', '', plural(changes.length, 'label change')), ...changes.slice(-8).reverse().flatMap((s) => [el('p', 'act-day', day(s.at)), el('p', '', s.change)]));
    text.append(details);
  }
  return li(`row${changes.length ? ' finding soft' : ''}`, text, linkButton('Stop watching', () => ask({ type: 'unwatchStory', url: p.url }).then(renderWatched), 'danger'));
}

async function renderWeek() {
  const { history = {} } = await chrome.storage.local.get('history');
  const { days, head } = weekFor(history);
  $('week-says').textContent = head;
  const most = Math.max(1, ...days.map((d) => d.n));
  $('week').replaceChildren(...days.map(({ day, n }) => {
    const bar = el('i');
    bar.style.height = `${Math.max(3, Math.round((n / most) * 84))}px`;
    const col = el('div');
    col.append(el('b', '', n ? n.toLocaleString() : ''), bar, el('span', '', day));
    return col;
  }));
}

let lastReceipts = [];
async function renderActivity(receipts = lastReceipts) {
  lastReceipts = receipts;
  renderWatched();
  const items = await ask({ type: 'getActivity' });
  const today = todayFor({ activity: items, receipts });
  $('today-more').textContent = `${today.head} ${today.body}`;
  await renderWeek();
  const list = $('activity-list');
  if (!items.length) return list.replaceChildren(el('p', 'footnote', 'Nothing yet. When Scout steps in, it says so here.'));
  const out = [];
  for (const [d, rows] of byDay(items.slice(0, 200))) {
    out.push(el('p', 'act-day', d));
    const ul = el('ul', 'group');
    ul.append(...rows.map((a) => {
      const row = li(`row act ${a.tone ?? ''}`, el('span', 'what', a.text), el('span', 'when', time(a.at)));
      if (a.host) row.append(el('span', 'where', a.host));
      return row;
    }));
    out.push(ul);
  }
  list.replaceChildren(...out);
  applyLogFilter();
}
$('open-report').onclick = () => ask({ type: 'openReport' });
$('clear-activity').onclick = () => ask({ type: 'clearActivity' }).then(() => renderActivity());

// --- Everyday tools: recipes, Wikipedia first, ratings, capture ---------------

let lastEveryday = null;
const saveEveryday = (changes) => ask({ type: 'saveShields', changes: { everyday: { ...lastEveryday, ...changes } } }).then(render);

function renderEveryday(state, tab) {
  const e = state.shields.everyday;
  lastEveryday = e;
  $('recipe-section').hidden = !tab.recipe;
  if (tab.recipe) $('recipe-name').textContent = tab.recipe.name;
  $('wiki-row').hidden = !tab.wikiLifted;
  setLabel('rec-area', state.recording ? 'Stop recording' : 'Record area');

  for (const key of ['wikiFirst', 'wikiCard', 'recipes', 'ratings', 'ratingsEverywhere', 'rothko']) $(`ev-${key}`).checked = e[key];
  for (const key of ['pageInfo', 'lazyLoad', 'mp4', 'notarizePdf', 'notarizeRecording']) $(`ev-${key}`).checked = e.capture[key];
  $('ev-pdf').value = e.capture.pdf;
  $('ev-image').value = e.capture.image;
  $('ev-recipeView').value = e.recipeView;
  $('ev-rothkoEra').value = e.rothkoEra;
  if (document.activeElement !== $('ev-wikiLang')) $('ev-wikiLang').value = e.wikiLang;
  if (document.activeElement !== $('ev-liftSites')) $('ev-liftSites').value = e.liftSites.join(', ');
  $('recipe-off').hidden = !e.recipeOff.length;
  $('recipe-off').replaceChildren(
    ...e.recipeOff.map((host) => li('row', el('span', 'grow', `Recipe filter off on ${host}`), linkButton('Turn back on', () => saveEveryday({ recipeOff: e.recipeOff.filter((h) => h !== host) })))),
  );
  $('ratings-source').textContent = state.settings.hasOmdbKey
    ? 'Rotten Tomatoes and Metacritic live from OMDb with your key; IndieWire’s grade from its review. Each title is looked up once a week at most.'
    : 'Without a key, Rotten Tomatoes and Metacritic scores come from Wikidata and can lag. A free key keeps them current.';
}

for (const key of ['wikiFirst', 'wikiCard', 'recipes', 'ratings', 'ratingsEverywhere', 'rothko']) $(`ev-${key}`).onchange = (e) => saveEveryday({ [key]: e.target.checked });
for (const key of ['pageInfo', 'lazyLoad', 'mp4', 'notarizePdf', 'notarizeRecording']) $(`ev-${key}`).onchange = (e) => saveEveryday({ capture: { ...lastEveryday.capture, [key]: e.target.checked } });
$('ev-pdf').onchange = (e) => saveEveryday({ capture: { ...lastEveryday.capture, pdf: e.target.value } });
$('ev-image').onchange = (e) => saveEveryday({ capture: { ...lastEveryday.capture, image: e.target.value } });
$('ev-rothkoEra').onchange = (e) => saveEveryday({ rothkoEra: e.target.value });
$('ev-recipeView').onchange = (e) => saveEveryday({ recipeView: e.target.value });
$('ev-wikiLang').onchange = (e) => saveEveryday({ wikiLang: e.target.value.trim() });
$('ev-liftSites').onchange = (e) => saveEveryday({ liftSites: e.target.value.split(/[\s,]+/).filter(Boolean) });

$('show-recipe').onclick = async () => ask({ type: 'showRecipe', tabId: await activeTabId() }).catch(() => {});

const captureStatus = (text) => ($('capture-status').textContent = text);
// Page tools need the page clear and full width, so the panel hands them to
// the worker and closes. Chrome's own notification reports a saved PDF or a
// failure; the editor opens in a new tab for images. Opened as a tab (as in
// tests), the panel stays and shows the result instead.
export async function pageTool(tool, extra = {}) {
  const [tabId, win, self] = await Promise.all([activeTabId(), chrome.windows.getCurrent(), chrome.tabs.getCurrent()]);
  const done = ask({ type: 'handoff', tool, tabId, windowId: self ? null : win.id, ...extra });
  if (!self) {
    done.catch(() => {});
    setTimeout(() => window.close(), 60);
    return null;
  }
  return done;
}
globalThis.scoutPageTool = pageTool;
// Said here, before the panel closes: these pages have nowhere else to say it.
async function onAPage(tabId) {
  const ok = canCapture((await chrome.tabs.get(tabId)).url);
  if (!ok) captureStatus('The browser doesn’t let extensions capture this page.');
  return ok;
}
// A saved file says so itself: see renderSaved.
$('cap-pdf').onclick = (e) =>
  busy(e.currentTarget, async () => {
    if (!(await onAPage(await activeTabId()))) return;
    captureStatus('Saving the page…');
    await pageTool('pdf');
  }, 'capture-status');
$('rec-area').onclick = (e) =>
  busy(e.currentTarget, async () => {
    const tabId = await activeTabId();
    const { recording } = await ask({ type: 'panelState', tabId });
    if (recording) {
      await ask({ type: 'stopRecording' });
      return captureStatus('Stopped. It opens in a new tab.');
    }
    if (!(await onAPage(tabId))) return;
    // The panel closes so the page has its full width; a bar there has Stop.
    captureStatus('Draw a box on the page, then press Record.');
    const r = await pageTool('record');
    if (r && !r.saved) captureStatus(r.copied ? 'Picture copied.' : r.waiting ? 'One more click: press Scout’s icon in the toolbar.' : '');
  }, 'capture-status');

$('omdb-clear').onclick = async () => {
  await ask({ type: 'saveSettings', changes: { omdbKey: '' } });
  settingsFilled = false;
  render();
};

// --- Research tools: citations, archive history, transcript, zapper, clean links
researchPanel = installResearchPanel({ ask, $, el, li, linkButton, busy, activeTabId, card, saveEveryday });

// --- By itself: what runs without a click
silentPanel = installSilent({ $, el, ask, render, note: (text) => status(text) });

// --- What it's built with, the table grabber, color and font
inspectPanel = installInspectPanel({ ask, $, el, busy, activeTabId, saveEveryday });
