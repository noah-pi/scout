// Wallet signing requests, in plain words. Drainers rarely steal a recovery
// phrase; they get you to sign something that hands over your tokens: a
// Permit or Permit2 signature (free, no gas, looks like "sign a message"),
// an unlimited approval, approval for all your NFTs, or an EIP-7702
// delegation of your account to their code. ScamSniffer counted $83.85M
// lost to drainers in 2025; the largest single theft was one Permit.
// Scout decodes the request before your wallet shows it. Pure.

const UNLIMITED = 2n ** 255n; // anything this large is "all of it, forever"
const NEAR_UNLIMITED = 10n ** 30n;

export const short = (addr) => {
  const a = String(addr ?? '');
  return /^0x[0-9a-f]{40}$/i.test(a) ? `${a.slice(0, 6)}…${a.slice(-4)}` : a.slice(0, 20);
};

const big = (v) => {
  try {
    if (typeof v === 'bigint') return v;
    if (typeof v === 'number') return BigInt(Math.trunc(v));
    return BigInt(String(v ?? '0'));
  } catch {
    return 0n;
  }
};
const isMax = (v) => big(v) >= NEAR_UNLIMITED || big(v) >= UNLIMITED;
// uint160 max (Permit2 amounts) and uint256 max both count.
const amountText = (v) => (isMax(v) ? 'unlimited' : `${big(v)} units of`);

function parseTyped(params) {
  for (const p of params ?? []) {
    if (p && typeof p === 'object' && p.types && p.message) return p;
    if (typeof p === 'string' && p.trim().startsWith('{')) {
      try {
        const o = JSON.parse(p);
        if (o?.message) return o;
      } catch {}
    }
  }
  return null;
}

function typedData(params) {
  const d = parseTyped(params);
  if (!d) return null;
  const type = String(d.primaryType ?? '');
  const m = d.message ?? {};
  const token = d.domain?.name ? String(d.domain.name).slice(0, 40) : 'token';
  const via = d.domain?.verifyingContract ? ` (contract ${short(d.domain.verifyingContract)})` : '';
  if (type === 'Permit' && 'allowed' in m) {
    return m.allowed ? { kind: 'permit', risk: 'drain', text: `This signature gives ${short(m.spender)} unlimited use of your ${token}${via}. No transaction, no gas: once signed, they can take it.` } : null;
  }
  if (type === 'Permit') {
    return { kind: 'permit', risk: 'drain', text: `This signature lets ${short(m.spender)} spend ${amountText(m.value)} your ${token}${via}. No transaction, no gas: once signed, they can take it. Drainers use exactly this.` };
  }
  if (type === 'PermitSingle' || type === 'PermitBatch') {
    const details = [m.details ?? []].flat();
    const unlimited = details.some((x) => isMax(x?.amount));
    return { kind: 'permit2', risk: 'drain', text: `This Permit2 signature lets ${short(m.spender)} spend ${unlimited ? 'unlimited amounts of' : ''} ${details.length > 1 ? `${details.length} of your tokens` : 'one of your tokens'}${details[0]?.token ? ` (${short(details[0].token)})` : ''}. Once signed, they can move them without asking again.`.replace(/\s+/g, ' ') };
  }
  if (/^Permit(Batch)?(Witness)?TransferFrom$/.test(type)) {
    const permitted = [m.permitted ?? []].flat();
    return { kind: 'permit2', risk: 'drain', text: `This Permit2 signature lets ${short(m.spender)} transfer ${permitted.length > 1 ? `${permitted.length} of your tokens` : 'your tokens'} out of your wallet, once.` };
  }
  if (type === 'OrderComponents' || (m.offerer && m.consideration && m.offer)) {
    const offerer = String(m.offerer ?? '').toLowerCase();
    const toYou = [m.consideration ?? []].flat().filter((c) => String(c?.recipient ?? '').toLowerCase() === offerer).reduce((a, c) => a + big(c?.startAmount), 0n);
    if (toYou === 0n) return { kind: 'listing', risk: 'drain', text: `This signature lists ${[m.offer ?? []].flat().length} of your items for sale with nothing paid to you. Fake "claim" and "mint" pages use it to take NFTs.` };
    return { kind: 'listing', risk: 'note', text: 'This signature lists items from your wallet for sale.' };
  }
  return null;
}

const word = (data, i) => data.slice(10 + i * 64, 10 + (i + 1) * 64);
const addrAt = (data, i) => `0x${word(data, i).slice(24)}`;
const uintAt = (data, i) => big(`0x${word(data, i) || '0'}`);

