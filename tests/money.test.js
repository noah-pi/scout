import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cardFrameProvider, cardTyped, carriesCard, checkoutFlags, isProcessor, isTestnetRpc, luhn } from '../src/shared/checkout.js';
import { hopFlags, hostedCheckout, nameFromPhrase, payeeFlags, payeeMatches } from '../src/shared/payee.js';
import { borrowedImages, kitMatch, printsFrom, recordPrints, siblingFlags, PLATFORM_WIDE } from '../src/shared/siblings.js';
import { decodeCall, decodeWalletRequest, parseMetaMask, parsePhantom, walletListed, walletVerdict } from '../src/shared/wallet.js';
import { shopFlags } from '../src/shared/shops.js';

const VISA = '4242424242424242';

// ---- Checkout integrity ------------------------------------------------------

test('Luhn and typed card numbers', () => {
  assert.ok(luhn(VISA));
  assert.ok(!luhn('4242424242424241'));
  assert.equal(cardTyped('4242 4242 4242 4242'), VISA);
  assert.equal(cardTyped('1111111111111111'), null);
  assert.equal(cardTyped('12345'), null);
});

test('a typed card number is found in raw, URL-encoded and base64 payloads', () => {
  const cards = new Set([VISA]);
  assert.ok(carriesCard(`{"n":"${VISA}","cvv":"123"}`, cards));
  assert.ok(carriesCard(`cc=4242%204242%204242%204242`, cards));
  assert.ok(carriesCard(`d=${btoa(JSON.stringify({ number: VISA }))}`, cards));
  assert.ok(!carriesCard(`id=1234567890123452&ts=1700000000000`, cards));
  assert.ok(!carriesCard(`{"n":"${VISA}"}`, new Set()), 'nothing typed, nothing matched');
});

test('card frames are told apart from providers\' hidden helper frames', () => {
  assert.equal(cardFrameProvider('https://js.stripe.com/v3/elements-inner-card-8a1b.html#componentName=card'), 'Stripe');
  assert.equal(cardFrameProvider('https://js.stripe.com/v3/controller-with-preconnect-123.html'), null);
  assert.equal(cardFrameProvider('https://js.stripe.com/v3/m-outer-93afeeb.html'), null);
  assert.equal(cardFrameProvider('https://assets.braintreegateway.com/web/3.97.0/html/hosted-fields-frame.min.html'), 'Braintree');
  assert.equal(cardFrameProvider('https://www.youtube.com/embed/x'), null);
});

test('a hidden card frame with the page\'s own card fields is a hard flag that pierces trust', () => {
  const [flag] = checkoutFlags({ frames: [{ provider: 'Stripe', hidden: true }], rawCardInputs: 1 });
  assert.equal(flag.kind, 'skimmer:swapped-frame');
  assert.equal(flag.severity, 'hard');
  assert.ok(flag.always && flag.pierceTrust);
  assert.deepEqual(checkoutFlags({ frames: [{ provider: 'Stripe', hidden: false }], rawCardInputs: 0 }), []);
  assert.deepEqual(checkoutFlags({ frames: [{ provider: 'Stripe', hidden: true }], rawCardInputs: 0 }), [], 'a collapsed card tab alone is fine');
  assert.deepEqual(checkoutFlags({ frames: [{ provider: 'Stripe', hidden: true }, { provider: 'Stripe', hidden: false }], rawCardInputs: 1 }), []);
});

test('leaks, stashes and testnet loaders', () => {
  const kinds = checkoutFlags({ leaks: [{ host: 'hostpdf.co', via: 'WebSocket' }], stashed: ['cookie'], rpc: ['data-seed-prebsc-1-s1.bnbchain.org'], stakes: { payment: true } }).map((f) => [f.kind, f.severity]);
  assert.deepEqual(kinds, [['skimmer:card-sent', 'hard'], ['skimmer:card-stashed', 'hard'], ['loader:testnet', 'hard']]);
  assert.equal(checkoutFlags({ rpc: ['rpc.sepolia.org'] })[0].severity, 'soft');
  assert.ok(isTestnetRpc('data-seed-prebsc-2-s3.binance.org'));
  assert.ok(isTestnetRpc('ethereum-sepolia-rpc.publicnode.com'));
  assert.ok(!isTestnetRpc('mainnet.infura.io'));
  assert.ok(!isTestnetRpc('www.example.com'));
  assert.ok(isProcessor('api.stripe.com'));
  assert.ok(isProcessor('checkoutshopper-live.adyen.com'));
  assert.ok(!isProcessor('stripe.com.evil.top'));
});

// ---- Who gets paid -------------------------------------------------------------

