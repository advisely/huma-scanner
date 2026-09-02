// `huma feedback` — capture post-scan ground-truth outcomes and append them to
// the local feedback log. This is the CLI-side seed of the Outcomes Flywheel
// (docs/MOAT.md Layer 1).
//
// Design intent:
//   - Append-only. We never mutate or delete past entries — same rule as integration_feedback
//     in the API schema (see CLAUDE.md "Signals are append-only").
//   - Sybil outcomes become corpus entries on the next scan (merged in corpus.ts).
//   - Legitimate outcomes are recorded for future calibration but don't currently
//     reduce a wallet's score — whitelist behavior is intentionally deferred.
//   - Per-source calibration MATH is not done locally. Calibration weights need
//     cross-tenant outcome aggregates to be meaningful, and those only exist
//     once the API service ships (Phase 3). The CLI's job is to make the data
//     cheap to capture so it's ready when the API arrives.
//
// File schema (data/feedback.csv):
//   timestamp,address,chain,outcome,source,confidence,notes
//
// Usage:
//   huma feedback 0xabc=sybil --source=pilot-1 --confidence=0.95
//   huma feedback vitalik.eth=legitimate --source=pilot-2 --chain=evm
//   huma feedback --file=outcomes.csv
//
// Outcome values:  sybil | legitimate
// Defaults:        source=local-feedback  confidence=0.85  chain=evm

import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { c, done, fail, header, icon, kv, section, step } from './ui.js';

export type FeedbackOutcome = 'sybil' | 'legitimate';
export type FeedbackChain = 'evm' | 'solana';

export interface FeedbackEntry {
  timestamp: string; // ISO 8601 UTC
  address: string; // normalized (lowercased for evm)
  chain: FeedbackChain;
  outcome: FeedbackOutcome;
  source: string;
  confidence: number; // 0..1
  notes: string;
}

const FEEDBACK_HEADER = 'timestamp,address,chain,outcome,source,confidence,notes';

function normalize(addr: string, chain: FeedbackChain): string {
  return chain === 'evm' ? addr.toLowerCase() : addr;
}

