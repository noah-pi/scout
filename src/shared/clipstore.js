// Captures waiting to be edited or saved: screenshots, PDFs and recordings,
// kept in the extension's own IndexedDB so the worker, the offscreen
// document and the capture page can pass large files by id instead of
// through messages. Old entries are cleared after a day.
const DB = 'scout-captures';
const STORE = 'items';
const MAX_AGE = 24 * 60 * 60 * 1000;

function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function run(mode, fn) {
  return open().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const req = fn(tx.objectStore(STORE));
        tx.oncomplete = () => {
          db.close();
          resolve(req?.result);
        };
        tx.onerror = () => reject(tx.error);
      }),
  );
}

// item: { blob, kind: 'image' | 'pdf' | 'video', name, url, title, ... }
export async function putClip(item) {
  const id = item.id ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  await prune().catch(() => {});
  await run('readwrite', (s) => s.put({ ...item, id, at: Date.now() }));
  return id;
}

export const getClip = (id) => run('readonly', (s) => s.get(id));
// The newest picture, for the panel's capture tile. IDs begin with the time in
// base 36, so their order is the order the captures were taken in.
export async function newestPicture() {
  const ids = (await run('readonly', (s) => s.getAllKeys())) ?? [];
  for (const id of ids.reverse().slice(0, 12)) {
    const clip = await getClip(id);
    if (clip?.kind === 'image' && Date.now() - clip.at < MAX_AGE) return clip;
  }
  return null;
}
export const deleteClip = (id) => run('readwrite', (s) => s.delete(id));

async function prune() {
  const all = await run('readonly', (s) => s.getAll());
  const old = (all ?? []).filter((i) => Date.now() - i.at > MAX_AGE).map((i) => i.id);
  if (old.length) await run('readwrite', (s) => old.forEach((id) => s.delete(id)));
}

// File names: "Scout captures/host title 2026-12-21 14-03-22.ext".
export function clipName(url, title, ext, at = new Date()) {
  let host = '';
  try {
    host = new URL(url).hostname.replace(/^www\./, '');
  } catch {
    host = 'capture';
  }
  const stamp = new Date(at.getTime() - at.getTimezoneOffset() * 60000).toISOString().slice(0, 19).replace('T', ' ').replace(/:/g, '-');
  const t = String(title ?? '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  return `Scout captures/${[host, t, stamp].filter(Boolean).join(' ')}.${ext}`;
}
