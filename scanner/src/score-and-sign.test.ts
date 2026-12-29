// Tests for signing and verification — what makes a report checkable.
// A signed score that verifies on tampered data would be a critical bug.

import { utils as edUtils, getPublicKeyAsync } from '@noble/ed25519';
import { describe, expect, it } from 'vitest';
import type { FeatureScores, ProbedWallet } from './features.js';
import {
  DEFAULT_THRESHOLDS,
  type ScanReport,
  scoreWallet,
  signReport,
  verifyReport,
} from './score-and-sign.js';

function emptyFeatures(): FeatureScores {
  return {
    shared_funder_penalty: 0,
    sync_timing_penalty: 0,
    common_exit_penalty: 0,
    cluster_overlap_penalty: 0,
    shared_funder_with: [],
    sync_timing_with: [],
    common_exit_with: [],
    cluster_overlap_hits: [],
    evidence: [],
  };
}

function probedWallet(overrides: Partial<ProbedWallet['probe']> = {}): ProbedWallet {
  const now = Math.floor(Date.now() / 1000);
  return {
    address: '0xabc',
    chain: 'evm',
    probe: {
      firstInboundFrom: '0xfunder',
      firstActivityTs: now - 365 * 86400,
      recentOutboundTo: [],
      txCount: 50,
      chain: 'evm',
      resolvedAddress: '0xabc',
      addressType: 'eoa',
      ...overrides,
    },
  };
}

function makeReport(overrides: Partial<ScanReport> = {}): ScanReport {
  return {
    algorithm_version: 'v0.1-poc',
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
    ...overrides,
  };
}

async function makeKeypair() {
  const sk = edUtils.randomPrivateKey();
  const pk = await getPublicKeyAsync(sk);
  return {
    privateKeyB64: Buffer.from(sk).toString('base64'),
    publicKeyB64: Buffer.from(pk).toString('base64'),
  };
}

describe('signReport + verifyReport', () => {
  it('signs and verifies a report round-trip', async () => {
    const { privateKeyB64, publicKeyB64 } = await makeKeypair();
    const report = makeReport();

    const signed = await signReport(report, privateKeyB64, 'huma_pk_test');

    expect(signed.signature.startsWith('ed25519:')).toBe(true);
    expect(signed.public_key_id).toBe('huma_pk_test');
    expect(await verifyReport(signed, publicKeyB64)).toBe(true);
  });

  it('rejects a signed report when the score has been tampered with', async () => {
    const { privateKeyB64, publicKeyB64 } = await makeKeypair();
    const report = makeReport();
    const signed = await signReport(report, privateKeyB64, 'huma_pk_test');

    // Mutate the score AFTER signing → verification must fail
    const tampered = { ...signed, wallets: [{ ...signed.wallets[0]!, score: 99 }] };
    expect(await verifyReport(tampered, publicKeyB64)).toBe(false);
  });

  it('rejects a valid signature with the wrong public key', async () => {
    const signerKeys = await makeKeypair();
    const wrongKeys = await makeKeypair();
    const signed = await signReport(makeReport(), signerKeys.privateKeyB64, 'huma_pk_test');

    expect(await verifyReport(signed, wrongKeys.publicKeyB64)).toBe(false);
  });
});

