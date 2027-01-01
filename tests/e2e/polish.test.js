// The capture polish and recipe notes: an area you can adjust before taking
// it, taller than the screen if you like; Copy and Save from the picker; the
// editor's crop frame and Select tool; and the notes and tips a recipe card
// leaves out.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { LENDS_TABS, launch, startServer, visit } from './harness.js';

const PIC = '<!doctype html><title>Pic</title><body style="margin:0"><div id="box" style="margin:100px;width:300px;height:200px;background:#3a6"></div><div style="height:3000px;background:linear-gradient(#fff,#36a)"></div>';

const LD = JSON.stringify({ '@context': 'https://schema.org', '@type': 'Recipe', name: 'Lentil Soup', recipeYield: '4 servings', recipeIngredient: ['1 cup lentils', '2 carrots'], recipeInstructions: [{ '@type': 'HowToStep', text: 'Simmer.' }, { '@type': 'HowToTip', text: 'Red lentils fall apart; use green.' }] });
const TIPS_BLOG = `<!doctype html><title>Lentil soup</title><body>
<header><h2>Site notes</h2><p>Header junk</p></header>
<article>
<p>${'My grandmother’s kitchen smelled of cumin. '.repeat(200)}</p>
<h2>Tips for the best lentil soup</h2>
<p>Rinse the lentils first.</p>
<ul><li>Bloom the cumin in oil.</li><li>Finish with lemon.</li></ul>
<h3>How to store leftovers</h3>
<p>Keeps four days in the fridge.</p>
<h2>Ingredients you’ll need</h2>
<p>Lentils, carrots.</p>
<div class="wprm-recipe-container"><h2>Lentil Soup</h2><ul><li class="wprm-recipe-ingredient">1 cup lentils</li><li class="wprm-recipe-ingredient">2 carrots</li></ul>
<p>Simmer until soft, about forty minutes. Season with salt.</p>
<div class="wprm-recipe-notes-container"><h3>Notes</h3><div class="wprm-recipe-notes"><p>Use homemade stock if you have it.</p></div></div></div>
<h2>Leave a comment</h2><p>Comment junk</p>
</article>
<footer><h3>Notes</h3><p>Footer junk</p></footer>
<script type="application/ld+json">${LD}</script></body>`;

let server, browser;
before(async () => {
  server = await startServer({ '/p': PIC, '/tips': TIPS_BLOG });
  browser = await launch({ args: LENDS_TABS });
  await browser.context.grantPermissions(['clipboard-read', 'clipboard-write']);
});
after(async () => {
  await browser?.close();
  server?.close();
});

const sizeShown = (editor) => editor.waitForFunction(() => /^\d+ × \d+$/.test(document.getElementById('status').textContent)); // set once the image is drawn

test('an area stays on the page to adjust, then E opens it in the editor', async () => {
  const page = await visit(browser.context, `http://pic.example:${server.port}/p`, 800);
  const { tabId } = await browser.ext.tabState();
  const opened = browser.context.waitForEvent('page');
  const pending = browser.ext.send({ type: 'handoff', tool: 'record', tabId });
  await page.waitForTimeout(500);
  await page.mouse.move(150, 150);
  await page.mouse.down();
  await page.mouse.move(350, 250, { steps: 5 });
  await page.mouse.up();
  // Nothing taken yet: pull the bottom-right corner out by 50 × 30.
  await page.waitForTimeout(200);
  await page.mouse.move(350, 250);
  await page.mouse.down();
  await page.mouse.move(400, 280, { steps: 5 });
  await page.mouse.up();
  // Then move it 10 px right with the keyboard.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('e');
  assert.ok((await pending).ok);
  const editor = await opened;
  await sizeShown(editor);
  assert.deepEqual(await editor.evaluate(() => [canvas.width, canvas.height]), [250, 130]);
  await editor.close();
  await page.close();
});

