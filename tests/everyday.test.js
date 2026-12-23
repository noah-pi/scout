import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatQuantity, normalizeRecipe, parseDuration, parseQuantity, pickRecipe, scaleIngredient } from '../src/shared/recipes.js';
import { cleanTitle, firstYearGuess, isSeriesText, omdbUrl, parseOmdb, pickWikidata, tone, wikidataRatings } from '../src/shared/ratings.js';
import { MAX_PAGE_PX, pdfPlan, tilePlan } from '../src/shared/capture.js';
import { cleanEveryday } from '../src/shared/everyday.js';

const RECIPE = {
  '@context': 'https://schema.org',
  '@graph': [
    { '@type': 'WebPage', name: 'Blog' },
    {
      '@type': ['Recipe'],
      name: 'Weeknight Dal &amp; Rice',
      author: [{ '@type': 'Person', name: 'A. Cook' }],
      recipeYield: ['4', '4 servings'],
      prepTime: 'PT10M',
      cookTime: 'PT35M',
      recipeIngredient: ['1 ½ cups red lentils', '2-3 cloves garlic', 'salt to taste', '1/2 tsp turmeric'],
      recipeInstructions: [
        { '@type': 'HowToSection', name: 'Dal', itemListElement: [{ '@type': 'HowToStep', text: 'Rinse the <b>lentils</b>.' }, { '@type': 'HowToStep', text: 'Simmer 25 minutes.' }] },
        { '@type': 'HowToStep', text: 'Serve.' },
      ],
    },
  ],
};

test('finds the one recipe in a JSON-LD graph and cleans it', () => {
  const r = pickRecipe([RECIPE]);
  assert.equal(r.name, 'Weeknight Dal & Rice');
  assert.equal(r.author, 'A. Cook');
  assert.equal(r.servings, 4);
  assert.equal(r.total, 45);
  assert.deepEqual(r.steps.map((s) => s.text), ['Rinse the lentils.', 'Simmer 25 minutes.', 'Serve.']);
  assert.deepEqual(r.steps.map((s) => s.section), ['Dal', 'Dal', '']);
});

test('a roundup with several recipes is left alone', () => {
  const two = { '@graph': [RECIPE['@graph'][1], { ...RECIPE['@graph'][1], name: 'Another' }] };
  assert.equal(pickRecipe([two]), null);
});

test('one string of instructions splits into steps', () => {
  const r = normalizeRecipe({ name: 'x', recipeIngredient: ['1 egg'], recipeInstructions: '<p>Beat.</p><p>Fry.</p>' });
  assert.deepEqual(r.steps.map((s) => s.text), ['Beat.', 'Fry.']);
});

test('durations', () => {
  assert.equal(parseDuration('PT1H30M'), 90);
  assert.equal(parseDuration('P0DT0H20M'), 20);
  assert.equal(parseDuration('PT'), null);
  assert.equal(parseDuration('20 minutes'), null);
});

test('quantities scale and print as kitchen fractions', () => {
  assert.equal(parseQuantity('1 1/2'), 1.5);
  assert.equal(parseQuantity('1½'), 1.5);
  assert.equal(parseQuantity('½'), 0.5);
  assert.equal(formatQuantity(0.75), '¾');
  assert.equal(formatQuantity(2.333), '2⅓');
  assert.equal(scaleIngredient('1 ½ cups red lentils', 2), '3 cups red lentils');
  assert.equal(scaleIngredient('2-3 cloves garlic', 1.5), '3-4½ cloves garlic');
  assert.equal(scaleIngredient('1/2 tsp turmeric', 0.5), '¼ tsp turmeric');
  assert.equal(scaleIngredient('salt to taste', 3), 'salt to taste');
  assert.equal(scaleIngredient('400 g tomatoes', 1.5), '600 g tomatoes');
});

test('Netflix titles and years', () => {
  assert.equal(cleanTitle('Money Heist (Spanish)'), 'Money Heist');
  assert.equal(cleanTitle('Baby Reindeer – Limited Series'), 'Baby Reindeer');
  assert.equal(cleanTitle('Ocean’s Eleven'), "Ocean's Eleven");
  assert.equal(firstYearGuess('2024', '4 Seasons'), 2021);
  assert.equal(firstYearGuess('2019', '2h 9m'), 2019);
  assert.ok(isSeriesText('3 Seasons'));
  assert.ok(!isSeriesText('1h 58m'));
});

