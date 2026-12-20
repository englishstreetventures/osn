---
title: Recovery Codes (Copenhagen Book M2)
tags: [identity, auth, recovery, security]
related:
  - "[[identity-model]]"
  - "[[passkey-primary]]"
  - "[[rate-limiting]]"
  - "[[step-up]]"
  - "[[social]]"
packages:
  - "@shared/crypto"
  - "@osn/db"
  - "@osn/api"
  - "@osn/client"
  - "@osn/auth-ui"
last-reviewed: 2026-12-14
---
# Recovery Codes

Copenhagen Book **M2** — single-use, high-entropy, account-scoped recovery tokens. They're the original "my device is gone" escape hatch in the passkey-primary model (`[[passkey-primary]]`). They are **not** a substitute credential: `deletePasskey` refuses to drop the account below 1 passkey regardless of recovery-code state.

## The three ways back in

Recovery codes are no longer the only one. This page is still the recovery-code
page; the other two are designed in [[account-recovery-factors]] and the TOTP
credential itself is [[totp]].

| Path | Endpoint | Ends in |
|---|---|---|
| Recovery code | `POST /login/recovery/complete` | an **ordinary** session |
| Emailed link | `POST /login/recovery/email/begin`, then the tab's poll `…/:requestId/status` once the link is confirmed ([[email-links]]) | a **restricted** recovery session |
| Authenticator app | `POST /login/recovery/totp/complete` | a **restricted** recovery session |

The split matters. A recovery code is a 128-bit secret the user was handed once
and told to keep, so presenting one is strong evidence and it mints a full
session. The other two rest on the mailbox or on a seed, so they mint a session
whose access token carries `aud: "osn-recovery"` — refused by every verifier in
osn-api and by `pulse/api`, `zap/api` and `cire/api` — which expires in fifteen
minutes and can do exactly one thing: enrol a passkey. Doing so lifts the
restriction.

All three behave identically once the factor is accepted: every session on the
account is revoked, `accounts.last_recovered_at` is stamped, and an audit row is
written **in the same batch**, before the new session exists, then a notice is
detached. `consumeRecoveryCode` is the reference implementation and the other two
match it deliberately — a second recovery ceremony that revoked less, or
recorded less, would be a quieter way into the same account. The audit rows
differ only in `kind` (`recovery_code_consume` vs `account_recovered`).

## The cooldown, and the one path exempt from it

`accounts.last_recovered_at` opens a 72-hour window in which two things are
refused: changing the account email on a step-up whose factor was an emailed OTP
— the reason that factor is admitted at all is that it proves control of the
*current* mailbox, which is exactly what a recovery calls into question — and
completing a **second** email or TOTP recovery.

**The recovery-code path stamps the window and is never refused by it.** A
recovery code is a 128-bit secret handed to the user once and told to keep;
capping that path would shut the owner's only unauthenticated door for three
days, and it is the one door a mailbox holder cannot open. The cap is on the two
factor paths a mailbox or a stolen seed re-opens at will.

The refusal happens at `complete`, the single point both factor paths pass
through, and answers the same generic failure everything else there answers.
`begin` is unchanged and still answers 202 on every branch — a cooldown that
announced itself would be an account-existence oracle.

> [!warning] What the window does not cover
> `POST /recovery/generate` sits outside it. An attacker holding the mailbox can
> still replace the owner's unused codes during the cooldown, and can dismiss
> the security banner and remove TOTP the same way. Gating recovery generation
> would stop an honest user replacing the codes a recovery has just spent —
> which [[musubi-identity-migration]] prescribes as the immediate next step — so
> the trade was made the other way. All three actions stay audited and notified.

## `POST /recovery/disown` — "this wasn't me"

The `recovery-used` notice carries a single-use token, valid 72 hours, in the
URL **fragment**: mail scanners prefetch links, and a token in the query string
would be spent by a security appliance before the recipient read the message.
Unauthenticated, because the person who needs it has just been signed out of
everything.

