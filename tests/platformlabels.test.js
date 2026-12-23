import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claimChange, claimLine, claimsInHtml, claimsInText, cleanClaim, contradiction, postOfUrl } from '../src/shared/platformlabels.js';

const youtube = (id, section) => ({
  currentVideoEndpoint: { watchEndpoint: { videoId: id } },
  engagementPanels: [{ engagementPanelSectionListRenderer: { content: { structuredDescriptionContentRenderer: { items: [{ videoDescriptionHeaderRenderer: {} }, ...(section ? [{ howThisWasMadeSectionViewModel: section }] : [])] } } } }],
});
const section = (article, header, signer) => ({
  sectionTitle: { content: 'How this was made' },
  bodyHeader: { content: header },
  bodyText: { content: 'Learn more', commandRuns: [{ onTap: { innertubeCommand: { urlEndpoint: { url: `https://support.google.com/youtube/answer/${article}?hl=en` } } } }] },
  ...(signer ? { attributionText: { content: `Info from ${signer}` } } : {}),
});
const yt = (json) => claimsInText(`var ytInitialData = ${JSON.stringify(json)};`, 'YouTube')[0];

test('YouTube: the help article decides, in any language', () => {
  assert.equal(claimLine(yt(youtube('abcdefghijk', section(15447836, 'KI-generiert')))), 'Made with AI · YouTube’s label doesn’t say who decided');
  assert.equal(claimLine(yt(youtube('abcdefghijk', section(15447836, 'Made with AI', 'OpenAI')))), 'Made with AI · signed by OpenAI, read by YouTube');
  assert.equal(claimLine(yt(youtube('abcdefghijk', section(15446725, 'Mit einer Kamera aufgenommen')))), 'Captured with a camera · YouTube read it in the file');
});

// Trimmed from a real watch page, December 23, 2026.
const row = (label, article) => {
  const sheet = { innertubeCommand: { showSheetCommand: { panelLoadingStrategy: { inlineContent: { sheetViewModel: { content: { linearLayoutViewModel: { items: [{ listItemViewModel: { title: { content: label } } }, { basicContentViewModel: { paragraphs: [{ text: { content: 'Sounds or visuals were altered or fully generated. Learn more', commandRuns: [{ onTap: { innertubeCommand: { urlEndpoint: { url: `//support.google.com/youtube/answer/${article}?hl=en` } } } }] } }] } }] } } } } } } } };
  return { listItemViewModel: { title: { content: 'How this was made' }, trailingLabel: { content: label, commandRuns: [{ onTap: sheet }] }, rendererContext: { commandContext: { onTap: sheet } } } };
};
const listed = (...rows) => ({
  currentVideoEndpoint: { watchEndpoint: { videoId: 'abcdefghijk' } },
  engagementPanels: [{ engagementPanelSectionListRenderer: { content: { structuredDescriptionContentRenderer: { items: [{ itemSectionRenderer: { contents: [{ linearLayoutViewModel: { items: [{}, { listViewModel: { listItems: [{ listItemViewModel: { title: { content: 'Date' }, trailingLabel: { content: 'Dec 23, 2026' } } }, ...rows] } }] } }] } }] } } } }],
});

test('YouTube: the label as a row in the description', () => {
  assert.equal(yt(listed(row('Made with AI', 15447836))).says, 'ai');
  assert.equal(yt(listed(row('Mit KI erstellt', 15447836))).by, 'unstated');
  assert.equal(yt(listed(row('Captured with a camera', 15446725))).says, 'camera');
  assert.equal(yt(listed(row('Auto-dubbed', 15569972))).says, null);
  assert.equal(yt(listed()).says, null);
});

test('YouTube: automatic dubbing is not an AI label, and no section is a reading of "none"', () => {
  assert.equal(yt(youtube('abcdefghijk', section(15569972, 'Auto-dubbed'))).says, null);
  assert.equal(yt(youtube('abcdefghijk')).says, null);
  assert.deepEqual(claimsInText(JSON.stringify({ currentVideoEndpoint: { watchEndpoint: { videoId: 'abcdefghijk' } }, x: 'howThisWasMadeSectionViewModel' }), 'YouTube'), [], 'a response without a description says nothing');
});

