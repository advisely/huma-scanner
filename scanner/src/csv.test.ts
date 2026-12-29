// CSV parser tests — input validation + edge cases.

import { describe, expect, it } from 'vitest';
import { mergeResolved, parseWalletCsv } from './csv.js';
import { CsvError } from './text.js';

const parseCsv = (text: string) => parseWalletCsv(text).wallets;

describe('parseCsv', () => {
  it('parses a minimal valid CSV', () => {
    const out = parseCsv('address,chain\n0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa,evm\n');
    expect(out).toMatchObject([
      { address: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', chain: 'evm', network: 'ethereum' },
    ]);
  });

  it('parses optional label column', () => {
    const out = parseCsv(
      'address,chain,label\n0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa,evm,my_wallet\nE5eAnLzBVLBWthdTBV5jxD8Wmt5SEtdLYZViBfMHXfuR,solana,sol_one\n'
    );
    expect(out).toMatchObject([
      {
        address: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        chain: 'evm',
        network: 'ethereum',
        label: 'my_wallet',
      },
      {
        address: 'E5eAnLzBVLBWthdTBV5jxD8Wmt5SEtdLYZViBfMHXfuR',
        chain: 'solana',
        network: 'solana',
        label: 'sol_one',
      },
    ]);
  });

  it('handles columns in any order', () => {
    const out = parseCsv(
      'label,chain,address\nfoo,evm,0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\n'
    );
    expect(out).toMatchObject([
      {
        address: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        chain: 'evm',
        network: 'ethereum',
        label: 'foo',
      },
    ]);
  });

  it('ignores comment lines starting with #', () => {
    const out = parseCsv(
      '# header comment\naddress,chain\n# row comment\n0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa,evm\n'
    );
    expect(out).toHaveLength(1);
    expect(out[0]!.address).toBe('0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
  });

  it('keeps a wallet whose label starts with #, and skips one that is commented out', () => {
    const [A, B] = [`0x${'a'.repeat(40)}`, `0x${'b'.repeat(40)}`];
    const text = `label,address,chain\n#1 fan,${A},evm\n# a note\n#,#${B},evm\n`;
    expect(parseCsv(text)).toMatchObject([{ address: A, label: '#1 fan' }]);
    // Neither a wallet nor a comment: it is an error, never a silent skip.
    expect(() => parseCsv('label,address,chain\n#1 fan,0x12,evm\n')).toThrow(/Row 2/);
  });

  it('counts the rows that are commented out, and hides none behind a quote', () => {
    const [A, B] = [`0x${'a'.repeat(40)}`, `0x${'b'.repeat(40)}`];
    expect(parseWalletCsv(`address,chain\n${A},evm\n#${B},evm\n# a note\n`).commentedOut).toBe(2);
    const swallowed = `address,chain,label\n${A},evm,x\n"#${B},evm,x\n${B},evm,#x"\n`;
    expect(() => parseWalletCsv(swallowed)).toThrow(/Row 3: .*several lines/);
  });

  it('writes an emoji name the way ENS registers it, without U+FE0F', () => {
    const list = parseWalletCsv('address,chain\n❤️‍🔥.eth,evm\n1️⃣.eth,evm\n1⃣.eth,evm\n');
    expect(list.wallets.map((w) => w.address)).toEqual(['❤\u200d🔥.eth', '1⃣.eth']);
    expect(list.duplicatesRemoved).toBe(1);
  });

  it('refuses a value over several lines, which would swallow the wallets in between', () => {
    const A = `0x${'a'.repeat(40)}`;
    const text = `address,chain,label\n${A},evm,"x\n0x${'b'.repeat(40)},evm,\n0x${'c'.repeat(40)},evm,y"\n`;
    expect(() => parseCsv(text)).toThrow(/Row 2: .*several lines/);
  });

  it.each(['', '\n\n', '# only a comment\n', 'address,chain\n'])(
    'refuses a list without wallets: %j',
    (text) => {
      expect(() => parseCsv(text)).toThrow(/no wallet rows/);
    }
  );

  it('handles CRLF line endings', () => {
    const out = parseCsv('address,chain\r\n0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa,evm\r\n');
    expect(out).toHaveLength(1);
    expect(out[0]!.address).toBe('0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
  });

  it('throws CsvError when address column is missing', () => {
    expect(() => parseCsv('chain\nevm\n')).toThrow(CsvError);
    expect(() => parseCsv('chain\nevm\n')).toThrow(/address.*chain/);
  });

  it('throws CsvError when chain column is missing', () => {
    expect(() => parseCsv('address\n0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\n')).toThrow(
      CsvError
    );
  });

  it('throws CsvError for unsupported chain values', () => {
    // NOTE: `polygon` used to belong here. It is a supported network as of the
    // multi-EVM change, so this asserts on chains we genuinely cannot scan.
    expect(() =>
      parseCsv('address,chain\n0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa,bitcoin\n')
    ).toThrow(CsvError);
    expect(() => parseCsv('address,chain\n0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa,\n')).toThrow(
      CsvError
    );
  });

  it('reports the offending row number on bad chain', () => {
    const csv =
      'address,chain\n0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa,evm\n0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb,btc\n';
    expect(() => parseCsv(csv)).toThrow(/Row 3/);
  });

  it('throws when an address cell is empty', () => {
    expect(() => parseCsv('address,chain\n,evm\n')).toThrow(/missing address/);
  });

  it('trims whitespace from cells and headers', () => {
    const out = parseCsv(
      '  Address  , Chain , Label \n  0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa , evm , wallet1 \n'
    );
    expect(out).toMatchObject([
      { address: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', chain: 'evm', label: 'wallet1' },
    ]);
  });

  it('treats an empty label as undefined', () => {
    const out = parseCsv('address,chain,label\n0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa,evm,\n');
    expect(out[0]!.label).toBeUndefined();
  });

  // ── v0.2 additions: quoted fields + allocation columns ──

  it('handles quoted fields containing commas', () => {
    const out = parseCsv(
      'address,chain,label\n0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa,evm,"Acme, Inc."\n'
    );
    expect(out[0]!.label).toBe('Acme, Inc.');
  });

  it('handles escaped double-quotes inside a quoted field', () => {
    const out = parseCsv(
      'address,chain,label\n0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa,evm,"He said ""hello"""\n'
    );
    expect(out[0]!.label).toBe('He said "hello"');
  });

  it('parses optional allocation_usd and allocation_tokens columns', () => {
    const csv =
      'address,chain,label,allocation_usd,allocation_tokens\n0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa,evm,big,1234.56,500\n';
    const out = parseCsv(csv);
    expect(out[0]!.allocation_usd).toBeCloseTo(1234.56);
    expect(out[0]!.allocation_tokens).toBe(500);
  });

  it('leaves allocation fields undefined when columns are absent', () => {
    const out = parseCsv('address,chain\n0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa,evm\n');
    expect(out[0]!.allocation_usd).toBeUndefined();
    expect(out[0]!.allocation_tokens).toBeUndefined();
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
    const address =
      network === 'solana'
        ? 'E5eAnLzBVLBWthdTBV5jxD8Wmt5SEtdLYZViBfMHXfuR'
        : '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const out = parseCsv(`address,chain\n${address},${network}\n`);
    expect(out[0]).toMatchObject({ network, chain: space });
  });

  it('keeps `evm` as an alias for ethereum so existing CSVs still parse', () => {
    expect(
      parseCsv('address,chain\n0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa,evm\n')[0]
    ).toMatchObject({
      chain: 'evm',
      network: 'ethereum',
    });
  });

  it('is case-insensitive on the network name', () => {
    expect(
      parseCsv('address,chain\n0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa,Base\n')[0]
    ).toMatchObject({ network: 'base' });
  });

  // Non-happy: an unsupported network must be rejected, and the message must
  // name what IS supported — a bare "unsupported" sends the operator hunting.
  it.each(['bitcoin', 'litecoin', 'dogecoin', 'lightning', 'cardano', ''])(
    'rejects unsupported chain "%s"',
    (bad) => {
      expect(() =>
        parseCsv(`address,chain\n0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa,${bad}\n`)
      ).toThrow(CsvError);
    }
  );

  it('names the supported networks in the rejection message', () => {
    expect(() =>
      parseCsv('address,chain\n0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa,bitcoin\n')
    ).toThrow(/ethereum.*base.*solana/s);
  });
});

describe('parseWalletCsv, addresses and columns', () => {
  const A = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const B = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
  const SOL = 'E5eAnLzBVLBWthdTBV5jxD8Wmt5SEtdLYZViBfMHXfuR';

  it.each(['address', 'wallet', 'wallet_address', 'Wallet_Address'])(
    'accepts the header %s',
    (h) => {
      expect(parseCsv(`${h},network\n${A},base\n`)).toMatchObject([
        { address: A, network: 'base' },
      ]);
    }
  );

  it('prefers `network` over `chain`, as our own exports carry both', () => {
    const text = `address,chain,network\n${A},evm,base\n${B},evm,\n`;
    expect(parseCsv(text).map((w) => w.network)).toEqual(['base', 'ethereum']);
  });

  it.each(['vitalik.eth', 'pay.vitalik.eth', 'ñandú.eth', '👩‍🚀.eth', 'a_b-1.xyz'])(
    'accepts the name %s',
    (name) => {
      expect(parseCsv(`address,chain\n${name},evm\n`)[0]!.address).toBe(name);
    }
  );

  it.each([
    ['0xabc', 'evm'],
    [`${A}a`, 'base'],
    [SOL, 'evm'],
    [A, 'solana'],
    ['vitalik', 'evm'],
    ['a b.eth', 'evm'],
    ['x\u202e.eth', 'evm'],
    ['vita\u200dlik.eth', 'evm'],
    ['vita\u200clik.eth', 'evm'],
    ['vita\u2800lik.eth', 'evm'],
    ['vita\u034flik.eth', 'evm'],
    ['vita\ufe0flik.eth', 'evm'],
    ['vita\u{e0100}lik.eth', 'evm'],
    ['👍\u200dvita.eth', 'evm'],
    ['1\ufe0f.eth', 'evm'],
    ['=cmd.eth', 'evm'],
    ['name.sol', 'solana'],
  ])('refuses the address %j on %s, with its row', (address, chain) => {
    const text = `address,chain\n${A},evm\n${address},${chain}\n`;
    expect(() => parseCsv(text)).toThrow(/Row 3: .*not a valid/);
  });

  it('refuses a row with more cells than the header, instead of shifting its values', () => {
    const text = `address,chain,allocation_usd,label\n${A},evm,1,250.00,big\n`;
    expect(() => parseCsv(text)).toThrow(/Row 2: 5 cells.*header has 4/);
    // An unquoted label like `x,1000000,` must not set the allocation either.
    const shifted = `address,chain,label,allocation_usd\n${A},evm,x,1000000,\n`;
    expect(() => parseCsv(shifted)).toThrow(/Row 2: 5 cells/);
    expect(parseCsv(`address,chain,,\n${A},evm,,\n`)).toHaveLength(1);
  });
});

describe('parseWalletCsv, a quote that swallows rows', () => {
  const [A, B, C] = ['a', 'b', 'c'].map((x) => `0x${x.repeat(40)}`);

  it.each([
    ['in the header', `address,chain,"label\n${A},evm,x\n${B},evm,y"\n${C},evm,z\n`],
    ['in the header, with old line ends', `address,chain,"label\r${A},evm,x"\n${C},evm,z\n`],
    ['in a row, with old line ends', `address,chain,label\n${A},evm,"x\r${B},evm,y"\n`],
  ])('is refused %s', (_name, text) => {
    expect(() => parseCsv(text)).toThrow(/several lines/);
  });

  it.each([
    ['after a value', `address,chain,label,a,b\n${A},evm,x\r${B},evm,y\n`],
    ['after an empty cell', `address,chain,label,note\n${A},evm,\r${B},evm\n`],
    ['after the header', `address,chain,label,\r${A},evm\n${B},evm\n`],
    ['everywhere, as old spreadsheets write', `address,chain,label\r${A},evm,x\r${B},evm,y\r`],
  ])('reads a lone carriage return %s as the end of the line', (_name, text) => {
    expect(parseCsv(text).map((w) => w.address)).toEqual([A, B]);
  });
});

describe('parseWalletCsv, tab-separated lists', () => {
  const A = `0x${'a'.repeat(40)}`;

  it('reads what a spreadsheet puts on the clipboard, empty cells and commas included', () => {
    const text = `address\tchain\tlabel\tallocation_usd\r\n${A}\tbase\tSmith, J; Jr\t1250.5\r\n${A}\tevm\t\t\r\n\t\t\t\r\n`;
    expect(parseCsv(text)).toMatchObject([
      { address: A, network: 'base', label: 'Smith, J; Jr', allocation_usd: 1250.5 },
      { address: A, network: 'ethereum' },
    ]);
  });

  it('keeps a tab inside a comma list as part of the value', () => {
    expect(parseCsv(`address,chain,label\t\n${A},evm,x\n`)).toMatchObject([{ label: 'x' }]);
  });

  it('refuses a comma in an amount, which can be a decimal mark there', () => {
    expect(() => parseCsv(`address\tchain\tallocation_usd\n${A}\tevm\t1,250\n`)).toThrow(
      /cannot read allocation_usd/
    );
  });
});

describe('parseWalletCsv, allocations', () => {
  const read = (cell: string, delimiter = ',') =>
    parseCsv(
      `address${delimiter}chain${delimiter}allocation_usd\n0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa${delimiter}evm${delimiter}${cell}\n`
    )[0]!.allocation_usd;

  it.each([
    ['"$1,250.00"', 1250],
    ['"1,234,567.5"', 1234567.5],
    ['$ 40', 40],
    ['0', 0],
    ['1.5E+6', 1500000],
    ['1.5E-7', 0.00000015],
    ['.5', 0.5],
    ['5.', 5],
    ['+5', 5],
    ['', undefined],
  ])('reads %s', (cell, expected) => {
    expect(read(cell)).toBe(expected);
  });

  it.each([
    'n/a',
    '-5',
    '"1.250,00"',
    '"1,25"',
    '12 USD',
    'NaN',
    'Infinity',
    '0x10',
    '1e999',
    '9'.repeat(400),
  ])('refuses %s with its row, instead of dropping it', (cell) => {
    expect(() => read(cell)).toThrow(/Row 2: cannot read allocation_usd/);
  });

  it('does not guess what a comma means in a semicolon file', () => {
    expect(read('1250.5', ';')).toBe(1250.5);
    expect(() => read('1,250', ';')).toThrow(/cannot read allocation_usd/);
  });
});

describe('duplicates', () => {
  const A = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const row = (address: string, network: string, label = '', usd = '') =>
    `${address},${network},${label},${usd}`;
  const list = (...rows: string[]) =>
    parseWalletCsv(`address,network,label,allocation_usd\n${rows.join('\n')}\n`);

  it('keeps one row per wallet and network, whatever the letter case', () => {
    const upper = `0x${'A'.repeat(40)}`;
    const out = list(
      row(A, 'base'),
      row(upper, 'base', 'first', '10'),
      row(A, 'base', 'second', '10')
    );
    expect(out.duplicatesRemoved).toBe(2);
    expect(out.wallets).toMatchObject([{ address: A, label: 'first', allocation_usd: 10 }]);
  });

  it('keeps the same address on two networks', () => {
    const out = list(row(A, 'base'), row(A, 'ethereum'));
    expect(out).toMatchObject({
      duplicatesRemoved: 0,
      wallets: [{ network: 'base' }, { network: 'ethereum' }],
    });
  });

  it('refuses two different allocations for one wallet, and names both rows', () => {
    expect(() => list(row(A, 'base', 'x', '10'), row(A, 'base', 'y', '20'))).toThrow(
      /Rows 2 and 3: .*allocation_usd \(10 and 20\)/
    );
  });

  it('merges a name with the address behind it, and lists the address', () => {
    const w = (address: string, extra = {}) => ({
      address,
      chain: 'evm' as const,
      network: 'base' as const,
      probe: { resolvedAddress: A },
      ...extra,
    });
    expect(mergeResolved([w('a.eth'), w(A, { label: 'l' })])).toMatchObject([
      { address: A, label: 'l' },
    ]);
    // A name can move to another owner after the scan. The address cannot.
    const literal = mergeResolved([w('a.eth', { label: 'l' }), w(A)]);
    expect(literal).toMatchObject([{ address: A, label: 'l' }]);
    // Someone else can point a name at this address, but not relabel it.
    const claimed = mergeResolved([w('evil.eth', { label: 'friend' }), w(A, { label: 'mine' })]);
    expect(claimed).toMatchObject([{ address: A, label: 'mine' }]);
    expect(mergeResolved([w('a.eth'), w('b.eth')])).toMatchObject([{ address: 'a.eth' }]);
    expect(mergeResolved([w('a.eth'), { ...w(A), network: 'ethereum' as const }])).toHaveLength(2);
    expect(() =>
      mergeResolved([w('a.eth', { allocation_usd: 1 }), w(A, { allocation_usd: 2 })])
    ).toThrow(/a\.eth and 0xaaaa/);
  });
});

describe('chain and network together', () => {
  const A = `0x${'a'.repeat(40)}`;
  const net = (chain: string, network: string) =>
    parseCsv(`address,chain,network\n${A},${chain},${network}\n`)[0]!.network;

  it.each([
    ['base', 'evm', 'base'],
    ['evm', 'base', 'base'],
    ['base', '', 'base'],
    ['', 'base', 'base'],
    ['base', 'base', 'base'],
    ['base', 'mainnet', 'base'],
    ['evm', 'mainnet', 'ethereum'],
    ['evm', '', 'ethereum'],
  ])('chain=%s and network=%s is %s', (chain, network, expected) => {
    expect(net(chain, network)).toBe(expected);
  });

  it.each([
    ['base', 'ethereum'],
    ['evm', 'solana'],
    ['solana', 'evm'],
  ])('chain=%s and network=%s disagree', (chain, network) => {
    expect(() => net(chain, network)).toThrow(/Row 2: .*disagree/);
  });

  it.each([
    ['evm', 'zksync'],
    ['ethereum', 'bnb'],
    ['l2', 'base'],
    ['', 'mainnet'],
    ['', ''],
  ])('chain=%j and network=%j name no network we read', (chain, network) => {
    expect(() => net(chain, network)).toThrow(/Row 2: unsupported chain/);
  });
});

describe('lists as people send them', () => {
  const A = `0x${'a'.repeat(40)}`;

  it('skips the empty rows Excel leaves at the end', () => {
    expect(parseWalletCsv(`address,chain,label\n${A},evm,x\n,,\n,,\n`)).toMatchObject({
      wallets: [{ label: 'x' }],
      duplicatesRemoved: 0,
    });
  });

  it('reads quoted headers with spaces around them', () => {
    expect(parseCsv(`"address "," Chain"\n${A},evm\n`)).toHaveLength(1);
  });

  it.each([
    '🏴‍☠️.eth',
    '👍🏽.eth',
    '🇨🇭.eth',
    '1️⃣.eth',
    '*️⃣.eth',
    'a#️⃣.eth',
    '❤️‍🔥.eth',
    '👩🏽‍🚀.eth',
    '$money.eth',
    'o’neil.eth',
    '0xdesigner.eth',
  ])('accepts the name %s', (name) => {
    expect(parseCsv(`address,chain\n${name},evm\n`)[0]!.address).toBe(
      name.replaceAll('\ufe0f', '')
    );
  });
});
