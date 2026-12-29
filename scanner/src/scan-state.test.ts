// Tests for scan-state checkpointing — the "resume from interruption" primitive.

import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ProbedWallet, WalletInput } from './features.js';
import {
  appendFailed,
  appendProbed,
  beginState,
  clearState,
  fingerprintInput,
  loadState,
  matchesInput,
  remainingWallets,
  resumeState,
  setAside,
  stateFilePath,
} from './scan-state.js';

let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'huma-state-test-'));
});
afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

function probed(address: string, chain: 'evm' | 'solana' = 'evm'): ProbedWallet {
  return {
    address,
    chain,
    probe: {
      firstInboundFrom: '0xfunder',
      firstActivityTs: 1_700_000_000,
      recentOutboundTo: [],
      txCount: 5,
      chain,
      resolvedAddress: address.toLowerCase(),
      addressType: 'eoa',
    },
  };
}

describe('fingerprintInput', () => {
  it('is stable across row reordering', () => {
    const a: WalletInput[] = [
      { address: '0xa', chain: 'evm' },
      { address: '0xb', chain: 'evm' },
    ];
    const b: WalletInput[] = [
      { address: '0xb', chain: 'evm' },
      { address: '0xa', chain: 'evm' },
    ];
    expect(fingerprintInput(a)).toBe(fingerprintInput(b));
  });

  it('changes when a wallet is added or removed', () => {
    const a: WalletInput[] = [{ address: '0xa', chain: 'evm' }];
    const b: WalletInput[] = [
      { address: '0xa', chain: 'evm' },
      { address: '0xb', chain: 'evm' },
    ];
    expect(fingerprintInput(a)).not.toBe(fingerprintInput(b));
  });

  it('treats EVM addresses case-insensitively (lowercased)', () => {
    const a: WalletInput[] = [{ address: '0xABC', chain: 'evm' }];
    const b: WalletInput[] = [{ address: '0xabc', chain: 'evm' }];
    expect(fingerprintInput(a)).toBe(fingerprintInput(b));
  });

  it('treats Solana addresses case-sensitively (base58)', () => {
    const a: WalletInput[] = [{ address: 'SolMixed', chain: 'solana' }];
    const b: WalletInput[] = [{ address: 'solmixed', chain: 'solana' }];
    expect(fingerprintInput(a)).not.toBe(fingerprintInput(b));
  });

  it('chain matters: same address on EVM vs Solana → different fingerprints', () => {
    const a: WalletInput[] = [{ address: 'abc', chain: 'evm' }];
    const b: WalletInput[] = [{ address: 'abc', chain: 'solana' }];
    expect(fingerprintInput(a)).not.toBe(fingerprintInput(b));
  });
});

describe('network in the fingerprint and the key', () => {
  const on = (network: 'base' | 'ethereum'): WalletInput => ({
    address: '0xa',
    chain: 'evm',
    network,
  });

  it('changes the fingerprint when only the network changes', () => {
    expect(fingerprintInput([on('base')])).not.toBe(fingerprintInput([on('ethereum')]));
  });

  it('treats a wallet without a network as Ethereum mainnet', () => {
    expect(fingerprintInput([{ address: '0xa', chain: 'evm' }])).toBe(
      fingerprintInput([on('ethereum')])
    );
  });

  it('still has to probe an address on its second network', () => {
    const done: ProbedWallet = { ...probed('0xa'), network: 'ethereum' };
    expect(remainingWallets([on('ethereum'), on('base')], [done])).toEqual([on('base')]);
  });
});

