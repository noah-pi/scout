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

// Many of the Gallery's photographs, works on paper above all, include a strip
// of the white sheet behind the work, which shows as a pale rim against the
// wall. This makes that strip clear, in place, so the wall shows through and
// the page's shadow follows the work's own edge; shadows on the sheet stay.
// `data` is RGBA. Only bright, neutral pixels joined to the edge count, and
// only near it: paper is creamier, and paint is further in. A picture whose
// edge is mostly something else is left alone.
const BRIGHT = 228; // darkest channel
const NEUTRAL = 9; // widest gap between channels
const MOSTLY = 0.45; // of the edge
const DEEP = 0.12; // of the shorter side
const SHEET = 244; // the sheet in full light, which becomes fully clear

export function clearBackdrop(data, width, height) {
  const at = (x, y) => y * width + x;
  const backdrop = (i) => {
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    const low = Math.min(r, g, b);
    return low >= BRIGHT && Math.max(r, g, b) - low <= NEUTRAL;
  };
  const edge = [];
  for (let x = 0; x < width; x++) edge.push(at(x, 0), at(x, height - 1));
  for (let y = 1; y < height - 1; y++) edge.push(at(0, y), at(width - 1, y));
  const found = edge.filter(backdrop);
  if (found.length < edge.length * MOSTLY) return false;

  const deep = Math.ceil(Math.min(width, height) * DEEP);
  const near = (x, y) => x < deep || y < deep || x >= width - deep || y >= height - deep;
  const mask = new Uint8Array(width * height);
  for (const i of found) mask[i] = 1;
  const around = (i, visit) => {
    const x = i % width;
    const y = (i - x) / width;
    if (x > 0) visit(i - 1, x - 1, y);
    if (x < width - 1) visit(i + 1, x + 1, y);
    if (y > 0) visit(i - width, x, y - 1);
    if (y < height - 1) visit(i + width, x, y + 1);
  };
  for (const queue = found; queue.length; ) {
    around(queue.pop(), (i, x, y) => {
      if (mask[i] || !near(x, y) || !backdrop(i)) return;
      mask[i] = 1;
      queue.push(i);
    });
  }
  // Two pixels further, where the photograph blurs the sheet into the work.
  for (let step = 2; step <= 3; step++) {
    for (let i = 0; i < mask.length; i++) if (mask[i] === step - 1) around(i, (j) => { mask[j] ||= step; });
  }
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    // Take out as much white as the pixel can hold; what's left is the color
    // that, laid over white, gives the pixel back.
    const clear = Math.min(1, Math.min(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]) / SHEET);
    for (let c = 0; c < 3; c++) data[i * 4 + c] = clear < 1 ? Math.round((data[i * 4 + c] - clear * SHEET) / (1 - clear)) : 0;
    data[i * 4 + 3] = Math.round(255 * (1 - clear));
  }
  return true;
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
