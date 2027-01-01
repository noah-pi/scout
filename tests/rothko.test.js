import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { caption, clearBackdrop, csvRows, deal, pictureUrl, rothkos, workUrl, worksFor } from '../src/shared/rothko.js';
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

// A picture from a function of x and y that gives [r, g, b].
function picture(width, height, color) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set([...color(x, y), 255], (y * width + x) * 4);
  return { data, width, height, at: (x, y) => [...data.slice((y * width + x) * 4, (y * width + x) * 4 + 4)] };
}
const inside = (x, y, m, w, h) => x >= m && y >= m && x < w - m && y < h - m;

test('the white sheet behind a work becomes clear; the work and its own whites stay', () => {
  const white = (x, y) => Math.abs(x - 50) < 10 && Math.abs(y - 50) < 10;
  const p = picture(100, 100, (x, y) => (!inside(x, y, 4, 100, 100) ? [250, 250, 249] : white(x, y) ? [252, 252, 252] : [120, 30, 25]));
  assert.equal(clearBackdrop(p.data, 100, 100), true);
  assert.equal(p.at(0, 0)[3], 0);
  assert.equal(p.at(3, 50)[3], 0);
  // Just inside the edge, the paint laid over white is still itself.
  const [r, g, b, a] = p.at(5, 50);
  [r, g, b].forEach((v, i) => assert.ok(Math.abs((v * a + 244 * (255 - a)) / 255 - [120, 30, 25][i]) <= 2));
  assert.deepEqual(p.at(20, 20), [120, 30, 25, 255]);
  assert.deepEqual(p.at(50, 50), [252, 252, 252, 255]);
});

test('cream paper, and a painting with some white at its edge, are left alone', () => {
  const cream = picture(60, 60, () => [240, 230, 212]);
  const before = cream.data.slice();
  assert.equal(clearBackdrop(cream.data, 60, 60), false);
  assert.deepEqual(cream.data, before);
  const half = picture(60, 60, (_x, y) => (y > 40 ? [250, 250, 250] : [20, 20, 20]));
  assert.equal(clearBackdrop(half.data, 60, 60), false);
});

test('white paint that runs into the sheet is only touched near the edge', () => {
  const p = picture(200, 200, () => [250, 250, 250]);
  clearBackdrop(p.data, 200, 200);
  assert.deepEqual(p.at(100, 100), [250, 250, 250, 255]);
});
