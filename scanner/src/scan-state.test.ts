// Tests for scan-state checkpointing — the "resume from interruption" primitive.

import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ProbedWallet, WalletInput } from './features.js';
import {
  appendProbed,
  beginState,
  clearState,
  fingerprintInput,
  loadState,
  remainingWallets,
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
    const b: WalletInput[] = [{ address: '0xa', chain: 'evm' }, { address: '0xb', chain: 'evm' }];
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

  it('loadState throws on malformed header version', () => {
    const path = join(tmp, 'bad.ndjson');
    require('node:fs').writeFileSync(
      path,
      `${JSON.stringify({ kind: 'header', version: 99 })}\n`
    );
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
