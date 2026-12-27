// Platform labels, the whole-page credentials check, watermark recovery,
// contradictions and label history, against stand-in pages that carry the
// data the way the real sites are reported to.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { launch, startServer, visit } from './harness.js';

const fixture = (name) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url));
const file = (name, type) => () => ({ headers: { 'content-type': type }, body: fixture(name) });
const html = (body) => () => ({ headers: { 'content-type': 'text/html' }, body: `<!doctype html><meta charset="utf-8"><title>A test post</title>${body}` });

const A = '7300000000000000001';
const B = '7300000000000000002';
const item = (id, more = {}) => ({ id, createTime: '1', author: { id: '1' }, video: {}, ...more });
let labelA = { aigcLabelType: '1' };
const post = (id, img) => `<div data-e2e="recommend-list-item-container" id="p${id.at(-1)}"><a href="/@x/video/${id}">post</a><img src="${img}" width="300" height="200"><div data-e2e="video-desc">A caption</div></div>`;
const tiktok = () => html(`${post(A, '/sealed.jpg')}${post(B, '/ai.jpg')}
  <script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify({ items: [item(A, labelA)] })}</script>
  <script>fetch('/api/feed').then((r) => r.json()).then((d) => (document.title = 'feed ' + d.itemList.length))</script>`)();
const one = () => html(`<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify({ itemInfo: { itemStruct: item(A, labelA) } })}</script>`)();

let server, browser, at;
before(async () => {
  server = await startServer({
    '/feed': tiktok,
    [`/@x/video/${A}`]: one,
    '/api/feed': () => ({ headers: { 'content-type': 'application/json' }, body: JSON.stringify({ itemList: [item(B)] }) }),
    '/gallery': html('<img src="/sealed.jpg" width="300"><img src="/ai.jpg" width="300"><img src="/altered.jpg" width="300"><img src="/plain.jpg" width="300" height="200"><video src="/clip.mp4" width="300"></video><img src="/gone.jpg" width="300" height="200"><img src="/sealed.jpg?icon" width="16" height="16">'),
    '/sealed.jpg': file('sealed-photo.jpg', 'image/jpeg'),
    '/altered.jpg': file('altered-photo.jpg', 'image/jpeg'),
    '/ai.jpg': file('ai-picture.jpg', 'image/jpeg'),
    '/clip.mp4': file('ai-clip.mp4', 'video/mp4'),
    // A picture with nothing in it: the fixture with its metadata cut out.
    '/plain.jpg': () => {
      const b = fixture('ai-picture.jpg');
      const keep = [b.subarray(0, 2)];
      let i = 2;
      while (b[i + 1] !== 0xda) {
        const next = i + 2 + b.readUInt16BE(i + 2);
        if (b[i + 1] !== 0xeb) keep.push(b.subarray(i, next));
        i = next;
      }
      return { headers: { 'content-type': 'image/jpeg' }, body: Buffer.concat([...keep, b.subarray(i)]) };
    },
    '/models/found.onnx': file('trustmark/found.onnx', 'application/octet-stream'),
    '/models/nothing.onnx': file('trustmark/nothing.onnx', 'application/octet-stream'),
    '/sbapi/matches/byContent': () => ({ headers: { 'content-type': 'application/json' }, body: JSON.stringify({ matches: [{ manifestId: 'urn:uuid:test', similarityScore: 98 }] }) }),
    '/manifests/*': file('sealed-manifest.c2pa', 'application/c2pa'),
  });
  at = (host, path) => `http://${host}:${server.port}${path}`;
  browser = await launch();
});
after(async () => {
  await browser?.close();
  server?.close();
});

const ask = async (message) => {
  const res = await browser.ext.send(message);
  assert.ok(res.ok, res.error);
  return res.value;
};
const lines = (page) => page.evaluate(() => [...document.querySelectorAll('scout-origin')].map((l) => l.dataset.text));

test('a feed post gets one line saying who claims what; an unlabeled one gets none', async () => {
  const page = await visit(browser.context, at('www.tiktok.com', '/feed'), 1500);
  assert.equal(await page.title(), 'feed 1', 'the page still gets its own data');
  assert.deepEqual(await lines(page), ['Made with AI · the poster says so']);
  assert.equal(await page.evaluate(() => document.querySelector('#p1 [data-e2e="video-desc"]').nextElementSibling.localName), 'scout-origin');
  const { origin } = await browser.ext.tabState();
  assert.deepEqual(origin.map((c) => [c.id.at(-1), c.says]).sort(), [['1', 'ai'], ['2', null]]);
});

