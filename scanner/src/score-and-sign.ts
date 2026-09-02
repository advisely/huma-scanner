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

// Re-export SDK types under the scanner's old names so existing imports
// (`import { ScoredWallet } from './score-and-sign.js'`) keep working.
export type ScoredWallet = SdkScoredWallet;
export type ScanReport = SdkScanReport;
export type SignedReport = SdkSignedReport;
export { sdkVerifyReport as verifyReport };

const WALLET_CLUSTER_BASE = 50;
const ONCHAIN_HISTORY_MAX = 25;
const TIME_BONUS_MAX = 10;

/**
 * Scale the cluster contribution (0..WALLET_CLUSTER_BASE) onto the 0..100 score
 * range. See ALGORITHM v0.3 below for why it is now the only scored component.
 */
const CLUSTER_SCALE = 100 / WALLET_CLUSTER_BASE;

/**
 * ALGORITHM v0.3 — onchain_history and time_bonus no longer contribute to the
 * score. (GO_NO_GO K1 iteration 2, 2026-09-01.)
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
  /** Below this score (and not a contract) → recommend exclude. Default 30. */
  high: number;
  /** Below this score → recommend manual review; at or above → accept. Default 60. */
  clean: number;
}

// v0.3 operating point, chosen from the measured threshold sweep on the
// hard-negative corpus (see ALGORITHM v0.3). At high=60: FPR 9.51%, FNR 62.37%.
// The next step up (T=70) reaches FPR 11.45%, which would trip the K2 kill
// criterion (FPR > 10%), so 60 is the most sensitive cut the gates permit.
export const DEFAULT_THRESHOLDS: ScoreThresholds = { high: 60, clean: 80 };

function recommendation(
  score: number,
  addressType: ScoredWallet['address_type'],
  th: ScoreThresholds
): ScoredWallet['recommended_action'] {
  if (addressType === 'contract') return 'exclude';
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

  // Contract addresses (exchanges, bridges, multisigs, ERC20s) are not humans.
  // Recommend exclude in the report — the wedge buyer almost never wants contract
  // addresses on an airdrop eligibility list anyway.
  if (probed.probe.addressType === 'contract') {
    return {
      address: probed.address,
      chain: probed.chain,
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

  // onchain_history_contribution: coarse — credit tx volume + age, capped
  const txComponent = Math.min(15, Math.round(Math.log2(probed.probe.txCount + 1) * 2));
  const ageYears = ageSeconds / (365.25 * 86400);
  const ageComponent = Math.min(10, Math.round(Math.min(1, ageYears / 3) * 10));
  const onchainHistoryContribution = Math.min(ONCHAIN_HISTORY_MAX, txComponent + ageComponent);

  // time_bonus: longer-lived wallet = more bonus
  const timeBonus = Math.min(TIME_BONUS_MAX, Math.round(Math.min(1, ageYears / 5) * 10));

  // v0.3: cluster only, rescaled to 0..100. onchainHistoryContribution and
  // timeBonus are still computed (they feed evidence and the age/tx fields) but
  // are no longer summed into the score — see ALGORITHM v0.3 above.
  void onchainHistoryContribution;
  void timeBonus;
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
    label: probed.label ?? null,
    score: finalScore,
    confidence: Math.round(confidence * 100) / 100,
    age_days: ageDays,
    tx_count: probed.probe.txCount,
    address_type: probed.probe.addressType, // 'contract' is already handled by early return above
    recommended_action: recommendation(finalScore, probed.probe.addressType, thresholds),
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
  const message = new TextEncoder().encode(canonicalize(report));
  const sig = await signAsync(message, privateKey);
  return {
    ...report,
    public_key_id: publicKeyId,
    signature: `ed25519:${b64encode(sig)}`,
  };
}
