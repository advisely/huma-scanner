# Terms of Service — TEMPLATE

> **Template for a planned hosted service. It is not in force.** The scanner runs on your own machine and sends HUMA
> nothing. Web addresses under `huma.dev` are placeholders. Until the website runs, write to the address below.

⚠️ **IMPORTANT:** This is a starting-point template, not legal advice. Have a lawyer review before publishing. The bracketed sections need customization. I am not a lawyer.

---

# HUMA Protocol — Terms of Service

**Last updated:** [YYYY-MM-DD]
**Effective date:** [YYYY-MM-DD]

These Terms of Service ("Terms") govern your use of HUMA Protocol's website at huma.dev, the application at app.huma.dev, the API at api.huma.dev, the Chrome extension, and any related services (collectively, the "Service"), operated by [Your Legal Entity Name, e.g., "Impararia Solutions, sole proprietorship registered in Quebec, Canada"] ("HUMA," "we," "us").

By creating an account or using the Service, you agree to these Terms. If you don't agree, don't use the Service.

## 1. Eligibility

You must be at least 13 years old to use the Service (16 in jurisdictions where this is the minimum age for data processing consent). If you're using the Service on behalf of an organization, you represent that you have authority to bind that organization to these Terms.

## 2. Account Registration

When you create an account, you agree to:
- Provide accurate information
- Maintain the security of your authentication credentials
- Notify us promptly of any unauthorized access
- Be responsible for activity under your account

