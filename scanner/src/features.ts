// Cohort-level features + corpus-overlap feature.
// Input: the full set of probed wallets in this scan + (optionally) a labeled-sybil corpus.
// Output: per-wallet penalty signals that feed score.ts (Variant A from docs/SCORING_ALGORITHM.md).
//
// POC scope: four features now (cluster_overlap added). Production adds gas-pattern
// similarity and quest-completion timing.

import type { Corpus, CorpusEntry } from './corpus.js';
import type { ExchangeIndex } from './exchanges.js';
import { type ActivityProbe, type WalletNetwork, networkOf, walletKey } from './providers.js';

export interface WalletInput {
  address: string;
  /** Address space — what corpus lookups key on. All EVM networks share one. */
  chain: 'evm' | 'solana';
  /**
   * Concrete network to probe. Optional for backwards compatibility: absent
   * means Ethereum mainnet for `evm`, matching the pre-multi-network behavior.
   */
  network?: WalletNetwork;
  label?: string;
  /** Optional — dollar exposure if this wallet is in the airdrop allocation. Enables $-at-risk reporting. */
  allocation_usd?: number;
  /** Optional — token-denominated allocation. */
  allocation_tokens?: number;
}

export interface ProbedWallet extends WalletInput {
  probe: ActivityProbe;
}

export interface FeatureScores {
  shared_funder_penalty: number; // 0..15
  sync_timing_penalty: number; // 0..15
  common_exit_penalty: number; // 0..10
  cluster_overlap_penalty: number; // 0..25 — dominant signal when it fires
  shared_funder_with: string[]; // other wallets sharing the funder
  sync_timing_with: string[]; // other wallets first-active within the window
  common_exit_with: string[]; // other wallets sharing an exit recipient
  cluster_overlap_hits: Array<{
    kind: 'direct' | 'funder' | 'exit';
    address: string;
    source: string;
    confidence: number;
    notes: string;
  }>;
  evidence: string[]; // human-readable bullets for the report
}

const SYNC_WINDOW_SECONDS = 60 * 60 * 4; // 4-hour first-activity bucket

/**
 * Tunable knobs for the `common_exit` feature.
 *
 * Extracted from bare module constants so `tools/sweep-common-exit.ts` can
 * measure candidates against the SHIPPED code path rather than a reimplementation
 * of it. Measuring a copy of the scorer instead of the scorer is the same class
 * of error that produced the retired 0.9309 figure.
 *
 * `DEFAULT_COMMON_EXIT_TUNING` reproduces the pre-parameterisation behavior
 * exactly, so passing nothing changes nothing.
 */
export interface CommonExitTuning {
  /**
   * Destinations reached by ≥ this fraction of the cohort carry no signal — a
   * popular router or token contract says nothing about who coordinates with
   * whom. Binary cliff; ignored when `idf` is true. 1 disables suppression.
   */
  ubiquitousShare: number;
  /** Below this cohort size a "share of the cohort" is meaningless, so no suppression. */
  ubiquitousMinCohort: number;
  /** A destination must be reached by at least this many OTHER cohort wallets to count. */
  minPeers: number;
  /** A wallet must share at least this many distinct destinations before any penalty applies. */
  minSharedExits: number;
  /**
   * Weight each destination continuously by inverse document frequency —
   * log2(N/df) normalised so df=2 scores 1.0 and df=N scores 0 — instead of the
   * binary `ubiquitousShare` cliff. The cliff treats a destination reached by
   * 19% of the cohort as full-strength evidence and one reached by 21% as none.
   */
  idf: boolean;
  /** A CEX exit counts for this fraction of a non-CEX exit. See CEX_EXIT_WEIGHT. */
  cexWeight: number;
}

// Exits to known CEX wallets count for a quarter of a non-CEX exit. Sending to
// Binance is normal cash-out behavior, not a coordinated sybil exit.
//
// This used to be implemented as `cexCount * 1` against the log curve below,
// which equals 25% only at n=1: at n=4 it was 43%, and at n>=10 the CEX branch
// alone saturated the 10-point cap — exactly the "punish the retail user"
// outcome the allowlist exists to prevent. Measured impact on the 2026-09-01
// hard-negative eval: ZERO. The CEX exit branch fired on 0 of 1,991 wallets, so
// this is a latent defect being closed, not a scoring improvement.
const CEX_EXIT_WEIGHT = 0.25;

