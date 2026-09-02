// Tests for `huma verify` command — exit codes for valid / invalid / missing-key paths.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { utils as edUtils, getPublicKeyAsync } from '@noble/ed25519';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type ScanReport, type SignedReport, signReport } from './score-and-sign.js';
import { runVerify } from './verify-cmd.js';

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
    delete process.env.HUMA_PUBLIC_KEY_B64;
  });

  it('exits 1 with no arguments', async () => {
    const code = await runVerify([]);
    expect(code).toBe(1);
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
});
