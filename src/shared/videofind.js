// Describes the videos in one frame of a page. Handed to
// chrome.scripting.executeScript as a function, so it must stand alone: no
// imports, nothing from outside its own body. Tools on the page calls it
// directly with the video you pointed at.
export async function findVideos(only = null) {
  const web = (u) => (/^https?:/.test(u ?? '') ? u : null);
  const found = [];
  if (only) found.push(only);
  else {
    const walk = (root) => {
      found.push(...root.querySelectorAll('video'));
      for (const el of root.querySelectorAll('*')) if (el.shadowRoot) walk(el.shadowRoot);
    };
    walk(document);
  }

  // A stream the page loaded before Scout was listening is still in the
  // browser's own list of what this frame fetched.
  const streams = performance.getEntriesByType('resource').map((e) => e.name).filter((u) => /\.(m3u8|mpd)(\?|$)/i.test(u)).slice(-20);

  // Instagram, Threads and TikTok put the file's address in the page's data;
  // src/content/origin-main.js keeps it and answers here.
  const fromSite = (link) =>
    new Promise((resolve) => {
      const ask = Math.random().toString(36).slice(2);
      const done = (list) => {
        removeEventListener('message', hear);
        resolve(list);
      };
      const hear = (e) => e.source === window && e.data?.__scout === 'videos' && e.data.ask === ask && done((e.data.urls ?? []).filter(web).slice(0, 4));
      addEventListener('message', hear);
      window.postMessage({ __scoutIn: 'videos', ask, link }, '*');
      setTimeout(done, 250, []);
    });

  const POST = /\/status\/\d+|\/(p|reel|reels|tv)\/[\w-]+|\/video\/\d+|\/post\/[\w-]+|\/comments\/\w+|\/videos\/\d+|\/reel\/\d+/;
  const up = (el, sel) => {
    for (let n = el; n; n = n.getRootNode()?.host) {
      const hit = n.closest(sel);
      if (hit) return hit;
    }
    return null;
  };
  const out = [];
  for (const v of found) {
    const r = v.getBoundingClientRect();
    const sources = [...v.querySelectorAll('source')].map((s) => web(s.src)).filter(Boolean);
    // In a feed, the post around the video has its own address and words.
    const post = up(v, 'article, shreddit-post, [role="article"], [data-e2e="recommend-list-item-container"]');
    const here = POST.test(location.pathname);
    const link = here ? null : web([...(post?.querySelectorAll('a[href]') ?? [])].find((a) => POST.test(a.pathname))?.href);
    const words = link ? post.querySelector('[data-testid="tweetText"], [data-testid="postText"], [slot="title"], h1, h2, h3, p')?.textContent.replace(/\s+/g, ' ').trim() : '';
    const vw = Math.max(0, Math.min(innerWidth, r.right) - Math.max(0, r.left));
    const vh = Math.max(0, Math.min(innerHeight, r.bottom) - Math.max(0, r.top));
    out.push({
      src: web(v.currentSrc) ?? web(v.src),
      sources,
      poster: web(v.poster) ?? '',
      duration: Number.isFinite(v.duration) ? v.duration : v.duration === Infinity ? Infinity : 0,
      live: v.duration === Infinity,
      playing: !v.paused && !v.ended,
      sound: !v.muted && v.volume > 0,
      seen: Math.round(vw * vh),
      area: Math.round(r.width * r.height),
      isProtected: Boolean(v.mediaKeys),
      frame: location.href,
      page: link ?? location.href,
      title: words || document.querySelector('meta[property="og:title"]')?.content || document.title,
      streams,
      site: [],
    });
  }
  for (const v of out) v.site = await fromSite(v.page);
  // Infinity doesn't survive the trip to the worker.
  for (const v of out) if (v.duration === Infinity) v.duration = 0;
  return out;
}
