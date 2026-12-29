// Tests for jsonRpcWithRetry — the transient-failure handling added after the
// silent-partial-cohort bug. Happy path + non-happy paths, fetch fully mocked.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  RpcError,
  isSystemicFailure,
  jsonRpcWithRetry,
  probeEvm,
  probeSolana,
} from './providers.js';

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
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => httpResponse(200, { result: '0x123' }))
    );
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
    const fetchMock = vi.fn(async () =>
      httpResponse(200, { error: { message: 'method not found' } })
    );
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
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => httpResponse(403, { error: { message: 'nope' } }))
    );
    const err: unknown = await jsonRpcWithRetry(URL, 'eth_blockNumber', []).catch((e) => e);
    expect(err).toBeInstanceOf(RpcError);
    expect(String((err as Error).message)).not.toContain('KEY');
    expect(String((err as Error).message)).not.toContain('alchemy.com');
  });

  it('marks retryable correctly on the error object', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => httpResponse(429, {}))
    );
    const p = jsonRpcWithRetry(URL, 'm', [], 1); // 1 attempt → throws the 429
    const err: unknown = await p.catch((e) => e);
    expect(err).toBeInstanceOf(RpcError);
    expect((err as RpcError).retryable).toBe(true);
    expect((err as RpcError).status).toBe(429);
  });

  it.each([
    ['fetch throws', () => Promise.reject(new TypeError('fetch failed'))],
    ['the body is not JSON', async () => new Response('<html>', { status: 200 })],
    ['the body has no result', async () => httpResponse(200, {})],
    ['the body reports a rate limit', async () => httpResponse(200, { error: { code: -32429 } })],
  ])('retries when %s, then succeeds', async (_name, failure) => {
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(failure)
      .mockResolvedValueOnce(httpResponse(200, { result: '0x1' }));
    vi.stubGlobal('fetch', fetchMock);
    const p = jsonRpcWithRetry(URL, 'eth_blockNumber', []);
    await vi.runAllTimersAsync();
    await expect(p).resolves.toBe('0x1');
  });

  it('gives up on a dead network after a bounded wait, without leaking the URL', async () => {
    const cause = Object.assign(new Error(`connect ${URL}`), { code: 'ECONNREFUSED' });
    const fetchMock = vi.fn(async () => {
      throw new TypeError('fetch failed', { cause });
    });
    vi.stubGlobal('fetch', fetchMock);
    const started = Date.now();
    const p = jsonRpcWithRetry(URL, 'eth_blockNumber', []).catch((e) => e);
    await vi.runAllTimersAsync();
    const err = (await p) as Error;
    expect(err.message).toContain('ECONNREFUSED');
    expect(err.message).not.toContain('KEY');
    expect(fetchMock).toHaveBeenCalledTimes(5);
    expect(Date.now() - started).toBeLessThan(10_000);
  });
});

describe('isSystemicFailure', () => {
  it.each([
    [new RpcError('', 429, true), true],
    [new RpcError('', 503, true), true],
    [new RpcError('', null, true), true],
    [new RpcError('', 401, false), true],
    [new RpcError('', 403, false), true],
    [new RpcError('', 400, false), false],
    [new RpcError('', null, false), false],
    [new Error('ENS name has no resolver'), false],
  ])('%#: %s', (err, expected) => {
    expect(isSystemicFailure(err)).toBe(expected);
  });
});

