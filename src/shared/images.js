// "View image" on Google Images: working out the full-size picture's own
// address from what the page holds. No class names; Google changes those.

export const isImageSearch = (url) => {
  const q = new URL(url).searchParams;
  return q.get('udm') === '2' || q.get('tbm') === 'isch';
};

const GOOGLES = /(^|\.)(google\.[a-z.]{2,6}|gstatic\.com|googleusercontent\.com|ggpht\.com)$/;
const parse = (u, base) => {
  try {
    const url = new URL(u, base);
    return /^https?:$/.test(url.protocol) ? url : null;
  } catch {
    return null;
  }
};
export const isOutside = (u, base) => {
  const url = parse(u, base);
  return Boolean(url) && !GOOGLES.test(url.hostname);
};
// Google's own small copies. A picture hosted on googleusercontent (Blogger)
// can be the original.
export const isThumb = (u) => !/^https?:/.test(u ?? '') || /(^|\.)gstatic\.com$/.test(parse(u)?.hostname ?? '');

// "/imgres?imgurl=…&imgrefurl=…&w=…&h=…", the link on a result.
export function fromImgres(href, base) {
  const url = parse(href, base);
  if (!url || url.pathname !== '/imgres') return null;
  const full = parse(url.searchParams.get('imgurl'));
  if (!full) return null;
  return { url: full.href, page: url.searchParams.get('imgrefurl') ?? '', width: Number(url.searchParams.get('w')) || 0, height: Number(url.searchParams.get('h')) || 0 };
}

// The page's data pairs each thumbnail with its original:
// ["https://encrypted-tbn0.gstatic.com/…",h,w],["https://site/photo.jpg",h,w]
export function pairsIn(script) {
  const out = new Map();
  const text = script.replace(/\\u003d/gi, '=').replace(/\\u0026/gi, '&').replace(/\\\//g, '/');
  for (const [, thumb, full, h, w] of text.matchAll(/\["(https:\/\/encrypted-tbn\d\.gstatic\.com\/[^"]+)",\d+,\d+\]\s*,\s*\["(https?:\/\/[^"]+)",(\d+),(\d+)/g)) out.set(thumb, { url: full, width: Number(w), height: Number(h) });
  return out;
}
