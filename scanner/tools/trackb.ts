#!/usr/bin/env node
// Track B autopilot — market-validation pipeline (GO_NO_GO.md).
//
// Automates everything around outreach so the founder only does the part a
// human must do: actually talking to people. The script NEVER sends messages.
//
// Commands:
//   pnpm trackb init                 create targets.csv + outreach-log.csv (+ campaign meta)
//   pnpm trackb seed                 add built-in starter targets (public quest/launchpad orgs)
//   pnpm trackb add name=X contact=y@z channel=x event="Drop" [event-date=YYYY-MM-DD]
//   pnpm trackb list [stage=queued]  show pipeline
//   pnpm trackb next                 today's queue (weekly pacing: 5 attempts/week, soonest event first)
//   pnpm trackb log target=X channel=email notes="..."   record an attempt (stage → contacted)
//   pnpm trackb respond target=X outcome=screening|qualified|pilot|declined|ghosted [notes=...]
//   pnpm trackb draft target=X       print personalized draft (published numbers, sober voice per BRAND.md)
//   pnpm trackb status               K3/K4 gate dashboard + pace verdict
//
// Data (private staging): huma-private-staging/data/
//   targets.csv · outreach-log.csv · .campaign.json
//
// Exit codes follow scanner convention: 0 ok · 1 fatal · 2 validation error.

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SCANNER_ROOT = resolve(__dirname, '..');
const PROJECT_ROOT = resolve(SCANNER_ROOT, '..');
const OUTREACH_DIR = join(PROJECT_ROOT, 'huma-private-staging', 'data');
const TARGETS_PATH = join(OUTREACH_DIR, 'targets.csv');
const LOG_PATH = join(OUTREACH_DIR, 'outreach-log.csv');
const META_PATH = join(OUTREACH_DIR, '.campaign.json');

const WEEKLY_QUOTA = 5; // attempts per week, per GO_NO_GO Track B
const K3_DEADLINE = '2026-10-17'; // ≥20 attempts, ≥3 qualified screenings
const K4_DEADLINE = '2026-10-31'; // ≥1 pilot with dated event

export const STAGES = [
  'queued',
  'contacted',
  'screening',
  'qualified',
  'pilot',
  'declined',
  'ghosted',
] as const;
export type Stage = (typeof STAGES)[number];

export interface Target {
  name: string;
  contact: string;
  channel: string;
  event: string;
  eventDate: string; // '' if none
  stage: Stage;
  notes: string;
}

export interface LogEntry {
  date: string;
  target: string;
  channel: string;
  notes: string;
}

// ─── csv helpers (minimal, quote-aware enough for our own writes) ───

function esc(v: string): string {
  return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

function splitLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (inQ) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') inQ = false;
      else cur += c;
    } else if (c === ',') {
      out.push(cur);
      cur = '';
    } else if (c === '"') inQ = true;
    else cur += c;
  }
  out.push(cur);
  return out;
}

