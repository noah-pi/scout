// Saving videos, end to end with real files: a plain MP4, HLS in both kinds of
// pieces, encrypted HLS, DASH, a feed with two streams, a protected one, and
// the helper on the Mac. The files are eight seconds of ffmpeg's test pattern.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, startServer, visit } from './harness.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const FILES = fileURLToPath(new URL('../fixtures/video/', import.meta.url));
const TYPES = { m3u8: 'application/vnd.apple.mpegurl', mpd: 'application/dash+xml', ts: 'video/mp2t', m4s: 'video/iso.segment', mp4: 'video/mp4', bin: 'application/octet-stream' };

const MASTER = `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="en",DEFAULT=YES,URI="a.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=60000,RESOLUTION=160x90
low.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=200000,RESOLUTION=320x180,CODECS="avc1.64000c,mp4a.40.2",AUDIO="a"
v.m3u8
`;
const MPD = `<?xml version="1.0"?><MPD type="static" mediaPresentationDuration="PT8S"><Period>
<AdaptationSet mimeType="video/mp4"><Representation id="1" width="320" height="180" bandwidth="9" codecs="avc1.64000c"><BaseURL>dv.mp4</BaseURL><SegmentBase/></Representation></AdaptationSet>
<AdaptationSet mimeType="audio/mp4"><Representation id="2" bandwidth="9" codecs="mp4a.40.2"><BaseURL>da.mp4</BaseURL><SegmentBase/></Representation></AdaptationSet></Period></MPD>`;
const DRM = '#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://k",KEYFORMAT="com.apple.streamingkeydelivery"\n#EXTINF:8,\nts0.ts\n#EXT-X-ENDLIST\n';

// The player: like a site's, it fetches the playlist and shows a blob.
const playerPage = (title, players) => `<!doctype html><title>${title}</title><body style="margin:0">
${players.map((p, i) => `<article><video id="v${i}" style="display:block;width:480px;height:270px;background:#234" ${p.poster ? `poster="${p.poster}"` : ''}></video><p>${p.words ?? ''}</p>${p.link ? `<a href="${p.link}">1h</a>` : ''}</article>`).join('')}
<script>for (const [i, u] of ${JSON.stringify(players.map((p) => p.stream))}.entries()) { fetch(u); document.getElementById('v' + i).src = URL.createObjectURL(new MediaSource()); }</script></body>`;

let server, browser;
const referers = {};
function file(req) {
  const name = req.url.split('?')[0].split('/').pop();
  referers[name] = req.headers.referer ?? null;
  const type = TYPES[name.split('.').pop()];
  if (name === 'master.m3u8') return { headers: { 'content-type': type }, body: MASTER };
  if (name === 'story.mpd') return { headers: { 'content-type': type }, body: MPD };
  if (name === 'drm.m3u8') return { headers: { 'content-type': type }, body: DRM };
  if (!existsSync(join(FILES, name))) return { status: 404, body: '' };
  const all = readFileSync(join(FILES, name));
  const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
  if (!range) return { headers: { 'content-type': type, 'content-length': all.length, 'accept-ranges': 'bytes' }, body: all };
  const from = Number(range[1]);
  const to = Math.min(range[2] ? Number(range[2]) : all.length - 1, all.length - 1);
  return { status: 206, headers: { 'content-type': type, 'content-range': `bytes ${from}-${to}/${all.length}`, 'content-length': to - from + 1 }, body: all.subarray(from, to + 1) };
}

const routes = {
  '/m/*': file,
  '/plain': `<!doctype html><title>Council votes on rents</title><video controls style="width:480px;height:270px" src="/m/plain.mp4"></video>`,
  // This server only answers its own site's pages.
  '/picky/*': (req) => (/^http:\/\/news\.example/.test(req.headers.referer ?? '') ? file(req) : { status: 403, body: '' }),
  '/picky': playerPage('Picky', [{ stream: '/picky/ts.m3u8' }]),
  '/hls': playerPage('Separate sound', [{ stream: '/m/master.m3u8' }]),
  '/ts': playerPage('Old pieces', [{ stream: '/m/ts.m3u8' }]),
  '/enc': playerPage('Encrypted pieces', [{ stream: '/m/enc.m3u8' }]),
  '/dash': playerPage('Dash', [{ stream: '/m/story.mpd' }]),
  '/drm': playerPage('Protected', [{ stream: '/m/drm.m3u8' }]),
  '/feed': playerPage('Home', [
    { stream: '/m/111111111111/low.m3u8', poster: '/thumb/111111111111/a.jpg', words: 'First post', link: '/ann/status/111111111111' },
    { stream: '/m/222222222222/master.m3u8', poster: '/thumb/222222222222/b.jpg', words: 'Second post, the one', link: '/bea/status/222222222222' },
  ]),
  '/cut': playerPage('Cut short', [{ stream: '/cut/x.m3u8' }]),
  '/cut/*': (req) => (/x\.m3u8/.test(req.url) ? { headers: { 'content-type': TYPES.m3u8 }, body: readFileSync(join(FILES, 'ts.m3u8')) } : /ts3/.test(req.url) ? { status: 404, body: '' } : file(req)),
  '/none': '<!doctype html><title>No video</title><p>Words.</p>',
};

