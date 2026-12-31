---
title: Email Transport (transactional auth emails)
aliases:
  - email
  - email service
  - outbound email
  - cloudflare email
tags:
  - systems
  - auth
  - email
  - resend
  - cloudflare
  - observability
status: current
related:
  - "[[change-notices]]"
  - "[[cire-rsvp-changes]]"
  - "[[identity-model]]"
  - "[[step-up]]"
  - "[[passkey-primary]]"
  - "[[recovery-codes]]"
  - "[[shared/observability/overview]]"
  - "[[support]]"
packages:
  - "@shared/email"
  - "@osn/api"
  - "@cire/api"
  - "@musubi/support"
last-reviewed: 2026-12-31
---

# Email Transport

OSN's transactional-email surface. Dispatches OTP codes (registration,
step-up, email-change) and security-event notifications (recovery codes,
passkeys, TOTP, cross-device sign-in, account recovery, email change) to
users, and the change notice that tells every account holder a privacy
notice or the terms are changing ([[change-notices]]). No marketing mail, no
product updates.

## Architecture

```
  ┌──────────────────────┐        ┌──────────────────────┐        ┌────────────────────────┐
  │ @osn/api services    │        │  @shared/email       │        │ Resend HTTP API        │
  │ services/auth/:      │ calls  │  EmailService (Tag)  │ Bearer │  POST /emails          │
  │  beginRegistration   ├───────▶│  ResendEmailLive     ├───────▶│                        │
  │  beginStepUpEmail    │ Effect │  CloudflareEmailLive │  JSON  │  (or Cloudflare Email   │
  │  beginEmailChange    │        │  LogEmailLive (dev)  │        │   Service REST API as   │
  │  notifyRecovery      │        │                      │        │   legacy fallback)      │
  │  notifyPasskey*      │        │  renderTemplate()    │        │  DKIM-signs via         │
  │                      │        │                      │        │  verified sender domain │
  └──────────────────────┘        └──────────────────────┘        └────────────────────────┘
```

