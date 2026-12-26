// "View image" on Google Images and free copies of papers, against local
// stand-ins shaped like Google's opened-picture panel and OpenAlex's records.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { launch, startServer, visit } from './harness.js';

const PIC = '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"><rect width="1600" height="900" fill="teal"/></svg>';
const TBN = 'https://encrypted-tbn0.gstatic.com/images?q=tbn:';
const GRID = `<div id="grid">${[1, 2, 3].map((n) => `<h3><a href="/imgres?imgurl=http%3A%2F%2Fphotos.example%2Ffull${n}.jpg&imgrefurl=http%3A%2F%2Fphotos.example%2Fpage${n}&w=4000&h=3000"><img src="data:image/svg+xml,x" width="200" height="150"></a></h3>`).join('')}</div>`;
const images = (port) => `<!doctype html><title>q - Google Search</title><style>body{margin:0} #panel{position:fixed;right:0;top:60px;width:500px}</style>${GRID}
<div id="panel"><div data-sci="1" aria-hidden="false"><div style="position:relative"><a id="big" href="http://photos.example/page2"><img id="pic" src="${TBN}2" width="480" height="270"></a></div><a href="http://photos.example/page2">Visit</a></div></div>
<script>window.load = () => { pic.src = 'http://photos.example:${port}/real.svg' }; window.next = () => { big.href = 'http://photos.example/page3'; pic.src = '${TBN}3' };</script>`;
const PAPER = (doi) => `<!doctype html><title>Paper</title><meta name="citation_title" content="On Lighthouses"><meta name="citation_doi" content="${doi}"><h1 id="t">On Lighthouses</h1><p>Abstract. Access through your institution.</p>`;
const record = { best_oa_location: { is_oa: true, pdf_url: 'https://arxiv.org/pdf/2612.00001', landing_page_url: 'https://arxiv.org/abs/2612.00001', source: { display_name: 'arXiv' }, version: 'acceptedVersion', license: 'cc-by' }, locations: [], open_access: { is_oa: true } };

let server, browser, port;
before(async () => {
  server = await startServer({
    '/search*': () => ({ headers: { 'content-type': 'text/html' }, body: images(port) }),
    '/real.svg': () => ({ headers: { 'content-type': 'image/svg+xml' }, body: PIC }),
    '/paper': PAPER('10.5555/free.1'),
    '/closed': PAPER('10.5555/closed.1'),
    '/plain': '<!doctype html><title>Plain</title><h1 id="t">Not a paper</h1>',
    '/works/doi:10.5555/free.1*': () => ({ headers: { 'content-type': 'application/json' }, body: JSON.stringify(record) }),
    '/works/doi:10.5555/closed.1*': () => ({ headers: { 'content-type': 'application/json' }, body: JSON.stringify({ best_oa_location: null, locations: [], open_access: { is_oa: false } }) }),
  });
  port = server.port;
  browser = await launch();
  await browser.probe.evaluate((base) => chrome.storage.local.set({ openAlexBase: base }), `http://127.0.0.1:${port}`);
});
after(async () => {
  await browser?.close();
  server?.close();
});

const button = (page) => page.evaluate(() => [...document.querySelectorAll('.scout-view-image')].map((b) => [b.href, b.textContent, b.rel]));
const set = (everyday) => browser.ext.send({ type: 'saveShields', changes: { everyday } });
const asked = () => server.seen.filter((r) => r.url.startsWith('/works/'));

test('View image: the original while Google shows its small copy, then the loaded file, then the next picture', async () => {
  const page = await visit(browser.context, `http://www.google.com:${port}/search?q=lighthouse&udm=2`, 1500);
  assert.deepEqual(await button(page), [['http://photos.example/full2.jpg', 'View image · 4000 × 3000', 'noopener noreferrer']]);
  await page.evaluate(() => window.load());
  await page.waitForTimeout(900);
  assert.deepEqual((await button(page)).map((b) => b.slice(0, 2)), [[`http://photos.example:${port}/real.svg`, 'View image · 1600 × 900']]);
  const at = await page.evaluate(() => [document.querySelector('.scout-view-image'), pic].map((n) => n.getBoundingClientRect()).map((r) => [Math.round(r.left), Math.round(r.top)]));
  assert.deepEqual(at[0], [at[1][0] + 12, at[1][1] + 12], 'on the picture');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/images.png` });
  await page.evaluate(() => window.next());
  await page.waitForTimeout(700);
  assert.deepEqual((await button(page)).map((b) => b[0]), ['http://photos.example/full3.jpg']);
  await set({ viewImage: false });
  await page.waitForTimeout(700);
  assert.deepEqual(await button(page), []);
  await set({ viewImage: true });
  await page.close();
  const web = await visit(browser.context, `http://www.google.com:${port}/search?q=lighthouse`, 1200);
  assert.deepEqual(await button(web), [], 'only on image results');
  await web.close();
});

