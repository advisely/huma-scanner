// Feedback CLI: append-only file format, parse round-trip, corpus merging.

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { exportFeedbackTemplate } from './exports.js';
import { appendFeedback, loadFeedback, parseFeedbackCsv, runFeedback } from './feedback.js';
import type { ScoredWallet } from './score-and-sign.js';
import { CsvError } from './text.js';

let tmp: string;
let originalCwd: string;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'huma-feedback-test-'));
  originalCwd = process.cwd();
  process.chdir(tmp);
});

afterEach(() => {
  process.chdir(originalCwd);
  rmSync(tmp, { recursive: true, force: true });
});

describe('appendFeedback', () => {
  it('creates the file with header on first append', () => {
    const file = join(tmp, 'data', 'feedback.csv');
    require('node:fs').mkdirSync(join(tmp, 'data'));
    appendFeedback(file, [
      {
        address: '0xABCDEF',
        chain: 'evm',
        outcome: 'sybil',
        source: 'pilot-1',
        confidence: 0.95,
        notes: 'flagged in post-mortem',
      },
    ]);
    const content = readFileSync(file, 'utf8');
    expect(content).toMatch(/^timestamp,address,chain,outcome,source,confidence,notes\n/);
    expect(content).toMatch(/0xabcdef,evm,sybil,pilot-1,0.95/);
  });

  it('lowercases EVM addresses but preserves Solana case', () => {
    const file = join(tmp, 'f.csv');
    const [evm] = appendFeedback(file, [
      {
        address: '0xMixedCase',
        chain: 'evm',
        outcome: 'sybil',
        source: 's',
        confidence: 0.9,
        notes: '',
      },
    ]);
    const [sol] = appendFeedback(file, [
      {
        address: 'SolanaABC123',
        chain: 'solana',
        outcome: 'legitimate',
        source: 's',
        confidence: 0.9,
        notes: '',
      },
    ]);
    expect(evm!.address).toBe('0xmixedcase');
    expect(sol!.address).toBe('SolanaABC123');
  });

  it('stores text that looks like a formula or spans lines, and reads it back as typed', () => {
    const file = join(tmp, 'f.csv');
    const typed = { source: '=1+1', notes: 'one, "two"\nthree' };
    appendFeedback(file, [
      {
        address: '0xabc',
        chain: 'evm',
        outcome: 'sybil',
        confidence: 0.9,
        ...typed,
      },
    ]);
    const text = readFileSync(file, 'utf8');
    expect(text).toContain(",'=1+1,");
    expect(parseFeedbackCsv(text).entries).toMatchObject([{ address: '0xabc', ...typed }]);
  });

  it('refuses a comment that swallows the rows below it', () => {
    const text = 'address,chain,outcome\n#,"x\n0xabc,evm,sybil\n"\n';
    expect(() => parseFeedbackCsv(text)).toThrow(/Row 2/);
  });

  it('fails when the log cannot be read, instead of scoring without it', () => {
    const file = join(tmp, 'f.csv');
    writeFileSync(file, 'timestamp,address,notes\n1,0xabc,"Bob" said so\n');
    expect(() => loadFeedback(file)).toThrow(CsvError);
    expect(() => loadFeedback(file)).toThrow(/f\.csv.*Row 2/);
  });

  it('escapes CSV special characters in notes and source', () => {
    const file = join(tmp, 'f.csv');
    appendFeedback(file, [
      {
        address: '0xabc',
        chain: 'evm',
        outcome: 'sybil',
        source: 'src,with,commas',
        confidence: 0.9,
        notes: 'has "quotes" inside',
      },
    ]);
    const content = readFileSync(file, 'utf8');
    expect(content).toMatch(/"src,with,commas"/);
    expect(content).toMatch(/"has ""quotes"" inside"/);
  });

  it('append-only: a second call adds a row without rewriting the first', () => {
    const file = join(tmp, 'f.csv');
    appendFeedback(file, [
      {
        address: '0x1',
        chain: 'evm',
        outcome: 'sybil',
        source: 's',
        confidence: 0.9,
        notes: 'first',
      },
    ]);
    appendFeedback(file, [
      {
        address: '0x2',
        chain: 'evm',
        outcome: 'legitimate',
        source: 's',
        confidence: 0.9,
        notes: 'second',
      },
    ]);
    const lines = readFileSync(file, 'utf8').trim().split('\n');
    expect(lines).toHaveLength(3); // header + 2 rows
    expect(lines[1]).toMatch(/0x1.*first/);
    expect(lines[2]).toMatch(/0x2.*second/);
  });
});

