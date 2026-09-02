// CSV parser tests — input validation + edge cases.

import { describe, expect, it } from 'vitest';
import { CsvError, parseCsv } from './csv.js';

describe('parseCsv', () => {
  it('parses a minimal valid CSV', () => {
    const out = parseCsv('address,chain\n0xabc,evm\n');
    expect(out).toMatchObject([{ address: '0xabc', chain: 'evm', network: 'ethereum' }]);
  });

  it('parses optional label column', () => {
    const out = parseCsv('address,chain,label\n0xabc,evm,my_wallet\nXYZ,solana,sol_one\n');
    expect(out).toMatchObject([
      { address: '0xabc', chain: 'evm', network: 'ethereum', label: 'my_wallet' },
      { address: 'XYZ', chain: 'solana', network: 'solana', label: 'sol_one' },
    ]);
  });

  it('handles columns in any order', () => {
    const out = parseCsv('label,chain,address\nfoo,evm,0xabc\n');
    expect(out).toMatchObject([
      { address: '0xabc', chain: 'evm', network: 'ethereum', label: 'foo' },
    ]);
  });

  it('ignores comment lines starting with #', () => {
    const out = parseCsv('# header comment\naddress,chain\n# row comment\n0xabc,evm\n');
    expect(out).toHaveLength(1);
    expect(out[0]!.address).toBe('0xabc');
  });

  it('returns empty array for empty input', () => {
    expect(parseCsv('')).toEqual([]);
    expect(parseCsv('\n\n\n')).toEqual([]);
    expect(parseCsv('# nothing but comments\n')).toEqual([]);
  });

  it('handles CRLF line endings', () => {
    const out = parseCsv('address,chain\r\n0xabc,evm\r\n');
    expect(out).toHaveLength(1);
    expect(out[0]!.address).toBe('0xabc');
  });

  it('throws CsvError when address column is missing', () => {
    expect(() => parseCsv('chain\nevm\n')).toThrow(CsvError);
    expect(() => parseCsv('chain\nevm\n')).toThrow(/address.*chain/);
  });

  it('throws CsvError when chain column is missing', () => {
    expect(() => parseCsv('address\n0xabc\n')).toThrow(CsvError);
  });

  it('throws CsvError for unsupported chain values', () => {
    // NOTE: `polygon` used to belong here. It is a supported network as of the
    // multi-EVM change, so this asserts on chains we genuinely cannot scan.
    expect(() => parseCsv('address,chain\n0xabc,bitcoin\n')).toThrow(CsvError);
    expect(() => parseCsv('address,chain\n0xabc,\n')).toThrow(CsvError);
  });

  it('reports the offending row number on bad chain', () => {
    const csv = 'address,chain\n0xa,evm\n0xb,btc\n';
    expect(() => parseCsv(csv)).toThrow(/Row 3/);
  });

  it('throws when an address cell is empty', () => {
    expect(() => parseCsv('address,chain\n,evm\n')).toThrow(/missing address/);
  });

  it('trims whitespace from cells and headers', () => {
    const out = parseCsv('  Address  , Chain , Label \n  0xabc , evm , wallet1 \n');
    expect(out).toMatchObject([{ address: '0xabc', chain: 'evm', label: 'wallet1' }]);
  });

  it('treats an empty label as undefined', () => {
    const out = parseCsv('address,chain,label\n0xabc,evm,\n');
    expect(out[0]!.label).toBeUndefined();
  });

  // ── v0.2 additions: quoted fields + allocation columns ──

  it('handles quoted fields containing commas', () => {
    const out = parseCsv('address,chain,label\n0xabc,evm,"Acme, Inc."\n');
    expect(out[0]!.label).toBe('Acme, Inc.');
  });

  it('handles escaped double-quotes inside a quoted field', () => {
    const out = parseCsv('address,chain,label\n0xabc,evm,"He said ""hello"""\n');
    expect(out[0]!.label).toBe('He said "hello"');
  });

  it('parses optional allocation_usd and allocation_tokens columns', () => {
    const csv = 'address,chain,label,allocation_usd,allocation_tokens\n0xabc,evm,big,1234.56,500\n';
    const out = parseCsv(csv);
    expect(out[0]!.allocation_usd).toBeCloseTo(1234.56);
    expect(out[0]!.allocation_tokens).toBe(500);
  });

  it('leaves allocation fields undefined when columns are absent', () => {
    const out = parseCsv('address,chain\n0xabc,evm\n');
    expect(out[0]!.allocation_usd).toBeUndefined();
    expect(out[0]!.allocation_tokens).toBeUndefined();
  });

  it('treats non-numeric allocation cells as undefined', () => {
    const csv = 'address,chain,allocation_usd\n0xabc,evm,not-a-number\n';
    const out = parseCsv(csv);
    expect(out[0]!.allocation_usd).toBeUndefined();
  });

  // ── multi-network routing ──────────────────────────────────────────────

  it.each([
    ['ethereum', 'evm'],
    ['base', 'evm'],
    ['arbitrum', 'evm'],
    ['optimism', 'evm'],
    ['polygon', 'evm'],
    ['avalanche', 'evm'],
    ['solana', 'solana'],
  ])('routes chain=%s to address space %s', (network, space) => {
    const out = parseCsv(`address,chain\n0xabc,${network}\n`);
    expect(out[0]).toMatchObject({ network, chain: space });
  });

  it('keeps `evm` as an alias for ethereum so existing CSVs still parse', () => {
    expect(parseCsv('address,chain\n0xabc,evm\n')[0]).toMatchObject({
      chain: 'evm',
      network: 'ethereum',
    });
  });

  it('is case-insensitive on the network name', () => {
    expect(parseCsv('address,chain\n0xabc,Base\n')[0]).toMatchObject({ network: 'base' });
  });

  // Non-happy: an unsupported network must be rejected, and the message must
  // name what IS supported — a bare "unsupported" sends the operator hunting.
  it.each(['bitcoin', 'litecoin', 'dogecoin', 'lightning', 'cardano', ''])(
    'rejects unsupported chain "%s"',
    (bad) => {
      expect(() => parseCsv(`address,chain\n0xabc,${bad}\n`)).toThrow(CsvError);
    }
  );

  it('names the supported networks in the rejection message', () => {
    expect(() => parseCsv('address,chain\n0xabc,bitcoin\n')).toThrow(/ethereum.*base.*solana/s);
  });
});