// The label's record as another project saw it on Facebook in October 2026.
// The label, the post and its picture arrive in separate pieces.
const storyId = (n) => Buffer.from(`S:_I100:VK:${n}`).toString('base64');
const fbStory = (n, more = {}) => ({ __typename: 'Story', id: storyId(n), post_id: String(n), attachments: [{ media: { __typename: 'Photo', id: `9${n}`, image: { uri: `https://scontent.xx.fbcdn.net/v/t39/${n}_1_2_n.jpg?x=1` } } }], ...more });
const fbLabel = (n, type, self = false) => ({ label: 'deferred', path: ['node'], data: { metadata: [{ __typename: 'CometFeedStoryGenAIContentTransparencyStrategy', was_detected_as_ai_generated: Boolean(type), was_self_disclosed_as_ai_generated: self, ai_generated_detected_info: type && { gen_ai_transparency_type: type }, story: { id: storyId(n) } }] } });
const fbUnit = (n, link, extra = '') => `<div aria-posinset="${n}" id="u${n}" style="width:500px"><div class="head" style="display:flex"><i style="flex:none;width:120px;height:40px;background:#ccc"></i><div><h4>Someone</h4>1h</div></div><p>Words</p><a href="${link}">photo</a>${extra}</div>`;

test('Facebook: a line per labeled post, matched by link or picture, and never on comments', async (t) => {
  const page = await browser.context.newPage();
  t.after(() => page.close());
  const stream = [{ data: { node: fbStory(700001) } }, fbLabel(700001, 'PROVENANCE_DETECTED_CREATED'), { data: { node: fbStory(700002) } }, fbLabel(700002, null, true), { data: { node: fbStory(700003) } }].map((x) => JSON.stringify(x)).join('\n');
  await page.route('https://www.facebook.com/**', (route) =>
    route.fulfill(new URL(route.request().url()).pathname === '/api/graphql/'
      ? { contentType: 'text/html', body: stream }
      : { contentType: 'text/html', body: `<!doctype html><meta charset="utf-8"><title>fb</title>
        ${fbUnit(1, '/photo/?fbid=9700001&set=a.1', '<div role="article">A comment <a href="/x/posts/700002?comment_id=5">1h</a></div>')}
        ${fbUnit(2, '#', '<img src="https://scontent.xx.fbcdn.net/v/t39/700002_1_2_n.jpg?y=2" width="300" height="200">')}
        ${fbUnit(3, '/x/posts/700003')}${fbUnit(4, '#', '<span>AI info</span>')}
        <script>{ const x = new XMLHttpRequest(); x.open('POST', '/api/graphql/'); x.send(); }</script>` }));
  await page.route('https://scontent.xx.fbcdn.net/**', (route) => route.fulfill({ contentType: 'image/jpeg', body: fixture('ai-picture.jpg') }));
  await page.goto('https://www.facebook.com/');
  await page.waitForTimeout(1500);
  const seen = await page.evaluate(() => [1, 2, 3, 4].map((n) => [...document.querySelectorAll(`#u${n} scout-origin`)].map((l) => l.dataset.text)));
  assert.deepEqual(seen, [['Made with AI · Facebook read it in the file'], ['Made with AI · the poster says so'], [], ['Made with AI · Facebook’s label doesn’t say who decided']]);
  assert.equal(await page.evaluate(() => document.querySelector('#u1 .head').nextElementSibling.localName), 'scout-origin');
  if (process.env.SCOUT_SHOTS) await page.screenshot({ path: `${process.env.SCOUT_SHOTS}/facebook.png` });
  await browser.probe.reload();
  await browser.probe.waitForTimeout(800);
  assert.match(await browser.probe.locator('#origin-list').innerText(), /2 of the last 3 posts read here carry a label/);
});

