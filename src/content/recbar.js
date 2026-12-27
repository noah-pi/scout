// A small bar on the page while Scout records this tab: a red dot, the time,
// and Stop. It lets the side panel stay closed during a recording. Injected
// on demand by the worker, once per page; a second injection only re-binds.
import { UI } from './ui.js';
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
      :host { all: initial; position: fixed; right: 16px; bottom: 16px; z-index: 2147483647; }
      .bar { display: flex; align-items: center; gap: 10px; padding: 6px 6px 6px 12px; border-radius: 999px;
        background: rgba(32, 33, 36, .88); color: #fff; font: 500 13px/1 ${UI.font};
        box-shadow: 0 2px 12px rgba(0, 0, 0, .25); backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px); }
      .mark { width: 16px; height: 16px; fill: #fff; opacity: .9; }
      .dot { width: 8px; height: 8px; border-radius: 50%; background: #f28b82; animation: pulse 1.6s ease-in-out infinite; }
      .time { font-variant-numeric: tabular-nums; min-width: 34px; }
      button { all: unset; cursor: pointer; font: 500 13px/1 ${UI.font}; border-radius: 999px; }
      .stop { padding: 7px 12px; background: #fff; color: ${UI.stop}; }
      .stop:hover { background: #f1f3f4; }
      .x { width: 26px; height: 26px; display: grid; place-items: center; color: #dadce0; }
      .x:hover { background: rgba(255, 255, 255, .12); }
      button:focus-visible { outline: 2px solid #8ab4f8; outline-offset: 2px; }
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
    x.className = 'x';
    x.textContent = '×';
    x.title = 'Hide this bar. Alt+Shift+R still stops the recording.';
    x.setAttribute('aria-label', 'Hide');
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
