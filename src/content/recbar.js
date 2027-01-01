// A small bar on the page while Scout records part of it: a red dot, the time,
// Pause and Stop, with a line around the area. It lets the side panel stay closed during a recording. Injected
// on demand by the worker, once per page; a second injection only re-binds.
import { TOOL_CSS } from './dom.js';
import { rangerNode } from '../shared/mark.js';
import { barCorner, clock } from '../shared/area.js';

if (!globalThis.__scoutRecBar) {
  globalThis.__scoutRecBar = true;
  let host = null;
  let timer = 0;

  const hide = () => {
    clearInterval(timer);
    host?.remove();
    host = null;
  };

  const show = (recording) => {
    hide();
    host = document.createElement('scout-recbar');
    const root = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = `
      ${TOOL_CSS}
      :host { all: initial; position: fixed; z-index: 2147483647; }
      .frame { position: fixed; outline: 2px solid var(--stop); outline-offset: 3px; border-radius: 1px; pointer-events: none; }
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
    bar.setAttribute('aria-label', 'Scout is recording part of this tab');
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
    const pause = document.createElement('button');
    pause.textContent = recording.pausedAt ? 'Resume' : 'Pause';
    pause.onclick = () => chrome.runtime.sendMessage({ type: 'pauseRecording' }).catch(() => {});
    if (recording.pausedAt) dot.style.cssText = 'animation: none; opacity: .35';
    const x = document.createElement('button');
    x.className = 'hide';
    x.textContent = 'Hide';
    x.title = 'Hide this bar. Alt+Shift+R still stops the recording.';
    x.onclick = hide;
    bar.append(rangerNode('mark'), dot, time, stop, pause, x);
    root.append(style, bar);
    const { area } = recording;
    if (area) {
      const frame = document.createElement('div');
      frame.className = 'frame';
      Object.assign(frame.style, { left: `${area.x}px`, top: `${area.y}px`, width: `${area.width}px`, height: `${area.height}px` });
      root.append(frame);
    }
    const tick = () => (time.textContent = clock(recording));
    tick();
    timer = setInterval(tick, 500);
    document.documentElement.append(host);
    const [left, top] = barCorner(area ?? { x: 0, y: 0, width: 0, height: 0 }, { w: bar.offsetWidth, h: bar.offsetHeight, W: innerWidth, H: innerHeight });
    Object.assign(host.style, { left: `${left}px`, top: `${top}px` });
  };

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type !== 'recBar') return;
    if (message.show) show({ ...message, started: Number(message.started) || Date.now() });
    else hide();
  });
}
