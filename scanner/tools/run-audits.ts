#!/usr/bin/env -S npx tsx
// Runs every repository-wide audit tool, in one place, for CI and for a developer:
//
//   pnpm audits
//
// A missing tool, or a version other than the pinned one, is a FAILURE. An audit
// that did not run must never look like an audit that passed.
// File lists come from `git ls-files`, and an empty list also fails.
//
// gitleaks reads COMMITS, not the working tree: commit first, then run this.
//
// Exit codes: 0 all audits passed · 1 at least one failed.

import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

export interface RunResult {
  /** null when the program could not be started. */
  status: number | null;
  output: string;
}
export type Run = (command: string, args: string[]) => RunResult;

export interface AuditTool {
  name: string;
  /** Pinned. `.github/workflows/ci.yml` installs exactly these versions. */
  version: string;
  versionArgs: string[];
  /** Arguments for the audit, given the tracked files it applies to. */
  args: (files: string[]) => string[];
  /** Which tracked files it needs. Omitted = it scans the whole repository. */
  applies?: (file: string) => boolean;
  /** Output of a run that exits 0 without having looked at anything. */
  scannedNothing?: RegExp;
}

export const AUDIT_TOOLS: AuditTool[] = [
  {
    name: 'gitleaks',
    version: '8.30.1',
    versionArgs: ['version'],
    args: () => ['git', '--no-banner', '--redact', '--config', '.gitleaks.toml', '.'],
    scannedNothing: /(?<!\d)0 commits scanned/,
  },
  {
    name: 'trivy',
    version: '0.73.0',
    versionArgs: ['--version'],
    args: () => [
      'fs',
      '--quiet',
      '--scanners',
      'vuln',
      '--include-dev-deps',
      '--severity',
      'HIGH,CRITICAL',
      '--exit-code',
      '1',
      '--skip-dirs',
      '**/node_modules',
      '--skip-dirs',
      'huma-private-staging',
      '.',
    ],
  },
  {
    name: 'shellcheck',
    version: '0.11.0',
    versionArgs: ['--version'],
    applies: (file) => file.endsWith('.sh'),
    args: (files) => files,
  },
  {
    name: 'squawk',
    version: '2.21.1',
    versionArgs: ['--version'],
    applies: (file) => file.endsWith('.sql'),
    // The only SQL here creates empty tables on a new machine, so an index build
    // has no writes to block. Remove the exclusion with the first real migration.
    args: (files) => ['--exclude=require-concurrent-index-creation', ...files],
  },
];

export interface AuditOutcome {
  tool: string;
  ok: boolean;
  detail: string;
}

export function runAudits(tools: AuditTool[], trackedFiles: string[], run: Run): AuditOutcome[] {
  return tools.map((tool) => {
    const failed = (detail: string): AuditOutcome => ({ tool: tool.name, ok: false, detail });

    const probe = run(tool.name, tool.versionArgs);
    if (probe.status === null) return failed(`not installed (need ${tool.version})`);
    const found = /\d+\.\d+\.\d+/.exec(probe.output)?.[0];
    if (found !== tool.version) {
      return failed(`version ${found ?? 'unknown'} installed, ${tool.version} pinned`);
    }

    const files = tool.applies ? trackedFiles.filter(tool.applies) : [];
    if (tool.applies && files.length === 0) return failed('no matching files: check the filter');

    const audit = run(tool.name, tool.args(files));
    if (audit.status !== 0) return failed(audit.output.trim() || `exit ${audit.status}`);
    if (tool.scannedNothing?.test(audit.output)) return failed('scanned nothing');
    return {
      tool: tool.name,
      ok: true,
      detail: tool.applies ? `${files.length} file(s)` : 'repository',
    };
  });
}

function runInRepo(command: string, args: string[]): RunResult {
  const r = spawnSync(command, args, { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 1 << 26 });
  return { status: r.error ? null : r.status, output: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

function main(): number {
  const listed = runInRepo('git', ['ls-files']);
  if (listed.status !== 0) {
    console.error(`git ls-files failed: ${listed.output}`);
    return 1;
  }
  const outcomes = runAudits(AUDIT_TOOLS, listed.output.split('\n').filter(Boolean), runInRepo);
  for (const o of outcomes) console.log(`${o.ok ? 'PASS' : 'FAIL'}  ${o.tool}  ${o.detail}`);
  return outcomes.every((o) => o.ok) ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main();
}
