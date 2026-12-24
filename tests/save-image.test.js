import { test } from 'node:test';
import assert from 'node:assert/strict';
import { imageFilename, imageKind } from '../src/shared/save-image.js';

const name = (url, more = {}) => imageFilename({ url, format: 'png', page: 'https://www.site.example/a', ...more });

test('names: the picture’s own, else its description, else the site', () => {
  assert.equal(name('https://x.example/a/harbor-at-dusk.webp?w=800'), 'harbor-at-dusk.png');
  assert.equal(name('https://x.example/lune.jpg.webp', { format: 'jpg' }), 'lune.jpg');
  assert.equal(name('https://x.example/caf%C3%A9%20noir.avif'), 'café noir.png');
  assert.equal(name('https://cdn.example/fetch/https%3A%2F%2Fs3.example%2Ffox-in-snow.jpeg'), 'fox-in-snow.png');
  assert.equal(name('https://x.example/9f8e7d6c5b4a39281706f5e4d3c2b1a0.webp', { alt: 'A fox: in snow' }), 'A fox in snow.png');
  assert.equal(name('https://x.example/image.webp'), 'site.example image.png');
  assert.equal(name('data:image/webp;base64,AAAA', { page: '' }), 'image.png');
  assert.equal(name('https://x.example/100%.webp', { alt: 'x' }), 'x.png');
});

test('names can’t leave Downloads, hide their type or break Windows', () => {
  for (const u of ['https://x.example/..%2F..%2Fevil.webp', 'https://x.example/..%5C..%5Cevil.webp']) assert.ok(!/[\\/]|^\./.test(name(u)), name(u));
  assert.equal(name('https://x.example/con.webp'), 'image con.png');
  assert.ok(!/\u202e/.test(name('https://x.example/a%E2%80%AEgnp.exe')));
  assert.ok(name(`https://x.example/${'word-'.repeat(80)}.webp`).length <= 104);
});

test('kind is read from the bytes', () => {
  const b = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
  assert.equal(imageKind(b('\x89PNG\r\n\x1a\n....')), 'image/png');
  assert.equal(imageKind(b('\xff\xd8\xff\xe0')), 'image/jpeg');
  assert.equal(imageKind(b('RIFF....WEBPVP8 ')), 'image/webp');
  assert.equal(imageKind(b('....ftypavif....')), 'image/avif');
  assert.equal(imageKind(b('....ftypheic....')), 'image/heic');
  assert.equal(imageKind(b('<svg xmlns=')), '');
});
