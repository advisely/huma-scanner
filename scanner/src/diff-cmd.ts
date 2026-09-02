// `huma diff <old.json> <new.json>` — compare two signed scan reports.
//
// The killer use-case: a pilot customer scans their eligibility list weekly.
// They need to know "which wallets changed bands since last week?" without
// eyeballing two 1000-row reports. This is also the natural way to spot a
// sybil farm that materialized between two snapshots.
//
// Behavior:
//   - Load both reports, optionally verify signatures (--no-verify to skip)
//   - Match wallets by `address` field
//   - Categorize: band_change | new | removed | unchanged
//   - Emit a text summary by default; --json for piping
//   - Exit 0 if no changes, 0 if changes (this isn't a check), 1 on error,
//     2 on invalid signature

import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { verifyReport } from '@huma-protocol/sdk';
import type { ScoredWallet, SignedReport } from '@huma-protocol/sdk';
import { readPublicKeyFromEnv } from './init.js';
import { c, done, fail, header, icon, kv, section, step } from './ui.js';

export type ChangeKind = 'band_change' | 'score_change_significant' | 'new' | 'removed' | 'unchanged';

export interface WalletDiff {
  address: string;
  label: string | null;
  kind: ChangeKind;
  oldScore: number | null;
  newScore: number | null;
  oldBand: ScoredWallet['recommended_action'] | null;
  newBand: ScoredWallet['recommended_action'] | null;
}

export interface DiffSummary {
  old_scanned_at: string;
  new_scanned_at: string;
  old_cohort_size: number;
  new_cohort_size: number;
  total_changes: number;
  band_changes: WalletDiff[];
  significant_score_changes: WalletDiff[];
  added: WalletDiff[];
  removed: WalletDiff[];
}

const SIGNIFICANT_SCORE_DELTA = 10; // points

/**
 * Compute the diff between two reports. Pure function — no I/O. Easy to test.
 */
export function computeDiff(oldReport: SignedReport, newReport: SignedReport): DiffSummary {
  const oldByAddr = new Map(oldReport.wallets.map((w) => [w.address, w]));
  const newByAddr = new Map(newReport.wallets.map((w) => [w.address, w]));

  const bandChanges: WalletDiff[] = [];
  const scoreChanges: WalletDiff[] = [];
  const added: WalletDiff[] = [];
  const removed: WalletDiff[] = [];

  for (const [addr, n] of newByAddr) {
    const o = oldByAddr.get(addr);
    if (!o) {
      added.push({
        address: addr,
        label: n.label,
        kind: 'new',
        oldScore: null,
        newScore: n.score,
        oldBand: null,
        newBand: n.recommended_action,
      });
      continue;
    }
    if (o.recommended_action !== n.recommended_action) {
      bandChanges.push({
        address: addr,
        label: n.label ?? o.label,
        kind: 'band_change',
        oldScore: o.score,
        newScore: n.score,
        oldBand: o.recommended_action,
        newBand: n.recommended_action,
      });
    } else if (Math.abs(n.score - o.score) >= SIGNIFICANT_SCORE_DELTA) {
      scoreChanges.push({
        address: addr,
        label: n.label ?? o.label,
        kind: 'score_change_significant',
        oldScore: o.score,
        newScore: n.score,
        oldBand: o.recommended_action,
        newBand: n.recommended_action,
      });
    }
  }

  for (const [addr, o] of oldByAddr) {
    if (!newByAddr.has(addr)) {
      removed.push({
        address: addr,
        label: o.label,
        kind: 'removed',
        oldScore: o.score,
        newScore: null,
        oldBand: o.recommended_action,
        newBand: null,
      });
    }
  }

  return {
    old_scanned_at: oldReport.scanned_at,
    new_scanned_at: newReport.scanned_at,
    old_cohort_size: oldReport.cohort_size,
    new_cohort_size: newReport.cohort_size,
    total_changes: bandChanges.length + scoreChanges.length + added.length + removed.length,
    band_changes: bandChanges,
    significant_score_changes: scoreChanges,
    added,
    removed,
  };
}

// ─────────────── Public-key resolution (mirrors verify-cmd.ts) ───────────────

