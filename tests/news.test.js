// Bylines beyond the Times, and the line under a "best of" headline.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isNewsFront, newsroomOf, storyUrl, writersFrom, writersLine } from '../src/shared/newsrooms.js';
import { countLinks, isRoundup, roundupLine } from '../src/shared/roundup.js';
import { affiliateNetwork, paidLink } from '../src/shared/guards.js';
import { cleanEveryday } from '../src/shared/everyday.js';

test('stories are told from sections, menus and other sites by their address', () => {
  for (const u of [
    'https://apnews.com/article/storm-bridges-new-york-3f2a9c0d1e',
    'https://www.cnn.com/2026/12/23/politics/budget-vote-senate',
    'https://www.bbc.com/news/articles/c4gd2e8r1xyo',
    'https://www.theguardian.com/us-news/2026/dec/23/storm-closes-bridges',
    'https://www.npr.org/2026/12/23/nx-s1-5234567/storm-bridges',
    'https://www.usatoday.com/story/news/nation/2026/12/23/storm-closes-bridges/88001234007/',
    'https://www.nbcnews.com/news/us-news/storm-closes-bridges-rcna250001',
    'https://abcnews.go.com/US/storm-closes-bridges/story?id=128001234',
    'https://www.aljazeera.com/news/2026/12/23/storm-closes-bridges',
    'https://www.lemonde.fr/international/article/2026/12/23/la-tempete_6670001_3210.html',
    'https://elpais.com/internacional/2026-12-23/la-tormenta.html',
    'https://www.spiegel.de/ausland/sturm-schliesst-bruecken-a-0f3a2b1c-1234-4abc-9def-001122334455',
  ]) assert.ok(storyUrl(u), u);
  for (const u of ['https://www.theguardian.com/us-news/live/2026/dec/23/storm-live', 'https://www.cnn.com/politics', 'https://www.cnn.com/2026/12/22/weather/live-news/snow-storm', 'https://www.nbcnews.com/news/us-news/live-blog/storm-rcna616126', 'https://www.bbc.com/news/world', 'https://apnews.com/hub/storms', 'https://abcnews.go.com/US/x/story', 'https://ads.example/2026/12/23/a/b', 'mailto:a@cnn.com']) assert.equal(storyUrl(u), null, u);
  assert.equal(storyUrl('https://www.cnn.com/2026/12/23/us/a-b?utm_source=x#c'), 'https://www.cnn.com/2026/12/23/us/a-b');
  assert.equal(storyUrl('/US/a-b/story?id=12&cid=x', 'https://abcnews.go.com/'), 'https://abcnews.go.com/US/a-b/story?id=12');
  assert.equal(newsroomOf('notcnn.com'), null);
  assert.ok(isNewsFront('https://www.cnn.com/') && isNewsFront('https://www.bbc.com/news/world/europe'));
  assert.ok(!isNewsFront('https://www.cnn.com/2026/12/23/us/a-b') && !isNewsFront('https://www.bbc.com/news/live/c1'));
});

test('the byline script runs on every newsroom Scout knows', () => {
  const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
  const { matches } = manifest.content_scripts.find((c) => c.js.includes('dist/bylines.js'));
  const hosts = matches.map((m) => m.replace(/^\*:\/\/(\*\.)?|\/\*$/g, ''));
  for (const h of hosts) assert.ok(h === 'www.nytimes.com' || newsroomOf(h), h);
  assert.equal(hosts.length, 21);
});

test('writers come from JSON-LD, then meta tags; desks and outlets are not people', () => {
  const ld = (author) => `<head><script type="application/ld+json">${JSON.stringify({ '@graph': [{ '@type': 'WebPage' }, { '@type': 'NewsArticle', author }] })}</script></head>`;
  const who = (html, site) => writersLine(writersFrom(html, site));
  assert.equal(who(ld([{ '@type': 'Person', name: 'Jane Doe' }, { '@type': 'Person', name: 'John van der Roe' }])), 'Jane Doe and John van der Roe');
  assert.equal(who(ld({ '@type': 'Organization', name: 'BBC News' }), 'BBC'), '');
  assert.equal(who(ld([{ '@type': 'Person', name: 'Associated Press' }])), '');
  assert.equal(who(ld([{ '@type': 'Person', name: 'The Guardian' }]), 'The Guardian'), '');
  assert.equal(who(ld('JANE DOE and JOHN O’ROE')), 'Jane Doe and John O’Roe');
  assert.equal(who('<meta name="author" content="Jane Doe, CNN">', 'CNN'), 'Jane Doe');
  assert.equal(who('<meta name="author" content="Jane Doe, John Roe and Jos&#xE9; Poe">'), 'Jane Doe, John Roe and José Poe');
  assert.equal(who('<meta property="article:author" content="https://www.facebook.com/x">'), '');
  assert.equal(who('<script type="application/ld+json">{broken</script><meta name="author" content="Jane Doe">'), 'Jane Doe');
  assert.equal(writersLine(['A B', 'C D', 'E F', 'G H', 'I J']), 'A B, C D, E F and 2 more');
});

test('the old Times switch still counts', () => {
  assert.equal(cleanEveryday({ nytBylines: false }).bylines, false);
  assert.equal(cleanEveryday({ nytBylines: false, bylines: true }).bylines, true);
  assert.equal(cleanEveryday({}).bylines, true);
});

test('roundups are told from news by their headline', () => {
  for (const t of ['The Best Desk Lamps', 'The 12 Best Air Purifiers of 2026', 'Best laptops for students', '34 Gifts for People Who Have Everything', 'The Ultimate Gift Guide for Cooks', 'Les meilleurs aspirateurs', 'Die besten Kopfhörer im Test', 'Las mejores cafeteras', '27 kitchen tools our editors swear by']) assert.ok(isRoundup(t), t);
  for (const t of ['Senate passes budget after all-night vote', 'He did his best to save the bridge', 'Best Buy names a new chief executive to lead turnaround', 'A gift to the city', 'Storm closes every bridge', '']) assert.ok(!isRoundup(t), t);
});

test('links are counted once each, and only those that lead to a shop', () => {
  const L = (href, rel) => ({ href, network: paidLink(href, rel) });
  const c = countLinks([L('https://www.amazon.com/dp/B1?tag=x-20'), L('https://www.amazon.com/dp/B1?tag=x-20#reviews'), L('https://go.skimresources.com/?id=1&url=a'), L('https://shop.example/lamp', 'nofollow sponsored'), L('https://maker.example/'), L('https://www.reviews.example/other'), L('https://facebook.com/share'), L('mailto:a@b.c')], 'reviews.example');
  assert.deepEqual([c.paid, c.total], [3, 4]);
  assert.equal(roundupLine(c), '3 of 4 links pay the publisher');
  assert.equal(roundupLine({ paid: 5, total: 5 }), 'All 5 links pay the publisher');
  assert.equal(roundupLine({ paid: 2, total: 9 }), '');
  assert.equal(countLinks([L('https://b.co.uk/x')], 'a.co.uk').total, 1);
  assert.ok(paidLink('https://www.nytimes.com/wirecutter/out/link/1/2/3/'));
  assert.equal(affiliateNetwork('https://www.nytimes.com/wirecutter/out/link/1/2/3/'), null);
});
