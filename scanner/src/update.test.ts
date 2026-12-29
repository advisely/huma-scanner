// Tests for update.ts pure functions.
// Runtime fetch/spawn are integration concerns, not unit-tested here.

import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { detectInstallMethod, isNewer, readSelfVersion, runUpdate } from './update.js';

vi.mock('node:child_process', () => ({
  spawn: vi.fn(() => ({
    on(event: string, listener: (code: number | null) => void) {
      if (event === 'exit') listener(exitCode);
    },
  })),
}));
let exitCode: number | null = 0;

describe('isNewer', () => {
  it('returns true when latest is higher', () => {
    expect(isNewer('0.1.0', '0.1.1')).toBe(true);
    expect(isNewer('0.1.0', '0.2.0')).toBe(true);
    expect(isNewer('0.1.0', '1.0.0')).toBe(true);
    expect(isNewer('1.2.3', '1.2.4')).toBe(true);
  });

  it('returns false when versions are equal', () => {
    expect(isNewer('0.1.0', '0.1.0')).toBe(false);
    expect(isNewer('1.0.0', '1.0.0')).toBe(false);
  });

  it('returns false when latest is lower', () => {
    expect(isNewer('0.2.0', '0.1.0')).toBe(false);
    expect(isNewer('1.0.0', '0.9.9')).toBe(false);
  });

  it('handles a leading v prefix', () => {
    expect(isNewer('v0.1.0', 'v0.1.1')).toBe(true);
    expect(isNewer('v1.0.0', 'v1.0.0')).toBe(false);
  });

  it('ignores pre-release suffixes', () => {
    expect(isNewer('0.1.0-beta', '0.1.0')).toBe(false);
    expect(isNewer('0.1.0', '0.1.1-rc.1')).toBe(true);
  });
});

describe('detectInstallMethod', () => {
  let tmp: string;
  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'huma-update-test-'));
  });
  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  it('returns "dev" when .git directory is present', () => {
    mkdirSync(join(tmp, '.git'));
    expect(detectInstallMethod(tmp)).toBe('dev');
  });

  it('returns "dev" when src/ exists but path is not under node_modules', () => {
    mkdirSync(join(tmp, 'src'));
    expect(detectInstallMethod(tmp)).toBe('dev');
  });

  it('returns "linked" when src/ exists AND path is under node_modules', () => {
    const nm = join(tmp, 'node_modules', '@huma', 'scanner');
    mkdirSync(nm, { recursive: true });
    mkdirSync(join(nm, 'src'));
    expect(detectInstallMethod(nm)).toBe('linked');
  });

  it('returns "global" when under node_modules with no src/ (published install layout)', () => {
    const nm = join(tmp, 'node_modules', '@huma', 'scanner');
    mkdirSync(nm, { recursive: true });
    mkdirSync(join(nm, 'dist')); // published installs ship dist/, not src/
    writeFileSync(join(nm, 'package.json'), '{}');
    expect(detectInstallMethod(nm)).toBe('global');
  });

  it('returns "linked" when the package dir itself is a symlink', () => {
    // Simulate `npm link` — node_modules/@advisely/huma-scanner is a symlink to the real source repo
    const realRepo = join(tmp, 'real-repo');
    mkdirSync(realRepo, { recursive: true });
    mkdirSync(join(realRepo, 'dist'));
    writeFileSync(join(realRepo, 'package.json'), '{}');

    const linkParent = join(tmp, 'node_modules', '@huma');
    mkdirSync(linkParent, { recursive: true });
    const linkedPkg = join(linkParent, 'scanner');
    symlinkSync(realRepo, linkedPkg);

    expect(detectInstallMethod(linkedPkg)).toBe('linked');
  });

  it('returns "unknown" outside any recognized layout', () => {
    expect(detectInstallMethod(tmp)).toBe('unknown');
  });
});

