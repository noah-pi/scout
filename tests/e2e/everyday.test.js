// The everyday tools: Wikipedia first, the recipe filter, ratings, page
// capture and the capture page, against local fixtures and mock APIs.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { LENDS_TABS, launch, startServer, visit } from './harness.js';

const RESULTS = `<!doctype html><title>lighthouse - Google Search</title><div id="tads"><a href="https://ads.example/x"><h3>Ad</h3></a></div><div id="rso">
<div class="g" id="r1"><a href="https://www.nps.gov/lighthouses"><h3>Lighthouses (NPS)</h3></a><span>Visit.</span></div>
<div class="g" id="r2"><a href="/url?q=https://www.lighthousefriends.com/&sa=U"><h3>Lighthouse Friends</h3></a></div>
<div class="g" id="r3"><a href="https://de.wikipedia.org/wiki/Leuchtturm"><h3>Leuchtturm – Wikipedia</h3></a><span>Ein Leuchtturm ist…</span></div>
<div class="g" id="r4"><a href="https://en.wikipedia.org/wiki/Lighthouse"><h3>Lighthouse - Wikipedia</h3></a><span>A tower with a light.</span></div>
<div class="g" id="r5"><a href="https://www.britannica.com/technology/lighthouse"><h3>Lighthouse | Britannica</h3></a></div>
</div>`;

const LD = JSON.stringify({ '@context': 'https://schema.org', '@type': 'Recipe', name: 'Lentil Soup', recipeYield: '4 servings', totalTime: 'PT40M', recipeIngredient: ['1 cup lentils', '2 carrots', 'salt'], recipeInstructions: [{ '@type': 'HowToStep', text: 'Simmer.' }] });
const STORY = `<p>${'My grandmother’s kitchen smelled of cumin. '.repeat(400)}</p>`;
const BLOG = `<!doctype html><title>Lentil soup</title><body>${STORY}<div class="wprm-recipe-container"><h2>Lentil Soup</h2><ul><li class="wprm-recipe-ingredient">1 cup lentils</li><li class="wprm-recipe-ingredient">2 carrots</li></ul><p>Simmer until soft, about forty minutes. Season with salt and a squeeze of lemon.</p></div><script type="application/ld+json">${LD}</script></body>`;
const DATA_ONLY = `<!doctype html><title>Soup</title><body>${STORY}<script type="application/ld+json">${LD}</script></body>`;

const NETFLIX = `<!doctype html><title>Netflix</title><body><div id="appMountPoint"></div><script>
setTimeout(() => {
  document.getElementById('appMountPoint').innerHTML = '<div class="previewModal--container mini-modal"><img class="previewModal--player-titleTreatment-logo" alt="Heat"><div class="previewModal--info"><div class="previewModal--detailsMetadata"><div class="previewModal--detailsMetadata-left"><div class="videoMetadata--second-line"><span class="year">1995</span><span class="duration">2h 50m</span></div></div></div></div></div>';
}, 300);
</script></body>`;

