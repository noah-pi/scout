import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// A stand-in timestamp authority: openssl answers with the test TSA's key.
export const TSA = fileURLToPath(new URL('../fixtures/tsa/', import.meta.url));
const tsaDir = mkdtempSync(join(tmpdir(), 'scout-tsa-'));
writeFileSync(join(tsaDir, 'serial'), '01\n');
writeFileSync(
  join(tsaDir, 'tsa.cnf'),
  `[ tsa ]\ndefault_tsa = t\n[ t ]\nserial = ${tsaDir}/serial\nsigner_cert = ${TSA}tsa.crt\ncerts = ${TSA}ca.crt\nsigner_key = ${TSA}tsa.key\nsigner_digest = sha256\ndefault_policy = 1.2.3.4.1\ndigests = sha256\naccuracy = secs:1\ness_cert_id_alg = sha256\n`,
);
export function fakeTsa(req, body, raw) {
  writeFileSync(join(tsaDir, 'q.der'), raw);
  execFileSync('openssl', ['ts', '-reply', '-config', join(tsaDir, 'tsa.cnf'), '-queryfile', join(tsaDir, 'q.der'), '-out', join(tsaDir, 'r.tsr')], { stdio: 'ignore' });
  return { headers: { 'content-type': 'application/timestamp-reply' }, body: readFileSync(join(tsaDir, 'r.tsr')) };
}