describe('parseFeedbackCsv, a quote that swallows outcomes', () => {
  const A = `0x${'a'.repeat(40)}`;

  it.each([
    ['in the header', `address,chain,outcome,"notes\n${A},evm,sybil,x"\n`],
    ['in a row, with old line ends', `address,chain,outcome,notes\n${A},evm,sybil,"x\r${A}"\n`],
  ])('is refused %s', (_name, text) => {
    const given = { chain: 'evm', source: 's', confidence: 1, notes: '' } as const;
    expect(() => parseFeedbackCsv(text, given)).toThrow(/several lines/);
  });

  it('reads the row after a lone carriage return, also in the log', () => {
    const text = `address,chain,outcome,notes\n${A},evm,sybil,\r0x${'b'.repeat(40)},evm,sybil\n`;
    expect(parseFeedbackCsv(text).entries).toHaveLength(2);
  });
});

describe('parseFeedbackCsv', () => {
  it('round-trips an entry', () => {
    const file = join(tmp, 'f.csv');
    appendFeedback(file, [
      {
        address: '0xabc',
        chain: 'evm',
        outcome: 'sybil',
        source: 'pilot-1',
        confidence: 0.95,
        notes: 'n',
      },
    ]);
    const { entries } = parseFeedbackCsv(readFileSync(file, 'utf8'));
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      address: '0xabc',
      chain: 'evm',
      outcome: 'sybil',
      source: 'pilot-1',
      confidence: 0.95,
    });
  });

  it.each([
    ['0xdef,tron,sybil,s,0.9', /Row 2: .*chain "tron"/],
    ['0xdef,evm,maybe,s,0.9', /Row 2: .*outcome "maybe"/],
    [',evm,sybil,s,0.9', /Row 2: .*address/],
    ['0xdef,evm,sybil,s,90%', /Row 2: .*confidence "90%"/],
    ['0xdef,evm,sybil,s,1.5', /Row 2: .*confidence/],
    // A label that weighs nothing would only push out one that does.
    ['0xdef,evm,sybil,s,0', /Row 2: .*confidence/],
    ['0xdef,evm,sybil,s,0.004', /Row 2: .*confidence/],
  ])('names the row and the reason for %s', (row, message) => {
    const csv = `address,chain,outcome,source,confidence\n${row}\n`;
    const given = { source: 's', confidence: 0.5, notes: '' };
    expect(() => parseFeedbackCsv(csv, given)).toThrow(message);
  });

  it.each([
    ['sybil', 'sybil'],
    ['bot_confirmed', 'sybil'],
    ['spam_account', 'sybil'],
    ['Ban_Evaded', 'sybil'],
    ['legitimate', 'legitimate'],
    ['human_confirmed', 'legitimate'],
  ])('reads the outcome %s as %s', (written, outcome) => {
    const { entries } = parseFeedbackCsv(`address,chain,outcome\n0xa,evm,${written}\n`);
    expect(entries).toMatchObject([{ address: '0xa', outcome }]);
  });

  it('counts the rows without an outcome', () => {
    const csv = 'address,chain,outcome\n0xa,evm,\n0xb,evm,unknown\n0xc,base,sybil\n';
    expect(parseFeedbackCsv(csv)).toMatchObject({
      entries: [{ address: '0xc', chain: 'evm' }],
      open: 2,
    });
  });

  it('reads outcome_confidence and context, and fills what a row leaves out', () => {
    const csv =
      'address,chain,outcome,outcome_confidence,context,notes\n' +
      '0xa,evm,sybil,0.2,kyc,same passport\n3Fxz,,sybil,,,\n';
    const given = { chain: 'solana', source: 'pilot-1', confidence: 0.6, notes: 'n' } as const;
    expect(parseFeedbackCsv(csv, given).entries).toMatchObject([
      { chain: 'evm', confidence: 0.2, source: 'pilot-1', notes: 'kyc: same passport' },
      { chain: 'solana', confidence: 0.6, source: 'pilot-1', notes: 'n' },
    ]);
  });

  it('throws when required columns are missing', () => {
    expect(() => parseFeedbackCsv('address,chain\n0xabc,evm\n')).toThrow(/outcome/);
  });
});

describe('loadFeedback', () => {
  it('returns [] when no file exists', () => {
    expect(loadFeedback()).toEqual([]);
  });

  it('reads from cwd/data/feedback.csv when present', () => {
    const file = join(tmp, 'data', 'feedback.csv');
    require('node:fs').mkdirSync(join(tmp, 'data'));
    appendFeedback(file, [
      {
        address: '0xabc',
        chain: 'evm',
        outcome: 'sybil',
        source: 's',
        confidence: 0.9,
        notes: '',
      },
    ]);
    const entries = loadFeedback();
    expect(entries).toHaveLength(1);
  });
});

