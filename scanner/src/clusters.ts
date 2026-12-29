// Top-cluster computation for operator-facing reports.
// Groups scored wallets by their cohort signals so the Top Clusters section
// can list the biggest farming groups, their evidence, and their $ exposure.
//
// A cluster here is a *signal group* — wallets that share a feature value with
// 2+ other wallets in the same scan. We surface the top N for each evidence type.

import { bandOf } from './bands.js';
import type { ScoredWallet } from './score-and-sign.js';

export type ClusterKind = 'shared_funder' | 'sync_timing' | 'common_exit' | 'corpus_cohort';

export interface Cluster {
  kind: ClusterKind;
  /** Human-readable group identifier (e.g. a shared funder address, or 'corpus_cohort'). */
  key: string;
  size: number;
  median_score: number;
  /** Sum of allocation_usd across the cluster (if present in input CSV). */
  exposure_usd: number;
  /** Member addresses, sorted ascending by score (worst first). */
  members: string[];
}

function median(nums: number[]): number {
  if (nums.length === 0) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) return Math.round((sorted[mid - 1]! + sorted[mid]!) / 2);
  return sorted[mid]!;
}

function buildCluster(kind: ClusterKind, key: string, members: ScoredWallet[]): Cluster {
  const sorted = [...members].sort((a, b) => a.score - b.score);
  // An address on two networks has two rows with two allocations, and is one member.
  const addresses = [...new Set(sorted.map((m) => m.address))];
  return {
    kind,
    key,
    size: addresses.length,
    median_score: median(members.map((m) => m.score)),
    exposure_usd: members.reduce((s, m) => s + (m.allocation_usd ?? 0), 0),
    members: addresses,
  };
}

/**
 * Find the top clusters across the cohort, grouped by evidence type.
 * Returns the top `limit` clusters per kind (default 5 each), sorted by exposure_usd
 * (if any allocations are present) or by cluster size otherwise.
 */
export function topClusters(wallets: ScoredWallet[], limit = 5): Cluster[] {
  const byFunder = new Map<string, ScoredWallet[]>();
  const bySync = new Map<string, ScoredWallet[]>();
  const byExit = new Map<string, ScoredWallet[]>();
  const corpusHits: ScoredWallet[] = [];

  for (const w of wallets) {
    // shared funder grouping — uses the same peers the features module already detected
    if (w.features.shared_funder_with.length > 0) {
      // Anchor key: lowercase first listed peer for stable grouping (the funder address
      // isn't stored on the wallet directly, but peers all share the same funder)
      const key = [w.address, ...w.features.shared_funder_with].sort()[0]!;
      const arr = byFunder.get(key) ?? [];
      arr.push(w);
      byFunder.set(key, arr);
    }
    if (w.features.sync_timing_with.length > 0) {
      const key = [w.address, ...w.features.sync_timing_with].sort()[0]!;
      const arr = bySync.get(key) ?? [];
      arr.push(w);
      bySync.set(key, arr);
    }
    if (w.features.common_exit_with.length > 0) {
      const key = [w.address, ...w.features.common_exit_with].sort()[0]!;
      const arr = byExit.get(key) ?? [];
      arr.push(w);
      byExit.set(key, arr);
    }
    if (w.features.cluster_overlap_hits.length > 0) corpusHits.push(w);
  }

  const out: Cluster[] = [];
  const collect = (m: Map<string, ScoredWallet[]>, kind: ClusterKind) => {
    for (const [key, members] of m) {
      const cluster = buildCluster(kind, key, members);
      if (cluster.size >= 2) out.push(cluster);
    }
  };
  collect(byFunder, 'shared_funder');
  collect(bySync, 'sync_timing');
  collect(byExit, 'common_exit');
  if (corpusHits.length > 0) {
    out.push(buildCluster('corpus_cohort', 'corpus_cohort', corpusHits));
  }

  // Sort by exposure first (if anyone has allocation_usd), then by size
  const anyExposure = out.some((c) => c.exposure_usd > 0);
  out.sort((a, b) => {
    if (anyExposure && a.exposure_usd !== b.exposure_usd) return b.exposure_usd - a.exposure_usd;
    return b.size - a.size;
  });

  // Limit per-kind (e.g. top 5 funder clusters, top 5 timing clusters, …)
  const perKind = new Map<ClusterKind, number>();
  return out.filter((c) => {
    const n = perKind.get(c.kind) ?? 0;
    if (n >= limit) return false;
    perKind.set(c.kind, n + 1);
    return true;
  });
}

/** Aggregate allocation_usd by band (high / review / clean / contract). */
export function exposureByBand(wallets: ScoredWallet[]): {
  contract_usd: number;
  high_risk_usd: number;
  review_usd: number;
  clean_usd: number;
  total_usd: number;
  has_allocation_data: boolean;
} {
  let contract = 0;
  let high = 0;
  let review = 0;
  let clean = 0;
  let any = false;
  for (const w of wallets) {
    const a = w.allocation_usd ?? 0;
    if (a > 0) any = true;
    const band = bandOf(w);
    if (band === 'contract') contract += a;
    else if (band === 'high') high += a;
    else if (band === 'review') review += a;
    else clean += a;
  }
  return {
    contract_usd: contract,
    high_risk_usd: high,
    review_usd: review,
    clean_usd: clean,
    total_usd: contract + high + review + clean,
    has_allocation_data: any,
  };
}
