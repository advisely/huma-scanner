#!/usr/bin/env node
// merge-corpus.ts — nightly orchestrator.
//
// Reads all active labels from Postgres (sybil_labels + exchange_labels),
// applies per-source trust weights, and writes:
//   scanner/data/sybil-corpus.csv  (one row per address with merged confidence)
//   scanner/data/exchanges.csv     (one row per (address, exchange))
//
// Both outputs are sorted deterministically so the git diff between two
// nightly runs only contains real changes — easier for the eval CI to detect
// drift, and easier for a human to skim.
//
// Falls back to a no-Postgres mode for local dev / when running without a Pi:
//   - If PGPASSFILE is unset, exits 0 with a note (nothing to do; CSVs remain
//     whatever the individual ingest scripts wrote them as).
//
// Usage (Pi cron):
//   pnpm tsx tools/merge-corpus.ts
//   pnpm tsx tools/merge-corpus.ts --dry-run     # don't write files
//   pnpm tsx tools/merge-corpus.ts --skip-pg     # explicitly skip Postgres path

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const OUT_CORPUS_PATH = join(process.cwd(), 'data', 'sybil-corpus.csv');
const OUT_EXCHANGES_PATH = join(process.cwd(), 'data', 'exchanges.csv');

// Per-source trust weights. Multiplied by the row's confidence to get the
// effective confidence when merging across sources. Tuned by hand for now;
// post-eval-gate, fit these from the labeled corpus.
//
// Documented in docs/DATA_MINING.md "Per-source confidence merging".
// SERVER-ONLY per CLAUDE.md rule #12 — never exposed in scanner output.
const SOURCE_TRUST: Record<string, number> = {
  layerzero: 0.85,
  hop: 0.8,
  optimism: 0.9,
  arbitrum: 0.75,
  lookonchain: 0.95,
  zachxbt: 0.95,
  'pilot-feedback': 0.95,
  'eth-labels': 0.7,
  manual: 0.85,
};

const DEFAULT_TRUST = 0.6; // unknown source

function parseFlags(argv: string[]): { dryRun: boolean; skipPg: boolean } {
  const f = { dryRun: false, skipPg: false };
  for (const a of argv) {
    if (a === '--dry-run') f.dryRun = true;
    if (a === '--skip-pg') f.skipPg = true;
  }
  return f;
}

interface SybilRow {
  address: string;
  chain: 'evm' | 'solana';
  source: string;
  confidence: number;
  notes: string;
}

interface ExchangeRow {
  address: string;
  chain: 'evm' | 'solana';
  exchange: string;
  wallet_type: string;
  source: string;
  notes: string;
}

async function queryPostgres<T>(sql: string): Promise<T[]> {
  const { spawnSync } = await import('node:child_process');
  const result = spawnSync(
    'psql',
    ['-h', 'localhost', '-U', 'huma', '-d', 'huma_corpus', '-At', '-F', '\t', '-c', sql],
    { encoding: 'utf8' }
  );
  if (result.status !== 0) {
    throw new Error(`psql failed: ${result.stderr}`);
  }
  return result.stdout
    .split('\n')
    .filter((l) => l.length > 0)
    .map((l) => {
      const cols = l.split('\t');
      return { cols } as unknown as T;
    });
}

async function loadSybilLabels(): Promise<SybilRow[]> {
  type Raw = { cols: string[] };
  const rows = await queryPostgres<Raw>(
    'SELECT address, chain, source, confidence::text, notes FROM active_sybil_labels'
  );
  return rows.map((r) => ({
    address: r.cols[0] ?? '',
    chain: (r.cols[1] ?? 'evm') as 'evm' | 'solana',
    source: r.cols[2] ?? 'unknown',
    confidence: Number(r.cols[3] ?? '0.5'),
    notes: r.cols[4] ?? '',
  }));
}

async function loadExchangeLabels(): Promise<ExchangeRow[]> {
  type Raw = { cols: string[] };
  const rows = await queryPostgres<Raw>(
    'SELECT address, chain, exchange, wallet_type, source, notes FROM active_exchange_labels'
  );
  return rows.map((r) => ({
    address: r.cols[0] ?? '',
    chain: (r.cols[1] ?? 'evm') as 'evm' | 'solana',
    exchange: r.cols[2] ?? 'unknown',
    wallet_type: r.cols[3] ?? 'hot',
    source: r.cols[4] ?? 'unknown',
    notes: r.cols[5] ?? '',
  }));
}

