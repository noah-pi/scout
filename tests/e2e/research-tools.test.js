// Research tools against local fixtures: clean links (Chrome's rules, click
// time, share buttons), the zapper, citations with a DOI, archive history and
// dead-page rescue, a web video's transcript, and "reject all" on a banner
// no site rule knows.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { launch, startServer, visit } from './harness.js';

let server, browser, port;
const url = (host, path) => `http://${host}:${port}${path}`;
const html = (body) => ({ headers: { 'content-type': 'text/html' }, body });
const json = (value) => ({ headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) });
// The newest tab on a host: earlier tests close theirs, and the session keeps them a while.
const tabFor = async (host) => Number(Object.entries(await browser.ext.session()).filter(([k, v]) => k.startsWith('tab:') && v?.host === host).at(-1)?.[0].slice(4));

const STORY = `<!doctype html><html><head><meta charset="utf-8"><title>The Lighthouse Keepers’ Last Summer | The Example Times</title>
  <meta property="og:site_name" content="The Example Times"><meta property="og:type" content="article">
  <meta name="author" content="Jane Doe"><meta property="article:published_time" content="2025-03-03T10:00:00Z">
  <script type="application/ld+json">{"@context":"https://schema.org","@type":"NewsArticle","headline":"The Lighthouse Keepers’ Last Summer","author":[{"@type":"Person","name":"Jane Doe"},{"@type":"Person","name":"John Roe"}],"datePublished":"2025-03-03T10:00:00Z"}</script>
  </head><body><article><h1>The Lighthouse Keepers’ Last Summer</h1><p>Text.</p>
  <a id="out" href="/landing?id=7&utm_whatever=1&mtm_campaign=x">Read more</a>
  <button id="share">Share</button>
  <script>
    // A share button the old way (this test page isn't https, so it has no
    // navigator.clipboard): put the link on the clipboard in a copy event.
    document.addEventListener('copy', (e) => {
      e.clipboardData.setData('text/plain', 'https://youtu.be/dQw4w9WgXcQ?si=TRACKME&t=42');
      document.body.dataset.copied = e.clipboardData.getData('text/plain');
      e.preventDefault();
    });
    document.getElementById('share').onclick = () => document.execCommand('copy');
  </script>
  </article></body></html>`;

const PAPER = `<!doctype html><meta charset="utf-8"><title>Light and Sea</title><meta name="citation_title" content="Light and Sea"><meta name="citation_author" content="Doe, Jane"><meta name="citation_journal_title" content="Journal of Coasts"><meta name="citation_doi" content="10.1234/joc.2020.3"><meta name="citation_publication_date" content="2020/05/01"><h1>Light and Sea</h1>`;

const OVERLAY = `<!doctype html><html><head><title>Walled</title><style>html,body{overflow:hidden;height:100%} .wall{position:fixed;inset:0;background:rgba(0,0,0,.7)} .promo{height:60px;margin:8px;background:#fc0}</style></head>
  <body><main style="height:3000px"><h1>Article</h1><div class="feed"><div class="promo">A</div><div class="promo">B</div><div class="promo">C</div></div></main>
  <div class="wall" id="wall"><div class="wall-box">Subscribe to keep reading</div></div></body></html>`;

const VIDEO = `<!doctype html><title>A talk</title><video id="v" controls width="320" height="180" src="/video.webm"><track kind="captions" srclang="en" label="English" src="/talk.vtt" default></video>`;
const VTT = 'WEBVTT\n\n00:00:01.000 --> 00:00:04.000\nThe light turns once every ten seconds.\n\n00:00:09.000 --> 00:00:12.000\nSailors count the flashes to know the coast.\n';

const BANNER = `<!doctype html><title>Unknown banner</title><body><p>Page.</p>
  <div id="cookie" style="position:fixed;bottom:0;left:0;right:0;padding:20px;background:#eee">
  We use cookies to improve your experience. You can accept all or reject all optional cookies.
  <button id="accept" onclick="document.body.dataset.choice='accept';this.parentElement.remove()">Accept all</button>
  <button id="reject" onclick="document.body.dataset.choice='reject';this.parentElement.remove()">Reject all</button>
  </div></body>`;

