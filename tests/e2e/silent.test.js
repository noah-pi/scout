// By itself: the screen that lists what Scout does without a click, its
// switches, and what the audit behind it changed.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { launch, startServer, visit } from './harness.js';

let server, browser, p;
const GONE = () => ({ status: 404, headers: { 'content-type': 'text/html' }, body: '<h1>Gone</h1>' });
const shields = () => p.evaluate(() => chrome.storage.local.get('shields')).then((r) => r.shields ?? {});
const until = async (fn) => {
  for (let i = 0; i < 30; i++) {
    if (await fn()) return true;
    await new Promise((r) => setTimeout(r, 150));
  }
  return false;
};
before(async () => {
  server = await startServer({ '/': '<!doctype html><title>A page</title><h1>Hello</h1>', '/reset': GONE, '/story': GONE, '/wayback/available': () => ({ headers: { 'content-type': 'application/json' }, body: '{}' }) });
  browser = await launch();
  p = browser.probe;
  await p.evaluate(() => document.querySelector('main[data-panel="week"] [data-view="silent"]').click());
  assert.ok(await until(() => p.evaluate(() => /\d+ things/.test(document.getElementById('silent-says').textContent))));
});
after(async () => {
  await browser?.close();
  server?.close();
});

const shown = () => p.evaluate(() => [...document.querySelectorAll('.silent-group')].filter((s) => !s.hidden).map((s) => s.querySelector('h2').textContent));

test('a tile shows its own list, and everything opens the lot', async () => {
  assert.equal(await p.isVisible('main[data-panel="silent"]'), true);
  await p.click('#silent-places [data-place="search"]');
  assert.deepEqual(await shown(), ['On a page of search results']);
  await p.click('#silent-all');
  const all = await shown();
  assert.equal(all.length, 14);
  assert.equal(all.at(-1), 'What it remembers, on this computer');
});

test('a switch here is the same switch as in Settings, and the count follows', async () => {
  await p.click('#silent-places [data-place="news"]');
  const says = () => p.textContent('#silent-says');
  const before = await says();
  await p.locator('.silent-row', { hasText: 'Bylines' }).click();
  assert.ok(await until(async () => (await shields()).everyday?.bylines === false));
  assert.ok(await until(async () => (await says()) !== before));
  assert.equal(await p.evaluate(() => document.getElementById('ev-bylines').checked), false);
  assert.deepEqual(await shown(), ['On news sites'], 'the tile stays put');
  await p.locator('.silent-row', { hasText: 'Bylines' }).click();
  assert.ok(await until(async () => (await says()) === before));
});

test('what needs a key opens the page that takes one', async () => {
  await p.click('#silent-places [data-place="logins"]');
  await p.locator('.silent-row', { hasText: 'A third look' }).click();
  assert.equal(await p.textContent('#title'), 'Keys');
  await p.evaluate(() => document.querySelector('main[data-panel="week"] [data-view="silent"]').click());
});

test('Clean links turns off Chrome’s half too', async () => {
  const rules = () => p.evaluate(() => chrome.declarativeNetRequest.getEnabledRulesets());
  assert.ok((await rules()).includes('clean-urls'));
  await p.click('#silent-places [data-place="every"]');
  const row = p.locator('.silent-row', { hasText: 'Tracking in links' });
  await row.click();
  assert.ok(await until(async () => !(await rules()).includes('clean-urls')));
  await row.click();
  assert.ok(await until(async () => (await rules()).includes('clean-urls')));
});

test('a dead page is looked up by its plain address, or not at all', async () => {
  await p.evaluate((port) => chrome.storage.local.set({ archiveBase: `http://web.archive.org:${port}` }), server.port);
  const asked = () => server.seen.filter((r) => r.url.startsWith('/wayback/available')).map((r) => decodeURIComponent(r.url.split('url=')[1]));
  await visit(browser.context, `http://gone.example:${server.port}/reset?token=s3cret`, 2000);
  assert.deepEqual(asked(), []);
  await visit(browser.context, `http://gone.example:${server.port}/story?utm_source=mail&id=12`, 2000);
  assert.deepEqual(asked(), [`http://gone.example:${server.port}/story?id=12`]);
});

test('looking for a new version leaves a receipt', async () => {
  await browser.ext.send({ type: 'checkUpdate' });
  const { update, receipts = [] } = await p.evaluate(() => chrome.storage.local.get(['update', 'receipts']));
  assert.ok(update.checkedAt);
  assert.ok(receipts.some((r) => /new version of Scout/.test(r.reason)), 'even when GitHub can’t be reached');
});
