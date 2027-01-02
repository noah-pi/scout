import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EVERYDAY_DEFAULTS } from '../src/shared/everyday.js';
import { GUARD_KEYS, effectiveGuards } from '../src/shared/modes.js';
import { PLACES, SILENT, WHEN, asks, change, isOn, placeOf, tally } from '../src/shared/silent.js';
import { ICONS } from '../src/shared/tools.js';
import { askable } from '../src/shared/wayback.js';

const now = (shields = {}, more = {}) => {
  const all = { slop: true, aiLabels: true, calm: {}, guards: {}, research: false, ...shields, everyday: { ...EVERYDAY_DEFAULTS, ...shields.everyday } };
  return { shields: all, guards: effectiveGuards(all), settings: {}, ...more };
};
const named = (name) => SILENT.find((i) => i.name === name);

test('every guard, calm rule and everyday tool that runs by itself is on the list', () => {
  const listed = new Set(SILENT.flatMap((i) => i.set ?? []));
  const calm = JSON.parse(readFileSync(new URL('../data/page-rules.json', import.meta.url))).calm;
  // citeArchive runs only when you press Cite or Grab table.
  const everyday = Object.entries(EVERYDAY_DEFAULTS).filter(([k, v]) => typeof v === 'boolean' && k !== 'citeArchive').map(([k]) => `everyday.${k}`);
  // feedLimit is a number, set on its own page.
  const guards = GUARD_KEYS.filter((k) => k !== 'feedLimit').map((k) => `guards.${k}`);
  const all = [...guards, ...Object.keys(calm).map((k) => `calm.${k}`), ...everyday, 'shields.slop', 'shields.aiLabels', 'shields.research'];
  assert.deepEqual(all.filter((k) => !listed.has(k)), [], 'missing from src/shared/silent.js');
  assert.deepEqual([...listed].filter((k) => !all.includes(k)), [], 'switches that don’t exist');
});

test('each line has a place, a drawn icon, and says who gets what it sends', () => {
  const places = PLACES.map(([k]) => k);
  const when = WHEN.map(([k]) => k);
  for (const i of SILENT) {
    assert.ok(places.includes(i.place) && ICONS[i.icon], i.name);
    assert.equal(Boolean(i.when), i.place === 'every', i.name);
    if (i.when) assert.ok(when.includes(i.when), i.name);
    assert.equal(Boolean(i.sends), Boolean(i.to), i.name);
  }
});

test('what’s off by default is filed under off, and nothing else is', () => {
  for (const i of SILENT) assert.equal(isOn(i, now()), !i.off, i.name);
});

test('the counts follow the switches', () => {
  const before = tally(now());
  const quieter = now(change(named('Bylines'), false, now()));
  assert.deepEqual(tally(quieter), { all: before.all - 1, ask: before.ask - 1 });
  assert.ok(tally(now({ mode: 'quiet' })).all < before.all);
});

test('a switch changes its own setting and keeps the rest', () => {
  const was = now({ calm: { chat: false }, guards: { unwrap: false } });
  assert.deepEqual(change(named('YouTube Shorts'), false, was), { calm: { chat: false, shorts: false } });
  assert.deepEqual(change(named('Note on arrival'), true, was), { guards: { unwrap: false, toasts: 'first' } });
  assert.deepEqual(change(named('AI-heavy sites'), false, was), { slop: false });
  assert.equal(change(named('Recipes'), false, was).everyday.ratings, true);
});

test('ratings name whoever is really asked', () => {
  assert.match(asks(named('Critics’ ratings'), now()), /to Wikidata and IndieWire$/);
  assert.match(asks(named('Critics’ ratings'), now({}, { settings: { hasOmdbKey: true } })), /to OMDb and IndieWire$/);
});

test('the tile for the page you’re on', () => {
  for (const [url, place, stakes] of [
    ['https://www.nytimes.com/', 'news'], ['https://apnews.com/article/x', 'news'], ['https://www.google.com/search?q=a', 'search'], ['https://www.google.com/maps', 'every'],
    ['https://duckduckgo.com/?q=a', 'search'], ['https://www.youtube.com/watch?v=a', 'feeds'], ['https://www.netflix.com/browse', 'streaming'], ['https://www.amazon.co.uk/s?k=a', 'shops'], ['https://www.amazon.com/gp/video/detail/B0', 'streaming'],
    ['https://example.com/login', 'logins', { password: true }], ['https://example.com/pay', 'shops', { payment: true }], ['https://netflix.com.example.com/', 'every'], ['https://fox.com/', 'every'],
    ['chrome://newtab/', 'newtab'], ['brave://newtab/', 'newtab'], ['chrome://settings/', 'every'], ['', 'every'],
  ]) assert.equal(placeOf(url, stakes), place, url);
});

test('a dead page’s address is asked about only when nothing private can be in it', () => {
  assert.equal(askable('https://example.com/story#part'), 'https://example.com/story');
  assert.equal(askable('https://example.com/story.php?id=4821&page=2'), 'https://example.com/story.php?id=4821&page=2');
  assert.equal(askable('https://me:secret@example.com/a'), 'https://example.com/a');
  for (const q of ['token=abc', 'code=482913', 'email=a%40b.com', 'id=jane', 'q=my+search', 'id=4&key=9']) assert.equal(askable(`https://example.com/a?${q}`), null, q);
});