export function decodeCall(tx = {}) {
  const data = String(tx.data ?? tx.input ?? '').toLowerCase();
  const to = tx.to ? short(tx.to) : 'a contract';
  if (Array.isArray(tx.authorizationList) && tx.authorizationList.length) {
    const target = tx.authorizationList[0]?.address ?? tx.authorizationList[0]?.contractAddress;
    return { kind: 'delegation', risk: 'drain', text: `This transaction hands control of your account to the code at ${short(target)} (an EIP-7702 delegation). That code can then move everything you hold.` };
  }
  if (!/^0x[0-9a-f]{8}/.test(data)) {
    return big(tx.value) > 0n ? { kind: 'send', risk: 'note', text: `This sends coins from your wallet to ${to}.` } : null;
  }
  switch (data.slice(0, 10)) {
    case '0x095ea7b3': {
      const amount = uintAt(data, 1);
      if (amount === 0n) return null; // a revoke
      return { kind: 'approve', risk: isMax(amount) ? 'drain' : 'approve', text: `This approves ${short(addrAt(data, 0))} to spend ${amountText(amount)} your tokens at ${to}${isMax(amount) ? ', with no limit and no end date' : ''}.` };
    }
    case '0x39509351': {
      const amount = uintAt(data, 1);
      return { kind: 'approve', risk: isMax(amount) ? 'drain' : 'approve', text: `This raises what ${short(addrAt(data, 0))} may spend of your tokens at ${to}${isMax(amount) ? ' to unlimited' : ''}.` };
    }
    case '0xa22cb465':
      return uintAt(data, 1) === 0n ? null : { kind: 'approve-all', risk: 'drain', text: `This gives ${short(addrAt(data, 0))} control of every item you hold in the ${to} collection.` };
    case '0x87517c45': {
      const amount = uintAt(data, 2);
      return { kind: 'approve', risk: isMax(amount) ? 'drain' : 'approve', text: `This Permit2 approval lets ${short(addrAt(data, 1))} spend ${amountText(amount)} your ${short(addrAt(data, 0))} tokens.` };
    }
    case '0xa9059cbb':
      return { kind: 'transfer', risk: 'note', text: `This sends tokens from ${to} to ${short(addrAt(data, 0))}.` };
    case '0x23b872dd':
    case '0x42842e0e':
    case '0xb88d4fde':
      return { kind: 'transfer', risk: 'note', text: `This moves an item or tokens to ${short(addrAt(data, 1))}.` };
    default:
      return null;
  }
}

const RANK = { drain: 3, approve: 2, note: 1 };
const worst = (list) => list.filter(Boolean).sort((a, b) => RANK[b.risk] - RANK[a.risk])[0] ?? null;

// request: { method, params } as passed to window.ethereum.request
export function decodeWalletRequest(request = {}) {
  const method = String(request.method ?? '');
  const params = Array.isArray(request.params) ? request.params : [request.params];
  if (/^eth_signTypedData/.test(method)) return typedData(params);
  if (method === 'eth_sign') {
    return { kind: 'blind-sign', risk: 'drain', text: 'This asks your wallet to sign a raw hash it can\'t show you. That can authorize anything, including a transfer of everything you hold. Legitimate sites almost never ask for it.' };
  }
  if (method === 'eth_sendTransaction') return decodeCall(params[0] ?? {});
  if (method === 'wallet_sendCalls') return worst([params[0]?.calls ?? []].flat().map((c) => decodeCall(c)));
  return null;
}

// What Scout does with a decoded request on a given site.
// site: { trusted, listed }
export function walletVerdict(decoded, site = {}) {
  if (site.listed) return { pause: true, severity: 'hard' };
  if (!decoded) return { pause: false, severity: null };
  if (decoded.risk === 'drain') return site.trusted ? { pause: false, severity: 'info' } : { pause: true, severity: 'soft' };
  return { pause: false, severity: 'info' };
}

// Public crypto-phishing lists: MetaMask's eth-phishing-detect (about
// 120,000 domains) and Phantom's blocklist. Hosts are lowercased and
// stripped of "www." so lookups are exact.
const cleanHost = (h) => String(h ?? '').trim().toLowerCase().replace(/^\*\./, '').replace(/^https?:\/\//, '').replace(/[/:].*$/, '').replace(/^www\./, '').replace(/\.$/, '');
const plausible = (h) => /^[a-z0-9.-]+\.[a-z0-9-]{2,}$/.test(h) && h.length <= 253;

export function parseMetaMask(json) {
  const o = typeof json === 'string' ? JSON.parse(json) : json;
  return {
    block: [...new Set((o?.blacklist ?? []).map(cleanHost).filter(plausible))],
    allow: [...new Set((o?.whitelist ?? []).map(cleanHost).filter(plausible))],
  };
}

export function parsePhantom(yaml) {
  const out = new Set();
  for (const m of String(yaml).matchAll(/^\s*-\s*url:\s*["']?([^"'\s#]+)/gm)) {
    const h = cleanHost(m[1]);
    if (plausible(h)) out.add(h);
  }
  return [...out];
}

// lists: { block: Set, allow: Set }. A host is listed if it or any parent
// domain is on a block list and neither it nor a parent is allowed.
export function walletListed(host, lists) {
  if (!lists?.block?.size) return false;
  const parts = cleanHost(host).split('.');
  const candidates = parts.slice(0, -1).map((_, i) => parts.slice(i).join('.'));
  if (candidates.some((c) => lists.allow?.has(c))) return false;
  return candidates.some((c) => lists.block.has(c));
}
