// Who gets paid. A fake or replica shop can copy a brand's look, its return
// policy and its payment logos, but its card payments have to land in a
// processor account that belongs to somebody. Replica sellers route payment
// through a bland "shield" business whose account was approved for something
// else (the trade calls it payment cloaking; card networks call it
// transaction laundering). Hosted checkout pages show that business's name.
// Scout compares it with the shop you came from. Pure.
import { registrableDomain as rd } from './tripwire.js';

const registrableDomain = (host) => (host ? rd(String(host)) : '');

import { HOSTED, hostedCheckout, nameFromPhrase } from './hosted.js';

export { HOSTED, hostedCheckout, nameFromPhrase };

const GENERIC = new Set(['stripe', 'paypal', 'checkout', 'secure', 'payment', 'payments', 'pay', 'order', 'orders', 'cart', 'basket', 'subscribe', 'subscription', 'invoice', 'shop', 'store', 'online', 'official', 'the', 'and', 'for', 'with', 'your', 'inc', 'llc', 'ltd', 'limited', 'gmbh', 'corp', 'corporation', 'company', 'co', 'sarl', 'sas', 'srl', 'bv', 'pty', 'plc', 'ag', 'oy', 'ab', 'kg', 'ug', 'sl', 'sa', 'spa', 'group', 'holdings', 'trading', 'international', 'global', 'shopify', 'square', 'complete', 'purchase', 'buy', 'now', 'log', 'in', 'sign']);

const fold = (s) => String(s ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
export function nameTokens(name) {
  return fold(name).split(/[^a-z0-9]+/).filter((t) => t.length >= 3 && !GENERIC.has(t) && !/^\d+$/.test(t));
}
const squash = (s) => fold(s).replace(/[^a-z0-9]/g, '');

// The domain's own name, without its public suffix: "dr-martens-outlet.ie" → "drmartensoutlet".
export function domainLabel(host) {
  const domain = registrableDomain(host);
  return squash(domain.split('.')[0]);
}

// True when the payee plausibly is the shop: a name token appears in the
// shop's domain or shown brand, or the domain's name appears in the payee.
export function payeeMatches(payee, { host, brand } = {}) {
  const tokens = nameTokens(payee);
  if (!tokens.length) return null; // nothing to judge
  const label = domainLabel(host);
  const brandSquash = squash(brand);
  const brandTokens = new Set(nameTokens(brand));
  const payeeSquash = squash(payee);
  if (label.length >= 3 && payeeSquash.includes(label)) return true;
  if (brandSquash.length >= 3 && payeeSquash.includes(brandSquash)) return true;
  for (const t of tokens) {
    if (t.length >= 4 && label.includes(t)) return true;
    if (brandTokens.has(t)) return true;
    if (t.length >= 4 && brandSquash.includes(t)) return true;
  }
  return false;
}

// shop: { host, brand, at, signs } the last shop page this tab showed
// checkout: { provider, payee, host }
export function payeeFlags(shop, checkout, now = Date.now()) {
  if (!shop?.host || !checkout?.payee) return [];
  if (now - (shop.at ?? 0) > 60 * 60_000) return [];
  if (registrableDomain(shop.host) === registrableDomain(checkout.host)) return [];
  const match = payeeMatches(checkout.payee, shop);
  if (match !== false) return [];
  const shown = shop.brand || registrableDomain(shop.host);
  return [{
    kind: 'payee-mismatch',
    severity: (shop.signs ?? 0) > 0 ? 'hard' : 'soft',
    text: `You came from ${shown}, but this ${checkout.provider} checkout pays "${checkout.payee}". Replica and fake shops collect payment through an unrelated business. If you don't recognize the name, don't pay.`,
  }];
}

// A checkout that hops from the shop to an unrelated site that isn't a
// payment provider, then asks for a card.
export function hopFlags(shop, page, now = Date.now()) {
  if (!shop?.host || !page?.host || !page.payment) return [];
  if (now - (shop.at ?? 0) > 30 * 60_000) return [];
  const from = registrableDomain(shop.host);
  const to = registrableDomain(page.host);
  if (!from || !to || from === to || hostedCheckout(`https://${page.host}/`) || page.processor) return [];
  if (payeeMatches(to.split('.')[0], shop) === true) return [];
  return [{
    kind: 'checkout-hop',
    severity: (shop.signs ?? 0) > 0 || (page.ageDays ?? Infinity) < 180 ? 'hard' : 'soft',
    text: `You came here from the shop ${from}, and now ${to} is asking for your card. A checkout on an unrelated site is how replica shops hide who's being paid.${page.ageDays != null && page.ageDays < 180 ? ` ${to} is ${page.ageDays} days old.` : ''}`,
  }];
}
