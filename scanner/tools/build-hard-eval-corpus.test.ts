import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  loadAllowlist,
  loadVenues,
  parseFlags,
  sendersToVenue,
  walletCsv,
} from './build-hard-eval-corpus.js';

const A1 = '0x1111111111111111111111111111111111111111';
const A2 = '0x2222222222222222222222222222222222222222';
const VENUE = '0x8731d54e9d02c286767d56ac03e8037c07e01e98';

function tmpFile(name: string, contents: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'huma-hardeval-'));
  const p = join(dir, name);
  writeFileSync(p, contents);
  return p;
}

describe('parseFlags', () => {
  it('supplies defaults when no flags are given', () => {
    const f = parseFlags([]);
    expect(f.lookback).toBe(150_000);
    expect(f.maxPerVenue).toBe(2000);
    expect(f.venuesPath).toMatch(/airdrop-venues\.csv$/);
  });

  it('parses overrides', () => {
    const f = parseFlags(['--lookback=500', '--max-per-venue=10']);
    expect(f.lookback).toBe(500);
    expect(f.maxPerVenue).toBe(10);
  });

  // Non-happy: unknown flags must not throw or corrupt defaults.
  it('ignores unrecognized flags', () => {
    const f = parseFlags(['--nonsense', '-x', '']);
    expect(f.lookback).toBe(150_000);
  });

  it('resolves a relative --venues path to an absolute one', () => {
    const f = parseFlags(['--venues=data/v.csv']);
    expect(f.venuesPath.startsWith('/')).toBe(true);
    expect(f.venuesPath).toMatch(/data\/v\.csv$/);
  });
});

describe('loadVenues', () => {
  it('parses valid rows and lowercases addresses', () => {
    const p = tmpFile(
      'v.csv',
      `address,chain,venue,notes\n${VENUE.toUpperCase()},evm,stargate,some note\n`
    );
    const v = loadVenues(p);
    expect(v).toHaveLength(1);
    expect(v[0]!.address).toBe(VENUE);
    expect(v[0]!.venue).toBe('stargate');
  });

  it('keeps commas inside the notes column', () => {
    const p = tmpFile('v.csv', `address,chain,venue,notes\n${VENUE},evm,stargate,a,b,c\n`);
    expect(loadVenues(p)[0]!.notes).toBe('a,b,c');
  });

  // Non-happy paths: comments, blanks, header, wrong chain, junk addresses.
  it('skips comments, blank lines, headers, non-evm and malformed rows', () => {
    const p = tmpFile(
      'v.csv',
      [
        '# a comment',
        '',
        '   ',
        'address,chain,venue,notes',
        `${A1},solana,sol-venue,wrong chain`,
        'not-an-address,evm,bad,missing 0x',
        `${VENUE},evm,stargate,ok`,
      ].join('\n')
    );
    const v = loadVenues(p);
    expect(v).toHaveLength(1);
    expect(v[0]!.venue).toBe('stargate');
  });

  it('returns an empty array for a file with no usable rows', () => {
    expect(loadVenues(tmpFile('v.csv', '# only a comment\n'))).toEqual([]);
  });
});

describe('loadAllowlist', () => {
  it('collects lowercased addresses', () => {
    const p = tmpFile('e.csv', `address,chain,exchange\n${A1.toUpperCase()},evm,binance\n`);
    expect(loadAllowlist(p).has(A1)).toBe(true);
  });

  // Non-happy: a missing allowlist is normal (optional file), not fatal.
  it('returns an empty set when the file does not exist', () => {
    expect(loadAllowlist('/nonexistent/path/exchanges.csv').size).toBe(0);
  });

  it('ignores headers, comments and non-0x rows', () => {
    const p = tmpFile('e.csv', ['address,chain', '# c', '', 'garbage,evm'].join('\n'));
    expect(loadAllowlist(p).size).toBe(0);
  });
});

describe('walletCsv', () => {
  it('emits a header and one row per wallet, newline-terminated', () => {
    const csv = walletCsv([{ address: A1, chain: 'evm', label: 'known_sybil' }]);
    expect(csv).toBe(`address,chain,label\n${A1},evm,known_sybil\n`);
  });

  it('handles an empty list without emitting a bogus row', () => {
    expect(walletCsv([])).toBe('address,chain,label\n\n');
  });
});

describe('sendersToVenue', () => {
  afterEach(() => vi.unstubAllGlobals());

  function stubFetch(pages: Array<{ transfers?: Array<{ from?: string }>; pageKey?: string }>) {
    let i = 0;
    const spy = vi.fn(async () => ({
      ok: true,
      json: async () => ({ jsonrpc: '2.0', id: 1, result: pages[i++] ?? {} }),
    }));
    vi.stubGlobal('fetch', spy);
    return spy;
  }

  it('collects distinct lowercased senders from a single page', async () => {
    stubFetch([{ transfers: [{ from: A1.toUpperCase() }, { from: A2 }, { from: A1 }] }]);
    const out = await sendersToVenue('https://rpc.test/k', VENUE, 0, 100);
    expect([...out].sort()).toEqual([A1, A2].sort());
  });

  it('follows pageKey until it is absent', async () => {
    const spy = stubFetch([
      { transfers: [{ from: A1 }], pageKey: 'p2' },
      { transfers: [{ from: A2 }] },
    ]);
    const out = await sendersToVenue('https://rpc.test/k', VENUE, 0, 100);
    expect(out.size).toBe(2);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('stops paginating once maxSenders is reached', async () => {
    const spy = stubFetch([
      { transfers: [{ from: A1 }, { from: A2 }], pageKey: 'p2' },
      { transfers: [{ from: '0x3333333333333333333333333333333333333333' }] },
    ]);
    const out = await sendersToVenue('https://rpc.test/k', VENUE, 0, 2);
    expect(out.size).toBe(2);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  // Non-happy: a venue with no activity yields an empty set. main() treats
  // this as fatal — the tool must not silently build a thin corpus.
  it('returns an empty set when the venue has no transfers', async () => {
    stubFetch([{ transfers: [] }]);
    expect((await sendersToVenue('https://rpc.test/k', VENUE, 0, 100)).size).toBe(0);
  });

  it('tolerates a malformed page with no transfers field', async () => {
    stubFetch([{}]);
    expect((await sendersToVenue('https://rpc.test/k', VENUE, 0, 100)).size).toBe(0);
  });

  it('skips transfers missing a from field', async () => {
    stubFetch([{ transfers: [{}, { from: A1 }] }]);
    expect((await sendersToVenue('https://rpc.test/k', VENUE, 0, 100)).size).toBe(1);
  });

  // Non-happy: HTTP failure must throw WITHOUT leaking the API key in the URL.
  it('throws on an HTTP error and does not leak the api key', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status: 429, json: async () => ({}) }))
    );
    await expect(sendersToVenue('https://rpc.test/SECRETKEY', VENUE, 0, 100)).rejects.toThrow(
      /HTTP 429/
    );
    await expect(sendersToVenue('https://rpc.test/SECRETKEY', VENUE, 0, 100)).rejects.not.toThrow(
      /SECRETKEY/
    );
  });

  it('surfaces a JSON-RPC error body as a thrown error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ jsonrpc: '2.0', id: 1, error: { message: 'bad params' } }),
      }))
    );
    await expect(sendersToVenue('https://rpc.test/k', VENUE, 0, 100)).rejects.toThrow(/bad params/);
  });
});
