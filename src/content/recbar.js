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

  const esc = (e) => e.key === 'Escape' && letGo();
  const hide = () => {
    removeEventListener('keydown', esc, true);
    clearInterval(timer);
    host?.remove();
    host = null;
  };

  // A box drawn, and one click short of a recording.
  const wait = (area) => {
    const ping = () => chrome.runtime.sendMessage({ type: 'boxWaits', area }).catch(() => {});
    addEventListener('keydown', esc, true);
    timer = setInterval(ping, 15_000);
    ping();
  };
  const letGo = () => {
    hide();
    chrome.runtime.sendMessage({ type: 'boxWaits', area: null }).catch(() => {});
  };

  const show = (recording) => {
    hide();
    host = document.createElement('scout-recbar');
    const root = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = `
      ${TOOL_CSS}
      :host { all: initial; position: fixed; z-index: 2147483647; }
      .frame.waiting { outline-color: var(--blue); box-shadow: 0 0 0 99999px rgba(0, 0, 0, .36); }
      .frame { position: fixed; outline: 2px solid var(--stop); outline-offset: 3px; border-radius: 1px; pointer-events: none; }
      .bar { position: relative; left: auto; bottom: auto; z-index: 1; transform: none; gap: 10px; padding: 6px 8px 6px 14px; }
      .mark { width: 16px; height: 16px; fill: currentColor; }
      .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--stop); animation: pulse 1.6s ease-in-out infinite; }
      .time { font-variant-numeric: tabular-nums; min-width: 34px; font-weight: 500; }
      .ask { white-space: normal; max-width: 420px; line-height: 1.4; }
      .ask small { font-size: 12px; color: var(--quiet); }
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
    if (recording.says) {
      x.textContent = 'OK';
      x.title = '';
      bar.setAttribute('aria-label', 'Scout');
      bar.append(rangerNode('mark'), Object.assign(document.createElement('span'), { textContent: recording.says }), x);
      timer = setTimeout(hide, 12_000);
    } else if (recording.waiting) {
      const mac = /Mac/.test(navigator.platform);
      const keys = recording.keys && (mac ? recording.keys : recording.keys.replace(/\+/g, ' + '));
      const ask = document.createElement('span');
      ask.className = 'ask';
      ask.append(Object.assign(document.createElement('b'), { textContent: 'One more click to record: ' }), `press Scout’s icon in the toolbar${keys ? `, or ${keys}` : ''}.`, document.createElement('br'), Object.assign(document.createElement('small'), { textContent: 'Once per tab, until it goes to another site.' }));
      x.textContent = 'Cancel';
      x.title = '';
      x.onclick = letGo;
      bar.setAttribute('aria-label', 'Scout needs one more click');
      bar.append(rangerNode('mark'), ask, x);
    } else bar.append(rangerNode('mark'), dot, time, stop, pause, x);
    root.append(style, bar);
    const { area } = recording;
    if (area) {
      const frame = document.createElement('div');
      frame.className = recording.waiting ? 'frame waiting' : 'frame';
      Object.assign(frame.style, { left: `${area.x}px`, top: `${area.y}px`, width: `${area.width}px`, height: `${area.height}px` });
      root.prepend(frame);
    }
    const tick = () => (time.textContent = clock(recording));
    if (recording.waiting) wait(area);
    else if (!recording.says) {
      tick();
      timer = setInterval(tick, 500);
    }
    document.documentElement.append(host);
    // Waiting, it sits up by the toolbar, where the click is wanted.
    const [left, top] = recording.waiting ? [Math.max(12, innerWidth - bar.offsetWidth - 16), 16] : barCorner(area ?? { x: 0, y: 0, width: 0, height: 0 }, { w: bar.offsetWidth, h: bar.offsetHeight, W: innerWidth, H: innerHeight });
    Object.assign(host.style, { left: `${left}px`, top: `${top}px` });
  };

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type !== 'recBar') return;
    if (message.says) show({ says: String(message.says) });
    else if (message.show) show({ ...message, started: Number(message.started) || Date.now() });
    else hide();
  });
}