The **live transport is Resend** — a single bearer-authed HTTPS POST to
`https://api.resend.com/emails` (locally, optionally to a Resend emulator: see
[[#Local emulation]]). Resend works on workerd over plain HTTP
(no paid Workers plan required), so we prefer it over the Cloudflare
Email Service transport. The Cloudflare transport
(`https://api.cloudflare.com/client/v4/accounts/{id}/email/sending/send`)
stays as a legacy fallback. Both render the **same** templates
in-process and DKIM-sign via the verified sender domain
(`musubi.social` for osn-api) — no intermediate Worker, no ARC tokens.

## Packages

- **`@shared/email`** — the Effect service + template renderers + both
  transport Layers. Imported by any OSN service that needs to send mail.

## Contract

### Call site (inside `@osn/api`)

```ts
import { EmailService } from "@shared/email";

const email = yield* EmailService;
yield* email.send({
  template: "link-registration",
  to: normalisedEmail,
  data: { url, ttlMinutes: otpTtl / 60, instanceName: config.instanceName, handle },
});
```

These are the account emails osn-api sends. Each names the identity instance
it comes from, and takes that name as `instanceName` in its data: osn-api fills
it from `AuthConfig.instanceName`, set in `osn/api/src/build-deps.ts`, and
`@shared/email` names no product of its own. Most security notices go through
`notifySecurityEventByAccountId`, which mails the account's current address, or
`notifySecurityEventTo`, which mails an address its caller names. Both add
`instanceName` themselves, so their callers pass only the rest of the data.

| Template                 | Data shape                          | Call site |
|--------------------------|-------------------------------------|-----------|
| `link-recovery`          | `{ url, ttlMinutes, instanceName, device }` | `beginEmailRecovery`, `resendEmailRecovery` — see [[email-links]] |
| `link-registration`      | `{ url, ttlMinutes, instanceName, handle }` | `beginRegistration`, `resendRegistration` — see [[email-links]] |
| `link-step-up`           | `{ url, ttlMinutes, instanceName, action, device }` | `beginStepUpEmail`, `resendStepUpEmail` — see [[email-links]] |
| `link-email-change`      | `{ url, ttlMinutes, instanceName }` | `beginEmailChange`, `resendEmailChange` — see [[email-links]] |
| `recovery-generated`     | `{ instanceName }`                  | `notifyRecovery("recovery_code_generate")` |
| `recovery-consumed`      | `{ instanceName }`                  | `notifyRecovery("recovery_code_consume")` |
| `recovery-used`          | `{ disownUrl, instanceName }`       | `completeRecoveryFactor` (emailed link + TOTP) |
| `passkey-added`          | `{ instanceName }`                  | `notifyPasskeyRegisteredByAccountId` |
| `passkey-removed`        | `{ instanceName }`                  | `notifyPasskeyDeletedByAccountId` |
| `totp-enrolled`          | `{ instanceName }`                  | `completeTotpEnrollment` |
| `totp-disabled`          | `{ instanceName }`                  | `disableTotp` |
| `cross-device-login`     | `{ instanceName }`                  | `notifyCrossDeviceLoginByAccountId` |
| `email-changed`          | `{ newEmail, instanceName }` — the renderer masks the address (`a•••@example.com`) and keeps it out of the subject | `completeEmailChange`, through `notifySecurityEventTo`, to the address the change replaced |
| `account-deletion-scheduled` | `{ instanceName, deletesAt, appUrl, deleteEverything, plan: [{ label, outcome, keptUntil }] }` | `DELETE /account` on a new schedule, through `notifySecurityEventTo` to the address the route read with the profile — see [[account-deletion#Emails]] |
| `account-deletion-cancelled` | `{ instanceName, appUrl }` | `POST /account/restore` when it cancels, through `notifySecurityEventTo`, the same way |
| `account-deleted` | `{ instanceName, handles, handlesHeldUntil, kept: [{ app, what, erasedOn, requestUrl }], organisations: [{ handle, newOwnerHandle }] }` — names each organisation by handle only | the hard-delete sweep, once its batch removed the account, to the address it had |
| `organisation-ownership-received` | `{ instanceName, organisationHandle, declineUrl, declineUntil, cause }` — names the organisation by handle only | the hard-delete sweep for each organisation passed on, and `POST /organisations/:handle/decline-ownership` for the next owner |
| `organisation-invite` | `{ instanceName, organisationHandle, invitedHandle, inviterHandle, role, joinUrl, expiresAt }` — handles only, never the organisation's free-text name | `POST /organisations/:handle/invites/:profileHandle`, to the invited profile's account; at most 100 a day per sending account with `organisation-ownership-offer` (`orgInviteEmail`, [[rate-limiting]]) — see [[identity-model#Organisation Invites]] |
| `organisation-ownership-offer` | `{ instanceName, organisationHandle, offeredHandle, ownerHandle, acceptUrl, expiresAt }` — handles only | `POST /organisations/:handle/ownership-offer/:profileHandle`, to the offered member's account; same daily budget |
| `account-data-link` | `{ instanceName, url }` — a link to the download page, never the data | `POST /account/data-link` |
| `change-notice` | `{ instanceName, document, changes, takesEffect, url }` — the page that changes, what changes, the UTC day it takes effect, the page's link; the same message for every recipient; no unsubscribe link or header | the operator's change-notice run, `POST /internal/change-notices/:noticeId/send`, through `sendKeyedBatch` — see [[change-notices]] |

An email names an organisation by its handle alone, never its free-text name: any of its admins can rewrite the name, and a mail client turns a URL in it into a link.

cire-api sends from the same catalogue:

| Template | Data shape | Call site |
|---|---|---|
| `enquiry-new`, `enquiry-reply`, `enquiry-quote` | `EnquiryNewData` / `EnquiryReplyData` / `EnquiryQuoteData` | the vendor-enquiry service, and for `enquiry-new` also the claim-review sweep. No route gives `enquiry-reply` or `enquiry-quote` an address, so neither is sent. When each goes and where it links: [[cire-vendors#The emails]] |
| `vendor-claim-invite` | `{ claimUrl, noticeUrl, contactEmail }` | the vendor directory's claim invite. It shows nothing an organiser typed, and the invites a day are limited: [[cire-vendors#How many invites go in a day]] |
| `registry-gift-summary` | `RegistryGiftSummaryData` — counts, a total per currency and each money gift's amount and day, already formatted by cire; no names | the retention sweep, as it deletes a wedding's guest data |
| `rsvp-change-digest` | `{ weddingName, households, counts, rsvpUrl }` — counts per kind of change, no guest name | the daily RSVP digest cron — see [[cire-rsvp-changes]] |
| `wedding-owner-change` | `WeddingOwnerChangeData` — wedding name, who acted, whose seat changed, the change (`added`, `promoted`, `removed`, `demoted`), the new role, which copy this is (`subject`, `actor`, `owner`) | a change of owner, to the actor and every other owner, and for a removal or demotion to the person affected — see [[cire-auth]] |
| `wedding-delete-started` | `WeddingDeleteStartedData` — wedding name, who deleted it, the restore deadline, which copy this is (`actor`, `owner`) | an owner deleting a wedding, to every owner — see [[cire-auth]] |
| `registry-payout-retired` | `RegistryPayoutRetiredData` — wedding name, who acted, whom the holder asked to connect the next account or whose account was replaced, the reason (`handed_over`, `disconnected`, `replaced`, `holder_absent`), which copy this is (`actor`, `named`, `holder`, `owner`), the link to the registry's Settings tab, which holds Money gifts; no account detail | an owner retiring the wedding's Stripe account, to every owner but one the actor seated in the last day (the replaced holder always) — see [[cire-registry#Retiring an account]] |
| `registry-payout-holder-erased` | `RegistryPayoutHolderErasedData` — wedding name and the link to the registry's Settings tab, which holds Money gifts; no name and no account detail | an account deletion's erasure taking the seat of the owner who connected a live wedding's Stripe account, to every remaining owner once — see [[account-deletion#What each app does]] |
| `guest-address-confirmation` | `{ weddingName, unsubscribeUrl, privacyNoticeUrl, hostAdded, confirmUrl }` — the guest frame plus the confirm link; the name is shown only when it is a plain name ([[cire-guest-comms#The wedding's name in an email to an unchecked address]]) | `guestCommsService.send`, in place of the email, to an address that was unsubscribed from the wedding — see [[cire-guest-comms#Confirmation]] |
| `guest-address-saved` | `{ weddingName, unsubscribeUrl, privacyNoticeUrl, hostAdded, invitationUrl }` — the guest frame plus a link to the wedding's invitation page, or none; the name is shown only when it is a plain name; no guest, household or code | `guestCommsService.send`, after a guest saves an address on their invitation — see [[cire-guest-comms#When a guest saves their own address]] |
| `guest-mail-failing` | `{ env, reason }` — why Resend refused guest email; no guest and no wedding | cire-api, to the operator address in `CIRE_OPS_EMAIL`, through Cloudflare and not Resend — [[#The operator's alert through Cloudflare]] |
| `upgrade-refund` | `UpgradeRefundData` — wedding name, the tier, the amount refunded (formatted by cire), cire's contact address, the portal link; no reason and no name | an upgrade payment cire could not grant, refunded, to every owner once after Stripe accepts the refund — see [[cire-upgrades]] |
| `vendor-claim-review-pending` | `{ pending, oldestWaitingDays, env }` — counts only, no listing or claimant | the daily cron, to the operator address in `CIRE_OPS_EMAIL` — see [[cire-vendors]] |
| `r2-reconcile-alert` | `R2ReconcileAlertData` — one of `held` (bucket name, both row counts, runs held and left), `released`, `stopped` (bucket name, days stopped) or `disabled`, plus the tier; counts and commands only, no object key or guest data | the daily cron's R2 orphan reconcilers, to the operator address in `CIRE_OPS_EMAIL` — see [[backup-dr]] |

`link-recovery` is sent from an **unauthenticated** endpoint, which shapes its
copy: anyone who knows the address can cause it to arrive (within the limits in
[[email-links]] §Recovery), so it reads as something a stranger may have
triggered, names the device that asked (`device`, a coarse label such as
"Chrome on macOS") so the reader can tell their own request from another, says
how to turn it down and that ignoring it is safe, and names no handle or
display name — the address is the only thing the sender proved they know.

`recovery-used` is the loudest notice in the catalogue: every session on the
account has just been revoked and somebody who is not holding a passkey is
signed in. It deliberately does not say *which* factor was used, so a mailbox an
attacker is reading discloses nothing about the account's other factors.

Adding a template requires three edits in the same PR:
`shared/email/src/templates/index.ts` (union + data map + dispatcher),
a renderer file under `shared/email/src/templates/`, and a branch in
`renderTemplate()`. The compile-time exhaustive-switch check fails
otherwise.

### How a message looks

Each template draws its own HTML in inline styles, inside the same `wrap`
frame: the system font stack, `#0a0a0a` ink, 480px wide. Every document says
`<html lang="en">`. `emailFrame`, which the guest and organisation-invite
templates draw that frame through, also breaks a long name or link inside it. A
message that asks
the reader to open one link draws it as a button, and every button is the same
one: `display:inline-block;padding:12px 24px;background:#0a0a0a;color:#fff;text-decoration:none;border-radius:6px`,
at the text's own weight. Every template draws it through `emailButton`
([`templates/button.ts`](../../shared/email/src/templates/button.ts)), and
`tests/templates.test.ts` fails on a button drawn any other way. The link also
appears as text under the button, in `#666`, for a client that drops the
button's styles. The button and the page the link opens use one
verb: `link-registration` says "Confirm" in its subject, its heading and its
button, as [[email-links]]'s page does.

### Resend API wire format (live transport)

```
POST https://api.resend.com/emails
Authorization: Bearer <RESEND_API_KEY>
Content-Type: application/json
{
  "from":    "Musubi <hello@musubi.social>",
  "to":      ["user@example.com"],
  "subject": "Confirm your Musubi email",
  "html":    "...",
  "text":    "...",
  "headers": { "List-Unsubscribe": "<https://…>" }
}
```

`headers` is present only when the template returns some, and `"reply_to":
"couple@example.com"` only when the send names `replyTo`.

### Cloudflare Email API wire format (legacy fallback)

```
POST https://api.cloudflare.com/client/v4/accounts/{account_id}/email/sending/send
Authorization: Bearer <CLOUDFLARE_EMAIL_API_TOKEN>
Content-Type: application/json
{
  "to":      { "address": "user@example.com" },
  "from":    { "address": "hello@musubi.social", "name": "Musubi" },
  "subject": "Confirm your Musubi email",
  "text":    "...",
  "html":    "..."
}
```

`from.name` is present only when the configured sender has a display name, and
`reply_to`, a plain address string, only when the send names `replyTo`. An
address object takes `address` and an optional `name`; the Workers binding's
`email` key is not part of the REST body. The shape is checked against
Cloudflare's [REST API page](https://developers.cloudflare.com/email-service/api/send-emails/rest-api/)
and its [named-address rules](https://developers.cloudflare.com/email-service/examples/email-sending/recipients/)
only, not against a live send: a deployment that falls back to this transport
sends one test message first.

## Transports

`@shared/email` exposes four Layers + the `EmailService` Tag:

- `makeResendEmailLive(config)` — **preferred** real dispatch. POSTs to
  Resend's HTTP API (`https://api.resend.com/emails`) with `fetch`, which
  Cloudflare traces on a Worker. Same render path,
  metrics, and failure reasons as the Cloudflare transport: a 429 fails as
  `rate_limited`, any other non-2xx as `dispatch_failed`, a rejected fetch as
  `api_unreachable`. Unlike it, the Resend transport logs every failure
  ([[#Observability]]). Neither sets a timeout; a caller that must not wait
  wraps the send in one, and the Resend transport aborts its request when that
  timeout fires. The abort ends the wait and frees the connection; a request
  Resend has already received may still be delivered. To read a
  refusal's error code it reads at most 4096 bytes of the body, for at most
  2 seconds, and none of a body that declares more. The
  `RESEND_API_KEY` is placed only in the `Authorization` header — never in
  a URL, span/metric attribute, or `EmailError.cause`. `config.apiUrl`
  swaps `https://api.resend.com` for a local emulator's origin; anything but
  a loopback origin makes `makeResendEmailLive` throw. A loopback origin is
  `localhost`, `127.0.0.1` or `[::1]` over http or https, or a `*.localhost`
  name over https only, with no credentials, path, query or fragment.
  `resendApiUrlProblem` is that check, exported for callers that want the
  reason instead of a throw.
- `makeCloudflareEmailLive(config)` — legacy real dispatch. POSTs directly
  to Cloudflare's Email Sending REST API with `fetch`, which Cloudflare
  traces on a Worker. It reads `config.fromAddress` when the layer is built
  and throws on a malformed one, so a bad sender stops the boot, never a send.
  It takes a bare address (`hello@musubi.social`), an address in angle
  brackets, or a display name before one: unquoted
  (`Musubi (dev) <dev@musubi.social>`), holding none of `" < > [ ] : ; @ \ ,`,
  or quoted (`"Musubi, Inc." <hello@musubi.social>`), with `\"` for a quote.
  It refuses any control, format or line-separator character, an address
  longer than 254 characters and a local part longer than 64.
  `cloudflareSenderProblem` is that check, exported for callers that want the
  reason instead of a throw; no message repeats the value.
- `EmailService.sendBatch` (optional) — several emails in as few provider
  calls as the transport allows. Resend implements it as `POST
  https://api.resend.com/emails/batch`, up to 100 emails per call, all or
  nothing; the other transports leave it out and callers loop over `send`.
  cire's RSVP digest uses it so a cron run mails up to 100 organisers for one
  outbound request ([[cire-rsvp-changes]]).
- `EmailService.sendKeyedBatch` (optional) — one batch of at most 100 in one
  call, under an idempotency key, in permissive validation. Resend implements
  it as `POST /emails/batch` with `Idempotency-Key` and `x-batch-validation:
  permissive`: it sends nothing twice under one key for 24 hours, queues the
  valid emails and lists the ones it refused by index in `errors`. It answers
  `{ accepted, refused, refusedIndexes }`, the last the refused emails'
  positions in the batch, sorted; more than 100 fails before any request. The
  other transports leave it out. The change-notice run and cire's guest comms
  use it ([[change-notices]], [[cire-guest-comms]]).
- **Refusals.** When Resend answered, `EmailError` carries `status` and, when
  the body named one in lower case, Resend's error name as `providerError`
  (`invalid_idempotent_request`, `daily_quota_exceeded`, …). Neither ever holds
  an address, message text or key.
- **Headers.** A renderer may return `headers` beside the subject and bodies;
  the Resend transport sends them on `send` and `sendBatch`, and the
  Cloudflare and log transports drop them. The RSVP digest uses this for
  `List-Unsubscribe` / `List-Unsubscribe-Post`. A renderer strips line breaks
  from any value it puts there.
- **Subject.** `renderTemplate` passes every subject through `singleLine`
  (`shared/email/src/templates/single-line.ts`). It deletes the characters that change
  the order text is drawn in or take up no room (direction marks, zero-width
  spaces, soft hyphens), turns a run of line breaks and control characters into
  one space, and trims the ends. The zero-width joiner and non-joiner stay. So
  a renderer puts a wedding's, vendor's or person's name in its subject as it
  comes, and cleans no subject itself. cire-api stores a wedding's name cleaned
  by the same function (`cire/api/src/schemas/wedding-name.ts`), when a wedding
  is made and in its settings.
- **Reply-to.** `SendEmailInput.replyTo` names the address a recipient's
  Reply goes to. Resend and Cloudflare send it as `reply_to`, and the log
  transport records it. It must be one bare address: a value with no `@`, a
  second `@`, whitespace, a control or format character, a comma, `;`, `<`,
  `>` or `"` fails `render_failed` before any request (`replyToProblem` in
  [`service.ts`](../../shared/email/src/service.ts)). cire's email-only
  enquiry sets it to the couple's address ([[cire-vendor-billing#The vendor gate]]).
- `makeLogEmailLive()` — dev + test. Renders the template in-process,
  records the payload into an in-memory ring buffer (exposed via
  `recorded()`), emits a single `Effect.logDebug` line with `template`
  + `subject` + `to` — **never** the OTP code. Tests that need to
  assert on captured content read the recorder directly. **Dev/test
  ONLY** — the ring buffer grows unbounded, so it never runs in
  production.
- `makeNoopEmailLive()` — degraded-mode production transport. Renders
  the template (so template bugs still surface as `render_failed`) but
  **DISCARDS** every send — no ring buffer, no network call. Emits one
  redacted `Effect.logWarning` line `email suppressed (degraded mode):
  <template>` containing **only** the bounded `template` literal — never
  the recipient address or OTP code. osn-api selects it only through the
  explicit `OSN_EMAIL_OPTIONAL` opt-in (below), so a non-local deploy can
  run WITHOUT a real email provider instead of failing closed. cire-api's
  Worker selects it on any tier but a local run when it has no Resend
  transport, since cire's mail is fail-soft (`workerEmailLayer` in
  [`cire/api/src/lib/resend-email.ts`](../../cire/api/src/lib/resend-email.ts)). **With Resend
  configured this opt-in is no longer needed** — a future Resend outage
  then fails closed like any normal misconfig.

> Dev-only OTP visibility: the email transport never logs the code, but
> `osn/api`'s auth service has a **separate** `logDevOtp` helper that emits a
> `[dev-otp] <purpose> code=…` debug line for the step-up, recovery and
> email-change flows, and `logDevLink`, which emits `[dev-link] registration
> <url>` with the sign-up link. Both are gated strictly on `OSN_ENV` being
> unset or `"local"` (return `Effect.void` otherwise), so no code or link is
> ever logged in staging/production. This makes the emailed dev flows testable
> without a real inbox. See `osn/api/src/services/auth/helpers.ts`.
>
> **Fixed 2026-07-30:** the line used to interpolate the **recipient
> address** too. A free-text message is not annotation-shaped, so the
> key-based deny-list in `@shared/observability` never saw it — the env gate
> was the only thing between an OTP recipient and the log sink, and the
> deny-list's own guidance is that it is the second line of defence, not the
> first. The address is dropped rather than annotated, and the `to` parameter
> is gone from the signature so it cannot be reintroduced by accident.

Selection lives in `osn/api/src/lib/email-layer.ts` (`selectEmailLayer`,
shared by the Bun `local.ts` and the Workers `index.ts` entries), in
priority order:

1. `RESEND_API_KEY` present in a non-local env → `ResendEmailLive`
   (**preferred**; wins over Cloudflare creds and the opt-in). Locally the
   recorder is still preferred so dev/test never make a live API call —
   unless `RESEND_API_URL` is set too, which sends to that local emulator
   ([[#Local emulation]]). `RESEND_API_URL` in a non-local env **throws** at
   startup, whatever its value.
2. `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_EMAIL_API_TOKEN` present →
   `CloudflareEmailLive` (legacy fallback; creds win over the opt-in).
3. Local env (`OSN_ENV` unset/`"local"`) → `LogEmailLive` recorder.
4. Non-local, no real provider, **`OSN_EMAIL_OPTIONAL` truthy** →
   `NoopEmailLive` (degraded boot; loud startup warning naming the mail
   classes that will not be delivered).
5. Non-local, no real provider, opt-in **unset** → **throws** at startup
   (fail-closed default; surfaced as a `503 Worker misconfigured` at the
   Workers edge).

`OSN_EMAIL_OPTIONAL` is a non-secret boolean `[vars]` entry (truthy =
`true`/`1`/`yes`/`on`). It is the *only* way to suppress the non-local
email requirement, so degradation is always explicit and observable —
never silent. It is **not set in any tier's `wrangler.toml`**: `RESEND_API_KEY` is
set on the production osn-api Worker, and the opt-in was removed from
`osn/api/wrangler.toml` in #160 once delivery was confirmed, so email is
required and fails closed again. The escape valve stays in the code for a
future degraded deploy. See [[production-deploy]] §1.1 for the Resend
setup steps.

> **Email is live via Resend** — confirmed delivering from
> `hello@cireweddings.com` on 2026-06-18; the production release after
> 2026-11-24 moves osn-api to `Musubi <hello@musubi.social>`, and a code sent to a
> test inbox then confirms the From line, SPF and DKIM
> (englishstreetventures/osn#1548). `RESEND_API_KEY` on the
> deployed osn-api Worker (`id.musubi.social` since the 2026-07-27 identity
> move — [[musubi-identity-migration]]) carries the full
> transactional surface: step-up and email-change links
> (`link-step-up`, `link-email-change`), and security-notice emails (every security notice in the template table
> above) are all delivered again. This **supersedes** the
> earlier degraded-mode note. Direct consequence for **cire**: organiser
> step-up can use the **OTP factor** again (the emailed step-up link now
> arrives), though **passkey step-up remains preferred** — `StepUpDialog`'s
> `passkeyOnly` flag and the `PasskeysView` Security panel (#155) are the
> primary UX. Cire **guests** are unaffected — their auth is the opaque
> claim-code session ([[cire-auth]]), which never touches email. See
> [[passkey-primary]], [[cire-auth]].

## Configuration

Environment variables for `@osn/api`:

| Variable | Required | Description |
|---|---|---|
| `RESEND_API_KEY` | non-local (preferred) | Resend API key (bearer). Selects `ResendEmailLive`; wins over the Cloudflare vars. `wrangler secret put RESEND_API_KEY`. |
| `CLOUDFLARE_ACCOUNT_ID` | optional / legacy | Cloudflare account ID (fallback transport) |
| `CLOUDFLARE_EMAIL_API_TOKEN` | optional / legacy | API token with the `Email Sending Write` permission (fallback transport) |
| `OSN_EMAIL_FROM` | optional | Verified sender: a bare address or `Name <address>` (default: `noreply@osn.local`; dev: `Musubi (dev) <dev@musubi.social>`; prod: `Musubi <hello@musubi.social>`). Resend gets it as written. When osn-api selects the Cloudflare fallback, a malformed value throws `OSN_EMAIL_FROM must be …` at boot and the Worker answers every request `503 Worker misconfigured`. |
| `RESEND_API_URL` | local only | Origin of a local Resend emulator, e.g. `http://localhost:4008`. Unset ⇒ `https://api.resend.com`. Loopback origins only (a `*.localhost` name needs https). **Never set in a deployed tier**: osn-api refuses to boot with it, the production deploy refuses to run while it exists as a secret, and a test fails if `wrangler.toml` sets it. |

cire-api reads `RESEND_API_KEY` and `RESEND_API_URL` under the same names and
rules (`cire/api/src/lib/resend-email.ts`), but fail-soft, as all its email is:
a refused override leaves no Resend transport and logs `email disabled: Resend
misconfigured` with the reason, and the Worker keeps serving. Its production
deploy refuses to run while `RESEND_API_URL` exists as a secret. It sends from
`hello@cireweddings.com`, and on the dev tier from `dev@cireweddings.com`
(`resendEmailConfig`, by `OSN_ENV`). Dev's cire-api requires the key, the same one
as dev's osn-api; production's takes it as optional
([[infrastructure-as-code#Secrets]]).

On a deployed tier that key sends guest email ([[cire-guest-comms]]) and nothing
else. Every other cire-api email, to a vendor, an owner or the operator, in the app and
in the scheduled runs, goes only where the variable `CIRE_OTHER_EMAIL_ENABLED` is
`true` as well (`otherEmailConfig`), which no tier sets. Off a deployed tier the
variable does nothing.

> **Dev and production both send from `musubi.social`, each from its own address.**
> Production sends `Musubi <hello@musubi.social>`; the dev tier sends
> `Musubi (dev) <dev@musubi.social>`. Resend refuses to send from a domain it
> cannot authenticate, so both work only while `musubi.social` stays verified in
> Resend. A failed send takes **OTP step-up** with it, which is the way back into
> an account after a recovery-code login. See [[musubi-identity-migration]].
>
> The split keeps a dev test email from reading as a real one, and spam
> complaints and bounces about dev mail stay off production's address. It needs
> no extra Resend setup, since Resend verifies a whole domain.

Before you deploy (Resend — the live path):

1. Resend dashboard → **Domains → Add Domain** → the sender's domain
   (`musubi.social` for osn-api). Add
   the SPF/DKIM/return-path DNS records Resend displays into the Cloudflare
   DNS zone (the zone is in-account, so this is quick). Wait for
   verification.
2. Create a Resend API key (Sending access).
3. `wrangler secret put RESEND_API_KEY --env production` on osn-api, and set
   `OSN_EMAIL_FROM: "Musubi <hello@musubi.social>"` in `musubiProductionApis`
   (`musubi/infra/src/declaration.ts`) and its mirror in `osn/api/wrangler.toml`
   `[env.production.vars]`, which the `PA1` parity test holds equal.
4. Once you have confirmed delivery, remove `OSN_EMAIL_OPTIONAL` so email is
   required/fail-closed again. Done for production in #160. See
   [[production-deploy]] §1.1.

The Cloudflare Email Service path remains available as a fallback (onboard
the sender domain in Cloudflare Email Sending, create an API token with the
`Email Sending Write` permission, set the `CLOUDFLARE_*` vars) but is not the
live transport. It sends `OSN_EMAIL_FROM` with its display name, in the forms
[[#Transports]] lists.

### The operator's alert through Cloudflare

When Resend refuses guest email, cire-api tells the operator through Cloudflare's
email service, since every other alert goes through Resend
([[cire-guest-comms#The operator's alert]]). It uses a `send_email` binding,
`OPS_EMAIL`, whose one allowed sender is `CIRE_OPS_EMAIL_FROM`:
`hello@cireweddings.com` on production and `hello@cire.<DEV_DOMAIN>` on dev. Both are
declared in `cire/infra/src/declaration.ts` (production's again in
`cire/api/wrangler.toml`). The address it goes to is the `CIRE_OPS_EMAIL` secret,
optional on both tiers.

A deploy needs none of this set up: Cloudflare does not check at deploy that the
sender's domain is onboarded
([send bindings](https://developers.cloudflare.com/email-service/configuration/send-bindings/)).
Until it is, the log line `guest email is failing` is the only signal, with a second
one that holds Cloudflare's error code, and the hourly run tries the alert again. The
domain's DNS must be on Cloudflare. To set it up, once in each Cloudflare account:

1. Onboard the sender's domain to Cloudflare Email Sending
   ([domains](https://developers.cloudflare.com/email-service/configuration/domains/)):
   `bunx wrangler email sending enable cireweddings.com`, and on dev
   `cire.<DEV_DOMAIN>`, which counts as a domain of its own
   ([subdomains](https://developers.cloudflare.com/email-service/configuration/subdomains/)).
   It adds MX and SPF records on `cf-bounce.<domain>`, a DKIM record on
   `cf-bounce._domainkey.<domain>`, and a DMARC record of `p=reject` only where
   `_dmarc.<domain>` holds none. Resend's own records stay.
2. On dev, verify the operator's address as a destination address in that account
   ([destination addresses](https://developers.cloudflare.com/email-service/configuration/destination-addresses/)):
   Workers Free sends to no other. Run
   `bunx wrangler email routing addresses create <address>`, then open the link in the
   email that comes. Production is on Workers Paid, which sends to any address
   ([limits](https://developers.cloudflare.com/email-service/platform/limits/)).
3. Set `CIRE_OPS_EMAIL`: production with `wrangler secret put`
   ([[production-deploy#5.9 Setting a production secret 🔑]]), dev as a secret of the
   `dev` GitHub Environment, which the next Deploy run uploads.

## Local emulation

Locally, mail can go through the real Resend code path to an emulator you can
read, instead of the in-memory recorder: the Resend service in
[`emulate`](https://github.com/vercel-labs/emulate). It implements
`POST /emails` and `POST /emails/batch` and checks no API key.

1. Start it. It needs Node 24 or later and runs as its own process, not as a
   workspace dependency:

   ```bash
   npx emulate@0.12.1 --service resend --port 4008
   ```

   Keep `--port`: emulate numbers ports from 4000 in the order of the services
   it runs, so `--service resend` alone takes 4000, which is osn-api's port.
2. Give the API both values. The key can be any non-empty string.

   ```bash
   RESEND_API_KEY=re_local
   RESEND_API_URL=http://localhost:4008
   ```

   | API, run as | File |
   |---|---|
   | osn-api, `bun run dev` or `dev:app` | `osn/api/.env` |
   | cire-api, `bun run dev` or `dev:app` | `cire/api/.env` |

   Shell variables do not reach the API under `bun run dev`: turbo hands each
   task only the variables `turbo.json` passes through
   ([[devloop-urls#Running without the proxy]]). Bun reads the package's own
   `.env`; both files are gitignored.
3. Send something, and read it at `http://localhost:4008/inbox`. In osn-api, a
   registration (`POST /register/begin`) sends its link. Every cire mail needs a
   signed-in organiser or osn-api's account lookups, so cire needs the whole
   local stack running.

Without `RESEND_API_URL`, local osn-api and cire's Bun dev server keep the
in-memory recorder even when a key is set.

## Security notes

- **Resend API key**: a bearer secret. Placed only in the `Authorization`
  header — never in the URL, span/metric attributes, or `EmailError.cause`.
  The endpoint comes from deployment config, never from request input (no
  SSRF surface): `https://api.resend.com`, or locally an emulator's origin.
  `resendApiUrlProblem` refuses any override that is not a loopback origin,
  and both Workers refuse an override in a deployed tier, so the key and the
  mail never go to another host. A `*.localhost` name must use https: a
  resolver decides where that name goes, and only the certificate check stops
  a wrong answer from receiving the key. The deny-list in `@shared/observability`
  carries `apiKey` and `apiToken`, so a logged transport config shows neither.
  `cireweddings.com` carries Resend's SPF and DKIM records and a DMARC policy.
  `musubi.social` carries Resend's DKIM record (`resend._domainkey`), a `send`
  return path, and a report-only DMARC record (`p=none`).

  *Checked 2026-11-24 — `dig +short TXT resend._domainkey.musubi.social`, `dig +short MX send.musubi.social`, `dig +short TXT _dmarc.musubi.social`*
- **Cloudflare token (legacy)**: Cloudflare's own API token (scoped to
  the `Email Sending Write` permission only). SPF/DKIM/DMARC auto-configured by Cloudflare.
- **OTP bodies**: the rendered `text` / `html` contains the OTP digit
  string. The service layer only logs `template`, `subject`, `to` —
  never the rendered body, never `data`. The redaction deny-list
  backstops accidental annotations of the `accessToken` / `cookie` /
  `email` keys, but the primary protection is the call-site contract.
- **Phishing resistance**: email-change uses the "somebody asked for
  this on your account" framing so a misdirected message is
  clearly junk and useless as a phishing template. Live in
  `shared/email/src/templates/otp.ts → renderEmailChangeOtp`.

## Observability

- **Spans** (set on every `send()` invocation):
  - `email.send` (top-level, attrs `{ template }`)
  - `email.render`
  - `email.resend.dispatch` (live transport) / `email.cloudflare.dispatch`
    (legacy fallback)
  - On a Worker, Cloudflare records each POST as a `fetch` span in the
    request's trace, beside the dispatch span.
- **Logs** (Resend transport only; the Cloudflare transport logs nothing):
  - `email.dispatch_failed` (error), once per failed send or batch call,
    annotated `template`, `reason` (`render_failed`, `api_unreachable`,
    `rate_limited` or `dispatch_failed`), `status` (when Resend answered),
    `size` (batch only),
    `resendError` (Resend's error `name`, lower-cased, kept only when it is
    letters and underscores) and `resendDetail` (a fixed reading of Resend's
    message: `domain_not_verified` or `testing_recipients_only`). Resend sends
    `validation_error` and 403 both for an unverified sender domain and for a
    testing-only account, so `resendDetail` is what tells them apart.
  - `email.dispatch_interrupted` (warning) when a caller's timeout cuts a send
    off, annotated `template` and `status` when Resend had already answered.
  - Neither line holds a recipient, Resend's message text, the request body or
    the key, so both are safe under a logger that redacts nothing — cire-api's
    scheduled sweeps run the transport under Effect's default logger.
  - On a deployed Worker these lines are the only record of a failed send: the
    metrics below export nothing there, and most callers swallow the failure.
    To find one, search the Worker's logs for `email.dispatch_failed`.
  - Dev log `[email:log] template=... subject="..." to=...` from `LogEmailLive`
    only (guarded by log level).
- **Metrics** (in `shared/email/src/metrics.ts`):
  - `osn.email.send.attempts` — counter, `{ template: one value per
    `EmailTemplate`, outcome: sent|failed|rate_limited|skipped }`. The
    cardinality ceiling is in the header of `shared/email/src/metrics.ts`.
  - `osn.email.send.duration` — histogram, same attrs.
  - `osn.email.render.duration` — histogram,
    `{ template, outcome: ok|error }`.
  - `osn.email.dispatch.http_status` — counter,
    `{ template, status_class: 2xx|4xx|5xx|network }`.

No recipient address, no account id, no request id on metric
attributes — bounded literal unions only.

## Rollout

Feature-flagged via `RESEND_API_KEY` (key-optional — absent ⇒ behaviour is
exactly as before this transport landed):

1. **Local / tests**: no key → `LogEmailLive`. Zero behavioural change.
   `bun run test` stays offline (selection ignores a key when local, unless
   `RESEND_API_URL` names a local emulator — [[#Local emulation]]).
2. **Staging / production**: verify the sender domain (`musubi.social` for osn-api) in
   Resend (SPF/DKIM/return-path records into the Cloudflare DNS zone), create
   a Resend API key, `wrangler secret put RESEND_API_KEY`. Send real mail to a
   synthetic inbox. Watch `osn.email.send.attempts{outcome="sent"}` by
   template, then the `outcome="failed"` rate for 24h.
3. Once you have confirmed delivery, **remove `OSN_EMAIL_OPTIONAL`** so email is
   required/fail-closed again. Done for production in #160.

## Support emails over Cloudflare's `send_email`

The Musubi support Worker ([[support#Emails]]) sends its mail through
Cloudflare's `send_email` Workers binding. It uses neither `EmailService` nor
Resend: it renders a template with `renderTemplate` and hands the subject, text
and HTML to the binding, from `support@` the product's own domain, with that
address as Reply-To. The stack binds those two addresses and no other sender.

| Template | Sent to | Holds |
| --- | --- | --- |
| `support-answer-waiting` | Someone signed in who gave an address | The product's name and a link to the page to sign in on |
| `support-answer` | Someone who was signed out | The answer, their reference and the date they wrote |
| `support-owner-tickets` | The owner | A link to the inbox |
| `support-owner-limit` | The owner | The limit reached, the day, what to do and a link |

`replyToProblem`, the check `EmailService` runs on a Reply-To, is exported for
the Worker to run on the address a ticket gives.

Delivery needs each sending domain set up on the account, and on Workers Free
the binding sends to verified addresses only ([[support#Turning it on]]). The
Worker keeps its own outbox, retries and metric (`musubi.support.emails`), so
the `osn.email.*` metrics do not count these.

## Deferred decisions

These are open decision issues in `englishstreetventures/osn`; the defaults here
are the current code path, not a commitment.

- **Per-recipient rate limit** — defence in depth against OSN bugs
  that would flood a single inbox. Cloudflare Email Service does its
  own account-level enforcement but a per-recipient ceiling is still
  valuable. TBD once we have real send-rate telemetry. Organisation invite
  and offer emails have a per-sender daily budget (`orgInviteEmail`), not a
  per-recipient one.
- **Dry-run flag** — `OSN_EMAIL_DRY_RUN` env knob that short-circuits
  before API dispatch. Not implemented yet.
- **HTML vs text-only** — current templates send both. If later
  analysis shows auth flows do not need HTML, we can drop it.
