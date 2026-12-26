// Every tool in the panel, in one place: what it's called, what it does in a
// line, its shortcut, and exactly what leaves the browser when you use it.
// The panel builds the Tools tab from this list, so a new tool is one entry
// here plus its click handler in panel.js.
//
// sends.kind: 'local' never leaves this device; 'out' goes to a named
// service; 'ai' goes to Claude, which costs money and sends page content.

export const CAPTURE_SCOPES = [
  ['tab', 'Capture this tab'],
  ['screen', 'Capture your screen'],
  ['many', 'Capture many pages'],
];

export const TOOL_GROUPS = [
  ['capture', 'Capture'],
  ['understand', 'Understand'],
  ['keep', 'Keep'],
  ['fix', 'Fix the page'],
  ['design', 'Design'],
];

const local = { kind: 'local', text: 'On device' };

export const TOOLS = [
  // Capture leads. Each says whose pixels it takes: this tab, your screen,
  // or many pages at once. The bar's split button repeats the last one.
  { id: 'cap-area', bar: 'Capture area', group: 'capture', scope: 'tab', icon: 'crop', label: 'Area', about: 'Drag an area or click an element, then edit, copy or save', shortcut: 'Alt+Shift+C', sends: local },
  { id: 'cap-full', bar: 'Capture full page', group: 'capture', scope: 'tab', icon: 'fullpage', label: 'Full page', about: 'The whole page, top to bottom, as one image', sends: local },
  { id: 'cap-visible', bar: 'Capture visible part', group: 'capture', scope: 'tab', icon: 'visible', label: 'Visible part', about: 'What fits in the window now', sends: local },
  { id: 'cap-pdf', bar: 'Save as PDF', group: 'capture', scope: 'tab', icon: 'pdf', label: 'Page as PDF', about: 'The whole page as one PDF', shortcut: 'Alt+Shift+S', sends: local },
  { id: 'rec-tab', bar: 'Record tab', group: 'capture', scope: 'tab', icon: 'rec', label: 'Record this tab', about: 'Video of this tab, with its sound', shortcut: 'Alt+Shift+R', sends: local },
  { id: 'cap-screen', bar: 'Capture screen', group: 'capture', scope: 'screen', icon: 'monitor', label: 'Window or screen', about: 'A still of another app or your whole screen, then crop', sends: local },
  { id: 'rec-screen', bar: 'Record screen', group: 'capture', scope: 'screen', icon: 'recscreen', label: 'Record window or screen', about: 'Video of another app or your whole screen', sends: local },
  { id: 'cap-tabs', bar: 'Tabs to PDF', group: 'capture', scope: 'many', icon: 'stack', label: 'All tabs as one PDF', about: 'Every tab in this window, joined', sends: local },
  { id: 'cap-list-open', bar: 'Links to PDFs', group: 'capture', scope: 'many', icon: 'list', label: 'Links as PDFs', about: 'Paste up to 50 addresses', sends: { kind: 'out', text: 'Opens each address', to: 'Each site' } },

  { id: 'investigate', group: 'understand', icon: 'spark', label: 'Investigate', about: 'A careful read of this page', sends: { kind: 'ai', text: 'Page text to Claude', to: 'Claude' } },
  { id: 'page-check', group: 'understand', icon: 'scan', label: 'Check every image', about: 'Content Credentials in all the images and videos here', sends: { kind: 'out', text: 'Fetches the page’s own files again', to: 'This site' } },
  { id: 'fine-print', group: 'understand', icon: 'doc', label: 'Read the fine print', about: 'Privacy policy and terms, quoted', sends: { kind: 'ai', text: 'Policy text to Claude', to: 'Claude' } },
  { id: 'outlet-lookup', group: 'understand', icon: 'who', label: 'Who runs this?', about: 'Owner, country, founding, leaning', sends: { kind: 'out', text: 'Domain to Wikidata', to: 'Wikidata' } },
  { id: 'earliest-check', group: 'understand', icon: 'history', label: 'First archived copy', about: 'The earliest saved copy against the page now', sends: { kind: 'out', text: 'Address to Internet Archive', to: 'Archive' } },
  { id: 'archive-open', group: 'understand', icon: 'versions', label: 'All archived copies', about: 'Every saved copy, and a rescue for dead links', sends: { kind: 'out', text: 'Address to Internet Archive', to: 'Archive' } },
  { id: 'transcript-open', group: 'understand', icon: 'film', label: 'Transcript', about: 'Searchable, with timestamps and key moments', sends: { kind: 'ai', text: 'Key moments to Claude, or on device', to: 'Claude' } },

  { id: 'free-copy', group: 'understand', icon: 'unlock', label: 'Find a free copy', about: 'A legal, free version of this paper, from a journal, archive or university', sends: { kind: 'out', text: 'The paper’s DOI to OpenAlex', to: 'OpenAlex' } },
  { id: 'tech-scan', group: 'understand', icon: 'layers', label: 'What it’s built with', about: 'Platform, add-ons, trackers, servers, and shops it shares IDs with', sends: local },

  { id: 'video-save', group: 'keep', icon: 'save', label: 'Save the video', about: 'The best version as one file, with its source and date', sends: { kind: 'out', text: 'Fetches the video from the site again', to: 'This site' } },
  { id: 'grab-open', group: 'keep', icon: 'grid', label: 'Grab a table', about: 'Any table or list to a CSV, with its source', sends: { kind: 'out', text: 'Address to Internet Archive, if you keep the link', to: 'Archive, if kept' } },
  { id: 'cite-open', group: 'keep', icon: 'quote', label: 'Cite', about: 'Edit it, pick a style, add it to your list', sends: { kind: 'out', text: 'Only a DOI, if there is one', to: 'DOI lookup' } },
  { id: 'cite', group: 'keep', icon: 'archive', label: 'Quick cite', about: 'Copies a citation with an archived link, in one step', sends: { kind: 'out', text: 'Address to Internet Archive', to: 'Archive' } },
  { id: 'evidence', group: 'keep', icon: 'seal', label: 'Save evidence', about: 'HTML, screenshot, WACZ, signed and timestamped', sends: { kind: 'out', text: 'A hash to DigiCert', to: 'DigiCert' } },
  { id: 'watch', group: 'keep', icon: 'clock', label: 'Watch for edits', about: 'A story’s words, or a post’s AI label, daily for 90 days', sends: { kind: 'out', text: 'Daily fetch, no cookies', to: 'The site, daily' } },

  { id: 'xray', group: 'fix', icon: 'xray', label: 'Mark Scout’s changes', about: 'Outline what Scout blocked, hid or marked on the page', shortcut: 'Alt+Shift+X', sends: local },
  { id: 'zap-open', group: 'fix', icon: 'zap', label: 'Zap an element', about: 'Click anything to hide it on this site for good', sends: local },
  { id: 'clean-copy', group: 'fix', icon: 'link', label: 'Copy clean link', about: 'Without tracking parameters', sends: local },
  { id: 'peek', group: 'fix', icon: 'eye', label: 'Reload without Scout', about: 'For five minutes, to see if Scout broke something', sends: local },

  { id: 'color-pick', group: 'design', icon: 'dropper', label: 'Pick a color', about: 'Any pixel on your screen, copied as hex', sends: local },
  { id: 'font-find', group: 'design', icon: 'type', label: 'Find a font', about: 'Point at text to see its face, size and source', sends: local },
];

