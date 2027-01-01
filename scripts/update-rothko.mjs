// Rebuilds data/rothko.json, the list of paintings behind Daily Rothko, from
// the National Gallery of Art's open data (CC0). Facts only: the pictures are
// under copyright and stay on the Gallery's server.
// Run by hand: node scripts/update-rothko.mjs  (downloads about 170 MB)
import { writeFileSync } from 'node:fs';
import { csvRows, rothkos } from '../src/shared/rothko.js';

const BASE = 'https://raw.githubusercontent.com/NationalGalleryOfArt/opendata/main/data';
const table = async (name) => {
  const res = await fetch(`${BASE}/${name}.csv`);
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  return csvRows(await res.text());
};

const works = rothkos(await table('objects'), await table('published_images'));
if (works.length < 250) throw new Error(`Only ${works.length} works; the data has probably changed shape.`);
const lines = works.map((w) => `  ${JSON.stringify(w)}`).join(',\n');
writeFileSync(new URL('../data/rothko.json', import.meta.url), `[\n${lines}\n]\n`);
console.log(`${works.length} works`);
