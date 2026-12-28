// How much Scout says. Protection runs the same in every mode; the mode only
// sets how visible Scout is about it. Each guard can still be switched on its
// own in Shields; changing the mode clears those overrides.
export const MODES = {
  quiet: {
    label: 'Quiet',
    about: 'Speaks only to stop you from harm.',
    toasts: 'off',
    originLines: false,
    affiliateMarks: false,
    dateNotes: false,
    emailMarks: false,
    darkPatternMarks: false,
    pageTools: false,
    badgeCount: false,
    unreadDot: false,
  },
  balanced: {
    label: 'Balanced',
    about: 'Marks what matters on the page, and says what it handled on your first visit.',
    toasts: 'first',
    originLines: true,
    affiliateMarks: true,
    dateNotes: true,
    emailMarks: true,
    darkPatternMarks: true,
    pageTools: true,
    badgeCount: false,
    unreadDot: true,
  },
  watchful: {
    label: 'Watchful',
    about: 'Counts blocks on the icon and says what it handled on every site.',
    toasts: 'always',
    originLines: true,
    affiliateMarks: true,
    dateNotes: true,
    emailMarks: true,
    darkPatternMarks: true,
    pageTools: true,
    badgeCount: true,
    unreadDot: true,
  },
};

// On in every mode; these protect rather than inform.
export const PROTECTIVE = {
  unwrap: true,
  clipboard: true,
  addresses: true,
  downloads: true,
  notifications: true,
  replayBlock: true,
  ipLoggers: true,
  walletPause: true,
  stopCover: true,
  // Research tools.
  cleanLinks: true,
  deAmp: true,
  bannerHeuristic: true,
  waybackRescue: true,
  desktopAlerts: true,
};

// Research mode: for reading up on people who may check who visits. It turns
// these on whatever the switches say; the rest of it (fingerprint defense on
// every site, no cross-site Referer, no prefetching, WebRTC kept behind the
// proxy) lives in the worker.
export const RESEARCH = { forgetOnClose: true };

// Off until you turn them on: they change what sites see or show.
export const OPT_IN = {
  forgetOnClose: false,
  honestTitles: false,
  feedLimit: 0, // minutes a day per feed site; 0 is off
  outletAuto: false,
  stripAffiliate: false,
};

export const GUARD_KEYS = [...Object.keys(PROTECTIVE), ...Object.keys(MODES.balanced).filter((k) => !['label', 'about'].includes(k)), ...Object.keys(OPT_IN)];

// What survives a change of mode: every choice the modes don't set.
export const keptAcrossModes = (guards = {}) => Object.fromEntries(Object.entries(guards).filter(([k]) => k in PROTECTIVE || k in OPT_IN));

export function effectiveGuards(shields) {
  const mode = MODES[shields?.mode] ? shields.mode : 'balanced';
  const { label, about, ...look } = MODES[mode];
  return { mode, ...PROTECTIVE, ...look, ...OPT_IN, ...(shields?.guards ?? {}), ...(shields?.research ? RESEARCH : {}), research: Boolean(shields?.research) };
}
