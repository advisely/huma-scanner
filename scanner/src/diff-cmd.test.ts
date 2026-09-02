// Tests for `huma diff` — focus on computeDiff (pure function).
// CLI runner has signature-verification + I/O paths covered by integration smoke.

import type { ScoredWallet, SignedReport } from '@huma-protocol/sdk';
import { describe, expect, it } from 'vitest';
import { computeDiff } from './diff-cmd.js';

function wallet(
  address: string,
  score: number,
  band: ScoredWallet['recommended_action'] = 'accept',
  label: string | null = null
): ScoredWallet {
  return {
    address,
    chain: 'evm',
    label,
    score,
    confidence: 0.5,
    age_days: 100,
    tx_count: 10,
    address_type: 'eoa',
    recommended_action: band,
    signal_breakdown: [],
    features: {
      shared_funder_penalty: 0,
      sync_timing_penalty: 0,
      common_exit_penalty: 0,
      cluster_overlap_penalty: 0,
      shared_funder_with: [],
      sync_timing_with: [],
      common_exit_with: [],
      cluster_overlap_hits: [],
      evidence: [],
    },
  };
}

function report(wallets: ScoredWallet[], scannedAt = '2026-05-17T00:00:00Z'): SignedReport {
  return {
    algorithm_version: 'wallet-graph-v0.2',
    scanned_at: scannedAt,
    cohort_size: wallets.length,
    wallets,
    public_key_id: 'huma_pk_test',
    signature: 'ed25519:test',
  };
}

describe('computeDiff', () => {
  it('reports no changes for identical reports', () => {
    const r = report([wallet('0xa', 70, 'accept'), wallet('0xb', 20, 'exclude')]);
    const diff = computeDiff(r, r);
    expect(diff.total_changes).toBe(0);
    expect(diff.band_changes).toEqual([]);
    expect(diff.added).toEqual([]);
    expect(diff.removed).toEqual([]);
  });

  it('detects band changes between scans', () => {
    const old = report([wallet('0xa', 70, 'accept')]);
    const nu = report([wallet('0xa', 25, 'exclude')]);
    const diff = computeDiff(old, nu);
    expect(diff.total_changes).toBe(1);
    expect(diff.band_changes).toHaveLength(1);
    expect(diff.band_changes[0]).toMatchObject({
      address: '0xa',
      kind: 'band_change',
      oldScore: 70,
      newScore: 25,
      oldBand: 'accept',
      newBand: 'exclude',
    });
  });

  it('detects significant score shifts within the same band', () => {
    const old = report([wallet('0xa', 65, 'accept')]);
    const nu = report([wallet('0xa', 80, 'accept')]); // +15, same band
    const diff = computeDiff(old, nu);
    expect(diff.band_changes).toHaveLength(0);
    expect(diff.significant_score_changes).toHaveLength(1);
    expect(diff.significant_score_changes[0]!.newScore).toBe(80);
  });

  it('ignores small score shifts within the same band', () => {
    const old = report([wallet('0xa', 65, 'accept')]);
    const nu = report([wallet('0xa', 70, 'accept')]); // +5, below threshold
    const diff = computeDiff(old, nu);
    expect(diff.total_changes).toBe(0);
  });

  it('detects new wallets', () => {
    const old = report([wallet('0xa', 70)]);
    const nu = report([wallet('0xa', 70), wallet('0xb', 25, 'exclude')]);
    const diff = computeDiff(old, nu);
    expect(diff.added).toHaveLength(1);
    expect(diff.added[0]!.address).toBe('0xb');
    expect(diff.added[0]!.newBand).toBe('exclude');
  });

  it('detects removed wallets', () => {
    const old = report([wallet('0xa', 70), wallet('0xb', 25, 'exclude')]);
    const nu = report([wallet('0xa', 70)]);
    const diff = computeDiff(old, nu);
    expect(diff.removed).toHaveLength(1);
    expect(diff.removed[0]!.address).toBe('0xb');
  });

  it('preserves label from either report (new wins, falls back to old)', () => {
    const old = report([wallet('0xa', 70, 'accept', 'old-label')]);
    const nu = report([wallet('0xa', 25, 'exclude', null)]);
    const diff = computeDiff(old, nu);
    expect(diff.band_changes[0]!.label).toBe('old-label');
  });

  it('handles a wholesale cohort replacement', () => {
    const old = report([wallet('0xa', 70), wallet('0xb', 65)]);
    const nu = report([wallet('0xc', 70), wallet('0xd', 65)]);
    const diff = computeDiff(old, nu);
    expect(diff.removed).toHaveLength(2);
    expect(diff.added).toHaveLength(2);
    expect(diff.band_changes).toEqual([]);
  });

  it('preserves scanned_at timestamps from both reports', () => {
    const old = report([wallet('0xa', 70)], '2026-05-10T00:00:00Z');
    const nu = report([wallet('0xa', 70)], '2026-05-17T00:00:00Z');
    const diff = computeDiff(old, nu);
    expect(diff.old_scanned_at).toBe('2026-05-10T00:00:00Z');
    expect(diff.new_scanned_at).toBe('2026-05-17T00:00:00Z');
  });

  it('counts cohort sizes from both reports', () => {
    const old = report([wallet('0xa', 70)]);
    const nu = report([wallet('0xa', 70), wallet('0xb', 65), wallet('0xc', 25, 'exclude')]);
    const diff = computeDiff(old, nu);
    expect(diff.old_cohort_size).toBe(1);
    expect(diff.new_cohort_size).toBe(3);
  });
});
