// The page half of "Check every image": injected when you ask, bundled to
// dist/pagecheck.js. Lists the page's images and videos for the worker, then
// marks the ones whose files turned out to say something. The marks sit in a
// layer of their own, so the page's layout doesn't move.
import { UI } from './ui.js';

(() => {
  if (globalThis.__scoutPageCheck) return;
  globalThis.__scoutPageCheck = true;

  const MIN = 80; // px on screen: smaller is an icon or a tracking pixel
  const MAX = 150;
  let listed = new Map(); // url -> elements showing it
  let layer = null;

  const http = (url) => {
    try {
      const u = new URL(url, document.baseURI);
      return /^https?:$/.test(u.protocol) ? u.href : null;
    } catch {
      return null;
    }
  };

  function collect() {
    listed = new Map();
    let streamed = 0;
    const kinds = new Map();
    const add = (el, raw, kind) => {
      const url = http(raw);
      if (!url) return false;
      listed.set(url, [...(listed.get(url) ?? []), el]);
      kinds.set(url, kind);
      return true;
    };
    for (const img of document.images) {
      const box = img.getBoundingClientRect();
      if (box.width < MIN || box.height < MIN) continue;
      add(img, img.currentSrc || img.src, 'image');
    }
    for (const el of document.querySelectorAll('[style*="background"]')) {
      const box = el.getBoundingClientRect();
      const url = box.width >= MIN && box.height >= MIN && getComputedStyle(el).backgroundImage.match(/url\("?([^")]+)"?\)/)?.[1];
      if (url) add(el, url, 'image');
    }
    for (const video of document.querySelectorAll('video')) {
      const sources = [video.currentSrc, video.src, ...[...video.querySelectorAll('source')].map((s) => s.src)].filter(Boolean);
      // A blob: address is a player assembling the video from pieces, with no
      // file to read.
      if (!sources.some((s) => add(video, s, 'video')) && sources.length) streamed++;
    }
    const all = [...listed.entries()];
    return {
      total: all.length,
      streamed,
      items: all.slice(0, MAX).map(([url, els]) => ({ url, kind: kinds.get(url), post: globalThis.__scoutPostFor?.(els[0]) ?? null })),
    };
  }

  const COLOR = { ai: UI.note, tampered: UI.stop, captured: UI.blue, credentials: UI.blue };
  function mark(found) {
    layer?.remove();
    if (!found.length) return;
    layer = document.createElement('scout-credentials');
    layer.style.cssText = 'all: initial; position: absolute; top: 0; left: 0; width: 0; height: 0; z-index: 2147483645;';
    const root = layer.attachShadow({ mode: 'open' });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(`span { position: absolute; box-sizing: border-box; max-width: 260px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: 4px 9px; border-radius: 999px; background: ${UI.surface}; border: 1px solid ${UI.line}; font: 600 11.5px/1.35 ${UI.font}; box-shadow: 0 1px 4px rgba(0,0,0,.25); }`);
    root.adoptedStyleSheets = [sheet];
    const pins = found.flatMap((f) =>
      (listed.get(f.url) ?? []).map((el) => {
        const pin = document.createElement('span');
        pin.textContent = f.short;
        pin.title = f.headline;
        pin.style.color = f.contradiction ? UI.stop : COLOR[f.tone] ?? UI.ink;
        root.append(pin);
        return { el, pin };
      }),
    );
    document.documentElement.append(layer);
    const settle = () => {
      const home = layer.getBoundingClientRect();
      for (const { el, pin } of pins) {
        const box = el.getBoundingClientRect();
        pin.style.display = !el.isConnected || !box.width ? 'none' : '';
        pin.style.left = `${box.left - home.left + 8}px`;
        pin.style.top = `${box.top - home.top + 8}px`;
      }
    };
    settle();
    let frame = null;
    const soon = () => (frame ??= requestAnimationFrame(() => ((frame = null), layer.isConnected ? settle() : stop())));
    const stop = () => {
      removeEventListener('scroll', soon, true);
      removeEventListener('resize', soon);
      grown.disconnect();
    };
    const grown = new ResizeObserver(soon);
    grown.observe(document.documentElement);
    addEventListener('scroll', soon, true);
    addEventListener('resize', soon);
  }

  chrome.runtime.onMessage.addListener((message, _sender, reply) => {
    if (message?.type === 'pageCheckList') reply(collect());
    if (message?.type === 'pageCheckMark') mark(message.found ?? []);
    return false;
  });
})();