test('hosted checkouts and the merchant phrase', () => {
  assert.equal(hostedCheckout('https://checkout.stripe.com/c/pay/cs_live_123'), 'Stripe');
  assert.equal(hostedCheckout('https://buy.stripe.com/abc'), 'Stripe');
  assert.equal(hostedCheckout('https://www.paypal.com/checkoutnow?token=1'), 'PayPal');
  assert.equal(hostedCheckout('https://www.paypal.com/myaccount'), null);
  assert.equal(hostedCheckout('https://stripe.com/pricing'), null);
  assert.equal(nameFromPhrase('Cancel and return to Bright Path Wellness LLC'), 'Bright Path Wellness LLC');
  assert.equal(nameFromPhrase('Zurück zu Schuhhaus Müller'), 'Schuhhaus Müller');
  assert.equal(nameFromPhrase('Back to Dr. Martens'), 'Dr. Martens');
  assert.equal(nameFromPhrase('Continue'), null);
});

test('payee matching is generous to real shops', () => {
  assert.equal(payeeMatches('Dr. Martens Airwair Ltd', { host: 'www.drmartens.com', brand: 'Dr. Martens' }), true);
  assert.equal(payeeMatches('ALLBIRDS, INC.', { host: 'allbirds.com' }), true);
  assert.equal(payeeMatches('Acme Outdoor GmbH', { host: 'shop.acme-outdoor.de' }), true);
  assert.equal(payeeMatches('Stripe Checkout', { host: 'x.shop' }), null, 'nothing but generic words');
  assert.equal(payeeMatches('Bright Path Wellness LLC', { host: 'drmartens-outlet.ie', brand: 'Dr. Martens' }), false);
});

test('a payee unrelated to the shop is flagged, harder when the shop showed signs', () => {
  const now = Date.now();
  const shop = { host: 'drmartens-outlet.ie', brand: 'Dr. Martens', at: now - 60_000, signs: 0 };
  const checkout = { provider: 'Stripe', payee: 'Bright Path Wellness LLC', host: 'checkout.stripe.com' };
  const [soft] = payeeFlags(shop, checkout, now);
  assert.equal(soft.kind, 'payee-mismatch');
  assert.equal(soft.severity, 'soft');
  assert.match(soft.text, /Bright Path Wellness/);
  assert.equal(payeeFlags({ ...shop, signs: 2 }, checkout, now)[0].severity, 'hard');
  assert.deepEqual(payeeFlags({ ...shop, host: 'drmartens.com' }, { ...checkout, payee: 'Dr Martens Airwair' }, now), []);
  assert.deepEqual(payeeFlags({ ...shop, at: now - 2 * 3_600_000 }, checkout, now), [], 'an hour-old shop visit is too old to judge');
});

test('a checkout that hops to an unrelated site', () => {
  const now = Date.now();
  const shop = { host: 'adidassamba.it', brand: 'Adidas', at: now - 30_000, signs: 0 };
  const [flag] = hopFlags(shop, { host: 'pay.wellness-vitamins.com', payment: true, ageDays: 40 }, now);
  assert.equal(flag.kind, 'checkout-hop');
  assert.equal(flag.severity, 'hard');
  assert.match(flag.text, /40 days old/);
  assert.equal(hopFlags(shop, { host: 'pay.wellness-vitamins.com', payment: true, ageDays: 4000 }, now)[0].severity, 'soft');
  assert.deepEqual(hopFlags(shop, { host: 'checkout.stripe.com', payment: true }, now), []);
  assert.deepEqual(hopFlags(shop, { host: 'secure.adidassamba.it', payment: true }, now), []);
  assert.deepEqual(hopFlags(shop, { host: 'x.com', payment: true, processor: true }, now), []);
  assert.deepEqual(hopFlags({ host: 'acme.com', brand: 'Acme', at: now }, { host: 'acme-pay.net', payment: true }, now), [], 'the shop\'s own name in the checkout domain');
});

// ---- Sibling shops -------------------------------------------------------------

test('prints come from scripts, meta tags, DNS records and image servers', () => {
  const prints = printsFrom({
    host: 'vero-moda.es',
    scripts: `gtag('config','G-ABCD12345'); fbq('init', '123456789012345'); Shopify.shop = "cool-store-22.myshopify.com"; https://www.googletagmanager.com/gtm.js?id=GTM-K9X2ZQ`,
    metas: { gsv: ['AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_ab'] },
    txt: ['v=spf1 -all', 'google-site-verification=ZYXWVUTSRQPONMLKJIHGFEDCBA9876543210'],
    imageHosts: { 'vero-moda.es': 3, 'staging-img.example-cdn.top': 12, 'cdn.shopify.com': 40 },
  }).map((p) => `${p.type}:${p.id}`);
  for (const want of ['ga:G-ABCD12345', 'fb:123456789012345', 'shopify:cool-store-22.myshopify.com', 'gtm:GTM-K9X2ZQ', 'gsv:AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_ab', 'gsv:ZYXWVUTSRQPONMLKJIHGFEDCBA9876543210', 'img:example-cdn.top']) assert.ok(prints.includes(want), want);
  assert.ok(!prints.some((p) => p.includes('shopify.com') && p.startsWith('img:')));
});

