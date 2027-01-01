// The table grabber, "What it's built with", the color picker, the font
// finder and the Times bylines, against local fixtures.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { launch, startServer, visit } from './harness.js';

let server, browser, port;
const url = (host, path) => `http://${host}:${port}${path}`;
const html = (body, headers = {}) => ({ headers: { 'content-type': 'text/html; charset=utf-8', ...headers }, body });
const tabFor = async (host) => Number(Object.entries(await browser.ext.session()).filter(([k, v]) => k.startsWith('tab:') && v?.host === host).at(-1)?.[0].slice(4));

const TABLE = (page) => `<!doctype html><title>Lighthouses</title><style>td,th{padding:6px}</style><h1>Lighthouses</h1>
  <table id="t"><thead><tr><th>Name</th><th>Height</th><th>Lit</th></tr></thead><tbody>
  ${page === 1 ? '<tr><td><a href="/l/1">Cape Henry</a><sup class="reference">[1]</sup></td><td>50 m</td><td rowspan="2">1792</td></tr><tr><td><a href="/l/2">Assateague, "the tall"</a></td><td>43 m</td></tr>' : '<tr><td><a href="/l/3">Montauk</a></td><td>34 m</td><td>1796</td></tr><tr><td><a href="/l/4">=1+1</a></td><td>-2 m</td><td>1800</td></tr>'}
  </tbody></table>${page === 1 ? '<a rel="next" href="/lights?page=2">Next</a>' : ''}`;

const CARDS = `<!doctype html><title>Books</title><nav><ul><li><a href="/a">A</a></li><li><a href="/b">B</a></li><li><a href="/c">C</a></li></ul></nav>
  <div class="grid">${['Dune|$9.99', 'Emma|$7.50', 'Ulysses|$12.00', 'Beloved|$11.25'].map((s, i) => `<div class="card ${i ? '' : 'featured'}"><a href="/book/${i}"><h3 class="book-title">${s.split('|')[0]}</h3></a><span class="price">${s.split('|')[1]}</span><button>Add</button></div>`).join('')}</div>`;

const SHOP = (name) => `<!doctype html><html><head><title>${name}</title><meta name="generator" content="WordPress 6.4.2">
  <meta name="google-site-verification" content="abcdefghijklmnopqrstuvwxyz0123456789ABCD">
  <script src="/wp-content/plugins/woocommerce/assets/js/frontend/woocommerce.min.js"></script><script src="/js/jquery-3.6.0.min.js"></script><script>window.Stripe = function () {}; window.React = { version: '18.2.0' };</script>
  <script type="application/ld+json">{"@type":"Product","name":"Bag"}</script></head>
  <body><p>New this week.</p><p id="Shopify">not a script</p><button>Add to cart</button></body></html>`;

const FONTS = `<!doctype html><title>Type</title><style>@font-face{font-family:"Ledger Face";src:url(/face.woff2)} p{font:italic 600 20px/30px "No Such Face","Liberation Serif","DejaVu Serif",serif;color:rgb(12,34,56)}</style><p id="p">The quick brown fox</p>`;

const FRONT = `<!doctype html><title>The New York Times</title><body><nav><a href="/2026/12/23/us/nav-story.html"><p>A story in the menu bar here</p></a></nav>
  <section><div class="story"><a href="/2026/12/23/us/one.html"><div><p class="indicate-hover">Storm Closes Every Bridge in the City</p></div><p class="summary">Crews worked through the night to reopen the crossings.</p></a><p class="t">5 min read</p></div>
  <div class="story"><a href="/2026/12/23/arts/two.html"><h3>A Painter Returns to the Sea</h3></a></div>
  <div class="story"><a href="/2026/12/23/arts/signed.html"><h3>An Essay That Keeps Its Name</h3></a><p>By Ann Author</p></div></section></body>`;
const story = (by) => html(`<!doctype html><html><head><title>S</title><meta data-rh="true" name="byl" content="${by}"></head><body>x</body></html>`);

