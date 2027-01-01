// Pause, the extension audit, the session-only key, and the tabbed panel.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { launch, startServer, visit } from './harness.js';

// The tracker is served by the test server itself (plain http on its port),
// so a request that gets through is visible in server.seen.
const PAGE = (port) => `<!doctype html><title>Shop</title><script src="http://www.google-analytics.com:${port}/analytics.js"></script>
<div id="onetrust-banner-sdk"><button id="onetrust-reject-all-handler" onclick="window.choice='reject';this.parentNode.style.display='none'">Reject all</button></div>`;

let server, browser;
before(async () => {
  server = await startServer({ '/': () => ({ headers: { 'content-type': 'text/html' }, body: PAGE(server.port) }), '/analytics.js': '' });
  browser = await launch();
});
after(async () => {
  await browser?.close();
  server?.close();
});

test('pausing a site lets its requests through and skips the cookie banner, then resumes', async () => {
  const url = `http://www.breaky.co.uk:${server.port}/`;
  // One tab on the site at a time, found by host; ledger events arrive
  // asynchronously, so counts are waited for rather than slept on.
  const site = async () => Object.entries(await browser.ext.session()).find(([k, v]) => k.startsWith('tab:') && v?.host === 'www.breaky.co.uk');
  const trackers = async () => Object.keys((await site())?.[1]?.trackers ?? {}).length;
  // Blocked means Scout's ledger counted it. When Chrome files a request
  // under no tab and sends no rule-match event, Scout's webRequest witness
  // still counts it, so the ledger is held to the block.
  const blockedSince = async () => (await trackers()) === 1;
  const until = async (fn) => {
    for (let i = 0; i < 30 && !(await fn()); i++) await new Promise((r) => setTimeout(r, 200));
    return fn();
  };

  let page = await visit(browser.context, url, 1500);
  if (!(await until(() => blockedSince()))) {
    const matched = await browser.probe.evaluate(() => chrome.declarativeNetRequest.getMatchedRules({}));
    assert.fail(`blocked before pausing; state ${JSON.stringify((await site())?.[1])}; matched ${JSON.stringify(matched.rulesMatchedInfo.map((m) => [m.tabId, m.rule.rulesetId]))}`);
  }
  const tabId = Number((await site())[0].slice(4));
  const res = await browser.ext.send({ type: 'togglePause', tabId });
  assert.deepEqual(res.value.paused, ['breaky.co.uk']);
  await page.close();

  page = await visit(browser.context, url, 1500);
  assert.ok(await until(() => server.seen.some((r) => r.url === '/analytics.js')), 'the tracker request reached the network');
  assert.equal(await trackers(), 0, 'nothing blocked while paused');
  assert.equal(await page.evaluate(() => window.choice), undefined, 'banner left alone');
  const pausedTab = Number((await site())[0].slice(4));
  await browser.ext.send({ type: 'togglePause', tabId: pausedTab });
  await page.close();

  const hits = server.seen.filter((r) => r.url === '/analytics.js').length;
  await visit(browser.context, url, 1500);
  assert.ok(await until(() => blockedSince()), 'blocked again after resuming');
  assert.equal(server.seen.filter((r) => r.url === '/analytics.js').length, hits, 'and the request never left');
});

test('a session-only key never touches local storage', async () => {
  await browser.ext.send({ type: 'saveSettings', changes: { apiKey: 'sk-ant-session', keyInSession: true } });
  const local = await browser.probe.evaluate(() => chrome.storage.local.get('settings'));
  assert.equal(local.settings.apiKey, '');
  const session = await browser.probe.evaluate(() => chrome.storage.session.get('apiKey'));
  assert.equal(session.apiKey, 'sk-ant-session');
  const { tabId } = await browser.ext.tabState();
  assert.equal((await browser.ext.panel(tabId)).settings.hasKey, true);
});

test('the panel opens on tabs and the audit runs', async () => {
  const { tabId } = await browser.ext.tabState();
  const panel = await browser.ext.panel(tabId);
  assert.ok(Array.isArray(panel.extensions));
  const visible = await browser.probe.evaluate(() => [...document.querySelectorAll('main[data-panel]')].filter((m) => !m.hidden).map((m) => m.dataset.panel));
  assert.deepEqual(visible, ['home']);
  await browser.probe.click('#open-settings');
  const now = await browser.probe.evaluate(() => [...document.querySelectorAll('main[data-panel]')].filter((m) => !m.hidden).map((m) => m.dataset.panel));
  assert.deepEqual(now, ['settings']);
});

