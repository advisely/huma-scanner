// Markdown report renderer tests — structural assertions on the output.

import { describe, expect, it } from 'vitest';
import { renderJson, renderMarkdown } from './report.js';
import type { ScoredWallet, SignedReport } from './score-and-sign.js';

function makeWallet(overrides: Partial<ScoredWallet> = {}): ScoredWallet {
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
    signal_breakdown: [{ source: 'wallet_cluster', contribution: 50, max: 50, kind: 'positive' }],
    features: {
      shared_funder_penalty: 0,
      sync_timing_penalty: 0,
      common_exit_penalty: 0,
      cluster_overlap_penalty: 0,
      shared_funder_with: [],
      sync_timing_with: [],
      common_exit_with: [],
      cluster_overlap_hits: [],
      evidence: ['No cohort-level or corpus evidence of sybil patterns in this scan'],
    },
    ...overrides,
  };
}

function makeReport(wallets: ScoredWallet[]): SignedReport {
  return {
    algorithm_version: 'v0.1-poc',
    scanned_at: '2026-05-16T00:00:00Z',
    cohort_size: wallets.length,
    wallets,
    public_key_id: 'huma_pk_test',
    signature: 'ed25519:fake-sig-for-test',
  };
}

describe('renderMarkdown', () => {
  it('emits the standard report header with signature truncated', () => {
    const md = renderMarkdown(makeReport([makeWallet()]));
    expect(md).toContain('# HUMA Sybil-Risk Scan Report');
    expect(md).toContain('**Algorithm version:** `v0.1-poc`');
    expect(md).toContain('**Public key id:** `huma_pk_test`');
    expect(md).toContain('**Signature:**');
    expect(md).toContain('ed25519:fake-sig-for-test');
  });

  it('correctly bucketizes wallets in the executive summary', () => {
    const md = renderMarkdown(
      makeReport([
        makeWallet({ address: '0xa', score: 10 }),
        makeWallet({ address: '0xb', score: 45 }),
        makeWallet({ address: '0xc', score: 75 }),
        makeWallet({
          address: '0xd',
          score: 0,
          address_type: 'contract',
          recommended_action: 'exclude',
        }),
      ])
    );
    expect(md).toMatch(/🤖 Contract address \(exclude\) \| 1/);
    expect(md).toMatch(/🟡 Review \(30–59\) \| 1/);
    expect(md).toMatch(/🟢 Clean \(≥ 60\) \| 1/);
  });

  it('renders 🤖 badge for contract addresses (not 🔴)', () => {
    const md = renderMarkdown(
      makeReport([
        makeWallet({
          score: 0,
          address_type: 'contract',
          recommended_action: 'exclude',
          address: '0xc0n',
        }),
      ])
    );
    // Contract row in wallet table uses 🤖, not 🔴
    expect(md).toMatch(/🤖 \*\*0\*\*/);
    expect(md).not.toMatch(/🔴 \*\*0\*\*/);
  });

  it('lists shared-funder peers in the per-wallet evidence section', () => {
    const md = renderMarkdown(
      makeReport([
        makeWallet({
          features: {
            ...makeWallet().features,
            shared_funder_penalty: 10,
            shared_funder_with: ['0xpeer1', '0xpeer2'],
            evidence: ['Shared funder with 2 wallets'],
          },
        }),
      ])
    );
    expect(md).toContain('Shared funder with:');
    expect(md).toMatch(/0xpeer1/);
  });

  it('lists corpus overlap hits with their kind tag', () => {
    const md = renderMarkdown(
      makeReport([
        makeWallet({
          features: {
            ...makeWallet().features,
            cluster_overlap_penalty: 20,
            cluster_overlap_hits: [
              {
                kind: 'direct',
                address: '0xab12',
                source: 'layerzero',
                confidence: 0.85,
                notes: 'in corpus',
              },
              {
                kind: 'funder',
                address: '0xfunder',
                source: 'hop',
                confidence: 0.9,
                notes: '',
              },
            ],
          },
        }),
      ])
    );
    expect(md).toContain('🎯 direct');
    expect(md).toContain('↑ via funder');
    expect(md).toContain('source=layerzero');
  });

  it('signal breakdown emits + for positive and unsigned for negative', () => {
    const md = renderMarkdown(
      makeReport([
        makeWallet({
          signal_breakdown: [
            { source: 'wallet_cluster', contribution: 50, max: 50, kind: 'positive' },
            { source: '↳ shared_funder', contribution: -10, max: -15, kind: 'negative' },
          ],
        }),
      ])
    );
    expect(md).toContain('+50.0');
    expect(md).toContain('-10.0');
  });
});

describe('renderJson', () => {
  it('produces valid pretty-printed JSON that round-trips', () => {
    const r = makeReport([makeWallet()]);
    const json = renderJson(r);
    expect(json).toMatch(/^\{\n {2}"/); // pretty-printed with 2-space indent
    expect(JSON.parse(json)).toEqual(r);
  });
});
