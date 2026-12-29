// Markdown report renderer tests — structural assertions on the output.

import { describe, expect, it } from 'vitest';
import { renderJson, renderMarkdown } from './report.js';
import { DEFAULT_THRESHOLDS, type ScoredWallet, type SignedReport } from './score-and-sign.js';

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
    thresholds: DEFAULT_THRESHOLDS,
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
        makeWallet({ address: '0xa', score: 50, recommended_action: 'exclude' }),
        makeWallet({ address: '0xb', score: 70, recommended_action: 'review' }),
        makeWallet({ address: '0xc', score: 100, recommended_action: 'accept' }),
        makeWallet({
          address: '0xd',
          score: 0,
          address_type: 'contract',
          recommended_action: 'exclude',
        }),
      ])
    );
    expect(md).toMatch(/🤖 Contract address \(exclude\) \| 1/);
    expect(md).toMatch(/🔴 High risk \(score below 60\) \| 1/);
    expect(md).toMatch(/🟡 Review \(score 60 to below 80\) \| 1/);
    expect(md).toMatch(/🟢 Clean \(score 80 or more\) \| 1/);
    expect(md).toContain('🔴 **50**');
    expect(md).toContain('🟡 **70**');
  });

  it('prints the bands the scan used, not the defaults', () => {
    const md = renderMarkdown({
      ...makeReport([makeWallet()]),
      thresholds: { high: 35, clean: 65 },
    });
    expect(md).toContain('score below 35');
    expect(md).toContain('score 65 or more');
    expect(md).not.toMatch(/\b(30|60|80)\b/);
  });

  it('shows a banner for a partial scan and for chains without labels', () => {
    const md = renderMarkdown({
      ...makeReport([makeWallet()]),
      partial: true,
      dropped_wallets: 1,
      input_size: 2,
      unlabeled_chains: ['solana'],
    });
    expect(md.indexOf('1 of 2 wallets')).toBeGreaterThan(-1);
    expect(md.indexOf('1 of 2 wallets')).toBeLessThan(md.indexOf('## Executive summary'));
    expect(md).toMatch(/solana.*3 of 4/);
    expect(renderMarkdown(makeReport([makeWallet()]))).not.toContain('⚠');
  });

  it('tells the reader how to check it, without naming an API that does not exist', () => {
    const md = renderMarkdown(makeReport([makeWallet()]));
    expect(md).toContain('huma verify');
    expect(md).toContain('separate channel');
    expect(md).not.toContain('/v1/verify');
  });

  it('shows a name as text in the heading too', () => {
    expect(renderMarkdown(makeReport([makeWallet({ address: 'www.evil.com' })]))).not.toMatch(
      /^#.*www\./m
    );
  });

  it('states the network, the corpus and the signer', () => {
    const md = renderMarkdown({
      ...makeReport([makeWallet({ network: 'base', resolved_address: '0xbehind' })]),
      corpus: { sha256: 'abcdef0123456789'.repeat(4), entries: 25836, placeholder: false },
    });
    expect(md).toContain('**Public key id:** `huma_pk_test`');
    expect(md).toContain('| base |');
    expect(md).toContain('- **Chain:** base');
    expect(md).toContain('- **Resolved address:** 0xbehind');
    expect(md).toContain('**Sybil labels:** 25,836 entries (sha256 `abcdef012345`)');
  });

  it('shows text from the list and the corpus as text', () => {
    const nasty = 'a | b\n# title `c` [d](http://e) <b>';
    const md = renderMarkdown({
      ...makeReport([
        makeWallet({
          label: nasty,
          features: {
            ...makeWallet().features,
            evidence: [nasty],
            cluster_overlap_hits: [
              { kind: 'direct', address: '0xab', source: nasty, confidence: 1, notes: nasty },
            ],
          },
        }),
      ]),
      duplicates_removed: 4,
    });
    const shown = 'a \\| b # title \\`c\\` \\[d\\](http&#58;//e) &lt;b&gt;';
    // Label twice, evidence, corpus source and corpus notes.
    expect(md.split(shown)).toHaveLength(6);
    expect(md).not.toMatch(/^# title|<b>/m);
    expect(md).toContain('**Duplicate rows removed:** 4');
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
