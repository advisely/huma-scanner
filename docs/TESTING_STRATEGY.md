# Testing Strategy

> **Design document. This is not built.** What exists today is the command-line scanner and its verification
> library: see the [scanner README](../scanner/README.md). Web addresses and e-mail addresses under `huma.dev` are
> placeholders in this design. Do not write to them.

Tests are not optional. They are the only thing standing between solo-founder shipping speed and solo-founder regression hell.

## Principles

1. **Test the contract, not the implementation.** If you refactor internals, tests should still pass.
2. **Tests run on every commit.** CI is the bouncer.
3. **Speed matters.** A test suite over 2 minutes gets skipped. Keep it under 60 seconds.
4. **One assertion per test, ideally.** Multi-assertion tests obscure failures.
5. **Tests are documentation.** A new contributor (or future you) should learn the system by reading tests.

## Layers

### Unit Tests (Vitest)
- Pure functions in `packages/scoring`, `packages/signals`, utility modules
- Fast: 100% of unit tests should run in < 5 seconds total
- Run on every save with watch mode during dev
- 95%+ coverage target on `packages/scoring`

### Integration Tests (Vitest)
- API routes hit directly via Hono's test helper
- Database integration with a local Supabase test instance
- Run in CI, sometimes locally before pushing
- Coverage target: every endpoint in API_SPEC.md has at least one happy-path test

### End-to-End Tests (Playwright)
- Critical user flows only: sign up, connect first signal, see score, create API key
- Run in CI on every PR
- Run in CI nightly against production
- Don't try to test everything e2e — too slow, too brittle

### Visual Regression Tests (Playwright screenshots)
- Snapshot screenshots of key components
- Run only on PRs that touch design files or shared UI
- Diff threshold 1% — small changes ignored

### Load Tests (Manual, with k6 or autocannon)
- Run before launch and quarterly
- Target: API handles 100 req/s sustained without errors

## Test File Locations

```
apps/web/src/**/__tests__/*.test.ts        # web app tests
apps/api/src/**/__tests__/*.test.ts        # API tests
packages/*/src/**/__tests__/*.test.ts      # package tests
e2e/**/*.spec.ts                            # Playwright e2e
e2e/visual/**/*.spec.ts                     # visual regression
```

Test files are co-located with the code they test. Fixtures live in `__tests__/fixtures/`.

## Critical Paths to Test

### Must have unit tests (Week 3 onward)
- `packages/scoring/compute.ts` — every scoring formula
- `packages/scoring/sources/*.ts` — each source scorer
- `packages/signals/*/score.ts` — raw → signal record conversion
- All cryptographic helpers
- All input validation (zod schemas)

### Must have integration tests (Week 4 onward)
- `POST /v1/api-keys` creates and stores hashed key
- `GET /v1/score/:handle` returns cached score on second call
- `GET /v1/score/:handle` returns 404 for unknown handle
- `GET /v1/score/:handle` returns 401 without auth (when required)
- Rate limit triggers after threshold
- Bad input returns 400 with INVALID_REQUEST

### Must have e2e tests (Week 6 onward)
- Sign up via GitHub OAuth, land on dashboard
- Connect 2 signals, see a score appear
- Create an API key, see it in list, copy it, revoke it
- Use the API key from a separate fetch call (proving end-to-end auth)

## Test Data Strategy

### Fixtures
- Reusable test data in `__tests__/fixtures/`
- Realistic but anonymized: pull from real Twitter/GitHub APIs once, sanitize, freeze
- One fixture per common scenario:
  - `fixtures/users/empty.ts` (new user, no signals)
  - `fixtures/users/veteran.ts` (5+ year accounts, high score)
  - `fixtures/users/borderline.ts` (mid score)
  - `fixtures/users/suspicious-bot.ts` (low score profile)
  - `fixtures/users/worldcoin-verified.ts` (high single signal)

### Database Reset
- E2E tests run against a dedicated `huma_test` Supabase project
- Each test file resets relevant tables via `pnpm db:reset:test`
- Migration applied once at suite start

### Time
- Always use `vi.useFakeTimers()` for time-dependent tests
- Anchor to a fixed date (e.g. `vi.setSystemTime(new Date('2026-05-15'))`)
- This prevents flaky tests around leap days, DST

## Mocking Strategy

### What to mock
- External HTTP calls (GitHub API, Twilio, Twitter API, Passport API)
- Wall-clock time
- `crypto.randomBytes` for deterministic API key generation in tests
- Anything non-deterministic

### What NOT to mock
- The scoring algorithm itself (test with real fixtures)
- Database calls in integration tests (use real test DB)
- Internal package boundaries (test through real interfaces)

### How to mock external APIs
Use `msw` (Mock Service Worker) for HTTP mocks at the network layer. Define handlers in `__tests__/msw-handlers.ts`. Same mocks work for unit tests and Playwright.

## Coverage Targets

| Layer | Target | Critical-path target |
|---|---|---|
| `packages/scoring` | 95% | 100% |
| `packages/signals` | 85% | 95% |
| API routes | 80% | 95% |
| Web server components | 60% | 80% |
| Web client components | 50% | 70% (key components only) |

Don't optimize for 100% everywhere. Trivial getters and pass-through code don't need tests.

## CI Configuration

`.github/workflows/test.yml`:

```yaml
name: Test
on: [pull_request, push]
jobs:
  unit-and-integration:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v3
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: pnpm
      - run: pnpm install --frozen-lockfile
      - run: pnpm typecheck
      - run: pnpm lint
      - run: pnpm test
      
  e2e:
    runs-on: ubuntu-latest
    needs: unit-and-integration
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v3
      - run: pnpm install
      - run: pnpm playwright install --with-deps chromium
      - run: pnpm test:e2e
        env:
          SUPABASE_URL: ${{ secrets.SUPABASE_TEST_URL }}
          SUPABASE_KEY: ${{ secrets.SUPABASE_TEST_KEY }}
```

## When Tests Fail in CI

1. Read the error. Read it again. Don't immediately rerun.
2. Reproduce locally. If you can't, log more in the test.
3. If flaky (passes locally, fails in CI sometimes), mark with `it.skip` and open an issue.
4. Don't merge with failing tests, even non-blocking ones.

## Test Naming Conventions

```ts
// ✅ Good: reads like a sentence describing behavior
describe('computeScore', () => {
  it('returns 0 when no signals are provided', () => {});
  it('caps total score at 100 even when individual contributions sum higher', () => {});
  it('lowers confidence when signals contradict each other', () => {});
});

// ❌ Bad: vague, doesn't tell you what's tested
describe('computeScore', () => {
  it('works', () => {});
  it('test 2', () => {});
  it('edge case', () => {});
});
```

## Don't Test (Save Yourself Time)

- Third-party library behavior — assume `zod` works
- Pure styling (use visual regression for design)
- Trivial logging
- TypeScript types (the compiler is your test)
- Things that are easier to verify by running the app once

## Manual QA (Before Each Deploy)

A 10-minute manual checklist run by you before each merge to main:

1. Open dashboard, sign in fresh
2. Connect one signal, see it appear
3. Recompute score, confirm new value
4. Hit one API endpoint with curl
5. Open Chrome extension on twitter.com, see badges
6. Check error tracking (Sentry) for new exceptions in last 24h
7. Check uptime monitor (Better Stack), all green
8. Check Supabase dashboard, no slow queries flagged

Run this every Friday before the week's deploy.
