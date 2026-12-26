// The work copy (scripts/work.mjs), loaded in Chromium: no debugger, no tab
// recording, and every capture still comes out whole.
import { after, afterEach, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument } from 'pdf-lib';
import { launch, startServer, visit } from './harness.js';

// Bands of known color, so a gap, a repeat or a misplaced join shows up. The
// fixed header must appear once, and the sticky bar only where it sits.
const BAND = 100;
const BANDS = 50;
const color = (i) => [(i * 37) % 200, (i * 91) % 200, (i * 53) % 200];
const TALL = `<!doctype html><title>Tall page</title><style>body{margin:0}html{scroll-behavior:smooth}.b{height:${BAND}px}
header{position:fixed;top:0;left:0;width:100px;height:40px;background:#f0f}nav{position:sticky;top:0;width:60px;height:${BAND}px;margin-bottom:-${BAND}px;margin-left:200px;background:#0ff}</style>
<header></header>${Array.from({ length: BANDS }, (_, i) => `${i === 3 ? '<nav></nav>' : ''}<div class="b" style="background:rgb(${color(i)})">${i === 45 ? '<a href="https://example.org/cited">cited</a>' : ''}</div>`).join('')}`;

let dir, server, browser;
// A failed test shouldn't leave tabs for the next one.
afterEach(() => Promise.all(browser.context.pages().filter((p) => p !== browser.probe).map((p) => p.close())));
before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'scout-work-'));
  execFileSync(process.execPath, [fileURLToPath(new URL('../../scripts/work.mjs', import.meta.url)), dir]);
  server = await startServer({ '/tall': TALL, '/short': '<!doctype html><title>Short</title><h1>Short page</h1>' });
  browser = await launch({ extension: dir, viewport: null }); // the window's own size, which is what a screenshot holds
});
after(async () => {
  await browser?.close();
  server?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

const tabFor = (host) => browser.probe.evaluate((h) => chrome.tabs.query({ url: `http://${h}/*` }).then((t) => t[0].id), host);
const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 6);
const read = (editor, points) => editor.evaluate((pts) => pts.map(([x, y]) => [...document.getElementById('canvas').getContext('2d').getImageData(x, y, 1, 1).data].slice(0, 3)), points);

test('it loads without the two permissions, and the panel says so', async () => {
  const apis = await browser.probe.evaluate(() => [typeof chrome.debugger, typeof chrome.tabCapture, chrome.runtime.getManifest().name]);
  assert.deepEqual(apis, ['undefined', 'undefined', 'Scout (work)']);
  assert.equal(await browser.probe.textContent('#cap-pdf .label'), 'Page as picture PDF');
  assert.match(await browser.probe.textContent('#work-note'), /PDFs are pictures/);
});

test('a full-page image is whole: every band once, the fixed header once, the sticky bar in place', async () => {
  const page = await visit(browser.context, `http://tall.example:${server.port}/tall`, 800);
  await page.evaluate(() => scrollTo({ top: 700, behavior: 'instant' }));
  const opened = browser.context.waitForEvent('page');
  const res = await browser.ext.send({ type: 'capture', tabId: await tabFor('tall.example'), mode: 'full' });
  assert.ok(res.ok, res.error);
  const editor = await opened;
  await editor.waitForFunction(() => /^\d+ × \d+$/.test(document.getElementById('status').textContent));
  assert.equal(await editor.evaluate(() => document.getElementById('canvas').height), BAND * BANDS);
  const edges = Array.from({ length: BANDS }, (_, i) => [[600, i * BAND + 2], [600, i * BAND + BAND - 3]]).flat();
  (await read(editor, edges)).forEach((c, i) => assert.ok(near(c, color(Math.floor(i / 2))), `band ${Math.floor(i / 2)}: ${c}`));
  const header = await read(editor, Array.from({ length: BANDS * 10 }, (_, i) => [50, i * 10 + 5]));
  assert.equal(header.filter((c) => near(c, [255, 0, 255])).length, 4, 'the header, 40 pixels tall, at the top only');
  const bar = await read(editor, Array.from({ length: BANDS }, (_, i) => [230, i * BAND + 50]));
  assert.deepEqual(bar.map((c, i) => (near(c, [0, 255, 255]) ? i : -1)).filter((i) => i >= 0), [3]);
  // The page is as it was, at the scroll position it was at.
  assert.deepEqual(await page.evaluate(() => [scrollY, document.querySelector('header').getAttribute('style'), document.querySelector('nav').getAttribute('style'), document.documentElement.getAttribute('style')]), [700, null, null, null]);
});

test('a full-page PDF saves', async () => {
  await visit(browser.context, `http://tall.example:${server.port}/tall`, 800);
  const res = await browser.ext.send({ type: 'capture', tabId: await tabFor('tall.example'), mode: 'pdf' });
  assert.ok(res.ok, res.error);
  assert.match(res.value.saved, /^Scout captures\/tall\.example Tall page .*\.pdf$/);
  assert.equal(res.value.pages, 1);
});

test('all tabs become one PDF, with their links', async () => {
  await visit(browser.context, `http://tall.example:${server.port}/tall`, 600);
  await visit(browser.context, `http://two.example:${server.port}/short`, 600);
  const windowId = await browser.probe.evaluate(() => chrome.windows.getCurrent().then((w) => w.id));
  const opened = browser.context.waitForEvent('page');
  const res = await browser.ext.send({ type: 'captureTabs', windowId });
  assert.ok(res.ok, res.error);
  assert.deepEqual(res.value, { captured: 2, failed: [] });
  const merge = await opened;
  await merge.waitForFunction(() => !document.getElementById('merge-save').disabled, null, { timeout: 15000 });
  const clips = await merge.evaluate(async () => {
    const db = await new Promise((r) => (indexedDB.open('scout-captures', 1).onsuccess = (e) => r(e.target.result)));
    const all = await new Promise((r) => (db.transaction('items').objectStore('items').getAll().onsuccess = (e) => r(e.target.result)));
    return Promise.all(all.filter((c) => c.kind === 'pdf').map(async (c) => ({ title: c.title, bytes: [...new Uint8Array(await c.blob.arrayBuffer())] })));
  });
  const tall = await PDFDocument.load(new Uint8Array(clips.find((c) => c.title === 'Tall page').bytes));
  assert.equal(tall.getPage(0).node.Annots().size(), 1);
});

test('switching tabs mid-capture stops it rather than capturing the wrong page', async () => {
  const page = await visit(browser.context, `http://tall.example:${server.port}/tall`, 600);
  await visit(browser.context, `http://two.example:${server.port}/short`, 600);
  const [tall, two] = [await tabFor('tall.example'), await tabFor('two.example')];
  await browser.probe.evaluate((id) => chrome.tabs.update(id, { active: true }), tall);
  const pending = browser.ext.send({ type: 'capture', tabId: tall, mode: 'full' });
  // Past the quick scroll that loads lazy images, into the capture itself.
  await page.waitForFunction(() => document.querySelector('header').getAttribute('style'), null, { polling: 50 });
  await browser.probe.evaluate((id) => chrome.tabs.update(id, { active: true }), two);
  const res = await pending;
  assert.equal(res.ok, false);
  assert.match(res.error, /switched tabs/);
  assert.equal(await page.evaluate(() => document.querySelector('header').getAttribute('style')), null, 'put back');
});

test('Record opens Chrome’s picker, with a line saying which tab to choose', async () => {
  await visit(browser.context, `http://two.example:${server.port}/short`, 600);
  const opened = browser.context.waitForEvent('page');
  const res = await browser.ext.send({ type: 'handoff', tool: 'record', tabId: await tabFor('two.example') });
  assert.deepEqual(res.value, { recording: false, picker: true });
  const recorder = await opened;
  await recorder.waitForSelector('#rec-pick-tab:not([hidden])');
});
