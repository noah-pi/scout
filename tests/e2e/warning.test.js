// A phishing-shaped login: the page is covered, the desk stops and leads with
// its reasons and the way out, and trusting the site takes a second press.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { launch, startServer, visit } from './harness.js';

const LOGIN = `<!doctype html><title>Sign in to PayPal</title><h1>PayPal</h1>
<form action="https://collector.example-drop.net/p"><input name="email"><input type="password" name="pw"></form>`;
const QUIET = '<!doctype html><title>A story</title><h1>A story</h1><p>Text.</p>';

let server, browser;
before(async () => {
  server = await startServer({ '/login': LOGIN, '/story': QUIET });
  browser = await launch();
});
after(async () => {
  await browser?.close();
  server?.close();
});

const panel = async () => {
  const p = browser.probe;
  await p.reload();
  await p.waitForTimeout(1200);
  return p;
};
const read = (p) =>
  p.evaluate(() => {
    const $ = (id) => document.getElementById(id);
    return {
      verdict: $('verdict').textContent,
      reasons: [...$('notes').children].map((r) => r.textContent.trim()),
      reasonsInCard: $('notes').closest('#hero') !== null,
      tone: document.body.dataset.tone,
      marked: [...$('address').querySelectorAll('mark')].map((m) => m.textContent),
      tiles: [...$('seats').querySelectorAll('button')].filter((b) => b.checkVisibility()).map((b) => (b.getAttribute('aria-label') ?? b.textContent).trim().split('.')[0]),
      reasonsFit: $('notes').getBoundingClientRect().bottom <= $('leave').getBoundingClientRect().top,
      leaveAboveCapture: $('leave').getBoundingClientRect().bottom <= $('capture-run').getBoundingClientRect().top,
      checksShown: !$('checks').hidden,
      checks: $('checks').textContent,
      trust: $('trust').textContent,
    };
  });

test('a login that names a brand and posts elsewhere stops, reasons first, Leave first', async () => {
  await visit(browser.context, `http://paypa1-secure.example:${server.port}/login`);
  const state = await browser.ext.tabState();
  assert.equal(state.level, 'stop');
  const p = await panel();
  const v = await read(p);
  assert.equal(v.verdict, 'This isn’t paypal.com.');
  assert.equal(v.tone, 'stop');
  assert.deepEqual(v.marked, ['1'], 'the letter that gives it away is picked out');
  assert.ok(v.reasonsInCard, 'the reasons sit inside the verdict card');
  assert.equal(v.reasons.length, 2);
  assert.match(v.reasons.join(' | '), /paypal/i, 'the lookalike is named');
  assert.deepEqual(v.tiles, ['Leave this page', 'Capture an area', 'Every way to capture', 'Capture the full page', 'Record this tab', 'Ask Claude', 'Cite it', 'What it’s built with', 'Save evidence'], 'the instruments make room for the reasons');
  assert.ok(v.leaveAboveCapture, 'Leave comes first');
  assert.ok(v.reasonsFit, 'the reasons are read without scrolling');
  assert.equal(v.checksShown, false, 'no list of passed checks beside a failed one');
  assert.equal(v.trust, 'Trust this site');
  assert.equal(await p.evaluate(() => document.querySelectorAll('#notes .dismiss').length), 0, 'no dismiss on a stop');
  assert.equal(await p.evaluate(() => document.getElementById('pause-here').hidden), true, 'no pause beside a warning');
});

test('the fake login is covered: nothing typed reaches it, and the page can’t uncover itself', async () => {
  const page = browser.context.pages().find((x) => x.url().includes('/login'));
  await page.bringToFront();
  assert.equal(await page.locator('scout-cover').count(), 1);
  assert.equal(await page.evaluate(() => document.body.inert), true);
  await page.evaluate(() => {
    window.heard = '';
    window.addEventListener('keydown', (e) => (window.heard += e.key), true);
    document.querySelector('[name=pw]').focus();
  });
  await page.keyboard.type('hunter2');
  assert.deepEqual(await page.evaluate(() => [window.heard, document.querySelector('[name=pw]').value]), ['', '']);
  await page.evaluate(() => {
    document.querySelector('scout-cover').remove();
    document.body.inert = false;
  });
  await page.waitForTimeout(100);
  assert.equal(await page.locator('scout-cover').count(), 1, 'the cover comes back');
  assert.equal(await page.evaluate(() => document.body.inert), true);
  assert.equal(await page.evaluate(() => document.querySelector('scout-cover').shadowRoot), null);
});

test('trusting a site that warns takes a second press that names what it does', async () => {
  const p = browser.probe;
  await p.click('#open-report-page');
  await p.dblclick('#trust');
  await p.waitForTimeout(400);
  assert.equal((await browser.ext.tabState()).trusted ?? false, false, 'a double click is one press');
  assert.match(await p.evaluate(() => document.getElementById('trust-ask').innerText), /^Turn off all warnings on \S+\?/);
  await p.waitForTimeout(1000);
  await p.click('#trust');
  await p.waitForTimeout(500);
  assert.equal((await browser.ext.tabState()).trusted, true);
  const page = browser.context.pages().find((x) => x.url().includes('/login'));
  assert.equal(await page.locator('scout-cover').count(), 0, 'trusting the site uncovers it');
  assert.equal(await page.evaluate(() => document.body.inert), false);
  await browser.ext.send({ type: 'untrust', tabId: (await browser.ext.tabState()).tabId });
});

test('Leave goes back', async () => {
  const p = browser.probe;
  await visit(browser.context, `http://quiet.example:${server.port}/story`);
  const page = browser.context.pages().at(-1);
  await page.goto(`http://paypa1-secure.example:${server.port}/login`);
  await page.bringToFront();
  await page.waitForTimeout(3000);
  await panel();
  const level = await p.evaluate(() => document.getElementById('hero').dataset.level);
  assert.equal(level, 'stop', 'the login page warns again after trust is undone');
  await p.click('#leave');
  await p.waitForTimeout(1200);
  const tabs = await p.evaluate(() => chrome.tabs.query({ active: true, currentWindow: true }));
  assert.ok(!tabs[0].url.includes('/login'), `left the login page, now on ${tabs[0].url}`);
});

test('a quiet page says what ran and whether anything left, in one line', async () => {
  await visit(browser.context, `http://quiet.example:${server.port}/story`);
  const p = await panel();
  const v = await read(p);
  assert.equal(v.verdict, 'Nothing to report.');
  assert.equal(v.tone, '');
  assert.ok(!v.tiles.includes('Leave this page'));
  assert.equal(v.tiles[0], 'Capture an area', 'Capture is the first thing to reach');
  assert.ok(v.tiles.includes('What Scout saw here') && v.tiles.includes('Find a font'), 'the instruments are back');
  assert.match(v.checks, /^Checked the address\. No outside site was contacted\.$/);
  assert.equal(v.trust, 'Trust this site');
});
