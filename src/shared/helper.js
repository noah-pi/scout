// Talks to the video helper on your Mac (helper/scout_video.py) over Chrome's
// native messaging. Used by the worker, and by the setup page: Chrome gives a
// newly allowed permission only to pages opened after it, so right after you
// press Allow the worker can't reach the helper until it next restarts, and
// the setup page does the saving meanwhile.
const HELPER = 'com.noahpi.scout_video';

export async function helperState() {
  const allowed = await chrome.permissions.contains({ permissions: ['nativeMessaging'] });
  const reachable = Boolean(chrome.runtime.sendNativeMessage);
  if (!allowed || !reachable) return { allowed, reachable, ready: false };
  try {
    const r = await chrome.runtime.sendNativeMessage(HELPER, { type: 'hello' });
    return { allowed, reachable, ready: Boolean(r?.ok) };
  } catch {
    return { allowed, reachable, ready: false };
  }
}

// Saves one address. `tell` hears { phase: 'saving' | 'updating' } as it goes,
// then once { phase: 'saved', file } or { phase: 'failed', kind, text }.
// Returns a function that cancels without another word.
export function helperSave({ url, cookies = false }, tell) {
  const port = chrome.runtime.connectNative(HELPER);
  let over = false;
  const end = (state) => {
    if (over) return;
    over = true;
    port.disconnect();
    if (state) tell(state);
  };
  port.onMessage.addListener((m) => {
    if (over) return;
    if (m.type === 'progress') tell({ phase: 'saving', part: typeof m.part === 'number' ? m.part : null });
    if (m.type === 'updating') tell({ phase: 'updating' });
    if (m.type === 'saved') end({ phase: 'saved', file: String(m.file), text: `Saved to Downloads/${m.file}` });
    if (m.type === 'failed') end({ phase: 'failed', kind: m.kind, text: String(m.error), url });
  });
  port.onDisconnect.addListener(() => {
    void chrome.runtime.lastError;
    end({ phase: 'failed', kind: 'helper', text: 'The video helper stopped before it finished.' });
  });
  port.postMessage({ type: 'save', url, cookies });
  return () => end(null);
}
