// "Save image as PNG / JPG": names and formats. The converting happens in the
// offscreen document, on this computer.

export const FORMATS = { png: { mime: 'image/png', ext: 'png', label: 'PNG' }, jpg: { mime: 'image/jpeg', ext: 'jpg', label: 'JPG' } };

const IMAGE_EXT = /\.(jpe?g|jfif|pjpeg|png|apng|webp|avif|gif|svgz?|bmp|ico|tiff?|heic|heif|jxl)$/i;
// Names that say nothing about the picture.
const DULL = /^(image|images|img|photo|picture|pic|file|download|original|default|index|media|thumb(nail)?|unnamed|render|resize|w?\d{1,4}x?\d{0,4})$/i;

// What a file really is, from its first bytes. Sites mislabel images often.
export function imageKind(bytes) {
  const text = String.fromCharCode(...bytes.subarray(0, 16));
  if (text.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png';
  if (text.startsWith('\xff\xd8\xff')) return 'image/jpeg';
  if (text.startsWith('GIF8')) return 'image/gif';
  if (text.startsWith('RIFF') && text.slice(8, 12) === 'WEBP') return 'image/webp';
  if (text.slice(4, 8) === 'ftyp') return /avi[fs]/.test(text.slice(8)) ? 'image/avif' : /hei|hev|mif1/.test(text.slice(8)) ? 'image/heic' : '';
  return '';
}

const clean = (s) =>
  String(s ?? '')
    .normalize('NFC')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069<>:"/\\|?*~%]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[. ]+|[. ]+$/g, '')
    .slice(0, 100)
    .trim();

// The picture's own name when it has one, else its description, else the site.
export function imageFilename({ url, format, alt = '', page = '' }) {
  let own = '';
  try {
    const u = new URL(url);
    if (/^https?:$/.test(u.protocol)) {
      const last = u.pathname.split('/').filter(Boolean).at(-1) ?? '';
      let name = last;
      try {
        name = decodeURIComponent(last);
      } catch {
        // A stray % sign; the raw name will do.
      }
      // Image servers sometimes carry the original's whole address as one piece.
      name = clean(name.split('/').at(-1));
      while (IMAGE_EXT.test(name)) name = name.replace(IMAGE_EXT, '').trim();
      // Long codes with no words in them (hashes, ids) are no name either.
      const code = /^[\w=-]{16,}$/.test(name) && !/[a-z]{4,}[-_ ]|[-_ ][a-z]{4,}/i.test(name);
      if (name && !DULL.test(name) && !code) own = name;
    }
  } catch {
    // No address to take a name from.
  }
  let host = '';
  try {
    host = new URL(page).hostname.replace(/^www\./, '');
  } catch {
    // Not a web page.
  }
  const base = own || clean(alt).slice(0, 80).trim() || clean(host && `${host} image`) || 'image';
  // Windows won't take these as names.
  const safe = /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(base.split('.')[0]) ? `image ${base}` : base;
  return `${safe}.${FORMATS[format].ext}`;
}
