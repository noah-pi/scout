// Runs in the page's own JavaScript world at document_start. Bundled to
// dist/main-world.js.
// 1. Exposes navigator.globalPrivacyControl, the JS half of GPC (the header is
//    set by rules/gpc.json).
// 2. Watches the APIs fingerprinting scripts lean on and reports each kind once.
//    It reports and never blocks, so pages keep working. The page can forge
//    these messages, which is why fingerprinting is only ever a soft flag.
// 3. Guards the clipboard. Fake CAPTCHAs put a shell command there and tell
//    you to paste it into Run or Terminal. On a page that talks like a
//    CAPTCHA the command never lands; elsewhere (an install page's copy
//    button) it goes through and Scout notes it.
// 4. Holds back notification prompts that arrive without a click.
// 5. Watches for a card number you typed into the page's own fields leaving
//    for a host other than the page's (WebSocket, WebRTC, fetch, XHR,
//    beacons, image pings) or being stashed in storage, and for calls to
//    test blockchain nodes. The typed number stays in this script's memory
//    for ten minutes, only to recognize it in outgoing data; only the host
//    is reported.
// 6. Decodes wallet signing requests (window.ethereum and EIP-6963
//    providers) and, for risky ones, waits for Scout's answer before the
//    wallet sees them. The page can see and forge these messages, so the
//    pause is a speed bump in front of the wallet's own prompt, never a
//    replacement for it.
import { addressKind, commandIn } from '../shared/guards.js';
import { cardTyped, carriesCard, isTestnetRpc } from '../shared/checkout.js';
import { decodeWalletRequest } from '../shared/wallet.js';
import { shareCleanText } from '../shared/cleanurl.js';

