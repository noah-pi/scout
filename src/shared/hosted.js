// Hosted checkout pages and the merchant name they show. Kept apart from
// payee.js so the page script doesn't carry the Public Suffix List. Pure.

// Hosted checkout pages, and how to read the business name on each.
export const HOSTED = [
  { name: 'Stripe', host: /^(checkout|buy|pay)\.stripe\.com$/i },
  { name: 'PayPal', host: /^(www\.)?paypal\.com$/i, path: /^\/(checkoutnow|webapps\/hermes|checkout|pay|invoice|ncp\/payment)/i },
  { name: 'Square', host: /^(checkout\.square\.site|square\.link|checkout\.squareup\.com)$/i },
  { name: 'Shopify', host: /^(checkout\.shopify\.com|shop\.app|pay\.shopify\.com)$/i },
  { name: 'Mollie', host: /^(www\.)?mollie\.com$/i, path: /^\/(checkout|paymentscreen)/i },
  { name: 'Lemon Squeezy', host: /\.lemonsqueezy\.com$/i, path: /^\/(checkout|buy)/i },
  { name: 'Paddle', host: /^(buy|checkout|sandbox-checkout)\.paddle\.com$/i },
  { name: 'Gumroad', host: /\.gumroad\.com$/i },
];

export function hostedCheckout(url) {
  try {
    const u = new URL(url);
    return HOSTED.find((h) => h.host.test(u.hostname) && (!h.path || h.path.test(u.pathname)))?.name ?? null;
  } catch {
    return null;
  }
}

// Phrases on hosted pages that carry the merchant's name.
const RETURN_TO = /(?:cancel and )?return to\s+(.{2,60}?)(?:'s (?:store|site|shop))?\s*$|zurück zu\s+(.{2,60})$|retour (?:à|chez)\s+(.{2,60})$|volver a\s+(.{2,60})$|torna a\s+(.{2,60})$|back to\s+(.{2,60})$/i;
export function nameFromPhrase(text) {
  const m = String(text ?? '').replace(/\s+/g, ' ').trim().match(RETURN_TO);
  return m ? m.slice(1).find(Boolean)?.trim() ?? null : null;
}