test('borrowed product photos', () => {
  assert.equal(borrowedImages('fake.shop', { 'images.danielwellington.com': 9, 'fake.shop': 2 }), 'danielwellington.com');
  assert.equal(borrowedImages('real.com', { 'cdn.shopify.com': 30 }), null);
  assert.equal(borrowedImages('real.com', { 'real.com': 10, 'partner.com': 2 }), null);
});

test('the index links renamed siblings and remembers caught shops', () => {
  const index = {};
  const t = 1_700_000_000_000;
  recordPrints(index, 'adidas-sale.shop', [{ type: 'ga', id: 'G-ABCD12345' }], t);
  recordPrints(index, 'crocs-outlet.shop', [{ type: 'ga', id: 'G-ABCD12345' }], t + 1);
  const siblings = recordPrints(index, 'martens-deals.shop', [{ type: 'ga', id: 'G-ABCD12345' }], t + 2);
  assert.deepEqual([...siblings.keys()].sort(), ['adidas-sale.shop', 'crocs-outlet.shop']);
  const net = siblingFlags({ domain: 'martens-deals.shop', siblings });
  assert.deepEqual(net.map((f) => [f.kind, f.severity]), [['shop:network', 'soft']]);
  const caught = siblingFlags({ domain: 'martens-deals.shop', siblings, flagged: { 'crocs-outlet.shop': { at: t, why: 'fake-shop pattern' } } });
  assert.equal(caught[0].kind, 'shop:sibling-of-flagged');
  assert.equal(caught[0].severity, 'hard');
  assert.match(caught[0].text, /crocs-outlet\.shop/);
  const one = siblingFlags({ domain: 'b.com', siblings: new Map([['a.com', ['ga:G-ABCD12345']]]) });
  assert.equal(one[0].severity, 'info');
});

test('a print on many sites is a platform\'s, not an operator\'s', () => {
  const index = {};
  for (let i = 0; i < PLATFORM_WIDE + 1; i++) recordPrints(index, `shop${i}.com`, [{ type: 'ga', id: 'G-THEMEVEND0R' }], i);
  assert.equal(recordPrints(index, 'another.com', [{ type: 'ga', id: 'G-THEMEVEND0R' }], 99).size, 0);
});

test('kit markers, and extra signs counting toward the fake-shop pattern', () => {
  const kits = [{ id: 'k', name: 'a documented network', where: 'title', pattern: 'unrivaled selection only for you' }];
  assert.equal(kitMatch(kits, { title: 'Unrivaled selection only for you – Home' })?.id, 'k');
  assert.equal(kitMatch(kits, { title: 'Home', text: 'unrivaled selection only for you' }), null);
  const facts = { isShop: true, legalLinks: 3, contact: true, seals: [], text: 'visa', discounts: [] };
  const extra = [{ kind: 'shop:kit', text: 'kit' }, { kind: 'shop:borrowed-images', text: 'photos' }];
  assert.ok(shopFlags(facts, 30, extra).some((f) => f.kind === 'fake-shop'));
  assert.ok(!shopFlags(facts, 3000, extra).some((f) => f.kind === 'fake-shop'));
});

// ---- Wallet requests ------------------------------------------------------------

const SPENDER = '0x1111111111111111111111111111111111111111';
const pad = (hex) => hex.replace(/^0x/, '').padStart(64, '0');
const MAX = 'f'.repeat(64);

