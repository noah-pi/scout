// What Scout says about a page, and what it suggests doing there. Pure: the
// panel passes in what Scout already found, and every line here states one of
// those findings. A line may be dry; it may not claim more than was seen.
import { ageInDays } from './tripwire.js';

const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
export const say = (n) => WORDS[n] ?? n.toLocaleString('en-US');
export const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const count = (n, one, many = `${one}s`) => `${say(n)} ${n === 1 ? one : many}`;
const list = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
const day = (at) => new Date(at).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
const YEAR = 365.25 * 86_400_000;

// Each drawer, in a line.
export const DRAWERS = {
  capture: ['Capture', 'Your screen, your tab, or fifty tabs at once.'],
  understand: ['Understand', 'What is this, and who says so?'],
  keep: ['Keep', 'The web forgets. These don’t.'],
  fix: ['Fix', 'The page, minus what annoys you.'],
  design: ['Design', 'Somebody chose that color.'],
};

// A suggestion as the desk says it: shorter than the tool's own name where
// that name leans on the list around it.
export const SEAT = {
  investigate: 'Ask Claude',
  'page-check': 'Check every image',
  'fine-print': 'Read the fine print',
  'outlet-lookup': 'Who runs this?',
  'archive-open': 'See the saved copies',
  'transcript-open': 'Read the transcript',
  'free-copy': 'Find a free copy',
  'tech-scan': 'What it’s built with',
  'video-save': 'Save the video',
  'grab-open': 'Grab the table',
  'cite-open': 'Cite it',
  evidence: 'Save evidence',
  'cap-pdf': 'Save as PDF',
  xray: 'Mark Scout’s changes',
  'zap-open': 'Zap an element',
  'clean-copy': 'Copy a clean link',
  'show-recipe': 'Show the recipe',
  'font-find': 'Find a font',
  'color-pick': 'Pick a color',
};

const asksFor = (stakes = {}) =>
  Object.entries({ password: 'a password', payment: 'card details', otp: 'a one-time code', seed: 'a recovery phrase' })
    .filter(([k]) => stakes[k])
    .map(([, v]) => v);

// ---- Warnings ---------------------------------------------------------------
// The headline for the gravest thing found. The reasons themselves are listed
// under it, word for word.
function warning(tab, flags) {
  const f = (test) => flags.find((x) => test.test(x.kind));
  const lookalike = flags.find((x) => /^lookalike:/.test(x.kind) && x.severity === 'hard');
  const age = tab.registeredAt ? ageInDays(tab.registeredAt) : null;
  if (f(/^clipboard-command/)) return 'This page tried to hand you a command.';
  if (f(/^address-swap/)) return 'That isn’t the address you copied.';
  if (f(/^seed-phrase/)) return 'No honest site asks for that.';
  if (f(/^wallet/)) return 'This one is after your wallet.';
  if (f(/^skimmer:/)) return 'Something here is after your card.';
  if (lookalike?.target) return `This isn’t ${lookalike.target}.`;
  if (lookalike) return 'This address is an impostor.';
  if (f(/^brand-mention/)?.target) return `It says ${f(/^brand-mention/).target}. The address disagrees.`;
  if (f(/likely_scam$/)) return 'Claude smells a scam.';
  if (f(/^new-domain|^young-domain/) && age !== null) return `This site is ${age < 1 ? 'less than a day' : `${say(age)} ${age === 1 ? 'day' : 'days'}`} old.`;
  if (f(/^fake-shop/)) return 'This shop has the usual symptoms.';
  if (f(/^form-elsewhere/)) return 'What you type goes somewhere else.';
  if (f(/^session-replay/)) return 'This page writes down what you type.';
  return tab.level === 'stop' ? 'Stop and check.' : 'Worth a second look.';
}

const READS = { canvas: 'how this computer draws', webgl: 'its graphics card', audio: 'how it makes sound', fonts: 'its fonts' };

// ---- Everything else --------------------------------------------------------
function kept(tab) {
  const companies = Object.entries((tab.trackers ? Object.values(tab.trackers) : []).reduce((all, t) => ((all[t.company] = (all[t.company] ?? 0) + t.blocked), all), {}))
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1]);
  return { trackers: companies.reduce((n, [, c]) => n + c, 0), names: companies.map(([name]) => name), ads: tab.ads ?? 0 };
}

// What the dial counts: the same trackers and ads Scout's line counts.
export const stoppedOn = (tab) => {
  const { trackers, ads } = kept(tab);
  return trackers + ads;
};

// "Scout blocked four trackers, from Google, Meta and two others."
function blockedLine({ trackers, names, ads }) {
  if (!trackers && !ads) return '';
  const others = names.length - 2;
  const from = names.length ? `, from ${others > 1 ? `${names.slice(0, 2).join(', ')} and ${say(others)} others` : list(names.slice(0, 3))}` : '';
  if (!trackers) return `Scout blocked ${count(ads, 'ad')}.`;
  return `Scout blocked ${count(trackers, 'tracker')}${from}${ads ? `, and ${count(ads, 'ad')}` : ''}.`;
}