function csvEscape(s: string): string {
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/**
 * Collapse multi-source rows per (address, chain) into one corpus entry.
 * The final confidence is the MAX of (row.confidence × source_trust).
 * Notes list the contributing sources so an operator inspecting the file can
 * see the provenance — but the trust weights themselves are NOT written.
 */
function mergeSybil(rows: SybilRow[]): Array<{
  address: string;
  chain: string;
  source: string;
  confidence: number;
  notes: string;
}> {
  const grouped = new Map<string, SybilRow[]>();
  for (const r of rows) {
    const key = `${r.chain}:${r.address}`;
    const arr = grouped.get(key) ?? [];
    arr.push(r);
    grouped.set(key, arr);
  }

  const merged: Array<{
    address: string;
    chain: string;
    source: string;
    confidence: number;
    notes: string;
  }> = [];
  for (const [, rows] of grouped) {
    // Pick highest effective confidence
    let best = { row: rows[0]!, effective: 0 };
    for (const r of rows) {
      const trust = SOURCE_TRUST[r.source] ?? DEFAULT_TRUST;
      const effective = r.confidence * trust;
      if (effective > best.effective) {
        best = { row: r, effective };
      }
    }
    const allSources = [...new Set(rows.map((r) => r.source))].sort().join('|');
    merged.push({
      address: best.row.address,
      chain: best.row.chain,
      // Source name in the CSV is the PRIMARY (highest-trust) source. Multi-source
      // provenance lives in notes so the field stays grep-friendly.
      source: best.row.source,
      confidence: Math.round(best.effective * 100) / 100,
      notes: allSources.includes('|')
        ? `corroborated by [${allSources}]; ${best.row.notes}`.slice(0, 200)
        : best.row.notes.slice(0, 200),
    });
  }
  return merged.sort((a, b) => {
    if (a.chain !== b.chain) return a.chain.localeCompare(b.chain);
    return a.address.localeCompare(b.address);
  });
}

function mergeExchanges(rows: ExchangeRow[]): Array<{
  address: string;
  chain: string;
  exchange: string;
  wallet_type: string;
  notes: string;
}> {
  // For exchanges, multiple sources for the same address are fine — they tend to
  // agree on the exchange identity. Take the most recent (first in result set)
  // and concat notes.
  const grouped = new Map<string, ExchangeRow[]>();
  for (const r of rows) {
    const key = `${r.chain}:${r.address}`;
    const arr = grouped.get(key) ?? [];
    arr.push(r);
    grouped.set(key, arr);
  }

  const merged: Array<{
    address: string;
    chain: string;
    exchange: string;
    wallet_type: string;
    notes: string;
  }> = [];
  for (const [, rows] of grouped) {
    const primary = rows[0]!;
    const sources = [...new Set(rows.map((r) => r.source))].sort().join('|');
    merged.push({
      address: primary.address,
      chain: primary.chain,
      exchange: primary.exchange,
      wallet_type: primary.wallet_type,
      notes: `[${sources}] ${primary.notes}`.slice(0, 200),
    });
  }
  return merged.sort((a, b) => {
    if (a.chain !== b.chain) return a.chain.localeCompare(b.chain);
    if (a.exchange !== b.exchange) return a.exchange.localeCompare(b.exchange);
    return a.address.localeCompare(b.address);
  });
}

async function main() {
  const flags = parseFlags(process.argv.slice(2));

  if (flags.skipPg || !process.env.PGPASSFILE) {
    console.log(
      '[merge-corpus] no PGPASSFILE (or --skip-pg) — exiting without changes. The Pi path needs Postgres reachable.'
    );
    return;
  }

  console.log('[merge-corpus] loading from Postgres');
  const [sybils, exchanges] = await Promise.all([loadSybilLabels(), loadExchangeLabels()]);
  console.log(
    `[merge-corpus] loaded ${sybils.length.toLocaleString()} sybil-label rows + ${exchanges.length.toLocaleString()} exchange-label rows`
  );

  const mergedSybil = mergeSybil(sybils);
  const mergedExch = mergeExchanges(exchanges);
  console.log(
    `[merge-corpus] merged to ${mergedSybil.length.toLocaleString()} unique sybils + ${mergedExch.length.toLocaleString()} unique exchange wallets`
  );

  if (flags.dryRun) {
    console.log('[merge-corpus] --dry-run: not writing files');
    return;
  }

  await mkdir(dirname(OUT_CORPUS_PATH), { recursive: true });

  // sybil-corpus.csv
  const sybilCsv = [
    'address,chain,source,confidence,notes',
    ...mergedSybil.map(
      (r) => `${r.address},${r.chain},${r.source},${r.confidence.toFixed(2)},${csvEscape(r.notes)}`
    ),
  ].join('\n');
  await writeFile(OUT_CORPUS_PATH, `${sybilCsv}\n`);
  console.log(`[merge-corpus] wrote ${OUT_CORPUS_PATH}`);

  // exchanges.csv
  const exchCsv = [
    'address,chain,exchange,wallet_type,notes',
    ...mergedExch.map(
      (r) => `${r.address},${r.chain},${r.exchange},${r.wallet_type},${csvEscape(r.notes)}`
    ),
  ].join('\n');
  await writeFile(OUT_EXCHANGES_PATH, `${exchCsv}\n`);
  console.log(`[merge-corpus] wrote ${OUT_EXCHANGES_PATH}`);
}

main().catch((err) => {
  console.error('[merge-corpus] fatal: %s', String(err));
  process.exit(1);
});
