// Page-capture arithmetic: how to lay a page out as PDF, and how to cut a
// tall page into screenshots a GPU and a canvas can hold. Pure functions.

const CSS_PER_INCH = 96;
// Acrobat refuses pages over 200 inches (14,400 points); Chrome's own viewer
// and Preview don't, but a PDF that Acrobat can't open isn't a good PDF.
export const MAX_PAGE_PX = 200 * CSS_PER_INCH;
const PAPER = { letter: [8.5, 11], a4: [8.27, 11.69] };

// layout: 'single' keeps the page as one long sheet (as long as Acrobat
// allows, then another); 'letter' and 'a4' cut it into printable pages,
// scaled so the page keeps its on-screen layout.
export function pdfPlan({ width, height, layout = 'single', pageInfo = false }) {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.ceil(height));
  if (PAPER[layout]) {
    const [pw, ph] = PAPER[layout];
    const margin = 0.4;
    const scale = Math.max(0.1, Math.min(1, ((pw - 2 * margin) * CSS_PER_INCH) / w));
    const perPage = ((ph - 2 * margin) * CSS_PER_INCH) / scale;
    return { paperWidth: pw, paperHeight: ph, marginTop: margin, marginBottom: margin, marginLeft: margin, marginRight: margin, scale, pages: Math.max(1, Math.ceil(h / perPage)) };
  }
  const margin = pageInfo ? 0.45 : 0;
  const marginPx = 2 * margin * CSS_PER_INCH;
  // Two spare pixels: a sheet exactly the page's height can spill a hairline
  // onto a second, empty page.
  const pageContent = Math.min(h + 2, MAX_PAGE_PX - marginPx);
  return {
    paperWidth: w / CSS_PER_INCH,
    paperHeight: (pageContent + marginPx) / CSS_PER_INCH,
    marginTop: margin,
    marginBottom: margin,
    marginLeft: 0,
    marginRight: 0,
    scale: 1,
    pages: Math.max(1, Math.ceil(h / pageContent)),
  };
}

// GPUs commonly top out at 16,384-pixel textures, and a long capture in one
// go comes back repeated or blank past that; tiles stay well under it.
// Canvases stop at 32,767 pixels a side and about 268 million pixels, so a
// page taller than that is saved in parts.
export function tilePlan({ x = 0, y = 0, width, height, dpr = 1, tile = 8192, maxSide = 32767, maxArea = 268_000_000 }) {
  const tileH = Math.max(1, Math.floor(tile / dpr));
  const partH = Math.max(tileH, Math.floor(Math.min(maxSide / dpr, maxArea / (width * dpr * dpr)) / tileH) * tileH);
  const parts = [];
  for (let py = 0; py < height; py += partH) {
    const ph = Math.min(partH, height - py);
    const tiles = [];
    for (let ty = 0; ty < ph; ty += tileH) tiles.push({ x, y: y + py + ty, width, height: Math.min(tileH, ph - ty) });
    parts.push({ x, y: y + py, width, height: ph, tiles });
  }
  return { parts };
}
