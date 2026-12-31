# Customer support, phase 1: the service and the inbox — Implementation Plan

> **For agentic workers:** steps use checkbox (`- [ ]`) syntax. `orchestrate` dispatches the builder, which runs `new-feat` against this plan, and `prep-pr` at the end.

**Goal:** `@musubi/support` runs on dev: it stores tickets and limit alerts behind two private entrypoints, and the owner answers them on one page that Cloudflare Access and the Worker both guard.

**Architecture:** One Worker with two `WorkerEntrypoint` classes and a `fetch` handler that serves the inbox as HTML, deployed by the musubi stack with its own D1. Emails go through an outbox table and Cloudflare's `send_email` binding. Tests run the bundle the stack deploys, in Miniflare, with stand-ins for Access's keys and the email binding.

**Tech Stack:** Effect 4.1.7, Drizzle 1.0.0-rc.6, D1, `jose` 6.2.19, Miniflare 4.20260730.0, Alchemy beta.85, Playwright.

**Status:** the owner approved this plan on 2026-12-30.

**Spec:** `docs/superpowers/specs/2026-12-30-customer-support-design.md` (approved by the owner 2026-12-30). **Issue:** englishstreetventures/osn#3280 (complexity 5). **Base:** origin/main; facts read at 28a27b8f8f.

## Where this plan adds to the spec

1. **`GET /health/support` on osn-api** asks the Worker for one database read, as `/health/ai` does (`osn/api/src/routes/health-ai.ts:56`). The smoke check's service token passes Access but carries no email, so the Worker refuses it on the inbox's own host. The check that Access guards that host (`accessGate`, `scripts/smoke-check.ts:142`) fails until the owner has set Access up, so phase 2 adds it.
2. **The owner's address and the Access settings are optional secrets on dev.** Without them the stack still deploys, the inbox answers 503, and owner emails wait in the outbox.
3. **An answer never covers a message the owner has not seen.** Each form carries the newest message it was drawn with, and the write refuses, or for a group skips, a ticket with a later one. Newest means the highest `seq`, the order messages were committed in, never `created_at`: a message can be stamped before the last one on the page and committed after it. Close and delete carry the same id.
4. **Phase 1 binds osn-api only,** for the health check and the tidy-up. cire-api binds `CireSupport` in phase 2: the two dev stack jobs run side by side, and a binding to a Worker another stack has not deployed fails the plan (`shared/infra/src/service-binding.ts`).

## Global Constraints

- No message text, address, name, reference, profile id, wedding id or listing id in a log line, span, metric or error.
- The product is fixed by the class. No method takes a product, except `MusubiSupport.exportRows` and `forget`, which cover every product.
- A read or write by a person names their profile. A ticket of anyone else's, of another product, or one sent signed out answers `not_found`, the same as one that does not exist.
- A call over a binding never throws. It answers `{ ok: true, … }` or `{ ok: false, error }`.
- The inbox accepts a request only when the Access token verifies: `RS256`, signature by the team's keys, issuer `https://<SUPPORT_ACCESS_TEAM>`, audience `SUPPORT_ACCESS_AUD`, not expired, and `email` equal to `SUPPORT_OPERATOR_EMAIL` without regard to case. A missing setting answers 503. Any other failure answers 403. No tier skips this check, `local` included.
- Every inbox `POST` needs an `Origin` equal to the inbox's own.
- Every value drawn into the inbox's HTML is escaped, through one function. The page runs no script: `Content-Security-Policy: default-src 'none'; style-src 'self'; form-action 'self' https://<SUPPORT_ACCESS_TEAM>; base-uri 'none'; frame-ancestors 'none'`, with `Cache-Control: no-store`, but for the stylesheet at the address a page links, which names its content by a hash, and `Referrer-Policy: same-origin`. Never `no-referrer`: a form on such a page sends `Origin: null`, which the check above refuses, and `null` is never accepted. The team's host is there because browsers apply `form-action` to redirects, and an expired session redirects a form to Access.
- At most two copies of one email ever go out. After a second timeout or lost claim it is `failed`.
- One call makes at most 50 D1 statements, dev's limit for an invocation, and binds at most 100 parameters to a statement. Lists of ids go through `jsonEachIn` (`@shared/db-utils`).
- An email to the owner holds no customer's words, name, address or reference.
- No email goes to a customer except an answer the owner sent.
- A message is 1 to 4,000 characters after trimming. A signed-in profile writes at most 10 messages in a UTC day, and 500 in one ticket. Signed-out and guest tickets together are at most 200 in a UTC day.
- Tickets go 12 months after their last message, and limits 12 months after their day.
- Production declares nothing in this phase: no Worker, database, secret or binding.
- `osn/` imports nothing from `musubi/`: osn-api writes the binding's type itself, as `AiAccountBinding` is.

## Files