You may not create accounts using automated means (other than via the Service's documented API authentication flows). You may not create multiple accounts to circumvent rate limits, signal uniqueness constraints, or pricing tiers.

## 3. The Service

HUMA provides a reputation API that aggregates signals from third-party sources (GitHub, X, Google, Worldcoin, Human Passport, Twilio, and others) to compute a humanity score for a given handle.

The score is an estimate, not a guarantee. We make no representation that any given score accurately identifies a user as human or non-human. Apps integrating HUMA should use the score as one input among others, not as a sole basis for high-stakes decisions.

### 3.1 What the Score Is Not
- Not a legal identity verification (we don't perform KYC)
- Not a credit score
- Not a guarantee that a user is or is not a real person
- Not a guarantee that an account belongs to its claimed owner

### 3.2 Free vs. Paid Tiers
We offer free and paid tiers as described at huma.dev/pricing. Pricing and tier limits may change. We will provide at least 30 days notice of pricing changes affecting paid subscribers.

## 4. Acceptable Use

You agree not to:
- Use the Service for any unlawful purpose
- Attempt to reverse-engineer the scoring algorithm to manipulate scores
- Use the Service to harass, stalk, or target individuals
- Use the Service to develop or train competing reputation systems
- Resell access to the Service without explicit written permission (Team and Enterprise tiers permit certain forms of resale; see your applicable agreement)
- Circumvent rate limits, security measures, or access controls
- Use scraping or automation to extract bulk data from the Service
- Probe the Service for vulnerabilities outside our published responsible disclosure policy
- Use the Service in ways that violate the terms of the underlying signal sources (e.g., violating GitHub's, X's, Google's, Worldcoin's terms)

## 5. Your Content and Connected Accounts

When you connect a third-party account (GitHub, X, Google, etc.), you grant us a limited license to:
- Access the data we explicitly request via that provider's API
- Store, process, and use that data to compute your score and provide the Service
- Refresh that data periodically while your connection is active

We do not claim ownership over your data. You can disconnect any source at any time, at which point we cease accessing that source. We retain signal records produced from disconnected sources for audit purposes but do not refresh them.

## 6. API and Integration Use

If you use our API or Chrome extension:
- Your API keys are your responsibility. Treat them as secrets.
- You may not transmit API keys to end users (server-side only).
- You may display HUMA scores in your application provided you attribute HUMA visibly (e.g., "Powered by HUMA").
- Bulk download of scores beyond reasonable application needs requires Enterprise tier or written agreement.

## 7. Privacy

Our handling of your personal data is described in our Privacy Policy at huma.dev/privacy. By using the Service, you consent to that handling.

## 8. Payment Terms (for Paid Tiers)

- Fees are billed in advance (monthly or annually).
- Payments are non-refundable except as required by applicable law or as we may choose at our discretion.
- You authorize us to charge your payment method for the recurring fee until you cancel.
- You can cancel any time via the dashboard. Cancellation takes effect at the end of the current billing period.
- If a payment fails, we will retry. Continued non-payment may result in downgrade or suspension.

### 8.1 Taxes
Prices listed are exclusive of applicable taxes. We collect Canadian GST/QST, U.S. sales tax, EU VAT, and others as required.

## 9. Intellectual Property

### 9.1 Our IP
We retain all rights, title, and interest in the Service, including the scoring algorithm (with the exception of portions we open-source under specific licenses), the website design, the Chrome extension, and our trademarks.

### 9.2 Published Source Code
The scanner (`@huma-protocol/scanner`) is published under the Business Source License 1.1. The verification library (`@huma-protocol/sdk`) is published under Apache 2.0. These licenses apply only to the code expressly published under them.

### 9.3 License to You
We grant you a limited, revocable, non-exclusive, non-transferable license to use the Service for its intended purpose in accordance with these Terms.

## 10. Termination

You may terminate your account at any time via the dashboard.

We may suspend or terminate your account if:
- You materially breach these Terms
- You engage in fraud, harassment, or other prohibited use
- We are required to by law
- The Service is discontinued (with at least 90 days notice for paid users)

Upon termination, your access ends immediately, and we will delete your personal data within 14 days, subject to retention obligations described in our Privacy Policy.

## 11. Disclaimers

THE SERVICE IS PROVIDED "AS IS" AND "AS AVAILABLE." WE DISCLAIM ALL WARRANTIES, EXPRESS OR IMPLIED, INCLUDING MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, AND NON-INFRINGEMENT, TO THE MAXIMUM EXTENT PERMITTED BY LAW.

We do not warrant that the Service will be uninterrupted, secure, or error-free. Score accuracy is best-effort and not guaranteed.

## 12. Limitation of Liability

TO THE MAXIMUM EXTENT PERMITTED BY LAW:

OUR TOTAL LIABILITY ARISING FROM OR RELATED TO THESE TERMS OR THE SERVICE WILL NOT EXCEED THE GREATER OF (A) THE AMOUNTS YOU PAID US IN THE 12 MONTHS PRECEDING THE EVENT GIVING RISE TO LIABILITY, OR (B) USD $100.

WE WILL NOT BE LIABLE FOR INDIRECT, INCIDENTAL, CONSEQUENTIAL, SPECIAL, OR PUNITIVE DAMAGES, INCLUDING LOST PROFITS OR DATA LOSS, EVEN IF WE WERE ADVISED OF THE POSSIBILITY.

Some jurisdictions don't allow these limitations. They apply only to the extent permitted by your jurisdiction's law.

## 13. Indemnification

You agree to indemnify and hold us harmless from any claim, demand, or damages arising from:
- Your use of the Service in violation of these Terms
- Your violation of any third-party right (including intellectual property)
- Your violation of any applicable law

## 14. Modifications

We may modify these Terms. We will notify you of material changes by email or in-app notice at least 30 days before they take effect. Continued use after the effective date constitutes acceptance.

## 15. Governing Law and Disputes

These Terms are governed by the laws of Quebec, Canada (excluding conflict-of-law principles).

Any dispute will be brought in the courts of Quebec, Canada, except where consumer protection law in your jurisdiction provides otherwise.

We encourage you to contact us at yassine@boumiza.com to resolve disputes informally before initiating formal proceedings.

## 16. Miscellaneous

- **Entire Agreement:** these Terms (with the Privacy Policy and any applicable order forms) are the complete agreement between us regarding the Service.
- **Severability:** if any provision is found unenforceable, the rest remains in effect.
- **Waiver:** failure to enforce a provision is not a waiver.
- **Assignment:** you may not assign these Terms without our written consent. We may assign these Terms in connection with a merger, acquisition, or sale.
- **Contact:** yassine@boumiza.com

## 17. Special Provisions

### 17.1 For Users in the European Union
You have rights under GDPR described in our Privacy Policy. Nothing in these Terms limits your statutory rights.

### 17.2 For Users in California
You have rights under CCPA described in our Privacy Policy.

### 17.3 For Users in Quebec
You have rights under Quebec Law 25 (formerly Bill 64) described in our Privacy Policy. Our designated privacy officer is Yassine at yassine@boumiza.com.

### 17.4 For Enterprise Customers
If you have a separate Enterprise agreement with us, the terms of that agreement supersede these Terms to the extent of any conflict.

---

**Questions?** Contact us at yassine@boumiza.com.

---

## TEMPLATE NOTES (Remove Before Publishing)

This template:
- Uses Quebec law as governing (because that's your base)
- Assumes sole proprietor structure; update if you incorporate
- Liability cap is conservative ($100 minimum) — your lawyer may raise or lower
- Indemnification scope is moderate; your lawyer may adjust
- Includes Quebec Law 25 references (correct as of 2026; verify currency)

Before publishing:
- [ ] Lawyer review (Quebec attorney with SaaS experience)
- [ ] Add real entity name
- [ ] Add real effective date
- [ ] Verify jurisdiction clauses with your lawyer if you have non-Canadian customers
- [ ] Add B2B Enterprise terms separately (don't try to handle both in one ToS)

Don't publish this template as-is. It's a starting point.
