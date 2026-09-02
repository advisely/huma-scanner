#!/usr/bin/env node
// Ingest sybil-flagged wallets from hop-protocol/hop-airdrop GitHub issues.
//
// Background: Hop ran a community sybil review via GitHub issues. The repo
// has hundreds of issues where users either reported sybils or were themselves
// flagged. Bodies + comments contain the wallet addresses being discussed.
// This script pulls them via the public Issues API.
//
// GitHub API rate limits:
//   - 60 req/hr unauthenticated
//   - 5,000 req/hr with a personal-access token (GITHUB_TOKEN env)
// Pulling ~500 issues with comments costs ~600 requests → token strongly recommended.
//
// Usage:
//   GITHUB_TOKEN=$(cat ~/.huma/github_token) pnpm tsx tools/ingest-hop-issues.ts
//   pnpm tsx tools/ingest-hop-issues.ts --dry-run
//   pnpm tsx tools/ingest-hop-issues.ts --since=2026-01-01    # only issues updated since
//
// What it does:
//   1. Lists issues from hop-protocol/hop-airdrop (paginated)
//   2. Fetches comments on each issue
//   3. Extracts 0x... addresses from issue body + comments
//   4. Conservative confidence (0.65) — these are community reports, not
//      maintainer-confirmed. Hop has not officially blessed every address.
//   5. Upserts to Postgres or appends to CSV (same fork as ingest-eth-labels.ts)

import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = resolve(__dirname, '..');
const OUT_CSV_PATH = join(process.cwd(), 'data', 'sybil-corpus.csv');

const REPO = 'hop-protocol/hop-airdrop';
const GITHUB_API = 'https://api.github.com';
// "sybil" label is the canonical filter — issues tagged for review by maintainers.
// If you want broader coverage (community-raised but not yet labelled), drop the
// label filter and accept noisier results.
// The repo has no `sybil` label — this filter silently matched ZERO issues from
// the day it was written, which is why the corpus stayed single-source. The real
// labels are: Valid Report / Invalid Report / Needs More Information /
// Submitted After Deadline / "10 to 20 addresses". `Valid Report` is the set of
// community-confirmed sybil reports; `Invalid Report` must stay excluded.
// Verified against the live API 2026-08-31.
const LABEL_FILTER = 'Valid Report';
const PER_PAGE = 100;
const HOP_CONFIDENCE = 0.65;

interface GithubIssue {
  number: number;
  title: string;
  body: string | null;
  comments: number;
  updated_at: string;
  comments_url: string;
  pull_request?: unknown; // present if this is a PR (we skip PRs)
}

interface GithubComment {
  body: string;
}

const ADDRESS_RE = /\b0x[a-fA-F0-9]{40}\b/g;

function parseFlags(argv: string[]): { dryRun: boolean; since?: string } {
  const f: { dryRun: boolean; since?: string } = { dryRun: false };
  for (const a of argv) {
    if (a === '--dry-run') f.dryRun = true;
    else if (a.startsWith('--since=')) f.since = a.slice('--since='.length);
  }
  return f;
}

async function ghFetch<T>(url: string): Promise<T> {
  const headers: Record<string, string> = {
    accept: 'application/vnd.github+json',
    'user-agent': 'huma-protocol-corpus-ingest',
  };
  if (process.env.GITHUB_TOKEN) {
    headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }
  const res = await fetch(url, { headers });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`GitHub API ${res.status} ${url}: ${body.slice(0, 200)}`);
  }
  // Warn on low rate-limit remaining
  const remaining = Number(res.headers.get('x-ratelimit-remaining') ?? '0');
  if (remaining < 50) {
    console.warn(`[hop-issues] WARN: only ${remaining} GitHub API requests remaining this hour`);
  }
  return (await res.json()) as T;
}

async function listIssues(since?: string): Promise<GithubIssue[]> {
  const all: GithubIssue[] = [];
  let page = 1;
  for (;;) {
    const params = new URLSearchParams({
      labels: LABEL_FILTER,
      state: 'all',
      per_page: String(PER_PAGE),
      page: String(page),
    });
    if (since) params.set('since', since);
    const url = `${GITHUB_API}/repos/${REPO}/issues?${params.toString()}`;
    const batch = await ghFetch<GithubIssue[]>(url);
    if (batch.length === 0) break;
    // Filter out PRs (the issues endpoint returns both)
    for (const i of batch) {
      if (!i.pull_request) all.push(i);
    }
    if (batch.length < PER_PAGE) break;
    page++;
    if (page > 50) {
      console.warn(`[hop-issues] aborting at page ${page} (safety cap)`);
      break;
    }
  }
  return all;
}

async function fetchComments(commentsUrl: string): Promise<GithubComment[]> {
  return await ghFetch<GithubComment[]>(`${commentsUrl}?per_page=${PER_PAGE}`);
}

function extractAddresses(text: string | null | undefined): Set<string> {
  if (!text) return new Set();
  const out = new Set<string>();
  const matches = text.match(ADDRESS_RE);
  if (!matches) return out;
  for (const m of matches) {
    out.add(m.toLowerCase());
  }
  return out;
}

