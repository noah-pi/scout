// The work copy: its manifest, its labels, and the picture PDF it writes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PDFDocument, PDFName } from 'pdf-lib';
import { workManifest } from '../scripts/work.mjs';
import { TOOLS, toolsFor } from '../src/shared/tools.js';
import { imagePdf } from '../src/shared/imagepdf.js';

const full = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));

test('the work manifest differs only in its name and the two permissions', () => {
  const work = workManifest(full);
  assert.deepEqual(full.permissions.filter((p) => !work.permissions.includes(p)), ['debugger', 'tabCapture']);
  assert.deepEqual(work.optional_permissions, [...(full.optional_permissions ?? []), 'tabCapture']);
  assert.equal(work.key, full.key, 'same ID, same memory, same policy');
  const { name, permissions, optional_permissions, ...rest } = work;
  const { name: n, permissions: p, optional_permissions: o, ...original } = full;
  assert.deepEqual(rest, original);
});

test('tools say what they do in the copy they are in', () => {
  assert.deepEqual(toolsFor(full), TOOLS);
  const work = Object.fromEntries(toolsFor(workManifest(full)).map((t) => [t.id, t]));
  assert.equal(work['cap-pdf'].label, 'Page as picture PDF');
  assert.match(work['rec-tab'].about, /share window/);
  assert.equal(work['cap-visible'].about, TOOLS.find((t) => t.id === 'cap-visible').about);
});

test('a picture PDF opens, with its title, sheet sizes and links', async () => {
  // The writer doesn't look inside the JPEG, so any bytes will do here.
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
  const image = { jpeg, w: 10, h: 20, x: 0, y: 0, width: 300, height: 400 };
  const url = 'https://example.org/a_(b)?q=%20c';
  const bytes = imagePdf({ sheets: [{ width: 300, height: 500, images: [image], links: [{ url, x: 10, y: 20, width: 30, height: 40 }] }, { width: 300, height: 400, images: [image, image] }], title: 'Ólafur — 東京 🐎' });
  const doc = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true });
  assert.equal(doc.getTitle(), 'Ólafur — 東京 🐎');
  assert.deepEqual(doc.getPages().map((p) => [p.getWidth(), p.getHeight()]), [[300, 500], [300, 400]]);
  const annot = doc.getPage(0).node.Annots().lookup(0);
  assert.equal(annot.get(PDFName.of('A')).get(PDFName.of('URI')).decodeText(), url);
  assert.deepEqual(annot.get(PDFName.of('Rect')).asArray().map((v) => v.asNumber()), [10, 440, 40, 480]);
});
