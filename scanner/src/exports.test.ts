// Tests for the CSV exporters — operator-facing outputs.

import { describe, expect, it } from 'vitest';
import type { Cluster } from './clusters.js';
import {
  exportClustersCsv,
  exportFeedbackTemplate,
  exportWalletsCsv,
  splitByBand,
} from './exports.js';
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

describe('exportWalletsCsv', () => {
  it('emits the standard header + one row per wallet', () => {
    const csv = exportWalletsCsv([w({ address: '0xa' }), w({ address: '0xb' })]);
    const lines = csv.trim().split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(/^address,chain,label,score/);
    expect(lines[1]).toMatch(/^0xa,/);
    expect(lines[2]).toMatch(/^0xb,/);
  });

  it('escapes commas, quotes, and newlines in cell values', () => {
    const csv = exportWalletsCsv([
      w({ address: '0xa', label: 'has, comma' }),
      w({ address: '0xb', label: 'has "quote"' }),
    ]);
    expect(csv).toContain('"has, comma"');
    expect(csv).toContain('"has ""quote"""');
  });

  it('packs reason codes from features', () => {
    const csv = exportWalletsCsv([
      w({
        address: '0xa',
        features: {
          ...baseFeatures,
          shared_funder_with: ['0xpeer'],
          cluster_overlap_hits: [
            { kind: 'direct', address: '0xa', source: 'lz', confidence: 0.9, notes: '' },
          ],
        },
      }),
    ]);
    expect(csv).toMatch(/corpus_direct_hit/);
    expect(csv).toMatch(/shared_funder/);
  });
});

describe('splitByBand', () => {
  it('partitions wallets into action-band files', () => {
    const split = splitByBand([
      w({ address: '0x1', recommended_action: 'exclude', score: 10 }),
      w({ address: '0x2', recommended_action: 'review', score: 45 }),
      w({ address: '0x3', recommended_action: 'accept', score: 80 }),
      w({
        address: '0xc1',
        recommended_action: 'exclude',
        address_type: 'contract',
        score: 0,
      }),
    ]);
    expect(split.high_risk).toBeDefined();
    expect(split.review).toBeDefined();
    expect(split.clean).toBeDefined();
    expect(split.contracts).toBeDefined();
    // The contracts CSV should have the contract row, NOT the high-risk EOA
    expect(split.contracts!).toContain('0xc1');
    expect(split.high_risk!).toContain('0x1');
    expect(split.high_risk!).not.toContain('0xc1');
  });

  it('returns undefined for empty bands', () => {
    const split = splitByBand([w({ address: '0xclean', recommended_action: 'accept' })]);
    expect(split.high_risk).toBeUndefined();
    expect(split.review).toBeUndefined();
    expect(split.clean).toBeDefined();
    expect(split.contracts).toBeUndefined();
  });
});

describe('exportClustersCsv', () => {
  it('emits header + one row per cluster', () => {
    const clusters: Cluster[] = [
      {
        kind: 'shared_funder',
        key: 'cluster_a',
        size: 5,
        median_score: 35,
        exposure_usd: 12000,
        members: ['0xa', '0xb', '0xc', '0xd', '0xe'],
      },
      {
        kind: 'corpus_cohort',
        key: 'corpus_cohort',
        size: 2,
        median_score: 20,
        exposure_usd: 0,
        members: ['0xf', '0xg'],
      },
    ];
    const csv = exportClustersCsv(clusters);
    const lines = csv.trim().split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(/^kind,key,size,median_score/);
    expect(lines[1]).toMatch(/^shared_funder,cluster_a,5,35,12000/);
  });
});

describe('exportFeedbackTemplate', () => {
  it('only includes wallets that need follow-up (exclude / review)', () => {
    const template = exportFeedbackTemplate([
      w({ address: '0xclean', recommended_action: 'accept' }),
      w({ address: '0xreview', recommended_action: 'review' }),
      w({ address: '0xexclude', recommended_action: 'exclude' }),
    ]);
    expect(template).not.toContain('0xclean');
    expect(template).toContain('0xreview');
    expect(template).toContain('0xexclude');
  });

  it('starts with operator-instruction comments and a header row', () => {
    const template = exportFeedbackTemplate([w({ address: '0xa', recommended_action: 'review' })]);
    expect(template.startsWith('#')).toBe(true);
    expect(template).toContain('outcome:');
    expect(template).toContain('address,chain,predicted_score');
  });
});
