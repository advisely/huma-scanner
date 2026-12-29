# HUMA documentation

Start with the [scanner README](../scanner/README.md). It covers installing, scanning, reading a report and checking a
signature.

## What exists today

| Document | Content |
|---|---|
| [Scanner README](../scanner/README.md) | How to use the command-line scanner |
| [Methodology](../scanner/METHODOLOGY.md) | How it was measured, what it misses, and the experiments that failed |
| [Verification library](../scanner/packages/sdk/README.md) | `@huma-protocol/sdk`: check a signed report in your own code |
| [Changelog](../scanner/CHANGELOG.md) | What changed in each version |
| [Scoring algorithm](SCORING_ALGORITHM.md) | The formula. Its first box is what runs, the rest is design |
| [Evaluation dataset](EVAL_DATASET.md) | The measurement plan |
| [Brand](BRAND.md), [visual identity](BRAND_VISUAL.md) | Name, voice, colours |
| [Raspberry Pi](../pi/README.md) | Collecting public labels every night |

## Design documents

These describe a hosted service that is **not built**. They show the direction, not a promise.

| Topic | Documents |
|---|---|
| System | [Architecture](ARCHITECTURE.md), [tech stack](TECH_STACK.md), [database](DATABASE_SCHEMA.md), [HTTP API](API_SPEC.md), [security](SECURITY.md) |
| Interface | [Design system](DESIGN_SYSTEM.md), [components](COMPONENT_LIBRARY.md), [dashboard](DASHBOARD_SPEC.md), [browser extension](CHROME_EXTENSION_DESIGN.md) |
| Testing | [Strategy](TESTING_STRATEGY.md), [test cases](TEST_CASES.md), [release checklist](QA_CHECKLIST.md) |
| Operations | [Environment](ENVIRONMENT_SETUP.md), [infrastructure](INFRASTRUCTURE.md), [deployment](DEPLOYMENT.md), [monitoring](MONITORING.md), [incidents](INCIDENT_RESPONSE.md) |
| Support | [Playbook](SUPPORT_PLAYBOOK.md), [FAQ](FAQ.md), [canned replies](CANNED_RESPONSES.md), [escalation](ESCALATION.md) |
| Legal templates, not in force | [Terms](TERMS_OF_SERVICE.md), [privacy](PRIVACY_POLICY.md), [compliance notes](COMPLIANCE_NOTES.md) |
