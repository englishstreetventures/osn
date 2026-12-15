---
title: Cire guest comms pipeline
tags: [systems, email, weddings, privacy]
related:
  - "[[cire]]"
  - "[[email]]"
  - "[[cire-auth]]"
  - "[[cire-rsvp-changes]]"
  - "[[data-map]]"
  - "[[retention]]"
  - "[[dpia/cire-guest-data]]"
  - "[[free-tier-limits]]"
last-reviewed: 2026-12-15
---

# Cire guest comms pipeline

Every email a wedding sends its guests goes through one service, `guestCommsService` in [guest-comms.ts](../../cire/api/src/services/guest-comms.ts). It decides who is mailed, asks an address to confirm before its first email, sends through Resend's keyed batch, logs what came of every address, and builds the two links every email carries. No host-facing route calls it yet: the portal's send screen and the scheduled emails come with their own issues (englishstreetventures/osn#2470, #2471, #2472, #1392 and #1393).

## Who is mailed

One read takes every seat of the households asked for, in a live wedding, with its suppression (as the guest table computes it), its address's confirmation row and its account link. For each seat, the first rule that matches decides:

| Rule | Log row |
|---|---|
| The hosts' preview household | `skipped` / `host_preview` |
| A withdrawn household | `skipped` / `withdrawn` |
| A seat linked to a Musubi account and stopped from its link (below), whether or not an address is kept | `skipped` / `suppressed` |
| A seat linked to a Musubi account, with an address kept (below) | mailed there, unasked |
| The address is suppressed for this seat | `skipped` / `suppressed` |
| An earlier seat of the same household has the same address | `skipped` / `same_address` |
| The address is not confirmed | `skipped` / `unconfirmed`, and an `address_confirmation` email in its place when its asks allow |
| Otherwise | mailed |

A seat with no address of its own, no account address kept and no stop on its link is counted (`noAddress`) and never logged. A linked seat never joins `same_address` with an unlinked one.

## Confirmation

`email_confirmations` holds one row per wedding and address hash ([[#Tables]]). An address is asked to confirm on the hosts' first send to it, at most once every 7 days and 3 times in all; the guest saving the address on the invite clears the count but not the 7-day wait. One send asks each address once, through its first seat. The ask is claimed before the email goes and given back if the email was refused or not sent; the give-back only touches an ask this send made.

## Sending

Delivery is on only when the `EmailService` has `sendKeyedBatch` (the Resend transport) and links are configured (`CIRE_GUEST_LINK_SECRET`, the API origin and the privacy notice URL). cire-api holds no `RESEND_API_KEY` on any tier, so delivery is off everywhere: a send logs `not_sent` / `delivery_off` and asks nothing.

With delivery on, messages go in batches of 100, one after another, under the key `guest-comms/<send id>/<n>`, each allowed 10 seconds. Every row is written as `unknown` before its batch goes and settled after:

| Resend answers | Rows | The send |
|---|---|---|
| Accepted | `sent`; an address it refused alone `failed` / `refused` | goes on |
| 4xx other than 409 and 429, an error with no status, or a render failure | `failed` | goes on |
| 429 | this batch and every later one `not_sent` / `rate_limited` | stops |
| Timeout, network error, 409, 5xx | retried once under the same key; then `unknown`, later rows `not_sent` / `send_stopped` | stops |

A failed log write stops the send. Guest email shares cire's Resend account and its free plan's daily quota (100 emails a day on [Resend's pricing page](https://resend.com/pricing), re-verify), so a large send stops at the first 429 and nothing queues the rest. A send costs 3 + ⌈messages ÷ 100⌉ D1 calls ([[free-tier-limits]]).

## Links

Two links, both on cire-api's own origin and both mounted before `originGuard` ([[cire-auth]]), behind their own per-IP limiter (30 a minute):

- `GET` / `POST /api/guest-comms/unsubscribe?t=` — the GET shows a page, the POST acts. Every email names the POST in `List-Unsubscribe` and `List-Unsubscribe-Post` (RFC 8058).
- `GET` / `POST /api/guest-comms/confirm?t=`.

The token is AES-GCM sealed under a key derived (HKDF-SHA-256) from `CIRE_GUEST_LINK_SECRET`, one key per link, so the URL shows no id or hash ([guest-comms-links.ts](../../cire/api/src/lib/guest-comms-links.ts)). Without the secret, or with one under 32 characters, the routes answer 503. The unsubscribe for the seat's own address writes the seat's `unsubscribed` suppression row, which binds the whole wedding; when the seat is gone, one row with no seat. The seat saving the address again on the invite deletes its own rows, so it undoes an unsubscribe.

## Linked Musubi accounts

A guest who links their seat to a Musubi account is told, before the Link button, that the wedding's emails then go to the account's email address (`ACCOUNT_EMAIL_NOTICE` in `@cire/guest-email`), and the link stores that wording's version. Only a link with a version is mailed at the account's address, which needs no confirmation; a link with no version, or with no address kept, falls back to the seat's own address unless it is stopped.

A stopped link (`mail_stopped_at` set) ends every email to its seat, at the account's address and at the seat's own, and holds when a revoke clears `account_email`. The stop goes with the link row: linking again starts the emails again, and a seat left unlinked is mailed at its own address under the rules above.

| Column on `guest_account_links` | Written by |
|---|---|
| `account_email` | the link route, from the guest's own `cire_org_session` email when that session is the linking profile's; every sign-in, on every versioned link of the account; cleared when osn-api revokes the profile's sessions (connection revoked, sign out everywhere, recovery disowned, erasure) |
| `email_notice_version` | the link route |
| `mail_stopped_at` | the unsubscribe link in an email sent to the account's address |

Nothing a host sees turns on that address or shows a stop: a preview counts seats mailed there or stopped as `linkedAccount`, a send reports them as `linked_account`, and they never read `email_suppressions`, so no row keyed by the address's hash exists to test a guess against. The comms log keeps the true result with `via_account = 1`; a host-facing read of the log must show those rows as "linked account". An OSN email change reaches cire only at the guest's next sign-in to cire or the next revoke.

## Tables

| Table | Holds | Goes |
|---|---|---|
| `guest_comms_log` | one row per seat each time a send reaches it: kind, result, reason, `via_account`, time; no address, hash or body | with the guest, the wedding, and the guest-data sweep |
| `email_confirmations` | per wedding and address hash: asks, last ask, confirmation time | with the wedding and the guest-data sweep |

[[retention]] and [[data-map]] carry both.
