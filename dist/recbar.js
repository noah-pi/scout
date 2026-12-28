(()=>{var f={blue:"#1a73e8",blueSoft:"rgba(26, 115, 232, .10)",ink:"#1f1f1f",muted:"#5e5e5e",line:"#c4c7c5",surface:"#ffffff",note:"#b06000",stop:"#b3261e",font:"system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"};var m=`
  :host { color-scheme: light; --ink: #1f1f1f; --paper: #fff; --line: #dfe1e5; --edge: #c4c7c5; --quiet: #5e5e5e; --blue: #0b57d0; --on-blue: #fff; --blue-soft: rgba(26, 115, 232, .12); --field: #f3f5f9;
    --stop: #b3261e; --stop-paper: #fce8e6; --stop-line: #f2b8b5; --stop-ink: #8c1d18; --stop-title: #8c1d18; --warn: #8a5a00; --shadow: 0 1px 3px rgba(0,0,0,.14), 0 10px 28px -8px rgba(0,0,0,.28); }
  @media (prefers-color-scheme: dark) { :host { color-scheme: dark; --ink: #e3e3e3; --paper: #2a2a2b; --line: #48494b; --edge: #5f6368; --quiet: #b4b7bb; --blue: #a8c7fa; --on-blue: #062e6f; --blue-soft: rgba(168, 199, 250, .16); --field: #37393b;
    --stop: #f2b8b5; --stop-paper: #3b2220; --stop-line: #7d3a35; --stop-ink: #f9dedc; --stop-title: #f2b8b5; --warn: #f5c26b; --shadow: 0 1px 3px rgba(0,0,0,.4), 0 10px 28px -8px rgba(0,0,0,.6); } }
  * { box-sizing: border-box; font-family: ${f.font}; -webkit-font-smoothing: antialiased; }
  [hidden] { display: none !important; }
  .bar { position: fixed; left: 50%; bottom: 16px; transform: translateX(-50%); display: flex; align-items: center; gap: 6px; max-width: calc(100vw - 24px); min-height: 46px; padding: 6px 8px 6px 16px;
    border-radius: 999px; background: var(--paper); color: var(--ink); border: 1px solid var(--line); box-shadow: var(--shadow); font-size: 13px; line-height: 1.3; white-space: nowrap; pointer-events: auto; }
  .bar b { font-weight: 600; margin-right: 4px; }
  .bar .hint { color: var(--quiet); margin-right: 8px; overflow: hidden; text-overflow: ellipsis; }
  .card { position: fixed; background: var(--paper); color: var(--ink); border: 1px solid var(--line); border-radius: 12px; box-shadow: var(--shadow); padding: 14px 16px; font-size: 13px; line-height: 1.45; pointer-events: auto; }
  button { all: unset; box-sizing: border-box; cursor: pointer; padding: 6px 14px; border-radius: 999px; border: 1px solid var(--edge); font-weight: 500; font-size: 13px; line-height: 1.3; white-space: nowrap; color: var(--ink); text-align: center; }
  button:hover { background: var(--blue-soft); }
  button.primary { background: var(--blue); border-color: var(--blue); color: var(--on-blue); }
  button.primary:hover { filter: brightness(1.08); }
  button:disabled { opacity: .45; cursor: default; }
  input[type=checkbox] { width: 16px; height: 16px; margin: 0; accent-color: var(--blue); }
  button.x { display: grid; place-items: center; width: 28px; height: 28px; padding: 0; border: 0; color: var(--quiet); font-size: 18px; line-height: 1; }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--blue); outline-offset: 2px; }`;var h=["M7.4 14.4C4.6 14.8 3.2 18 3.6 23.4 5.4 22.2 6.8 19.6 8.4 17.4Z","M6.2 17.2a8.2 4.3 0 1 0 16.4 0a8.2 4.3 0 1 0-16.4 0Z","M18 15.6 22 8.4C22.7 7.2 24.6 6.8 25.8 7.8L26.6 8.6 24 17.6Z","M23.57 8.22A3.7 2 40 1 0 29.23 12.98A3.7 2 40 1 0 23.57 8.22Z","M23.6 8 24.4 5.2 25.8 7.4Z","M7.6 18.6 10.2 19.4 9.9 24 10.6 29H8.4L7.7 24.2Z","M10.6 19.8 13.2 20.2 12.8 24.4 13.6 29H11.4L10.6 24.6Z","M19.2 19.8 21.8 19.4 21.7 24.4 22.2 29H20L19.4 24.6Z","M21.4 19 23.8 18.2 25.6 22.2 23.8 25.6 22.2 24.8 23.3 22.6Z","M14.6 14H18.2L17.8 19.8 19.2 21.8 19 22.8 15.8 22.6 16 19.8Z","M13.8 8.4C14.6 7.6 16.8 7.6 17.6 8.6L18.4 14.4H13.4Z","M16.6 9.2 21.4 12.2 20.8 13.4 16 11.2Z","M14.05 6.1a1.65 1.65 0 1 0 3.3 0a1.65 1.65 0 1 0-3.3 0Z","M12.6 4.5a3.1 .8 0 1 0 6.2 0a3.1 .8 0 1 0-6.2 0Z","M14.1 4.5C14.1 2.8 14.8 2.1 15.7 2.1 16.6 2.1 17.3 2.8 17.3 4.5Z"],k=h.map(e=>`<path d="${e}"/>`).join("");function x(e="scout-mark"){let n="http://www.w3.org/2000/svg",t=document.createElementNS(n,"svg");t.setAttribute("viewBox","0 0 32 32"),t.setAttribute("aria-hidden","true"),t.setAttribute("class",e);for(let i of h){let p=document.createElementNS(n,"path");p.setAttribute("d",i),t.append(p)}return t}if(!globalThis.__scoutRecBar){globalThis.__scoutRecBar=!0;let e=null,n=0,t=o=>{let l=Math.max(0,Math.floor(o/1e3));return`${Math.floor(l/60)}:${String(l%60).padStart(2,"0")}`},i=()=>{clearInterval(n),e?.remove(),e=null},p=o=>{i(),e=document.createElement("scout-recbar");let l=e.attachShadow({mode:"closed"}),d=document.createElement("style");d.textContent=`
      ${m}
      :host { all: initial; position: fixed; right: 16px; bottom: 16px; z-index: 2147483647; }
      .bar { position: static; transform: none; gap: 10px; padding: 6px 8px 6px 14px; }
      .mark { width: 16px; height: 16px; fill: currentColor; }
      .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--stop); animation: pulse 1.6s ease-in-out infinite; }
      .time { font-variant-numeric: tabular-nums; min-width: 34px; font-weight: 500; }
      .hide { padding: 6px 8px; border-color: transparent; color: var(--quiet); }
      .stop { background: var(--stop); border-color: var(--stop); color: var(--stop-paper); }
      .stop:hover { background: var(--stop); filter: brightness(1.08); }
      @keyframes pulse { 50% { opacity: .35; } }
      @media (prefers-reduced-motion: reduce) { .dot { animation: none; } }`;let a=document.createElement("div");a.className="bar",a.setAttribute("role","status"),a.setAttribute("aria-label","Scout is recording this tab");let b=document.createElement("span");b.className="dot";let c=document.createElement("span");c.className="time";let r=document.createElement("button");r.className="stop",r.textContent="Stop",r.title="Stop recording (Alt+Shift+R)",r.onclick=()=>{r.textContent="Saving\u2026",chrome.runtime.sendMessage({type:"stopRecording"}).catch(()=>{})};let s=document.createElement("button");s.className="hide",s.textContent="Hide",s.title="Hide this bar. Alt+Shift+R still stops the recording.",s.onclick=i,a.append(x("mark"),b,c,r,s),l.append(d,a);let u=()=>c.textContent=t(Date.now()-o);u(),n=setInterval(u,500),document.documentElement.append(e)};chrome.runtime.onMessage.addListener(o=>{o?.type==="recBar"&&(o.show?p(Number(o.started)||Date.now()):i())})}})();
