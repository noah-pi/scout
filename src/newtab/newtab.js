// Daily Rothko: a plaster-white page with one painting in the middle, a different one
// on every new tab. Each picture is fetched from the National Gallery of Art
// once and kept in this browser. The next two are fetched ahead, so a new tab
// shows its painting at once.
import { cleanEveryday } from '../shared/everyday.js';
import { blendBackdrop, caption, deal, pictureUrl, workUrl, worksFor } from '../shared/rothko.js';

const AHEAD = 2;
const wall = document.getElementById('wall');

const { shields, rothkoBase } = await chrome.storage.local.get(['shields', 'rothkoBase']); // rothkoBase is for tests
const settings = cleanEveryday(shields?.everyday);

if (settings.rothko) await hang();
else await stepAside();

async function hang() {
  const all = await (await fetch(chrome.runtime.getURL('data/rothko.json'))).json();
  const works = worksFor(all, settings.rothkoEra);
  const byId = new Map(all.map((w) => [w.id, w]));
  const cache = await caches.open('rothko');

  // Tabs opened together take turns, so no two get the same painting.
  const { id, deck } = await navigator.locks.request('rothko', async () => {
    const { rothko } = await chrome.storage.local.get('rothko');
    const dealt = deal(rothko?.era === settings.rothkoEra ? rothko.deck : [], works, rothko?.last);
    await chrome.storage.local.set({ rothko: { era: settings.rothkoEra, last: dealt.id, deck: dealt.deck } });
    return dealt;
  });

  let work = byId.get(id);
  let picture = await pictureOf(work, cache);
  if (!picture) [work, picture] = await anyKept(all, cache);
  if (!picture) return bare();
  await show(work, picture);
  for (const next of deck.slice(0, AHEAD)) await pictureOf(byId.get(next), cache);
}

// The picture as a blob: kept, or fetched and kept. Null when it can't be had.
// One fetch per picture, however many tabs want it.
function pictureOf(work, cache) {
  const url = pictureUrl(work, rothkoBase);
  return navigator.locks.request(`rothko:${work.id}`, async () => {
    try {
      const kept = await cache.match(url);
      if (kept) return await kept.blob();
      if (!navigator.onLine) return null;
      // Before the request, so a tab closed midway still leaves its receipt.
      chrome.runtime.sendMessage({ type: 'rothkoFetched' }).catch(() => {});
      const res = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(12_000) });
      if (!res.ok || !res.headers.get('content-type')?.startsWith('image/')) return null;
      const blob = await res.blob();
      await cache.put(url, new Response(blob, { headers: { 'content-type': blob.type } }));
      return blob;
    } catch {
      return null;
    }
  });
}

// Offline, or the Gallery is down: something already seen beats a blank wall.
async function anyKept(works, cache) {
  const kept = new Set((await cache.keys()).map((r) => r.url));
  const options = works.filter((w) => kept.has(pictureUrl(w, rothkoBase)));
  if (!options.length) return [];
  const work = options[Math.floor(Math.random() * options.length)];
  return [work, await pictureOf(work, cache)];
}

async function show(work, picture) {
  const img = new Image();
  img.src = URL.createObjectURL(await onTheWall(picture));
  img.alt = `${caption(work)}, by Mark Rothko`;
  await img.decode().catch(() => {});
  const link = document.createElement('a');
  link.href = workUrl(work);
  link.title = caption(work);
  link.append(img);
  wall.replaceChildren(link);
  document.title = caption(work);
}

// The same picture, with any white sheet photographed behind it turned to wall.
async function onTheWall(picture) {
  try {
    const bitmap = await createImageBitmap(picture);
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ink = canvas.getContext('2d', { willReadFrequently: true });
    ink.drawImage(bitmap, 0, 0);
    const pixels = ink.getImageData(0, 0, canvas.width, canvas.height);
    const wallColor = getComputedStyle(document.documentElement).backgroundColor.match(/\d+/g).map(Number);
    if (!blendBackdrop(pixels.data, canvas.width, canvas.height, wallColor)) return picture;
    ink.putImageData(pixels, 0, 0);
    return await canvas.convertToBlob();
  } catch {
    return picture;
  }
}

function bare() {
  const note = document.createElement('p');
  note.textContent = 'The wall is bare. Scout couldn’t reach the National Gallery.';
  wall.replaceChildren(note);
}

// Switched off. An extension can't withdraw its new tab page, so it hands the
// tab to Chrome's own. Brave may have no separate address for its page, and
// sending it to the usual one would come straight back here; it gets a blank.
async function stepAside() {
  document.documentElement.classList.add('off');
  if (navigator.brave) return;
  const tab = await chrome.tabs.getCurrent();
  await chrome.tabs.update(tab.id, { url: 'chrome://new-tab-page/' }).catch(() => {});
}
