// Exchange-allowlist loader + integration with the feature engine.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Corpus } from './corpus.js';
import { loadExchanges } from './exchanges.js';
import { computeFeatures } from './features.js';
import type { ProbedWallet } from './features.js';

const NO_CORPUS: Corpus = {
  size: 0,
  sources: new Map(),
  chains: new Map([['evm', 1]]),
  has: () => false,
  get: () => undefined,
  isExample: false,
  feedbackCount: 0,
};

function probed(address: string, funder: string | null, exits: string[] = []): ProbedWallet {
  return {
    address,
    chain: 'evm',
    probe: {
      firstInboundFrom: funder,
      firstActivityTs: 1_700_000_000,
      recentOutboundTo: exits,
      txCount: 5,
      chain: 'evm',
      resolvedAddress: address.toLowerCase(),
      addressType: 'eoa',
    },
  };
}

describe('loadExchanges', () => {
  let tmp: string;
  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'huma-exch-test-'));
  });
  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  it('returns empty when no file exists', () => {
    const x = loadExchanges(join(tmp, 'nope.csv'));
    expect(x.size).toBe(0);
    expect(x.has('0xabc')).toBe(false);
  });

  it('loads + indexes case-insensitive lookups for EVM', () => {
    const path = join(tmp, 'x.csv');
    writeFileSync(
      path,
      'address,chain,exchange,wallet_type,notes\n' +
        '0xABC123,evm,binance,hot,Binance 14\n' +
        '0xdef456,evm,coinbase,hot,Coinbase 1\n'
    );
    const x = loadExchanges(path);
    expect(x.size).toBe(2);
    expect(x.has('0xabc123')).toBe(true);
    expect(x.has('0xABC123')).toBe(true);
    expect(x.get('0xdef456')?.exchange).toBe('coinbase');
    expect(x.exchanges.get('binance')).toBe(1);
  });

  it('preserves case for Solana base58 addresses', () => {
    const path = join(tmp, 'x.csv');
    writeFileSync(
      path,
      'address,chain,exchange,wallet_type,notes\n2OjV9bairsb7,solana,binance,hot,Binance Solana\n'
    );
    const x = loadExchanges(path);
    expect(x.has('2OjV9bairsb7')).toBe(true);
  });

  it('loads the shipped baseline when no custom path given', () => {
    // Falls back to PACKAGE/data/exchanges.csv — should have at least one Binance entry.
    const x = loadExchanges();
    expect(x.size).toBeGreaterThan(50);
    expect(x.has('0x28c6c06298d514db089934071355e5743bf21d60')).toBe(true); // Binance 14
    expect(x.exchanges.has('binance')).toBe(true);
    expect(x.exchanges.has('coinbase')).toBe(true);
  });

  it('throws on malformed CSV header gracefully (returns empty)', () => {
    const path = join(tmp, 'bad.csv');
    writeFileSync(path, 'addr,foo\n0xabc,evm\n');
    expect(loadExchanges(path).size).toBe(0);
  });
});

describe('computeFeatures — exchange allowlist behavior', () => {
  const cex = {
    size: 1,
    exchanges: new Map([['binance', 1]]),
    has: (a: string) => a === '0xcex_binance',
    get: (a: string) =>
      a === '0xcex_binance'
        ? {
            address: '0xcex_binance',
            chain: 'evm' as const,
            exchange: 'binance',
            walletType: 'hot',
            notes: '',
          }
        : undefined,
  };

  it('suppresses shared_funder penalty when funder is a CEX', () => {
    const wallets = [
      probed('0xa', '0xcex_binance'),
      probed('0xb', '0xcex_binance'),
      probed('0xc', '0xcex_binance'),
    ];
    const features = computeFeatures(wallets, NO_CORPUS, cex);
    for (const w of wallets) {
      const f = features.get(w.address)!;
      expect(f.shared_funder_penalty).toBe(0); // suppressed
      expect(f.shared_funder_with).toEqual([]);
      // Evidence should explicitly name the exchange
      expect(f.evidence.some((e) => e.includes('binance'))).toBe(true);
    }
  });

  it('still penalizes shared_funder when funder is NOT a CEX', () => {
    const wallets = [probed('0xa', '0xshady_funder'), probed('0xb', '0xshady_funder')];
    const features = computeFeatures(wallets, NO_CORPUS, cex);
    const fa = features.get('0xa')!;
    expect(fa.shared_funder_penalty).toBeGreaterThan(0);
    expect(fa.shared_funder_with).toContain('0xb');
  });

  it('weights CEX common_exit at 25% (penalty differs from non-CEX exit)', () => {
    // Two wallets both exiting to a CEX address (~1 point of penalty per occurrence)
    const cexCohort = [
      probed('0xa', null, ['0xcex_binance']),
      probed('0xb', null, ['0xcex_binance']),
    ];
    const cexFeatures = computeFeatures(cexCohort, NO_CORPUS, cex);
    const cexPenalty = cexFeatures.get('0xa')!.common_exit_penalty;

    // Two wallets exiting to the SAME shady address — much higher penalty
    const shadyCohort = [probed('0xc', null, ['0xtumbler']), probed('0xd', null, ['0xtumbler'])];
    const shadyFeatures = computeFeatures(shadyCohort, NO_CORPUS, cex);
    const shadyPenalty = shadyFeatures.get('0xc')!.common_exit_penalty;

    expect(shadyPenalty).toBeGreaterThan(cexPenalty);
  });

  it('when no exchange index is passed, behaves like pre-allowlist code', () => {
    const wallets = [probed('0xa', '0xcex_binance'), probed('0xb', '0xcex_binance')];
    const features = computeFeatures(wallets, NO_CORPUS); // no exchanges arg
    // Without allowlist, this gets flagged as shared funder
    expect(features.get('0xa')!.shared_funder_penalty).toBeGreaterThan(0);
  });
});