| Path | Holds |
|---|---|
| `musubi/support/package.json` | `@musubi/support`, `"version": "0.0.0"`, scripts as `musubi/ai/package.json` |
| `musubi/support/src/entry.ts` | `CireSupport`, `MusubiSupport`, and the default `fetch` that serves the inbox. The one module importing `cloudflare:workers` |
| `musubi/support/src/contract.ts` | The types of both classes, the errors, the closed lists below |
| `musubi/support/src/env.ts` | `Env`, and `inboxConfigOf(env)` |
| `musubi/support/src/runtime.ts`, `answer.ts`, `storage.ts` | Copied in shape from `musubi/ai/src` |
| `musubi/support/src/db/schema.ts`, `migrations/`, `drizzle.config.ts` | Four tables |
| `musubi/support/src/tickets.ts` | Open, list, read, write again, close, forget, export |
| `musubi/support/src/limits.ts` | Raise, read, clear |
| `musubi/support/src/owner.ts` | What the inbox reads and writes: the waiting list, one ticket, one group, answer, answer a group, close, delete, search |
| `musubi/support/src/outbox.ts` | Claim, send, settle |
| `musubi/support/src/access.ts` | `verifyAccess(request, config)` |
| `musubi/support/src/inbox/{routes,html,pages,style}.ts` | The inbox: routing, `escapeHtml`, the pages, the stylesheet |
| `musubi/support/src/metrics.ts` | Three counters |
| `shared/email/src/templates/support-{answer,answer-waiting,owner-tickets,owner-limit}.ts` | Four templates, through `emailFrame` |
| `musubi/infra/src/support-worker.ts` | `SUPPORT_WORKER_COMPATIBILITY` and `SUPPORT_WORKER_BUILD`, as `ai-worker.ts` |
| `tools/local-support/` | `@tools/local-support`: the bundle in Miniflare, the stand-ins, a caller Worker, a bridge, the tests. Copy `tools/local-ai` |
| `osn/api/src/routes/health-support.ts`, `osn/api/src/services/support-account.ts` | As `health-ai.ts` and `ai-tidy.ts` |
| Modify | `musubi/infra/{alchemy.run.ts,package.json,turbo.json,src/declaration.ts}`; `shared/infra/src/{hosts,production-sites,service-targets,stacks,secrets/inventory}.ts`; `shared/infra/turbo.json`; `shared/email/src/templates/index.ts`; `shared/observability/src/logger/redact.ts`; `shared/dev-urls/src/{index,app-env}.ts`; `.gitignore`, `tools/merge-desk/index.ts` (the local state folder, beside `.local-ai`); `osn/api/src/{worker-app,index,app,build-deps}.ts`; `scripts/{deploy-surfaces,smoke-check,check-migration-orders,guard-migration-history,agent-guard}.ts`; `.github/workflows/{ci,deploy}.yml`; `tools/e2e/src/{config,stack}.ts`; root `package.json` (`workspaces`, `fmt`, `fmt:check`) |

## Config values and who reads them

| Value | Set in | Read by |
|---|---|---|
| `SUPPORT_ENABLED` = `"true"` on `dev`, else `"false"` | `musubi/infra/src/declaration.ts` | `answer.ts`: customer methods answer `off` while it is not `"true"`. The inbox, `raiseLimit`, `forgetPeople`, `forgetSubjects`, `forget`, `exportRows`, `tidy` and `health` work either way, and `limit` answers `off` |
| `OSN_ENV` = `"dev"` | same | `outbox.ts`: the tier named in an owner email's subject |
| `SUPPORT_INBOX_ORIGIN` = `https://<hosts.musubiSupport>` | same | `inbox/routes.ts` for the `Origin` check, `outbox.ts` for the link in an owner email |
| `SUPPORT_FROM_CIRE`, `SUPPORT_FROM_MUSUBI` = `support@<hosts.cireLanding>`, `support@<hosts.musubiSocial>` | same | `outbox.ts` |
| `SUPPORT_HOST_ORIGIN`, `SUPPORT_VENDOR_ORIGIN`, `SUPPORT_ACCOUNT_ORIGIN` = `https://<hosts.cireHost>`, `https://<hosts.cireVendor>`, `https://<hosts.musubiSocial>` | same | `outbox.ts`: the link in `support-answer-waiting`, by `sender`. Phases 2 and 3 add the Help page's path |
| `SUPPORT_ACCESS_TEAM`, `SUPPORT_ACCESS_AUD`, `SUPPORT_OPERATOR_EMAIL` | dev GitHub Environment, by the owner; inventory row, `optional` | `env.ts` `inboxConfigOf`; the last also `outbox.ts` |
| `EMAIL`, a `send_email` binding with both senders as `allowedSenderAddresses` | `declaration.ts`, a new `send-email` kind | `outbox.ts`. `feat/host-sends-invites` adds the same kind to `cire/infra`; its kind takes one `from`, and this one takes `senders`, a list, given to `Cloudflare.Email.SendEmail(name, { allowedSenderAddresses })`. The deploy does not check that a sender's domain is set up |

Add `musubiSupport` to `StageHosts` (`support.musubi.<base>`) and to `PRODUCTION_HOSTS` (`support.musubi.social`, which nothing serves until phase 5).

