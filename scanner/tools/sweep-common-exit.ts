#!/usr/bin/env node
// Offline sweep of `common_exit` tuning against a cached probe set.
//
// WHY THIS EXISTS
// Every scoring-formula change used to cost a full RPC pass (~450 CU/wallet,
// ~90 min for the 2,000-wallet eval corpus) because `scan` deleted its probe
// cache on success. The 2026-09-01 iterations re-probed the same 1,991 wallets
// three times for data that was already on disk each time. `huma scan
// --keep-state` now preserves `<out>.scan-state.ndjson`, which holds the full
// ProbedWallet — every RPC result the scorer consumes. This tool replays it.
//
// WHAT IT DOES NOT DO
// It does not reimplement scoring. It calls the shipped `computeFeatures` and
// `scoreWallet`, varying only the exported `CommonExitTuning`. Measuring a copy
// of the scorer rather than the scorer is the error class that produced the
// retired 0.9309 figure.
//
// USAGE (from a directory holding data/sybil-corpus.csv and data/exchanges.csv)
//   tsx tools/sweep-common-exit.ts --state=out/eval-hard-v4.scan-state.ndjson
//   tsx tools/sweep-common-exit.ts --state=<path> --threshold=60 --json=out/sweep.json

import { readFileSync, writeFileSync } from 'node:fs';
import { ArgError, parseArgs } from '../src/args.js';
import { loadCorpus } from '../src/corpus.js';
import { loadExchanges } from '../src/exchanges.js';
import {
  type CommonExitTuning,
  DEFAULT_COMMON_EXIT_TUNING,
  type ProbedWallet,
  computeFeatures,
} from '../src/features.js';
import { walletKey } from '../src/providers.js';
import { scoreWallet } from '../src/score-and-sign.js';
import { rocAuc } from './compute-eval-metrics.js';

interface Candidate {
  name: string;
  tuning: CommonExitTuning;
}

export interface SweepResult {
  name: string;
  auc: number;
  fpr: number;
  fnr: number;
  cleanFireRate: number;
  sybilFireRate: number;
  largestComponent: number;
  /** Per-wallet sybil scores (100 - score), aligned with `labels`. Used for the paired bootstrap. */
  sybilScores: number[];
  labels: boolean[];
  /** 95% CI on (this candidate's AUC - the baseline's), paired bootstrap. Absent on the baseline. */
  deltaCi?: [number, number];
  /**
   * The same interval at a Bonferroni-corrected alpha (0.05 / number of
   * candidates). Added after the first sweep run, on seeing that exactly one of
   * fifteen candidates cleared the uncorrected bar by a hair — which is roughly
   * what pure chance produces at fifteen comparisons. This does not change the
   * pre-registered decision rule; it reports what that rule is worth here.
   */
  deltaCiBonferroni?: [number, number];
}

/**
 * Deterministic PRNG (mulberry32) so a bootstrap CI is reproducible across runs.
 * A confidence interval that moves every time it is computed cannot be quoted.
 */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Paired bootstrap 95% CI on the AUC difference between a candidate and the
 * baseline. Both are scored on the SAME resampled wallets in each replicate, so
 * the interval reflects only the difference between the two scorers rather than
 * the (much larger) sampling variability of either AUC on its own.
 *
 * This exists because the sweep selects a winner from ~16 candidates on the same
 * corpus it reports on. Without an interval, picking the top row is indis-
 * tinguishable from picking the luckiest one — and the number of formula
 * iterations is capped precisely to stop that.
 */
export function bootstrapDeltaCi(
  baseline: { sybilScores: number[]; labels: boolean[] },
  candidate: { sybilScores: number[] },
  replicates = 500,
  seed = 20260901,
  /**
   * Two-sided alpha. Defaults to 0.05 (a 95% interval). Pass 0.05/k for a
   * Bonferroni-corrected interval when k candidates are compared at once.
   */
  alpha = 0.05
): [number, number] {
  const n = baseline.labels.length;
  const rand = rng(seed);
  const deltas: number[] = [];
  for (let b = 0; b < replicates; b++) {
    const idx = Array.from({ length: n }, () => Math.floor(rand() * n));
    const basePairs = idx.map((i) => ({
      sybilScore: baseline.sybilScores[i]!,
      isSybil: baseline.labels[i]!,
    }));
    const candPairs = idx.map((i) => ({
      sybilScore: candidate.sybilScores[i]!,
      isSybil: baseline.labels[i]!,
    }));
    // A resample with only one class has an undefined AUC; skip it.
    if (basePairs.every((p) => p.isSybil) || basePairs.every((p) => !p.isSybil)) continue;
    deltas.push(rocAuc(candPairs) - rocAuc(basePairs));
  }
  deltas.sort((x, y) => x - y);
  const lo = deltas[Math.floor((alpha / 2) * deltas.length)] ?? Number.NaN;
  const hi =
    deltas[Math.min(deltas.length - 1, Math.floor((1 - alpha / 2) * deltas.length))] ?? Number.NaN;
  return [lo, hi];
}

