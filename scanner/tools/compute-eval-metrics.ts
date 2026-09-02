#!/usr/bin/env node
// Compute the GO_NO_GO eval metrics (Track A, week 2) from a signed scan report
// over eval-all.csv. Pure local math — no RPC calls, runs in seconds.
//
// Inputs:
//   --report=<path>   signed scan JSON (out/eval-all.json)
//   --labels=<path>   eval-all.csv (address,chain,label)
//   --threshold=<n>   "exclude if score < T" (default 30, per GO_NO_GO K2)
//
// Outputs:
//   ROC-AUC (Mann-Whitney), FPR/FNR at threshold, calibration bins,
//   top-5 FP / top-5 FN case lists, and eval-metrics.json next to the report.
//
// Score polarity: higher score = more human. Positive class = known_sybil.
// For AUC we rank by (100 - score) so higher = more sybil-like.
//
// Integrity: this tool does not tune anything. It reports what the scan found.

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

interface ReportWallet {
  address?: string;
  handle?: string;
  score?: number;
  breakdown?: Array<{ source?: string; contribution?: number }>;
  signal_breakdown?: Array<{ source?: string; contribution?: number }>;
}

// Locate the wallet array in the signed report payload.
function extractWallets(report: unknown): ReportWallet[] {
  const r = report as {
    data?: { wallets?: ReportWallet[]; results?: ReportWallet[] };
    wallets?: ReportWallet[];
  } | null;
  return r?.data?.wallets ?? r?.wallets ?? r?.data?.results ?? [];
}

interface Args {
  report: string;
  labels: string;
  threshold: number;
  sweep?: number[];
}

function parseArgs(argv: string[]): Args {
  const out: Args = { report: '', labels: '', threshold: 30 };
  for (const a of argv) {
    if (a.startsWith('--report=')) out.report = a.slice('--report='.length);
    else if (a.startsWith('--labels=')) out.labels = a.slice('--labels='.length);
    else if (a.startsWith('--threshold=')) out.threshold = Number(a.slice('--threshold='.length));
    else if (a.startsWith('--sweep='))
      out.sweep = a
        .slice('--sweep='.length)
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isFinite(n) && n >= 0 && n <= 100);
  }
  if (!out.report || !out.labels) {
    console.error(
      'Usage: compute-eval-metrics.ts --report=<scan.json> --labels=<eval-all.csv> [--threshold=30]'
    );
    process.exit(2);
  }
  return out;
}

export function loadLabels(path: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    if (!line.trim() || line.startsWith('address,')) continue;
    const [address, , label] = line.split(',');
    if (address && label) map.set(address.toLowerCase(), label);
  }
  return map;
}

// Mann-Whitney AUC with tie handling: P(sybil ranked above clean).
export function rocAuc(pairs: Array<{ sybilScore: number; isSybil: boolean }>): number {
  const sorted = [...pairs].sort((a, b) => a.sybilScore - b.sybilScore);
  // average ranks for ties
  const ranks = new Array<number>(sorted.length);
  let i = 0;
  while (i < sorted.length) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1]!.sybilScore === sorted[i]!.sybilScore) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) ranks[k] = avg;
    i = j + 1;
  }
  let rankSumPos = 0;
  let nPos = 0;
  let nNeg = 0;
  for (let k = 0; k < sorted.length; k++) {
    if (sorted[k]!.isSybil) {
      rankSumPos += ranks[k]!;
      nPos++;
    } else nNeg++;
  }
  if (nPos === 0 || nNeg === 0) return Number.NaN;
  return (rankSumPos - (nPos * (nPos + 1)) / 2) / (nPos * nNeg);
}

interface ScoredRow {
  address: string;
  score: number;
  isSybil: boolean;
  topSignals: string[];
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const labels = loadLabels(args.labels);

  // Locate the wallet array in the signed report payload.
  const wallets = extractWallets(JSON.parse(readFileSync(args.report, 'utf8')));
  if (wallets.length === 0) {
    console.error('No wallets found in report — check report JSON shape.');
    process.exit(1);
  }

  const rows: ScoredRow[] = [];
  let unlabeled = 0;
  for (const w of wallets) {
    const addr = (w.address ?? w.handle ?? '').toLowerCase();
    const label = labels.get(addr);
    if (!label) {
      unlabeled++;
      continue;
    }
    const breakdown = w.breakdown ?? w.signal_breakdown ?? [];
    rows.push({
      address: addr,
      score: Number(w.score),
      isSybil: label === 'known_sybil',
      topSignals: breakdown
        .filter((b) => Number(b.contribution) < 0)
        .map((b) => `${b.source}: ${b.contribution}`),
    });
  }
  if (unlabeled > 0) console.error(`  ⚠ ${unlabeled} scanned wallets had no label (skipped)`);

  const pairs = rows.map((r) => ({ sybilScore: 100 - r.score, isSybil: r.isSybil }));
  const auc = rocAuc(pairs);

