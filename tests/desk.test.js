import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DRAWERS, SEAT, deskFor, stoppedOn, todayFor } from '../src/shared/desk.js';
import { impostorRuns, swapLine } from '../src/shared/impostor.js';
import { TOOLS } from '../src/shared/tools.js';

const now = Date.parse('2026-12-28T12:00:00Z');
const base = { host: 'a.example', level: 'quiet', flags: [], trackers: {}, stakes: {}, fingerprinting: [] };
const on = (tab, more = {}) => deskFor({ tab: { ...base, ...tab }, url: 'https://a.example/x', now, ...more });
const marked = (host, target) => impostorRuns(host, target).filter((r) => r.off).map((r) => r.text);

test('the dial counts what Scout’s line counts', () => {
  assert.equal(stoppedOn({}), 0);
  assert.equal(stoppedOn({ trackers: { a: { company: 'A', blocked: 2 }, b: { company: 'B', blocked: 0 }, c: { company: 'A', blocked: 3 } }, ads: 4 }), 9);
});

test('a quiet page says so, and claims nothing it didn’t check', () => {
  assert.equal(on({}).head, 'Nothing to report.');
  assert.match(on({}).body, /No trackers and no warnings/);
  // A page with a blocked tracker never reads as having none.
  const tracked = on({ trackers: { x: { company: 'Google', blocked: 3 } } });
  assert.equal(tracked.head, 'Three trackers followed you in.');
  assert.equal(tracked.body, 'Scout stopped three trackers, from Google.');
  assert.match(on({ stakes: { password: true } }).body, /^It asks for a password/);
});

test('each finding gets its own line, with the fact in it', () => {
  const guard = (g) => ({ guard: g });
  assert.equal(on(guard({ dates: { published: Date.parse('2021-03-03') } }), { facts: { article: true } }).head, 'Five years old, and still dressed as news.');
  assert.equal(on(guard({ dates: { published: Date.parse('2026-01-03') } }), { facts: { article: true } }).head, 'Nothing to report.');
  assert.equal(on({ recipe: { name: 'Beans', above: 1912 } }).head, 'The recipe was 1,900 words down.');
  assert.match(on({ recipe: { name: 'Beans', above: 0 } }, { recipes: false }).body, /can put it on top/);
  assert.equal(on({ calm: { hidden: { sponsored: 9 } } }).head, 'Nine listings paid to stand in front.');
  assert.equal(on({ calm: { hidden: { sponsored: 1 } } }).head, 'One listing paid to stand in front.');
  assert.equal(on({ calm: { hidden: {}, aiFolded: 1 } }).head, 'One post admits a machine made it.');
  assert.equal(on({ rescue: { copy: { at: '2019-05-09T12:00:00Z' } } }).body, 'The Internet Archive last saved it on May 9, 2019.');
  const scores = { url: 'https://a.example/x', title: 'Harbor', rt: '91%', metacritic: '', indiewire: 'B+' };
  assert.deepEqual([on({ scores }).head, on({ scores }).body], ['The critics liked it.', 'Harbor: 91% on Rotten Tomatoes and B+ from IndieWire.']);
  // Said about another address in the same tab, it's old news.
  assert.equal(on({ scores: { ...scores, url: 'https://a.example/other' } }).head, 'Nothing to report.');
});

test('a warning takes over the desk, and only a warning does', () => {
  const soft = { kind: 'young-domain', severity: 'soft', text: 'x' };
  const fake = { kind: 'lookalike:confusable', severity: 'hard', target: 'paypal.com', text: 'x' };
  const stop = on({ level: 'stop', flags: [soft, fake] }, { hasKey: true });
  assert.deepEqual([stop.tone, stop.head, stop.seats.understand, stop.seats.fix], ['stop', 'This isn’t paypal.com.', 'investigate', '']);
  assert.equal(on({ level: 'stop', flags: [fake] }).seats.understand, 'tech-scan', 'no Claude without a key');
  assert.equal(on({ level: 'note', flags: [soft], registeredAt: '2026-12-09T12:00:00Z' }).tone, 'warn');
  assert.equal(on({ level: 'quiet', trusted: true, flags: [fake] }).head, 'You vouched for this one.');
  assert.equal(on({ level: 'quiet', flags: [soft] }).tone, '');
});

test('where Chrome keeps extensions out, Capture takes a window', () => {
  const d = deskFor({ url: 'chrome://extensions/' });
  assert.deepEqual([d.capture, d.head, d.seats.keep], ['cap-screen', 'Chrome won’t let Scout in here.', '']);
});

test('every suggestion is a real tool with words for its tile', () => {
  const ids = new Set([...TOOLS.map((t) => t.id), 'show-recipe']);
  for (const id of Object.keys(SEAT)) assert.ok(ids.has(id), id);
  const cases = [on({}), on({ recipe: {} }), on({}, { facts: { video: true } }), on({}, { facts: { doi: '10.1/x' } }), on({}, { facts: { article: true, tables: 1 } }), on({ rescue: { copy: { at: now } } }), on({ calm: { hidden: { feedAds: 2 } } })];
  for (const c of cases) for (const [seat, id] of Object.entries(c.seats)) assert.ok(DRAWERS[seat] && SEAT[id], `${seat}: ${id}`);
});

test('Today counts warnings and who was contacted', () => {
  assert.deepEqual(todayFor({ now }), { head: 'A quiet Monday.', body: 'Scout contacted no one.' });
  const bad = { at: now, tone: 'bad', host: 'paypa1.example' };
  const receipts = [{ at: now, service: 'rdap.org' }, { at: now, service: 'claude (x)' }, { at: now, service: 'rdap.org' }, { at: now - 3 * 86_400_000, service: 'old.example' }];
  assert.deepEqual(todayFor({ activity: [bad], receipts, now }), { head: 'A quiet Monday, apart from paypa1.example.', body: 'One warning. Scout contacted two outside services.' });
});

test('the letters that give an address away', () => {
  assert.deepEqual(marked('paypa1-secure.com', 'paypal.com'), ['1']);
  assert.deepEqual(marked('www.rnicrosoft.com', 'microsoft.com'), ['rn']);
  assert.deepEqual(marked('payypal.com', 'paypal.com'), ['y']);
  // The name is spelled right, so the address it's really on is what to see.
  assert.deepEqual(marked('paypal.evil.net', 'paypal.com'), ['evil.net']);
  assert.deepEqual(marked('paypal-login.com', 'paypal.com'), ['paypal-login.com']);
  assert.equal(swapLine('paypa1-secure.com', 'paypal.com'), 'That’s the number 1 where the l should be.');
  assert.equal(swapLine('rnicrosoft.com', 'microsoft.com'), 'That’s an r and an n where the m should be.');
  assert.equal(swapLine('paypal-login.com', 'paypal.com'), '');
});
