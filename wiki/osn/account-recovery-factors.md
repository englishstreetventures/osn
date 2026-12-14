---
title: Account recovery factors — TOTP and email-verified recovery
tags: [architecture, auth, security, recovery, totp]
related:
  - "[[passkey-primary]]"
  - "[[recovery-codes]]"
  - "[[step-up]]"
  - "[[sessions]]"
  - "[[identity-model]]"
  - "[[email-links]]"
last-reviewed: 2026-12-14
---

# Account recovery factors — TOTP and email-verified recovery

The design for two new ways back into an OSN account, and the six issues it
splits into. Written 2026-09-09 and amended after a stress-plan pass; every
finding from that pass is closed below, in the text. Actionable work lives in
GitHub Issues — this page holds the decisions those issues are built from.

## Problem

An OSN account is reachable by exactly two things: a WebAuthn credential, or
one of ten recovery codes. Both live on objects a person can lose in one
event. A user whose only phone is lost or wiped, and who never printed the
recovery codes, is locked out permanently. There is no support-side reset and
no second independent factor.

## Non-goals, and the decision they preserve

[[passkey-primary]] records that OTP and magic-link **primary login were
removed on purpose**. Nothing here reinstates them. No new factor
mints an ordinary session, and no new factor becomes a login factor. Phishing
resistance of the sign-in path is unchanged.

Out of scope: SMS, support-operated resets, trusted-contact recovery, and any
change to cire or pulse (they inherit through OIDC).

## What is added

### A. TOTP (RFC 6238), enrolled from an authenticator app

Independent of both the mailbox and the passkey device, and usable offline.
Two roles, and the second is what makes it worth building:

1. **A step-up factor** — at named purposes only, see §D.
2. **A recovery factor** — `POST /login/recovery/totp/complete` mints the same
   restricted recovery session §B describes. This is settled, not optional: a
   step-up-only TOTP would do nothing for the problem statement, since it is
   reachable only by someone already signed in.

TOTP is not a login factor.

### B. Recovery ends in a restricted session, enforced by audience

`POST /login/recovery/email/begin` takes an **email identifier only** (not a
handle — a handle is public and this endpoint sends mail) and always returns
the same 202 shape: a request id, a claim secret and a pairing number. Where it
resolves, a link goes to the address on file ([[email-links]]); whoever opens
it types the number on the tab's screen, and that only confirms.

`POST /login/recovery/email/:requestId/status` — polled by the tab holding the
claim secret — and `POST /login/recovery/totp/complete` exchange the factor for
a **restricted recovery session**. The device that opened the link gets none.

The restriction is a **distinct token audience**, not a flag:

- The access token is minted with `aud: "osn-recovery"`, and `osn-recovery` is
  added to the reserved OIDC client-id deny-list.
- Every existing verifier already pins `aud === "osn-access"` — the four
  osn-api entry points and the three downstream services verifying over JWKS
  (`pulse/api`, `zap/api`, `cire/api` through `@shared/osn-auth-client`). All
  seven therefore reject it with **no change to any of them**. This is the
  whole reason for the audience: a boolean claim on an `osn-access` token
  would be fail-open at every verifier not individually updated, three of
  which deploy on someone else's cadence.
