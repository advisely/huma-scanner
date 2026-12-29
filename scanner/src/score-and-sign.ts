// Scoring (Variant A — wallet-graph) + Ed25519 signing.
// Mirrors docs/SCORING_ALGORITHM.md "wallet_cluster_contribution".
//
// POC simplifications:
// - Skips on-chain history sub-score (we just credit small fixed points for tx volume)
// - Skips linked-identity (none of the POC wallets are linked HUMA users yet)
// - Confidence is simplified to: more cohort signals → higher confidence
//
// Type and canonicalize are sourced from @huma-protocol/sdk so the signer and the
// downstream verifier share one definition. signReport lives here only — the
// SDK never signs.

import { canonicalize, verifyReport as sdkVerifyReport } from '@huma-protocol/sdk';
import type {
  ScanReport as SdkScanReport,
  ScoredWallet as SdkScoredWallet,
  SignedReport as SdkSignedReport,
} from '@huma-protocol/sdk';
import { signAsync } from '@noble/ed25519';
import type { FeatureScores, ProbedWallet } from './features.js';
import { networkOf, normalizeAddress } from './providers.js';

// Re-export SDK types under the scanner's old names so existing imports
// (`import { ScoredWallet } from './score-and-sign.js'`) keep working.
export type ScoredWallet = SdkScoredWallet;
export type ScanReport = SdkScanReport;
export type SignedReport = SdkSignedReport;
export { sdkVerifyReport as verifyReport };

const WALLET_CLUSTER_BASE = 50;

/**
 * Scale the cluster contribution (0..WALLET_CLUSTER_BASE) onto the 0..100 score
 * range. See ALGORITHM v0.3 below for why it is now the only scored component.
 */
const CLUSTER_SCALE = 100 / WALLET_CLUSTER_BASE;

/**
 * ALGORITHM v0.3 — onchain_history and time_bonus no longer contribute to the
 * score. (Second formula iteration, 2026-09-01.)
 *
 * Measured on the hard-negative eval (1,956 wallets, airdrop-eligible negatives),
 * decomposing the v0.2 score by component:
 *
 *     wallet_cluster (4 graph features)  ROC-AUC 0.7661
 *     onchain_history + time_bonus       ROC-AUC 0.2634   <- anti-predictive
 *     combined (what v0.2 shipped)       ROC-AUC 0.5772
 *
 * Those 35 points rewarded aged wallets with transaction volume — exactly what
 * aged-wallet farming produces — and dragged a working signal below the S1 gate.
 * Removing them lifts the score to the cluster-only AUC of 0.7661.
 *
 * CAVEAT, deliberately recorded: the sybil labels are 2024-era and the negatives
 * are current, so "age" partly separates label VINTAGE rather than sybil-ness.
 * The 0.2634 is likely inflated by that confound. Removal is justified because it
 * measurably helps on the realistic population and because aged-wallet farming is
 * cheap — not because age is proven worthless in general.
 *
 * age_days and tx_count remain top-level fields on every scored wallet, so the
 * operator still sees them; they simply no longer move the number.
 */

export interface ScoreThresholds {
  /** Below this score (and not a contract) → recommend exclude. */
  high: number;
  /** Below this score → recommend manual review; at or above → accept. */
  clean: number;
}

// v0.3 operating point, chosen from the measured threshold sweep on the
// hard-negative corpus (see ALGORITHM v0.3). At high=60: FPR 9.51%, FNR 62.37%.
// The next step up (T=70) reaches FPR 11.45%, over the 10% limit set
// before the measurement, so 60 is the most sensitive cut allowed.
export const DEFAULT_THRESHOLDS: ScoreThresholds = { high: 60, clean: 80 };

// Contracts never reach here: scoreWallet returns early for them with
// recommended_action 'exclude'. A second contract check in this function was
// unreachable duplication — two places deciding one thing, with only one of
// them tested, which is how a mutation of the dead copy survived silently.
function recommendation(score: number, th: ScoreThresholds): ScoredWallet['recommended_action'] {
  if (score < th.high) return 'exclude';
  if (score < th.clean) return 'review';
  return 'accept';
}

