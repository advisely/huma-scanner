// Smoke tests for the explanatory-mode commentary builder.
// The function is colocated in scan.ts (not exported) — these tests exercise the
// same logic via a small re-implementation that mirrors the contract. If scan.ts
// changes explainWallet, this test reminds us to update the public contract here.

import { describe, expect, it } from 'vitest';
import type { ScoredWallet } from './score-and-sign.js';

// Re-implementation kept in sync with src/scan.ts `explainWallet`.
// (The runtime function isn't exported because scan.ts has a top-level main()
//  that we don't want to import in tests. The duplication is the price.)
function explain(w: ScoredWallet): string[] {
  const lines: string[] = [];
  if (w.address_type === 'contract') {
    lines.push(
      'This address is a smart contract (likely an exchange wallet, bridge, multisig, or token).'
    );
    lines.push('Contracts are not humans — exclude from airdrop-eligibility decisions.');
    return lines;
  }
  if (w.score >= 60)
    lines.push(`Score ${w.score} — clean band. Recommended action: include in eligibility.`);
  else if (w.score >= 30)
    lines.push(
      `Score ${w.score} — review band. Recommended action: manual review or require additional proof.`
    );
  else
    lines.push(
      `Score ${w.score} — high-risk band. Recommended action: exclude or require strong additional verification.`
    );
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
  if (f.shared_funder_with.length > 0)
    lines.push(
      `Shares an initial funder with ${f.shared_funder_with.length} other wallet(s) in this scan — common pattern for coordinated farming.`
    );
  if (f.sync_timing_with.length > 0)
    lines.push(
      `First on-chain activity is within a 4-hour window of ${f.sync_timing_with.length} other wallet(s) in this scan.`
    );
  if (f.common_exit_with.length > 0)
    lines.push(
      `Sends outputs to the same recipient address(es) as ${f.common_exit_with.length} other wallet(s) in this scan.`
    );
  if (
    f.cluster_overlap_hits.length === 0 &&
    f.shared_funder_with.length === 0 &&
    f.sync_timing_with.length === 0 &&
    f.common_exit_with.length === 0
  ) {
    lines.push(
      'No cohort or corpus penalties fired — the score reflects on-chain history and age only.'
    );
  }
  return lines;
}

const baseFeatures = {
  shared_funder_penalty: 0,
  sync_timing_penalty: 0,
  common_exit_penalty: 0,
  cluster_overlap_penalty: 0,
  shared_funder_with: [],
  sync_timing_with: [],
  common_exit_with: [],
  cluster_overlap_hits: [],
  evidence: [],
};

function w(overrides: Partial<ScoredWallet> = {}): ScoredWallet {
  return {
    address: '0xabc',
    chain: 'evm',
    label: null,
    score: 72,
    confidence: 0.65,
    age_days: 500,
    tx_count: 12,
    address_type: 'eoa',
    recommended_action: 'accept',
    signal_breakdown: [],
    features: baseFeatures,
    ...overrides,
  };
}

describe('explain (verbosity=explanatory commentary)', () => {
  it('contract addresses get a fixed 2-line explanation regardless of score', () => {
    const lines = explain(w({ address_type: 'contract', recommended_action: 'exclude', score: 0 }));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/smart contract/);
    expect(lines[1]).toMatch(/exclude/);
  });

  it('clean band (≥60) recommends include', () => {
    expect(explain(w({ score: 80 }))[0]).toMatch(/clean band/);
    expect(explain(w({ score: 80 }))[0]).toMatch(/include/);
  });

  it('review band (30–59) recommends manual review', () => {
    expect(explain(w({ score: 45 }))[0]).toMatch(/review band/);
  });

  it('high-risk band (<30) recommends exclude or strong verification', () => {
    expect(explain(w({ score: 10 }))[0]).toMatch(/high-risk band/);
    expect(explain(w({ score: 10 }))[0]).toMatch(/exclude|verification/);
  });

  it('emits cohort-pattern lines when those penalties fired', () => {
    const lines = explain(
      w({
        score: 40,
        features: {
          ...baseFeatures,
          shared_funder_with: ['0xp1', '0xp2'],
          sync_timing_with: ['0xp3'],
          common_exit_with: ['0xp4'],
        },
      })
    );
    expect(lines.some((l) => l.includes('initial funder'))).toBe(true);
    expect(lines.some((l) => l.includes('4-hour window'))).toBe(true);
    expect(lines.some((l) => l.includes('recipient address'))).toBe(true);
  });

  it('emits corpus-hit lines distinguishing direct/funder/exit', () => {
    const lines = explain(
      w({
        score: 25,
        features: {
          ...baseFeatures,
          cluster_overlap_hits: [
            { kind: 'direct', address: '0xab', source: 'lz', confidence: 0.9, notes: '' },
            { kind: 'funder', address: '0xf1', source: 'lz', confidence: 0.9, notes: '' },
            { kind: 'exit', address: '0xe1', source: 'lz', confidence: 0.9, notes: '' },
          ],
        },
      })
    );
    expect(lines.some((l) => l.includes('Direct corpus hit'))).toBe(true);
    expect(lines.some((l) => l.includes('Funded by'))).toBe(true);
    expect(lines.some((l) => l.includes('Sends outputs to 1'))).toBe(true);
  });

  it('says "no penalties fired" when wallet is clean across all signals', () => {
    const lines = explain(w({ score: 75 }));
    expect(lines.some((l) => l.includes('No cohort or corpus penalties'))).toBe(true);
  });
});
