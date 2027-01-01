import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deskFor, numbersFor, todayFor, weekFor } from '../src/shared/desk.js';
import { impostorRuns, swapLine } from '../src/shared/impostor.js';
import { ICONS, TOOLS, TOOL_GROUPS } from '../src/shared/tools.js';

const now = Date.parse('2026-12-28T12:00:00Z');
const base = { host: 'a.example', level: 'quiet', flags: [], trackers: {}, stakes: {}, fingerprinting: [] };
const on = (tab, more = {}) => deskFor({ tab: { ...base, ...tab }, url: 'https://a.example/x', now, ...more });
const marked = (host, target) => impostorRuns(host, target).filter((r) => r.off).map((r) => r.text);

test('a quiet page says so, and claims nothing it didn’t check', () => {
  assert.equal(on({}).head, 'Nobody followed you in.');
  assert.match(on({}).body, /No trackers and no warnings/);
  // A page with a blocked tracker never reads as having none.
  const tracked = on({ trackers: { x: { company: 'Google', blocked: 3 } } });
  assert.equal(tracked.head, 'Three trackers, turned away.');
  assert.equal(tracked.body, 'Scout blocked three trackers, from Google.');
  // Nor does one where Chrome counted a block Scout couldn't name.
  assert.equal(on({}, { blocked: 2 }).head, 'Two trackers, turned away.');
  assert.match(on({ stakes: { password: true } }).body, /^It asks for a password/);
});

test('each finding gets its own line, with the fact in it', () => {
  const guard = (g) => ({ guard: g });
  assert.equal(on(guard({ dates: { published: Date.parse('2021-03-03') } }), { facts: { article: true } }).head, 'Five years old, and still dressed as news.');
  assert.equal(on(guard({ dates: { published: Date.parse('2026-01-03') } }), { facts: { article: true } }).head, 'Nobody followed you in.');
  assert.equal(on({ recipe: { name: 'Beans', above: 1912 } }).head, 'The recipe was 1,900 words down.');
  assert.match(on({ recipe: { name: 'Beans', above: 0 } }, { recipes: false }).body, /can put it on top/);
  assert.equal(on({ calm: { hidden: { sponsored: 9 } } }).head, 'Nine listings paid to stand in front.');
  assert.equal(on({ calm: { hidden: { sponsored: 1 } } }).head, 'One listing paid to stand in front.');
  assert.equal(on({ calm: { hidden: {}, aiFolded: 1 } }).head, 'One post admits a machine made it.');
  assert.equal(on({ rescue: { copy: { at: '2019-05-09T12:00:00Z' } } }).body, 'The Internet Archive last saved it on May 9, 2019.');
  const scores = { url: 'https://a.example/x', title: 'Harbor', rt: '91%', metacritic: '', indiewire: 'B+' };
  assert.deepEqual([on({ scores }).head, on({ scores }).body], ['The critics liked it.', 'Harbor: 91% on Rotten Tomatoes and B+ from IndieWire.']);
  // Said about another address in the same tab, it's old news.
  assert.equal(on({ scores: { ...scores, url: 'https://a.example/other' } }).head, 'Nobody followed you in.');
});

test('a warning takes over the desk, and only a warning does', () => {
  const soft = { kind: 'young-domain', severity: 'soft', text: 'x' };
  const fake = { kind: 'lookalike:confusable', severity: 'hard', target: 'paypal.com', text: 'x' };
  const stop = on({ level: 'stop', flags: [soft, fake] });
  assert.deepEqual([stop.tone, stop.head], ['stop', 'This isn’t paypal.com.']);
  assert.equal(on({ level: 'note', flags: [soft], registeredAt: '2026-12-09T12:00:00Z' }).tone, 'warn');
  assert.equal(on({ level: 'quiet', trusted: true, flags: [fake] }).head, 'You vouched for this one.');
  assert.equal(on({ level: 'quiet', flags: [soft] }).tone, '');
});

test('where Chrome keeps extensions out, Scout says so', () => {
  assert.equal(deskFor({ url: 'chrome://extensions/' }).head, 'Chrome won’t let Scout in here.');
});

test('the four numbers say what happened, and how the cookie banner went', () => {
  const n = numbersFor({ tab: { ...base, ads: 1, trackers: { x: { company: 'Google', blocked: 3 } }, consent: { cmp: 'OneTrust' } }, blocked: 5, sent: 2 });
  assert.deepEqual(n, { trackers: ['5', 'trackers'], ads: ['1', 'ad'], cookies: ['No', 'to cookies'], sent: ['2', 'sent out'] });
  assert.deepEqual(numbersFor({ tab: base }).cookies, ['None', 'cookie banner']);
  assert.deepEqual(numbersFor({ tab: { ...base, consent: { cmp: 'x', failed: true } } }).cookies, ['Still up', 'cookie banner']);
});

test('the week adds up, newest day last', () => {
  const w = weekFor({ '2026-12-28': { blocked: { trackers: 1200, ads: 4 } }, '2026-12-22': { blocked: { trackers: 1 } }, '2026-12-01': { blocked: { trackers: 99 } } }, now);
  assert.equal(w.head, '1,205 trackers and ads stopped in seven days.');
  assert.deepEqual([w.days.length, w.days[0].n, w.days.at(-1)], [7, 1, { day: 'Mon', n: 1204 }]);
});

test('every tool has a group, an icon and a line, and says who it asks', () => {
  const groups = new Set(TOOL_GROUPS.map(([k]) => k));
  for (const t of TOOLS) {
    assert.ok(groups.has(t.group) && ICONS[t.icon] && t.about, t.id);
    assert.equal(Boolean(t.sends.to), t.sends.kind !== 'local', t.id);
  }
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
