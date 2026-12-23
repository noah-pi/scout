// Audit of your other extensions: which ones can see or steer what Scout
// protects. An extension with access to every site can read every page,
// including your AI assistants' (the BragJack lesson, Sept 2026). Pure.

const BROAD_HOSTS = /^(<all_urls>|\*:\/\/\*\/\*|https?:\/\/\*\/\*|\*:\/\/\*\.[^/]+\/\*)$/;

const POWERFUL = {
  debugger: 'can drive any tab like a remote control (debugger)',
  nativeMessaging: 'can talk to programs on your computer',
  proxy: 'can route your traffic through any server',
  webRequestBlocking: 'can rewrite your traffic',
  cookies: 'can read your login cookies',
  history: 'can read your browsing history',
  management: 'can turn your other extensions on and off',
  clipboardRead: 'can read your clipboard',
  privacy: 'can change Chrome privacy settings',
  downloads: 'can download and open files',
};

// Chrome installs these itself, through the same door other software uses, so
// it reports them as "sideload" though they come from the Web Store.
const CHROMES_OWN = new Set(['ghbmnnjooekpmoecnnnilnnbdlolhkhi']); // Google Docs Offline

// The sites a match pattern names: "https://*.google.com/*" -> "google.com".
const siteOf = (pattern) => pattern.match(/^[^:]+:\/\/(?:\*\.)?([^/*:]+)/)?.[1] ?? null;
function listSites(hosts) {
  const sites = [...new Set(hosts.map(siteOf).filter(Boolean))];
  if (sites.length <= 3) return sites.join(', ');
  return `${sites.slice(0, 2).join(', ')} and ${sites.length - 2} other sites`;
}

// ext: chrome.management.ExtensionInfo. Returns { risk: 0..3, broad, reasons: [] };
// broad: it can read every site.
export function auditExtension(ext) {
  const reasons = [];
  let risk = 0;
  const hosts = ext.hostPermissions ?? [];
  const broad = hosts.some((h) => BROAD_HOSTS.test(h) && !h.includes('.'));
  if (broad) {
    reasons.push('can read and change every site you visit');
    risk += 2;
  }
  for (const perm of ext.permissions ?? []) {
    // Chrome hands over cookies only for sites the extension may reach.
    if (perm === 'cookies' && !broad) {
      const sites = listSites(hosts);
      if (sites) {
        reasons.push(`can read your login cookies on ${sites}`);
        risk += 1;
      }
    } else if (POWERFUL[perm]) {
      reasons.push(POWERFUL[perm]);
      risk += perm === 'debugger' || perm === 'nativeMessaging' || perm === 'proxy' ? 2 : 1;
    }
  }
  if (ext.installType === 'development' || (ext.installType === 'sideload' && !CHROMES_OWN.has(ext.id))) reasons.push(`installed outside the Chrome Web Store (${ext.installType})`);
  return { risk: Math.min(3, Math.ceil(risk / 2)), broad, reasons };
}

export function auditAll(extensions, selfId) {
  return extensions
    .filter((e) => e.id !== selfId && e.enabled && e.type === 'extension')
    .map((e) => ({ id: e.id, name: e.name, ...auditExtension(e) }))
    .filter((e) => e.reasons.length)
    .sort((a, b) => b.risk - a.risk || a.name.localeCompare(b.name));
}
