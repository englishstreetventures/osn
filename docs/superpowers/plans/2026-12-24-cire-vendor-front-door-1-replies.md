# Cire vendor front door 1: replies

**Goal:** any member of a vendor's organisation can answer a couple's enquiry, on a listing the vendor made as well as one they claimed.

**Spec:** `docs/superpowers/specs/2026-12-24-cire-vendor-front-door-design.md`, section 1. **Issues:** englishstreetventures/osn#1621 and englishstreetventures/osn#1987. Code facts below were read on `origin/main` at `46c28a546`; nothing this plan names has changed up to `4eea6abd7` but `EnquiriesView.tsx`.

## Global Constraints

- Any member of the organisation that owns the listing may reply and quote. An admin alone saves the listing or claims one. Any member still keeps the calendar.
- A new chat opens with the couple's sender alone. Anyone else, at the vendor or on the couple's side, joins with their first message. Nothing reads `directory_vendors.claimed_by_profile_id` to decide a chat or a reply.
- A vendor with a subscription gets an in-app thread and one without gets the enquiry by email. A reply never turns an email enquiry into a thread.
- The couple see the name of the person at the vendor who wrote. The vendor never sees the name or the profile id of the person who wrote for the couple.
- If Zap cannot add a member, or refuses the message, a reply answers 503 `vendor_chat_unavailable` and cire stores nothing. A quote joins before it writes, so a refused join stores nothing either.
- A chat Zap no longer has is an ended conversation, on both sides: it reads as ended, and a reply or quote answers 409 `conversation_ended`.
- `cire/api/src/services/directory.ts` is not changed: draft pull request #3106 rewrites its save.
- No step reads a production database. Every row that exists today works without a backfill.

## Decided