before(async () => {
  server = await startServer(routes);
  browser = await launch();
});
after(async () => {
  await browser?.close();
  server?.close();
});

const chipText = (p) => p.evaluate(() => {
  const bar = document.querySelector('scout-chip')?.shadowRoot?.querySelector('.chip');
  return bar && !bar.hidden ? bar.textContent : null;
});
const latest = (b, after) => b.probe.evaluate((t) => chrome.downloads.search({ orderBy: ['-startTime'], limit: 1, startedAfter: t }).then((l) => l[0] ?? null), after);
async function saved(b, after) {
  for (let i = 0; i < 80; i++) {
    const d = await latest(b, after);
    if (d?.state === 'complete') return d;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('nothing was saved');
}
const hasFfprobe = (() => {
  try {
    execFileSync('ffprobe', ['-version']);
    return true;
  } catch {
    return false;
  }
})();
// Both tracks, all eight seconds, and it decodes.
function plays(path, height = 180) {
  const bytes = readFileSync(path);
  for (const box of ['moov', 'avc1', 'mp4a']) assert.ok(bytes.includes(box), `${box} is in the file`);
  if (!hasFfprobe) return;
  const { streams, format } = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', path]));
  assert.deepEqual(streams.map((s) => s.codec_type).sort(), ['audio', 'video']);
  assert.equal(streams.find((s) => s.codec_type === 'video').height, height);
  assert.ok(Math.abs(Number(format.duration) - 8) < 0.2, `eight seconds (${format.duration})`);
  assert.equal(execFileSync('ffmpeg', ['-v', 'error', '-i', path, '-f', 'null', '-'], { stdio: ['ignore', 'pipe', 'pipe'] }).toString(), '');
  return format.tags;
}
async function open(path) {
  const page = await visit(browser.context, `http://news.example:${server.port}${path}`, 900);
  await page.bringToFront();
  return page;
}
// Saves the way the panel does, by tab.
async function save(path) {
  const page = await open(path);
  const tabId = await browser.probe.evaluate((u) => chrome.tabs.query({}).then((l) => l.find((t) => t.url === u).id), page.url());
  const at = new Date().toISOString();
  const answer = await browser.ext.send({ type: 'videoSave', tabId });
  return { page, at, answer };
}

test('point at a video for a second, press Save video, and the file is the site’s own, byte for byte', async () => {
  const page = await open('/plain');
  const at = new Date().toISOString();
  await page.hover('video');
  await page.waitForTimeout(400);
  assert.equal(await chipText(page), null, 'not before a second');
  await page.waitForTimeout(1000);
  assert.equal(await chipText(page), 'Save video');
  await page.evaluate(() => document.querySelector('scout-chip').shadowRoot.querySelector('button').click());
  await page.waitForTimeout(500);
  assert.equal(await latest(browser, at), null, 'a page can’t press it');
  await page.locator('scout-chip').locator('button').click();
  const d = await saved(browser, at);
  assert.deepEqual(readFileSync(d.filename), readFileSync(join(FILES, 'plain.mp4')));
  assert.match(d.filename, /Scout videos\/Council votes on rents - news\.example - \d{4}-\d\d-\d\d( \(\d+\))?\.mp4$/);
  await page.waitForFunction(() => /^Saved to Downloads\/Scout videos/.test(document.querySelector('scout-chip').shadowRoot.querySelector('.chip').textContent), null, { timeout: 5000 });
  await page.close();
});

for (const [path, what] of [['/hls', 'HLS with separate sound, at its largest size'], ['/ts', 'HLS in transport-stream pieces'], ['/enc', 'HLS with ordinary encryption'], ['/dash', 'DASH']])
  test(`${what} becomes one MP4 with its source inside`, async () => {
    const { page, at, answer } = await save(path);
    assert.ok(answer.ok, answer.error);
    const d = await saved(browser, at);
    const tags = plays(d.filename);
    assert.ok(readFileSync(d.filename).includes(`Saved by Scout from http://news.example:${server.port}${path}`), 'the page’s address is in the file');
    if (tags) assert.match(tags.date, /^\d{4}-\d\d-\d\d/);
    await page.close();
  });

test('a server that checks where the request comes from still answers, and the rule for it is gone afterwards', async () => {
  const { page, at, answer } = await save('/picky');
  assert.ok(answer.ok, answer.error);
  plays((await saved(browser, at)).filename);
  assert.equal(referers['ts0.ts'], `http://news.example:${server.port}/`, 'the site, not the page');
  await page.waitForTimeout(500);
  const rules = await browser.probe.evaluate(() => chrome.declarativeNetRequest.getSessionRules());
  assert.deepEqual(rules.filter((r) => r.id >= 950_000 && r.id < 951_000), []);
  const left = await browser.ext.session();
  assert.deepEqual(Object.keys(left).filter((k) => k.startsWith('video:')), []);
  await page.close();
});

test('in a feed, the video you point at is the one saved, named after its own post', async () => {
  const page = await open('/feed');
  const at = new Date().toISOString();
  await page.hover('#v1');
  await page.waitForTimeout(1300);
  await page.locator('scout-chip').locator('button').click();
  const d = await saved(browser, at);
  plays(d.filename);
  assert.match(d.filename, /Second post, the one - news\.example/);
  assert.ok(readFileSync(d.filename).includes('/bea/status/222222222222'), 'the post’s address, not the feed’s');
  await page.close();
});

test('a protected video is refused in plain words, and nothing is saved', async () => {
  const { page, at, answer } = await save('/drm');
  assert.equal(answer.ok, false);
  assert.match(answer.error, /protected \(DRM\)/);
  assert.equal(await latest(browser, at), null);
  await page.close();
});

test('a video missing a piece is not passed off as saved', async () => {
  const { page, at } = await save('/cut');
  await page.waitForFunction(() => /HTTP 404|didn’t keep it|broke off/.test(document.querySelector('scout-chip')?.shadowRoot.querySelector('.chip').textContent ?? ''), null, { timeout: 20_000 });
  assert.equal(await latest(browser, at), null);
  await page.close();
});

test('no video on the page', async () => {
  const { page, answer } = await save('/none');
  assert.match(answer.error, /doesn’t see a video/);
  await page.close();
});

test('a YouTube address opens the one-time setup, with a Terminal way for computers that block it', async () => {
  const made = browser.context.waitForEvent('page');
  const page = await open('/none');
  const mine = await made;
  assert.ok(mine);
  const tabId = await browser.probe.evaluate((u) => chrome.tabs.query({}).then((l) => l.find((t) => t.url === u).id), page.url());
  const next = browser.context.waitForEvent('page');
  const answer = await browser.ext.send({ type: 'videoSave', tabId, video: { frame: 'https://www.youtube.com/shorts/jNQXAC9IVRw', page: 'https://www.youtube.com/shorts/jNQXAC9IVRw' } });
  assert.deepEqual(answer.value, { setup: true });
  const setup = await next;
  await setup.waitForSelector('#by-hand:not([hidden])');
  assert.match(await setup.textContent('#install'), /helper\/install\.sh \| bash$/);
  assert.equal(await setup.textContent('#command'), "~/.scout/scout-video 'https://www.youtube.com/watch?v=jNQXAC9IVRw'");
  assert.equal(await setup.isVisible('#allow'), true);
  await setup.close();
  await page.close();
});

// The real helper and Chrome's real messaging, with a stand-in for yt-dlp. The
// permission is asked for with a prompt no test can press, so this copy of
// Scout has it from the start.
test('with the helper set up, a YouTube video goes through it, and Cancel stops it', async () => {
  const work = mkdtempSync(join(tmpdir(), 'scout-helper-'));
  const extension = join(work, 'scout');
  mkdirSync(extension);
  for (const part of ['data', 'dist', 'icons', 'rules', 'src', 'web_accessible_resources']) cpSync(join(ROOT, part), join(extension, part), { recursive: true });
  const manifest = JSON.parse(readFileSync(join(ROOT, 'manifest.json'), 'utf8'));
  writeFileSync(join(extension, 'manifest.json'), JSON.stringify({ ...manifest, permissions: [...manifest.permissions, 'nativeMessaging'], optional_permissions: [] }));

  const stub = join(work, 'stub');
  mkdirSync(stub);
  writeFileSync(join(stub, 'imageio_ffmpeg.py'), 'def get_ffmpeg_exe():\n    return "ffmpeg"\n');
  writeFileSync(join(stub, 'yt_dlp.py'), `
import json, pathlib, sys, time
args = sys.argv
url = args[-1]
pathlib.Path(${JSON.stringify(join(work, 'args.json'))}).write_text(json.dumps(args))
if "SIGNIN00000" in url and "--cookies-from-browser" not in args:
    print("ERROR: [youtube] x: Sign in to confirm you’re not a bot"); sys.exit(1)
for i in range(1, 4):
    print("SCOUT avc1 %d 4" % i, flush=True); time.sleep(0.4)
if "SLOW0000000" in url:
    time.sleep(60)
out = pathlib.Path(args[args.index("-P") + 1]) / "A film.mp4"
out.write_bytes(b"film")
print("SCOUTFILE", out)
`);
  const host = join(work, 'host.sh');
  writeFileSync(host, `#!/bin/bash\nexport PYTHONPATH="${stub}" SCOUT_VIDEO_OUT="${work}/out"\nexec python3 "${join(ROOT, 'helper/scout_video.py')}" "$@"\n`);
  chmodSync(host, 0o755);
  const profile = join(work, 'profile');
  mkdirSync(join(profile, 'NativeMessagingHosts'), { recursive: true });
  const origin = /SCOUT_ID=([a-p]{32})/.exec(readFileSync(join(ROOT, 'helper/install.sh'), 'utf8'))[1];
  writeFileSync(join(profile, 'NativeMessagingHosts', 'com.noahpi.scout_video.json'), JSON.stringify({ name: 'com.noahpi.scout_video', description: 'test', path: host, type: 'stdio', allowed_origins: [`chrome-extension://${origin}/`] }));

  const b = await launch({ extension, profile });
  try {
    assert.equal(new URL(b.probe.url()).host, origin, 'the installer names Scout’s own ID');
    const page = await visit(b.context, `http://news.example:${server.port}/none`, 500);
    await page.bringToFront();
    const tabId = await b.probe.evaluate((u) => chrome.tabs.query({}).then((l) => l.find((t) => t.url === u).id), page.url());
    const ask = (id) => b.ext.send({ type: 'videoSave', tabId, video: { frame: `https://www.youtube.com/watch?v=${id}`, page: 'https://www.youtube.com/' } });
    const says = (re) => page.waitForFunction((s) => new RegExp(s).test(document.querySelector('scout-chip')?.shadowRoot.querySelector('.chip:not([hidden])')?.textContent ?? ''), re.source, { timeout: 10_000 });

    // The setup page, opened when the helper is there already, saves by itself.
    const setup = await b.context.newPage();
    await setup.goto(`chrome-extension://${origin}/src/video/setup.html#${encodeURIComponent('https://www.youtube.com/watch?v=aaaaaaaaaaa')}`);
    await setup.waitForFunction(() => /It’s in Downloads\/Scout videos\/A film\.mp4/.test(document.querySelector('#state').textContent), null, { timeout: 10_000 });
    await setup.close();
    await page.bringToFront();

    await ask('jNQXAC9IVRw');
    await says(/Saving… \d+%Cancel/);
    await says(/Saved to Downloads\/Scout videos\/A film\.mp4/);
    const args = JSON.parse(readFileSync(join(work, 'args.json'), 'utf8'));
    assert.deepEqual(args.slice(-2), ['--', 'https://www.youtube.com/watch?v=jNQXAC9IVRw']);

    await ask('SLOW0000000');
    await says(/Saving…/);
    const running = () => {
      try {
        return execFileSync('pgrep', ['-f', 'SLOW0000000']).toString().trim();
      } catch {
        return '';
      }
    };
    assert.ok(running());
    await page.locator('scout-chip').locator('button', { hasText: 'Cancel' }).click();
    await page.waitForTimeout(1500);
    assert.equal(running(), '', 'yt-dlp stops too');

    await ask('SIGNIN00000');
    await says(/wants a sign-in for this one\.Use my sign-in/);
    await page.locator('scout-chip').locator('button', { hasText: 'Use my sign-in' }).click();
    await says(/Saved to Downloads/);
    assert.ok(JSON.parse(readFileSync(join(work, 'args.json'), 'utf8')).includes('--cookies-from-browser'), 'only after you said so');
  } finally {
    await b.close();
  }
});
