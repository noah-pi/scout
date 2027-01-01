import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { caption, csvRows, deal, pictureUrl, rothkos, workUrl, worksFor } from '../src/shared/rothko.js';
import { cleanEveryday } from '../src/shared/everyday.js';

const works = JSON.parse(readFileSync(new URL('../data/rothko.json', import.meta.url)));

test('the list is long, unique and complete', () => {
  assert.ok(works.length >= 350, `${works.length} works`);
  assert.equal(new Set(works.map((w) => w.id)).size, works.length);
  for (const w of works) assert.ok(w.title && /^[0-9a-f-]{36}$/.test(w.image), JSON.stringify(w));
  const abstract = worksFor(works, 'abstract');
  assert.ok(abstract.length >= 100 && abstract.every((w) => w.year >= 1947));
  assert.equal(worksFor(works, 'all').length, works.length);
});

test('every painting is shown once before any repeats, and a new deck never repeats the last', () => {
  let deck = [];
  let last = null;
  for (let round = 0; round < 3; round++) {
    const seen = new Set();
    for (let i = 0; i < works.length; i++) {
      const dealt = deal(deck, works, last);
      assert.notEqual(dealt.id, last);
      seen.add(dealt.id);
      ({ deck, id: last } = dealt);
    }
    assert.equal(seen.size, works.length);
  }
  // Math.random at 0.999… leaves the order alone, so the last one would open it.
  assert.equal(deal([], [{ id: 1 }, { id: 2 }], 1, () => 0.9999).id, 2);
});

test('a saved deck survives a changed list', () => {
  assert.deepEqual(deal([9, 2, 1], [{ id: 1 }, { id: 2 }]), { id: 2, deck: [1] });
  assert.equal(deal('junk', [{ id: 1 }]).id, 1);
});

test('addresses and captions', () => {
  const work = { id: 67500, title: 'No. 17 [or] No. 15', date: '1949', image: 'abc' };
  assert.equal(workUrl(work), 'https://www.nga.gov/artworks/67500-no-17-or-no-15');
  assert.equal(pictureUrl(work), 'https://api.nga.gov/iiif/abc/full/!900,900/0/default.jpg');
  assert.equal(caption(work), 'No. 17 [or] No. 15, 1949');
  assert.equal(caption({ title: 'Untitled [verso]', date: '' }), 'Untitled');
});

test('the Gallery’s CSV is read, and only painted work is kept', () => {
  const objects = '\ufeffobjectid,title,displaydate,beginyear,attribution,classification,medium\r\n1,"Red, ""Brown""\nand Black",1958,1958,Mark Rothko,Painting,oil on canvas\r\n2,Sketch,,1903,Mark Rothko,Drawing,graphite on wove paper\r\n3,Untitled,1969,1969,Mark Rothko,Drawing,acrylic on paper\r\n4,Lilies,1905,1905,Someone Else,Painting,oil on canvas\r\n5,Lost,1950,1950,Mark Rothko,Painting,oil on canvas';
  const images = 'uuid,viewtype,depictstmsobjectid\nz,alternate,1\na,primary,1\nb,primary,2\nc,primary,3\n';
  assert.deepEqual(rothkos(csvRows(objects), csvRows(images)), [
    { id: 1, title: 'Red, "Brown"\nand Black', date: '1958', year: 1958, image: 'a' },
    { id: 3, title: 'Untitled', date: '1969', year: 1969, image: 'c' },
  ]);
});

test('on by default, every period, and both can be changed', () => {
  assert.deepEqual([cleanEveryday({}).rothko, cleanEveryday({}).rothkoEra], [true, 'all']);
  const off = cleanEveryday({ rothko: false, rothkoEra: 'abstract' });
  assert.deepEqual([off.rothko, off.rothkoEra], [false, 'abstract']);
  assert.equal(cleanEveryday({ rothkoEra: 'blue' }).rothkoEra, 'all');
});
