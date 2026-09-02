#!/usr/bin/env node
// Build the GO_NO_GO eval corpus (Track A, week 0). Reproducible by construction:
// fixed seed, documented sources, manifest written alongside outputs.
//
//   1. Loads scanner/data/sybil-corpus.csv (full LayerZero mirror, ~21K)
//   2. Seeded-shuffles and holds out N=1000 as known-sybil POSITIVES.
//      The holdout is REMOVED from the corpus used during eval scans —
//      otherwise cluster_overlap hands the answer to the scorer (contamination).
//   3. Samples N=1000 presumed-clean NEGATIVES: unique EOA senders of txs in
//      recent Ethereum-mainnet + Base blocks (non-airdrop context, per
//      docs/EVAL_DATASET.md source #2), filtered vs FULL corpus + exchange allowlist.
//   4. Writes outputs + manifest.json to huma-private-staging/data/eval/.
//
// Usage:
//   pnpm tsx tools/build-eval-corpus.ts --neg-blocks=12
//
// Integrity notes (CLAUDE.md Working Principles): the seed is fixed and recorded.
// Do not re-roll it for a "better" eval set — that is p-hacking.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SCANNER_ROOT = resolve(__dirname, '..');
const PROJECT_ROOT = resolve(SCANNER_ROOT, '..');
const OUT_DIR = join(PROJECT_ROOT, 'huma-private-staging', 'data', 'eval');

const SEED = 0x48554d41; // "HUMA" — fixed, recorded in manifest. Never re-roll.
const N_POS = 1000;
const N_NEG = 1000;

function parseFlags(argv: string[]): { negBlocks: number } {
  let negBlocks = 12; // recent blocks per chain to sample senders from
  for (const a of argv) {
    if (a.startsWith('--neg-blocks=')) negBlocks = Number.parseInt(a.split('=')[1] ?? '12', 10);
  }
  return { negBlocks };
}

// mulberry32 — tiny deterministic PRNG, sufficient for sampling.
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle<T>(arr: T[], rand: () => number): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j]!, arr[i]!];
  }
  return arr;
}

interface CorpusRow {
  address: string;
  source: string;
  confidence: number;
  notes: string;
}

export function loadCorpus(path: string): CorpusRow[] {
  const rows: CorpusRow[] = [];
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    if (!line.trim() || line.startsWith('#') || line.startsWith('address,')) continue;
    const [address, chain, source, confidence, ...rest] = line.split(',');
    if (!address?.startsWith('0x') || chain !== 'evm') continue;
    rows.push({
      address: address.toLowerCase(),
      source: source ?? 'unknown',
      confidence: Number(confidence ?? '0.85'),
      notes: (rest.join(',') ?? '').replace(/^"|"$/g, ''),
    });
  }
  return rows;
}

function loadExchangeAllowlist(path: string): Set<string> {
  const out = new Set<string>();
  if (!existsSync(path)) return out;
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    if (!line.trim() || line.startsWith('#') || line.startsWith('address,')) continue;
    const [address] = line.split(',');
    if (address?.startsWith('0x')) out.add(address.toLowerCase());
  }
  return out;
}

async function jsonRpc(url: string, method: string, params: unknown[]): Promise<unknown> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  if (!res.ok) {
    // Security: do not log the response body or URL — Alchemy echoes the
    // request URL (which embeds the API key) in some error payloads.
    throw new Error(`RPC ${method} HTTP ${res.status} from ${new URL(url).host}`);
  }
  const body = (await res.json()) as { result?: unknown; error?: { message?: string } };
  if (body.error) throw new Error(`RPC ${method}: ${body.error.message}`);
  return body.result;
}

interface BlockWithTxs {
  transactions?: Array<{ from?: string }>;
}

