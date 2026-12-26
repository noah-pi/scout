// Makes the work copy: Scout for a managed Chrome whose policy blocks
// extensions that ask for the debugger or tab-recording permission.
//
//   node scripts/work.mjs [folder]     default: scout-work/
//
// Then load that folder at chrome://extensions. Same code; only the manifest
// differs:
//   debugger    left out. Chrome doesn't allow it to be optional, so it
//               can't be asked for later. Full-page captures scroll and join
//               screenshots instead (src/background/scrollshot.js).
//   tabCapture  optional. An extension with a blocked optional permission
//               still installs, and Chrome declines the permission when it's
//               asked for; recording then goes through Chrome's picker.
// Both rules: https://support.google.com/chrome/a/answer/9867568 and
// https://developer.chrome.com/docs/extensions/reference/api/permissions
//
// The key stays, so the ID, settings and memory are the same as the full
// copy's, and an administrator's decision about Scout applies to both.
// Offline; needs only Node.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = resolve(process.argv[2] ?? join(root, 'scout-work'));

export function workManifest(manifest) {
  const drop = ['debugger', 'tabCapture'];
  const { permissions, ...rest } = manifest;
  return {
    ...rest,
    name: `${manifest.name} (work)`,
    permissions: permissions.filter((p) => !drop.includes(p)),
    optional_permissions: [...(manifest.optional_permissions ?? []), 'tabCapture'],
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // Clears an earlier copy, and nothing else.
  if (existsSync(out)) {
    const manifest = join(out, 'manifest.json');
    const ours = existsSync(manifest) && JSON.parse(readFileSync(manifest, 'utf8')).name === 'Scout (work)';
    if (!ours && readdirSync(out).length) {
      console.error(`${out} exists and isn't a Scout work copy. Pick another folder.`);
      process.exit(1);
    }
    rmSync(out, { recursive: true });
  }
  mkdirSync(out, { recursive: true });
  for (const part of ['data', 'dist', 'helper', 'icons', 'rules', 'src', 'web_accessible_resources', 'local-config.json']) {
    if (existsSync(join(root, part))) cpSync(join(root, part), join(out, part), { recursive: true, filter: (from) => !/__pycache__|\.DS_Store/.test(from) });
  }
  const manifest = workManifest(JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8')));
  writeFileSync(join(out, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`Scout ${manifest.version} work copy: ${relative(process.cwd(), out) || out}\nLoad it at chrome://extensions → Load unpacked.`);
}
