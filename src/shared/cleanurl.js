// Clean links: tracking parameters, redirect wrappers and AMP copies taken off
// an address, using ClearURLs' rules (data/clearurls.json, LGPL-3.0) plus
// Scout's own for share buttons. Pure, so the unit tests load it; the worker
// runs the full cleaner, the page's main world runs shareClean() alone.
//
// Three places use it:
//   rules/clean-urls.json   built from the same data by scripts/clean-rules.mjs,
//                           so typed, pasted and opened-from-another-app
//                           addresses are cleaned before the request leaves
//   click time              guard.js asks the worker as your pointer goes down
//   copying                 "Copy clean link", and share buttons' own copies

// ClearURLs rules that would strip parameters real sites use for content:
// "[a-z]?mc" matches "mc" and "pmc", "__s" and "spm" are too short to be safe.
export const SKIP_RULES = new Set(['(?:%3F)?[a-z]?mc', '(?:%3F)?__s', '(?:%3F)?spm']);

// Never removed, whatever a rule says: gift and friend links, which are the
// one parameter in a shared news link that matters. NYT's unlocked article
// code, the Post's pwapi_token, the Journal's share token, FT and Bloomberg
// access tokens, The Atlantic's and others' gift ids, Medium's friend link.
export const KEEP = /^(unlocked_article_code|pwapi_token|gift|gift_?id|giftcopy|gift_?token|access_?token|share_?type|share_?token|sk|st)$/i;

