// Daily Rothko: a new tab is a plaster-white page with one painting, a different one
// each time. A local server stands in for the National Gallery.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { launch, startServer } from './harness.js';

const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="700" height="900"><rect width="700" height="900" fill="#7a1f1a"/><rect x="50" y="60" width="600" height="380" fill="#d9541e"/><rect x="50" y="480" width="600" height="360" fill="#2b1113"/></svg>';
let drawing = { type: 'image/svg+xml', body: svg };
let up = true;
let browser;
let server;
before(async () => {
  server = await startServer({ '/iiif/*': () => (up ? { headers: { 'content-type': drawing.type }, body: drawing.body } : { status: 503, body: '' }) });
  browser = await launch();
  await browser.probe.evaluate((base) => chrome.storage.local.set({ rothkoBase: base }), `http://api.nga.gov:${server.port}`);
});
after(async () => {
  await browser?.close();
  server?.close();
});

async function newTab() {
  const [page] = await Promise.all([browser.context.waitForEvent('page'), browser.probe.evaluate(() => chrome.tabs.create({}).then(() => {}))]);
  return page;
}
const fetched = () => server.seen.filter((r) => r.url.startsWith('/iiif/'));
const set = (changes) => browser.probe.evaluate(async (c) => {
  const { shields } = await chrome.storage.local.get('shields');
  await chrome.runtime.sendMessage({ type: 'saveShields', changes: { everyday: { ...shields?.everyday, ...c } } });
}, changes);
async function until(check, what) {
  for (let i = 0; i < 60; i++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.fail(`never happened: ${what}`);
}

test('a new tab is one centered painting on plaster white, in dark mode too, and links to the Gallery', async () => {
  const page = await newTab();
  await page.emulateMedia({ colorScheme: 'dark' });
  const img = page.locator('#wall img');
  await img.waitFor();
  const look = await page.evaluate(() => {
    const r = document.querySelector('#wall img').getBoundingClientRect();
    return { dx: r.left + r.width / 2 - innerWidth / 2, dy: r.top + r.height / 2 - innerHeight / 2, tall: r.height / innerHeight, ratio: r.width / r.height, bg: getComputedStyle(document.documentElement).backgroundColor, text: document.body.innerText.trim(), scrolls: document.documentElement.scrollHeight > innerHeight };
  });
  assert.ok(Math.abs(look.dx) <= 1 && Math.abs(look.dy) <= 1, JSON.stringify(look));
  assert.ok(look.tall <= 0.81 && Math.abs(look.ratio - 7 / 9) < 0.01, JSON.stringify(look));
  assert.equal(look.bg, 'rgb(242, 238, 230)');
  assert.equal(look.text, '', 'nothing on the page but the painting');
  assert.equal(look.scrolls, false);
  assert.match(await page.locator('#wall a').getAttribute('href'), /^https:\/\/www\.nga\.gov\/artworks\/\d+-/);
  assert.match(await img.getAttribute('alt'), /by Mark Rothko$/);
  assert.notEqual(await page.title(), 'New Tab');
  // This one and two ahead; nothing about the browser goes along.
  await until(() => fetched().length === 3, 'two fetched ahead');
  assert.ok(fetched().every((r) => !r.headers.referer && !r.headers.cookie));
  await page.close();
});

test('a white sheet photographed behind a work is cleared, so the shadow follows the work', async () => {
  // A PNG: the page can't read pixels from a vector.
  const png = await browser.probe.evaluate(() => {
    const canvas = document.createElement('canvas');
    Object.assign(canvas, { width: 700, height: 900 });
    const ink = canvas.getContext('2d');
    ink.fillStyle = '#fafafa';
    ink.fillRect(0, 0, 700, 900);
    ink.fillStyle = '#7a1f1a';
    ink.fillRect(20, 20, 660, 860);
    return canvas.toDataURL().split(',')[1];
  });
  drawing = { type: 'image/png', body: Buffer.from(png, 'base64') };
  await browser.probe.evaluate(async () => {
    await caches.delete('rothko');
    await chrome.storage.local.remove(['rothko', 'receipts']);
  });
  server.seen.length = 0;
  const page = await newTab();
  await page.locator('#wall img').waitFor();
  const [corner, paint] = await page.evaluate(() => {
    const img = document.querySelector('#wall img');
    const c = new OffscreenCanvas(img.naturalWidth, img.naturalHeight).getContext('2d');
    c.drawImage(img, 0, 0);
    return [[5, 5], [30, 30]].map(([x, y]) => [...c.getImageData(x, y, 1, 1).data]);
  });
  assert.equal(corner[3], 0);
  assert.deepEqual(paint, [0x7a, 0x1f, 0x1a, 255]);
  assert.match(await page.locator('#wall img').evaluate((i) => getComputedStyle(i).filter), /drop-shadow/);
  await until(() => fetched().length === 3, 'two fetched ahead');
  await page.close();
});

test('tabs opened together each get their own painting, and one receipt covers the day', async () => {
  const pages = [await newTab(), await newTab(), await newTab(), await newTab()];
  for (const p of pages) await p.locator('#wall img').waitFor();
  const links = await Promise.all(pages.map((p) => p.locator('#wall a').getAttribute('href')));
  assert.equal(new Set(links).size, 4);
  await until(() => fetched().length === 7, 'five shown and two ahead');
  assert.equal(new Set(fetched().map((r) => r.url)).size, 7, 'no picture is fetched twice');
  const mine = () => browser.probe.evaluate(() => chrome.storage.local.get('receipts').then(({ receipts = [] }) => receipts.filter((r) => r.service === 'api.nga.gov')));
  await until(async () => (await mine())[0]?.reason === 'Daily Rothko: 7 paintings', 'a receipt for seven');
  assert.equal((await mine()).length, 1);
  for (const p of pages) await p.close();
});

test('with the Gallery down, paintings already kept still hang', async () => {
  up = false;
  for (let i = 0; i < 4; i++) {
    const page = await newTab();
    await page.locator('#wall img').waitFor();
    await page.close();
  }
  await browser.probe.evaluate(() => caches.delete('rothko'));
  const page = await newTab();
  await page.locator('#wall p').waitFor();
  assert.match(await page.locator('#wall p').innerText(), /couldn’t reach the National Gallery/);
  await page.close();
  up = true;
});

test('Settings can keep to the abstract years', async () => {
  await set({ rothkoEra: 'abstract' });
  const works = JSON.parse(readFileSync(new URL('../../data/rothko.json', import.meta.url)));
  for (let i = 0; i < 6; i++) {
    const page = await newTab();
    await page.locator('#wall a').waitFor();
    const id = Number(/artworks\/(\d+)/.exec(await page.locator('#wall a').getAttribute('href'))[1]);
    assert.ok(works.find((w) => w.id === id).year >= 1947);
    await page.close();
  }
});

test('switched off, a new tab is Chrome’s own, and nothing is fetched', async () => {
  await set({ rothko: false });
  const before = fetched().length;
  const page = await newTab();
  await until(async () => /^chrome:\/\/new-tab-page/.test(await browser.probe.evaluate(() => chrome.tabs.query({}).then((t) => t.at(-1).url))), 'handed to Chrome');
  assert.equal(fetched().length, before);
  await page.close();
});
