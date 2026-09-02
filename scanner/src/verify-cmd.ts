// `huma verify <report.json>` — verifies an Ed25519-signed HUMA report.
// Locates the public key by trying (in order):
//   1. --public-key=<base64> flag
//   2. HUMA_PUBLIC_KEY_B64 env / .env in cwd
//   3. ~/.huma/pk.b64 (convention path)
// Exits 0 on valid signature, 2 on invalid, 1 on error.

import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { readPublicKeyFromEnv } from './init.js';
import { type SignedReport, verifyReport } from './score-and-sign.js';
import { c, done, fail, header, icon, kv, section, step } from './ui.js';

function resolvePublicKey(opts: { fromFlag?: string }): { source: string; key: string } | null {
  if (opts.fromFlag) return { source: '--public-key flag', key: opts.fromFlag };
  if (process.env.HUMA_PUBLIC_KEY_B64) {
    return { source: 'HUMA_PUBLIC_KEY_B64 env', key: process.env.HUMA_PUBLIC_KEY_B64 };
  }
  const cwdEnv = join(process.cwd(), '.env');
  const fromCwd = readPublicKeyFromEnv(cwdEnv);
  if (fromCwd) return { source: cwdEnv, key: fromCwd };
  const homeKey = join(homedir(), '.huma', 'pk.b64');
  if (existsSync(homeKey)) {
    return { source: homeKey, key: readFileSync(homeKey, 'utf8').trim() };
  }
  return null;
}

export async function runVerify(args: string[]): Promise<number> {
  header('HUMA Verify', 'Ed25519 signature check on a signed report');

  const positional = args.filter((a) => !a.startsWith('--'));
  const flags = Object.fromEntries(
    args
      .filter((a) => a.startsWith('--'))
      .map((a) => {
        const [k, v] = a.replace(/^--/, '').split('=');
        return [k, v ?? 'true'];
      })
  );

  if (positional.length === 0) {
    fail('Missing argument', 'Usage: huma verify <report.json> [--public-key=<base64>]');
    return 1;
  }

  const path = positional[0]!;
  section('Loading report');
  let signed: SignedReport;
  try {
    const text = await readFile(path, 'utf8');
    signed = JSON.parse(text) as SignedReport;
  } catch (err) {
    fail('Could not read report', err instanceof Error ? err.message : String(err));
    return 1;
  }
  if (!signed.signature || !signed.public_key_id) {
    fail('Not a signed HUMA report', 'Missing signature or public_key_id fields');
    return 1;
  }
  kv('path', path);
  kv('public_key_id', signed.public_key_id);
  kv('algorithm', signed.algorithm_version);
  kv('cohort_size', String(signed.cohort_size));

  section('Locating public key');
  const resolved = resolvePublicKey({
    fromFlag: typeof flags['public-key'] === 'string' ? flags['public-key'] : undefined,
  });
  if (!resolved) {
    fail(
      'No public key found',
      'Pass --public-key=<base64>, or set HUMA_PUBLIC_KEY_B64, or run `huma init` to generate one in your local .env'
    );
    return 1;
  }
  step('ok', 'public key resolved', resolved.source);

  section('Verifying signature');
  let ok = false;
  try {
    ok = await verifyReport(signed, resolved.key);
  } catch (err) {
    fail('Verification error', err instanceof Error ? err.message : String(err));
    return 1;
  }

  if (ok) {
    done(`Signature valid — report content is authentic (${signed.signature.slice(0, 40)}…)`);
    return 0;
  }
  console.error('');
  console.error(`  ${icon.fail} ${c.bold(c.red('Signature INVALID'))}`);
  console.error(
    `      ${c.dim(c.text3('Either the payload was modified, or the wrong public key was used.'))}`
  );
  console.error(`      ${c.dim(c.text3('signature:'))} ${c.text3(signed.signature.slice(0, 60))}…`);
  console.error('');
  return 2;
}