- Owner, 2026-12-24: the spec, "Approved". Any member replies, they join the chat with their first reply, and the couple see who wrote.
- Owner, 2026-12-24, asked how a new chat should start: "Couple alone". So a listing records nobody for its chats, and osn#1621's last **Done when** line, a non-null `claimed_by_profile_id`, no longer applies. Enquiries waiting now are delivered by the daily run, ten a day, and not by the vendor's first reply.
- Owner, 2026-12-24, asked what happens when the person who wrote deletes their account before the vendor answers: "Close the conversation". Zap deletes a chat its last member leaves (`purgeAccount`), so this can now happen. cire stores no new state for it: Zap's 404 is the sign.
- Owner, 2026-12-24, asked whether to fix the links in the enquiry emails here: "Fix it here" (osn#1987).
- Plan: whether a listing has a vendor to talk to is `owner_org_id`, not the claimant. Only the operator's confirm and the portal's save set it, and an enquiry reaches the vendor's inbox by it already (`vendorInbox`, `loadEnquiryForVendor`).
- Plan: the side of a message is stored on the message, in Zap. One person can host a wedding and work for its vendor, so the sender's id cannot settle it.
- Plan: Zap decides the side of a message that has none: the chat's `created_by_profile_id` wrote for the couple, anyone else for the vendor. It applies the rule when it stores a message sent without `side` and when it reads an older row. Zap holds the couple's id until that account is erased, while cire replaces `vendor_enquiries.created_by` when someone removes their Cire data. So nothing is backfilled.
- Plan: a reply sends first and joins only when Zap answers 403. The first message by each person in a chat costs two more internal calls, and every later one costs none. A quote joins first, one more call each time, because it writes to the database before it sends.
- Plan: an enquiry Zap cannot take is kept, not refused: Zap answers an error, does not answer in 5 seconds, or is not configured, as on dev, which has no `ZAP_API_URL` (`cire/infra/tests/parity.test.ts`). `open` stores it as waiting and the daily run delivers it. This also covers a release that ships cire-api before zap-api.
- Plan: the vendor's email about an enquiry to an owned listing goes when the chat opens. For one that was kept, or waits today, that is when the daily run delivers it, so "Reply to this enquiry" is true when they read it.
- Plan: the vendor's email about an opened chat is tried once. The enquiry is in their inbox either way, so when the mail service refuses the email, cire logs an error with the enquiry id and nothing of the message, and does not send it again.
- Plan: a stored message longer than Zap takes (8,000 characters) goes out as one message: its start, a blank line, and "[This message was too long to send whole. The end is missing.]". One message, so a chat that already holds one still means it was sent. The vendor's email about it carries the same words.
- Plan: a quote whose message Zap refuses after the join stands: 503, the price stored, and sending it again writes the same values.
- Plan: a quote replaces only the price its sender had seen. The vendor's thread answers the stored price, the quote sends back the one that was shown, and any other stored price gets 409 `quote_changed` with it. A quote sent after its sender has seen a colleague's is a new message.
- Plan: the couple read that their message went by email only when the mail service took one of the emails about it, recorded on the enquiry in `unclaimed_emailed_at`. Enquiries stored before the column read as not having reached the vendor.
- Plan: an email enquiry becomes a chat in the name of the host who sent it. When another host sends again, cire-api first asks osn-api whether that sender still has a profile; without one, or without an answer, the enquiry stays an email one.
- Plan: each email has 5 seconds, sent with a request or by the daily run.
- Plan: one pull request, not Zap's part first. The window between the two Workers is the minutes of one release, nothing sent in it is lost, and waiting for a production release between two pull requests would cost a day or more.
- Plan: cire-api asks for a join only for a caller whose session, and at a vendor whose membership, it has checked on that request.
- Plan, accepted: when both people in an old chat have been erased and a third is still in it, an old vendor message with no stored side shows as an empty message on the couple's side. Its text is already gone.
- Plan: a person added after a chat opened exports only their own messages from it.
- Plan: the portals learn "mine", the side and a name, not a profile id.

## Files

| File | Change |
|---|---|
| `zap/db/src/schema/messages.ts`, a new migration under `zap/db/drizzle/` | `sender_side`, nullable text |
| `zap/api/src/services/chats.ts` | `addC2bMember`; a business chat may open with one member |
| `zap/api/src/services/messages.ts` | store and answer the side |
| `zap/api/src/routes/internal.ts` | the member route, `side` on send and list, `minItems: 1` on the chat route, the export rule |
| `cire/api/src/services/zap-bridge.ts` | `addC2bMember`, `side`, a timeout on every call |
| `cire/api/src/services/enquiries.ts` | chats that open with the couple alone, the kept message, the join, sides and names |
| `cire/api/src/services/claim-review.ts` | the daily run picks enquiries by `owner_org_id`, and emails the vendor once one is delivered |
| `cire/api/src/routes/vendor-enquiries.ts`, `organiser-enquiries.ts`, `vendor-portal.ts`, `cire/api/src/app.ts`, `index.ts` | who may do what; the name resolver and the two portals' links passed in |
| `cire/api/src/middleware/vendor-org-member.ts` and `tests/middleware/vendor-org-member.test.ts` | removed: no route uses it |
| `cire/db/src/schema.ts`, a new migration under `cire/db/migrations/` | the comment on `claimed_by_profile_id`, if it has one; `unclaimed_emailed_at`, a nullable instant |
| `cire/ui/src/message-bubble.tsx`, `message-info-menu.tsx`, `message-thread.tsx` | a sender's name |
| `cire/host/src/components/EnquiryThread.tsx`, `src/lib/enquiries-store.ts` | sides and names |
| `cire/vendor/src/components/VendorEnquiryThread.tsx`, `VendorApp.tsx`, `ListingEditor.tsx`, `ClaimApp.tsx`, `src/lib/enquiries-store.ts`, `src/lib/vendor-store.ts` | sides, names, the words for an enquiry with no thread or an ended one, the read-only listing |
| `cire/landing/src/pages/privacy/vendors.astro` | what the couple see, and who changes a listing |
| `tools/e2e/src/zap.ts`, `src/config.ts`, `cire/api/src/db/setup.ts`, a new `tools/e2e/tests/support/cire-vendor-replies.ts` | the stand-in, seeds and steps |

`@cire/ui`'s message thread is drawn by these two portals alone, so its change ships in this pull request.

## Ways it can fail, and the test for each

| Input or failure | What happens | Test |
|---|---|---|
| One person hosts the wedding and works for the vendor | the chat has one member, who writes for both sides; each message sits on the side it was sent from | T1, T2, T5 |
| A message stored before this change has no side | Zap's rule above | T1 |
| Someone who wrote for the couple removes their Cire data | their old messages stay on the couple's side, with no name | T2 |
| Zap refuses, does not answer in 5 seconds, or is not configured while an enquiry opens | 201; the message is kept in `pending_body`, a chat already made in `handoff_chat_id`, one error line, no email yet, and the daily run delivers it and emails the vendor | T2 |
| Zap took the first message but its answer was lost | the daily run finds the message in the chat and does not send it twice (`flushOnce` today) | T2 |
| The couple's sender is erased before anyone joins | Zap deletes the chat with its last member; both portals show the conversation as ended, 200 with `ended: true`; a reply and a quote answer 409 and store nothing | T1, T2, T4 |
| Someone already in a full chat joins again | 200 | T1 |
| Zap refuses a quote's message after the join | 503; the quote stands | T2 |
| A colleague quotes a price the page has not shown, or between a quote whose answer was lost and its retry | 409 `quote_changed` with the stored price; nothing is stored or sent | T2, T4 |
| The price in a quote's way is taken back before cire-api reads it | the write is tried once more; a second miss answers 503 | T2 |
| The mail service refuses, or does not answer in 5 seconds, both emails to a listing nobody owns | the couple read that their message has not reached the vendor yet | T2 |
| Another host re-opens an email enquiry whose sender has no profile, or osn-api does not answer | the row is left as it is; no chat and no email | T2 |
| A reply to an enquiry with no chat, from either side | 409 `awaiting_vendor`; no call to Zap and no row changed | T2 |
| Two colleagues send their first replies at once | both join; one row each, and both messages are stored | T1 |
| Someone joins in the second the chat opened | `joined_at` is a second after `created_at`, so they still export only their own messages | T1 |
| The chat is full (500 members) | 503, logged | T1, T2 |
| Musubi cannot give a name | the message shows without one, and the thread still answers 200 | T2 |
| A co-host of the couple who did not send the enquiry replies | they join, on the couple's side, with no name shown to the vendor | T2 |
| cire-api runs against a zap-api that has not been released yet | an enquiry is kept as above; a colleague's reply and every quote answer 503; a page of messages with no `side` still shows, sided by `created_by`, with no names | T2 |

## Task 1: Zap takes a new member and remembers the side

**Produces**

- `addC2bMember(chatId: string, profileId: string): Effect<void, ChatNotFound | NotC2bChat | MemberLimitReached | DatabaseError, Db>`
- `POST /internal/chats/:chatId/members`, body `{ profileId }`, ARC scope `chat:c2b`, the same `requireArc` call as its neighbours. 200 `{ member: true }` for a new member and for one already there; 404, 409 and 422 for the three refusals.
- `side?: "consumer" | "business"` in the body of `POST /internal/chats/:chatId/messages`, stored in `messages.sender_side`. A send without it stores what the rule says. `GET` returns `side` on every message, never null.
- `POST /internal/chats` takes one member or more, after removing repeats.

**Steps**

- [ ] Write the failing tests in `zap/api/tests/services/chats.test.ts` and `tests/routes/internal.test.ts`: a chat opens with one member; a new member joins and can send; joining twice, and two joins at once, leave one row and answer 200; a c2c chat answers 409 and gains nobody; an unknown chat 404; a full chat 422; no ARC token 401, the wrong scope 401; `side` comes back as sent; a send with none, and a row with a null `sender_side`, come back `consumer` for the chat's creator and `business` for anyone else; a value outside the two is refused as the route's other bad bodies are.
- [ ] Write the failing erasure test: erasing a chat's only member deletes the chat and its messages, and a read of it then answers 404. Erasing the couple's sender once a colleague has joined keeps the chat, as `internal.test.ts:1568` shows today.
- [ ] Write the failing export test: someone the chat opened with exports all its messages, and someone added later, in the same second or not, exports only those they sent.
- [ ] Add a case to `zap/api/tests/d1/d1-integration.test.ts` for the join: new, repeated, and refused for a c2c chat. It reads D1's changed-row count, which `bun:sqlite` does not prove.
- [ ] Run them, see them fail, commit the tests.
- [ ] Add the column and run `bun run --cwd zap/db db:generate --name message_sender_side`. The migration is one `ALTER TABLE … ADD`.
- [ ] Write `addC2bMember` as one `INSERT … SELECT` from `chats` that matches only `class = 'c2b'` and a chat with room, doing nothing on the `(chat_id, profile_id)` pair. `joined_at` is the later of now and the chat's `created_at` plus one second. When no row is written, one query reads the chat and the membership to say why, in this order: no chat, not a business chat, already a member, full. Span `zap.chats.add_c2b_member`; count with `metricMemberAdded`.
- [ ] In `loadC2bMessages`, keep a message when its sender is the membership's profile, or when the membership's `joined_at` is not after the chat's `created_at`.

**Check:** `bun run --cwd zap/api test:run`, `bun run --cwd zap/api test:d1` and `bun run --cwd zap/db test:run`, 0 failing.

## Task 2: Chats, joining, sides and names in cire-api

**Consumes** Task 1's routes. **Produces**

- `ZapChatClient.addC2bMember(chatId, profileId): Promise<void>`; `sendC2bMessage` takes `side`; a message read from Zap carries `side`, or null when Zap sent none
- every call to Zap carries `AbortSignal.timeout(5_000)`, as `osn-bridge.ts` does with `OSN_LOOKUP_TIMEOUT_MS`
- `GET …/enquiries/:id/messages` answers `{ messages, ended }` on both sides, and `quotedMinor` with them on the vendor's; a quote's body takes a required `seenMinor`, an integer or null; `ConversationEnded` is a new tagged error, 409 `conversation_ended`
- the vendor's inbox row and quote answer lose `createdBy`: a vendor's DTO of its own. The host portal keeps it
- `threadBaseUrl` goes. The vendor's emails link to `<vendor portal>/#/enquiries` and the couple's to `<host portal>/#/w/<weddingId>/vendors/enquiries`, from `vendorPortalOrigin` and `organiserOrigin`
- the daily run takes a mail sender and the vendor's link, whether or not the couple's address lookup is wired; today both come with `emailOnly` (`index.ts`)
- `MessageDto` is `{ id, side: "couple" | "vendor", mine: boolean, senderName: string | null, body, createdAt }`. `senderProfileId` goes. `senderName` is null on the couple's side always, and on a message whose side Zap did not give
- `getMessages(enquiry, readerProfileId)`; `reply` and `quote` take their side from the route, never from the request body
- `createEnquiryService` takes the name resolver as a dependency: `runSheetDisplays` in `app.ts`, made before the service and given a name that fits both uses, read through `shownName`. A read waits for names at most 2 seconds, then answers without them; this is the one new wait on Musubi in a thread's read, and the cache answers most of them
- `flushBufferedEnquiry(zap, enquiry)`, without the vendor's profile

**Where the claimant decides today, and what decides after**

| Place | Today | After |
|---|---|---|
| `open`: a chat now, or the message waits | `claimedByProfileId` | `ownerOrgId` |
| `open`: `unclaimed` in the email, the claim link and the copy to `lead_forward_email` | no claimant | no owner |
| `open`: the error line for a claimant with no owner | logged | goes: a listing with no owner waits like any other |
| `couldMove`, `reopen`, `secondSend` | claimant | owner |
| the daily run (`claim-review.ts`) | `isNotNull(claimedByProfileId)` | `isNotNull(ownerOrgId)`; `vendorProfileId` leaves `DueEnquiry` |
| `vendorInbox`, `loadEnquiryForVendor` | read it for `canReply` | do not read it |

**Steps**

- [ ] Write the failing tests in `cire/api/tests/services/enquiries.test.ts`, `services/claim-review.test.ts`, `services/zap-bridge.test.ts` and the two route files. The test client refuses a sender who is not a member with 403, as Zap does.
  - An enquiry to an owned listing with no claimant opens a chat with the couple's sender alone, and the daily run delivers one that was waiting.
  - Zap refusing the chat, refusing the first message, never answering, and not being configured each leave a 201, the message kept, one error line and no email; the next daily run with Zap delivers it once and emails the vendor once. An unowned listing is still emailed at once, with its claim link.
  - A chat Zap answers 404 for reads as ended on both sides, with a 200; a reply and a quote answer 409 `conversation_ended` and change no row.
  - A quote whose message is refused answers 503 and stands; sending it again leaves one stored price and one message.
  - The vendor's email links to the vendor portal's enquiries, and the couple's to their wedding's.
  - A colleague's first reply joins, then sends once; a sender already in the chat makes no join call; a refused join, and a refused send, answer 503 with `last_message_at` unchanged; a quote whose join fails leaves `quoted_minor` and `status` unchanged.
  - A reply or a quote on an enquiry with no chat answers 409, calls Zap zero times and changes no row, from both sides.
  - A co-host's reply joins and is on the couple's side. One person who writes from both portals has each message on the side it came from.
  - Names appear on the vendor's messages only, and no answer to the vendor (inbox, thread, reply, quote) holds the couple's profile id. A resolver that throws, or does not settle in 2 seconds, gives null names and a 200. A page with no `side` gives sides by `created_by` and no names.
  - After the enquiry's sender removes their Cire data, both portals still read their messages on the couple's side.
- [ ] Run them, see them fail, commit the tests.
- [ ] Write one test in `tools/e2e/tests/` that makes the same calls through `createZapChatClient`, with `fetchImpl` pointed at the stand-in and then at zap-api's own app (`zap/api/src/app.ts`): open with one member, a refused send, join, send, list with `side`, read a missing chat. The two answer alike. Dev never calls Zap, so without this production is the first place the two meet. Add the workspace dev dependencies and exports it needs. If another package can import both sides more simply, put it there.
- [ ] Write the code. `open` stores the row with `pending_body` set and the hand-off claim held, then opens the chat with `flushBufferedEnquiry`; whoever loses the insert opens nothing. A failed `provisionC2bChat` or `sendC2bMessage` leaves the row waiting, with `handoff_chat_id` unless the failure is `ZapChatRejected`, counted as `buffered`. `couldMove` keeps an email enquiry as it is when no Zap client is configured, for any owned listing.
- [ ] `reply` and `quote` turn a 404 or 410 from Zap into `ConversationEnded` and every other failure into `ZapUnavailable`, logged with the enquiry id and the status.
- [ ] Remove `mayReply`, `notClaimant` and `not_claimant`. `canReply` is `zapChatId !== null`.
- [ ] A person who has left the organisation still gets 404, and nothing is sent or stored: `loadEnquiryForVendor` asks OSN on each request, and stays as it is.

**Check:** `bun run --cwd cire/api test` and `bun run --cwd cire/api test:d1`, 0 failing; `bun run --cwd tools/e2e test`, 0 failing; then `bun run --cwd cire/api test:mutation --changed`, each survivor read.

## Task 3: Admins

**Produces**

- 403 `forbidden` on `PUT /api/vendor/orgs/:orgId/listing` and `POST /api/vendor/claims/:token/consume` for a member who is not an admin: the test and the answer of `vendor-billing.ts` (`role !== "admin"`)
- `GET /api/vendor/orgs/:orgId/listing` answers `{ listing, canEdit }`. A listing the claim page hands over (`takeSeededListing`, `cire/vendor/src/lib/vendor-store.ts`) counts as `canEdit: true`, since only an admin can have claimed it

**Steps**

- [ ] Write the failing tests in `cire/api/tests/routes/vendor-portal.test.ts`: a member's save and a member's claim each answer 403 and change no row, and the claim's token still works for an admin after; an admin does both; `canEdit` is true for an admin and false for a member; a member's calendar save still works.
- [ ] Run them, see them fail, commit the tests. Then write the code.
- [ ] Delete `cire/api/src/middleware/vendor-org-member.ts` and its test file, and its case in `tests/middleware/osn-auth.test.ts`. The five wiki pages in Task 5 name it.

**Check:** `bun run --cwd cire/api test`, 0 failing.

## Task 4: Both portals

For a `designer`. **Consumes** `side`, `mine`, `senderName`, `canReply`, `ended`, `canEdit`.

- [ ] `MessageThreadItem` gains `sender?: string`. A run of messages by a named person opens with that name, and a screen reader hears "Priya wrote" in place of "They wrote". `from` is the reader's own side, so a colleague's message sits with the vendor's.
- [ ] Vendor portal: a colleague's messages carry their name, the reader's own do not. Host portal: every message from the vendor carries a name when there is one.
- [ ] An enquiry with no thread shows no forms (`canReply` false). One routed by email says: "This enquiry goes out by email, so you can't reply to it here." One still waiting says: "This conversation is still opening. We'll email you when you can reply." With no email address on the listing, the second sentence goes.
- [ ] An ended conversation shows no forms and no "No messages yet". Both portals say: "This conversation has ended because the person who started it deleted their Musubi account." The host portal adds: "You can still reach the vendor through the contact details on their listing." A 409 `conversation_ended` says the same.
- [ ] A member who is not an admin sees the listing without the form, and: "An admin of this organisation edits the listing. You can still answer enquiries." The words link to `${OSN_ACCOUNT_URL}/organisations/<handle>`. A claim refused for the same reason says an admin has to claim it.
- [ ] Remove `ONLY_THE_CLAIMANT` and the `not_claimant` copy. Add the thread's named state to `tools/lab/src/stories/cire-ui/message-thread.story.tsx`.
- [ ] Update `tests/` cases the change makes untrue, and show the owner both threads and the read-only listing rendered, light and dark, phone and desktop.

**Check:** `bun run --cwd <pkg> test:run` for `cire/ui`, `cire/host` and `cire/vendor`; `bun run test:browser`.

## Task 5: End to end, docs, changeset

The flows sign an organiser in seven times, which is the cap, so these steps join a flow that has signed in. The vendor steps run in `cire-registry-money.flow.ts` today. That flow has six minutes (`test.slow()`). Join the one with the most time left under its own limit, read from the last CI run's results.

- [ ] The stand-in in `tools/e2e/src/zap.ts` answers as Zap does: the member route; a sender who is not in the chat gets 403; a chat needs one distinct member; `side` stored, and by the rule when none is sent.
- [ ] **A colleague replies, then quotes.** Seed Bower Marquees' claimant, and the vendor in `YEN_CHAT`, as a profile other than the dev owner. The dev owner replies before the existing quote. The chat's members lack the dev owner before the reply and hold them after it, so the reply went through the 403 and the join. The couple's thread shows both messages with "Dev Bootstrap".
- [ ] **A quote joins too.** Assert it in T2's tests, not here: the dev owner is in the chat by then.
- [ ] **A vendor makes a listing and answers.** After the dev sign-in, insert an organisation with the dev owner as its admin and add its reference to `BILLING_ACTIVE_AT_BOOT`. In the vendor portal, save its first listing. A Crimson wedding of the dev owner's enquires. The vendor replies, and the couple's page shows the reply on the vendor's side with the name. The dev owner is on both sides here, so this also proves the sides.
- [ ] **A member cannot edit.** Set that membership to `member`, open the listing, and check that the form is gone, that a `PUT` answers 403, and that a reply still sends.
- [ ] **A waiting enquiry.** `cire-registry-money.flow.ts:1036-1064` shows one through Willow & Fern, which has an owner and will now open a chat. Move those checks to a listing nobody owns, which still waits, and keep "an owned listing mints no claim link" on Willow & Fern. `cire-vendor-billing.ts:287-291` expects the claimant in the new chat: it now holds the owner alone.
- [ ] Screenshots: both threads, and the read-only listing. `bun run test:e2e:repro` passes.
- [ ] With `write-wiki`: `wiki/cire/cire-vendors.md` (the claimant row, who may save, the hand-off, the middleware), `wiki/cire/cire.md` (quote route, middleware), `wiki/cire/cire-auth.md`, `wiki/compliance/access-control.md` and `wiki/shared/production-deploy.md` (the middleware), `wiki/zap/zap.md` (the route, `side`, one member, the export rule, what erasing a chat's only member does, and 401 for a missing scope, which the page calls 403), `wiki/compliance/retention.md` (a chat erased with its only member), `wiki/compliance/data-map.md` (`sender_side`; names shown to the couple; the export rule; what the claimant is for).
- [ ] `privacy/vendors.astro`: the couple see the name of whoever replies; admins change the listing, and every member reads it and its enquiries.
- [ ] A changeset naming each package touched, `@tools/*` included. Changelog words say what a vendor can now do.

## Tests that go or change

| Case today | After |
|---|---|
| `vendor-enquiries.test.ts`: only the claimant's row has `canReply` | T2: `canReply` with a chat and without one |
| `vendor-enquiries.test.ts`: reply and quote answer 403 `not_claimant`, and nothing is stored or sent | T2: a colleague joins and sends; someone outside the organisation gets 404, and nothing is stored or sent |
| `vendor-enquiries.test.ts`: 409 `awaiting_vendor` while nobody claimed the listing | stays, for an enquiry with no chat |
| `vendor-enquiries.test.ts`: hands enquiries over once an operator confirms | stays, with the couple's sender as the chat's one member |
| `enquiries.test.ts`: buffers an enquiry to an owned listing with no claimant when the organisation subscribes | T2: it opens a chat |
| `enquiries.test.ts`: the two about a claimant with no owner organisation and its error line | go: the claimant decides nothing. T2: a listing with no owner waits |
| `enquiries.test.ts`: makes it a buffered thread when the organisation has no claimant yet | T2: a re-open opens its chat |
| `enquiries.test.ts:401`: a claimed listing with no Zap client fails `ZapUnavailable` and writes nothing | T2: the message is kept, 201 |
| `enquiries.test.ts:1711`, `:1811`, `organiser-enquiries.test.ts:445`: written around a claimant | the same cases by owner |
| `organiser-enquiries.test.ts:524`: the vendor's email links to the host portal's path | T2: the vendor portal's enquiries |
| `zap/api/tests/services/chats.test.ts:783`: a chat of fewer than two is refused | T1: one is accepted, none is refused |
| `zap/api/tests/routes/internal.test.ts:989`: a host's export | stays; `seedMember` takes a `joinedAt`, so the two seeds cannot fall in different seconds |
| `d1-integration.test.ts`: stores a quote only in the currency… | stays; its Zap client gains `addC2bMember` |
| `cire-registry-money.flow.ts`, `cire-vendor-billing.ts`: the waiting enquiry and the chat's members | T5 |
| `enquiries.test.ts`, `claim-review.test.ts`: chats provisioned with `[couple, vendor]` | the couple's sender alone |
| `claim-review.test.ts`: asks billing nothing for a listing no organisation owns, and hands it to its vendor | T2: it waits, and billing is not asked |
| `VendorEnquiryThread.dom.test.tsx`: forms by `canReply`, with the claimant's words | T4: the same, with the two new sentences |
| `enquiries-store.test.ts` (vendor): a quote refused as `not_claimant` | T4: a refused quote shows the words for its error, on `forbidden` |
| portal tests that build a message with `senderProfileId` | the new shape |
| `osn-auth.test.ts`: the `vendorOrgMember` row; `vendor-org-member.test.ts` | go with the middleware. `vendor-portal.test.ts` tests the gate the routes use, signed out and not a member |

## Release order

The Zap and Cire stacks deploy side by side, on dev and in production, and Zap's migration runs before its Worker. A new zap-api with the old cire-api fails nothing. A new cire-api with the old zap-api keeps new enquiries for the daily run. It answers 503 to a reply from anyone not in the chat yet, and to every quote, the claimant's included, since a quote joins its sender first and the old zap-api has no member route. That lasts until zap-api is live, or until it is fixed if its release was rolled back. A page with no `side` sides messages by cire's `created_by`, so for those minutes the messages of someone who removed their Cire data sit on the vendor's side, with no name.

The portals and cire-api do not go live in the same second. A tab of either portal left open from before shows messages on the wrong side until it is reloaded, since both read `side` now. A new vendor portal with the old cire-api shows an admin their listing read only, because the answer has no `canEdit` yet. A vendor portal tab from before sends no `seenMinor`, so its quotes answer 400 until it is reloaded. Each of these lasts minutes and loses no data.

After the release, fix cire-api by going forward, never back. A chat opened by this code has the couple as its only member, and the old cire-api adds nobody, so Zap would refuse the claimant's reply to every enquiry sent since the release, for as long as the old code runs. The pull request says all of this.

## Observability

Log an error, with the enquiry id and no message text, when Zap refuses a chat, a read, a join or a message. A chat Zap no longer has is an info line: nothing is wrong. A failed name lookup looks like a profile with no name (`createArcProfileDisplayResolver` answers an empty map for both), so only a lookup that times out here is logged, as a warning. `zap.chats.add_c2b_member` is the one new span, and `cire.enquiries.reply` gains an attribute `joined` (true or false). A quote always joins before it writes, so its span carries none. No new metric, secret, binding or variable.
