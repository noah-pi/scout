// Everything Scout does without a click, in one list: what it does, where,
// whether anyone else is asked, and the switch that stops it. The By itself
// screen is built from this, and tests/silent.test.js fails when a guard, a
// calm rule or an everyday tool is missing here. Adding something that runs by
// itself means adding it here.
//
// place: the tile it sits under; when: its group, for what runs everywhere.
// sends and to: what goes out, and who gets it. Without them, it asks no one.
// set: the switches behind it ('guards.x', 'calm.x', 'everyday.x', 'shields.x').
// opens: it's set up on that Settings page, and has no plain switch.
// Neither: it's part of Scout, and always on.
// off: it stays off until you turn it on.
import { newsroomOf } from './newsrooms.js';
import { platformFor } from './ratings.js';

// key, name, icon, heading
export const PLACES = [
  ['every', 'Every page', 'globe', ''],
  ['news', 'News', 'book', 'On news sites'],
  ['search', 'Search', 'search', 'On a page of search results'],
  ['feeds', 'Feeds', 'feed', 'On YouTube and social feeds'],
  ['shops', 'Shops', 'bag', 'In shops and at checkout'],
  ['streaming', 'Streaming', 'film', 'On streaming services'],
  ['logins', 'Logins', 'lock', 'Where you’re asked for a password or a card'],
  ['newtab', 'New tab', 'tiles', 'On a new tab'],
];
export const WHEN = [
  ['loads', 'Before a page loads'],
  ['opens', 'As it opens'],
  ['click', 'As you click and copy'],
  ['some', 'When a page calls for it'],
  ['timer', 'On a timer, in the background'],
  ['alert', 'To get your attention'],
];

const on = (when, icon, name, about, more = {}) => ({ place: 'every', when, icon, name, about, ...more });
const at = (place, icon, name, about, more = {}) => ({ place, icon, name, about, ...more });