before(async () => {
  const lights = (req) => html(TABLE(/page=2/.test(req.url) ? 2 : 1));
  server = await startServer({
    '/lights': lights,
    '/books': CARDS,
    // Three unlike sections around a long article, with the table far below.
    '/releases': () => html(`<main>
      <div><h1>Releases</h1><p>About these releases.</p></div>
      <div>${'<p>A long paragraph of prose about how releases are scheduled and supported over time.</p>'.repeat(30)}</div>
      <div><h2>All of them</h2><table id="r"><tr><th>Version</th><th>Status</th></tr>${[1, 2, 3, 4, 5, 6].map((n) => `<tr><td>v${n}</td><td>Old ${n}</td></tr>`).join('')}</table></div></main>`),
    '/shop-a': () => html(SHOP('Alpha Bags'), { server: 'nginx/1.25.3', 'set-cookie': 'woocommerce_items_in_cart=1; HttpOnly' }),
    '/shop-b': () => html(SHOP('Beta Totes'), { server: 'nginx/1.25.3' }),
    '/fonts': FONTS,
    '/face.woff2': () => ({ status: 404, body: '' }),
    '/save/*': (req) => ({ status: 302, headers: { location: `/web/20261223120000/${req.url.slice(6)}` }, body: '' }),
    '/web/*': 'archived',
    '/rss/HomePage.xml': () => ({ headers: { 'content-type': 'text/xml' }, body: '<rss xmlns:dc="x"><channel><item><link>https://www.nytimes.com/2026/12/23/us/one.html</link><dc:creator>Jane Doe and John Roe</dc:creator></item></channel></rss>' }),
    '/2026/12/23/arts/two.html': () => story('By Zadie Q. Brush'),
    '/2026/12/23/arts/signed.html': () => story('By Ann Author'),
  });
  port = server.port;
  browser = await launch();
  await browser.probe.evaluate((base) => chrome.storage.local.set({ archiveBase: base, nytBase: base }), `http://127.0.0.1:${port}`);
});
after(async () => {
  await browser?.close();
  server?.close();
});

const sheetRows = (page) => page.evaluate(() => {
  const r = document.querySelector('scout-grab')?.shadowRoot;
  return { head: [...r.querySelectorAll('th input')].map((i) => i.value), rows: [...r.querySelectorAll('tbody tr')].map((t) => [...t.children].map((c) => c.textContent)), status: r.querySelector('.status').textContent };
});

