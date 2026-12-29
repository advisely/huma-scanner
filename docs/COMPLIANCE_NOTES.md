# Compliance Notes

> **Design document. This is not built.** What exists today is the command-line scanner and its verification
> library: see the [scanner README](../scanner/README.md). Web addresses and e-mail addresses under `huma.dev` are
> placeholders in this design. Do not write to them.

Internal reference for the legal/regulatory landscape HUMA operates in. Not a substitute for legal counsel.

---

## Frameworks That Apply to HUMA

### Quebec Law 25 (formerly Bill 64)
**Why it applies:** You're based in Quebec.
**What it requires:**
- Designated person responsible for personal information (you, Yassine)
- Privacy Impact Assessment for any new system processing personal info
- Consent for collection, with clear plain-language disclosure
- Right to be informed of automated decisions
- Notification of incidents (data breaches) to CAI within reasonable time
- Specific obligations on data transfers outside Quebec

**Action items:**
- Document the privacy officer in the policy ✓
- Add Quebec-specific section in privacy policy ✓
- Maintain a Privacy Impact Assessment document (start one)
- French-language privacy policy version (required for Quebec residents)

### GDPR (European Union)
**Why it applies:** EU users.
**What it requires:**
- Lawful basis for every processing activity (contractual necessity / legitimate interest / consent)
- Data Processing Agreements with all processors
- Privacy Policy with full transparency
- User rights (access, deletion, portability, restriction)
- Breach notification within 72 hours
- Standard Contractual Clauses for non-EU data transfers
- (Possibly) appointment of an EU representative if substantial EU presence

**Action items:**
- Sign DPAs with: Vercel, Cloudflare, Supabase, Stripe, Resend, Twilio, PostHog, Sentry, Better Stack
- Consent banner for analytics if you want PostHog cookies on EU users
- Add SCCs to any contracts where data leaves the EU
- Right to object / opt out clearly available

