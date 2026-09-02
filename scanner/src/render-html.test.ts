// HTML report renderer tests — escape correctness (XSS-relevant) + structural assertions.

import { describe, expect, it } from 'vitest';
import { renderHtml } from './render-html.js';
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
      evidence: ['ok'],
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
    signature: 'ed25519:sig',
  };
}

describe('renderHtml', () => {
  it('renders valid HTML5 doctype + closing tags', () => {
    const html = renderHtml(makeReport([makeWallet()]));
    expect(html).toMatch(/^<!DOCTYPE html>/);
    expect(html).toContain('</html>');
    expect(html).toContain('<title>HUMA scan');
  });

  it('escapes HTML metacharacters in labels (XSS defense)', () => {
    const html = renderHtml(
      makeReport([makeWallet({ label: '<script>alert(1)</script>', address: '0xabc' })])
    );
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('escapes ampersands and quotes in evidence notes (XSS defense)', () => {
    const html = renderHtml(
      makeReport([
        makeWallet({
          features: {
            ...makeWallet().features,
            cluster_overlap_hits: [
              {
                kind: 'direct',
                address: '0xab12',
                source: 'src',
                confidence: 0.9,
                notes: '"><img src=x onerror=alert(1)>',
              },
            ],
          },
        }),
      ])
    );
    expect(html).not.toContain('onerror=alert(1)>');
    expect(html).toContain('&quot;&gt;&lt;img src=x onerror=alert(1)&gt;');
  });

  it('renders contract addresses with 🤖 instead of a numeric score', () => {
    const html = renderHtml(
      makeReport([
        makeWallet({
          score: 0,
          address_type: 'contract',
          recommended_action: 'exclude',
          address: '0xc0n',
        }),
      ])
    );
    expect(html).toContain('🤖');
    expect(html).toMatch(/Contract addresses/);
  });

  it('bucketizes summary cells correctly with contracts excluded from EOAs', () => {
    const html = renderHtml(
      makeReport([
        makeWallet({
          address: '0xa',
          score: 0,
          address_type: 'contract',
          recommended_action: 'exclude',
        }),
        makeWallet({ address: '0xb', score: 10 }),
        makeWallet({ address: '0xc', score: 45 }),
        makeWallet({ address: '0xd', score: 75 }),
      ])
    );
    // 1 contract, 1 high-risk EOA, 1 review, 1 clean — should all show as the corresponding count
    expect(html).toMatch(
      /<div class="summary-num"[^>]*>1<\/div>\s*<div class="summary-lbl">🤖 Contract/
    );
    expect(html).toMatch(/<div class="summary-num red">1<\/div>/);
    expect(html).toMatch(/<div class="summary-num amber">1<\/div>/);
    expect(html).toMatch(/<div class="summary-num green">1<\/div>/);
  });

  it('embeds the signature in a verifiable card', () => {
    const html = renderHtml(makeReport([makeWallet()]));
    expect(html).toContain('Ed25519-signed');
    expect(html).toContain('huma_pk_test');
    expect(html).toContain('ed25519:sig');
  });

  it('hides the Contract column when no contracts are in the cohort', () => {
    const html = renderHtml(makeReport([makeWallet({ score: 72 }), makeWallet({ score: 80 })]));
    // The summary grid switches to 3 columns instead of 4 when no contracts
    expect(html).toMatch(/grid-template-columns: repeat\(3, 1fr\)/);
  });

  it('renders one .wallet card per scored wallet', () => {
    const html = renderHtml(
      makeReport([makeWallet({ address: '0xa' }), makeWallet({ address: '0xb' })])
    );
    expect(html.match(/<article class="wallet"/g)?.length).toBe(2);
  });
});
