# Canned Responses

> **Design document. This is not built.** What exists today is the command-line scanner and its verification
> library: see the [scanner README](../scanner/README.md). Web addresses and e-mail addresses under `huma.dev` are
> placeholders in this design. Do not write to them.

Pre-written replies for high-volume support questions. Always personalize before sending — use `{name}`, `{their_issue}`, etc.

These follow the response principles in `SUPPORT_PLAYBOOK.md`.

---

## "I can't sign in"

```
Hi {name},

Thanks for the heads-up. A few things to try:

1. Open a fresh incognito/private window
2. Try the OAuth provider you originally used (not a different one)
3. If you see a specific error, paste the full text and a screenshot

If none of that works, reply with:
- Browser + version
- The OAuth provider you're using
- The exact error message

I'll look at our logs and get back to you within 2 hours.

— Yassine
```

---

## "I think my score is too low"

```
Hi {name},

Happy to look at this. Without dipping into your account directly,
the most common reasons a score feels too low are:

1. Only 1-2 signals connected. The algorithm rewards diversity —
   each independent source confirms the others.
2. Newer accounts. We weight age substantially.
3. A signal that quietly expired (Human Passport stamps reset every
   90 days, OAuth tokens occasionally need re-auth).

Quick action: open your dashboard breakdown and see which sources are
contributing how many points. https://app.huma.dev/dashboard

If the breakdown looks wrong to you (e.g. it's not counting your
GitHub age correctly), reply with your handle and I'll check our
data on file.

— Yassine
```

---

## "How do I connect a new signal?"

```
Hi {name},

Sure thing.

1. Go to https://app.huma.dev/dashboard/signals
2. Find the source you want to add (GitHub, X, Google, Phone,
   Human Passport, Worldcoin, ENS, Farcaster)
3. Click "Connect" on its card
4. Complete the OAuth or verification flow
5. Your score recomputes within a few seconds

If a specific one is giving you trouble, tell me which and what
you're seeing.

— Yassine
```

---

## "How do I integrate the API in my app?"

```
Hi {name},

Glad you're integrating. Quickstart:

1. Get an API key: https://app.huma.dev/dashboard/api-keys
2. Make a request:

   curl https://api.huma.dev/v1/score/SOME_HANDLE \
     -H "Authorization: Bearer huma_sk_yourkey"

3. Use the score field (0-100) in your logic.

Common patterns:
- Airdrop filtering: require score >= 50
- Comment moderation: hide comments where author score < 30
- Trust badge: display score >= 70 publicly

Full docs: https://docs.huma.dev

If you tell me a bit about your use case, I can suggest a threshold
that fits.

— Yassine
```

---

## "Can you add support for {X provider}?"

```
Hi {name},

Thanks for the suggestion. {Provider} is on our list — currently
we're at the {Phase X} stage of the roadmap, focused on {current
priorities}.

Decision factors:
- How many users are asking (right now: counting your interest)
- How strong the signal is (does {provider} verify a real human well?)
- Implementation effort vs. impact

If you can share what you'd use it for, that'd help me prioritize.

We track requests publicly here: https://github.com/huma-protocol/roadmap/issues

— Yassine
```

---

## "Why was I charged?"

```
Hi {name},

Let me check.

[Look at Stripe customer record. Determine if charge was correct.]

The charge was for: {plan name}, billed {monthly/annually}, on
{date}.

If this is unexpected:
- You may have upgraded in error → I can refund and downgrade
- An annual subscription auto-renewed → I can refund the renewal if
  it's recent and downgrade for next year
- A specific quota was exceeded → I can show you the usage and
  discuss options

What would you like me to do?

— Yassine
```

---

## "I want a refund"

```
Hi {name},

Of course. I'll process the refund now.

[Process via Stripe dashboard]

You should see it on your card within 5-10 business days.

I'd love to know what didn't work — if it was something specific I
can fix, your feedback would genuinely help.

Either way, thanks for trying HUMA.

— Yassine
```

---

## "How do I cancel?"

```
Hi {name},

You can cancel self-serve here:
https://app.huma.dev/dashboard/billing → Manage subscription → Cancel

Your Pro features stay active until the end of your current billing
period. After that, you'll move back to the free tier (your data,
API keys, and signals all stay — only rate limits change).

If there's a specific reason for canceling — feature missing, bug,
pricing — let me know. Want to make sure I know what to fix.

— Yassine
```

---

## "I want to delete my account"

```
Hi {name},

No problem. Self-serve here:
https://app.huma.dev/dashboard/settings → Delete account

What happens:
1. API keys revoked immediately
2. Data soft-deleted (recoverable for 14 days)
3. After 14 days, permanent deletion
4. Audit logs retained 7 years for compliance (with all PII stripped)

If you want to export your data first, there's a button on the same
page.

If you're leaving over something specific that I could fix, I'd
appreciate hearing it. Either way, thanks for trying HUMA.

— Yassine
```

---

## "My API is returning 429"

