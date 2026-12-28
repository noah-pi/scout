// Sets up the video helper (helper/install.sh), then saves the video that
// brought you here. Opened when Scout meets a video only yt-dlp can save.
import { helperSave, helperState } from '../shared/helper.js';
import { INSTALL_COMMAND, terminalCommand } from '../shared/video.js';

const $ = (id) => document.getElementById(id);
let url = null;
try {
  const u = new URL(decodeURIComponent(location.hash.slice(1)));
  if (/^https?:$/.test(u.protocol)) url = u.href;
} catch {}

$('install').textContent = INSTALL_COMMAND;
$('remove').textContent = `${INSTALL_COMMAND} -s -- --remove`;
if (url) {
  $('url').textContent = url;
  $('command').textContent = terminalCommand(url);
  $('by-hand').hidden = false;
}
for (const b of document.querySelectorAll('[data-copy]'))
  b.onclick = async () => {
    await navigator.clipboard.writeText($(b.dataset.copy).textContent);
    // Step 1 is on its way, so step 2 is next.
    if (b.dataset.copy === 'install') $('allow').className = 'btn primary';
    const label = b.textContent;
    if (label === 'Copied') return;
    b.textContent = 'Copied';
    setTimeout(() => (b.textContent = label), 1600);
  };

// Allowed but out of reach means this page is older than the permission.
const refresh = () => location.reload();

let ready = false;
async function look() {
  if (ready) return;
  const s = await helperState();
  if (s.allowed && !s.reachable) return refresh();
  $('step-allow').classList.toggle('done', s.allowed);
  $('allow').hidden = s.allowed;
  if (!s.ready) {
    if (s.allowed) $('state').textContent = 'Allowed. Waiting for step 1 to finish in Terminal…';
    return;
  }
  ready = true;
  $('steps').hidden = $('why').hidden = $('by-hand').hidden = true;
  $('head').textContent = url ? 'Saving your video' : 'The video helper is ready';
  if (url) save();
  else $('state').textContent = 'Pause a YouTube video and choose Save video.';
}
$('allow').onclick = async () => {
  if (await chrome.permissions.request({ permissions: ['nativeMessaging'] }).catch(() => false)) return refresh();
  $('state').textContent = `Chrome didn’t allow it.${url ? ' You can still save from Terminal, below.' : ''}`;
};

// You already pressed Save video to get here, so it starts by itself.
function save() {
  $('go').hidden = false;
  $('again').hidden = true;
  $('head').textContent = 'Saving your video';
  $('state').textContent = 'Starting…';
  chrome.runtime.sendMessage({ type: 'videoFromSetup', url });
  helperSave({ url }, (m) => {
    if (m.phase === 'saving') $('state').textContent = typeof m.part === 'number' ? `Saving… ${Math.min(99, Math.floor(m.part * 100))}%` : 'Saving…';
    else if (m.phase === 'updating') $('state').textContent = 'Updating yt-dlp, then trying again…';
    else if (m.phase === 'saved') {
      $('head').textContent = 'Saved';
      $('state').textContent = `It’s in Downloads/${m.file}. From here on, pause a YouTube video and choose Save video.`;
      chrome.runtime.sendMessage({ type: 'videoFromSetup', url, file: m.file });
    } else {
      $('head').textContent = 'Not saved';
      $('state').textContent = m.text;
      $('again').hidden = false;
    }
  });
}
$('again').onclick = save;
look();
setInterval(() => document.visibilityState === 'visible' && look(), 2000);