- `resolvePasskeyEnrollPrincipal` is the **only** resolver that grants anything
  on the new audience. `POST /login/recovery/end` also reads it, to end the
  token's own restricted session and nothing else
  ([[sessions#Ending one by its own token]]).
- `sessions.restrictedUntil` exists as the source of truth for **rotation**:
  `refreshTokens` copies it forward and re-mints with the recovery audience
  while it is set. `completePasskeyRegistration` clears it. Without this the
  restriction would expire on the first silent refresh, five minutes in.
- The restricted session gets a **short absolute `expiresAt` (15 minutes) and
  no sliding extension**. A credential with exactly one purpose must not
  outlive the window in which that purpose is plausible, and a 30-day sliding
  session that can do nothing is a dead end that also consumes a slot against
  `MAX_SESSIONS_PER_ACCOUNT`.
- **The access token is capped to what the row has left**, at both issuance
  sites (`sessionBoundTtl` in `osn/api/src/services/auth/tokens.ts`). The row's
  deadline is absolute and rotation copies it forward, so an uncapped grant late
  in the window would mint a full-length token outliving the session behind it.
  Nothing is granted by such a token — `recoverySessionAdmitsEnrolment` tests
  the row, not the token — but the browser is told a deadline the server will
  not honour, and the enrolment screen is built on that promise. Capping makes
  the token's expiry the honest end of the window, which is what lets the client
  hold no copy of the fifteen minutes. It bounds the token rather than the
  session: `verifyJwt` allows 30 s of clock skew, so a capped token still
  verifies briefly after its row is gone, granting nothing.
- **The enrolment screen refreshes rather than expiring at five minutes.** The
  flow holds the session instead of adopting it, which puts it outside
  `authFetch` and its silent refresh, so `@osn/client` exposes
  `refreshHeldSession` — a `/token` grant returning a fresh token set without
  adopting it. Rotation cannot extend the deadline, so this renews the token and
  never the window. See [[passkey-primary]].
- The email status poll's completing answer sets the session cookie exactly as
  `/login/recovery/complete` does, or `completePasskeyRegistration`'s
  other-session sweep cannot resolve the caller and returns `session_stale`.
- **The cookie is also a way out, and it is closed.** Setting that cookie is
  not free: `GET /authorize` resolves the signed-in user from the session
  cookie, not from an access token, so the audience — which stops every
  access-token verifier — does not reach that decision at all. A restricted
  session would have completed an OIDC authorization and signed the user into
  pulse, cire and zap: full access at another service, from a session that has
  none at the issuer, and the same laundering the cross-device rule exists to
  stop. So `verifyRefreshToken` **rejects a restricted session by default**,
  and token refresh is the only caller that opts in. Found while building
  issue 3, closed there; a `/authorize` check alone would not have covered the
  next consumer of that function. See [[oidc-provider]].
- The per-account passkey cap **does not refuse this enrolment** — see §E. A
  count-based refusal here is an account nobody can reach again: enrolment
  refuses before the step-up gate, and a restricted session cannot mint the
  step-up a deletion would need. What bounds the count instead is a reclaim of
  the slots this same recovery lent, and the 72-hour cooldown between recoveries.

**The enrolment gate.** `beginPasskeyRegistration` refuses without a
`passkey_register` step-up whenever the account has ≥1 passkey — which is the
*common* recovery case, since losing a phone does not delete its passkey row.
A recovery-audience token therefore **bypasses that step-up**: the emailed link
or TOTP code that minted the session already was a ceremony, at an AMR strength
`passkeyRegisterAllowedAmr` accepts. The alternative — letting a
restricted session mint step-up tokens — would let it reach
`/recovery/generate`, `DELETE /account`, `GET /account/export` and
`/account/email/:requestId/complete`, i.e. everything the restriction claims to
prevent. The step-up routes refuse a recovery-audience bearer, the emailed-link
step-up included ([[email-links#Step-up]]).

**And that strength is enforced, not assumed.** `issueRecoverySession` takes a
**required** `amr` — `otp`, `totp` or `webauthn` — refuses at mint time anything
`passkeyRegisterAllowedAmr` does not admit, and writes the value to
`sessions.restricted_amr`. The gate reads it back off the caller's own session
row, so the bypass turns on the recorded factor rather than on the audience
alone: no route can mint a session whose factor the gate would have refused, an
operator narrowing the allow-list withdraws the bypass from sessions already
issued, and a restricted row with no recorded factor admits nothing. Whichever
route ends a recovery therefore has to name the factor it verified — that
argument is how the endpoints in §B connect to this gate. The emailed link
names `otp`: a one-time secret sent to the mailbox. The value keeps that name
because passkey rows store it as their provenance ([[step-up#Credential provenance]]).

### Recovery of an account whose deletion is pending

Recovery works the same while an account's deletion is pending, and ends the
same way, in a passkey enrolment. The soft delete redacts every handle, so TOTP
recovery, which also accepts a handle, finds the account only by its email, as
email recovery always does. The restricted recovery session may enrol a
passkey: `resolvePasskeyEnrollPrincipal` resolves the profile of such an
account for an `osn-recovery` token only, and an `osn-access` token of such an
account still finds none. The enrolment lifts the restriction, and the
session's next refresh mints a pending-deletion token
([[sessions#The pending-deletion session]]). That token reaches the deletion
status, the export and the cancel; the cancel needs an `account_restore`
step-up, which the new passkey, the emailed link or an authenticator code
satisfies. The authenticator shows the new passkey under the account's email,
not the redacted `deleted_<id>` handle.

So **mailbox access alone can stop an erasure**: email recovery, enrol a
passkey, step up, cancel. It follows from keeping credentials through the
deletion window ([[dsar]]): recovery deletes every session of the account, so
without it a person whose only way back is their mailbox could never cancel.
Every notice about the account goes to that same mailbox. Tests:
`osn/api/tests/routes/pending-deletion-session.test.ts` ("recovery of an
account whose deletion is pending").

### C. Recovery is loud — most of which already exists

`consumeRecoveryCode` **already** deletes every session on the account, writes
a `recovery_code_consume` security event and detaches a `recovery-consumed`
notice. That is not new scope. What is new:

- Email and TOTP recovery must **match** that existing behaviour.
- A **provenance-aware cooldown**, added to all three recovery paths.

### D. The cooldown, by provenance — not a global lock

A global 72-hour lock on `passkey_delete` and `email_change` after any recovery
protects the wrong party. Trace it: an attacker with the mailbox recovers,
every other session is revoked, they enrol their own passkey (satisfying the
`passkey_register` step-up with a link to the mailbox they now own). The owner
signs in with their real passkey, sees the notice — and cannot delete the
attacker's credential or move off the compromised mailbox for three days. The
attacker moved first, so a symmetric lock hands them the window. The
lost-device case fails the same way: the owner cannot revoke the passkey on the
stolen phone.

So the cooldown is asymmetric:

- A step-up token whose AMR came from a credential that **predates** the
  recovery may delete any passkey and change the email **immediately**. That is
  the owner acting, and a pre-recovery passkey is exactly the proof of
  ownership that should unlock action.
- A step-up minted from the **recovery-enrolled** credential, or from OTP, may
  not delete pre-recovery passkeys or change the email for 72 hours.
- **One recovery per 72 hours per account**, so the mailbox holder cannot
  simply re-run it.
- The `recovery-used` notice carries a **"this wasn't me"** path that revokes
  the recovery-enrolled credential and the recovery session family. Without
  this the owner has a warning and no lever.

[[musubi-identity-migration]] step 8 walks an operator through
recovery-login → OTP step-up → enrol passkey. Under a global lock that runbook
breaks. Under the asymmetric rule it works — but **not for the reason written
here originally**, which claimed the operator's step-up comes from a
pre-recovery credential. It does not: the RP-ID flip killed every existing
passkey, so the operator's step-up is an emailed OTP and the credential it
enrols is stamped `otp`. The sequence survives because it never needed to delete
anything: an RP-ID flip leaves the old rows inert rather than dangerous. The
runbook now says so, and says what to do when an operator wants them gone
anyway. Re-checked against the implemented rule, not the proposed one.

### The same rule closes the register-then-assert pivot

Provenance is not only about recovery. The identical weakness exists with no
recovery in sight, and predates it: `passkeyDeleteAllowedAmr` and
`emailChangeAllowedAmr` are narrow because they exclude `otp` and `totp`, but
both admit `webauthn` — and a passkey **registered a minute ago under an `otp`
or `totp` step-up** mints a `webauthn` AMR indistinguishable from one the user
has held for a year. Register a credential of your own, assert it, and you hold
a token either gate accepts. [[totp#Threat model]] walks the four requests.

So the record the cooldown needs is not "was this passkey enrolled during a
recovery" but **the AMR the passkey was registered under**, whatever ceremony
produced it. Widen `passkeys.enrolledViaRecoveryAt` to carry that, and the
asymmetric rule above covers both cases with one mechanism:

- A `passkey_delete` or `email_change` step-up asserted by a credential
  registered under a `webauthn` AMR is the owner acting — unrestricted.
- One asserted by a credential registered under `otp` or `totp` may not delete a
  passkey that predates it, nor change the email, until the cool-down elapses.

The user's own second device is registered under a `webauthn` step-up in the
ordinary case, so the common path is unaffected; the restriction lands only
where the new credential's own provenance is weaker than the credential it
would remove.

This is scoped into `englishstreetventures/osn#952` alongside the recovery cooldown, because
they are one column and one comparison.

### What shipped, and where it diverges from the above

Four deviations from a literal reading of this section, each deliberate.

**Provenance is inherited, and effectively.** A passkey registered under a
`webauthn` step-up takes the asserting credential's provenance rather than a
fresh `webauthn`; without that the pivot is three requests instead of two.
Inheritance stops once the parent is past its own window — a parent free to
perform the deletion itself cannot be made safer by restricting its children,
and raw inheritance would restrict every device in a lineage for the life of the
account.

**Bootstrap is `webauthn`.** The account's first passkey follows a sign-up
proved by an emailed link, so a literal reading stamps it `otp` — and through inheritance
that restricts every credential the account ever derives from it. A first passkey
enrolled within 72 hours of any recovery, by any of the three ways back in, is no
bootstrap: it is `recovery`. The ordinary session a recovery code signs in with
on an account with no passkey enrols that first passkey with no step-up, but
renews at no `/token` and signs in at no `/authorize`, so it has one access-token
lifetime to do it ([[sessions#An ordinary session needs a passkey]]).

**"One recovery per 72 hours" excludes the recovery-CODE path.** It stamps the
window and is never refused by it. A recovery code is a 64-bit secret the user
was handed once; capping that path would shut the owner's only unauthenticated
door for three days, and it is the one door a mailbox holder cannot open.

**The window is keyed to the credential, not to the recovery.** A credential
registered under `otp` shortly *before* somebody else's recovery is still
restricted for its own 72 hours, where this section implies only post-recovery
credentials wait. The owner's window ends first, so the race is still winnable.

Two limits are worth naming because neither is obvious from the rule:

- **`recovery_generate`, `security_event_ack` and `totp_disable` sit outside
  both windows.** An attacker holding the mailbox can still replace the owner's
  unused recovery codes, dismiss the banner and strip TOTP during the cooldown.
  Gating recovery generation would stop an honest user replacing the codes a
  recovery has just spent, which [[musubi-identity-migration]] prescribes as the
  immediate next step. Tracked privately; all three stay audited and notified.
- **The disown lever arrives by email**, which in the headline threat is the
  attacker's inbox. It is real for a TOTP recovery with the mailbox intact and
  for an owner who also reads the mail. What protects an owner whose inbox is
  lost is the asymmetry itself.

The two exclusions above interact, and the interaction is bounded rather than
left standing. A disown token freezes `recovered_at` at mint time and lives 72
hours; the recovery-**code** path is exempt from the cap and re-stamps
`accounts.last_recovered_at` on every use. So recover by email at `t1`, again by
code at `t2`, then present the `t1` token: without a bound it would revoke
credentials the second recovery legitimately produced and clear a window that
belongs to it, ending `W2` early for a recovery nobody disowned. Both halves are
scoped in `revokeDisownedRecovery` — the revocation stops at `t2`, and the clear
is a compare-and-set on the token's own `recovered_at`. Invalidating the whole
token instead would have been the wrong trade: the owner who recovers by code
after someone else's email recovery is exactly the person who then wants to
disown it. See [[recovery-codes]].

And one case the asymmetric rule does not improve on the global lock: a user who
loses an **unlocked** phone and recovers cannot remove that phone's credential
for 72 hours, while whoever holds it can remove the newly enrolled one and
change the email at once. A pre-recovery credential is the best evidence of
ownership available, and here it is in the wrong hands. Irreducible without a
signal we do not have.

### E. The passkey ceiling, and the slot it lends

Ten passkeys is uncommon, so an account at the cap is a rare case — but the
outcome was a permanently unreachable account, which is the exact failure this
whole design exists to remove. `englishstreetventures/osn#970`.

An enrolment from a restricted recovery session is **not refused at
`MAX_PASSKEYS_PER_ACCOUNT`, and not refused at any count**. Every other enrolment
is refused at the cap exactly as before: the exemption turns on the bypass having
been granted, never on the token's audience and never on the credential's
provenance. A count-based refusal on this path is an account nobody can reach
again, which is the whole of `englishstreetventures/osn#970`.

What keeps the count from ratcheting instead is a reclaim, and
`RECOVERY_ENROLMENT_PASSKEY_CEILING` — one credential above the cap — is the
threshold at which it runs. Above that threshold the enrolment deletes, in the
same batch as its own insert, the credentials **this recovery episode itself
lent**.

**Only what this episode lent, and that bound is the security property.** A
candidate is a row with `recovery` provenance *and* `created_at >=`
`accounts.last_recovered_at`. Provenance alone is not enough, and the reason is a
column that never changes:

- `passkeys.provenance_amr` is stamped at insert and **never updated**. A
  `recovery` row keeps that value for the life of the account, long after the
  restriction it names has expired and the credential has become the owner's
  real, daily device.
- The cooldown stamps `last_recovered_at` at session-mint time, essentially the
  instant the lent credential is created. So the **earliest** moment a second
  recovery is permitted is the moment the first lent credential matures.
- Put together: the realistic second recovery meets exactly one
  `recovery`-provenance row, already matured. Selecting on provenance alone
  deletes it — handing a mailbox-only attacker the owner's last working
  credential, with no step-up presented anywhere, and sending the one notice that
  would reveal it to the mailbox the attacker holds.

The episode bound refuses that, and it is the same shape as W2 in §D: a recovery
may act on what it produced, never on what it found.

| Bound | Value |
|---|---|
| Reclaimable provenance | `recovery` only — never `webauthn`, `otp`, `totp` or a NULL column |
| Reclaimable age | Created at or after `accounts.last_recovered_at`. Nothing that predates this recovery, matured or not |
| No recovery on record | `last_recovered_at` NULL reclaims nothing — there is no episode to measure against |
| Ordering | `created_at` descending; `id` breaks a same-second tie deterministically and orders nothing by time |
| Fires when | Only above the ceiling. At or below it nothing is destroyed |
| With no candidate | **The ceiling gives way, and the enrolment still happens.** Never a refusal |

`otp` and `totp` rows are deliberately out of scope, which makes this strictly
narrower than `revokeDisownedRecovery`: those were enrolled by somebody already
signed in who passed a step-up, a stronger act than a recovery bypass.

**What the user is left holding.** After a first recovery at the cap the account
sits at eleven credentials for up to 72 hours: the new credential is stamped
`recovery`, so W1 refuses it deleting anything older than itself until its own
window elapses. That is accepted rather than worked around — the user is signed
in, which is the point, and an ordinary enrolment is still refused at eleven so
the excess cannot be built on. Past those 72 hours the credential is out of its
own W1 window and can prune the account back down; whether it does is the user's
choice, not the server's.

**The count is bounded by the cooldown, not by a number.** Where the surplus
cannot be paid for out of this episode's own loans, the account ends one
credential above the ceiling. That is a deliberate trade and worth stating
plainly: the alternative is deleting a credential that may be the only one the
owner can still use, and the alternative to *that* is an unreachable account.
Growth costs a full recovery ceremony per credential — every session revoked, an
`account_recovered` row written, a notice and a disown link sent — and the
cooldown allows one per 72 hours. The `ceiling_yielded` counter is what makes an
account that keeps climbing visible.

Two credentials of one episode still collapse to one: a pair of racing
`complete` calls overshoots by one, which `completePasskeyRegistration`
documents as a benign over-count, and the next `complete` in the same episode
reclaims it — its own loan is a candidate where an earlier recovery's is not.

> [!warning] A matured loan is never taken back
> The credential a recovery lends is the same credential the user then comes to
> rely on, and once it has matured there is no signal that separates "the owner's
> only working device" from "a slot going spare". So the server does not choose:
> it keeps the credential and lets the count rise. Nothing on this path deletes
> anything that predates the recovery running it.

> [!warning] The recovery-code path is not covered
> `POST /login/recovery/complete` issues an **ordinary** session, not a
> restricted one, so the ceiling does not apply to it and an account at the cap
> that recovers with a code is still unable to enrol. Raising the cap for an
> ordinary session would drop the guarantee that a non-recovery enrolment at the
> cap is refused, so it needs its own decision. Tracked as `englishstreetventures/osn#983`.

## Shape of the change

| Area | Change |
|---|---|
| `@shared/crypto` | New `totp.ts` on its **own subpath export** (`./totp`, like `./timing-safe`) so it does not drag `@osn/db` in through the barrel. Base32 gen/encode/decode, RFC 6238 over WebCrypto HMAC-SHA1, ±1 step drift, constant-time compare. No new npm dependency, so no 3-day soak. |
| `@osn/db` | `totpCredentials` (`secretCiphertext`, `iv`, `keyVersion`, `confirmedAt`, `lastUsedAt`). `sessions.restrictedUntil`. `passkeys.enrolledViaRecoveryAt`. `accounts.lastRecoveredAt`. Migrations number sequentially from `0007_`. |
| `@osn/api` | TOTP service + step-up-gated routes; the `osn-recovery` audience and its rotation carry-forward; email + TOTP recovery routes; provenance cooldown; new limiters; new security-event kinds. |
| `@shared/email` | `totp-enrolled`, `totp-disabled`, `link-recovery`, `recovery-used`. |
| `@osn/client` | `TotpClient`; `RecoveryClient.emailRecoveryBegin/Status/Resend`, `totpRecoveryComplete`. Ships **with its API phase**, not in a trailing PR. |
| `@osn/auth-ui` / `@musubi/social` | `<TotpView>` in the Security tab of Settings; TOTP factor in `<StepUpDialog>`; "Email me a link" on `<RecoveryLoginForm>`, and the number typed on Musubi's `/verify` page. |

### TOTP secrets at rest

"Store only what verification needs" is not available — RFC 6238 verification
needs the raw HMAC key. Plaintext in D1 is not acceptable either: it would be
the weakest secret in a schema where recovery codes are hashed, session tokens
are hashed and IPs are HMAC-peppered, and a dump would yield a working step-up
factor for every enrolled account.

So: a new Worker secret `OSN_TOTP_ENCRYPTION_KEY` (32 random bytes, base64),
per environment, imported in `build-deps.ts` and carried on `AuthConfig` —
exactly the shape `OSN_SESSION_IP_PEPPER` already uses, including **failing
closed at boot** in non-local tiers when absent. It is carried as a version-to-key
**ring** rather than a lone `CryptoKey`, so the key can be rotated without every
enrolled user re-enrolling; the optional `OSN_TOTP_ENCRYPTION_KEY_PREVIOUS`
holds the outgoing key while a rotation drains. See [[totp#Rotating the encryption key]]. The
Worker's secrets and its database are separate trust domains. The pending,
not-yet-confirmed secret during enrolment lives in a `CeremonyStores` entry,
on the coordination store in a deployed Worker, never in D1.

### Which step-up allow-lists admit `totp`

There is no single gate; there are five allow-lists, and two are WebAuthn-only.
Naming them is not optional. The whole table, by gate, is in
[[step-up#When step-up is required]].

| Allow-list | Admits `totp`? |
|---|---|
| `passkeyRegisterAllowedAmr` | **Yes** |
| `recoveryGenerateAllowedAmr` | **Yes** |
| `passkeyDeleteAllowedAmr` | **No — stays `["webauthn"]`** |
| `emailChangeAllowedAmr` | **No — `["webauthn", "otp"]`** |
| `appDeleteAllowedAmr` (removing an app's data) | **No — `["webauthn"]`, and a passkey added under TOTP waits 72 hours** |

`passkeyDelete` gates both `DELETE` and `PATCH /passkeys/:id`. Its existing
rationale holds with TOTP present: the caller necessarily holds a passkey, so
requiring one costs nothing. Admitting TOTP there would make a stolen access
token plus a cloud-synced authenticator seed enough to delete the victim's real
passkeys — which the cooldown would then stop the victim undoing.

Three knock-on edits an implementer will otherwise miss:

- The AMR arrays are typed `readonly ("webauthn" | "otp")[]` at three sites in
  `config.ts`. Adding `totp` is a type widening, not a one-line join.
- `issueStepUpToken` maps factor to AMR with a **two-branch ternary** whose
  else-arm is `"recovery"`. A `totp` factor added to `StepUpFactor` without
  touching that line mints `amr: ["recovery"]`, which no allow-list admits.
- `<StepUpDialog>`'s `passkeyOnly` prop needs a defined meaning with a third
  factor present.

TOTP **enrolment and disable are themselves step-up gated**, for the same
reason passkey registration is: a stolen access token must not silently bind an
attacker's seed.

### Enumeration, timing and flood control

A uniform 202 is not sufficient here. Every existing OTP send *awaits* the
provider call, and a Resend round-trip is hundreds of milliseconds against a
sub-millisecond probe — the send itself is the oracle. And the recipient is the
account's own address, so an unthrottled endpoint floods the victim's inbox.

- Dispatch the send **detached with a timeout**, the pattern `notifyRecovery`
  already uses, so both branches return at probe cost.
- Cap the links, keyed on the **resolved** account — never on the submitted
  identifier — and still answer 202 when a cap holds a link back. Each client
  address has its own allowance per account, a begin's first link never counts
  against the account's Resends, and together the caps bound what one mailbox
  is sent: 3 links a day per
  account and client network (an IPv6 client counts by its /64, so rotating
  through its block earns no new allowance), 3 Resends a day per account (a begin's first
  link never counts), and 20 links a day per account in all. Per-IP limits
  alone are defeated by a rotating fleet, which this issuer already sees.
  [[email-links]] §Recovery has the table.
- Gate `POST /login/recovery/email/begin`, `POST /login/recovery/complete`, and
  `POST /login/recovery/totp/complete` with `turnstileGate` ahead of handle
  resolution and lockout recording ([[turnstile]]).
- Confirm side: the shared link challenge — `MAX_OTP_ATTEMPTS` wrong secrets
  end a request; a wrong typed number ends it and counts on the per-account
  lockout (`recovery-lockout-store.ts` shape, five in 15 minutes).

#### Every branch costs the same

A uniform body is not enough if the branches cost different amounts: every
store these routes touch is a Durable Object call in each tier but `local`
([[coordination-store]]), so the calls a branch makes are readable with a
stopwatch. So each route makes the **same calls on every branch**, whether or
not the identifier names an account, and a branch that would make fewer pads
to the *costliest* real branch rather than the cheapest — padding down leaves
the same difference upside down.

- Email `begin` makes one database query and one store write (the request) on
  every branch. The link's send, and every limit it reads, runs after the
  answer, and only for an account.
- The email status poll makes one store read. Resend makes the request's read
  and write and one database query, by a key that names no account where the
  address has none. A wrong link secret at the shared confirm makes one
  `guess` on every request.
- `/login/recovery/totp/complete` pays what `checkTotpCode` pays — the
  configuration check, the attempt count and the `totp_credentials` query side
  by side, then the dummy-key verification; the attempt is counted before the
  code is compared ([[totp]]).
- Recovery-code sign-in (`/login/recovery/complete`, [[recovery-codes]]) makes
  the lockout lookup and the failure record, and the same two
  `recovery_codes` statements, on every refusal.

An audit row only a real account can cause — a lockout crossing, a declined
recovery link — is written after the answer, so no answer waits on it. The
tab that began never sees the reader act either: a request its reader
declined or typed a wrong number on reads `pending` to its poll and `sent`
to its Resend, nothing mailed, until it expires, as an unknown address's
request does ([[email-links#Rules every flow keeps]]).

Two rules the padding follows:

- **The same operation, on the same store, at a key of the same shape.** A
  Durable Object call's cost depends on whether it reads or writes and on
  whether the object was used a moment ago, so a read standing in for a write,
  or a fresh random key, would leave a difference a stopwatch can find. Each
  padding call goes to the caller's probe key, `serverMac.probeKey(normalised)`:
  `prb_` and 12 hex digits of an HMAC-SHA256, under the session IP pepper, of
  the identifier as `normaliseIdentifier` leaves it (trimmed, leading `@`
  stripped, lower-cased; [[identity-model#Accounts]]) — the same length as an
  account id, the same object on every request that names that identifier in
  any case, and not reversible from a list of addresses. Every object, a probe key's or an account's, is created in
  Cloudflare's Oceania region, so the two are the same distance from any caller
  ([[coordination-store]]). The writes leave small entries under probe keys;
  each expires with the TTL the real one would have, and the per-IP limits on
  these routes bound how many identifiers a caller can name.
- **The TOTP route's padding lives beside `checkTotpCode`**, as
  `burnTotpCheckCost`, not at the call site — a hop added to one belongs in the
  other, and they only stay in step if they are read together.

`/login/recovery/totp/complete` is the sharper of the two, and the reason the
rule is worth this much text: it resolves through the same `resolveIdentifier`
and accepts an **email address** as readily as a handle, so a cheap non-resolving
branch lets an unauthenticated caller ask whether an address has an OSN account
at all — with no per-account cap in front of it, and only a 10-per-minute per-IP
limiter that a rotating fleet already defeats here.

Wall-clock assertions would be flaky in CI and would pin nothing against an
in-memory store, so the guard is a **call-sequence** test: a recording namespace
logs each call as `<store>.<op>` with the name of the object it reached, and
every refusal must make the same calls, in the same order, on objects whose
names have the same length. See `osn/api/tests/services/recovery-op-sequence.test.ts`,
`osn/api/tests/routes/recovery-totp.test.ts` and
`osn/api/tests/routes/recovery-link.test.ts`.

## Sequencing — six issues, strictly in order

They share far more than four files. The full overlap set, which is also the
reason nothing here runs concurrently:

- `shared/observability/src/metrics/attrs.ts` — `StepUpFactor`,
  `AuthRateLimitedEndpoint`, `SecurityEventKind`, `AuthMethod`, `StepUpPurpose`.
- **The budget table** — `AUTH_RATE_LIMITS` in `routes/auth/limiters.ts`,
  which both coordination bundles (`lib/coordination/`) and
  `lib/native-rate-limiters.ts` read. A slot added to `AuthRateLimiters` with no
  budget there fails the type check, and a one-minute budget with no native
  tier of its limit fails `tests/lib/native-rate-limiters.test.ts`.
- `osn/api/src/services/auth/{index,context,config,stores,step-up,helpers,tokens}.ts`,
  `lib/coordination/{names,durable,memory}.ts`, `lib/auth-derive.ts`,
  `routes/auth/{index,step-up,context,response-schemas}.ts` (two hard-coded
  purpose unions in `step-up.ts`), `metrics.ts`, `build-deps.ts`, `index.ts`
  (`Env`), `wrangler.toml`.
- `osn/db/src/schema/index.ts` and `osn/db/drizzle/` — one migration per phase, written by `db:generate` ([[commands#Migrations]]).
- `osn/client/src/step-up.ts` mirrors `StepUpPurpose` **by hand**.
- The wiki pages every phase makes stale: [[step-up]], [[passkey-primary]],
  [[recovery-codes]], [[email]], [[identity-model]].

| # | Issue | Complexity |
|---|---|---|
| 1 | `@shared/crypto` TOTP primitives on a `./totp` subpath | 2 |
| 2 | osn-api TOTP enrol / verify / disable, named step-up allow-lists, `TotpClient` | 5 |
| 3 | The `osn-recovery` audience: minting, rotation carry-forward, enrolment acceptance, 15-min absolute TTL. **No public route.** | 5 |
| 4 | `/login/recovery/{email,totp}/*`, caps, detached send, notices, client methods | 5 |
| 5 | Provenance-aware cooldown across all three recovery paths, "this wasn't me" revoke, runbook update | 5 |
| 6 | `@osn/auth-ui` + `@musubi/social` surfaces for TOTP and email recovery | 3 |

Issue 3 exists separately because the audience primitive reaches `tokens.ts`,
`helpers.ts`, `auth-derive.ts`, `passkeys.ts`, `context.ts` and the refresh
path, and needs its own tests against **every** verifier entry point. Reviewed
in one diff alongside a new unauthenticated mail-sending endpoint, no security
pass holds it all at once.

## Global constraints for every phase

- **Fail closed** on every limiter, store and boot-time secret check.
- A new limiter slot goes into **all three** builders in the same commit.
- No secret in a log line, a metric attribute or an error body. Bounded metric
  attributes only; no `console.*`; no raw OTel constructors.
- Constant-time compare for every code check.
- **Every accepted code is single use**, TOTP included. RFC 6238 §5.2 requires
  it and `verifyTotpCode` cannot: it is stateless, so the entry point records
  the accepted step against the account and refuses a repeat for the rest of
  that step. A TOTP code mints a session at
  `POST /login/recovery/totp/complete`, so a code replayed off the wire is an
  account takeover rather than a repeated ceremony.
- **Both TOTP entry points are throttled per account**, not only per IP — the
  step-up verify and `POST /login/recovery/totp/complete`. RFC 4226 §7.3
  requires a throttling parameter, and the arithmetic says why: six digits over
  ±1 step is three acceptable codes in a million, even odds inside a few
  hundred thousand attempts, which a rotating fleet reaches in under an hour
  against a per-IP limit alone. `osn/api/src/lib/recovery-lockout-store.ts` is
  the existing shape to reuse.
- Enumeration-safe: uniform response **and** comparable latency, which for a
  mail-sending branch means detaching the send.
- Every new unauthenticated endpoint is rate limited per IP **and** capped per
  resolved account.
- Tests: `it.effect` + `createTestLayer()`; route tests via
  `createXxxRoutes(createTestLayer())`. TDD for anything with logic.
- Wiki updated in the same PR as the code it describes, `last-reviewed` bumped.
- The compliance pages count as wiki: a TOTP secret is an authentication
  credential bound to a person, and `lastUsedAt` sits on the same footing as
  `passkeys.last_used_at`, which already has a row in both. The phase that adds
  a column adds its row to [[compliance/data-map]] (`wiki/compliance/data-map.md`
  — purpose, lawful basis, retention, who can read it) and to
  [[compliance/retention]] (`wiki/compliance/retention.md` — how long, and what
  deletes it).
- A changeset in every PR, package names matching the workspace `name` exactly.
