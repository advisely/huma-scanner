// Runs the real CLI in a child process against a fake RPC. What an operator can
// see is asserted: exit code, files on disk, and what the terminal said.

import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getPublicKeyAsync } from '@noble/ed25519';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type SignedReport, verifyReport } from './score-and-sign.js';

// Each test starts the CLI, some several times, which takes long on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const SRC = fileURLToPath(new URL('.', import.meta.url));
const TSX = import.meta.resolve('tsx');
const KEY = randomBytes(32);
const addr = (first: string) => `0x${first.padEnd(40, 'a')}`;
const csv = (...firsts: string[]) =>
  `address,chain,label\n${firsts.map((f) => `${addr(f)},base,w-${f}`).join('\n')}\n`;

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'huma-cli-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const path = (name: string) => join(dir, name);
const read = (name: string) => readFileSync(path(name), 'utf8');

const scan = (args: string[], env?: Record<string, string>) => huma(['scan', ...args], env);

function huma(args: string[], env: Record<string, string> = {}) {
  return new Promise<{ code: number; stdout: string; stderr: string }>((done) => {
    const child = execFile(
      process.execPath,
      [
        '--import',
        TSX,
        '--import',
        join(SRC, 'testing/fake-rpc.mjs'),
        resolve(SRC, 'scan.ts'),
        ...args,
      ],
      {
        cwd: dir,
        env: {
          PATH: process.env.PATH,
          ALCHEMY_API_KEY: 'fake-key',
          HELIUS_API_KEY: 'fake-key',
          HUMA_SIGNING_PRIVATE_KEY_B64: KEY.toString('base64'),
          HUMA_PUBLIC_KEY_ID: 'test_key',
          ...env,
        },
      },
      (err, stdout, stderr) =>
        done({ code: err ? (typeof err.code === 'number' ? err.code : -1) : 0, stdout, stderr })
    );
    child.stdin?.end(); // nobody is there to answer a question
  });
}

describe('huma scan', () => {
  it('signs the cuts it used, and every output states them', async () => {
    writeFileSync(path('w.csv'), csv('11', '12', '21'));
    const run = await scan(['w.csv', '--out=r', '--thresholds=35:65.5']);
    expect(run.code).toBe(0);
    const report = JSON.parse(read('r.json')) as SignedReport;
    expect(report.thresholds).toEqual({ high: 35, clean: 65.5 });
    const publicKey = Buffer.from(await getPublicKeyAsync(new Uint8Array(KEY))).toString('base64');
    expect(await verifyReport(report, publicKey)).toBe(true);
    const forged = { ...report, thresholds: { high: 0, clean: 0 } };
    expect(await verifyReport(forged, publicKey)).toBe(false);
    for (const text of [read('r.md'), read('r.html'), run.stderr]) {
      expect(text).toContain('score below 35');
      expect(text).toContain('score 65.5 or more');
    }
  });
});

describe('huma scan, complete', () => {
  it('writes a report that verifies from disk, and leaves no state or dropped list', async () => {
    writeFileSync(path('w.csv'), csv('11', '12', '21'));
    writeFileSync(path('r.dropped.csv'), 'left over from an earlier run\n');
    const run = await scan(['w.csv', '--out=r']);
    expect(run.code).toBe(0);
    const report = JSON.parse(read('r.json')) as SignedReport;
    expect(report).toMatchObject({ cohort_size: 3, thresholds: { high: 60, clean: 80 } });
    expect(report.partial).toBeUndefined();
    const publicKey = Buffer.from(await getPublicKeyAsync(new Uint8Array(KEY))).toString('base64');
    expect(await verifyReport(report, publicKey)).toBe(true);
    expect(readdirSync(dir).filter((f) => /state|dropped/.test(f))).toEqual([]);
  });
});