describe('matchesInput', () => {
  const input: WalletInput[] = [
    { address: '0xA', chain: 'evm', network: 'ethereum' },
    { address: '0xb', chain: 'evm', network: 'ethereum' },
  ];
  // Written by 0.7.0: sha256 of "evm:0xa\nevm:0xb", first 16 hex digits.
  const version1 = (network: 'ethereum' | 'base') => ({
    header: {
      kind: 'header' as const,
      version: 1 as const,
      input_fingerprint: '0a8467b2ba7b13da',
      started_at: '',
      total_wallets: 2,
    },
    probed: [{ ...probed('0xa'), network }],
    failures: new Map(),
  });

  it('accepts a state written for the same wallets', () => {
    const path = join(tmp, 's.ndjson');
    beginState(path, fingerprintInput(input), 2);
    expect(matchesInput(loadState(path)!, input)).toBe(true);
    expect(matchesInput(loadState(path)!, input.slice(1))).toBe(false);
  });

  it('accepts a version 1 state whose entries are on the networks of the input', () => {
    expect(matchesInput(version1('ethereum'), input)).toBe(true);
  });

  it('refuses a version 1 state probed on another network', () => {
    expect(matchesInput(version1('base'), input)).toBe(false);
  });
});

describe('state file lifecycle', () => {
  it('round-trips header + entries', () => {
    const path = join(tmp, 'scan.scan-state.ndjson');
    beginState(path, 'fp123', 3);
    appendProbed(path, probed('0xa'));
    appendProbed(path, probed('0xb'));

    const loaded = loadState(path);
    expect(loaded).not.toBeNull();
    expect(loaded!.header.input_fingerprint).toBe('fp123');
    expect(loaded!.header.total_wallets).toBe(3);
    expect(loaded!.probed).toHaveLength(2);
    expect(loaded!.probed[0]!.address).toBe('0xa');
    expect(loaded!.probed[1]!.address).toBe('0xb');
  });

  it('loadState returns null when no file exists', () => {
    expect(loadState(join(tmp, 'missing.ndjson'))).toBeNull();
  });

  it('beginState overwrites an existing file (fresh start)', () => {
    const path = join(tmp, 'scan.scan-state.ndjson');
    beginState(path, 'oldfp', 5);
    appendProbed(path, probed('0xold'));
    beginState(path, 'newfp', 3);
    const loaded = loadState(path);
    expect(loaded!.header.input_fingerprint).toBe('newfp');
    expect(loaded!.probed).toHaveLength(0);
  });

  it('clearState removes the file', () => {
    const path = join(tmp, 'scan.scan-state.ndjson');
    beginState(path, 'fp', 1);
    expect(existsSync(path)).toBe(true);
    clearState(path);
    expect(existsSync(path)).toBe(false);
  });

  it('clearState is idempotent (no error if file already gone)', () => {
    const path = join(tmp, 'missing.ndjson');
    expect(() => clearState(path)).not.toThrow();
  });

  it('loses only the torn line when the last write was cut off', () => {
    const path = join(tmp, 's.ndjson');
    beginState(path, 'fp', 3);
    appendProbed(path, probed('0xa'));
    appendFileSync(path, '{"kind":"wallet","data":{"addr');
    expect(loadState(path)!.probed.map((p) => p.address)).toEqual(['0xa']);
    resumeState(path);
    appendProbed(path, probed('0xb'));
    expect(loadState(path)!.probed.map((p) => p.address)).toEqual(['0xa', '0xb']);
  });

  it('skips a line that is JSON but not a probed wallet', () => {
    const path = join(tmp, 's.ndjson');
    beginState(path, 'fp', 3);
    appendFileSync(path, 'null\n{"kind":"wallet"}\n{"kind":"wallet","data":{"address":"0xa"}}\n');
    const broken = { ...probed('0xc'), probe: { ...probed('0xc').probe, recentOutboundTo: 'x' } };
    appendProbed(path, broken as unknown as ProbedWallet);
    appendProbed(path, probed('0xb'));
    expect(loadState(path)!.probed.map((p) => p.address)).toEqual(['0xb']);
  });

  it('setAside keeps the content under another name, and does nothing without a file', () => {
    const path = join(tmp, 'scan.scan-state.ndjson');
    expect(setAside(path)).toBeNull();
    writeFileSync(path, 'first');
    const one = setAside(path)!;
    writeFileSync(path, 'second');
    const two = setAside(path)!;
    expect(existsSync(path)).toBe(false);
    expect(one).not.toBe(two);
    // The suffix is what .gitignore protects.
    expect(one).toMatch(/scan\.old-[^/]*\.scan-state\.ndjson$/);
    expect([readFileSync(one, 'utf8'), readFileSync(two, 'utf8')]).toEqual(['first', 'second']);
  });

  it('loadState throws on malformed header version', () => {
    const path = join(tmp, 'bad.ndjson');
    require('node:fs').writeFileSync(path, `${JSON.stringify({ kind: 'header', version: 99 })}\n`);
    expect(() => loadState(path)).toThrow(/version=99/);
  });

  it('appendProbed survives a "crash" mid-scan', () => {
    const path = join(tmp, 'scan.scan-state.ndjson');
    beginState(path, 'fp', 10);
    for (let i = 0; i < 5; i++) appendProbed(path, probed(`0x${i}`));
    // simulate crash + reload
    const recovered = loadState(path);
    expect(recovered!.probed).toHaveLength(5);
    // continue appending
    appendProbed(path, probed('0x5'));
    const finalState = loadState(path);
    expect(finalState!.probed).toHaveLength(6);
  });
});

