// Skips the sponsor reads in a YouTube video and says so in the player, with
// an Undo. Part of dist/feeds.js. YouTube's own ads are never touched.
import { clock, segmentAt, segmentsFor } from '../shared/sponsorskip.js';

export function skipSponsors(send) {
  let id = null;
  let segments = [];
  let chip = null;

  const watching = () => (location.pathname === '/watch' ? new URLSearchParams(location.search).get('v') : null);

  async function load() {
    const next = watching();
    if (next === id) return;
    id = next;
    segments = [];
    chip?.remove();
    if (!/^[\w-]{11}$/.test(id ?? '')) return;
    const answer = await send({ type: 'sponsorSegments', id });
    if (id === next) segments = segmentsFor(answer, id);
  }

  function say(text, undo) {
    chip?.remove();
    chip = document.createElement('scout-skip');
    chip.style.cssText = 'all: initial; position: absolute; left: 12px; bottom: 64px; z-index: 60;';
    const root = chip.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = `div { display: flex; align-items: center; gap: 12px; padding: 8px 8px 8px 14px; border-radius: 8px; background: rgba(28, 28, 28, .9); color: #fff; font: 500 13px/1.3 Roboto, system-ui, sans-serif; }
      button { all: unset; cursor: pointer; padding: 4px 8px; border-radius: 6px; font-weight: 600; color: #a8c7fa; } button:hover { background: rgba(255, 255, 255, .12); } button:focus-visible { outline: 2px solid #a8c7fa; }`;
    const box = document.createElement('div');
    box.setAttribute('role', 'status');
    const button = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Undo' });
    const mine = chip;
    button.addEventListener('click', (e) => {
      e.stopPropagation();
      undo();
      mine.remove();
    });
    box.append(text, button);
    root.append(style, box);
    (document.querySelector('#movie_player') ?? document.body).append(chip);
    setTimeout(() => mine.remove(), 6000);
  }

  document.addEventListener(
    'timeupdate',
    ({ target: video }) => {
      if (!segments.length || !(video instanceof HTMLVideoElement) || video.paused || watching() !== id) return;
      const player = video.closest('#movie_player');
      if (!player || player.classList.contains('ad-showing')) return;
      const hit = segmentAt(segments, video.currentTime, video.duration);
      if (!hit) return;
      const from = video.currentTime;
      video.currentTime = hit.end;
      send({ type: 'sponsorSkipped', seconds: hit.end - from });
      say(`Skipped a sponsor read, ${clock(hit.end - from)}`, () => {
        for (const s of hit.all) s.kept = true;
        video.currentTime = hit.start;
        send({ type: 'sponsorSkipped', seconds: from - hit.end });
      });
    },
    true,
  );
  // YouTube changes videos without loading a page.
  document.addEventListener('yt-navigate-finish', load);
  load();
}
