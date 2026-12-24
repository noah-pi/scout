// What a platform itself says about where a post came from. Platforms read a
// file's Content Credentials at upload, usually strip them from the copy they
// serve, and put their conclusion in the page's data. This reads that
// conclusion, and who made it: the poster, the platform, or a signed file.
// Pure, so it runs in the page, in the worker and in tests.
//
// A claim: { platform, id, says, by, signer, method }
//   says    'ai' | 'edited' | 'camera' | 'credentials' | null (read, no label)
//   by      'creator' | 'platform' | 'file' | 'unstated' | null
//   signer  who signed the file, when the platform names them
// No label never means "real". The field names are the sites' own, undocumented
// and liable to change; when one goes missing Scout says nothing.

const HOSTS = [
  ['YouTube', /(^|\.)youtube\.com$|^youtu\.be$/],
  ['TikTok', /(^|\.)tiktok\.com$/],
  ['Instagram', /(^|\.)instagram\.com$/],
  ['Threads', /(^|\.)threads\.(net|com)$/],
  ['X', /(^|\.)(x|twitter)\.com$/],
  ['LinkedIn', /(^|\.)linkedin\.com$/],
  ['Facebook', /(^|\.)facebook\.com$/],
  ['Pinterest', /(^|\.)pinterest\.[a-z.]+$/],
];
export const platformOf = (host) => HOSTS.find(([, re]) => re.test(String(host).toLowerCase()))?.[0] ?? null;

// Platforms whose page data carries the label. Elsewhere only the visible
// label can be read, so its absence says even less.
export const DATA_PLATFORMS = new Set(['YouTube', 'TikTok', 'Instagram', 'Threads', 'Facebook']);

const POST_PATHS = {
  YouTube: /^\/(?:shorts|live|embed)\/([\w-]{11})/,
  TikTok: /^\/@[^/]*\/(?:video|photo)\/(\d{8,})/,
  Instagram: /^\/(?:[\w.]+\/)?(?:p|reel|reels|tv)\/([\w-]{5,})/,
  Threads: /^\/@[^/]+\/post\/([\w-]{5,})/,
  X: /^\/[^/]+\/status\/(\d+)/,
};

// The post an address points to, or null.
export function postOfUrl(url, base) {
  let u;
  try {
    u = new URL(url, base);
  } catch {
    return null;
  }
  const platform = platformOf(u.hostname);
  if (!platform) return null;
  let id = u.pathname.match(POST_PATHS[platform] ?? /$^/)?.[1] ?? null;
  if (platform === 'YouTube' && !id) {
    const v = u.hostname === 'youtu.be' ? u.pathname.slice(1, 12) : u.pathname === '/watch' ? u.searchParams.get('v') : null;
    id = /^[\w-]{11}$/.test(v ?? '') ? v : null;
  }
  return id ? { platform, id } : null;
}
export const postKey = (post) => `${post.platform}:${post.id}`;

// ---- Reading the data -------------------------------------------------------

// Visits every object in a parsed response, without recursion: these run deep.
export function* objects(root, limit = 400_000) {
  const stack = [root];
  for (let n = 0; stack.length && n < limit; n++) {
    const o = stack.pop();
    if (!o || typeof o !== 'object') continue;
    if (!Array.isArray(o)) yield o;
    for (const v of Object.values(o)) if (v && typeof v === 'object') stack.push(v);
  }
}

const words = (v) => (typeof v === 'string' ? v : v?.content ?? v?.simpleText ?? v?.runs?.map((r) => r.text).join('') ?? '').replace(/\s+/g, ' ').trim();

// YouTube's "How this was made" section. The help article it links to says
// which kind it is, in every language; the words are only a fallback.
const YT_AI = '15447836';
const YT_CAMERA = '15446725';
const YT_DUBBED = '15569972';