test('OMDb answers become three scores', () => {
  const r = parseOmdb({ Response: 'True', Title: 'Heat', Year: '1995', Type: 'movie', imdbID: 'tt0113277', imdbRating: '8.3', imdbVotes: '742,100', Metascore: '76', Ratings: [{ Source: 'Rotten Tomatoes', Value: '83%' }] });
  assert.deepEqual(r.imdb, { value: 8.3, votes: 742100 });
  assert.equal(r.rt.value, '83%');
  assert.equal(r.metacritic.value, 76);
  assert.equal(parseOmdb({ Response: 'False', Error: 'Movie not found!' }), null);
  const url = new URL(omdbUrl(undefined, 'k', { title: 'Heat', year: 1995, type: 'movie' }));
  assert.equal(url.host, 'www.omdbapi.com');
  assert.equal(url.searchParams.get('t'), 'Heat');
  assert.equal(url.searchParams.get('y'), '1995');
});

test('Wikidata: the right item, and its latest critics scores', () => {
  const claim = (value, quals = {}) => ({ rank: 'normal', mainsnak: { datavalue: { value } }, qualifiers: Object.fromEntries(Object.entries(quals).map(([k, v]) => [k, [{ datavalue: { value: v } }]])) });
  const entities = {
    Q1: { id: 'Q1', claims: { P577: [claim({ time: '+1986-01-01T00:00:00Z' })] } }, // no IMDb ID: a book, say
    Q2: { id: 'Q2', labels: { en: { value: 'Heat' } }, claims: { P345: [claim('tt0113277')], P577: [claim({ time: '+1995-12-15T00:00:00Z' })], P444: [
      claim('86%', { P447: { id: 'Q105584' }, P585: { time: '+2019-01-01T00:00:00Z' } }),
      claim('88%', { P447: { id: 'Q105584' }, P585: { time: '+2023-05-01T00:00:00Z' } }),
      claim('94%', { P447: { id: 'Q105584' }, P459: { id: 'Q129263' }, P585: { time: '+2024-05-01T00:00:00Z' } }),
      claim('76/100', { P447: { id: 'Q150248' } }),
    ] } },
  };
  const e = pickWikidata(entities, ['Q1', 'Q2'], { year: 1995 });
  assert.equal(e.id, 'Q2');
  assert.equal(pickWikidata(entities, ['Q1', 'Q2'], { year: 2010 }), null);
  const r = wikidataRatings(e);
  assert.equal(r.imdbID, 'tt0113277');
  assert.deepEqual(r.rt, { value: '88%', at: '2023-05-01' }, 'critics score, not the audience one');
  assert.equal(r.metacritic.value, 76);
});

test('tones follow each site', () => {
  assert.equal(tone('imdb', 8.1), 'good');
  assert.equal(tone('imdb', 6.0), 'mixed');
  assert.equal(tone('rt', '59%'), 'poor');
  assert.equal(tone('metacritic', 61), 'good');
});

test('PDF plans: one long page up to Acrobat’s limit, then more', () => {
  const short = pdfPlan({ width: 1200, height: 3000 });
  assert.equal(short.pages, 1);
  assert.equal(short.paperWidth, 12.5);
  assert.ok(short.paperHeight * 96 >= 3000);
  const long = pdfPlan({ width: 1200, height: 50000 });
  assert.equal(long.paperHeight * 96, MAX_PAGE_PX);
  assert.equal(long.pages, 3);
  const letter = pdfPlan({ width: 1440, height: 9000, layout: 'letter' });
  assert.ok(letter.scale < 1 && letter.paperWidth === 8.5);
  assert.ok(letter.pages > 1);
});

test('tile plans stay under GPU and canvas limits', () => {
  const p = tilePlan({ width: 1280, height: 20000, dpr: 2 });
  assert.equal(p.parts.length, 2, 'two parts: a canvas holds 32,767 device pixels');
  for (const part of p.parts) {
    assert.ok(part.height * 2 <= 32767);
    for (const t of part.tiles) assert.ok(t.height * 2 <= 8192);
  }
  assert.equal(p.parts.flatMap((x) => x.tiles).reduce((n, t) => n + t.height, 0), 20000);
  assert.equal(tilePlan({ width: 800, height: 600 }).parts[0].tiles.length, 1);
});

test('everyday settings are cleaned', () => {
  const e = cleanEveryday({ liftSites: ['https://www.Britannica.com/topic', 'not a site', 'britannica.com'], wikiLang: 'EN', recipeOff: ['ok.com', '<bad>'], capture: { pdf: 'tabloid' } });
  assert.deepEqual(e.liftSites, ['britannica.com']);
  assert.equal(e.wikiLang, 'en');
  assert.deepEqual(e.recipeOff, ['ok.com']);
  assert.equal(e.capture.pdf, 'single');
  assert.equal(e.wikiFirst, true);
});