test('Permit and Permit2 signatures read as drains', () => {
  const permit = { types: { Permit: [] }, primaryType: 'Permit', domain: { name: 'USD Coin', verifyingContract: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48' }, message: { owner: '0x2', spender: SPENDER, value: `0x${MAX}`, nonce: 0, deadline: 9e9 } };
  const d = decodeWalletRequest({ method: 'eth_signTypedData_v4', params: ['0x2', JSON.stringify(permit)] });
  assert.equal(d.risk, 'drain');
  assert.match(d.text, /take all your/);
  assert.match(d.text, /USD Coin/);
  assert.match(d.text, /0x1111…1111/);
  const p2 = { types: { PermitSingle: [] }, primaryType: 'PermitSingle', domain: { name: 'Permit2' }, message: { details: { token: '0xdac17f958d2ee523a2206206994597c13d831ec7', amount: '1461501637330902918203684832716283019655932542975' }, spender: SPENDER } };
  assert.equal(decodeWalletRequest({ method: 'eth_signTypedData_v4', params: ['0x2', p2] }).kind, 'permit2');
  const mail = { types: { Mail: [] }, primaryType: 'Mail', domain: {}, message: { contents: 'hi' } };
  assert.equal(decodeWalletRequest({ method: 'eth_signTypedData_v4', params: ['0x2', JSON.stringify(mail)] }), null);
});

test('a Seaport listing paying you nothing is a drain', () => {
  const order = { types: { OrderComponents: [] }, primaryType: 'OrderComponents', domain: { name: 'Seaport' }, message: { offerer: '0xAbC0000000000000000000000000000000000001', offer: [{ token: '0x9' }], consideration: [{ recipient: '0xbad0000000000000000000000000000000000000', startAmount: '1000' }] } };
  assert.equal(decodeWalletRequest({ method: 'eth_signTypedData_v4', params: ['0x', order] }).risk, 'drain');
  order.message.consideration.push({ recipient: '0xabc0000000000000000000000000000000000001', startAmount: '5000' });
  assert.equal(decodeWalletRequest({ method: 'eth_signTypedData_v4', params: ['0x', order] }).risk, 'note');
});

test('approvals, approval-for-all, revokes and transfers', () => {
  const tx = (data) => ({ to: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', data });
  assert.equal(decodeCall(tx(`0x095ea7b3${pad(SPENDER)}${MAX}`)).risk, 'drain');
  assert.equal(decodeCall(tx(`0x095ea7b3${pad(SPENDER)}${pad('0x64')}`)).risk, 'approve');
  assert.equal(decodeCall(tx(`0x095ea7b3${pad(SPENDER)}${pad('0x0')}`)), null, 'a revoke');
  assert.equal(decodeCall(tx(`0xa22cb465${pad(SPENDER)}${pad('0x1')}`)).kind, 'approve-all');
  assert.equal(decodeCall(tx(`0xa22cb465${pad(SPENDER)}${pad('0x0')}`)), null);
  assert.equal(decodeCall(tx(`0xa9059cbb${pad(SPENDER)}${pad('0x64')}`)).risk, 'note');
  assert.equal(decodeCall({ to: SPENDER, value: '0x10' }).kind, 'send');
  assert.equal(decodeCall({ authorizationList: [{ address: SPENDER }] }).kind, 'delegation');
  const batch = decodeWalletRequest({ method: 'wallet_sendCalls', params: [{ calls: [tx(`0xa9059cbb${pad(SPENDER)}${pad('0x1')}`), tx(`0xa22cb465${pad(SPENDER)}${pad('0x1')}`)] }] });
  assert.equal(batch.kind, 'approve-all', 'the worst call in a batch wins');
  assert.equal(decodeWalletRequest({ method: 'eth_sign', params: ['0x2', '0xdeadbeef'] }).risk, 'drain');
  assert.equal(decodeWalletRequest({ method: 'eth_chainId' }), null);
});

test('pause policy', () => {
  const drain = { risk: 'drain' };
  assert.deepEqual(walletVerdict(drain, { trusted: false }), { pause: true, severity: 'soft' });
  assert.deepEqual(walletVerdict(drain, { trusted: true }), { pause: false, severity: 'info' });
  assert.deepEqual(walletVerdict(null, { listed: true }), { pause: true, severity: 'hard' });
  assert.equal(walletVerdict({ risk: 'note' }, {}).pause, false);
  assert.equal(walletVerdict(null, {}).pause, false);
});

test('crypto-phishing lists parse and match parents, respecting the allow list', () => {
  const mm = parseMetaMask({ blacklist: ['claim-uniswap.org', 'www.Drainer.xyz', 'not a host'], whitelist: ['safe.claim-uniswap.org'] });
  assert.deepEqual(mm.block, ['claim-uniswap.org', 'drainer.xyz']);
  const ph = parsePhantom('---\n  - url: phantomweb.app\n  - url: "sollet.cc"\n');
  assert.deepEqual(ph, ['phantomweb.app', 'sollet.cc']);
  const lists = { block: new Set([...mm.block, ...ph]), allow: new Set(mm.allow) };
  assert.ok(walletListed('app.claim-uniswap.org', lists));
  assert.ok(walletListed('www.drainer.xyz', lists));
  assert.ok(!walletListed('safe.claim-uniswap.org', lists));
  assert.ok(!walletListed('uniswap.org', lists));
});
