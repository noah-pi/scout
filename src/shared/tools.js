// Every tool, in one place: what it's called, what it does in a line, its
// shortcut, and exactly what leaves the browser when you use it. The panel's
// All tools screen is built from this list, so a new tool is one entry here
// plus its click handler.
//
// sends.kind: 'local' never leaves this device; 'out' goes to a named
// service; 'ai' goes to Claude, which costs money and sends page content.
// on: the thing you point at on a page for the tool to come to you.

// key, name, what it's for, color, and how wide it is on a ten-column grid.
export const TOOL_GROUPS = [
  ['capture', 'Capture', '', 'solid', 5],
  ['keep', 'Keep', '', 'teal', 5],
  ['check', 'Check', 'who made it, and is it real', 'violet', 10],
  ['fix', 'Fix', 'the page itself', 'sky', 6],
  ['design', 'Design', '', 'plum', 4],
  ['page', 'On the page', 'these come to you when you point at', 'sky', 10],
];

const local = { kind: 'local' };
const out = (to) => ({ kind: 'out', to });

export const TOOLS = [
  { id: 'cap-pdf', group: 'capture', icon: 'pdf', label: 'Tab to PDF', about: 'Saves the whole page as one PDF, with its address and date.', shortcut: 'Alt+Shift+S', sends: local },
  { id: 'rec-area', group: 'capture', icon: 'crop', label: 'Record area', about: 'Films the part of the page you draw a box around, or takes its picture.', shortcut: 'Alt+Shift+R', sends: local },

  { id: 'cite-open', group: 'keep', icon: 'quote', label: 'Cite', about: 'A citation in your style. You can add an archived link. Looks up a DOI if the page has one.', sends: local },
  { id: 'watch', group: 'keep', icon: 'clock', label: 'Watch for edits', about: 'Fetches a story or post once a day for 90 days, and tells you what changed.', sends: out('this site, daily') },

  { id: 'outlet-lookup', group: 'check', icon: 'who', label: 'Who runs this?', about: 'Owner, country, founding and leaning.', sends: out('Wikidata') },
  { id: 'page-check', group: 'check', icon: 'scan', label: 'Image origins', about: 'Reads the labels inside the page’s own pictures and videos: camera, AI or edited.', sends: out('this site') },
  { id: 'fine-ask', group: 'check', icon: 'doc', label: 'Fine print', about: 'The privacy policy and terms, in plain words, with quotes.', sends: { kind: 'ai', to: 'Claude' } },
  { id: 'archive-open', group: 'check', icon: 'versions', label: 'Earlier versions', about: 'Archived copies, and what changed since the first.', sends: out('the Internet Archive') },
  { id: 'tech-scan', group: 'check', icon: 'layers', label: 'Built with', about: 'The software, trackers and servers behind the site.', sends: local },

  { id: 'zap-open', group: 'fix', icon: 'zap', label: 'Zap', about: 'Click something on the page to hide it for good.', sends: local },
  { id: 'xray', group: 'fix', icon: 'xray', label: 'What changed', about: 'Outlines everything Scout blocked, hid or marked.', shortcut: 'Alt+Shift+X', sends: local },
  { id: 'peek', group: 'fix', icon: 'eye', label: 'Without Scout', about: 'Reloads the page as it comes, for five minutes.', sends: local },

  { id: 'color-pick', group: 'design', icon: 'dropper', label: 'Color', about: 'Copies any color on your screen.', sends: local },
  { id: 'font-find', group: 'design', icon: 'type', label: 'Font', about: 'Names the type you point at, with its size and source.', sends: local },

  { id: 'video-save', group: 'page', on: 'a video', icon: 'save', label: 'Save video', about: 'The best version, as one file.', sends: out('this site') },
  { id: 'transcript-open', group: 'page', on: 'a video', icon: 'film', label: 'Transcript', about: 'What was said, with times. Key moments go to Claude only if you ask.', sends: local },
  { id: 'grab-open', group: 'page', on: 'a table', icon: 'grid', label: 'Grab table', about: 'Any table or list, as a spreadsheet file. You can add an archived link.', sends: local },
  { id: 'free-copy', group: 'page', on: 'a paper', icon: 'unlock', label: 'Free copy', about: 'A legal, free version of this paper.', sends: out('OpenAlex') },
  { id: 'clean-copy', group: 'page', on: 'tracked link', icon: 'link', label: 'Clean link', about: 'Copies this page’s address without the tracking.', sends: local },
];

