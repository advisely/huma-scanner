# HUMA Protocol — Docs Index

This folder is the working documentation for HUMA Protocol. All docs are **flat** in `docs/` — there are no numbered subfolders. Files outside this list have been archived to `docs/archive/`.

## Read first (in this order)

1. `/CLAUDE.md` — the canonical rules file Claude Code reads on every session
2. `docs/GO_NO_GO.md` — kill/success criteria + 10-week validation plan; decision deadline 2026-10-31 (read before ANY new work)
3. `docs/WEDGE.md` — Phase 1 buyer, trigger, and metric (read before any positioning or sales decision)
4. `docs/MOAT.md` — the defensibility thesis (read before scoring or API work)
5. `docs/EVAL_DATASET.md` — the pre-launch evidence gate before opening the public API
6. `docs/VISION.md` — the why (post-reframe: "raise attacker cost," not "proof of humanity")
7. `docs/NEXT_STEPS.md` — current sprint plan (pre-launch credibility sequence)
8. `docs/ROADMAP.md` — what gets built when
9. `docs/ARCHITECTURE.md` — system design
10. `docs/DATA_MINING.md` — Pi corpus accumulator (parallel track)
11. `docs/MULTI_DEVICE_HANDOFF.md` — how to bring up Claude Code on the other laptop + Pi
12. `docs/REPO_STRATEGY.md` — public vs private repo split + GitHub billing notes

## Topical groupings

Informational only — files all live at `docs/<NAME>.md`.

| Group | Files |
|---|---|
| Strategy | `GO_NO_GO.md`, `VISION.md`, `WEDGE.md`, `MOAT.md`, `EVAL_DATASET.md`, `ROADMAP.md`, `KPIS.md`, `COMPETITIVE_ANALYSIS.md`, `GRANT_APPLICATIONS.md`, `NEXT_STEPS.md` |
| Product | `BRAND.md`, `BRAND_VISUAL.md`, `PRICING.md`, `FEATURES_PRIORITIZATION.md` |
| Architecture | `ARCHITECTURE.md`, `TECH_STACK.md`, `DATABASE_SCHEMA.md`, `API_SPEC.md`, `SCORING_ALGORITHM.md`, `SECURITY.md` |
| Design | `DESIGN_SYSTEM.md`, `COMPONENT_LIBRARY.md`, `DASHBOARD_SPEC.md`, `LANDING_PAGE_SPEC.md`, `CHROME_EXTENSION_DESIGN.md` (Phase 2+) |
| Build agents | `AGENT_DEFINITIONS.md` |
| Testing | `TESTING_STRATEGY.md`, `TEST_CASES.md`, `QA_CHECKLIST.md` |
| Deployment | `DEPLOYMENT.md`, `ENVIRONMENT_SETUP.md`, `MONITORING.md`, `INCIDENT_RESPONSE.md`, `INFRASTRUCTURE.md` |
| Marketing | `MARKETING_PLAN.md`, `LAUNCH_TEMPLATES.md` |
| Customer service | `SUPPORT_PLAYBOOK.md`, `FAQ.md`, `CANNED_RESPONSES.md`, `ESCALATION.md` |
| Legal | `TERMS_OF_SERVICE.md`, `PRIVACY_POLICY.md`, `COMPLIANCE_NOTES.md` |
| Mirror | `CLAUDE.md` (mirror of root; root wins on drift) |
| Process | `DOC_AUDIT.md` (last triage: 2026-05-17), `MULTI_DEVICE_HANDOFF.md`, `DATA_MINING.md`, `REPO_STRATEGY.md` |

## Marketing consolidation note

What used to be seven per-channel launch template files (`hacker-news-launch.md`, `product-hunt-launch.md`, `reddit-launches.md`, `x-templates.md`, `farcaster-templates.md`, `blog-post-ideas.md`, `email-sequences.md`) is now indexed by channel inside `LAUNCH_TEMPLATES.md`.

What used to be three separate growth/launch strategy files (`BUILD_IN_PUBLIC.md`, `GROWTH_LOOPS.md`, `LAUNCH_CHECKLIST.md`) is now absorbed as sections inside `MARKETING_PLAN.md`.

## Archive

`docs/archive/` contains files preserved for historical reference but **not** active instructions:

- `week-1-foundation.md` through `week-6-launch-polish.md` — original 6-weekend Claude Code build prompts; superseded by the current scanner/SDK codebase and `NEXT_STEPS.md`.
- `proof-of-human-proposal.md`, `huma-solo-founder-proposal.md` — pre-wedge proposals using the retired "proof of humanity" framing (see `CLAUDE.md` rule #16).

See `docs/archive/README.md` for the reasons.

## Naming and identity

- **Product name:** HUMA
- **Pitch (Phase 1, wedge-aligned):** *"Make sybils expensive."* See `BRAND.md` for voice rules and `WEDGE.md` for the buyer.
