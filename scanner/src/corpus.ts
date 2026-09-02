// Labeled-sybil corpus loader.
//
// The corpus is the moat input per docs/MOAT.md Layer 1. POC version: a single CSV
// loaded into an in-memory Map for O(1) lookups. Production replaces this with a
// Postgres table populated via /v1/feedback + ingestion pipelines.
//
// The shipped sybil-corpus.example.csv is a SCHEMA STUB only. Real entries are
// populated via tools/ingest-layerzero.ts (the actual corpus is gitignored to avoid
// shipping 800K addresses in the repo).

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadFeedback } from './feedback.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Walk up to find package.json — works for src/ (dev) and dist/src/ (built).
function findPackageRoot(start: string): string {
  let dir = start;
  for (let i = 0; i < 8; i++) {
    if (existsSync(join(dir, 'package.json'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return start;
}
const PACKAGE_ROOT = findPackageRoot(__dirname);

export interface CorpusEntry {
  address: string; // normalized
  chain: 'evm' | 'solana';
  source: string;
  confidence: number; // 0..1
  notes: string;
}

export interface Corpus {
  size: number;
  sources: Map<string, number>; // source name → count
  /**
   * chain → number of labeled entries. A chain absent here has NO labels, which
   * means cluster_overlap can never fire for wallets on it — they are scored on
   * 3 of 4 features and come out looking cleaner than they are. scan.ts warns
   * and records this in-band rather than shipping a silently optimistic score.
   */
  chains: Map<'evm' | 'solana', number>;
  has(address: string): boolean;
  get(address: string): CorpusEntry | undefined;
  isExample: boolean; // true if only the placeholder/example file was found
  feedbackCount: number; // entries merged from local data/feedback.csv (subset of size)
}

const EMPTY_CORPUS: Corpus = {
  size: 0,
  sources: new Map(),
  chains: new Map(),
  has: () => false,
  get: () => undefined,
  isExample: false,
  feedbackCount: 0,
};

/**
 * Chains present in `walletChains` that have ZERO labeled entries in `corpus`.
 *
 * Such a chain has a structurally dead cluster_overlap feature: its wallets are
 * scored on 3 of the 4 signals and therefore skew CLEAN. Callers must surface
 * this — a score the operator cannot trust must never be silent.
 */
export function findUnlabeledChains(
  walletChains: Iterable<'evm' | 'solana'>,
  corpus: Corpus
): string[] {
  return [...new Set(walletChains)].filter((ch) => (corpus.chains.get(ch) ?? 0) === 0).sort();
}

function normalize(addr: string, chain: 'evm' | 'solana'): string {
  return chain === 'evm' ? addr.toLowerCase() : addr;
}

function parseCorpusCsv(text: string): CorpusEntry[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#'));
  if (lines.length === 0) return [];
  const header = lines[0]!.split(',').map((h) => h.trim().toLowerCase());
  const idx = {
    address: header.indexOf('address'),
    chain: header.indexOf('chain'),
    source: header.indexOf('source'),
    confidence: header.indexOf('confidence'),
    notes: header.indexOf('notes'),
  };
  if (idx.address < 0 || idx.chain < 0) {
    throw new Error('Corpus CSV must include `address` and `chain` columns');
  }

  const out: CorpusEntry[] = [];
  for (const line of lines.slice(1)) {
    const cells = line.split(',').map((c) => c.trim());
    const chainRaw = (cells[idx.chain] ?? '').toLowerCase();
    if (chainRaw !== 'evm' && chainRaw !== 'solana') continue;
    const chain = chainRaw as 'evm' | 'solana';
    const rawAddr = cells[idx.address] ?? '';
    if (!rawAddr) continue;
    out.push({
      address: normalize(rawAddr, chain),
      chain,
      source: cells[idx.source] ?? 'unknown',
      confidence: Number(cells[idx.confidence] ?? '0.5') || 0.5,
      notes: cells[idx.notes] ?? '',
    });
  }
  return out;
}

export function loadCorpus(customPath?: string): Corpus {
  // Priority (when no explicit path):
  //   1. cwd/data/sybil-corpus.csv      ← user's own corpus in their project
  //   2. cwd/sybil-corpus.csv           ← same, looser layout
  //   3. PACKAGE/data/sybil-corpus.csv  ← in-repo dev
  //   4. PACKAGE/data/sybil-corpus.example.csv ← placeholder fallback
  const candidates = customPath
    ? [customPath]
    : [
        join(process.cwd(), 'data', 'sybil-corpus.csv'),
        join(process.cwd(), 'sybil-corpus.csv'),
        join(PACKAGE_ROOT, 'data', 'sybil-corpus.csv'),
        join(PACKAGE_ROOT, 'data', 'sybil-corpus.example.csv'),
      ];

  let loaded: { entries: CorpusEntry[]; isExample: boolean } | null = null;
  for (const path of candidates) {
    if (!existsSync(path)) continue;
    const text = readFileSync(path, 'utf8');
    loaded = { entries: parseCorpusCsv(text), isExample: path.endsWith('.example.csv') };
    break;
  }

  // Merge in local feedback (only sybil-outcome entries — legitimate outcomes
  // are recorded for future whitelist/calibration work, not penalty scoring).
  // A 'sybil' feedback row from source=pilot-1 lands in the same map as a row
  // from source=layerzero — they're indistinguishable to the matching code.
  const feedbackEntries = loadFeedback();
  const feedbackCorpus: CorpusEntry[] = [];
  for (const f of feedbackEntries) {
    if (f.outcome !== 'sybil') continue;
    feedbackCorpus.push({
      address: f.address,
      chain: f.chain,
      source: f.source,
      confidence: f.confidence,
      notes: f.notes || `feedback @ ${f.timestamp}`,
    });
  }

  if (!loaded && feedbackCorpus.length === 0) {
    return EMPTY_CORPUS;
  }

  // Combine — feedback entries take precedence over base corpus entries for
  // the same address (operator's own labeling beats third-party).
  const map = new Map<string, CorpusEntry>();
  const sources = new Map<string, number>();
  for (const e of loaded?.entries ?? []) {
    map.set(e.address, e);
    sources.set(e.source, (sources.get(e.source) ?? 0) + 1);
  }
  for (const e of feedbackCorpus) {
    if (map.has(e.address)) {
      // overwrite: decrement old source count
      const prev = map.get(e.address);
      if (prev) sources.set(prev.source, Math.max(0, (sources.get(prev.source) ?? 1) - 1));
    }
    map.set(e.address, e);
    sources.set(e.source, (sources.get(e.source) ?? 0) + 1);
  }

  // Derived from the final map (not incrementally) so feedback overwrites
  // cannot skew the counts the way they can for `sources`.
  const chains = new Map<'evm' | 'solana', number>();
  for (const e of map.values()) chains.set(e.chain, (chains.get(e.chain) ?? 0) + 1);

  return {
    size: map.size,
    sources,
    chains,
    has: (addr: string) => map.has(addr.toLowerCase()) || map.has(addr),
    get: (addr: string) => map.get(addr.toLowerCase()) ?? map.get(addr),
    isExample: loaded?.isExample ?? false,
    feedbackCount: feedbackCorpus.length,
  };
}
