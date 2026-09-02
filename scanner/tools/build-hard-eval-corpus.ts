#!/usr/bin/env node
// Build the HARD eval corpus (GO_NO_GO K1 re-test, 2026-08-31).
//
// WHY THIS EXISTS
// ---------------
// eval v1 (AUC 0.9309) sampled negatives as "unique EOA senders in ~20 recent
// mainnet blocks" — i.e. random people transacting on a Tuesday. But the
// deployment population is an AIRDROP ELIGIBILITY LIST, where every wallet is
// airdrop-active by definition. Separating LayerZero farmers from random
// mainnet users is a much easier question than the one a customer pays for,
// and three properties of eval v1 inflate the result:
//
//   1. Cohort features (shared_funder / sync_timing / common_exit) compare
//      1,000 members of ONE coordinated cluster against 1,000 unrelated
//      strangers. Those separate trivially and would not in a real cohort.
//   2. cluster_overlap fires when a wallet OR ITS FUNDER/EXIT is in the
//      corpus. eval v1 removed the holdout wallets but NOT their funders and
//      exits, so the feature is near-tautological for a LayerZero holdout and
//      structurally impossible for a random wallet.
//   3. Temporal skew: 2024-era sybil labels vs current-day negatives.
//
// This builder changes exactly ONE variable — the negative class — so the two
// runs are directly comparable. Positives are the SAME 1,000 holdout wallets
// under the SAME seed. If AUC holds up here, H1 is real. If it collapses
// toward 0.65, K1 should fire, and that is the honest answer (CLAUDE.md
// Working Principle #1: report measurements as they are).
//
// LABEL NOISE — read before interpreting
// --------------------------------------
// Negatives are "airdrop-active and NOT on the LayerZero sybil list". That
// list is not exhaustive: some unflagged wallets ARE sybils that escaped
// detection. This noise DEPRESSES measured performance. That direction is
// deliberate — for a kill-criterion gate, an optimistic bias is the dangerous
// one. Treat the resulting AUC as a conservative lower bound.
//
// Usage:
//   pnpm tsx tools/build-hard-eval-corpus.ts
//   pnpm tsx tools/build-hard-eval-corpus.ts --venues=data/airdrop-venues.csv --lookback=200000
//
// Then (existing tools, unchanged):
//   huma scan .../eval-hard/eval-all.csv --corpus .../eval-hard/scan-corpus.csv --out out/eval-hard
//   pnpm tsx tools/compute-eval-metrics.ts --report=out/eval-hard.json \
//     --labels=.../eval-hard/eval-all.csv

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
// Reuse the v1 primitives verbatim so positives are bit-identical (CLAUDE.md:
// prefer the existing script over a new one).
import { loadCorpus, rng, shuffle } from './build-eval-corpus.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SCANNER_ROOT = resolve(__dirname, '..');
const PROJECT_ROOT = resolve(SCANNER_ROOT, '..');
const OUT_DIR = join(PROJECT_ROOT, 'huma-private-staging', 'data', 'eval-hard');

// MUST match build-eval-corpus.ts. Changing it breaks comparability with
// eval v1, which is the entire point of this run.
const SEED = 0x48554d41;
const N_POS = 1000;
const N_NEG = 1000;

const NEG_LABEL = 'airdrop_active_unflagged';

export interface Venue {
  address: string;
  venue: string;
  notes: string;
}

export interface Flags {
  venuesPath: string;
  lookback: number;
  maxPerVenue: number;
}

export function parseFlags(argv: string[]): Flags {
  const out: Flags = {
    venuesPath: join(SCANNER_ROOT, 'data', 'airdrop-venues.csv'),
    lookback: 150_000, // ~3 weeks of mainnet blocks
    maxPerVenue: 2000,
  };
  for (const a of argv) {
    if (a.startsWith('--venues=')) {
      const v = a.slice('--venues='.length);
      out.venuesPath = isAbsolute(v) ? v : resolve(process.cwd(), v);
    } else if (a.startsWith('--lookback=')) {
      out.lookback = Number.parseInt(a.slice('--lookback='.length), 10);
    } else if (a.startsWith('--max-per-venue=')) {
      out.maxPerVenue = Number.parseInt(a.slice('--max-per-venue='.length), 10);
    }
  }
  return out;
}

export function loadVenues(path: string): Venue[] {
  const rows: Venue[] = [];
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#') || t.startsWith('address,')) continue;
    const [address, chain, venue, ...rest] = t.split(',');
    if (!/^0x/i.test(address ?? '') || chain !== 'evm') continue;
    rows.push({
      address: address.toLowerCase(),
      venue: venue ?? 'unknown',
      notes: rest.join(','),
    });
  }
  return rows;
}

export function loadAllowlist(path: string): Set<string> {
  const out = new Set<string>();
  if (!existsSync(path)) return out;
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#') || t.startsWith('address,')) continue;
    const [address] = t.split(',');
    if (/^0x/i.test(address ?? '')) out.add(address.toLowerCase());
  }
  return out;
}

