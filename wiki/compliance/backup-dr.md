---
title: Backup + Disaster Recovery (SOC 2 A1)
tags: [compliance, soc2, backup, dr, availability]
related:
  - "[[index]]"
  - "[[soc2]]"
  - "[[breach-response]]"
  - "[[retention]]"
  - "[[account-deletion]]"
  - "[[account-deletion-laws]]"
  - "[[production-deploy]]"
  - "[[cire-billing]]"
  - "[[cire-auth]]"
  - "[[dsar]]"
last-reviewed: 2026-12-22
---

# Backup + Disaster Recovery

SOC 2 Availability (A1) requires a documented backup + DR posture with
evidence of operating effectiveness — that is, you have run the restore
drill and it worked.

## Targets

| Metric | Initial target | Stretch | Notes |
|---|---|---|---|
| RPO (max acceptable data loss) | 24 h | 1 h | D1 Time Travel restores a production database to any minute of the last 30 days |
| RTO (max acceptable downtime) | 4 h | 1 h | Service redeploys can be fast; data-restore is the bottleneck |
| Backup retention | 30 d | Same | D1 Time Travel on Workers Paid. The privacy notices state 30 days, so a longer retention changes them first |
| Off-region copy | Weekly | Daily | None today: D1 Time Travel, inside Cloudflare, is the only copy of each database |
| Restore drill cadence | Quarterly | Monthly | Documented evidence per drill |

*Quoted 2026-11-19 from Cloudflare's [D1 Time Travel documentation](https://developers.cloudflare.com/d1/reference/time-travel/): Time Travel "is always on" and restores "up to 30 days in the past (Workers Paid plan) or 7 days (Workers Free plan)".*

## Today's posture (gap analysis)

| Component | State | Gap |
|---|---|---|
| Local-dev SQLite | Throwaway | Not in scope |
| Production databases: Cloudflare D1 (`osn-db-prod`, `billing-db-prod`, `cire-db`, `zap-db-prod`) | Deployed. D1 Time Travel is always on: it restores a database to any minute of the last 30 days on Workers Paid, the production account's plan ([[production-deploy#1.4 Workers Paid on the production account]]), and of the last 7 days on Workers Free, the dev account. Deleted rows stay restorable for that long | No copy outside Cloudflare, and no restore drill written up yet |
| osn-api's coordination store (a Cloudflare Durable Object: long-window rate limits, ceremonies, lockouts — [[coordination-store]]) | Ephemeral by design: every entry has a TTL of minutes to a day, 72 hours for a recovery disown token | OK — no DR needed. A lost store resets limits and drops ceremonies in flight, and every consumer fails closed while it is down. Rotated-session records are in D1, with the rest of osn-api's data |
| Cire object storage — Cloudflare R2 `cire-sheets` (guest spreadsheets) and `cire-assets` (invite images) | Deployed, with no object versioning and no second copy. The daily cron's orphan reconcilers permanently delete any object no `cire-db` row names once R2 says it is 7 days old, unless an operator has stopped them (below) or a run is held because the rows naming keys fell by more than half | No backup. Restoring `cire-db` to an earlier point (below) puts objects at risk |
| Other object storage (planned: R2 for avatars, event covers, message media) | Not deployed yet | Mirror across two regions |
| Cloudflare Workers Logs and traces | Vendor-managed, kept 7 days on Workers Paid ([[retention]]); nothing is exported | Out of our scope; nothing to restore |
| Cloudflare Email | Vendor-managed | Same |
| GitHub | Vendor-managed | Same; mirror code to a second host (e.g. Codeberg) for catastrophic-vendor scenario |

## Restore drill protocol

Quarterly. Documented under `wiki/compliance/dr-drills/<YYYY>-<Q>.md`.

1. Pick a backup from ≥7 days ago (this tests that we can restore a backup that old).
2. Set up a parallel environment (DB instance, services).
3. Restore from backup.
4. Smoke-test:
   - `/health` returns 200 on osn-api and zap-api, and cire-api's `GET /api/auth/session`
     returns 200 `{"signedIn":false}` (cire-api has no health route). `/ready` checks no
     dependency on any service ([[observability-setup]]), so it proves nothing here.
   - A test account can log in via passkey.
   - A test event can be created in Pulse.
   - A test message can be sent in Zap (once Zap M1 ships).
   - ARC verification works between services.
   - JWKS endpoint serves the right keys.
5. Time the restore. Compare against RTO target.
6. Tear down.
7. Write up: what worked, what didn't, what to fix.

## Failure modes and mitigations

