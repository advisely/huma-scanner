# Security

> **Design document. This is not built.** What exists today is the command-line scanner and its verification
> library: see the [scanner README](../scanner/README.md). Web addresses and e-mail addresses under `huma.dev` are
> placeholders in this design. Do not write to them.
>
> To report a weakness in the scanner or the library, write to yassine@boumiza.com instead of opening an issue.

The threat model and the defenses. Read once, then re-read every quarter.

## Threat Model

### Who attacks us

1. **Sybil farmers** — try to game scores to qualify for airdrops or platform privileges
2. **Stalkers** — try to use HUMA to track or surveil a target
3. **Competitors / griefers** — try to take us down (DDoS, exhaust free tier, scrape data)
4. **Nation-state-style actors** — try to deanonymize users or extract user data
5. **Curious insiders** — your future co-workers, contractors. Assume mistakes happen.

### What we protect

1. **User PII** (email, phone, OAuth tokens, IP addresses)
2. **Score computation integrity** (no one outside the protocol can manipulate scores)
3. **API key secrecy**
4. **Service availability** (DDoS, rate limit abuse)
5. **Reputation** (don't get hacked publicly)

## Defenses

### Authentication

- **Supabase Auth** for users. OAuth providers + email magic link. No passwords stored by us.
- **API keys** for developers. Format: `huma_sk_<32-char-base32>`. Stored as Argon2 hashes.
- **MFA required** for dashboard accounts with paid tier or > 1 API key
- **OAuth tokens** encrypted at rest (AES-GCM with key from Supabase Vault)

### Authorization

- **Row Level Security on every table.** No exceptions.
- **Service role key never reaches the browser.** Only edge functions use it.
- **API responses pass through allowlisted fields only.** Never `SELECT *` to a public response.
- **Resource-level checks** on every mutation: `WHERE user_id = auth.uid()`

### Encryption

- TLS 1.3 everywhere. HSTS preloaded.
- OAuth tokens encrypted at rest with envelope encryption
- API keys hashed (Argon2id, m=64MB, t=3, p=4)
- Webhook secrets generated with `crypto.randomBytes(32)`, stored encrypted
- IP addresses hashed before logging (SHA-256 with per-day rotating salt)
- No raw emails stored beyond Supabase Auth (we use hashes for everything else)
- **Score attestations:** Ed25519 via `@noble/ed25519`. Private key in Cloudflare Workers Secrets, never in the DB or in code. See "Signing Key Rotation" below.

### Signing Key Rotation (Score Attestations)

The score-signing key is what every signature rests on. Treat it like a CA root.

**Storage:**
- Production private key: Cloudflare Workers Secrets only (`HUMA_SIGNING_PRIVATE_KEY_<id>`)
- Public keys: `signing_keys` table (world-readable) + edge-cached `GET /v1/verify`
- Dev private key: `.env.local`, separate from prod, gitignored, **never** the same value as prod
- Backups: split-key backup of the production private key in two physical locations (cold storage), brought online only for disaster recovery

**Rotation schedule:**
- Quarterly scheduled rotation. Each new key valid for ~1 year from issue date; outgoing key keeps `valid_until = NOW() + 1 year` so existing signatures stay verifiable for the full deprecation window.
- **Immediate rotation** on any of: suspected compromise, lost backup, employee with access leaving, algorithm advisory.

**Rotation procedure** (scripted in `scripts/rotate-signing-key.ts`):
1. Generate new keypair (`@noble/ed25519` in isolated env)
2. Insert new public key row into `signing_keys` with `valid_until = NULL`
3. Update outgoing key's row to set `valid_until = NOW() + INTERVAL '1 year'`
4. Atomically update `HUMA_SIGNING_PRIVATE_KEY_ACTIVE` worker secret
5. Worker reloads the key on next request (no downtime)
6. Verification clients fetch new `GET /v1/verify` registry within their cache TTL (24h)
7. Audit log entry for the rotation (`signing_key.rotated`, with old + new `id`, never the key material)

**If a rotation fails halfway** (new public key inserted but worker secret not updated): the API returns `500 SIGNATURE_FAILED` rather than serving unsigned responses. Better to be down for minutes than serve unsigned scores.

### Behavioral Data Principles

- The extension is the **only** producer of behavioral signals. There is no server-side keystroke/mouse collection, ever.
- The extension hashes / buckets features client-side. Raw events are never transmitted or stored.
- The API ingestion route for `source='behavioral'` rejects any payload whose JSON keys match `/event|keystroke|mouse|click|url/i` — defense in depth in case a future extension version is misconfigured.
- The behavioral feature definitions (LSH families, bucket boundaries) are versioned (`behavioral_feature_version`) and the *current version's parameters are not published* — they're in the extension binary and in server code, both treated as proprietary.
- Users can disable behavioral collection in the extension at any time. Disabling does not delete prior submissions (they're already hashed/anonymized), but no new submissions are made.
- The privacy policy must say in plain language: "We cannot see what you typed; we only know that your typing rhythm matches the human distribution."

### Rate Limiting

Layered:

1. **Cloudflare WAF**: blocks obvious DDoS, allows known good bots (search engines)
2. **Upstash Redis sliding window** by API key (per-second + per-day limits)
3. **IP-based fallback** for unauthenticated public endpoints (100 req/hour per IP)
4. **Per-handle lookup limit**: same handle queried > 100×/hour from one key returns cached (prevents scraping)

### Input Validation

- **zod schemas** on every API input
- **Body size limit**: 10KB for most endpoints, 100KB for webhooks
- **Handle normalization**: lowercase, trim, strip whitespace, validate against regex per type
- **No string interpolation in SQL.** Parameterized queries everywhere via postgres.js.

### Secret Management

- **Local:** `.env.local`, gitignored, never committed
- **Production:** Vercel env vars + Cloudflare Workers secrets
- **Rotation:** quarterly for OAuth secrets, immediate on any suspicious activity
- **Audit log:** every secret access logged

### Logging Hygiene

- Never log:
  - Raw access tokens or API keys
  - Raw emails or phone numbers (always hashed)
  - User passwords (we don't have these, but defense in depth)
  - Webhook secrets
  - Raw IP addresses (hashed only)

- Always log:
  - HTTP request method + path
  - Response status + duration
  - User ID (UUID, not PII)
  - API key prefix (first 12 chars only, e.g. `huma_sk_a1b2`)
  - Error type + safe message

### CORS Policy

- API: allow only `https://huma.dev`, `https://app.huma.dev`, and registered customer domains
- Marketing site: `same-origin`
- Webhook deliveries: outbound only, no CORS concerns

### CSRF Protection

- All mutations use SameSite=Strict cookies
- Double-submit cookie pattern for sensitive actions (API key creation, signal disconnect)

### Dependency Security

- **Renovate bot** opens weekly PRs for security updates
- **npm audit** runs in CI; fail on `high` or `critical`
- **Socket.dev** scans new dependencies for malicious code
- No `postinstall` scripts allowed in dependencies (configured in `.npmrc`)

### Supply Chain

- Pin exact versions for security-critical packages (`zod`, `argon2`, `crypto-js`, `@supabase/supabase-js`)
- Verify package signatures where supported (npm provenance)
- Lock files (`pnpm-lock.yaml`) committed and reviewed in PRs

### Database Hardening

- RLS on every table
- Foreign keys enforced
- No default `public` schema access
- Service role key rotated every 90 days
- Database backups encrypted at rest
- Daily backup tested monthly (restore drill)

### Infrastructure

- Cloudflare WAF rules:
  - Block requests with no User-Agent
  - Block requests from known bot networks (Tor exit nodes, AWS abuse IPs)
  - Challenge requests with unusual headers
- Cloudflare DDoS protection (free tier handles up to L4)
- All zones have DNSSEC
- HTTP/3 enabled

## Incident Response

Defined in `07-deployment/INCIDENT_RESPONSE.md`. Summary:

### Severity Levels

- **P0** — User data leaked, service fully down, ongoing attack
- **P1** — Significant degradation, partial outage, security vulnerability discovered
- **P2** — Minor issues, slow performance
- **P3** — Cosmetic, non-blocking

### Response Times (solo founder mode)

| Severity | Acknowledge | Mitigate | Resolve | Post-mortem |
|---|---|---|---|---|
| P0 | 15 min | 1 hour | 4 hours | 48 hours public |
| P1 | 1 hour | 4 hours | 24 hours | 7 days internal |
| P2 | 1 day | 3 days | 1 week | as needed |
| P3 | 1 week | as time | as time | none |

### Communications

- **Status page** at `status.huma.dev` (use BetterStack or Statuspage free tier)
- **X account** for major incidents
- **Email to affected users** for any data security incident, within 72 hours (GDPR requirement)

## Vulnerability Disclosure

Create a `SECURITY.md` in the repo root with:

```markdown
# Security Policy

Found a vulnerability? Email yassine@boumiza.com. Please do not open a public issue.

We commit to:
- Acknowledging your report within 48 hours
- Confirming the issue within 7 days
- Patching within 30 days for high/critical
- Public disclosure 90 days after patch, with credit to you
- No legal action against good-faith research

Out of scope:
- Findings from automated scanners without proof of exploitability
- Social engineering attacks
- Physical attacks
```

## Bug Bounty (Future)

When you have funding: set up an Immunefi or HackerOne program with tiered rewards:
- Critical (data leak, RCE): $5K–$25K
- High (auth bypass, scoring manipulation): $1K–$5K
- Medium (XSS, info disclosure): $100–$1K
- Low (cosmetic): swag or nothing

Not for MVP. Note for later.

## Compliance Notes

See `10-legal/COMPLIANCE_NOTES.md` for the full breakdown. Critical for v1:

- **GDPR/CCPA:** users have right to access, export, delete. Build `GET /v1/me/export` and `DELETE /v1/me` from day 1.
- **No data sale.** Period.
- **PIPEDA (Canada):** you're in Quebec. Provincial Law 25 applies. Have a privacy policy and a designated privacy officer (you).

## Yearly Security Checklist

Every January 1:

- [ ] Rotate all production secrets
- [ ] Review and update SECURITY.md
- [ ] Run a full dependency audit
- [ ] Practice restore from backup
- [ ] Review who has access to what (Supabase, Vercel, Cloudflare, GitHub)
- [ ] Review API key list and revoke unused
- [ ] Re-read the threat model
- [ ] Check Have I Been Pwned for any leaked user emails

## The Hardest Mistake to Make Twice

The single most common solo-founder breach: **a leaked `.env` file pushed to a public GitHub repo.**

Defenses:
- `.gitignore` includes `.env*` (already in template)
- `git-secrets` pre-commit hook scans for AWS keys, Stripe keys, OAuth tokens
- GitHub secret scanning enabled (free)
- After every accidental leak: rotate the affected secret immediately. Don't try to "delete the commit" — assume the secret is compromised.
