// The toolbar icon closes an open panel, as it opens a closed one.
export function closeOnIcon() {
  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type !== 'iconPressed') return;
    Promise.all([chrome.tabs.getCurrent(), chrome.windows.getCurrent()]).then(([tab, win]) => !tab && win.id === message.windowId && window.close());
  });
}