function finding(tab, facts, { now, url, recipes }) {
  const calm = tab.calm?.hidden ?? {};
  const g = tab.guard ?? {};
  const did = kept(tab);
  const blocked = blockedLine(did);
  const published = g.dates?.published;
  const years = published ? Math.floor((now - published) / YEAR) : 0;
  const paid = calm.sponsored ?? 0;
  const ads = calm.googleAds ?? 0;
  const feed = calm.feedAds ?? 0;
  const ai = tab.calm?.aiFolded ?? 0;

  if (tab.rescue) return ['The page is gone. A copy got out.', `The Internet Archive last saved it on ${day(tab.rescue.copy.at)}.`];
  if (tab.recipe) {
    const { above = 0 } = tab.recipe;
    const head = above >= 150 ? `The recipe was ${say(Math.round(above / 50) * 50)} words down.` : 'There’s a recipe in here.';
    return [head, recipes ? 'Scout put it on top. Close it and the rest of the page is where you’d expect.' : 'Scout can put it on top.'];
  }
  if (tab.skipped?.seconds >= 1 && tab.skipped.url === url) return [`You missed ${say(Math.round(tab.skipped.seconds))} seconds of sponsorship.`, 'Scout skipped it. Undo is in the player for a few seconds each time.'];
  if (tab.scores && tab.scores.url === url) {
    const { rt, metacritic, indiewire, title } = tab.scores;
    const n = parseInt(rt ?? metacritic, 10);
    const head = Number.isNaN(n) ? 'IndieWire has graded this one.' : n >= 75 ? 'The critics liked it.' : n >= 50 ? 'The critics couldn’t agree.' : 'The critics were unkind.';
    return [head, `${title}: ${list([rt && `${rt} on Rotten Tomatoes`, metacritic && `${metacritic} on Metacritic`, indiewire && `${indiewire} from IndieWire`].filter(Boolean))}.`];
  }
  if (paid) return [`${cap(count(paid, 'listing'))} paid to stand in front.`, `Scout moved ${paid === 1 ? 'it' : 'them'} out of the way. The rest are in the store’s own order, which is another kind of opinion.`];
  if (ads) return [`${cap(count(ads, 'result'))} paid to be first.`, `Scout folded ${ads === 1 ? 'it' : 'them'}.`];
  if (ai) return [`${cap(count(ai, 'post'))} ${ai === 1 ? 'admits' : 'admit'} a machine made ${ai === 1 ? 'it' : 'them'}.`, 'Scout folded what the site itself labels. Anything that kept quiet is still in here with you.'];
  if (feed) return [`${cap(count(feed, 'post'))} in here ${feed === 1 ? 'was an ad' : 'were ads'}.`, `Scout took ${feed === 1 ? 'it' : 'them'} out.`];
  if (years >= 2 && facts?.article) return [`${cap(say(years))} years old, and still dressed as news.`, [`Published ${day(published)}.`, blocked].filter(Boolean).join(' ')];
  if (g.email?.messages) return [`${cap(count(g.email.messages, 'email'))} here ${g.email.messages === 1 ? 'reports' : 'report'} back.`, `${g.email.names?.length ? `${list(g.email.names.slice(0, 3))} would` : 'The sender would'} know when you open ${g.email.messages === 1 ? 'it' : 'them'}.`];
  if (g.replay?.length && g.replayBlocked) return ['It wanted a recording of your visit.', `${list(g.replay)} ${g.replay.length === 1 ? 'keeps' : 'keep'} clicks and typing for replay. Scout blocked ${g.replay.length === 1 ? 'it' : 'them'}.`];
  if (facts?.doi) return ['There may be a free copy of this.', 'Scout can ask OpenAlex, which gets the paper’s ID number and nothing else about the page.'];
  if (g.affiliates?.total >= 5) return [`${cap(count(g.affiliates.total, 'link'))} here ${g.affiliates.total === 1 ? 'pays' : 'pay'} the site.`, ['If you buy, it earns.', blocked].filter(Boolean).join(' ')];
  if (did.trackers >= 20) return [`${cap(say(did.trackers))} trackers, for one page.`, blocked];
  if (did.trackers) return [did.trackers === 1 ? 'You were followed in.' : `${cap(say(did.trackers))} trackers followed you in.`, blocked.replace(/^Scout blocked/, 'Scout stopped')];
  if (tab.fingerprinting?.length) return ['This page took your fingerprints.', `It read ${list(tab.fingerprinting.map((k) => READS[k] ?? k))}, which helps tell this browser from others.`];
  if (tab.slopHidden) return [`${cap(count(tab.slopHidden, 'result'))} came from AI-heavy sites.`, `Scout folded ${tab.slopHidden === 1 ? 'it' : 'them'}.`];
  if (did.ads) return [`${cap(count(did.ads, 'ad'))} didn’t make it in.`, blocked];
  const asks = asksFor(tab.stakes);
  return ['Nothing to report.', asks.length ? `It asks for ${list(asks)}, and Scout has no quarrel with the address.` : 'No trackers and no warnings. A page with manners.'];
}