function youtube(json) {
  let section = null;
  let described = false;
  let id = json?.currentVideoEndpoint?.watchEndpoint?.videoId ?? json?.replacementEndpoint?.reelWatchEndpoint?.videoId ?? null;
  for (const o of objects(json)) {
    if (o.structuredDescriptionContentRenderer) described = true;
    // Two layouts: a section of its own, or (seen live, December 2026) a row
    // in the description's list whose pop-up holds the help link.
    const row = o.listItemViewModel?.trailingLabel ? o.listItemViewModel : null;
    const made = o.howThisWasMadeSectionViewModel ?? row;
    if (!made) continue;
    const packed = JSON.stringify(made);
    const articles = [...packed.matchAll(/answer(?:\/|\\\/|%2F)(\d+)/g)].map((m) => m[1]);
    // A list row is about anything (date, views) until its link says otherwise.
    if (row && !articles.some((a) => a === YT_AI || a === YT_CAMERA)) continue;
    // One video can be dubbed and AI-made; dubbing alone is no AI label.
    const article = [YT_AI, YT_CAMERA, YT_DUBBED].find((a) => articles.includes(a)) ?? articles[0];
    const text = row ? '' : `${words(made.bodyHeader)} ${words(made.bodyText)}`;
    if (article === YT_DUBBED) continue;
    const says = article === YT_CAMERA || (!article && /captured (with|using) a camera/i.test(text)) ? 'camera' : article === YT_AI || /made with ai|altered or synthetic|digitally (altered|generated)/i.test(text) ? 'ai' : null;
    if (!says) continue;
    // "Info from OpenAI": YouTube names a signer only for Content Credentials.
    const credit = row ? packed.match(/"content":"(info from[^"\\]{1,90})"/i)?.[1] : made.attributionText;
    const signer = words(credit).replace(/^info from:?\s*/i, '').slice(0, 80) || null;
    section = { says, signer, by: signer || says === 'camera' ? 'file' : 'unstated', method: null };
  }
  if (!id || (!described && !section)) return [];
  return [{ platform: 'YouTube', id, ...(section ?? { says: null, by: null, signer: null, method: null }) }];
}

function tiktok(json) {
  const out = [];
  for (const o of objects(json)) {
    if (!/^\d{8,}$/.test(o.id ?? '') || !('aigcLabelType' in o || 'moderationAigcLabelType' in o || (o.video && o.author && 'createTime' in o))) continue;
    const own = Number(o.aigcLabelType) || 0;
    const moderated = Number(o.moderationAigcLabelType) || 0;
    // 1: the poster's own label, which TikTok shows ahead of its own.
    const by = own === 1 ? 'creator' : own === 2 || moderated === 1 ? 'platform' : null;
    out.push({ platform: 'TikTok', id: o.id, says: by ? 'ai' : null, by, signer: null, method: null });
  }
  return out;
}

function meta(json, platform) {
  const out = [];
  for (const o of objects(json)) {
    if (typeof o.code !== 'string' || !/^[\w-]{5,}$/.test(o.code) || !('gen_ai_detection_method' in o || 'ai_label_info' in o)) continue;
    // A carousel's label can sit on one of its slides.
    const methods = [o, ...(Array.isArray(o.carousel_media) ? o.carousel_media : [])]
      .map((m) => m?.gen_ai_detection_method ?? m?.ai_label_info?.gen_ai_detection_method)
      .map((m) => String(m?.detection_method ?? m ?? '').toUpperCase())
      .filter((m) => /^[A-Z][A-Z0-9_]{2,60}$/.test(m) && m !== 'NONE' && m !== 'UNKNOWN');
    const method = methods[0] ?? null;
    out.push({
      platform,
      id: o.code,
      says: !method ? null : /EDITED/.test(method) ? 'edited' : 'ai',
      by: !method ? null : /SELF_DISCLOS/.test(method) ? 'creator' : /C2PA|IPTC|METADATA/.test(method) ? 'file' : 'platform',
      signer: null,
      method,
    });
  }
  return out;
}

// ---- Facebook ---------------------------------------------------------------

// A Facebook post goes by many names: its number, a "pfbid" in its address,
// its photo's or video's number, its picture's file name. The page's data and
// the drawn post rarely use the same one, so a claim carries them all.
export function facebookNames(url) {
  let u;
  try {
    u = new URL(url, 'https://www.facebook.com');
  } catch {
    return [];
  }
  // Pictures come from Meta's image servers, under a name all sizes share.
  const file = u.pathname.match(/\/(\d+_\d+_\d+_[a-z])\.(?:jpe?g|png|webp)$/i)?.[1];
  if (file) return [file];
  // A comment's link names the post it is under; the comment isn't the post.
  if (platformOf(u.hostname) !== 'Facebook' || u.searchParams.has('comment_id')) return [];
  const names = [
    u.pathname.match(/\/(?:posts|permalink|videos|reel)\/(?:[^/]+\/)?(pfbid\w+|\d{6,})/)?.[1],
    u.searchParams.get('story_fbid'),
    u.searchParams.get('fbid'),
    u.pathname.startsWith('/watch') ? u.searchParams.get('v') : null,
    u.searchParams.get('set')?.match(/^pcb\.(\d+)$/)?.[1],
  ];
  return [...new Set(names.filter((n) => /^(pfbid\w{10,120}|\d{6,})$/.test(n ?? '')))];
}

