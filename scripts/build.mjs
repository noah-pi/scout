// Bundles the npm dependencies into dist/, which the extension loads directly.
// Offline; run after `npm install` or after bumping a dependency.
import { copyFileSync, mkdirSync } from 'node:fs';
import { build } from 'esbuild';

const shared = { bundle: true, minify: true, legalComments: 'inline', logLevel: 'info', target: 'chrome138' };

await Promise.all([
  // Content script: Chrome can't load ES modules there, so it ships as an IIFE.
  build({ ...shared, entryPoints: ['src/content/page.js'], outfile: 'dist/page.js', format: 'iife' }),
  build({ ...shared, entryPoints: ['src/content/consent.js'], outfile: 'dist/consent.js', format: 'iife' }),
  build({ ...shared, entryPoints: ['src/content/spoilers.js'], outfile: 'dist/spoilers.js', format: 'iife' }),
  build({ ...shared, entryPoints: ['src/content/threads.js'], outfile: 'dist/threads.js', format: 'iife' }),
  build({ ...shared, entryPoints: ['src/content/slop.js'], outfile: 'dist/slop.js', format: 'iife' }),
  build({ ...shared, entryPoints: ['src/content/calm.js'], outfile: 'dist/calm.js', format: 'iife' }),
  build({ ...shared, entryPoints: ['src/content/guard.js'], outfile: 'dist/guard.js', format: 'iife' }),
  build({ ...shared, entryPoints: ['src/content/main-world.js'], outfile: 'dist/main-world.js', format: 'iife' }),
  build({ ...shared, entryPoints: ['src/content/feeds.js'], outfile: 'dist/feeds.js', format: 'iife' }),
  build({ ...shared, entryPoints: ['src/content/farble.js'], outfile: 'dist/farble.js', format: 'iife' }),
  // Provenance: platforms' own labels, and the whole-page credentials check.
  build({ ...shared, entryPoints: ['src/content/origin-main.js'], outfile: 'dist/origin-main.js', format: 'iife' }),
  build({ ...shared, entryPoints: ['src/content/origin.js'], outfile: 'dist/origin.js', format: 'iife' }),
  build({ ...shared, entryPoints: ['src/content/pagecheck.js'], outfile: 'dist/pagecheck.js', format: 'iife' }),
  // Everyday tools: recipe filter, Wikipedia first, ratings, the area picker.
  build({ ...shared, entryPoints: ['src/content/recipes.js'], outfile: 'dist/recipes.js', format: 'iife' }),
  build({ ...shared, entryPoints: ['src/content/wiki.js'], outfile: 'dist/wiki.js', format: 'iife' }),
  build({ ...shared, entryPoints: ['src/content/ratings.js'], outfile: 'dist/ratings.js', format: 'iife' }),
  build({ ...shared, entryPoints: ['src/content/snip.js'], outfile: 'dist/snip.js', format: 'iife' }),
  // Research tools: the zapper, injected on demand.
  build({ ...shared, entryPoints: ['src/content/zap.js'], outfile: 'dist/zap.js', format: 'iife' }),
  build({ ...shared, entryPoints: ['src/content/recbar.js'], outfile: 'dist/recbar.js', format: 'iife' }),
  // The table grabber and font finder, injected on demand; front-page bylines.
  build({ ...shared, entryPoints: ['src/content/grab.js'], outfile: 'dist/grab.js', format: 'iife' }),
  build({ ...shared, entryPoints: ['src/content/fontfinder.js'], outfile: 'dist/fontfinder.js', format: 'iife' }),
  build({ ...shared, entryPoints: ['src/content/bylines.js'], outfile: 'dist/bylines.js', format: 'iife' }),
  build({ ...shared, entryPoints: ['src/content/images.js'], outfile: 'dist/images.js', format: 'iife' }),
  // The capture page, with gifenc and pdf-lib, which load nowhere else.
  build({ ...shared, entryPoints: ['src/capture/capture.js'], outfile: 'dist/capture.js', format: 'esm' }),
  // Saving videos: Mediabunny, loaded only by the offscreen document.
  build({ ...shared, entryPoints: ['src/offscreen/video-entry.js'], outfile: 'dist/video.js', format: 'esm' }),
  // Service-worker side of autoconsent: the main-world snippets and rule filter.
  build({ ...shared, entryPoints: ['src/background/consent-lib.js'], outfile: 'dist/consent-lib.js', format: 'esm' }),
  // C2PA reading, loaded only by the offscreen document.
  build({ ...shared, entryPoints: ['src/offscreen/c2pa-entry.js'], outfile: 'dist/c2pa.js', format: 'esm' }),
  // The Anthropic SDK, loaded only by the offscreen document.
  build({ ...shared, entryPoints: ['src/offscreen/anthropic-entry.js'], outfile: 'dist/anthropic.js', format: 'esm' }),
  // Public Suffix List lookups, shared by the worker and the unit tests.
  build({ ...shared, entryPoints: ['tldts'], outfile: 'dist/tldts.js', format: 'esm' }),
]);

copyFileSync('node_modules/@duckduckgo/autoconsent/rules/compact-rules.json', 'dist/consent-rules.json');
// c2pa-web normally starts its worker from a blob URL, which extension pages
// may not do; ship the worker and WASM as files instead.
mkdirSync('dist/c2pa', { recursive: true });
mkdirSync('dist/ort', { recursive: true });
// ONNX Runtime runs Adobe's watermark readers, in the offscreen document only.
copyFileSync('node_modules/onnxruntime-web/dist/ort.wasm.min.mjs', 'dist/ort.js');
for (const f of ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) copyFileSync(`node_modules/onnxruntime-web/dist/${f}`, `dist/ort/${f}`);
copyFileSync('node_modules/@contentauth/c2pa-web/dist/c2pa_worker.js', 'dist/c2pa/c2pa_worker.js');
copyFileSync('node_modules/@contentauth/c2pa-web/dist/resources/c2pa_bg.wasm', 'dist/c2pa/c2pa_bg.wasm');
