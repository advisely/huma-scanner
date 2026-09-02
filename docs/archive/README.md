# docs/archive — historical reference

Files here predate the current `WEDGE.md` / `MOAT.md` strategy or describe a build plan the codebase has diverged from. They are kept for historical context and are **not** active instructions.

When in doubt, the canonical docs are:
- `/CLAUDE.md` (root) — current rules
- `/docs/WEDGE.md` — Phase 1 wedge
- `/docs/MOAT.md` — defensibility thesis
- `/docs/NEXT_STEPS.md` — current sprint plan
- `/docs/ROADMAP.md` — phase milestones
- `/docs/SCORING_ALGORITHM.md` — current scoring contract (Variant A)

## What's in here

### Week-by-week build prompts (`week-1-foundation.md` → `week-6-launch-polish.md`)

The original 6-weekend Claude Code prompts for building the v1 web/dashboard/extension/API stack. Two reasons they were archived:

1. **Stale monorepo layout.** The week-1 prompt describes `apps/web` + `apps/api` + `apps/extension`; the actual codebase is a scanner CLI + verifier SDK (`scanner/`, `scanner/packages/sdk/`).
2. **Wrong wedge sequence.** Week-2 leads with GitHub/X OAuth signals; the current wedge is wallet-graph signals for airdrop sybil defense. See `WEDGE.md`.

The prompts still contain reusable scaffolding patterns (Supabase migration order, Hono+Workers setup, Vercel/CI config) if/when the full v1 stack ships post-pilot.

### Old proposals (`proof-of-human-proposal.md`, `huma-solo-founder-proposal.md`)

The original $300K-funded "proof-of-human reputation on Solana" thesis and its later solo-founder rewrite. Both use the "proof of humanity" framing that `CLAUDE.md` rule #16 explicitly retires for customer-facing copy. Useful for tracing how the positioning evolved from "metaphysical humanity" → "raise attacker cost / make sybils expensive".
