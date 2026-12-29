// Verify an Ed25519-signed HUMA report.
//
// Usage:
//   import { verifyReport } from '@huma-protocol/sdk';
//   const ok = await verifyReport(signedReport, publicKeyB64);
//
// The signature covers the canonical-JSON serialization of the report payload
// MINUS the `signature` and `public_key_id` fields. Since 0.8.0 the payload repeats the
// key id as `signer_key_id`, so a changed `public_key_id` is noticed.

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

/**
 * Read the text of a report file. Use this and not `JSON.parse`: JSON allows a key to be
 * written twice and `JSON.parse` keeps the last one. A file could then show
 * `"recommended_action": "accept"` to a reader and still verify with the signed "exclude".
 *
 * It does not check the signature.
 *
 * @throws VerifyError when the text is not a JSON object, or a key is written twice.
 */
export function parseReport(text: string): SignedReport {
  if (typeof text !== 'string') throw new VerifyError('Give the text of the report');
  let report: unknown;
  try {
    report = JSON.parse(text);
  } catch {
    throw new VerifyError('The file is not valid JSON');
  }
  if (!report || typeof report !== 'object' || Array.isArray(report)) {
    throw new VerifyError('The file does not hold a report');
  }
  // Every string that is followed by a colon is a key. The text is valid JSON at this point.
  let written = 0;
  for (let i = text.indexOf('"'); i !== -1; i = text.indexOf('"', i)) {
    for (i++; text[i] !== '"'; i++) if (text[i] === '\\') i++;
    do i++;
    while (' \t\r\n'.includes(text[i]!));
    if (text[i] === ':') written++;
  }
  let kept = 0;
  const open: unknown[] = [report];
  for (let value = open.pop(); value !== undefined; value = open.pop()) {
    if (value === null || typeof value !== 'object') continue;
    if (!Array.isArray(value)) kept += Object.keys(value).length;
    for (const child of Object.values(value)) open.push(child);
  }
  if (written !== kept) {
    throw new VerifyError(
      'A key is written twice, so the file can show another value than it signs'
    );
  }
  return report as SignedReport;
}

/** 64 bytes in base64. The last letter has 4 unused bits, which must be 0. */
const SIGNATURE = /^ed25519:([A-Za-z0-9+/]{85}[AQgw]==)$/;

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

  if (signed.signer_key_id !== undefined && typeof signed.signer_key_id !== 'string') {
    throw new VerifyError('signer_key_id is not text');
  }
  if (signed.signer_key_id !== undefined && signed.signer_key_id !== signed.public_key_id) {
    throw new VerifyError(
      `The report was signed by "${signed.signer_key_id}", but its public_key_id says "${signed.public_key_id}"`
    );
  }
  const { signature, public_key_id: _ignored, ...payload } = signed;
  const encoded = SIGNATURE.exec(signature)?.[1];
  if (!encoded) {
    throw new VerifyError('The signature is not "ed25519:" and 64 bytes of base64');
  }
  let message: string;
  try {
    message = canonicalize(payload);
  } catch (err) {
    throw new VerifyError(err instanceof Error ? err.message : String(err));
  }
  return await verifyAsync(
    b64decode(encoded),
    new TextEncoder().encode(message),
    b64decode(publicKeyB64)
  );
}
