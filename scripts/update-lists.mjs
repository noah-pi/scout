// Refreshes the third-party lists Scout ships with. Needs network; run it
// every few weeks, then `npm test` and commit the results.
//
//   rules/easyprivacy.json        block rules   (uBO Lite's DNR build of EasyPrivacy, GPLv3)
//   rules/easyprivacy-allow.json  allow rules   (same source; kept apart so the ledger only counts blocks)
//   rules/easylist.json           ad block rules (uBO Lite's DNR build of EasyList, GPLv3 / CC BY-SA)
//   rules/easylist-allow.json     its allow rules
//   rules/*-redirect.json         redirect rules whose stand-in file Scout ships (web_accessible_resources/)
//   data/entities.json            domain → owning company (DuckDuckGo Tracker Radar, CC BY-NC-SA 4.0)
//   data/ai-sites.json            AI-heavy sites for the search slop filter (laylavish HUGE AI Blocklist, CC0)
//   data/c2pa-trust.pem           the official C2PA trust list (c2pa-org/conformance-public)
//   data/clearurls.json           ClearURLs' tracking-parameter rules (LGPL-3.0); rules/clean-urls.json is built from it
//   data/tech.json                what sites are built with (enthec/webappanalyzer, GPL-3.0), for "What it's built with"
import { readdirSync, writeFileSync } from 'node:fs';
import { buildCleanRules } from './clean-rules.mjs';
import { compactTech } from '../src/shared/techstack.js';

const UBOL = 'https://raw.githubusercontent.com/uBlockOrigin/uBOL-home/main/chromium/rulesets/main';
const EASYPRIVACY = `${UBOL}/easyprivacy.json`;
const EASYLIST = `${UBOL}/easylist.json`;
const C2PA_TRUST = 'https://raw.githubusercontent.com/c2pa-org/conformance-public/main/trust-list/C2PA-TRUST-LIST.pem';
const AI_SITES = 'https://raw.githubusercontent.com/laylavish/uBlockOrigin-HUGE-AI-Blocklist/main/list_uBlacklist.txt';
const CLEARURLS = 'https://gitlab.com/ClearURLs/rules/-/raw/master/data.min.json';
const ENTITY_MAP = 'https://raw.githubusercontent.com/duckduckgo/tracker-radar/main/build-data/generated/entity_map.json';

const WEBAPP = 'https://raw.githubusercontent.com/enthec/webappanalyzer/main/src';

const out = (path) => new URL(`../${path}`, import.meta.url);

async function json(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

// Redirect rules point at uBO's stand-in scripts; Scout keeps those whose
// file it ships in web_accessible_resources/. The header rules rewrite CSP on
// a handful of piracy sites and are dropped.
export function splitEasyPrivacy(rules, resources = []) {
  const block = rules.filter((r) => r.action.type === 'block');
  const allow = rules.filter((r) => r.action.type === 'allow');
  const have = new Set(resources.map((f) => `/web_accessible_resources/${f}`));
  const redirect = rules.filter((r) => r.action.type === 'redirect' && have.has(r.action.redirect?.extensionPath));
  return { block, allow, redirect };
}

// Keeps only the certificate blocks; the published list has "Subject" notes
// between them.
export function pemBlocks(text) {
  return (text.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? []).join('\n') + '\n';
}

// uBlacklist format: match patterns (*://*.example.com/*) and /regex/ lines.
export function parseUBlacklist(text) {
  const domains = new Set();
  const patterns = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith('!')) continue;
    const m = line.match(/^\*:\/\/(?:\*\.)?([a-z0-9.-]+)\/\*$/i);
    if (m) domains.add(m[1].toLowerCase());
    else if (/^\/.+\/$/.test(line)) patterns.push(line.slice(1, -1));
  }
  return { domains: [...domains].sort(), patterns };
}

export function compactEntities(entityMap) {
  return Object.entries(entityMap)
    .map(([name, entity]) => [entity.displayName || name, [...new Set(entity.properties ?? [])].sort()])
    .filter(([, domains]) => domains.length)
    .sort((a, b) => a[0].localeCompare(b[0]));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const resources = readdirSync(out('web_accessible_resources'));
  for (const [name, url] of [['easyprivacy', EASYPRIVACY], ['easylist', EASYLIST]]) {
    const { block, allow, redirect } = splitEasyPrivacy(await json(url), resources);
    writeFileSync(out(`rules/${name}.json`), JSON.stringify(block) + '\n');
    writeFileSync(out(`rules/${name}-allow.json`), JSON.stringify(allow) + '\n');
    writeFileSync(out(`rules/${name}-redirect.json`), JSON.stringify(redirect) + '\n');
    console.log(`${name}: ${block.length} block, ${allow.length} allow, ${redirect.length} redirect`);
  }

  const res = await fetch(AI_SITES);
  if (!res.ok) throw new Error(`${AI_SITES}: HTTP ${res.status}`);
  const aiSites = parseUBlacklist(await res.text());
  writeFileSync(out('data/ai-sites.json'), JSON.stringify(aiSites) + '\n');
  console.log(`ai sites: ${aiSites.domains.length} domains, ${aiSites.patterns.length} patterns`);

  const trust = await fetch(C2PA_TRUST);
  if (!trust.ok) throw new Error(`${C2PA_TRUST}: HTTP ${trust.status}`);
  const pem = pemBlocks(await trust.text());
  writeFileSync(out('data/c2pa-trust.pem'), pem);
  console.log(`c2pa trust list: ${pem.split('BEGIN CERTIFICATE').length - 1} certificates`);

  const entities = compactEntities(await json(ENTITY_MAP));
  writeFileSync(out('data/entities.json'), JSON.stringify(entities) + '\n');
  console.log(`entities: ${entities.length} companies, ${entities.reduce((n, [, d]) => n + d.length, 0)} domains`);

  const clearurls = await json(CLEARURLS);
  writeFileSync(out('data/clearurls.json'), JSON.stringify(clearurls) + '\n');
  const clean = buildCleanRules(clearurls);
  writeFileSync(out('rules/clean-urls.json'), `${JSON.stringify(clean.rules, null, 2)}\n`);
  console.log(`clean links: ${Object.keys(clearurls.providers ?? {}).length} ClearURLs sites, ${clean.rules.length} Chrome rules (${clean.regexCount} regex)`);

  const technologies = {};
  for (const letter of '_abcdefghijklmnopqrstuvwxyz') Object.assign(technologies, await json(`${WEBAPP}/technologies/${letter}.json`));
  const tech = compactTech(technologies, await json(`${WEBAPP}/categories.json`));
  writeFileSync(out('data/tech.json'), JSON.stringify(tech) + '\n');
  console.log(`tech: ${tech.tech.length} fingerprints in ${Object.keys(tech.cats).length} categories`);
}
