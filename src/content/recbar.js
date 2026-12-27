// A small bar on the page while Scout records this tab: a red dot, the time,
// and Stop. It lets the side panel stay closed during a recording. Injected
// on demand by the worker, once per page; a second injection only re-binds.
import { TOOL_CSS } from './dom.js';
import { rangerNode } from '../shared/mark.js';

if (!globalThis.__scoutRecBar) {
  globalThis.__scoutRecBar = true;
  let host = null;
  let timer = 0;

  const mmss = (ms) => {
    const s = Math.max(0, Math.floor(ms / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };

  const hide = () => {
    clearInterval(timer);
    host?.remove();
    host = null;
  };

  const show = (started) => {
    hide();
    host = document.createElement('scout-recbar');
    const root = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = `
      ${TOOL_CSS}
      :host { all: initial; position: fixed; right: 16px; bottom: 16px; z-index: 2147483647; }
      .bar { position: static; transform: none; gap: 10px; padding: 6px 8px 6px 14px; }
      .mark { width: 16px; height: 16px; fill: currentColor; }
      .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--stop); animation: pulse 1.6s ease-in-out infinite; }
      .time { font-variant-numeric: tabular-nums; min-width: 34px; font-weight: 500; }
      .hide { padding: 6px 8px; border-color: transparent; color: var(--quiet); }
      .stop { background: var(--stop); border-color: var(--stop); color: var(--stop-paper); }
      .stop:hover { background: var(--stop); filter: brightness(1.08); }
      @keyframes pulse { 50% { opacity: .35; } }
      @media (prefers-reduced-motion: reduce) { .dot { animation: none; } }`;
    const bar = document.createElement('div');
    bar.className = 'bar';
    bar.setAttribute('role', 'status');
    bar.setAttribute('aria-label', 'Scout is recording this tab');
    const dot = document.createElement('span');
    dot.className = 'dot';
    const time = document.createElement('span');
    time.className = 'time';
    const stop = document.createElement('button');
    stop.className = 'stop';
    stop.textContent = 'Stop';
    stop.title = 'Stop recording (Alt+Shift+R)';
    stop.onclick = () => {
      stop.textContent = 'Saving…';
      chrome.runtime.sendMessage({ type: 'stopRecording' }).catch(() => {});
    };
    const x = document.createElement('button');
    x.className = 'hide';
    x.textContent = 'Hide';
    x.title = 'Hide this bar. Alt+Shift+R still stops the recording.';
    x.onclick = hide;
    bar.append(rangerNode('mark'), dot, time, stop, x);
    root.append(style, bar);
    const tick = () => (time.textContent = mmss(Date.now() - started));
    tick();
    timer = setInterval(tick, 500);
    document.documentElement.append(host);
  };

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type !== 'recBar') return;
    if (message.show) show(Number(message.started) || Date.now());
    else hide();
  });
}