export const SILENT = [
  on('loads', 'shield', 'Trackers', 'Blocked'),
  on('loads', 'layers', 'Stand-ins', 'An empty copy, where a page would break without its tracker'),
  on('loads', 'close', 'Ads', 'Blocked'),
  on('loads', 'film', 'Session recorders', 'Blocked, so no one replays your visit', { set: ['guards.replayBlock'] }),
  on('loads', 'link', 'Tracking in links', 'Taken off as you open, click, paste or share one', { set: ['guards.cleanLinks'] }),
  on('loads', 'close', 'IP-logging links', 'Stopped at a warning page', { set: ['guards.ipLoggers'] }),
  on('loads', 'hand', '“Don’t sell my data”', 'Said to every site you visit, along with your own requests'),

  on('opens', 'check', 'Cookie banners', 'Refused, or hidden when there’s no refusing'),
  on('opens', 'check', 'Unfamiliar cookie banners', 'Refused with their own “reject all”', { set: ['guards.bannerHeuristic'] }),
  on('opens', 'who', 'Look-alike addresses', 'Compared with the sites you use'),
  on('opens', 'shield', 'Crypto-scam sites', 'The address is checked against lists kept here'),
  on('opens', 'book', 'AMP pages', 'Swapped for the publisher’s real one', { set: ['guards.deAmp'] }),
  on('opens', 'close', 'Chat bubbles', 'Hidden', { set: ['calm.chat'] }),
  on('opens', 'close', 'Newsletter pop-ups', 'Hidden', { set: ['calm.popups'] }),
  on('opens', 'film', 'Videos that start themselves', 'Stopped until you press play', { set: ['calm.autoplay'] }),
  on('opens', 'bell', 'Notification prompts', 'Held back until you’ve clicked something', { set: ['guards.notifications'] }),
  on('opens', 'eye', 'Fingerprinting', 'Noticed and reported, never blocked'),

  on('click', 'link', 'Wrapped links', 'Sent straight to where they lead', { set: ['guards.unwrap'] }),
  on('click', 'hand', 'Planted commands', 'Kept off your clipboard', { set: ['guards.clipboard'] }),
  on('click', 'key', 'Wallet addresses', 'Compared with the one you copied, when you paste', { set: ['guards.addresses'] }),
  on('click', 'save', 'Disguised downloads', 'Paused, so you can decide', { set: ['guards.downloads'] }),
  on('click', 'grid', 'Page tools', 'Offered when you point at a table, a video or a paper', { set: ['guards.pageTools'] }),

  on('some', 'archive', 'Dead pages', 'Looked up, in case there’s an archived copy', { sends: 'the page’s address', to: 'the Internet Archive', set: ['guards.waybackRescue'] }),
  on('some', 'doc', 'Recipes', 'Moved above the story', { set: ['everyday.recipes'] }),
  on('some', 'eye', 'Tracked email', 'Named, in Gmail', { set: ['guards.emailMarks'] }),
  on('some', 'unlock', 'Free copies of papers', 'Looked up as a paper opens', { off: true, sends: 'the paper’s DOI', to: 'OpenAlex', set: ['everyday.paperAuto'] }),
  on('some', 'versions', 'Archive history', 'Looked up as you open this panel', { off: true, sends: 'the page’s address', to: 'the Internet Archive', set: ['everyday.waybackAuto'] }),
  on('some', 'star', 'Ratings on other film pages', 'Letterboxd, JustWatch and the like', { off: true, sends: 'the title', to: 'the critics’ sites', set: ['everyday.ratingsEverywhere'] }),
  on('some', 'eye', 'Spoiler shield', 'Hides what gives away a show you’re watching', { off: true, opens: 'reading', state: 'spoilers', sends: 'the passage', to: 'Claude, if it has a key' }),

  on('timer', 'clock', 'Watched stories and posts', 'Reread once a day, without your cookies. None, unless you’ve chosen some', { sends: 'each one’s address', to: 'its own site' }),
  on('timer', 'refresh', 'Hiding rules', 'Kept current, daily', { sends: 'nothing about you', to: 'GitHub' }),
  on('timer', 'refresh', 'Crypto-scam lists', 'Kept current, weekly', { sends: 'nothing about you', to: 'GitHub' }),
  on('timer', 'refresh', 'New versions of Scout', 'Checked for, daily', { sends: 'nothing about you', to: 'GitHub' }),

  on('alert', 'chat', 'Note on arrival', 'One line on what was handled', { set: ['guards.toasts'] }),
  on('alert', 'bell', 'Dot on the icon', 'For warnings you haven’t seen', { set: ['guards.unreadDot'] }),
  on('alert', 'bell', 'Desktop notifications', 'For a serious warning in another tab, or an edit to a story you watch', { set: ['guards.desktopAlerts'] }),
  on('alert', 'shield', 'Count on the icon', 'How many things were blocked', { off: true, set: ['guards.badgeCount'] }),

  on('opens', 'eye', 'Research mode', 'Harder to recognize, and every site forgotten as you close it', { off: true, set: ['shields.research'] }),
  on('opens', 'history', 'Forget sites on close', 'Clears cookies, which signs you out', { off: true, set: ['guards.forgetOnClose'] }),
  on('click', 'link', 'Referral codes', 'Taken off links too', { off: true, set: ['guards.stripAffiliate'] }),

  at('news', 'pen', 'Bylines', 'Put back on front pages, read from each story without your cookies', { sends: 'each story’s address', to: 'the same news site', set: ['everyday.bylines'] }),
  at('news', 'clock', 'Old stories', 'Dated, above the headline', { set: ['guards.dateNotes'] }),
  at('news', 'link', 'Links that pay the site', 'Marked with a $, and counted on “best of” lists', { set: ['guards.affiliateMarks'] }),
  at('news', 'close', '“Around the web” ads', 'Hidden', { set: ['calm.contentAds'] }),
  at('news', 'who', 'Who runs this', 'Looked up as you open a story', { off: true, sends: 'the site’s name', to: 'Wikidata', set: ['guards.outletAuto'] }),
  at('news', 'clock', '“Min read” at the Times', 'Hidden', { off: true, set: ['everyday.nytHideTimes'] }),

  at('search', 'book', 'Wikipedia', 'Moved to the top', { set: ['everyday.wikiFirst'] }),
  at('search', 'spark', 'AI-heavy sites', 'Folded to one line', { set: ['shields.slop'] }),
  at('search', 'spark', 'Google’s AI Overviews', 'Folded', { set: ['calm.aiOverviews'] }),
  at('search', 'close', 'Google’s sponsored results', 'Folded', { set: ['calm.googleAds'] }),
  at('search', 'scan', 'View image', 'The button Google took away, put back', { set: ['everyday.viewImage'] }),
  at('search', 'doc', 'Wikipedia card', 'A summary, when no result is from Wikipedia', { off: true, sends: 'your search', to: 'Wikipedia', set: ['everyday.wikiCard'] }),

  at('feeds', 'skip', 'Sponsor reads', 'Skipped on YouTube. Dozens of videos share each code', { sends: 'a four-character code', to: 'SponsorBlock', set: ['everyday.skipSponsors'] }),
  at('feeds', 'film', 'YouTube Shorts', 'Hidden', { set: ['calm.shorts'] }),
  at('feeds', 'close', 'Sponsored posts', 'Hidden', { set: ['calm.feedAds'] }),
  at('feeds', 'spark', 'AI-labeled posts', 'Folded', { set: ['shields.aiLabels'] }),
  at('feeds', 'scan', 'Where a post came from', 'One line, when the platform says', { set: ['guards.originLines'] }),
  at('feeds', 'chat', 'Copycat comments', 'Marked on Reddit, X and YouTube'),
  at('feeds', 'type', 'Honest YouTube titles', 'Plainer ones, from volunteers', { off: true, sends: 'a four-character code', to: 'DeArrow', set: ['guards.honestTitles'] }),
  at('feeds', 'clock', 'Daily feed limit', 'Dims a feed when your time is up', { off: true, opens: 'reading', state: 'feedLimit' }),

  at('shops', 'close', 'Paid listings', 'Hidden at Amazon, Walmart, Target, eBay and Etsy', { set: ['calm.sponsored'] }),
  at('shops', 'eye', 'Pressure tricks', 'Fake countdowns and pre-ticked extras, outlined', { set: ['guards.darkPatternMarks'] }),
  at('shops', 'bag', 'Fake shops', 'Checked for the usual signs'),
  at('shops', 'layers', 'A shop’s relatives', 'Looked up only when a shop already looks wrong', { sends: 'the shop’s name', to: 'Google’s DNS' }),
  at('shops', 'lock', 'Your card number', 'Watched, so it can’t be skimmed at checkout'),
  at('shops', 'who', 'Who gets paid', 'Compared with the shop you came from'),
  at('shops', 'key', 'Wallet requests', 'Risky ones paused until you answer', { set: ['guards.walletPause'] }),

  at('streaming', 'star', 'Critics’ ratings', 'Beside each film or show, asked once a week', { sends: 'the title', to: 'the critics’ sites', set: ['everyday.ratings'] }),

  at('logins', 'clock', 'A site’s age', 'Looked up when it wants a password or a card, or a shop looks wrong', { sends: 'the site’s name', to: 'RDAP, the public record of web addresses' }),
  at('logins', 'shield', 'Fake logins', 'Covered, so you can’t type into one', { set: ['guards.stopCover'] }),
  at('logins', 'spark', 'A second look', 'At a page Scout isn’t sure of, by Chrome’s own on-device AI if it’s there'),
  at('logins', 'spark', 'A third look', 'By Claude, when the first two can’t settle it', { off: true, opens: 'keys', state: 'claude', sends: 'the page’s title, headings and field names', to: 'Claude' }),

  at('newtab', 'frame', 'Daily Rothko', 'A different painting each time, until all 381 are kept here', { sends: 'which painting', to: 'the National Gallery of Art', set: ['everyday.rothko'] }),
];

