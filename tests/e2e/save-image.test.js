// Save image as PNG / JPG, with real files made by the browser itself. Chrome's
// own menu can't be clicked from a test, so the menu's handler is called.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { launch, startServer, visit } from './harness.js';

const files = {};
const image = (key, type) => () => ({ headers: { 'content-type': type }, body: files[key] });
let server, browser, port, page, tabId;
before(async () => {
  server = await startServer({
    '/page': '<!doctype html><title>Pics</title><img id="pic" src="/half-clear.webp" alt="Half a square"><a href="/x"><img id="linked" src="/0123456789abcdef0123.webp" alt="A red door"></a>',
    '/half-clear.webp': image('webp', 'image/webp'),
    '/0123456789abcdef0123.webp': image('webp', 'image/webp'),
    '/mislabeled.webp': image('jpg', 'image/webp'),
    '/icon.svg': () => ({ headers: { 'content-type': 'image/svg+xml' }, body: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="8"><rect width="16" height="8" fill="red"/></svg>' }),
    '/gone.webp': '<!doctype html><p>Not here</p>',
    '/members.webp': (req) => (req.headers.referer?.includes('pics.example') ? { headers: { 'content-type': 'image/webp' }, body: files.webp } : { status: 403, body: '' }),
    '/search*': () => ({ headers: { 'content-type': 'text/html' }, body: `<!doctype html><title>q</title><style>body{margin:0}#panel{position:fixed;right:0;top:60px;width:500px}</style><h3><a href="/imgres?imgurl=${encodeURIComponent(`http://photos.example:${port}/half-clear.webp`)}&imgrefurl=http%3A%2F%2Fphotos.example%2Fp&w=8&h=4"><img src="data:image/svg+xml,x" width="200" height="150"></a></h3><div id="panel"><div data-sci="0"><a href="http://photos.example/p"><img id="pic" src="https://encrypted-tbn0.gstatic.com/images?q=tbn:1" width="480" height="240"></a></div></div>` }),
  });
  port = server.port;
  browser = await launch();
  const made = await browser.probe.evaluate(async () => {
    const c = new OffscreenCanvas(8, 4);
    const x = c.getContext('2d');
    x.fillStyle = 'red';
    x.fillRect(0, 0, 4, 4);
    const out = {};
    for (const t of ['webp', 'jpeg']) out[t] = [...new Uint8Array(await (await c.convertToBlob({ type: `image/${t}`, quality: 1 })).arrayBuffer())];
    return out;
  });
  files.webp = Buffer.from(made.webp);
  files.jpg = Buffer.from(made.jpeg);
  page = await visit(browser.context, `http://pics.example:${port}/page`, 800);
  tabId = await browser.probe.evaluate(async () => (await chrome.tabs.query({})).find((t) => t.url.includes('/page')).id);
});
after(async () => {
  await browser?.close();
  server?.close();
});

// Saves, waits for the download and reads the file back.
async function save(url, format, more = {}) {
  const r = await browser.ext.send({ type: 'saveImage', url, format, tabId, page: `http://pics.example:${port}/page`, ...more });
  if (!r.ok) return { error: r.error?.message ?? r.error };
  const path = await browser.probe.evaluate(async () => {
    for (let i = 0; i < 40; i++) {
      const [d] = await chrome.downloads.search({ orderBy: ['-startTime'], limit: 1 });
      if (d?.state === 'complete') return d.filename;
      await new Promise((ok) => setTimeout(ok, 100));
    }
  });
  const bytes = await readFile(path);
  const look = await browser.probe.evaluate(async (b) => {
    const bmp = await createImageBitmap(new Blob([Uint8Array.from(b)]));
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    c.getContext('2d').drawImage(bmp, 0, 0);
    const at = (x) => [...c.getContext('2d').getImageData(x, 1, 1, 1).data];
    return { size: [bmp.width, bmp.height], left: at(0), right: at(bmp.width - 1) };
  }, [...bytes]);
  return { ...r.value, bytes, ...look, file: path.split('/').at(-1) };
}
const at = (p, u = 'pics.example') => `http://${u}:${port}${p}`;
const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 12);

test('WebP to PNG keeps clear areas; to JPG turns them white', async () => {
  const png = await save(at('/half-clear.webp'), 'png');
  assert.equal(png.bytes.subarray(1, 4).toString(), 'PNG');
  assert.match(png.file, /^half-clear( \(\d+\))?\.png$/);
  assert.deepEqual(png.size, [8, 4]);
  assert.equal(png.right[3], 0);
  const jpg = await save(at('/half-clear.webp'), 'jpg');
  assert.equal(jpg.bytes.subarray(0, 3).toString('hex'), 'ffd8ff');
  assert.match(jpg.file, /\.jpg$/);
  assert.ok(near(jpg.right, [255, 255, 255, 255]), String(jpg.right));
});

test('a file that already is a JPG is saved byte for byte, whatever the site calls it', async () => {
  assert.ok((await save(at('/mislabeled.webp'), 'jpg')).bytes.equals(files.jpg));
});

test('a small SVG is drawn large, and a picture with a code for a name uses its description', async () => {
  const svg = await save(at('/icon.svg'), 'png');
  assert.deepEqual(svg.size, [1024, 512]);
  await page.click('#linked', { button: 'right' });
  assert.match((await save(at('/0123456789abcdef0123.webp'), 'png')).file, /^A red door/);
});

test('blob pictures come from the page, and a page in place of an image says so', async () => {
  const blob = await page.evaluate(async () => URL.createObjectURL(await (await fetch('/half-clear.webp')).blob()));
  assert.deepEqual((await save(blob, 'png')).size, [8, 4]);
  assert.match((await save(at('/gone.webp'), 'png')).error, /didn’t return an image/);
});

test('a site that wants the request to come from its own page gets that', async () => {
  assert.deepEqual((await save(at('/members.webp'), 'png')).size, [8, 4]);
});

test('Google Images: the original, not the small copy', async () => {
  const g = await visit(browser.context, `http://www.google.com:${port}/search?q=x&udm=2`, 1500);
  const id = await browser.probe.evaluate(async () => (await chrome.tabs.query({})).find((t) => t.url.includes('/search')).id);
  await g.click('#pic', { button: 'right', position: { x: 300, y: 200 } });
  const r = await save('https://encrypted-tbn0.gstatic.com/images?q=tbn:1', 'png', { tabId: id, page: g.url() });
  assert.match(r.file ?? r.error, /^half-clear/);
  assert.equal(r.small, false);
  await g.close();
});