## Tables

Every `*_at` is epoch milliseconds, and `day` is a UTC day, `YYYY-MM-DD`.

| Table | Columns |
|---|---|
| `tickets` | `id` pk; `reference` unique; `product` (`cire`, `musubi`); `sender` (`host`, `vendor`, `account`, `guest`, `signed_out`); `profile_id` null; `reply_to` null; `send_key`; `page`; `subject_kind` null (`wedding`, `listing`); `subject_id` null; `subject_name` null; `reason` null (`plan_full`); `limit_kind` null; `limit_day` null; `status` (`new`, `answered`, `closed`); `read_at` null; `created_at`; `last_message_at`; `waiting_since`, when the ticket last became `new`: set at open, and by a message that moves it there from `answered` or `closed` |
| `messages` | `seq` pk, `INTEGER PRIMARY KEY AUTOINCREMENT`; `id` unique; `ticket_id` fk cascade; `author` (`customer`, `support`); `send_key` null; `body`; `created_at` |
| `limits` | (`kind`, `day`) pk; `cap`; `raised_at`; `cleared_at` null; `last_answer` null |
| `outbox` | `key` pk; `kind` (`answer`, `owner_tickets`, `owner_limit`); `message_id` null fk cascade; `state` (`pending`, `sending`, `sent`, `failed`); `tries`; `unsure` (sends whose end was never seen); `send_after` null; `claimed_at` null; `last_code` null; `created_at` |

Checks: every closed list; `profile_id` is set for `host`, `vendor` and `account` and null for the other two; `reply_to` is set for those two; `limit_kind` and `limit_day` are both set or both null, and so are `subject_id` and `subject_name`; `subject_kind` may outlive them, since `forgetSubjects` clears the id and the name; `message_id` is set for `answer` alone. Unique `(product, send_key)` on tickets and `(ticket_id, send_key)` on messages. Indexes: `(product, profile_id, last_message_at)`, `(status, last_message_at)`, `(status, waiting_since, id)`, `(limit_kind, limit_day, status, waiting_since, id)` where a limit is cited, `(sender, created_at)`, `lower(reply_to)`, `(subject_id)` where it is not null, `messages(ticket_id)`, whose rows an index holds in the order of `seq`, `outbox(state, created_at)`.

`limits.kind` is one of `cire_mail`, `cire_free_ai`, `signed_out_tickets`. Only `cire_mail` can be cited. Its code is `MAIL-` and the day as `30DEC`.

## The contract

```ts
export type SupportError =
  | "bad_request" | "off" | "not_found" | "too_many" | "ticket_full" | "stale" | "unavailable";

export interface About {
  readonly page: string;                 // a key, [a-z0-9-/]{1,64}, never a URL
  readonly subject?: { readonly id: string; readonly name: string };
  readonly reason?: "plan_full";
  readonly limit?: { readonly kind: "cire_mail"; readonly day: string };
}
export interface OpenSignedIn { sendKey: string; profile: string; sender: "host" | "vendor" | "account"; text: string; about: About; replyTo?: string }
export interface OpenSignedOut { sendKey: string; sender: "guest" | "signed_out"; text: string; about: About; replyTo: string }

// Whose tickets: on CireSupport those a person sent as one of the two, on MusubiSupport all of theirs
type Asker = { profile: string; sender: "host" | "vendor" } | { profile: string };

// CireSupport (senders host, vendor, guest, signed_out) and MusubiSupport (account, signed_out)
open(i: OpenSignedIn)               // { ok: true; id; reference }
openSignedOut(i: OpenSignedOut)     // { ok: true; reference }
list(i: Asker)                      // newest 50: id, reference, sender, status, about, unread, times
read(i: { profile: string; ticket: string })       // with its messages; marks the answer read
writeAgain(i: { profile: string; ticket: string; sendKey: string; text: string })
close(i: { profile: string; ticket: string })
unread(i: Asker)                    // { ok: true; count }
status()                            // { ok: true }, or `off`: whether a product may show Help

// CireSupport alone
raiseLimit(i: { kind: "cire_mail" | "cire_free_ai"; day: string; cap: number })  // the same or a lower cap changes nothing
limit(i: { day: string })                 // { ok: true; code: string | null }: `cire_mail` on that day; null once cleared
forgetPeople(i: { profiles: string[] })   // their Cire tickets, up to 200
forgetSubjects(i: { ids: string[] })      // clears subject_id and subject_name, up to 200

// MusubiSupport alone
exportRows(i: { profiles: string[]; after?: string })  // every product, pages of 200 tickets at most and 8 MiB of text
forget(i: { profiles: string[] })                      // every product, up to 200
tidy()                                                 // what is past 12 months, then the outbox
health()                                               // { ok: true } after one read of `tickets`
```

`CireSupport` refuses `sender: "account"`, and `MusubiSupport` refuses `guest`, `host` and `vendor`, each with `bad_request`. `subject_kind` comes from the sender: `wedding` for `host` and `guest`, `listing` for `vendor`; a subject from the other two is `bad_request`.