### CCPA / CPRA (California)
**Why it applies:** California users.
**What it requires:**
- Privacy notice describing categories, sources, purposes
- "Do Not Sell My Personal Information" link (we don't sell, so the link can lead to a clarification)
- Right to delete
- Verifiable consumer requests within 45-60 days

**Action items:**
- "Do Not Sell" page that clarifies we don't sell
- Privacy policy section ✓

### PIPEDA (Canada)
**Why it applies:** Canadian users.
**What it requires:**
- Consent for collection, use, disclosure
- Reasonable safeguards
- Access on request
- Designated officer
- Breach notification to Privacy Commissioner of Canada

PIPEDA largely overlapped by Quebec Law 25 for Quebec, but applies to other Canadian provinces.

### UK GDPR
Identical to EU GDPR for our purposes.

### Other (when applicable)
- **Brazil LGPD:** if you have substantial Brazilian users
- **Australia Privacy Act:** if you have Australian users
- **Japan APPI:** if you have Japanese users
- **South Korea PIPA:** if you have Korean users
- **India DPDP Act:** if you have Indian users (recent)

Each has nuances but the general direction (transparency, consent, rights) is similar to GDPR.

---

## Data Categories We Handle

| Category | Sensitivity | Where stored | Retention |
|---|---|---|---|
| Email address | Personal | Supabase Auth | Until deletion |
| Display name | Personal | Postgres | Until deletion |
| OAuth tokens | Sensitive | Postgres (encrypted) | Until disconnected |
| Phone number | Sensitive | Stored as hash only | Until disconnected |
| Connected handles | Personal | Postgres | Until deletion |
| Signal records | Personal | Postgres | Until deletion |
| Score history | Personal | Postgres | Until deletion |
| Payment info | Sensitive | Stripe (not our infra) | Per Stripe |
| IP addresses | Personal | Logged (hashed) | 90 days |
| Audit logs | Personal | Postgres | 7 years (PII stripped after account delete) |

We do NOT handle:
- Government ID numbers
- Biometric data (we use third-party verifications but don't store the biometrics themselves)
- Health data
- Financial account numbers
- Children's data (under 13/16)

---

## Operational Privacy Practices

### Data Minimization
We collect only what we need to provide the service. We don't ask for:
- Date of birth (unless required for age verification, not currently)
- Real name (unless self-provided)
- Address (only if Enterprise contract requires)
- Demographic data
- Browsing history outside our domain

### Purpose Limitation
We use data only for:
- Service provision (compute scores)
- Service operation (auth, billing, support)
- Service improvement (analytics)
- Legal compliance

We don't repurpose data for new uses without consent.

### Storage Limitation
Retention periods enforced via:
- Automatic deletion jobs (nightly)
- Account deletion cascade
- Audit log PII stripping on account delete

### Integrity and Confidentiality
- TLS 1.3 in transit
- AES-GCM at rest for sensitive data
- Argon2id for password-like tokens (API keys)
- Hashed IPs in logs
- Row-Level Security on all tables

### Accountability
- This document and the PIA we maintain
- Annual security review
- Per-deploy QA checklist
- Incident response runbook

---

## Special Topics for HUMA

### "Are we processing biometric data?"
No. We integrate Worldcoin's verification result (a yes/no), not the iris scan itself. Worldcoin processes the biometric; we receive a verification token. Same for Humanity Protocol when we integrate them.

Document this clearly in privacy policy so regulators don't conflate.

### "Are we an automated decision-making system under GDPR Art. 22?"
Borderline. We produce a score that apps then use. We don't make decisions about users; the integrating apps do.

To be safe:
- Document this in privacy policy
- Provide users with full transparency (the dashboard breakdown)
- Provide a way to contest a score (manual review channel)

### "Are we a 'data broker' under California / Vermont law?"
Likely not. We don't sell data, we sell API access to a computed score. But check this with counsel — definitions vary.

### "Token regulatory considerations"
When (if) you tokenize:
- Could be a security in some jurisdictions
- SEC Form D for accredited US sales
- MAS or FINMA licensing if operating from Singapore or Switzerland
- Cayman or Swiss foundation structure for the protocol

This is a 6-month legal engagement when the time comes. Do not improvise.

### "Web3 / wallet signing"
If we add Sign-In With Ethereum (SIWE) or similar, we're not custodying funds, so we're not a money service business. But:
- Anti-Money Laundering rules vary by jurisdiction
- Some jurisdictions consider any wallet interaction as regulated activity
- Verify with counsel before adding wallet features

### "Open-source code releases"
When you release packages (scoring lib, Chrome extension):
- Apache 2.0 or MIT for permissive
- BSL 1.1 for source-available
- Don't accidentally release proprietary scoring config or anti-gaming logic — keep those in private repos

---

## Documents You Should Have

- [ ] Privacy Policy (this folder)
- [ ] Terms of Service (this folder)
- [ ] Data Processing Agreement (DPA) template for B2B customers
- [ ] DPA signed with each processor
- [ ] Privacy Impact Assessment (PIA) — internal
- [ ] Records of Processing Activities (ROPA) — required under GDPR Art. 30
- [ ] Cookie policy (if you decide on cookie disclosure beyond what's in the privacy policy)
- [ ] Acceptable Use Policy (could be section of ToS)
- [ ] Cookie consent banner (if using analytics cookies on EU users)
- [ ] Subprocessor list (publish on your site)
- [ ] Security overview / SOC 2 readiness page (for B2B sales later)

---

## Quarterly Compliance Review

Once per quarter, 30 minutes:
- [ ] Re-read this document
- [ ] Check vendor list — any new processors? Any DPAs needed?
- [ ] Check incident log — any privacy incidents to report?
- [ ] Check user requests log — any patterns?
- [ ] Confirm retention jobs are running
- [ ] Confirm backups are happening
- [ ] Check for new regulatory developments (sign up for IAPP daily digest)

## When You Need a Lawyer

- Before launch (TOS + Privacy Policy review)
- Before tokenizing (most expensive engagement)
- Before raising money (corporate structuring)
- When you get a subpoena, regulator inquiry, lawsuit threat
- When entering new markets (EU representative, country-specific compliance)
- When acquiring/being acquired

Budget: $5K-$15K/year in legal fees for a solo SaaS founder is realistic. Don't go cheap on the foundational documents.

## Free Resources

- IAPP (International Association of Privacy Professionals): iapp.org — daily news, templates
- EU GDPR official text: gdpr.eu
- Quebec CAI guides: cai.gouv.qc.ca
- California AG CCPA guides: oag.ca.gov/privacy/ccpa
- TermsFeed: terms-templates (not a substitute for a lawyer; useful for first drafts)

## Specific Risks to Watch For

| Risk | Likelihood | Severity | Mitigation |
|---|---|---|---|
| EU regulator scrutiny of "humanity score" as automated decision | Medium | Medium | Document transparency, dispute process |
| Trademark dispute over "HUMA" | Medium | Low | USPTO + EUIPO search before launch |
| Worldcoin / Humanity Protocol policy change breaks integration | Medium | Low | Diversified signal sources |
| Privacy advocate critique of behavioral signals (Phase 3) | High | Medium | Make all behavioral signals opt-in, client-side only |
| Securities classification of future token | High (when token launches) | High | Legal opinion before any token activity |
| GDPR breach notification missed deadline | Low | High | Have incident playbook ready; practice it |
| User class action over miscalculated scores | Low | Medium | Clear disclaimer that score is estimate, not legal identity |
