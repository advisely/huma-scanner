# Week 2 — Signal Collectors

Goal: every signal source we care about (GitHub, X, Google, phone, Human Passport) can be connected by a user and stored as signals.

By Sunday night: a user can connect 4+ sources from their dashboard and see them listed.

---

## The Master Prompt (Session Start)

```
Continuing HUMA Protocol build. Week 1 is done (auth, dashboard, GitHub
signal). Now Week 2: add the rest of the signal collectors.

Read:
- /CLAUDE.md
- /03-architecture/DATABASE_SCHEMA.md (sections: user_signals, oauth_credentials)
- /03-architecture/SECURITY.md (sections: encryption, secret management)
- /03-architecture/SCORING_ALGORITHM.md (just enough to understand what
  signal fields we need)
- This file

We'll add one source at a time and let me review each. Pattern:
each source is a TypeScript module in packages/signals/src/{source}/
exporting:
- connect(userId): Promise<{ redirectUrl?: string, requiresVerification?: boolean }>
- onCallback(userId, params): Promise<void>  // store the credential
- fetch(userId): Promise<RawSignalData>      // pull latest data
- toSignals(raw): Signal[]                   // normalize to signal records

All sources share a contract defined in packages/signals/src/types.ts.

Confirm read, then ask me to start Task 1.
```

---

## Task 1: Signal collector contract

```
Task 1: Define the signal collector contract.

In packages/signals/src/types.ts:

export interface SignalCollector {
  source: SignalSource;
  connect(userId: string, options?: ConnectOptions): Promise<ConnectResult>;
  onCallback(userId: string, params: Record<string, string>): Promise<void>;
  fetch(userId: string): Promise<RawSignalData>;
  toSignals(raw: RawSignalData): SignalRecord[];
}

export type SignalSource =
  | 'github' | 'x' | 'google' | 'phone'
  | 'worldcoin' | 'passport' | 'ens' | 'fid';

// ... define ConnectOptions, ConnectResult, RawSignalData, SignalRecord

Then create packages/signals/src/index.ts that exports a registry:

const collectors: Record<SignalSource, SignalCollector> = {
  github: githubCollector,
  // ... others added per task below
};

export function getCollector(source: SignalSource): SignalCollector { ... }

Refactor Week 1's GitHub flow to use this pattern. The GitHub flow becomes
the reference implementation for the others.
```

---

## Task 2: X (Twitter) OAuth

```
Task 2: Add X OAuth.

X (Twitter) uses OAuth 2.0 with PKCE. Use Supabase Auth's Twitter provider
if available, otherwise implement manually with the X API v2.

Required scopes: tweet.read users.read follows.read offline.access

After OAuth:
- Store encrypted access_token + refresh_token in oauth_credentials
- Call GET /2/users/me?user.fields=created_at,public_metrics
- Insert into user_handles (handle_type='x', handle_value=lowercase username)
- Insert signals:
  - x.account_age_days
  - x.followers_count
  - x.following_count
  - x.tweet_count
  - x.followers_to_following_ratio (computed, log-scaled)

Add UI: "Connect X" button on dashboard /signals page. Use SignalCard
component (stub it for now if not yet built).

Test: connect X to my user, see a row in user_handles, 4-5 rows in
user_signals for source='x'.

Note: X API v2 free tier has tight rate limits. We only call it on
connect + once-per-day refresh. Don't poll.
```

---

## Task 3: Google OAuth

```
Task 3: Add Google OAuth.

Use Supabase Auth's Google provider. Required scopes: openid email profile.

After OAuth:
- Store encrypted tokens in oauth_credentials
- Extract from ID token: email, email_verified, hd (hosted domain, e.g. company.com)
- Call People API for created_at and profile data
- Insert into user_handles (handle_type='google', handle_value=email)
  Note: store email as SHA-256 hash, not plaintext
- Insert signals:
  - google.account_age_days (if obtainable)
  - google.email_domain (the part after @)
  - google.is_workspace (boolean: is the hd field set and not gmail.com)

Add "Connect Google" button. Reuse SignalCard pattern.

Note: account_age is hard to get from Google. If you can't, omit that
signal — Google account presence + verified email is the signal.
```

---

## Task 4: Phone verification via Twilio Verify

```
Task 4: Add phone verification using Twilio Verify API.

This is not OAuth — it's a separate flow:
1. User enters phone number (E.164 format)
2. We call Twilio Verify Service: POST verifications, channel=sms
3. Twilio sends code to user
4. User enters code
5. We call Twilio Verify Service: POST verification-checks
6. If approved, store:
   - user_handles row with handle_type='phone',
     handle_value=SHA-256 hash of E.164 number (never plaintext)
   - user_signals row: phone.verified = 1, with raw_data containing
     the country code (for fraud analytics; not the full number)

Build a /dashboard/signals/phone route with the two-step flow:
1. Phone entry form
2. Code entry form

Use react-hook-form + zod for validation. zod validator should require
E.164 format.

Add rate limiting on our side: max 3 verification attempts per phone
per 24h. Use Upstash Redis sliding window.

Test: enter my real phone, get the SMS, enter the code, see a phone
signal in the database.

Cost note: each verification costs $0.05. Cap free tier users at 1
verification per account, ever. Paid tiers can re-verify.
```