A message's id is always the service's own random one. `writeAgain` stores the caller's key in `send_key`: a second send with it adds no message, moves no status and answers as the first did. The status moves only `WHERE EXISTS` the new message id, in the same batch. An `open` whose `sendKey` exists answers with the first ticket when the profile matches, and `bad_request` when it does not. `raiseLimit` and `about.limit` accept a day from 2 days before now to 1 day after, else `bad_request`. A cited day with no `limits` row is a group drawn without an alert. `raiseLimit` with a higher `cap` than the stored one clears `cleared_at` and sends a new email, so a cap the owner raised and people then reached again alerts them again, and a caller's retry does not. `signed_out_tickets` is raised by the service, its cap always 200: a refused ticket raises it when there is no row or the row is cleared, so the owner hears again when a form they reopened shuts.

A repeated `sendKey` answers as the first did, never `too_many`, `ticket_full`, `stale` or `bad_request`. The write and that answer are one batch; the key is looked up on its own only when what came with it would be refused.

## Invariants

| Event | From | To | Also | Test |
|---|---|---|---|---|
| Open | none | `new` | a message; `owner_tickets:<UTC hour>` in the outbox, `ON CONFLICT DO NOTHING`. When one claimed in this hour or a later one has left `pending`, that of the hour after the newest such, with `send_after` at its start | S1 |
| Open again, same key | any | unchanged | the first ticket's id | S1 |
| The 11th message of a profile's day | any | unchanged | `too_many`; counted inside the insert, so two at once cannot pass | S2 |
| The person's 501st message in a ticket | any | unchanged | `ticket_full`; counted inside the insert. Support's answers do not count | S2 |
| The 201st signed-out ticket of a day | none | none | `too_many`; `signed_out_tickets` raised while the day is still full | S2 |
| Answer one | `new` | `answered`, `read_at` null | a message; `answer:<message id>` in the outbox when `reply_to` is set. The form carries a random key, stored in `send_key`: a second click adds nothing and gets the same 303, not `stale` | S3 |
| Answer one with a later message than the form's | `new` | unchanged | `stale`; the page keeps the typed text | S4 |
| Answer one that is `answered` or `closed` | same | `answered` | a second answer is allowed | S3 |
| Answer a group | each `new` one the page showed, 40 at most, whose newest message is the one the form names | `answered` | one batch: messages, outbox rows, statuses, `limits.last_answer` | S5 |
| Answer a group when none of the named tickets still qualifies, or only some do and no `limits` row keeps the text | `new` | unchanged for those skipped | `stale`; the page keeps the typed text, and says how many were answered | S5 |
| Answer the same group twice | `answered` | unchanged | the second adds nothing | S5 |
| Write again | `answered`, `closed`, `new` | `new` | an owner email, as at open | S3 |
| Close, by the person | `new`, `answered` | `closed` | closing twice changes nothing | S3 |
| Close or delete, by the owner, with a later message than the form's | any | unchanged | `stale` | S4 |
| Close, by the owner | `new`, `answered` | `closed` | closing twice changes nothing | S3 |
| Read | `read_at` null | set | only while the newest answer is the one returned | S3 |
| Raise a limit | none, or a lower `cap`; for `signed_out_tickets`, none or cleared | row, `cleared_at` null | `owner_limit:<kind>:<day>:<raised_at>` in the outbox | S6 |
| Clear a limit | `cleared_at` null | set | leaves the group's tickets | S6 |
| Claim an `owner_tickets` email | as below | `sending` | only the newest that is due, and only in an hour in which no other such email was claimed and has left `pending`. An older one that is due, or whose claim was lost in an earlier hour, is deleted, and so are all of them once no ticket is `new` | S7 |
| Claim an email | `pending` and due, or `sending` for over 5 minutes with `unsure` 0 (then 1) | `sending` | `tries + 1`; one `UPDATE … RETURNING` | S7 |
| Find a lost claim again | `sending` for over 5 minutes with `unsure` 1 | `failed`, unsent | `last_code` `LOST` | S7 |
| Settle an email | `sending` with this claim's `claimed_at` | `sent` | a late settle from an older claim changes nothing | S7 |
| A send takes over 5 seconds | `sending` | `pending`, `unsure + 1`; `failed` when `unsure` reaches 2 | `last_code` `TIMEOUT`; `send_after` as below | S7 |
| A send fails | `sending` | `pending`, or `failed` 72 hours after `created_at` | `send_after` 1 hour on, then 2, then 4 at most; `last_code`, matched to `/^[A-Z_]{1,64}$/`, else `UNKNOWN` | S7 |
| Delete a ticket | any | gone | its messages and outbox rows | S8 |

An email can go twice when the Worker stops between sending and settling, or when a slow send did go. Cloudflare's binding takes no idempotency key, so two copies are accepted, and `unsure` stops a third.

