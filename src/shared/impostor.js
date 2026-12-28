// Which characters of a look-alike address give it away. Pure: used by the
// panel's stop screen and by the cover over a fake login.
import { registrableDomain, skeleton } from './tripwire.js';

// The characters of `word` left over once it's lined up with `real`.
function leftovers(word, real) {
  const n = word.length;
  const m = real.length;
  const len = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) len[i][j] = word[i] === real[j] ? len[i + 1][j + 1] + 1 : Math.max(len[i + 1][j], len[i][j + 1]);
  const off = new Array(n).fill(false);
  for (let i = 0, j = 0; i < n; ) {
    if (j < m && word[i] === real[j]) i++, j++;
    else if (j < m && len[i][j + 1] >= len[i + 1][j]) j++;
    else off[i++] = true;
  }
  return off;
}

// host as runs of { text, off }, off where it departs from the real address.
export function impostorRuns(host, target) {
  const real = target.split('.')[0];
  const domain = registrableDomain(host);
  const start = host.length - domain.length;
  const name = domain.split('.')[0];
  const off = new Array(host.length).fill(false);
  const parts = name.split('-');
  let at = start;
  let found = false;
  for (const part of parts) {
    // Only one part imitates the name; the rest is dressing.
    if (!found && (part === real || skeleton(part) === skeleton(real) || parts.length === 1)) {
      found = host.slice(0, start).split(/[.-]/).includes(real) ? false : true;
      if (found) leftovers(part, real).forEach((x, i) => (off[at + i] = x));
    }
    at += part.length + 1;
  }
  // The real name out in front, or in full with something added: what gives
  // it away is the address it's really on.
  if (!off.some(Boolean)) for (let i = start; i < host.length; i++) off[i] = true;
  const runs = [];
  [...host].forEach((c, i) => (runs.at(-1)?.off === off[i] ? (runs.at(-1).text += c) : runs.push({ text: c, off: off[i] })));
  return runs;
}

// "That’s the number 1 where the l should be.", when one swap explains it.
const SWAPS = [['rn', 'm', 'an r and an n'], ['vv', 'w', 'two v’s'], ['1', 'l', 'the number 1'], ['0', 'o', 'a zero'], ['5', 's', 'the number 5']];
export function swapLine(host, target) {
  const real = target.split('.')[0];
  for (const part of registrableDomain(host).split('.')[0].split('-')) {
    if (part === real || skeleton(part) !== skeleton(real)) continue;
    for (const [fake, letter, said] of SWAPS) if (part.replaceAll(fake, letter) === real) return `That’s ${said} where the ${letter} should be.`;
  }
  return '';
}
