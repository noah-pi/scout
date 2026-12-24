// Paid results and posts beyond Amazon, and sponsor reads in YouTube videos,
// on pages shaped like the real ones. Handed over directly, since Chrome
// insists on https for most of these names.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { launch, startServer, visit } from './harness.js';

const page_ = (body) => `<!doctype html><meta charset="utf-8"><title>t</title>${body}`;
const cards = (n, make) => Array.from({ length: n }, (_, i) => make(i)).join('');
const PAGES = {
  'https://www.google.com/search': page_(`<div id="rcnt"><div id="center_col"><div id="tads"><h1>Sponsored results</h1><div data-text-ad="1"><a href="/aclk">Lamp ad</a></div></div>
    <div id="search"><div id="rso"><div id="r1"><a href="https://a.example"><h3>Real</h3></a></div></div></div><div id="tadsb"><div data-text-ad="1">More ads</div></div><div id="bottomads"></div></div></div>`),
  'https://www.google.com/search?q=onlyads': page_('<div id="center_col"><div id="tads"><div data-text-ad="1">Ad</div></div><div id="rso"></div></div>'),
  'https://www.walmart.com/search': page_(`<div class="flex">${cards(4, (i) => `<div class="cell" id="w${i}"><div><div data-item-id="${i}"><a href="${i === 1 ? 'https://wrd.walmart.com/track?adUid=1' : `/ip/${i}`}">Lamp</a>${i === 2 ? '<div>Sponsored</div>' : ''}</div></div></div>`)}</div><div id="sky" data-testid="skyline-ad">Banner</div>`),
  'https://www.target.com/s': page_(cards(3, (i) => `<div id="t${i}" data-test="@web/site-top-of-funnel/ProductCardWrapper"><a href="/p/${i}">Lamp</a>${i ? '' : '<p>Sponsored</p>'}</div>`)),
  'https://www.ebay.com/sch/i.html': page_(`<style>.x{display:none}</style><ul>${cards(3, (i) => `<li id="e${i}" class="s-card"><a href="/itm/${i}">Lamp</a>${i ? '<div><span>F</span><span>r</span><span>e</span><span>e</span><span>!</span></div>' : `<div>${[...'Sponsored'].map((c) => `<span>${c}</span><span class="x">q</span>`).join('')}</div>`}</li>`)}</ul>`),
  'https://www.etsy.com/search': page_(`<div data-search-results-region><ul>${cards(3, (i) => `<li id="y${i}"><div data-listing-id="${i}"><h3 id="${i ? '' : 'ad-'}listing-title-${i}">Lamp</h3><form><button>Save</button></form></div></li>`)}</ul></div>`),
  'https://www.reddit.com/': page_('<shreddit-post id="p">Post</shreddit-post><shreddit-ad-post id="pa">Ad</shreddit-ad-post>'),
  'https://x.com/home': page_(`<main>${cards(3, (i) => `<div data-testid="cellInnerDiv"><div id="x${i}">${i === 1 ? '<div class="a"><div class="b" data-testid="placementTracking"><article>Buy</article></div></div>' : '<div class="a"><article>Hello <span>Promoted</span></article></div>'}</div></div>`)}</main>`),
  'https://www.linkedin.com/feed/': page_(`<main>${cards(3, (i) => `<div class="feed-shared-update-v2" id="l${i}"><span>${i === 1 ? 'Promoted' : i === 2 ? 'Promoted to captain' : 'Jane'}</span><p>Post</p><form></form></div>`)}</main>`),
  'https://www.instagram.com/': page_(`<main>${cards(2, (i) => `<article id="i${i}"><span>${i ? 'Sponsored' : 'friend'}</span></article>`)}</main>`),
  'https://www.facebook.com/': page_(`<div role="main"><div role="feed">${cards(3, (i) => `<div id="f${i}"><a href="${i === 1 ? '/ads/about/?x' : '/u'}">Name</a><p>Post</p></div>`)}</div></div>`),
};
const STORY = page_('<article id="story"><h1>Storm closes bridges</h1><p>Text.</p></article><div id="taboola-below-article-thumbnails">Junk</div><div id="ob" class="OUTBRAIN">Junk</div><div id="taboola-wrap"><article id="inner">A story in a badly named box</article></div>');

// Forty seconds of silence, which a <video> plays as happily as a film.
const wav = (seconds) => {
  const n = seconds * 8000;
  const b = Buffer.alloc(44 + n, 128);
  b.write('RIFF', 0), b.writeUInt32LE(36 + n, 4), b.write('WAVEfmt ', 8), b.writeUInt32LE(16, 16), b.writeUInt16LE(1, 20), b.writeUInt16LE(1, 22), b.writeUInt32LE(8000, 24), b.writeUInt32LE(8000, 28), b.writeUInt16LE(1, 32), b.writeUInt16LE(8, 34), b.write('data', 36), b.writeUInt32LE(n, 40);
  return b;
};
const VIDEO = 'abcdefghijk';
const prefix = createHash('sha256').update(VIDEO).digest('hex').slice(0, 4);
const WATCH = page_('<div id="movie_player" style="position:relative;width:640px;height:360px;background:#000"><video id="v" muted></video></div>');