// What the capture tools do in a copy whose manifest lacks a permission (the
// work copy, scripts/work.mjs). Labels say what you get, not what's missing.
const SCROLLS = 'Scrolls through the page, so keep it in front';
const WITHOUT = {
  debugger: {
    'cap-pdf': { bar: 'Save picture PDF', label: 'Page as picture PDF', about: `The whole page as a picture in a PDF; links work, text can't be selected. ${SCROLLS}` },
    'cap-full': { about: `The whole page, top to bottom, as one image. ${SCROLLS}` },
    'cap-tabs': { about: 'Every tab in this window, joined, as pictures. Each tab comes to the front in turn' },
    'cap-list-open': { about: 'Paste up to 50 addresses. Each opens in front in turn, saved as a picture' },
  },
  tabCapture: {
    'rec-tab': { about: "Video of this tab. Chrome asks to allow it, or you pick the tab in Chrome's share window" },
  },
};

export function toolsFor(manifest) {
  const missing = Object.keys(WITHOUT).filter((p) => !manifest.permissions?.includes(p));
  return TOOLS.map((t) => Object.assign({}, t, ...missing.map((p) => WITHOUT[p][t.id])));
}

// Stroke icons on a 16-unit grid, drawn with currentColor.
export const ICONS = {
  pdf: '<path d="M4 1.8h5.2L12 4.6v9.6H4z"/><path d="M6 11h4"/>',
  camera: '<path d="M2 5h2.5L6 3h4l1.5 2H14v8H2z"/><circle cx="8" cy="8.8" r="2.3"/>',
  crop: '<path d="M4 1.5V12h10.5M1.5 4H12v10.5"/>',
  rec: '<circle cx="8" cy="8" r="6"/><circle cx="8" cy="8" r="2.4" class="fill"/>',
  spark: '<path d="M8 2v3M8 11v3M2 8h3M11 8h3M4 4l1.8 1.8M10.2 10.2 12 12M12 4l-1.8 1.8M5.8 10.2 4 12"/>',
  doc: '<path d="M4 1.8h5.2L12 4.6v9.6H4z"/><path d="M6 8h4M6 10.5h4"/>',
  who: '<circle cx="8" cy="5.5" r="2.5"/><path d="M3 14c.6-2.8 2.6-4.2 5-4.2s4.4 1.4 5 4.2"/>',
  history: '<path d="M2.5 8a5.5 5.5 0 1 0 1.6-3.9M2.5 2.5v2.6h2.6"/><path d="M8 5v3l2 1.4"/>',
  archive: '<rect x="2" y="3" width="12" height="3" rx=".8"/><path d="M3 6v6.5h10V6M6.5 8.5h3"/>',
  seal: '<circle cx="8" cy="6.5" r="4.5"/><path d="M5.6 10.3 4.8 14.5 8 13l3.2 1.5-.8-4.2M6.4 6.6l1.1 1.1 2.2-2.3"/>',
  scan: '<rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M2 10.5 5.5 7l3 3M9.5 8.5l1-1 3.5 3.5"/><circle cx="10.8" cy="5.8" r=".9" class="fill"/>',
  versions: '<rect x="5" y="5" width="9" height="9" rx="1"/><path d="M3 11.5V4a1 1 0 0 1 1-1h7.5M8 7.5v2.3l1.6 1"/>',
  clock: '<circle cx="8" cy="8" r="6"/><path d="M8 4.5V8l2.4 1.6"/>',
  xray: '<rect x="2" y="2" width="12" height="12" rx="2"/><path d="M2 8h12M8 2v12" stroke-dasharray="1.5 1.5"/>',
  eye: '<path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8s-2.4 4.5-6.5 4.5S1.5 8 1.5 8z"/><circle cx="8" cy="8" r="2"/>',
  device: '<rect x="2.5" y="3" width="11" height="7.5" rx="1"/><path d="M1 13h14"/>',
  up: '<path d="M5 11 11 5M6 5h5v5"/>',
  chev: '<path d="M6 3.5 10.5 8 6 12.5"/>',
  back: '<path d="M13 8H3M7 4 3 8l4 4"/>',
  search: '<circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5 14 14"/>',
  shield: '<path d="M8 1.6 13.2 3.5v4c0 3.4-2.3 5.9-5.2 6.9-2.9-1-5.2-3.5-5.2-6.9v-4z"/>',
  globe: '<circle cx="8" cy="8" r="6"/><path d="M2 8h12M8 2c1.7 1.8 2.5 3.8 2.5 6S9.7 12.2 8 14C6.3 12.2 5.5 10.2 5.5 8S6.3 3.8 8 2z"/>',
  book: '<path d="M2 3.5c2.4-.8 4.3-.5 6 .8 1.7-1.3 3.6-1.6 6-.8v9.4c-2.4-.8-4.3-.5-6 .8-1.7-1.3-3.6-1.6-6-.8zM8 4.3v9.4"/>',
  film: '<rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M5 3v10M11 3v10M2 6.3h3M11 6.3h3M2 9.7h3M11 9.7h3"/>',
  key: '<circle cx="5" cy="10.5" r="2.8"/><path d="M7 8.5 13.5 2M11 4.5l1.8 1.8"/>',
  heart: '<path d="M8 13.5S2 10 2 6a3 3 0 0 1 6-1 3 3 0 0 1 6 1c0 4-6 7.5-6 7.5z"/>',
  puzzle: '<path d="M3 4h3a1.5 1.5 0 1 1 3 0h3v3a1.5 1.5 0 1 1 0 3v3H9a1.5 1.5 0 1 0-3 0H3z"/>',
  chrome: '<circle cx="8" cy="8" r="6"/><circle cx="8" cy="8" r="2.4"/><path d="M8 5.6h5.6M5.9 9.2 3.1 4.4M10.1 9.2l-2.8 4.8"/>',
  quote: '<path d="M3 9.5h3.5V13H3zM3 9.5C3 6.5 4.2 4.6 6.5 3.5M9.5 9.5H13V13H9.5zM9.5 9.5c0-3 1.2-4.9 3.5-6"/>',
  zap: '<path d="M9 1.5 3.5 9H8l-1 5.5L12.5 7H8z"/>',
  link: '<path d="M6.8 9.2a2.8 2.8 0 0 0 4 0l2.2-2.2a2.8 2.8 0 0 0-4-4l-.9.9M9.2 6.8a2.8 2.8 0 0 0-4 0L3 9a2.8 2.8 0 0 0 4 4l.9-.9"/>',
  layers: '<path d="M8 2 14 5.2 8 8.4 2 5.2zM2 8.2l6 3.2 6-3.2M2 11l6 3.2 6-3.2"/>',
  save: '<path d="M8 2v8M4.8 7 8 10.2 11.2 7M2.5 13.5h11"/>',
  grid: '<rect x="2" y="3" width="12" height="10" rx="1.2"/><path d="M2 6.4h12M2 9.7h12M6.4 6.4V13"/>',
  dropper: '<path d="M9.2 4.3l2.5 2.5M8.2 5.3l2.5 2.5-5.4 5.4H2.8v-2.5zM10 3.5l1.2-1.2a1.4 1.4 0 0 1 2.5 1.6L12.5 6"/>',
  type: '<path d="M3 13 7 3h1.4l4 10M4.5 9.6h6.4"/>',
  fullpage: '<path d="M4 1.5h8v13H4z"/><path d="M8 4.5v6M5.8 8.3 8 10.5l2.2-2.2"/>',
  visible: '<rect x="1.5" y="3" width="13" height="10" rx="1.5"/><path d="M4.5 6h7v4h-7z" stroke-dasharray="1.6 1.4"/>',
  monitor: '<rect x="1.5" y="2.5" width="13" height="9" rx="1"/><path d="M5.5 14h5M8 11.5V14"/>',
  recscreen: '<rect x="1.5" y="2.5" width="13" height="9" rx="1"/><path d="M5.5 14h5M8 11.5V14"/><circle class="fill" cx="8" cy="7" r="2"/>',
  stack: '<rect x="4.5" y="4.5" width="9.5" height="9.5" rx="1"/><path d="M2 11.5V3a1 1 0 0 1 1-1h8.5"/>',
  list: '<path d="M6 4h8M6 8h8M6 12h8"/><circle class="fill" cx="2.8" cy="4" r="1"/><circle class="fill" cx="2.8" cy="8" r="1"/><circle class="fill" cx="2.8" cy="12" r="1"/>',
  unlock: '<rect x="3" y="7" width="10" height="7" rx="1.5"/><path d="M5.5 7V4.6a2.5 2.5 0 0 1 4.8-1"/>',
  lock: '<rect x="3" y="7" width="10" height="7" rx="1.5"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/>',
};

export const icon = (name, size = 16) => `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 16 16" aria-hidden="true">${ICONS[name] ?? ''}</svg>`;

export { RANGER } from './mark.js';