test('files and posts that disagree are flagged, both ways', async () => {
  // By site: Scout may still be letting go of the tab the last test closed.
  const [key] = Object.entries(await browser.ext.session()).find(([k, v]) => k.startsWith('tab:') && v?.host === 'www.tiktok.com');
  const tabId = Number(key.slice(4));
  const r = await ask({ type: 'checkPage', tabId });
  assert.equal(r.found.length, 2, JSON.stringify(r));
  const camera = r.found.find((f) => f.url.endsWith('/sealed.jpg'));
  const ai = r.found.find((f) => f.url.endsWith('/ai.jpg'));
  assert.match(camera.contradiction, /came from a camera\. The post is labeled “Made with AI” \(the poster says so\)/);
  assert.match(ai.contradiction, /signed Content Credentials say AI was used\. The TikTok post carries no AI label/);
  const single = await ask({ type: 'checkImage', tabId, url: at('www.tiktok.com', '/ai.jpg') });
  assert.match(single.contradiction, /carries no AI label/);
});

test('the switch turns the lines off and leaves the reading on', async () => {
  const page = browser.context.pages().at(-1);
  await ask({ type: 'saveShields', changes: { guards: { originLines: false } } });
  await page.waitForTimeout(800);
  assert.deepEqual(await lines(page), []);
  await ask({ type: 'saveShields', changes: { guards: {} } });
  await page.waitForTimeout(800);
  assert.equal((await lines(page)).length, 1);
  await page.close();
});

test('YouTube and Instagram, over their own addresses', async () => {
  const section = { bodyHeader: { content: 'Made with AI' }, bodyText: { content: 'x', url: 'https://support.google.com/youtube/answer/15447836' }, attributionText: { content: 'Info from OpenAI' } };
  const data = { currentVideoEndpoint: { watchEndpoint: { videoId: 'abcdefghijk' } }, engagementPanels: [{ c: { structuredDescriptionContentRenderer: { items: [{ howThisWasMadeSectionViewModel: section }] } } }] };
  const pages = {
    'https://www.youtube.com/watch?v=abcdefghijk': `<ytd-watch-metadata><div id="title"><h1>Video</h1></div></ytd-watch-metadata><script>var ytInitialData = ${JSON.stringify(data)};</script>`,
    'https://www.instagram.com/explore/': `<article><header>someone</header><a href="/p/AAAAAAAAAA1/">1d</a></article><article><header>other</header><a href="/p/AAAAAAAAAA2/">2d</a><span>Captured with a camera</span></article><script type="application/json" data-sjs>${JSON.stringify({ m: { code: 'AAAAAAAAAA1', gen_ai_detection_method: { detection_method: 'C2PA_METADATA' } } })}</script>`,
  };
  const want = [['Made with AI · signed by OpenAI, read by YouTube'], ['Made with AI · Instagram read it in the file', 'Captured with a camera · Instagram says so, not the poster']];
  for (const [i, [url, body]] of Object.entries(pages).entries()) {
    const page = await browser.context.newPage();
    await page.route('**/*', (r) => r.fulfill({ contentType: 'text/html', body: r.request().url() === url ? `<!doctype html><meta charset="utf-8">${body}` : '' }));
    await page.goto(url);
    await page.waitForTimeout(1500);
    assert.deepEqual(await lines(page), want[i]);
    await page.close();
  }
});

test('a whole page: images and video, marked only where a file says something', async () => {
  const page = await visit(browser.context, at('gallery.example.com', '/gallery'), 1000);
  const { tabId } = await browser.ext.tabState();
  const r = await ask({ type: 'checkPage', tabId });
  const said = Object.fromEntries(r.found.map((f) => [f.url.split('/').at(-1), f.tone]));
  assert.deepEqual(said, { 'sealed.jpg': 'captured', 'ai.jpg': 'ai', 'altered.jpg': 'tampered', 'clip.mp4': 'ai' });
  assert.equal(r.failed, 1);
  assert.equal(r.checked, 5);
  assert.match(r.found.find((f) => f.kind === 'video').headline, /this video was generated by AI/);
  assert.ok(await page.evaluate(() => document.querySelector('scout-credentials')), 'the marks are on the page');
  if (process.env.SCOUT_SHOTS) await page.screenshot({ path: `${process.env.SCOUT_SHOTS}/gallery.png` });
});

