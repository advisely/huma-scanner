// HTML report renderer tests — escape correctness (XSS-relevant) + structural assertions.

import { describe, expect, it } from 'vitest';
import { renderHtml } from './render-html.js';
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
    thresholds: DEFAULT_THRESHOLDS,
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
        makeWallet({ address: '0xb', score: 50, recommended_action: 'exclude' }),
        makeWallet({ address: '0xc', score: 70, recommended_action: 'review' }),
        makeWallet({ address: '0xd', score: 100, recommended_action: 'accept' }),
      ])
    );
    // 1 contract, 1 high-risk EOA, 1 review, 1 clean — should all show as the corresponding count
    expect(html).toMatch(
      /<div class="summary-num"[^>]*>1<\/div>\s*<div class="summary-lbl">🤖 Contract/
    );
    expect(html).toMatch(/<div class="summary-num red">1<\/div>/);
    expect(html).toMatch(/<div class="summary-num amber">1<\/div>/);
    expect(html).toMatch(/<div class="summary-num green">1<\/div>/);
    // The ring colour follows the band: 50 is red and 70 is amber.
    expect(html).toMatch(/color: #DC2626; font-size: 38px">50</);
    expect(html).toMatch(/color: #F59E0B; font-size: 38px">70</);
  });

  it('prints the bands the scan used, not the defaults', () => {
    const html = renderHtml({ ...makeReport([makeWallet()]), thresholds: { high: 35, clean: 65 } });
    expect(html).toContain('score below 35');
    expect(html).toContain('score 65 or more');
    expect(html).not.toMatch(/score (below )?(30|60|80)|30–59/);
  });

  it('shows a banner for a partial scan and for chains without labels', () => {
    const html = renderHtml({
      ...makeReport([makeWallet()]),
      partial: true,
      dropped_wallets: 1,
      input_size: 2,
      unlabeled_chains: ['solana'],
    });
    expect(html).toContain('1 of 2 wallets');
    expect(html).toMatch(/solana.*3 of 4/);
    expect(renderHtml(makeReport([makeWallet()]))).not.toContain('class="warning"');
  });

  it('loads nothing from the network', () => {
    const html = renderHtml(makeReport([makeWallet()]));
    expect(html).not.toMatch(/https?:\/\/|@import|url\(/);
    expect(html).toContain(`content="default-src 'none'; style-src 'unsafe-inline'"`);
  });

  it('names no API that does not exist', () => {
    expect(renderHtml(makeReport([makeWallet()]))).not.toContain('/v1/verify');
  });

  it('escapes fields that should be numbers but came from a hand-edited file', () => {
    const bad = '<img src=x>' as unknown as number;
    const html = renderHtml({
      ...makeReport([makeWallet({ tx_count: bad, age_days: bad, score: bad })]),
      thresholds: { high: bad, clean: bad },
    });
    expect(html).not.toContain('<img');
  });

  it('states the network and the corpus', () => {
    const html = renderHtml({
      ...makeReport([makeWallet({ network: 'base', resolved_address: '0xbehind' })]),
      corpus: { sha256: 'abcdef0123456789'.repeat(4), entries: 25836, placeholder: false },
    });
    expect(html).toContain('<div class="wallet-type">base');
    expect(html).toContain('<div class="wallet-addr">resolved to <code>0xbehind</code></div>');
    expect(html).toContain('<b>Sybil labels:</b> 25,836 entries (sha256 abcdef012345)');
  });

  it('drops marks that reorder text, and states removed duplicates', () => {
    const html = renderHtml({
      ...makeReport([makeWallet({ label: 'ab\u202ecd' })]),
      duplicates_removed: 4,
    });
    expect(html).toContain('abcd');
    expect(html).toContain('<b>Duplicate rows removed:</b> 4');
  });

  it('escapes the key id everywhere it is printed', () => {
    const html = renderHtml({ ...makeReport([makeWallet()]), public_key_id: '<b>k</b>' });
    expect(html).not.toContain('<b>k</b>');
  });

  it('embeds the signature in a verifiable card', () => {
    const html = renderHtml(makeReport([makeWallet()]));
    expect(html).toContain('The JSON file of this scan is Ed25519-signed. This page is not');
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
