// Notarize time: a PDF or a recording saved with an RFC 3161 timestamp, signed
// by a public timestamp authority, so anyone can check when the file existed
// without trusting you or Scout. Only the file's SHA-256 hash is sent.
import { base64, downloadOwn, timestamp } from './guards.js';

// href: where Chrome can download the file from. hash: its SHA-256.
// name: 'Scout captures/….pdf'. With a timestamp the file gets a folder of its
// own, beside the proof; without one it's saved plainly, and says so.
export async function saveNotarized({ href, hash, name, what }) {
  const stamp = await timestamp(hash, { sent: `a SHA-256 hash of the ${what}`, reason: `Notarized the time of a ${what}` });
  if (!stamp.token) return { saved: name, downloadId: await downloadOwn(href, name), unnotarized: stamp.error };
  const folder = name.replace(/\.\w+$/, '');
  const file = name.split('/').at(-1);
  const text = (s) => `data:text/plain;base64,${base64(new TextEncoder().encode(s))}`;
  const downloadId = await downloadOwn(href, `${folder}/${file}`);
  await downloadOwn(`data:application/timestamp-reply;base64,${base64(stamp.token)}`, `${folder}/timestamp.tsr`);
  await downloadOwn(text(howToVerify(file, stamp)), `${folder}/HOW-TO-VERIFY.txt`);
  return { saved: `${folder}/${file}`, downloadId, notarized: stamp.genTime, service: stamp.service };
}

// A single quote in a file name would end the command's own quoting.
const shell = (s) => `'${s.replace(/'/g, `'\\''`)}'`;
export const howToVerify = (file, { service, url, genTime }) => `How to check when this file was saved

${service} signed a statement that a file with this exact fingerprint existed
at ${genTime}. The statement is timestamp.tsr, an RFC 3161 timestamp
from ${url}. In Terminal, from this folder:

  openssl ts -reply -in timestamp.tsr -text
  openssl ts -verify -data ${shell(file)} -in timestamp.tsr -CAfile /etc/ssl/cert.pem

The first command shows the time. The second checks that the file hasn't
changed since. (On Linux the certificates are usually in
/etc/ssl/certs/ca-certificates.crt.)

It proves the file existed then, unchanged. It doesn't prove that what the page
said was true. If you edit the file, even slightly, the check fails; keep this
copy as it is.
`;