export function walletCsv(rows: Array<{ address: string; chain: string; label: string }>): string {
  return `address,chain,label\n${rows.map((r) => `${r.address},${r.chain},${r.label}`).join('\n')}\n`;
}

function loadEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  const path = join(SCANNER_ROOT, '.env');
  if (!existsSync(path)) return env;
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !line.trim().startsWith('#')) env[m[1]!] = m[2]!.replace(/^"|"$/g, '');
  }
  return env;
}

async function jsonRpc(url: string, method: string, params: unknown[]): Promise<unknown> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  if (!res.ok) {
    // Security (mirrors build-eval-corpus.ts): never log the body or URL —
    // Alchemy echoes the request URL, which embeds the API key.
    throw new Error(`RPC ${method} HTTP ${res.status} from ${new URL(url).host}`);
  }
  const body = (await res.json()) as { result?: unknown; error?: { message?: string } };
  if (body.error) throw new Error(`RPC ${method}: ${body.error.message}`);
  return body.result;
}

interface TransferPage {
  transfers?: Array<{ from?: string }>;
  pageKey?: string;
}

/**
 * Collect distinct EOA senders that interacted with `venue` between
 * `fromBlock` and head. Uses alchemy_getAssetTransfers (one paginated call per
 * 1000 transfers) rather than per-tx lookups — ~1000x cheaper in compute units
 * and the same call the scanner already relies on (src/providers.ts).
 */