export const DEFAULT_COMMON_EXIT_TUNING: CommonExitTuning = {
  // The 2026-08-31 hard-negative eval measured common_exit firing on 100% of
  // airdrop-active clean wallets vs 78% of known sybils — INVERTED, on the
  // most-fired feature of the four. ~85% of the clean cohort shared the same
  // handful of contract addresses, and the CEX allowlist could not suppress them
  // because they are not exchange wallets. Hence the share-based suppression.
  ubiquitousShare: 0.2,
  ubiquitousMinCohort: 20,
  minPeers: 1,
  minSharedExits: 1,
  idf: false,
  cexWeight: CEX_EXIT_WEIGHT,
};

/**
 * Weight for one shared destination, given how many distinct cohort wallets
 * reach it. 1 = full evidential weight, 0 = none.
 */
function exitWeight(df: number, cohortSize: number, t: CommonExitTuning): number {
  if (cohortSize < t.ubiquitousMinCohort) return 1;
  if (!t.idf) return df >= cohortSize * t.ubiquitousShare ? 0 : 1;
  // Continuous IDF, normalised so the rarest meaningful destination (df=2)
  // scores 1 and a destination the whole cohort reaches scores 0.
  const span = Math.log2(cohortSize / 2);
  if (span <= 0) return 1;
  return Math.max(0, Math.min(1, Math.log2(cohortSize / Math.max(df, 1)) / span));
}

// Growth curve for shared-exit overlap: 1 shared recipient → 4, 3 → 8, 7 → 12
// (before the 10-point cap). Shared with the CEX branch so the two are weighted
// on the same scale — see CEX_EXIT_WEIGHT.
function exitOverlapCurve(n: number): number {
  return Math.log2(n + 1) * 4;
}

/** Resolved address → the address as the list writes it. */
type Holders = Map<string, string>;

function addHolder<K>(index: Map<K, Holders>, key: K, w: ProbedWallet): void {
  const holders = index.get(key) ?? new Map<string, string>();
  if (!holders.has(w.probe.resolvedAddress)) holders.set(w.probe.resolvedAddress, w.address);
  index.set(key, holders);
}

/** Everyone but the wallet itself. One address on two networks is one peer, never its own. */
function peersOf(holders: Holders | undefined, w: ProbedWallet): string[] {
  return [...(holders ?? [])]
    .filter(([resolved]) => resolved !== w.probe.resolvedAddress)
    .map(([, address]) => address);
}

/** Nothing sent and nothing received: often a list that names the wrong network. */
export function hasNoHistory({ probe }: ProbedWallet): boolean {
  return (
    probe.addressType !== 'contract' &&
    probe.txCount === 0 &&
    probe.firstActivityTs === null &&
    probe.recentOutboundTo.length === 0
  );
}

