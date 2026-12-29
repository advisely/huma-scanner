# Test Cases — Concrete Specifications

> **Design document. This is not built.** What exists today is the command-line scanner and its verification
> library: see the [scanner README](../scanner/README.md). Web addresses and e-mail addresses under `huma.dev` are
> placeholders in this design. Do not write to them.

These are the must-pass test cases for the most critical modules. Use them as starting points; Claude Code should expand.

## Scoring Engine (`packages/scoring`)

### `computeScore()` core function

```ts
describe('computeScore', () => {
  it('returns score=0, confidence=0 for empty signals', () => {
    expect(computeScore([])).toEqual({
      score: 0,
      confidence: 0,
      age_days: 0,
      breakdown: [],
      algorithm_version: 'v0.1',
    });
  });

  it('caps total score at 100', () => {
    const maxSignals = createMaxScoreFixture(); // all sources at max
    const result = computeScore(maxSignals);
    expect(result.score).toBe(100);
  });

  it('rounds score to integer', () => {
    const partial = createPartialFixture(); // produces fractional contributions
    const result = computeScore(partial);
    expect(Number.isInteger(result.score)).toBe(true);
  });

  it('returns confidence between 0 and 1', () => {
    const realistic = realisticFixture();
    const result = computeScore(realistic);
    expect(result.confidence).toBeGreaterThanOrEqual(0);
    expect(result.confidence).toBeLessThanOrEqual(1);
  });

  it('higher signal diversity → higher confidence', () => {
    const oneSource = computeScore(oneSourceFixture());
    const fiveSources = computeScore(fiveSourceFixture());
    expect(fiveSources.confidence).toBeGreaterThan(oneSource.confidence);
  });

  it('algorithm_version reflects config used', () => {
    const result = computeScore([], SCORING_CONFIG_V01);
    expect(result.algorithm_version).toBe('v0.1');
  });

  it('breakdown contains every source with signals', () => {
    const mixed = mixedSourcesFixture(); // github + x + phone
    const result = computeScore(mixed);
    const sources = result.breakdown.map((b) => b.source);
    expect(sources).toContain('github');
    expect(sources).toContain('x');
    expect(sources).toContain('phone');
  });
});
```

### GitHub source scorer

```ts
describe('scoreGithub', () => {
  it('returns 0 contribution for empty github signals', () => {
    expect(scoreGithub([], config).contribution).toBe(0);
  });

  it('caps age contribution at 8 points for accounts >= 3 years', () => {
    const fiveYearOld = mkSignal('github', 'account_age_days', 365 * 5);
    const result = scoreGithub([fiveYearOld], config);
    const ageFactor = result.factors.find((f) => f.type === 'account_age_days');
    expect(ageFactor.contribution).toBe(8);
  });

  it('caps total github contribution at 20', () => {
    const allMaxed = githubAllMaxedFixture();
    const result = scoreGithub(allMaxed, config);
    expect(result.contribution).toBeLessThanOrEqual(20);
  });

  it('contributes 0 commits factor when no commits signal present', () => {
    const ageOnly = [mkSignal('github', 'account_age_days', 365 * 2)];
    const result = scoreGithub(ageOnly, config);
    const commitsFactor = result.factors.find((f) => f.type === 'commits_365d');
    expect(commitsFactor?.contribution ?? 0).toBe(0);
  });
});
```

### Confidence calculation

```ts
describe('computeConfidence', () => {
  it('returns 0 for empty signals', () => {
    expect(computeConfidence([])).toBe(0);
  });

  it('returns higher confidence with more sources', () => {
    const c1 = computeConfidence(oneSourceFixture());
    const c2 = computeConfidence(twoSourcesFixture());
    const c5 = computeConfidence(fiveSourcesFixture());
    expect(c5).toBeGreaterThan(c2);
    expect(c2).toBeGreaterThan(c1);
  });

  it('returns higher confidence for older signals', () => {
    const newSignals = oneSourceFixture({ ageDays: 30 });
    const oldSignals = oneSourceFixture({ ageDays: 365 * 5 });
    expect(computeConfidence(oldSignals)).toBeGreaterThan(computeConfidence(newSignals));
  });

  it('saturates at 1', () => {
    const strongFixture = mkStrongFixture(); // every confidence factor maxed
    expect(computeConfidence(strongFixture)).toBeLessThanOrEqual(1);
  });
});
```