// ─── pure core (exported for tests) ───

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidDate(s: string): boolean {
  if (!DATE_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export function parseTargets(csv: string): Target[] {
  const out: Target[] = [];
  for (const line of csv.split(/\r?\n/)) {
    if (!line.trim() || line.startsWith('name,')) continue;
    const [name, contact, channel, event, eventDate, stage, notes] = splitLine(line);
    if (!name) continue;
    out.push({
      name,
      contact: contact ?? '',
      channel: channel ?? '',
      event: event ?? '',
      eventDate: eventDate ?? '',
      stage: (STAGES as readonly string[]).includes(stage ?? '') ? (stage as Stage) : 'queued',
      notes: notes ?? '',
    });
  }
  return out;
}

export function targetsToCsv(targets: Target[]): string {
  const header = 'name,contact,channel,event,event-date,stage,notes\n';
  return (
    header +
    targets
      .map((t) =>
        [t.name, t.contact, t.channel, t.event, t.eventDate, t.stage, t.notes].map(esc).join(',')
      )
      .join('\n') +
    '\n'
  );
}

export function parseLog(csv: string): LogEntry[] {
  const out: LogEntry[] = [];
  for (const line of csv.split(/\r?\n/)) {
    if (!line.trim() || line.startsWith('date,')) continue;
    const [date, target, channel, notes] = splitLine(line);
    if (!date || !target) continue;
    out.push({ date, target, channel: channel ?? '', notes: notes ?? '' });
  }
  return out;
}

export function logToCsv(entries: LogEntry[]): string {
  return (
    'date,target,channel,notes\n' +
    entries.map((e) => [e.date, e.target, e.channel, e.notes].map(esc).join(',')).join('\n') +
    '\n'
  );
}

// Weekly pacing: attempts made since start of the current ISO week (Monday).
export function attemptsThisWeek(entries: LogEntry[], ref = today()): number {
  const now = new Date(`${ref}T00:00:00Z`);
  const day = (now.getUTCDay() + 6) % 7; // Mon=0..Sun=6
  const monday = new Date(now);
  monday.setUTCDate(now.getUTCDate() - day);
  const mondayStr = monday.toISOString().slice(0, 10);
  return entries.filter((e) => e.date >= mondayStr && e.date <= ref).length;
}

// Targets to work today: queued, soonest dated event first, undated last,
// capped by remaining weekly quota.
export function nextQueue(
  targets: Target[],
  entries: LogEntry[],
  quota = WEEKLY_QUOTA,
  ref = today()
): Target[] {
  const remaining = Math.max(0, quota - attemptsThisWeek(entries, ref));
  return targets
    .filter((t) => t.stage === 'queued')
    .sort((a, b) => {
      if (a.eventDate && b.eventDate) return a.eventDate.localeCompare(b.eventDate);
      if (a.eventDate) return -1;
      if (b.eventDate) return 1;
      return a.name.localeCompare(b.name);
    })
    .slice(0, remaining);
}

// K3/K4 gate status — the numbers GO_NO_GO judges Track B by.
export interface GateStatus {
  attempts: number;
  qualified: number;
  pilotsWithDate: number;
  daysToK3: number;
  daysToK4: number;
  expectedAttemptsByNow: number; // at WEEKLY_QUOTA pace since campaign start
  onPace: boolean;
  k3Verdict: 'pass' | 'pending' | 'at-risk';
  k4Verdict: 'pass' | 'pending' | 'at-risk';
}

export function gateStatus(
  entries: LogEntry[],
  targets: Target[],
  campaignStart: string,
  ref = today()
): GateStatus {
  const daysBetween = (a: string, b: string) =>
    Math.round(
      (new Date(`${b}T00:00:00Z`).getTime() - new Date(`${a}T00:00:00Z`).getTime()) / 86_400_000
    );

  const attempts = entries.length;
  const qualified = targets.filter(
    (t) => t.stage === 'screening' || t.stage === 'qualified' || t.stage === 'pilot'
  ).length;
  const pilotsWithDate = targets.filter(
    (t) => t.stage === 'pilot' && isValidDate(t.eventDate)
  ).length;

  const dK3 = daysBetween(ref, K3_DEADLINE);
  const weeksLeft = Math.max(0.1, dK3 / 7);
  const weeksElapsed = Math.max(0, daysBetween(campaignStart, ref) / 7);
  const expectedAttemptsByNow = Math.floor(weeksElapsed * WEEKLY_QUOTA);
  const neededForK3 = Math.max(0, 20 - attempts);
  const onPace = attempts >= expectedAttemptsByNow;

  let k3Verdict: GateStatus['k3Verdict'] = 'pending';
  if (attempts >= 20 && qualified >= 3) k3Verdict = 'pass';
  else if (neededForK3 > weeksLeft * WEEKLY_QUOTA) k3Verdict = 'at-risk';

  let k4Verdict: GateStatus['k4Verdict'] = 'pending';
  const dK4 = daysBetween(ref, K4_DEADLINE);
  if (pilotsWithDate >= 1) k4Verdict = 'pass';
  else if (qualified === 0 && dK4 < 28) k4Verdict = 'at-risk';

  return {
    attempts,
    qualified,
    pilotsWithDate,
    daysToK3: dK3,
    daysToK4: dK4,
    expectedAttemptsByNow,
    onPace,
    k3Verdict,
    k4Verdict,
  };
}

// Outreach draft — sober voice per BRAND.md, leads with published evidence.
//
// The default AUC was 0.93 until 2026-09-01. That figure came from eval v1,
// whose negatives were random mainnet users rather than airdrop-eligible
// wallets; re-measured against the realistic population it was 0.40. Do NOT
// restore it.
//
// The honest number is 0.7663 (FPR 9.5% / FNR 62%) on the complete 2,000-wallet
// run, and 0.7669 on the partial run before it — small run-to-run variation. The
// default below is "0.76", i.e. the CURRENT run rounded DOWN. Rounding a
// classifier metric up toward a nicer number in a sales email is exactly the
// habit that produced the retired 0.93; if the two runs ever disagree, quote
// the lower one. Stating the miss rate unprompted is what makes the rest
// credible to a technical buyer. See scanner/README.md "Methodology + Results".
// asks for exactly what WEDGE.md prescribes. No hype words, no fake urgency.
export function renderDraft(t: Target, auc = '0.76', corpusSize = '25,836'): string {
  const eventLine = t.event
    ? `your ${t.event}${t.eventDate ? ` (${t.eventDate})` : ''}`
    : 'your next sybil-prone event';
  return [
    `To: ${t.contact || '<contact>'}`,
    `Subject: Sybil filtering for ${eventLine} — measured numbers, 15-minute ask?`,
    ``,
    `Hi ${t.name},`,
    ``,
    `I built HUMA, a wallet-graph sybil scanner for token distributions. Measured against airdrop-eligible wallets — not random mainnet users — ROC-AUC ${auc}, false-positive rate 9.5% at the default cut, on a ${corpusSize}-address labeled corpus. It misses roughly 3 in 5 sybils at that threshold; it ranks and evidences rather than auto-bans. Methodology and eval script are public, including the earlier run whose easier control group scored higher.`,
    ``,
    `Before ${eventLine}: we score your eligibility list in parallel with your current process. You keep the final call — HUMA surfaces and ranks wallets with per-wallet evidence; it never auto-bans.`,
    ``,
    `Do you have 15 minutes this week? Four questions decide fit — when is your next event, what do you use today, can you share post-event outcomes, and whose call is final on edge cases.`,
    ``,
    `First pilot is free in exchange for outcome labels + an anonymized case study.`,
    ``,
    `— Yassine`,
  ].join('\n');
}

// ─── starter seeds (public orgs in the WEDGE buyer list; operator personalizes) ───

const SEED_TARGETS: Array<Pick<Target, 'name' | 'channel' | 'event' | 'notes'>> = [
  {
    name: 'Galxe',
    channel: 'partnerships',
    event: 'quest campaign filtering',
    notes: 'quest platform — bot filtering at scale is their stated pain (WEDGE buyer #3)',
  },
  {
    name: 'Layer3',
    channel: 'partnerships',
    event: 'quest reward distribution',
    notes: 'quest platform (WEDGE #3)',
  },
  {
    name: 'Zealy',
    channel: 'partnerships',
    event: 'quest reward distribution',
    notes: 'quest platform (WEDGE #3)',
  },
  {
    name: 'Echo',
    channel: 'deals team',
    event: 'allocation defensibility',
    notes: 'launchpad (WEDGE #5)',
  },
  {
    name: 'Legion',
    channel: 'deals team',
    event: 'allocation defensibility',
    notes: 'launchpad (WEDGE #5)',
  },
  {
    name: 'Optimism Grants Council',
    channel: 'gov forum',
    event: 'retro funding sybil filter',
    notes: 'DAO governance (WEDGE #4); public anti-sybil work exists',
  },
];

// ─── io + cli ───

function ensureFiles(): void {
  mkdirSync(OUTREACH_DIR, { recursive: true });
  if (!existsSync(TARGETS_PATH)) writeFileSync(TARGETS_PATH, targetsToCsv([]));
  if (!existsSync(LOG_PATH)) writeFileSync(LOG_PATH, logToCsv([]));
  if (!existsSync(META_PATH)) {
    writeFileSync(
      META_PATH,
      `${JSON.stringify({ campaign_start: today(), weekly_quota: WEEKLY_QUOTA }, null, 2)}\n`
    );
  }
}

function loadAll(): { targets: Target[]; entries: LogEntry[]; campaignStart: string } {
  ensureFiles();
  const targets = parseTargets(readFileSync(TARGETS_PATH, 'utf8'));
  const entries = parseLog(readFileSync(LOG_PATH, 'utf8'));
  let campaignStart = today();
  try {
    const meta = JSON.parse(readFileSync(META_PATH, 'utf8')) as { campaign_start?: string };
    if (meta.campaign_start && isValidDate(meta.campaign_start))
      campaignStart = meta.campaign_start;
  } catch {
    // corrupt meta — fall back to today; not fatal
  }
  return { targets, entries, campaignStart };
}

function fail(msg: string, hint?: string): never {
  console.error(`\n  ✗ ${msg}${hint ? `\n    ${hint}` : ''}\n`);
  process.exit(1);
}

function validationError(msg: string, hint?: string): never {
  console.error(`\n  ✗ ${msg}${hint ? `\n    ${hint}` : ''}\n`);
  process.exit(2);
}

function parseFlags(argv: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (!a.startsWith('--')) continue;
    const eq = a.indexOf('=');
    if (eq > 0) {
      out[a.slice(2, eq)] = a.slice(eq + 1);
    } else if (i + 1 < argv.length && !argv[i + 1]!.startsWith('--')) {
      // two-token form: --name "Foo Foundation"
      // (bash strips `name="X Y"`-style args as env assignments otherwise)
      out[a.slice(2)] = argv[i + 1]!;
      i++;
    }
  }
  return out;
}

function findTarget(targets: Target[], name: string): Target {
  const t = targets.find((x) => x.name.toLowerCase() === name.toLowerCase());
  if (!t) validationError(`Unknown target "${name}"`, `See: pnpm trackb list`);
  return t;
}

function main() {
  ensureFiles();
  const cmd = process.argv[2] ?? '';
  const flags = parseFlags(process.argv.slice(3));
  const { targets, entries, campaignStart } = loadAll();

  switch (cmd) {
    case 'init': {
      console.log(
        `✓ Ready.\n  targets : ${TARGETS_PATH} (${targets.length})\n  log     : ${LOG_PATH} (${entries.length} attempts)\n  campaign start: ${campaignStart}`
      );
      break;
    }

    case 'seed': {
      let added = 0;
      for (const s of SEED_TARGETS) {
        if (targets.some((t) => t.name.toLowerCase() === s.name.toLowerCase())) continue;
        targets.push({ ...s, contact: '', eventDate: '', stage: 'queued' });
        added++;
      }
      writeFileSync(TARGETS_PATH, targetsToCsv(targets));
      console.log(
        `✓ Seeded ${added} starter targets (${targets.length} total). Personalize contacts before outreach.`
      );
      break;
    }

    case 'add': {
      const name = flags.name;
      if (!name)
        validationError(
          'add requires --name=X',
          'e.g. pnpm trackb add name="Foo Foundation" contact=a@b.c channel=email event="Q1 drop" event-date=2026-11-15'
        );
      if (targets.some((t) => t.name.toLowerCase() === name.toLowerCase()))
        validationError(
          `Target "${name}" already exists`,
          'Use a distinct name or update via list/edit.'
        );
      if (flags['event-date'] && !isValidDate(flags['event-date']))
        validationError(`Bad --event-date "${flags['event-date']}"`, 'Format: YYYY-MM-DD');
      const t: Target = {
        name,
        contact: flags.contact ?? '',
        channel: flags.channel ?? '',
        event: flags.event ?? '',
        eventDate: flags['event-date'] ?? '',
        stage: 'queued',
        notes: flags.notes ?? '',
      };
      // Warn (non-fatal) on undated adds — K4 needs dated events eventually.
      if (!t.eventDate)
        console.error(
          '  ⚠ no event-date — remember K4 requires a DATED trigger event before Oct 31'
        );
      targets.push(t);
      writeFileSync(TARGETS_PATH, targetsToCsv(targets));
      console.log(`✓ Added ${name} (${targets.length} total).`);
      break;
    }

    case 'list': {
      const stage = flags.stage as Stage | undefined;
      const rows = stage ? targets.filter((t) => t.stage === stage) : targets;
      if (rows.length === 0) {
        console.log('(none)');
        break;
      }
      for (const t of rows) {
        const date = t.eventDate ? ` · ${t.eventDate}` : '';
        console.log(
          `  [${t.stage.padEnd(9)}] ${t.name}${date}${t.contact ? ` · ${t.contact}` : ''}`
        );
      }
      console.log(`\n${rows.length} shown / ${targets.length} total`);
      break;
    }

    case 'next': {
      const queue = nextQueue(targets, entries);
      if (queue.length === 0) {
        console.log(
          attemptsThisWeek(entries) >= WEEKLY_QUOTA
            ? `Weekly quota of ${WEEKLY_QUOTA} attempts met — well paced. Back next week.`
            : 'Queue empty — add targets with `pnpm trackb add` or `seed`.'
        );
        break;
      }
      console.log(`Today's queue (${queue.length}, quota ${WEEKLY_QUOTA}/week):\n`);
      for (const t of queue) {
        console.log(renderDraft(t));
        console.log('\n' + '─'.repeat(70) + '\n');
      }
      console.log(
        'After sending each one, record it:\n  pnpm trackb log target="<name>" channel=email notes="sent v1"'
      );
      break;
    }

    case 'log': {
      const name = flags.target;
      if (!name) validationError('log requires --target=X');
      findTarget(targets, name); // validate existence
      appendFileSync(
        LOG_PATH,
        [[today(), name, flags.channel ?? '', flags.notes ?? ''].map(esc).join(',')].join('') + '\n'
      );
      // advance stage on first contact
      const t = findTarget(targets, name);
      if (t.stage === 'queued') {
        t.stage = 'contacted';
        writeFileSync(TARGETS_PATH, targetsToCsv(targets));
      }
      console.log(
        `✓ Logged attempt for ${name}. Stage: ${t.stage}. Attempts this week: ${attemptsThisWeek(entries) + 1}/${WEEKLY_QUOTA}.`
      );
      break;
    }

    case 'respond': {
      const name = flags.target;
      if (!name) validationError('respond requires --target=X');
      const outcome = flags.outcome as Stage | undefined;
      if (!outcome || !(STAGES as readonly string[]).includes(outcome))
        validationError('respond requires --outcome=screening|qualified|pilot|declined|ghosted');
      const t = findTarget(targets, name);
      t.stage = outcome;
      if (flags.notes) t.notes = t.notes ? `${t.notes}; ${flags.notes}` : flags.notes;
      writeFileSync(TARGETS_PATH, targetsToCsv(targets));
      console.log(`✓ ${name} → ${outcome}.`);
      break;
    }

    case 'edit': {
      const name = flags.target;
      if (!name) validationError('edit requires --target=X');
      const t = findTarget(targets, name);
      const edits: string[] = [];
      if (flags.contact !== undefined) {
        t.contact = flags.contact;
        edits.push(`contact=${t.contact}`);
      }
      if (flags.channel !== undefined) {
        t.channel = flags.channel;
        edits.push(`channel=${t.channel}`);
      }
      if (flags.event !== undefined) {
        t.event = flags.event;
        edits.push(`event=${t.event}`);
      }
      if (flags['event-date'] !== undefined) {
        if (!isValidDate(flags['event-date']))
          validationError(`Bad --event-date "${flags['event-date']}"`, 'Format: YYYY-MM-DD');
        t.eventDate = flags['event-date'];
        edits.push(`event-date=${t.eventDate}`);
      }
      if (flags.stage !== undefined) {
        if (!(STAGES as readonly string[]).includes(flags.stage))
          validationError(`Bad --stage "${flags.stage}"`);
        t.stage = flags.stage as Stage;
        edits.push(`stage=${t.stage}`);
      }
      if (edits.length === 0)
        validationError(
          'Nothing to edit',
          'Pass any of: --contact --channel --event --event-date --stage'
        );
      writeFileSync(TARGETS_PATH, targetsToCsv(targets));
      console.log(`✓ ${name}: ${edits.join(', ')}`);
      break;
    }

    case 'draft': {
      const name = flags.target;
      if (!name) validationError('draft requires --target=X');
      console.log(renderDraft(findTarget(targets, name)));
      break;
    }

    case 'status': {
      const g = gateStatus(entries, targets, campaignStart);
      console.log(`\n═══ Track B gates ═══`);
      console.log(
        `  attempts: ${g.attempts}/20   qualified screenings: ${g.qualified}/3   pilots w/ date: ${g.pilotsWithDate}/1`
      );
      console.log(
        `  days to K3 deadline (${K3_DEADLINE}): ${g.daysToK3}   days to K4 (${K4_DEADLINE}): ${g.daysToK4}`
      );
      console.log(
        `  pace: ${g.attempts}/${g.expectedAttemptsByNow} expected by now → ${g.onPace ? 'on pace ✓' : 'BEHIND — send more this week'}`
      );
      console.log(`  K3: ${g.k3Verdict}   K4: ${g.k4Verdict}\n`);
      break;
    }

    default:
      validationError(
        `Unknown command "${cmd}"`,
        'Commands: init | seed | add | list | edit | next | log | respond | draft | status'
      );
  }
}

// Only run as a CLI, not when imported by tests.
if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  main();
}
