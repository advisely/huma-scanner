# Support Playbook

> **Design document. This is not built.** What exists today is the command-line scanner and its verification
> library: see the [scanner README](../scanner/README.md). Web addresses and e-mail addresses under `huma.dev` are
> placeholders in this design. Do not write to them.

How you handle support as a solo founder. The goal: every user feels heard, no ticket sits longer than 24 hours.

## Channels (Ordered by Priority)

1. **Email** (yassine@boumiza.com) — primary
2. **X DMs** — secondary, treat like email
3. **Farcaster DMs** — secondary
4. **Discord/Telegram** — community-driven, you spot-check
5. **GitHub Issues** (for technical bugs) — public

All channels forward into one inbox you triage daily. Set up filters.

## Triage System

When a message comes in, classify within 5 minutes:

| Category | Description | Response time |
|---|---|---|
| **P0 — Security/Data** | "My account was accessed without permission" / "My API key leaked" | 1 hour |
| **P1 — Broken** | "I can't sign in" / "API returns 500" / "Scoring is wrong" | 4 hours |
| **P2 — Billing** | "I was charged wrong" / "Refund please" | 12 hours |
| **P3 — How-to** | "How do I connect X?" / "What does confidence mean?" | 24 hours |
| **P4 — Feature request** | "Could you add Y?" | 24 hours |
| **P5 — Compliment / general** | "Cool product" | 48 hours |

Triage by adding a label/tag. Address P0/P1 immediately even if you're mid-build.

## Response Principles

1. **Acknowledge fast, resolve thoughtfully.** A quick "I hear you, looking into it now" beats a slow detailed reply.
2. **First-person, real human.** "I" not "we" (for now — you're the only one).
3. **Specific over generic.** Reference their handle, their issue, their account.
4. **No apology spam.** One sincere apology > five performative ones.
5. **Owner mindset.** Even if it's an OAuth provider's bug, it's your problem to fix the user's experience.

## Standard Response Structure

```
Hi {name},

{Acknowledge the specific issue in one sentence}

{What I'm going to do / have done about it}

{Any action they need to take}

If anything else comes up, just reply.

— Yassine
```

Don't sign with "Best regards" or "Sincerely" — too formal. Just "— Yassine".

## What to Always Say

- "I see what you're describing. Let me check."
- "That's not the expected behavior."
- "Thanks for catching this."
- "I'll have a fix out within {realistic timeframe}."
- "I don't know, but I'll find out and email you back."

## What to Never Say

- ❌ "Our system is working as designed" (if the user is confused, the design is the problem)
- ❌ "You should have read the docs"
- ❌ "Try clearing your cache and let me know" (do the work, don't punt back)
- ❌ "I'll loop in my team" (you ARE the team)
- ❌ "Unfortunately…" (just say what you can/can't do)
- ❌ "As I mentioned earlier" (sounds defensive)
- ❌ "Please bear with us" (apologize less, fix more)

## Common Support Categories

### Sign-in problems
Usually: OAuth provider issue, expired session, browser cookie issue.
- Ask: which browser, what they did, screenshot of error
- Try: incognito window, different browser
- If real bug: file an issue, get back to user with timeline

### "My score seems too low"
- Show them the breakdown
- Explain confidence
- Suggest connecting more signals
- Don't tell them they're "wrong" — the system might be miscalibrated

### "My score seems too high" (rare, usually testing)
- Thank them
- Investigate edge cases
- Possibly add to test fixtures

### "How do I integrate?"
- Point to docs
- If they're stuck on something specific, offer a 30-min call (when you have time)
- Track these — common integration problems become docs improvements

### "Why was I charged?"
- Look at Stripe customer record
- Confirm the charge is correct
- Refund if user clearly didn't intend to upgrade
- Explain pricing transparently

### "I want to delete my account"
- Don't try to talk them out
- Point them to the self-serve flow
- After deletion, send confirmation email
- Optionally: one polite follow-up email asking what could have kept them (don't push)

### "Can you add feature X?"
- Acknowledge the request specifically
- Either: "Already planned for {timeframe}" or "Logging it. Track this with us if interested."
- Don't promise things you might not build

### "I think this is a bot scam / privacy violation"
- Take seriously
- Investigate within 24 hours
- Reply with what you found
- If they have valid concerns, fix the issue and announce publicly

## When You Don't Know the Answer

It's fine. Just say so:

```
"I don't have a clear answer for that yet. Let me dig in and come back
to you by {specific time}."
```

Then actually come back. Track in a "follow-up" list.

## Escalation

Solo founder, so most things stay with you. But know when to:

- **Get legal counsel:** anything involving GDPR data requests, lawsuits, IP claims, government inquiries
- **Pull in a contractor:** persistent technical bugs you can't reproduce, ML model issues (when applicable)
- **Tell users to wait:** big outages, P0 incidents — manage expectations with status page

## Saying No Gracefully

You'll have to decline things. The pattern:

```
"That's a fair request and I see why it'd be useful for you.

Here's where I'm at: {real constraint — capacity, priority, business reason}.

What I can do: {alternative or partial solution}.

If a few more people ask for this same thing, I'll bump priority.
Want me to log your interest?"
```

This:
- Validates them
- Is honest about constraints
- Offers a path forward
- Sets a clear "demand-driven" priority

## Public Replies (X, Farcaster, GitHub Issues)

- Slightly more formal than DMs
- Aware that others are reading
- Show transparency (admit bugs, share fixes)
- Don't engage with trolls — flag and move on

## When Someone Is Angry

```
"I hear you, and you're right to be frustrated.

Here's what happened: {plain English}.

Here's what I'm doing about it: {specific actions, timeline}.

Here's what I'd like to make right with you: {refund, free month,
priority help — whatever's appropriate}.

If you want to talk through it, my calendar is here: {link}.
Otherwise, I'll follow up by {date} with progress."
```

Stay calm. Some users vent. Their anger usually isn't really about you.

## When Someone Is Threatening Legal Action

Stop responding directly. Reply once:

```
"Thanks for getting in touch. So I can address this properly, please
send any formal claims to yassine@boumiza.com. I'll route it appropriately."
```

Then forward to your lawyer (when you have one) or, until you do, your trusted advisor. Don't reply substantively without legal review.

## Time Management

Solo founder support reality:
- 5-15 messages/week in month 1-3
- 30-50 messages/week by month 6 (post-launch)
- 100+ messages/week by month 12

Schedule:
- 8-9 AM: triage overnight messages, respond to P0/P1
- 12-1 PM: lunch + reply to remaining
- 6-7 PM: evening pass, set up tomorrow

Time-box. Don't let support eat all your build time. ~2 hours/day max in months 1-6.

## Templates Save Time

Use `09-customer-service/CANNED_RESPONSES.md` for the highest-volume topics. Personalize each.

## Quality Bar

The bar isn't "respond fast." The bar is "make the user feel valued and equipped to move forward."

A 4-hour thoughtful reply beats a 30-second canned one every time.

## When Volume Exceeds Capacity

Signs:
- You're 24+ hours behind on P3 questions
- You feel resentful when emails come in
- Support is eating > 50% of your time

Options:
- **Add an AI-assisted first responder** (Intercom-style, but selective — don't replace yourself)
- **Hire a part-time community manager** (~$1K/month gets you 10 hours/week)
- **Tighten the SLAs publicly** (set expectations on the contact page)
- **Self-serve doc improvements** (most repeated questions = a docs gap)

Don't sacrifice support quality. Bad support kills SaaS retention faster than any other thing.