export function scoreWallet(
  probed: ProbedWallet,
  features: FeatureScores,
  thresholds: ScoreThresholds = DEFAULT_THRESHOLDS
): ScoredWallet {
  const now = Date.now() / 1000;
  const ageSeconds = probed.probe.firstActivityTs ? now - probed.probe.firstActivityTs : 0;
  const ageDays = probed.probe.firstActivityTs ? Math.floor(ageSeconds / 86400) : null;

  // A name is a pointer that can change after the scan, so say what was scored.
  const { resolvedAddress } = probed.probe;
  const resolved =
    resolvedAddress === normalizeAddress(probed) ? {} : { resolved_address: resolvedAddress };

  // Contract addresses (exchanges, bridges, multisigs, ERC20s) are not humans.
  // Recommend exclude in the report — a token team almost never wants contract
  // addresses on an airdrop eligibility list anyway.
  if (probed.probe.addressType === 'contract') {
    return {
      address: probed.address,
      chain: probed.chain,
      network: networkOf(probed),
      ...resolved,
      label: probed.label ?? null,
      score: 0,
      confidence: 1.0,
      age_days: null,
      tx_count: probed.probe.txCount,
      address_type: 'contract',
      recommended_action: 'exclude',
      allocation_usd: probed.allocation_usd,
      allocation_tokens: probed.allocation_tokens,
      signal_breakdown: [
        {
          source: 'address_is_contract',
          contribution: 0,
          max: 0,
          kind: 'negative',
        },
      ],
      features: {
        ...features,
        evidence: [
          'Address is a smart contract (exchange, bridge, multisig, or token) — not a human. Recommend exclude from airdrop / human-scoring contexts.',
        ],
      },
    };
  }

  // wallet_cluster_contribution: starts at 50, subtract feature penalties, floor 0
  const penalties =
    features.shared_funder_penalty +
    features.sync_timing_penalty +
    features.common_exit_penalty +
    features.cluster_overlap_penalty;
  const walletClusterContribution = Math.max(0, WALLET_CLUSTER_BASE - penalties);

  // v0.3: the score is the cluster contribution alone, rescaled to 0..100.
  // onchain_history and time_bonus were removed from the score (see ALGORITHM
  // v0.3 above) and their computation is removed with them — it was retained
  // behind `void` with a comment claiming it fed evidence and the age/tx
  // fields. It did not: age_days and tx_count are read straight off the probe.
  // ageYears survives because confidence still uses it.
  const ageYears = ageSeconds / (365.25 * 86400);
  const score = Math.max(0, Math.min(100, walletClusterContribution * CLUSTER_SCALE));

  // Confidence: bounded by # of evidence signals fired + presence of history
  const cohortSignalsFired =
    (features.shared_funder_with.length > 0 ? 1 : 0) +
    (features.sync_timing_with.length > 0 ? 1 : 0) +
    (features.common_exit_with.length > 0 ? 1 : 0);
  const corpusSignalsFired = features.cluster_overlap_hits.length > 0 ? 1 : 0;
  const hasHistory = probed.probe.txCount > 0 ? 1 : 0;
  const confidence = Math.min(
    1,
    0.2 * cohortSignalsFired +
      0.25 * corpusSignalsFired +
      0.15 * hasHistory +
      0.1 * Math.min(1, ageYears / 2)
  );

  // Breakdown (signed: penalties carry kind='negative')
  const breakdown: ScoredWallet['signal_breakdown'] = [
    {
      source: 'wallet_cluster',
      contribution: Math.round(walletClusterContribution * CLUSTER_SCALE),
      max: 100,
      kind: 'positive',
    },
  ];

  if (features.shared_funder_penalty > 0) {
    breakdown.push({
      source: '↳ shared_funder',
      contribution: -Math.round(features.shared_funder_penalty * CLUSTER_SCALE),
      max: -30,
      kind: 'negative',
    });
  }
  if (features.sync_timing_penalty > 0) {
    breakdown.push({
      source: '↳ sync_timing',
      contribution: -Math.round(features.sync_timing_penalty * CLUSTER_SCALE),
      max: -30,
      kind: 'negative',
    });
  }
  if (features.common_exit_penalty > 0) {
    breakdown.push({
      source: '↳ common_exit',
      contribution: -Math.round(features.common_exit_penalty * CLUSTER_SCALE),
      max: -20,
      kind: 'negative',
    });
  }
  if (features.cluster_overlap_penalty > 0) {
    breakdown.push({
      source: '↳ cluster_overlap (corpus)',
      contribution: -Math.round(features.cluster_overlap_penalty * CLUSTER_SCALE),
      max: -50,
      kind: 'negative',
    });
  }

  const finalScore = Math.round(score);
  return {
    address: probed.address,
    chain: probed.chain,
    network: networkOf(probed),
    ...resolved,
    label: probed.label ?? null,
    score: finalScore,
    confidence: Math.round(confidence * 100) / 100,
    age_days: ageDays,
    tx_count: probed.probe.txCount,
    address_type: probed.probe.addressType, // 'contract' is already handled by early return above
    recommended_action: recommendation(finalScore, thresholds),
    allocation_usd: probed.allocation_usd,
    allocation_tokens: probed.allocation_tokens,
    signal_breakdown: breakdown,
    features,
  };
}

// ─────────────── Ed25519 signing (signer-only — verify lives in @huma-protocol/sdk) ───────────────

function b64encode(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64');
}

function b64decode(s: string): Uint8Array {
  return new Uint8Array(Buffer.from(s, 'base64'));
}

export async function signReport(
  report: ScanReport,
  privateKeyB64: string,
  publicKeyId: string
): Promise<SignedReport> {
  const privateKey = b64decode(privateKeyB64);
  const payload = { ...report, signer_key_id: publicKeyId };
  const message = new TextEncoder().encode(canonicalize(payload));
  const sig = await signAsync(message, privateKey);
  return {
    ...payload,
    public_key_id: publicKeyId,
    signature: `ed25519:${b64encode(sig)}`,
  };
}