test('a table: headers, spanning cells, links, the next page, and a CSV with its source', async () => {
  const page = await visit(browser.context, url('lights.example', '/lights'), 800);
  const tabId = await tabFor('lights.example');
  assert.ok((await browser.ext.send({ type: 'grabStart', tabId })).ok);
  await page.locator('#t td').first().hover();
  await page.locator('#t td').first().click();
  let s = await sheetRows(page);
  assert.deepEqual(s.head, ['Name', 'Name link', 'Height', 'Lit']);
  assert.deepEqual(s.rows, [['Cape Henry', url('lights.example', '/l/1'), '50 m', '1792'], ['Assateague, "the tall"', url('lights.example', '/l/2'), '43 m', '1792']]);
  await page.getByRole('button', { name: 'Get next pages' }).click();
  await page.waitForTimeout(1500);
  s = await sheetRows(page);
  assert.equal(s.rows.length, 4, s.status);
  assert.equal(s.rows[2][0], 'Montauk');

  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/grab.png` });
  await page.getByRole('button', { name: 'Leave out Name link' }).click();
  await page.getByRole('button', { name: 'Save CSV' }).click();
  await page.waitForTimeout(2500);
  s = await sheetRows(page);
  assert.match(s.status, /^Saved to Downloads\/Scout tables\/lights\.example Lighthouses \d{4}-\d\d-\d\d\.csv\.$/);
  const [item] = await browser.probe.evaluate(() => chrome.downloads.search({ orderBy: ['-startTime'], limit: 1 }));
  const lines = readFileSync(item.filename, 'utf8').split('\r\n');
  assert.equal(lines[0], '\ufeffName,Height,Lit,Source,Captured,Archived copy');
  assert.match(lines[1], new RegExp(`^Cape Henry,50 m,1792,${url('lights.example', '/lights')},\\d{4}-.*Z,https?://127\\.0\\.0\\.1:${port}/web/20261223120000/`));
  assert.match(lines[2], /^"Assateague, ""the tall""",43 m/);
  assert.match(lines[4], /^'=1\+1,-2 m,1800,.*page=2/);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('scout-grab').count(), 0);
  await page.close();
});

test('a list of cards becomes columns, and the menu is not mistaken for one', async () => {
  const page = await visit(browser.context, url('books.example', '/books'), 800);
  await browser.ext.send({ type: 'grabStart', tabId: await tabFor('books.example') });
  await page.keyboard.press('Enter'); // the best list on the page, before pointing
  const s = await sheetRows(page);
  assert.equal(s.rows.length, 4);
  assert.deepEqual(s.head, ['Link', 'Title', 'Price']);
  assert.deepEqual(s.rows[1], [url('books.example', '/book/1'), 'Emma', '$7.50']);
  await page.close();
});

test('a real table wins over the page around it, pointed at or not', async () => {
  const page = await visit(browser.context, url('releases.example', '/releases'), 800);
  const tabId = await tabFor('releases.example');
  await browser.ext.send({ type: 'grabStart', tabId });
  await page.keyboard.press('Enter'); // it's far below the fold
  let s = await sheetRows(page);
  assert.deepEqual([s.head, s.rows.length], [['Version', 'Status'], 6]);
  await page.keyboard.press('Escape');
  await browser.ext.send({ type: 'grabStart', tabId });
  await page.locator('#r td').nth(4).click();
  s = await sheetRows(page);
  assert.deepEqual([s.head, s.rows.length], [['Version', 'Status'], 6]);
  await page.close();
});

test('what a site is built with, and the shop it shares IDs with', async () => {
  let page = await visit(browser.context, url('alpha-bags.shop', '/shop-a'), 4000);
  let res = await browser.ext.send({ type: 'techScan', tabId: await tabFor('alpha-bags.shop') });
  assert.ok(res.ok, res.error);
  const all = res.value.groups.flatMap((g) => g.items);
  const get = (n) => all.find((i) => i.name === n);
  assert.equal(get('WordPress')?.version, '6.4.2');
  assert.equal(get('Nginx')?.version, '1.25.3', 'from the response header');
  assert.equal(get('React')?.version, '18.2.0', 'from a JavaScript global');
  assert.ok(get('WooCommerce'));
  assert.equal(get('Shopify'), undefined, 'an element named Shopify is not Shopify');
  assert.deepEqual(res.value.siblings, []);
  await page.close();

  page = await visit(browser.context, url('beta-totes.shop', '/shop-b'), 4500);
  const tabId = await tabFor('beta-totes.shop');
  const flags = (await browser.ext.panel(tabId)).tab.flags;
  assert.ok(flags.some((f) => f.kind === 'shop:twin' && /alpha-bags\.shop/.test(f.text)), JSON.stringify(flags));
  res = await browser.ext.send({ type: 'techScan', tabId });
  assert.equal(res.value.siblings[0].domain, 'alpha-bags.shop');
  assert.ok(res.value.siblings[0].sameParts >= 6);
  await page.close();
});

test('the panel: the stack card, and a picked color in every format', async () => {
  const page = await visit(browser.context, url('alpha-bags.shop', '/shop-a'), 1500);
  const tabId = await tabFor('alpha-bags.shop');
  const id = new URL(browser.probe.url()).host;
  const panel = await browser.context.newPage();
  await panel.addInitScript((t) => {
    const query = chrome.tabs.query.bind(chrome.tabs);
    chrome.tabs.query = async (q) => (q.active ? [await chrome.tabs.get(t)] : query(q));
    window.EyeDropper = class { open = async () => ({ sRGBHex: '#1A73E8' }); };
  }, tabId);
  await panel.goto(`chrome-extension://${id}/src/sidepanel/panel.html`);
  await panel.click('#seat-understand');
  await panel.waitForSelector('#tech-card:not([hidden])');
  await panel.waitForTimeout(500);
  assert.match(await panel.textContent('#tech-card'), /WordPress6\.4\.2/);
  await panel.click('#dock [data-view="design"]');
  await panel.click('#color-pick');
  await panel.waitForSelector('#color-card:not([hidden])');
  assert.match(await panel.textContent('#color-card'), /#1a73e8.*rgb\(26, 115, 232\).*hsl\(214, 82%, 51%\).*oklch/);
  assert.deepEqual((await panel.evaluate(() => chrome.storage.local.get('colors'))).colors, ['#1a73e8']);
  if (process.env.SHOTS) await panel.setViewportSize({ width: 400, height: 1100 }), await panel.screenshot({ path: `${process.env.SHOTS}/panel.png` });
  await panel.close();
  await page.close();
});

test('the instruments: the last picture, the last color, the week, and who a tool contacts', async () => {
  const p = browser.probe;
  const page = await visit(browser.context, url('type.example', '/fonts'), 800);
  await p.evaluate(async () => {
    const { putClip } = await import('/src/shared/clipstore.js');
    const c = new OffscreenCanvas(900, 3000);
    Object.assign(c.getContext('2d'), { fillStyle: '#c00' }).fillRect(0, 0, 900, 3000);
    await putClip({ blob: await c.convertToBlob(), kind: 'image', url: '', title: '' });
    await putClip({ blob: new Blob(['x']), kind: 'pdf', url: '', title: '' });
    const day = (n) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
    await chrome.storage.local.set({ colors: ['#ffee00', '#000000'], history: { [day(0)]: { blocked: { trackers: 3, ads: 1 } }, [day(6)]: { blocked: { trackers: 8 } }, [day(9)]: { blocked: { trackers: 99 } } } });
  });
  await p.reload();
  await p.waitForFunction(() => !document.getElementById('last-shot').hidden);
  const seen = await p.evaluate(() => {
    const $ = (id) => document.getElementById(id);
    return {
      pixel: [...$('last-shot').getContext('2d').getImageData(5, 5, 1, 1).data],
      swatch: [$('swatch').style.background, $('swatch').style.color],
      week: [$('week').dataset.says, ...[...$('week').querySelectorAll('i')].map((i) => i.style.height)],
      offScreen: $('seats').scrollHeight > $('seats').clientHeight,
    };
  });
  assert.deepEqual(seen.pixel, [204, 0, 0, 255], 'the newest picture, past a newer PDF');
  assert.deepEqual(seen.swatch, ['rgb(255, 238, 0)', 'rgb(20, 24, 26)'], 'a dark icon on a light color');
  assert.deepEqual(seen.week, ['12 trackers and ads stopped in seven days', '100%', '7%', '7%', '7%', '7%', '7%', '50%']);
  assert.equal(seen.offScreen, false, 'every tile is in view');
  // Pointing, or tabbing, to a tile says what it is and what it sends.
  const said = () => p.evaluate(() => (document.getElementById('point').hidden ? '' : document.getElementById('point').innerText.replace(/\s+/g, ' ')));
  await p.hover('#seat-keep');
  assert.match(await said(), /^Save evidence .*Sends: A hash to DigiCert$/);
  await p.hover('#seat-understand');
  assert.match(await said(), /^What it’s built with/);
  assert.doesNotMatch(await said(), /Sends/);
  await p.mouse.move(2, 2);
  assert.equal(await said(), '');
  await p.focus('#dial');
  await p.keyboard.press('Tab');
  assert.notEqual(await said(), '');
  await page.close();
});

test('the font finder names the face that was drawn', async () => {
  const page = await visit(browser.context, url('type.example', '/fonts'), 800);
  await browser.ext.send({ type: 'fontStart', tabId: await tabFor('type.example') });
  await page.hover('#p');
  const tip = await page.evaluate(() => document.querySelector('scout-font').shadowRoot.querySelector('.tip').textContent);
  assert.match(tip, /20px · 600 Semibold italic/);
  assert.doesNotMatch(tip, /No Such Face/);
  await page.click('#p');
  const card = await page.evaluate(() => document.querySelector('scout-font').shadowRoot.querySelector('.card').textContent);
  assert.match(card, /Line height30px \(1\.50\)/);
  assert.match(card, /#0c2238/);
  assert.match(card, /Asked forNo Such Face, Liberation Serif/);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/font.png` });
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('scout-font').count(), 0);
  // The panel's type tile shows it, as letters the page itself drew.
  const { lastFont } = await browser.probe.evaluate(() => chrome.storage.local.get('lastFont'));
  assert.match(card, new RegExp(`^${lastFont.name}`));
  assert.match(lastFont.glyphs, /^data:image\/png;base64,/);
  await browser.probe.waitForFunction((name) => document.querySelector('#specimen .drawn') && document.querySelector('#specimen small').textContent === name, lastFont.name);
  await page.close();
});

test('Times front page: bylines from the feed and from the story, none doubled', async () => {
  // Chrome insists on https for this name, so the page is handed over directly.
  await browser.context.route('https://www.nytimes.com/**', (route) => route.fulfill({ contentType: 'text/html', body: new URL(route.request().url()).pathname === '/' ? FRONT : '' }));
  const page = await visit(browser.context, 'https://www.nytimes.com/', 3500);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/nyt.png` });
  const lines = await page.evaluate(() => [...document.querySelectorAll('.scout-byline')].map((n) => [n.previousElementSibling?.textContent, n.textContent]));
  assert.deepEqual(lines, [['Storm Closes Every Bridge in the City', 'Jane Doe and John Roe'], ['A Painter Returns to the Sea', 'Zadie Q. Brush']]);
  // Another extension signs a story after Scout has: Scout's line steps aside.
  await page.evaluate(() => {
    const other = document.createElement('p');
    other.textContent = 'Zadie Q. Brush';
    document.querySelector('a[href*="two.html"]').append(other);
  });
  await page.waitForTimeout(900);
  assert.deepEqual(await page.locator('.scout-byline').allTextContents(), ['Jane Doe and John Roe']);
  assert.ok(!server.seen.some((r) => r.url === '/2026/12/23/us/one.html'), 'the feed’s story was not fetched');
  assert.equal(server.seen.find((r) => r.url === '/2026/12/23/arts/two.html').headers.cookie, undefined);
  await browser.probe.evaluate(async () => {
    const { shields = {} } = await chrome.storage.local.get('shields');
    await chrome.storage.local.set({ shields: { ...shields, everyday: { ...shields.everyday, nytHideTimes: true, bylines: false } } });
  });
  await page.waitForTimeout(900);
  assert.equal(await page.locator('.scout-byline').count(), 0);
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.t')).display), 'none');
  await page.close();
});
