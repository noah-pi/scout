// Tools on the page: a chip appears only when you point at something, does
// its one job, and the Tools tab sorts itself by what the page has.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { launch, startServer, visit } from './harness.js';

const rows = Array.from({ length: 6 }, (_, i) => `<tr><td>City ${i}</td><td>${1000 + i}</td></tr>`).join('');
const ARTICLE = `<!doctype html><html><head><title>Rents rise again</title>
<meta property="og:type" content="article"><meta property="og:title" content="Rents rise again">
<meta name="author" content="Jane Doe"><meta property="article:published_time" content="2026-12-01">
</head><body><h1>Rents rise again</h1><p id="p">Rents in the city rose by nine percent over the year, the fastest pace since records began.</p>
<table id="t" style="width:600px"><thead><tr><th>City</th><th>Rent</th></tr></thead><tbody>${rows}</tbody></table></body></html>`;
const PLAIN = `<!doctype html><title>Plain</title><p id="p">Some words on a page that is not an article at all, just text.</p>`;

let server, browser, page;
before(async () => {
  server = await startServer({ '/story': ARTICLE, '/plain': PLAIN });
  browser = await launch();
  await browser.context.grantPermissions(['clipboard-read', 'clipboard-write']);
});
after(async () => {
  await browser?.close();
  server?.close();
});

const chip = (p) => p.evaluate(() => {
  const bar = document.querySelector('scout-chip')?.shadowRoot?.querySelector('.chip');
  return bar && !bar.hidden ? bar.textContent : null;
});

test('nothing appears when the page loads', async () => {
  page = await visit(browser.context, `http://news.example:${server.port}/story`);
  await page.bringToFront();
  await page.waitForTimeout(800);
  assert.equal(await chip(page), null);
});

test('hovering a table for a second offers Grab table, which opens the sheet', async () => {
  await page.hover('#t td');
  await page.waitForTimeout(400);
  assert.equal(await chip(page), null, 'not before a second');
  await page.waitForTimeout(1000);
  assert.equal(await chip(page), 'Grab table');
  await page.locator('scout-chip').locator('button').click();
  await page.waitForFunction(() => document.querySelector('scout-grab')?.shadowRoot?.querySelector('.sheet'), null, { timeout: 8000 });
  const n = await page.evaluate(() => document.querySelector('scout-grab').shadowRoot.querySelectorAll('.sheet tbody tr').length);
  assert.ok(n >= 6, `the hovered table's rows are in the sheet (${n})`);
  await page.keyboard.press('Escape');
});

test('selecting text on an article offers Cite, which copies the quote with a citation', async () => {
  await page.reload();
  await page.waitForTimeout(800);
  const box = await page.locator('#p').boundingBox();
  await page.mouse.move(box.x + 2, box.y + 5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 4, box.y + 5, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  assert.equal(await chip(page), 'Cite');
  await page.locator('scout-chip').locator('button').click();
  await page.waitForFunction(() => /Copied/.test(document.querySelector('scout-chip').shadowRoot.querySelector('.chip').textContent), null, { timeout: 8000 });
  assert.match(await chip(page), /Add archived link↗ Archive/, 'the archive option names where it goes');
  // The page is http, so read what was copied from a focused extension page.
  await browser.probe.bringToFront();
  const copied = await browser.probe.evaluate(() => navigator.clipboard.readText());
  await page.bringToFront();
  assert.match(copied, /^“Rents in the city/);
  assert.match(copied, /Rents rise again/);
});

test('no Cite on a page that is not an article', async () => {
  const plain = await visit(browser.context, `http://plain.example:${server.port}/plain`);
  await plain.bringToFront();
  await plain.waitForTimeout(800);
  await plain.locator('#p').selectText();
  await plain.mouse.up();
  await plain.waitForTimeout(300);
  assert.equal(await chip(plain), null);
  await plain.close();
});

test('the switch turns every chip off', async () => {
  await page.bringToFront();
  await browser.ext.send({ type: 'saveShields', changes: { guards: { pageTools: false } } });
  await page.waitForTimeout(300);
  await page.mouse.move(0, 0);
  await page.hover('#t td');
  await page.waitForTimeout(1400);
  assert.equal(await chip(page), null);
  await browser.ext.send({ type: 'saveShields', changes: { guards: {} } });
});

test('a link that carries tracking offers Copy clean link; a clean one offers nothing', async () => {
  await page.bringToFront();
  await page.evaluate(() => document.getElementById('p').insertAdjacentHTML('afterend', '<p><a id="clean" href="https://shop.example/item?id=7">A clean link</a></p><p><a id="tracked" href="https://shop.example/item?id=7&utm_source=mail&fbclid=abc">A tracked link</a></p>'));
  await page.hover('#clean');
  await page.waitForTimeout(1500);
  assert.equal(await chip(page), null, 'a clean link is left alone');
  await page.hover('#tracked');
  await page.waitForTimeout(1500);
  assert.equal(await chip(page), 'Copy clean link');
  await page.locator('scout-chip').locator('button').click();
  await page.waitForTimeout(200);
  assert.equal(await chip(page), 'Copied, without the tracking');
  await page.evaluate(() => document.body.append(Object.assign(document.createElement('input'), { id: 'paste' })));
  await page.focus('#paste');
  await page.keyboard.press('Control+V');
  assert.equal(await page.inputValue('#paste'), 'https://shop.example/item?id=7');
  await page.waitForTimeout(1900);
});

test('All tools says what doesn’t fit the page, and why', async () => {
  await page.bringToFront();
  const p = browser.probe;
  await p.reload();
  await p.waitForTimeout(2500);
  const misfits = await p.evaluate(() => [...document.querySelectorAll('.tool.misfit')].map((b) => b.id));
  assert.deepEqual(misfits.sort(), ['clean-copy', 'free-copy', 'transcript-open', 'video-save'], 'an article at a clean address, with no video, that is no paper');
  await p.click('[data-view="tools"]');
  await p.hover('#clean-copy');
  assert.match(await p.textContent('#hint'), /already clean/);
  // Pressed anyway, it copies nothing and says so.
  await p.click('#clean-copy');
  await p.waitForFunction(() => /already clean/.test(document.getElementById('research-tool-status').textContent));
});
