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

import { VerifyError, verifyReport } from '@huma-protocol/sdk';
import type { ScoredWallet, SignedReport } from '@huma-protocol/sdk';
import { readArgs } from './args.js';
import { normalizeAddress } from './providers.js';
import { SELF_CHECK, findPublicKey, readReport } from './report-file.js';
import { jsonText, plain } from './text.js';
import { c, done, fail, header, icon, kv, note, section, step } from './ui.js';

export type ChangeKind =
  | 'band_change'
  | 'score_change_significant'
  | 'new'
  | 'removed'
  | 'unchanged';

export interface WalletDiff {
  address: string;
  network?: string;
  resolved_address?: string;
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
  /** Listed more than once in a report, so it is not clear which rows to compare. */
  unmatched_addresses: string[];
}

const SIGNIFICANT_SCORE_DELTA = 10; // points

/** Rows by wallet. Older reports can have several rows for one address. */
function byWallet(wallets: ScoredWallet[], perNetwork: boolean): Map<string, ScoredWallet[]> {
  const rows = new Map<string, ScoredWallet[]>();
  for (const w of wallets) {
    // Reports from before 0.8.0 wrote emoji names with U+FE0F.
    const address = normalizeAddress(w).replaceAll('\ufe0f', '');
    const key = perNetwork ? `${w.network}:${w.resolved_address ?? address}` : address;
    const same = rows.get(key);
    if (same) same.push(w);
    else rows.set(key, [w]);
  }
  return rows;
}

function change(kind: ChangeKind, o: ScoredWallet | null, n: ScoredWallet | null): WalletDiff {
  const w = (n ?? o)!;
  return {
    address: w.address,
    network: w.network,
    resolved_address: w.resolved_address,
    label: n?.label ?? o?.label ?? null,
    kind,
    oldScore: o?.score ?? null,
    newScore: n?.score ?? null,
    oldBand: o?.recommended_action ?? null,
    newBand: n?.recommended_action ?? null,
  };
}

/**
 * Compute the diff between two reports. Pure function — no I/O. Easy to test.
 */
export function computeDiff(oldReport: SignedReport, newReport: SignedReport): DiffSummary {
  // Reports from before 0.8.0 do not state the network: then only the address counts.
  const perNetwork = [...oldReport.wallets, ...newReport.wallets].every((w) => w.network);
  const before = byWallet(oldReport.wallets, perNetwork);
  const after = byWallet(newReport.wallets, perNetwork);

  const bandChanges: WalletDiff[] = [];
  const scoreChanges: WalletDiff[] = [];
  const added: WalletDiff[] = [];
  const removed: WalletDiff[] = [];
  const unmatched: string[] = [];

  for (const [key, rows] of after) {
    const old = before.get(key);
    const [n] = rows as [ScoredWallet];
    if (!old) {
      for (const w of rows) added.push(change('new', null, w));
    } else if (old.length > 1 || rows.length > 1) {
      // Which row belongs to which would be a guess.
      unmatched.push(n.address);
    } else {
      const [o] = old as [ScoredWallet];
      if (o.recommended_action !== n.recommended_action) {
        bandChanges.push(change('band_change', o, n));
      } else if (Math.abs(n.score - o.score) >= SIGNIFICANT_SCORE_DELTA) {
        scoreChanges.push(change('score_change_significant', o, n));
      }
    }
  }
  for (const [key, rows] of before) {
    if (after.has(key)) continue;
    for (const w of rows) removed.push(change('removed', w, null));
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
    unmatched_addresses: unmatched,
  };
}

const short = (address: string) =>
  address.length > 16 ? `${address.slice(0, 8)}…${address.slice(-6)}` : address;

/** Always the address: a label is free text and can say anything. */
export function nameOf(w: WalletDiff): string {
  const to = w.resolved_address ? ` → ${short(w.resolved_address)}` : '';
  const at = w.network ? ` (${w.network})` : '';
  return plain(`${to ? w.address : short(w.address)}${to}${at}`);
}

