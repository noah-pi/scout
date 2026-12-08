// Checkout integrity: signs that a shop's checkout page has been hijacked.
// Guardio's "CartJacked" scan (Nov 2026) found about 1 in 195 online shops
// carrying code their owners didn't put there; the skimmers among them hid
// the payment provider's real card frame and drew their own card fields in
// its place, or streamed what you typed to their own server over WebSocket.
// These flags pierce trust: a shop you trust is exactly where a skimmer hurts.
// Pure; the page scripts gather the facts.

// Card-entry frames served by payment providers, matched on the frame's URL.
// The card number typed into one of these never touches the shop's page.
// Providers also load hidden helper frames (Stripe's controller and metrics
// frames, PayPal's prerender frames); those don't match, so they don't count.
export const CARD_FRAMES = [
  ['Stripe', /^https?:\/\/js\.stripe\.com(:\d+)?\/v\d\/elements-inner-(card|payment|card-number|express-checkout)/i],
  ['Adyen', /^https:\/\/checkoutshopper-[\w-]+\.(adyen\.com|adyenpayments\.com)\/.*securedfields/i],
  ['Braintree', /^https:\/\/assets\.braintreegateway\.com\/.*hosted-fields-frame/i],
  ['PayPal', /^https:\/\/(www\.)?paypal\.com\/smart\/card-fields/i],
  ['Checkout.com', /^https:\/\/[\w.-]*checkout\.com\/.*frames?/i],
  ['Square', /^https:\/\/[\w.-]*squarecdn\.com\/.*card-element/i],
  ['Shopify', /^https:\/\/checkout\.pci\.shopifyinc\.com\/|^https:\/\/[\w.-]*shopifycs\.com\//i],
  ['Mollie', /^https:\/\/js\.mollie\.com\/.*components/i],
];

export function cardFrameProvider(src) {
  const url = String(src ?? '');
  return CARD_FRAMES.find(([, re]) => re.test(url))?.[0] ?? null;
}

// Where card data may legitimately go from a page: the providers above and
// the processors that take card data from the shop's own server or page.
const PROCESSORS = /(^|\.)(stripe\.com|stripe\.network|adyen\.com|braintreegateway\.com|paypal\.com|checkout\.com|squareup\.com|shopify\.com|shopifycs\.com|mollie\.com|worldpay\.com|authorize\.net|cybersource\.com|nmi\.com|klarna\.com|afterpay\.com|affirm\.com|globalpay(ments)?\.com|elavon\.com|payu\.com|razorpay\.com|mercadopago\.com|paystack\.co|flutterwave\.com|2checkout\.com|bluesnap\.com|recurly\.com|chargebee\.com|spreedly\.com|vgs\.io|verygoodvault\.com|evervault\.com)$/i;
export const isProcessor = (host) => PROCESSORS.test(String(host ?? ''));

// A card number: 13 to 19 digits that pass the Luhn check. Separators
// (spaces, dashes) are allowed between groups.
export function luhn(digits) {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (double && (d *= 2) > 9) d -= 9;
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

const RUNS = /(?<![\d])(?:\d[ -]?){12,18}\d(?![\d])/g;
export function hasCardNumber(text) {
  const s = String(text ?? '');
  if (s.length < 13) return false;
  for (const m of s.slice(0, 200_000).matchAll(RUNS)) {
    const digits = m[0].replace(/[ -]/g, '');
    // Skip runs of one repeated digit and obvious timestamps (13-digit ms).
    if (/^(\d)\1+$/.test(digits)) continue;
    if (digits.length === 13 && /^1[6-9]\d{11}$/.test(digits)) continue;
    if (luhn(digits)) return true;
  }
  return false;
}

// Card numbers you typed into this page's own fields, found in outgoing
// data: raw, URL-encoded, base64-encoded, or with separators. Matching only
// numbers you typed (kept in the page script's memory, never sent anywhere)
// means a 16-digit tracking ID that happens to pass Luhn can't set it off.
export function cardTyped(value) {
  const digits = String(value ?? '').replace(/[\s-]/g, '');
  return /^\d{13,19}$/.test(digits) && !/^(\d)\1+$/.test(digits) && luhn(digits) ? digits : null;
}

export function carriesCard(text, cards) {
  if (!cards?.size) return false;
  const s = String(text ?? '').slice(0, 200_000);
  if (s.length < 13) return false;
  const variants = [s];
  try {
    if (/%[0-9a-f]{2}/i.test(s)) variants.push(decodeURIComponent(s));
  } catch {}
  for (const m of s.matchAll(/[A-Za-z0-9+/_-]{20,}={0,2}/g)) {
    try {
      variants.push(atob(m[0].replace(/-/g, '+').replace(/_/g, '/')));
    } catch {}
  }
  for (const v of variants) {
    const flat = v.replace(/[^0-9]/g, '');
    for (const card of cards) if (flat.includes(card)) return true;
  }
  return false;
}

// Public blockchain nodes on test networks. A shop page has no reason to
// read a testnet contract; the "EtherHiding" loaders Guardio found fetch
// their next stage from one.
const TESTNET_RPC = /(^|\.)(data-seed-prebsc-[\w-]+\.bnbchain\.org|data-seed-prebsc-[\w-]+\.binance\.org|bsc-testnet[\w-]*\.[\w.-]+|[\w-]*sepolia[\w-]*\.[\w.-]+|[\w-]*holesky[\w-]*\.[\w.-]+|[\w-]*amoy[\w-]*\.[\w.-]+|rpc-mumbai\.[\w.-]+|[\w-]*testnet[\w-]*\.(publicnode\.com|drpc\.org|ankr\.com|blastapi\.io|tatum\.io))$/i;
export const isTestnetRpc = (host) => TESTNET_RPC.test(String(host ?? ''));

// facts (all optional):
//   frames: [{ provider, hidden }]   payment providers' card-entry iframes
//   rawCardInputs: n                  visible card-number inputs in the page itself
//   leaks: [{ host, via }]            card numbers sent to a non-processor host
//   stashed: ['localStorage'|'cookie']  card numbers written to page storage
//   rpc: [host]                       testnet blockchain nodes the page called
//   stakes: { payment }
export function checkoutFlags(facts = {}) {
  const flags = [];
  const hiddenFrame = (facts.frames ?? []).find((f) => f.hidden);
  const visibleFrame = (facts.frames ?? []).find((f) => !f.hidden);
  if (hiddenFrame && !visibleFrame && (facts.rawCardInputs ?? 0) > 0) {
    flags.push({
      kind: 'skimmer:swapped-frame',
      severity: 'hard',
      always: true,
      pierceTrust: true,
      text: `${hiddenFrame.provider}'s card form is hidden on this page and the shop's own card fields sit in its place. That's how card skimmers on hacked shops work. Don't type your card here; pay another way or come back later.`,
    });
  }
  const leak = (facts.leaks ?? [])[0];
  if (leak) {
    flags.push({
      kind: 'skimmer:card-sent',
      severity: 'hard',
      always: true,
      pierceTrust: true,
      text: `This page sent what looks like a card number to ${leak.host}${leak.via ? ` (${leak.via})` : ''}, which isn't a payment processor. Treat the card as exposed: tell your bank or freeze it.`,
    });
  }
  const stash = (facts.stashed ?? [])[0];
  if (stash) {
    flags.push({
      kind: 'skimmer:card-stashed',
      severity: 'hard',
      always: true,
      pierceTrust: true,
      text: `This page saved what looks like a card number in its ${stash === 'cookie' ? 'cookies' : 'local storage'}, where a skimmer collects it later. Real checkouts don't.`,
    });
  }
  const rpc = (facts.rpc ?? [])[0];
  if (rpc) {
    flags.push({
      kind: 'loader:testnet',
      severity: facts.stakes?.payment ? 'hard' : 'soft',
      pierceTrust: true,
      text: `This page fetched data from a test blockchain node (${rpc}). Hacked sites hide their next stage of malicious code in test-network contracts; a shop has no reason to.`,
    });
  }
  return flags;
}
