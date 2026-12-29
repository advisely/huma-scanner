// Tests for `huma diff` — focus on computeDiff (pure function).
// CLI runner has signature-verification + I/O paths covered by integration smoke.

import type { ScoredWallet, SignedReport } from '@huma-protocol/sdk';
import { describe, expect, it } from 'vitest';
import { computeDiff, labelOf, nameOf } from './diff-cmd.js';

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

  it('matches EVM addresses in any letter case, Solana addresses only exactly', () => {
    const before = report([wallet('0xAB', 70), { ...wallet('So1', 70), chain: 'solana' }]);
    const after = report([
      wallet('0xab', 20, 'exclude'),
      { ...wallet('sO1', 70), chain: 'solana' },
    ]);
    const diff = computeDiff(before, after);
    expect(diff.band_changes).toHaveLength(1);
    expect(diff.added.map((x) => x.address)).toEqual(['sO1']);
    expect(diff.removed.map((x) => x.address)).toEqual(['So1']);
  });

  it('says which addresses it cannot match, instead of guessing', () => {
    const on = (network: string, score: number) => ({ ...wallet('0xa', score), network });
    // The old report does not say that its row was on base.
    const old = report([wallet('0xa', 90), wallet('0xb', 90)]);
    const now = report([
      on('ethereum', 10),
      on('base', 90),
      { ...wallet('0xb', 90), network: 'base' },
    ]);
    expect(computeDiff(old, now)).toMatchObject({ total_changes: 0, unmatched_addresses: ['0xa'] });
    expect(computeDiff(now, old)).toMatchObject({ total_changes: 0, unmatched_addresses: ['0xa'] });
    const twice = report([wallet('0xA', 10), wallet('0xa', 90)]);
    expect(computeDiff(twice, twice).unmatched_addresses).toEqual(['0xA']);
    expect(computeDiff(now, now).unmatched_addresses).toEqual([]);
  });

  it('lists 130,000 new or removed rows of one address', () => {
    const many = report(Array(130_000).fill(wallet('0xa', 10)));
    const none = report([]);
    expect(computeDiff(none, many).added).toHaveLength(130_000);
    expect(computeDiff(many, none).removed).toHaveLength(130_000);
  });

  it('stays fast when one address has very many rows', () => {
    const many = report(Array.from({ length: 60_000 }, () => wallet('0xa', 10)));
    expect(computeDiff(many, many).unmatched_addresses).toEqual(['0xa']);
  });

  it('lists every row of an address that only one report has', () => {
    const rows = ['base', 'ethereum'].map((network) => ({ ...wallet('0xa', 10), network }));
    const old = report([wallet('0xb', 90)]);
    const now = report([{ ...wallet('0xb', 90), network: 'base' }, ...rows]);
    expect(computeDiff(old, now)).toMatchObject({ total_changes: 2, unmatched_addresses: [] });
    expect(computeDiff(old, now).added.map((w) => w.network)).toEqual(['base', 'ethereum']);
    expect(computeDiff(now, old).removed.map((w) => w.network)).toEqual(['base', 'ethereum']);
  });

  it('matches an emoji name that an older report wrote with U+FE0F', () => {
    const on = (address: string) => report([wallet(address, 90)]);
    expect(computeDiff(on('❤\ufe0f.eth'), on('❤.eth')).total_changes).toBe(0);
  });

  it('sees that a name now points to another address', () => {
    const named = (resolved_address: string) =>
      report([{ ...wallet('a.eth', 90), network: 'base', resolved_address }]);
    expect(computeDiff(named('0x1'), named('0x1')).total_changes).toBe(0);
    const moved = computeDiff(named('0x1'), named('0x2'));
    expect(moved.removed).toMatchObject([{ address: 'a.eth', resolved_address: '0x1' }]);
    expect(moved.added).toMatchObject([{ address: 'a.eth', resolved_address: '0x2' }]);
    // A list with the address itself is the same wallet.
    const plain = report([{ ...wallet('0x1', 90), network: 'base' }]);
    expect(computeDiff(named('0x1'), plain).total_changes).toBe(0);
  });

  it('always shows the address, also when a label looks like another one', () => {
    const [ch] = computeDiff(
      report([]),
      report([{ ...wallet(`0x${'2'.repeat(40)}`, 10), network: 'base', label: '0x11111111…' }])
    ).added;
    expect(nameOf(ch!)).toBe('0x222222…222222 (base)');
    expect(labelOf(ch!)).toBe(' · 0x11111111…');
    expect(labelOf({ ...ch!, label: 'x'.repeat(500) }).length).toBeLessThan(50);
    expect(labelOf({ ...ch!, label: null })).toBe('');
    expect(nameOf({ ...ch!, address: 'a.eth', resolved_address: `0x${'3'.repeat(40)}` })).toBe(
      'a.eth → 0x333333…333333 (base)'
    );
  });

  it('compares per network, and by address when a report does not state networks', () => {
    const on = (network: string, score: number) => ({ ...wallet('0xa', score), network });
    const both = report([on('base', 70), on('ethereum', 70)]);
    const later = report([on('base', 70), on('ethereum', 10)]);
    expect(computeDiff(both, later).total_changes).toBe(1);
    expect(computeDiff(both, report([on('base', 70)])).removed).toHaveLength(1);
    // The same two rows in another order are no change, and a change names its network.
    const swapped = report([on('ethereum', 10), on('base', 70)]);
    expect(computeDiff(later, swapped).total_changes).toBe(0);
    expect(computeDiff(both, later).significant_score_changes).toMatchObject([
      { address: '0xa', network: 'ethereum' },
    ]);
    const old = report([wallet('0xa', 70)]);
    expect(computeDiff(old, report([on('base', 70)])).total_changes).toBe(0);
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