/** Features per wallet, keyed by `walletKey`. */
export function computeFeatures(
  wallets: ProbedWallet[],
  corpus?: Corpus,
  exchanges?: ExchangeIndex,
  tuning: CommonExitTuning = DEFAULT_COMMON_EXIT_TUNING
): Map<string, FeatureScores> {
  const out = new Map<string, FeatureScores>();

  // ── Shared-funder index ──
  const funderToWallets = new Map<string, Holders>();
  for (const w of wallets) {
    const f = w.probe.firstInboundFrom;
    if (f) addHolder(funderToWallets, f, w);
  }

  // ── Sync-timing buckets ──
  const timingBuckets = new Map<number, Holders>();
  for (const w of wallets) {
    const t = w.probe.firstActivityTs;
    if (t) addHolder(timingBuckets, Math.floor(t / SYNC_WINDOW_SECONDS), w);
  }

  // ── Common-exit index ──
  // Document frequency counts distinct WALLETS, which is what Holders holds.
  const exitToWallets = new Map<string, Holders>();
  for (const w of wallets) {
    for (const r of w.probe.recentOutboundTo) addHolder(exitToWallets, r, w);
  }

  // ── Per-wallet score ──
  for (const w of wallets) {
    const ev: string[] = [];
    let sharedFunderPenalty = 0;
    let syncTimingPenalty = 0;
    let commonExitPenalty = 0;
    let clusterOverlapPenalty = 0;
    let sharedFunderWith: string[] = [];
    let syncTimingWith: string[] = [];
    let commonExitWith: string[] = [];
    const clusterHits: FeatureScores['cluster_overlap_hits'] = [];

    if (w.probe.firstInboundFrom) {
      // Skip the shared-funder penalty entirely when the funder is a known CEX hot
      // wallet. Most retail users get their first ETH/SOL from Binance/Coinbase/etc,
      // and treating that as a sybil signal punishes the most innocent class of user.
      // The exchange identity goes into evidence so the operator can see WHY it was
      // suppressed.
      const exchangeHit = exchanges?.get(w.probe.firstInboundFrom);
      if (exchangeHit) {
        ev.push(
          `Funded by ${exchangeHit.exchange} (${exchangeHit.walletType}) — shared_funder penalty suppressed (retail-grade signal)`
        );
      } else {
        const peers = peersOf(funderToWallets.get(w.probe.firstInboundFrom), w);
        if (peers.length > 0) {
          // Penalty scales with peer count, capped at 15. log-style growth so 2 peers is
          // noticeable, 10 peers near max, 50+ saturated.
          sharedFunderPenalty = Math.min(15, Math.round(Math.log2(peers.length + 1) * 5));
          sharedFunderWith = peers.slice(0, 10);
          ev.push(
            `Shared funder (${shorten(w.probe.firstInboundFrom)}) with ${peers.length} other wallet(s) in cohort`
          );
        }
      }
    }

    if (w.probe.firstActivityTs) {
      const bucket = Math.floor(w.probe.firstActivityTs / SYNC_WINDOW_SECONDS);
      const peers = peersOf(timingBuckets.get(bucket), w);
      if (peers.length > 0) {
        syncTimingPenalty = Math.min(15, Math.round(Math.log2(peers.length + 1) * 5));
        syncTimingWith = peers.slice(0, 10);
        ev.push(
          `First activity within the same ${SYNC_WINDOW_SECONDS / 3600}h window as ${peers.length} other wallet(s)`
        );
      }
    }

    // Common exit: sum the weights of the distinct destinations this wallet
    // shares with cohort peers. A destination's weight falls as more of the
    // cohort reaches it (see exitWeight) — a router everyone touches is not
    // evidence of coordination. Exits to known CEX wallets are additionally
    // scaled by cexWeight: cashing out to Binance is normal. Non-CEX shared
    // exits keep full weight — a custom address collecting from several wallets
    // in the same cohort is the textbook pattern.
    let exitOverlapWeight = 0;
    let cexExitOverlapWeight = 0;
    let exitOverlapCount = 0;
    let cexExitOverlapCount = 0;
    let suppressedUbiquitousExits = 0;
    const exitPeerSet = new Set<string>();
    const cexExitsHit = new Set<string>();
    for (const r of new Set(w.probe.recentOutboundTo)) {
      const holders = exitToWallets.get(r);
      if (!holders) continue;
      // Everyone but the wallet itself. Counted, not listed: a popular exit has thousands.
      if (holders.size - 1 < tuning.minPeers) continue;

      const weight = exitWeight(holders.size, wallets.length, tuning);
      if (weight <= 0) {
        suppressedUbiquitousExits++;
        continue;
      }

      const exchangeHit = exchanges?.get(r);
      if (exchangeHit) {
        cexExitOverlapCount++;
        cexExitOverlapWeight += weight;
        cexExitsHit.add(exchangeHit.exchange);
      } else {
        exitOverlapCount++;
        exitOverlapWeight += weight;
      }
      for (const [resolved, address] of holders) {
        if (resolved !== w.probe.resolvedAddress) exitPeerSet.add(address);
      }
    }

    // A single shared destination is the thinnest evidence the feature can
    // produce; minSharedExits sets how much is required before it counts at all.
    if (exitOverlapCount + cexExitOverlapCount >= tuning.minSharedExits) {
      // Both branches use the same curve; CEX is scaled by cexWeight. Rounded
      // once at the end so the fractional weights are not lost per-branch.
      // No zero-guards: exitOverlapCurve(0) is log2(1)*4 = 0, so the guards were
      // unreachable by value — four equivalent mutants and no behavior.
      const nonCexPenalty = exitOverlapCurve(exitOverlapWeight);
      const cexPenalty = exitOverlapCurve(cexExitOverlapWeight) * tuning.cexWeight;
      commonExitPenalty = Math.min(10, Math.round(nonCexPenalty + cexPenalty));
      commonExitWith = [...exitPeerSet].slice(0, 10);
      if (exitOverlapCount > 0) {
        ev.push(
          `Shares ${exitOverlapCount} non-CEX exit recipient(s) with ${exitPeerSet.size} other wallet(s)`
        );
      }
      if (cexExitOverlapCount > 0) {
        ev.push(
          `Shares ${cexExitOverlapCount} CEX exit recipient(s) (${[...cexExitsHit].join(', ')}) with cohort peers — weighted at ${tuning.cexWeight * 100}% as cash-out is normal`
        );
      }
    }
    // Reported so the operator can tell "no shared exits" apart from "shared
    // exits, all of them cohort-wide infrastructure". Previously counted and
    // then thrown away, which made the suppression invisible in the report.
    if (suppressedUbiquitousExits > 0) {
      ev.push(
        `${suppressedUbiquitousExits} shared exit recipient(s) ignored — reached by too much of the cohort to indicate coordination`
      );
    }

    // ── Corpus overlap ──
    if (corpus && corpus.size > 0 && !corpus.isExample) {
      // Direct hit: the wallet itself is in the labeled corpus.
      const directHit = corpus.get(w.probe.resolvedAddress);
      if (directHit) {
        clusterOverlapPenalty += Math.min(25, Math.round(20 * directHit.confidence));
        clusterHits.push({
          kind: 'direct',
          address: w.probe.resolvedAddress,
          source: directHit.source,
          confidence: directHit.confidence,
          notes: directHit.notes,
        });
        ev.push(
          `Direct corpus hit: this wallet appears in the labeled-sybil corpus (source=${directHit.source}, conf=${directHit.confidence.toFixed(2)})`
        );
      }

      // Indirect: funder is in the corpus.
      if (w.probe.firstInboundFrom) {
        const funderHit = corpus.get(w.probe.firstInboundFrom);
        if (funderHit) {
          const add = Math.min(10, Math.round(8 * funderHit.confidence));
          clusterOverlapPenalty = Math.min(25, clusterOverlapPenalty + add);
          clusterHits.push({
            kind: 'funder',
            address: w.probe.firstInboundFrom,
            source: funderHit.source,
            confidence: funderHit.confidence,
            notes: funderHit.notes,
          });
          ev.push(
            `Funder (${shorten(w.probe.firstInboundFrom)}) is a labeled-sybil corpus entry (source=${funderHit.source})`
          );
        }
      }

      // Indirect: any recent exit address is in the corpus.
      const exitHits: CorpusEntry[] = [];
      for (const r of w.probe.recentOutboundTo) {
        const hit = corpus.get(r);
        if (hit) exitHits.push(hit);
      }
      if (exitHits.length > 0) {
        const add = Math.min(10, Math.round(5 * exitHits.length));
        clusterOverlapPenalty = Math.min(25, clusterOverlapPenalty + add);
        for (const h of exitHits.slice(0, 5)) {
          clusterHits.push({
            kind: 'exit',
            address: h.address,
            source: h.source,
            confidence: h.confidence,
            notes: h.notes,
          });
        }
        ev.push(`${exitHits.length} recent exit recipient(s) appear in the labeled-sybil corpus`);
      }
    }

    if (ev.length === 0) {
      ev.push('No cohort-level or corpus evidence of sybil patterns in this scan');
    }
    if (hasNoHistory(w)) {
      ev.push(
        `No activity on ${networkOf(w)} that we could see, so there was too little to compare. If that is unexpected, check the chain given in the list.`
      );
    }

    out.set(walletKey(w), {
      shared_funder_penalty: sharedFunderPenalty,
      sync_timing_penalty: syncTimingPenalty,
      common_exit_penalty: commonExitPenalty,
      cluster_overlap_penalty: clusterOverlapPenalty,
      shared_funder_with: sharedFunderWith,
      sync_timing_with: syncTimingWith,
      common_exit_with: commonExitWith,
      cluster_overlap_hits: clusterHits,
      evidence: ev,
    });
  }

  return out;
}

function shorten(addr: string): string {
  if (addr.length <= 12) return addr;
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}
