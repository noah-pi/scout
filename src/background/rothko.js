// The receipt for Daily Rothko (newtab/newtab.js fetches the pictures). One
// line a day, counting up, so a morning of new tabs doesn't bury the rest.
import { addReceipt } from './store.js';

const SERVICE = 'api.nga.gov';
const SENT = 'which painting to show';
const reason = (n) => `Daily Rothko: ${n} ${n === 1 ? 'painting' : 'paintings'}`;

let queue = Promise.resolve();

async function note() {
  const { receipts = [] } = await chrome.storage.local.get('receipts');
  const today = new Date().toDateString();
  const mine = receipts.find((r) => r.service === SERVICE && r.sent === SENT && new Date(r.at).toDateString() === today);
  if (!mine) return addReceipt({ service: SERVICE, sent: SENT, reason: reason(1) });
  mine.reason = reason((Number(/\d+/.exec(mine.reason)?.[0]) || 0) + 1);
  await chrome.storage.local.set({ receipts });
}

export function installRothko({ handlers }) {
  handlers.rothkoFetched = (_message, sender) => {
    if (!sender.url?.startsWith(chrome.runtime.getURL('src/newtab/')) && !sender.url?.startsWith('chrome://newtab')) throw new Error('Not the new tab page.');
    queue = queue.catch(() => {}).then(note);
    return queue;
  };
}
