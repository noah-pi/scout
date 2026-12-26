// Sponsored listings hidden on Amazon, bylines on other front pages, and the
// line under a "best of" headline, on pages shaped like the real ones.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { launch, startServer, visit } from './harness.js';

const card = (id, inner, cls = '') => `<div id="${id}" class="s-result-item ${cls}" data-asin="B0${id}" data-component-type="s-search-result"><h2><a href="/dp/B0${id}">Desk lamp ${id}</a></h2>${inner}<p>$20</p></div>`;
const AD = '<span class="puis-label-popover-default"><span>Sponsored</span></span>';
const search = (slots) => `<!doctype html><title>Amazon.com : desk lamp</title><style>.s-main-slot{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}.s-result-item{border:1px solid #ccc;padding:8px}</style><div id="nav-main">Menu</div><div id="search"><div class="s-main-slot">${slots}</div></div>`;
const PAGER = '<div id="pager" class="s-result-item s-widget"><div class="s-pagination-container">1 2 3</div><a href="/sspa/click?x=1">ad</a></div>';
const SEARCH = search(`
  <div id="banner" class="s-result-item s-widget AdHolder"><a href="https://aax-us-iad.amazon.com/x/c/1">Glow Co</a></div>
  ${card('ad1', AD, 'AdHolder')}${card('real1', '')}${card('ad2', '<a href="/sspa/click?ie=UTF8">see</a>')}${card('ad3', '<i> Gesponsert </i>')}${card('real2', '<p>Not sponsored by anyone</p>')}
  <div id="allads" class="s-result-item s-widget"><h2>Highly rated</h2><div data-asin="C1"><a href="/sspa/click?1">x</a></div><div data-asin="C2"><a href="/sspa/click?2">y</a></div></div>
  <div id="mixed" class="s-result-item s-widget"><h2>Picks</h2><div data-asin="C3"><a href="/sspa/click?3">x</a></div><div data-asin="C4"><a href="/dp/C4">y</a></div></div>
  ${PAGER}`);
const ONLY_ADS = search(`${card('ad1', AD, 'AdHolder')}${card('ad2', AD, 'AdHolder')}`);
const CHANGED = search(Array.from({ length: 20 }, (_, i) => card(`x${i}`, i ? '<i class="AdHolder"></i>' : '')).join(''));
const PRODUCT = `<!doctype html><title>Lamp</title><div id="centerCol"><h1 id="productTitle">Desk lamp</h1></div>
  <div id="sp_detail"><h2>Products related to this item</h2><span class="sp_desktop_sponsored_label">Sponsored</span></div>
  <div id="sims-sponsoredProducts2_feature_div_0"><h2>More like this</h2></div>
  <div id="bought" class="a-carousel-container"><div data-asin="D1"><a href="/dp/D1">Bulb</a></div></div><div id="customerReviews">Good.</div>`;

const head = (n, slug, extra = '') => `<div class="card"><h3 id="h${n}"><a href="/news/2026/12/23/${slug}">A long enough headline, number ${n}</a></h3><time>2h ago</time>${extra}</div>`;
const FRONT = `<!doctype html><title>News</title><style>body{font:16px serif;color:#111}time{font:12px "DejaVu Sans"}</style><main>
  ${head(1, 'one')}${head(2, 'two')}${head(3, 'signed', '<p>By Ann Author</p>')}${head(4, 'desk')}${head(5, 'opinion', '<span>Zadie Brush</span>')}${head(6, 'gone')}</main>`;
const story = (author) => `<!doctype html><head><script type="application/ld+json">${JSON.stringify({ '@type': 'NewsArticle', author })}</script></head><body>x</body>`;
const P = (name) => ({ '@type': 'Person', name });

const BEST = (title) => `<!doctype html><title>${title}</title><nav><a href="https://other.example/nav">Nav</a></nav><main><article><h1>${title}</h1><p>We tried them.</p>
  <a href="https://www.amazon.com/dp/B1?tag=r-20">Lamp A</a> <a href="https://www.amazon.com/dp/B1?tag=r-20">Buy</a>
  <a href="https://go.skimresources.com/?id=1&url=b">Lamp B</a> <a rel="sponsored nofollow" href="https://shop.example/c">Lamp C</a>
  <a href="https://maker.example/d">Lamp D</a></article><aside><a href="https://elsewhere.example/">Else</a></aside></main>
  <script>setTimeout(() => document.querySelector('article').insertAdjacentHTML('beforeend', '<a href="https://amzn.to/later">Lamp E</a>'), 1500)</script>`;

