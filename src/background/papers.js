// Free copies of papers. One lookup at OpenAlex by DOI, without a key, an
// email address or cookies. Runs on a click, or as papers open if you turn
// that on in Settings → Reading.
import { cleanDoi, freeCopyFrom } from '../shared/papers.js';
import { addReceipt, cached } from './store.js';

const DAY = 86_400_000;
const FIELDS = 'id,title,open_access,best_oa_location,locations';

async function lookUp(doi, auto, page) {
  // Test hook: the e2e tests serve OpenAlex locally.
  const { openAlexBase } = await chrome.storage.local.get('openAlexBase');
  const base = openAlexBase || 'https://api.openalex.org';
  // A paper that isn't free today may be next week, so nothing is kept long.
  return cached(`free:${doi}`, 3 * DAY, async () => {
    const res = await fetch(`${base}/works/doi:${encodeURI(doi)}?select=${FIELDS}`, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(15_000) });
    await addReceipt({ service: new URL(base).hostname, sent: `the DOI ${doi}`, reason: auto ? 'Free copies of papers, looked up as they open' : 'You asked for a free copy of a paper', page });
    if (res.status === 404) return { known: false, copy: null };
    if (res.status === 429) throw new Error('OpenAlex has had enough requests from this connection for now. Try again tomorrow.');
    if (!res.ok) throw new Error(`OpenAlex answered ${res.status}.`);
    return { known: true, copy: freeCopyFrom(await res.json()) };
  });
}

export function installPapers({ handlers }) {
  Object.assign(handlers, {
    async freeCopy({ doi, page, auto = false }, sender) {
      const id = cleanDoi(doi);
      if (!id) throw new Error('No DOI on this page, so there’s no paper to look up.');
      return { doi: id, ...(await lookUp(id, Boolean(auto), sender?.tab?.url ? new URL(sender.tab.url).hostname : String(page ?? ''))) };
    },
  });
}
