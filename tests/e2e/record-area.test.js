// Record area for real: the tab is captured, cut to the box you drew, paused,
// stopped, and notarized. Chrome only lends an extension a tab after a real
// click on it, so this run uses Chrome's own switch for that.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LENDS_TABS, launch, startServer, visit } from './harness.js';
import { fakeTsa } from './tsa.js';

// Red on the left, blue on the right, and a green dot that keeps the page moving.
const PAGE = `<!doctype html><title>Two halves</title><style>body{margin:0;height:3000px;background:linear-gradient(90deg,#d00000 50%,#0000d0 50%) fixed}i{position:fixed;right:20px;top:20px;width:20px;height:20px;background:#0c0;animation:a .5s infinite alternate}@keyframes a{to{top:60px}}</style><i></i>`;

let browser, server, page, tabId;
before(async () => {
  server = await startServer({ '/': PAGE, '/tsa': fakeTsa });
  browser = await launch({ args: LENDS_TABS });
  page = await visit(browser.context, `http://example.com:${server.port}/`, 1500);
  [{ id: tabId }] = await browser.probe.evaluate(() => chrome.tabs.query({ url: 'http://example.com/*' }));
  await browser.probe.evaluate((u) => chrome.storage.local.set({ tsaUrl: u }), `http://127.0.0.1:${server.port}/tsa`);
});
after(async () => {
  await browser?.close();
  server?.close();
});

const recording = () => browser.probe.evaluate(async () => (await chrome.storage.session.get('recording')).recording ?? null);
const until = async (fn, ms = 10_000) => {
  for (let t = 0; t < ms; t += 100) {
    const v = await fn();
    if (v) return v;
    await browser.probe.waitForTimeout(100);
  }
  return null;
};
async function draw(x, y, w, h) {
  await page.waitForTimeout(900);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + w / 2, y + h / 2);
  await page.mouse.move(x + w, y + h);
  await page.mouse.up();
}
const downloads = () => browser.probe.evaluate(() => chrome.downloads.search({ orderBy: ['-startTime'], limit: 4 }).then((l) => l.map((d) => [d.filename, d.state])));

test('only the box is recorded, it pauses, and the file comes with its timestamp', async () => {
  await browser.ext.send({ type: 'saveShields', changes: { everyday: { capture: { notarizeRecording: true } } } });
  await page.bringToFront();
  const pending = browser.ext.send({ type: 'handoff', tool: 'record', tabId });
  const W = await page.evaluate(() => innerWidth);
  await draw(W / 2 + 40, 100, 300, 200);
  await page.keyboard.press('Enter');
  const res = await pending;
  assert.ok(res.ok, res.error);
  assert.equal(res.value.recording, true);
  assert.equal(await page.locator('scout-recbar').count(), 1);
  await page.waitForTimeout(1500);
  await browser.ext.send({ type: 'pauseRecording' });
  assert.ok((await recording()).pausedAt > 0);
  await page.waitForTimeout(1500);
  await browser.ext.send({ type: 'pauseRecording' });
  assert.equal((await recording()).pausedAt, 0);
  await page.waitForTimeout(1000);
  const stopped = browser.context.waitForEvent('page');
  await browser.ext.send({ type: 'stopRecording' });
  const editor = await stopped;
  await editor.waitForFunction(() => document.getElementById('video')?.videoWidth > 0);
  const v = await editor.evaluate(async () => {
    const video = document.getElementById('video');
    await new Promise((r) => ((video.onseeked = r), (video.currentTime = 0.5)));
    const c = new OffscreenCanvas(video.videoWidth, video.videoHeight).getContext('2d');
    c.drawImage(video, 0, 0);
    const at = (x, y) => [...c.getImageData(x, y, 1, 1).data.slice(0, 3)];
    return { w: video.videoWidth, h: video.videoHeight, duration: video.duration, corners: [at(3, 3), at(video.videoWidth - 4, video.videoHeight - 4)] };
  });
  assert.deepEqual([v.w, v.h], [300, 200]);
  for (const [r, , b] of v.corners) assert.ok(b > 150 && r < 60, `the blue half only, got ${JSON.stringify(v.corners)}`);
  assert.ok(v.duration > 1.8 && v.duration < 3.6, `the pause is left out: ${v.duration}`);
  const files = await until(async () => {
    const d = await downloads();
    return d.length >= 3 && d.slice(0, 3).every(([, s]) => s === 'complete') && d.slice(0, 3).map(([f]) => f);
  });
  assert.ok(files, JSON.stringify(await downloads()));
  const video = files.find((f) => /\.(mp4|webm)$/.test(f));
  const sent = server.seen.filter((s) => s.url === '/tsa').at(-1);
  assert.ok(Buffer.from(sent.body, 'latin1').length < 120, 'only a hash is sent');
  assert.match(readFileSync(files.find((f) => f.endsWith('.txt')), 'utf8'), new RegExp(video.split('/').at(-1).slice(-24).replace(/[.]/g, '\\.')));
  assert.equal(await page.locator('scout-recbar').count(), 0);
  await editor.close();
});

test('Picture saves the box as an image and lets the tab go', async () => {
  await page.bringToFront();
  const pending = browser.ext.send({ type: 'handoff', tool: 'record', tabId });
  await draw(60, 100, 220, 120);
  await page.keyboard.press('s');
  const res = await pending;
  assert.match(res.value?.saved ?? res.error, /^Scout captures\/.*\.png$/);
  assert.equal(await recording(), null);
  assert.ok(await browser.probe.evaluate(async (t) => (await chrome.tabCapture.getCapturedTabs()).every((c) => c.tabId !== t || c.status !== 'active'), tabId), 'the tab is no longer captured');
});

test('Esc leaves without recording', async () => {
  const pending = browser.ext.send({ type: 'handoff', tool: 'record', tabId });
  await page.waitForTimeout(900);
  await page.keyboard.press('Escape');
  assert.deepEqual((await pending).value, { cancelled: true });
});
