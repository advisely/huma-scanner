// SDK round-trip: sign on the scanner side (simulated here with @noble/ed25519),
// verify with the SDK's public verifyReport. Mirrors the kinds of tampering checks
// a downstream consumer will rely on.

import { utils as edUtils, getPublicKeyAsync, signAsync } from '@noble/ed25519';
import { describe, expect, it } from 'vitest';
import { canonicalize } from './canonicalize.js';
import type { ScanReport, SignedReport } from './types.js';
import { VerifyError, parseReport, verifyReport } from './verify.js';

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

  it('checks the signed key id against the one outside the signature', async () => {
    const { privateKeyB64, publicKeyB64 } = await makeKeypair();
    const report = { ...fixtureReport(), signer_key_id: 'key_a' };
    expect(
      await verifyReport(await signLocally(report, privateKeyB64, 'key_a'), publicKeyB64)
    ).toBe(true);
    const odd = await signLocally(
      { ...report, signer_key_id: { toString: 1 } as never },
      privateKeyB64,
      'key_a'
    );
    await expect(verifyReport(odd, publicKeyB64)).rejects.toThrow(VerifyError);
    // public_key_id is not covered by the signature, so anyone can change it.
    const renamed = await signLocally(report, privateKeyB64, 'key_b');
    await expect(verifyReport(renamed, publicKeyB64)).rejects.toThrow(/signed by "key_a".*"key_b"/);
  });

  it.each([Number.POSITIVE_INFINITY, Number.NaN])(
    'refuses the number %s, which JSON cannot hold',
    async (value) => {
      const { privateKeyB64, publicKeyB64 } = await makeKeypair();
      const signed = await signLocally(fixtureReport(), privateKeyB64, 'k');
      signed.wallets[0]!.score = value;
      await expect(verifyReport(signed, publicKeyB64)).rejects.toThrow(VerifyError);
      expect(() => canonicalize({ score: value })).toThrow(/finite/);
    }
  );

  it('refuses a signature that is not ed25519: and 64 bytes of base64', async () => {
    const { privateKeyB64, publicKeyB64 } = await makeKeypair();
    const signed = await signLocally(fixtureReport(), privateKeyB64, 'k');
    const raw = signed.signature.slice('ed25519:'.length);
    for (const signature of [
      raw,
      `ED25519:${raw}`,
      `ed25519:${raw}AAAA`,
      `ed25519:${raw.slice(4)}`,
      `ed25519: ${raw}`,
      `ed25519:${raw}\n`,
      // The last letter holds 4 bits that are not part of the signature.
      `ed25519:${raw.slice(0, 85)}${raw[85] === 'B' ? 'C' : 'B'}==`,
      `ed25519:${raw.replaceAll('=', '')}`,
      'ed25519:',
    ]) {
      await expect(verifyReport({ ...signed, signature }, publicKeyB64)).rejects.toThrow(
        VerifyError
      );
    }
  });

  it('canonicalize is property-order invariant', () => {
    const a = canonicalize({ b: 1, a: 2, nested: { z: 1, y: 2 } });
    const b = canonicalize({ a: 2, b: 1, nested: { y: 2, z: 1 } });
    expect(a).toBe(b);
  });
});

describe('parseReport', () => {
  const text =
    '{"wallets":[{"address":"0xa","recommended_action":"exclude"}],"note":"a \\"b\\": c"}';

  it('refuses what is not text, which plain JavaScript can pass', () => {
    expect(() => parseReport(Buffer.from(text) as unknown as string)).toThrow(VerifyError);
  });

  it('reads a report, also with text that looks like a key', () => {
    expect(parseReport(text)).toEqual(JSON.parse(text));
    expect(parseReport(JSON.stringify(JSON.parse(text), null, 2))).toEqual(JSON.parse(text));
  });

  it.each([
    ['a plain key', '"recommended_action"'],
    ['an escaped key', '"recommended_actio\\u006e"'],
  ])('refuses a verdict that is written twice, with %s', (_, key) => {
    const twice = text.replace('"address"', `${key}:"accept","address"`);
    // JSON.parse keeps the signed verdict, so the signature alone would not notice.
    expect(JSON.parse(twice)).toEqual(JSON.parse(text));
    expect(() => parseReport(twice)).toThrow(/twice/);
  });

  it('counts a __proto__ key like any other', () => {
    expect(() => parseReport('{"__proto__":1,"__proto__":2}')).toThrow(/twice/);
    expect(() => parseReport('{"__proto__":1}')).not.toThrow();
  });

  it.each(['null', '3', '"text"', '[]', '', '{"a":'])('refuses %j', (bad) => {
    expect(() => parseReport(bad)).toThrow(VerifyError);
  });

  it('reads a text with millions of escapes', () => {
    const note = '\\n'.repeat(5_000_000);
    expect(parseReport(`{"note":"${note}"}`)).toHaveProperty('note');
  });

  it('reads a list of 200,000 wallets', () => {
    const wallets = Array.from({ length: 200_000 }, (_, i) => ({ address: String(i) }));
    expect(parseReport(JSON.stringify({ wallets })).wallets).toHaveLength(200_000);
  });
});
