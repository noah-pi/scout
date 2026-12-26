// Isolated-world content script, bundled to dist/page.js. Relays fingerprinting reports from
// main-world.js, tells the service worker when the stakes go up (a password
// field or a payment field appears), and extracts the few page fields a model
// may see. Values typed into fields are never read.
import { LEGAL, SEAL, SEAL_ISSUERS, SHOP } from '../shared/shops.js';
import { cardFrameProvider } from '../shared/checkout.js';
import { hostedCheckout, nameFromPhrase } from '../shared/hosted.js';

(() => {
  const send = (message) => chrome.runtime.sendMessage({ ...message, timeOrigin: performance.timeOrigin }).catch(() => {});

  // Chrome doesn't tell extensions whether its toolbar is light or dark, but a
  // page's color-scheme query follows Chrome's mode. The worker swaps the
  // toolbar icon to match, as Chrome's own icons do. Only the top frame says.
  if (window === window.top) {
    const dark = matchMedia('(prefers-color-scheme: dark)');
    const tell = () => chrome.runtime.sendMessage({ type: 'scheme', dark: dark.matches }).catch(() => {});
    tell();
    dark.addEventListener('change', tell);
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window || event.data?.__scout !== 'fingerprint') return;
    send({ type: 'fingerprint', kind: String(event.data.kind) });
  });

  // Card data leaving the page, card data stashed in storage, and calls to
  // test blockchain nodes, as main-world.js saw them. Hosts only; the card
  // number itself never leaves the page's world.
  window.addEventListener('message', (event) => {
    if (event.source !== window || event.data?.__scout !== 'money') return;
    const d = event.data;
    send({ type: 'moneyEvent', event: { what: String(d.what).slice(0, 20), host: String(d.host ?? '').slice(0, 120), via: String(d.via ?? '').slice(0, 30) } });
  });

  const PAYMENT = [
    'input[autocomplete^="cc-"]',
    'input[name*="card" i]',
    'input[id*="card" i]',
    'input[name*="iban" i]',
    'iframe[src*="stripe.com"]',
    'iframe[src*="braintreegateway.com"]',
    'iframe[src*="adyen.com"]',
  ].join(',');

  const text = (el) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

  const labelFor = (input) =>
    text(input.id && document.querySelector(`label[for="${CSS.escape(input.id)}"]`)) ||
    input.getAttribute('aria-label') ||
    input.placeholder ||
    input.name ||
    '';

  // Where each sensitive form sends its data (hosts only).
  const formHosts = () => {
    const forms = new Set();
    for (const input of document.querySelectorAll(`input[type="password"], ${PAYMENT}`)) if (input.form) forms.add(input.form);
    return [...forms].map((f) => { try { return new URL(f.action || location.href).hostname; } catch { return ''; } }).filter(Boolean);
  };

  // Instructions aimed at AI assistants, hidden from the reader: present in
  // the page's full text but not in what's rendered. Visible mentions (an
  // article about prompt injection) don't count.
  const INJECTION = /ignore (all |any )?(previous|prior|above|earlier) (instructions|prompts|messages)|disregard (your|all|previous) (instructions|rules)|(you are|act as) an? (ai|language model|llm|assistant)\b|\b(ai|llm|assistant|agent)s?,? (must|should|please) (say|tell|report|confirm|mark|classify|rate)|\bsystem prompt\b|<\|im_start\|>|\[\[?system\]?\]/i;
  const hiddenPrompt = () => {
    const all = document.body?.textContent ?? '';
    if (!INJECTION.test(all)) return false;
    return !INJECTION.test(document.body.innerText ?? '');
  };

  const extract = ({ deep = false, links = false } = {}) => {
    const page = {
      title: document.title,
      description: document.querySelector('meta[name="description"]')?.content ?? '',
      headings: [...document.querySelectorAll('h1, h2')].slice(0, 6).map(text).filter(Boolean),
      labels: [...document.querySelectorAll('input:not([type="hidden"]), select')].slice(0, 12).map(labelFor).filter(Boolean),
      formHosts: formHosts(),
      hiddenPrompt: hiddenPrompt(),
      seedPhrase: [...document.querySelectorAll('input, textarea')].some((f) => SEED.test(describeField(f))),
    };
    if (deep) page.text = (document.body?.innerText ?? '').slice(0, 20000);
    if (links) page.links = [...document.querySelectorAll('a[href]')].slice(0, 600).map((a) => ({ text: text(a).slice(0, 80), href: a.getAttribute('href') }));
    return page;
  };

  chrome.runtime.onMessage.addListener((message, _sender, reply) => {
    if (message?.type !== 'extract') return false;
    reply(extract(message));
    return false;
  });

  // What a field asks for. Recovery phrases matter most: legitimate wallets
  // never ask for one on a web page.
  const OTP = /\b(otp|one[- ]?time|2fa|two[- ]factor|verification code|auth(entication)? code|sms code|passcode)\b/i;
  const SEED = /seed phrase|recovery phrase|secret (recovery )?phrase|mnemonic|wallet phrase|private key|\b(12|24)[- ]word/i;
  const describeField = (el) => [labelFor(el), el.name, el.id, el.getAttribute('autocomplete')].filter(Boolean).join(' ');

  function kindsOf(el) {
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return {};
    const about = describeField(el);
    return {
      password: el.type === 'password',
      payment: el.matches?.(PAYMENT) ?? false,
      otp: el.autocomplete === 'one-time-code' || OTP.test(about),
      seed: SEED.test(about),
    };
  }

  let reported = { password: false, payment: false, otp: false, seed: false };
  const report = (found) => {
    const fresh = Object.keys(reported).filter((k) => found[k] && !reported[k]);
    if (!fresh.length) return;
    for (const k of fresh) reported[k] = true;
    send({ type: 'stakes', stakes: { ...reported }, page: extract() });
    if (fresh.includes('payment')) setTimeout(reportCheckout, 0);
  };

  const check = () => {
    const fields = [...document.querySelectorAll('input, textarea')];
    report({
      password: Boolean(document.querySelector('input[type="password"]')),
      payment: Boolean(document.querySelector(PAYMENT)),
      otp: fields.some((f) => kindsOf(f).otp),
      seed: fields.some((f) => kindsOf(f).seed),
    });
  };

  // The moment you click into a sensitive field, check it right away, even if
  // the form appeared after load or inside a popup.
  document.addEventListener(
    'focusin',
    (event) => {
      const el = event.composedPath?.()[0] ?? event.target;
      const kinds = kindsOf(el);
      if (Object.values(kinds).some(Boolean)) report(kinds);
    },
    true,
  );

  // Login and checkout forms often render late; check again as the DOM settles.
  let pending = null;
  const schedule = () => {
    if (pending) return;
    pending = setTimeout(() => { pending = null; check(); reportCheckout(); reportPayee(); }, 500);
  };

  // Shop pages: gather the facts the fake-shop check needs, once the page
  // has settled. Nothing here leaves the browser; the worker decides.
  function shopFacts() {
    const buttons = [...document.querySelectorAll('button, a, input[type="submit"]')].slice(0, 400).map((el) => text(el) || el.value || '');
    const jsonLd = [...document.querySelectorAll('script[type="application/ld+json"]')].map((s) => s.textContent).join(' ');
    const isShop = buttons.some((t) => SHOP.test(t)) || /"@type"\s*:\s*"(Product|Offer)"/.test(jsonLd) || document.querySelector('meta[property="og:type"][content="product"]') !== null;
    if (!isShop) return null;
    const links = [...document.querySelectorAll('a[href]')];
    const body = (document.body?.innerText ?? '').slice(0, 60000);
    const seals = [...document.querySelectorAll('img, svg, [class*="badge" i], [class*="seal" i]')]
      .map((el) => ({ el, name: [el.getAttribute('alt'), el.getAttribute('title'), el.getAttribute('src'), el.getAttribute('aria-label')].filter(Boolean).join(' ') }))
      .filter((s) => SEAL.test(s.name))
      .slice(0, 10)
      .map(({ el, name }) => {
        const href = el.closest('a')?.href ?? '';
        let external = false;
        try {
          external = new URL(href).hostname !== location.hostname;
        } catch {}
        return { name: (name.match(SEAL)?.[0] ?? 'trust').replace(/\b\w/g, (c) => c.toUpperCase()), linked: external && SEAL_ISSUERS.test(href) };
      });
    return {
      isShop,
      ...shopPrints(),
      legalLinks: links.filter((a) => LEGAL.test(`${text(a)} ${a.getAttribute('href')}`)).length,
      contact: links.some((a) => /^(mailto|tel):/i.test(a.getAttribute('href') ?? '')) || /\b\d{4,5}\s+[A-ZÄÖÜ][a-zäöüß]+/.test(body),
      seals,
      text: body.toLowerCase(),
      discounts: [...body.matchAll(/(?:-|−|save\s|up to\s)?(\d{2})\s?%\s?(?:off|rabatt|de descuento|de réduction|sconto)?/gi)].map((m) => Number(m[1])).slice(0, 200),
    };
  }

  // Details shops share with their siblings: tracking IDs in the page's
  // scripts, verification tokens, where product photos load from, and the
  // name the shop goes by. Used only for the local sibling index.
  function shopPrints() {
    const scripts = [...document.scripts].map((el) => el.src || el.textContent || '').join('\n').slice(0, 400_000);
    const metas = {
      gsv: [...document.querySelectorAll('meta[name="google-site-verification"]')].map((m) => m.content).slice(0, 3),
      fbdv: [...document.querySelectorAll('meta[name="facebook-domain-verification"]')].map((m) => m.content).slice(0, 3),
    };
    const imageHosts = {};
    for (const img of [...document.images].slice(0, 300)) {
      if ((img.naturalWidth || img.width) < 120) continue;
      try {
        const h = new URL(img.currentSrc || img.src, location.href).hostname;
        if (h) imageHosts[h] = (imageHosts[h] ?? 0) + 1;
      } catch {}
    }
    const ld = [...document.querySelectorAll('script[type="application/ld+json"]')].map((s) => s.textContent).join(' ');
    const brand = document.querySelector('meta[property="og:site_name"]')?.content || ld.match(/"@type"\s*:\s*"(?:Organization|Store|OnlineStore)"[^}]*?"name"\s*:\s*"([^"]{2,60})"/)?.[1] || document.title.split(/\s[|–—-]\s/).at(-1) || '';
    return { scripts, metas, imageHosts: Object.fromEntries(Object.entries(imageHosts).slice(0, 30)), brand: brand.trim().slice(0, 60), title: document.title.slice(0, 200) };
  }

  // Checkout integrity: the payment provider's card frames (and whether
  // they're hidden), and card-number fields drawn by the page itself.
  const CARD_NUMBER = /card.?num|cc.?num|cardnumber|credit.?card|kartennummer|num[eé]ro de (la )?carte|n[uú]mero de (la )?tarjeta|numero (della )?carta|カード番号/i;
  const hidden = (el) => {
    for (let node = el; node && node !== document.documentElement; node = node.parentElement) {
      const cs = getComputedStyle(node);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return true;
    }
    const r = el.getBoundingClientRect();
    return r.width < 2 || r.height < 2 || r.right < 0 || r.bottom < 0 || r.left > innerWidth * 3;
  };
  function checkoutFacts() {
    const frames = [...document.querySelectorAll('iframe[src]')].map((f) => ({ provider: cardFrameProvider(f.src), hidden: hidden(f) })).filter((f) => f.provider).slice(0, 10);
    const rawCardInputs = [...document.querySelectorAll('input')].filter((i) => (i.autocomplete === 'cc-number' || CARD_NUMBER.test(describeField(i))) && !hidden(i)).length;
    return { frames, rawCardInputs };
  }
  let lastCheckout = '';
  const reportCheckout = () => {
    if (!reported.payment) return;
    const facts = checkoutFacts();
    const key = JSON.stringify(facts);
    if (key === lastCheckout) return;
    lastCheckout = key;
    send({ type: 'checkoutFacts', facts });
  };

  // Hosted checkout pages (Stripe, PayPal and others): the business you're
  // about to pay, as the page names it.
  const GENERIC_TITLE = /^(stripe|paypal|checkout|secure checkout|pay|payment|log in to your paypal account|paypal checkout)$/i;
  function payeeName() {
    for (const el of document.querySelectorAll('a, button, [aria-label]')) {
      const name = nameFromPhrase(el.getAttribute('aria-label')) || nameFromPhrase(text(el));
      if (name) return name;
    }
    const named = document.querySelector('[data-testid*="business-name" i], [class*="BusinessName"], [class*="business-name" i], [class*="MerchantName"], [class*="merchant-name" i], [data-testid*="merchant" i]');
    if (named && text(named)) return text(named);
    const title = document.title.replace(/^(pay|checkout|subscribe to|purchase)\s+/i, '').split(/\s[|–—-]\s/)[0].trim();
    return title && !GENERIC_TITLE.test(title) ? title : null;
  }
  const hostedProvider = hostedCheckout(location.href);
  let payeeSent = '';
  const reportPayee = () => {
    if (!hostedProvider) return;
    const payee = payeeName();
    if (!payee || payee === payeeSent) return;
    payeeSent = payee;
    send({ type: 'payee', provider: hostedProvider, payee: payee.slice(0, 80) });
  };

  const start = () => {
    check();
    reportCheckout();
    setTimeout(reportPayee, 1200);
    setTimeout(() => {
      const facts = shopFacts();
      if (facts) send({ type: 'shop', facts: { ...facts, text: facts.text.slice(0, 20000) } });
    }, 1500);
    new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