**The outbox.** `sendWaiting` works in rounds of 5, sent side by side, each round three statements: claim, read, and one settle for all five. It takes answers before owner emails, the earliest due first, and skips a row whose `send_after` has not come. Since every failure moves `send_after` on, no run takes one row twice, and emails that are always refused cannot hold up the rest. It starts no round after 20 seconds and runs 8 at most: 40 emails, at most 26 statements, and under dev's 50 external requests even if a send counts as one. With no operator address it leaves owner emails unclaimed. Of the `owner_tickets` rows that are due it sends the newest and deletes the rest, so a backlog is one email; it deletes that one too when no ticket is `new`.

**`tidy`.** Retention comes first, so a mail service that is down never holds up deletion: tickets and limits past 12 months, 500 of each a run; `pending` rows past 72 hours to `failed`, and so are `sending` ones claimed over 5 minutes ago; owner rows deleted 7 days after `created_at`. It then answers, and sends under `ctx.waitUntil`. osn-api gives up after 10 seconds (`osn/api/src/services/ai-tidy.ts`), so the whole of `tidy` is under `waitUntil` too, as `run` is in `musubi/ai/src/entry.ts:60`.

## The inbox

| Route | Does |
|---|---|
| `GET /` | Uncleared limits, each with how many tickets cite it and how many of them wait, then waiting tickets, the longest waiting first, 50 a page. Tickets citing one limit and day are one row. |
| `GET /tickets/:id` | The ticket, its messages, the state of each emailed answer, the form |
| `POST /tickets/:id/answer`, `/close`, `/delete` | Each form carries the newest message's id and a random key. A `GET` of a path that only takes a `POST` redirects to its page, since Access returns there after a sign-in. Then a 303 to where the owner was. Delete goes through `GET /tickets/:id/delete`, which asks first |
| `GET /limits/:kind/:day` | The alert, its tickets, 40 at most, and one form that names each ticket and its newest message. A larger group is answered in turns |
| `POST /limits/:kind/:day/answer`, `/clear` | As above |
| `GET /search` and `POST /search` | By exact reference, or by address without regard to case. The term goes in the body, never in a URL |
| `GET /style.css` | The stylesheet, behind the same check |

It follows `musubi/social/DESIGN.md`: the colour tokens of §Colour for light and dark by `prefers-color-scheme`, the system font, one filled button on a page, 44px targets, and ink field edges. Words on each alert come from `limits.ts`: `cire_mail`, "Cire's emails for the day are used up. Buy Resend Pro, then raise the cap."; `cire_free_ai`, "Free weddings used today's shared AI. Raise the daily amount if you want more."; `signed_out_tickets`, "200 signed-out tickets arrived today. The form is closed until 00:00 UTC, or until you delete some." The group form carries: "Answer about the limit, never about one guest or address."

## Not covered by the spec

Each has a test in the task that owns the code.

- A message made of markup, a right-to-left override, or 4,000 characters with no space: escaped, isolated with `dir="auto"`, and wrapped (S9, and the browser flow).
- A subject name or address holding a line break, which would otherwise start a new email header: refused as `bad_request` (S10).
- Access's keys cannot be fetched: 503, and never a pass (A6). An empty key set is a 403, the same as an unknown key: `jose` cannot tell them apart.
- A form left open overnight: the Access token has expired, and Access's sign-in replaces the POST. The text is lost, and the sign-in returns to the ticket. The page says how long the session lasts; the owner sets it to 24 hours in Access.
- Turning `SUPPORT_ENABLED` off with tickets waiting: the inbox still opens (S11).

## Failure modes tested in isolation

`access.ts` alone (`musubi/support/tests/access.test.ts`), because a wrong pass is silent:

- **A1** no token. **A2** a token signed by another key. **A3** the right key with another audience, or another issuer. **A4** an expired token. **A5** `alg: none`, and `HS256` signed with the public key. **A6** the key endpoint fails (`unavailable`), or is empty (`refused`). **A7** the right token with another email. **A8** each setting missing in turn. **A9** the right token passes, with the email in capitals.

Everything else is reached through the bundle, but for the two measurements named under S21.

## Tests on workerd (`tools/local-support/tests/d1/`)

S1 to S8 are the invariant table's rows. **S9** markup in every field that reaches the inbox comes out escaped. **S10** inputs that do not decode. **S11** the flag, with both of Cire's deletions and `raiseLimit` working while it is off. **S12** every method of each class called on the other fails as not a method, and each customer method with another person's ticket, another product's and a signed-out one's answers `not_found`, byte for byte the same as an unknown id. **S13** `forget`, `forgetPeople` and `forgetSubjects`: search every column of every table for the deleted id and name. **S14** `exportRows` pages through 450 tickets of three products and senders without a gap or a repeat. **S15** `tidy` deletes at 12 months and keeps the day before. **S16** logs and spans of the whole run hold none of six marker strings: a message, an address, a name, a reference, a profile and a subject id. **S17** an inbox `POST` with no `Origin`, `null`, or another, changes nothing. **S18** an address is found by search in another case. **S19** each class refuses the other's senders. **S20** a group of 40 with addresses, one `tidy` with 40 emails waiting, and `forget` of 200 profiles each stay within 50 statements, `open`, `openSignedOut` and `writeAgain` each write in one round trip, D1's own count holds what a group's answer, its page, the waiting list, an export and the tidy-up's delete read on a table of hundreds, and `tidy` has deleted a ticket past 12 months by the time it answers, while every send hangs. **S21** the From of every email is one of the two senders, which the stand-in checks.

