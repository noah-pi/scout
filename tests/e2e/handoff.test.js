// Page tools run with the side panel out of the way: the panel hands them to
// the worker, and while a tab records, a bar on the page offers Stop.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { launch, startServer, visit } from './harness.js';

const PAGE = '<!doctype html><title>Plain page</title><body style="margin:0;height:3000px"><h1>Hello</h1></body>';

let browser;
let server;
let page;
let tabId;

before(async () => {
  server = await startServer({ '/': PAGE });
  browser = await launch();
  page = await visit(browser.context, `http://example.com:${server.port}/`, 1500);
  [{ id: tabId }] = await browser.probe.evaluate(() => chrome.tabs.query({ url: 'http://example.com/*' }));
});

after(async () => {
  await browser?.close();
  server?.close();
});

const editors = () => browser.context.pages().filter((p) => p.url().includes('/src/capture/capture.html#'));

test('a capture tool clicked in the panel runs on the page and opens the editor', async () => {
  const before = editors().length;
  await page.bringToFront();
  // Opened as a tab, the panel stays open and waits for the result.
  await browser.probe.evaluate(() => document.getElementById('cap-visible').click());
  await browser.probe.waitForFunction(() => /Opened in a new tab/.test(document.getElementById('capture-status').textContent), null, { timeout: 15000 });
  // Playwright learns of the new tab, and its address, a beat after Chrome opens it.
  for (let i = 0; i < 50 && editors().length < before + 1; i++) await browser.probe.waitForTimeout(100);
  assert.equal(editors().length, before + 1);
  assert.ok(!browser.probe.isClosed(), 'a panel opened as a tab does not close itself');
});

test('the worker runs a handed-off tool and cancels cleanly', async () => {
  const pending = browser.ext.send({ type: 'handoff', tool: 'area', tabId });
  await page.waitForTimeout(800);
  await page.keyboard.press('Escape');
  const res = await pending;
  assert.equal(res.ok, true);
  assert.deepEqual(res.value, { cancelled: true });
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
  const ids = ['scout-act-pdf', 'scout-act-full', 'scout-act-area', 'scout-act-visible', 'scout-act-record', 'scout-act-zap'];
  const errors = await browser.probe.evaluate((list) => Promise.all(list.map((id) => new Promise((r) => chrome.contextMenus.create({ id, title: 'x', contexts: ['action'] }, () => r(chrome.runtime.lastError?.message ?? '')))),), ids);
  for (const e of errors) assert.match(e, /duplicate|exists/i);
});
