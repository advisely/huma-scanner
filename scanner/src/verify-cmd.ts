// `huma verify <report.json>` — verifies an Ed25519-signed HUMA report.
// Exits 0 on a valid signature, 2 on an invalid one or on arguments it does not
// understand, 1 when the report or the key cannot be read.

import { VerifyError } from '@huma-protocol/sdk';
import { readArgs } from './args.js';
import { SELF_CHECK, findPublicKey, readReport } from './report-file.js';
import { type SignedReport, verifyReport } from './score-and-sign.js';
import { plain } from './text.js';
import { c, done, fail, header, icon, kv, note, section, step } from './ui.js';

const USAGE = 'huma verify <report.json> [--public-key=<base64>]';

export async function runVerify(args: string[]): Promise<number> {
  const parsed = readArgs(args, { 'public-key': 'value', help: 'boolean' });
  if (!parsed) return 2;
  const { positional, flags } = parsed;
  if (flags.help) {
    process.stdout.write(
      `\n  Usage: ${USAGE}\n\n  Without --public-key, the key comes from HUMA_PUBLIC_KEY_B64, ~/.huma/pk.b64 or ./.env.\n\n`
    );
    return 0;
  }

  header('HUMA Verify', 'Ed25519 signature check on a signed report');
  const [path, ...more] = positional;
  if (!path) {
    fail('Missing argument', `Usage: ${USAGE}`);
    return 2;
  }
  if (more.length > 0) {
    fail('One report at a time', `Usage: ${USAGE}`);
    return 2;
  }

  section('Loading report');
  let signed: SignedReport;
  try {
    signed = readReport(path);
  } catch (err) {
    fail('Could not read a signed report', err instanceof Error ? err.message : String(err));
    return 1;
  }
  kv('path', path);
  kv('public_key_id', signed.public_key_id);
  kv('algorithm', signed.algorithm_version);
  kv('cohort_size', String(signed.cohort_size));

  section('Locating public key');
  const found = findPublicKey(flags['public-key'] as string | undefined);
  if (!found) {
    fail(
      'No public key found',
      'Pass --public-key=<base64>, or set HUMA_PUBLIC_KEY_B64, or run `huma init` to generate one in your local .env'
    );
    return 1;
  }
  kv('public key', found.key);
  kv('from', found.source);

  section('Verifying signature');
  let ok = false;
  try {
    ok = await verifyReport(signed, found.key);
  } catch (err) {
    fail('Verification error', err instanceof Error ? err.message : String(err));
    return err instanceof VerifyError ? 2 : 1;
  }

  if (ok) {
    if (found.selfCheck) {
      step('ok', 'Signature matches the key in this folder (self-check)');
      note(SELF_CHECK);
      done('Self-check passed');
    } else {
      done('Signature valid: signed with the key above, and not changed since');
    }
    return 0;
  }
  console.error('');
  console.error(`  ${icon.fail} ${c.bold(c.red('Signature INVALID'))}`);
  console.error(
    `      ${c.dim(c.text3('Either the payload was modified, or the wrong public key was used.'))}`
  );
  console.error(
    `      ${c.dim(c.text3('signature:'))} ${c.text3(plain(signed.signature).slice(0, 60))}…`
  );
  console.error('');
  return 2;
}
