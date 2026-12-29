// Tests for `huma completions <shell>` — verify each script is structurally
// sensible (contains expected subcommand names + flag forms). Not exhaustively
// testing shell-parser correctness — that's manual install + try.

import { describe, expect, it } from 'vitest';
import { runCompletions } from './completions.js';
import { DEFAULT_THRESHOLDS } from './score-and-sign.js';

function captureStdout(fn: () => Promise<number>): Promise<{ exit: number; out: string }> {
  const chunks: string[] = [];
  const orig = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((s: string | Uint8Array) => {
    chunks.push(typeof s === 'string' ? s : String(s));
    return true;
  }) as typeof process.stdout.write;
  return fn()
    .then((exit) => {
      process.stdout.write = orig;
      return { exit, out: chunks.join('') };
    })
    .catch((err) => {
      process.stdout.write = orig;
      throw err;
    });
}

describe('runCompletions', () => {
  it('emits a bash script naming all subcommands', async () => {
    const { exit, out } = await captureStdout(() => runCompletions(['bash']));
    expect(exit).toBe(0);
    expect(out).toMatch(/complete -F _huma_complete huma/);
    for (const sub of ['init', 'scan', 'verify', 'diff', 'feedback', 'doctor', 'update']) {
      expect(out).toContain(sub);
    }
    expect(out).toContain('--no-resume');
  });

  it('emits a zsh script with #compdef header', async () => {
    const { exit, out } = await captureStdout(() => runCompletions(['zsh']));
    expect(exit).toBe(0);
    expect(out).toMatch(/^#compdef huma/);
    expect(out).toContain('_describe');
    expect(out).toContain('scan');
    expect(out).toContain('--no-resume');
  });

  it('emits a fish script with __fish_use_subcommand guards', async () => {
    const { exit, out } = await captureStdout(() => runCompletions(['fish']));
    expect(exit).toBe(0);
    expect(out).toContain('__fish_use_subcommand');
    expect(out).toContain('__fish_seen_subcommand_from scan');
    // fish syntax: -l no-resume (without the leading --)
    expect(out).toContain('-l no-resume');
  });

  it.each(['zsh', 'fish'])('states the real default bands in the %s script', async (shell) => {
    const { out } = await captureStdout(() => runCompletions([shell]));
    expect(out).toContain(`(default ${DEFAULT_THRESHOLDS.high})`);
    expect(out).toContain(`(default ${DEFAULT_THRESHOLDS.high}:${DEFAULT_THRESHOLDS.clean})`);
  });

  it.each([
    ['bash', '--allow-partial'],
    ['zsh', '--allow-partial'],
    ['fish', '-l allow-partial'],
  ])('offers --allow-partial in the %s script', async (shell, flag) => {
    expect((await captureStdout(() => runCompletions([shell]))).out).toContain(flag);
  });

  it('exits 2 on unknown shell', async () => {
    const { exit } = await captureStdout(() => runCompletions(['powershell']));
    expect(exit).toBe(2);
  });

  it('exits 2 when no shell specified', async () => {
    const { exit } = await captureStdout(() => runCompletions([]));
    expect(exit).toBe(2);
  });

  it('--help returns 0 without emitting a completion script', async () => {
    const { exit, out } = await captureStdout(() => runCompletions(['--help']));
    expect(exit).toBe(0);
    expect(out).not.toContain('compdef');
    expect(out).not.toContain('complete -F');
    expect(out).toMatch(/INSTALL/);
  });
});
