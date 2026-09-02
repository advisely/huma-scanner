// Multi-EVM-network routing + the Alchemy per-app network preflight.
//
// The preflight exists because Alchemy gates networks per app: a key with only
// Ethereum enabled answers 403 "<NET>_MAINNET is not enabled for this app" for
// everything else. Mid-scan that is indistinguishable from a transient RPC
// failure, so it must be caught up front.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { EVM_NETWORKS, addressSpace, checkEvmNetworks } from './providers.js';

describe('EVM_NETWORKS', () => {
  it('covers the networks the scanner claims to support', () => {
    expect(EVM_NETWORKS).toEqual([
      'ethereum',
      'base',
      'arbitrum',
      'optimism',
      'polygon',
      'avalanche',
    ]);
  });

  it('has no duplicates', () => {
    expect(new Set(EVM_NETWORKS).size).toBe(EVM_NETWORKS.length);
  });
});

describe('addressSpace', () => {
  // The whole reason adding EVM networks costs no new labels: they share one
  // address space, so a corpus entry tagged `evm` matches on all of them.
  it.each(EVM_NETWORKS)('maps %s to the evm address space', (n) => {
    expect(addressSpace(n)).toBe('evm');
  });

  it('maps solana to its own address space', () => {
    expect(addressSpace('solana')).toBe('solana');
  });
});

describe('checkEvmNetworks', () => {
  afterEach(() => vi.unstubAllGlobals());

  const okBody = { jsonrpc: '2.0', id: 1, result: '0x1500000' };

  it('reports every network enabled when all respond', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, status: 200, json: async () => okBody }))
    );
    const out = await checkEvmNetworks('KEY');
    expect(out).toHaveLength(EVM_NETWORKS.length);
    expect(out.every((n) => n.enabled)).toBe(true);
    expect(out[0]!.detail).toMatch(/head \d+/);
  });

  // THE case this function exists for.
  it('reports a 403 as "not enabled on this Alchemy app"', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status: 403, json: async () => ({}) }))
    );
    const out = await checkEvmNetworks('KEY', ['base']);
    expect(out[0]).toMatchObject({
      network: 'base',
      enabled: false,
      detail: 'not enabled on this Alchemy app',
    });
  });

  it('distinguishes other HTTP failures from a 403', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status: 429, json: async () => ({}) }))
    );
    const out = await checkEvmNetworks('KEY', ['polygon']);
    expect(out[0]!.detail).toBe('HTTP 429');
  });

  it('surfaces a JSON-RPC error body as disabled', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ jsonrpc: '2.0', id: 1, error: { message: 'bad key' } }),
      }))
    );
    const out = await checkEvmNetworks('KEY', ['arbitrum']);
    expect(out[0]).toMatchObject({ enabled: false, detail: 'bad key' });
  });

  it('treats a thrown network error as disabled rather than crashing', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('ECONNREFUSED');
      })
    );
    const out = await checkEvmNetworks('KEY', ['optimism']);
    expect(out[0]).toMatchObject({ network: 'optimism', enabled: false });
    expect(out[0]!.detail).toContain('ECONNREFUSED');
  });

  // Mixed is the realistic state — exactly what this project's own key returns.
  it('reports a mixed key correctly (ethereum on, rest off)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url.includes('eth-mainnet')
          ? { ok: true, status: 200, json: async () => okBody }
          : { ok: false, status: 403, json: async () => ({}) }
      )
    );
    const out = await checkEvmNetworks('KEY');
    expect(out.filter((n) => n.enabled).map((n) => n.network)).toEqual(['ethereum']);
    expect(out.filter((n) => !n.enabled)).toHaveLength(EVM_NETWORKS.length - 1);
  });

  it('never puts the api key in a failure detail', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status: 403, json: async () => ({}) }))
    );
    const out = await checkEvmNetworks('SUPERSECRETKEY');
    expect(JSON.stringify(out)).not.toContain('SUPERSECRETKEY');
  });

  it('returns an empty array when asked for no networks', async () => {
    vi.stubGlobal('fetch', vi.fn());
    expect(await checkEvmNetworks('KEY', [])).toEqual([]);
  });
});