const doiCalls = [];
before(async () => {
  server = await startServer({
    '/story': STORY,
    '/landing': '<!doctype html><title>Landing</title><p>landed</p>',
    '/paper': PAPER,
    '/walled': OVERLAY,
    '/talk': VIDEO,
    '/talk.vtt': () => ({ headers: { 'content-type': 'text/vtt' }, body: VTT }),
    '/banner': BANNER,
    '/gone': () => ({ status: 404, headers: { 'content-type': 'text/html' }, body: '<!doctype html><title>Not found</title><h1>404</h1>' }),
    '/10.1234/joc.2020.3': (req) => {
      doiCalls.push(req.headers.accept);
      return json({ type: 'journal-article', title: 'Light and Sea: A Study', author: [{ family: 'Doe', given: 'Jane Q.' }, { family: 'Roe', given: 'John' }], 'container-title': 'Journal of Coasts', volume: 12, issue: 3, page: '45-67', issued: { 'date-parts': [[2020, 5, 1]] }, DOI: '10.1234/joc.2020.3' });
    },
    '/__wb/sparkline': () => json({ years: { 2019: [0, 0, 3, 0, 0, 0, 0, 0, 0, 0, 0, 1], 2024: [2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, first_ts: '20190312104500', last_ts: '20240105000000' }),
    '/wayback/available': () => json({ archived_snapshots: { closest: { available: true, url: 'http://web.archive.org/web/20210303000000/http://dead.example/gone', timestamp: '20210303000000', status: '200' } } }),
  });
  port = server.port;
  browser = await launch();
  await browser.probe.evaluate((base) => chrome.storage.local.set({ archiveBase: base, doiBase: base }), `http://archive.mock:${port}`);
});
after(async () => {
  await browser?.close();
  server?.close();
});

test('Chrome loads every clean-links rule, and cleans an address you open', async () => {
  const bad = await browser.probe.evaluate(async () => {
    const rules = await (await fetch(chrome.runtime.getURL('rules/clean-urls.json'))).json();
    const out = [];
    for (const r of rules.filter((x) => x.condition.regexFilter)) {
      const { isSupported, reason } = await chrome.declarativeNetRequest.isRegexSupported({ regex: r.condition.regexFilter });
      if (!isSupported) out.push(`${r.id}: ${reason}`);
    }
    return out;
  });
  assert.deepEqual(bad, []);
  assert.ok((await browser.probe.evaluate(() => chrome.declarativeNetRequest.getEnabledRulesets())).includes('clean-urls'));
  const page = await visit(browser.context, url('news.example', '/landing?id=7&utm_source=x&fbclid=abc&gclid=1'), 800);
  assert.equal(page.url(), url('news.example', '/landing?id=7'));
  await page.close();
});

test('a link is cleaned as you click it, with ClearURLs’ pattern rules', async () => {
  const page = await visit(browser.context, url('news.example', '/story'), 1000);
  await page.hover('#out');
  await page.waitForTimeout(300);
  await Promise.all([page.waitForURL(/landing/), page.click('#out')]);
  assert.equal(page.url(), url('news.example', '/landing?id=7'), 'utm_whatever and mtm_campaign are pattern rules Chrome’s rules can’t spell out');
  await page.close();
});

test('a share button’s copy is cleaned on its way to the clipboard', async () => {
  const page = await visit(browser.context, url('news.example', '/story'), 1000);
  await page.click('#share');
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => document.body.dataset.copied), 'https://youtu.be/dQw4w9WgXcQ?t=42');
  await page.close();
});

test('the zapper hides what you click, lifts the scroll lock, and remembers', async () => {
  const page = await visit(browser.context, url('walled.example', '/walled'), 1000);
  const tabId = await tabFor('walled.example');
  const res = await browser.ext.send({ type: 'zapStart', tabId });
  assert.ok(res.ok, res.error);
  await page.waitForTimeout(300);
  await page.mouse.move(400, 400);
  await page.waitForTimeout(100);
  // The pointer lands on the box inside the wall; Bigger climbs to the wall.
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(500);
  assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('wall')).display), 'none');
  assert.equal(await page.evaluate(() => getComputedStyle(document.body).overflowY), 'auto');
  // All like it: the three promos.
  const box = await page.locator('.promo').first().boundingBox();
  await page.mouse.move(box.x + 20, box.y + 20);
  await page.waitForTimeout(100);
  await page.keyboard.press('a');
  await page.waitForTimeout(500);
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('.promo')].filter((p) => getComputedStyle(p).display !== 'none').length), 0);
  await page.keyboard.press('Escape');

  const zaps = (await browser.ext.send({ type: 'getZaps' })).value['walled.example'];
  assert.equal(zaps.length, 2);
  assert.ok(zaps.some((z) => z.unlock && z.selector.includes('wall')), JSON.stringify(zaps));
  assert.ok(zaps.some((z) => z.all && z.selector.includes('promo')), JSON.stringify(zaps));

  await page.reload();
  await page.waitForTimeout(800);
  assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('wall')).display), 'none', 'still hidden after a reload');
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).overflowY), 'auto');
  assert.equal(await page.locator('scout-zap').count(), 0);

  await browser.ext.send({ type: 'zapRemove', host: 'walled.example', selector: zaps[0].selector });
  await browser.ext.send({ type: 'zapRemove', host: 'walled.example', selector: zaps[1].selector });
  await page.waitForTimeout(300);
  assert.notEqual(await page.evaluate(() => getComputedStyle(document.getElementById('wall')).display), 'none', 'removing the zap brings it back at once');
  await page.close();
});

