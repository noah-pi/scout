import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compile, detect, groupStack, parsePattern, resolveVersion, sameBuild } from '../src/shared/techstack.js';
import { findSiblings, recordPrints, recordStack, siblingFlags, twinsAmong } from '../src/shared/siblings.js';
import { alignRows, fileName, mergeScroll, safeCell, toCsv, toTsv, uniqueNames, withSource } from '../src/shared/grab.js';
import { contrast, formats, fromCss, grade } from '../src/shared/color.js';
import { drawnFace, parseStack, sourceName } from '../src/shared/fonts.js';
import { bylineFrom, dataBylines, feedBylines, feedFor, isFront, READ_TIME, plainByline, sameByline, storyPath, tidyByline } from '../src/shared/bylines.js';

const db = JSON.parse(readFileSync(new URL('../data/tech.json', import.meta.url)));
const compiled = compile(db);
const names = (facts) => detect(compiled, facts, db.cats).map((f) => f.name);

test('fingerprint patterns: versions, confidence, conditions', () => {
  const p = parsePattern('jquery-([0-9.]+)\\.js\\;version:\\1\\;confidence:50');
  assert.equal(p.confidence, 50);
  assert.equal(resolveVersion(p.version, p.re.exec('/jquery-3.6.0.js')), '3.6.0');
  assert.equal(resolveVersion('\\1?4:3', ['', 'x']), '4');
  assert.equal(resolveVersion('\\1?4:3', ['', undefined]), '3');
  assert.ok(!db.tech.some(([, t]) => ['s', 'u', 'x'].some((k) => (t[k] ?? []).some((s) => parsePattern(s).bad))), 'every shipped pattern compiles');
});

test('a WordPress shop is read from tags, headers, scripts and cookies', () => {
  const found = detect(compiled, {
    url: 'https://shop.example/',
    scripts: ['https://shop.example/wp-content/plugins/woocommerce/assets/js/frontend/woocommerce.min.js?ver=8.4.0', 'https://code.jquery.com/jquery-3.6.0.min.js'],
    metas: { Generator: ['WordPress 6.4.2'] },
    headers: { Server: ['nginx/1.25.3'] },
    js: {}, cookies: {}, dom: {}, hosts: [],
  }, db.cats);
  const by = Object.fromEntries(found.map((f) => [f.name, f]));
  assert.equal(by.WordPress.version, '6.4.2');
  assert.equal(by.Nginx.version, '1.25.3');
  assert.equal(by.jQuery.version, '3.6.0');
  assert.ok(by.WooCommerce);
  assert.equal(by.PHP.impliedBy, 'WordPress');
  assert.equal(groupStack(found)[0].label, 'Built on');
});

test('one weak hint, or a plain page, is no finding', () => {
  assert.deepEqual(names({ url: 'https://plain.example/', scripts: [], js: { Shopify: '' } }), []);
  assert.deepEqual(names({ url: 'https://plain.example/', scripts: ['https://plain.example/app.js'], metas: { description: ['Hello'] } }), []);
});

test('the same build backs up a shared ID and never flags on its own', () => {
  const parts = ['Shopify', 'Klaviyo', 'Judge.me', 'Dawn', 'Afterpay', 'Loox', 'Meta Pixel'];
  assert.equal(sameBuild(parts, parts), 7);
  assert.equal(sameBuild(parts, [...parts.slice(0, 4), 'WordPress', 'PHP', 'MySQL']), 0);
  assert.equal(sameBuild(parts.slice(0, 5), parts.slice(0, 5)), 0, 'five in common is every small store');

  const index = {};
  recordStack(index, 'old-name.shop', parts);
  const id = [{ type: 'ga', id: 'G-ABCDEFGH12' }];
  recordPrints(index, 'old-name.shop', id);
  assert.deepEqual([...findSiblings(index, 'new-name.shop', id).keys()], ['old-name.shop']);
  assert.equal(Object.keys(index.prints['ga:G-ABCDEFGH12']).length, 1, 'looking doesn’t record');
  const siblings = recordPrints(index, 'new-name.shop', id);
  const twins = twinsAmong(siblings, index.stacks, parts);
  assert.equal(siblingFlags({ domain: 'new-name.shop', siblings, twins })[0].severity, 'info', 'two brands of one honest owner');
  const flag = siblingFlags({ domain: 'new-name.shop', siblings, twins, suspicious: true })[0];
  assert.equal(flag.kind, 'shop:twin');
  assert.equal(flag.severity, 'soft');
  assert.match(flag.text, /same shop as old-name\.shop under a new name.*G-ABCDEFGH12.*same 7 parts/);
  assert.deepEqual(siblingFlags({ domain: 'x.shop', siblings: new Map(), twins }), [], 'no shared ID, no flag');
});