S20's counts, S16's spans, each case that commits something between two statements and each that stops the clock run in the test's own process, since the Node handle sees none of the bundle's statements or spans: `tools/local-ai/tests/d1/support/measured-d1.ts` and `capture-spans.ts` do this for AI.

Each race in the table is run in both orders, not assumed: S4 commits a customer's message after the page is drawn, stamped before the newest one on it; S3 retries a `writeAgain` after an answer; S7 settles an old claim after a new one, loses a claim twice, and puts five answers that are always refused ahead of a good one, which goes out in the same run.

Time is moved by back-dating rows through Miniflare's D1 handle, never by a clock in the product. Every case appends to `e2e-artifacts/support/results.json`, with ids, references and outbox keys replaced by their order of appearance, and times, hours, days and codes made from them left out (`tools/local-ai/tests/d1/support/results.ts` scrubs by field name, which misses the keys), so two runs give the same file.

The email stand-in is a `wrappedBindings` entry named `EMAIL` on the support Worker's own config. Its script posts each message to a Node function, checks `from` against the two senders as Cloudflare does, and throws an `Error` with the `code` that function chose. A plain service binding will not do: probed on Miniflare 4.20260730.0 at compatibility date 2025-03-01, it drops `code`, and `wrappedBindings` keeps it. `send` is given `{ from: { name, email }, to, subject, replyTo, text, html }` (`EmailMessageBuilder`, `@cloudflare/workers-types`), not the REST shape in `shared/email/src/cloudflare.ts`.

---

### Task 1: The package, its tables and the Access check

**Files:** `musubi/support/` without `inbox/`, `tickets.ts`, `limits.ts`, `owner.ts` and `outbox.ts`; root `package.json`.

**Produces:** the schema above; `contract.ts`;

```ts
// env.ts
export interface InboxConfig { readonly team: string; readonly audience: string; readonly operator: string; readonly origin: string }
export const inboxConfigOf: (env: Env) => InboxConfig | null;
// access.ts
export type AccessVerdict = "allowed" | "refused" | "unavailable";
export const verifyAccess: (request: Request, config: InboxConfig | null, keys?: JWTVerifyGetKey) => Promise<AccessVerdict>;
```

The token is read from the `Cf-Access-Jwt-Assertion` header alone, never from a cookie. The keys come from `https://<team>/cdn-cgi/access/certs` through `jose`'s `createRemoteJWKSet`, made once per isolate and team.

- [ ] Write A1 to A9. Run `bun run --cwd musubi/support test:run`: fails, no module. Commit.
- [ ] Create the package. `bun add jose@6.2.19 --exact --cwd musubi/support`. Write the schema, `db:generate`, `env.ts`, `access.ts`, `contract.ts`. Copy `musubi/ai/tests/db/ddl-lockstep.test.ts`.

**Check:** `bun run --cwd musubi/support test:run` passes. Commit.

### Task 2: The local runner and the failing cases

**Files:** `tools/local-support/`, a skeleton `entry.ts`, `musubi/infra/src/support-worker.ts` and its export, `musubi/infra/tests/support-bundle.test.ts`.

**Produces:** `startLocalSupport(options): Promise<LocalSupport>` with `cire.call(method, ...args)`, `musubi.call(method, ...args)`, `inbox(path, init?, token?)`, `email.next(reply)`, `email.sent`, `db`, `logs`, `stop()`; and `bun run --cwd tools/local-support start`, which serves both classes and the inbox on port 8792 (8791 is `@tools/local-ai`), adding a valid token to each inbox request. Register it in `shared/dev-urls` (`DEV_APPS`, name `support.musubi`, and `app-env.ts`) with its `portless` key. `SUPPORT_INBOX_ORIGIN` is its own dev URL. The bridge keeps `tools/local-ai/src/bridge.ts`'s `Host` and forwarded-for checks on every path, since it hands out an owner's token. It refuses an `Origin` on `/cire/*` and `/musubi/*` alone, and passes the inbox's through for the Worker to judge.

- [ ] A skeleton whose every method answers `unavailable` and whose inbox answers 503.
- [ ] Write S1 to S21, and the bundle's size (dev allows 3 MiB compressed, maps included). The half of `ai-bundle.test.ts` that evaluates the dev stack (MA2) is Task 5's, which declares the Worker.

**Check:** `bun run --cwd tools/local-support test:d1` boots the Worker and every case fails on its own assertion. A case that passes against the skeleton proves nothing: strengthen it. Commit.

### Task 3: Tickets, limits, the outbox and the inbox's routes

**Consumes:** Tasks 1 and 2. **Produces:** every method of both classes, and