test('an area can run past the bottom of the screen; Save goes straight to Downloads', async () => {
  const page = await visit(browser.context, `http://pic.example:${server.port}/p`, 800);
  const { tabId } = await browser.ext.tabState();
  const vh = await page.evaluate(() => innerHeight);
  const pending = browser.ext.send({ type: 'handoff', tool: 'record', tabId });
  await page.waitForTimeout(500);
  await page.mouse.move(100, 100);
  await page.mouse.down();
  await page.mouse.move(300, vh - 5, { steps: 5 });
  // Held at the edge, the page scrolls under the selection.
  await page.waitForTimeout(1200);
  await page.mouse.move(300, vh - 6);
  await page.mouse.up();
  const scrolled = await page.evaluate(() => scrollY);
  assert.ok(scrolled > 100, `the page scrolled (${scrolled})`);
  await page.keyboard.press('s');
  const r = await pending;
  assert.ok(r.ok, JSON.stringify(r));
  assert.match(r.value.saved, /^Scout captures\/pic\.example Pic .*\.png$/);
  await page.waitForTimeout(800);
  const [item] = await browser.probe.evaluate(() => chrome.downloads.search({ orderBy: ['-startTime'], limit: 1 }));
  assert.match(item.filename, /pic\.example Pic .*\.png$/);
  await page.close();
});

test('Copy from the picker: in place on a secure page, by way of the editor on an http page', async () => {
  const page = await visit(browser.context, `http://pic.example:${server.port}/p`, 800);
  const { tabId } = await browser.ext.tabState();
  const opened = browser.context.waitForEvent('page');
  const pending = browser.ext.send({ type: 'handoff', tool: 'record', tabId });
  await page.waitForTimeout(500);
  await page.mouse.click(250, 200); // the green box, whole
  await page.waitForTimeout(200);
  await page.keyboard.press('Control+c');
  const r = await pending;
  assert.ok(r.ok, JSON.stringify(r));
  // http:// pages have no clipboard, so the editor copies it as it opens.
  assert.match(r.value.copyFailed, /not https/);
  const editor = await opened;
  await editor.waitForFunction(() => /Copied/.test(document.getElementById('image-note').textContent));
  const size = await editor.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    const bmp = await createImageBitmap(await item.getType('image/png'));
    return [bmp.width, bmp.height];
  });
  assert.deepEqual(size, [300, 200]);
  await editor.close();
  await page.close();

  // A secure page (localhost counts) copies in place, with no editor.
  const secure = await visit(browser.context, `http://localhost:${server.port}/p`, 800);
  const again = browser.ext.send({ type: 'handoff', tool: 'record', tabId: (await browser.ext.tabState()).tabId });
  await secure.waitForTimeout(500);
  await secure.mouse.move(100, 100);
  await secure.mouse.down();
  await secure.mouse.move(220, 180, { steps: 4 });
  await secure.mouse.up();
  await secure.waitForTimeout(200);
  await secure.keyboard.press('Control+c');
  const r2 = await again;
  assert.equal(r2.value.copied, true, r2.value.copyFailed);
  const size2 = await secure.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    const bmp = await createImageBitmap(await item.getType('image/png'));
    return [bmp.width, bmp.height];
  });
  assert.deepEqual(size2, [120, 80]);
  await secure.close();
});

test('the editor crops by pulling an edge, and marks can be moved and deleted', async () => {
  const id = await browser.probe.evaluate(async () => {
    const { putClip } = await import('/src/shared/clipstore.js');
    const c = new OffscreenCanvas(400, 300);
    const g = c.getContext('2d');
    g.fillStyle = '#36a';
    g.fillRect(0, 0, 400, 300);
    return putClip({ blob: await c.convertToBlob({ type: 'image/png' }), kind: 'image', url: 'https://example.com/', title: 'Crop me' });
  });
  const editor = await browser.context.newPage();
  await editor.setViewportSize({ width: 1000, height: 800 });
  await editor.goto(`chrome-extension://${new URL(browser.probe.url()).host}/src/capture/capture.html#${id}`);
  await sizeShown(editor);
  const box = await editor.locator('#canvas').boundingBox();
  const k = box.width / 400;
  const at = (x, y) => [box.x + x * k, box.y + y * k];

  // An arrow, then Select moves it and Delete removes it.
  await editor.mouse.move(...at(50, 50));
  await editor.mouse.down();
  await editor.mouse.move(...at(150, 100), { steps: 4 });
  await editor.mouse.up();
  await editor.keyboard.press('v');
  await editor.mouse.move(...at(100, 75));
  await editor.mouse.down();
  await editor.mouse.move(...at(120, 95), { steps: 4 });
  await editor.mouse.up();
  const ink = await editor.evaluate(() => {
    const d = canvas.getContext('2d').getImageData(0, 0, 400, 300).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] > 150 && d[i + 2] < 120) n++;
    return n;
  });
  assert.ok(ink > 50, 'the arrow is still drawn');
  await editor.keyboard.press('Delete');
  const left = await editor.evaluate(() => {
    const d = canvas.getContext('2d').getImageData(0, 0, 400, 300).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] > 150 && d[i + 2] < 120) n++;
    return n;
  });
  assert.equal(left, 0, 'deleted');

  // Crop opens on the whole picture; pull the right edge in by 100 and the
  // bottom up by 50.
  await editor.keyboard.press('c');
  assert.equal(await editor.textContent('#crop-size'), '400 × 300');
  await editor.mouse.move(...at(399, 150));
  await editor.mouse.down();
  await editor.mouse.move(...at(300, 150), { steps: 4 });
  await editor.mouse.up();
  await editor.mouse.move(...at(150, 299));
  await editor.mouse.down();
  await editor.mouse.move(...at(150, 250), { steps: 4 });
  await editor.mouse.up();
  assert.match(await editor.textContent('#crop-size'), /^(299|300|301) × (249|250|251)$/);
  // A square holds its shape.
  await editor.selectOption('#crop-aspect', '1');
  const [w, h] = (await editor.textContent('#crop-size')).split(' × ').map(Number);
  assert.equal(w, h);
  await editor.keyboard.press('Enter');
  await editor.waitForFunction((n) => canvas.width === n, w);
  assert.deepEqual(await editor.evaluate(() => [canvas.width, canvas.height]), [w, w]);
  // Undo brings the whole picture back.
  await editor.click('#undo');
  assert.deepEqual(await editor.evaluate(() => [canvas.width, canvas.height]), [400, 300]);
  await editor.close();
});