It revokes the credentials that recovery enrolled — filtered on
`provenance_amr` as well as time, so a credential the owner added afterwards
with a passkey they still held survives — every session on the account, and
`last_recovered_at` itself. Clearing the window is what stops one click becoming
a three-day lockout: "this wasn't me" is by definition a request to be allowed
to recover again.

**A token names one recovery, and reaches no further than that recovery.** It
freezes `recovered_at` when it is minted and lives 72 hours, but the
recovery-**code** path is exempt from the one-recovery-per-72-hours cap and
re-stamps `last_recovered_at` on every use — so a second, legitimate recovery
can land while an earlier token is still live. Two bounds keep the older token
inside its own era:

| Bound | Effect |
|---|---|
| The revocation stops at the later recovery | Credentials the second recovery produced are not deleted by the first recovery's token |
| The clear is a compare-and-set on the token's own `recovered_at` | A later recovery keeps its window, so disowning an old recovery cannot re-open the second-recovery cap or the email-change gate early |

Every branch answers `202 {"status":"accepted"}` — a good token, a wrong one, a
spent one, an expired one, an account that would be left with no passkey at all,
and a token-store outage. The last-passkey invariant wins over the revocation;
in that case the sessions still go and only the outcome counter says so.

**One branch does not.** If the token matches and the *database* then refuses
the revocation, the route answers `500` and the counter records
`revoke_failed`. Reporting "accepted" there would claim the only lever the owner
has had fired when nothing was revoked, and the counter that exists to tell a
real revocation from a no-op would agree. Nothing is enumerable by that point —
the writes sit behind a 256-bit secret that has already matched — so the loud
answer costs no privacy, and the token is put back so the owner's second click
works.

The token is claimed **atomically** (`CeremonyStore.consume`, the same
first-consumer-wins guarantee `StepUpJtiStore.consume` gives a step-up `jti`),
so two concurrent presentations cannot both pass the check and both revoke.