| Mode | Mitigation |
|---|---|
| Database corruption | Restore the database with D1 Time Travel to a minute before the corruption, within the last 30 days |
| Database accidental delete (DROP TABLE, etc.) | Same; 7-day soft-delete policy on user actions reduces blast radius |
| Restoring any production database (D1 Time Travel) to an earlier point | It undoes every deletion made since that point. A deletion the restored database still records as due (an account in its 7 days, a soft-deleted wedding, guest data past its date) runs again at the next sweep once the runbook's stop is lifted, unless a replay's hold keeps it; when osn-api's and cire's databases are both restored, cire's erasure takes the restored seats again, but does not email an owner of a wedding whose payout account holder it takes a second time: it marked each owner it told in cire's deletion-record bucket, which the restore does not rewind, within the limits that section gives ([[#Deletion records outside the databases]]). A deletion asked for after the restore point is undone in the database: that account, wedding or guest detail comes back live. Each such request is recorded outside the database ([[#Deletion records outside the databases]]), and the operator's replay applies the records again for osn-api, zap-api and cire-api, leaving to a person what a record cannot settle ([[#Runbook: replay the deletion records after a restore]]). So a restore is the owner's decision, made knowing this, and each lost deletion is repeated before the restore counts as done |
| Restoring `billing-db-prod` (D1 Time Travel) to an earlier point | It undoes every `forget` the billing Worker finished after that point: the erased organisation's customer row, subscriptions and grants come back, while its Stripe customer stays deleted. Nothing outside the database records a `forget`, and no step applies one again: osn-api deletes its queued forget once the Worker answers `ok: true` ([[account-deletion#Organisation billing]]); englishstreetventures/osn#2733 adds the record and its replay. Until then nothing says which organisations a restore brings back, so a restore of it is the owner's decision, made knowing that. Today a restore undoes nothing: production checkout is off, so the database holds no customer, subscription or grant row, and no production Worker calls it: osn-api's `forget` waits for englishstreetventures/osn#2773 ([[cire-billing#Production]]) |
| Restoring `cire-db` (D1 Time Travel) to an earlier point | Rows written after the restore point are gone, so the R2 objects only they named look orphaned: the cire cron's reconcilers delete those already 7 days old at the next 04:00 UTC run, and the rest as they reach 7 days. See the runbook below |
| A cron run finds the rows naming a bucket's objects fell by more than half (a bad migration, a wrong bulk delete, a partial restore) | That reconciler deletes nothing, keeps the count from before the drop and emails `CIRE_OPS_EMAIL` every run it holds. The hold ends when the rows recover to half, when an operator deletes the bucket's position object (`reconcile/imports-position.json` in `cire-sheets`, `reconcile/assets-position.json` in `cire-assets`), or after 7 held runs, when deleting resumes and a last email says so. If the loss was a mistake, stop the reconcilers as the runbook below says |
| Region outage | None planned. Each D1 database has one primary, in Oceania; Cloudflare's read-only copies in other regions take no writes. No stack sets or checks a production database's region: the owner makes each in Oceania, `billing-db-prod` included ([[production-deploy#2.5 The billing Worker and its database — OWNER STEP before the first release that declares them 🔑]]) |
| Cloud provider outage | Document recovery into a second cloud (planned; long lead-time, accept 24+h RTO) |
| Domain takeover | Registrar lock + WebAuthn + alert on DNS change |
| Auth-key compromise (signing keys) | Rotate; revoke ARC kid; downstream JWKS caches keep the old key up to 5 min, so redeploy each downstream Worker to clear them sooner (see `production-deploy.md` §1.2) |
| Total OSN compromise | Backups are encrypted at rest; restore to clean infra; communicate per [[breach-response]] |

## Runbook: stop the R2 reconcilers around a `cire-db` restore

The daily cron's two R2 orphan reconcilers permanently delete `cire-sheets` and `cire-assets` objects no `cire-db` row names. Stop them before restoring `cire-db`, so the objects only the lost rows named survive. The wedding purge has a stop of its own, `sweep/stop` in `cire-deletion-records`, which the replay runbook puts in the same step ([[#cire-api, after a restore of cire-db]]). Every other cron job, retention included, keeps running.

1. **Stop both**, in the tier being restored — production `cire-sheets` and `cire-assets`, dev `cire-sheets-dev` and `cire-assets-dev`:

   ```bash
   printf 'restore\n' | bunx wrangler r2 object put cire-sheets/reconcile/stop --pipe --remote
   printf 'restore\n' | bunx wrangler r2 object put cire-assets/reconcile/stop --pipe --remote
   ```

   `--remote` is required: without it wrangler writes to local storage, reports success, and nothing stops. No deploy touches these objects, so the stop holds until you remove it.
2. **Check** with `bunx wrangler r2 object get cire-sheets/reconcile/stop --remote --pipe` (and the same for `cire-assets`). The next 04:00 UTC run logs `r2 reconcile stopped` and, where `CIRE_OPS_EMAIL` is set, emails it with the stop's age in days.
3. **Restore** `cire-db`, and replay its deletion records ([[#cire-api, after a restore of cire-db]]). An upgrade the billing Worker sold since the restore point keeps its payment and loses its sale record and tier. The Worker holds it as `completed` and never sends it again, and a settle that does meet one writes nothing and logs `upgrade settle for a completed purchase with no sale` at error ([[cire-upgrades#The settle table]]). So a person goes through the payments made since that point in billing's Stripe dashboard and raises each tier with `grant-tier.ts`.
4. **Keep what must be kept.** Copy any object the restored rows no longer name and that must survive into a dedicated R2 bucket in the same Cloudflare account, bound to no Worker and with public access off, readable only through the operator's Cloudflare login; restore it into `cire-sheets` or `cire-assets` under rebuilt rows, then delete the copy and its bucket — once the rows are rebuilt, and within 30 days at most ([[retention]]).
5. **Lift the stop** within **14 days**: orphaned guest data is not removed while it is in place. Delete both objects:

   ```bash
   bunx wrangler r2 object delete cire-sheets/reconcile/stop --remote
   bunx wrangler r2 object delete cire-assets/reconcile/stop --remote
   ```

   Do not write a stop object again to extend it: its age, which the daily email reports, counts from the last write.

The 14-day limit is this runbook's, not the code's: nothing lifts a stop by itself, and the daily email is the reminder. `CIRE_R2_RECONCILE_DISABLED` in `cire/api/wrangler.toml` turns both reconcilers off for a whole tier through a reviewed deploy; it is not the emergency route, and a dashboard edit of it is written back by the next deploy. Never `wrangler secret put` that name.

## Deletion records outside the databases

A D1 Time Travel restore takes a database back to an earlier minute, and with it every erasure request accepted since. So each product's API Worker records every erasure request it accepts, and each withdrawal of one, in a private R2 bucket of its own, before it writes the request to its database ([`shared/db-utils/src/deletion-records.ts`](../../shared/db-utils/src/deletion-records.ts)). cire-api also records a guest's unsubscribe, after its write (below). A restore of one database leaves that product's records in place.

| Bucket | Worker | Records |
|---|---|---|
| `osn-deletion-records` | osn-api | `DELETE /account` (`account_deletion_requested`), `POST /account/restore` (`account_deletion_withdrawn`). No route writes a `profile_deleted` record until englishstreetventures/osn#2989; a replay applies each one the bucket holds |
| `cire-deletion-records` | cire-api | "Remove my Cire data" as a host (`organiser_data_removed`) and as a guest (`guest_links_removed`), an operator's erasure of a payout account holder's Cire data (`cire_data_erased`), a wedding's delete and restore (`wedding_deleted`, `wedding_restored`), a guest's removal of their own email address (`guest_email_removed`), an unsubscribe from a wedding email's link (`guest_unsubscribed`), osn-api's account erasure (`account_erased`); and, under `owner-notices/`, the mark that a wedding's remaining owners were told an erasure took their payout account's holder (below) |
| `zap-deletion-records` | zap-api | osn-api's account erasure (`account_erased`) |

Dev buckets take a `-dev` suffix. Each is declared by its product's Alchemy stack, bound to its API Worker alone as `DELETION_RECORDS`, with no public access, CORS or custom domain ([[infrastructure-as-code]]); production's were created once by the owner and are adopted ([[production-deploy#2.4 Deletion-record buckets — OWNER STEP before the first release that declares them 🔑]]).

- **What a record holds.** The kind, the time it was accepted, and ids: the account, profile, wedding, guest or job it names; for a guest's unsubscribe, the wedding, the unsubscribed mailbox's hash (`mailboxKey`: the SHA-256 of the wedding id and the mailbox, as `email_suppressions` holds it, [[cire-guest-comms#Suppressions]]) and the account the email went to, or none; and, for an account deletion, the person's answers to its open actions as action ids and choice tokens, a successor's profile id among them. Cire's three erasures of an account ("Remove my Cire data", an operator's `cire_data_erased` and osn-api's `account_erased`) also carry their outcome, written over the record under its own key once the call returns or stops (a failed write of it is tried once more): the weddings the call deleted; each seat of the account it removed, as a wedding and a profile, in its weddings' batches and in its clean-up alike; a wedding whose batch failed or did not answer; whether the account's clean-up ran; and whether the erasure finished. A record lists only what the database confirmed in its own answer, a statement's `RETURNING` in a batch that answered; whatever is in doubt it marks unsettled, for a person to decide. A call takes at most three owned weddings and 200 seats below owner, so every seat it removes fits its record; a call that leaves more answers not finished and the next call writes its own record. The encoder refuses any value that is not an id, a time, a flag, a fixed token or, for a guest's unsubscribe, the mailbox's hash in lower-case hex, so no name, handle, email address, IP address, wedding slug or free text reaches a bucket. Records are pseudonymous personal data ([[retention]], [[data-map]]).
- **How long.** Each bucket's lifecycle rule deletes a record 31 days after it is written: Time Travel's 30-day window, and a day to apply the records after a restore. The rule covers the whole bucket (prefix empty), so cire's marks go after 31 days too. Cloudflare's [R2 object lifecycles](https://developers.cloudflare.com/r2/buckets/object-lifecycles/) documentation says an object is typically removed within 24 hours of its rule coming due.
- **The owners' email mark (cire).** When osn-api's account erasure takes the owner seat of the person who connected a live wedding's payout account, cire emails the wedding's remaining owners ([[account-deletion#What each app does]]). A restore of cire's database puts that seat back, and the next erasure call takes it again. So before the email, cire-api reads a mark for the wedding and account at `owner-notices/payout-holder-erased/<SHA-256 of the two ids>.json`, mails only the owners the mark does not hold, and then writes it again with each owner a copy went to added ([`cire/api/src/lib/owner-notice-markers.ts`](../../cire/api/src/lib/owner-notice-markers.ts)). So an owner removed before the first email, whom the restore seats again, is told by the next call, and no owner told is told twice. The key names no one. The object holds the wedding id, the erased account's id, the time, a fixed kind and, for each owner told, the HMAC-SHA-256 of `<wedding id>:<profile id>` under `CIRE_OWNER_NOTICE_MARK_SECRET`, and nothing else: other people's ids sit in the bucket only as these digests. The key is a cire-api secret the bucket does not hold, so reading the bucket does not tell which profiles a digest stands for; the wedding id in the input makes one owner's digest differ from wedding to wedding, so marks cannot be joined on an owner across weddings. Cire-api, which holds the key, can still recompute any owner's digest, so the digests are pseudonymous personal data. The bucket is private and bound to cire-api alone. Without the key, cire-api reads and writes no mark and mails every owner, so it never writes an unkeyed digest; the stacks refuse to deploy cire-api without it ([[production-deploy#5.12 The owner-notice mark key 🔑]]). A rotated key makes every kept digest stand for no one, so within a mark's 31 days a call after a restore can mail its owners once more. A mark is deleted 31 days after its last write, digests and all. A mark written at a send stops a second email for a call that lands within about a day of a restore made 30 days later; osn-api's deletion sweep runs every 6 hours, 50 jobs a pass, jobs that failed before last, so after a long rewind with a backlog a call can land later than that, and the owners get one more email. A mark that cannot be read lets the email go to every owner; the notice then reads it once more and adds to it if it is there, and writes it afresh only when it still cannot be read, which drops the owners it held. One that cannot be written costs at most one more email each after a restore; each failure logs `owner notice marker read failed` or `write failed` with its reason and no id.
- **When the record cannot be written.** An erasure request is refused with 503 and nothing is written: no request is accepted without its record. A withdrawal (keeping an account, restoring a wedding) tries its record once more, then goes ahead and logs the failure, since a withdrawal works only inside its window. A request the database refused after its record was written — a guarded write losing a race, a refusal only the write can make — deletes its record again. A database error leaves the record, since the write may have landed and a deletion the database took must stay on record; the person was told it failed and may try again. A write to the bucket that timed out may still land: a request's object is then deleted once it does, best effort, since the delete is not held past the request on Workers. A withdrawal's stays, since the withdrawal went ahead, unless the database refused the withdrawal itself; then it is deleted once it lands, best effort too. So does a guest's unsubscribe's: the kinds kept when late are the two withdrawals and `guest_unsubscribed` (`KEPT_WHEN_LATE`). A guest's unsubscribe is the one record written after its database write: the unsubscribe's batch runs first, and only a batch that changed something other than a time (a row written, an address cleared, a link stopped) writes a record, in one try, after the page answers. One that cannot be written is logged and counted, and the unsubscribe stands, as the owner decided on 2026-12-18; a repeat that finds the mailbox stopped writes none. A cire erasure whose payout rule stopped it before it removed a seat did nothing, and its record is deleted too. Each failure logs `deletion record write failed` (or `discard failed`, or `settle failed` when an outcome or a cire deletion could not be written) with the kind and, when the store failed, the record's key, which names no one (a failed discard or settle names the store's reason too), so an operator can find a stray record; osn-api and cire-api keep these in Workers Logs for 7 days, and zap-api, whose logs are off, answers osn-api's fan-out 503, which osn-api logs and retries.
- **After a restore.** The operator's replay reads a bucket and applies the records again ([[#Runbook: replay the deletion records after a restore]]): osn-api's, zap-api's and cire-api's. It lists `records/` alone: cire's bucket also holds the owners' email marks, which are not records. A record's time is taken before its write to the bucket and its database write, which can take up to the store's 5-second timeout and a batch longer, so the window starts a minute before the restore point; it ends when the restore finished, so no record of the live traffic after the restore is read. A withdrawal or a guest's unsubscribe goes ahead when its record cannot be written, so before the replay runs, the operator reads the `deletion record write failed` lines of those kinds (`account_deletion_withdrawn`, `wedding_restored`, `guest_unsubscribed`) since the restore point, while Workers Logs still hold them. A restore also undoes changes that are not erasure requests — a passkey removed, a connection ended, an organisation invite declined or withdrawn, a guest's put-back of an address, a confirmation that lifts an unsubscribe (its mail stays stopped, the safe side) — and no record covers those. A sign-out or a revoked sign-in has no record either: cire's replay ends every session and clears every link's account address instead ([[#cire-api, after a restore of cire-db]]).
- **What a replay applies.** A replay applies what the record says was done, bounded to the ids it lists, never "run the service again and see": the restored rows can differ from the rows the original call read, and the services decide some outcomes from the rows. For each kind:

  | Kind | A replay |
  |---|---|
  | `account_deletion_requested` | Schedules the deletion job again with its time, its answers and its hard-delete time. The hard delete then applies its rules to the rows as they stand at that time, as it would have; it removes an organisation only when no member of another account is left in it. |
  | `account_deletion_withdrawn` | Cancels that job alone, inside its window as at the record's time, and not once the restored job's purge has started. |
  | `profile_deleted` | Deletes that profile alone, with its connections, blocks, organisation memberships and invites, OIDC consents and authorization codes. When the restored rows hold it as the account's main profile, the oldest profile left becomes the main one. It asks cire-api to end that profile's sign-ins there and delete its guest links and, when the account's consent to cire named that profile, to end the other profiles' sign-ins too and clear the account's address from its guest links ([[sessions#Sign out everywhere else reaches cire]]). Where the restored rows refuse it (the account's last profile, or an organisation owner, such as one that handed its organisation over after the restore point), it is counted for the operator. |
  | `wedding_deleted`, `wedding_restored` | Deletes or restores that wedding alone, as at the record's time. A delete applies to a live wedding and stamps the record's time and profile; a restore applies to a deleted wedding whose restore window was open at the record's time. A restore that finds the wedding deleted later than the record's time, to the second, leaves it deleted and counts unchanged: the record cannot have undone a later deletion. Neither checks the actor's seat: the restored rows cannot show it as it stood, and the record proves the live call passed. A wedding already as the record left it counts unchanged; a row the restored rows do not hold, or a restore past its window, goes to the operator `refused`. |
  | `guest_email_removed` | Removes whatever address the restored row holds and opts the guest out, except an address the guest gave themselves at or after the record's time, rounded up to the second: that one is the guest's own later choice, so it stays and the guest goes to the operator `refused`. The record's time draws the line, not the restore's end: the window reaches a minute before the restore point, so the restored rows can hold an address given after a removal in that minute. An address an organiser entered or imported since is removed and suppressed like any other. A guest the restored rows do not hold goes to the operator `refused` too. A dry run judges both cases the same way. |
  | `guest_unsubscribed` | Runs the live unsubscribe's statements again, once for the records of one wedding, mailbox and account, at the newest record's time ([[cire-guest-comms#Suppressions]]): from an email to an address, the mailbox is taken off every seat of the wedding and stopped there; from an email to an account, the account's links stop and the mailbox gets its row. No time it writes moves an earlier row's time back. It reads the spellings of the mailbox that links keep on the restored rows first; the call that finishes the run clears those addresses only after every record applied. It follows the live rules for what happened since the newest record, as `guest_email_removed` does: an address the guest gave themselves at or after its time, rounded up to the second, stays, and the mailbox is still stopped; a link made since is not stopped. A record whose wedding is gone counts unchanged and goes to no operator list; so does one the restored rows already hold. A dry run counts a record applied when its wedding stands. |
  | `guest_links_removed` | Deletes the guest account links naming the record's account id or one of its profile ids, and first clears `submitted_via_link` on the replies those links' seats sent. An address the account unsubscribed stays so, since that is kept by its hash and not on the link ([[cire-guest-comms#Suppressions]]). Nothing else: a link the restored rows hold for another account stays, and so does one linked at or after the restore's end, rounded up to the second, which only the guest can have made, with the mark on the replies sent through it. |
  | `organiser_data_removed`, `cire_data_erased`, cire's `account_erased` | Applies the outcome, by the rules for the records of one account below, and never infers. It deletes the weddings listed as deleted. It takes the seats listed in `removedSeats`, the clean-up's seats below owner among them, and no other seat, so a seat the call kept stays; a listed seat on a wedding another record leaves unsettled is taken too. A listed seat created at or after the restore's end, rounded up to the second, is a new seat another owner gave since: it stays and counts as another owner. A listed seat whose removal would leave a live wedding with no owner on the restored rows (an owner who joined after the restore point kept it live in the original) is not taken, and that wedding goes to the operator. It applies nothing for a wedding in `unsettledWeddings`. For a record with no outcome (its Worker stopped mid-call, or the outcome's write failed twice and was logged) it applies only the end of the sessions rule 3 asks for. A record whose clean-up is `unsettled` adds no clean-up, while the weddings and seats it lists still apply by rule 1. Each goes to the operator. |
  | zap's `account_erased` | Erases again: every write is bounded by the profile ids, or deletes a chat whose only members on the restored rows are the person's profiles. |

- **Records of one account.** Cire's erasure of an account can take several calls, each with its own record, of any of the three kinds. A replay takes them together:
  1. It applies the union of their `deletedWeddings` and of their `removedSeats`. A wedding one record lists as unsettled stays unsettled unless a later record of the same account (by `at`) lists it as deleted: a later delete means the wedding was still live, so the unsettled batch did not delete it. A seat a record lists on that wedding does not settle it, since it says nothing about what the earlier batch did; that seat is still taken, by the no-owner rule, and the wedding still goes to the operator. A wedding settled by a later deletion is applied, and any seat the account's profiles still hold on it after that goes to the operator, since the later record lists only the seats its own call took.
  2. Then, once, if any of them says `cleanUp: done`, it runs the rest of the account's clean-up, without the clean-up's own seat delete (its seats are in `removedSeats`). It runs in the `account` scope if any `account_erased` record of the account says done, which deletes the account's guest account links and first clears `submitted_via_link` on the replies those seats sent; otherwise in the `all_but_payout` scope if any `cire_data_erased` record says done, which clears what the `account` scope clears but keeps the record of who holds a wedding's payout account where its holder still sits there as an owner; and in the `host` scope otherwise, which keeps guest account links and vendor listing claims. In every scope it takes only rows written before the restore's end, rounded up to the second: a guest link by `linked_at`, a reply's mark by the link it came through, a redemption by `redeemed_at`, a notice row by `updated_at`, a budget row by its day (before the day the restore ended), and every other row by `created_at`. A row written since stays whole, though it names the account: after `cire_data_erased` the person still has an account, and can link as a guest, be given a seat or open a wedding again. On a row the restore wrote, a value naming the account is cleared even when it was set since, since no column dates it.
  3. It deletes the account's organiser sessions, and the row that marks when each profile's were last revoked ([[cire-auth#Sign-in chain (click → cookie)]]), when any `account_erased` or `cire_data_erased` record of it exists, whatever that record's outcome says: the record is the accepted request to erase the account's Cire data, and no one else's data depends on those sessions. It also deletes them when any record says `finished: true`. And it clears every wedding deleter naming one of its profiles, on a wedding created before the restore's end, when any record says `finished: true`, without reading the restored rows' "no seat left" guard: such a record says the live call ran those statements. Otherwise the guard stands, and a seat the restored rows hold that no record lists keeps them, counted for the operator.
- **What the operator does with what the records leave open.** An unsettled wedding, an unsettled clean-up, a wedding a seat removal would leave with no owner, a wedding settled by a later deletion that still holds a seat of the account, and a record with no outcome each mean the records cannot say what the live call did, so a person decides. The replay leaves each such part as the restored rows hold it and still applies the rest of the account's records: it takes no step on an unsettled wedding, runs no clean-up for an unsettled one, does not take the seat whose removal would leave no owner or a seat on a wedding a later deletion settled, and applies from a record with no outcome only the end of the sessions rule 3 asks for. It names each to the operator by account and wedding id in the operator's own terminal; any output a CI job or log keeps carries counts only, never an id. For each, the person who runs the restore (on production, the owner; an agent only on dev):
  1. Looks, on the restored database, at the wedding's `deleted_at`, at the host seats (`wedding_hosts`) the account's profiles hold on it, and at how many owner seats on it are held outside the account, beside the account's records.
  2. Decides one of: run the account's erasure again on the restored rows, through the same service the original call ran and with no email hook, so it mails no one (an operator action, englishstreetventures/osn#2752; until it lands, by hand as step 11 of [[#cire-api, after a restore of cire-db]] proposes, where the owner confirms it), knowing it decides from those rows and takes every seat of the account, deleting the wedding when no other owner is left (for a `cire_data_erased` record, in its `all_but_payout` scope, which keeps an owner seat holding a live wedding's payout account beside another owner); or leave the wedding as restored, when its rows already show what the request asked (no seat of the account left, or the wedding deleted). When the wedding has no owner seat outside the account and no record lists it as deleted, the restore has removed the owner the original kept it for, and running again would delete another person's wedding: the operator keeps the wedding and the account's seat, and records it as an erasure left open until an owner returns: by count on the restore's issue, and by account and wedding id only in the private tracker. Whether and how to close it is the owner's call.
  3. Notes on the restore's issue how many cases were decided each way, with no ids.

## Runbook: replay the deletion records after a restore

The operator action `replay-deletions` (`.github/workflows/production-operator.yml`, [`scripts/production-operator.ts`](../../scripts/production-operator.ts)) applies a product's deletion records again after a D1 Time Travel restore of its database, by the rules of [[#Deletion records outside the databases]]. It calls `POST /internal/deletion-records/replay` on osn-api ([`services/deletion-replay.ts`](../../osn/api/src/services/deletion-replay.ts)), zap-api ([`services/deletionReplay.ts`](../../zap/api/src/services/deletionReplay.ts)) or cire-api ([`services/deletion-replay.ts`](../../cire/api/src/services/deletion-replay.ts)), under the `production` Environment's approval, call after call until done, and prints counts only, never an id. The three routes run each call through the shared engine [`shared/db-utils/src/replay-engine.ts`](../../shared/db-utils/src/replay-engine.ts). Each Worker's route is off (501) until its secret is set: `OSN_DELETION_REPLAY_SECRET` through `set-osn-api-secret.yml`, `ZAP_DELETION_REPLAY_SECRET` with `wrangler secret put` on `zap-api-production`, each also kept in the `production` Environment under the same name. `CIRE_DELETION_REPLAY_SECRET` is put for one run instead, on `cire-api-production` and in the `production` Environment, and deleted from both after it: the bearer can delete and restore weddings and erase seats, and a production release that ships cire-api refuses while the Worker holds it ([`shared/infra/src/secrets/inventory.ts`](../../shared/infra/src/secrets/inventory.ts), forbidden). That holds for every cire dispatch, a release of holds included.

**The hold.** A run's first live osn call holds every deletion job that stood at the restore point and that a withdrawal after it could have cancelled: its window open at the restore point, its purge not begun, requested before the restore finished. Neither deletion sweep reads or claims a held job, so a job whose withdrawal the restore undid, and whose record was lost, is never erased unseen. A request the replay schedules is held too when its record is older than the 7 days Workers Logs keep. Only the operator releases a hold, by the key `operator/holds.json` lists. While any due job is held, every cron run logs `account.deletion jobs held after a restore` with the count. The person can still cancel a held job inside its window.

Each step is the owner's on production; an agent runs this on dev only, and only as a dry run.

1. **Stop osn-api's deletion sweeps** before the restore, and read the stop back:

   ```bash
   printf 'restore\n' | bunx wrangler r2 object put osn-deletion-records/sweep/stop --pipe --remote
   bunx wrangler r2 object get osn-deletion-records/sweep/stop --remote --pipe
   ```

   The cron runs at 00:00, 06:00, 12:00 and 18:00 UTC: do not restore in the 15 minutes after one, while its sweeps may still be purging. Every run while the stop is in place logs `deletion sweeps stopped` with its age, at error level after a day: lift it within the day. A bucket that does not answer stops the sweeps too (`deletion sweep stop unreadable`).
2. **Note the restore point and when the restore finished.** `restore_point` is the minute `wrangler d1 time-travel info` ran for the bookmark you restore, rounded down, never later; `restored_at` is the minute the `time-travel restore` command finished, rounded up ([[production-deploy#4.4 The release that moves production to Alchemy's migrator 🔑]] gives both commands).
3. **Migrate again** when the restore point is older than osn-api's latest migration on production: run a production release of the musubi stack first. Until then the replay answers 500, and so does every route that reads a column the restore removed.
4. **Read the logs** in Workers Logs, while they still hold the restore window (7 days):
   - `deletion record write failed` of kind `account_deletion_withdrawn` since the restore point: the time of the latest is `lost_withdrawals_before`. Each is a possible loss, not a certain one: the withdrawal itself may also have failed.
   - the same line of kind `account_deletion_requested` with reason `timeout`: its key may name a record of a request that was refused. Delete each that exists, in your own terminal: `bunx wrangler r2 object delete osn-deletion-records/<key> --remote`.
5. **Dry run**: dispatch `production-operator.yml`, action `replay-deletions`, `product` `osn`, the two times, `lost_withdrawals_before` if any, `dry_run` true. It holds nothing and writes nothing, and counts what a live run would do and how many jobs it would hold.
6. **Live run**: the same with `dry_run` false, even when the dry run counted no record: it places the holds. It refuses (409) unless the stop is in place. A window over 700 records answers 409 after placing the holds, and no call replays it: the holds keep every restored job, and the owner decides what to do with the records.
7. **Lift the stop** once the run says done: `bunx wrangler r2 object delete osn-deletion-records/sweep/stop --remote`.
8. **Read the lists** the run printed the commands for, in your own terminal: the run's `operator/<since>-<run>.json` and `operator/holds.json`. Neither ever reaches a log or CI output.
9. **Settle each record left to the operator**, by its reason:

   | Reason | What it means | What the owner does |
   |---|---|---|
   | `unreadable` | A body no one can read | Read the object. A withdrawal: put the stop back (step 1), dispatch again with `lost_withdrawals_before` at its time, and lift the stop after |
   | `withdrawal_lost` | A request a later record, a log line or an unreadable withdrawal shows may have been withdrawn | Nothing is scheduled, and a job an earlier run scheduled for it is held. Decide whether to ask the person |
   | `other_job` | A restored job stands where a later request was recorded | The restored job is held; settle it with the holds |
   | `account_pending` | A profile deletion on an account the restored rows hold pending | Settled with the account's hold |
   | `purge_started` | A withdrawal of a job whose purge had begun | The erasure completes; note it |
   | `raced` | The rows changed between the replay's read and its write | Put the stop back (step 1), dispatch again, and lift the stop after; look at the account if it stays |
   | `profile_refused`, `window_ended` | The restored rows refuse the step | Nothing applied; note the count |

10. **Send again what may not have reached Cire.** A replayed `profile_deleted` record asks cire-api to end that profile's sign-ins and delete its guest links. An operator does this step, never an agent.
    1. Look for a sign that a request is missing. In Workers Logs, read osn-api's lines from the start of the first live run to a minute after the end of the last:
       - `cire organiser-session revoke rejected`, with `trigger` `profile_deleted`: cire-api refused the request; `status` is its answer.
       - `cire organiser-session revoke failed`, with the same `trigger`: no answer came in time, or the request failed; `reason` says which.
       - `cire organiser sessions not revoked: back-channel unconfigured`, with the same `trigger`: nothing was sent; `missing` names the settings osn-api lacks. Set them ([[production-deploy#0. Values to fill before deploy (read this first)]]).
       - `deletion replay call failed`, which carries `tag` and no `trigger`: a call ended in an error, perhaps after it deleted a profile.

       In the output of each live run, look for `A lost answer was retried` and for a run that ended in an error, such as `osn-api's answer was lost 3 times`.

       With none of these, go to step 11.
    2. List every deleted profile from the records, since no line and no output names one. In the Cloudflare dashboard, open the R2 bucket `osn-deletion-records` and list `records/`. A key reads `records/<time>-profile_deleted-<hex>.json`, its time in UTC milliseconds (`date -u -r <its first ten digits>` prints it on a Mac). Take each such key from a minute before the restore point to when the restore finished, read it, and note its `profileId`:

       ```bash
       bunx wrangler r2 object get osn-deletion-records/<key> --remote --pipe
       ```

    3. Ask osn's production database which of them still stand. Start the command with a space so fish keeps the ids out of the shell's history:

       ```bash
        bunx wrangler d1 execute osn-db-prod --remote --env production --config osn/api/wrangler.toml --command "SELECT id FROM users WHERE id IN ('<profileId>', '<profileId>')"
       ```

       **Send nothing for an id it answers**: that profile stands, and the request would delete its guest links for good. An id it does not answer is safe to send, since no new profile takes a deleted one's id; only another restore of `osn-db-prod` can bring it back, so ask again after one. If the command fails, send nothing until it answers.
    4. Put the bearer in one file only you can read. In fish, paste your copy of `CIRE_INTERNAL_REVOKE_SECRET` at the prompt, which shows nothing. With no copy, first set a new value on both Workers, as its row in [[production-deploy#0. Values to fill before deploy (read this first)]] says.

       ```fish
       touch ~/cire-revoke.header; chmod 600 ~/cire-revoke.header
       read -s -P "Revoke secret: " s; and printf 'authorization: Bearer %s' $s > ~/cire-revoke.header; set -e s
       ```

    5. Send one request for each id left, again with a space first:

       ```bash
        curl -sS -w '\n%{http_code}\n' -X POST https://api.cireweddings.com/internal/revoke-organiser-sessions -H @$HOME/cire-revoke.header -H 'content-type: application/json' -d '{"osnProfileId":"<profileId>","links":"delete"}'
       ```

       It acts on that profile alone, and is safe to repeat and safe for a profile Cire has already handled.

       | Answer | What to do |
       |---|---|
       | 200 `{"ok":true}` | Done |
       | 500, or no answer | Send it again |
       | 400 | The body is wrong: check the id |
       | 401 | The bearer is not the secret cire-api holds: make the file again (sub-step 4) |
       | 429 | cire-api refused the bearer, and has refused too many from your address: wait a minute, make the file again, then send |
       | 503 | cire-api holds no secret of at least 32 characters: set one value on both Workers, make the file again, then send |

    6. Delete the file: `rm ~/cire-revoke.header`.
11. **Settle the holds within 7 days of the restore.** When the restore point is inside the last 7 days and step 4 found no lost withdrawal, release every hold. A hold whose account has an `account_erased` record in `zap-deletion-records` or `cire-deletion-records` after the restore point is safe to release: its purge had begun, and no withdrawal was possible after that. Every other hold the owner decides: release it, or keep it, and the account stays pending and is never erased. Release by dispatching `replay-deletions` with `product` `osn` and `release_holds` naming the keys, up to 200 a call. Hold keys name no one, and show in the run's inputs.
12. **zap-api**: after a restore of `zap-db-prod`, dispatch `replay-deletions` with `product` `zap`. It erases each recorded account again, bounded by its profile ids; it has no stop and no hold. cire-api has steps of its own ([[#cire-api, after a restore of cire-db]]).
13. **Display names**: after a restore of `osn-db-prod`, dispatch `normalise-display-names`, a dry run and then an applied run ([[production-deploy#3.6 Normalise stored display names (owner step) 🔑]]). The restored rows can hold names stored before the display-name rule.
14. **Note on the restore's issue** how many records each reason held and how many holds were released, with no ids.

**A dev drill.** On dev the route is off until the secret is put by hand: `bunx wrangler secret put OSN_DELETION_REPLAY_SECRET --name osn-api-dev`, then a dry run with `curl` against `https://id.musubi.<DEV_DOMAIN>/internal/deletion-records/replay` with a body of `since`, `restoredAt`, `run` and `dryRun: true`, then `bunx wrangler secret delete OSN_DELETION_REPLAY_SECRET --name osn-api-dev`. A call stays inside Workers Free's 50 D1 queries (40 for its steps, two for the holds); its 10 ms of CPU fits a small window only.

*Measured 2026-12-02 — `bun test osn/api/tests/d1/deletion-replay-entry.test.ts`: two tests on Miniflare D1 and R2, one a live call holding two jobs and scheduling one request, ran in 0.6 s with Miniflare's start.*

### cire-api, after a restore of cire-db

**The stop.** `sweep/stop` in `cire-deletion-records` stops the wedding purge and every guest-email send. The 04:00 UTC cron reads it before the purge, one R2 `head` with a 5-second timeout ([`services/purge-stop.ts`](../../cire/api/src/services/purge-stop.ts)). While it stands, the run skips the purge and logs `deletion sweeps stopped` with its age in days, at error level from one day. A bucket that does not answer, or a deployed Worker with no bucket bound, stops the purge too, and the run logs `deletion sweep stop unreadable; the wedding purge waits`. Every other job of the run keeps running, the guest-data retention sweep included: it deletes only data past its date, which is right whatever the restore put back. The R2 reconcilers keep their own stop (the runbook above). A send reads the stop first, the same way, and while it stands or cannot be read sends nothing, writes nothing and logs `guest comms paused by the restore stop`: until the replay has run, the restored rows may hold an address someone unsubscribed ([[cire-guest-comms#Sending]]). It reads it again before each later batch of 100, and stops there, logging the rest `not_sent`, so a send already running when the stop goes up mails at most the batch on its way. A live replay call answers 409 unless `sweep/stop` stands.

**The sign-out.** A restore brings back the organiser and household sessions, and the linked account addresses, that a revoke or a sign-out took since the restore point, and no record names them. So a live run's first call ends every organiser session but the revoke marks (`osr_`, which expire within the hour) and every household session, before it reads a record, and the call that finishes the run ends them again and clears every guest account link's `account_email`, after the run's records applied: a replayed unsubscribe reads the restored spellings first. Everyone signs in to cire again; mail for a linked guest goes to the seat's own address, or to nobody, until the guest signs in and the link takes the account's address again. A sign-in between the restore and the run, or during it, ends too. A household session an account link renews after the sign-out has ended it mints nothing ([[cire-auth#Guest account linking (the one deliberate dual-credential route)]]). A dry run's first call counts the three and writes nothing. The run's answer, and the operator's summary, carry the counts (`sessionsEnded`, `householdSessionsEnded`, `accountEmailsCleared`), summed over the run's calls; a run that begins again under a new id, or a dispatch after one that stopped, counts only what its own calls ended. A window too large to read still ends the sessions on its first call. Give the real time the restore finished: a later one counts a link, a seat or another row made in between as restored, and an account's records take it. The spans are `cire.deletion_replay.sign_out` and `cire.deletion_replay.unsubscribe`.

**The hold.** A run's first live cire call holds every soft-deleted wedding that still has an owner seat and whose restore window was open at the restore point: an owner's restore after the restore point, whose record was lost, could have brought it back. After that, every wedding a replayed record leaves soft-deleted with an owner seat is held too, a refused restore included. The purge never takes a held wedding (`replayHeld` beside `purgeHeld` in [`services/maintenance-sweeps.ts`](../../cire/api/src/services/maintenance-sweeps.ts)). A hold stands while it is unreleased, while the wedding's `deleted_at` is the one the hold names, and while an owner seat is left: an owner's restore ends it, and a wedding deleted again later, or one whose last owner seat goes, is purged on the live rules. A wedding with no owner seat, as an account erasure leaves one, is never held, since no one can restore it. Holds live in `wedding_replay_holds`, one row a wedding and restore point, each under a random 32-hex key that names no one; a release sets `released_at` and keeps the row, so the same restore's later calls do not hold the wedding again, and the rows go with their wedding at the purge. Only the operator releases a hold, by the key `operator/holds.json` lists. No metric counts the weddings a hold keeps from the purge: `cire.deletion.replay.holds` counts holds written and released, by `action` and `dry_run` ([`metrics.ts`](../../cire/api/src/metrics.ts)). Its `placed` counts each hold placed and each unreleased hold a replayed record moved to its wedding's new `deleted_at` alike, since the one statement that writes both cannot tell them apart; `released` counts the holds the operator released. Once the stop is lifted, every 04:00 UTC run that finds a held wedding past its window logs `wedding purge held after a restore` with the count of them: at warning level, and at error once one of their holds was placed more than 7 days before the run, past the time step 12 gives to settle it (`REPLAY_HOLD_OVERDUE_S`). That line is the signal. An owner can still restore a held wedding inside its window.

**What one call spends.** A call runs whole subjects only, never part of one: an account's records together, a wedding's, a guest's, or one mailbox's unsubscribes, at most 40 D1 statements a call, three more for the holds (placing them, on every live call and a dry run's first; reading them, on a live run's first call and on its last) and five for the sign-out (two on a live run's first call, three on its last; one read on a dry run's first), at most 48 inside Workers Free's 50. A live call sends each account's statements to D1 as one batch, and each wedding's write with its hold as another, so a subject's writes land together or not at all. One statement deletes every wedding an account's records list, so an account costs at most 29 statements however many records it has, and the route's full budget fits every account. An account costing more than a call's budget goes to the operator `too_large` with only its organiser sessions ended, one statement; only a call given a smaller budget than the route's can see that. An unsubscribe costs the read of the spellings links keep and its batch: 11 from an email to an account (a batch of ten), 7 from one to an address (a batch of six). A budget below 11 is raised to 11, so a wedding, a guest or an unsubscribe always fits a call. A dry call is charged the reads it sends, one for a wedding, a guest or an unsubscribe and one for each stage of an account, so it covers more of the window than a live call. An account's sessions stage reads only its profiles' revoke marks (`osr_`), the one session row the sign-out keeps and the account's records end. Keep cire windows narrow, as for osn.

*Read from the code on 2026-12-18 (`CIRE_REPLAY_STATEMENT_BUDGET`, `CIRE_REPLAY_COST`, `CIRE_REPLAY_DRY_COST` and `CIRE_REPLAY_BUDGET_FLOOR` in `cire/api/src/services/deletion-replay.ts`, `REPLAY_ERASURE_COST` in `services/account-erasure.ts`: the 29 is the most an account's stages add up to, with a clean-up of 19 and either the deleters' clear or their read).*

A full first-and-last live call that fills the 40 sends **48 statements** to D1, an account's unsubscribe among them.

*Measured 2026-12-18 — `bun run --cwd cire/api test:d1`: `cire/api/tests/db/deletion-replay-entry.test.ts` counts every statement of two such calls on Miniflare D1, and holds each at 48 or fewer.*

Each step is the owner's on production; an agent runs this on dev only, and only as a dry run.

1. **Stop the wedding purge and the R2 reconcilers** before the restore, and read each stop back:

   ```bash
   printf 'restore\n' | bunx wrangler r2 object put cire-deletion-records/sweep/stop --pipe --remote
   bunx wrangler r2 object get cire-deletion-records/sweep/stop --remote --pipe
   ```

   Put and check the reconcilers' two stops as steps 1 and 2 of the runbook above say. Do not restore in the 15 minutes after 04:00 UTC, while the purge may still be running.
2. **Note the restore point and when the restore finished**, as step 2 for osn-api says.
3. **Migrate again** when the restore point is older than cire-api's latest migration on production: run a production release that ships the cire stack first. Until then the replay answers 500, and so does every route that reads a column the restore removed. Do it before step 5: a release refuses while the replay's secret is on cire-api.
4. **Read the logs** of cire-api in Workers Logs, while they still hold the restore window (7 days):
   - `deletion record write failed` of kind `wedding_restored` since the restore point: an owner's restore whose record may be lost. Each is a possible loss, not a certain one. The record's key names no one, so the line cannot say which wedding: the holds keep every wedding it could name (step 12).
   - the same line of kind `guest_unsubscribed`: an unsubscribe whose record may be lost, which the restore undid. Nothing in the line names the mailbox; note the count on the restore's issue.
   - the same line of any other kind but `guest_unsubscribed` with reason `timeout`: its key may name a record of a request that was refused. Delete each that exists, in your own terminal: `bunx wrangler r2 object delete cire-deletion-records/<key> --remote`. A `guest_unsubscribed` record that lands late is an unsubscribe that went ahead: keep it.
5. **Put the replay's secret** for this run, from the repository root, in a file outside the repository that only you can read; it never goes in a command line or a shell history:

   ```bash
   touch ~/cire-replay.secret && chmod 600 ~/cire-replay.secret
   openssl rand -hex 32 | tr -d '\n' > ~/cire-replay.secret
   bunx wrangler secret put CIRE_DELETION_REPLAY_SECRET --env production --config cire/api/wrangler.toml < ~/cire-replay.secret
   gh secret set CIRE_DELETION_REPLAY_SECRET --env production < ~/cire-replay.secret
   ```

   Without it the route answers 501. A call whose bearer differs answers 401, and 429 past ten such calls a minute from one address; `cire.deletion.replay.bearer_refusals` counts both by `result` (`unauthorised`, `limited`), so a count your own calls do not explain is someone else trying the route while its secret is on.
6. **Dry run**: dispatch `production-operator.yml`, action `replay-deletions`, `product` `cire`, the two times, `dry_run` true. It holds nothing and writes nothing, and counts what a live run would do and how many weddings it would hold. A dry run judges each record on the rows as they stand, without the earlier records of its own subject applied, so for a wedding or account with several records in the window its counts can differ from the live run's. It cannot see a sign-in made after its call, so an account record it counts unchanged can count applied live, when the live run ends such a sign-in of the account.
7. **Live run**: the same with `dry_run` false, even when the dry run counted no record: it places the holds and signs everyone out. It refuses (409) unless `sweep/stop` stands. A window over 700 records answers 409 after placing the holds and ending the sessions, and no call replays it: the holds keep every restored wedding they cover, `sweep/stop` stays, so guest emails stay paused, and the owner decides what to do with the records.
8. **Take the secret off** once the run says done, from both places, then remove the file:

   ```bash
   bunx wrangler secret delete CIRE_DELETION_REPLAY_SECRET --env production --config cire/api/wrangler.toml
   gh secret delete CIRE_DELETION_REPLAY_SECRET --env production
   rm ~/cire-replay.secret
   ```

   A production release that ships cire-api refuses while the Worker holds it, naming the delete to run, and that holds back the whole release. Every later dispatch, a release of holds included, puts a fresh secret first (step 5) and takes it off after.
9. **Lift the purge's stop** once the run says done: `bunx wrangler r2 object delete cire-deletion-records/sweep/stop --remote`. Guest-email sends run again at once, and the purge runs at the next 04:00 UTC, and takes no held wedding. Lift the reconcilers' stops as the runbook above says, once the objects worth keeping are kept.
10. **Read the lists** the run printed the commands for, in your own terminal: the run's `operator/<since>-<run>.json` and `operator/holds.json` in `cire-deletion-records`. Neither ever reaches a log or CI output. An entry about one wedding names the wedding; one about the account as a whole names the account.
11. **Settle each entry left to the operator**, by its reason. No action runs an account's erasure again on the restored rows until englishstreetventures/osn#2752 lands. Until then the operator brings each erasure case to the owner with what step 1 of "What the operator does" finds, and the owner decides it, as step 2 there says for a wedding left with no owner. The third column says what each choice is; how to run an erasure again by hand, below the table, is a proposal the owner confirms case by case.

    | Reason | What it means | What the owner does |
    |---|---|---|
    | `unreadable` | A body no one can read (the entry names no subject) | Read the object: `bunx wrangler r2 object get cire-deletion-records/<key> --remote --pipe`. Where it says what it did, settle it as its kind would be. A lost restore is the holds' to cover (step 12) |
    | `no_outcome` | An erasure record with no outcome: nothing of it applied but the end of the account's sessions, for an `account_erased` or `cire_data_erased` record | Look and decide as [[#Deletion records outside the databases]] ("What the operator does") says; to run the erasure again, see below |
    | `unsettled_wedding` | A wedding the record left unsettled, which no later record of the account lists as deleted; nothing applied for it | The same, for that wedding |
    | `unsettled_clean_up` | A record whose clean-up is unsettled: it added no clean-up, while the weddings and seats it lists applied | The same; running the erasure again runs the clean-up |
    | `would_leave_no_owner` | A listed seat not taken: taking it would leave a live wedding with no owner on the restored rows | Keep the wedding and the seat, and record an erasure left open until an owner returns, as step 2 of "What the operator does" says |
    | `seat_after_later_delete` | A wedding a later record of the account deleted still holds a seat of the account | Leave it, and the seat goes with the wedding at the purge, once its hold is released and its window passed; or run the erasure again to take it now |
    | `deleter_kept` | No record says the erasure finished, its clean-up ran, and a seat no record lists keeps a deleted wedding's `deleted_by_osn_profile_id` naming the account | Run the erasure again to take that seat and clear the deleter, or leave it: the deleter goes with the wedding at the purge |
    | `too_large` | The account's records cost more than the call's budget: none of them applied but the end of the account's organiser sessions. The route's full budget fits every account, so only a call given a smaller one sees this | Every record of the account is open but its sessions: settle them together, as for `no_outcome` |
    | `refused` | The restored rows refuse the step: a wedding's or guest's row is gone, a guest gave an address of their own after its removal, or a restore's window had passed at the record's time. A replayed restore runs the live restore's window check as at the record's time, and not the actor's seat, so a restore the live route took is refused only when the restored row holds an earlier `deleted_at` than the deletion that restore undid, as when an earlier restore's record was lost | A row gone: nothing to apply; note the count. A guest's own later address: leave it, since the guest gave it after the removal. A refused restore leaves the wedding deleted and held, though its owner restored it: the owner decides whether to restore it by hand, below |
    | `raced` | The wedding's row changed between the replay's read and its write | Put `sweep/stop` and the secret back (steps 1 and 5), dispatch again, then take both off (steps 8 and 9); look at the wedding if it stays |

    **Running an erasure again by hand**, proposed for the owner to confirm. The operator's erasure ([[dsar#Erasing a payout account's holder by email]]) runs the same service in the `all_but_payout` scope and mails no owner. It reaches only a live account that is not in its deletion window, and answers 404 `unknown_account` for any other. It answers 409 `open_actions` for a live wedding the account alone owns, and deleting that wedding needs the person's written agreement. It needs `CIRE_OPERATOR_ERASURE_SECRET` put on cire-api before the call and deleted after, as that section's steps 2 and 4 say. Its scope is a `cire_data_erased` record's.

    - **`organiser_data_removed`.** The scope takes more than the host asked: guest account links and vendor listing claims. Proposed: the operator brings the case to the owner, who asks the person before it runs, or leaves the case open.
    - **`account_erased`.** The account is gone at osn-api, so the call answers 404. Proposed: the owner leaves the case open until englishstreetventures/osn#2752 lands, recorded by count on the restore's issue and by account and wedding id only in the private tracker. When `osn-db` was restored too, to a point before osn-api's deletion reached cire-api, the restored deletion job's cire mark is empty. Once that job is due and not held, osn-api's fan-out sweep (`runFanOutRetrySweep` in [`services/account-erasure.ts`](../../osn/api/src/services/account-erasure.ts)) calls cire-api's `POST /internal/account-deleted` again, the same call as the first erasure, which may settle the case. Its owner notice mails only the owners its marks in `cire-deletion-records` do not already name.

    **Restoring a wedding by hand** (a refused restore, or a hold the owner chooses to restore in step 12) is the owner's to run on production, never an agent's. Read the wedding's `deleted_at`, then clear the two columns an owner's restore clears ([[cire-auth#Soft-deleted weddings]]), guarded on the value read. Start each command with a space so fish keeps the wedding id out of the shell's history:

    ```bash
     bunx wrangler d1 execute cire-db --remote --env production --config cire/api/wrangler.toml --command "SELECT deleted_at FROM weddings WHERE id = '<wedding id>'"
     bunx wrangler d1 execute cire-db --remote --env production --config cire/api/wrangler.toml --command "UPDATE weddings SET deleted_at = NULL, deleted_by_osn_profile_id = NULL WHERE id = '<wedding id>' AND deleted_at = <deleted_at as read>"
    ```

    A wedding that moved since the read changes no row: read it again and decide again. Restored, the wedding is live, and its hold ends.

12. **Settle the holds** within 7 days of the restore, and a `window_open` one before its window ends: a held wedding outlives the 7 days [[retention]] gives a soft-deleted wedding. Each entry in `operator/holds.json` has kind `held_wedding`, the wedding's id and one of two reasons: `window_open`, its owners can still restore it and the purge would not take it yet; `window_passed`, only the hold keeps it from the purge. When the restore point is inside the last 7 days and step 4 found no lost `wedding_restored`, release every hold, once every refused restore is settled. Otherwise the owner decides each: release it, or restore it by hand, as for a refused restore. The third choice is to keep the hold, as osn's step 10 ([[#Runbook: replay the deletion records after a restore|above]]) keeps a deletion job's: the wedding then stays deleted and the purge does not take it until a release, so it and its guests' data stay with no time limit, on Art. 6(1)(f) ([[data-map]]; the owner's decision of 2026-12-10). Once a kept hold is more than 7 days old, the purge logs its held line at error level every run until the hold is released. Release by dispatching `replay-deletions` with `product` `cire` and `release_holds` naming the keys, up to 200 a call, with the secret put and taken off around the dispatch (steps 5 and 8). Hold keys name no one, and show in the run's inputs.
13. **Note on the restore's issue** how many entries each reason held and how many holds were released, with no ids.

**A dev drill.** On dev the route is off until the secret is put by hand: `bunx wrangler secret put CIRE_DELETION_REPLAY_SECRET --name cire-api-dev`, then a dry run with `curl` against `https://api.cire.<DEV_DOMAIN>/internal/deletion-records/replay` with a body of `since`, `restoredAt`, `run` and `dryRun: true`, then `bunx wrangler secret delete CIRE_DELETION_REPLAY_SECRET --name cire-api-dev`.

## Project changes required

Tracked with `C-` IDs:

1. **DR plan finalised** — this page is the outline; complete it for the D1 databases above.
2. **First restore drill** — schedule for Q3 2026 (initial dry run before production traffic).
3. **GitHub mirror** to a second host (Codeberg / Gitlab.com / private S3) for code-catastrophic-loss scenarios.
4. **Encryption-at-rest documentation** — confirm D1 / R2 / Durable Object storage encryption-at-rest defaults; capture in [[soc2]] C1.
5. **Backup integrity verification** — checksum each snapshot; reject restores from corrupted snapshots automatically.