describe('scoreWallet', () => {
  it('contract addresses get score=0, confidence=1.0, and a special breakdown', () => {
    const probed = probedWallet({ addressType: 'contract' });
    const scored = scoreWallet(probed, emptyFeatures());

    expect(scored.score).toBe(0);
    expect(scored.confidence).toBe(1);
    expect(scored.age_days).toBeNull();
    expect(scored.address_type).toBe('contract');
    expect(scored.signal_breakdown[0]?.source).toBe('address_is_contract');
    expect(scored.features.evidence[0]).toMatch(/smart contract/);
  });

  it('a baseline EOA with no penalties scores in the clean band', () => {
    const probed = probedWallet({
      txCount: 100,
      firstActivityTs: Math.floor(Date.now() / 1000) - 365 * 86400 * 3,
    });
    const scored = scoreWallet(probed, emptyFeatures());

    expect(scored.address_type).toBe('eoa');
    expect(scored.score).toBeGreaterThanOrEqual(60);
    expect(scored.signal_breakdown.some((s) => s.source === 'wallet_cluster')).toBe(true);
  });

  it('penalties for shared funder + sync timing + common exit stack into wallet_cluster', () => {
    const probed = probedWallet();
    const f: FeatureScores = {
      ...emptyFeatures(),
      shared_funder_penalty: 15,
      sync_timing_penalty: 15,
      common_exit_penalty: 10,
      shared_funder_with: ['0x1'],
      sync_timing_with: ['0x2'],
      common_exit_with: ['0x3'],
    };
    const scored = scoreWallet(probed, f);

    // v0.3: wallet_cluster = max(0, 50 - 40) = 10, rescaled x2 -> 20.
    // onchain_history and time_bonus no longer contribute to the score.
    const wc = scored.signal_breakdown.find((s) => s.source === 'wallet_cluster');
    expect(wc?.contribution).toBe(20);
    // Negative breakdown rows added for each fired penalty
    expect(
      scored.signal_breakdown.some((s) => s.source === '↳ shared_funder' && s.kind === 'negative')
    ).toBe(true);
    expect(scored.signal_breakdown.some((s) => s.source === '↳ sync_timing')).toBe(true);
    expect(scored.signal_breakdown.some((s) => s.source === '↳ common_exit')).toBe(true);
  });

  it('cluster_overlap penalty appears in breakdown when it fires', () => {
    const probed = probedWallet();
    const f: FeatureScores = {
      ...emptyFeatures(),
      cluster_overlap_penalty: 20,
      cluster_overlap_hits: [
        { kind: 'direct', address: '0xabc', source: 'layerzero', confidence: 0.85, notes: '' },
      ],
    };
    const scored = scoreWallet(probed, f);

    const overlap = scored.signal_breakdown.find((s) => s.source === '↳ cluster_overlap (corpus)');
    expect(overlap).toBeDefined();
    expect(overlap?.contribution).toBe(-40); // v0.3: rescaled x2 to the 0-100 range
    expect(overlap?.kind).toBe('negative');
  });

  it('score is floored at 0 even when penalties exceed the base', () => {
    const probed = probedWallet({ txCount: 0, firstActivityTs: null });
    const f: FeatureScores = {
      ...emptyFeatures(),
      shared_funder_penalty: 15,
      sync_timing_penalty: 15,
      common_exit_penalty: 10,
      cluster_overlap_penalty: 25,
    };
    const scored = scoreWallet(probed, f);

    expect(scored.score).toBe(0);
    expect(scored.confidence).toBeGreaterThanOrEqual(0);
    expect(scored.confidence).toBeLessThanOrEqual(1);
  });

  it('handles wallets with no on-chain history (txCount 0, no firstActivityTs)', () => {
    const probed = probedWallet({ txCount: 0, firstActivityTs: null });
    const scored = scoreWallet(probed, emptyFeatures());

    expect(scored.age_days).toBeNull();
    expect(scored.tx_count).toBe(0);
    expect(scored.score).toBeGreaterThanOrEqual(0);
    expect(scored.score).toBeLessThanOrEqual(100);
  });

  it('confidence increases when corpus signals fire (vs cohort-only)', () => {
    const probed = probedWallet({ txCount: 10 });
    const cohortOnly: FeatureScores = {
      ...emptyFeatures(),
      shared_funder_penalty: 5,
      shared_funder_with: ['0xpeer'],
    };
    const withCorpus: FeatureScores = {
      ...cohortOnly,
      cluster_overlap_penalty: 10,
      cluster_overlap_hits: [
        { kind: 'direct', address: '0xabc', source: 'layerzero', confidence: 0.85, notes: '' },
      ],
    };

    const a = scoreWallet(probed, cohortOnly).confidence;
    const b = scoreWallet(probed, withCorpus).confidence;
    expect(b).toBeGreaterThan(a);
  });
});