```ts
// owner.ts
waiting(db, { after?: { since, row } }); ticketById(db, id); group(db, kind, day);
answerTicket(db, { ticket, seenMessage, sendKey, text });
answerGroup(db, { kind, day, seen: { ticket, message }[], sendKey, text });   // INSERT … SELECT over json_each
closeTicket(db, { ticket, seenMessage }); deleteTicket(db, { ticket, seenMessage }); clearLimit(db, kind, day); search(db, term);
// outbox.ts
sendWaiting(env, db): Effect<void, StorageFailed>;
```

References are `CS-` and six characters of `23456789ABCDEFGHJKMNPQRSTVWXYZ` from `crypto.getRandomValues`, tried again once on a clash. A write that adds an outbox row calls `sendWaiting` under `ctx.waitUntil`.

- [ ] The four templates in `shared/email`, with their cases in `templates.test.ts`. `support-answer` holds the answer, the reference and the day the person wrote, never their own words.
- [ ] Implement.
- [ ] Build every inbox route in `inbox/routes.ts`, each after `verifyAccess` and each POST after the `Origin` check, with `html.ts` and plain unstyled pages. S3 to S6, S8, S11 and S16 reach the owner's side through them, never by calling `owner.ts`.

**Check:** S1 to S21 pass, and `bun run --cwd shared/email test:run`. Commit.

### Task 4: The inbox

**Files:** `musubi/support/src/inbox/{pages,style}.ts`, `tools/e2e/`.

A `designer` owns this task: it changes how a screen looks, and loads `design-system` first.

- [ ] Design the pages Task 3 left plain. The routes and what each form carries stay as they are.
- [ ] Add `support: 8792` to `PORTS`, and to the ports `apisOnLoopbackAlone` checks (`tools/e2e/src/launcher.ts`), and start `@tools/local-support` in the E2E stack, off the suite clock as `billing` is (`tools/e2e/src/stack.ts:143`): workerd reads the real clock. Write `tools/e2e/tests/flows/support-inbox.flow.ts`: seed six tickets citing today's `cire_mail`, its code read from the page and masked in screenshots and results, one plain ticket and one made of markup through the bridge; answer the group once; answer the plain one; try a stale answer; submit a real form of every kind, which alone proves the `Origin` a browser sends; close; search by address; delete. No organiser or Musubi sign-in, so the sign-in caps in `flows.test.ts` stand. It screenshots each page at 1280px and 390px, light and dark, and reaches every control by keyboard and by its accessible name; the suite has no axe check.

**Check:** S1 to S21 still pass; `bun run test:e2e` passes with the flow's screenshots in `e2e-artifacts/`. Run `test:d1` twice: `results.json` is the same. Commit.

- [ ] Take each guard out once, see its named case go red, and put it back: the `Origin` check (S17), `escapeHtml` (S9), the profile in `read` (S12), the seen message in both answers (S4, S5), the count inside the insert (S2). Take out `unsure`'s limit (S7) and the retention-first order (S20) too. Record the seven in `NEW-FEAT.md`.

### Task 5: Dev deploy, and osn-api's side

- [ ] Write the failing tests: the dev stack declares `MusubiSupport` and `MusubiSupportDb`, with osn-api's `SUPPORT` bound to the class `MusubiSupport` and `EMAIL`'s `allowedSenderAddresses` equal to `SUPPORT_FROM_CIRE` and `SUPPORT_FROM_MUSUBI`, and production declares none of them; the inventory's three optional names are on `musubi-support` alone and forbidden on every other row; `osn/api/tests/routes/health-support.test.ts` (no bearer 401, bound `{ ok: true }`, none bound 503, a throw 503).
- [ ] Update every test that holds an exact list, and weaken none. Find them by the AI Worker's names: `git grep -lEi 'musubi[-_]?ai|musubi/ai|local-ai|AiAccount'`, over every file type. Each hit gets a support entry or a written reason in `NEW-FEAT.md`. Hosts: `git grep -ln 'pulseLanding'`, and `shared/infra/tests/production-sites.test.ts:122`, which compares the keys.
- [ ] Declare the Worker: name `musubi-support-dev`, `domain: hosts.musubiSupport`, `crons: []`, `workersDev: false`, `previewUrls: false`, query strings redacted, invocation logs off; its database `musubi-support-db-dev`. Declare it before osn-api.
- [ ] osn-api: `SUPPORT?: SupportBinding` in `worker-app.ts`; `/health/support`; `tidySupport` in `scheduled`, beside `tidyAi`.
- [ ] The surface `musubi_support` (dev only, paths `^musubi/support/`), its smoke target through `/health/support`, the step and record job in `deploy.yml`, and `@tools/local-support` in the `ci.yml` leg that runs `@tools/local-ai`, with its artifact and that leg's `expect` raised from 13 to 14.
- [ ] `musubi/infra/tests/workerd/support-binding.ts`, beside `ai-binding.ts`, both run by `bindings.test.ts` on one boot of osn-api with both Workers behind it: `/health/support` over the binding, a scheduled run that deletes a ticket past 12 months, and `expectTypeOf<MusubiSupportCalls>().toExtend<SupportBinding>()`. The bundle test's stack half.
- [ ] Add `musubi-support-db-prod` to the databases `agent-guard.ts` names, and its case.

