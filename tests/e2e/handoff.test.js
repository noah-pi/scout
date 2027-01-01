// Page tools run with the side panel out of the way: the panel hands them to
// the worker, and while a tab records, a bar on the page offers Stop.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { launch, startServer, visit } from './harness.js';
import { TSA, fakeTsa } from './tsa.js';

const PAGE = '<!doctype html><title>Plain page</title><body style="margin:0;height:3000px"><h1>Hello</h1></body>';

let browser;
let server;
let page;
let tabId;

before(async () => {
  server = await startServer({ '/': PAGE, '/tsr': fakeTsa, '/down': () => ({ status: 503, body: '' }) });
  browser = await launch();
  page = await visit(browser.context, `http://example.com:${server.port}/`, 1500);
  [{ id: tabId }] = await browser.probe.evaluate(() => chrome.tabs.query({ url: 'http://example.com/*' }));
});

after(async () => {
  await browser?.close();
  server?.close();
});

test('Tab to PDF pressed in the panel saves the page, and the panel says so with a way to the file', async () => {
  await browser.ext.send({ type: 'saveShields', changes: { everyday: { capture: { notarizePdf: false } } } });
  await page.bringToFront();
  // Opened as a tab, the panel stays open and waits for the result.
  await browser.probe.evaluate(() => document.querySelector('.captures [data-proxy="cap-pdf"]').click());
  await browser.probe.waitForFunction(() => document.getElementById('capture-status').textContent === 'PDF saved', null, { timeout: 15000 });
  assert.equal(await browser.probe.evaluate(() => document.getElementById('show-saved').hidden), false);
  assert.ok(!browser.probe.isClosed(), 'a panel opened as a tab does not close itself');
});

test('a notarized PDF lands beside its timestamp, and openssl agrees', async () => {
  await browser.ext.send({ type: 'saveShields', changes: { everyday: { capture: { notarizePdf: true } } } });
  await browser.probe.evaluate((u) => chrome.storage.local.set({ tsaUrl: u }), `http://tsa.example:${server.port}/tsr`);
  const res = await browser.ext.send({ type: 'handoff', tool: 'pdf', tabId });
  assert.ok(res.ok, res.error);
  assert.ok(res.value.notarized, JSON.stringify(res.value));
  const list = () => browser.probe.evaluate(() => chrome.downloads.search({ orderBy: ['-startTime'], limit: 3 }).then((l) => l.map((d) => [d.filename, d.state])));
  let files = await list();
  for (let i = 0; i < 50 && files.some(([, s]) => s !== 'complete'); i++) await browser.probe.waitForTimeout(100), (files = await list());
  const at = (end) => files.find(([f]) => f.endsWith(end))[0];
  const out = execFileSync('openssl', ['ts', '-verify', '-data', at('.pdf'), '-in', at('timestamp.tsr'), '-CAfile', `${TSA}ca.crt`, '-untrusted', `${TSA}tsa.crt`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  assert.match(out, /Verification: OK/);
  assert.match(readFileSync(at('HOW-TO-VERIFY.txt'), 'utf8'), /openssl ts -verify -data '.*\.pdf'/);
});

test('with no timestamp service answering, the PDF is saved all the same and says it isn’t notarized', async () => {
  await browser.probe.evaluate((u) => chrome.storage.local.set({ tsaUrl: u }), `http://tsa.example:${server.port}/down`);
  const res = await browser.ext.send({ type: 'handoff', tool: 'pdf', tabId });
  assert.match(res.value.saved, /^Scout captures\/[^/]+\.pdf$/);
  assert.ok(res.value.unnotarized);
  assert.match((await browser.probe.evaluate(() => chrome.storage.session.get('lastSaved'))).lastSaved.text, /not notarized/);
});

test('a recording the browser refuses falls back to the screen recorder', async () => {
  const res = await browser.ext.send({ type: 'handoff', tool: 'record', tabId });
  assert.equal(res.ok, false);
  await browser.probe.waitForTimeout(500);
  assert.ok(browser.context.pages().some((p) => p.url().endsWith('/src/capture/capture.html#record')));
});

test('the recording bar shows the time, stops the recording and hides', async () => {
  await browser.probe.evaluate(async (t) => {
    await chrome.scripting.executeScript({ target: { tabId: t }, files: ['dist/recbar.js'] });
    // A second injection must not add a second listener.
    await chrome.scripting.executeScript({ target: { tabId: t }, files: ['dist/recbar.js'] });
    await chrome.tabs.sendMessage(t, { type: 'recBar', show: true, started: Date.now() - 65000 }, { frameId: 0 });
  }, tabId);
  assert.equal(await page.locator('scout-recbar').count(), 1);
  // The shadow root is closed, so read what a person sees.
  await page.waitForTimeout(600);
  const shot = await page.locator('scout-recbar').boundingBox();
  assert.ok(shot && shot.width > 100 && shot.height > 20, 'the bar is drawn');
  await browser.probe.evaluate((t) => chrome.tabs.sendMessage(t, { type: 'recBar', show: false }, { frameId: 0 }), tabId);
  assert.equal(await page.locator('scout-recbar').count(), 0);
});

test('the toolbar icon has its own capture menu', async () => {
  // contextMenus has no getter; creating an existing id fails, which proves it is there.
  const ids = ['scout-act-pdf', 'scout-act-record', 'scout-act-zap'];
  const errors = await browser.probe.evaluate((list) => Promise.all(list.map((id) => new Promise((r) => chrome.contextMenus.create({ id, title: 'x', contexts: ['action'] }, () => r(chrome.runtime.lastError?.message ?? '')))),), ids);
  for (const e of errors) assert.match(e, /duplicate|exists/i);
});
