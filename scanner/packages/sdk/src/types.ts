// Public types shared between signer (scanner) and verifier (this SDK).
// These describe the JSON shape an Ed25519-signed HUMA score report has on the wire.
//
// Stability: any field changes here are a breaking change for downstream verifiers.
// Treat this file like a public API contract.

export type Chain = 'evm' | 'solana';
export type AddressType = 'eoa' | 'contract' | 'unknown';
export type RecommendedAction = 'exclude' | 'review' | 'accept';

export interface SignalBreakdownEntry {
  source: string;
  contribution: number;
  max: number;
  kind: 'positive' | 'negative';
}

export interface ClusterOverlapHit {
  kind: 'direct' | 'funder' | 'exit';
  address: string;
  source: string;
  confidence: number;
  notes: string;
}

export interface FeatureScores {
  shared_funder_penalty: number;
  sync_timing_penalty: number;
  common_exit_penalty: number;
  cluster_overlap_penalty: number;
  shared_funder_with: string[];
  sync_timing_with: string[];
  common_exit_with: string[];
  cluster_overlap_hits: ClusterOverlapHit[];
  evidence: string[];
}

export interface ScoredWallet {
  address: string;
  chain: Chain;
  label: string | null;
  score: number;
  confidence: number;
  age_days: number | null;
  tx_count: number;
  address_type: AddressType;
  recommended_action: RecommendedAction;
  allocation_usd?: number;
  allocation_tokens?: number;
  signal_breakdown: SignalBreakdownEntry[];
  features: FeatureScores;
}

export interface ScanReport {
  algorithm_version: string;
  scanned_at: string;
  cohort_size: number;
  wallets: ScoredWallet[];
  /**
   * Present (and true) only when the scan dropped wallets due to probe failures.
   * Absent = complete cohort. Verifiers should treat `partial: true` reports as
   * covering `cohort_size` of `input_size` requested wallets.
   */
  partial?: boolean;
  dropped_wallets?: number;
  input_size?: number;
  /**
   * Chains present in the input for which the labeled corpus holds ZERO
   * entries. cluster_overlap cannot fire for those wallets, so they are scored
   * on 3 of 4 features and skew CLEAN. Absent = every chain scanned was
   * represented in the corpus. Verifiers should treat scores for these chains
   * as an optimistic upper bound, not a clean bill of health.
   */
  unlabeled_chains?: string[];
}

export interface SignedReport extends ScanReport {
  public_key_id: string;
  /** Format: `ed25519:<base64-signature>`. */
  signature: string;
}