**Check:** `bun run --cwd musubi/infra test:run` and `test:d1`, `bun run --cwd shared/dev-urls test:run`, `bun run --cwd shared/infra test:run`, `bun run --cwd osn/api test:run` and `bun run test:scripts` pass, then `bun run typecheck`, `bun run lint`, `bun run fmt:check`. Commit.

### Task 6: Pages and changesets

- [ ] With `write-wiki`: a new `wiki/musubi/support.md` (the contract, states, the outbox, the inbox, how to turn it on), linked from `wiki/index.md`. Update `wiki/shared/{email,monorepo-structure,dev-environment,infrastructure-as-code,free-tier-limits}.md`, `wiki/compliance/{access-control,data-map,retention,subprocessors}.md` and `wiki/shared/observability/metrics.md`. `dev-environment.md` §5 gains the inbox host.
- [ ] Changesets: `@musubi/support` and `@tools/local-support` minor; `@shared/email` minor; `@musubi/infra`, `@shared/infra`, `@shared/observability`, `@shared/dev-urls`, `@osn/api`, `@tools/e2e` and `@tools/merge-desk` patch.

**Check:** `git diff --name-only origin/main...HEAD | bash scripts/changeset-required.sh`, and `bun scripts/check-wikilinks.ts`.

## Observability

- Spans `musubi_support.<method>`, `musubi_support.inbox.<page>`, `musubi_support.send`. Attributes: product, sender, outcome. Never an id.
- `musubi.support.tickets { product, sender, outcome }`, `musubi.support.emails { kind, outcome }`, which counts how each try ended and once more an email given up, `musubi.support.inbox { page, outcome }`, each a closed string type.
- `Effect.logError`: the database failed, a send failed (`kind`, `code`), an email given up after 72 hours, Access's keys unreadable, inbox settings missing. `logInfo`: a refusal, with its reason.
- Add `replyTo`, `reply_to`, `operatorEmail`, `subjectName` and `subject_name` to `REDACT_KEYS`.

## Review Focus

- `access.ts`: any path that serves a page or a write without `allowed`.
- `MusubiSupport` reaches every product's rows. No shared base class may put `forget` or `exportRows` on `CireSupport`.
- `not_found` for another person's ticket: the same answer, and no write (`read_at`) on the way.
- The group answer: one batch, and nothing the owner has not seen.
- Every place customer text meets HTML or an email header.

## Decided

- Spec §Decisions, 1 to 15: the owner, 2026-12-30.
- "Only the person who wrote" can read a ticket: the owner.
- Answers go by Cloudflare, with no receipt to the sender: the spec, approved by the owner.
- The inbox is server-drawn HTML with no script: the spec.
- The stress-plan findings and what each changed: `2026-12-30-customer-support-1-plan-review.md`, beside this file.
- The inbox joins the second Access application on dev, whose policy admits the owner: approved by the owner. No code changes if they choose another.
- Assumed, for the owner to correct: the first ticket in an hour emails the owner at once, unless an email held over from an earlier hour has used up this one. Then the first ticket is announced, as every later one in an hour is, after the hour ends, by the next ticket or by osn-api's six-hourly run, so up to six hours late. The inbox shows it at once. Sooner needs a timer the dev account has no room for.
- A person's 500 messages in a ticket, and an answer of its own past them; `invocationLogs: false` for this Worker: 2026-12-31.
- An email may go twice after a crash: this plan, since the binding takes no idempotency key.

## Done when

- A1 to A9 and S1 to S21 pass, twice, with the same `results.json`, and the inbox flow passes with its screenshots.
- A merge deploys `musubi-support-dev`, and `/health/support` answers `{ ok: true }`.
- On dev, after the owner's actions, the inbox opens for the owner through Access and for nobody without it. No Worker can open a ticket until phase 2 binds `CireSupport`, so a delivered answer is that phase's proof.

## Owner actions

After the merge, on the dev account: verify your address (`bunx wrangler email routing addresses create <address>`, then the link in the email); set up both sending domains, `bunx wrangler email sending enable cire.<DEV_DOMAIN>` and the same for `musubi.<DEV_DOMAIN>`, without which every email is refused; add the inbox's host to an Access application with your email policy (the second application has room); then set `SUPPORT_OPERATOR_EMAIL`, `SUPPORT_ACCESS_TEAM` and `SUPPORT_ACCESS_AUD` on the `dev` GitHub Environment. The session sets the three values itself once you give it the team name and the audience tag.

After the merge, install the agent hooks and the merge desk again, since both run from installed copies: this phase changes `scripts/agent-guard.ts` and `tools/merge-desk/index.ts`. The desk's command is `bun tools/merge-desk/index.ts install`. The pull request lists both under the owner's actions.
