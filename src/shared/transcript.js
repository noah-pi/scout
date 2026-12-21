// Transcripts: YouTube's own transcript, its caption tracks, or any web
// video's WebVTT captions, turned into timed lines you can search, quote and
// export. Pure, so the unit tests load it; readTranscriptSource() in
// research.js gathers the raw material in the page.

const decode = (s) =>
  String(s ?? '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&nbsp;/g, ' ');
const tidy = (s) => decode(s).replace(/\u200b/g, '').replace(/\s+/g, ' ').trim();

// Every object under `node` that has `key`, depth first. YouTube nests its
// transcript a dozen levels down and moves the levels around; the segment
// renderers themselves have kept their names for years.
function* findKey(node, key, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 40) return;
  if (Array.isArray(node)) {
    for (const n of node) yield* findKey(n, key, depth + 1);
    return;
  }
  if (key in node) yield node[key];
  for (const v of Object.values(node)) if (v && typeof v === 'object') yield* findKey(v, key, depth + 1);
}

const runsText = (t) => (t?.simpleText != null ? t.simpleText : (t?.runs ?? []).map((r) => r.text ?? '').join(''));

// The innertube get_transcript answer: segments, chapter headings, and the
// language menu (each language's continuation is the next request's params).
export function parseGetTranscript(json) {
  const segments = [];
  const chapters = [];
  for (const s of findKey(json, 'transcriptSegmentRenderer')) {
    const start = Number(s.startMs) / 1000;
    const end = Number(s.endMs) / 1000;
    const text = tidy(runsText(s.snippet));
    if (Number.isFinite(start) && text) segments.push({ start, end: Number.isFinite(end) ? end : start, text });
  }
  for (const h of findKey(json, 'transcriptSectionHeaderRenderer')) {
    const start = Number(h.startMs) / 1000;
    const title = tidy(runsText(h.snippet) || runsText(h.sectionHeader?.sectionHeaderViewModel?.headline) || h.sectionHeader?.sectionHeaderViewModel?.headline?.content || '');
    if (Number.isFinite(start) && title) chapters.push({ start, title });
  }
  const languages = [];
  for (const menu of findKey(json, 'sortFilterSubMenuRenderer')) {
    for (const item of menu.subMenuItems ?? []) {
      const params = item.continuation?.reloadContinuationData?.continuation;
      if (item.title && params) languages.push({ name: String(item.title), params, selected: Boolean(item.selected), auto: /auto-generated|automatisch|automatique|automático|自動/i.test(item.title) });
    }
    if (languages.length) break;
  }
  segments.sort((a, b) => a.start - b.start);
  return { segments, chapters, languages };
}

// YouTube's timedtext in its json3 format.
export function parseJson3(json) {
  const segments = [];
  for (const e of json?.events ?? []) {
    if (!e.segs) continue;
    const text = tidy(e.segs.map((s) => s.utf8 ?? '').join(''));
    if (!text) continue;
    const start = (Number(e.tStartMs) || 0) / 1000;
    segments.push({ start, end: start + (Number(e.dDurationMs) || 0) / 1000, text });
  }
  return mergeRolling(segments);
}

// YouTube's older XML format (<text start="1.2" dur="3.4">…</text>).
export function parseTimedtextXml(xml) {
  const segments = [];
  for (const m of String(xml ?? '').matchAll(/<text start="([\d.]+)"(?: dur="([\d.]+)")?[^>]*>([\s\S]*?)<\/text>/g)) {
    const text = tidy(decode(m[3]).replace(/<[^>]+>/g, ''));
    if (text) segments.push({ start: Number(m[1]), end: Number(m[1]) + Number(m[2] ?? 0), text });
  }
  return segments;
}

const vttTime = (s) => {
  const m = String(s).trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})$/);
  if (!m) return null;
  return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, '0')) / 1000;
};

// WebVTT or SRT. Cue settings, voice and class tags, and karaoke timestamps
// are dropped; a <v Speaker> name is kept as the line's speaker.
export function parseVtt(text) {
  const segments = [];
  const blocks = String(text ?? '').replace(/\r/g, '').split(/\n{2,}/);
  for (const block of blocks) {
    const lines = block.split('\n');
    const at = lines.findIndex((l) => l.includes('-->'));
    if (at < 0) continue;
    const [a, b] = lines[at].split('-->');
    const start = vttTime(a);
    const end = vttTime(b.trim().split(/\s+/)[0]);
    if (start == null) continue;
    const body = lines.slice(at + 1).join(' ');
    const speaker = body.match(/<v(?:\.[\w.-]+)?\s+([^>]+)>/)?.[1]?.trim();
    const words = tidy(body.replace(/<[^>]+>/g, ''));
    if (words) segments.push({ start, end: end ?? start, text: words, ...(speaker ? { speaker } : {}) });
  }
  return mergeRolling(segments);
}

// Auto-generated captions roll: each cue repeats the last one's words and
// adds a few. Keep only what's new, so the transcript reads once.
export function mergeRolling(segments) {
  const out = [];
  for (const s of segments) {
    const prev = out.at(-1);
    if (prev && s.text.startsWith(prev.text) && s.start - prev.start < 10) {
      const added = s.text.slice(prev.text.length).trim();
      if (!added) {
        prev.end = Math.max(prev.end, s.end);
        continue;
      }
      out.push({ ...s, text: added });
      continue;
    }
    if (prev && prev.text === s.text) {
      prev.end = Math.max(prev.end, s.end);
      continue;
    }
    out.push({ ...s });
  }
  return out;
}

