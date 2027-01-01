// Daily Rothko: which painting a new tab shows. No chrome.* in here.

export const ROTHKO_HOST = 'https://api.nga.gov';

// The Gallery serves works still in copyright at up to 900 pixels a side.
const LONGEST = 900;
export const pictureUrl = (work, base = ROTHKO_HOST) => `${base}/iiif/${work.image}/full/!${LONGEST},${LONGEST}/0/default.jpg`;

const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export const workUrl = (work) => `https://www.nga.gov/artworks/${work.id}-${slug(work.title)}`;

// The Gallery marks which side of a two-sided sheet it means; a caption needn't.
export const caption = (work) => [work.title.replace(/ \[(recto|verso)\]$/, ''), work.date].filter(Boolean).join(', ');

// By 1947 the figures are gone and the color has started to float.
const ABSTRACT_FROM = 1947;
export const worksFor = (works, era) => (era === 'abstract' ? works.filter((w) => w.year >= ABSTRACT_FROM) : works);

// One pass through a shuffled deck, so nothing repeats until everything has
// been shown. `deck` holds the works still to come, next first. A new deck
// never opens with the painting that closed the last one.
export function deal(deck, works, last = null, random = Math.random) {
  const known = new Set(works.map((w) => w.id));
  let left = (Array.isArray(deck) ? deck : []).filter((id) => known.has(id));
  if (!left.length) {
    left = [...known];
    for (let i = left.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [left[i], left[j]] = [left[j], left[i]];
    }
    if (left.length > 1 && left[0] === last) left.push(left.shift());
  }
  return { id: left[0], deck: left.slice(1) };
}

// ---- Reading the Gallery's open data (scripts/update-rothko.mjs) -----------

// CSV with quoted fields that hold commas, quotes and line breaks.
export function* csvRows(text) {
  const cell = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r?\n|$)/gy;
  let header = null;
  let row = [];
  const start = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  for (cell.lastIndex = start; cell.lastIndex < text.length; ) {
    const m = cell.exec(text);
    if (!m) throw new Error('Not a CSV this can read.');
    row.push(m[1] !== undefined ? m[1].replaceAll('""', '"') : m[2]);
    if (m[3] === ',' && cell.lastIndex < text.length) continue;
    if (!header) header = row;
    else yield Object.fromEntries(header.map((name, i) => [name, row[i] ?? '']));
    row = [];
  }
}

// Every painting, and every work on paper made with paint. Sketchbooks and
// pen or pencil drawings are left out.
const PAINT = /\b(oil|acrylic|watercolor|gouache|tempera)\b/i;

export function rothkos(objects, images) {
  const works = new Map();
  for (const o of objects) {
    if (o.attribution !== 'Mark Rothko') continue;
    if (o.classification !== 'Painting' && !(o.classification === 'Drawing' && PAINT.test(o.medium))) continue;
    works.set(o.objectid, { id: Number(o.objectid), title: o.title.trim(), date: o.displaydate.trim(), year: Number(o.beginyear) || 0 });
  }
  for (const i of images) {
    const work = works.get(i.depictstmsobjectid);
    if (work && i.viewtype === 'primary' && !work.image) work.image = i.uuid;
  }
  return [...works.values()].filter((w) => w.image).sort((a, b) => a.id - b.id);
}