describe('remainingWallets', () => {
  it('returns wallets not yet probed', () => {
    const input: WalletInput[] = [
      { address: '0xa', chain: 'evm' },
      { address: '0xb', chain: 'evm' },
      { address: '0xc', chain: 'evm' },
    ];
    const already = [probed('0xa'), probed('0xb')];
    const remaining = remainingWallets(input, already);
    expect(remaining).toHaveLength(1);
    expect(remaining[0]!.address).toBe('0xc');
  });

  it('returns full input when nothing has been probed', () => {
    const input: WalletInput[] = [{ address: '0xa', chain: 'evm' }];
    expect(remainingWallets(input, [])).toEqual(input);
  });

  it('returns empty when everything is already probed', () => {
    const input: WalletInput[] = [{ address: '0xa', chain: 'evm' }];
    expect(remainingWallets(input, [probed('0xa')])).toEqual([]);
  });

  it('puts wallets that failed before after the ones never tried, fewest failures first', () => {
    const path = join(tmp, 's.ndjson');
    const input = ['0xa', '0xb', '0xc', '0xd'].map((address) => ({
      address,
      chain: 'evm' as const,
    }));
    beginState(path, 'fp', 4);
    for (const failed of [input[0]!, input[0]!, input[1]!]) appendFailed(path, failed);
    appendProbed(path, probed('0xd'));
    const state = loadState(path)!;
    expect(state.probed).toHaveLength(1);
    const order = remainingWallets(input, state.probed, state.failures).map((w) => w.address);
    expect(order).toEqual(['0xc', '0xb', '0xa']);
  });

  it('matches case-insensitively for EVM', () => {
    const input: WalletInput[] = [{ address: '0xABC', chain: 'evm' }];
    const already = [probed('0xabc')];
    expect(remainingWallets(input, already)).toEqual([]);
  });

  it('matches case-sensitively for Solana', () => {
    const input: WalletInput[] = [{ address: 'SolMixed', chain: 'solana' }];
    const already = [probed('solmixed', 'solana')];
    expect(remainingWallets(input, already)).toEqual(input);
  });
});

describe('stateFilePath', () => {
  it('derives state file from outBase', () => {
    expect(stateFilePath('out/scan-2026-05-17')).toBe('out/scan-2026-05-17.scan-state.ndjson');
  });
});

describe('NDJSON format integrity', () => {
  it('each entry is a single valid JSON line', () => {
    const path = join(tmp, 's.ndjson');
    beginState(path, 'fp', 3);
    appendProbed(path, probed('0xa'));
    appendProbed(path, probed('0xb'));
    const content = readFileSync(path, 'utf8');
    const lines = content.split('\n').filter((l) => l.trim());
    expect(lines).toHaveLength(3); // header + 2 entries
    for (const line of lines) {
      expect(() => JSON.parse(line)).not.toThrow();
    }
  });
});