// ---- The desk ---------------------------------------------------------------
// url: the tab's real address. facts: what the page holds (content/chips.js).
// Returns { tone: '' | 'warn' | 'stop', head, body, seats, capture }.
export function deskFor({ tab = {}, url = '', facts = null, paused = false, peeking = false, hasKey = false, recipes = true, now = Date.now() }) {
  const none = { understand: '', keep: '', fix: '', design: '' };
  if (!/^(https?|file):/.test(url)) {
    const blank = !url || /^(about:blank|chrome:\/\/(newtab|new-tab-page))/.test(url);
    return { tone: '', capture: 'cap-screen', seats: { ...none, design: 'color-pick' }, head: blank ? 'A clean page. Savor it.' : 'Chrome won’t let Scout in here.', body: blank ? 'Scout looks a page over once there’s a page.' : 'Extensions can’t read or draw on this kind of page. Scout can still capture a window.' };
  }
  const flags = (tab.trusted ? (tab.flags ?? []).filter((f) => f.pierceTrust) : tab.flags ?? []).filter((f) => f.severity !== 'info');
  const level = tab.level === 'stop' || tab.level === 'note' ? tab.level : 'quiet';
  if (level !== 'quiet' && flags.length) {
    const ask = hasKey ? 'investigate' : 'tech-scan';
    const stop = level === 'stop';
    return {
      tone: stop ? 'stop' : 'warn',
      capture: 'cap-area',
      head: warning(tab, flags),
      body: stop ? 'Don’t type anything here until you’ve read why.' : '',
      seats: { understand: ask, keep: 'evidence', fix: stop ? '' : 'clean-copy', design: stop ? '' : 'font-find' },
    };
  }

  const { ads } = kept(tab);
  const changed = kept(tab).trackers || ads || Object.keys(tab.calm?.hidden ?? {}).length || tab.calm?.folded || tab.calm?.aiFolded;
  const video = facts?.video;
  const feed = Boolean(tab.calm?.aiFolded || tab.calm?.hidden?.feedAds || tab.origin?.length);
  const shop = Boolean(tab.calm?.hidden?.sponsored);
  const seats = {
    understand: tab.rescue ? 'archive-open' : facts?.doi ? 'free-copy' : video ? 'transcript-open' : feed || shop ? 'page-check' : facts?.article ? 'outlet-lookup' : 'tech-scan',
    keep: facts?.tables ? 'grab-open' : video ? 'video-save' : tab.recipe ? 'cap-pdf' : facts?.article || facts?.doi ? 'cite-open' : 'evidence',
    fix: tab.recipe ? 'show-recipe' : /[?&](utm_|fbclid|gclid|mc_|igsh|si=)/.test(url) ? 'clean-copy' : changed ? 'xray' : 'zap-open',
    design: video || shop || feed ? 'color-pick' : 'font-find',
  };
  const out = (head, body) => ({ tone: '', capture: 'cap-area', head, body, seats });
  if (/^file:/.test(url)) return { ...out('This one is on your own computer.', 'It has no address to check. Everything else still works.'), seats: { ...seats, understand: '', keep: 'cap-pdf', fix: '' } };
  if (peeking) return out('Scout has stepped outside.', 'This is the page as it comes. Scout returns in five minutes, or when you call.');
  if (paused) return out('Scout is sitting this one out.', 'You paused blocking here. Scam checks still run.');
  if (tab.trusted) return out('You vouched for this one.', 'Warnings are off here because you trust it. Blocking still runs.');
  return out(...finding(tab, facts, { now, url, recipes }));
}

// ---- Looking back -----------------------------------------------------------
export function todayFor({ activity = [], receipts = [], now = Date.now() }) {
  const today = (r) => new Date(r.at).toDateString() === new Date(now).toDateString();
  const name = new Date(now).toLocaleDateString('en-US', { weekday: 'long' });
  const bad = activity.filter((a) => today(a) && a.tone === 'bad');
  const sites = new Set(receipts.filter((r) => today(r) && !r.dryRun).map((r) => (/^claude/i.test(r.service) ? 'Claude' : r.service)));
  const hosts = [...new Set(bad.map((a) => a.host).filter(Boolean))];
  const head = !bad.length ? `A quiet ${name}.` : hosts.length === 1 ? `A quiet ${name}, apart from ${hosts[0]}.` : `${cap(count(bad.length, 'warning'))} this ${name}.`;
  const contacted = sites.size ? `Scout contacted ${count(sites.size, 'outside service')}.` : 'Scout contacted no one.';
  return { head, body: `${bad.length ? `${cap(count(bad.length, 'warning'))}. ` : ''}${contacted}` };
}

export const MODE_SAYS = {
  quiet: ['Scout is holding its tongue.', 'Only to stop you from harm'],
  balanced: ['Scout speaks when it matters.', 'When something matters'],
  watchful: ['Scout is narrating.', 'On every site, with a count'],
};