const omdbCalls = [];
function omdb(req) {
  const q = new URL(req.url, 'http://x').searchParams;
  omdbCalls.push(Object.fromEntries(q));
  const body = q.get('t') === 'Heat' || q.get('i') === 'tt0113277'
    ? { Response: 'True', Title: 'Heat', Year: '1995', Type: 'movie', imdbID: 'tt0113277', imdbRating: '8.3', imdbVotes: '742,100', Metascore: '76', Ratings: [{ Source: 'Rotten Tomatoes', Value: '83%' }] }
    : { Response: 'False', Error: 'Movie not found!' };
  return { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
}

const LONG = `<!doctype html><title>Long read</title><style>body{margin:0;font:18px Georgia}.hero{height:100vh;background:#cde}header{position:fixed;top:0;left:0;right:0;height:40px;background:#333;color:#fff}</style>
<header>Site header</header><div class="hero">Hero</div>${'<p>A paragraph of the long read, with a <a href="https://example.org/cited">cited link</a>.</p>'.repeat(220)}`;

function wikidata(req) {
  const q = new URL(req.url, 'http://x').searchParams;
  const claim = (value, quals = {}) => ({ rank: 'normal', mainsnak: { datavalue: { value } }, qualifiers: Object.fromEntries(Object.entries(quals).map(([k, v]) => [k, [{ datavalue: { value: v } }]])) });
  const body = q.get('action') === 'wbsearchentities'
    ? { search: [{ id: 'Q1' }, { id: 'Q2' }] }
    : { entities: {
        Q1: { id: 'Q1', labels: { en: { value: 'Paterson (city)' } }, claims: {} },
        Q2: { id: 'Q2', labels: { en: { value: 'Paterson' } }, claims: { P345: [claim('tt5247022')], P577: [claim({ time: '+2016-12-28T00:00:00Z' })], P444: [claim('96%', { P447: { id: 'Q105584' }, P585: { time: '+2023-01-01T00:00:00Z' } }), claim('90/100', { P447: { id: 'Q150248' } })] } },
      } };
  return { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
}

const PATERSON = `<!doctype html><title>Paterson (2016)</title><h1>Paterson</h1><script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'Movie', name: 'Paterson', datePublished: '2016-12-28' })}</script>`;
const NO_WIKI = `<!doctype html><title>bus driver poet - Google Search</title><div id="rso"><div class="g"><a href="https://www.example.com/poems"><h3>Poems</h3></a></div></div>`;
const wikiApi = (req) => ({ headers: { 'content-type': 'application/json' }, body: JSON.stringify(req.url.startsWith('/w/rest.php') ? { pages: [{ key: 'Paterson_(film)', title: 'Paterson (film)', description: '2016 film', excerpt: 'A <span>bus</span> driver' }] } : { title: 'Paterson (film)', description: '2016 film by Jim Jarmusch', extract: 'Paterson is a 2016 drama film.', content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/Paterson_(film)' } } }) });

const iwCalls = [];
function indiewire(req) {
  const q = new URL(req.url, 'http://x').searchParams.get('search') ?? '';
  iwCalls.push(q);
  const posts = /heat/i.test(q)
    ? [{ title: { rendered: '&#8216;Heat&#8217; Review: Mann&#8217;s Masterpiece Returns' }, date: '1995-12-15T00:00:00', link: 'https://www.indiewire.com/criticism/movies/heat-review/', content: { rendered: '<p>A city of cops and robbers.</p><p><strong>Grade: A</strong></p>' } }]
    : /paterson/i.test(q)
      ? [{ title: { rendered: '&#8216;Paterson&#8217; Review: Jim Jarmusch&#8217;s Ode' }, date: '2016-05-16T00:00:00', link: 'https://www.indiewire.com/paterson-review/', content: { rendered: '<p>Grade: A-</p>' } }]
      : [];
  return { headers: { 'content-type': 'application/json' }, body: JSON.stringify(posts) };
}

const HULU = `<!doctype html><title>Hulu</title><body><div id="root"></div><script>
setTimeout(() => { document.title = 'Watch Paterson Streaming Online | Hulu (Free Trial)'; document.getElementById('root').innerHTML = '<img alt="Paterson" src="data:,">'; }, 300);
</script></body>`;

let server, browser;
before(async () => {
  server = await startServer({ '/wp-json/wp/v2/posts': indiewire, '/movie/paterson-6f1a': HULU, '/hub/home': '<!doctype html><title>Home | Hulu</title>', '/w/api.php': wikidata, '/film': PATERSON, '/w/rest.php/v1/search/page': wikiApi, '/api/rest_v1/page/summary/*': wikiApi, '/p': '<!doctype html><title>Pic</title><body style="margin:0"><div id="box" style="margin:100px;width:300px;height:200px;background:#3a6"></div>', '/search': (req) => ({ headers: { 'content-type': 'text/html' }, body: req.url.includes('poet') ? NO_WIKI : RESULTS }), '/soup': BLOG, '/data-soup': DATA_ONLY, '/browse': NETFLIX, '/omdb/': omdb, '/long': LONG, '/short': '<!doctype html><title>Short</title><h1>Short page</h1>' });
  browser = await launch({ args: LENDS_TABS });
  await browser.ext.send({ type: 'saveSettings', changes: { indiewireBase: `http://iw.mock:${server.port}` } });
});
after(async () => {
  await browser?.close();
  server?.close();
});

async function setEveryday(changes) {
  const { shields } = await browser.probe.evaluate(() => chrome.storage.local.get('shields'));
  await browser.ext.send({ type: 'saveShields', changes: { everyday: { ...(shields?.everyday ?? {}), ...changes } } });
}

const order = (page) => page.evaluate(() => [...document.querySelectorAll('#rso > .g')].map((g) => g.id));

test('Wikipedia moves to the top, in the language you prefer, then the sites you add', async () => {
  let page = await visit(browser.context, `http://www.google.com:${server.port}/search?q=lighthouse`, 1500);
  assert.deepEqual((await order(page))[0], 'r3', 'the first Wikipedia result, whatever its language');
  // Read before closing: Scout forgets a tab's state once it's gone.
  const { tabId, wikiLifted } = await browser.ext.tabState();
  assert.equal(wikiLifted, 1);
  await page.close();

  const shields = (await browser.ext.send({ type: 'panelState', tabId })).value.shields;
  await browser.ext.send({ type: 'saveShields', changes: { everyday: { ...shields.everyday, wikiLang: 'en', liftSites: ['britannica.com'] } } });
  page = await visit(browser.context, `http://duckduckgo.com:${server.port}/search?q=lighthouse`, 1500);
  assert.deepEqual((await order(page)).slice(0, 2), ['r4', 'r5']);
  await page.close();

  await browser.ext.send({ type: 'saveShields', changes: { everyday: { ...shields.everyday, wikiFirst: false } } });
  page = await visit(browser.context, `http://www.google.com:${server.port}/search?q=lighthouse`, 1200);
  assert.deepEqual(await order(page), ['r1', 'r2', 'r3', 'r4', 'r5']);
  await page.close();
  await browser.ext.send({ type: 'saveShields', changes: { everyday: { ...shields.everyday, wikiFirst: true } } });
});

test('the recipe card comes first, closes on Escape, and stays off where you turn it off', async () => {
  const page = await visit(browser.context, `http://food.example:${server.port}/soup`, 2000);
  assert.ok(await page.locator('#scout-recipe .wprm-recipe-container').count(), 'the site’s own card, copied to the top');
  assert.equal(await page.evaluate(() => document.body.firstElementChild.id), 'scout-recipe');
  const state = await browser.ext.tabState();
  assert.equal(state.recipe.name, 'Lentil Soup');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
  assert.equal(await page.locator('#scout-recipe').count(), 0);

  // Back from the panel.
  await browser.ext.send({ type: 'showRecipe', tabId: state.tabId });
  await page.waitForTimeout(300);
  assert.equal(await page.locator('#scout-recipe').count(), 1);

  // Turn off on this site, from the line under the card.
  await page.evaluate(() => [...document.querySelectorAll('#scout-recipe > div')].flatMap((d) => [...(d.shadowRoot?.querySelectorAll('button') ?? [])]).find((b) => b.textContent === 'Turn off on this site').click());
  await page.waitForTimeout(500);
  const everyday = (await browser.ext.send({ type: 'panelState', tabId: state.tabId })).value.shields.everyday;
  assert.deepEqual(everyday.recipeOff, ['food.example']);
  await page.reload();
  await page.waitForTimeout(1500);
  assert.equal(await page.locator('#scout-recipe').count(), 0);
  await browser.ext.send({ type: 'saveShields', changes: { everyday: { ...everyday, recipeOff: [] } } });
  await page.close();
});

test('a page with only recipe data gets a clean card that scales', async () => {
  const page = await visit(browser.context, `http://soup.example:${server.port}/data-soup`, 2000);
  const read = () => page.evaluate(() => [...document.querySelector('#scout-recipe > div').shadowRoot.querySelectorAll('.ing span')].map((s) => s.textContent));
  assert.deepEqual(await read(), ['1 cup lentils', '2 carrots', 'salt']);
  await page.evaluate(() => document.querySelector('#scout-recipe > div').shadowRoot.querySelector('[aria-label="More"]').click());
  assert.deepEqual(await read(), ['1¼ cup lentils', '2½ carrots', 'salt'], '4 servings → 5');
  await page.close();
});

test('Netflix title cards get Rotten Tomatoes, Metacritic and IndieWire, not IMDb, looked up once', async () => {
  await browser.ext.send({ type: 'saveSettings', changes: { omdbKey: 'testkey', omdbBase: `http://omdb.mock:${server.port}/omdb/` } });
  const page = await visit(browser.context, `http://www.netflix.com:${server.port}/browse`, 2500);
  const text = await page.evaluate(() => document.querySelector('.scout-ratings')?.shadowRoot.querySelector('.strip')?.textContent);
  assert.match(text ?? '', /^RT83%MC76IWA$/);
  const hrefs = await page.evaluate(() => [...document.querySelector('.scout-ratings').shadowRoot.querySelectorAll('a')].map((a) => a.href));
  assert.deepEqual(hrefs, ['https://www.rottentomatoes.com/search?search=Heat', 'https://www.metacritic.com/search/Heat/', 'https://www.indiewire.com/criticism/movies/heat-review/']);
  assert.equal(iwCalls.filter((q) => /heat/i.test(q)).length, 1);
  assert.equal(omdbCalls.length, 1);
  assert.deepEqual({ t: omdbCalls[0].t, y: omdbCalls[0].y, type: omdbCalls[0].type, apikey: omdbCalls[0].apikey }, { t: 'Heat', y: '1995', type: 'movie', apikey: 'testkey' });
  await page.reload();
  await page.waitForTimeout(1500);
  assert.equal(omdbCalls.length, 1, 'cached for a week');
  const receipts = (await browser.ext.send({ type: 'panelState', tabId: (await browser.ext.tabState()).tabId })).value.receipts;
  assert.ok(receipts.some((r) => r.service === 'www.omdbapi.com' && /Heat/.test(r.sent)));
  assert.ok(receipts.some((r) => r.service === 'www.indiewire.com' && /Heat review/.test(r.sent)));
  await page.close();
});

test('a full-page PDF keeps the page’s look: one sheet, hero at screen height, header once', async () => {
  const page = await visit(browser.context, `http://news.example:${server.port}/long`, 1000);
  const { tabId } = await browser.ext.tabState();
  const res = await browser.ext.send({ type: 'capture', tabId, mode: 'pdf' });
  assert.ok(res.ok, res.error);
  assert.match(res.value.saved, /^Scout captures\/news\.example Long read \d{4}-\d\d-\d\d \d\d-\d\d-\d\d\.pdf$/);
  assert.equal(res.value.pages, 1);
  // The page is put back as it was.
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('header')).position), 'fixed');
  assert.equal(await page.evaluate(() => document.querySelector('.hero').getAttribute('style') ?? ''), '');
  await page.close();
});

test('a full-page image opens in the editor at the page’s full height', async () => {
  const page = await visit(browser.context, `http://news.example:${server.port}/long`, 1000);
  const { tabId } = await browser.ext.tabState();
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  const opened = browser.context.waitForEvent('page');
  const res = await browser.ext.send({ type: 'capture', tabId, mode: 'full' });
  assert.ok(res.ok, res.error);
  const editor = await opened;
  await editor.waitForFunction(() => /^\d+ × \d+$/.test(document.getElementById('status').textContent));
  const size = await editor.evaluate(() => [document.getElementById('canvas').width, document.getElementById('canvas').height]);
  assert.equal(size[1], height);
  // Draw a box and save as PNG.
  const box = await editor.locator('#canvas').boundingBox();
  await editor.click('[data-tool="box"]');
  await editor.mouse.move(box.x + 20, box.y + 20);
  await editor.mouse.down();
  await editor.mouse.move(box.x + 120, box.y + 80);
  await editor.mouse.up();
  assert.equal(await editor.evaluate(() => document.getElementById('undo').disabled), false);
  await editor.close();
  await page.close();
});

test('all tabs become one joined PDF', async () => {
  const a = await visit(browser.context, `http://one.example:${server.port}/short`, 600);
  const b = await visit(browser.context, `http://two.example:${server.port}/short`, 600);
  const windowId = await browser.probe.evaluate(() => chrome.windows.getCurrent().then((w) => w.id));
  const opened = browser.context.waitForEvent('page');
  const res = await browser.ext.send({ type: 'captureTabs', windowId });
  assert.ok(res.ok, res.error);
  assert.ok(res.value.captured >= 2);
  const merge = await opened;
  await merge.waitForFunction(() => !document.getElementById('merge-save').disabled, null, { timeout: 15000 });
  assert.match(await merge.textContent('#merge-title'), /tabs as PDF/);
  await Promise.all([a.close(), b.close(), merge.close()]);
});

test('without an OMDb key, Wikidata’s recorded scores show on film pages you opt into', async () => {
  await browser.ext.send({ type: 'saveSettings', changes: { omdbKey: '', wikidataBase: `http://wd.mock:${server.port}` } });
  await setEveryday({ ratingsEverywhere: true });
  const page = await visit(browser.context, `http://films.example:${server.port}/film`, 2000);
  const text = await page.evaluate(() => document.querySelector('h1 + .scout-ratings')?.shadowRoot.querySelector('.strip')?.textContent);
  assert.match(text ?? '', /^RT96%2023MC90IWA-$/);
  await page.close();
});

test('a Wikipedia card, if you opt in, when page one has none', async () => {
  await browser.ext.send({ type: 'saveSettings', changes: { wikipediaBase: `http://wp.mock:${server.port}` } });
  await setEveryday({ wikiCard: true });
  const page = await visit(browser.context, `http://www.google.com:${server.port}/search?q=bus+driver+poet`, 2500);
  const card = await page.evaluate(() => document.querySelector('#rso > #scout-wiki-card')?.shadowRoot.textContent);
  assert.match(card ?? '', /Paterson \(film\).*2016 film by Jim Jarmusch.*Paterson is a 2016 drama film\./);
  const { receipts } = await browser.probe.evaluate(() => chrome.storage.local.get('receipts'));
  assert.ok(receipts.some((r) => /bus driver poet/.test(r.sent)));
  await page.close();
});

test('an area you drag, or an element you click, opens cropped in the editor', async () => {
  const page = await visit(browser.context, `http://pic.example:${server.port}/p`, 800);
  const { tabId } = await browser.ext.tabState();
  let opened = browser.context.waitForEvent('page');
  let pending = browser.ext.send({ type: 'handoff', tool: 'record', tabId });
  await page.waitForTimeout(500);
  await page.mouse.move(150, 150);
  await page.mouse.down();
  await page.mouse.move(350, 250, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.press('e'); // the selection waits to be adjusted
  assert.ok((await pending).ok);
  let editor = await opened;
  await editor.waitForFunction(() => /^\d+ × \d+$/.test(document.getElementById('status').textContent)); // set once the image is drawn; an empty canvas is 300 × 150
  assert.deepEqual(await editor.evaluate(() => [canvas.width, canvas.height]), [200, 100]);
  await editor.close();

  opened = browser.context.waitForEvent('page');
  pending = browser.ext.send({ type: 'handoff', tool: 'record', tabId });
  await page.waitForTimeout(500);
  await page.mouse.click(250, 200);
  await page.waitForTimeout(200);
  await page.keyboard.press('e');
  assert.ok((await pending).ok);
  editor = await opened;
  await editor.waitForFunction(() => /^\d+ × \d+$/.test(document.getElementById('status').textContent)); // set once the image is drawn; an empty canvas is 300 × 150
  assert.deepEqual(await editor.evaluate(() => [canvas.width, canvas.height]), [300, 200], 'the whole green box');
  await editor.check('#stamp');
  await editor.click('#save-png');
  await editor.waitForTimeout(800);
  const [item] = await browser.probe.evaluate(() => chrome.downloads.search({ orderBy: ['-startTime'], limit: 1 }));
  assert.match(item.filename, /Scout captures\/pic\.example Pic .*\.png$/);
  await editor.close();
  await page.close();
});

test('a recording trims and turns into a GIF', async () => {
  const id = await browser.probe.evaluate(async () => {
    const { putClip } = await import('/src/shared/clipstore.js');
    const c = Object.assign(document.createElement('canvas'), { width: 320, height: 180 });
    const x = c.getContext('2d');
    const rec = new MediaRecorder(c.captureStream(20), { mimeType: 'video/webm' });
    const chunks = [];
    rec.ondataavailable = (e) => chunks.push(e.data);
    rec.start(200);
    let i = 0;
    const t = setInterval(() => {
      x.fillStyle = `hsl(${i++ * 20},70%,50%)`;
      x.fillRect(0, 0, 320, 180);
    }, 50);
    await new Promise((r) => setTimeout(r, 1500));
    clearInterval(t);
    rec.stop();
    await new Promise((r) => (rec.onstop = r));
    return putClip({ blob: new Blob(chunks, { type: 'video/webm' }), kind: 'video', mime: 'video/webm', url: 'https://example.com/', title: 'Test clip' });
  });
  const page = await browser.context.newPage();
  await page.goto(`chrome-extension://${new URL(browser.probe.url()).host}/src/capture/capture.html#${id}`);
  await page.waitForFunction(() => /320 × 180/.test(document.getElementById('video-size').textContent));
  await page.selectOption('#gif-width', '320');
  await page.check('#gif-boomerang');
  await page.click('#save-gif');
  await page.waitForFunction(() => /GIF saved|Couldn/.test(document.getElementById('status').textContent), null, { timeout: 60000 });
  assert.match(await page.textContent('#status'), /GIF saved/);
  const [item] = await browser.probe.evaluate(() => chrome.downloads.search({ orderBy: ['-startTime'], limit: 1 }));
  assert.match(item.filename, /example\.com Test clip .*\.gif$/);
  await page.close();
});

test('Hulu and the other services: a title page gets the strip, follows in-app navigation, and the home page gets none', async () => {
  const page = await visit(browser.context, `http://www.hulu.com:${server.port}/movie/paterson-6f1a`, 2500);
  const text = await page.evaluate(() => document.querySelector('.scout-ratings.float')?.shadowRoot.querySelector('.strip')?.textContent);
  assert.match(text ?? '', /^RT96%2023MC90IWA-×$/, 'floats, since the title is a logo image');
  // Leaving for the home page inside the app takes the strip away.
  await page.evaluate(() => {
    history.pushState({}, '', '/hub/home');
    document.title = 'Home | Hulu';
    document.body.append(document.createElement('div'));
  });
  await page.waitForTimeout(800);
  assert.equal(await page.locator('.scout-ratings').count(), 0);
  await page.close();
});
