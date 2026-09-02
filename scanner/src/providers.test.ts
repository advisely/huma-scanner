// Tests for the pure helpers in providers.ts. Network-touching code paths
// (probeEvm / probeSolana / resolveEns happy path) are integration territory
// and tested manually with a real Alchemy key.

import { describe, expect, it } from 'vitest';
import { EnsResolutionError, namehash, resolveEns } from './providers.js';

describe('namehash (EIP-137)', () => {
  it('returns the zero node for an empty name', () => {
    expect(namehash('')).toBe('0x0000000000000000000000000000000000000000000000000000000000000000');
  });

  it('matches the canonical vector for "eth"', () => {
    expect(namehash('eth')).toBe(
      '0x93cdeb708b7545dc668eb9280176169d1c33cfd8ed6f04690a0bcc88a93fc4ae'
    );
  });

  it('matches the canonical vector for "foo.eth"', () => {
    expect(namehash('foo.eth')).toBe(
      '0xde9b09fd7c5f901e23a3f19fecc54828e9c848539801e86591bd9801b019f84f'
    );
  });

  it('matches the canonical vector for "vitalik.eth"', () => {
    // Reference: https://eips.ethereum.org/EIPS/eip-137 + ens-namehash libs
    expect(namehash('vitalik.eth')).toBe(
      '0xee6c4522aab0003e8d14cd40a6af439055fd2577951148c14b6cea9a53475835'
    );
  });

  it('is case-insensitive (lowercases input)', () => {
    expect(namehash('Vitalik.ETH')).toBe(namehash('vitalik.eth'));
  });
});

describe('resolveEns (input validation)', () => {
  it('returns 0x addresses unchanged (lowercased)', async () => {
    const out = await resolveEns('0xABc123', 'fake-key');
    expect(out).toBe('0xabc123');
  });

  it('throws when input is neither 0x nor a dotted name', async () => {
    await expect(resolveEns('vitalik', 'fake-key')).rejects.toThrow(EnsResolutionError);
    await expect(resolveEns('vitalik', 'fake-key')).rejects.toThrow(/Not a valid ENS name/);
  });
});
