// The part of a drawn box that's on screen, in the window's own coordinates:
// what a recording can see. Null when none of it is. Pure.
export function onScreen({ vx, vy, width, height, viewportWidth, viewportHeight, dpr = 1 }) {
  const x = Math.max(0, vx);
  const y = Math.max(0, vy);
  const w = Math.min(viewportWidth, vx + width) - x;
  const h = Math.min(viewportHeight, vy + height) - y;
  return w >= 8 && h >= 8 ? { x, y, width: w, height: h, viewportWidth, viewportHeight, dpr } : null;
}

// The pages a browser lets an extension draw on and capture.
export const canCapture = (url) => /^(https?|file):/.test(url ?? '') && !/^https:\/\/chrome(webstore)?\.google\.com\/(webstore|detail)/.test(url);

// Where the recording bar goes: the first corner that keeps it out of the area.
export function barCorner({ x, y, width, height }, { w, h, W, H }, gap = 16) {
  const spots = [[W - w - gap, H - h - gap], [gap, H - h - gap], [W - w - gap, gap], [gap, gap]];
  return spots.find(([bx, by]) => bx + w <= x || bx >= x + width || by + h <= y || by >= y + height) ?? spots[0];
}

export const clock = ({ started, pausedAt = 0, pausedFor = 0 }, now = Date.now()) => {
  const s = Math.max(0, Math.floor(((pausedAt || now) - started - pausedFor) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