async function loadExistingCorpus(): Promise<Set<string>> {
  if (!existsSync(OUT_CSV_PATH)) return new Set();
  const text = await readFile(OUT_CSV_PATH, 'utf8');
  const out = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.startsWith('#') || line.startsWith('address,')) continue;
    const addr = line.split(',')[0]?.trim().toLowerCase();
    if (addr) out.add(addr);
  }
  return out;
}

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  if (!process.env.GITHUB_TOKEN) {
    console.warn(
      '[hop-issues] WARN: no GITHUB_TOKEN env — limited to 60 requests/hour. Set it via ~/.huma/github_token.'
    );
  }
  console.log(`[hop-issues] listing issues from ${REPO} (label=${LABEL_FILTER})`);

  const issues = await listIssues(flags.since);
  console.log(`[hop-issues] found ${issues.length} issues`);

  // A zero-issue result is a broken filter, not a quiet day. Exiting 0 here is
  // what let a wrong LABEL_FILTER masquerade as a successful no-op for months.
  // An incremental run (--since) legitimately returns 0, so only guard the full run.
  if (issues.length === 0 && !flags.since) {
    console.error(
      `[hop-issues] ABORT: label "${LABEL_FILTER}" matched no issues in ${REPO}.\n` +
        '  That is a broken filter, not an empty upstream. Check the repo labels:\n' +
        `  gh api repos/${REPO}/labels --jq '.[].name'`
    );
    process.exit(1);
  }

  const collected = new Map<string, { issueNumbers: number[] }>();

  for (const issue of issues) {
    const addrs = new Set<string>([
      ...extractAddresses(issue.title),
      ...extractAddresses(issue.body),
    ]);
    if (issue.comments > 0) {
      try {
        const comments = await fetchComments(issue.comments_url);
        for (const c of comments) {
          for (const a of extractAddresses(c.body)) addrs.add(a);
        }
      } catch (err) {
        // Constant format string + positional args — avoid format-specifier
        // injection if `err.message` ever contains a `%s`-style token.
        console.warn(
          '[hop-issues] comments fetch failed for issue %d: %s',
          issue.number,
          String(err)
        );
      }
    }
    for (const a of addrs) {
      const cur = collected.get(a) ?? { issueNumbers: [] };
      cur.issueNumbers.push(issue.number);
      collected.set(a, cur);
    }
  }

  console.log(`[hop-issues] extracted ${collected.size.toLocaleString()} distinct addresses`);

  if (flags.dryRun) {
    console.log('[hop-issues] --dry-run: not writing');
    for (const [addr, meta] of [...collected.entries()].slice(0, 10)) {
      console.log(`  ${addr}  issues: ${meta.issueNumbers.slice(0, 3).join(',')}…`);
    }
    return;
  }

  // Postgres path
  if (process.env.PGPASSFILE && process.env.HUMA_PG_HOST !== 'skip') {
    console.log('[hop-issues] PGPASSFILE detected — upserting to Postgres');
    await upsertToPostgres(collected);
    return;
  }

  // CSV append path
  console.log(`[hop-issues] writing CSV → ${OUT_CSV_PATH}`);
  await mkdir(dirname(OUT_CSV_PATH), { recursive: true });
  const existing = await loadExistingCorpus();
  const newRows: string[] = [];
  let added = 0;
  for (const [addr, meta] of collected.entries()) {
    if (existing.has(addr)) continue;
    const notes = `hop GH issues #${meta.issueNumbers.slice(0, 5).join(',')}`;
    newRows.push(`${addr},evm,hop,${HOP_CONFIDENCE.toFixed(2)},${escapeCsv(notes)}`);
    added++;
  }

  if (added === 0) {
    console.log('[hop-issues] no new addresses to add');
    return;
  }

  const existingText = existsSync(OUT_CSV_PATH)
    ? await readFile(OUT_CSV_PATH, 'utf8')
    : 'address,chain,source,confidence,notes\n';
  const ensureNewline = existingText.endsWith('\n') ? '' : '\n';
  await writeFile(OUT_CSV_PATH, `${existingText}${ensureNewline}${newRows.join('\n')}\n`);
  console.log(`[hop-issues] appended ${added.toLocaleString()} new addresses`);
}

function escapeCsv(s: string): string {
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

async function upsertToPostgres(collected: Map<string, { issueNumbers: number[] }>): Promise<void> {
  const { spawnSync } = await import('node:child_process');
  const tsv = [...collected.entries()]
    .map(([addr, meta]) => {
      const notes = `hop GH issues #${meta.issueNumbers.slice(0, 5).join(',')}`.replace(/\t/g, ' ');
      return `${addr}\tevm\thop\t${HOP_CONFIDENCE.toFixed(2)}\t${notes}`;
    })
    .join('\n');
  const sql = `
    CREATE TEMP TABLE _tmp_sybil (address TEXT, chain TEXT, source TEXT, confidence NUMERIC, notes TEXT);
    COPY _tmp_sybil FROM STDIN WITH (FORMAT text, DELIMITER E'\\t');
${tsv}
\\.
    INSERT INTO sybil_labels (address, chain, source, confidence, notes, last_seen)
      SELECT address, chain, source, confidence, notes, now() FROM _tmp_sybil
    ON CONFLICT (address, chain, source) DO UPDATE
      SET confidence=EXCLUDED.confidence, notes=EXCLUDED.notes, last_seen=now();
  `;
  const result = spawnSync('psql', ['-h', 'localhost', '-U', 'huma', '-d', 'huma_corpus'], {
    input: sql,
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    console.error(`[hop-issues] psql exit ${result.status}: ${result.stderr}`);
    process.exit(1);
  }
  console.log(`[hop-issues] upserted ${collected.size.toLocaleString()} rows`);
}

main().catch((err) => {
  console.error('[hop-issues] fatal:', err instanceof Error ? err.stack : err);
  process.exit(1);
});