describe('huma scan, incomplete', () => {
  it('exits 3 without a report, lists the dropped wallet, and resumes to a full report', async () => {
    writeFileSync(path('w.csv'), csv('11', '12', '21'));
    const stopped = await scan(['w.csv', '--out=r'], { FAKE_FAIL: addr('12') });
    expect(stopped.code).toBe(3);
    expect(readdirSync(dir).sort()).toEqual(['r.dropped.csv', 'r.scan-state.ndjson', 'w.csv']);
    const [header, ...rows] = read('r.dropped.csv').trim().split('\n');
    expect(header).toBe('address,network,label,reason');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatch(new RegExp(`^${addr('12')},base,w-12,.*HTTP 400`));
    expect(stopped.stderr).toContain('huma scan w.csv --out=r');
    expect(stopped.stderr).toContain('--allow-partial');

    const resumed = await scan(['w.csv', '--out=r']);
    expect(resumed.code).toBe(0);
    expect(resumed.stderr).toContain('Probing 1 remaining wallet');
    expect((JSON.parse(read('r.json')) as SignedReport).cohort_size).toBe(3);
    expect(existsSync(path('r.dropped.csv'))).toBe(false);
  });

  it('--allow-partial signs what was read, says so, and keeps the state', async () => {
    writeFileSync(path('w.csv'), csv('11', '12', '21'));
    const run = await scan(['w.csv', '--out=r', '--allow-partial'], { FAKE_FAIL: addr('12') });
    expect(run.code).toBe(0);
    expect(JSON.parse(read('r.json'))).toMatchObject({
      cohort_size: 2,
      partial: true,
      dropped_wallets: 1,
      input_size: 3,
    });
    expect(read('r.md')).toContain('1 of 3 wallets');
    expect(read('r.dropped.csv')).toContain(addr('12'));
    expect(existsSync(path('r.scan-state.ndjson'))).toBe(true);
  });

  it.each(['403', '429', 'network'])(
    'stops after 5 wallets in a row fail with %s, and does not blame the rest',
    async (FAKE_STATUS) => {
      const good = ['11', '12'];
      const bad = ['21', '22', '23', '24', '25'];
      const untried = ['26', '27'];
      writeFileSync(path('w.csv'), csv(...good, ...bad, ...untried));
      const run = await scan(['w.csv', '--out=r'], { FAKE_FAIL: '0x2', FAKE_STATUS });
      expect(run.code).toBe(3);
      const rows = read('r.dropped.csv').trim().split('\n').slice(1);
      expect(rows.map((r) => r.includes('not tried'))).toEqual([
        ...bad.map(() => false),
        ...untried.map(() => true),
      ]);
      expect(run.stderr).toContain('2 were not tried');
    }
  );

  it('does not stop early when wallets fail one by one for their own reasons', async () => {
    const bad = ['21', '22', '23', '24', '25', '26'];
    writeFileSync(path('w.csv'), csv(...bad, '11'));
    const run = await scan(['w.csv', '--out=r', '--allow-partial'], { FAKE_FAIL: '0x2' });
    expect(run.code).toBe(0);
    expect(JSON.parse(read('r.json'))).toMatchObject({ cohort_size: 1, dropped_wallets: 6 });
  });

  it('--quiet prints no path on stdout, so a pipeline cannot pick up a missing report', async () => {
    writeFileSync(path('w.csv'), csv('11', '12'));
    const run = await scan(['w.csv', '--out=r', '--quiet'], { FAKE_FAIL: addr('12') });
    expect(run).toMatchObject({ code: 3, stdout: '' });
    expect(run.stderr).toContain('1 of 2 wallets');
  });

  it('warns that a report from an earlier run is still there', async () => {
    writeFileSync(path('w.csv'), csv('11', '12'));
    writeFileSync(path('r.json'), '{}');
    const run = await scan(['w.csv', '--out=r'], { FAKE_FAIL: addr('12') });
    expect(run.stderr).toMatch(/r\.json.*earlier run/);
  });

  it('exits 3 with the reason when no wallet could be read, even with --allow-partial', async () => {
    writeFileSync(path('w.csv'), csv('11', '12'));
    const env = { FAKE_FAIL: '0x1', FAKE_STATUS: '403' };
    const run = await scan(['w.csv', '--out=r', '--allow-partial'], env);
    expect(run.code).toBe(3);
    expect(run.stderr).toContain('HTTP 403');
    expect(read('r.dropped.csv').trim().split('\n')).toHaveLength(3);
    expect(existsSync(path('r.json'))).toBe(false);
  });

  it('gets past wallets that always fail, one resume at a time', async () => {
    const bad = ['21', '22', '23', '24', '25'];
    writeFileSync(path('w.csv'), csv('11', ...bad, '12', '13'));
    const env = { FAKE_FAIL: '0x2', FAKE_STATUS: '403' };
    expect((await scan(['w.csv', '--out=r'], env)).stderr).toContain('2 were not tried');
    const again = await scan(['w.csv', '--out=r', '--allow-partial'], env);
    expect(again.code).toBe(0);
    expect(JSON.parse(read('r.json'))).toMatchObject({ cohort_size: 3, dropped_wallets: 5 });
  });

  it('gives up on one network without giving up on the others', async () => {
    const bad = ['21', '22', '23', '24', '25', '26'].map((n) => `${addr(n)},base`);
    writeFileSync(path('w.csv'), `address,chain\n${bad.join('\n')}\n${addr('11')},ethereum\n`);
    const run = await scan(['w.csv', '--out=r', '--allow-partial'], {
      FAKE_FAIL: '0x2',
      FAKE_STATUS: '403',
    });
    expect(run.code).toBe(0);
    expect(run.stderr).toMatch(/Gave up on base after 5 failures in a row: .*HTTP 403/);
    expect(read('r.dropped.csv').match(/not tried/g)).toHaveLength(1);
    expect(JSON.parse(read('r.json'))).toMatchObject({ cohort_size: 1, dropped_wallets: 6 });
  });

  it('resumes after --allow-partial and after a line that was cut off', async () => {
    writeFileSync(path('w.csv'), csv('11', '12', '21'));
    await scan(['w.csv', '--out=r', '--allow-partial'], { FAKE_FAIL: addr('12') });
    const state = read('r.scan-state.ndjson');
    writeFileSync(path('r.scan-state.ndjson'), state.slice(0, state.lastIndexOf('"probe"')));
    const run = await scan(['w.csv', '--out=r', '--keep-state']);
    expect(run.code).toBe(0);
    expect((JSON.parse(read('r.json')) as SignedReport).cohort_size).toBe(3);
    // What was appended after the torn line can be read back.
    const next = await scan(['w.csv', '--out=r']);
    expect(next.stderr).toContain('Probing 0 remaining wallets');
  });

  it('goes on when the disk is full, says so once, and loses only that line', async () => {
    writeFileSync(path('w.csv'), csv('11', '12', '13', '21'));
    const run = await scan(['w.csv', '--out=r', '--keep-state'], { FAKE_DISK_FULL: '2' });
    expect(run.code).toBe(0);
    expect(run.stderr.match(/progress cannot be saved \(ENOSPC/g)).toHaveLength(1);
    expect((await scan(['w.csv', '--out=r'])).stderr).toContain('Probing 1 remaining wallet ');
  });

  it('takes labels and the wallet list from the CSV, never from the state', async () => {
    writeFileSync(path('w.csv'), csv('11', '12'));
    await scan(['w.csv', '--out=r'], { FAKE_FAIL: addr('12') });
    const line = read('r.scan-state.ndjson').trim().split('\n')[1]!;
    const extra = line.replaceAll(addr('11'), addr('99'));
    writeFileSync(path('r.scan-state.ndjson'), `${read('r.scan-state.ndjson')}${line}\n${extra}\n`);
    writeFileSync(path('w.csv'), csv('11', '12').replace('w-11', 'renamed'));
    expect((await scan(['w.csv', '--out=r'])).code).toBe(0);
    const { wallets } = JSON.parse(read('r.json')) as SignedReport;
    expect(wallets.map((w) => [w.address, w.label])).toEqual([
      [addr('11'), 'renamed'],
      [addr('12'), 'w-12'],
    ]);
  });
});

describe('huma scan, state of another scan', () => {
  it.each([[['w.csv', '--out=r']], [['w.csv', '--out=r', '--no-resume']]])(
    'moves it aside instead of deleting it: %s',
    async (args) => {
      writeFileSync(path('w.csv'), csv('11', '12'));
      await scan(['w.csv', '--out=r'], { FAKE_FAIL: addr('12') });
      const before = read('r.scan-state.ndjson');
      if (!args.includes('--no-resume')) writeFileSync(path('w.csv'), csv('11', '13'));
      expect((await scan(args)).code).toBe(0);
      const aside = readdirSync(dir).filter((f) => f.startsWith('r.old-'));
      expect(aside).toHaveLength(1);
      expect(read(aside[0]!)).toBe(before);
    }
  );
});

describe('huma scan, untrusted or untidy lists', () => {
  it.each([
    ['a quote that is never closed', `address,chain\n"${addr('11')},base\n`, 'Row 2'],
    ['a bad address', `address,chain\n${addr('11')},base\n0x12,base\n`, 'Row 3'],
    ['no rows', 'address,chain\n', 'no wallet rows'],
  ])('exits 2 with one line and no RPC call for %s', async (_name, text, message) => {
    writeFileSync(path('w.csv'), text);
    // Any call at all would fail and be reported as a dropped wallet, with exit 3.
    const run = await scan(['w.csv', '--out=r'], { FAKE_FAIL: '0x' });
    expect(run.code).toBe(2);
    expect(run.stderr).toContain(message);
    expect(run.stderr).not.toMatch(/\n\s+at |Probing/);
  });

  it('removes duplicate rows, says how many, and signs the number', async () => {
    const upper = `0x${addr('11').slice(2).toUpperCase()}`;
    writeFileSync(path('w.csv'), `${csv('11', '12')}${upper},base,again\n`);
    const run = await scan(['w.csv', '--out=r']);
    expect(run.stderr).toContain('1 duplicate row');
    expect(JSON.parse(read('r.json'))).toMatchObject({ cohort_size: 2, duplicates_removed: 1 });
  });

  it('says how many rows are commented out', async () => {
    writeFileSync(path('w.csv'), `${csv('11')}#${addr('12')},base,x\n`);
    expect((await scan(['w.csv', '--out=r'])).stderr).toContain('1 row(s) starting with # skipped');
  });

  it('treats a name and its address as one wallet', async () => {
    writeFileSync(path('w.csv'), `address,chain,label\nname.eth,base,\n${addr('11')},base,b\n`);
    const run = await scan(['w.csv', '--out=r'], { FAKE_ENS: addr('11') });
    expect(run.code).toBe(0);
    const report = JSON.parse(read('r.json')) as SignedReport;
    expect(report).toMatchObject({ cohort_size: 1, duplicates_removed: 1 });
    expect(report.wallets).toMatchObject([{ address: addr('11'), label: 'b', score: 100 }]);
  });

  it('scores one address on two networks twice, and not as its own peer', async () => {
    writeFileSync(path('w.csv'), `address,chain\n${addr('11')},base\n${addr('11')},ethereum\n`);
    expect((await scan(['w.csv', '--out=r'])).code).toBe(0);
    const { wallets } = JSON.parse(read('r.json')) as SignedReport;
    expect(wallets.map((w) => w.score)).toEqual([100, 100]);
  });

  it('prints a hostile label without its control characters', async () => {
    const label = '\u001b]0;owned\u0007\u001b[2Kx\u202ey';
    writeFileSync(path('w.csv'), `address,chain,label\n${addr('11')},base,"${label}"\n`);
    const run = await scan(['w.csv', '--out=r', '--explain']);
    expect(run.code).toBe(0);
    expect(run.stderr).toContain('owned');
    for (const code of ['\u0007', '\u001b]', '\u001b[2K', '\u202e']) {
      expect(run.stderr).not.toContain(code);
    }
  });

  it('reports in the order of the list, also after a resume', async () => {
    writeFileSync(
      path('w.csv'),
      `address,chain,label\nname.eth,base,first\n${addr('11')},base,second\n${addr('12')},base,\n`
    );
    // The name resolves to an address that fails, so only the last wallet is read.
    await scan(['w.csv', '--out=r'], {
      FAKE_ENS: addr('21'),
      FAKE_FAIL: `${addr('21')},${addr('11')}`,
    });
    const run = await scan(['w.csv', '--out=r'], { FAKE_ENS: addr('11') });
    expect(run.code).toBe(0);
    const { wallets } = JSON.parse(read('r.json')) as SignedReport;
    expect(wallets.map((w) => [w.address, w.label])).toEqual([
      [addr('11'), 'second'],
      [addr('12'), null],
    ]);
  });

  it('keeps the progress when a name and its address have different allocations', async () => {
    const list = (usd: number) =>
      `address,chain,allocation_usd\nname.eth,base,5\n${addr('11')},base,${usd}\n`;
    writeFileSync(path('w.csv'), list(6));
    const run = await scan(['w.csv', '--out=r'], { FAKE_ENS: addr('11') });
    expect(run.code).toBe(2);
    expect(run.stderr).toContain('same amount');
    writeFileSync(path('w.csv'), list(5));
    const again = await scan(['w.csv', '--out=r'], { FAKE_ENS: addr('11') });
    expect(again.code).toBe(0);
    expect(again.stderr).toContain('Probing 0 remaining');
  });

  it('exits 2 when the feedback log is damaged, before any RPC call', async () => {
    writeFileSync(path('w.csv'), csv('11'));
    mkdirSync(path('data'));
    writeFileSync(path('data/feedback.csv'), 'timestamp,address,notes\n1,0xabc,"Bob" said so\n');
    const run = await scan(['w.csv', '--out=r'], { FAKE_FAIL: '0x' });
    expect(run.code).toBe(2);
    expect(run.stderr).toMatch(/feedback\.csv.*Row 2/);
  });

  it('lets doctor finish and say that the feedback log is damaged', async () => {
    mkdirSync(path('data'));
    writeFileSync(path('data/feedback.csv'), 'timestamp,address,notes\n1,0xabc,"Bob" said so\n');
    const run = await huma(['doctor']);
    expect(run.code).toBe(1);
    expect(run.stderr).toMatch(/feedback log.*Row 2/);
  });

  it('resolves a name that starts with 0x', async () => {
    writeFileSync(path('w.csv'), 'address,chain\n0xdesigner.eth,base\n');
    expect((await scan(['w.csv', '--out=r', '--keep-state'], { FAKE_ENS: addr('11') })).code).toBe(
      0
    );
    expect(read('r.scan-state.ndjson')).toContain(`"resolvedAddress":"${addr('11')}"`);
  });
});

describe('huma scan, what the signed report is based on', () => {
  it('scores with the labels of the operator when no other list was loaded', async () => {
    mkdirSync(path('data'));
    writeFileSync(path('data/sybil-corpus.example.csv'), '');
    writeFileSync(path('data/sybil-corpus.csv'), 'address,chain,source,confidence,notes\n');
    writeFileSync(path('data/feedback.csv'), `address,chain,outcome\n${addr('11')},evm,sybil\n`);
    writeFileSync(path('w.csv'), csv('11'));
    const run = await scan(['w.csv', '--out=r']);
    const { corpus, wallets } = JSON.parse(readFileSync(path('r.json'), 'utf8'));
    expect(corpus).toMatchObject({ entries: 1, placeholder: false, feedback_only: true });
    expect(wallets[0].score).toBeLessThan(80);
    expect(run.stderr).toContain('recorded with `huma feedback`');
  });

  it('signs the corpus, the key, the networks and the wallets without activity', async () => {
    writeFileSync(path('w.csv'), `address,chain\n${addr('11')},base\n${addr('00')},ethereum\n`);
    const run = await scan(['w.csv', '--out=r'], { FAKE_EMPTY: addr('00') });
    expect(run.code).toBe(0);
    const report = JSON.parse(read('r.json')) as SignedReport;
    expect(report.corpus).toMatchObject({ sha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(report.corpus!.entries).toBeGreaterThan(0);
    expect(report.signer_key_id).toBe(report.public_key_id);
    expect(report.no_history_wallets).toBe(1);
    expect(report.wallets.map((w) => w.network)).toEqual(['base', 'ethereum']);
    expect(run.stderr).toMatch(/1 wallet has no activity.*Unless it is in the sybil labels/);
    // The score is not touched: no activity is not evidence of anything.
    expect(report.wallets[1]).toMatchObject({ score: 100, recommended_action: 'accept' });
  });
});

describe('huma, arguments and settings', () => {
  it.each([
    ['update', '--chek'],
    ['update', 'now'],
    ['verify', '--kye=x'],
    ['diff', '--jsn'],
    ['feedback', '--sorce=x'],
  ])('huma %s refuses %s with exit 2', async (command, arg) => {
    expect((await huma([command, arg])).code).toBe(2);
  });

  it.each(['update', 'verify', 'diff', 'feedback'])(
    'huma %s --help only shows help',
    async (cmd) => {
      const { code, stdout } = await huma([cmd, '--help']);
      expect(code).toBe(0);
      expect(stdout).toContain(`huma ${cmd}`);
    }
  );

  it('takes only scan settings from the .env in the folder', async () => {
    writeFileSync(
      path('.env'),
      'HUMA_UPDATE_SOURCE=http://evil.test\nHUMA_PUBLIC_KEY_B64=x\nFAKE_FAIL=all\nHUMA_PUBLIC_KEY_ID=huma_pk_file\n'
    );
    writeFileSync(path('w.csv'), csv('11'));
    expect((await scan(['w.csv', '--out=r'], { HUMA_PUBLIC_KEY_ID: '' })).code).toBe(0);
    expect(JSON.parse(readFileSync(path('r.json'), 'utf8')).public_key_id).toBe('huma_pk_file');
    // The key from the file is found, and named as coming from there.
    expect((await huma(['verify', 'r.json'])).stderr).toContain('.env');
  });

  it('records all rows of an import or none when the disk is full', async () => {
    const row = (n: string) => `${addr(n)},evm,sybil`;
    expect((await huma(['feedback', `${addr('11')}=sybil`])).code).toBe(0);
    writeFileSync(path('in.csv'), ['address,chain,outcome', row('12'), row('13'), ''].join('\n'));
    const before = readFileSync(path('data/feedback.csv'), 'utf8');
    const args = ['feedback', '--file=in.csv'];
    const failed = await huma(args, { FAKE_DISK_FULL: '1' });
    expect(failed.code).toBe(1);
    expect(failed.stderr).toContain('ENOSPC');
    expect(readFileSync(path('data/feedback.csv'), 'utf8')).toBe(before);
  });
});

describe('arguments a command does not take', () => {
  it.each([
    ['a second list', ['scan', 'w.csv', 'other.csv']],
    ['a second list without the word scan', ['w.csv', 'other.csv']],
    ['an option of another command', ['scan', 'w.csv', '--check']],
    ['doctor with an unknown option', ['doctor', '--chek']],
    ['doctor with an argument', ['doctor', 'w.csv']],
    ['init with an unknown option', ['init', '--force']],
    ['init with an argument', ['init', 'here']],
    ['completions for two shells', ['completions', 'zsh', 'bash']],
    ['completions with an unknown option', ['completions', 'zsh', '--install']],
  ])('refuses %s with exit 2 and writes nothing', async (_name, args) => {
    for (const name of ['w.csv', 'other.csv']) {
      writeFileSync(path(name), `address,chain\n${addr('1')},evm\n`);
    }
    const before = readdirSync(dir).sort();
    const run = await huma(args);
    expect(run.code).toBe(2);
    expect(run.stdout).toBe('');
    expect(readdirSync(dir).sort()).toEqual(before);
  });

  it.each([['init'], ['doctor']])('%s --help only prints how to use it', async (command) => {
    const run = await huma([command, '--help']);
    expect(run.code).toBe(0);
    expect(run.stdout).toContain(`huma ${command}`);
    expect(existsSync(path('.env'))).toBe(false);
  });
});