test('TikTok: whose label it is', () => {
  const item = (id, more) => ({ id, createTime: '1', author: { id: '6900000000000000000' }, video: {}, ...more });
  const html = `<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify({ items: [item('7300000000000000001', { aigcLabelType: '1' }), item('7300000000000000002', { aigcLabelType: 2 }), item('7300000000000000003', { moderationAigcLabelType: 1 }), item('7300000000000000004')] })}</script>`;
  const by = Object.fromEntries(claimsInHtml(html, 'TikTok').map((c) => [c.id.at(-1), c.by]));
  assert.deepEqual(by, { 1: 'creator', 2: 'platform', 3: 'platform', 4: null });
});

test('Instagram and Threads: disclosed, detected, edited, and a carousel slide', () => {
  const post = (code, method, more) => ({ code, gen_ai_detection_method: { detection_method: method }, ...more });
  const body = `for (;;);${JSON.stringify({ data: [post('AAAAAAAAAA1', 'SELF_DISCLOSURE_FLOW'), post('AAAAAAAAAA2', 'C2PA_METADATA'), post('AAAAAAAAAA3', 'AI_EDITED'), post('AAAAAAAAAA4', 'NONE'), post('AAAAAAAAAA5', 'NONE', { carousel_media: [{ gen_ai_detection_method: { detection_method: 'CLASSIFIER' } }] })] })}`;
  const got = Object.fromEntries(claimsInText(body, 'Instagram').map((c) => [c.id.at(-1), [c.says, c.by]]));
  assert.deepEqual(got, { 1: ['ai', 'creator'], 2: ['ai', 'file'], 3: ['edited', 'platform'], 4: [null, null], 5: ['ai', 'platform'] });
  assert.equal(claimsInText(`{"a":1}\n${JSON.stringify(post('AAAAAAAAAA6', 'SELF_DISCLOSURE_FLOW'))}`, 'Threads')[0].by, 'creator', 'one document per line');
});

test('post addresses', () => {
  const id = (u) => postOfUrl(u)?.id ?? null;
  assert.equal(id('https://www.youtube.com/watch?v=abcdefghijk&t=3'), 'abcdefghijk');
  assert.equal(id('https://youtu.be/abcdefghijk?si=x'), 'abcdefghijk');
  assert.equal(id('https://www.youtube.com/shorts/abcdefghijk'), 'abcdefghijk');
  assert.equal(id('https://www.tiktok.com/@a.b/video/7300000000000000001'), '7300000000000000001');
  assert.equal(id('https://www.instagram.com/someone/reel/AbC_d-12345/'), 'AbC_d-12345');
  assert.equal(id('https://www.threads.com/@a/post/AbC_d-12345'), 'AbC_d-12345');
  assert.equal(id('https://www.youtube.com/feed/library'), null);
  assert.equal(id('https://notyoutube.com/watch?v=abcdefghijk'), null);
});

test('claims from the page are cut down to known values', () => {
  assert.equal(cleanClaim({ platform: 'Nope', id: 'abcdefghijk', says: 'ai' }), null);
  assert.equal(cleanClaim({ platform: 'YouTube', id: '<img>', says: 'ai' }), null);
  assert.deepEqual(cleanClaim({ platform: 'YouTube', id: 'abcdefghijk', says: 'human', by: 'file', signer: 'NASA' }), { platform: 'YouTube', id: 'abcdefghijk', says: null, by: null, signer: null, method: null });
});

test('contradictions need both sides to have spoken', () => {
  const ai = { tone: 'ai', signed: true };
  const camera = { tone: 'captured', signed: true };
  const post = (says, by = 'platform') => ({ platform: 'TikTok', read: true, claim: says && { platform: 'TikTok', says, by } });
  assert.match(contradiction(ai, post(null)), /carries no AI label/);
  assert.match(contradiction({ tone: 'ai' }, post(null)), /own metadata says/);
  assert.match(contradiction(ai, post('camera')), /labels the post a camera capture/);
  assert.match(contradiction(camera, post('ai')), /came from a camera/);
  assert.equal(contradiction(ai, post('ai')), null);
  assert.equal(contradiction(camera, post(null)), null);
  assert.equal(contradiction(ai, { platform: 'TikTok', read: false, claim: null }), null, 'a post Scout could not read is not unlabeled');
  assert.equal(contradiction(ai, null), null);
});

test('label history in words', () => {
  const none = { platform: 'TikTok', says: null };
  const own = { platform: 'TikTok', says: 'ai', by: 'creator' };
  assert.equal(claimChange(none, none), null);
  assert.match(claimChange(none, own), /^A label appeared: Made with AI/);
  assert.match(claimChange(own, none), /^The label is gone/);
  assert.match(claimChange(own, { ...own, by: 'platform' }), /changed from/);
});