// Stroke icons on a 16-unit grid, drawn with currentColor.
export const ICONS = {
  pdf: '<path d="M4 1.8h5.2L12 4.6v9.6H4z"/><path d="M6 11h4"/>',

  crop: '<path d="M4 1.5V12h10.5M1.5 4H12v10.5"/>',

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
  up: '<path d="M5 11 11 5M6 5h5v5"/>',
  close: '<path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/>',
  chev: '<path d="M6 3.5 10.5 8 6 12.5"/>',
  back: '<path d="M13 8H3M7 4 3 8l4 4"/>',
  search: '<circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5 14 14"/>',
  shield: '<path d="M8 1.6 13.2 3.5v4c0 3.4-2.3 5.9-5.2 6.9-2.9-1-5.2-3.5-5.2-6.9v-4z"/>',
  globe: '<circle cx="8" cy="8" r="6"/><path d="M2 8h12M8 2c1.7 1.8 2.5 3.8 2.5 6S9.7 12.2 8 14C6.3 12.2 5.5 10.2 5.5 8S6.3 3.8 8 2z"/>',
  book: '<path d="M2 3.5c2.4-.8 4.3-.5 6 .8 1.7-1.3 3.6-1.6 6-.8v9.4c-2.4-.8-4.3-.5-6 .8-1.7-1.3-3.6-1.6-6-.8zM8 4.3v9.4"/>',
  film: '<rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M5 3v10M11 3v10M2 6.3h3M11 6.3h3M2 9.7h3M11 9.7h3"/>',
  key: '<circle cx="5" cy="10.5" r="2.8"/><path d="M7 8.5 13.5 2M11 4.5l1.8 1.8"/>',
  chrome: '<circle cx="8" cy="8" r="6"/><circle cx="8" cy="8" r="2.4"/><path d="M8 5.6h5.6M5.9 9.2 3.1 4.4M10.1 9.2l-2.8 4.8"/>',
  quote: '<path d="M3 9.5h3.5V13H3zM3 9.5C3 6.5 4.2 4.6 6.5 3.5M9.5 9.5H13V13H9.5zM9.5 9.5c0-3 1.2-4.9 3.5-6"/>',
  zap: '<path d="M9 1.5 3.5 9H8l-1 5.5L12.5 7H8z"/>',
  link: '<path d="M6.8 9.2a2.8 2.8 0 0 0 4 0l2.2-2.2a2.8 2.8 0 0 0-4-4l-.9.9M9.2 6.8a2.8 2.8 0 0 0-4 0L3 9a2.8 2.8 0 0 0 4 4l.9-.9"/>',
  layers: '<path d="M8 2 14 5.2 8 8.4 2 5.2zM2 8.2l6 3.2 6-3.2M2 11l6 3.2 6-3.2"/>',
  save: '<path d="M8 2v8M4.8 7 8 10.2 11.2 7M2.5 13.5h11"/>',
  grid: '<rect x="2" y="3" width="12" height="10" rx="1.2"/><path d="M2 6.4h12M2 9.7h12M6.4 6.4V13"/>',
  dropper: '<path d="M9.2 4.3l2.5 2.5M8.2 5.3l2.5 2.5-5.4 5.4H2.8v-2.5zM10 3.5l1.2-1.2a1.4 1.4 0 0 1 2.5 1.6L12.5 6"/>',
  type: '<path d="M3 13 7 3h1.4l4 10M4.5 9.6h6.4"/>',

  unlock: '<rect x="3" y="7" width="10" height="7" rx="1.5"/><path d="M5.5 7V4.6a2.5 2.5 0 0 1 4.8-1"/>',
  sliders: '<path d="M2 4.5h6M12 4.5h2M2 11.5h2M8 11.5h6"/><circle cx="10" cy="4.5" r="2"/><circle cx="6" cy="11.5" r="2"/>',
  tiles: '<rect x="2" y="2" width="5" height="5" rx="1.3"/><rect x="9" y="2" width="5" height="5" rx="1.3"/><rect x="2" y="9" width="5" height="5" rx="1.3"/><rect x="9" y="9" width="5" height="5" rx="1.3"/>',
  pen: '<path d="M3 13l.7-3L10.5 3.2a1.4 1.4 0 0 1 2 0l.3.3a1.4 1.4 0 0 1 0 2L6 12.3z"/>',
  star: '<path d="M8 2l1.8 3.8 4.2.5-3.1 2.9.8 4.1L8 11.3l-3.7 2 .8-4.1L2 6.3l4.2-.5z"/>',
  skip: '<path d="M3 3.5 9 8l-6 4.5zM12.5 3.5v9"/>',
  frame: '<rect x="2.5" y="2" width="11" height="12" rx=".8"/><path d="M5 5h6v2.5H5zM5 9h6v2H5z"/>',
  bag: '<path d="M3.2 5.5h9.6l.7 8.5h-11zM5.5 7V4.5a2.5 2.5 0 0 1 5 0V7"/>',
  feed: '<rect x="2.5" y="2" width="11" height="5" rx="1"/><rect x="2.5" y="9" width="11" height="5" rx="1"/>',
  hand: '<path d="M5 3.2 12.5 8 9 9l-1.5 3.8z"/>',
  bell: '<path d="M4 11.5V7a4 4 0 0 1 8 0v4.5M2.8 11.5h10.4M6.8 14h2.4"/>',
  chat: '<path d="M2.5 3h11v8H7.5L4.5 13.5V11h-2z"/>',
  refresh: '<path d="M2.5 8a5.5 5.5 0 0 1 9.6-3.6M13.5 8a5.5 5.5 0 0 1-9.6 3.6M12.3 1.8v2.8H9.5M3.7 14.2v-2.8h2.8"/>',
  check: '<path d="M3 8.5 6.5 12 13 4.5"/>',
  moon: '<path d="M10.8 2.6a5.8 5.8 0 1 0 2.9 8.3 5 5 0 0 1-2.9-8.3Z"/>',
  lock: '<rect x="3" y="7" width="10" height="7" rx="1.5"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/>',
};

export const icon = (name, size = 16) => `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 16 16" aria-hidden="true">${ICONS[name] ?? ''}</svg>`;

export { RANGER } from './mark.js';