test('streaming pages name their title, minus the service’s own words', async () => {
  const { streamingTitle } = await import('../src/shared/ratings.js');
  const t = (o) => streamingTitle({ path: '/', ...o });
  assert.deepEqual(t({ host: 'www.hulu.com', path: '/movie/paterson-6f1a', docTitle: 'Watch Paterson Streaming Online | Hulu (Free Trial)' }), { platform: 'Hulu', title: 'Paterson', series: false });
  assert.deepEqual(t({ host: 'www.hulu.com', path: '/series/shogun-1b2c', ogTitle: 'Watch Shōgun Streaming Online | Hulu' }), { platform: 'Hulu', title: 'Shōgun', series: true });
  assert.equal(t({ host: 'www.hulu.com', path: '/hub/home', docTitle: 'Hulu' }), null);
  assert.equal(t({ host: 'tv.apple.com', path: '/us/show/severance/umc.cmc.1srk2goyh2q2zdxcx605w8vtx', docTitle: 'Severance - Apple TV+' }).title, 'Severance');
  assert.equal(t({ host: 'play.hbomax.com', path: '/show/abc', docTitle: 'The Pitt • HBO Max' }).title, 'The Pitt');
  assert.equal(t({ host: 'www.disneyplus.com', path: '/browse/entity-123', docTitle: 'Watch Andor | Disney+' }).title, 'Andor');
  assert.equal(t({ host: 'www.paramountplus.com', path: '/shows/landman/', docTitle: 'Watch Landman Online - Paramount+' }).title, 'Landman');
  assert.equal(t({ host: 'www.peacocktv.com', path: '/watch/asset/tv/the-office/123', docTitle: 'Watch The Office | Peacock' }).title, 'The Office');
  assert.equal(t({ host: 'www.primevideo.com', path: '/detail/0ABC/', docTitle: 'Prime Video: The Boys - Season 4' }).title, 'The Boys');
  assert.equal(t({ host: 'www.amazon.com', path: '/gp/video/detail/B0X/', ldName: 'Fallout', ldType: '"TVSeries"' }).series, true);
  assert.equal(t({ host: 'www.amazon.com', path: '/Instant-Pot/dp/B00FLYWNYQ', docTitle: 'Instant Pot' }), null, 'the store is left alone');
  assert.equal(t({ host: 'example.com', path: '/movie/x', docTitle: 'x' }), null);
});

test('IndieWire: the review among search results, and its grade', async () => {
  const { parseIndiewireGrade, pickIndiewireReview, tone: t } = await import('../src/shared/ratings.js');
  const posts = [
    { title: { rendered: '&#8216;Paterson&#8217; Star Adam Driver on Poetry' }, date: '2016-12-20T00:00:00', link: 'a' },
    { title: { rendered: '&#8216;Paterson&#8217; Review: Jim Jarmusch&#8217;s Gentle Ode' }, date: '2016-05-16T00:00:00', link: 'b', content: { rendered: '<p>…the poems.</p><p><strong>Grade: A-</strong></p><p>Related: Grade: F</p>' } },
  ];
  const review = pickIndiewireReview(posts, { title: 'Paterson', year: 2016 });
  assert.equal(review.link, 'b');
  assert.equal(parseIndiewireGrade(review.content.rendered), 'A-');
  assert.equal(pickIndiewireReview(posts, { title: 'Paterson', year: 2024 }), null, 'a different Paterson');
  assert.equal(pickIndiewireReview(posts, { title: 'Pater' }), null, 'whole words only');
  assert.equal(parseIndiewireGrade('Grade: Bravo'), null);
  assert.equal(t('indiewire', 'A-'), 'good');
  assert.equal(t('indiewire', 'B'), 'mixed');
  assert.equal(t('indiewire', 'D+'), 'poor');
});

test('tip headings: the advice sections a recipe card leaves out', async () => {
  const { isTipHeading } = await import('../src/shared/recipes.js');
  for (const t of ['Expert Tips', 'Recipe Notes', 'How to store leftovers', 'Substitutions', 'Make-Ahead and Freezing', 'Frequently Asked Questions', 'Tips & Tricks']) assert.ok(isTipHeading(t), t);
  for (const t of ['Ingredients', 'Leave a comment', 'Reviews', 'More recipes you’ll love']) assert.ok(!isTipHeading(t), t);
  assert.ok(!isTipHeading(`Notes ${'x'.repeat(90)}`), 'a sentence, not a heading');
});

test('schema.org tips are kept apart from the steps', async () => {
  const { normalizeRecipe } = await import('../src/shared/recipes.js');
  const r = normalizeRecipe({ name: 'Soup', recipeIngredient: ['1 cup lentils'], recipeInstructions: [{ '@type': 'HowToSection', name: 'Soup', itemListElement: [{ '@type': 'HowToStep', text: 'Simmer.' }, { '@type': 'HowToTip', text: 'Salt late.' }] }] });
  assert.deepEqual(r.steps, [{ section: 'Soup', text: 'Simmer.' }]);
  assert.deepEqual(r.tips, ['Salt late.']);
});
