// The OMDb key can live in local-config.json (gitignored) instead of
// Settings; a key typed into Settings wins.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { launch, startServer, visit } from './harness.js';

const FILE = fileURLToPath(new URL('../../local-config.json', import.meta.url));
// Never touch a real key file in someone's clone.
const skip = existsSync(FILE) ? 'local-config.json already exists here' : false;

const PAGE = `<!doctype html><title>Heat</title><h1>Heat</h1><script type="application/ld+json">${JSON.stringify({ '@type': 'Movie', name: 'Heat', datePublished: '1995-12-15' })}</script>`;
const keys = [];
const omdb = (req) => {
  keys.push(new URL(req.url, 'http://x').searchParams.get('apikey'));
  return { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ Response: 'True', Title: 'Heat', Year: '1995', imdbID: 'tt0113277', Metascore: '76', Ratings: [{ Source: 'Rotten Tomatoes', Value: '83%' }] }) };
};

let server, browser;
before(async () => {
  if (skip) return;
  writeFileSync(FILE, JSON.stringify({ omdbKey: 'filekey123' }));
  server = await startServer({ '/film': PAGE, '/omdb/': omdb, '/wp-json/wp/v2/posts': '[]' });
  browser = await launch();
  const { shields } = await browser.probe.evaluate(() => chrome.storage.local.get('shields'));
  await browser.ext.send({ type: 'saveShields', changes: { everyday: { ...(shields?.everyday ?? {}), ratingsEverywhere: true } } });
  await browser.ext.send({ type: 'saveSettings', changes: { omdbBase: `http://omdb.mock:${server.port}/omdb/`, indiewireBase: `http://iw.mock:${server.port}` } });
});
after(async () => {
  if (skip) return;
  rmSync(FILE, { force: true });
  await browser?.close();
  server?.close();
});

test('the key in local-config.json is used, never stored, and Settings overrides it', { skip }, async () => {
  const settings = (await browser.ext.send({ type: 'panelState', tabId: 0 })).value.settings;
  assert.equal(settings.omdbKeySource, 'file');
  assert.equal(settings.hasOmdbKey, true);
  assert.equal(JSON.stringify(settings).includes('filekey123'), false, 'the panel never sees the key');
  let page = await visit(browser.context, `http://films.example:${server.port}/film`, 2000);
  assert.deepEqual(keys, ['filekey123']);
  await page.close();
  const stored = await browser.probe.evaluate(() => chrome.storage.local.get('settings'));
  assert.equal(stored.settings.omdbKey, '', 'saving other settings did not copy the file’s key into storage');

  await browser.ext.send({ type: 'saveSettings', changes: { omdbKey: 'typedkey456' } });
  assert.equal((await browser.ext.send({ type: 'panelState', tabId: 0 })).value.settings.omdbKeySource, 'settings');
  // A new title, so the week's cache doesn't answer.
  await browser.ext.send({ type: 'ratings', title: 'Heat', year: 1996 });
  assert.equal(keys.at(-1), 'typedkey456');
});