// Lines into paragraphs: a new one at a pause, a speaker change (">>" in
// YouTube's captions), or after about forty seconds at a sentence's end.
export function paragraphs(segments, chapters = []) {
  const out = [];
  let cur = null;
  const marks = [...chapters].sort((a, b) => a.start - b.start);
  let nextMark = 0;
  for (const s of segments) {
    const chapter = nextMark < marks.length && s.start >= marks[nextMark].start ? marks[nextMark++] : null;
    const speakerTurn = /^>>|^-\s/.test(s.text) || (s.speaker && s.speaker !== cur?.speaker);
    const pause = cur && s.start - cur.end > 2.5;
    const long = cur && s.start - cur.start > 40 && /[.?!…]["”']?$/.test(cur.lines.at(-1).text);
    if (!cur || chapter || speakerTurn || pause || long || s.start - (cur?.start ?? 0) > 90) {
      cur = { start: s.start, end: s.end, lines: [], ...(chapter ? { chapter: chapter.title } : {}), ...(s.speaker ? { speaker: s.speaker } : {}) };
      out.push(cur);
    }
    cur.lines.push({ ...s, text: s.text.replace(/^>>\s*/, '') });
    cur.end = Math.max(cur.end, s.end);
  }
  return out;
}

export const stamp = (seconds, { long = false } = {}) => {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h || long ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
};

const subTime = (seconds, sep) => {
  const ms = Math.max(0, Math.round((Number(seconds) || 0) * 1000));
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}${sep}${String(ms % 1000).padStart(3, '0')}`;
};

// A link that opens the video at a moment. YouTube's own short link for
// YouTube; a media fragment (#t=) for anything else, which browsers honor
// for plain video files and some players.
export function timeLink(video, seconds) {
  const t = Math.max(0, Math.floor(Number(seconds) || 0));
  if (video?.id && video.kind === 'youtube') return `https://youtu.be/${video.id}?t=${t}`;
  const base = String(video?.url ?? '').split('#')[0];
  return `${base}#t=${t}`;
}

export function toSrt(segments) {
  return segments.map((s, i) => `${i + 1}\n${subTime(s.start, ',')} --> ${subTime(Math.max(s.end, s.start + 0.5), ',')}\n${s.text}\n`).join('\n');
}

export function toVtt(segments) {
  return `WEBVTT\n\n${segments.map((s) => `${subTime(s.start, '.')} --> ${subTime(Math.max(s.end, s.start + 0.5), '.')}\n${s.speaker ? `<v ${s.speaker}>` : ''}${s.text}\n`).join('\n')}`;
}

export function toText(segments, { times = true, chapters = [] } = {}) {
  const paras = paragraphs(segments, chapters);
  return paras
    .map((p) => `${p.chapter ? `\n## ${p.chapter}\n\n` : ''}${times ? `[${stamp(p.start)}] ` : ''}${p.speaker ? `${p.speaker}: ` : ''}${p.lines.map((l) => l.text).join(' ')}`)
    .join('\n\n')
    .trim();
}

export function toMarkdown(segments, video, chapters = []) {
  const head = `# ${video?.title ?? 'Transcript'}\n\n${[video?.channel, video?.published, video?.url].filter(Boolean).join(' · ')}\n`;
  const body = paragraphs(segments, chapters)
    .map((p) => `${p.chapter ? `## ${p.chapter}\n\n` : ''}[${stamp(p.start)}](${timeLink(video, p.start)}) ${p.speaker ? `**${p.speaker}:** ` : ''}${p.lines.map((l) => l.text).join(' ')}`)
    .join('\n\n');
  return `${head}\n${body}\n`;
}

const squash = (s) =>
  String(s ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[“”"‘’'`,.?!:;()\[\]…—–-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

// Where a quote starts in the transcript, in seconds, or null when the words
// aren't there. Used to check the key moments a model returns, and to time a
// quote you copy.
export function findQuote(segments, quote) {
  const needle = squash(quote);
  if (needle.length < 8) return null;
  let hay = '';
  const starts = [];
  for (const s of segments) {
    if (hay) hay += ' ';
    starts.push([hay.length, s.start]);
    hay += squash(s.text);
  }
  const at = hay.indexOf(needle);
  if (at < 0) return null;
  let t = starts[0]?.[1] ?? 0;
  for (const [pos, start] of starts) {
    if (pos > at) break;
    t = start;
  }
  return t;
}

// A quote, ready to paste: the words, who said them where, and a link to
// the moment.
export function quoteLine(quote, video, seconds) {
  const when = video?.published ? `, ${video.published}` : '';
  const who = video?.channel ? `${video.channel}, ` : '';
  return `“${tidy(quote)}” (${who}“${video?.title ?? 'video'}”${when}, at ${stamp(seconds)}) ${timeLink(video, seconds)}`;
}

// The transcript as plain text for a summarizer, with a [m:ss] mark per
// paragraph so a model can point back to moments. Capped by characters.
export function forModel(segments, max = 120_000) {
  let out = '';
  for (const p of paragraphs(segments)) {
    const line = `[${stamp(p.start)}] ${p.lines.map((l) => l.text).join(' ')}\n`;
    if (out.length + line.length > max) break;
    out += line;
  }
  return out;
}

// "12:34" or "1:02:03" back to seconds.
export function parseStamp(s) {
  const parts = String(s ?? '').trim().split(':').map(Number);
  if (!parts.length || parts.some((n) => !Number.isFinite(n))) return null;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}
