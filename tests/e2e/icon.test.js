// The toolbar icon follows Chrome's light or dark mode, as Chrome's own icons do.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { launch, startServer, visit } from './harness.js';

let browser;
let server;
before(async () => {
  server = await startServer({ '/': '<!doctype html><title>Plain</title><p>Hello</p>' });
  browser = await launch();
});
after(async () => {
  await browser?.close();
  server?.close();
});

const stored = () => browser.probe.evaluate(() => chrome.storage.local.get('toolbarDark').then((r) => r.toolbarDark));

const pick = (value) => browser.probe.evaluate((v) => {
  const select = document.getElementById('icon-scheme');
  select.value = v;
  select.dispatchEvent(new Event('change'));
}, value);

test('out of the box the icon is the set for a dark toolbar', async () => {
  for (let i = 0; i < 30 && (await stored()) !== true; i++) await browser.probe.waitForTimeout(100);
  assert.equal(await stored(), true);
  assert.equal(await browser.probe.evaluate(() => document.getElementById('icon-scheme').value), 'dark');
});

test('on Automatic, a dark page switches the toolbar icon to the dark set, and back', async () => {
  await pick('auto');
  const page = await browser.context.newPage();
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto(`http://example.com:${server.port}/`);
  for (let i = 0; i < 30 && (await stored()) !== true; i++) await page.waitForTimeout(100);
  assert.equal(await stored(), true);
  await page.emulateMedia({ colorScheme: 'light' });
  for (let i = 0; i < 30 && (await stored()) !== false; i++) await page.waitForTimeout(100);
  assert.equal(await stored(), false, 'a live change is followed too');
  await page.close();
});

test('Settings can pin the icon to light or dark, and hand it back', async () => {
  await pick('dark');
  for (let i = 0; i < 30 && (await stored()) !== true; i++) await browser.probe.waitForTimeout(100);
  assert.equal(await stored(), true, 'pinned dark on a light page');
  // A light page's report doesn't override the pin.
  const page = await browser.context.newPage();
  await page.goto(`http://example.com:${server.port}/`);
  await page.waitForTimeout(800);
  assert.equal(await stored(), true);
  await pick('auto');
  for (let i = 0; i < 30 && (await stored()) !== false; i++) await browser.probe.waitForTimeout(100);
  assert.equal(await stored(), false, 'Automatic follows the pages again');
  await page.close();
});

test('the icons are bare glyphs: transparent corners, in Chrome toolbar gray', async () => {
  const pixels = await browser.probe.evaluate(async () => {
    const read = async (path) => {
      const bmp = await createImageBitmap(await (await fetch(chrome.runtime.getURL(path))).blob());
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const x = c.getContext('2d');
      x.drawImage(bmp, 0, 0);
      const d = x.getImageData(0, 0, bmp.width, bmp.height).data;
      let best = [0, 0, 0, 0];
      for (let i = 0; i < d.length; i += 4) if (d[i + 3] > best[3]) best = [d[i], d[i + 1], d[i + 2], d[i + 3]];
      return { corner: d[3], ink: best };
    };
    return { light: await read('icons/icon-32.png'), dark: await read('icons/dark/icon-32.png') };
  });
  assert.equal(pixels.light.corner, 0);
  assert.equal(pixels.dark.corner, 0);
  assert.deepEqual(pixels.light.ink, [0x47, 0x47, 0x47, 255]);
  assert.deepEqual(pixels.dark.ink, [0xc7, 0xc7, 0xc7, 255]);
  const manifest = JSON.parse(readFileSync(new URL('../../manifest.json', import.meta.url)));
  assert.equal(manifest.action.default_icon['16'], 'icons/dark/icon-16.png');
});
