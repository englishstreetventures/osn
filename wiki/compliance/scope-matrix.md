---
title: Compliance Scope Matrix
tags: [compliance, scope, governance]
related:
  - "[[index]]"
  - "[[gdpr]]"
  - "[[soc2]]"
  - "[[ccpa]]"
  - "[[dsa]]"
  - "[[coppa]]"
  - "[[eaa]]"
  - "[[cire]]"
  - "[[cire-auth]]"
last-reviewed: 2026-12-30
---

# Compliance Scope Matrix

Which standards apply to which user / surface, and why. Use this to scope a
new feature: trace your feature through the rows and you have its
compliance obligations.

## Scope by user location

| Where the user is | Primary regimes | Notes |
|---|---|---|
| EU + EEA + UK | GDPR, UK GDPR, ePrivacy, DSA, EAA | The strictest superset — design for this and everything else falls out. |
| California (US) | CCPA / CPRA | DSAR + opt-out + SPI limit + non-discrimination. |
| Other US states (VA, CT, TX, CO, UT, OR, IA, DE, FL, TN, IN, MT, NH, NJ, MN, RI…) | State privacy laws | All GDPR-shaped; deltas tracked in [[ccpa]]. |
| Anywhere with users <13 (US) | COPPA | We hard-gate at signup. |
| Brazil | LGPD | Defer to a future `wiki/compliance/non-eu-privacy-laws.md` page when traffic justifies. |
| Canada | PIPEDA | Defer. |
| Australia | Privacy Act 1988 | Defer. |
| Switzerland | nFADP | Defer; mostly aligns with GDPR. |
| Anywhere | Generic baseline (industry good practice) | SOC 2 controls cover this. |

## Scope by surface

