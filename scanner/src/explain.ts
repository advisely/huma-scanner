// Plain-English notes for each scored wallet: what fired and why (`--explain`).

import { bandOf } from './bands.js';
import type { ScoredWallet } from './score-and-sign.js';

export function explainWallet(w: ScoredWallet): string[] {
  const lines: string[] = [];
  const band = bandOf(w);
  if (band === 'contract') {
    lines.push(
      'This address is a smart contract (likely an exchange wallet, bridge, multisig, or token).'
    );
    lines.push('Contracts are not humans — exclude from airdrop-eligibility decisions.');
    return lines;
  }
  if (band === 'clean') {
    lines.push(`Score ${w.score} — clean band. Recommended action: include in eligibility.`);
  } else if (band === 'review') {
    lines.push(
      `Score ${w.score} — review band. Recommended action: manual review or require additional proof.`
    );
  } else {
    lines.push(
      `Score ${w.score} — high-risk band. Recommended action: exclude or require strong additional verification.`
    );
  }
  const f = w.features;
  if (f.cluster_overlap_hits.length > 0) {
    const directs = f.cluster_overlap_hits.filter((h) => h.kind === 'direct').length;
    const funders = f.cluster_overlap_hits.filter((h) => h.kind === 'funder').length;
    const exits = f.cluster_overlap_hits.filter((h) => h.kind === 'exit').length;
    if (directs > 0)
      lines.push(
        'Direct corpus hit: this wallet appears in the labeled-sybil corpus (likely flagged by a prior airdrop post-mortem).'
      );
    if (funders > 0) lines.push('Funded by an address that is in the labeled-sybil corpus.');
    if (exits > 0)
      lines.push(`Sends outputs to ${exits} address(es) that appear in the labeled-sybil corpus.`);
  }
  if (f.shared_funder_with.length > 0) {
    lines.push(
      `Shares an initial funder with ${f.shared_funder_with.length} other wallet(s) in this scan — common pattern for coordinated farming.`
    );
  }
  if (f.sync_timing_with.length > 0) {
    lines.push(
      `First on-chain activity is within a 4-hour window of ${f.sync_timing_with.length} other wallet(s) in this scan.`
    );
  }
  if (f.common_exit_with.length > 0) {
    lines.push(
      `Sends outputs to the same recipient address(es) as ${f.common_exit_with.length} other wallet(s) in this scan.`
    );
  }
  if (
    f.cluster_overlap_hits.length === 0 &&
    f.shared_funder_with.length === 0 &&
    f.sync_timing_with.length === 0 &&
    f.common_exit_with.length === 0
  ) {
    lines.push(
      'No cohort or corpus penalties fired — nothing in this scan links the wallet to other wallets or to the labeled corpus.'
    );
  }
  return lines;
}
