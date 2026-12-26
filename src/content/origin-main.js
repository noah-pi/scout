// Runs in the page's own world on YouTube, TikTok, Instagram, Threads and Facebook, at
// document_start. Bundled to dist/origin-main.js. Reads the data the page
// already loads for the platform's own provenance label (see
// src/shared/platformlabels.js) and passes each post's label to Scout. It
// sends no requests of its own and changes nothing the page receives. The
// same data holds each video's file address, kept here in case you save one.
import { claimsInText, platformOf, postOfUrl } from '../shared/platformlabels.js';
import { videosInText } from '../shared/sitevideos.js';

(() => {
  const platform = platformOf(location.hostname);
  if (!platform) return;

  const tell = (claims) => claims.length && window.postMessage({ __scout: 'origin', claims: claims.slice(0, 200) }, '*');
  const videos = new Map(); // post id -> its file addresses, best first
  addEventListener('message', (e) => {
    if (e.source !== window || e.data?.__scoutIn !== 'videos') return;
    window.postMessage({ __scout: 'videos', ask: e.data.ask, urls: videos.get(postOfUrl(e.data.link, location.href)?.id) ?? [] }, '*');
  });
  const read = (text) => {
    try {
      tell(claimsInText(text, platform));
    } catch {}
    try {
      for (const { id, urls } of videosInText(text, platform)) videos.set(id, urls);
      while (videos.size > 400) videos.delete(videos.keys().next().value);
    } catch {}
  };

  const API = { YouTube: /\/youtubei\/v1\/(next|reel)/, TikTok: /\/api\/|\/aweme\//, Instagram: /\/graphql|\/api\//, Threads: /\/graphql|\/api\//, Facebook: /\/api\/graphql/ }[platform];
  const wanted = (url) => {
    try {
      const u = new URL(url, location.href);
      return platformOf(u.hostname) === platform && API.test(u.pathname);
    } catch {
      return false;
    }
  };

  const fetchOriginal = globalThis.fetch;
  if (fetchOriginal)
    globalThis.fetch = function (input) {
      const reply = fetchOriginal.apply(this, arguments);
      try {
        if (wanted(typeof input === 'string' || input instanceof URL ? String(input) : input?.url))
          reply.then((res) => res.ok && res.clone().text().then(read)).catch(() => {});
      } catch {}
      return reply;
    };

  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (_method, url) {
    try {
      if (wanted(url))
        this.addEventListener('load', () => {
          try {
            if (this.responseType === '' || this.responseType === 'text') read(this.responseText);
            else if (this.responseType === 'json') read(JSON.stringify(this.response));
          } catch {}
        }, { once: true });
    } catch {}
    return open.apply(this, arguments);
  };

  // What came with the page itself, in its inline scripts.
  const seen = new WeakSet();
  const inline = () => {
    for (const s of document.scripts) {
      if (s.src || seen.has(s) || s.textContent.length < 40) continue;
      seen.add(s);
      read(s.textContent);
    }
  };
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', inline, { once: true });
  else inline();
  addEventListener('load', inline, { once: true });
})();