function csvEscape(s: string): string {
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function serializeRow(e: FeedbackEntry): string {
  return [
    e.timestamp,
    e.address,
    e.chain,
    e.outcome,
    csvEscape(e.source),
    e.confidence.toFixed(2),
    csvEscape(e.notes),
  ].join(',');
}

/**
 * Append one entry to a feedback CSV at `filePath`. Creates the file with a
 * header if it doesn't exist. Returns the entry as written (with normalized
 * address + timestamp filled in).
 */
export function appendFeedback(
  filePath: string,
  partial: Omit<FeedbackEntry, 'timestamp' | 'address'> & { address: string }
): FeedbackEntry {
  const entry: FeedbackEntry = {
    timestamp: new Date().toISOString(),
    address: normalize(partial.address, partial.chain),
    chain: partial.chain,
    outcome: partial.outcome,
    source: partial.source,
    confidence: partial.confidence,
    notes: partial.notes,
  };
  const row = serializeRow(entry);
  if (!existsSync(filePath)) {
    writeFileSync(filePath, `${FEEDBACK_HEADER}\n${row}\n`);
  } else {
    appendFileSync(filePath, `${row}\n`);
  }
  return entry;
}

/**
 * Parse a feedback CSV. Returns the entries; ignores blank + comment lines.
 * Skips rows with unrecognized chain or outcome values rather than throwing —
 * a malformed row shouldn't break the whole scan.
 */
export function parseFeedbackCsv(text: string): FeedbackEntry[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#'));
  if (lines.length === 0) return [];
  const header = lines[0]!.split(',').map((h) => h.trim().toLowerCase());
  const idx = {
    timestamp: header.indexOf('timestamp'),
    address: header.indexOf('address'),
    chain: header.indexOf('chain'),
    outcome: header.indexOf('outcome'),
    source: header.indexOf('source'),
    confidence: header.indexOf('confidence'),
    notes: header.indexOf('notes'),
  };
  if (idx.address < 0 || idx.chain < 0 || idx.outcome < 0) {
    throw new Error('Feedback CSV must include `address`, `chain`, and `outcome` columns');
  }
  const out: FeedbackEntry[] = [];
  for (const line of lines.slice(1)) {
    const cells = line.split(',').map((cell) => cell.trim());
    const chain = (cells[idx.chain] ?? '').toLowerCase();
    if (chain !== 'evm' && chain !== 'solana') continue;
    const outcome = (cells[idx.outcome] ?? '').toLowerCase();
    if (outcome !== 'sybil' && outcome !== 'legitimate') continue;
    const address = cells[idx.address] ?? '';
    if (!address) continue;
    out.push({
      timestamp: cells[idx.timestamp] ?? '',
      address: normalize(address, chain as FeedbackChain),
      chain: chain as FeedbackChain,
      outcome: outcome as FeedbackOutcome,
      source: cells[idx.source] ?? 'unknown',
      confidence: Number(cells[idx.confidence] ?? '0.85') || 0.85,
      notes: cells[idx.notes] ?? '',
    });
  }
  return out;
}

/**
 * Resolve the feedback file location. Mirrors corpus.ts conventions:
 *   1. cwd/data/feedback.csv  (preferred — operator's project)
 *   2. cwd/feedback.csv       (looser layout)
 * Returns the first existing path, or the preferred path if none exist.
 */
export function resolveFeedbackPath(): string {
  const preferred = join(process.cwd(), 'data', 'feedback.csv');
  const fallback = join(process.cwd(), 'feedback.csv');
  if (existsSync(preferred)) return preferred;
  if (existsSync(fallback)) return fallback;
  return preferred;
}

/**
 * Load all feedback entries from disk. Returns [] if no file is present.
 */
export function loadFeedback(filePath?: string): FeedbackEntry[] {
  const path = filePath ?? resolveFeedbackPath();
  if (!existsSync(path)) return [];
  try {
    return parseFeedbackCsv(readFileSync(path, 'utf8'));
  } catch {
    return [];
  }
}

// ──────────────────── CLI runner ────────────────────

function parseArgs(args: string[]): {
  positional: string[];
  flags: Record<string, string>;
} {
  const positional: string[] = [];
  const flags: Record<string, string> = {};
  for (const a of args) {
    if (a.startsWith('--')) {
      const [k, v] = a.replace(/^--/, '').split('=');
      flags[k!] = v ?? 'true';
    } else {
      positional.push(a);
    }
  }
  return { positional, flags };
}

function printHelp(): void {
  const H = (s: string) => c.bold(c.pulseBright(s));
  const K = (s: string) => c.bold(c.text(s));
  const V = (s: string) => c.text2(s);
  const D = (s: string) => c.dim(c.text3(s));
  process.stdout.write(`
  ${H('huma feedback')}  ${D('record post-scan ground-truth outcomes')}

  ${H('USAGE')}
    ${K('huma feedback')} ${V('<address>=<outcome>')} ${D('[options]')}
    ${K('huma feedback')} ${V('--file=outcomes.csv')}

  ${H('ARGUMENTS')}
    ${V('<address>=<outcome>')}  ${D('e.g. 0xabc=sybil  or  vitalik.eth=legitimate')}
    ${V('outcome')}              ${D('sybil | legitimate')}

  ${H('OPTIONS')}
    ${V('--source=<name>')}      ${D('e.g. pilot-1, manual-review. Default: local-feedback')}
    ${V('--confidence=<0..1>')}  ${D('how sure you are. Default: 0.85')}
    ${V('--chain=evm|solana')}   ${D('default: evm')}
    ${V('--notes="..."')}        ${D('free-text context (incident #, post-mortem link, etc.)')}
    ${V('--file=<path>')}        ${D('bulk-import from a CSV with the same schema')}
    ${V('--out=<path>')}         ${D('append to a non-default file (default: ./data/feedback.csv)')}

  ${H('SCHEMA')}
    ${D('Rows are append-only — older entries are never modified.')}
    ${V('timestamp,address,chain,outcome,source,confidence,notes')}

  ${H('EFFECT')}
    ${D('On the next `huma scan`, sybil-outcome addresses are merged into the labeled corpus')}
    ${D('alongside LayerZero/etc. They contribute to cluster_overlap scoring exactly like any')}
    ${D('other corpus source. Legitimate outcomes are recorded but do not currently affect scoring.')}

`);
}

export async function runFeedback(args: string[]): Promise<number> {
  if (args.includes('--help') || args.includes('-h')) {
    printHelp();
    return 0;
  }
  header('HUMA Feedback', 'append post-scan outcomes to the local flywheel');

  const { positional, flags } = parseArgs(args);

  const outPath = flags.out
    ? resolve(process.cwd(), flags.out)
    : join(process.cwd(), 'data', 'feedback.csv');
  await mkdir(dirname(outPath), { recursive: true });

  const chain = (
    (flags.chain ?? 'evm').toLowerCase() === 'solana' ? 'solana' : 'evm'
  ) as FeedbackChain;
  const source = flags.source ?? 'local-feedback';
  const confidence = Number(flags.confidence ?? '0.85');
  const notes = flags.notes ?? '';
  if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
    fail('Invalid --confidence', 'Must be a number between 0 and 1');
    return 2;
  }

  // Bulk-import mode
  if (flags.file) {
    const inPath = resolve(process.cwd(), flags.file);
    if (!existsSync(inPath)) {
      fail('File not found', inPath);
      return 1;
    }
    section('Bulk import');
    kv('source file', inPath);
    kv('destination', outPath);
    let entries: FeedbackEntry[];
    try {
      entries = parseFeedbackCsv(readFileSync(inPath, 'utf8'));
    } catch (err) {
      fail('Could not parse feedback CSV', err instanceof Error ? err.message : String(err));
      return 1;
    }
    for (const e of entries) {
      appendFeedback(outPath, {
        address: e.address,
        chain: e.chain,
        outcome: e.outcome,
        source: e.source,
        confidence: e.confidence,
        notes: e.notes,
      });
    }
    done(`Appended ${entries.length} feedback entr${entries.length === 1 ? 'y' : 'ies'}`);
    return 0;
  }

  // Single-entry mode: parse "<address>=<outcome>"
  if (positional.length === 0) {
    fail(
      'Missing argument',
      'Usage: huma feedback <address>=<outcome> [options]   (or --file=outcomes.csv)'
    );
    return 2;
  }
  const arg = positional[0]!;
  const eq = arg.indexOf('=');
  if (eq < 0) {
    fail('Bad argument format', `Expected "<address>=<outcome>", got: ${arg}`);
    return 2;
  }
  const address = arg.slice(0, eq).trim();
  const outcomeRaw = arg
    .slice(eq + 1)
    .trim()
    .toLowerCase();
  if (outcomeRaw !== 'sybil' && outcomeRaw !== 'legitimate') {
    fail('Bad outcome', `Expected sybil or legitimate, got: "${outcomeRaw}"`);
    return 2;
  }
  if (!address) {
    fail('Missing address', 'Format: <address>=<outcome>');
    return 2;
  }

  const entry = appendFeedback(outPath, {
    address,
    chain,
    outcome: outcomeRaw as FeedbackOutcome,
    source,
    confidence,
    notes,
  });

  section('Recorded');
  kv('file', outPath);
  kv('address', entry.address);
  kv('chain', entry.chain);
  kv('outcome', entry.outcome);
  kv('source', entry.source);
  kv('confidence', entry.confidence.toFixed(2));
  if (entry.notes) kv('notes', entry.notes);

  step(
    'ok',
    entry.outcome === 'sybil'
      ? 'On next scan, this address will count as a corpus hit.'
      : 'Recorded for future calibration (legitimate outcomes do not currently affect scoring).'
  );
  process.stderr.write(
    `      ${c.dim(c.text3('Per-source calibration math ships with the API service (Phase 3).'))}\n`
  );
  done(`Feedback logged (${icon.ok}).`);
  return 0;
}