describe('signing — canonicalize stability', () => {
  it('signs identically regardless of input key order', async () => {
    const { privateKeyB64 } = await makeKeypair();
    const r1 = makeReport({
      algorithm_version: 'v0.1-poc',
      scanned_at: '2026-05-16T00:00:00Z',
      cohort_size: 1,
    });
    // Same content, different property insertion order
    const r2: ScanReport = {
      cohort_size: 1,
      wallets: r1.wallets,
      scanned_at: '2026-05-16T00:00:00Z',
      algorithm_version: 'v0.1-poc',
    };

    const s1 = await signReport(r1, privateKeyB64, 'huma_pk_test');
    const s2 = await signReport(r2, privateKeyB64, 'huma_pk_test');
    expect(s1.signature).toBe(s2.signature);
  });

  it('signature changes when any single byte of data changes', async () => {
    const { privateKeyB64 } = await makeKeypair();
    const r = makeReport();
    const s1 = await signReport(r, privateKeyB64, 'huma_pk_test');

    const mutated = makeReport({ scanned_at: '2026-05-16T00:00:01Z' });
    const s2 = await signReport(mutated, privateKeyB64, 'huma_pk_test');
    expect(s1.signature).not.toBe(s2.signature);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Band decision + thresholds.
//
// Added after a Stryker run scored this module at 46.5% — the WORST in the
// codebase, despite it producing the verdict in every signed report. Every
// mutant of recommendation() survived, including `if (true) return 'exclude'`,
// which would have excluded every wallet in every scan with a green suite.
// `DEFAULT_THRESHOLDS = {}` also survived: nothing pinned the 30/60 cut that
// the published FPR 3.3% / FNR 56.2% figures are measured at.
// ─────────────────────────────────────────────────────────────────────────────

describe('DEFAULT_THRESHOLDS', () => {
  // These two numbers define the published operating point. Pin them.
  it('is exactly high=60, clean=80', () => {
    // v0.3 operating point from the measured sweep: T=60 gives FPR 9.51%, and
    // T=70 would reach 11.45% — over the 10% FPR limit.
    expect(DEFAULT_THRESHOLDS).toEqual({ high: 60, clean: 80 });
  });
});

/** A wallet with no penalties and deep history — lands at the top of the range. */
function cleanWallet() {
  const now = Math.floor(Date.now() / 1000);
  return scoreWallet(
    probedWallet({ txCount: 5000, firstActivityTs: now - 6 * 365 * 86400 }),
    emptyFeatures()
  );
}

/** Heavy cohort penalties — lands at the bottom. */
function dirtyFeatures(penalty: number): FeatureScores {
  return { ...emptyFeatures(), shared_funder_penalty: penalty };
}

describe('recommended_action bands', () => {
  it('excludes a contract regardless of any score', () => {
    const w = scoreWallet(probedWallet({ addressType: 'contract' }), emptyFeatures());
    expect(w.recommended_action).toBe('exclude');
    expect(w.address_type).toBe('contract');
    expect(w.score).toBe(0);
    expect(w.age_days).toBeNull();
  });

  it('accepts a clean, long-lived, high-activity wallet', () => {
    const w = cleanWallet();
    expect(w.score).toBeGreaterThanOrEqual(DEFAULT_THRESHOLDS.clean);
    expect(w.recommended_action).toBe('accept');
  });

  it('excludes a heavily penalized wallet', () => {
    const w = scoreWallet(probedWallet({ txCount: 3 }), dirtyFeatures(30));
    expect(w.score).toBeLessThan(DEFAULT_THRESHOLDS.high);
    expect(w.recommended_action).toBe('exclude');
  });

  it('sends a mid-range wallet to review, not to either extreme', () => {
    // cluster 50-15 = 35 -> score 70, between high(60) and clean(80).
    const w = scoreWallet(probedWallet({ txCount: 40 }), dirtyFeatures(15));
    expect(w.score).toBeGreaterThanOrEqual(DEFAULT_THRESHOLDS.high);
    expect(w.score).toBeLessThan(DEFAULT_THRESHOLDS.clean);
    expect(w.recommended_action).toBe('review');
  });

  // ── Boundaries. These are what kill the `<` vs `<=` mutants: set the
  //    threshold EXACTLY on a wallet's computed score and assert which side
  //    it falls. A score equal to `high` must NOT be excluded, and a score
  //    equal to `clean` must be accepted.
  it('treats score === high as review, not exclude (strict <)', () => {
    const s = cleanWallet().score;
    const w = scoreWallet(
      probedWallet({
        txCount: 5000,
        firstActivityTs: Math.floor(Date.now() / 1000) - 6 * 365 * 86400,
      }),
      emptyFeatures(),
      { high: s, clean: s + 1 }
    );
    expect(w.score).toBe(s);
    expect(w.recommended_action).toBe('review');
  });

  it('treats score === clean as accept, not review (strict <)', () => {
    const s = cleanWallet().score;
    const w = scoreWallet(
      probedWallet({
        txCount: 5000,
        firstActivityTs: Math.floor(Date.now() / 1000) - 6 * 365 * 86400,
      }),
      emptyFeatures(),
      { high: s - 1, clean: s }
    );
    expect(w.recommended_action).toBe('accept');
  });

  it('treats score just below high as exclude', () => {
    const s = cleanWallet().score;
    const w = scoreWallet(
      probedWallet({
        txCount: 5000,
        firstActivityTs: Math.floor(Date.now() / 1000) - 6 * 365 * 86400,
      }),
      emptyFeatures(),
      { high: s + 1, clean: s + 2 }
    );
    expect(w.recommended_action).toBe('exclude');
  });

  it('honors custom thresholds rather than the defaults', () => {
    const p = probedWallet({ txCount: 40 });
    const strict = scoreWallet(p, dirtyFeatures(25), { high: 95, clean: 99 });
    const lax = scoreWallet(p, dirtyFeatures(25), { high: 1, clean: 2 });
    expect(strict.recommended_action).toBe('exclude');
    expect(lax.recommended_action).toBe('accept');
  });

  it('only ever returns one of the three documented actions', () => {
    const seen = new Set<string>();
    for (const penalty of [0, 10, 25, 40, 50]) {
      for (const txCount of [0, 5, 500]) {
        seen.add(scoreWallet(probedWallet({ txCount }), dirtyFeatures(penalty)).recommended_action);
      }
    }
    for (const a of seen) expect(['exclude', 'review', 'accept']).toContain(a);
    expect(seen.size).toBeGreaterThan(1); // the bands actually differentiate
  });
});

describe('age_days', () => {
  it('computes whole days elapsed since first activity', () => {
    const now = Math.floor(Date.now() / 1000);
    const w = scoreWallet(probedWallet({ firstActivityTs: now - 100 * 86400 }), emptyFeatures());
    // Kills `now + ts` (astronomically large) and `/86400` -> `*86400`.
    expect(w.age_days).toBeGreaterThanOrEqual(99);
    expect(w.age_days).toBeLessThanOrEqual(100);
  });

  it('is null when the wallet has no first-activity timestamp', () => {
    const w = scoreWallet(probedWallet({ firstActivityTs: null }), emptyFeatures());
    expect(w.age_days).toBeNull();
  });

  it('is 0 for a wallet first seen today, not negative or null', () => {
    const w = scoreWallet(
      probedWallet({ firstActivityTs: Math.floor(Date.now() / 1000) }),
      emptyFeatures()
    );
    expect(w.age_days).toBe(0);
  });
});

describe('confidence', () => {
  // Confidence ships in every scored wallet and every signed report, yet no test
  // pinned any of its four terms — every mutant of the formula survived.
  it('is lowest for a wallet with no signals, no history and no age', () => {
    const w = scoreWallet(probedWallet({ txCount: 0, firstActivityTs: null }), emptyFeatures());
    expect(w.confidence).toBe(0);
  });

  it('adds 0.15 for having any transaction history', () => {
    const w = scoreWallet(probedWallet({ txCount: 1, firstActivityTs: null }), emptyFeatures());
    expect(w.confidence).toBeCloseTo(0.15, 2);
  });

  it('adds 0.2 per cohort signal that fired', () => {
    const base = { ...emptyFeatures(), shared_funder_with: ['0xa'] };
    const one = scoreWallet(probedWallet({ txCount: 0, firstActivityTs: null }), base);
    expect(one.confidence).toBeCloseTo(0.2, 2);

    const two = scoreWallet(probedWallet({ txCount: 0, firstActivityTs: null }), {
      ...base,
      sync_timing_with: ['0xb'],
    });
    expect(two.confidence).toBeCloseTo(0.4, 2);

    const three = scoreWallet(probedWallet({ txCount: 0, firstActivityTs: null }), {
      ...base,
      sync_timing_with: ['0xb'],
      common_exit_with: ['0xc'],
    });
    expect(three.confidence).toBeCloseTo(0.6, 2);
  });

  it('adds 0.25 for a corpus hit', () => {
    const w = scoreWallet(probedWallet({ txCount: 0, firstActivityTs: null }), {
      ...emptyFeatures(),
      cluster_overlap_hits: [
        {
          kind: 'direct' as const,
          address: '0xdead',
          source: 'layerzero',
          confidence: 0.85,
          notes: '',
        },
      ],
    });
    expect(w.confidence).toBeCloseTo(0.25, 2);
  });

  it('never exceeds 1 even when every signal fires on an old, busy wallet', () => {
    const now = Math.floor(Date.now() / 1000);
    const w = scoreWallet(probedWallet({ txCount: 9999, firstActivityTs: now - 8 * 365 * 86400 }), {
      ...emptyFeatures(),
      shared_funder_with: ['0xa'],
      sync_timing_with: ['0xb'],
      common_exit_with: ['0xc'],
      cluster_overlap_hits: [
        {
          kind: 'direct' as const,
          address: '0xdead',
          source: 'layerzero',
          confidence: 0.85,
          notes: '',
        },
      ],
    });
    expect(w.confidence).toBe(1);
  });

  it('is rounded to 2 decimal places', () => {
    const w = scoreWallet(probedWallet(), emptyFeatures());
    expect(w.confidence).toBe(Math.round(w.confidence * 100) / 100);
  });
});

describe('signal_breakdown', () => {
  it('carries wallet_cluster as the only scored contributor (v0.3)', () => {
    const w = scoreWallet(probedWallet(), emptyFeatures());
    const bySource = Object.fromEntries(w.signal_breakdown.map((b) => [b.source, b]));
    expect(bySource.wallet_cluster).toMatchObject({ max: 100, kind: 'positive' });
    // onchain_history and time_bonus were removed from the score in v0.3 after
    // measuring at ROC-AUC 0.2634 (anti-predictive) on the hard-negative corpus.
    expect(bySource.onchain_history).toBeUndefined();
    expect(bySource.time_bonus).toBeUndefined();
  });

  it('still surfaces age and tx count as top-level fields, just unscored', () => {
    const w = scoreWallet(probedWallet({ txCount: 123 }), emptyFeatures());
    expect(w.tx_count).toBe(123);
    expect(w.age_days).not.toBeNull();
  });

  it('omits penalty rows entirely when no penalty fired', () => {
    const w = scoreWallet(probedWallet(), emptyFeatures());
    expect(w.signal_breakdown.filter((b) => b.kind === 'negative')).toHaveLength(0);
    expect(w.signal_breakdown).toHaveLength(1);
  });

  // Each penalty must appear as a NEGATIVE contribution with its own cap —
  // this is the customer-facing explanation of why a wallet was flagged.
  it.each([
    ['shared_funder_penalty', '↳ shared_funder', -30],
    ['sync_timing_penalty', '↳ sync_timing', -30],
    ['common_exit_penalty', '↳ common_exit', -20],
    ['cluster_overlap_penalty', '↳ cluster_overlap (corpus)', -50],
  ])('adds a negative row for %s on the 0-100 scale', (key, source, max) => {
    const w = scoreWallet(probedWallet(), { ...emptyFeatures(), [key]: 7 });
    const row = w.signal_breakdown.find((b) => b.source === source);
    expect(row).toBeDefined();
    // Penalties are rendered on the same scale as the contribution they reduce.
    expect(row).toMatchObject({ contribution: -14, max, kind: 'negative' });
  });

  it('subtracts every penalty from the wallet_cluster contribution', () => {
    const w = scoreWallet(probedWallet(), {
      ...emptyFeatures(),
      shared_funder_penalty: 10,
      sync_timing_penalty: 5,
      common_exit_penalty: 3,
      cluster_overlap_penalty: 2,
    });
    const cluster = w.signal_breakdown.find((b) => b.source === 'wallet_cluster');
    expect(cluster?.contribution).toBe((50 - 20) * 2); // scaled to 0..100
  });

  it('floors the wallet_cluster contribution at 0 rather than going negative', () => {
    const w = scoreWallet(probedWallet(), { ...emptyFeatures(), shared_funder_penalty: 500 });
    const cluster = w.signal_breakdown.find((b) => b.source === 'wallet_cluster');
    expect(cluster?.contribution).toBe(0);
    expect(w.score).toBeGreaterThanOrEqual(0);
  });

  it('reports a contract with a single address_is_contract row', () => {
    const w = scoreWallet(probedWallet({ addressType: 'contract' }), emptyFeatures());
    expect(w.signal_breakdown).toHaveLength(1);
    expect(w.signal_breakdown[0]).toMatchObject({ source: 'address_is_contract', contribution: 0 });
  });
});

describe('what the signature covers', () => {
  it('includes the name of the key and the network of every wallet', async () => {
    const { privateKeyB64, publicKeyB64 } = await makeKeypair();
    const signed = await signReport(makeReport(), privateKeyB64, 'huma_pk_a');
    expect(signed.signer_key_id).toBe('huma_pk_a');
    const renamed = { ...signed, signer_key_id: 'huma_pk_b', public_key_id: 'huma_pk_b' };
    expect(await verifyReport(renamed, publicKeyB64)).toBe(false);
  });

  it('states the address behind a name, and nothing for a plain address', () => {
    const at = '0xABC'.toLowerCase();
    const named = { ...probedWallet({ resolvedAddress: at }), address: 'name.eth' };
    expect(scoreWallet(named, emptyFeatures()).resolved_address).toBe(at);
    const contract = { ...named, probe: { ...named.probe, addressType: 'contract' as const } };
    expect(scoreWallet(contract, emptyFeatures()).resolved_address).toBe(at);
    const plain = { ...named, address: '0xABC' };
    expect(scoreWallet(plain, emptyFeatures())).not.toHaveProperty('resolved_address');
  });

  it.each(['eoa', 'contract'] as const)(
    'states the network of a wallet of type %s',
    (addressType) => {
      const probed = { ...probedWallet({ addressType }), network: 'base' as const };
      expect(scoreWallet(probed, emptyFeatures()).network).toBe('base');
    }
  );
});

// ── File round-trip: the gap that let an unverifiable report ship ────────────
//
// Every existing signature test signed an in-memory object and verified the same
// in-memory object. None wrote the report to JSON and read it back, which is the
// only path a customer ever uses: `huma verify report.json`, or verifyReport() on
// a parsed file.
//
// That gap hid a real defect. scoreWallet ALWAYS sets allocation_usd and
// allocation_tokens, and both are undefined when the input CSV has no allocation
// columns — the normal case. canonicalize() emitted `"allocation_usd":undefined`
// into the signed bytes while JSON.stringify dropped the key from the file, so
// the signed message could not be reconstructed from what was written. Every
// signed report the scanner produced failed verification.
describe('signReport → JSON → parse → verifyReport (the path a customer actually uses)', () => {
  it('a report whose wallets came from scoreWallet verifies after a file round-trip', async () => {
    const { privateKeyB64, publicKeyB64 } = await makeKeypair();
    // Built through scoreWallet, so the optional allocation fields are present
    // on the object with the value undefined — exactly as a real scan produces.
    const probed: ProbedWallet = {
      address: '0xabc',
      chain: 'evm',
      probe: {
        firstInboundFrom: null,
        firstActivityTs: null,
        recentOutboundTo: [],
        txCount: 0,
        chain: 'evm',
        resolvedAddress: '0xabc',
        addressType: 'eoa',
      },
    };
    const scored = scoreWallet(probed, emptyFeatures());
    expect('allocation_usd' in scored).toBe(true);
    expect(scored.allocation_usd).toBeUndefined();

    const report: ScanReport = {
      algorithm_version: 'wallet-graph-test',
      scanned_at: '2026-09-01T00:00:00.000Z',
      cohort_size: 1,
      wallets: [scored],
    };
    const signed = await signReport(report, privateKeyB64, 'huma_pk_test');

    // The round trip. JSON.stringify drops undefined-valued keys; the signature
    // must still verify against what actually lands on disk.
    const fromDisk = JSON.parse(JSON.stringify(signed, null, 2));
    expect(await verifyReport(fromDisk, publicKeyB64)).toBe(true);
  });

  it('the written JSON contains no literal "undefined" token', async () => {
    const { privateKeyB64 } = await makeKeypair();
    const probed: ProbedWallet = {
      address: '0xabc',
      chain: 'evm',
      probe: {
        firstInboundFrom: null,
        firstActivityTs: null,
        recentOutboundTo: [],
        txCount: 0,
        chain: 'evm',
        resolvedAddress: '0xabc',
        addressType: 'eoa',
      },
    };
    const signed = await signReport(
      {
        algorithm_version: 'wallet-graph-test',
        scanned_at: '2026-09-01T00:00:00.000Z',
        cohort_size: 1,
        wallets: [scoreWallet(probed, emptyFeatures())],
      },
      privateKeyB64,
      'huma_pk_test'
    );
    const json = JSON.stringify(signed, null, 2);
    expect(json).not.toContain('undefined');
    expect(() => JSON.parse(json)).not.toThrow();
  });

  it('still rejects a report tampered with after being written', async () => {
    const { privateKeyB64, publicKeyB64 } = await makeKeypair();
    const signed = await signReport(makeReport(), privateKeyB64, 'huma_pk_test');
    const fromDisk = JSON.parse(JSON.stringify(signed));
    fromDisk.wallets[0].score = 99;
    expect(await verifyReport(fromDisk, publicKeyB64)).toBe(false);
  });

  it('a report carrying allocation VALUES also survives the round trip', async () => {
    const { privateKeyB64, publicKeyB64 } = await makeKeypair();
    const probed: ProbedWallet = {
      address: '0xabc',
      chain: 'evm',
      allocation_usd: 1234.5,
      allocation_tokens: 10,
      probe: {
        firstInboundFrom: null,
        firstActivityTs: null,
        recentOutboundTo: [],
        txCount: 0,
        chain: 'evm',
        resolvedAddress: '0xabc',
        addressType: 'eoa',
      },
    };
    const signed = await signReport(
      {
        algorithm_version: 'wallet-graph-test',
        scanned_at: '2026-09-01T00:00:00.000Z',
        cohort_size: 1,
        wallets: [scoreWallet(probed, emptyFeatures())],
      },
      privateKeyB64,
      'huma_pk_test'
    );
    const fromDisk = JSON.parse(JSON.stringify(signed));
    expect(fromDisk.wallets[0].allocation_usd).toBe(1234.5);
    expect(await verifyReport(fromDisk, publicKeyB64)).toBe(true);
  });
});

// ── ALGORITHM v0.3 invariants ────────────────────────────────────────────────
//
// These exist because mutation testing (2026-09-01) showed every arithmetic
// mutant on the old onchain_history / time_bonus computation surviving: the
// values were computed, `void`-ed, and asserted by nothing. The computation is
// now removed, and these tests pin the property that justified removing it, so
// a future change that re-introduces age or tx_count into the score fails here
// rather than in a customer's eligibility list.
describe('ALGORITHM v0.3 — score depends on the cluster signal alone', () => {
  it('score is unchanged by tx_count (onchain_history was removed in v0.3)', () => {
    const f = emptyFeatures();
    const quiet = scoreWallet(probedWallet({ txCount: 0 }), f).score;
    const busy = scoreWallet(probedWallet({ txCount: 100_000 }), f).score;
    expect(busy).toBe(quiet);
  });

  it('score is unchanged by wallet age (time_bonus was removed in v0.3)', () => {
    const f = emptyFeatures();
    const now = Math.floor(Date.now() / 1000);
    const fresh = scoreWallet(probedWallet({ firstActivityTs: now - 86400 }), f).score;
    const aged = scoreWallet(probedWallet({ firstActivityTs: now - 4000 * 86400 }), f).score;
    expect(aged).toBe(fresh);
    // The aged-wallet farming case the removal was meant to defeat: an old,
    // busy wallet sitting in a tight cluster must still score as the cluster says.
    const clustered: FeatureScores = {
      ...f,
      cluster_overlap_penalty: 25,
      shared_funder_penalty: 15,
      shared_funder_with: ['0xsibling'],
    };
    const agedFarmer = scoreWallet(
      probedWallet({ firstActivityTs: now - 4000 * 86400, txCount: 50_000 }),
      clustered
    );
    expect(agedFarmer.score).toBe(20); // (50 - 40) * 2
    expect(agedFarmer.recommended_action).toBe('exclude');
  });

  it('age still moves CONFIDENCE — the term the score no longer uses', () => {
    // Pins the seconds-per-year divisor. A mutant turning `365.25 * 86400` into
    // `365.25 / 86400` survived until this assertion existed.
    const f = emptyFeatures();
    const now = Math.floor(Date.now() / 1000);
    const young = scoreWallet(probedWallet({ firstActivityTs: now - 30 * 86400 }), f).confidence;
    const old = scoreWallet(probedWallet({ firstActivityTs: now - 800 * 86400 }), f).confidence;
    expect(old).toBeGreaterThan(young);
    // 2 years or older saturates the age term at its full 0.1 weight; with
    // tx_count > 0 contributing 0.15 and no cohort/corpus signals, that is 0.25.
    expect(old).toBeCloseTo(0.25, 5);
    // A 30-day wallet gets 0.15 + 0.1*(30/730) ≈ 0.154 -> rounded to 0.15.
    expect(young).toBeCloseTo(0.15, 2);
  });

  it('age_days and tx_count are still reported even though they do not score', () => {
    // Removing the computation must not remove the operator-facing fields.
    const now = Math.floor(Date.now() / 1000);
    const w = scoreWallet(
      probedWallet({ firstActivityTs: now - 500 * 86400, txCount: 77 }),
      emptyFeatures()
    );
    expect(w.age_days).toBe(500);
    expect(w.tx_count).toBe(77);
  });
});

// Every field below travels inside the signed payload, so a wrong value is a
// wrong value a customer can verify the signature of. Mutation testing left
// these three unpinned: `label: x ?? null` mutated to `x && null` (which nulls
// a real label), and the contract row's `kind: 'negative'` mutated to `''`.
describe('signed payload fields that mutation testing left unpinned', () => {
  it('carries the operator-supplied label through, on the EOA path', () => {
    const w = scoreWallet({ ...probedWallet(), label: 'whale-07' }, emptyFeatures());
    expect(w.label).toBe('whale-07');
  });

  it('carries the operator-supplied label through, on the contract path', () => {
    const w = scoreWallet(
      { ...probedWallet({ addressType: 'contract' }), label: 'binance-hot-14' },
      emptyFeatures()
    );
    expect(w.address_type).toBe('contract');
    expect(w.label).toBe('binance-hot-14');
  });

  it('reports label as null — never undefined — when none was supplied', () => {
    // null and undefined are not interchangeable here: canonicalize() drops an
    // undefined key entirely, so the signed bytes would differ from the shape
    // the SDK's types promise.
    const w = scoreWallet(probedWallet(), emptyFeatures());
    expect(w.label).toBeNull();
  });

  it("tags the contract breakdown row kind as 'negative'", () => {
    const w = scoreWallet(probedWallet({ addressType: 'contract' }), emptyFeatures());
    expect(w.signal_breakdown).toHaveLength(1);
    expect(w.signal_breakdown[0]).toMatchObject({
      source: 'address_is_contract',
      contribution: 0,
      max: 0,
      kind: 'negative',
    });
  });
});