---

## Task 5: Human Passport API integration

```
Task 5: Integrate Human Passport (Gitcoin Passport) API.

Reference: https://docs.passport.xyz

This is not OAuth either — it's a lookup-by-wallet-address. The user
provides an Ethereum address. We hit the Passport API to get their
stamp score.

Build /dashboard/signals/passport with:
1. Form asking for Ethereum address (or SIWE — Sign In With Ethereum
   — if we add wallet connection)
2. On submit, call Passport API:
   GET /registry/score/{scorer_id}/{address}
   with Authorization: Bearer ${HUMAN_PASSPORT_API_KEY}
3. Store the resulting score:
   - user_handles row with handle_type='wallet', handle_value=lowercase address
   - user_signals row: passport.stamp_score = the score
   - Cache the stamp list in raw_data for transparency

Note: we don't actually sign anything with the user's wallet for v1.
We just look up their public Passport score. If they want to bind the
wallet to their HUMA account (proving ownership), add SIWE in Phase 2.

Add a 24-hour refresh: when the user views their dashboard, if the
passport signal is > 24h old, refresh it in the background.

Test: paste my Ethereum address (or vitalik.eth → resolve via ENS),
see the score appear in my signals.
```

---

## Task 6: Signal refresh worker

```
Task 6: Background signal refresh.

Some signals get stale. GitHub commit count changes weekly. X follower
count changes daily. We need to refresh.

Approach for MVP: refresh on demand only. Don't run a cron job yet.

Implement:
- A "Refresh" button on each signal card in the dashboard
- The button triggers a server action that:
  1. Reads oauth_credentials (decrypting access token)
  2. Calls the source's fetch() method
  3. Inserts new signals (append-only — never updates existing rows)
  4. Invalidates the user_scores cache

Rate limit: each signal source can be refreshed max once per hour per
user. Use Upstash for the rate limit counter.

When OAuth tokens have expired (e.g. for X), use the refresh_token to
get a new one. Update oauth_credentials with the new tokens.

If refresh fails (token revoked, API down), surface the error on the
signal card and offer reconnect.
```

---

## Task 7: Signals page UI

```
Task 7: Polish the /dashboard/signals page.

Reference /04-design/DASHBOARD_SPEC.md section "/dashboard/signals" and
/04-design/COMPONENT_LIBRARY.md (SignalCard component).

Layout:
- Grid of cards, 3 per row on desktop, 1 per row on mobile
- One card per source: GitHub, X, Google, Phone, Passport
- Connected sources: filled status circle, metadata, Refresh + Disconnect actions
- Disconnected sources: hollow circle, Connect CTA
- Show last refresh time relative ("2h ago") with tooltip showing absolute time

Add an "Encourage more signals" panel at the top:
- If user has 0 connected: "Connect at least 2 signals to compute a score"
- If user has 1: "1 more for a basic score"
- If user has 2+: "Connecting more increases your confidence"

Disconnect should require a confirmation dialog: "Are you sure? This
will lower your score." Tap-to-confirm pattern.

After disconnect:
- Mark oauth_credentials row's deleted_at
- Mark user_handles row's deleted_at for that source
- Insert nothing into user_signals (we keep the old ones for audit)
- Invalidate score cache
```

---

## Definition of Done for Week 2

- [ ] Generic SignalCollector contract in packages/signals/
- [ ] GitHub (refactored), X, Google, Phone, Passport all working
- [ ] Each connection stores tokens encrypted, signals append-only
- [ ] Dashboard signals page shows all sources with status
- [ ] Refresh button works for each (rate-limited)
- [ ] Disconnect button works with confirmation
- [ ] Total: 5 signal sources in production

---

## Time Estimate

- Sat: Tasks 1-4 (~8 hours)
- Sun: Tasks 5-7 (~6 hours)

This week is heavy. Expect to slip Task 7 (polish) to early next week if needed.

---

## Common Gotchas

- **X API v2** requires elevated access for some endpoints. The free tier should be enough for `/users/me`, but verify.
- **Twilio Verify Service:** create a *Verify Service* in the Twilio console, not just an API key. Use the Service SID.
- **Human Passport scorer ID:** you need to create a scorer in their dashboard. Pick the default scorer for v1.
- **Token encryption:** use a single `TOKEN_ENCRYPTION_KEY` env var. AES-GCM, 12-byte nonce stored alongside ciphertext (or use Supabase Vault if you prefer their abstraction).
- **Email hashing for Google:** be consistent. `sha256(email.toLowerCase().trim())`. Hash before storing, hash before querying.

---

## End-of-Week Marketing Action

Sunday night, post:

> *"Week 2 of building HUMA. Now you can connect GitHub, X, Google, phone, and Human Passport — 5 signals, all aggregating into one humanity score (coming next week). Open source on GitHub: [link]"*

Include a screenshot of the signals dashboard with multiple connected. Real screenshots > stock illustrations every time.