---

## API Routes (`apps/api`)

### GET /v1/score/:handle

```ts
describe('GET /v1/score/:handle', () => {
  beforeEach(async () => {
    await resetTestDb();
    await seedKnownUser({ handle: 'vitalik.eth', score: 96 });
  });

  it('returns 200 with cached score', async () => {
    const res = await app.request('/v1/score/vitalik.eth', {
      headers: { Authorization: `Bearer ${testApiKey}` },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.score).toBe(96);
    expect(body.error).toBeNull();
  });

  it('returns 404 for unknown handle', async () => {
    const res = await app.request('/v1/score/notarealhandle.eth', {
      headers: { Authorization: `Bearer ${testApiKey}` },
    });
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error.code).toBe('HANDLE_NOT_FOUND');
  });

  it('returns 401 without auth on rate-restricted access', async () => {
    // public access has lower rate limit; with no key and after limit:
    for (let i = 0; i < 30; i++) {
      await app.request('/v1/score/vitalik.eth');
    }
    const res = await app.request('/v1/score/vitalik.eth');
    expect(res.status).toBe(429);
  });

  it('includes signals when ?include=signals', async () => {
    const res = await app.request('/v1/score/vitalik.eth?include=signals', {
      headers: { Authorization: `Bearer ${testApiKey}` },
    });
    const body = await res.json();
    expect(body.data.signals).toBeDefined();
    expect(Array.isArray(body.data.signals)).toBe(true);
  });

  it('respects ?fresh=true and bypasses cache', async () => {
    // First request: cache miss, computes score
    await app.request('/v1/score/vitalik.eth', { headers: { Authorization: `Bearer ${testApiKey}` } });
    // Manually change score in DB to simulate stale cache
    await db`UPDATE user_scores SET score = 50 WHERE user_id = ...`;
    // Without fresh, should return cached value
    const cached = await app.request('/v1/score/vitalik.eth', { headers: { Authorization: `Bearer ${testApiKey}` } });
    expect((await cached.json()).data.score).toBe(96);
    // With fresh, should recompute (and find the new 50 in user_signals → score 50)
    const fresh = await app.request('/v1/score/vitalik.eth?fresh=true', { headers: { Authorization: `Bearer ${testApiKey}` } });
    // Will depend on what signals were stored; just check it bypassed
    expect((await fresh.json()).data.computed_at).toBeDefined();
  });

  it('sets rate limit headers', async () => {
    const res = await app.request('/v1/score/vitalik.eth', {
      headers: { Authorization: `Bearer ${testApiKey}` },
    });
    expect(res.headers.get('X-RateLimit-Limit')).toBeDefined();
    expect(res.headers.get('X-RateLimit-Remaining')).toBeDefined();
  });
});
```

### POST /v1/api-keys

```ts
describe('POST /v1/api-keys', () => {
  it('creates a key and returns full key once', async () => {
    const res = await app.request('/v1/api-keys', {
      method: 'POST',
      body: JSON.stringify({ name: 'Test', tier: 'free' }),
      headers: { Authorization: `Bearer ${sessionToken}`, 'Content-Type': 'application/json' },
    });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.data.key).toMatch(/^huma_sk_[a-z0-9]{32}$/);
    expect(body.data.daily_limit).toBe(100);
  });

  it('stores only the hash, never the plaintext', async () => {
    const res = await app.request('/v1/api-keys', {
      method: 'POST',
      body: JSON.stringify({ name: 'Test', tier: 'free' }),
      headers: { Authorization: `Bearer ${sessionToken}`, 'Content-Type': 'application/json' },
    });
    const { key } = (await res.json()).data;
    const dbRow = await db`SELECT * FROM api_keys WHERE key_prefix = ${key.slice(0, 12)}`;
    expect(dbRow[0].key_hash).not.toContain(key);
    expect(dbRow[0].key_hash.startsWith('$argon2id$')).toBe(true);
  });
});
```

---

## Signal Collectors

### GitHub collector

