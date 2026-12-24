// Reading playlists, picking a version, matching a stream to a video, names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dashToHls, isoSeconds, matchStreams, mediaFacts, oneVariant, parseMaster, terminalCommand, videoName, youtubeUrl } from '../src/shared/video.js';
import { videosInText } from '../src/shared/sitevideos.js';

const BASE = 'https://v.example/a/master.m3u8?t=1';
const MASTER = `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="au",NAME="Español",DEFAULT=NO,URI="es.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="au",NAME="English",DEFAULT=YES,URI="en.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360,CODECS="avc1.4d401e,mp4a.40.2",AUDIO="au"
360.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=9000000,RESOLUTION=3840x2160,CODECS="av01.0.12M.08,mp4a.40.2",AUDIO="au"
2160.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=4000000,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2",AUDIO="au"
/b/1080.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=64000,CODECS="mp4a.40.2"
sound.m3u8`;

test('keeps the largest version a Mac opens, with its default sound', () => {
  const one = oneVariant(parseMaster(MASTER, BASE));
  assert.equal(one.video, 'https://v.example/b/1080.m3u8');
  assert.equal(one.audio, 'https://v.example/a/en.m3u8');
  assert.equal(one.text.split('#EXT-X-STREAM-INF').length, 2, 'one version only');
});

test('AV1 is kept when there is nothing else', () => {
  const only = MASTER.split('\n').filter((l, i, all) => !/avc1/.test(l) && !/avc1/.test(all[i - 1] ?? '')).join('\n');
  assert.equal(oneVariant(parseMaster(only, BASE)).video, 'https://v.example/a/2160.m3u8');
});

test('length, live and protection from a media playlist', () => {
  const vod = '#EXTM3U\n#EXTINF:4.0,\na.ts\n#EXTINF:2.5,\nb.ts\n#EXT-X-ENDLIST';
  assert.deepEqual(mediaFacts(vod), { duration: 6.5, segments: 2, drm: false, live: false });
  assert.equal(mediaFacts(vod.replace('#EXT-X-ENDLIST', '')).live, true);
  assert.equal(mediaFacts(`${vod}\n#EXT-X-KEY:METHOD=AES-128,URI="k"`).drm, false, 'plain HLS encryption is not DRM');
  assert.equal(mediaFacts(`${vod}\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://x",KEYFORMAT="com.apple.streamingkeydelivery"`).drm, true);
});

const mpd = (set, extra = '') => `<?xml version="1.0"?><MPD type="static" mediaPresentationDuration="PT1M2.5S"><Period>${extra}
<AdaptationSet contentType="video">${set}</AdaptationSet>
<AdaptationSet mimeType="audio/mp4"><Representation id="s" bandwidth="1" codecs="mp4a.40.2"><BaseURL>s.mp4?a=1&amp;b=2</BaseURL><SegmentBase indexRange="0-1"/></Representation></AdaptationSet></Period></MPD>`;