function resolvePublicKey(flag?: string): string | null {
  if (flag) return flag;
  if (process.env.HUMA_PUBLIC_KEY_B64) return process.env.HUMA_PUBLIC_KEY_B64;
  const fromCwd = readPublicKeyFromEnv(join(process.cwd(), '.env'));
  if (fromCwd) return fromCwd;
  const homeKey = join(homedir(), '.huma', 'pk.b64');
  if (existsSync(homeKey)) return readFileSync(homeKey, 'utf8').trim();
  return null;
}

// ─────────────── CLI runner ───────────────

function printHelp(): void {
  const H = (s: string) => c.bold(c.pulseBright(s));
  const K = (s: string) => c.bold(c.text(s));
  const V = (s: string) => c.text2(s);
  const D = (s: string) => c.dim(c.text3(s));
  process.stdout.write(`
  ${H('huma diff')}  ${D('compare two signed reports — see what changed week-over-week')}

  ${H('USAGE')}
    ${K('huma diff')} ${V('<old.json>')} ${V('<new.json>')} ${D('[options]')}

  ${H('ARGUMENTS')}
    ${V('<old.json>')}   ${D('the earlier signed report')}
    ${V('<new.json>')}   ${D('the later signed report')}

  ${H('OPTIONS')}
    ${V('--json')}            ${D('emit the diff as JSON on stdout (default: human-readable)')}
    ${V('--no-verify')}       ${D('skip signature verification (faster, less safe)')}
    ${V('--public-key=<b64>')} ${D('override key for signature verification')}

  ${H('OUTPUT CATEGORIES')}
    ${V('band changes')}      ${D('wallet moved between exclude / review / accept bands — actionable')}
    ${V('score shifts')}      ${D('score moved >= 10 points within the same band — worth a look')}
    ${V('new')}               ${D('present in the newer scan, absent in the older')}
    ${V('removed')}           ${D('present in the older scan, absent in the newer')}

  ${H('EXIT CODES')}
    ${V('0')}   ${D('success (regardless of whether changes were found)')}
    ${V('1')}   ${D('error (file missing, parse failure)')}
    ${V('2')}   ${D('signature invalid on either report')}

`);
}

