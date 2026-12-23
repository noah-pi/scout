// Colors, written the ways people paste them. Pure.
export function parseHex(hex) {
  const m = String(hex).trim().match(/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (!m) return null;
  const s = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1];
  return [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16));
}

const round = (n, places = 0) => Number(n.toFixed(places)) || 0; // || 0: no "-0"

export function toHsl([r, g, b]) {
  const [x, y, z] = [r / 255, g / 255, b / 255];
  const max = Math.max(x, y, z);
  const min = Math.min(x, y, z);
  const d = max - min;
  const l = (max + min) / 2;
  if (!d) return [0, 0, round(l * 100)];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === x ? ((y - z) / d + 6) % 6 : max === y ? (z - x) / d + 2 : (x - y) / d + 4;
  return [round(h * 60) % 360, round(s * 100), round(l * 100)];
}

const linear = (c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);

// Björn Ottosson's OKLab, in its polar form, as CSS writes it.
export function toOklch(rgb) {
  const [r, g, b] = rgb.map(linear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const C = Math.hypot(A, B);
  const h = C < 0.0005 ? 0 : (Math.atan2(B, A) * 180) / Math.PI;
  return [round(L * 100, 1), round(C, 3), round((h + 360) % 360, 1)];
}

const luminance = (rgb) => {
  const [r, g, b] = rgb.map(linear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
// WCAG contrast, 1 to 21.
export function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
export const grade = (ratio) => (ratio >= 7 ? 'AAA' : ratio >= 4.5 ? 'AA' : ratio >= 3 ? 'AA for large text' : 'too low for text');

export function formats(hex) {
  const rgb = parseHex(hex);
  if (!rgb) return null;
  const [h, s, l] = toHsl(rgb);
  const [L, C, H] = toOklch(rgb);
  return {
    HEX: `#${rgb.map((c) => c.toString(16).padStart(2, '0')).join('')}`,
    RGB: `rgb(${rgb.join(', ')})`,
    HSL: `hsl(${h}, ${s}%, ${l}%)`,
    OKLCH: `oklch(${L}% ${C} ${H})`,
  };
}

// "rgb(12, 34, 56)" or "rgba(…)", as getComputedStyle gives it.
export function fromCss(value) {
  const m = String(value).match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  return m ? `#${m.slice(1, 4).map((c) => Number(c).toString(16).padStart(2, '0')).join('')}` : String(value);
}
