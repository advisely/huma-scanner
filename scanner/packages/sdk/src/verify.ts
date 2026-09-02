// Verify an Ed25519-signed HUMA report.
//
// Usage:
//   import { verifyReport } from '@huma-protocol/sdk';
//   const ok = await verifyReport(signedReport, publicKeyB64);
//
// The signature covers the canonical-JSON serialization of the report payload
// MINUS the `signature` field. `public_key_id` is included in the signed payload
// so the signer's identity can't be silently swapped.

import { verifyAsync } from '@noble/ed25519';
import { canonicalize } from './canonicalize.js';
import type { SignedReport } from './types.js';

function b64decode(s: string): Uint8Array {
  return new Uint8Array(Buffer.from(s, 'base64'));
}

export interface VerifyOptions {
  /**
   * If supplied, the public_key_id field on the report must match. Use this when
   * you have a registry of keys and want to be sure the report was signed by a
   * specific known key.
   */
  expectedPublicKeyId?: string;
}

export class VerifyError extends Error {}

export async function verifyReport(
  signed: SignedReport,
  publicKeyB64: string,
  opts: VerifyOptions = {}
): Promise<boolean> {
  if (!signed || typeof signed !== 'object') {
    throw new VerifyError('Report is not an object');
  }
  if (!signed.signature || typeof signed.signature !== 'string') {
    throw new VerifyError('Report has no signature field');
  }
  if (!signed.public_key_id || typeof signed.public_key_id !== 'string') {
    throw new VerifyError('Report has no public_key_id field');
  }
  if (opts.expectedPublicKeyId && signed.public_key_id !== opts.expectedPublicKeyId) {
    throw new VerifyError(
      `public_key_id mismatch — expected "${opts.expectedPublicKeyId}", got "${signed.public_key_id}"`
    );
  }

  const { signature, public_key_id: _ignored, ...payload } = signed;
  const sigBytes = b64decode(signature.replace(/^ed25519:/, ''));
  const message = new TextEncoder().encode(canonicalize(payload));
  return await verifyAsync(sigBytes, message, b64decode(publicKeyB64));
}
