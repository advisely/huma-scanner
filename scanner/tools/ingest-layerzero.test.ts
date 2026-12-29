// Runs the published `huma-fetch-corpus` in a folder of its own, with a fake download.

import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const TOOL = fileURLToPath(new URL('./ingest-layerzero.ts', import.meta.url));
const MINE = `0x${'a'.repeat(40)}`;
const THEIRS = `0x${'b'.repeat(40)}`;
const DOWNLOAD = `data:text/javascript,${encodeURIComponent(
  `globalThis.fetch = async () => new Response('layer_zero_sybil_address,num_rank\\n${THEIRS},1\\n');`
)}`;

let dir: string;
let list: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'huma-fetch-corpus-'));
  mkdirSync(join(dir, 'data'));
  list = join(dir, 'data', 'sybil-corpus.csv');
  writeFileSync(list, `address,source,confidence,notes\n${MINE},mine,0.9,\n`);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function fetchCorpus(...args: string[]) {
  const node = ['--import', import.meta.resolve('tsx'), '--import', DOWNLOAD, TOOL, ...args];
  return new Promise<{ code: number; out: string }>((done) => {
    execFile(process.execPath, node, { cwd: dir }, (err, stdout, stderr) =>
      done({ code: err ? Number(err.code) : 0, out: stdout + stderr })
    );
  });
}

describe('huma-fetch-corpus', () => {
  it('replaces the list', async () => {
    expect((await fetchCorpus()).code).toBe(0);
    const text = readFileSync(list, 'utf8');
    expect(text).toContain(THEIRS);
    expect(text).not.toContain(MINE);
  });

  it.each([[['--append']], [['--', '--append']]])('keeps the list with %j', async (args) => {
    expect((await fetchCorpus(...args)).code).toBe(0);
    const text = readFileSync(list, 'utf8');
    expect(text).toContain(THEIRS);
    expect(text).toContain(MINE);
  });

  it.each([
    ['a typo', ['--apend'], 2, 'Did you mean --append?'],
    ['an argument', ['list.csv'], 2, 'takes no arguments'],
    ['a limit that is no number', ['--limit=many'], 2, '--limit'],
    ['a limit of nothing', ['--limit=0'], 2, '--limit'],
    ['--help', ['--help'], 0, '--append'],
    ['-h', ['-h'], 0, 'replaces'],
  ])('does not touch the list on %s', async (_name, args, code, says) => {
    const before = readFileSync(list, 'utf8');
    const run = await fetchCorpus(...args);
    expect(run.code).toBe(code);
    expect(run.out).toContain(says);
    expect(existsSync(list) && readFileSync(list, 'utf8')).toBe(before);
  });
});