let server, browser, port;
const url = (host, path) => `http://${host}:${port}${path}`;
before(async () => {
  server = await startServer({
    '/s': (req) => ({ headers: { 'content-type': 'text/html; charset=utf-8' }, body: /only/.test(req.url) ? ONLY_ADS : /changed/.test(req.url) ? CHANGED : SEARCH }),
    '/Desk-Lamp/dp/B0': PRODUCT,
    '/': FRONT,
    '/news/2026/12/23/one': story([P('Jane Doe'), P('John Roe')]),
    '/news/2026/12/23/two': '<!doctype html><head><meta name="author" content="Lee Poe"></head>',
    '/news/2026/12/23/signed': story([P('Ann Author')]),
    '/news/2026/12/23/desk': story([{ '@type': 'Organization', name: 'Al Jazeera' }]),
    '/news/2026/12/23/opinion': story([P('Zadie Brush')]),
    '/best': BEST('The 5 Best Desk Lamps of 2026'),
    '/plain': BEST('City council buys desk lamps'),
  });
  port = server.port;
  browser = await launch();
});
after(async () => {
  await browser?.close();
  server?.close();
});

const shot = (page, name) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
const hidden = (page) => page.evaluate(() => [...document.body.querySelectorAll('[id]')].filter((n) => !/^autoconsent/.test(n.id) && getComputedStyle(n).display === 'none').map((n) => n.id));
const shields = (changes) => browser.ext.send({ type: 'saveShields', changes });

test('Amazon search: ads go, real results and mixed carousels stay, and it is counted', async () => {
  const page = await visit(browser.context, url('www.amazon.sg', '/s?k=desk+lamp'), 2500);
  await shot(page, 'amazon');
  assert.deepEqual(await hidden(page), ['banner', 'ad1', 'ad2', 'ad3', 'allads']);
  assert.equal((await browser.ext.tabState()).calm.hidden.sponsored, 5);
  // An ad that arrives later goes too; one that turns out real comes back.
  await page.evaluate(() => {
    const late = document.getElementById('ad1').cloneNode(true);
    late.id = 'late';
    late.removeAttribute('data-scout-sponsored');
    document.querySelector('.s-main-slot').append(late);
    document.querySelector('#ad2 a[href*="sspa"]').remove();
  });
  await page.waitForTimeout(300);
  assert.deepEqual(await hidden(page), ['banner', 'ad1', 'ad3', 'allads', 'late']);
  await page.close();
});

test('Amazon search Scout can’t read: nothing is hidden', async () => {
  for (const q of ['only', 'changed']) {
    const page = await visit(browser.context, url('www.amazon.sg', `/s?k=${q}`), 1200);
    assert.deepEqual(await hidden(page), [], q);
    await page.close();
  }
});

test('Amazon product page: the sponsored strip goes, the page stays', async () => {
  const page = await visit(browser.context, url('www.amazon.sg', '/Desk-Lamp/dp/B0'), 1200);
  assert.deepEqual(await hidden(page), ['sp_detail', 'sims-sponsoredProducts2_feature_div_0']);
  await page.close();
});

test('the switch turns it off', async () => {
  await shields({ calm: { sponsored: false } });
  const page = await visit(browser.context, url('www.amazon.sg', '/s?k=desk+lamp'), 1200);
  assert.deepEqual(await hidden(page), []);
  await page.close();
  await shields({ calm: {} });
});

test('another front page: names under headlines that had none, never twice', async () => {
  const page = await visit(browser.context, url('www.aljazeera.com', '/'), 3500);
  await shot(page, 'front');
  const lines = await page.evaluate(() => [...document.querySelectorAll('.scout-byline')].map((n) => [n.previousElementSibling.id, n.textContent]));
  assert.deepEqual(lines, [['h1', 'Jane Doe and John Roe'], ['h2', 'Lee Poe']]);
  assert.match(await page.evaluate(() => getComputedStyle(document.querySelector('.scout-byline')).fontFamily), /DejaVu Sans/);
  assert.equal(server.seen.find((r) => r.url === '/news/2026/12/23/one').headers.cookie, undefined);
  assert.equal((await browser.ext.tabState()).bylines, 2);
  const n = server.seen.length;
  await page.reload();
  await page.waitForTimeout(2500);
  assert.equal(await page.locator('.scout-byline').count(), 2);
  assert.ok(!server.seen.slice(n).some((r) => /\/(one|two|signed|desk)$/.test(r.url)), server.seen.slice(n).map((r) => r.url).join(' '));
  await page.close();
});

test('a “best of” page says how many links pay, and keeps count; a news story doesn’t', async () => {
  let page = await visit(browser.context, url('reviews.example', '/best'), 1200);
  assert.equal(await page.textContent('h1 + .scout-roundup'), '3 of 4 links pay the publisher');
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('[data-scout-aff]'), '::after').content), '"$"');
  await page.waitForTimeout(2500);
  assert.equal(await page.textContent('.scout-roundup'), '4 of 5 links pay the publisher');
  assert.equal(await page.locator('.scout-roundup').count(), 1);
  await shot(page, 'best');
  await page.close();
  page = await visit(browser.context, url('reviews.example', '/plain'), 1500);
  assert.equal(await page.locator('.scout-roundup').count(), 0);
  await page.close();
});