(() => {
  try {
    Object.defineProperty(Navigator.prototype, 'globalPrivacyControl', { get: () => true, configurable: true });
  } catch {}

  const post = (data) => window.postMessage({ __scout: data.kind, ...data }, '*');
  const seen = new Set();
  const report = (kind) => {
    if (seen.has(kind)) return;
    seen.add(kind);
    window.postMessage({ __scout: 'fingerprint', kind }, '*');
  };

  const wrap = (proto, name, kind, when = () => true) => {
    const original = proto?.[name];
    if (typeof original !== 'function') return;
    proto[name] = function (...args) {
      if (when(this, args)) report(kind);
      return original.apply(this, args);
    };
  };

  wrap(HTMLCanvasElement.prototype, 'toDataURL', 'canvas');
  wrap(HTMLCanvasElement.prototype, 'toBlob', 'canvas');
  wrap(CanvasRenderingContext2D.prototype, 'getImageData', 'canvas');
  // 37445 and 37446 are UNMASKED_VENDOR_WEBGL and UNMASKED_RENDERER_WEBGL: your GPU's name.
  const gpu = (_, [param]) => param === 37445 || param === 37446;
  wrap(globalThis.WebGLRenderingContext?.prototype, 'getParameter', 'webgl', gpu);
  wrap(globalThis.WebGL2RenderingContext?.prototype, 'getParameter', 'webgl', gpu);
  wrap(globalThis.OfflineAudioContext?.prototype, 'startRendering', 'audio');
  wrap(globalThis.FontFaceSet?.prototype, 'check', 'fonts');

  // Clipboard.
  const BAIT = /verify (that )?(you are|you're) (a )?human|i'?m not a robot|captcha|human verification|win(dows)?\s*(key\s*)?\+\s*r\b|press\s+(ctrl|⌘|cmd|command)\s*\+\s*v|run dialog|open (the )?terminal|verification (steps?|id)|cloudflare/i;
  const bait = () => BAIT.test(document.body?.innerText?.slice(0, 20000) ?? '');
  // Returns true when the write should be stopped.
  const screen = (text, via) => {
    const command = commandIn(text);
    if (command) {
      const blocked = bait();
      post({ kind: 'clipboard', command: String(text).replace(/\s+/g, ' ').trim().slice(0, 80), blocked, via });
      return blocked;
    }
    if (addressKind(text)) post({ kind: 'copied-address', text: String(text).trim() });
    return false;
  };

  // Share buttons copy a link with their tracking on it (?si=, ?igsh=,
  // ?utm_source=share). The copy is cleaned on its way to the clipboard,
  // unless the clean-links guard is off (guard.js says which).
  let cleanShare = true;
  let shareReferral = false;
  window.addEventListener('message', (event) => {
    if (event.source === window && event.data?.__scoutIn === 'clean-share') {
      cleanShare = Boolean(event.data.on);
      shareReferral = Boolean(event.data.referral);
    }
  });
  const tidyCopy = (text) => {
    if (!cleanShare || typeof text !== 'string') return text;
    const out = shareCleanText(text, { referral: shareReferral });
    if (out !== text) post({ kind: 'share-cleaned' });
    return out;
  };

  const clip = globalThis.Clipboard?.prototype;
  if (clip?.writeText) {
    const writeText = clip.writeText;
    clip.writeText = function (text) {
      if (screen(text, 'writeText')) return Promise.resolve();
      return writeText.call(this, tidyCopy(text));
    };
  }
  if (clip?.write) {
    const write = clip.write;
    clip.write = async function (items) {
      try {
        for (const item of items ?? []) {
          if (!item.types?.includes('text/plain')) continue;
          const text = await (await item.getType('text/plain')).text();
          if (screen(text, 'write')) return undefined;
        }
      } catch {}
      return write.call(this, items);
    };
  }
  const setData = DataTransfer.prototype.setData;
  DataTransfer.prototype.setData = function (type, data) {
    if (/^text(\/plain)?$/i.test(type) && screen(data, 'copy-event')) return undefined;
    return setData.call(this, type, /^text(\/plain|\/uri-list)?$/i.test(type) ? tidyCopy(data) : data);
  };
  const execCommand = Document.prototype.execCommand;
  Document.prototype.execCommand = function (command, ...rest) {
    if (/^(copy|cut)$/i.test(command)) {
      const active = document.activeElement;
      const selected = active && 'value' in active && typeof active.selectionStart === 'number' ? active.value.slice(active.selectionStart, active.selectionEnd) : String(document.getSelection() ?? '');
      if (screen(selected, 'execCommand')) return false;
    }
    return execCommand.call(this, command, ...rest);
  };

  // Notifications: a prompt the moment a page loads, before you've done
  // anything, is how notification spam starts.
  const request = globalThis.Notification?.requestPermission;
  if (request) {
    Notification.requestPermission = function (...args) {
      if (!navigator.userActivation?.hasBeenActive) {
        post({ kind: 'notification-prompt' });
        const answer = Promise.resolve('default');
        args[0]?.('default');
        return answer;
      }
      return request.apply(this, args);
    };
  }

  // ---- Card data leaving the page --------------------------------------
  const cards = new Set();
  document.addEventListener(
    'input',
    (event) => {
      const el = event.composedPath?.()[0] ?? event.target;
      if (!(el instanceof HTMLInputElement)) return;
      const card = cardTyped(el.value);
      if (!card || cards.has(card)) return;
      cards.add(card);
      setTimeout(() => cards.delete(card), 10 * 60_000);
    },
    true,
  );
  const carriesCardNumber = (text) => carriesCard(text, cards);
  const moneySeen = new Set();
  const money = (what, host, via) => {
    const key = `${what}:${host}:${via}`;
    if (moneySeen.has(key) || moneySeen.size > 50) return;
    moneySeen.add(key);
    post({ kind: 'money', what, host, via });
  };
  const hostOf = (url) => {
    try {
      return new URL(String(url), location.href).hostname;
    } catch {
      return '';
    }
  };
  const textOf = (body) => {
    try {
      if (body == null) return '';
      if (typeof body === 'string') return body;
      if (body instanceof URLSearchParams) return body.toString();
      if (typeof FormData !== 'undefined' && body instanceof FormData) return [...body.values()].filter((v) => typeof v === 'string').join(' ');
    } catch {}
    return '';
  };
  const watchSend = (host, body, via) => {
    if (!cards.size || !host || host === location.hostname) return;
    const text = textOf(body);
    if (text && carriesCardNumber(text)) money('leak', host, via);
  };
  const watchUrl = (url, via) => {
    const host = hostOf(url);
    if (!host) return;
    if (isTestnetRpc(host)) money('rpc', host, via);
    if (cards.size && host !== location.hostname && carriesCardNumber(String(url))) money('leak', host, via);
  };

  const socketSend = globalThis.WebSocket?.prototype.send;
  if (socketSend) {
    WebSocket.prototype.send = function (data) {
      try { watchSend(hostOf(this.url), data, 'WebSocket'); } catch {}
      return socketSend.call(this, data);
    };
  }
  const channelSend = globalThis.RTCDataChannel?.prototype.send;
  if (channelSend) {
    RTCDataChannel.prototype.send = function (data) {
      // A data channel has no host; any card number on one is a leak.
      try { if (carriesCardNumber(textOf(data))) money('leak', 'a WebRTC peer', 'WebRTC'); } catch {}
      return channelSend.call(this, data);
    };
  }
  const fetchOriginal = globalThis.fetch;
  if (fetchOriginal) {
    globalThis.fetch = function (input, init) {
      try {
        const url = typeof input === 'string' || input instanceof URL ? String(input) : input?.url;
        watchUrl(url, 'fetch');
        watchSend(hostOf(url), init?.body, 'fetch');
      } catch {}
      return fetchOriginal.apply(this, arguments);
    };
  }
  const xhrOpen = XMLHttpRequest.prototype.open;
  const xhrSend = XMLHttpRequest.prototype.send;
  const xhrUrls = new WeakMap();
  XMLHttpRequest.prototype.open = function (method, url) {
    try { xhrUrls.set(this, url); watchUrl(url, 'XHR'); } catch {}
    return xhrOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function (body) {
    try { watchSend(hostOf(xhrUrls.get(this)), body, 'XHR'); } catch {}
    return xhrSend.apply(this, arguments);
  };
  const beacon = navigator.sendBeacon;
  if (beacon) {
    navigator.sendBeacon = function (url, data) {
      try { watchUrl(url, 'beacon'); watchSend(hostOf(url), data, 'beacon'); } catch {}
      return beacon.apply(this, arguments);
    };
  }
  const imgSrc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
  if (imgSrc?.set) {
    Object.defineProperty(HTMLImageElement.prototype, 'src', {
      ...imgSrc,
      set(value) {
        try { watchUrl(value, 'image ping'); } catch {}
        return imgSrc.set.call(this, value);
      },
    });
  }
  const setItem = Storage.prototype.setItem;
  Storage.prototype.setItem = function (key, value) {
    try { if (carriesCardNumber(`${key} ${value}`)) money('stash', location.hostname, 'localStorage'); } catch {}
    return setItem.apply(this, arguments);
  };
  const cookie = Object.getOwnPropertyDescriptor(Document.prototype, 'cookie');
  if (cookie?.set) {
    Object.defineProperty(Document.prototype, 'cookie', {
      ...cookie,
      set(value) {
        try { if (carriesCardNumber(String(value).split(';')[0])) money('stash', location.hostname, 'cookie'); } catch {}
        return cookie.set.call(this, value);
      },
    });
  }

  // ---- Wallet signing requests ------------------------------------------
  if (window.top === window) {
    const ASK = /^(eth_requestAccounts|eth_sign|eth_signTypedData(_v[34])?|personal_sign|eth_sendTransaction|wallet_sendCalls)$/;
    const waiting = new Map();
    let next = 0;
    window.addEventListener('message', (event) => {
      if (event.source !== window) return;
      const d = event.data;
      const entry = waiting.get(d?.id);
      if (!entry) return;
      if (d.__scout === 'wallet-ack') entry.acked = true;
      if (d.__scout === 'wallet-answer') {
        waiting.delete(d.id);
        entry.resolve(d.answer === 'cancel' ? 'cancel' : 'go');
      }
    });
    // Scout's isolated side acknowledges at once; with no acknowledgement
    // (Scout reloading, a frame without it) the request goes straight on.
    const ask = (method, decoded) =>
      new Promise((resolve) => {
        const id = `w${++next}-${Math.random().toString(36).slice(2)}`;
        const entry = { resolve, acked: false };
        waiting.set(id, entry);
        window.postMessage({ __scout: 'wallet-ask', id, method, decoded }, '*');
        setTimeout(() => {
          if (!entry.acked && waiting.delete(id)) resolve('go');
        }, 800);
      });
    const rejected = () => Object.assign(new Error('User rejected the request.'), { code: 4001 });

    const hooked = new WeakSet();
    const hook = (provider) => {
      if (!provider || typeof provider.request !== 'function' || hooked.has(provider)) return;
      hooked.add(provider);
      const request = provider.request;
      const wrapped = async function (args) {
        const method = String(args?.method ?? '');
        if (ASK.test(method)) {
          let decoded = null;
          try { decoded = decodeWalletRequest(args); } catch {}
          if ((await ask(method, decoded)) === 'cancel') throw rejected();
        }
        return request.apply(this, arguments);
      };
      try {
        provider.request = wrapped;
      } catch {}
      if (provider.request !== wrapped) {
        try { Object.defineProperty(provider, 'request', { value: wrapped, configurable: true, writable: true }); } catch {}
      }
    };
    const look = () => {
      try { hook(window.ethereum); } catch {}
      try { for (const p of window.ethereum?.providers ?? []) hook(p); } catch {}
    };
    window.addEventListener('eip6963:announceProvider', (event) => {
      try { hook(event.detail?.provider); } catch {}
    });
    window.addEventListener('ethereum#initialized', look);
    for (const ms of [0, 50, 300, 1000, 3000, 8000]) setTimeout(look, ms);
  }
})();