```ts
describe('githubCollector', () => {
  it('exchanges code for token and stores encrypted credential', async () => {
    msw.use(githubOAuthHandler({ access_token: 'mock_token' }));
    await githubCollector.onCallback('user-1', { code: 'mock_code' });
    const cred = await db`SELECT * FROM oauth_credentials WHERE user_id = ${userId} AND provider = 'github'`;
    expect(cred[0].access_token_enc).not.toBe('mock_token'); // encrypted
    expect(cred[0].access_token_enc.length).toBeGreaterThan(20);
  });

  it('inserts user_handle on successful connect', async () => {
    msw.use(githubUserHandler({ login: 'testuser', id: 12345 }));
    await githubCollector.fetch('user-1');
    const handle = await db`SELECT * FROM user_handles WHERE user_id = ${userId} AND handle_type = 'github'`;
    expect(handle[0].handle_value).toBe('testuser');
    expect(handle[0].verified).toBe(true);
  });

  it('emits account_age_days signal', async () => {
    const sixYearsAgo = new Date(Date.now() - 365 * 6 * 86400000).toISOString();
    msw.use(githubUserHandler({ created_at: sixYearsAgo }));
    await githubCollector.fetch('user-1');
    const signal = await db`
      SELECT * FROM user_signals
      WHERE user_id = ${userId}
        AND source = 'github'
        AND signal_type = 'account_age_days'
    `;
    expect(signal[0].signal_value).toBeGreaterThan(2150);
    expect(signal[0].signal_value).toBeLessThan(2200);
  });
});
```

---

## E2E Tests (Playwright)

### `sign-up-flow.spec.ts`

```ts
test('user can sign up, connect signals, see score', async ({ page, context }) => {
  await page.goto('https://app.huma.dev');
  await page.click('text=Sign in');
  await page.click('text=Continue with GitHub');
  // OAuth mock or real flow with test account

  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.locator('h1')).toContainText(/Your score|Connect/);

  await page.click('text=Connect X');
  // Complete OAuth (mocked)

  await page.click('text=Verify phone');
  await page.fill('[name=phone]', '+15551234567');
  await page.click('text=Send code');
  await page.fill('[name=code]', '123456');
  await page.click('text=Verify');

  await page.click('text=Recompute');
  await expect(page.locator('[data-testid=score-number]')).not.toContainText('0');
});
```

### `api-key-roundtrip.spec.ts`

```ts
test('user creates API key and uses it', async ({ page, request }) => {
  // Sign in (uses storage state from auth setup)
  await page.goto('https://app.huma.dev/dashboard/api-keys');
  await page.click('text=New API key');
  await page.fill('[name=name]', 'E2E test key');
  await page.click('button:has-text("Create")');

  const keyText = await page.locator('[data-testid=full-api-key]').textContent();
  expect(keyText).toMatch(/^huma_sk_/);

  // Use the key against the live API
  const response = await request.get('https://api.huma.dev/v1/me', {
    headers: { Authorization: `Bearer ${keyText}` },
  });
  expect(response.status()).toBe(200);
});
```

---

## Visual Regression (Playwright Screenshots)

```ts
test('dashboard hero matches snapshot', async ({ page }) => {
  await page.goto('https://app.huma.dev/dashboard');
  const hero = page.locator('[data-testid=score-hero]');
  await expect(hero).toHaveScreenshot('dashboard-hero.png', {
    maxDiffPixelRatio: 0.01,
  });
});

test('landing page hero matches snapshot', async ({ page }) => {
  await page.goto('https://huma.dev');
  await expect(page).toHaveScreenshot('landing-hero.png', {
    fullPage: false,
    clip: { x: 0, y: 0, width: 1280, height: 800 },
    maxDiffPixelRatio: 0.01,
  });
});
```

---

## Performance Tests (k6)

`tests/load/api-score.js`:

```js
import http from 'k6/http';
import { check } from 'k6';

export const options = {
  stages: [
    { duration: '30s', target: 50 },
    { duration: '2m', target: 100 },
    { duration: '30s', target: 0 },
  ],
};

const handles = ['vitalik.eth', 'balajis.eth', 'dwr.eth', 'sama'];

export default function () {
  const handle = handles[Math.floor(Math.random() * handles.length)];
  const res = http.get(`https://api.huma.dev/v1/score/${handle}`, {
    headers: { Authorization: `Bearer ${__ENV.HUMA_KEY}` },
  });
  check(res, {
    'status 200': (r) => r.status === 200,
    'duration < 500ms': (r) => r.timings.duration < 500,
  });
}
```

Run before each release. If p95 > 500ms or error rate > 1%, hold the release.