  // Threshold semantics: "exclude if score < T" = predicted sybil.
  const confusionAt = (T: number) => {
    const tp = rows.filter((r) => r.isSybil && r.score < T).length;
    const fn = rows.filter((r) => r.isSybil && r.score >= T).length;
    const fp = rows.filter((r) => !r.isSybil && r.score < T).length;
    const tn = rows.filter((r) => !r.isSybil && r.score >= T).length;
    return { tp, fn, fp, tn, fpr: fp / (fp + tn), fnr: fn / (fn + tp) };
  };
  const cm = confusionAt(args.threshold);
  const { tp, fn, fp, tn } = cm;
  const fpr = cm.fpr;
  const fnr = cm.fnr;

  // Sweep mode: tabulate the operating point across thresholds. The score ranks
  // well (high AUC); choosing WHERE to cut is a product decision — this table is
  // the input to that decision (GO_NO_GO week-3 iteration).
  if (args.sweep) {
    console.log(`\n═══ threshold sweep (n=${rows.length}, AUC ${auc.toFixed(4)}) ═══`);
    console.log('   T   FPR     FNR     tp    fn    fp    tn');
    for (const t of args.sweep) {
      const s = confusionAt(t);
      console.log(
        `  ${String(t).padStart(3)}  ${(s.fpr * 100).toFixed(1).padStart(5)}%  ${(s.fnr * 100).toFixed(1).padStart(5)}%  ${String(s.tp).padStart(5)} ${String(s.fn).padStart(5)} ${String(s.fp).padStart(5)} ${String(s.tn).padStart(5)}`
      );
    }
    return;
  }

  // Calibration: bin by score decile, observed sybil rate per bin.
  const bins = Array.from({ length: 10 }, (_, i) => ({
    range: `${i * 10}-${i * 10 + 9}`,
    n: 0,
    sybilRate: 0,
    _sybils: 0,
  }));
  for (const r of rows) {
    const b = Math.min(9, Math.floor(r.score / 10));
    bins[b]!.n++;
    if (r.isSybil) bins[b]!._sybils++;
  }
  for (const b of bins) b.sybilRate = b.n > 0 ? b._sybils / b.n : 0;

  const fps = rows
    .filter((r) => !r.isSybil && r.score < args.threshold)
    .sort((a, b) => a.score - b.score)
    .slice(0, 5);
  const fns = rows
    .filter((r) => r.isSybil && r.score >= args.threshold)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);

  const metrics = {
    computed_at: new Date().toISOString(),
    report: args.report,
    labels: args.labels,
    n: { total: rows.length, expected: labels.size, sybil: tp + fn, clean: fp + tn },
    partial: rows.length < labels.size,
    roc_auc: Number(auc.toFixed(4)),
    threshold: args.threshold,
    confusion: { tp, fn, fp, tn },
    fpr: Number(fpr.toFixed(4)),
    fnr: Number(fnr.toFixed(4)),
    calibration: bins.map(({ range, n, sybilRate }) => ({
      score_range: range,
      n,
      sybil_rate: Number(sybilRate.toFixed(3)),
    })),
    top_false_positives: fps.map((r) => ({
      address: r.address,
      score: r.score,
      signals: r.topSignals,
    })),
    top_false_negatives: fns.map((r) => ({
      address: r.address,
      score: r.score,
      signals: r.topSignals,
    })),
    gates: {
      K1_kill_if_auc_below: 0.7,
      K1_status: auc < 0.7 ? 'KILL (after 2 formula iterations)' : 'pass',
      S1_success_if_auc_at_least: 0.75,
      S1_status: auc >= 0.75 ? 'pass' : 'not yet',
      K2_kill_if_fpr_above: 0.1,
      K2_status: fpr > 0.1 ? 'KILL' : 'pass',
    },
  };

  const outPath = join(dirname(args.report), 'eval-metrics.json');
  writeFileSync(outPath, `${JSON.stringify(metrics, null, 2)}\n`);

  console.log('\n═══ HUMA eval metrics ═══');
  if (rows.length < labels.size) {
    console.log(
      `  ⚠ PARTIAL: ${rows.length}/${labels.size} labeled wallets scored. The rest were dropped by
    the scan (rate limits) or carry no label. Metrics describe the scored subset.`
    );
  }
  console.log(`  n = ${rows.length} (${tp + fn} sybil / ${fp + tn} clean)`);
  console.log(`  ROC-AUC          ${auc.toFixed(4)}   (S1 ≥ 0.75 / K1 < 0.70 after 2 iterations)`);
  console.log(`  FPR @ score<${args.threshold}   ${(fpr * 100).toFixed(2)}%  (K2 kill > 10%)`);
  console.log(`  FNR @ score<${args.threshold}   ${(fnr * 100).toFixed(2)}%`);
  console.log(`  confusion        tp=${tp} fn=${fn} fp=${fp} tn=${tn}`);
  console.log('\n  calibration (sybil rate per score decile):');
  for (const b of bins)
    console.log(
      `    ${b.range.padEnd(6)} n=${String(b.n).padStart(4)}  ${(b.sybilRate * 100).toFixed(1)}%`
    );
  console.log(`\n  → ${outPath}`);
}

// Only run as a CLI, not when imported by tests.
if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  main();
}
