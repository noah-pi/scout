import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { launch, startServer, visit } from './harness.js';

const NEWS = `<!doctype html><title>News</title>
<script src="https://www.google-analytics.com/analytics.js"></script>
<script src="https://connect.facebook.net/en_US/fbevents.js"></script>
<script src="https://static.hotjar.com/c/hotjar-1.js"></script>
<div id="onetrust-banner-sdk" style="position:fixed;bottom:0;left:0;right:0;height:120px">
  We use cookies. <button id="onetrust-accept-btn-handler" onclick="window.choice='accept'">Accept</button>
  <button id="onetrust-reject-all-handler" onclick="window.choice='reject';this.parentNode.style.display='none'">Reject all</button>
</div><canvas id="c"></canvas><script>c.toDataURL(); window.gpc = navigator.globalPrivacyControl;
  // Scout serves a stand-in for analytics.js, so code that calls ga() keeps working.
  window.gaWorks = typeof window.ga === 'function' && (ga('send', 'pageview'), true);</script>`;

let server, browser;
before(async () => {
  server = await startServer({ '/news': NEWS, '/plain': '<!doctype html><title>Plain</title><p>Nothing here.' });
  browser = await launch();
});
after(async () => {
  await browser?.close();
  server?.close();
});

test('blocks trackers, names their owners, rejects the cookie banner, sends GPC', async () => {
  const page = await visit(browser.context, `http://www.example-news.com:${server.port}/news`, 5000);
  assert.equal(await page.evaluate(() => window.choice), 'reject');
  assert.equal(await page.evaluate(() => window.gpc), true);
  assert.equal(server.seen.find((r) => r.url === '/news').headers['sec-gpc'], '1');
  assert.equal(await page.evaluate(() => window.gaWorks), true, 'the analytics stand-in loaded');

  const state = await browser.ext.tabState();
  assert.equal(state.consent.cmp, 'Onetrust');
  assert.deepEqual(Object.values(state.trackers).map((t) => t.company).sort(), ['Facebook', 'Google', 'Hotjar']);
  assert.ok(state.fingerprinting.includes('canvas'));
  assert.equal(state.level, 'quiet');

  const panel = await browser.ext.panel(state.tabId);
  assert.equal(panel.blocked, 3, "nothing blocked that Scout couldn't name");
});

test('blocks reported before the page itself are kept, and a page left behind adds none', async () => {
  // Chrome sometimes sends a page's first rule matches ahead of its commit.
  // Replayed here in that order, since it happens about one load in ten.
  const page = await visit(browser.context, `http://www.first-news.com:${server.port}/plain`, 1500);
  const worker = browser.context.serviceWorkers()[0];
  const { tabId } = await browser.ext.tabState();
  const replay = (site, file) => worker.evaluate(([tabId, initiator, url]) => {
    const rule = { ruleId: 1, rulesetId: 'easyprivacy' };
    chrome.declarativeNetRequest.onRuleMatchedDebug.dispatch({ request: { requestId: url, url, initiator, tabId, frameId: 0, type: 'script', method: 'GET' }, rule });
  }, [tabId, site, `https://static.hotjar.com/${file}`]);
  const next = `http://www.second-news.com:${server.port}`;
  await replay(next, 'early.js');
  await page.goto(`${next}/plain`);
  await page.waitForTimeout(1000);
  await replay(`http://www.first-news.com:${server.port}`, 'late.js');
  await page.waitForTimeout(500);
  const state = (await browser.ext.session())[`tab:${tabId}`];
  assert.equal(state.host, 'www.second-news.com');
  assert.deepEqual(state.requests.map((r) => r.path), ['/early.js']);
});

test('a block reported just before a new tab’s page leaves the page’s full address on record', async () => {
  // The first-visit note and the daily rule check compare that address with
  // the page's, and took a bare one to mean you had moved on.
  const page = await browser.context.newPage();
  await page.waitForTimeout(300);
  const tabId = await browser.probe.evaluate(async () => Math.max(...(await chrome.tabs.query({})).map((t) => t.id)));
  const site = `http://www.third-news.com:${server.port}`;
  await browser.context.serviceWorkers()[0].evaluate(async ([tabId, site]) => {
    chrome.declarativeNetRequest.onRuleMatchedDebug.dispatch({ request: { requestId: 'early', url: 'https://static.hotjar.com/early.js', initiator: site, tabId, frameId: 0, type: 'script', method: 'GET' }, rule: { ruleId: 1, rulesetId: 'easyprivacy' } });
    const timeStamp = Date.now();
    for (let i = 0; i < 100 && !(await chrome.storage.session.get(`tab:${tabId}`))[`tab:${tabId}`]?.host; i++) await new Promise((r) => setTimeout(r, 2));
    chrome.webNavigation.onCommitted.dispatch({ tabId, frameId: 0, url: `${site}/plain`, timeStamp });
  }, [tabId, site]);
  await page.waitForTimeout(500);
  const state = (await browser.ext.session())[`tab:${tabId}`];
  assert.equal(state.url, `${site}/plain`);
  assert.deepEqual(state.requests.map((r) => r.path), ['/early.js']);
  await page.close();
});

test('a block Chrome never reports as a rule match is still counted', async () => {
  // Rule-match events are ignored here, as when Chrome drops them; webRequest
  // sees the blocked requests, and Scout asks Chrome which of its rules matched.
  await browser.probe.evaluate(() => chrome.storage.local.set({ testWitnessOnly: true }));
  try {
    await visit(browser.context, `http://www.witness-news.com:${server.port}/news`, 4000);
    const state = Object.values(await browser.ext.session()).find((v) => v?.host === 'www.witness-news.com');
    assert.deepEqual(Object.values(state.trackers).map((t) => t.company).sort(), ['Facebook', 'Google', 'Hotjar']);
  } finally {
    await browser.probe.evaluate(() => chrome.storage.local.remove('testWitnessOnly'));
  }
});
