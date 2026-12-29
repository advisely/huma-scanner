// Tests for `huma verify` command — exit codes for valid / invalid / missing-key paths.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { utils as edUtils, getPublicKeyAsync } from '@noble/ed25519';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runDiff } from './diff-cmd.js';
import { type ScanReport, type SignedReport, signReport } from './score-and-sign.js';
import { runVerify } from './verify-cmd.js';

// In the workers of the mutation tests, the real homedir() does not see a changed HOME.
vi.mock('node:os', async (original) => ({
  ...(await original<typeof import('node:os')>()),
  homedir: () => process.env.HOME ?? '',
}));

async function makeKeypair() {
  const sk = edUtils.randomPrivateKey();
  const pk = await getPublicKeyAsync(sk);
  return {
    privateKeyB64: Buffer.from(sk).toString('base64'),
    publicKeyB64: Buffer.from(pk).toString('base64'),
  };
}

function makeReport(): ScanReport {
  return {
    algorithm_version: 'wallet-graph-v0.2',
    scanned_at: '2026-05-16T00:00:00Z',
    cohort_size: 1,
    wallets: [
      {
        address: '0xab12',
        chain: 'evm',
        label: 'test',
        score: 72,
        confidence: 0.5,
        age_days: 100,
        tx_count: 10,
        address_type: 'eoa',
        recommended_action: 'accept',
        signal_breakdown: [],
        features: {
          shared_funder_penalty: 0,
          sync_timing_penalty: 0,
          common_exit_penalty: 0,
          cluster_overlap_penalty: 0,
          shared_funder_with: [],
          sync_timing_with: [],
          common_exit_with: [],
          cluster_overlap_hits: [],
          evidence: [],
        },
      },
    ],
  };
}

