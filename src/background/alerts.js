// How Scout gets your attention when the panel is closed. Three tiers, from
// quietest to loudest:
//   1. The toolbar badge on the tab itself: • worth a look, ! stop.
//   2. A blue dot on the icon for warnings you haven't seen in the Log,
//      which clears when you open the panel.
//   3. A native Chrome notification, only for things that happen while you're
//      looking elsewhere: a page stopped in a background tab, a watched story
//      edited. At most one per kind every ten minutes, and six a day.
// Nothing Scout draws on a page ever reassures; a page could fake that.

import { currentGuards } from './guards.js';

const UNREAD_COLOR = '#0B57D0';
const PER_KIND_MS = 10 * 60 * 1000;
const DAILY_CAP = 6;

// Unread warnings: a count in local storage, shown as a dot.
export async function markUnread() {
  if (!currentGuards().unreadDot) return;
  const { unread = 0 } = await chrome.storage.local.get('unread');
  await chrome.storage.local.set({ unread: unread + 1 });
  await refreshBadges();
}

export async function clearUnread() {
  await chrome.storage.local.set({ unread: 0 });
  await refreshBadges();
}

export async function hasUnread() {
  if (!currentGuards().unreadDot) return false;
  const { unread = 0 } = await chrome.storage.local.get('unread');
  return unread > 0;
}

// Badges are per tab, so a change in unread state repaints each tab's badge.
let repaint = null;
export function onRepaint(fn) {
  repaint = fn;
}
async function refreshBadges() {
  if (!repaint) return;
  const tabs = await chrome.tabs.query({}).catch(() => []);
  await Promise.all(tabs.map((t) => repaint(t.id).catch(() => {})));
}
export const unreadBadge = { text: '•', color: UNREAD_COLOR };

// A native notification, rate-limited. `tabId` is focused when it's clicked.
export async function notify({ kind, title, message, context = '', tabId = null }) {
  if (!currentGuards().desktopAlerts) return false;
  const now = Date.now();
  const day = new Date().toDateString();
  const { alertLog = { day, count: 0, last: {} } } = await chrome.storage.session.get('alertLog');
  const log = alertLog.day === day ? alertLog : { day, count: 0, last: {} };
  if (log.count >= DAILY_CAP || now - (log.last[kind] ?? 0) < PER_KIND_MS) return false;
  log.count += 1;
  log.last[kind] = now;
  await chrome.storage.session.set({ alertLog: log });
  const id = `scout-alert-${kind}-${now}`;
  if (tabId) {
    const { alertTabs = {} } = await chrome.storage.session.get('alertTabs');
    await chrome.storage.session.set({ alertTabs: { ...alertTabs, [id]: tabId } });
  }
  chrome.notifications.create(id, { type: 'basic', iconUrl: chrome.runtime.getURL('icons/icon-128.png'), title, message: String(message).slice(0, 240), contextMessage: context, priority: 1 });
  return true;
}

// Is this tab the one you're looking at?
export async function isInView(tabId) {
  const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }).catch(() => []);
  if (active?.id !== tabId) return false;
  const win = await chrome.windows.getLastFocused().catch(() => null);
  return Boolean(win?.focused);
}

export function installAlerts() {
  chrome.notifications.onClicked.addListener(async (id) => {
    if (!id.startsWith('scout-alert-')) return;
    chrome.notifications.clear(id);
    const { alertTabs = {} } = await chrome.storage.session.get('alertTabs');
    const tabId = alertTabs[id];
    const tab = tabId ? await chrome.tabs.get(tabId).catch(() => null) : null;
    const windowId = tab?.windowId ?? (await chrome.windows.getLastFocused().catch(() => null))?.id;
    if (tab) await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
    if (windowId) {
      await chrome.windows.update(windowId, { focused: true }).catch(() => {});
      // Chrome treats a notification click as a gesture on recent versions;
      // where it doesn't, the badge still points the way.
      chrome.sidePanel.open({ windowId }).catch(() => {});
    }
  });
}