// "UzpfSTEw…" is base64 for "S:_I<author>:<post>" or "S:_I<author>:VK:<post>".
function facebookId(id) {
  if (/^\d{6,}$/.test(id ?? '')) return id;
  try {
    return atob(id).match(/^S:_I\d+:(?:VK:)?(\d{6,})/)?.[1] ?? null;
  } catch {
    return null;
  }
}

// Other people's words and pictures, inside the post's data.
const NOT_THE_POST = new Set(['feedback', 'comments', 'comet_ufi_summary_and_actions_renderer', 'comment_rendering_instance']);

function facebook(json) {
  const posts = new Map();
  const at = (id) => posts.get(id) ?? posts.set(id, { names: new Set(), claim: null }).get(id);
  const stack = [[json, null, false]];
  for (let n = 0; stack.length && n < 400_000; n++) {
    let [o, owner, media] = stack.pop();
    if (Array.isArray(o)) {
      for (const v of o) if (v && typeof v === 'object') stack.push([v, owner, media]);
      continue;
    }
    const own = facebookId(o.post_id) ?? (o.__typename === 'Story' ? facebookId(o.id) : null);
    if (own) {
      owner = own;
      at(owner);
    }
    const found = facebookVerdict(o);
    const about = found && (facebookId(o.story?.id) ?? owner);
    // Proof in the file says more than a flag repeated without its reason.
    if (about && (!at(about).claim || (found.by === 'file' && at(about).claim.by !== 'file'))) at(about).claim = found;
    if (owner) {
      const { names } = at(owner);
      for (const key of ['url', 'wwwURL', 'permalink_url']) if (typeof o[key] === 'string' && (own || media)) for (const name of facebookNames(o[key])) names.add(name);
      if (media) {
        if (/^(Photo|Video)$/.test(o.__typename ?? o.__isMedia ?? '') && /^\d{6,}$/.test(o.id ?? '')) names.add(o.id);
        if (typeof o.uri === 'string') for (const name of facebookNames(o.uri)) names.add(name);
      }
    }
    for (const [key, v] of Object.entries(o)) if (v && typeof v === 'object' && !NOT_THE_POST.has(key)) stack.push([v, owner, media || key === 'attachments']);
  }
  return [...posts].map(([id, { names, claim }]) => ({ platform: 'Facebook', id, ...(claim ?? { says: null, by: null, signer: null, method: null }), names: [...names].filter((x) => x !== id).slice(0, MAX_NAMES) }));
}

// The label's own record. Its kinds are listed in Facebook's scripts:
// PROVENANCE_DETECTED_CREATED and _EDITED (read in the file),
// PAIGM_CLASSIFIER (Meta's own guess), EXPLICIT_… (made with Meta's tools).
function facebookVerdict(o) {
  const found = o.ai_generated_detected_info;
  const said = o.was_self_disclosed_as_ai_generated === true || o.ai_generated_self_disclosure_info?.was_self_disclosed_as_ai_generated === true;
  const detected = o.was_detected_as_ai_generated === true || found?.was_detected_as_ai_generated === true;
  const type = String(found?.gen_ai_transparency_type ?? '').toUpperCase();
  const kind = /^[A-Z][A-Z_]{2,58}$/.test(type) && !/^NONE$|COMMENT/.test(type) ? type : null;
  if (!said && !detected && !kind) return null;
  const by = /^PROVENANCE/.test(kind ?? '') ? 'file' : said ? 'creator' : 'platform';
  return { says: /EDITED|MODIFIED|RESTYLE/.test(kind ?? '') ? 'edited' : 'ai', by, signer: null, method: kind ?? (said ? 'SELF_DISCLOSED' : 'DETECTED') };
}

const MAX_NAMES = 24;
const MARKERS = { Facebook: /"post_id"|_ai_generated/, YouTube: /structuredDescriptionContentRenderer|howThisWasMadeSectionViewModel/, TikTok: /aigcLabelType|"createTime"/, Instagram: /gen_ai_detection_method|ai_label_info/, Threads: /gen_ai_detection_method|ai_label_info/ };

export function readClaims(json, platform) {
  const found = platform === 'YouTube' ? youtube(json) : platform === 'TikTok' ? tiktok(json) : platform === 'Instagram' || platform === 'Threads' ? meta(json, platform) : platform === 'Facebook' ? facebook(json) : [];
  return mergeClaims([], found);
}

