// What `huma verify` and `huma diff` both need: a report file and the key to check it with.

import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseReport } from '@huma-protocol/sdk';
import type { SignedReport } from '@huma-protocol/sdk';
import { readPublicKeyFromEnv } from './init.js';

/** @throws Error with the path and the reason when the file is not a signed report. */
export function readReport(path: string): SignedReport {
  try {
    const report = parseReport(readFileSync(path, 'utf8'));
    const { signature, public_key_id: keyId, wallets } = report;
    if (typeof signature !== 'string' || !signature || typeof keyId !== 'string' || !keyId) {
      throw new Error('it has no signature or no public_key_id');
    }
    if (!Array.isArray(wallets) || wallets.some((w) => typeof w?.address !== 'string')) {
      throw new Error('it has no list of wallets');
    }
    const { cohort_size, algorithm_version, scanned_at } = report;
    if (
      typeof cohort_size !== 'number' ||
      typeof algorithm_version !== 'string' ||
      typeof scanned_at !== 'string'
    ) {
      throw new Error('it does not state its size, algorithm and time');
    }
    return report;
  } catch (err) {
    throw new Error(`${path}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export interface PublicKey {
  key: string;
  /** Where it was found, for the reader. */
  source: string;
  /** The key comes from this folder, so a match only says that this folder signed the report. */
  selfCheck: boolean;
}

/**
 * The flag, then the environment, then ~/.huma/pk.b64, then ./.env. The user chose the first
 * three. The last can come with the report, so it never wins from a key that was pinned.
 */
export function findPublicKey(flag: string | undefined): PublicKey | null {
  if (flag) return { key: flag, source: '--public-key', selfCheck: false };
  const fromShell = process.env.HUMA_PUBLIC_KEY_B64;
  if (fromShell) return { key: fromShell, source: 'HUMA_PUBLIC_KEY_B64', selfCheck: false };
  const homeKey = join(homedir(), '.huma', 'pk.b64');
  const pinned = existsSync(homeKey) ? readFileSync(homeKey, 'utf8').trim() : '';
  if (pinned) return { key: pinned, source: homeKey, selfCheck: false };
  const envFile = join(process.cwd(), '.env');
  const fromEnvFile = readPublicKeyFromEnv(envFile);
  return fromEnvFile ? { key: fromEnvFile, source: envFile, selfCheck: true } : null;
}

export const SELF_CHECK =
  'This shows that the report did not change since this folder signed it. To check a report from someone else, pass their key with --public-key.';
