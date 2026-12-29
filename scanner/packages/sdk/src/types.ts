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
  /** Address space: `evm` covers every EVM network. */
  chain: Chain;
  /** The network the wallet was read on, for example `base`. Absent before 0.8.0. */
  network?: string;
  /** Set when `address` is a name: the address it stood for during the scan. A name can move. */
  resolved_address?: string;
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
  /**
   * The score cuts behind every `recommended_action`: below `high` is exclude,
   * below `clean` is review, the rest is accept. A contract is always exclude.
   * Absent in reports signed before 0.8.0.
   */
  thresholds?: { high: number; clean: number };
  wallets: ScoredWallet[];
  /** The sybil labels used. Absent before 0.8.0. */
  corpus?: {
    /** Over all labels used, sorted, so two reports with the same value used the same ones. */
    sha256: string;
    entries: number;
    /** True when only the example file was found: these labels are not real. */
    placeholder: boolean;
    /** Every label comes from the operator's own feedback. No other list was loaded. */
    feedback_only?: boolean;
  };
  /**
   * The name of the signing key, covered by the signature. `public_key_id` is not, so
   * `verifyReport` rejects a report where the two differ. Absent before 0.8.0.
   */
  signer_key_id?: string;
  /** Wallets without any activity on their network. Absent = none, or before 0.8.0. */
  no_history_wallets?: number;
  /** Input rows that repeated a wallet already in the list. Absent = none. */
  duplicates_removed?: number;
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
  /** Outside the signature. See `signer_key_id`. */
  public_key_id: string;
  /** Format: `ed25519:<base64-signature>`. */
  signature: string;
}