test('DASH with a fixed segment length', () => {
  const d = dashToHls(mpd('<SegmentTemplate timescale="10" duration="300" startNumber="1" initialization="$RepresentationID$/i.mp4" media="$RepresentationID$/$Number%03d$.m4s"/><Representation id="lo" height="360" width="640" bandwidth="5" codecs="avc1.4d401e"/><Representation id="hi" height="720" width="1280" bandwidth="9" codecs="avc1.4d401f"/>'), 'https://d.example/x/m.mpd');
  const v = d.playlists['https://scout.invalid/video.m3u8'];
  assert.match(v, /URI="https:\/\/d\.example\/x\/hi\/i\.mp4"/);
  assert.deepEqual(v.match(/hi\/\d+\.m4s/g), ['hi/001.m4s', 'hi/002.m4s', 'hi/003.m4s']);
  assert.match(v, /#EXTINF:2\.50000/, 'the last piece is short');
  assert.match(d.playlists['https://scout.invalid/audio.m3u8'], /s\.mp4\?a=1&b=2/);
});

test('DASH with a timeline', () => {
  const d = dashToHls(mpd('<Representation id="v" height="720" codecs="avc1.4d401f"><SegmentTemplate timescale="1000" media="t$Time$.m4s"><SegmentTimeline><S t="0" d="20000" r="1"/><S d="22500"/></SegmentTimeline></SegmentTemplate></Representation>'), 'https://d.example/m.mpd');
  assert.deepEqual(d.playlists['https://scout.invalid/video.m3u8'].match(/t\d+\.m4s/g), ['t0.m4s', 't20000.m4s', 't40000.m4s']);
});

test('DASH in several languages keeps the main one, not the biggest', () => {
  const audio = (lang, bandwidth, role = '') => `<AdaptationSet contentType="audio" lang="${lang}">${role && `<Role value="${role}"/>`}<Representation bandwidth="${bandwidth}" codecs="mp4a.40.2"><BaseURL>${lang}${bandwidth}.mp4</BaseURL></Representation></AdaptationSet>`;
  const xml = `<MPD type="static" mediaPresentationDuration="PT9S"><Period><AdaptationSet contentType="video"><Representation height="9" codecs="avc1.4d"><BaseURL>v.mp4</BaseURL></Representation></AdaptationSet>${audio('de', 900)}${audio('en', 100, 'main')}${audio('en', 200)}</Period></MPD>`;
  assert.match(dashToHls(xml, 'https://d.example/m.mpd').playlists['https://scout.invalid/audio.m3u8'], /en200\.mp4/);
});

test('DASH that is protected or live says so', () => {
  assert.equal(dashToHls(mpd('<ContentProtection schemeIdUri="urn:x"/><Representation/>'), BASE).drm, true);
  assert.equal(dashToHls('<MPD type="dynamic"></MPD>', BASE).live, true);
  assert.equal(isoSeconds('PT1H2M3.5S'), 3723.5);
});

test('a stream has to match the video by ID or by length', () => {
  const streams = [{ url: 'https://video.twimg.com/ext_tw_video/1111111111111/pu/pl/abc.m3u8', duration: 30 }, { url: 'https://video.twimg.com/ext_tw_video/2222222222222/pu/pl/def.m3u8', duration: 31 }];
  const poster = 'https://pbs.twimg.com/ext_tw_video_thumb/2222222222222/pu/img/zzz.jpg';
  assert.deepEqual(matchStreams(streams, { poster, duration: 30 }).map((s) => s.duration), [31]);
  assert.deepEqual(matchStreams(streams, { duration: 30.2 }).map((s) => s.duration), [30, 31]);
  assert.deepEqual(matchStreams(streams, { duration: 90 }), [], 'an ad’s stream is not the story’s');
  assert.deepEqual(matchStreams(streams, {}), [], 'two streams and nothing to tell them apart');
  assert.equal(matchStreams(streams.slice(0, 1), {}).length, 1);
});

test('names and addresses', () => {
  const at = new Date(2026, 11, 24, 0, 30);
  assert.equal(videoName({ title: '(3) What/ever: “a” | b..', url: 'https://www.news.example/x', at }), 'Scout videos/What ever “a” b… - news.example - 2026-12-24.mp4');
  assert.equal(videoName({ title: '', url: 'https://m.x.com/', at }), 'Scout videos/x.com - 2026-12-24.mp4');
  assert.equal(youtubeUrl('https://www.youtube-nocookie.com/embed/jNQXAC9IVRw?rel=0'), 'https://www.youtube.com/watch?v=jNQXAC9IVRw');
  assert.equal(youtubeUrl('https://youtu.be/jNQXAC9IVRw?t=3'), 'https://www.youtube.com/watch?v=jNQXAC9IVRw');
  assert.equal(youtubeUrl('https://notyoutube.com/watch?v=jNQXAC9IVRw'), null);
  assert.equal(terminalCommand("https://a.example/'; rm x"), "~/.scout/scout-video 'https://a.example/%27;%20rm%20x'");
});

test('file addresses in the sites’ own data', () => {
  const ig = { data: { items: [{ code: 'DAbc_12345', carousel_media: [{ image: 1 }, { video_versions: [{ width: 480, url: 'https://c.example/s.mp4' }, { width: 1080, url: 'https://c.example/l.mp4' }] }] }] } };
  assert.deepEqual(videosInText(`for (;;);${JSON.stringify(ig)}`, 'Instagram'), [{ id: 'DAbc_12345', urls: ['https://c.example/l.mp4', 'https://c.example/s.mp4'] }]);
  const tt = { itemList: [{ id: '7300000000000000000', video: { playAddr: 'https://t.example/p.mp4', bitrateInfo: [{ Bitrate: 1, PlayAddr: { Height: 540, UrlList: ['https://t.example/a'] } }, { Bitrate: 2, PlayAddr: { Height: 1080, UrlList: ['https://t.example/b'] } }] } }] };
  assert.deepEqual(videosInText(JSON.stringify(tt), 'TikTok')[0].urls, ['https://t.example/b', 'https://t.example/a', 'https://t.example/p.mp4']);
});
