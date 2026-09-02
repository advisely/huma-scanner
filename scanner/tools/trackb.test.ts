// Track B autopilot tests — pacing, gates, parsing happy + non-happy paths.
// These functions drive the K3/K4 kill-criteria accounting, so they're load-bearing.

import { describe, expect, it } from 'vitest';
import {
  type LogEntry,
  type Target,
  attemptsThisWeek,
  gateStatus,
  isValidDate,
  logToCsv,
  nextQueue,
  parseLog,
  parseTargets,
  renderDraft,
  targetsToCsv,
} from './trackb.js';

const T = (over: Partial<Target>): Target => ({
  name: 'X',
  contact: '',
  channel: '',
  event: '',
  eventDate: '',
  stage: 'queued',
  notes: '',
  ...over,
});

const E = (date: string, target = 'X'): LogEntry => ({ date, target, channel: 'email', notes: '' });

describe('isValidDate', () => {
  it('accepts real dates', () => expect(isValidDate('2026-10-17')).toBe(true));
  it('rejects malformed input (non-happy)', () => {
    expect(isValidDate('17-10-2026')).toBe(false);
    expect(isValidDate('2026-13-01')).toBe(false); // month 13
    expect(isValidDate('')).toBe(false);
    expect(isValidDate('not-a-date')).toBe(false);
  });
});

describe('parseTargets / round-trip', () => {
  it('parses rows with quoted commas intact (happy path)', () => {
    const csv = targetsToCsv([
      T({ name: 'A, Inc', notes: 'met at event, follow up' }),
      T({ name: 'B', stage: 'qualified', eventDate: '2026-11-15' }),
    ]);
    const back = parseTargets(csv);
    expect(back).toHaveLength(2);
    expect(back[0]!.name).toBe('A, Inc');
    expect(back[0]!.notes).toBe('met at event, follow up');
    expect(back[1]!.stage).toBe('qualified');
  });

  it('defaults unknown stages to queued instead of crashing (non-happy)', () => {
    const back = parseTargets(
      'name,contact,channel,event,event-date,stage,notes\nZ,c,e,ev,,weird,\n'
    );
    expect(back[0]!.stage).toBe('queued');
  });

  it('returns empty for empty csv (non-happy)', () => {
    expect(parseTargets('')).toEqual([]);
    expect(parseTargets('name,contact,channel,event,event-date,stage,notes\n')).toEqual([]);
  });
});

describe('parseLog', () => {
  it('round-trips entries', () => {
    const back = parseLog(logToCsv([E('2026-08-24'), E('2026-08-25', 'Y')]));
    expect(back).toHaveLength(2);
    expect(back[1]!.target).toBe('Y');
  });
  it('skips malformed rows without crashing (non-happy)', () => {
    const back = parseLog('date,target,channel,notes\n\nonlyonefield\n');
    expect(back).toHaveLength(0);
  });
});

describe('attemptsThisWeek (ISO week, Monday start)', () => {
  const entries = [E('2026-08-24'), E('2026-08-25'), E('2026-08-19'), E('2026-08-30')];
  it('counts only attempts made so far in the ref date week', () => {
    // Ref Wed Aug 26 → week is Aug 24–30; counts 24 & 25.
    // 08-19 is last week; 08-30 is later this week but hasn't happened yet.
    expect(attemptsThisWeek(entries, '2026-08-26')).toBe(2);
  });
  it('is zero with no entries (non-happy)', () => {
    expect(attemptsThisWeek([], '2026-08-26')).toBe(0);
  });
});