// One claim per post; a label found anywhere beats a copy of the data without it.
export function mergeClaims(list, added) {
  const byKey = new Map(list.map((c) => [postKey(c), c]));
  for (const c of added) {
    const had = byKey.get(postKey(c));
    const kept = c.says || !had?.says ? c : had;
    // Facebook sends a post's label and its picture in separate pieces.
    const names = new Set([...(had?.names ?? []), ...(c.names ?? [])]);
    byKey.set(postKey(c), names.size ? { ...kept, names: [...names].slice(0, MAX_NAMES) } : kept);
  }
  return [...byKey.values()];
}

// The text of a response or a <script>: plain JSON, JSON behind Meta's
// "for (;;);", one document per line, or ytInitialData = {…};
export function claimsInText(text, platform) {
  if (typeof text !== 'string' || !MARKERS[platform]?.test(text)) return [];
  const body = text.trim().replace(/^for\s*\(;;\);/, '').replace(/^(?:var\s+)?(?:window\[["'])?ytInitial(?:Reel\w+|Data)(?:["']\])?\s*=\s*/, '').replace(/;\s*$/, '');
  try {
    return readClaims(JSON.parse(body), platform);
  } catch {}
  let out = [];
  for (const line of body.split('\n')) {
    if (!MARKERS[platform].test(line)) continue;
    try {
      out = mergeClaims(out, readClaims(JSON.parse(line), platform));
    } catch {}
  }
  return out;
}

// A whole page as fetched, for the daily look at posts you saved.
export function claimsInHtml(html, platform) {
  let out = [];
  for (const [, body] of String(html).matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) out = mergeClaims(out, claimsInText(body, platform));
  return out;
}

// The page can forge the messages these arrive in, so take only known values.
export function cleanClaim(c) {
  if (!c || !HOSTS.some(([p]) => p === c.platform) || !/^[\w:.-]{5,80}$/.test(String(c.id ?? ''))) return null;
  const pick = (v, allowed) => (allowed.includes(v) ? v : null);
  const says = pick(c.says, ['ai', 'edited', 'camera', 'credentials']);
  return {
    platform: c.platform,
    id: String(c.id),
    says,
    by: says ? pick(c.by, ['creator', 'platform', 'file', 'unstated']) ?? 'unstated' : null,
    signer: says && c.signer ? String(c.signer).slice(0, 80) : null,
    method: says && c.method ? String(c.method).slice(0, 60) : null,
    ...(Array.isArray(c.names) && c.platform === 'Facebook' ? { names: c.names.filter((n) => typeof n === 'string' && /^\w{6,130}$/.test(n)).slice(0, MAX_NAMES) } : {}),
  };
}

// ---- Saying it --------------------------------------------------------------

const WHAT = { ai: 'Made with AI', edited: 'Edited with AI', camera: 'Captured with a camera', credentials: 'Has Content Credentials' };

export function whoSays({ platform, by, signer }) {
  if (by === 'creator') return 'the poster says so';
  if (by === 'file') return signer ? `signed by ${signer}, read by ${platform}` : `${platform} read it in the file`;
  if (by === 'platform') return `${platform} says so, not the poster`;
  return `${platform}’s label doesn’t say who decided`;
}
export const claimLine = (c) => (c?.says ? `${WHAT[c.says]} · ${whoSays(c)}` : null);

// What changed between two readings of the same post, or null.
export function claimChange(before, after) {
  const a = claimLine(before);
  const b = claimLine(after);
  if (a === b) return null;
  if (!a) return `A label appeared: ${b}.`;
  if (!b) return `The label is gone. It said: ${a}.`;
  return `The label changed from “${a}” to “${b}”.`;
}

// Where a file and the post it's in tell different stories. `file` is what
// summarizeProvenance returned; `post` is { platform, claim, read }, where
// read means Scout saw the post's data or its visible label.
export function contradiction(file, post) {
  const source = file?.signed ? 'signed Content Credentials say' : 'own metadata says';
  if (!post?.platform) return null;
  const says = post.claim?.says ?? null;
  const labeledAi = says === 'ai' || says === 'edited';
  if (file?.tone === 'ai') {
    if (says === 'camera') return `The file’s ${source} AI was used. ${post.platform} labels the post a camera capture.`;
    if (!labeledAi && post.read) return `The file’s ${source} AI was used. The ${post.platform} post carries no AI label that Scout can see.`;
  }
  if (file?.tone === 'captured' && labeledAi) return `The file’s signed Content Credentials say it came from a camera. The post is labeled “${WHAT[says]}” (${whoSays(post.claim)}).`;
  return null;
}
