// Record area under the browser's real rule: no tab is lent until Scout's icon
// is pressed on it. (record-area.test.js skips the rule to look at the files.)
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { PRESSES_ICON, launch, pressIcon, startServer, visit } from './harness.js';

const PAGE = '<!doctype html><title>Plain page</title><style>body{margin:0;height:2000px;background:#264}</style><p>Nothing moves here.';
let browser, server, page, tabId;
before(async () => {
  server = await startServer({ '/': PAGE, '/two': PAGE });
  browser = await launch({ args: PRESSES_ICON });
  page = await visit(browser.context, `http://example.com:${server.port}/`, 1500);
  [{ id: tabId }] = await browser.probe.evaluate(() => chrome.tabs.query({ url: 'http://example.com/*' }));
});
after(async () => {
  await browser?.close();
  server?.close();
});

const session = (key) => browser.probe.evaluate(async (k) => (await chrome.storage.session.get(k))[k] ?? null, key);
const until = async (fn, ms = 8000) => {
  for (let t = 0; t < ms; t += 100) {
    const v = await fn();
    if (v) return v;
    await browser.probe.waitForTimeout(100);
  }
  return null;
};
const panels = () => browser.probe.evaluate(() => chrome.runtime.getContexts({ contextTypes: ['SIDE_PANEL'] }).then((c) => c.length));
async function draw() {
  await page.locator('#scout-snip').waitFor({ state: 'attached' });
  await page.mouse.move(100, 120);
  await page.mouse.down();
  await page.mouse.move(250, 200);
  await page.mouse.move(400, 320);
  await page.mouse.up();
  await page.keyboard.press('Enter');
}
async function stopAndWatch() {
  await page.waitForTimeout(1200);
  const opened = browser.context.waitForEvent('page');
  await browser.ext.send({ type: 'stopRecording' });
  const editor = await opened;
  await editor.waitForFunction(() => document.getElementById('video')?.videoWidth > 0);
  const size = await editor.evaluate(() => [video.videoWidth, video.videoHeight]);
  await editor.close();
  return size;
}

test('with no leave yet, the box still comes first, waits, and the icon starts it', async () => {
  await page.bringToFront();
  const pending = browser.ext.send({ type: 'handoff', tool: 'record', tabId });
  await draw();
  assert.deepEqual((await pending).value, { waiting: true });
  await page.locator('scout-recbar').waitFor({ state: 'attached' });
  assert.equal(await session('recording'), null);
  const [bar, width] = [await page.locator('scout-recbar').boundingBox(), await page.evaluate(() => innerWidth)];
  assert.ok(bar.x >= 0 && bar.x + bar.width <= width && bar.y < 40, 'it asks beside the toolbar');
  assert.ok(!browser.context.pages().some((p) => p.url().includes('capture.html')), 'no other recorder opens');
  await pressIcon(page);
  assert.ok(await until(() => session('recording')), 'recording');
  assert.equal(await panels(), 0, 'the press went to the recording, and the panel stayed shut');
  assert.deepEqual(await stopAndWatch(), [300, 200]);
});

test('once pressed, the icon’s leave lasts on the site: the next recording starts from the box', async () => {
  await page.goto(`http://example.com:${server.port}/two`);
  await page.bringToFront();
  const pending = browser.ext.send({ type: 'handoff', tool: 'record', tabId });
  await draw();
  assert.equal((await pending).value?.recording, true);
  assert.deepEqual(await stopAndWatch(), [300, 200]);
});

test('the icon opens the panel, and closes it', async () => {
  await page.bringToFront();
  await pressIcon(page);
  assert.ok(await until(async () => (await panels()) === 1), 'open');
  await page.waitForTimeout(500);
  await pressIcon(page);
  assert.ok(await until(async () => (await panels()) === 0), 'closed');
});

test('a box drawn after the worker has gone to rest is still taken', async () => {
  await page.bringToFront();
  browser.ext.send({ type: 'handoff', tool: 'record', tabId }).catch(() => {});
  await page.locator('#scout-snip').waitFor({ state: 'attached' });
  const cdp = await browser.context.newCDPSession(browser.probe);
  const { targetInfos } = await cdp.send('Target.getTargets');
  await cdp.send('Target.closeTarget', { targetId: targetInfos.find((t) => t.type === 'service_worker').targetId });
  await page.waitForTimeout(500);
  await draw();
  assert.ok(await until(() => session('recording')), 'recording');
  assert.deepEqual(await stopAndWatch(), [300, 200]);
});
