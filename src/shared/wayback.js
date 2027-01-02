// The Internet Archive's record of a page: when it first saw it, when it last
// did, and how many different versions it holds. Pure, so the unit tests
// load it; the worker (research.js) does the fetching.

export const ARCHIVE = 'https://web.archive.org';

// "20190312104500" → "2019-03-12T10:45:00Z"
export function tsToIso(ts) {
  const s = String(ts ?? '');
  if (!/^\d{4,14}$/.test(s)) return null;
  const p = s.padEnd(14, '0');
  return `${p.slice(0, 4)}-${p.slice(4, 6) === '00' ? '01' : p.slice(4, 6)}-${p.slice(6, 8) === '00' ? '01' : p.slice(6, 8)}T${p.slice(8, 10)}:${p.slice(10, 12)}:${p.slice(12, 14)}Z`;
}

// The addresses the panel links to. The archive treats a partial timestamp
// as "nearest to": /web/1/ is the oldest copy, /web/2/ (any year far in the
// future would do) the newest.
export function archiveLinks(url, base = ARCHIVE) {
  return {
    oldest: `${base}/web/1/${url}`,
    newest: `${base}/web/2/${url}`,
    calendar: `${base}/web/*/${url}`,
    save: `${base}/save/${url}`,
    // archive.today: its list of copies, and its newest. Saving there needs
    // you to solve its CAPTCHA, so Scout opens the form rather than posting.
    archiveToday: `https://archive.ph/${url}`,
    archiveTodaySave: `https://archive.ph/submit/?url=${encodeURIComponent(url)}`,
  };
}

export const snapshotUrl = (ts, url, base = ARCHIVE) => `${base}/web/${ts}/${url}`;
export const rawSnapshotUrl = (ts, url, base = ARCHIVE) => `${base}/web/${ts}id_/${url}`;
// The archive's own side-by-side comparison of two copies.
export const diffUrl = (ts1, ts2, url, base = ARCHIVE) => `${base}/web/diff/${ts1}/${ts2}/${url}`;

// The sparkline endpoint the Wayback calendar uses: first and last capture
// and, per year, the captures per month (collapsed by content, so each count
// is of distinct versions).
export function parseSparkline(json) {
  if (!json || typeof json !== 'object') return null;
  const years = json.years && typeof json.years === 'object' ? json.years : {};
  let versions = 0;
  const byYear = {};
  for (const [year, months] of Object.entries(years)) {
    const n = (Array.isArray(months) ? months : []).reduce((a, b) => a + (Number(b) || 0), 0);
    if (n) byYear[year] = n;
    versions += n;
  }
  const first = json.first_ts ? String(json.first_ts) : null;
  const last = json.last_ts ? String(json.last_ts) : null;
  if (!first && !versions) return { found: false };
  return { found: true, first, last, firstAt: tsToIso(first), lastAt: tsToIso(last), versions, byYear };
}

// CDX rows ([["timestamp","original","statuscode"], [...], ...]), the
// fallback when the sparkline doesn't answer.
export function parseCdx(json) {
  if (!Array.isArray(json) || json.length < 2) return [];
  const [head, ...rows] = json;
  const at = (name) => head.indexOf(name);
  return rows.map((r) => ({ timestamp: r[at('timestamp')], original: r[at('original')], status: r[at('statuscode')], digest: r[at('digest')] })).filter((r) => /^\d{14}$/.test(r.timestamp ?? ''));
}

// "available" API: the copy nearest a time.
export function parseAvailable(json) {
  const c = json?.archived_snapshots?.closest;
  if (!c?.available || !c.url) return null;
  return { url: c.url.replace(/^http:\/\/web\.archive\.org/, 'https://web.archive.org'), timestamp: c.timestamp, at: tsToIso(c.timestamp), status: c.status };
}

// The address as it may be sent unasked. What follows the ? can be private (a
// reset code, an email address, a search), so only a page's own number may be
// there. With anything else, Scout doesn't ask: the same address without it
// could be a different page. Null means don't ask.
const PAGE_NUMBER = /^(p|pg|page|paged|id|article|story|post|(article|story|post|news|item|content|page)_?id)$/i;
export function askable(url) {
  const u = new URL(url);
  u.hash = u.username = u.password = '';
  for (const [name, value] of u.searchParams) if (!PAGE_NUMBER.test(name) || !/^\d{1,10}$/.test(value)) return null;
  return u.href;
}

// Which failed loads are worth offering an archived copy for. Not for
// addresses that were never public (an intranet, your router), and not for
// sign-in or search pages, which archives don't hold usefully.
export function rescuable(url, status) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (!/^https?:$/.test(u.protocol)) return false;
  const h = u.hostname;
  if (!h.includes('.') || /^(localhost|.*\.local|.*\.internal|.*\.lan|.*\.home\.arpa|.*\.test)$/.test(h)) return false;
  if (/^(\d+\.){3}\d+$/.test(h) || h.includes(':')) return false;
  if (/(^|\.)(accounts|login|signin|auth)\./.test(h) || /\/(login|signin|oauth|auth)\b/i.test(u.pathname)) return false;
  if (typeof status === 'number') return [404, 410, 451, 500, 502, 503, 504, 521, 522, 523, 524, 530].includes(status);
  return /ERR_NAME_NOT_RESOLVED|ERR_CONNECTION_REFUSED|ERR_CONNECTION_TIMED_OUT|ERR_ADDRESS_UNREACHABLE|ERR_CONNECTION_CLOSED|ERR_CONNECTION_RESET|ERR_SSL_PROTOCOL_ERROR|ERR_CERT_DATE_INVALID|ERR_EMPTY_RESPONSE|ERR_TIMED_OUT/.test(String(status));
}

// One line for the panel: "First archived Mar 12, 2019 · 214 versions · last Dec 3, 2026".
export function summarize(info) {
  if (!info?.found) return 'The Internet Archive has no copy of this page.';
  const day = (iso) => (iso ? new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }) : '');
  const parts = [`First archived ${day(info.firstAt)}`];
  if (info.versions) parts.push(`${info.versions.toLocaleString('en-US')} ${info.versions === 1 ? 'version' : 'versions'}`);
  if (info.lastAt && info.lastAt !== info.firstAt) parts.push(`last ${day(info.lastAt)}`);
  return parts.join(' · ');
}
