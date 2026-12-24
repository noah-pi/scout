import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { clock, segmentAt, segmentsFor } from '../src/shared/sponsorskip.js';
import { labelMatcher, validateRules } from '../src/shared/pagerules.js';

const seg = (start, end, more = {}) => ({ category: 'sponsor', actionType: 'skip', segment: [start, end], videoDuration: 0, ...more });

test('only the watched video’s sponsor reads are taken from the answer', () => {
  const answer = [{ videoID: 'other', segments: [seg(1, 9)] }, { videoID: 'mine', segments: [seg(50, 80), seg(5, 20), seg(3, 3.2), seg(1, 2, { category: 'intro' }), seg(1, 9, { actionType: 'mute' })] }];
  assert.deepEqual(segmentsFor(answer, 'mine').map((s) => [s.start, s.end]), [[5, 20], [50, 80]]);
  assert.deepEqual(segmentsFor(null, 'mine'), []);
  assert.deepEqual(segmentsFor([{ videoID: 'other', segments: [] }], 'mine'), []);
});

test('a segment is skipped once, overlaps together, and not on a re-edited video', () => {
  const s = segmentsFor([{ videoID: 'v', segments: [seg(10, 20), seg(18, 30), seg(60, 90, { videoDuration: 100 })] }], 'v');
  assert.equal(segmentAt(s, 5, 100), null);
  assert.equal(segmentAt(s, 12, 100).end, 30);
  assert.equal(segmentAt(s, 61, 100).end, 90);
  assert.equal(segmentAt(s, 61, 140), null, 'times were marked on another cut');
  s[0].kept = s[1].kept = true;
  assert.equal(segmentAt(s, 12, 100), null, 'undone means kept');
  assert.equal(clock(75.4), '1:15');
});

test('every ad rule says what it must never hide, and labels can match a prefix', () => {
  const { calm } = validateRules(JSON.parse(readFileSync(new URL('../data/page-rules.json', import.meta.url), 'utf8')));
  const all = Object.values(calm).flatMap((r) => r.listings);
  assert.equal(all.length, 11);
  for (const l of all) assert.ok(l.keep.length && (l.item || l.anchor), l.sites.join());
  for (const s of calm.contentAds.selectors) assert.match(s, /:not\(:has\(article, main, h1/);
  const m = labelMatcher(['Promoted', 'Promoted by *']);
  assert.ok(m('Promoted') && m('Promoted by Acme') && !m('Promoted to captain') && !m('Promoted by'));
});
