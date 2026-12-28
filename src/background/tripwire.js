// Turns a page's host into flags. Local checks run on every navigation; the
// domain-age lookup leaves the browser, so it only runs once the page asks for
// a password or a card.
import { findLookalike, hasPunycode, registrableDomain, registeredAt, ageInDays } from '../shared/tripwire.js';
import { addReceipt, answerReceipt, cached } from './store.js';
import { protectedDomains } from './memory.js';

const WEEK = 7 * 86_400_000;
const HARD_LOOKALIKES = new Set(['confusable', 'typo', 'brand-in-subdomain', 'brand-in-name']);

export async function localFlags(host) {
  const flags = [];
  const lookalike = findLookalike(host, await protectedDomains());
  if (lookalike) {
    const hard = HARD_LOOKALIKES.has(lookalike.kind);
    flags.push({
      kind: `lookalike:${lookalike.kind}`,
      severity: hard ? 'hard' : 'soft',
      target: lookalike.target,
      text: hard
        ? `The address imitates ${lookalike.target}${{ confusable: ' with look-alike letters', typo: ', one letter off' }[lookalike.kind] ?? ''}.`
        : `The address is ${lookalike.target} with a different ending.`,
    });
  }
  if (hasPunycode(host)) {
    flags.push({ kind: 'punycode', severity: 'soft', text: 'The address uses letters from another alphabet that can pass for Latin ones.' });
  }
  return flags;
}

export async function registrationOf(host) {
  const domain = registrableDomain(host);
  return cached(`rdap:${domain}`, WEEK, async () => {
    await addReceipt({ service: 'rdap.org', sent: domain, reason: 'Checked how old this site is' });
    let at = null;
    try {
      const res = await fetch(`https://rdap.org/domain/${encodeURIComponent(domain)}`);
      if (res.ok) at = registeredAt(await res.json());
    } catch {}
    await answerReceipt('rdap.org', domain, ageLine(at));
    return at;
  });
}

// The answer, in the receipt: how long this address has been registered.
export function ageLine(registered) {
  if (!registered) return 'Looked up the site’s age: no answer';
  const days = ageInDays(registered);
  if (days < 60) return `Site registered ${days} ${days === 1 ? 'day' : 'days'} ago`;
  if (days < 730) return `Site registered ${Math.round(days / 30.4)} months ago`;
  return `Site registered ${Math.floor(days / 365.25)} years ago`;
}

export function ageFlags(registered) {
  if (!registered) return [];
  const days = ageInDays(registered);
  if (days < 30) return [{ kind: 'new-domain', severity: 'hard', text: `This site’s address was registered ${days} days ago.` }];
  if (days < 180) return [{ kind: 'young-domain', severity: 'soft', text: `This site’s address was registered ${days} days ago.` }];
  return [];
}
