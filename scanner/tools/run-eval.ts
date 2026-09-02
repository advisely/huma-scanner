#!/usr/bin/env node
// One-command eval pipeline (GO_NO_GO S2). Thin orchestrator:
//
//   pnpm eval:metrics [--rescan]
//
// Default: compute metrics from the existing scan output
// (huma-private-staging/data/eval/run/out/eval-all.json). If the scan is
// still running or missing, explains what's blocking. --rescan launches a
// fresh scan over eval-all.csv first (long — ~1.5h on free-tier RPC; the
// scan's own state file makes it resume-safe).
//
// Must reproduce the full report from the corpus in < 5 minutes when scan
// output already exists (S2). Corpus build is separate: pnpm eval:build.

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SCANNER_ROOT = resolve(__dirname, '..');
const PROJECT_ROOT = resolve(SCANNER_ROOT, '..');
const EVAL_DIR = join(PROJECT_ROOT, 'huma-private-staging', 'data', 'eval');
const RUN_DIR = join(EVAL_DIR, 'run');
const REPORT = join(RUN_DIR, 'out', 'eval-all.json');
const LABELS = join(EVAL_DIR, 'eval-all.csv');

function sh(cmd: string, args: string[], cwd: string): number {
  const r = spawnSync(cmd, args, { cwd, stdio: 'inherit' });
  return r.status ?? 1;
}

function main() {
  const rescan = process.argv.includes('--rescan');

  if (!existsSync(LABELS)) {
    console.error(`Labels missing: ${LABELS}\nRun: pnpm eval:build`);
    process.exit(1);
  }

  if (rescan || !existsSync(REPORT)) {
    if (!rescan) {
      console.error(`Scan report missing: ${REPORT}`);
      console.error('Starting a fresh scan (resume-safe; ~1.5h on free-tier RPC)...');
    }
    const code = sh(
      join(SCANNER_ROOT, 'node_modules', '.bin', 'tsx'),
      [
        join(SCANNER_ROOT, 'src', 'scan.ts'),
        'scan',
        LABELS,
        '--out=out/eval-all',
        '--verbosity=off',
      ],
      RUN_DIR
    );
    if (code !== 0) {
      console.error(`Scan exited ${code}. If it died mid-run, re-run — the state file resumes.`);
      process.exit(code ?? 1);
    }
  }

  const code = sh(
    join(SCANNER_ROOT, 'node_modules', '.bin', 'tsx'),
    [
      join(SCANNER_ROOT, 'tools', 'compute-eval-metrics.ts'),
      `--report=${REPORT}`,
      `--labels=${LABELS}`,
      '--threshold=30',
    ],
    SCANNER_ROOT
  );
  process.exit(code ?? 0);
}

main();
