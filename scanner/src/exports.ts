// Operator-facing CSV exports.
// Splits a scan output into action-ready files: high-risk.csv, review.csv, clean.csv,
// contracts.csv, clusters.csv. These are the files an operator imports into their
// review workflow / spreadsheet — they're the "what do I do next" deliverable.

import type { Cluster } from './clusters.js';
import type { ScoredWallet } from './score-and-sign.js';

function escapeCell(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return '';
  const s = String(v);
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function reasonsFor(w: ScoredWallet): string {
  const r: string[] = [];
  if (w.address_type === 'contract') r.push('contract_address');
  if (w.features.cluster_overlap_hits.some((h) => h.kind === 'direct')) r.push('corpus_direct_hit');
  if (w.features.cluster_overlap_hits.some((h) => h.kind === 'funder')) r.push('corpus_funder_hit');
  if (w.features.cluster_overlap_hits.some((h) => h.kind === 'exit')) r.push('corpus_exit_hit');
  if (w.features.shared_funder_with.length > 0) r.push('shared_funder');
  if (w.features.sync_timing_with.length > 0) r.push('sync_timing');
  if (w.features.common_exit_with.length > 0) r.push('common_exit');
  return r.join('|');
}

const WALLET_HEADER =
  'address,chain,label,score,confidence,recommended_action,address_type,age_days,tx_count,reasons,shared_funder_count,common_exit_count,corpus_hits,allocation_usd';

function walletRow(w: ScoredWallet): string {
  return [
    w.address,
    w.chain,
    w.label ?? '',
    w.score,
    w.confidence,
    w.recommended_action,
    w.address_type,
    w.age_days ?? '',
    w.tx_count,
    reasonsFor(w),
    w.features.shared_funder_with.length,
    w.features.common_exit_with.length,
    w.features.cluster_overlap_hits.length,
    w.allocation_usd ?? '',
  ]
    .map(escapeCell)
    .join(',');
}

export function exportWalletsCsv(wallets: ScoredWallet[]): string {
  return `${WALLET_HEADER}\n${wallets.map(walletRow).join('\n')}\n`;
}

/**
 * Split into band-specific files. Returns an object with each band's CSV content
 * (or undefined if the band is empty — we don't write empty files).
 */
export function splitByBand(wallets: ScoredWallet[]): {
  high_risk: string | undefined;
  review: string | undefined;
  clean: string | undefined;
  contracts: string | undefined;
} {
  const contracts = wallets.filter((w) => w.address_type === 'contract');
  const eoas = wallets.filter((w) => w.address_type !== 'contract');
  const high = eoas.filter((w) => w.recommended_action === 'exclude');
  const review = eoas.filter((w) => w.recommended_action === 'review');
  const clean = eoas.filter((w) => w.recommended_action === 'accept');
  return {
    high_risk: high.length ? exportWalletsCsv(high) : undefined,
    review: review.length ? exportWalletsCsv(review) : undefined,
    clean: clean.length ? exportWalletsCsv(clean) : undefined,
    contracts: contracts.length ? exportWalletsCsv(contracts) : undefined,
  };
}

const CLUSTER_HEADER = 'kind,key,size,median_score,exposure_usd,member_count,top_members';

export function exportClustersCsv(clusters: Cluster[]): string {
  const rows = clusters.map((c) =>
    [
      c.kind,
      c.key,
      c.size,
      c.median_score,
      c.exposure_usd,
      c.members.length,
      c.members.slice(0, 10).join('|'),
    ]
      .map(escapeCell)
      .join(',')
  );
  return `${CLUSTER_HEADER}\n${rows.join('\n')}\n`;
}

/**
 * Pre-filled CSV template the customer copies + fills in 30 days after claim.
 * One row per wallet that HUMA flagged for review or excluded. Operator marks the
 * outcome and (optionally) the bot-confirmed cluster. Posted back to /v1/feedback
 * (Phase 2) — or just emailed back for v0.1 manual ingest.
 */
const FEEDBACK_HEADER =
  'address,chain,predicted_score,recommended_action,outcome,outcome_confidence,context,notes';

export function exportFeedbackTemplate(wallets: ScoredWallet[]): string {
  const rows = wallets
    .filter((w) => w.recommended_action !== 'accept')
    .map((w) =>
      [
        w.address,
        w.chain,
        w.score,
        w.recommended_action,
        '', // outcome: human_confirmed | bot_confirmed | spam_account | ban_evaded | unknown
        '', // outcome_confidence: 0.0 – 1.0
        '', // context: manual_review | automated_filter | user_reported | kyc | other
        '', // free-text notes
      ]
        .map(escapeCell)
        .join(',')
    );
  return `# 30-day post-claim feedback. Fill in 'outcome' for each row and return.\n# outcome: human_confirmed | bot_confirmed | spam_account | ban_evaded | unknown\n# context: manual_review | automated_filter | user_reported | kyc | other\n${FEEDBACK_HEADER}\n${rows.join('\n')}\n`;
}