> [!note] It arrives in the mailbox
> Which, in the case the cooldown is written for, is the attacker's. The lever is
> real for a TOTP recovery with the mailbox intact and for an owner who also
> reads the mail. What protects an owner whose inbox is lost is the asymmetry:
> a passkey that predates the recovery acts immediately. See
> [[step-up#Credential provenance]].

> [!warning] The email path is the one that sends mail to somebody who did not ask
> `POST /login/recovery/email/begin` is unauthenticated and takes an **email
> address, not a handle** — `/login/passkey/begin` may take a handle because it
> sends nothing. It answers the same `202 {"status":"accepted"}` whether the
> address resolves, does not resolve, or belongs to an account that has hit its
> cap, and it **dispatches the send detached** so the branches also cost the
> same: awaiting a provider round trip is an account-existence oracle that no
> amount of body uniformity closes. The flood control is per **resolved account**
> (3 per 24 h) as well as per IP, keyed on the `accountId` and never on the
> submitted identifier. See [[account-recovery-factors]]
> §"Enumeration, timing and flood control".

## Shape

- Each code: 32 lowercase hex chars, displayed as `xxxx-xxxx-xxxx-xxxx-xxxx-xxxx-xxxx-xxxx` (eight groups of four).
- Entropy: 128 bits per code (uniformly random via `crypto.randomBytes(16)`).
- Batch size: **10 codes** per generation (`RECOVERY_CODE_COUNT`).
- Storage: `HMAC-SHA-256(OSN_SESSION_IP_PEPPER, "osn-recovery-code\0" + normalised code)` hex lives in the DB on every tier with `OSN_SESSION_IP_PEPPER` configured (required `>= 32` bytes in non-local tiers; plain `SHA-256` only when unset in local dev). Raw codes are returned **once** at generation time, never retrievable again.

Normalisation strips whitespace and ASCII separators before hashing, and lowercases — so `ABCD-1234-…` and `abcd 1234 …` both match the same stored hash.

On redemption, `consumeRecoveryCode` matches the current peppered HMAC, an optional retiring pepper (`OSN_SESSION_IP_PEPPER_PREVIOUS`), and legacy unpeppered `SHA-256` rows in the same conditional `UPDATE … RETURNING` and classification `SELECT … LIMIT 1`, so every refusal executes the exact same two `recovery_codes` statements. Rotating `OSN_SESSION_IP_PEPPER` without staging the retiring secret in `OSN_SESSION_IP_PEPPER_PREVIOUS` invalidates peppered recovery codes (`[[production-deploy#1.3 Generate the session IP pepper]]`). Cire's unlock codes use the same 128-bit format with unpeppered `SHA-256`, through the Worker-safe `@shared/crypto/recovery` subpath ([recovery.ts](../../shared/crypto/src/recovery.ts)).

## Schema

```
recovery_codes
  id            text PK            "rec_" + 12 hex
  account_id    text FK → accounts.id
  code_hash     text UNIQUE        hex of HMAC-SHA-256(pepper, "osn-recovery-code\0" + normalised) (or legacy SHA-256)
  used_at       integer NULL       unix seconds; non-null = consumed
  created_at    integer            unix seconds
```

Migration: `osn/db/drizzle/0004_add_recovery_codes.sql`.

## API

```
POST /recovery/generate
  Authorization: Bearer <access_token>
  Body: { step_up_token: "<jwt>" }   (or the x-step-up-token header)
  → 200 { recoveryCodes: [ "xxxx-xxxx-xxxx-xxxx-xxxx-xxxx-xxxx-xxxx", ... × 10 ] }
  → 403 { error: "step_up_required" }  when the token is missing or stale
  Rate limited: 10/hour/IP (recoveryGenerate)
```

**Live session.** Before it looks at the step-up token, the route refuses a caller that holds no live, unrestricted, unexpired session of the account with `409 { error: "session_stale" }`. The refusal spends nothing: the step-up token stays unused and the codes stay as they are. See [[sessions]] §Access-token session binding.

Step-up gated (M-PK1): a stolen access token on its own must not be able to burn the account's codes. Run the ceremony first (`[[step-up]]`) and pass the token it mints. Allowed factors default to `["webauthn", "otp"]`.

**Purpose-bound.** The token must carry `purpose: "recovery_generate"`. Generating destroys the whole existing set, so a token minted for another ceremony — an email change, a passkey delete — must not be replayable here. Callers pass `purpose` to `/step-up/passkey/complete` or `/step-up/totp/complete`, or to `/step-up/email/begin`, which fixes it for the link; a purposeless token is refused with `step_up_required`. See `[[step-up]]`.

Wire field is `recoveryCodes` (not `codes`) so the redaction deny-list entry matches. Emits `osn.auth.session.security_invalidation{trigger="recovery_code_generate"}` on every successful generate so out-of-band regeneration is visible in the existing session-invalidation dashboard.

Regenerating atomically replaces any previous set — the transaction deletes the existing rows and inserts the new ones. The previous codes become permanently invalid.

```
GET /recovery/status
  Authorization: Bearer <access_token>
  → 200 { active: 7, total: 10, generatedAt: 1750000000 }
  → 200 { active: 0, total: 0, generatedAt: null }   account has never generated
  Rate limited: 30/min/IP (recoveryStatus)
```

**No step-up.** The response carries counts only, never a code, and gating it would be circular — this answer is what tells a user whether starting a ceremony is worth it. It is still account-scoped, so an anonymous read returns 401. `generatedAt` is `max(created_at)` over the set (unix seconds); generation replaces the whole set atomically, so the newest row dates the set as a whole.

> [!warning] Never cache "this account has codes"
> `generatedAt` is `null` whenever the account has **zero rows**. Only
> generation deletes the rows of a live account, and it inserts the new set in
> the same batch. Scheduling an account deletion keeps every code through the
> seven-day window, so the person can sign in with one and cancel; the hard
> delete deletes them with the account
> (`osn/api/src/services/account-erasure.ts`, with passkeys and TOTP).
>
> `active` can be `0` while `generatedAt` is set: nothing re-mints after the
> tenth code is consumed. Another device can use a code or replace the set at
> any time, so a client that latches "has codes" on one read goes stale.

Both `/recovery/generate` and `/recovery/status` set `Cache-Control: no-store` as the first statement of the handler (RFC 6749 §5.1, RFC 6750 §5.3), so the 401 and 429 answers carry it too. See `[[shared/backend-patterns]]` §Cache-Control on Authenticated Routes.

```
POST /login/recovery/complete
  Body: { identifier: "<handle-or-email>", code: "xxxx-...", turnstileToken?: "<token>" }
  → 200 { session: TokenResponse, profile: PublicProfile }
  → 400 { error: "turnstile_failed" }  when Turnstile is configured and verification fails
  Rate limited: 5/hour/IP (recoveryComplete); Turnstile-gated ahead of handle resolution and lockout recording
```

On success the server:
1. Marks the consumed row's `used_at` — the row is kept for audit.
2. **Revokes every session on the account** in the same transaction. The fresh session issued by the login step is the only one standing afterwards. Emits `osn.auth.session.security_invalidation{trigger="recovery_code_consume"}`.
3. Ends the device session the request's own cookie named, if it carried one — another account's included — then sets the HttpOnly session cookie (C3) and returns the access token in the body ([[sessions#Endpoints]]).

All failure modes — unknown identifier, bad code, used code — surface as `{ error: "invalid_request" }` with no distinguishing detail. Both the known-identifier + wrong-code branch and the unknown-identifier branch run the same DB + SHA-256 work, so latency does not reveal whether the user exists. Recovery login is the "lost device" escape hatch; see `[[passkey-primary]]` for the broader login model.

## Service layer

`createAuthService` exposes:

- `generateRecoveryCodesForAccount(accountId, eventMeta?) → { recoveryCodes: string[] }` — transactional replace + insert. The optional `eventMeta` (UA label + IP) is persisted on the paired `security_events` audit row (see **Regeneration notification** below).
- `consumeRecoveryCode(identifier, code) → { profile }` — verify, mark used, revoke sessions, return profile.
- `completeRecoveryLogin(identifier, code) → { session, profile }` — `consumeRecoveryCode` + `issueTokens`, wrapped with the standard `withAuthLogin("recovery_code")` metric span.
- `countActiveRecoveryCodes(accountId) → { active, total, generatedAt }` — one SQL aggregate, never SELECTs the secret-bearing `code_hash`. Backs `GET /recovery/status`.
- `listUnacknowledgedSecurityEvents(accountId) → { events }` — drives the in-app security-events banner.
- `acknowledgeSecurityEvent(accountId, id) → { acknowledged }` — idempotent, scoped to the owning account.

## Regeneration + consumption notification (M-PK1b)

Step-up gates `/recovery/generate`, but a compromised session with inbox access could still mint a step-up token and burn the user's codes; the actual takeover step is `/login/recovery/complete`. The audit trail is the final defence on both halves:

1. **Audit row — generate.** Every `generateRecoveryCodesForAccount` call inserts a `security_events` row (kind `"recovery_code_generate"`) in the same transaction as the code swap. If the audit write fails, the codes don't commit either.
2. **Audit row — consume.** Every successful `consumeRecoveryCode` inserts a `security_events` row (kind `"recovery_code_consume"`) in the same transaction as the sessions wipe. Failed consume attempts (wrong code, unknown identifier) do NOT record — only genuine takeovers.
3. **Email notification.** Both kinds fire a best-effort email. Dispatch runs through `forkBackground` (`osn/api/src/lib/background.ts`) with a 10 s `Effect.timeout`, so mailer health does not affect user-visible request latency. `forkBackground`, not a bare `Effect.forkDetach`: on workerd a promise never handed to `ExecutionContext.waitUntil` may not run at all once the response is returned — see [[backend-patterns#Background work must reach waitUntil]]. Failure is reported via `osn.auth.security_event.notified{result=failed}` and never rolls back the primary action.
4. **In-app banner.** `GET /account/security-events` surfaces still-unacknowledged rows (newest first: the newest 50, plus every `email_changed` row still inside its 7-day hold so it cannot page out; backed by a partial index over `WHERE acknowledged_at IS NULL`). Dismissal happens via `POST /account/security-events/:id/ack` or the bulk `POST /account/security-events/ack-all`, **both gated by a fresh step-up token** — an XSS-captured access token cannot silently clear the banner, because the banner exists to warn about that compromise. Ack is idempotent; ack-all returns the number of rows dismissed. An `email_changed` row cannot be dismissed for 7 days after the change: acknowledging it alone answers 403 `email_change_held` with `holdEndsAt`, and ack-all leaves it in place ([[step-up#Threat model]]). UI in `@osn/auth-ui/SecurityEventsBanner` (opens `StepUpDialog` on "Acknowledge", then POSTs to `ack-all`); SDK in `@osn/client/security-events.ts`.

   Where that banner mounts is the host application's choice, and `@musubi/social` mounts it in the **application shell** — every route once a session exists, not the Settings page alone. A channel that survives email filtering is worth little behind a page the user has no reason to open. See [[social#Account-health banners]]. The component renders nothing rather than throwing when the list cannot be read, because a Solid resource rethrows on read and shell code has no page-sized blast radius.

Schema lives in `osn/db/src/schema/index.ts` → `securityEvents`. Columns: `id` (`sev_` + 12 hex), `account_id`, `kind` (bounded string literal enforced at service boundary, not the column), `created_at`, `acknowledged_at`, `ip_hash`, `ua_label`. Index: `security_events_unacked_idx (account_id, created_at) WHERE acknowledged_at IS NULL`.

Migration: `osn/db/drizzle/0006_security_events.sql`.

## Client

`createRecoveryClient({ issuerUrl, authFetch })` in `@osn/client`. The two authenticated calls send through `authFetch`, the page runtime's, which supplies and renews the access token ([[sessions#Renewal in the browser]]):

```ts
await client.generateRecoveryCodes({ stepUpToken });  // resolves to { codes }
await client.getRecoveryCodesStatus();  // resolves to { active, total, generatedAt }
await client.loginWithRecoveryCode({ identifier, code });  // resolves to { session, profile }
```

`stepUpToken` is optional in the type only so the call compiles in hosts that thread it separately; omit it and the server answers 403.

## UI

`RecoveryCodesView` (`@osn/auth-ui/RecoveryCodesView`) is the settings surface. It:

- draws its own heading, "Recovery codes", and one intro line, as the passkey and authenticator panels do;
- reads `GET /recovery/status` on mount, or through the `read` its host hands it (Musubi's page cache, which draws the last count at once and reads it again behind it), and again as soon as a new set is generated, behind the codes on screen; it says outright when the account has **no** codes — the failure mode this view exists to catch is a user who never made any — and warns, under the count, when three or fewer of a set are left and again when none are. A failed read is never a count: it says so in the count's place, with Try again;
- runs the step-up ceremony through `StepUpDialog` before generating, with `purpose="recovery_generate"`, and passes the minted token straight to generate;
- confirms before rotating an existing set (the previous codes die immediately), and treats an **unreadable** count as "might have codes" so a failed status read never skips the warning;
- holds the generate button until the first status read settles — before that the view cannot tell a first set from a rotation — and **says so while it waits**: `@shared/ui`'s `Skeleton` reserves the status line's height so nothing shifts when the count lands, inside a region marked `aria-busy`, and the button reads "Checking…". The read is plain signals, so it never suspends to the host's `<Loading>` boundary. A new set forgets the old count at once, so the old set's count is never shown again; until the new count lands the line holds the same placeholder. Pressed while a remembered count is read again, Generate is busy ("Checking…") until the read lands, then warns or steps up by what it says. Held-and-silent read as broken on a slow link, which is the opposite of what a panel about account recovery wants to convey;
- shows the codes once, one per line (one column on a phone), with copy + `.txt` download, and gates the Done button on an explicit "I've saved these" checkbox. Copy says "Copied" in a live region on a line held under it, so nothing moves as the word comes and goes, and a refused clipboard write says so in a line of its own. The file is named after the product the view is rendered for (`recoveryCodesFileName`: `musubi-recovery-codes.txt` for "Musubi"), so somebody who keeps codes for several services can tell the files apart;
- asks before new codes are left unsaved, from the moment Generate's request leaves (the server may replace the set whether or not the page is still there): a reload or a closed tab through `beforeunload`, and any in-app move through its host, which it hands `UnsavedCodes.askToLeave` (`onUnsavedChange`). A move made while the request is out waits for the codes, and asks once they are on screen. The question, "Leave without saving your codes?", is the view's own sheet; Musubi's `SettingsPage` asks it from the router's `useBeforeLeave` for a link, a Settings tab, Back and Forward, and runs the move again only on Leave, once the sheet has slid away. Signing out or the session ending unmounts the view without a move, so nothing asks; the codes stay valid on the server;
- fails soft on a status read error — the count goes unknown, generation still works.

Props: `client`, `stepUpClient`, `productName` (the name the download is filed under; `@osn/auth-ui` names no product of its own), plus optional `runPasskeyCeremony` (kept caller-side so `@osn/auth-ui` doesn't depend on `@simplewebauthn/browser`), `totpClient`, `passkeyOnly`, `onSaved`, `read` (a `SettingsRead` of the status, [[frontend-patterns#Page data: one cache, keyed by the session]]), `onUnsavedChange`. The look and every state are in [`osn/auth-ui/DESIGN.md`](../../osn/auth-ui/DESIGN.md) §6.

Mounted in `musubi/social/src/components/SecuritySection.tsx` — Settings → Security, under the passkey list. cire's portal mounts none of the auth-ui views; its `SecurityPanel` links to Musubi instead.

`RecoveryLoginForm` is the redemption side, mounted in `@osn/auth-ui/SignIn`.

### Getting people to the view in the first place

`RecoveryCodesView` answers "how do I make a set" for somebody already looking
at the Security tab. Nothing used to tell an account the codes existed at all —
a user finishes signup with one passkey, no codes and no authenticator, and the
view sits behind a tab nobody opens.

`musubi/social/src/components/RecoveryCodesPrompt.tsx` is the nudge: an
app-shell banner shown when `GET /recovery/status` reports `generatedAt: null`,
linking to `/settings#security`. It is app-local rather than shared — the copy
names a product and the link names a route only that app has (see
[[osn-and-musubi]]) — and it is suppressed while an unacknowledged security
event is showing, on Settings, whose Security tab it points to, and for the rest of the page
once a set is saved there. Dismissal is a `localStorage` key per profile id, so a shared
device never hides it from the next person. Details in
[[social#Account-health banners]].

## Observability

| Metric | Attrs | Emitted |
|---|---|---|
| `osn.auth.recovery.codes_generated` | none | Every successful generate |
| `osn.auth.recovery.code_consumed` | `result: success \| invalid \| used` | Every consume attempt |
| `osn.auth.recovery.duration` | `step: generate \| consume, result: ok \| error` | Histogram, per step |
| `osn.auth.login.*` | `method: recovery_code` | Inherited from the normal login wrapper on `completeRecoveryLogin` |
| `osn.auth.security_event.recorded` | `kind: recovery_code_generate` | Every audit-row insert |
| `osn.auth.security_event.notified` | `kind, result: sent \| failed \| skipped` | Every email dispatch attempt |
| `osn.auth.security_event.acknowledged` | `kind` | Every successful ack |
| `osn.auth.security_event.notify.duration` | `result: ok \| error` | Histogram, per dispatch |

Spans: `auth.recovery.generate`, `auth.recovery.consume`, `auth.login.recovery_code`, `auth.security_event.{list,ack,notify_recovery_regeneration}`.

Redaction deny-list adds `recoveryCode`, `recovery_code`, `recoveryCodes`, `recovery_codes`, `codeHash`, `code_hash`, `securityEventId`, `security_event_id` — see `shared/observability/src/logger/redact.ts`.

## Per-account lockout (O2)

`consumeRecoveryCode` adds a per-account failed-attempt ceiling on top of the per-IP rate limit. The counter is keyed on the **resolved `accountId`**, never the caller-supplied identifier — keying on the identifier would let an attacker lock a victim out by spamming their handle (DoS) and would also leak existence ("this identifier can be locked, therefore it exists"). An unknown identifier resolves to no account and so can never move a counter.

- **Threshold / window:** 5 failed attempts start a 15-minute lockout (`RECOVERY_LOCKOUT_THRESHOLD` / `RECOVERY_LOCKOUT` in `osn/api/src/lib/recovery-lockout-store.ts`).
- **Both "wrong code" and "already-used code" count** as failures.
- **Every refusal costs the same.** An identifier that names nobody, a locked account, a counter that cannot be read, and a wrong code all make the lockout lookup, the conditional consume (`UPDATE … RETURNING`), the classification `SELECT` and the failure record: two coordination-store calls and two `recovery_codes` statements of the same shape. The branches that must not touch the account's codes or counter run the statements against a fresh sentinel account id that matches no row, and the store calls at the caller's probe key ([[account-recovery-factors]] §"Every branch costs the same"). All answer the **same generic `Invalid request`**, so a locked account is indistinguishable from a wrong code or from no account.
- **Audit + reset:** crossing the threshold writes a `recovery_code_lockout` security-event row (surfaced in the in-app banner) after the refusal has answered, so the answer does not wait on an insert only a real account makes, and emits `osn.auth.recovery.lockout{result}`. A successful consume takes back the failures the lookup on the way in counted, after it answers, when there are any (`result="reset"`); with none counted there is nothing to clear and no call. A failure recorded after that lookup, before or after the answer, stands and expires with its window.
- **Store:** a `RecoveryLockoutStore` (`osn/api/src/lib/recovery-lockout-store.ts`) — in memory on the Bun dev server; on a deployed Worker a counter on the coordination store (`recovery_lockout`), one object per account, each failure one atomic `increment` in a 15-minute window ([[coordination-store]]). **Fails closed**: a counter that cannot be read or written answers `"unknown"`, and the consume refuses with the same generic `Invalid request` without touching the code and writes no security event; a failed count records `osn.auth.recovery.lockout{result="unavailable"}`.

## Threat model

- **Target risk:** an adversary with a leaked DB tries to brute-force a user's code. Each code carries 128 bits of CSPRNG entropy and is stored under a server-peppered HMAC-SHA-256 (`OSN_SESSION_IP_PEPPER`), making offline guessing infeasible.
- **Online brute force** against one account is bounded by the IP rate limit (5/hr), the **per-account lockout (O2)**, and the 10-code × 2^128 search space. Effectively zero.
- **Leaked code at rest** (screenshot, shared notes): single-use, and regenerating invalidates it. The remaining risk is "I saved them badly"; the UI requires an explicit "I've saved these" checkbox before it will dismiss the one-time view.
- **No enumeration oracle** — every failure returns the same payload.

## When to regenerate

- After consuming one: the remaining 9 stay valid; no forced regeneration. The settings view warns at ≤3 active, and again at 0.
- After adding or removing a passkey: no-op (the codes are orthogonal to passkeys).
- Whenever the user suspects the codes leaked.