describe('runFeedback CLI', () => {
  it('writes a single entry to ./data/feedback.csv', async () => {
    const exit = await runFeedback([
      '0xabc=sybil',
      '--source=pilot-1',
      '--confidence=0.95',
      '--notes=flagged',
    ]);
    expect(exit).toBe(0);
    const file = join(tmp, 'data', 'feedback.csv');
    expect(existsSync(file)).toBe(true);
    const content = readFileSync(file, 'utf8');
    expect(content).toMatch(/0xabc,evm,sybil,pilot-1,0.95,flagged/);
  });

  it('rejects bad outcome', async () => {
    expect(await runFeedback(['0xabc=maybe'])).toBe(2);
  });

  it('rejects out-of-range confidence', async () => {
    expect(await runFeedback(['0xabc=sybil', '--confidence=2.5'])).toBe(2);
  });

  it('rejects missing argument', async () => {
    expect(await runFeedback([])).toBe(2);
  });

  it('rejects malformed argument', async () => {
    expect(await runFeedback(['0xabc'])).toBe(2);
  });

  it('bulk-imports from --file', async () => {
    const inFile = join(tmp, 'outcomes.csv');
    require('node:fs').writeFileSync(
      inFile,
      'timestamp,address,chain,outcome,source,confidence,notes\n' +
        ',0x1,evm,sybil,p,0.9,\n' +
        ',0x2,evm,legitimate,p,0.9,\n'
    );
    const exit = await runFeedback([`--file=${inFile}`]);
    expect(exit).toBe(0);
    const out = readFileSync(join(tmp, 'data', 'feedback.csv'), 'utf8');
    expect(out.split('\n').filter((l) => l.includes('evm,'))).toHaveLength(2);
  });

  const log = () => join(tmp, 'data', 'feedback.csv');
  const file = (text: string) => {
    writeFileSync(join(tmp, 'in.csv'), text);
    return '--file=in.csv';
  };

  it('imports the template the scanner writes, with values that hold =', async () => {
    const wallet = { address: '0xa', chain: 'evm', score: 40, recommended_action: 'exclude' };
    const template = exportFeedbackTemplate([
      wallet,
      { ...wallet, address: 'x.eth', resolved_address: '0xbehind' },
      { ...wallet, address: '0xc', score: 100, recommended_action: 'accept' },
    ] as ScoredWallet[]);
    const filled = template
      .replace('0xa,evm,40,exclude,,', '0xa,evm,40,exclude,bot_confirmed,0.9')
      .replace('0xbehind,evm,40,exclude,,', '0xbehind,evm,40,exclude,human_confirmed,')
      .replace('0xc,evm,100,accept,,', '0xc,evm,100,accept,ban_evaded,1');
    expect(await runFeedback([file(filled), '--source', 'https://x.test/?id=7'])).toBe(0);
    expect(loadFeedback()).toMatchObject([
      { address: '0xa', outcome: 'sybil', confidence: 0.9, source: 'https://x.test/?id=7' },
      { address: '0xbehind', outcome: 'legitimate', confidence: 0.85 },
      { address: '0xc', outcome: 'sybil', confidence: 1 },
    ]);
  });

  it.each([
    ['no row has an outcome', 'address,chain,outcome\n0xa,evm,\n'],
    ['one row cannot be read', 'address,chain,outcome\n0xa,evm,sybil\n0xb,evm,maybe\n'],
    [
      'an open quote swallows a row',
      'address,chain,outcome,notes\n0xa,evm,sybil,"x\n0xb,evm,sybil,y"\n',
    ],
    ['a row holds a name', 'address,chain,outcome\n0xa,evm,sybil\nx.eth,evm,sybil\n'],
    ['the file is empty', ''],
  ])('exits 2 and records nothing when %s', async (_, text) => {
    expect(await runFeedback([file(text)])).toBe(2);
    expect(existsSync(log())).toBe(false);
  });

  it.each([
    ['an unknown flag', ['0xa=sybil', '--confidance=0.5']],
    ['a chain it does not know', ['0xa=sybil', '--chain=tron']],
    ['two outcomes', ['0xa=sybil', '0xb=sybil']],
    ['an outcome next to a file', ['0xa=sybil', '--file=in.csv']],
    ['a name, which no scan would match', ['x.eth=sybil']],
  ])('exits 2 and records nothing on %s', async (_, args) => {
    file('address,chain,outcome\n0xc,evm,sybil\n');
    expect(await runFeedback(args)).toBe(2);
    expect(existsSync(log())).toBe(false);
  });

  const LOG_HEADER = 'timestamp,address,chain,outcome,source,confidence,notes';
  const writeLog = (...rows: string[]) => {
    mkdirSync(join(tmp, 'data'), { recursive: true });
    writeFileSync(log(), [LOG_HEADER, ...rows].join('\n'));
  };

  it('still reads a log of 0.7.0, which took any number as confidence', () => {
    writeLog('t,0xa,evm,sybil,s,95.00,', 't,0xb,evm,sybil,s,-5.00,', 't,0xc,evm,sybil,s,Infinity,');
    expect(loadFeedback().map((e) => e.confidence)).toEqual([1, 0, 1]);
  });

  it('starts a new row when the log does not end with a line break', async () => {
    writeLog('t,0xa,evm,sybil,s,0.90,');
    expect(await runFeedback(['0xb=sybil'])).toBe(0);
    expect(loadFeedback().map((e) => e.address)).toEqual(['0xa', '0xb']);
  });

  it('does not add to a log that cannot be read', async () => {
    writeLog('t,0xa,evm,sybil,s,0.90,"open');
    const before = readFileSync(log(), 'utf8');
    expect(await runFeedback(['0xb=sybil'])).toBe(2);
    expect(readFileSync(log(), 'utf8')).toBe(before);
  });

  it('adds to ./feedback.csv when that is the log the scans read', async () => {
    writeFileSync(join(tmp, 'feedback.csv'), `${LOG_HEADER}\nt,0xa,evm,sybil,s,0.90,\n`);
    expect(await runFeedback(['0xb=sybil'])).toBe(0);
    expect(loadFeedback().map((e) => e.address)).toEqual(['0xa', '0xb']);
  });

  it.each([
    ['a name', 'x.eth,evm,sybil,'],
    ['an address with an invisible character', '0x\u200bb,evm,sybil,'],
    ['an address with a colour code', '0x\u001b[31mb,evm,sybil,'],
    ['a note with a comma and no quotes', '0xb,evm,sybil,one, two'],
  ])('names the row of %s', async (_, row) => {
    const text = `address,chain,outcome,notes\n0xa,evm,sybil,\n${row}\n`;
    const given = { source: 's', confidence: 0.5, notes: '' };
    expect(() => parseFeedbackCsv(text, given)).toThrow(/^Row 3: /);
    expect(await runFeedback([file(text)])).toBe(2);
    expect(existsSync(log())).toBe(false);
  });

  it('exits 1 when --file is a folder', async () => {
    expect(await runFeedback([`--file=${tmp}`])).toBe(1);
  });

  it('keeps control characters of an imported file out of the log', async () => {
    const text = 'address,chain,outcome,notes\n0xa,evm,sybil,a\u001b[2Jb\n';
    expect(await runFeedback([file(text)])).toBe(0);
    expect(readFileSync(log(), 'utf8')).not.toContain('\u001b');
  });

  it.each([
    [
      'semicolons',
      'timestamp;address;chain;outcome;source;confidence;notes\nt;0xa;evm;sybil;s;0.9;\n',
    ],
    ['other columns', 'address,chain,outcome\n0xa,evm,sybil\n'],
    ['columns in another order', 'timestamp,address,chain,outcome,confidence,source,notes\n'],
  ])('refuses to add to a log with %s, where the new row would be misread', async (_, text) => {
    mkdirSync(join(tmp, 'data'));
    writeFileSync(log(), text);
    expect(await runFeedback(['0xb=sybil'])).toBe(2);
    expect(readFileSync(log(), 'utf8')).toBe(text);
  });

  it('starts the log in a file that holds only blank lines', async () => {
    mkdirSync(join(tmp, 'data'));
    writeFileSync(log(), '\n');
    expect(await runFeedback(['0xb=sybil'])).toBe(0);
    expect(loadFeedback().map((e) => e.address)).toEqual(['0xb']);
  });

  it('does not import the log into itself', async () => {
    const path = join(tmp, 'feedback.csv');
    writeFileSync(path, `${LOG_HEADER}\nt,0xa,evm,sybil,s,0.90,\n`);
    expect(await runFeedback(['--file=feedback.csv'])).toBe(2);
    expect(loadFeedback()).toHaveLength(1);
  });

  it('exits 1 when --out is a folder', async () => {
    expect(await runFeedback(['0xb=sybil', `--out=${tmp}`])).toBe(1);
  });

  it.each([[['0xb=sybil', '--chain=solana']], [['3FxzajXw1w5FVWeL2HFv5fHSJzsL7FdVwY=sybil']]])(
    'refuses an address of the other chain, which would never match: %s',
    async (args) => {
      expect(await runFeedback(args)).toBe(2);
      expect(existsSync(log())).toBe(false);
    }
  );
});