// What stays on this computer afterwards.
export const KEPT = [
  ['What Scout did', 'The last 400 entries, with the sites they were on'],
  ['What it sent', 'The last 500 requests'],
  ['Daily totals', '35 days, with the sites that had the most to block'],
  ['Sites it has greeted', 'Up to 3,000, so each gets one note'],
  ['Shops you’ve visited', 'Their tracking IDs, to spot sister shops'],
];

const read = (path, { shields = {}, guards = {} }) => {
  const [where, key] = path.split('.');
  if (where === 'guards') return Boolean(guards[key]) && guards[key] !== 'off';
  if (where === 'calm') return shields.calm?.[key] !== false;
  if (where === 'everyday') return Boolean(shields.everyday?.[key]);
  return Boolean(shields[key]);
};

// Is it running? settings and spoilers matter only to what Claude does.
export function isOn(item, now) {
  if (item.set) return item.set.some((path) => read(path, now));
  if (item.state === 'claude') return Boolean(now.settings?.cloud && now.settings?.hasKey);
  if (item.state === 'spoilers') return Boolean(now.spoilers?.enabled);
  if (item.state === 'feedLimit') return Number(now.guards?.feedLimit) > 0;
  return true;
}

// The change to save when a switch is pressed.
export function change(item, value, { shields }) {
  const out = {};
  for (const path of item.set) {
    const [where, key] = path.split('.');
    const v = key === 'toasts' ? (value ? 'first' : 'off') : value;
    if (where === 'shields') out[key] = v;
    else out[where] = { ...(shields[where] ?? {}), ...out[where], [key]: v };
  }
  return out;
}