const chip = (p) => p.evaluate(() => {
  const bar = document.querySelector('scout-chip')?.shadowRoot?.querySelector('.chip');
  return bar && !bar.hidden ? bar.textContent : null;
});

test('a paper: nothing is sent until you ask, then the free copy, where it is and a receipt', async () => {
  const page = await visit(browser.context, `http://journal.example:${port}/paper`, 2500);
  await page.bringToFront();
  assert.equal(await chip(page), null);
  assert.equal(asked().length, 0);
  await page.hover('#t');
  await page.waitForTimeout(1300);
  assert.equal(await chip(page), 'Find free copy↗ OpenAlex');
  assert.equal(asked().length, 0, 'pointing sends nothing');
  await page.locator('scout-chip').locator('button').click();
  await page.waitForTimeout(700);
  assert.equal(await chip(page), 'Free PDF↗ arXiv');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/paper.png` });
  const [req] = asked();
  assert.equal(req.headers.cookie, undefined);
  assert.ok(!/mail|@|key/i.test(req.url), 'no address or key goes along');
  const { receipts } = await browser.probe.evaluate(() => chrome.storage.local.get('receipts'));
  assert.ok(receipts.some((r) => r.sent === 'the DOI 10.5555/free.1' && r.page === 'journal.example'));
  await page.close();
});

test('no free copy says so, and a page that is no paper offers nothing', async () => {
  let page = await visit(browser.context, `http://journal.example:${port}/closed`, 800);
  await page.bringToFront();
  await page.hover('#t');
  await page.waitForTimeout(1300);
  await page.locator('scout-chip').locator('button').click();
  await page.waitForTimeout(600);
  assert.equal(await chip(page), 'No free copy that OpenAlex knows of');
  await page.close();
  page = await visit(browser.context, `http://plain.example:${port}/plain`, 800);
  await page.bringToFront();
  await page.hover('#t');
  await page.waitForTimeout(1400);
  assert.equal(await chip(page), null);
  await page.close();
});

test('switched on, a free copy shows by itself, and only when there is one', async () => {
  await set({ paperAuto: true });
  let page = await visit(browser.context, `http://journal.example:${port}/paper`, 2500);
  assert.equal(await chip(page), 'Free PDF↗ arXiv');
  await page.keyboard.press('Escape');
  assert.equal(await chip(page), null, 'Esc puts it away');
  await page.close();
  page = await visit(browser.context, `http://journal.example:${port}/closed`, 2500);
  assert.equal(await chip(page), null);
  await page.close();
  await set({ paperAuto: false });
});

test('the panel’s Find a free copy', async () => {
  const page = await visit(browser.context, `http://journal.example:${port}/paper`, 800);
  const tabId = await browser.probe.evaluate(async () => (await chrome.tabs.query({})).find((t) => t.url.includes('/paper')).id);
  const panel = await browser.context.newPage();
  await panel.goto(`${browser.probe.url().split('?')[0]}?tab=${tabId}`);
  await page.bringToFront();
  await panel.waitForTimeout(800);
  await panel.evaluate(() => document.getElementById('free-copy').click());
  await panel.waitForTimeout(1200);
  assert.match(await panel.evaluate(() => document.getElementById('paper-card').textContent), /^Free at arXivAccepted manuscript, after peer review · CC BYOpen PDF/);
  if (process.env.SHOTS) await panel.screenshot({ path: `${process.env.SHOTS}/paperpanel.png` });
  await panel.close();
  await page.close();
});
