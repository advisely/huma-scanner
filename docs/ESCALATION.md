# Escalation

> **Design document. This is not built.** What exists today is the command-line scanner and its verification
> library: see the [scanner README](../scanner/README.md). Web addresses and e-mail addresses under `huma.dev` are
> placeholders in this design. Do not write to them.

When to push something beyond your normal support flow. Solo founder version.

## Internal Escalation (Just You, for Now)

Until you have a team, "escalation" means: stop everything else and focus.

Trigger an internal escalation when:
- A P0 issue is in progress (see `07-deployment/INCIDENT_RESPONSE.md`)
- A customer is threatening legal action
- A regulator or government entity contacts you
- A press inquiry is time-sensitive
- A security researcher reports a serious vulnerability

When you escalate to yourself:
1. Stop the build task you're on
2. Open a dedicated incident/escalation doc in `docs/incidents/`
3. Time-stamp everything
4. Document hypotheses, actions, communications
5. Sleep on it before doing anything irreversible (delete, settle, statement)
6. Once resolved, write a post-mortem

## External Escalation

### Legal counsel

You should have a lawyer on retainer before launch:
- A general business lawyer for incorporation, contracts (~$300-500/hour)
- A privacy/data lawyer for GDPR/CCPA/Quebec Law 25 (~$400-700/hour)
- A crypto-savvy lawyer for token decisions (later, when relevant)

When to call legal:
- Subpoena, court order, search warrant — IMMEDIATELY
- Lawsuit threat or filed lawsuit — within 24 hours
- Cease & desist letter — within 24 hours
- Government inquiry (Quebec CAI, EU DPA, US FTC, etc.) — within 24 hours
- A user files a formal GDPR data request and you're unsure — within 7 days
- IP claim from a third party (someone claims you violated their patent/trademark) — within 7 days

For HUMA specifically, anticipate:
- Trademark dispute over the name (search USPTO + EUIPO before launch)
- Regulator scrutiny in the EU around biometric data (we don't store it, but explain that clearly)
- Potential SEC questions if/when you tokenize

Counsel recommendations (research, don't ask Claude for legal advice):
- Cooley, Latham, or specialty crypto boutiques for token work
- In Quebec: someone with experience in Law 25 — Stikeman Elliott, McCarthy Tétrault have practices

### Accountant / tax

You're operating as a sole proprietor / Impararia Solutions in Quebec. Get an accountant who:
- Understands SaaS revenue recognition
- Handles GST/QST compliance
- Knows when you need to register for international VAT (when you have EU customers)
- Can prep your T1 / TP1 with the side income properly

Engage by month 6, before tax filing season.

### Security incident response

If you suspect a breach:
1. Don't communicate publicly until you've confirmed
2. Engage a forensic firm if it's serious (TrustWave, Mandiant — expensive but worth it for real breaches)
3. Notify Quebec CAI within 72 hours if PII of Quebec residents was affected (Law 25)
4. Notify EU DPAs within 72 hours if PII of EU residents was affected (GDPR)
5. Notify affected users within a reasonable time (usually 7 days unless investigation requires longer)

Don't try to do this alone for anything serious. Get help.

### PR crisis

If something goes wrong publicly (data leak, viral negative tweet, false accusation):
1. Don't respond reactively in the first hour
2. Verify facts
3. Draft a measured public response
4. Have one trusted person review before posting
5. Post once, then stop engaging with bad-faith critics
6. Engage substantively with good-faith critics

Have a "crisis comms" friend in your network (a comms-savvy founder) before you need them.

### Government inquiries

Quebec CAI (privacy), CRA (tax), CSA (securities) might contact you for legitimate reasons. Patterns:
- Always acknowledge within their stated SLA
- Never lie or evade
- Don't volunteer extra information
- Engage counsel if the inquiry is anything beyond a basic compliance check

### Press

When a journalist contacts you:
1. Respond within 4 hours acknowledging
2. Ask their deadline and what specifically they're covering
3. Reply substantively, on the record, before deadline
4. If you don't want something published, say "off the record" BEFORE saying it
5. Send screenshots and data, not just words — journalists like evidence
6. Don't badmouth competitors
7. Follow up to ask for the link when published

## Decision Matrix

| Situation | Solo can handle? | Call lawyer? | Call accountant? | Public comms? |
|---|---|---|---|---|
| GDPR data request | Yes (template reply) | Only if uncertain | No | No |
| Refund request | Yes | No | No | No |
| Bug complaint | Yes | No | No | Status page if widespread |
| Subpoena | No | Immediately | No | No |
| Trademark dispute | No | Within 7 days | No | No |
| Data breach | No | Immediately | No | Yes, within 7 days |
| Press inquiry | Yes | Only if controversial | No | Yes |
| User says "I'm suing" | Sometimes | If formal complaint | No | No |
| Government inquiry | No | Within 24 hours | If tax-related | No |
| Token regulatory question | No | Immediately | Possibly | No |

## Communication Patterns

### Don't communicate publicly until:
- You know the facts
- You have legal review for anything potentially actionable
- You have a clear ask of the audience (don't post "we have a problem, more soon" and disappear)

### Always communicate to affected users when:
- Data is affected
- Service was significantly disrupted
- A change in terms or pricing
- A security incident requires their action (rotate keys, change passwords)

### Channels by severity:
- Minor (cosmetic bug, isolated): no public comm needed
- Medium (some users affected): in-app banner + status page
- Major (most users affected): status page + X post + email
- Critical (data, security): status page + X + email + dedicated blog post + press if proactive disclosure benefits trust

## The "Wait Before Responding" Rule

For anything emotionally charged:
- Personal attacks
- Threatening messages
- Legal threats that feel meritless
- Public criticism that lands hard

Wait 24 hours before responding (unless time-sensitive). You'll write a better response.

Exceptions: actual security/privacy issues, regulatory inquiries with deadlines. Those move fast.

## Your Personal Safety Net

Solo founder, Quebec-based, juggling day job + this. Make sure:
- You have liability insurance (E&O + general liability, ~$1-3K/year)
- You have a co-signer or trusted person who can act on your behalf if you're incapacitated
- You have a written succession plan for the company (what happens if you're hit by a bus)
- You have data backups outside your daily workflow
- Your spouse/family knows where the documents are

These feel paranoid until they're not.
