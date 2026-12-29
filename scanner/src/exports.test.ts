// Tests for the CSV exporters — operator-facing outputs.

import { describe, expect, it } from 'vitest';
import type { Cluster } from './clusters.js';
import { parseWalletCsv } from './csv.js';
import {
  exportClustersCsv,
  exportDroppedCsv,
  exportFeedbackTemplate,
  exportWalletsCsv,
  splitByBand,
} from './exports.js';
import type { ScoredWallet } from './score-and-sign.js';
import { parseCsvRecords } from './text.js';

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
    // Each wallet is in its own file and in no other.
    const addresses = (csv: string) =>
      csv
        .trim()
        .split('\n')
        .slice(1)
        .map((row) => row.split(',')[0]);
    expect(addresses(split.high_risk)).toEqual(['0x1']);
    expect(addresses(split.review)).toEqual(['0x2']);
    expect(addresses(split.clean)).toEqual(['0x3']);
    expect(addresses(split.contracts)).toEqual(['0xc1']);
  });

  it('gives an empty band a header-only file, so an older one is replaced', () => {
    const split = splitByBand([w({ address: '0xclean', recommended_action: 'accept' })]);
    for (const csv of [split.high_risk, split.review, split.contracts]) {
      expect(csv).toMatch(/^address,chain,[^\n]*\n$/);
    }
    expect(split.clean).toContain('0xclean');
  });
});

describe('exportClustersCsv', () => {
  it('is header-only when there are no clusters', () => {
    expect(exportClustersCsv([])).toMatch(/^kind,key,[^\n]*\n$/);
  });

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
  it('has a row for every wallet, because missed sybils are among the accepted ones', () => {
    const template = exportFeedbackTemplate([
      w({ address: '0xclean', recommended_action: 'accept' }),
      w({ address: '0xexclude', recommended_action: 'exclude' }),
    ]);
    expect(template).toContain('0xclean');
    expect(template).toContain('0xexclude');
  });

  it('starts with operator-instruction comments and a header row', () => {
    const template = exportFeedbackTemplate([w({ address: '0xa', recommended_action: 'review' })]);
    expect(template.startsWith('#')).toBe(true);
    expect(template).toContain('outcome:');
    expect(template).toContain('address,chain,predicted_score');
  });
});

describe('exportDroppedCsv', () => {
  it('names the network and the reason of every wallet', () => {
    const csv = exportDroppedCsv([
      {
        wallet: { address: '0xa', chain: 'evm', network: 'base', label: 'one, two' },
        reason: 'HTTP 400',
      },
      { wallet: { address: '0xb', chain: 'evm' }, reason: 'not tried' },
    ]);
    expect(csv).toBe(
      'address,network,label,reason\n0xa,base,"one, two",HTTP 400\n0xb,ethereum,,not tried\n'
    );
  });
});

describe('text from the list in a CSV', () => {
  const nasty = '=HYPERLINK("http://x","a")\r\nsecond, line';

  it('cannot run as a formula or add a row, and numbers stay numbers', () => {
    const { records } = parseCsvRecords(exportWalletsCsv([w({ label: nasty, score: 12 })]));
    expect(records).toHaveLength(2);
    expect(records[1]!.cells[2]).toBe('=HYPERLINK("http://x","a") second, line');
    expect(exportWalletsCsv([w({ label: nasty })])).toContain(`"'=HYPERLINK(`);
    expect(records[1]!.cells[3]).toBe('12');
  });

  it('cannot start a new cell when the file is opened with another separator', () => {
    const csv = exportWalletsCsv([w({ label: 'a;=1+1;b\t=2+2\n=3+3' })]);
    expect(csv).toContain(',a =1+1 b =2+2 =3+3,');
    expect(exportWalletsCsv([w({ label: '\t=2+2' })])).toContain(",'=2+2,");
    expect(exportWalletsCsv([w({ label: ';=2+2' })])).toContain(",'=2+2,");
  });

  it('is safe in the dropped list too', () => {
    const wallet = { address: '0xa', chain: 'evm' as const, label: '@x' };
    expect(exportDroppedCsv([{ wallet, reason: '+1' }])).toContain("0xa,ethereum,'@x,'+1\n");
  });
});

describe('the network of a wallet', () => {
  it('is in the wallet export, so scanning that file again reads the same chain', () => {
    const text = exportWalletsCsv([w({ address: `0x${'a'.repeat(40)}`, network: 'base' })]);
    expect(parseWalletCsv(text).wallets).toMatchObject([{ network: 'base' }]);
  });
});
