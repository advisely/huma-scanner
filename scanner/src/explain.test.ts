// Tests for the per-wallet commentary printed by `--explain`.

import { describe, expect, it } from 'vitest';
import { explainWallet as explain } from './explain.js';
import type { ScoredWallet } from './score-and-sign.js';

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

  it.each([
    ['accept', /clean band.*include/],
    ['review', /review band.*manual review/],
    ['exclude', /high-risk band.*exclude/],
  ] as const)('names the band of the signed action %s, not one of its own', (action, text) => {
    // 65 is inside the review band of the defaults; the action decides, not the number.
    expect(explain(w({ score: 65, recommended_action: action }))[0]).toMatch(text);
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
    const lines = explain(w({ score: 100 }));
    expect(lines.some((l) => l.includes('No cohort or corpus penalties'))).toBe(true);
    // Since algorithm v0.3 history and age do not move the score.
    expect(lines.join(' ')).not.toMatch(/history|age only/);
  });
});