test('settings rows open their page, Back returns, and one switch moves its whole group', async () => {
  const p = browser.probe;
  await p.click('[data-open="privacy"]');
  const open = await p.evaluate(() => [...document.querySelectorAll('.sub-page')].filter((s) => !s.hidden).map((s) => s.dataset.sub));
  assert.deepEqual(open, ['privacy']);
  assert.equal(await p.textContent('#title'), 'Privacy');
  await p.click('#back');
  assert.equal(await p.evaluate(() => document.getElementById('settings-home').hidden), false);
  await p.click('[data-open="protection"]');
  const links = p.locator('#group-guards .row', { hasText: 'Tidy links' });
  const guards = () => browser.probe.evaluate(() => chrome.storage.local.get('shields')).then((r) => r.shields.guards);
  await links.click();
  await p.waitForTimeout(400);
  assert.deepEqual((({ unwrap, cleanLinks, deAmp, ipLoggers }) => [unwrap, cleanLinks, deAmp, ipLoggers])(await guards()), [false, false, false, false]);
  await links.click();
  await p.waitForTimeout(400);
  assert.equal((await guards()).unwrap, true);
  await p.keyboard.press('Escape');
  await p.keyboard.press('Escape');
  assert.equal(await p.evaluate(() => document.body.dataset.screen), 'home', 'Esc steps back, then home');
});

test('every tool is built from the registry, and pointing at it says who it asks', async () => {
  const { TOOLS } = await import('../../src/shared/tools.js');
  const p = browser.probe;
  await p.click('[data-view="tools"]');
  const says = await p.evaluate(() => Object.fromEntries([...document.querySelectorAll('#tool-groups .tool')].map((b) => (b.classList.remove('misfit'), b.dispatchEvent(new MouseEvent('mouseenter')), [b.id, document.getElementById('hint').textContent]))));
  assert.deepEqual(Object.keys(says).sort(), TOOLS.map((t) => t.id).sort());
  for (const t of TOOLS) assert.ok(says[t.id].includes(t.about), t.id);
  assert.match(says['outlet-lookup'], /Asks Wikidata/);
  assert.match(says['cap-pdf'], /Stays on this computer/);
  // The main screen's buttons press real ones.
  const missing = await p.evaluate(() => [...document.querySelectorAll('[data-proxy]')].map((n) => n.dataset.proxy).filter((id) => !document.getElementById(id)));
  assert.deepEqual(missing, []);
  await p.click('#back');
});

test('the seal turns notarizing on and off', async () => {
  await visit(browser.context, `http://quiet.example:${server.port}/`, 300);
  const p = browser.probe;
  await p.reload();
  await p.waitForTimeout(600);
  const on = () => p.evaluate(() => ['seal-pdf', 'seal-rec'].map((id) => document.getElementById(id).getAttribute('aria-pressed')));
  assert.deepEqual(await on(), ['true', 'false']);
  await p.click('#seal-pdf');
  await p.waitForTimeout(400);
  assert.deepEqual(await on(), ['false', 'false']);
  assert.equal(await p.textContent('#pdf-says'), 'The whole page');
  await p.click('#seal-pdf');
  await p.waitForTimeout(400);
});

test('the mode table matches the modes', async () => {
  const { MODES } = await import('../../src/shared/modes.js');
  const p = browser.probe;
  await p.click('#open-settings');
  const cells = await p.evaluate(() => [...document.querySelectorAll('#mode-table tbody tr')].map((r) => [...r.querySelectorAll('td')].map((td) => td.getAttribute('aria-label') ?? td.textContent)));
  assert.ok(cells.length >= 6);
  const badge = cells.find((r) => r.length && r[2] === 'On' && r[1] === 'Off' && r[0] === 'Off');
  assert.ok(badge, 'the badge count is on only in Watchful');
  assert.equal(MODES.watchful.badgeCount, true);
});

test('unseen warnings put a blue dot on a quiet tab, and opening the panel clears it', async () => {
  await browser.probe.evaluate(() => chrome.storage.local.set({ unread: 1 }));
  await visit(browser.context, `http://quiet.example:${server.port}/`);
  const { tabId } = await browser.ext.tabState();
  await browser.probe.waitForTimeout(800);
  assert.equal(await browser.probe.evaluate((id) => chrome.action.getBadgeText({ tabId: id }), tabId), '•');
  await browser.ext.send({ type: 'seen' });
  await browser.probe.waitForTimeout(400);
  assert.equal(await browser.probe.evaluate(() => chrome.storage.local.get('unread')).then((r) => r.unread), 0);
  assert.equal(await browser.probe.evaluate((id) => chrome.action.getBadgeText({ tabId: id }), tabId), '');
});