export async function sendersToVenue(
  url: string,
  venue: string,
  fromBlock: number,
  maxSenders: number
): Promise<Set<string>> {
  const found = new Set<string>();
  let pageKey: string | undefined;
  do {
    const params: Record<string, unknown> = {
      fromBlock: `0x${fromBlock.toString(16)}`,
      toBlock: 'latest',
      toAddress: venue,
      category: ['external'],
      maxCount: '0x3e8', // 1000 — Alchemy's per-page cap
      order: 'desc',
    };
    if (pageKey) params.pageKey = pageKey;
    const page = (await jsonRpc(url, 'alchemy_getAssetTransfers', [params])) as TransferPage | null;
    for (const t of page?.transfers ?? []) {
      const from = t.from?.toLowerCase();
      if (from) found.add(from);
    }
    pageKey = page?.pageKey;
  } while (pageKey && found.size < maxSenders);
  return found;
}

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  const env = loadEnv();
  const alchemyKey = env.ALCHEMY_API_KEY;
  if (!alchemyKey) {
    console.error('ALCHEMY_API_KEY missing from scanner/.env — run `huma init`.');
    process.exit(1);
  }
  if (!existsSync(flags.venuesPath)) {
    console.error(
      `Venues file not found: ${flags.venuesPath}\nCopy data/airdrop-venues.example.csv → data/airdrop-venues.csv and VERIFY each address first.`
    );
    process.exit(1);
  }

  const url = `https://eth-mainnet.g.alchemy.com/v2/${alchemyKey}`;

  // ── 1. Positives: identical holdout, identical seed as eval v1 ────────────
  const corpus = loadCorpus(join(SCANNER_ROOT, 'data', 'sybil-corpus.csv'));
  console.error(`▶ Loaded ${corpus.length} corpus entries`);
  if (corpus.length < N_POS + 100) {
    console.error('Corpus too small for a 1000-wallet holdout. Ingest first.');
    process.exit(1);
  }
  const shuffled = shuffle([...corpus], rng(SEED));
  const holdout = shuffled.slice(0, N_POS);
  const scanCorpus = shuffled.slice(N_POS);
  const fullCorpusSet = new Set(corpus.map((r) => r.address));

  // ── 2. Negatives: airdrop-active, unflagged ──────────────────────────────
  const venues = loadVenues(flags.venuesPath);
  if (venues.length === 0) {
    console.error(`No usable venues in ${flags.venuesPath}`);
    process.exit(1);
  }
  const exchanges = loadAllowlist(join(SCANNER_ROOT, 'data', 'exchanges.csv'));
  const exclude = new Set<string>([...fullCorpusSet, ...exchanges]);

  const head = Number.parseInt((await jsonRpc(url, 'eth_blockNumber', [])) as string, 16);
  const fromBlock = Math.max(0, head - flags.lookback);
  console.error(`▶ Scanning blocks ${fromBlock}..${head} across ${venues.length} venues`);

  const candidates = new Map<string, string>(); // address → venue that surfaced it
  const perVenue: Record<string, { raw: number; kept: number; note?: string }> = {};

  for (const v of venues) {
    // Fail loud on a bad address rather than silently producing a thin corpus.
    const code = (await jsonRpc(url, 'eth_getCode', [v.address, 'latest'])) as string;
    if (!code || code === '0x') {
      console.error(
        `\n✗ ${v.venue} (${v.address}) has NO BYTECODE — wrong or migrated address.\n  Fix it in the venues CSV and re-run. Aborting rather than skewing the corpus.`
      );
      process.exit(1);
    }
    const senders = await sendersToVenue(url, v.address, fromBlock, flags.maxPerVenue);
    let kept = 0;
    for (const a of senders) {
      if (!exclude.has(a) && !candidates.has(a)) {
        candidates.set(a, v.venue);
        kept++;
      }
    }
    perVenue[v.venue] = { raw: senders.size, kept };
    console.error(`  ✓ ${v.venue.padEnd(22)} ${senders.size} senders → ${kept} new`);
    if (senders.size === 0) {
      console.error(
        `\n✗ ${v.venue} returned ZERO transfers over ${flags.lookback} blocks.\n  That is a broken venue, not a quiet one. Verify the address and re-run.`
      );
      process.exit(1);
    }
  }

  console.error(`  → ${candidates.size} unique airdrop-active, unflagged candidates`);
  if (candidates.size < N_NEG) {
    console.error(
      `Only ${candidates.size} candidates (< ${N_NEG}). Re-run with a larger --lookback.`
    );
    process.exit(1);
  }

  const negPicked = shuffle([...candidates.keys()], rng(SEED ^ 0xdead)).slice(0, N_NEG);

  // ── 3. Write outputs (separate dir — eval v1 stays intact for comparison) ─
  mkdirSync(OUT_DIR, { recursive: true });

  writeFileSync(
    join(OUT_DIR, 'positives.csv'),
    walletCsv(holdout.map((r) => ({ address: r.address, chain: 'evm', label: 'known_sybil' })))
  );
  writeFileSync(
    join(OUT_DIR, 'negatives.csv'),
    walletCsv(negPicked.map((a) => ({ address: a, chain: 'evm', label: NEG_LABEL })))
  );

  const mixed = shuffle(
    [
      ...holdout.map((r) => ({ address: r.address, chain: 'evm', label: 'known_sybil' })),
      ...negPicked.map((a) => ({ address: a, chain: 'evm', label: NEG_LABEL })),
    ],
    rng(SEED ^ 0xbeef)
  );
  writeFileSync(join(OUT_DIR, 'eval-all.csv'), walletCsv(mixed));

  const scanCorpusCsv = `address,chain,source,confidence,notes\n${scanCorpus
    .map(
      (r) =>
        `${r.address},evm,${r.source},${r.confidence.toFixed(2)},"${r.notes.replace(/"/g, '""')}"`
    )
    .join('\n')}\n`;
  writeFileSync(join(OUT_DIR, 'scan-corpus.csv'), scanCorpusCsv);

  const manifest = {
    created_at: new Date().toISOString(),
    purpose:
      'GO_NO_GO K1 re-test with airdrop-eligible negatives. Only the negative class differs from eval v1; positives and seed are identical, so AUC is directly comparable.',
    seed: SEED,
    source_corpus: { path: 'scanner/data/sybil-corpus.csv', total: corpus.length },
    positives: {
      n: holdout.length,
      label: 'known_sybil',
      confidence: 0.85,
      source: 'layerzero community mirror (same holdout as eval v1)',
    },
    negatives: {
      n: negPicked.length,
      label: NEG_LABEL,
      confidence: 0.6,
      method:
        'distinct EOA senders to airdrop-eligibility venues (bridges/L2 deposit contracts) via alchemy_getAssetTransfers, minus full sybil corpus, minus exchange allowlist',
      block_window: { fromBlock, toBlock: head, lookback: flags.lookback },
      venues: perVenue,
      label_noise_note:
        'These are airdrop-active wallets ABSENT from the LayerZero list. That list is not exhaustive, so some are undetected sybils. This noise depresses measured performance — a conservative bias, deliberate for a kill-criterion gate.',
    },
    scan_corpus_size: scanCorpus.length,
    files: ['positives.csv', 'negatives.csv', 'eval-all.csv', 'scan-corpus.csv'],
    contamination_note:
      'scan-corpus.csv EXCLUDES the 1000 holdout positives. Eval scans must use it, not the full corpus.',
    known_residual_leak:
      'Funders and exits of holdout positives remain in scan-corpus.csv, so cluster_overlap can still fire transitively for positives. Quantify by re-running with cluster_overlap zeroed; that delta is the feature’s true contribution.',
  };
  writeFileSync(join(OUT_DIR, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

  console.error(`\n✓ Wrote HARD eval set to ${OUT_DIR}`);
  console.error(`  positives.csv   ${holdout.length} known-sybil (same holdout as v1)`);
  console.error(`  negatives.csv   ${negPicked.length} airdrop-active, unflagged`);
  console.error(`  eval-all.csv    ${mixed.length} interleaved (the scan input)`);
  console.error(`  scan-corpus.csv ${scanCorpus.length} corpus entries (holdout removed)`);
  console.error('\nNext: scan eval-all.csv, then compute-eval-metrics.ts against it.');
  console.error('Compare AUC to eval v1 (0.9309). A large drop is the real signal.');
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error('Fatal:', err instanceof Error ? err.stack : err);
    process.exit(1);
  });
}