test('a screenshot of a window or the screen opens with the crop frame up', async () => {
  const page = await browser.context.newPage();
  // Chrome's share picker can't be clicked in a test; a painted canvas
  // stands in for the window you'd choose.
  await page.addInitScript(() => {
    navigator.mediaDevices.getDisplayMedia = async () => {
      const c = Object.assign(document.createElement('canvas'), { width: 640, height: 360 });
      const g = c.getContext('2d');
      const paint = () => {
        g.fillStyle = '#a63';
        g.fillRect(0, 0, 640, 360);
      };
      paint();
      setInterval(paint, 50);
      return c.captureStream(20);
    };
  });
  await page.goto(`chrome-extension://${new URL(browser.probe.url()).host}/src/capture/capture.html#shot`);
  await page.click('#shot-start');
  await page.waitForFunction(() => /^\d+ × \d+$/.test(document.getElementById('status').textContent), null, { timeout: 10000 });
  assert.equal(await page.isVisible('#crop'), true);
  assert.equal(await page.textContent('#crop-size'), '640 × 360');
  await page.close();
});

test('recipe notes and the post’s tips come with the recipe, without the page’s clutter', async () => {
  const page = await visit(browser.context, `http://tips.example:${server.port}/tips`, 2000);
  const notes = () => page.evaluate(() => {
    const hosts = [...document.querySelectorAll('#scout-recipe > div')].filter((d) => d.shadowRoot?.querySelector('.notes'));
    const n = hosts[0]?.shadowRoot.querySelector('.notes');
    return n ? { heads: [...n.querySelectorAll('h4')].map((h) => h.textContent), text: n.textContent } : null;
  });
  // The site's card holds its own notes box; Scout adds the post's tips.
  let n = await notes();
  assert.deepEqual(n.heads, ['Tips for the best lentil soup'], 'a sub-heading stays inside its section');
  assert.match(n.text, /How to store leftovers/);
  assert.match(n.text, /Rinse the lentils first/);
  assert.match(n.text, /Bloom the cumin in oil/);
  assert.match(n.text, /Keeps four days/);
  assert.doesNotMatch(n.text, /junk|Lentils, carrots/);
  assert.ok(await page.locator('#scout-recipe .wprm-recipe-notes').count(), 'the card’s own notes, in the card');

  // The clean view has no card, so the card's notes and the schema tips join.
  const { tabId } = await browser.ext.tabState();
  await browser.ext.send({ type: 'showRecipe', tabId, view: 'clean' });
  await page.waitForTimeout(500);
  n = await notes();
  assert.deepEqual(n.heads, ['Recipe notes', 'Tips', 'Tips for the best lentil soup']);
  assert.match(n.text, /homemade stock/);
  assert.match(n.text, /Red lentils fall apart/);
  await page.close();
});