```
Hi {name},

429 means you've hit your rate limit. A few options:

1. Wait — `X-RateLimit-Reset` header tells you when the limit resets
2. Implement client-side caching (responses cache for up to 1 hour
   without losing freshness)
3. Batch — `POST /v1/score/batch` counts as 1 request for up to 50
   handles
4. Upgrade — your current tier is {tier} ({limit} queries/day);
   {next_tier} is {next_limit} for {price}

Want me to look at your usage pattern and suggest the best fit?

— Yassine
```

---

## "How does the Chrome extension work?"

```
Hi {name},

The extension injects a small humanity-score badge next to every
username on X and Farcaster. Green = likely human (70+), amber =
mixed (30-69), red = likely bot (<30), gray = unverified.

Hover the badge for a breakdown. Click to see the public profile
(huma.dev/u/{handle}).

Install: https://chrome.google.com/webstore/...

No tracking, no telemetry by default.

— Yassine
```

---

## "Is my data private?"

```
Hi {name},

Yes. Specifically:

- OAuth tokens encrypted at rest (AES-GCM)
- Emails stored as SHA-256 hashes (not plaintext)
- IPs hashed before logging
- No data sale to third parties
- Source-available so you can audit how we handle data

You can export everything (Settings → Export) or delete your
account (Settings → Delete) any time.

Full privacy policy: https://huma.dev/privacy

If there's a specific concern, I'm happy to talk through it.

— Yassine
```

---

## "Are you GDPR compliant?"

```
Hi {name},

Yes. Specifically:

- Right to access: export your data via the dashboard
- Right to rectification: edit any data via dashboard, or request via email
- Right to erasure: delete account self-serve
- Data portability: JSON export
- Lawful basis: legitimate interest + consent for marketing
- Data Protection Officer: me (yassine@boumiza.com)
- No data transfers outside EU by default (Enterprise can pin EU
  residency)

If you have a specific request under GDPR (or PIPEDA, CCPA, Quebec
Law 25), email yassine@boumiza.com. We respond within 30 days.

— Yassine
```

---

## "I found a security issue"

```
Hi {name},

Thank you for reporting this. Please don't publish details yet — I
want to investigate and patch first.

I'll:
1. Acknowledge within 24 hours (done)
2. Confirm or rule out the vulnerability within 7 days
3. Patch critical issues within 30 days
4. Coordinate public disclosure with you (typically 90 days post-patch)

If you'd like credit in our security advisories, let me know your
preferred name/handle.

If you have a Bitcoin or USDC address and the issue is serious,
we'll send a thank-you payment.

— Yassine (HUMA Security)
```

---

## "Why isn't my Worldcoin verification showing?"

```
Hi {name},

A few possibilities:

1. The Worldcoin verification might need to re-sync. Try clicking
   "Refresh" on the Worldcoin signal card.
2. The Worldcoin API may be returning a "phone-only" verification
   instead of full Orb verification — these score differently.
3. Your World ID may have been linked to a different HUMA account.

Try the refresh first. If still not working, reply with:
- Your HUMA handle
- The date you completed the Worldcoin verification
- Which device/Orb (approximate location is fine)

I'll investigate.

— Yassine
```

---

## "Where's the Python SDK?"

```
Hi {name},

We don't have an official SDK yet. For Python, the REST API works
fine:

```python
import requests
r = requests.get(
    "https://api.huma.dev/v1/score/some-handle",
    headers={"Authorization": "Bearer huma_sk_yourkey"}
)
data = r.json()["data"]
score = data["score"]
```

Official SDKs (Python, Go, Rust) are on the roadmap. If you'd commit
to using one heavily, I can prioritize.

— Yassine
```

---

## "Is this just a hashmap?"

(Dismissive comment, public)

```
Fair shorthand. The mapping itself is one piece of it. The interesting
part is the aggregation and scoring layer — taking signals from 8 sources
of varying reliability and producing a single number with confidence.

The source is public if you want to look: github.com/advisely/huma-scanner
```

Don't get defensive. Acknowledge then point to substance.

---

## "Are you going to sell my data?"

```
Hi {name},

No. The business model is the API — apps pay us per query above the
free tier. We don't need to sell user data and we don't.

Specifically:
- No data brokers
- No advertisers
- No third-party analytics that share with their networks
- No "anonymized" data sales (which are usually re-identifiable)

If we ever change this, we'd give 60 days notice and let everyone
export and delete. But we won't.

— Yassine
```

---

## When You're Out of Office

Auto-reply for yassine@boumiza.com:

```
Subject: Auto-reply: yassine@boumiza.com

Thanks for emailing. I'm offline until {date} and will reply when
I'm back.

If this is urgent (security, P0 bug, data concern), email me
directly at yassine@boumiza.com — I'll see it on mobile.

Otherwise, you might find an answer at huma.dev/faq or huma.dev/docs.

— Yassine
```

Don't use auto-replies for vacations under 3 days. Just go quiet.

---

## Closing Templates

### When the issue is resolved

```
All sorted now — {brief recap of what was fixed}.

Closing this thread but reply if anything else comes up.

— Yassine
```

### When you can't help further

```
Wish I could do more here. What I can offer:

- {Alternative 1}
- {Alternative 2}

If your situation changes or there's something else I missed, reply
any time.

— Yassine
```
