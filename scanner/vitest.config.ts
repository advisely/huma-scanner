import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // packages/** was missing until 2026-09-01, so packages/sdk/src/verify.test.ts
    // — the test suite for the customer-facing verification library — had NEVER
    // RUN. That is how a canonicalize/JSON.stringify disagreement over `undefined`
    // shipped: it made every signed report unverifiable from disk, and the one
    // suite positioned to catch it was invisible to the runner.
    // CLAUDE.md lesson #3: hardcoded lists drift silently.
    include: ['src/**/*.test.ts', 'tools/**/*.test.ts', 'packages/**/src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'text-summary'],
      include: ['src/**/*.ts'],
      exclude: [
        'src/**/*.test.ts',
        'src/scan.ts', // entry point — exercised via integration runs, not unit tests
        'src/providers.ts', // network I/O — would need mock-fetch harness, deferred
        'src/ui.ts', // terminal output — exercised visually, not asserted
      ],
      thresholds: {
        lines: 80,
        functions: 80,
        branches: 70,
        statements: 80,
      },
    },
  },
});