test('CSV: quoting, accents, formulas and sources', () => {
  assert.equal(toCsv(['A', 'B'], [['x, "y"', 'é\n2']]), '\ufeffA,B\r\n"x, ""y""","é\n2"\r\n');
  assert.equal(safeCell('=HYPERLINK("http://bad")'), `'=HYPERLINK("http://bad")`);
  assert.equal(safeCell('+cmd|calc'), `'+cmd|calc`);
  assert.equal(safeCell('-1-SUM(A1)'), `'-1-SUM(A1)`);
  for (const v of ['-4.5%', '-2 m', '-10 °C']) assert.equal(safeCell(v), v);
  assert.equal(safeCell('+1 (212) 555-0100'), '+1 (212) 555-0100');
  assert.equal(toTsv(['A'], [['a\tb\nc']]), 'A\na b c');
  assert.deepEqual(uniqueNames(['Name', 'name', '']), ['Name', 'name 2', 'Column']);
  const s = { url: 'https://a.example/', at: '2026-12-23T00:00:00Z', archived: 'https://web.archive.org/web/1/x' };
  assert.deepEqual(withSource(['A'], [['1'], ['2']], [s, { ...s, archived: null }]).rows[1], ['2', 'https://a.example/', '2026-12-23T00:00:00Z', '']);
  assert.equal(fileName('www.a.example', 'Best / worst: ../list', new Date(2026, 11, 3)), 'Scout tables/a.example Best worst . list 2026-12-03.csv');
});

test('more rows: other pages by column name, scrolled lists by what is new', () => {
  assert.deepEqual(alignRows(['A', 'B'], { columns: ['B', 'C', 'A'], rows: [['b', 'c', 'a']] }), [['a', 'b']]);
  assert.deepEqual(mergeScroll([['1'], ['1']], [['1'], ['1'], ['2']]), [['1'], ['1'], ['2']], 'a list that grew keeps its repeats');
  assert.deepEqual(mergeScroll([['1'], ['2'], ['3']], [['3'], ['4']]), [['1'], ['2'], ['3'], ['4']], 'a recycled list adds what is new');
});

test('colors in every format, and their contrast', () => {
  assert.deepEqual(formats('#f00'), { HEX: '#ff0000', RGB: 'rgb(255, 0, 0)', HSL: 'hsl(0, 100%, 50%)', OKLCH: 'oklch(62.8% 0.258 29.2)' });
  assert.equal(formats('#ffffff').OKLCH, 'oklch(100% 0 0)');
  assert.equal(formats('nope'), null);
  assert.equal(contrast([0, 0, 0], [255, 255, 255]), 21);
  assert.equal(grade(contrast([119, 119, 119], [255, 255, 255])), 'AA for large text');
  assert.equal(fromCss('rgba(12, 34, 56, 0.5)'), '#0c2238');
});

test('the face that was drawn, not the first one asked for', () => {
  assert.deepEqual(parseStack('"Franklin Gothic", "Liberation Serif", Arial, sans-serif'), ['Franklin Gothic', 'Liberation Serif', 'Arial', 'sans-serif']);
  const width = (family) => (/Arial/.test(family) ? 90 : { monospace: 120, serif: 100, 'sans-serif': 90 }[family.split(', ').at(-1)]);
  assert.equal(drawnFace(['Missing', 'Arial', 'serif'], width).name, 'Arial');
  assert.deepEqual(drawnFace(['Missing', 'serif'], width), { name: 'serif', generic: true });
  assert.equal(sourceName('https://fonts.gstatic.com/s/inter/v1/x.woff2'), 'Google Fonts');
  assert.equal(sourceName('https://static.site.example/f.woff2', 'www.site.example'), 'the site’s own server');
});

test('Times bylines from a story’s head, a feed and the page’s data', () => {
  assert.equal(storyPath('https://www.nytimes.com/2026/12/23/us/politics/a-story.html?smid=x#y'), '/2026/12/23/us/politics/a-story.html');
  assert.equal(storyPath('/interactive/2026/12/23/us/map.html'), '/interactive/2026/12/23/us/map.html');
  for (const no of ['/section/world', '/live/2026/12/23/us/storm', '/by/jane-doe', 'mailto:x@y.z']) assert.equal(storyPath(no), null, no);
  assert.equal(bylineFrom('<head><meta data-rh="true" name="byl" content="By Jane Doe and Jos&#xE9; Roe"/></head>'), 'By Jane Doe and José Roe');
  assert.equal(bylineFrom('<meta content="By A &amp; B" name="byl">'), 'By A & B');
  assert.equal(bylineFrom('<meta name="description" content="By chance">'), '');
  assert.equal(tidyByline('Jane Doe'), 'By Jane Doe');
  assert.equal(plainByline('By Jane Doe and John Roe'), 'Jane Doe and John Roe');
  assert.equal(plainByline('Photographs by Jane Doe'), 'Photographs by Jane Doe');
  assert.ok(sameByline('Jane Doe and John Roe', 'By Jane Doe and John Roe'));
  assert.ok(sameByline('BY JANE DOE, ANN POE AND JOHN ROE', 'By Jane Doe, Ann Poe and John Roe'));
  assert.ok(!sameByline('Jane Doe', 'By Jane Doe and John Roe'));
  assert.deepEqual(feedBylines('<rss><item><title>T</title><link>https://www.nytimes.com/2026/12/23/us/a.html</link><dc:creator>Jane Doe</dc:creator></item></rss>'), { '/2026/12/23/us/a.html': 'By Jane Doe' });
  assert.deepEqual(dataBylines({ x: [{ node: { url: 'https://www.nytimes.com/2026/12/23/us/a.html', bylines: [{ renderedRepresentation: 'By Jane Doe' }] } }] }), { '/2026/12/23/us/a.html': 'By Jane Doe' });
  assert.equal(feedFor('/'), 'HomePage');
  assert.equal(feedFor('/section/us/politics'), 'Politics');
  assert.ok(isFront('/') && isFront('/section/world') && !isFront('/2026/12/23/us/a.html'));
  assert.ok(READ_TIME.test('5 min read') && !READ_TIME.test('5 minutes that changed'));
});
