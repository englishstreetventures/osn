---
title: Vendor billing — Cire Vendor Pro and the enquiry gate
tags: [systems, cire, vendors, billing]
related:
  - "[[cire-vendors]]"
  - "[[cire-billing]]"
  - "[[billing-worker]]"
  - "[[billing]]"
  - "[[email]]"
  - "[[production-deploy]]"
  - "[[testing-patterns]]"
last-reviewed: 2026-12-30
---
# Vendor billing — Cire Vendor Pro and the enquiry gate

A vendor organisation subscribes to Cire Vendor Pro, the feature `vendor_pro`, through Cire's billing Worker ([[cire-billing]]). The subscription buys tools, not visibility: every listing stays in the directory whether or not its organisation pays. What it buys today is the enquiry inside Cire. A couple's enquiry to a vendor that subscribes opens a conversation in Cire; one to a vendor that does not goes to the listing's address by email, and the couple is told so before they send. The design and its reasons are in [`docs/superpowers/specs/2026-12-05-vendor-billing-design.md`](../../docs/superpowers/specs/2026-12-05-vendor-billing-design.md); the listings, claims and enquiries themselves are in [[cire-vendors]].

## Flags and bindings

cire-api reaches the Worker over the `BILLING` service binding, which the cire stack declares, inside the stack, to the billing Worker it also declares, on dev and on investigation stages only (`cireDeclaration` in [`declaration.ts`](../../cire/infra/src/declaration.ts)). Three flags govern it, each on only when exactly `"true"` (`vendorBillingFlags` in [`billing.ts`](../../cire/api/src/services/billing.ts)):

| Flag | On | Dev |
|---|---|---|
| `VENDOR_BILLING_CHECKOUT_ENABLED` | mounts the three billing routes below, when `BILLING` is bound | `"true"` |
| `VENDOR_BILLING_ENFORCED` | routes each new enquiry by the vendor gate | `"false"` |
| `VENDOR_BILLING_INR_ENABLED` | lists INR prices on the billing routes | `"false"` |

Production declares neither the binding nor the flags. The client ([`billing.ts`](../../cire/api/src/services/billing.ts)) builds an organisation's reference from `OSN_ISSUER_URL`'s origin and its id, and bounds each call at 3 seconds; a call that is refused, throws, times out or has no binding fails with the Worker's reason or `unavailable`.

Two more variables exist for the local server alone ([`local.ts`](../../cire/api/src/local.ts)), and the secret inventory forbids both on dev and production (`shared/infra/src/secrets/inventory.ts`):