let server, browser;
before(async () => {
  const seg = (a, b) => ({ category: 'sponsor', actionType: 'skip', segment: [a, b], videoDuration: 0, UUID: 'u', votes: 1 });
  server = await startServer({
    '/story': STORY,
    [`/api/skipSegments/${prefix}`]: () => ({ headers: { 'content-type': 'application/json' }, body: JSON.stringify([{ videoID: 'zzzzzzzzzzz', segments: [seg(0, 39)] }, { videoID: VIDEO, segments: [seg(2, 20)] }]) }),
  });
  browser = await launch();
  await browser.probe.evaluate((base) => chrome.storage.local.set({ sponsorBase: base }), `http://127.0.0.1:${server.port}`);
  for (const host of new Set(Object.keys(PAGES).map((u) => new URL(u).origin)))
    await browser.context.route(`${host}/**`, (route) => {
      const u = new URL(route.request().url());
      const body = route.request().resourceType() === 'document' ? PAGES[u.origin + u.pathname + u.search] ?? PAGES[u.origin + u.pathname] ?? '' : '';
      return route.fulfill({ contentType: 'text/html', body });
    });
  await browser.context.route('https://www.youtube.com/**', (route) => (new URL(route.request().url()).pathname === '/sound.wav' ? route.fulfill({ contentType: 'audio/wav', body: wav(40) }) : route.fulfill({ contentType: 'text/html', body: route.request().resourceType() === 'document' ? WATCH : '' })));
});
after(async () => {
  await browser?.close();
  server?.close();
});

// Elements with an id that take up no room.
const gone = (page) => page.evaluate(() => [...document.body.querySelectorAll('[id]')].filter((n) => !/^(autoconsent|bottomads)/.test(n.id) && (getComputedStyle(n).display === 'none' || getComputedStyle(n).visibility === 'hidden')).map((n) => n.id));
const open = (u) => visit(browser.context, u, 1500);

test('Google: sponsored results fold behind one line, and Show brings them back', async () => {
  const page = await open('https://www.google.com/search?q=lamp');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/google-ads.png` });
  assert.deepEqual(await gone(page), ['tads', 'tadsb']);
  assert.equal(await page.locator('.scout-note').count(), 1);
  assert.match(await page.textContent('.scout-note'), /Google's sponsored results.*Show/);
  await page.click('.scout-note');
  await page.waitForTimeout(400);
  assert.deepEqual(await gone(page), []);
  assert.equal(await page.locator('.scout-note').count(), 0);
  await page.close();
});

test('Google with no real result: nothing folds', async () => {
  const page = await open('https://www.google.com/search?q=onlyads');
  assert.deepEqual(await gone(page), []);
  await page.close();
});

test('shops: paid listings go, the rest stay', async () => {
  for (const [u, want] of [['https://www.walmart.com/search?q=lamp', ['w1', 'w2', 'sky']], ['https://www.target.com/s?searchTerm=lamp', ['t0']], ['https://www.ebay.com/sch/i.html?_nkw=lamp', ['e0']], ['https://www.etsy.com/search?q=lamp', ['y0']]]) {
    const page = await open(u);
    assert.deepEqual((await gone(page)).filter((id) => !/title/.test(id)), want, u);
    await page.close();
  }
});

test('feeds: paid posts go, and a post that only says “Promoted” stays', async () => {
  for (const [u, want] of [['https://www.reddit.com/', ['pa']], ['https://x.com/home', ['x1']], ['https://www.linkedin.com/feed/', ['l1']], ['https://www.instagram.com/', ['i1']], ['https://www.facebook.com/', ['f1']]]) {
    const page = await open(u);
    assert.deepEqual(await gone(page), want, u);
    await page.close();
  }
});

test('under a story: Taboola and Outbrain go; a box that holds a story stays', async () => {
  const page = await open(`http://news.example:${server.port}/story`);
  assert.deepEqual(await gone(page), ['taboola-below-article-thumbnails', 'ob']);
  await page.close();
});

test('YouTube: a sponsor read is skipped, Undo plays it, and only a hash prefix is sent', async () => {
  const page = await open(`https://www.youtube.com/watch?v=${VIDEO}`);
  await page.evaluate(async () => {
    v.src = URL.createObjectURL(await (await fetch('/sound.wav')).blob()); // a blob can be seeked
    v.muted = true;
    await v.play();
    v.currentTime = 1.5;
  });
  await page.waitForFunction(() => v.currentTime >= 20, null, { timeout: 8000 });
  const box = await page.evaluate(() => document.querySelector('scout-skip').shadowRoot.textContent);
  assert.match(box, /Skipped a sponsor read, 0:1\dUndo/);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/skip.png` });
  await page.locator('scout-skip button').click();
  await page.waitForTimeout(1500);
  const at = await page.evaluate(() => v.currentTime);
  assert.ok(at >= 2 && at < 8, `plays the read after Undo (${at})`);
  const asked = server.seen.filter((r) => r.url.startsWith('/api/skipSegments'));
  assert.equal(asked.length, 1);
  assert.ok(!asked[0].url.includes(VIDEO) && !JSON.stringify(asked[0].headers).includes(VIDEO));
  await page.close();
});