test('a watermark is read on the device, and the credentials come back with a key', async () => {
  const { tabId } = await browser.ext.tabState();
  const url = at('gallery.example.com', '/plain.jpg');
  const model = (name, variant, side, square) => {
    const b = fixture(`trustmark/${name}`);
    return { variant, file: name, bytes: b.length, sha256: createHash('sha256').update(b).digest('hex'), side, square };
  };
  const found = model('found.onnx', 'P', 224, true);
  const nothing = model('nothing.onnx', 'Q', 256, false);
  const set = (v) => browser.probe.evaluate((x) => chrome.storage.local.set(x), v);
  const host = at('adobe.example.com', '');
  await set({ trustmarkHost: `${host}/models/`, trustmarkModels: [nothing], adobeMatchBase: `${host}/sbapi`, adobeManifestBase: host });
  assert.equal((await ask({ type: 'checkImage', tabId, url })).tone, 'none');
  assert.match((await ask({ type: 'findWatermark', tabId, url })).headline, /No TrustMark watermark/);

  await set({ trustmarkModels: [nothing, found] });
  const seen = await ask({ type: 'findWatermark', tabId, url });
  assert.match(seen.watermark, /^2\*[01]{68}$/);
  assert.ok(!server.seen.some((r) => r.url.startsWith('/sbapi')), 'without a key nothing goes to Adobe');

  await ask({ type: 'saveSettings', changes: { adobeKey: 'test-key' } });
  const back = await ask({ type: 'findWatermark', tabId, url });
  assert.match(back.headline, /^Recovered: Content Credentials say this is a camera capture/, JSON.stringify(back));
  const sent = server.seen.find((r) => r.url.startsWith('/sbapi'));
  assert.equal(sent.headers['x-api-key'], 'test-key');
  assert.equal(Buffer.from(new URLSearchParams(sent.url.split('?')[1]).get('hintValue'), 'base64').toString(), seen.watermark);

  await set({ trustmarkModels: [{ ...found, file: 'found.onnx?new', sha256: nothing.sha256 }] });
  const bad = await browser.ext.send({ type: 'findWatermark', tabId, url });
  assert.match(bad.error, /has changed since Scout was built/);
  if (process.env.SCOUT_SHOTS) {
    await browser.probe.setViewportSize({ width: 400, height: 1500 });
    await browser.context.pages().at(-1).bringToFront();
    await browser.probe.reload();
    await browser.probe.waitForTimeout(1200);
    await browser.probe.screenshot({ path: `${process.env.SCOUT_SHOTS}/panel.png` });
  }
});

test('a saved post keeps a history of its label', async () => {
  const url = at('www.tiktok.com', `/@x/video/${A}`);
  const page = await visit(browser.context, url, 1200);
  const { tabId } = await browser.ext.tabState();
  await ask({ type: 'watchStory', tabId });
  assert.equal((await browser.ext.panel(tabId)).watching, true);
  let [saved] = await ask({ type: 'getSavedPosts' });
  assert.equal(saved.now, 'Made with AI · the poster says so');

  labelA = {};
  await ask({ type: 'checkWatched', force: true });
  [saved] = await ask({ type: 'getSavedPosts' });
  assert.match(saved.states.at(-1).change, /^The label is gone/);
  assert.equal(saved.states.at(-1).via, 'daily');

  labelA = { moderationAigcLabelType: 1 };
  await page.reload();
  await page.waitForTimeout(1200);
  [saved] = await ask({ type: 'getSavedPosts' });
  assert.match(saved.states.at(-1).change, /^A label appeared: Made with AI · TikTok says so/);

  // A login wall is no evidence that a label is gone.
  await browser.probe.evaluate((u) => chrome.storage.local.get('savedPosts').then(({ savedPosts }) => {
    Object.values(savedPosts)[0].url = u;
    return chrome.storage.local.set({ savedPosts });
  }), at('www.tiktok.com', '/login'));
  await ask({ type: 'checkWatched', force: true });
  [saved] = await ask({ type: 'getSavedPosts' });
  assert.equal(saved.states.length, 3);
  assert.match(saved.error, /when you open it/);

  await ask({ type: 'unwatchStory', url });
  assert.deepEqual(await ask({ type: 'getSavedPosts' }), []);
});