describe('readSelfVersion', () => {
  it('reads version from package.json', () => {
    const dir = mkdtempSync(join(tmpdir(), 'huma-pkg-'));
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ version: '1.2.3' }));
    expect(readSelfVersion(dir)).toBe('1.2.3');
    rmSync(dir, { recursive: true, force: true });
  });

  it('returns "unknown" when package.json is missing or malformed', () => {
    const dir = mkdtempSync(join(tmpdir(), 'huma-pkg-'));
    expect(readSelfVersion(dir)).toBe('unknown');
    writeFileSync(join(dir, 'package.json'), 'not json');
    expect(readSelfVersion(dir)).toBe('unknown');
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('runUpdate (orchestration with mocked fetch)', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'huma-update-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('returns 0 immediately and skips fetch when in dev mode', async () => {
    mkdirSync(join(dir, 'src'));
    const fetchSpy = vi.spyOn(global, 'fetch');
    const code = await runUpdate({ packageRoot: dir, currentVersion: '0.1.0' });
    expect(code).toBe(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('reports "already on latest" when remote matches current', async () => {
    // global-install layout
    const nm = join(dir, 'node_modules', '@huma', 'scanner');
    mkdirSync(nm, { recursive: true });
    mkdirSync(join(nm, 'dist'));
    writeFileSync(join(nm, 'package.json'), '{}');

    vi.spyOn(global, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ version: '0.1.0' }), { status: 200 })
    );
    process.env.HUMA_UPDATE_SOURCE = 'http://test.local/pkg.json';
    const code = await runUpdate({ packageRoot: nm, currentVersion: '0.1.0' });
    expect(code).toBe(0);
    // biome-ignore lint/performance/noDelete: process.env needs delete — assigning undefined stores the literal string "undefined", so the variable would still be set.
    delete process.env.HUMA_UPDATE_SOURCE;
  });

  it('warns and returns 0 in --check mode when an update is available', async () => {
    const nm = join(dir, 'node_modules', '@huma', 'scanner');
    mkdirSync(nm, { recursive: true });
    mkdirSync(join(nm, 'dist'));
    writeFileSync(join(nm, 'package.json'), '{}');

    vi.spyOn(global, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ version: '0.2.0' }), { status: 200 })
    );
    process.env.HUMA_UPDATE_SOURCE = 'http://test.local/pkg.json';
    const code = await runUpdate({
      packageRoot: nm,
      currentVersion: '0.1.0',
      checkOnly: true,
    });
    expect(code).toBe(0);
    // biome-ignore lint/performance/noDelete: process.env needs delete — assigning undefined stores the literal string "undefined", so the variable would still be set.
    delete process.env.HUMA_UPDATE_SOURCE;
  });

  it('returns non-zero exit code when version check fails (HTTP error)', async () => {
    const nm = join(dir, 'node_modules', '@huma', 'scanner');
    mkdirSync(nm, { recursive: true });
    mkdirSync(join(nm, 'dist'));
    writeFileSync(join(nm, 'package.json'), '{}');

    vi.spyOn(global, 'fetch').mockResolvedValue(new Response('Not Found', { status: 404 }));
    process.env.HUMA_UPDATE_SOURCE = 'http://test.local/pkg.json';
    const code = await runUpdate({ packageRoot: nm, currentVersion: '0.1.0' });
    expect(code).toBe(1);
    // biome-ignore lint/performance/noDelete: process.env needs delete — assigning undefined stores the literal string "undefined", so the variable would still be set.
    delete process.env.HUMA_UPDATE_SOURCE;
  });

  it('returns non-zero when remote response is missing version field', async () => {
    const nm = join(dir, 'node_modules', '@huma', 'scanner');
    mkdirSync(nm, { recursive: true });
    mkdirSync(join(nm, 'dist'));
    writeFileSync(join(nm, 'package.json'), '{}');

    vi.spyOn(global, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ name: 'no-version-here' }), { status: 200 })
    );
    process.env.HUMA_UPDATE_SOURCE = 'http://test.local/pkg.json';
    const code = await runUpdate({ packageRoot: nm, currentVersion: '0.1.0' });
    expect(code).toBe(1);
    // biome-ignore lint/performance/noDelete: process.env needs delete — assigning undefined stores the literal string "undefined", so the variable would still be set.
    delete process.env.HUMA_UPDATE_SOURCE;
  });

  it('asks the npm registry, and installs exactly the version it names', async () => {
    const root = join(dir, 'node_modules', '@huma-protocol', 'scanner');
    mkdirSync(root, { recursive: true });
    const fetchSpy = vi
      .spyOn(global, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ version: '0.2.0' }), { status: 200 }));
    const print = vi.spyOn(console, 'error').mockImplementation(() => {});
    const code = await runUpdate({ packageRoot: root, currentVersion: '0.1.0', checkOnly: true });
    const out = print.mock.calls.flat().join('\n');
    print.mockRestore();
    expect(code).toBe(0);
    expect(fetchSpy.mock.calls[0]![0]).toBe(
      'https://registry.npmjs.org/@huma-protocol/scanner/latest'
    );
    expect(out).toContain('npm install -g @huma-protocol/scanner@0.2.0');
  });

  it.each(['9.9.9 --registry=http://evil.test', 'file:../evil', 'latest', '9.9', '9.9.9\n'])(
    'refuses the version %j before it reaches a command',
    async (version) => {
      const root = join(dir, 'node_modules', '@huma-protocol', 'scanner');
      mkdirSync(root, { recursive: true });
      vi.spyOn(global, 'fetch').mockResolvedValue(new Response(JSON.stringify({ version })));
      const check = { packageRoot: root, currentVersion: '0.1.0', checkOnly: true };
      expect(await runUpdate(check)).toBe(1);
    }
  );

  it.each([
    [0, 0],
    [7, 7],
    [null, 1], // stopped by a signal
  ])('runs that one command, and passes on its exit code %s', async (code, expected) => {
    const root = join(dir, 'node_modules', '@huma-protocol', 'scanner');
    mkdirSync(root, { recursive: true });
    vi.spyOn(global, 'fetch').mockResolvedValue(new Response(JSON.stringify({ version: '0.2.0' })));
    exitCode = code;
    expect(await runUpdate({ packageRoot: root, currentVersion: '0.1.0' })).toBe(expected);
    expect(vi.mocked(spawn).mock.lastCall?.slice(0, 2)).toEqual([
      'npm',
      ['install', '-g', '@huma-protocol/scanner@0.2.0'],
    ]);
  });
});
