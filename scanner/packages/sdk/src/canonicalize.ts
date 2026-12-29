// Canonical JSON serialization for signing/verification.
// Property keys sorted alphabetically. No whitespace. Standard JSON.stringify
// for primitives. Mirrors RFC 8785-style determinism without dragging the full
// spec in — the only thing we sign over is plain JSON-able objects from the report.
//
// Why a custom function and not a library: zero deps for the SDK is the goal,
// and the input domain is constrained (no Dates, no BigInt, no Map). Any consumer
// in any language can re-implement this trivially.
//
// ── THE undefined RULE (2026-09-01) ──────────────────────────────────────────
// This function MUST agree with JSON.stringify about `undefined`, because the
// scanner signs `canonicalize(report)` and then writes the report with
// JSON.stringify. Where the two disagree, the bytes that were signed cannot be
// reconstructed from the file, and the signature is unverifiable forever.
//
// That is not hypothetical — it shipped. `scoreWallet` always sets
// `allocation_usd` and `allocation_tokens`, which are `undefined` when the input
// CSV has no allocation columns (the normal case). The old implementation walked
// Object.keys() unconditionally and emitted the literal text
// `"allocation_usd":undefined` into the signed message — not even valid JSON —
// while JSON.stringify dropped those keys from the written file. Result: EVERY
// signed report the scanner ever wrote failed `huma verify`, which is the whole
// point of signing and the reason @huma-protocol/sdk exists.
//
// The unit tests passed throughout, because their fixtures built wallet objects
// without the optional keys present-at-all. The gap was file round-trip, and it
// is now covered by a sign -> stringify -> parse -> verify test.
//
// JSON.stringify semantics, which this now matches exactly:
//   - in an OBJECT, a key whose value is undefined is omitted entirely
//   - in an ARRAY, an undefined element becomes null (position must be kept)
//   - functions and symbols follow the same rule as undefined
// A caller that needs an explicit "no value" in the signed payload must use null.
//
// One difference on purpose: NaN and Infinity throw. JSON.stringify writes them as null,
// so a report could hold a number the signature does not cover.

/** True for values JSON.stringify refuses to represent (drops in objects, nulls in arrays). */
function isOmitted(v: unknown): boolean {
  return v === undefined || typeof v === 'function' || typeof v === 'symbol';
}

export function canonicalize(value: unknown): string {
  if (typeof value === 'number' && !Number.isFinite(value)) {
    throw new TypeError('Only finite numbers can be signed or verified');
  }
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) {
    // Array holes and undefined elements serialize as null, exactly as
    // JSON.stringify does — dropping them would shift every later index.
    return `[${value.map((v) => (isOmitted(v) ? 'null' : canonicalize(v))).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => !isOmitted(obj[k]))
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalize(obj[k])}`).join(',')}}`;
}
