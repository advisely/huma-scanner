// Tests for jsonRpcWithRetry — the transient-failure handling added after the
// silent-partial-cohort bug. Happy path + non-happy paths, fetch fully mocked.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RpcError, jsonRpcWithRetry } from './providers.js';

const URL = 'https://eth-mainnet.g.alchemy.com/v2/KEY';

function httpResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('jsonRpcWithRetry', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('returns the result on first success (happy path)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => httpResponse(200, { result: '0x123' })));
    const out = await jsonRpcWithRetry(URL, 'eth_blockNumber', []);
    expect(out).toBe('0x123');
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
  });

  it('retries a 429 then succeeds (transient rate limit)', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(httpResponse(429, {}))
      .mockResolvedValueOnce(httpResponse(200, { result: '0xabc' }));
    vi.stubGlobal('fetch', fetchMock);

    const p = jsonRpcWithRetry(URL, 'eth_blockNumber', []);
    await vi.runAllTimersAsync(); // burn the backoff sleeps
    await expect(p).resolves.toBe('0xabc');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('retries a 5xx then succeeds', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(httpResponse(503, {}))
      .mockResolvedValueOnce(httpResponse(200, { result: '0x1' }));
    vi.stubGlobal('fetch', fetchMock);
    const p = jsonRpcWithRetry(URL, 'eth_blockNumber', []);
    await vi.runAllTimersAsync();
    await expect(p).resolves.toBe('0x1');
  });

  // non-happy paths

  it('does NOT retry a 403 (auth/permission) — throws immediately', async () => {
    const fetchMock = vi.fn(async () => httpResponse(403, { error: { message: 'not enabled' } }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(jsonRpcWithRetry(URL, 'eth_blockNumber', [])).rejects.toThrow(RpcError);
    expect(fetchMock).toHaveBeenCalledTimes(1); // no wasted retries
  });

  it('does NOT retry a 400 (bad request)', async () => {
    const fetchMock = vi.fn(async () => httpResponse(400, {}));
    vi.stubGlobal('fetch', fetchMock);
    await expect(jsonRpcWithRetry(URL, 'eth_blockNumber', [])).rejects.toThrow(/HTTP 400/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does NOT retry RPC-level errors (method error in a 200 body)', async () => {
    const fetchMock = vi.fn(async () => httpResponse(200, { error: { message: 'method not found' } }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(jsonRpcWithRetry(URL, 'bad_method', [])).rejects.toThrow(/method not found/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('gives up after maxAttempts on persistent 429', async () => {
    const fetchMock = vi.fn(async () => httpResponse(429, {}));
    vi.stubGlobal('fetch', fetchMock);
    const p = jsonRpcWithRetry(URL, 'eth_blockNumber', [], 3);
    const assertion = expect(p).rejects.toThrow(/HTTP 429/);
    await vi.runAllTimersAsync();
    await assertion;
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('error message does not leak the URL (which embeds the API key)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => httpResponse(403, { error: { message: 'nope' } })));
    const err: unknown = await jsonRpcWithRetry(URL, 'eth_blockNumber', []).catch((e) => e);
    expect(err).toBeInstanceOf(RpcError);
    expect(String((err as Error).message)).not.toContain('KEY');
    expect(String((err as Error).message)).not.toContain('alchemy.com');
  });

  it('marks retryable correctly on the error object', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => httpResponse(429, {})));
    const p = jsonRpcWithRetry(URL, 'm', [], 1); // 1 attempt → throws the 429
    const err: unknown = await p.catch((e) => e);
    expect(err).toBeInstanceOf(RpcError);
    expect((err as RpcError).retryable).toBe(true);
    expect((err as RpcError).status).toBe(429);
  });
});