// What a line says about who is asked. Ratings depend on whether there's a key.
export function asks(item, { settings = {} } = {}) {
  if (!item.sends) return '';
  const to = item.to === 'the critics’ sites' ? `${settings.hasOmdbKey ? 'OMDb' : 'Wikidata'} and IndieWire` : item.to;
  return item.to === 'GitHub' ? `Asks GitHub, and sends ${item.sends}` : `Sends ${item.sends} to ${to}`;
}

export function tally(now) {
  const running = SILENT.filter((i) => isOn(i, now));
  return { all: running.length, ask: running.filter((i) => i.sends).length };
}

const SEARCH = /^(www\.google\.[a-z.]+\/(search|imgres)|www\.bing\.com\/(search|images)|duckduckgo\.com\/\?|search\.brave\.com\/|www\.startpage\.com\/)/;
const FEEDS = /(^|\.)(youtube|x|twitter|instagram|facebook|tiktok|reddit|threads|linkedin|pinterest)\.(com|net)$|(^|\.)bsky\.app$/;
const SHOPS = /(^|\.)(amazon\.[a-z.]+|ebay\.[a-z.]+|walmart\.com|target\.com|etsy\.com)$/;

// The tile for the page you're on.
export function placeOf(url, stakes = {}) {
  if (/^(chrome|brave):\/\/new-?tab|\/newtab\/newtab\.html/.test(url ?? '')) return 'newtab';
  if (!/^https?:/.test(url ?? '')) return 'every';
  const { hostname, pathname, search } = new URL(url);
  if (SEARCH.test(hostname + pathname + search)) return 'search';
  // Prime Video lives inside Amazon's shop.
  if (SHOPS.test(hostname) && !/^\/(-\/\w+\/)?gp\/video\b/.test(pathname)) return 'shops';
  if (platformFor(hostname) || /(^|\.)netflix\.com$/.test(hostname)) return 'streaming';
  if (stakes.payment) return 'shops';
  if (stakes.password || stakes.otp || stakes.seed) return 'logins';
  if (FEEDS.test(hostname)) return 'feeds';
  if (/(^|\.)nytimes\.com$/.test(hostname) || newsroomOf(hostname)) return 'news';
  return 'every';
}