export async function runDiff(args: string[]): Promise<number> {
  if (args.includes('--help') || args.includes('-h')) {
    printHelp();
    return 0;
  }

  const positional = args.filter((a) => !a.startsWith('--'));
  const flags = Object.fromEntries(
    args
      .filter((a) => a.startsWith('--'))
      .map((a) => {
        const [k, v] = a.replace(/^--/, '').split('=');
        return [k, v ?? 'true'];
      })
  );

  if (positional.length < 2) {
    fail('Need two report paths', 'Usage: huma diff <old.json> <new.json> [--json] [--no-verify]');
    return 1;
  }

  const jsonOut = flags.json === 'true';
  const skipVerify = flags['no-verify'] === 'true';

  if (!jsonOut) header('HUMA Diff', 'compare two signed reports');

  let oldR: SignedReport;
  let newR: SignedReport;
  try {
    oldR = JSON.parse(await readFile(positional[0]!, 'utf8')) as SignedReport;
    newR = JSON.parse(await readFile(positional[1]!, 'utf8')) as SignedReport;
  } catch (err) {
    fail('Could not read report', err instanceof Error ? err.message : String(err));
    return 1;
  }

  if (!skipVerify) {
    const pk = resolvePublicKey(flags['public-key']);
    if (!pk) {
      fail(
        'No public key found for signature verification',
        'Pass --public-key=<b64>, set HUMA_PUBLIC_KEY_B64, or use --no-verify to skip'
      );
      return 1;
    }
    if (!jsonOut) section('Verifying signatures');
    try {
      const oldOk = await verifyReport(oldR, pk);
      const newOk = await verifyReport(newR, pk);
      if (!oldOk) {
        fail('Old report signature INVALID', 'Either tampered or signed with a different key');
        return 2;
      }
      if (!newOk) {
        fail('New report signature INVALID', 'Either tampered or signed with a different key');
        return 2;
      }
      if (!jsonOut) {
        step('ok', 'old report signature valid');
        step('ok', 'new report signature valid');
      }
    } catch (err) {
      fail('Verification error', err instanceof Error ? err.message : String(err));
      return 1;
    }
  }

  const diff = computeDiff(oldR, newR);

  if (jsonOut) {
    process.stdout.write(`${JSON.stringify(diff, null, 2)}\n`);
    return 0;
  }

  // Human-readable
  section('Cohort');
  kv('old scanned_at', diff.old_scanned_at);
  kv('new scanned_at', diff.new_scanned_at);
  kv('old cohort size', String(diff.old_cohort_size));
  kv('new cohort size', String(diff.new_cohort_size));

  section('Changes');
  if (diff.total_changes === 0) {
    step('ok', 'no changes detected');
    done('Diff complete — reports are equivalent');
    return 0;
  }

  if (diff.band_changes.length > 0) {
    console.error('');
    console.error(`    ${c.bold(c.amberSoft('● band changes'))} ${c.text3(`(${diff.band_changes.length})`)}`);
    for (const ch of diff.band_changes.slice(0, 50)) {
      const handle = ch.label ?? `${ch.address.slice(0, 10)}…`;
      const arrow = c.text3('→');
      const oldBand = bandColor(ch.oldBand)(ch.oldBand ?? '-');
      const newBand = bandColor(ch.newBand)(ch.newBand ?? '-');
      console.error(
        `      ${c.text2(pad(handle, 28))} ${oldBand} ${c.text3(`(${ch.oldScore})`)} ${arrow} ${newBand} ${c.text3(`(${ch.newScore})`)}`
      );
    }
    if (diff.band_changes.length > 50) {
      console.error(`      ${c.dim(c.text3(`… and ${diff.band_changes.length - 50} more (use --json)`))}`);
    }
  }
  if (diff.significant_score_changes.length > 0) {
    console.error('');
    console.error(
      `    ${c.bold(c.text2('● significant score shifts'))} ${c.text3(`(${diff.significant_score_changes.length}, same band, ≥${SIGNIFICANT_SCORE_DELTA}pt move)`)}`
    );
    for (const ch of diff.significant_score_changes.slice(0, 20)) {
      const handle = ch.label ?? `${ch.address.slice(0, 10)}…`;
      const delta = (ch.newScore ?? 0) - (ch.oldScore ?? 0);
      const deltaStr = delta > 0 ? c.pulseBright(`+${delta}`) : c.redSoft(String(delta));
      console.error(
        `      ${c.text2(pad(handle, 28))} ${c.text3(String(ch.oldScore))} → ${c.text3(String(ch.newScore))} ${deltaStr}`
      );
    }
  }
  if (diff.added.length > 0) {
    console.error('');
    console.error(`    ${c.bold(c.pulseBright('● added'))} ${c.text3(`(${diff.added.length})`)}`);
    for (const ch of diff.added.slice(0, 20)) {
      const handle = ch.label ?? `${ch.address.slice(0, 10)}…`;
      console.error(`      ${c.text2(pad(handle, 28))} ${bandColor(ch.newBand)(ch.newBand ?? '-')} ${c.text3(`(${ch.newScore})`)}`);
    }
    if (diff.added.length > 20) console.error(`      ${c.dim(c.text3(`… and ${diff.added.length - 20} more`))}`);
  }
  if (diff.removed.length > 0) {
    console.error('');
    console.error(`    ${c.bold(c.text3('● removed'))} ${c.text3(`(${diff.removed.length})`)}`);
    for (const ch of diff.removed.slice(0, 20)) {
      const handle = ch.label ?? `${ch.address.slice(0, 10)}…`;
      console.error(`      ${c.text2(pad(handle, 28))} ${bandColor(ch.oldBand)(ch.oldBand ?? '-')} ${c.text3(`(${ch.oldScore})`)}`);
    }
  }

  console.error('');
  console.error(`  ${icon.ok} ${c.bold(c.pulseBright(`${diff.total_changes} total change(s)`))}`);
  console.error('');
  return 0;
}

function bandColor(band: ScoredWallet['recommended_action'] | null): (s: string) => string {
  if (band === 'exclude') return c.redSoft;
  if (band === 'review') return c.amberSoft;
  if (band === 'accept') return c.pulseBright;
  return c.text3;
}

function pad(s: string, n: number): string {
  return s + ' '.repeat(Math.max(0, n - s.length));
}
