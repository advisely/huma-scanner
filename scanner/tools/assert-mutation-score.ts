#!/usr/bin/env node
// Asserts a minimum mutation score from Stryker's JSON report.
//
// WHY THIS EXISTS: any module whose output is signed, published, or quoted to a
// customer is held to its mutation score —
// `score-and-sign.ts` scored 46.45% when first measured and is now at
// 100%. Pinning that in CI needs a per-module threshold, and Stryker 10 offers
// no way to express one:
//
//   - There is no `--thresholds.break` CLI flag (it is config-file only).
//   - `stryker.conf.json`'s `thresholds.break` applies to the WHOLE run, which
//     mutates six modules and currently scores ~85% overall. Setting it to 100
//     would fail; setting it to 85 would not pin the signed module at all.
//
// So CI runs Stryker scoped with `--mutate src/score-and-sign.ts --reporters
// json` and this asserts the resulting report.
//
//   pnpm exec tsx tools/assert-mutation-score.ts [minimum] [reportPath]

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

interface MutantResult {
  status: string;
  mutatorName: string;
  location: { start: { line: number } };
}
interface MutationReport {
  files: Record<string, { mutants: MutantResult[] }>;
}

export interface ScoreResult {
  detected: number;
  valid: number;
  score: number;
  survivors: string[];
}

/**
 * Mutation score as Stryker defines it: detected / valid, where `valid`
 * excludes mutants that could not be tested at all.
 *
 * `Ignored` (silenced deliberately at the source) and `CompileError` (never a
 * real mutant) are excluded from BOTH numerator and denominator. `NoCoverage`
 * counts against the score — an untested mutant is an undetected one, and
 * folding it into "ignored" is exactly how a gate flatters itself.
 */
export function mutationScore(report: MutationReport): ScoreResult {
  let detected = 0;
  let valid = 0;
  const survivors: string[] = [];

  for (const [file, data] of Object.entries(report.files)) {
    for (const m of data.mutants) {
      if (m.status === 'Ignored' || m.status === 'CompileError') continue;
      valid++;
      if (m.status === 'Killed' || m.status === 'Timeout') {
        detected++;
      } else {
        survivors.push(`${file}:${m.location.start.line} [${m.mutatorName}] ${m.status}`);
      }
    }
  }

  // A report with nothing to measure is a broken run, not a perfect one.
  // Returning 100% here would hide it: a zero result is a broken filter. The caller must treat valid === 0
  // as a failure; score is reported as 0 so no arithmetic accidentally passes.
  const score = valid === 0 ? 0 : (detected / valid) * 100;
  return { detected, valid, score, survivors };
}

function main(): void {
  const minimum = Number(process.argv[2] ?? 100);
  const reportPath = resolve(process.cwd(), process.argv[3] ?? 'reports/mutation/mutation.json');

  let report: MutationReport;
  try {
    report = JSON.parse(readFileSync(reportPath, 'utf8')) as MutationReport;
  } catch (err) {
    console.error(
      `::error::could not read the mutation report at ${reportPath}: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
    process.exit(1);
  }

  const { detected, valid, score, survivors } = mutationScore(report);

  if (valid === 0) {
    console.error(
      `::error::${reportPath} contains no testable mutants — the run measured nothing. Check that --mutate matched a file.`
    );
    process.exit(1);
  }

  console.log(
    `mutation score: ${score.toFixed(2)}% (${detected}/${valid} detected), ` +
      `required >= ${minimum}%`
  );

  if (score < minimum) {
    console.error(`::error::mutation score ${score.toFixed(2)}% is below the required ${minimum}%`);
    for (const s of survivors) console.error(`  survived: ${s}`);
    console.error(
      'Add a test that kills it. If it is genuinely equivalent, silence it at the ' +
        'source with `// Stryker disable next-line <mutator>` and a reason — do not ' +
        'lower the threshold.'
    );
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  main();
}