/** Goes last on a line, so that it cannot stand in for the verdict. */
export function labelOf(w: WalletDiff): string {
  return w.label ? ` · ${plain(w.label).slice(0, 40)}` : '';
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
  const parsed = readArgs(args, {
    json: 'boolean',
    'no-verify': 'boolean',
    'public-key': 'value',
    help: 'boolean',
  });
  if (!parsed) return 2;
  const { positional, flags } = parsed;
  if (flags.help) {
    printHelp();
    return 0;
  }
  const [oldPath, newPath] = positional;
  if (!oldPath || !newPath) {
    fail('Need two report paths', 'Usage: huma diff <old.json> <new.json> [--json] [--no-verify]');
    return 2;
  }
  if (positional.length > 2) {
    fail('Two reports at a time', 'Usage: huma diff <old.json> <new.json> [--json] [--no-verify]');
    return 2;
  }
  const jsonOut = flags.json === true;

  if (!jsonOut) header('HUMA Diff', 'compare two signed reports');

  let oldR: SignedReport;
  let newR: SignedReport;
  try {
    oldR = readReport(oldPath);
    newR = readReport(newPath);
  } catch (err) {
    fail('Could not read a signed report', err instanceof Error ? err.message : String(err));
    return 1;
  }

  if (!flags['no-verify']) {
    const found = findPublicKey(flags['public-key'] as string | undefined);
    if (!found) {
      fail(
        'No public key found for signature verification',
        'Pass --public-key=<b64>, set HUMA_PUBLIC_KEY_B64, or use --no-verify to skip'
      );
      return 1;
    }
    if (!jsonOut) section('Verifying signatures');
    try {
      const oldOk = await verifyReport(oldR, found.key);
      const newOk = await verifyReport(newR, found.key);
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
        kv('public key', found.key);
        kv('from', found.source);
      }
      // On stderr, so also next to --json.
      if (found.selfCheck) note(SELF_CHECK);
    } catch (err) {
      fail('Verification error', err instanceof Error ? err.message : String(err));
      return err instanceof VerifyError ? 2 : 1;
    }
  }

  const diff = computeDiff(oldR, newR);

  if (jsonOut) {
    process.stdout.write(`${jsonText(diff)}\n`);
    return 0;
  }

  // Human-readable
  section('Cohort');
  kv('old scanned_at', diff.old_scanned_at);
  kv('new scanned_at', diff.new_scanned_at);
  kv('old cohort size', String(diff.old_cohort_size));
  kv('new cohort size', String(diff.new_cohort_size));

  section('Changes');
  const unmatched = diff.unmatched_addresses;
  if (unmatched.length > 0) {
    step(
      'warn',
      `${unmatched.length} address(es) not compared: listed more than once, and without the network in both reports the rows cannot be matched`
    );
    for (const address of unmatched.slice(0, 20)) note(plain(address));
    if (unmatched.length > 20) note(`and ${unmatched.length - 20} more (see --json)`);
  }
  if (diff.total_changes === 0) {
    step('ok', 'no changes detected');
    done(unmatched.length > 0 ? 'Diff complete' : 'Diff complete — reports are equivalent');
    return 0;
  }

  if (diff.band_changes.length > 0) {
    console.error('');
    console.error(
      `    ${c.bold(c.amberSoft('● band changes'))} ${c.text3(`(${diff.band_changes.length})`)}`
    );
    for (const ch of diff.band_changes.slice(0, 50)) {
      const handle = nameOf(ch);
      const arrow = c.text3('→');
      const oldBand = bandColor(ch.oldBand)(plain(ch.oldBand ?? '-'));
      const newBand = bandColor(ch.newBand)(plain(ch.newBand ?? '-'));
      console.error(
        `      ${c.text2(pad(handle, 40))} ${oldBand} ${c.text3(`(${plain(ch.oldScore)})`)} ${arrow} ${newBand} ${c.text3(`(${plain(ch.newScore)})`)}${c.text3(labelOf(ch))}`
      );
    }
    if (diff.band_changes.length > 50) {
      console.error(
        `      ${c.dim(c.text3(`… and ${diff.band_changes.length - 50} more (use --json)`))}`
      );
    }
  }
  if (diff.significant_score_changes.length > 0) {
    console.error('');
    console.error(
      `    ${c.bold(c.text2('● significant score shifts'))} ${c.text3(`(${diff.significant_score_changes.length}, same band, ≥${SIGNIFICANT_SCORE_DELTA}pt move)`)}`
    );
    for (const ch of diff.significant_score_changes.slice(0, 20)) {
      const handle = nameOf(ch);
      const delta = (ch.newScore ?? 0) - (ch.oldScore ?? 0);
      const deltaStr = delta > 0 ? c.pulseBright(`+${delta}`) : c.redSoft(String(delta));
      console.error(
        `      ${c.text2(pad(handle, 40))} ${c.text3(plain(ch.oldScore))} → ${c.text3(plain(ch.newScore))} ${deltaStr}${c.text3(labelOf(ch))}`
      );
    }
  }
  if (diff.added.length > 0) {
    console.error('');
    console.error(`    ${c.bold(c.pulseBright('● added'))} ${c.text3(`(${diff.added.length})`)}`);
    for (const ch of diff.added.slice(0, 20)) {
      const handle = nameOf(ch);
      console.error(
        `      ${c.text2(pad(handle, 40))} ${bandColor(ch.newBand)(plain(ch.newBand ?? '-'))} ${c.text3(`(${plain(ch.newScore)})`)}${c.text3(labelOf(ch))}`
      );
    }
    if (diff.added.length > 20)
      console.error(`      ${c.dim(c.text3(`… and ${diff.added.length - 20} more`))}`);
  }
  if (diff.removed.length > 0) {
    console.error('');
    console.error(`    ${c.bold(c.text3('● removed'))} ${c.text3(`(${diff.removed.length})`)}`);
    for (const ch of diff.removed.slice(0, 20)) {
      const handle = nameOf(ch);
      console.error(
        `      ${c.text2(pad(handle, 40))} ${bandColor(ch.oldBand)(plain(ch.oldBand ?? '-'))} ${c.text3(`(${plain(ch.oldScore)})`)}${c.text3(labelOf(ch))}`
      );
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