| Surface | Personal data introduced | Compliance hooks |
|---|---|---|
| `@osn/api` registration | email, handle, IP (rate-limit), UA, passkey credential metadata | GDPR Art. 6(1)(b) lawful basis (contract); COPPA age gate at signup; CCPA notice at collection |
| `@osn/api` sessions | `ua_label`, `last_used_at` (no IP and no IP hash) | GDPR storage minimisation; SOC 2 CC6 logical access controls |
| `@osn/api` security events | `ip_hash`, UA, kind, timestamp | SOC 2 CC7 monitoring; GDPR Art. 32 |
| `@pulse/api` events | event title, description, location (lat/lng), guest list, RSVPs | GDPR (special-category if event reveals health / orientation / political views); DSA (UGC); EAA (UI WCAG) |
| `@pulse/api` discovery (Photon geocoder) | every keystroke sent to a third party | **Outstanding gap** — the geocoder keystroke leak is open. Needs proxy + IP shielding OR explicit consent. Until fixed, we are out of compliance with GDPR data-minimisation. |
| `@zap/api` DMs | message ciphertext (E2E), sender / recipient handles, timestamps | GDPR (metadata is personal data even when content is encrypted); ePrivacy Art. 5(1); CDA / DSA notice-and-action for reports |
| `@zap/api` org chats (M3) | customer chat transcripts under verified org | **B2B trigger for SOC 2 Type II.** Customer becomes a controller, OSN becomes processor → DPA required. |
| `@zap/api` locality channels (M4) | locality opt-in (= location), broadcast subscriptions | GDPR Art. 9 if locality reveals special-category info; DSA broadcaster transparency |
| `@cire/api` guest RSVP | family + guest names, RSVP status, **dietary free-text (Art. 9 special-category)**, guest claim code | GDPR Art. 6(1)(f) (organiser-controlled) + **Art. 9(2)(a) explicit consent for dietary**; DPIA filed ([[dpia/cire-guest-data]]); controller = organiser, processor = cire; cross-DB DSAR/deletion orphan |
| `@cire/api` organiser import | raw organiser spreadsheets (R2 `cire-sheets`), bulk guest PII | GDPR storage-limitation — deleted with the guest data 1 year after the final event (3 years after creation when an event's date cannot be read or the wedding has no events), and unreferenced objects reaped by a daily reconciler within one pass over the bucket, except while an operator has it stopped ([[retention]]); SOC 2 CC6 (separate D1/R2 access grant, [[access-control]]) |
| `@cire/api` vendor listings | A sole trader's name, email, phone number and words; the listing's photos, which can show people; its packages and prices; the day-by-day calendar; which profile claimed it | GDPR Art. 6(1)(f) — legit interest in a business directory; Art. 6(1)(b) — contract, once the vendor manages the listing. An admin of the owning organisation changes and deletes it in the vendor portal ([[data-map]], Vendors) |
| `@cire/api` vendor enquiries (S4) | `vendor_enquiries` linkage (`wedding_id`, `directory_vendor_id`, `status`, `quoted_minor`); `pending_body` (first-message text: on a thread, stored only until its chat opens, which waits for the listing to have an owner and for Zap to take the message; on an enquiry sent as an email, kept with the row); `shared_events`, `shared_area` and `shared_guest_count` (event days, event names, area and guest number, each only when the couple chose to send it) and `shared_names_consent_version` (which words they saw as they chose to send a name); the sender's account email address, sent to the vendor in the body and reply-to of an enquiry routed by email when it was opened (through Resend, not stored); `vendor_enquiry_sends` (which listings a wedding wrote to, and when each last had a new enquiry or an email about one, to hold the daily limits, for the wedding and across the weddings one person made and still has a seat on); `directory_vendors.lead_forward_email` (where the lead goes when an unclaimed listing has no address; nothing writes it — englishstreetventures/osn#1622); Zap c2b message bodies (server-visible personal data, routed via `@zap/api` — see [[data-map]] S4 rows) | GDPR Art. 6(1)(b) — contract (couple–vendor pre-contractual communications); Art. 6(1)(f) — legit interest in business lead routing (`lead_forward_email`) and in limiting what a vendor is sent (`vendor_enquiry_sends`). DSA Art. 30 **out of scope** (pre-contractual only; no on-platform contract concluded — see DSA section). |
| `@cire/invites` Pinterest embed | guest IP / UA / behaviour (only once the guest switches on Pinterest moodboards) | ePrivacy + GDPR — consent-gated under its own `pinterest` switch (off until allowed, separate from Google Maps), outbound link shown whenever the board is not; Pinterest subprocessor row + transfer basis TODO ([[subprocessors]]) |
| Pulse ticketing (deferred) | payment data | PCI-DSS SAQ-A via Stripe-hosted; never touches our DB |
| AI surfaces (Zap M5, Pulse discovery v2, locality query M4) | prompt + response + (potentially) chat history | EU AI Act transparency obligations; GDPR Art. 22 (no solely-automated decisions with legal effect); model-provider DPA |
| Landing | analytics cookie / pixel (if added) | ePrivacy consent banner. Today there are no analytics → compliant. Stay this way OR add a Klaro/Cookiebot-style banner. |

## "Minimum viable compliance" surface per standard

What ships in the **first** compliance push. Later rounds harden it.

### GDPR — first cut

1. Privacy notice page on `@musubi/landing` linking from every registration form.
2. `[[data-map]]` published as the Article 30 record of processing.
3. `[[subprocessors]]` published with current DPAs on file.
4. DSAR endpoints: `GET /account/export` (machine-readable JSON) and `DELETE /account` (full erasure with cross-service fan-out via ARC).
5. Retention schedule enforced ([[retention]]) — telemetry retention already tight (Cloudflare keeps Workers traces 7 d and Workers Logs 3 d on Free, 7 d from 2026-12-01); production sessions auto-expire; security events retained 12 months; a deleted account stays tombstoned for its 7-day window, and its handles stay held, as keyed hashes, for 30 days after the hard delete.
6. Lawful basis declared per processing purpose in `[[data-map]]`.
7. Breach response runbook ([[breach-response]]) with named DPO contact.
8. Cookie banner on `@musubi/landing` only if/when analytics added.

### SOC 2 — first cut (Type I readiness)

Controls inventoried and evidenced; no auditor engagement yet. The audit
target is **CC1–CC9 + Confidentiality (C1) + Availability (A1) + Privacy
(P1–P8)**. Security is mandatory; we add Confidentiality, Availability, and
Privacy because they are the criteria customers ask about.

| TSC | What we evidence today | What is missing |
|---|---|---|
| CC1 — Control Environment | GitHub branch protection, codeowners, lefthook pre-commit/pre-push, oxlint, bun fmt, type check, mandatory PR review | Formal security policy doc; HR onboarding/offboarding checklist |
| CC2 — Communication | This wiki, AGENTS.md, README.md, weekly review cadence | Public security.txt, vuln-disclosure policy |
| CC3 — Risk Assessment | Per-PR `/review-security` + `/review-performance` skills | Annual risk-assessment doc |
| CC4 — Monitoring | Cloudflare Workers traces and Workers Logs on the deployed Workers, security_events table; no metric export yet (englishstreetventures/osn#501) | Alert routing doc, on-call rotation, dashboards |
| CC5 — Control Activities | This page, the open findings in `englishstreetventures/osn-tracker` | Quarterly access review record |
| CC6 — Logical Access | Passkey-primary login, step-up tokens, ARC tokens for S2S, role-gated org admin (M3) | Prod access control matrix ([[access-control]]); least-privilege review record |
| CC7 — System Operations | OTel, structured logs, Effect tracing, /health + /ready endpoints, osn-api's `/health/coordination` round trip | Capacity planning doc, vulnerability scan cadence |
| CC8 — Change Management | Changesets per PR, branch-protected main, CI required checks | Documented release procedure, rollback runbook |
| CC9 — Risk Mitigation | Rate limiting, CORS, Origin guard, redaction deny-list, CSP | Vendor risk-assessment record per [[subprocessors]] |
| C1 — Confidentiality | E2E (Signal/PQXDH), HMAC-peppered IPs, hashed tokens, redacted logs | Encryption-at-rest doc once Supabase migration lands |
| A1 — Availability | Bun runtime, Turbo build, OTel SLOs (planned), post-deploy smoke check with automatic rollback, fail-closed rate limiter | Backup + DR plan ([[backup-dr]]); RTO/RPO declared |
| P1–P8 — Privacy | This compliance directory, [[data-map]], [[dsar]] (self-service export and erasure shipped; the request log and the email channel planned) | Privacy notice published; consent records persisted |

### CCPA — first cut

The CCPA surface piggybacks on GDPR DSAR. Deltas:

- "Do Not Sell or Share My Personal Information" link on the landing page (we do not sell, but the link is mandatory if processing covered residents).
- "Limit the Use of My Sensitive Personal Information" if we ever process SPI for inference.
- Verifiable consumer requests: 45-day response window (vs GDPR 30).
- Authorised-agent flow.
- Children-under-16 opt-in (not opt-out) for sale / share — covered by COPPA gate.

### DSA — first cut

DSA applies to "hosting services" (we host UGC) and "online platforms"
(we connect users). Tier-2 obligations attach at >50 employees / €10M
turnover; we are below those thresholds today, so the **micro / SME
exemption** lifts most transparency-reporting and risk-assessment burdens.
Even in the exempt tier the following remain mandatory:

- Single point of contact (Art. 11 — provider) and electronic point of contact (Art. 12 — recipients of the service).
- Terms of Service that are clear, in plain language, listing content moderation rules, recourse, algorithmic ranking criteria.
- Notice-and-action mechanism (Art. 16) — anyone can flag illegal content with the prescribed minimum information.
- Statement of reasons (Art. 17) for every restriction (post removal, account suspension, demotion).
- Trader traceability (Art. 30) — when a trader (verified org under Zap M3) deals with consumers via the platform, we collect + verify their identity.
- **DSA Art. 30 — Vendors S4 (cire enquiries): out of scope.** The cire vendor-enquiry flow is **pre-contractual** only: a couple sends an enquiry, the vendor replies with a quote. No distance contract is concluded on-platform (no booking, no payment, no acceptance flow). Art. 30 trader-traceability obligations therefore do **not** attach to this surface. If a future "book / accept" slice allows a couple to formally accept a quote and conclude a service contract on-platform, Art. 30 will be triggered at that point and this entry must be revisited.
- Internal complaint-handling (Art. 20) — appeal against moderation decisions.
- Crisis response, recommender transparency, etc. — only Tier-3 (>45M EU users / VLOP). Far out.

### COPPA — first cut

We do not knowingly collect data from children under 13. The first cut is
a **hard age gate at registration** (`under_13 → 400`) and a written
take-down procedure for any reported violating account. This is the
"actual knowledge" defence. We defer parental-consent flows
indefinitely — the platform is not designed for under-13 users.

### EAA — first cut

WCAG 2.1 AA across `@pulse/web`, `@musubi/social`, `@zap/app` (when shipped),
and `@musubi/landing`. We audit it with:

- `@axe-core/playwright` in CI on the four apps.
- Solid-aware accessibility lint rule in `oxlintrc.json` (`jsx-a11y` already enabled).
- Manual screen-reader pass before each public release.
- Captioning / transcripts for any video content (Pulse promo / landing).

## Mapping standards → systems

| System page | GDPR | SOC 2 | CCPA | DSA | COPPA | EAA |
|---|---|---|---|---|---|---|
| [[identity-model]] | ✓ | CC6 | ✓ | — | gate | — |
| [[passkey-primary]] | Art. 32 | CC6 | — | — | — | — |
| [[sessions]] | Art. 5(1)(c), Art. 32 | CC6, CC7 | — | — | — | — |
| [[step-up]] | Art. 32 | CC6 | — | — | — | — |
| [[recovery-codes]] | Art. 32 | CC6 | — | — | — | — |
| [[arc-tokens]] | Art. 32 | CC6 | — | — | — | — |
| [[rate-limiting]] | Art. 32 | CC7 | — | — | — | — |
| [[email]] | Art. 28, Art. 44 (Cloudflare US transfer) | CC9 | ✓ | — | — | — |
| [[event-access]] | Art. 5(1)(f) | CC6 | — | DSA Art. 16 (event reports) | — | — |
| [[social-graph]] | Art. 5(1)(c) | — | ✓ | — | — | — |
| [[shared/observability/overview]] | Art. 5(1)(c), Art. 32 | CC4, CC7 | — | — | — | — |
| [[cire-auth]] | Art. 6, Art. 9 (dietary), Art. 32 | CC6 | ✓ | — | household-mediated (session-restored) | WCAG |
| [[cire]] | Art. 5(1)(e) (retention), Art. 28 (processor) | CC6, CC9 | ✓ | — | — | WCAG |
