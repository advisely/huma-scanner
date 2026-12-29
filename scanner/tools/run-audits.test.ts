import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AUDIT_TOOLS, type AuditTool, type Run, runAudits } from './run-audits.js';

const tool = (over: Partial<AuditTool> = {}): AuditTool => ({
  name: 'demo',
  version: '1.2.3',
  versionArgs: ['--version'],
  args: (files) => ['check', ...files],
  ...over,
});
/** Answers the version probe with `version`, and the audit itself with `audit`. */
const fakeRun =
  (version: string | null, audit: { status: number | null; output: string }): Run =>
  (_cmd, args) =>
    args[0] === '--version'
      ? { status: version === null ? null : 0, output: version ?? '' }
      : audit;

describe('runAudits', () => {
  it('passes when the pinned tool runs clean', () => {
    const [o] = runAudits([tool()], ['a.ts'], fakeRun('demo 1.2.3', { status: 0, output: '' }));
    expect(o).toEqual({ tool: 'demo', ok: true, detail: 'repository' });
  });

  it('fails when the tool is not installed', () => {
    const [o] = runAudits([tool()], [], fakeRun(null, { status: 0, output: '' }));
    expect(o).toMatchObject({ ok: false, detail: 'not installed (need 1.2.3)' });
  });

  it('fails when another version is installed', () => {
    const [o] = runAudits([tool()], [], fakeRun('demo 1.2.4', { status: 0, output: '' }));
    expect(o).toMatchObject({ ok: false, detail: 'version 1.2.4 installed, 1.2.3 pinned' });
  });

  it('fails with the tool output when the audit finds something', () => {
    const [o] = runAudits([tool()], [], fakeRun('1.2.3', { status: 1, output: 'bad line 4\n' }));
    expect(o).toMatchObject({ ok: false, detail: 'bad line 4' });
  });

  it('fails when the audit is killed without an exit code', () => {
    const [o] = runAudits([tool()], [], fakeRun('1.2.3', { status: null, output: '' }));
    expect(o).toMatchObject({ ok: false, detail: 'exit null' });
  });

  it('fails when a file-based tool matches no files', () => {
    const shell = tool({ applies: (f) => f.endsWith('.sh') });
    const [o] = runAudits([shell], ['a.ts'], fakeRun('1.2.3', { status: 0, output: '' }));
    expect(o).toMatchObject({ ok: false, detail: 'no matching files: check the filter' });
  });

  it('passes only the matching files to the tool', () => {
    const seen: string[][] = [];
    const run: Run = (_cmd, args) => {
      seen.push(args);
      return { status: 0, output: '1.2.3' };
    };
    runAudits([tool({ applies: (f) => f.endsWith('.sh') })], ['a.ts', 'b.sh'], run);
    expect(seen[1]).toEqual(['check', 'b.sh']);
  });

  it('fails when gitleaks exits 0 without scanning a commit', () => {
    const gitleaks = AUDIT_TOOLS.filter((t) => t.name === 'gitleaks');
    // Real gitleaks output: the colour code ends in a letter, right before the count.
    const scanned = (commits: number): Run => {
      const output = `\u001b[1m${commits} commits scanned.\u001b[0m`;
      return (_cmd, args) => ({ status: 0, output: args[0] === 'version' ? '8.30.1' : output });
    };
    expect(runAudits(gitleaks, [], scanned(0))[0]).toMatchObject({ detail: 'scanned nothing' });
    expect(runAudits(gitleaks, [], scanned(10))[0]).toMatchObject({ ok: true });
  });

  it('keeps every audit tool in the list', () => {
    expect(AUDIT_TOOLS.map((t) => t.name)).toEqual(['gitleaks', 'trivy', 'shellcheck', 'squawk']);
  });

  it('CI installs exactly the pinned versions', () => {
    const ci = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
    for (const t of AUDIT_TOOLS) {
      expect(ci).toContain(`${t.name.toUpperCase()}_VERSION: ${t.version}`);
    }
  });
});
