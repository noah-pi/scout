// Sponsor reads inside YouTube videos, from SponsorBlock's crowd-sourced
// database (sponsor.ajay.app, CC BY-NC-SA 4.0). Pure.

// The API answers a four-character hash prefix with every video that shares
// it; the one being watched is picked out here, so SponsorBlock never learns
// which it was. duration guards against times marked on an earlier cut.
export function segmentsFor(answer, id) {
  const mine = (Array.isArray(answer) ? answer : []).find((v) => v?.videoID === id);
  return (mine?.segments ?? [])
    .filter((s) => s?.category === 'sponsor' && s.actionType === 'skip' && Array.isArray(s.segment))
    .map((s) => ({ start: Number(s.segment[0]), end: Number(s.segment[1]), duration: Number(s.videoDuration) || 0 }))
    .filter((s) => s.start >= 0 && s.end - s.start >= 1)
    .sort((a, b) => a.start - b.start)
    .slice(0, 50);
}

// The segment playing at `time`, or null. Overlapping ones are skipped as one.
export function segmentAt(segments, time, videoDuration) {
  const fits = segments.filter((s) => !s.duration || !videoDuration || Math.abs(s.duration - videoDuration) <= 2);
  const hit = fits.find((s) => !s.kept && time >= s.start && time < s.end - 0.3);
  if (!hit) return null;
  let { end } = hit;
  const all = [hit];
  for (const s of fits) if (!s.kept && s.start <= end && s.end > end) (end = s.end), all.push(s);
  return { start: hit.start, end: Math.min(end, videoDuration || end), all };
}

export const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