describe('probes refuse an unusable answer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  type Answer = (call: { method: string; params: unknown[] }) => unknown;
  /** `answer` returns the JSON body, or a Response for an HTTP error. */
  async function run(probe: () => Promise<unknown>, answer: Answer) {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: { body: string }) => {
        const body = answer(JSON.parse(init.body));
        return body instanceof Response ? body : httpResponse(200, body);
      })
    );
    const p = probe().catch((e) => e);
    await vi.runAllTimersAsync();
    return p;
  }

  const message = { accountKeys: [] };
  const meta = { preBalances: [], postBalances: [] };
  const tx = { result: { transaction: { message }, meta } };
  const signatures = [
    { signature: 'new', blockTime: 2 },
    { signature: 'old', blockTime: 1 },
  ];
  /** The funder is looked up in `old`; `new` is only read for the exits. */
  const solana = (bad: { first?: unknown; later?: unknown }) => {
    return run(
      () => probeSolana('Wallet', 'KEY'),
      ({ method, params }) => {
        if (method === 'getSignaturesForAddress') return { result: signatures };
        return (params[0] === 'old' ? bad.first : bad.later) ?? tx;
      }
    );
  };

  const failures: Array<[string, unknown]> = [
    ['HTTP 403', httpResponse(403, {})],
    ['HTTP 400', httpResponse(400, {})],
    ['an internal error in a 200 body', { error: { code: -32603, message: 'Internal error' } }],
    ['a quota error in a 200 body', { error: { code: -32000, message: 'max usage reached' } }],
    ['no transaction', { result: null }],
    ['an empty transaction', { result: {} }],
    ['no balances', { result: { transaction: { message }, meta: null } }],
    [
      'only the balances after',
      { result: { transaction: { message }, meta: { postBalances: [] } } },
    ],
    ['no accounts', { result: { transaction: { message: { accountKeys: 7 } }, meta } }],
  ];
  it.each(failures)('fails a Solana wallet when the funder lookup answers %s', async (_n, bad) => {
    expect(await solana({ first: bad })).toBeInstanceOf(RpcError);
  });
  it.each(failures)('fails a Solana wallet when an exit lookup answers %s', async (_n, bad) => {
    expect(await solana({ later: bad })).toBeInstanceOf(RpcError);
  });

  it('asks once more for a transaction the node does not have yet', async () => {
    let missing = 1;
    const answer = await run(
      () => probeSolana('Wallet', 'KEY'),
      ({ method }) => {
        if (method === 'getSignaturesForAddress') return { result: signatures };
        return missing-- > 0 ? { result: null } : tx;
      }
    );
    expect(answer).toMatchObject({ txCount: 2 });
  });

  it('skips a Solana transaction whose version the RPC cannot decode', async () => {
    const odd = { error: { code: -32015, message: 'not supported' } };
    const answer = await solana({ first: odd, later: odd });
    expect(answer).toMatchObject({ txCount: 2, firstActivityTs: 1, firstInboundFrom: null });
  });

  it('fails a Solana wallet without a signature list', async () => {
    const answer = await run(
      () => probeSolana('Wallet', 'KEY'),
      () => ({ result: null })
    );
    expect(answer).toBeInstanceOf(RpcError);
  });

  const address = `0x${'a'.repeat(40)}`;
  const good: Record<string, unknown> = {
    eth_getCode: '0x',
    alchemy_getAssetTransfers: { transfers: [] },
    eth_getTransactionCount: '0x5',
  };
  it('reads an EVM wallet with no transfers', async () => {
    const answer = await run(
      () => probeEvm(address, 'KEY'),
      ({ method }) => ({ result: good[method] })
    );
    expect(answer).toMatchObject({ txCount: 5, firstInboundFrom: null, addressType: 'eoa' });
  });
  it.each([
    ['eth_getCode', null],
    ['alchemy_getAssetTransfers', {}],
    ['alchemy_getAssetTransfers', null],
    ['eth_getTransactionCount', null],
    ['eth_getTransactionCount', 'soon'],
  ])('fails an EVM wallet when %s answers %j', async (broken, result) => {
    const answer = await run(
      () => probeEvm(address, 'KEY'),
      ({ method }) => ({ result: method === broken ? result : good[method] })
    );
    expect(answer).toBeInstanceOf(RpcError);
  });
});

describe('error text from the provider', () => {
  it('loses the URL and the key, and is kept short', async () => {
    const message = `bad ${URL} and KEY ${'x'.repeat(500)}`;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => httpResponse(200, { error: { code: 1, message } }))
    );
    const err = (await jsonRpcWithRetry(URL, 'm', []).catch((e) => e)) as Error;
    expect(err.message).toContain('RPC m error');
    expect(err.message).not.toMatch(/KEY|alchemy\.com/);
    expect(err.message.length).toBeLessThan(260);
    vi.restoreAllMocks();
  });
});
