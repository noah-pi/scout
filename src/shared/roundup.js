// "Best of" roundups: telling one from its headline, and what one line about
// its links should say. Pure.

const TITLE = [
  /\b(the|our|\d+|\w+['’]s|very|absolute) (\d+ )?(very |absolute )?best\b/i,
  /^(the )?best\b(?! buy\b| (man|actor|actress|picture|director|western)\b)/i,
  /\bbest .{2,60}\b(of 20\d\d|in 20\d\d|for (every|under|your|the)|you can (buy|get)|to (buy|shop|gift)|we['’]ve (tested|tried))/i,
  /\bgift (guide|ideas?)\b|\b(gifts|presents) (for|under|to|that|we)\b|\bbest gifts\b/i,
  /\b\d+ .{2,80}\b(worth buying|to buy|to shop|we love|editors love|our editors|on sale|we swear by)\b/i,
  /\b(tested and reviewed|tested by|editor['’]?s['’]? picks|shopping guide|buying guide)\b/i,
  /\b(deals|sales?) (to shop|worth|we|you|right now|today|this week)|\bbest .{0,60}(deals|sales)\b/i,
  // French, German, Spanish, Italian, Portuguese.
  /\bles (\d+ )?meilleure?s\b|\bidées cadeaux\b|\bdie (\d+ )?besten\b|\bim test\b|\bgeschenkideen\b|\b(los|las) (\d+ )?mejores\b|\bideas de regalo\b|\b(i|le) (\d+ )?migliori\b|\bidee regalo\b|\b(os|as) (\d+ )?melhores\b/i,
];
export const isRoundup = (headline) => {
  const t = String(headline ?? '').replace(/\s+/g, ' ').trim();
  return t.length > 0 && t.length < 250 && TITLE.some((re) => re.test(t));
};

// Places a roundup links to that aren't what it's recommending.
const NOT_SHOPS = ['facebook.com', 'twitter.com', 'x.com', 'instagram.com', 'threads.net', 'threads.com', 'pinterest.com', 'linkedin.com', 'reddit.com', 'whatsapp.com', 'wa.me', 't.me', 'bsky.app', 'flipboard.com', 'youtube.com', 'youtu.be', 'tiktok.com', 'google.com', 'apple.news', 'wikipedia.org'];
const SECOND_LEVEL = /^(co|com|org|net|ac|gov|or|ne)\.[a-z]{2}$/;
const siteOf = (host) => {
  const parts = host.toLowerCase().split('.');
  return parts.slice(SECOND_LEVEL.test(parts.slice(-2).join('.')) ? -3 : -2).join('.');
};

// links: [{ href, network }], network set on the ones that pay. Counts each
// destination once, however many buttons and pictures point at it.
export function countLinks(links, pageHost) {
  const home = siteOf(pageHost);
  const seen = new Map(); // address -> pays
  const networks = new Set();
  for (const { href, network } of links) {
    let u;
    try {
      u = new URL(href);
    } catch {
      continue;
    }
    if (!/^https?:$/.test(u.protocol)) continue;
    const site = siteOf(u.hostname);
    if (!network && (site === home || NOT_SHOPS.includes(site))) continue;
    u.hash = '';
    seen.set(u.href, Boolean(network) || seen.get(u.href) === true);
    if (network) networks.add(network);
  }
  const paid = [...seen.values()].filter(Boolean).length;
  return { paid, total: seen.size, networks: [...networks] };
}

// Two paid links can be an accident; three on a "best of" page is a business.
export function roundupLine({ paid, total }) {
  if (paid < 3) return '';
  return paid === total ? `All ${total} links pay the publisher` : `${paid} of ${total} links pay the publisher`;
}
