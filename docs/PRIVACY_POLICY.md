# Privacy Policy — TEMPLATE

> **Template for a planned hosted service. It is not in force.** The scanner runs on your own machine and sends HUMA
> nothing. Web addresses under `huma.dev` are placeholders. Until the website runs, write to the address below.

⚠️ **Not legal advice.** Have a privacy lawyer review before publishing. I'm not a lawyer. This is a starting point.

---

# HUMA Protocol — Privacy Policy

**Last updated:** [YYYY-MM-DD]
**Effective date:** [YYYY-MM-DD]

This Privacy Policy explains how [Your Legal Entity] ("HUMA," "we," "us") collects, uses, discloses, and protects information when you use our services at huma.dev, app.huma.dev, api.huma.dev, and our Chrome extension (collectively, the "Service").

We try to be plain-spoken. The summary at the top of each section is what most people need; the detail follows.

---

## 1. What Information We Collect

**Summary:** Your email, your chosen handle, the data we pull from sources you connect (e.g., GitHub account age), and basic usage analytics.

### Information you provide
- Email address (for authentication and communications)
- Display name and chosen "primary handle"
- Phone number, if you complete phone verification (we store a hash, not the raw number, after verification)
- Payment information, if you subscribe (processed by Stripe; we don't store card data)

### Information from sources you connect
When you connect a third-party account (GitHub, X, Google, Worldcoin, Human Passport, Twilio, etc.), we access and store:
- OAuth tokens, encrypted at rest
- Public profile data: account creation date, follower/following counts, repo counts, post counts, public score data, etc.
- We do NOT access private messages, drafts, contacts, or other non-public data unless explicitly required and disclosed

### Information from your use
- IP address (we hash it before storing, with a daily rotating salt)
- Browser type, OS, locale
- Pages you visit, buttons you click (via PostHog analytics)
- API request logs (endpoint, status, response time)

### Information from cookies
- Authentication cookies (SameSite=Strict)
- A minimal "analytics" cookie set by PostHog (you can opt out)

We do NOT use:
- Advertising tracking cookies
- Third-party analytics that resell data
- Browser fingerprinting beyond what we explicitly disclose
- Session replay tools

---

## 2. Why We Collect It

**Summary:** To compute your humanity score, run the Service, prevent fraud, and improve the product.

Specifically:
- **Account management:** to create, authenticate, and manage your account
- **Score computation:** to aggregate signals into your humanity score
- **Service delivery:** to fulfill API requests, deliver emails, process payments
- **Fraud prevention:** to detect sybil attacks and abuse
- **Communication:** to notify you about your account, service changes, and (with your consent) marketing
- **Compliance:** to meet legal obligations (tax records, regulator inquiries)
- **Product improvement:** to understand how the Service is used and improve it

### Legal Bases (GDPR / Quebec Law 25 / similar)
- **Contractual necessity:** account creation, signal aggregation, score computation
- **Legitimate interest:** fraud prevention, security, analytics
- **Consent:** marketing emails, optional behavioral signals (Phase 3+)
- **Legal obligation:** tax records, compliance with regulator orders

---

## 3. How We Share Information

**Summary:** With the third-party processors we use to run the Service, and with apps you authorize via your API key. We don't sell your data.

### Processors (we use these vendors to run the Service)
- Vercel (hosting)
- Cloudflare (DNS, edge compute)
- Supabase (database and auth)
- Upstash (rate limiting and cache)
- Stripe (payments)
- Resend (transactional email)
- Twilio (phone verification)
- PostHog (product analytics)
- Sentry (error tracking)
- Better Stack (uptime monitoring)

Each processor has its own privacy policy and Data Processing Agreement with us. We use only processors with appropriate certifications and data-handling commitments.

### Public API Responses
When an app calls our public API with your handle, we return your humanity score, confidence, age days, signal sources connected (not detailed data), and computed-at timestamp. This information is public by design.

### Apps you authorize
If you create an API key in your dashboard, that key's holder (you, or whomever you give it to) can query your data on your behalf.

### Legal compliance
We may disclose information if required by law, regulator order, valid subpoena, or to investigate fraud or security incidents.

### Business transfers
If we are acquired, sold, or merged, your data may transfer to the new entity. We will provide notice before this happens and you'll have the opportunity to delete your account.

### What we don't do
- Sell your data
- Share data with advertisers
- Share data with data brokers
- Allow third-party tracking pixels on our site
- License datasets to AI training providers

---

## 4. How Long We Keep It

**Summary:** As long as your account is active. Audit logs for 7 years for compliance.

| Data | Retention |
|---|---|
| Account profile | Until you delete account |
| OAuth tokens | Until you disconnect or delete account |
| Signal records | Until you delete account (then 30 days for soft-delete recovery) |
| Score history | Until you delete account |
| API usage logs | 90 days (free), 12 months (paid), 7 years (Enterprise with audit log requirement) |
| Audit logs | 7 years, with PII stripped after account deletion |
| Marketing email opt-ins | Until you opt out |
| Stripe payment records | 7 years (tax / fraud) |
| Support emails | 3 years |

---

## 5. Your Rights

**Summary:** Access, export, correct, delete. Self-serve where possible.

You have the right to:
- **Access** your personal data (dashboard or via support)
- **Export** your data in machine-readable JSON (Settings → Export)
- **Correct** inaccurate data (most editable in dashboard)
- **Delete** your data (Settings → Delete account)
- **Object** to processing based on legitimate interest
- **Withdraw consent** at any time (e.g. unsubscribe from marketing)
- **Restrict processing** during disputes
- **Data portability** (covered by the export feature)
- **Lodge a complaint** with your local data protection authority

### How to exercise rights
- Most rights are self-serve in your dashboard
- For others, email yassine@boumiza.com
- We respond within 30 days (sometimes 60 with extension notice)

### Identity verification
For sensitive requests, we may verify your identity by asking you to authenticate via a connected OAuth provider.

---

## 6. Specific Jurisdictional Rights

### 6.1 California (CCPA / CPRA)
California residents have additional rights:
- Right to know what categories of data we collect, sources, purposes
- Right to delete
- Right to opt out of "sale" (we don't sell, so this is moot but stated for clarity)
- Right to non-discrimination for exercising rights
- Right to limit use of sensitive personal information (we don't use it for cross-context behavioral advertising)

Designated agent: yassine@boumiza.com

### 6.2 European Union (GDPR)
EU residents have full GDPR rights as described in Section 5.

Our Data Protection Officer: yassine@boumiza.com. (Note: we are below the threshold requiring a formal DPO, but Yassine serves as the contact for privacy matters.)

Our representative in the EU: [Required only if we have substantial EU presence; consult lawyer.]

### 6.3 Quebec (Law 25 / formerly Bill 64)
Quebec residents have rights under Law 25:
- Right to be informed about automated decisions affecting them
- Right to know your privacy officer
- Right to data portability
- Right to access and correction

Designated person responsible for protection of personal information: Yassine, yassine@boumiza.com

If we make decisions about you based solely on automated processing of your data (currently the humanity score is computed, but it doesn't affect decisions WE make about you), we will inform you.

### 6.4 Canada (PIPEDA)
Canadian residents have rights under PIPEDA, exercised via yassine@boumiza.com.

### 6.5 UK
Same as EU. We comply with UK GDPR.

### 6.6 Other jurisdictions
We aim to comply with applicable privacy law in jurisdictions where we operate. If you have a question specific to your jurisdiction, contact yassine@boumiza.com.

---

## 7. How We Protect Your Information

**Summary:** Encryption, access controls, security audits, breach notification within 72 hours when required.

- All transmissions are encrypted via TLS 1.3
- OAuth tokens are encrypted at rest using AES-GCM
- API keys are hashed with Argon2id
- Database has Row-Level Security on every table
- Access to production systems requires MFA
- We log all administrative actions
- We do not store passwords (we use OAuth and magic links)

Despite our measures, no system is 100% secure. In the event of a breach, we will notify affected users and applicable regulators within the legally required timeframe (typically 72 hours).

---

## 8. International Data Transfers

We are headquartered in Quebec, Canada. Some of our processors operate in the US and EU.

Transfers from the EU to the US use Standard Contractual Clauses approved by the European Commission. Transfers from Quebec to other jurisdictions are subject to Law 25 requirements; we use contracts with processors to maintain equivalent protection.

---

## 9. Children's Privacy

The Service is not directed at children under 13 (or 16 where applicable). We do not knowingly collect data from children. If you believe we have, contact yassine@boumiza.com so we can investigate.

---

## 10. Marketing Communications

We may send you product updates and newsletters. You can unsubscribe at any time:
- Click "Unsubscribe" in any marketing email
- Email yassine@boumiza.com
- Adjust preferences in dashboard settings

Transactional emails (account, billing, security) cannot be unsubscribed from while you have an account.

---

## 11. Cookies and Similar Technologies

We use:
- **Strictly necessary cookies** (authentication, session management) — required, no consent banner
- **Analytics cookies** (PostHog) — minimal, you can opt out via yassine@boumiza.com
- **No advertising cookies, no third-party tracking pixels, no fingerprinting tools**

You can manage cookies in your browser settings, but disabling necessary cookies will break authentication.

---

## 12. Changes to This Policy

We may update this Privacy Policy. Material changes will be communicated by email and an in-app banner at least 30 days before they take effect. Previous versions will be archived at huma.dev/privacy/archive.

---

## 13. Contact

For privacy questions, requests, or concerns:
- Email: yassine@boumiza.com
- Postal: [Your registered address]

For data protection authority contacts:
- Quebec: Commission d'accès à l'information du Québec — https://www.cai.gouv.qc.ca
- EU: your local DPA
- California: California Attorney General

---

## TEMPLATE NOTES (Remove Before Publishing)

This template is based on:
- Quebec Law 25 (Bill 64) requirements
- GDPR
- CCPA / CPRA
- PIPEDA

Before publishing:
- [ ] Lawyer review (essential for privacy policy)
- [ ] List ACTUAL vendors you use (only the ones in production)
- [ ] Confirm retention periods with your record-keeping requirements
- [ ] If you have substantial EU activity, you may need an EU representative — consult lawyer
- [ ] Add your registered postal address
- [ ] Add link to processor sub-pages if you choose to publish them
- [ ] Translate to French (Law 25 requires French version in Quebec)
- [ ] Set up privacy@huma.dev to actually receive email
