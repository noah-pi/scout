// Builds rules/clean-urls.json from ClearURLs' rules (data/clearurls.json) and
// Scout's share-button rules, so addresses you type, paste or open from
// another app are cleaned before the request leaves. Offline; run by
// update-lists after it fetches a fresh data/clearurls.json, or on its own:
//
//   node scripts/clean-rules.mjs
//
// Chrome's rules can only remove parameters by exact name, so a ClearURLs
// rule that is a pattern ("utm(?:_[a-z_]*)?") is spelled out where it can be
// ("srs?" → sr, srs) and otherwise left to the click-time and copy cleaners,
// which run the patterns themselves.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { KEEP, SHARE, SKIP_RULES } from '../src/shared/cleanurl.js';

const out = (path) => new URL(`../${path}`, import.meta.url);

// "srs?" → ["sr", "srs"]; "fb_(?:source|ref)" → ["fb_source", "fb_ref"].
// Returns null for anything with a character class or repetition.
export function expandRule(rule) {
  let r = rule.replace(/^\(\?:%3F\)\?/, '');
  if (/[[\]*+{}\\^$.]/.test(r.replace(/\\\./g, ''))) return null;
  r = r.replace(/\\\./g, '.');
  let forms = [''];
  for (let i = 0; i < r.length; ) {
    if (r.startsWith('(?:', i)) {
      const end = r.indexOf(')', i);
      if (end < 0 || r.slice(i + 3, end).includes('(')) return null;
      const options = r.slice(i + 3, end).split('|');
      const optional = r[end + 1] === '?';
      forms = forms.flatMap((f) => [...options.map((o) => f + o), ...(optional ? [f] : [])]);
      i = end + (optional ? 2 : 1);
    } else if (r[i + 1] === '?') {
      forms = forms.flatMap((f) => [f + r[i], f]);
      i += 2;
    } else if (/[()|?]/.test(r[i])) {
      return null;
    } else {
      forms = forms.map((f) => f + r[i]);
      i += 1;
    }
    if (forms.length > 16) return null;
  }
  return forms.filter((f) => f && /^[\w.-]+$/.test(f) && !KEEP.test(f));
}

const exactNames = (rules) => [...new Set(rules.filter((r) => !SKIP_RULES.has(r)).flatMap((r) => expandRule(r) ?? []))];

// RE2, which Chrome uses for rule patterns, has no look-around or
// back-references. Patterns that need them are left to the cleaners.
const re2Safe = (s) => typeof s === 'string' && s.length < 400 && !/\(\?[=!<]|\\[1-9]/.test(s);

export function buildCleanRules(data) {
  const providers = data.providers ?? {};
  const global = providers.globalRules;
  // The last SHARE entry matches every host: Scout's global list.
  const scoutGlobal = SHARE.at(-1)[1];
  const globalNames = [...new Set([...scoutGlobal, ...exactNames(global?.rules ?? [])])].sort();

  const rules = [];
  let id = 1;
  const redirect = (removeParams, condition, priority = 1) =>
    rules.push({ id: id++, priority, action: { type: 'redirect', redirect: { transform: { queryTransform: { removeParams } } } }, condition: { ...condition, resourceTypes: ['main_frame'] } });

  // 1: every site. Only addresses with a query string are looked at; Chrome
  // ignores a redirect that wouldn't change the address.
  redirect(globalNames, { urlFilter: '?' });

  // Share-button parameters, per site. Priority 2, so they win over the
  // global rule, which is why each carries the global names too: Chrome
  // applies one redirect per request.
  for (const [domains, names] of SHARE.slice(0, -1)) {
    redirect([...new Set([...names, ...globalNames])], { requestDomains: domains, urlFilter: '?' }, 2);
  }

  // ClearURLs' site rules, priority 2. Those whose pattern RE2 can't run, or
  // that have no exact names, are left to the cleaners.
  let skipped = 0;
  for (const [name, p] of Object.entries(providers)) {
    if (name === 'globalRules' || p.completeProvider) continue;
    const names = exactNames(p.rules ?? []);
    if (!names.length) continue;
    if (!re2Safe(p.urlPattern) || !p.urlPattern.startsWith('^')) {
      skipped++;
      continue;
    }
    redirect([...new Set([...names, ...globalNames])], { regexFilter: `${p.urlPattern}[^#]*\\?` }, 2);
  }

  // ClearURLs' exceptions (sign-in pages, payment handoffs) are left alone:
  // an allow rule at priority 3 outranks the cleaning rules there.
  const exceptions = new Set();
  for (const [name, p] of Object.entries(providers)) {
    if (p.completeProvider) continue;
    if (name !== 'globalRules' && !exactNames(p.rules ?? []).length) continue;
    for (const e of p.exceptions ?? []) if (re2Safe(e)) exceptions.add(e);
  }
  for (const e of exceptions) rules.push({ id: id++, priority: 3, action: { type: 'allow' }, condition: { regexFilter: e, resourceTypes: ['main_frame'] } });

  // AMP copies on Google's and Bing's caches go to the publisher's own page.
  rules.push({ id: id++, priority: 2, action: { type: 'redirect', redirect: { regexSubstitution: 'https://\\1' } }, condition: { regexFilter: '^https?://(?:www\\.)?(?:google\\.[a-z.]+|bing\\.com)/amp/s/([^#]+)', resourceTypes: ['main_frame'] } });
  rules.push({ id: id++, priority: 2, action: { type: 'redirect', redirect: { regexSubstitution: 'https://\\1' } }, condition: { regexFilter: '^https?://[a-z0-9-]+\\.cdn\\.ampproject\\.org/[cv]/s/([^#]+)', resourceTypes: ['main_frame'] } });
  return { rules, skipped, regexCount: rules.filter((r) => r.condition.regexFilter).length };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const data = JSON.parse(readFileSync(out('data/clearurls.json'), 'utf8'));
  const { rules, skipped, regexCount } = buildCleanRules(data);
  writeFileSync(out('rules/clean-urls.json'), `${JSON.stringify(rules, null, 2)}\n`);
  console.log(`rules/clean-urls.json: ${rules.length} rules (${regexCount} regex; ${skipped} ClearURLs sites left to the cleaners)`);
}
