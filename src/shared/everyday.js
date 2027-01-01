// Settings for the everyday tools (Shields → Everyday), and how they're
// cleaned before saving. Pure, so the unit tests can load it.
export const EVERYDAY_DEFAULTS = {
  wikiFirst: true,
  wikiLang: '',
  liftSites: [],
  wikiCard: false,
  recipes: true,
  recipeOff: [],
  recipeView: 'card',
  ratings: true,
  ratingsEverywhere: false,
  capture: { pdf: 'single', pageInfo: false, lazyLoad: true, image: 'png', mp4: true, notarizePdf: true, notarizeRecording: false },
  // Research tools.
  citeStyle: 'chicago-note',
  citeArchive: true,
  waybackAuto: false,
  // News front pages.
  bylines: true,
  nytHideTimes: false,
  // YouTube.
  skipSponsors: true,
  // "View image" on Google Images; free copies of papers looked up unasked.
  viewImage: true,
  paperAuto: false,
  // Daily Rothko on new tabs: every period, or the abstract years only.
  rothko: true,
  rothkoEra: 'all',
};

const CITE_STYLES = ['chicago-note', 'chicago-bib', 'apa', 'mla', 'ap', 'bibtex', 'ris', 'markdown'];

const DOMAIN = /^[a-z0-9.-]+\.[a-z]{2,}$/i;

export function cleanEveryday(value = {}) {
  const v = { ...EVERYDAY_DEFAULTS, ...value, capture: { ...EVERYDAY_DEFAULTS.capture, ...(value.capture ?? {}) } };
  return {
    wikiFirst: Boolean(v.wikiFirst),
    wikiLang: /^[a-z]{2,3}(-[a-z]+)?$/i.test(v.wikiLang) ? v.wikiLang.toLowerCase() : '',
    liftSites: [...new Set((v.liftSites ?? []).map((s) => String(s).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '')).filter((s) => DOMAIN.test(s)))].slice(0, 20),
    wikiCard: Boolean(v.wikiCard),
    recipes: Boolean(v.recipes),
    recipeOff: [...new Set((v.recipeOff ?? []).map(String).filter((s) => DOMAIN.test(s)))].slice(0, 500),
    recipeView: v.recipeView === 'clean' ? 'clean' : 'card',
    ratings: Boolean(v.ratings),
    ratingsEverywhere: Boolean(v.ratingsEverywhere),
    capture: {
      pdf: ['single', 'letter', 'a4'].includes(v.capture.pdf) ? v.capture.pdf : 'single',
      pageInfo: Boolean(v.capture.pageInfo),
      lazyLoad: v.capture.lazyLoad !== false,
      image: v.capture.image === 'jpeg' ? 'jpeg' : 'png',
      mp4: v.capture.mp4 !== false,
      notarizePdf: v.capture.notarizePdf !== false,
      notarizeRecording: Boolean(v.capture.notarizeRecording),
    },
    citeStyle: CITE_STYLES.includes(v.citeStyle) ? v.citeStyle : 'chicago-note',
    citeArchive: v.citeArchive !== false,
    waybackAuto: Boolean(v.waybackAuto),
    // Before v0.12 this was the Times' alone, as nytBylines.
    bylines: (value.bylines ?? value.nytBylines) !== false,
    nytHideTimes: Boolean(v.nytHideTimes),
    skipSponsors: v.skipSponsors !== false,
    viewImage: v.viewImage !== false,
    rothko: v.rothko !== false,
    rothkoEra: v.rothkoEra === 'abstract' ? 'abstract' : 'all',
    paperAuto: Boolean(v.paperAuto),
  };
}
