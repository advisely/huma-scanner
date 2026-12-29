// Exchange-allowlist loader + integration with the feature engine.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Corpus } from './corpus.js';
import { loadExchanges } from './exchanges.js';
import { computeFeatures } from './features.js';
import type { ProbedWallet } from './features.js';
import { walletKey } from './providers.js';

const NO_CORPUS: Corpus = {
  size: 0,
  sources: new Map(),
  chains: new Map([['evm', 1]]),
  has: () => false,
  get: () => undefined,
  sha256: '',
  isExample: false,
  feedbackOnly: false,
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
    // has() lowercases before looking up, so it returns true whether or not the
    // case was preserved — this assertion is what actually pins preservation.
    expect(x.get('2OjV9bairsb7')?.address).toBe('2OjV9bairsb7');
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
      const f = features.get(walletKey(w))!;
      expect(f.shared_funder_penalty).toBe(0); // suppressed
      expect(f.shared_funder_with).toEqual([]);
      // Evidence should explicitly name the exchange
      expect(f.evidence.some((e) => e.includes('binance'))).toBe(true);
    }
  });

  it('still penalizes shared_funder when funder is NOT a CEX', () => {
    const wallets = [probed('0xa', '0xshady_funder'), probed('0xb', '0xshady_funder')];
    const features = computeFeatures(wallets, NO_CORPUS, cex);
    const fa = features.get('ethereum:0xa')!;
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
    const cexPenalty = cexFeatures.get('ethereum:0xa')!.common_exit_penalty;

    // Two wallets exiting to the SAME shady address — much higher penalty
    const shadyCohort = [probed('0xc', null, ['0xtumbler']), probed('0xd', null, ['0xtumbler'])];
    const shadyFeatures = computeFeatures(shadyCohort, NO_CORPUS, cex);
    const shadyPenalty = shadyFeatures.get('ethereum:0xc')!.common_exit_penalty;

    expect(shadyPenalty).toBeGreaterThan(cexPenalty);
  });

  it('when no exchange index is passed, behaves like pre-allowlist code', () => {
    const wallets = [probed('0xa', '0xcex_binance'), probed('0xb', '0xcex_binance')];
    const features = computeFeatures(wallets, NO_CORPUS); // no exchanges arg
    // Without allowlist, this gets flagged as shared funder
    expect(features.get('ethereum:0xa')!.shared_funder_penalty).toBeGreaterThan(0);
  });
});

// ── Gaps found by mutation testing, 2026-09-01 ───────────────────────────────
//
// Stryker scored exchanges.ts at 55.28% with 49 survivors. The survivors below
// were not obscure: they included `has: () => true`, which would classify every
// funder as an exchange, suppress the shared_funder penalty for everyone, and
// let a tight sybil cluster score clean — the precise failure a customer
// pays to avoid. Two existing tests looked like they covered this and did not:
// "preserves case for Solana" asserts only has(), and has() lowercases first,
// so it passes with or without the case-preserving branch.
describe('loadExchanges — mutation-driven gaps', () => {
  let tmp: string;
  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'huma-exch-mut-'));
  });
  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  function write(name: string, body: string): string {
    const p = join(tmp, name);
    writeFileSync(p, body);
    return p;
  }

  const HEADER = 'address,chain,exchange,wallet_type,notes\n';

  it('has() returns FALSE for an address absent from a LOADED index', () => {
    // The existing false-assertion was on the no-file path, which returns a
    // different closure (EMPTY_INDEX). This pins the loaded closure, where a
    // blanket `true` would suppress every shared_funder penalty in a scan.
    const x = loadExchanges(write('x.csv', `${HEADER}0xABC123,evm,binance,hot,Binance 14\n`));
    expect(x.size).toBe(1);
    expect(x.has('0xABC123')).toBe(true);
    expect(x.has('0x0000000000000000000000000000000000000000')).toBe(false);
    expect(x.has('')).toBe(false);
    expect(x.get('0x0000000000000000000000000000000000000000')).toBeUndefined();
  });

  it('stores Solana addresses verbatim — base58 is case-sensitive', () => {
    // Asserts the STORED value, not has(). Lowercasing a base58 address makes it
    // a different address, so a lowercasing normalize() silently unlinks the
    // exchange from the wallet it is supposed to excuse.
    const sol = '2OjV9bairsb7QwErTyUiOp';
    const x = loadExchanges(write('s.csv', `${HEADER}${sol},solana,binance,hot,Binance Solana\n`));
    expect(x.get(sol)?.address).toBe(sol);
    expect(x.get(sol)?.address).not.toBe(sol.toLowerCase());
  });

  it('lowercases EVM addresses, so either casing resolves to one entry', () => {
    const x = loadExchanges(write('e.csv', `${HEADER}0xABC123,evm,binance,hot,n\n`));
    expect(x.get('0xABC123')?.exchange).toBe('binance'); // dies if get() upper-cases
    expect(x.get('0xabc123')?.exchange).toBe('binance');
    expect(x.get('0xABC123')?.address).toBe('0xabc123'); // stored normalized
  });

  it('rejects a CSV missing only the `exchange` column', () => {
    // The pre-existing malformed-header test used a header missing ALL required
    // columns, which yields an empty index whether or not the guard runs — so it
    // could not distinguish the guard from its absence. Missing exactly one
    // required column does: without the throw, these rows parse as 'unknown'.
    const x = loadExchanges(write('m.csv', 'address,chain\n0xabc,evm\n0xdef,evm\n'));
    expect(x.size).toBe(0);
  });

  it.each([
    ['chain,address,exchange', 'evm,0xabc,binance'],
    ['exchange,address,chain', 'binance,0xabc,evm'],
    ['address,chain,exchange', '0xabc,evm,binance'],
  ])('accepts a required column at index 0 (header: %s)', (header, row) => {
    // `idx.X < 0` must not be `idx.X <= 0`: a required column in the first
    // position is index 0, which a <= comparison would reject as missing.
    const x = loadExchanges(write('o.csv', `${header}\n${row}\n`));
    expect(x.size).toBe(1);
    expect(x.get('0xabc')?.exchange).toBe('binance');
  });

  it('trims surrounding whitespace in cells', () => {
    const x = loadExchanges(write('w.csv', `${HEADER}  0xABC123 , evm , binance , hot , n \n`));
    expect(x.has('0xabc123')).toBe(true);
    expect(x.get('0xabc123')?.exchange).toBe('binance');
  });

  it('defaults wallet_type to hot and notes to empty string when absent', () => {
    const x = loadExchanges(write('d.csv', 'address,chain,exchange\n0xabc,evm,binance\n'));
    const e = x.get('0xabc');
    expect(e?.walletType).toBe('hot');
    expect(e?.notes).toBe(''); // `?? ''` — not `&& ''`, which would yield undefined
  });

  it('skips rows with a blank address and rows with an unknown chain', () => {
    const x = loadExchanges(
      write(
        'sk.csv',
        `${HEADER},evm,binance,hot,blank\n0xdef,bitcoin,binance,hot,bad chain\n0xabc,evm,binance,hot,ok\n`
      )
    );
    expect(x.size).toBe(1);
    expect(x.has('0xabc')).toBe(true);
    expect(x.has('0xdef')).toBe(false);
  });

  it('ignores comment lines and blank lines', () => {
    const x = loadExchanges(write('c.csv', `# a comment\n${HEADER}\n0xabc,evm,binance,hot,n\n\n`));
    expect(x.size).toBe(1);
  });
});