/**
 * Read probed wallets back out of a scan-state NDJSON file.
 *
 * Aborts on an empty result: a state file that parses to zero wallets means the
 * scan never ran or the path is wrong, and a silent zero here would sweep an
 * empty cohort and report a confident NaN.
 */
export function loadProbedFromState(path: string): ProbedWallet[] {
  const out: ProbedWallet[] = [];
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    const entry = JSON.parse(line) as { kind: string; data?: ProbedWallet };
    if (entry.kind === 'wallet' && entry.data) out.push(entry.data);
  }
  if (out.length === 0) {
    throw new Error(
      `No probed wallets in ${path}. Check the path, and that the scan ran with --keep-state.`
    );
  }
  return out;
}

/**
 * Size of the largest connected component in the common_exit peer graph.
 *
 * A cluster spanning a large fraction of the cohort is shared infrastructure,
 * not a farm: the v3 run produced a single 874-wallet component covering 44% of
 * the cohort. Reported alongside AUC because a candidate can hold its AUC while
 * still fusing the cohort into one useless blob.
 */
export function largestPeerComponent(
  features: Map<string, { common_exit_with: string[] }>
): number {
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let r = x;
    while (parent.get(r) !== r) {
      const p = parent.get(r) ?? r;
      parent.set(r, parent.get(p) ?? p);
      r = parent.get(r) ?? r;
    }
    return r;
  };
  for (const a of features.keys()) parent.set(a, a);
  for (const [a, f] of features) {
    for (const b of f.common_exit_with) {
      if (!parent.has(b)) continue;
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent.set(ra, rb);
    }
  }
  const sizes = new Map<string, number>();
  for (const a of features.keys()) {
    const r = find(a);
    sizes.set(r, (sizes.get(r) ?? 0) + 1);
  }
  return Math.max(0, ...sizes.values());
}

export function evaluate(
  probed: ProbedWallet[],
  candidate: Candidate,
  threshold: number,
  corpus: ReturnType<typeof loadCorpus>,
  exchanges: ReturnType<typeof loadExchanges>
): SweepResult {
  const features = computeFeatures(probed, corpus, exchanges, candidate.tuning);
  const rows = probed.map((w) => {
    const f = features.get(walletKey(w))!;
    return {
      score: scoreWallet(w, f).score,
      isSybil: w.label === 'known_sybil',
      fired: f.common_exit_penalty > 0,
    };
  });
  const sybils = rows.filter((r) => r.isSybil);
  const clean = rows.filter((r) => !r.isSybil);
  const fp = clean.filter((r) => r.score < threshold).length;
  const fn = sybils.filter((r) => r.score >= threshold).length;
  return {
    name: candidate.name,
    auc: rocAuc(rows.map((r) => ({ sybilScore: 100 - r.score, isSybil: r.isSybil }))),
    fpr: fp / clean.length,
    fnr: fn / sybils.length,
    cleanFireRate: clean.filter((r) => r.fired).length / clean.length,
    sybilFireRate: sybils.filter((r) => r.fired).length / sybils.length,
    largestComponent: largestPeerComponent(features),
    sybilScores: rows.map((r) => 100 - r.score),
    labels: rows.map((r) => r.isSybil),
  };
}

/** The candidate grid. `baseline` must be first so every row is read against it. */
export function candidates(): Candidate[] {
  const base = DEFAULT_COMMON_EXIT_TUNING;
  const v = (name: string, over: Partial<CommonExitTuning>): Candidate => ({
    name,
    tuning: { ...base, ...over },
  });
  return [
    v('baseline (shipped v0.3)', {}),
    v('drop common_exit entirely', { minPeers: Number.POSITIVE_INFINITY }),
    v('idf', { idf: true }),
    v('minPeers=2', { minPeers: 2 }),
    v('minPeers=3', { minPeers: 3 }),
    v('minPeers=5', { minPeers: 5 }),
    v('minSharedExits=2', { minSharedExits: 2 }),
    v('minSharedExits=3', { minSharedExits: 3 }),
    v('share=0.10', { ubiquitousShare: 0.1 }),
    v('share=0.05', { ubiquitousShare: 0.05 }),
    v('share=0.02', { ubiquitousShare: 0.02 }),
    v('idf + minPeers=2', { idf: true, minPeers: 2 }),
    v('idf + minSharedExits=2', { idf: true, minSharedExits: 2 }),
    v('idf + minPeers=2 + minSharedExits=2', { idf: true, minPeers: 2, minSharedExits: 2 }),
    v('share=0.05 + minSharedExits=2', { ubiquitousShare: 0.05, minSharedExits: 2 }),
    v('share=0.05 + minPeers=2', { ubiquitousShare: 0.05, minPeers: 2 }),
  ];
}

