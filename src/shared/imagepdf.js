// A small PDF writer for pages that are pictures: JPEG strips placed on
// sheets, with the page's links laid over them as clickable areas. Used when
// Scout runs without Chrome's debugger permission, and so without its PDF
// printer. Pure: bytes in, bytes out.
//
// sheets: [{ width, height, images: [{ jpeg, w, h, x, y, width, height }],
//            links: [{ url, x, y, width, height }] }]
// Sheet sizes and positions are in points from the top left; w and h are the
// JPEG's own pixels.

const n = (v) => String(Math.round(v * 100) / 100);
// Text strings go out as UTF-16 hex, so any title survives. A link's address
// must be ASCII, with the characters a PDF string reserves escaped.
const text = (s) => `<FEFF${Array.from({ length: s.length }, (_, i) => s.charCodeAt(i).toString(16).padStart(4, '0')).join('')}>`;
const uri = (s) => `(${s.replace(/[^\x20-\x7e]/gu, encodeURIComponent).replace(/[\\()]/g, '\\$&')})`;

export function imagePdf({ sheets, title = '', producer = 'Scout' }) {
  const enc = new TextEncoder();
  const chunks = [];
  const offsets = [];
  let size = 0;
  const put = (part) => {
    const bytes = typeof part === 'string' ? enc.encode(part) : part;
    chunks.push(bytes);
    size += bytes.length;
  };
  const object = (id, dict, stream) => {
    offsets[id] = size;
    put(`${id} 0 obj\n${dict}\n`);
    if (stream) {
      put('stream\n');
      put(stream);
      put('\nendstream\n');
    }
    put('endobj\n');
  };

  put('%PDF-1.7\n');
  put(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])); // marks the file as binary
  let next = 4; // 1 catalog, 2 page tree, 3 info
  const kids = [];
  for (const s of sheets) {
    const images = s.images.map((im) => {
      const id = next++;
      object(id, `<< /Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.jpeg.length} >>`, im.jpeg);
      return { ...im, id };
    });
    // PDF measures from the bottom left.
    const draw = enc.encode(images.map((im, i) => `q ${n(im.width)} 0 0 ${n(im.height)} ${n(im.x)} ${n(s.height - im.y - im.height)} cm /I${i} Do Q`).join('\n'));
    const content = next++;
    object(content, `<< /Length ${draw.length} >>`, draw);
    const annots = (s.links ?? []).map((l) => {
      const id = next++;
      object(id, `<< /Type /Annot /Subtype /Link /Border [0 0 0] /Rect [${n(l.x)} ${n(s.height - l.y - l.height)} ${n(l.x + l.width)} ${n(s.height - l.y)}] /A << /S /URI /URI ${uri(l.url)} >> >>`);
      return `${id} 0 R`;
    });
    const page = next++;
    object(page, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(s.width)} ${n(s.height)}] /Resources << /XObject << ${images.map((im, i) => `/I${i} ${im.id} 0 R`).join(' ')} >> >> /Contents ${content} 0 R${annots.length ? ` /Annots [${annots.join(' ')}]` : ''} >>`);
    kids.push(`${page} 0 R`);
  }
  object(1, '<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /DisplayDocTitle true >> >>');
  object(2, `<< /Type /Pages /Count ${kids.length} /Kids [${kids.join(' ')}] >>`);
  object(3, `<< /Title ${text(title)} /Producer ${text(producer)} >>`);
  const xref = size;
  put(`xref\n0 ${next}\n0000000000 65535 f \n`);
  for (let id = 1; id < next; id++) put(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
  put(`trailer\n<< /Size ${next} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}