async function sampleRecentSenders(
  baseUrl: string,
  blocks: number,
  exclude: Set<string>,
  out: Map<string, string>,
  chainTag: string
): Promise<{ fromBlock: number; toBlock: number }> {
  const latestHex = (await jsonRpc(baseUrl, 'eth_blockNumber', [])) as string;
  const latest = Number.parseInt(latestHex, 16);
  for (let b = latest; b > latest - blocks; b--) {
    const block = (await jsonRpc(baseUrl, 'eth_getBlockByNumber', [
      `0x${b.toString(16)}`,
      true,
    ])) as BlockWithTxs | null;
    for (const tx of block?.transactions ?? []) {
      const from = (tx.from as string)?.toLowerCase();
      // tx.from is always an EOA (contracts cannot initiate). Skip excluded.
      if (from && !exclude.has(from) && !out.has(from)) out.set(from, chainTag);
    }
  }
  return { fromBlock: latest - blocks + 1, toBlock: latest };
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

function walletCsv(rows: Array<{ address: string; chain: string; label: string }>): string {
  return `address,chain,label\n${rows.map((r) => `${r.address},${r.chain},${r.label}`).join('\n')}\n`;
}

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  const env = loadEnv();
  const alchemyKey = env.ALCHEMY_API_KEY;
  if (!alchemyKey) {
    console.error('ALCHEMY_API_KEY missing from scanner/.env');
    process.exit(1);
  }

  // 1+2: corpus split
  const corpusPath = join(SCANNER_ROOT, 'data', 'sybil-corpus.csv');
  const corpus = loadCorpus(corpusPath);
  console.error(`▶ Loaded ${corpus.length} corpus entries`);
  if (corpus.length < N_POS + 100) {
    console.error('Corpus too small for a 1000-wallet holdout. Ingest first.');
    process.exit(1);
  }
  const shuffled = shuffle([...corpus], rng(SEED));
  const holdout = shuffled.slice(0, N_POS);
  const scanCorpus = shuffled.slice(N_POS);
  const fullCorpusSet = new Set(corpus.map((r) => r.address));

  // 3: negatives
  const exchanges = loadExchangeAllowlist(join(SCANNER_ROOT, 'data', 'exchanges.csv'));
  const exclude = new Set<string>([...fullCorpusSet, ...exchanges]);
  const negatives = new Map<string, string>();
  const windows: Record<string, { fromBlock: number; toBlock: number }> = {};

  console.error('▶ Sampling presumed-clean senders from recent blocks...');
  const chains: Array<{ name: string; url: string }> = [
    { name: 'eth-mainnet', url: `https://eth-mainnet.g.alchemy.com/v2/${alchemyKey}` },
    { name: 'base-mainnet', url: `https://base-mainnet.g.alchemy.com/v2/${alchemyKey}` },
  ];
  for (const chain of chains) {
    try {
      windows[chain.name] = await sampleRecentSenders(
        chain.url,
        flags.negBlocks,
        exclude,
        negatives,
        'evm'
      );
    } catch (err) {
      // DECISION_NEEDED: Base isn't enabled on this Alchemy app key (403).
      // Default: continue with the chains that work and record it in the
      // manifest. Better fix: enable Base at https://dashboard.alchemy.com →
      // app → networks, which diversifies the negative sample across chains.
      console.error(
        `  ⚠ ${chain.name} sampling failed — continuing without it (${err instanceof Error ? err.message : err})`
      );
    }
  }
  console.error(`  ✓ ${negatives.size} unique candidate negatives`);

  if (negatives.size < N_NEG) {
    console.error(
      `Only ${negatives.size} negatives found (< ${N_NEG}). Re-run with --neg-blocks=<larger>.`
    );
    process.exit(1);
  }
  // Seeded sub-sample to exactly N_NEG. The block window moves with the chain
  // head, so the manifest records the window actually used.
  const negPicked = shuffle([...negatives.keys()], rng(SEED ^ 0xdead)).slice(0, N_NEG);

  // 4: write outputs
  mkdirSync(OUT_DIR, { recursive: true });

  writeFileSync(
    join(OUT_DIR, 'positives.csv'),
    walletCsv(holdout.map((r) => ({ address: r.address, chain: 'evm', label: 'known_sybil' })))
  );
  writeFileSync(
    join(OUT_DIR, 'negatives.csv'),
    walletCsv(negPicked.map((a) => ({ address: a, chain: 'evm', label: 'presumed_clean' })))
  );

  // Interleaved combined set — one scan job over the mixed set mirrors real
  // usage (customer uploads an eligibility list) and keeps cohort features
  // (shared funder, sync timing) honest across classes.
  const mixed = shuffle(
    [
      ...holdout.map((r) => ({ address: r.address, chain: 'evm', label: 'known_sybil' })),
      ...negPicked.map((a) => ({ address: a, chain: 'evm', label: 'presumed_clean' })),
    ],
    rng(SEED ^ 0xbeef)
  );
  writeFileSync(join(OUT_DIR, 'eval-all.csv'), walletCsv(mixed));

  // Corpus for eval scans = full corpus MINUS the holdout.
  const scanCorpusCsv = `address,chain,source,confidence,notes\n${scanCorpus
    .map(
      (r) =>
        `${r.address},evm,${r.source},${r.confidence.toFixed(2)},"${r.notes.replace(/"/g, '""')}"`
    )
    .join('\n')}\n`;
  writeFileSync(join(OUT_DIR, 'scan-corpus.csv'), scanCorpusCsv);

  const manifest = {
    created_at: new Date().toISOString(),
    seed: SEED,
    source_corpus: { path: 'scanner/data/sybil-corpus.csv', total: corpus.length },
    positives: {
      n: holdout.length,
      label: 'known_sybil',
      confidence: 0.85,
      source: 'layerzero community mirror (held out from scan corpus)',
    },
    negatives: {
      n: negPicked.length,
      label: 'presumed_clean',
      confidence: 0.7,
      method:
        'unique EOA senders of txs in recent blocks; non-airdrop context; filtered vs full corpus + exchange allowlist',
      block_windows: windows,
    },
    scan_corpus_size: scanCorpus.length,
    files: ['positives.csv', 'negatives.csv', 'eval-all.csv', 'scan-corpus.csv'],
    contamination_note:
      'scan-corpus.csv EXCLUDES the 1000 holdout positives. Eval scans must use it, not the full corpus.',
  };
  writeFileSync(join(OUT_DIR, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

  console.error(`\n✓ Wrote eval set to ${OUT_DIR}`);
  console.error(`  positives.csv   ${holdout.length} known-sybil (holdout)`);
  console.error(`  negatives.csv   ${negPicked.length} presumed-clean`);
  console.error(`  eval-all.csv    ${mixed.length} interleaved (the scan input)`);
  console.error(`  scan-corpus.csv ${scanCorpus.length} corpus entries (holdout removed)`);
  console.error('  manifest.json   seed + methodology + block windows');
}

// Only run as a CLI, not when imported by tests.
if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error('Fatal:', err instanceof Error ? err.stack : err);
    process.exit(1);
  });
}
