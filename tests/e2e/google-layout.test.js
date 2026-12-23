// Google's results page must never go blank. Hiding the AI Overview is worth
// less than the results under it, so on any layout Scout can't read, the
// Overview stays on screen. Each page here is a layout that once could, or
// plausibly might, make the fold swallow the results.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { launch, startServer, visit } from './harness.js';

const HEAD = `<!doctype html><title>q - Google Search</title><style>body { margin: 0 } #rail { position: fixed; inset: 0 auto 0 0; width: 45px; background: #ddd; z-index: 5 } .col { margin-left: 76px; width: 600px }</style>
<form id="searchform"><textarea name="q">q</textarea></form><div id="rail">+</div>`;
const AI = '<div class="col" id="ai"><div><h1 id="label">AI Overview</h1></div><p>A generated summary.</p><a href="https://cited.example">source</a></div>';
const RESULT = (n) => `<div class="col" id="r${n}"><a href="https://example.org/${n}"><h3>Result ${n}</h3></a><p>Snippet</p></div>`;
const js = (html) => JSON.stringify(html);
const later = (code, ms) => `<script>setTimeout(() => { ${code} }, ${ms})</script>`;
const append = (html) => `document.getElementById('page').insertAdjacentHTML('beforeend', ${js(html)})`;

const PAGES = {
  // The Overview is on screen before the first result has arrived.
  '/late/search': `${HEAD}<div id="page">${AI}</div>${later(append(RESULT(1) + RESULT(2)), 600)}`,
  // Results whose titles are no longer h3s inside links.
  '/unknown/search': `${HEAD}<div id="page">${AI}<div class="col" id="r1"><a href="https://example.org"><div class="title">Result</div></a></div></div>`,
  // A result later lands inside the block that was folded.
  '/inside/search': `${HEAD}<div id="page"><div id="wrap">${AI}</div>${RESULT(1)}</div>${later(`document.getElementById('wrap').insertAdjacentHTML('beforeend', ${js(RESULT(2))})`, 900)}`,
  // An old class name for the Overview now wraps the whole page.
  '/class/search': `${HEAD}<div id="page" class="M8OgIe">${AI}${RESULT(1)}</div>`,
  '/class-unknown/search': `${HEAD}<div id="page" class="M8OgIe"><div class="col" id="r1"><a href="https://example.org">Result</a></div></div>`,
  // The Overview sits in the class Scout hides by CSS.
  '/show/search': `${HEAD}<div id="page"><div class="M8OgIe">${AI}</div>${RESULT(1)}</div>`,
  // The Overview's wrapper runs the full width, under the rail.
  '/rail/search': `${HEAD}<div id="page"><div id="wrap">${AI}</div>${RESULT(1)}</div>`,
  // A result that is itself titled "AI Overview".
  '/titled/search': `${HEAD}<div id="page"><div class="col" id="r1"><a href="https://example.org"><h3 id="t"><span>AI Overview</span></h3></a></div>${RESULT(2)}</div>`,
  // Gmail has its own AI Overviews, and no search results at all.
  '/mail': `<!doctype html><title>Mail</title><div id="page">${AI}<div id="r1">Inbox</div></div>`,
};

let server, browser;
before(async () => {
  server = await startServer(PAGES);
  browser = await launch();
});
after(async () => {
  await browser?.close();
  server?.close();
});

const open = (path, host = 'www.google.com') => visit(browser.context, `http://${host}:${server.port}${path}`, 2000);
const visible = (page, id) => page.evaluate((id) => document.getElementById(id).getClientRects().length > 0, id);

test('results that arrive after the AI Overview stay visible, and the Overview folds', async () => {
  const page = await open('/late/search');
  assert.equal(await visible(page, 'r1'), true);
  assert.equal(await visible(page, 'r2'), true);
  assert.equal(await visible(page, 'ai'), false);
});

test('when Scout recognizes no result, it hides nothing', async () => {
  const page = await open('/unknown/search');
  assert.equal(await visible(page, 'r1'), true);
  assert.equal(await visible(page, 'ai'), true);
});

test('a result that lands inside the folded block brings it back, and the fold tightens', async () => {
  const page = await open('/inside/search');
  assert.equal(await visible(page, 'r2'), true);
  assert.equal(await visible(page, 'ai'), false);
  assert.equal(await page.locator('.scout-calm-note').count(), 1);
});

test('a class name Google reuses for the whole page hides nothing but the Overview', async () => {
  const page = await open('/class/search');
  assert.equal(await visible(page, 'r1'), true);
  assert.equal(await visible(page, 'ai'), false);
  assert.equal(await visible(await open('/class-unknown/search'), 'r1'), true);
});

test('Show brings the Overview back, and it stays back', async () => {
  const page = await open('/show/search');
  assert.equal(await visible(page, 'ai'), false);
  await page.click('.scout-calm-note');
  assert.equal(await visible(page, 'ai'), true);
  // Google redraws the heading: a new element with the same text.
  await page.evaluate(() => { const l = document.getElementById('label'); l.replaceWith(l.cloneNode(true)); });
  await page.waitForTimeout(300);
  assert.equal(await visible(page, 'ai'), true);
});

test('the note lines up with the results, clear of the left rail', async () => {
  const page = await open('/rail/search');
  const left = (sel) => page.evaluate((s) => document.querySelector(s).getBoundingClientRect().left, sel);
  assert.equal(await left('.scout-calm-note'), await left('#r1'));
});

test('a result titled "AI Overview" keeps its title', async () => {
  assert.equal(await visible(await open('/titled/search'), 't'), true);
});

test('Google sites other than search, such as Gmail, are left alone', async () => {
  const page = await open('/mail', 'inbox.google.com');
  assert.equal(await visible(page, 'r1'), true);
  assert.equal(await visible(page, 'ai'), true);
});