// Scout's own rules: what share buttons add. ClearURLs covers search and
// shopping well and share links less so. [domains, names]: a domain covers
// its subdomains, '*' is every site, and names are exact, matched any case.
export const SHARE = [
  [['youtube.com', 'youtu.be', 'youtube-nocookie.com'], ['si', 'pp', 'feature', 'ab_channel']],
  [['spotify.com', 'spotify.link'], ['si', 'nd', 'dlsi']],
  [['x.com', 'twitter.com'], ['s', 't', 'ref_src', 'ref_url', 'cxt']],
  [['instagram.com'], ['igsh', 'igshid', 'ig_rid', 'utm_source']],
  [['threads.net', 'threads.com'], ['xmt', 'slof']],
  [['facebook.com', 'fb.watch'], ['mibextid', 'sfnsn', 'rdid', 'share_url', 'fs', 'ref']],
  [['tiktok.com'], ['_r', '_t', 'is_from_webapp', 'sender_device', 'sender_web_id', 'share_app_id', 'share_link_id', 'social_share_type', 'tt_from', 'u_code', 'preview_pb', 'source', 'refer', 'enter_from']],
  [['linkedin.com', 'lnkd.in'], ['trk', 'trackingId', 'lipi', 'midToken', 'midSig', 'trkEmail', 'eid', 'refId', 'rcm', 'originalSubdomain']],
  [['reddit.com', 'redd.it'], ['share_id', 'rdt', 'ref', 'ref_source', 'ref_campaign']],
  [['nytimes.com'], ['smid', 'smtyp', 'sgrp', 'campaign_id', 'emc', 'instance_id', 'nl', 'regi_id', 'segment_id', 'te', 'user_id', 'partner', 'algo', 'block', 'fellback', 'imp_id', 'impression_id', 'index', 'pgtype', 'req_id', 'surface', 'variant']],
  [['wsj.com', 'barrons.com', 'marketwatch.com'], ['mod', 'reflink', 'cx_testId', 'cx_testVariant', 'cx_artPos']],
  [['washingtonpost.com'], ['itid', 'wpisrc', 'wpmk', 'pwapi_source']],
  [['bloomberg.com'], ['leadSource', 'srnd', 'embedded-checkout', 'cmpid', 'sref']],
  [['theguardian.com'], ['CMP']],
  [['medium.com'], ['source']],
  [['apple.com'], ['itscg', 'itsct', 'ls', 'app']],
  [['pinterest.com', 'pin.it'], ['invite_code', 'sender', 'sfo']],
  [['*'], ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id', 'utm_name', 'utm_reader', 'utm_social', 'utm_brand', 'utm_social-type', 'fbclid', 'gclid', 'gclsrc', 'dclid', 'gbraid', 'wbraid', 'msclkid', 'mc_cid', 'mc_eid', 'igshid', 'twclid', 'ttclid', 'yclid', '_hsenc', '_hsmi', 'mkt_tok', 'oly_anon_id', 'oly_enc_id', 'vero_id', 'rb_clickid', 's_cid', 'srsltid', 'li_fat_id', 'epik', 'ss_campaign_id', 'ss_source', 'guccounter', 'guce_referrer', 'guce_referrer_sig', '_branch_match_id', '_branch_referrer', 'cvid', 'ocid', 'sc_cid', 'wt_mc', 'wt_zmc', 'at_medium', 'at_campaign']],
];

// Referral and affiliate codes: kept unless you ask, since they pay the site
// or the friend who sent the link rather than track you.
const SHARE_REFERRAL = [[['substack.com'], ['r']]];

// Splits an address into the parts cleaning touches, without re-encoding
// anything: URLSearchParams would turn %20 into + and reorder nothing, but
// still changes bytes, and a link should come out as it went in.
function parts(href) {
  const hashAt = href.indexOf('#');
  const hash = hashAt >= 0 ? href.slice(hashAt) : '';
  const rest = hashAt >= 0 ? href.slice(0, hashAt) : href;
  const qAt = rest.indexOf('?');
  return { base: qAt >= 0 ? rest.slice(0, qAt) : rest, query: qAt >= 0 ? rest.slice(qAt + 1) : null, hash };
}

const paramName = (pair) => {
  const name = pair.split('=')[0];
  try {
    return decodeURIComponent(name.replace(/\+/g, ' '));
  } catch {
    return name;
  }
};

// Removes the pairs whose name `drop` says to; returns the new string, or
// null when nothing is left.
function filterPairs(query, drop, removed) {
  const kept = [];
  for (const pair of query.split('&')) {
    if (!pair) continue;
    const name = paramName(pair);
    if (!KEEP.test(name) && drop(name)) removed.push(name);
    else kept.push(pair);
  }
  return kept.length ? kept.join('&') : null;
}

function join({ base, query, hash }) {
  return `${base}${query ? `?${query}` : ''}${hash === '#' ? '' : hash}`;
}

const hostOf = (href) => {
  try {
    return new URL(href).hostname.toLowerCase();
  } catch {
    return '';
  }
};

const onDomain = (host, domains) => domains.some((d) => d === '*' || host === d || host.endsWith(`.${d}`));
const nameSet = (lists, host) => new Set(lists.filter(([domains]) => onDomain(host, domains)).flatMap(([, names]) => names.map((n) => n.toLowerCase())));

// Cleans the address a share button puts on your clipboard. Small enough to
// run in the page's own world; the worker's cleaner covers the rest.
export function shareClean(href, { referral = false } = {}) {
  if (!/^https?:\/\//i.test(href)) return href;
  const host = hostOf(href);
  if (!host) return href;
  const names = nameSet(referral ? [...SHARE, ...SHARE_REFERRAL] : SHARE, host);
  const p = parts(href);
  if (p.query == null) return href;
  const removed = [];
  p.query = filterPairs(p.query, (n) => names.has(n.toLowerCase()), removed);
  return removed.length ? join(p) : href;
}

// Every web address in a piece of copied text, cleaned. Text that is more
// than addresses (a message with a link in it) keeps its words.
export function shareCleanText(text, options) {
  if (typeof text !== 'string' || text.length > 4000 || !/https?:\/\//i.test(text)) return text;
  return text.replace(/https?:\/\/[^\s<>"'“”]+/gi, (url) => {
    const trail = url.match(/[).,;:!?]+$/)?.[0] ?? '';
    const core = trail ? url.slice(0, -trail.length) : url;
    return shareClean(core, options) + trail;
  });
}

// AMP copies served from Google's or Bing's cache, back to the publisher's
// own address. Pages that are AMP on the publisher's own site are sent to
// their canonical page by guard.js, which can read the page.
export function unAmp(href) {
  const m =
    href.match(/^https?:\/\/(?:www\.)?google\.[a-z.]+\/amp\/s\/([^?#]+(?:\?[^#]*)?)/i) ??
    href.match(/^https?:\/\/(?:www\.)?bing\.com\/amp\/s\/([^?#]+(?:\?[^#]*)?)/i) ??
    href.match(/^https?:\/\/[a-z0-9-]+\.cdn\.ampproject\.org\/[cv]\/s\/([^?#]+(?:\?[^#]*)?)/i);
  if (!m) return null;
  let target = m[1];
  try {
    if (/^[a-z0-9.-]+%2F/i.test(target)) target = decodeURIComponent(target);
  } catch {}
  return `https://${target}`;
}

// The shortest address that still names the thing, for "Copy clean link":
// an Amazon product's /dp/ASIN, a YouTube video's youtu.be link with its
// start time. Anything else is left as cleaned.
export function shortForm(href) {
  let u;
  try {
    u = new URL(href);
  } catch {
    return href;
  }
  const host = u.hostname.toLowerCase();
  if (/(^|\.)amazon\.[a-z.]+$/.test(host)) {
    const asin = u.pathname.match(/\/(?:dp|gp\/product|gp\/aw\/d|exec\/obidos\/ASIN|o\/ASIN)\/([A-Z0-9]{10})(?:[/?]|$)/i)?.[1];
    if (asin) return `https://${host}/dp/${asin.toUpperCase()}`;
  }
  if (/(^|\.)youtube\.com$/.test(host) && u.pathname === '/watch') {
    const id = u.searchParams.get('v');
    if (/^[\w-]{11}$/.test(id ?? '')) {
      const t = u.searchParams.get('t') ?? u.searchParams.get('start');
      return `https://youtu.be/${id}${t ? `?t=${encodeURIComponent(t.replace(/s$/, ''))}` : ''}`;
    }
  }
  return href;
}

// Compiles ClearURLs' providers once. A rule is a regular expression for a
// parameter's whole name; ClearURLs matches names case-insensitively.
export function compileProviders(data) {
  const out = [];
  for (const [name, p] of Object.entries(data?.providers ?? {})) {
    if (p.completeProvider) continue; // whole tracking domains: EasyPrivacy's job
    const re = (s, flags = 'i') => {
      try {
        return new RegExp(s, flags);
      } catch {
        return null;
      }
    };
    const rules = (p.rules ?? []).filter((r) => !SKIP_RULES.has(r));
    out.push({
      name,
      pattern: re(p.urlPattern),
      rules: rules.length ? re(`^(?:${rules.join('|')})$`) : null,
      referral: p.referralMarketing?.length ? re(`^(?:${p.referralMarketing.join('|')})$`) : null,
      raw: (p.rawRules ?? []).map((r) => re(r, 'gi')).filter(Boolean),
      exceptions: (p.exceptions ?? []).map((r) => re(r)).filter(Boolean),
      redirections: (p.redirections ?? []).map((r) => re(r)).filter(Boolean),
    });
  }
  return out.filter((p) => p.pattern);
}

// The full cleaner. Returns { url, removed, unwrapped, amp } where removed
// lists the parameter names taken off.
export function makeCleaner(data) {
  const providers = compileProviders(data);
  return function clean(href, { referral = false, short = false } = {}) {
    const result = { url: href, removed: [], unwrapped: false, amp: false };
    if (typeof href !== 'string' || !/^https?:\/\//i.test(href)) return result;
    let url = href;
    // Wrappers inside wrappers (a Google redirect to an AMP copy) unwrap in turn.
    for (let hop = 0; hop < 4; hop++) {
      const amp = unAmp(url);
      if (amp) {
        url = amp;
        result.amp = true;
        continue;
      }
      let moved = false;
      for (const p of providers) {
        if (!p.redirections.length || !p.pattern.test(url) || p.exceptions.some((e) => e.test(url))) continue;
        for (const r of p.redirections) {
          const m = url.match(r);
          if (!m?.[1]) continue;
          let target = m[1];
          try {
            target = decodeURIComponent(target);
          } catch {}
          if (/^https?:\/\//i.test(target)) {
            url = target;
            moved = result.unwrapped = true;
            break;
          }
        }
        if (moved) break;
      }
      if (!moved) break;
    }

    const host = hostOf(url);
    const matching = providers.filter((p) => p.pattern.test(url) && !p.exceptions.some((e) => e.test(url)));
    for (const p of matching) for (const r of p.raw) url = url.replace(r, '');
    const share = nameSet(referral ? [...SHARE, ...SHARE_REFERRAL] : SHARE, host);
    const drop = (name) => {
      const bare = name.replace(/^\?/, '');
      if (share.has(bare.toLowerCase())) return true;
      for (const p of matching) {
        if (p.rules?.test(bare) || p.rules?.test(name)) return true;
        if (referral && (p.referral?.test(bare) || p.referral?.test(name))) return true;
      }
      return false;
    };
    const p = parts(url);
    if (p.query != null) p.query = filterPairs(p.query, drop, result.removed);
    // Some sites carry tracking in a #fragment shaped like a query.
    if (/^#[^#/]*=/.test(p.hash) && !/^#:~:/.test(p.hash)) {
      const frag = filterPairs(p.hash.slice(1), drop, result.removed);
      p.hash = frag ? `#${frag}` : '';
    }
    url = join(p);
    if (short) url = shortForm(url);
    result.url = url;
    return result;
  };
}