| Variable | What `local.ts` does with it |
|---|---|
| `BILLING_HTTP_URL` | answers the `BILLING` binding over HTTP from a local billing Worker ([[billing-worker#Running it locally]]): each call is `POST <origin>/<method>` with its arguments as a JSON array ([`local-billing.ts`](../../cire/api/src/lib/local-billing.ts)). It must be a bare origin on a loopback host, or an `https` one on `*.localhost`; anything else stops the server, naming the variable and never its value. A non-2xx answer or a closed port fails the call, which the client reads as `unavailable` |
| `CIRE_LOCAL_VENDOR_CHAT` | when exactly `"true"`, builds the vendor chat client from `ZAP_API_URL` and cire-api's ARC key, as the Worker does. Unset, the local server runs no vendor chat, so `bun run dev`, which exports `ZAP_API_URL`, is unchanged |

The E2E suite sets both (§[[#End to end]]); under `bun run dev:cire`, `dev-env` sets `BILLING_HTTP_URL` ([[devloop-urls]]), and nothing calls it until a flag in the table above is on in `cire/api/.env`. The local server also reads the three flags from its environment.

## Routes

### Billing routes

[`vendor-billing.ts`](../../cire/api/src/routes/vendor-billing.ts):

| Method | Route | Who | Answers |
|---|---|---|---|
| `GET` | `/api/vendor/orgs/:orgId/billing` | any member | `{ status, plans, canManage, enforced }`: subscriptions, grants and feature answers without Stripe ids or the operator who granted a comp; plans with their prices; whether the caller is an admin; whether `VENDOR_BILLING_ENFORCED` is on, so the portal says where enquiries go today |
| `POST` | `/api/vendor/orgs/:orgId/billing/checkout` | admin | takes `{ plan, currency }`, answers `{ url }`, a Stripe Checkout session |
| `POST` | `/api/vendor/orgs/:orgId/billing/portal` | admin | `{ url }`, a Stripe customer-portal session |

Each needs an OSN session, spends a per-profile budget of 10 a minute, kept in each isolate's memory (`defaultVendorBillingLimiter` in [`app.ts`](../../cire/api/src/app.ts)), and checks the caller's role before any Worker call: 403 `not_org_member` for a non-member, 403 `forbidden` for a member on either `POST`. The currency must be exactly `AUD` or `INR`, else 400 `currency_refused`; the plan id goes to the Worker, which refuses one it does not sell (400 `unknown_plan`). The return URLs are the vendor portal's root on the configured origin with one query parameter, `/?billing=done` and `/?billing=cancelled` from Checkout and `/?billing=return` from the customer portal; nothing the request names reaches them. They name no organisation: Stripe keeps return URLs on its sessions, after the Worker's `forget` too, and the portal remembers which organisation it sent (§[[#What the vendor sees]]). A Worker refusal keeps its code: 409 for `already_subscribed`, `checkout_in_flight` and `no_billing_customer`; 503 for `checkout_disabled`, `return_url_refused`, `plan_unavailable` and `invalid_ref`, each logged as an error since it means the Worker is set up wrong for cire; 503 `billing_unavailable` for the rest. On dev the Worker's own `BILLING_CHECKOUT_ENABLED` is off, so checkout answers 503 `checkout_disabled`.

### What the composer asks before a send

`POST /api/organiser/weddings/:weddingId/directory/:directoryVendorId/reach`, in its own group of [`organiser-enquiries.ts`](../../cire/api/src/routes/organiser-enquiries.ts): an owner or editor (a viewer gets 403) on any plan, and a per-user budget of its own, 20 a minute (`enquiryReachLimiter` in [`app.ts`](../../cire/api/src/app.ts)), apart from the enquiry writes', so opening the composer never spends what sending needs. The thread of an email enquiry reads it too (§[[#Moving to a conversation]]). Each refusal comes before the listing is read, so it asks billing nothing. It writes nothing and is still a `POST`: each read may cost a billing call, organiser auth is a `SameSite=Lax` cookie, and the origin guard checks the `Origin` of every `POST`, so no other page can make the request with an editor's cookie. It answers `{ listing: { id, repliesByEmail, canReceive }, mustWait, sharing }`; `sharing` is what the couple may choose to send, and whether they already wrote to this vendor ([[cire-vendors#The details a couple sends]]):

- It reads the listing on its primary key (`directoryService.getListingReach`), beside the wedding's stored enquiry to it. A missing listing, or one that is not live and holds no enquiry from this wedding, answers 404 `listing_not_found` and asks billing nothing.
- It asks the gate once, through the same `gateFor` the open path uses, so `repliesByEmail` is true exactly when `routesByEmail` would send the enquiry by email.
- `mustWait` is the refusal a new enquiry to this listing would get now, whether or not one is stored: `{ error: "enquiry_limit", limit, scope, nextAt }`, `{ error: "enquired_recently", scope, nextAt }`, or null, with `scope` `wedding` or `sender` ([[cire-vendors#How many enquiries a wedding may send]]).
- `sharing.enquired` is `can_move` only while the host who sent the stored enquiry has a seat on the wedding that may read enquiries: an owner's, an editor's or a viewer's, never a helper's. For an open email enquiry whose sender has none it is `sender_left`, whatever billing says. It goes by this wedding's own emails to the listing; the move's own write holds the limits on emails.
- **A thread's own ask** sends the body `{ "for": "thread" }`, since it uses `sharing.enquired` alone. When no answer from billing could move the stored enquiry (it is a thread, it is closed, its sender has no such seat, or it is held), billing is not asked, `enquired` is `stands`, or `sender_left` for the third, and `listing` answers as while billing cannot say. With no enquiry stored it is answered as the composer is. No body is the composer's ask; any other `for` is a 400.
- `canReceive` is false only when the gate would route by email and the listing has no address. A thread or a buffer needs none, so a listing an organisation owns with no address stays sendable while that organisation subscribes.

## The vendor gate

`vendor_enquiries.routing` says how an enquiry reaches its vendor: `thread`, a chat in Cire or a buffer waiting for one, or `email`. With `VENDOR_BILLING_ENFORCED` on, a new enquiry to a listing with an `owner_org_id` asks billing whether that organisation holds `vendor_pro`, and asks once more when billing cannot answer, both inside one 3-second limit, so a call that timed out is not asked again ([`enquiries.ts`](../../cire/api/src/services/enquiries.ts)):

| Answer | The enquiry |
|---|---|
| it holds `vendor_pro` | a chat, opened as the enquiry is sent; a buffer for the daily hand-off when Zap does not take it |
| it does not | `routing = 'email'`: the whole message and the couple's address go to the listing's address, Reply goes to the couple, the message stays in `pending_body`, and no chat or Zap call is made |
| billing could not say, twice, or is not bound | as for a subscriber, with one error line, so an outage never sends a paying vendor to email |
| the gate is off | as for a subscriber; billing is not asked |
| the listing has no owner organisation | a buffer until it has one; billing is not asked |

`routesByEmail` in [`enquiries.ts`](../../cire/api/src/services/enquiries.ts) is the one test of that second row: the open path, the composer's read and the hand-off all route by it. A new enquiry goes to a live listing only: to any other, `open` answers 404 `enquiry_not_found` before billing is asked, and the route mints no claim token, so the answer says nothing of whether a hidden listing's organisation pays; an enquiry stored while its listing was live still opens again. The email route refuses before any write: 409 `vendor_cannot_receive` when the listing has no address; 409 `replies_by_email` when the request does not say the couple was told (§[[#What the couple sees]]); 503 `couple_email_unavailable` when osn-api does not give the couple's address within 3 seconds, or no lookup is wired, as on a tier without Resend; 409 `couple_email_missing` when the couple's account holds none. A reply or a quote on an email enquiry answers 409 `awaiting_vendor`. Opening an email enquiry again once its organisation subscribes, or once the gate is off, makes it a thread, whether by a second send or by the couple's move (§[[#Moving to a conversation]]): its stored message is posted into a new chat once, and the vendor is emailed unless an email about it had gone before. It stays an email enquiry when the host who sent it has no seat on the wedding that may read enquiries, or no profile (§[[#What the couple sees]]). Without vendor chat configured it stays one too, as does one whose email never went (`emailed_at` null) while its listing was emailed about that wedding in the last 24 hours ([[cire-vendors#How many enquiries a wedding may send]]). Opening one again while its organisation still does not subscribe answers the stored enquiry and sends nothing more.

## What the couple sees

**Before they send.** The enquiry composer (`EnquireDialog` in [`cire/host`](../../cire/host/src/components/EnquireDialog.tsx)) reads the route above when it opens, and aborts the read when it closes first. When `repliesByEmail` is true it shows, under the message box and above Send, and named by the box as its description, "This vendor replies by email and will receive your email address." When `canReceive` is false it turns off the message box and Send, and says "This vendor can't take enquiries yet: their listing has no email address." A read that fails shows nothing and leaves both on, since the open route still guards the send. Between the box and that line sit the details the couple may choose, and what the vendor will get ([[cire-vendors#The details a couple sends]]). For a vendor the couple already wrote to there are none: the line says so, and Send is off, unless a second send would move an email enquiry into a thread (`sharing.enquired` is `can_move`), when it says that what is written there is not sent. When a new enquiry would be refused now (`mustWait`), it says so under the message box and leaves Send on (§[[#When a send must wait]]). The look is in [`cire/host/DESIGN.md`](../../cire/host/DESIGN.md) §An enquiry thread.

**The send.** `POST …/enquiries` takes `repliesByEmailShown`, which must be a boolean (anything else is 400). An enquiry the gate would send by email, without it set to `true`, is refused with 409 `replies_by_email`: nothing is written, mailed or posted, and `cire.enquiry.disclosure_refused.count` counts it. That answer is itself the disclosure. The composer shows the line from it, announced and ending "Send again to go ahead.", with no toast, keeps the message, and the next Send carries `repliesByEmailShown: true`. This covers a vendor whose subscription ended between the read and the send, and a composer whose read failed. The flag guards that race for an honest host; it is not a record that anyone read the line, and nothing stores it.

**After the send.** An email enquiry's thread has no reply box. In its place a note names the vendor and says what happened:

| The enquiry | The note |
|---|---|
| given up (`emailFailed`) | We couldn't email Rosewood Barn. Try contacting them another way. |
| not emailed yet (`emailed` false) | Sending to Rosewood Barn by email. |
| emailed with the sender's address (`emailCarriesAddress`), read by the host who sent it | Sent to Rosewood Barn by email with your email address; they reply to you there. |
| the same, read by another host | Sent to Rosewood Barn by email with the email address of the host who sent it; they reply to that host there. |
| emailed without it | Sent to Rosewood Barn by email. They can reply once they subscribe to Cire Vendor Pro. |

While the thread offers the move below, or says that whoever sent the enquiry may not read it, the first and last notes stop after their first sentence. So does the last wherever the inbox says so (`senderLeft`, [[cire-vendors#Who writes in it]]).

The enquiry list answer carries `routing`, `emailed`, `emailFailed` and `emailCarriesAddress` for this (`EnquiryDto` in [`enquiries.ts`](../../cire/api/src/services/enquiries.ts)); the address is always the one of the host who sent the enquiry (`createdBy`). A re-open that turns an email enquiry into a thread keeps `emailed` and `emailCarriesAddress`. Its chat opens in the name of the host who sent the enquiry, so it opens only while that host has a seat on the wedding that may read enquiries, so an owner's, an editor's or a viewer's and never a helper's (`senderSeated` in [`enquiries.ts`](../../cire/api/src/services/enquiries.ts)); the UPDATE that makes the thread holds that test too. When another host asks for it, cire-api also asks osn-api first, with no cache, whether that sender still has a profile. Without such a seat, a profile or an answer, the enquiry stays as it is, no chat opens and nobody is emailed: with no seat or no profile the move's outcome is `sender_left`, and with no answer it is undecided. An email sent at open always carries the couple's address. Only the sweep below sends one without it: the hand-off, for an enquiry the couple sent before anything could tell them, and a retry whose sender holds no such seat or no address now; each writes `email_carries_address` to match the email that went. `open` answers what the row holds after its send: if a re-open, the sweep or an erasure moved the row while the email was in flight, it answers that row, or 404.

### Moving to a conversation

Once the vendor of an email enquiry takes enquiries in Cire, the couple can move the enquiry to a conversation from its thread. An owner or editor who opens an open email enquiry makes the portal read `reach`, with `{ "for": "thread" }`, once for each enquiry while the inbox is open. When the answer is `can_move`, the foot of the thread says "Rosewood Barn now takes enquiries in Cire." with the button **Move to a conversation**. When it is `sender_left`, the same place says "The person who wrote this enquiry can't read this wedding's enquiries any more. To talk to this vendor in Cire, delete it and send a new one." and has no button ([`EnquiryMove.tsx`](../../cire/host/src/components/EnquiryMove.tsx), [`enquiry-move.ts`](../../cire/host/src/lib/enquiry-move.ts)). A viewer sees no offer.

The button calls `POST /api/organiser/weddings/:weddingId/enquiries/:id/move`, which takes no body and has the gates and the budget of a send. It re-opens the stored enquiry by the rules of §[[#The vendor gate]] and opens no new one, so it counts towards no limit. It answers 201 `{ enquiry, outcome }` once it knows what became of the enquiry:

| `outcome` | When |
|---|---|
| `moved` | the enquiry is a conversation, now or already |
| `by_email` | billing says the vendor does not subscribe; or the enquiry is closed or its listing has been deleted, so nothing could make it a conversation |
| `sender_left` | the host who sent it has no seat on the wedding, or a helper's, which reads no enquiry; or osn-api names no profile for them |

503 `move_undecided` means that nobody can say yet and nothing was written, so the host can try again: billing or osn-api did not answer, the daily run or another send holds the enquiry, its email never went and a limit on emails holds the listing's next one back ([[cire-vendors#How many enquiries a wedding may send]]), or vendor chat is not configured. An enquiry the wedding does not have, or one deleted while the move ran, is 404 `enquiry_not_found`.

| The answer | What the thread shows |
|---|---|
| `moved`, with a chat | the messages and a reply box; a toast says the conversation is open |
| `moved`, no chat yet | the message and, in place of the reply box, a note: "We've emailed your message to Rosewood Barn. You can write again here once the conversation opens, usually within a day." Where no email had gone: "Your message hasn't reached Rosewood Barn yet. You can write again once it has." |
| `by_email` | "Nothing changed: this enquiry is still an email." in place of the offer |
| `sender_left` | "Nothing changed: the person who wrote this enquiry can't read this wedding's enquiries any more. To talk to this vendor in Cire, delete it and send a new one." in place of the offer |
| 503 `move_undecided`, or any other failure | the offer and its button stay; a toast says why, and to try again |
| 404 | the thread closes, a toast says the enquiry is no longer in this wedding, and the lists are read again |

The daily run opens the chat in the second case, and a reply sent before then answers 409 `awaiting_vendor`.

### When a send must wait

`POST …/enquiries` refuses a new enquiry past a daily limit ([[cire-vendors#How many enquiries a wedding may send]]). The composer says so before anything is sent where `reach` already answers `mustWait`, in a notice under the message box, and never for an enquiry that is stored. A send that is refused says why in an alert of its own above Send, in place of that notice. Both give the time in the reader's own zone, and keep the message ([`next-send.ts`](../../cire/host/src/lib/next-send.ts), `waitToSend` in [`enquiries-api.ts`](../../cire/host/src/lib/enquiries-api.ts)):

- 429 `enquiry_limit`, `scope: "wedding"`: "This wedding has sent 20 enquiries in the last 24 hours. You can send the next one tomorrow at 9:05 am."
- 409 `enquired_recently`, `scope: "wedding"`: "It's too soon to write to this vendor again. You can send your enquiry today at 4:20 pm."
- 429 `enquiry_limit`, `scope: "sender"`: "Your weddings have sent 40 enquiries in the last 24 hours. You can send the next one today at 4:20 pm."
- 409 `enquired_recently`, `scope: "sender"`: "Another of your weddings wrote to this vendor in the last 24 hours. You can send this enquiry today at 4:20 pm."

The number is the answer's own `limit`. An answer that names no `scope` gets the wedding's words. The time is rounded up to the whole minute, so a send at the time it names goes through. Without a time it can read, the composer says the first sentence alone.

A send to a vendor that is being deleted, or whose enquiry is, reads `reach` once more before it lets the `DELETE` go. If the new enquiry must wait, the vendor can take none (`canReceive` is false), or the vendor replies by email and the composer has not said so, nothing is deleted and nothing is sent, the composer says which, and Undo still works ([[cire-vendors#In the portal]]). For the email, the next Send goes ahead. A read that fails stops nothing.

## What the vendor sees

An organisation's billing is the vendor portal's **Billing** view. Once the vendor opens an organisation, a strip picks between its **Listing** and its Billing ([`OrgView.tsx`](../../cire/vendor/src/components/OrgView.tsx)), at `/#/orgs/<id>` and `/#/orgs/<id>/billing`. Why it sits there, its parts, its states' words and its tests are in [`cire/vendor/DESIGN.md`](../../cire/vendor/DESIGN.md) §An organisation's two views and §Components.

- **One read.** The org view reads the billing route once as it opens (`createOrgBilling` in [`org-billing.ts`](../../cire/vendor/src/lib/org-billing.ts)), and both views draw from it, so a switch spends nothing of the 10-a-minute budget. When the address names the organisation (a reload, a return from sign-in or Stripe), the read goes out beside the list call that confirms the vendor belongs to it, and is dropped if they do not. A 404, the routes not mounted, says "Billing isn't available here yet."; any other failure says why, with "Try again"; an expired session signs the vendor in again.
- **What it offers.** `billingState` in [`billing-store.ts`](../../cire/vendor/src/lib/billing-store.ts) reads the state. A subscription the organisation holds, any not `canceled` or `incomplete_expired`, decides first: trial, active, ending, past due (with the grace's end only when the feature's reason is `grace`), or, for any status the policy refuses, a line sending the vendor to "Manage billing". Without one, a live grant shows, then an ended subscription, then free. Plans show only for free, ended and granted. An organisation with any subscription, ended included, is held to its currency, since one Stripe customer holds one currency. The free state says enquiries reach the vendor by email only when `enforced` is true.
- **Leaving for Stripe.** Subscribe posts `{ plan, currency }` to checkout and Manage billing posts to portal, one request at a time ([`billing-checkout.ts`](../../cire/vendor/src/lib/billing-checkout.ts), loaded with the billing view). The portal follows the answer only when its origin is exactly `https://checkout.stripe.com` or `https://billing.stripe.com`; any other says so and opens nothing. Just before it leaves, it writes `{ orgId, startedAt }` to sessionStorage under `cire.vendor.billing-trip` ([`billing-trip.ts`](../../cire/vendor/src/lib/billing-trip.ts)), which survives the same-tab trip to Stripe and a sign-in on the way back, and which no other origin or tab can write. A member who is not an admin sees every button off and sends nothing.
- **Coming back.** As the dashboard starts, after the session check, it takes `billing` off the address once. It honours the return only when this tab's record is whole and no more than a day old (Stripe Checkout's own expiry; the Worker sets none), and then opens that organisation's billing in the same `replaceState`, so a reload or Back does not replay it. It deletes the record on every return, honoured or not; a return with no record, a stale one or an unknown word opens, reads and confirms nothing. A visit with no `?billing=` leaves the record, so Back from Stripe and Forward again to pay still lands. An organisation the vendor is not a member of opens the picker. `cancelled` says nothing was charged. `return` says changes made in Stripe can take a minute and offers Refresh. `done` reads billing and, while no held subscription shows, reads again after 1, 2, 4, 8 and 8 seconds (`pollUntilActive`): six reads at most over 23 seconds, inside the budget. It stops at the first read that finds one held, at once on a 429, when the vendor leaves the organisation, and when they press Refresh, Check again or Try again, so a manual read never runs beside it; a read that fails otherwise is skipped. If none finds it, the view says Stripe is still confirming and offers "Check again", and never says the subscription is on until a read does. Each of these lines shows inside one `role="status"` region that stays mounted for the whole return, so a screen reader hears how it ended.
- **The listing's line.** The Listing view leads with one line when the last payment failed (past due) or Vendor Pro is off until billing is sorted out, each with "Open billing"; it shows nothing otherwise, and nothing when the read fails.

## Retries and the daily hand-off

**The hand-off.** The daily cron's hand-off ([[cire-vendors#Email-verification claim flow]]) takes buffered threads only, not at all while a restore's stop stands ([[backup-dr#cire-api, after a restore of cire-db]]), and asks the gate too: once per organisation a run, with no second try, so it adds at most one billing call per organisation, and at most five more than the hand-off cap. A buffered enquiry to an organisation without `vendor_pro` is sent as an email instead, without the couple's address and without a reply-to. That email says their contact details are not included and asks the vendor to subscribe to Cire Vendor Pro to reply in Cire. One it cannot send, for want of a listing address or Resend, stays buffered and moves to the back of the queue, with one warning a run ([`claim-review.ts`](../../cire/api/src/services/claim-review.ts)). An enquiry whose email already went out once (`emailed_at`), and which a re-open has since made a thread, becomes an email again with nothing sent, keeping whether that email carried the address. The conversion keeps any `handoff_chat_id` an earlier hand-off left, so a later re-open reuses that chat.

**Retries.** An email the transport refuses is retried. Until the transport accepts it, the enquiry holds `email_due_at`, when the claim on it runs out, and the couple still gets 201 `routing: "email"`. Every writer that sends claims the row first by setting `email_due_at` 15 minutes ahead, in an UPDATE that matches only the state it read, and once the transport accepts clears it and writes `emailed_at`, once. The daily sweep sends up to `ENQUIRY_OWED_EMAILS_PER_RUN` owed emails a run, 10 on production and 5 where the variable is not set, once their time has passed, to listings that may be emailed ([[cire-vendors#How many enquiries a wedding may send]]), least recently tried first, so two runs never send one enquiry twice and emails that keep failing cannot hold every slot. Just before each email goes, the run reads that its claim still stands, and sends nothing when it does not ([[cire-vendors#Deleting an enquiry]]); when that read fails it sends nothing either and clears the listing's record of the email, and the enquiry waits for a later run. An email the mail service refused goes again on the first run after its claim; one nobody answered for waits for the first run 24 hours or more after it went. Its claims and its clear are one UPDATE each for the whole run, and each claim's batch stores the emails' time in `vendor_enquiry_sends`; the clear also writes `email_carries_address` to 0 for each send that went without the couple's address. An email routed at open goes again with the couple's address and reply-to while its creator still holds a seat on the wedding that may read enquiries and osn-api has an address for them; otherwise it goes without them, and while osn-api does not answer it waits. `email_attempts` counts the sends; an email refused on its fifth (`EMAIL_ATTEMPTS`), or whose listing has lost its address, is given up: `email_failed_at` is set, nothing is owed, and one error line a run counts them. The enquiry answer says so as `emailFailed`, and the couple's note warns that the email did not go. A re-open does not turn an enquiry into a thread while a claim holds; once it has run out, including on a given-up email, the thread delivers the message and nothing is owed. CHECKs keep `email_due_at` off threads and a given-up email neither owed nor sent.

## Observability

| Signal | What it shows |
|---|---|
| span `cire.billing.<method>` | one billing call; its parent span says who asked: `cire.enquiries.open`, `cire.enquiries.reopen` (under `cire.enquiries.move` when the couple moved it), `cire.directory.enquiryRouting` or the sweep's `cire.claimReview.sweep` |
| span `cire.directory.enquiryRouting` | the composer's or a thread's read, annotated `gate` with the gate's answer (`subscribed`, `free`, `unavailable` or `ungated`), or `not_asked` |
| span `cire.enquiries.move` | a move, annotated `outcome`: `moved`, `by_email`, `sender_left` or `undecided` |
| span `cire.enquiries.remove` | a host deleting an enquiry |
| span `cire.billing_routes.<op>` | a billing route: `read`, `checkout`, `portal` |
| counter `cire.billing.call.count` | billing calls, by method and outcome |
| counter `cire.enquiry.routing.count` | where an enquiry went, and at which step |
| counter `cire.enquiry.refused.count` | new enquiries refused by a daily limit, by `reason`: `limit`, `sender_limit`, `recent` or `sender_recent` |
| counter `cire.enquiry.disclosure_refused.count` | sends refused with 409 `replies_by_email`; no attributes |
| counter `cire.enquiry.details.count` | new enquiries that carry each kind of detail, by `detail`: `event`, `event_name`, `area` or `guests`; never what one said |
| span `cire.enquiryDetails.offer` | the read of the events and the guest number the composer offers |
| spans `cire.enquiries.checkDetails`, `cire.enquiryDetails.resolve` | the check of the details before a send, annotated `refused` with `already_enquired`, `event_names_consent_outdated`, `event_details_changed` or `area_names_place` |

Names and attributes are in [`metrics.ts`](../../cire/api/src/metrics.ts). A refused send also annotates `cire.enquiries.open` with `refused`: `replies_by_email`, `already_enquired` when another send landed after the details were checked, or `enquiry_limit` or `enquired_recently` when one took the last place. The route's own check names those two on `cire.enquiries.send`. Either goes with `refused_scope`: `wedding` or `sender`. The composer's read logs nothing when billing cannot answer; the open path logs that once.

## End to end

`cire-registry-money` proves the gate end to end, on that flow's sign-in, after its enquiry steps ([`cire-vendor-billing.ts`](../../tools/e2e/tests/support/cire-vendor-billing.ts)). The suite's cire-api runs with `VENDOR_BILLING_ENFORCED` on, `BILLING_HTTP_URL` at the suite's billing Worker and `CIRE_LOCAL_VENDOR_CHAT` on with `ZAP_API_URL` at its Zap stand-in ([[testing-patterns#What one run does]]). That Worker is the bundle the cire stack deploys, in workerd against local Stripe. The launcher starts a trial for each organisation in `BILLING_ACTIVE_AT_BOOT` (`tools/e2e/src/config.ts`) before any flow, and the flow ends and restarts Lumen's subscription, each through Checkout or a cancel at local Stripe and the signed webhook events that follow ([`billing.ts`](../../tools/e2e/src/billing.ts)). cire-api still reaches it over HTTP rather than the service binding, so the RPC binding is covered by the cire stack's own tests.

On three Crimson weddings and one claimed listing, Lumen Photography:

1. The composer opens with no line while Lumen subscribes, after one `check` with Lumen's reference. Send is off while the message box is empty, here and on each composer after.
2. The subscription ends. The first Send answers 409 `replies_by_email`, writes nothing and mails nothing, and the line appears announced, ending "Send again to go ahead.", under the message box and above Send, with the message kept and no toast. The screenshot is `e2e-artifacts/screenshots/cire-registry-money/enquire-replies-by-email.png`.
3. The second Send goes by email: one mail to Lumen with the wedding's name, the message and the couple's address, with Reply to the couple, and no chat. The thread shows the emailed-with-address note, no reply box and, after its own read of the listing, no move to a conversation.
4. Still unsubscribed, the composer on the second wedding shows the line as it opens, and the message box names it as its description (`enquire-replies-by-email-on-open.png`). The first Send goes by email with no refusal, since the composer sends what its read said: a second mail to Lumen, naming that wedding.
5. Lumen subscribes again, paid at once since its trial is spent. On the third wedding the composer shows no line, and the send opens a chat whose first message is the couple's; the notice mail Lumen gets carries no address.
6. Back on the first wedding, the emailed enquiry's thread reads the listing again, now `can_move`, and offers the move. A press answers 201 `moved`, the message stands once with a reply box under it (`enquiry-moved.png`), the row is a thread with a chat and no held body, and Lumen gets no further email.
7. cire-api made exactly ten `check` calls for Lumen, by the Worker's call ledger (`GET /__local/calls`): five composer or thread reads, four sends and the move.

The results go to `e2e-artifacts/results.json` with no ids, thread URLs or whole mail texts, so a rerun matches it byte for byte.

## Launch order

Each step needs the one before it. Production checkout stays off until step 3 ships.

1. The billing Worker on dev ([#2692](https://github.com/englishstreetventures/osn/pull/2692), merged), and cire-api's billing routes and gate ([#1175](https://github.com/englishstreetventures/osn/issues/1175)), with the disclosure above.
2. A dev check of `check` over the real binding before any production enforcement, since the E2E suite answers it over HTTP: turn enforcement on for dev, open the composer on a listing whose organisation holds no subscription, and turn enforcement off again. The line shows only when `check` answered over the binding (`free`); a call that failed answers `unavailable` and shows none, and `cire.billing.call.count` counts its outcome. Do not send: dev cire-api has no Resend or Zap, so a send to an organisation without a subscription answers 503 `couple_email_unavailable`, and one to a subscriber is stored and waits for a chat that dev never opens.
3. osn-api calls the billing Worker's `forget` for every organisation it deletes ([#2732](https://github.com/englishstreetventures/osn/issues/2732), [[account-deletion#Organisation billing]]); production checkout stays off until a cire production release has deployed the Worker, a musubi production release has bound osn-api to its `BillingErasure` (englishstreetventures/osn#2773), and the billing Worker refuses to create a customer again under a reference it has forgotten. Until then, a checkout cire-api allowed just before an organisation's deletion can reach the Worker after its forget has answered, and make a Stripe customer and a payable session that nothing forgets ([[account-deletion-laws#What the proofs and the tests do not show]]).
4. The vendor portal's billing view ([#1176](https://github.com/englishstreetventures/osn/issues/1176)), where Checkout and the customer portal send the vendor back (§[[#What the vendor sees]]).
5. [#1177](https://github.com/englishstreetventures/osn/issues/1177) (GST, Stripe Tax and the billing compliance work), then checkout on the Worker, then INR prices.
6. Enforcement only on a tier with Resend and Zap, and only once checkout is on there, so a vendor sent to email can subscribe.
7. Production: the Worker's own production steps ([[cire-billing#Production]]); a pull request that declares `BILLING` and the three flags, all off, on the production cire stack; then checkout; enforcement last ([[production-deploy#3.10 Vendor billing (cire-api)]]).

## Related

- [[cire-vendors]] — listings, claims, the hand-off and the enquiry routes
- [[cire-billing]] — Cire's billing Worker: its plans, bindings, hosts and production steps
- [[billing-worker]] — the billing Worker's calls: `check`, `status`, `checkout`, `portal`, `catalogue` and `forget`
- [[billing]] — `@shared/billing`, which the Worker runs
- [[email]] — the reply-to an email enquiry carries
- [[production-deploy]] — §3.10, turning vendor billing on in production
- [[testing-patterns]] — the E2E stand-ins this flow runs against
