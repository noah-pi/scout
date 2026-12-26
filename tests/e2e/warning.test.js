// The warning screen on a phishing-shaped login: it stops, leads with its
// reasons and the way out, and trusting the site takes a second press.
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
      actions: [...$('page-actions').querySelectorAll('button')].map((b) => b.textContent.trim()),
      actionsShown: !$('page-actions').hidden,
      checksShown: !$('checks').hidden,
      checks: $('checks').textContent,
      trust: $('trust').textContent,
      strip: document.getElementById('capture-strip'),
    };
  });

test('a login that names a brand and posts elsewhere stops, reasons first, Leave first', async () => {
  await visit(browser.context, `http://paypa1-secure.example:${server.port}/login`);
  const state = await browser.ext.tabState();
  assert.equal(state.level, 'stop');
  const p = await panel();
  const v = await read(p);
  assert.equal(v.verdict, 'Stop and check');
  assert.ok(v.reasonsInCard, 'the reasons sit inside the verdict card');
  assert.equal(v.reasons.length, 3);
  assert.match(v.reasons.join(' | '), /paypal/i, 'the lookalike is named');
  assert.ok(v.actionsShown);
  assert.deepEqual(v.actions, ['Leave this page', 'Investigate with Claude']);
  assert.equal(v.checksShown, false, 'no list of passed checks beside a failed one');
  assert.equal(v.strip, null, 'no capture tiles between the verdict and its reasons');
  assert.equal(v.trust, 'Trust this site');
  assert.equal(await p.evaluate(() => document.querySelectorAll('#notes .dismiss').length), 0, 'no dismiss on a stop');
  assert.equal(await p.evaluate(() => document.getElementById('pause-here').hidden), true, 'no pause beside a warning');
});

test('trusting a site that warns takes a second press that names what it does', async () => {
  const p = browser.probe;
  await p.dblclick('#trust');
  await p.waitForTimeout(400);
  assert.equal((await browser.ext.tabState()).trusted ?? false, false, 'a double click is one press');
  assert.match(await p.evaluate(() => document.getElementById('trust').textContent), /^Turn off all warnings for paypa1-secure\.example\?/);
  await p.waitForTimeout(1000);
  await p.click('#trust');
  await p.waitForTimeout(500);
  assert.equal((await browser.ext.tabState()).trusted, true);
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
  assert.equal(v.verdict, 'Nothing found');
  assert.equal(v.actionsShown, false);
  assert.match(v.checks, /^Checked lookalike domain\. Nothing left this browser\.$/);
  assert.equal(v.trust, 'Trust this site');
});