test('citations: a news story from its metadata, a paper from its DOI', async () => {
  let page = await visit(browser.context, url('news.example', '/story?utm_source=x'), 800);
  let res = await browser.ext.send({ type: 'citeItem', tabId: await tabFor('news.example') });
  assert.ok(res.ok, res.error);
  const item = res.value;
  assert.equal(item.title, 'The Lighthouse Keepers’ Last Summer');
  assert.deepEqual(item.authors.map((a) => a.family), ['Doe', 'Roe']);
  assert.equal(item.issued, '2025-03-03');
  assert.equal(item.container, 'The Example Times');
  assert.equal(item.url, url('news.example', '/story'), 'cited without its tracking');
  await page.close();

  page = await visit(browser.context, url('journal.example', '/paper'), 800);
  res = await browser.ext.send({ type: 'citeItem', tabId: await tabFor('journal.example') });
  assert.ok(res.ok, res.error);
  assert.equal(res.value.title, 'Light and Sea: A Study', 'the publisher’s record wins');
  assert.equal(res.value.pages, '45–67');
  assert.equal(res.value.authors.length, 2);
  assert.match(doiCalls[0], /citationstyles\.csl\+json/);
  await page.close();
});

test('archive history, and a dead page offered its archived copy', async () => {
  const res = await browser.ext.send({ type: 'waybackInfo', url: 'https://example.org/page' });
  assert.ok(res.ok, res.error);
  assert.equal(res.value.versions, 6);
  assert.equal(res.value.firstAt, '2019-03-12T10:45:00Z');
  assert.equal(res.value.links.oldest, 'https://web.archive.org/web/1/https://example.org/page');

  const page = await visit(browser.context, url('dead.example', '/gone'), 2500);
  const bar = await page.evaluate(() => document.querySelector('scout-rescue')?.shadowRoot.querySelector('a')?.href ?? null);
  assert.equal(bar, 'https://web.archive.org/web/20210303000000/http://dead.example/gone');
  const receipts = (await browser.ext.panel(await tabFor('dead.example'))).receipts;
  assert.ok(receipts.some((r) => /Dead page \(404\)/.test(r.reason)));
  await page.close();
});

test('a web video’s captions become a transcript, and the viewer seeks the video', async () => {
  const page = await visit(browser.context, url('talks.example', '/talk'), 1000);
  const tabId = await tabFor('talks.example');
  const res = await browser.ext.send({ type: 'transcript', tabId });
  assert.ok(res.ok, res.error);
  assert.deepEqual(res.value.segments.map((s) => s.text), ['The light turns once every ten seconds.', 'Sailors count the flashes to know the coast.']);
  assert.equal(res.value.method, 'track');

  const id = new URL(browser.probe.url()).host;
  const viewer = await browser.context.newPage();
  await viewer.goto(`chrome-extension://${id}/src/transcript/transcript.html?tab=${tabId}&popped=1`);
  await viewer.waitForSelector('.t-line');
  assert.equal(await viewer.locator('.t-line').count(), 2);
  await viewer.fill('#search', 'flashes');
  await viewer.waitForTimeout(300);
  assert.equal(await viewer.locator('mark').count(), 1);
  const t = await browser.ext.send({ type: 'mediaTime', tabId, seek: 9 });
  assert.ok(Math.abs(t.value.t - 9) < 0.5 || t.value.t === 0, JSON.stringify(t.value));
  await viewer.close();
  await page.close();
});

test('a cookie banner no site rule knows gets “reject all”', async () => {
  const page = await visit(browser.context, url('banner.example', '/banner'), 4000);
  assert.equal(await page.evaluate(() => document.body.dataset.choice ?? null), 'reject');
  const state = (await browser.ext.panel(await tabFor('banner.example'))).tab;
  assert.match(state.consent?.cmp ?? '', /^HEURISTIC/);
  await page.close();
});
