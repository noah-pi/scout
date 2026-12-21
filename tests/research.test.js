// Research tools: clean links, citations, the archive's record, transcripts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeCleaner, shareClean, shareCleanText, shortForm, unAmp } from '../src/shared/cleanurl.js';
import { buildCleanRules, expandRule } from '../scripts/clean-rules.mjs';
import { format, formatList, itemFromMeta, mergeCsl, normalizeDate, parseName, parseNames, toCsl } from '../src/shared/cite.js';
import { archiveLinks, parseAvailable, parseCdx, parseSparkline, rescuable, summarize, tsToIso } from '../src/shared/wayback.js';
import { findQuote, mergeRolling, paragraphs, parseGetTranscript, parseJson3, parseVtt, quoteLine, timeLink, toSrt, toText, toVtt } from '../src/shared/transcript.js';

const clearurls = JSON.parse(readFileSync(new URL('../data/clearurls.json', import.meta.url)));
const clean = makeCleaner(clearurls);

// ---- Clean links ---------------------------------------------------------------

test('clean links strips global and site tracking, keeps what names the page', () => {
  const r = clean('https://www.example.com/story?id=42&utm_source=twitter&utm_medium=social&fbclid=abc#top');
  assert.equal(r.url, 'https://www.example.com/story?id=42#top');
  assert.deepEqual(r.removed.sort(), ['fbclid', 'utm_medium', 'utm_source']);
  // ClearURLs' Amazon rules: a pattern (pd_rd_*) and a path rule (/ref=…).
  const amazon = clean('https://www.amazon.com/Some-Book/dp/0141439513/ref=sr_1_1?crid=2X&keywords=book&qid=1700000000&pd_rd_w=abc&th=1');
  assert.ok(!/crid|qid|pd_rd_w|ref=sr/.test(amazon.url), amazon.url);
  assert.equal(clean('https://www.amazon.com/Some-Book/dp/0141439513/ref=sr_1_1?qid=1', { short: true }).url, 'https://www.amazon.com/dp/0141439513');
});

test('gift and friend links keep their token', () => {
  const nyt = clean('https://www.nytimes.com/2025/03/03/us/story.html?unlocked_article_code=1.ABC.xyz&smid=url-share');
  assert.equal(nyt.url, 'https://www.nytimes.com/2025/03/03/us/story.html?unlocked_article_code=1.ABC.xyz');
  assert.match(clean('https://www.washingtonpost.com/a/2025/?pwapi_token=eyJ0&itid=x').url, /pwapi_token=eyJ0$/);
  assert.match(clean('https://www.wsj.com/articles/x?st=abc123&reflink=desktopwebshare_permalink').url, /\?st=abc123$/);
  assert.match(clean('https://medium.com/@a/post-1a2b?sk=deadbeef&source=friends_link').url, /\?sk=deadbeef$/);
});

test('redirect wrappers and AMP caches unwrap to the real page', () => {
  assert.equal(clean('https://www.google.com/url?sa=t&url=https%3A%2F%2Fexample.org%2Fa%3Fx%3D1%26utm_source%3Dg&usg=AOv').url, 'https://example.org/a?x=1');
  assert.equal(unAmp('https://www.google.com/amp/s/www.theguardian.com/world/2025/mar/03/story/amp'), 'https://www.theguardian.com/world/2025/mar/03/story/amp');
  assert.equal(unAmp('https://www-bbc-com.cdn.ampproject.org/c/s/www.bbc.com/news/articles/x.amp'), 'https://www.bbc.com/news/articles/x.amp');
  assert.equal(unAmp('https://example.com/amp/s/nope'), null);
});

test('share buttons: YouTube si, Instagram igsh, X s and t, nothing else touched', () => {
  assert.equal(shareClean('https://youtu.be/dQw4w9WgXcQ?si=AbCdEf123&t=42'), 'https://youtu.be/dQw4w9WgXcQ?t=42');
  assert.equal(shareClean('https://www.instagram.com/p/C1x/?igsh=MWQ1ZGUx'), 'https://www.instagram.com/p/C1x/');
  assert.equal(shareClean('https://x.com/user/status/1?s=20&t=abc'), 'https://x.com/user/status/1');
  assert.equal(shareClean('https://example.com/?q=a%20b+c'), 'https://example.com/?q=a%20b+c');
  assert.equal(shareCleanText('Watch this: https://youtu.be/abc?si=zz. So good'), 'Watch this: https://youtu.be/abc. So good');
  // Referral codes stay unless asked.
  assert.equal(shareClean('https://x.substack.com/p/post?r=1abc'), 'https://x.substack.com/p/post?r=1abc');
  assert.equal(shareClean('https://x.substack.com/p/post?r=1abc', { referral: true }), 'https://x.substack.com/p/post');
});