describe('nextQueue', () => {
  const targets = [
    T({ name: 'undated', stage: 'queued' }),
    T({ name: 'sooner', stage: 'queued', eventDate: '2026-09-15' }),
    T({ name: 'later', stage: 'queued', eventDate: '2026-12-01' }),
    T({ name: 'done', stage: 'contacted', eventDate: '2026-09-01' }), // not queued → excluded
  ];

  it('sorts soonest dated event first, undated last', () => {
    const q = nextQueue(targets, [], 10);
    expect(q.map((t) => t.name)).toEqual(['sooner', 'later', 'undated']);
  });

  it('respects remaining weekly quota after logged attempts', () => {
    const entries = [E('2026-08-24', 'a'), E('2026-08-25', 'b')]; // Mon+Tue of that week
    const q = nextQueue(targets, entries, 5, '2026-08-26');
    expect(q).toHaveLength(3); // 5 − 2 = 3 remaining
  });

  it('returns empty when quota exhausted (non-happy path / pacing guard)', () => {
    // Five attempts Mon–Fri of the ref week (ref Sat Aug 29) → quota met.
    const entries = ['2026-08-24', '2026-08-25', '2026-08-26', '2026-08-27', '2026-08-28'].map(
      (d) => E(d)
    );
    expect(nextQueue(targets, entries, 5, '2026-08-29')).toHaveLength(0);
  });

  it('handles all-contacted pipeline (non-happy)', () => {
    expect(nextQueue([T({ name: 'done', stage: 'pilot' })], [], 5)).toHaveLength(0);
  });
});

describe('gateStatus — K3/K4 accounting', () => {
  it('pass when 20+ attempts and 3+ qualified', () => {
    const entries = Array.from({ length: 20 }, (_, i) => E('2026-09-01', `t${i}`));
    const targets = [
      T({ name: 'a', stage: 'qualified' }),
      T({ name: 'b', stage: 'screening' }),
      T({ name: 'c', stage: 'screening' }),
    ];
    const g = gateStatus(entries, targets, '2026-08-24', '2026-09-15');
    expect(g.k3Verdict).toBe('pass');
    expect(g.attempts).toBe(20);
  });

  it('at-risk when remaining attempts exceed weekly capacity before K3 deadline', () => {
    // Start late: only ~2 weeks to Oct 17 but 0 attempts → need 20 > 2×5.
    const g = gateStatus([], [], '2026-10-05', '2026-10-06');
    expect(g.k3Verdict).toBe('at-risk');
  });

  it('pending while achievable', () => {
    const g = gateStatus([E('2026-08-25')], [], '2026-08-24', '2026-08-26');
    expect(g.k3Verdict).toBe('pending');
    expect(g.onPace).toBe(true); // 1 attempt vs expected 0–1 in week one
  });

  it('K4 passes on pilot with valid dated event', () => {
    const g = gateStatus(
      [],
      [T({ name: 'a', stage: 'pilot', eventDate: '2026-11-15' })],
      '2026-08-24',
      '2026-09-01'
    );
    expect(g.k4Verdict).toBe('pass');
  });

  it('K4 at-risk when zero qualified and < 28 days left (non-happy)', () => {
    const g = gateStatus([], [], '2026-08-24', '2026-10-10');
    expect(g.k4Verdict).toBe('at-risk');
  });
});

describe('renderDraft', () => {
  it('includes evidence numbers and the free-pilot offer (happy path)', () => {
    const d = renderDraft(
      T({ name: 'Foo', contact: 'a@b.c', event: 'Q4 drop', eventDate: '2026-11-01' })
    );
    expect(d).toContain('ROC-AUC 0.76');
    // Guard against the superseded eval v1 figure ever returning to a buyer-facing
    // draft: 0.93 was measured against random mainnet users, and re-measured
    // against airdrop-eligible wallets it was 0.40.
    expect(d).not.toContain('0.93');
    // Same guard for the figure retired on 2026-09-01. The complete-cohort run
    // measured 0.7663, which conventional rounding would render as "0.77" — we
    // deliberately round a classifier metric DOWN in buyer-facing copy, so the
    // draft says 0.76. CLAUDE.md lesson #10 — a retired number gets a regression
    // test, including in default arguments.
    expect(d).not.toContain('0.77');
    // FPR must track the run the AUC came from, not drift from it.
    expect(d).toContain('false-positive rate 9.5%');
    // The miss rate must be stated unprompted — it is what makes the rest credible.
    expect(d).toMatch(/misses roughly 3 in 5/);
    expect(d).toContain('25,836'); // corpus grew: layerzero + hop
    expect(d).toContain('Q4 drop (2026-11-01)');
    expect(d).toContain('rather than auto-bans'); // WEDGE.md decision-support framing
    expect(d).toContain('To: a@b.c');
  });

  it('falls back gracefully without event or contact (non-happy inputs)', () => {
    const d = renderDraft(T({ name: 'Bar' }));
    expect(d).toContain('your next sybil-prone event');
    expect(d).toContain('<contact>');
  });
});
