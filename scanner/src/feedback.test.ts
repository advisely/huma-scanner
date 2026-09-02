// Feedback CLI: append-only file format, parse round-trip, corpus merging.

import { existsSync, readFileSync, rmSync } from 'node:fs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { appendFeedback, loadFeedback, parseFeedbackCsv, runFeedback } from './feedback.js';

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
    appendFeedback(file, {
      address: '0xABCDEF',
      chain: 'evm',
      outcome: 'sybil',
      source: 'pilot-1',
      confidence: 0.95,
      notes: 'flagged in post-mortem',
    });
    const content = readFileSync(file, 'utf8');
    expect(content).toMatch(/^timestamp,address,chain,outcome,source,confidence,notes\n/);
    expect(content).toMatch(/0xabcdef,evm,sybil,pilot-1,0.95/);
  });

  it('lowercases EVM addresses but preserves Solana case', () => {
    const file = join(tmp, 'f.csv');
    const evm = appendFeedback(file, {
      address: '0xMixedCase',
      chain: 'evm',
      outcome: 'sybil',
      source: 's',
      confidence: 0.9,
      notes: '',
    });
    const sol = appendFeedback(file, {
      address: 'SolanaABC123',
      chain: 'solana',
      outcome: 'legitimate',
      source: 's',
      confidence: 0.9,
      notes: '',
    });
    expect(evm.address).toBe('0xmixedcase');
    expect(sol.address).toBe('SolanaABC123');
  });

  it('escapes CSV special characters in notes and source', () => {
    const file = join(tmp, 'f.csv');
    appendFeedback(file, {
      address: '0xabc',
      chain: 'evm',
      outcome: 'sybil',
      source: 'src,with,commas',
      confidence: 0.9,
      notes: 'has "quotes" inside',
    });
    const content = readFileSync(file, 'utf8');
    expect(content).toMatch(/"src,with,commas"/);
    expect(content).toMatch(/"has ""quotes"" inside"/);
  });

  it('append-only: a second call adds a row without rewriting the first', () => {
    const file = join(tmp, 'f.csv');
    appendFeedback(file, {
      address: '0x1',
      chain: 'evm',
      outcome: 'sybil',
      source: 's',
      confidence: 0.9,
      notes: 'first',
    });
    appendFeedback(file, {
      address: '0x2',
      chain: 'evm',
      outcome: 'legitimate',
      source: 's',
      confidence: 0.9,
      notes: 'second',
    });
    const lines = readFileSync(file, 'utf8').trim().split('\n');
    expect(lines).toHaveLength(3); // header + 2 rows
    expect(lines[1]).toMatch(/0x1.*first/);
    expect(lines[2]).toMatch(/0x2.*second/);
  });
});

describe('parseFeedbackCsv', () => {
  it('round-trips an entry', () => {
    const file = join(tmp, 'f.csv');
    appendFeedback(file, {
      address: '0xabc',
      chain: 'evm',
      outcome: 'sybil',
      source: 'pilot-1',
      confidence: 0.95,
      notes: 'n',
    });
    const entries = parseFeedbackCsv(readFileSync(file, 'utf8'));
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      address: '0xabc',
      chain: 'evm',
      outcome: 'sybil',
      source: 'pilot-1',
      confidence: 0.95,
    });
  });

  it('skips malformed rows rather than throwing', () => {
    const csv =
      'timestamp,address,chain,outcome,source,confidence,notes\n' +
      ',0xabc,evm,sybil,s,0.9,\n' + // valid
      ',0xdef,polygon,sybil,s,0.9,\n' + // bad chain — skip
      ',0xghi,evm,maybe,s,0.9,\n' + // bad outcome — skip
      ',,evm,sybil,s,0.9,\n'; // missing address — skip
    const entries = parseFeedbackCsv(csv);
    expect(entries).toHaveLength(1);
    expect(entries[0]!.address).toBe('0xabc');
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
    appendFeedback(file, {
      address: '0xabc',
      chain: 'evm',
      outcome: 'sybil',
      source: 's',
      confidence: 0.9,
      notes: '',
    });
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
});