test('short forms', () => {
  assert.equal(shortForm('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s&list=PL1'), 'https://youtu.be/dQw4w9WgXcQ?t=42');
  assert.equal(shortForm('https://www.amazon.co.uk/gp/product/B0ABCDEFGH?psc=1'), 'https://www.amazon.co.uk/dp/B0ABCDEFGH');
  assert.equal(shortForm('https://example.com/a?b=1'), 'https://example.com/a?b=1');
});

test('Chrome rules from ClearURLs: exact names only, RE2-safe, one per site', () => {
  assert.deepEqual(expandRule('srs?'), ['srs', 'sr']);
  assert.deepEqual(expandRule('(?:%3F)?fb_(?:source|ref)'), ['fb_source', 'fb_ref']);
  assert.equal(expandRule('p[fd]_rd_[a-z]*'), null);
  assert.deepEqual(expandRule('(?:%3F)?ref_?'), ['ref_', 'ref']);
  const { rules } = buildCleanRules(clearurls);
  const ids = rules.map((r) => r.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const r of rules) {
    assert.deepEqual(r.condition.resourceTypes, ['main_frame']);
    if (r.condition.regexFilter) assert.ok(!/\(\?[=!<]/.test(r.condition.regexFilter), r.condition.regexFilter);
    for (const name of r.action.redirect?.transform?.queryTransform?.removeParams ?? []) assert.ok(!/^(st|sk|unlocked_article_code|pwapi_token|gift)$/i.test(name), name);
  }
  const global = rules[0].action.redirect.transform.queryTransform.removeParams;
  for (const n of ['utm_source', 'fbclid', 'gclid', 'mc_eid', '_ga']) assert.ok(global.includes(n), n);
  assert.ok(!global.includes('mc'), 'the over-broad [a-z]?mc rule is skipped');
  // The committed file is what the generator makes.
  assert.deepEqual(JSON.parse(readFileSync(new URL('../rules/clean-urls.json', import.meta.url))), rules);
});

// ---- Citations ---------------------------------------------------------------------

test('names: bylines, particles, organizations, roles', () => {
  assert.deepEqual(parseName('By Jane Doe'), { family: 'Doe', given: 'Jane' });
  assert.deepEqual(parseName('Ludwig van Beethoven'), { family: 'van Beethoven', given: 'Ludwig' });
  assert.deepEqual(parseName('Doe, Jane'), { family: 'Doe', given: 'Jane' });
  assert.deepEqual(parseName('The Associated Press'), { literal: 'The Associated Press' });
  assert.equal(parseName('Staff Writer'), null);
  assert.deepEqual(parseNames('By Jane Doe and John Roe').map((n) => n.family), ['Doe', 'Roe']);
  assert.deepEqual(parseNames('Jane Doe, John Roe & Ann Poe').map((n) => n.family), ['Doe', 'Roe', 'Poe']);
  assert.deepEqual(parseNames(['Jane Doe', 'Jane Doe']).length, 1);
});

test('dates keep the day the page states', () => {
  assert.equal(normalizeDate('2025-03-03T23:30:00-08:00'), '2025-03-03');
  assert.equal(normalizeDate('2025/3/4'), '2025-03-04');
  assert.equal(normalizeDate('20250305'), '2025-03-05');
  assert.equal(normalizeDate('nonsense'), '');
});

const NEWS_META = {
  og: { title: 'The Lighthouse Keepers’ Last Summer | The Example Times', site_name: 'The Example Times', type: 'article' },
  meta: { author: ['Jane Doe'], 'article:published_time': '2025-03-03T10:00:00Z' },
  ld: [{ '@type': 'NewsArticle', headline: 'The Lighthouse Keepers’ Last Summer', author: [{ '@type': 'Person', name: 'Jane Doe' }, { '@type': 'Person', name: 'John Roe' }], datePublished: '2025-03-03T10:00:00Z', publisher: { name: 'The Example Times' } }],
};
const news = itemFromMeta(NEWS_META, { url: 'https://www.example-times.com/2025/03/03/lighthouses', accessed: '2026-12-21' });

test('a news story in each style', () => {
  assert.equal(news.type, 'article-newspaper');
  assert.equal(news.title, 'The Lighthouse Keepers’ Last Summer');
  assert.equal(format(news, 'chicago-note').text, 'Jane Doe and John Roe, “The Lighthouse Keepers’ Last Summer,” The Example Times, March 3, 2025, https://www.example-times.com/2025/03/03/lighthouses.');
  assert.equal(format(news, 'chicago-note').html.includes('<i>The Example Times</i>'), true);
  assert.equal(format(news, 'chicago-bib').text, 'Doe, Jane, and John Roe. “The Lighthouse Keepers’ Last Summer.” The Example Times, March 3, 2025. https://www.example-times.com/2025/03/03/lighthouses.');
  assert.equal(format(news, 'apa').text, 'Doe, J., & Roe, J. (2025, March 3). The Lighthouse Keepers’ Last Summer. The Example Times. https://www.example-times.com/2025/03/03/lighthouses');
  assert.equal(format(news, 'mla').text, 'Doe, Jane, and John Roe. “The Lighthouse Keepers’ Last Summer.” The Example Times, 3 Mar. 2025, www.example-times.com/2025/03/03/lighthouses.');
  assert.equal(format(news, 'ap').text, 'according to a March 3, 2025, The Example Times story by Jane Doe and John Roe headlined “The Lighthouse Keepers’ Last Summer” (https://www.example-times.com/2025/03/03/lighthouses)');
  const sept = { ...news, issued: '2025-09-03' };
  assert.match(format(sept, 'ap').text, /Sept\. 3, 2025/);
  assert.match(format(sept, 'mla').text, /3 Sept\. 2025/);
  assert.match(format(news, 'bibtex').text, /^@online\{doe2025lighthouse,\n {2}author = \{Doe, Jane and Roe, John\}/);
  assert.match(format(news, 'ris').text, /^TY {2}- NEWS\nAU {2}- Doe, Jane\nAU {2}- Roe, John\nTI {2}- The Lighthouse/);
  assert.match(format({ ...news, archived: 'https://web.archive.org/web/20250304000000/https://x' }, 'chicago-note').text, /Archived at https:\/\/web\.archive\.org/);
});

test('a title with its own question mark takes no extra comma', () => {
  const q = { ...news, title: 'Who Keeps the Light?' };
  assert.match(format(q, 'chicago-note').text, /“Who Keeps the Light\?” The Example Times/);
  assert.match(format(q, 'mla').text, /“Who Keeps the Light\?” The Example Times/);
});

test('a journal article, from Highwire tags and a DOI record', () => {
  const item = itemFromMeta({ highwire: { title: 'Light and Sea', authors: ['Doe, Jane', 'Roe, John'], journal_title: 'Journal of Coasts', volume: '12', issue: '3', firstpage: '45', lastpage: '67', date: '2020/05/01', doi: '10.1234/joc.2020.3' } }, { url: 'https://journal.example/joc/12/3/45', accessed: '2026-12-21' });
  assert.equal(item.type, 'article-journal');
  assert.equal(format(item, 'apa').text, 'Doe, J., & Roe, J. (2020, May 1). Light and Sea. Journal of Coasts, 12(3), 45–67. https://doi.org/10.1234/joc.2020.3');
  assert.equal(format(item, 'chicago-note').text, 'Jane Doe and John Roe, “Light and Sea,” Journal of Coasts 12, no. 3 (2020): 45–67, https://doi.org/10.1234/joc.2020.3.');
  const merged = mergeCsl(item, { type: 'journal-article', title: 'Light and Sea: A Study', author: [{ family: 'Doe', given: 'Jane Q.' }], 'container-title': 'Journal of Coasts', issued: { 'date-parts': [[2020, 5]] }, page: '45-67', DOI: '10.1234/joc.2020.3' });
  assert.equal(merged.title, 'Light and Sea: A Study');
  assert.equal(merged.issued, '2020-05');
  assert.equal(merged.pages, '45–67');
  assert.equal(toCsl(merged).DOI, '10.1234/joc.2020.3');
});

test('a YouTube video, cited at a moment', () => {
  const item = itemFromMeta({ youtube: { id: 'dQw4w9WgXcQ', title: 'How Lighthouses Work', channel: 'Coast Channel', published: '2024-11-02', length: 754, at: 125 } }, { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', accessed: '2026-12-21' });
  assert.equal(item.type, 'video');
  assert.equal(format(item, 'chicago-note').text, 'Coast Channel, “How Lighthouses Work,” YouTube video, 12:34, November 2, 2024, at 2:05, https://www.youtube.com/watch?v=dQw4w9WgXcQ.');
  assert.equal(format(item, 'apa').text, 'Coast Channel. (2024, November 2). How Lighthouses Work [Video]. YouTube. https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(format(item, 'mla').text, '“How Lighthouses Work.” YouTube, uploaded by Coast Channel, 2 Nov. 2024, www.youtube.com/watch?v=dQw4w9WgXcQ.');
});

test('a page with no byline or date', () => {
  const item = itemFromMeta({ title: 'Tide tables', h1: 'Tide tables' }, { url: 'https://tides.example.org/tables', accessed: '2026-12-21' });
  assert.equal(format(item, 'chicago-note').text, '“Tide tables,” tides.example.org, accessed December 21, 2026, https://tides.example.org/tables.');
  assert.equal(format(item, 'apa').text, 'Tide tables. (n.d.). tides.example.org. Retrieved December 21, 2026, from https://tides.example.org/tables');
  assert.match(format(item, 'mla').text, /Accessed 21 Dec\. 2026\.$/);
});

test('a bibliography sorts by author', () => {
  const b = { ...news, authors: [{ family: 'Adams', given: 'Ann' }], url: 'https://b.example' };
  const out = formatList([news, b], 'chicago-bib').text.split('\n');
  assert.match(out[0], /^Adams, Ann\./);
  assert.match(formatList([news, b], 'chicago-note').text, /^1\. Jane Doe/);
});

// ---- The archive's record ---------------------------------------------------------------

test('archive record: sparkline, CDX, available, links', () => {
  assert.equal(tsToIso('20190312104500'), '2019-03-12T10:45:00Z');
  const info = parseSparkline({ years: { 2019: [0, 0, 3, 0, 0, 0, 0, 0, 0, 0, 0, 1], 2024: [2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, first_ts: '20190312104500', last_ts: '20240105000000' });
  assert.deepEqual({ found: info.found, versions: info.versions, byYear: info.byYear }, { found: true, versions: 6, byYear: { 2019: 4, 2024: 2 } });
  assert.equal(summarize(info), 'First archived Mar 12, 2019 · 6 versions · last Jan 5, 2024');
  assert.deepEqual(parseSparkline({ years: {}, first_ts: null }), { found: false });
  assert.equal(parseCdx([['timestamp', 'original', 'statuscode'], ['20190312104500', 'http://x.com/', '200']])[0].timestamp, '20190312104500');
  assert.equal(parseAvailable({ archived_snapshots: { closest: { available: true, url: 'http://web.archive.org/web/2019/https://x.com/', timestamp: '20190312104500', status: '200' } } }).url, 'https://web.archive.org/web/2019/https://x.com/');
  assert.equal(archiveLinks('https://x.com/a').oldest, 'https://web.archive.org/web/1/https://x.com/a');
});

test('dead pages worth rescuing', () => {
  assert.ok(rescuable('https://example.com/gone', 404));
  assert.ok(rescuable('https://example.com/gone', 'net::ERR_NAME_NOT_RESOLVED'));
  assert.ok(!rescuable('https://example.com/ok', 403));
  assert.ok(!rescuable('http://localhost:3000/x', 404));
  assert.ok(!rescuable('http://192.168.1.1/', 'net::ERR_CONNECTION_REFUSED'));
  assert.ok(!rescuable('https://router.lan/', 502));
  assert.ok(!rescuable('https://accounts.example.com/login', 404));
});

// ---- Transcripts ---------------------------------------------------------------------------

const GET_TRANSCRIPT = {
  actions: [{ updateEngagementPanelAction: { content: { transcriptRenderer: { content: { transcriptSearchPanelRenderer: {
    body: { transcriptSegmentListRenderer: { initialSegments: [
      { transcriptSectionHeaderRenderer: { startMs: '0', endMs: '9000', snippet: { simpleText: 'Introduction' } } },
      { transcriptSegmentRenderer: { startMs: '0', endMs: '4000', snippet: { runs: [{ text: 'A lighthouse keeper&#39;s day' }] } } },
      { transcriptSegmentRenderer: { startMs: '4000', endMs: '9000', snippet: { runs: [{ text: 'begins at dusk.' }] } } },
      { transcriptSegmentRenderer: { startMs: '15000', endMs: '19000', snippet: { runs: [{ text: '>> And ends at dawn.' }] } } },
    ] } },
    footer: { transcriptFooterRenderer: { languageMenu: { sortFilterSubMenuRenderer: { subMenuItems: [
      { title: 'English (auto-generated)', selected: true, continuation: { reloadContinuationData: { continuation: 'EN' } } },
      { title: 'Deutsch', selected: false, continuation: { reloadContinuationData: { continuation: 'DE' } } },
    ] } } } },
  } } } } } }],
};

test('YouTube transcript: segments, chapters, languages', () => {
  const t = parseGetTranscript(GET_TRANSCRIPT);
  assert.equal(t.segments.length, 3);
  assert.equal(t.segments[0].text, 'A lighthouse keeper\'s day');
  assert.deepEqual(t.chapters, [{ start: 0, title: 'Introduction' }]);
  assert.deepEqual(t.languages.map((l) => [l.name, l.params, l.auto]), [['English (auto-generated)', 'EN', true], ['Deutsch', 'DE', false]]);
  const paras = paragraphs(t.segments, t.chapters);
  assert.equal(paras.length, 2, 'a pause and a speaker change start a new paragraph');
  assert.equal(paras[0].chapter, 'Introduction');
  assert.equal(paras[1].lines[0].text, 'And ends at dawn.');
  assert.equal(findQuote(t.segments, 'keeper’s day begins at dusk'), 0);
  assert.equal(findQuote(t.segments, 'and ends at dawn'), 15);
  assert.equal(findQuote(t.segments, 'not in the transcript at all'), null);
});

test('caption formats: json3, WebVTT with rolling cues, SRT and VTT out', () => {
  const j = parseJson3({ events: [{ tStartMs: 0, dDurationMs: 2000 }, { tStartMs: 1000, dDurationMs: 2000, segs: [{ utf8: 'Hello' }, { utf8: ' there' }] }, { tStartMs: 3000, dDurationMs: 1500, segs: [{ utf8: '\n' }] }] });
  assert.deepEqual(j, [{ start: 1, end: 3, text: 'Hello there' }]);
  const vtt = 'WEBVTT\n\n00:00:01.000 --> 00:00:03.000 align:start\n<v Ann>the light <00:00:02.000><c>turns</c>\n\n00:00:03.000 --> 00:00:05.000\nthe light turns slowly\n\n1:02:03.500 --> 1:02:05.000\nlater';
  const segs = parseVtt(vtt);
  assert.deepEqual(segs.map((s) => s.text), ['the light turns', 'slowly', 'later']);
  assert.equal(segs[0].speaker, 'Ann');
  assert.equal(segs[2].start, 3723.5);
  assert.match(toSrt(segs), /^1\n00:00:01,000 --> 00:00:03,000\nthe light turns\n/);
  assert.match(toVtt(segs), /^WEBVTT\n\n00:00:01\.000 --> 00:00:03\.000\n<v Ann>the light turns/);
  assert.deepEqual(mergeRolling([{ start: 0, end: 1, text: 'a b' }, { start: 1, end: 2, text: 'a b' }]), [{ start: 0, end: 2, text: 'a b' }]);
});

test('quotes and links to a moment', () => {
  const video = { kind: 'youtube', id: 'dQw4w9WgXcQ', title: 'How Lighthouses Work', channel: 'Coast Channel', published: '2024-11-02' };
  assert.equal(timeLink(video, 125.7), 'https://youtu.be/dQw4w9WgXcQ?t=125');
  assert.equal(timeLink({ kind: 'media', url: 'https://example.org/talk#x' }, 61), 'https://example.org/talk#t=61');
  assert.equal(quoteLine('  the light   turns ', video, 125), '“the light turns” (Coast Channel, “How Lighthouses Work”, 2024-11-02, at 2:05) https://youtu.be/dQw4w9WgXcQ?t=125');
  assert.match(toText([{ start: 0, end: 1, text: 'One.' }, { start: 5, end: 6, text: 'Two.' }]), /^\[0:00\] One\.\n\n\[0:05\] Two\.$/);
});
