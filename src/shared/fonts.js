// Font finder: which face in a font stack the browser really drew, and where
// it came from. Pure, except that `measure` is handed in.

const GENERIC = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-serif', 'ui-sans-serif', 'ui-monospace', 'ui-rounded', 'math', 'emoji', 'fangsong', '-apple-system', 'blinkmacsystemfont']);

// '"Franklin Gothic", Arial, sans-serif' -> ['Franklin Gothic', 'Arial', 'sans-serif']
export function parseStack(value) {
  return [...String(value ?? '').matchAll(/\s*(?:"([^"]*)"|'([^']*)'|([^,]+))/g)].map((m) => (m[1] ?? m[2] ?? m[3]).trim()).filter(Boolean);
}
export const isGeneric = (name) => GENERIC.has(name.toLowerCase());

const quoted = (name) => `"${name.replace(/["\\]/g, '\\$&')}"`;

// measure(family) -> width of the element's own text set in that family. A
// face that isn't there leaves the fallback's width; one that is differs from
// at least one of three unlike fallbacks.
export function drawnFace(stack, measure) {
  const fallbacks = ['monospace', 'serif', 'sans-serif'];
  const plain = fallbacks.map((f) => measure(f));
  for (const name of stack) {
    if (isGeneric(name)) return { name, generic: true };
    if (fallbacks.some((f, i) => Math.abs(measure(`${quoted(name)}, ${f}`) - plain[i]) > 0.01)) return { name, generic: false };
  }
  return { name: stack.at(-1) ?? '', generic: true, unsure: true };
}

const WEIGHTS = { 100: 'Thin', 200: 'Extra light', 300: 'Light', 400: 'Regular', 500: 'Medium', 600: 'Semibold', 700: 'Bold', 800: 'Extra bold', 900: 'Black' };
export const weightName = (w) => WEIGHTS[Math.round(Number(w) / 100) * 100] ?? '';

const HOSTS = [
  [/(^|\.)fonts\.(gstatic|googleapis)\.com$/, 'Google Fonts'],
  [/(^|\.)(use|p)\.typekit\.net$/, 'Adobe Fonts'],
  [/(^|\.)fonts\.net$|(^|\.)fast\.fonts\.com$/, 'Monotype'],
  [/(^|\.)typography\.com$/, 'Hoefler&Co'],
  [/(^|\.)fonts\.bunny\.net$/, 'Bunny Fonts'],
  [/(^|\.)use\.fontawesome\.com$/, 'Font Awesome'],
];
// Whose server a font file came from.
export function sourceName(url, pageHost = '') {
  let host;
  try {
    host = new URL(url).hostname;
  } catch {
    return '';
  }
  const known = HOSTS.find(([re]) => re.test(host));
  if (known) return known[1];
  return host === pageHost || host.endsWith(`.${pageHost.replace(/^www\./, '')}`) ? 'the site’s own server' : host;
}
