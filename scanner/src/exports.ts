// Operator-facing CSV exports.
// Splits a scan output into action-ready files: high-risk.csv, review.csv, clean.csv,
// contracts.csv, clusters.csv. These are the files an operator imports into their
// review workflow / spreadsheet — they're the "what do I do next" deliverable.

import { groupByBand } from './bands.js';
import type { Cluster } from './clusters.js';
import type { WalletInput } from './features.js';
import { networkOf } from './providers.js';
import type { ScoredWallet } from './score-and-sign.js';
import { csvCell, plain } from './text.js';

/** With no rows the file still has its header. */
function csvFile(header: string, rows: string[]): string {
  return `${[header, ...rows].join('\n')}\n`;
}

/**
 * Text for a file that people open in a spreadsheet. Whatever separator it is opened
 * with, the text must stay in its cell: a formula could start in the next one.
 */
function cell(value: string | number | undefined): string {
  return csvCell(typeof value === 'string' ? plain(value).replace(/;/g, ' ').trim() : value);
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
  'address,chain,label,score,confidence,recommended_action,address_type,age_days,tx_count,reasons,shared_funder_count,common_exit_count,corpus_hits,allocation_usd,network,resolved_address';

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
    w.network ?? '',
    w.resolved_address ?? '',
  ]
    .map(cell)
    .join(',');
}

export function exportWalletsCsv(wallets: ScoredWallet[]): string {
  return csvFile(WALLET_HEADER, wallets.map(walletRow));
}

/** One CSV per band. An empty band gives a header-only file. */
export function splitByBand(wallets: ScoredWallet[]): {
  high_risk: string;
  review: string;
  clean: string;
  contracts: string;
} {
  const bands = groupByBand(wallets);
  return {
    high_risk: exportWalletsCsv(bands.high),
    review: exportWalletsCsv(bands.review),
    clean: exportWalletsCsv(bands.clean),
    contracts: exportWalletsCsv(bands.contract),
  };
}

export interface DroppedWallet {
  wallet: WalletInput;
  reason: string;
}

/** The input wallets that are not in the report, and why. */
export function exportDroppedCsv(dropped: DroppedWallet[]): string {
  return csvFile(
    'address,network,label,reason',
    dropped.map(({ wallet, reason }) =>
      [wallet.address, networkOf(wallet), wallet.label, reason].map(cell).join(',')
    )
  );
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
      .map(cell)
      .join(',')
  );
  return csvFile(CLUSTER_HEADER, rows);
}

/**
 * Pre-filled CSV template the customer copies + fills in 30 days after claim.
 * One row per wallet, also the accepted ones: that is where the sybils are that the scan
 * missed. The operator marks the outcome and imports the file with `huma feedback --file`.
 */
const FEEDBACK_HEADER =
  'address,chain,predicted_score,recommended_action,outcome,outcome_confidence,context,notes';

export function exportFeedbackTemplate(wallets: ScoredWallet[]): string {
  const rows = wallets.map((w) =>
    [
      w.resolved_address ?? w.address, // labels are matched by address, never by name
      w.chain,
      w.score,
      w.recommended_action,
      '', // outcome: human_confirmed | bot_confirmed | spam_account | ban_evaded | unknown
      '', // outcome_confidence: 0.0 – 1.0
      '', // context: manual_review | automated_filter | user_reported | kyc | other
      '', // free-text notes
    ]
      .map(cell)
      .join(',')
  );
  return `# 30-day post-claim feedback. Fill in 'outcome' where you know it, leave the rest empty, then run: huma feedback --file=<this file>\n# outcome: human_confirmed | bot_confirmed | spam_account | ban_evaded | unknown\n# context: manual_review | automated_filter | user_reported | kyc | other\n${FEEDBACK_HEADER}\n${rows.join('\n')}\n`;
}
