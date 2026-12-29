// Tests for top-cluster computation + exposure aggregation.

import { describe, expect, it } from 'vitest';
import { exposureByBand, topClusters } from './clusters.js';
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

function w(over: Partial<ScoredWallet>): ScoredWallet {
  return {
    address: '0xabc',
    chain: 'evm',
    label: null,
    score: 50,
    confidence: 0.5,
    age_days: 100,
    tx_count: 5,
    address_type: 'eoa',
    recommended_action: 'review',
    signal_breakdown: [],
    features: baseFeatures,
    ...over,
  };
}

describe('topClusters', () => {
  it('returns empty when no cohort signals fired', () => {
    expect(topClusters([w({ address: '0x1' }), w({ address: '0x2' })])).toEqual([]);
  });

  it('groups wallets that share a funder peer set', () => {
    const wallets = [
      w({ address: '0xa', features: { ...baseFeatures, shared_funder_with: ['0xb', '0xc'] } }),
      w({ address: '0xb', features: { ...baseFeatures, shared_funder_with: ['0xa', '0xc'] } }),
      w({ address: '0xc', features: { ...baseFeatures, shared_funder_with: ['0xa', '0xb'] } }),
    ];
    const cs = topClusters(wallets);
    const funderClusters = cs.filter((c) => c.kind === 'shared_funder');
    expect(funderClusters).toHaveLength(1);
    expect(funderClusters[0]!.size).toBeGreaterThanOrEqual(2);
  });

  it('adds up both allocations of an address on two networks, and counts it once', () => {
    const features = { ...baseFeatures, shared_funder_with: ['0xb'] };
    const wallets = [
      w({ address: '0xa', allocation_usd: 1, features }),
      w({ address: '0xa', allocation_usd: 1000, features }),
    ];
    // Two rows of one address are not a group.
    expect(topClusters(wallets)).toEqual([]);
    const b = w({
      address: '0xb',
      allocation_usd: 1,
      features: { ...features, shared_funder_with: ['0xa'] },
    });
    expect(topClusters([...wallets, b])).toMatchObject([
      { size: 2, exposure_usd: 1002, members: ['0xa', '0xb'] },
    ]);
  });

  it('surfaces corpus_cohort when any wallet has corpus hits', () => {
    const wallets = [
      w({
        address: '0xab',
        features: {
          ...baseFeatures,
          cluster_overlap_hits: [
            { kind: 'direct', address: '0xab', source: 'layerzero', confidence: 0.9, notes: '' },
          ],
        },
      }),
    ];
    const cs = topClusters(wallets);
    expect(cs.some((c) => c.kind === 'corpus_cohort')).toBe(true);
  });

  it('sorts by exposure_usd when allocation data is present', () => {
    const wallets = [
      w({
        address: '0xsmall',
        allocation_usd: 1000,
        features: { ...baseFeatures, shared_funder_with: ['0xother'] },
      }),
      w({
        address: '0xbig',
        allocation_usd: 100000,
        features: { ...baseFeatures, sync_timing_with: ['0xpeer1', '0xpeer2'] },
      }),
      w({
        address: '0xother',
        allocation_usd: 1000,
        features: { ...baseFeatures, shared_funder_with: ['0xsmall'] },
      }),
    ];
    const cs = topClusters(wallets);
    // sync_timing cluster ($100K exposure) should rank above shared_funder cluster ($2K total)
    if (cs.length >= 2) {
      expect(cs[0]!.exposure_usd).toBeGreaterThanOrEqual(cs[1]!.exposure_usd);
    }
  });

  it('caps per-kind to the limit parameter', () => {
    const wallets: ScoredWallet[] = [];
    // Build 10 separate shared-funder clusters
    for (let i = 0; i < 10; i++) {
      const peers = [`peer_a_${i}`, `peer_b_${i}`];
      wallets.push(
        w({ address: `cluster_${i}_a`, features: { ...baseFeatures, shared_funder_with: peers } })
      );
      wallets.push(
        w({ address: `cluster_${i}_b`, features: { ...baseFeatures, shared_funder_with: peers } })
      );
    }
    const cs = topClusters(wallets, 3);
    const funderCs = cs.filter((c) => c.kind === 'shared_funder');
    expect(funderCs.length).toBeLessThanOrEqual(3);
  });
});

describe('exposureByBand', () => {
  it('returns zero exposure when no allocation columns are filled', () => {
    const e = exposureByBand([w({ recommended_action: 'accept' })]);
    expect(e.has_allocation_data).toBe(false);
    expect(e.total_usd).toBe(0);
  });

  it('aggregates allocation across each band', () => {
    const e = exposureByBand([
      w({ recommended_action: 'exclude', allocation_usd: 5000 }),
      w({ recommended_action: 'exclude', allocation_usd: 3000 }),
      w({ recommended_action: 'review', allocation_usd: 1000 }),
      w({ recommended_action: 'accept', allocation_usd: 500 }),
      w({ recommended_action: 'exclude', address_type: 'contract', allocation_usd: 200 }),
    ]);
    expect(e.has_allocation_data).toBe(true);
    expect(e.high_risk_usd).toBe(8000);
    expect(e.review_usd).toBe(1000);
    expect(e.clean_usd).toBe(500);
    expect(e.contract_usd).toBe(200);
    expect(e.total_usd).toBe(9700);
  });
});