function main() {
  let flags: Record<string, string | true>;
  try {
    ({ flags } = parseArgs(process.argv.slice(2), {
      flags: { state: 'value', threshold: 'value', json: 'value' },
    }));
  } catch (err) {
    console.error(err instanceof ArgError ? `${err.message}\n${err.hint ?? ''}` : err);
    process.exit(2);
    return;
  }
  if (typeof flags.state !== 'string') {
    console.error(
      'Usage: tsx tools/sweep-common-exit.ts --state=<scan-state.ndjson> [--threshold=60]'
    );
    process.exit(2);
    return;
  }
  const threshold = typeof flags.threshold === 'string' ? Number(flags.threshold) : 60;

  const probed = loadProbedFromState(flags.state);
  const corpus = loadCorpus();
  const exchanges = loadExchanges();
  const labeled = probed.filter((w) => w.label === 'known_sybil').length;
  console.log(
    `\n  probe cache: ${probed.length} wallets (${labeled} sybil / ${probed.length - labeled} clean)`
  );
  console.log(
    `  corpus: ${corpus.size} entries · exchanges: ${exchanges.size} · threshold: ${threshold}\n`
  );

  const results = candidates().map((c) => evaluate(probed, c, threshold, corpus, exchanges));
  const baseline = results[0]!;
  const k = results.length - 1;
  for (const r of results.slice(1)) {
    r.deltaCi = bootstrapDeltaCi(baseline, r);
    r.deltaCiBonferroni = bootstrapDeltaCi(baseline, r, 500, 20260901, 0.05 / k);
  }

  const pad = Math.max(...results.map((r) => r.name.length));
  console.log(
    `  ${'candidate'.padEnd(pad)}   AUC     ΔAUC    95% CI on ΔAUC        FPR     FNR   clean%  sybil%  maxComp`
  );
  console.log(
    `  ${'-'.repeat(pad)}   ------  -------  --------------------  ------  ------  ------  ------  -------`
  );
  const fmt = (x: number) => (x >= 0 ? '+' : '') + x.toFixed(4);
  for (const r of results) {
    const ci = r.deltaCi
      ? `[${fmt(r.deltaCi[0])}, ${fmt(r.deltaCi[1])}]${
          r.deltaCiBonferroni && r.deltaCiBonferroni[0] > 0
            ? ' **'
            : r.deltaCi[0] > 0
              ? ' *'
              : r.deltaCi[1] < 0
                ? ' ↓'
                : ''
        }`
      : '   (baseline)';
    console.log(
      `  ${r.name.padEnd(pad)}   ${r.auc.toFixed(4)}  ${fmt(r.auc - baseline.auc)}  ${ci.padEnd(20)}  ` +
        `${(r.fpr * 100).toFixed(2).padStart(5)}%  ${(r.fnr * 100).toFixed(2).padStart(5)}%  ` +
        `${(r.cleanFireRate * 100).toFixed(1).padStart(5)}%  ${(r.sybilFireRate * 100).toFixed(1).padStart(5)}%  ` +
        `${String(r.largestComponent).padStart(7)}`
    );
  }
  console.log(
    [
      '',
      `  ** = survives Bonferroni correction for ${k} comparisons (the bar that matters).`,
      '  *  = 95% CI excludes zero, uncorrected.  ↓ = CI excludes zero (worse).',
      '  Paired bootstrap, 500 replicates, seed 20260901. A candidate whose CI spans',
      `  zero is NOT a measured improvement: ${k + 1} candidates are compared on one corpus,`,
      '  so without the interval the top row is just the luckiest one.',
      '  Limits: FPR at most 10% at the default cut, AUC at least 0.75.',
      '',
    ].join('\n')
  );

  if (typeof flags.json === 'string') {
    const slim = results.map(({ sybilScores: _s, labels: _l, ...rest }) => rest);
    writeFileSync(flags.json, `${JSON.stringify({ threshold, results: slim }, null, 2)}\n`);
    console.log(`  wrote ${flags.json}\n`);
  }
}

if (
  process.argv[1]?.endsWith('sweep-common-exit.ts') ||
  process.argv[1]?.endsWith('sweep-common-exit.js')
) {
  main();
}
