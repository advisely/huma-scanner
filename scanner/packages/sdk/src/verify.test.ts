// SDK round-trip: sign on the scanner side (simulated here with @noble/ed25519),
// verify with the SDK's public verifyReport. Mirrors the kinds of tampering checks
// a downstream consumer will rely on.

import { utils as edUtils, getPublicKeyAsync, signAsync } from '@noble/ed25519';
import { describe, expect, it } from 'vitest';
import { canonicalize } from './canonicalize.js';
import type { ScanReport, SignedReport } from './types.js';
import { VerifyError, verifyReport } from './verify.js';

async function makeKeypair() {
  const sk = edUtils.randomPrivateKey();
  const pk = await getPublicKeyAsync(sk);
  return {
    privateKeyB64: Buffer.from(sk).toString('base64'),
    publicKeyB64: Buffer.from(pk).toString('base64'),
  };
}

async function signLocally(
  report: ScanReport,
  privateKeyB64: string,
  publicKeyId: string
): Promise<SignedReport> {
  const privateKey = new Uint8Array(Buffer.from(privateKeyB64, 'base64'));
  const message = new TextEncoder().encode(canonicalize(report));
  const sig = await signAsync(message, privateKey);
  return {
    ...report,
    public_key_id: publicKeyId,
    signature: `ed25519:${Buffer.from(sig).toString('base64')}`,
  };
}

function fixtureReport(): ScanReport {
  return {
    algorithm_version: 'wallet-graph-v0.2',
    scanned_at: '2026-05-16T00:00:00Z',
    cohort_size: 1,
    wallets: [
      {
        address: '0xab12',
        chain: 'evm',
        label: 'sdk-test',
        score: 72,
        confidence: 0.5,
        age_days: 100,
        tx_count: 10,
        address_type: 'eoa',
        recommended_action: 'accept',
        signal_breakdown: [
          { source: 'wallet_cluster', contribution: 50, max: 50, kind: 'positive' },
        ],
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

describe('@huma-protocol/sdk verifyReport', () => {
  it('round-trips a signed report', async () => {
    const { privateKeyB64, publicKeyB64 } = await makeKeypair();
    const signed = await signLocally(fixtureReport(), privateKeyB64, 'huma_pk_sdk_test');
    expect(await verifyReport(signed, publicKeyB64)).toBe(true);
  });

  it('rejects a tampered score', async () => {
    const { privateKeyB64, publicKeyB64 } = await makeKeypair();
    const signed = await signLocally(fixtureReport(), privateKeyB64, 'huma_pk_sdk_test');
    const tampered: SignedReport = {
      ...signed,
      wallets: [{ ...signed.wallets[0]!, score: 99 }],
    };
    expect(await verifyReport(tampered, publicKeyB64)).toBe(false);
  });

  it('throws on missing signature', async () => {
    const { publicKeyB64 } = await makeKeypair();
    const bad = { ...fixtureReport(), public_key_id: 'x' } as unknown as SignedReport;
    await expect(verifyReport(bad, publicKeyB64)).rejects.toThrow(VerifyError);
  });

  it('throws on missing public_key_id', async () => {
    const { publicKeyB64 } = await makeKeypair();
    const bad = { ...fixtureReport(), signature: 'ed25519:abc' } as unknown as SignedReport;
    await expect(verifyReport(bad, publicKeyB64)).rejects.toThrow(VerifyError);
  });

  it('enforces expectedPublicKeyId when provided', async () => {
    const { privateKeyB64, publicKeyB64 } = await makeKeypair();
    const signed = await signLocally(fixtureReport(), privateKeyB64, 'huma_pk_signer_a');
    await expect(
      verifyReport(signed, publicKeyB64, { expectedPublicKeyId: 'huma_pk_signer_b' })
    ).rejects.toThrow(VerifyError);
  });

  it('canonicalize is property-order invariant', () => {
    const a = canonicalize({ b: 1, a: 2, nested: { z: 1, y: 2 } });
    const b = canonicalize({ a: 2, b: 1, nested: { y: 2, z: 1 } });
    expect(a).toBe(b);
  });
});