describe('runVerify', () => {
  let tmp: string;
  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'huma-verify-test-'));
  });
  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
    // biome-ignore lint/performance/noDelete: process.env needs delete — assigning undefined stores the literal string "undefined", so the variable would still be set.
    delete process.env.HUMA_PUBLIC_KEY_B64;
  });

  it('exits 2 with no arguments', async () => {
    const code = await runVerify([]);
    expect(code).toBe(2);
    expect(await runDiff(['one.json'])).toBe(2);
  });

  it('exits 1 when the file does not exist', async () => {
    const code = await runVerify([join(tmp, 'nope.json')]);
    expect(code).toBe(1);
  });

  it('exits 1 when the file is not a signed report', async () => {
    const path = join(tmp, 'bad.json');
    writeFileSync(path, JSON.stringify({ scanned_at: 'x' })); // missing signature/public_key_id
    const code = await runVerify([path]);
    expect(code).toBe(1);
  });

  it('exits 1 when no public key can be resolved', async () => {
    const { privateKeyB64 } = await makeKeypair();
    const signed: SignedReport = await signReport(makeReport(), privateKeyB64, 'huma_pk_test');
    const path = join(tmp, 'signed.json');
    writeFileSync(path, JSON.stringify(signed));
    // biome-ignore lint/performance/noDelete: process.env needs delete — assigning undefined stores the literal string "undefined", so the variable would still be set.
    delete process.env.HUMA_PUBLIC_KEY_B64;
    // No --public-key flag, no env, no ~/.huma/pk.b64 → can't resolve
    const code = await runVerify([path]);
    expect(code).toBe(1);
  });

  it('exits 0 when signature is valid (key passed via --public-key flag)', async () => {
    const { privateKeyB64, publicKeyB64 } = await makeKeypair();
    const signed = await signReport(makeReport(), privateKeyB64, 'huma_pk_test');
    const path = join(tmp, 'signed.json');
    writeFileSync(path, JSON.stringify(signed));

    const code = await runVerify([path, `--public-key=${publicKeyB64}`]);
    expect(code).toBe(0);
  });

  it('exits 2 when signature is invalid (wrong public key)', async () => {
    const { privateKeyB64 } = await makeKeypair();
    const wrongKey = await makeKeypair();
    const signed = await signReport(makeReport(), privateKeyB64, 'huma_pk_test');
    const path = join(tmp, 'signed.json');
    writeFileSync(path, JSON.stringify(signed));

    const code = await runVerify([path, `--public-key=${wrongKey.publicKeyB64}`]);
    expect(code).toBe(2);
  });

  it('exits 2 when payload was tampered with after signing', async () => {
    const { privateKeyB64, publicKeyB64 } = await makeKeypair();
    const signed = await signReport(makeReport(), privateKeyB64, 'huma_pk_test');
    // Mutate the score post-sign
    const tampered = { ...signed, wallets: [{ ...signed.wallets[0]!, score: 99 }] };
    const path = join(tmp, 'tampered.json');
    writeFileSync(path, JSON.stringify(tampered));

    const code = await runVerify([path, `--public-key=${publicKeyB64}`]);
    expect(code).toBe(2);
  });

  it('picks up the public key from HUMA_PUBLIC_KEY_B64 env when no flag is given', async () => {
    const { privateKeyB64, publicKeyB64 } = await makeKeypair();
    const signed = await signReport(makeReport(), privateKeyB64, 'huma_pk_test');
    const path = join(tmp, 'signed.json');
    writeFileSync(path, JSON.stringify(signed));

    process.env.HUMA_PUBLIC_KEY_B64 = publicKeyB64;
    const code = await runVerify([path]);
    expect(code).toBe(0);
  });

  it.each([
    ['another key id', { public_key_id: 'huma_pk_other' }],
    ['a signature that is not one', { signature: 'ed25519:abc' }],
  ])('exits 2 on %s, as for any other changed report', async (_name, change) => {
    const { privateKeyB64, publicKeyB64 } = await makeKeypair();
    const signed = await signReport(makeReport(), privateKeyB64, 'huma_pk_test');
    const path = join(tmp, 'changed.json');
    writeFileSync(path, JSON.stringify({ ...signed, ...change }));
    expect(await runVerify([path, `--public-key=${publicKeyB64}`])).toBe(2);
    expect(await runDiff([path, path, `--public-key=${publicKeyB64}`])).toBe(2);
  });

  /** Verify a signed file in a folder with a .env, and return the exit code and the output. */
  async function verify(args: (key: string) => string[], edit = (text: string) => text) {
    const { privateKeyB64, publicKeyB64 } = await makeKeypair();
    const signed = await signReport(makeReport(), privateKeyB64, 'huma_pk_test');
    writeFileSync(join(tmp, 'r.json'), edit(JSON.stringify(signed)));
    writeFileSync(join(tmp, '.env'), `HUMA_PUBLIC_KEY_B64=${publicKeyB64}\n`);
    const print = vi.spyOn(console, 'error').mockImplementation(() => {});
    const write = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    // Not process.chdir: the mutation tests run in workers, which do not have it.
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(tmp);
    try {
      const code = await runVerify([join(tmp, 'r.json'), ...args(publicKeyB64)]);
      const out = [...print.mock.calls, ...write.mock.calls].flat().join('\n');
      return { code, out, publicKeyB64 };
    } finally {
      cwd.mockRestore();
      print.mockRestore();
      write.mockRestore();
    }
  }

  it('does not call a report authentic because the key in the same folder matches', async () => {
    const { code, out, publicKeyB64 } = await verify(() => []);
    expect(code).toBe(0);
    expect(out).toContain('self-check');
    expect(out).not.toMatch(/authentic/i);
    expect(out).toContain(publicKeyB64);
    expect(out).toContain('.env');
  });

  it('takes the key as a separate word, and says where it came from', async () => {
    const { code, out, publicKeyB64 } = await verify((key) => ['--public-key', key]);
    expect(code).toBe(0);
    expect(out).not.toContain('self-check');
    expect(out).toContain('--public-key');
    expect(out).toContain(publicKeyB64);
  });

  it.each([
    ['an unknown flag', ['--public-kye=x']],
    ['an empty key', ['--public-key', '']],
    ['a second report', ['other.json']],
  ])('exits 2 on %s', async (_, args) => {
    expect((await verify(() => args)).code).toBe(2);
  });

  it('refuses a report where a verdict is written twice', async () => {
    const { code, out } = await verify(
      () => [],
      (text) => text.replace('"wallets":[{', '"wallets":[{"score":100,')
    );
    expect(code).toBe(1);
    expect(out).toContain('twice');
  });

  it.each([
    'null',
    '[]',
    '7',
    '{"signature":"x","public_key_id":"y"}',
    '{"wallets":[null]}',
    '{"signature":"x","public_key_id":"y","wallets":[],"cohort_size":{"toString":1}}',
    '{"signature":"x","public_key_id":"y","wallets":[],"cohort_size":0,"algorithm_version":"v","scanned_at":{"toString":1}}',
  ])('exits 1 with one message on a file that holds %s', async (text) => {
    const { code, out } = await verify(
      () => [],
      () => text
    );
    expect(code).toBe(1);
    expect(out).toContain('Could not read a signed report');
    expect(out).toContain('r.json: ');
  });

  it('trusts the key pinned in the home folder before one that lies next to the report', async () => {
    const mine = await makeKeypair();
    const home = join(tmp, 'home');
    mkdirSync(join(home, '.huma'), { recursive: true });
    writeFileSync(join(home, '.huma', 'pk.b64'), mine.publicKeyB64);
    vi.stubEnv('HOME', home);
    try {
      // The report and the .env in its folder come from someone else.
      const { code, out } = await verify(() => []);
      expect(code).toBe(2);
      expect(out).toContain(mine.publicKeyB64);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('passes over an empty key file in the home folder', async () => {
    const home = join(tmp, 'empty-home');
    mkdirSync(join(home, '.huma'), { recursive: true });
    writeFileSync(join(home, '.huma', 'pk.b64'), '\n');
    vi.stubEnv('HOME', home);
    try {
      expect((await verify(() => [])).code).toBe(0);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
