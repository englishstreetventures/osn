# Customer support: tickets from the page that went wrong, one inbox to answer them

Date: 2026-12-30 · Status: approved by the owner, 2026-12-30 · Pulse's part: englishstreetventures/osn#3272

## Goal

Someone who is stuck in Cire or Musubi opens help on the page where it happened, sends a ticket that already says what it is about, and reads the answer later. The owner answers every ticket from one private inbox, and learns from the same place that a shared limit has been reached.

It serves hosts, vendors, guests, Musubi account holders and people who are signed out. Pulse joins later (#3272).

This is not chat. The owner answers alone, when they can. Nothing here shows who is online or typing, or promises a reply time.

## Decisions

### Owner, 2026-12-30

1. The direction is "Help on the problem": help opens where something went wrong, a known limit is explained before the person writes, what the ticket is about is attached and can be taken off, and the answer is read in the app.
2. "We definitely can't do conversations, I don't have that kind of presence so it'll have to be async support tickets."
3. Cire and Musubi come first. Pulse has its own issue.
4. One inbox for all products.
5. Hosts, vendors, guests and signed-out people may all write.
6. Tickets and the inbox live in a small service of their own, with its own database.
7. Cloudflare Access guards the inbox.
8. The inbox is the "support concierge" that limit alerts go to. The owner also gets a short email, through Cloudflare, for alerts and new tickets.
9. Guests and signed-out people get their answer by email: "they'll provide an email".
10. A guest sees "Ask your hosts" first, then the form.
11. Only the person who wrote a ticket can read it. Co-hosts cannot. The page the owner chose from said they could; this replaces it.
12. A ticket is deleted 12 months after its last message, or when the account is deleted.
13. AI limits have no code to cite, because people can buy more. The owner still gets the alert when free weddings use up the shared daily AI amount.
14. The email cap stays, and the owner buys the larger plan when it is reached: "I just need to be alerted".
15. "If things like email capacity is hit or other capacity is hit, customers should also be able to reference something in their support ticket."

### My calls, for the owner to correct

- **Answers by email go through Cloudflare, never Resend.** Cloudflare sends to anyone on the Workers Paid plan production already has: 3,000 emails a month included, then US$0.35 for each 1,000 ([its pricing page](https://developers.cloudflare.com/email-service/platform/pricing/), read 2026-12-30). So an answer goes out on a day when Resend's emails are used up. A new account starts with a lower daily quota, whose size Cloudflare does not publish, so an answer that is refused waits and is sent again.
- **No email goes out when a ticket arrives, except to the owner.** A receipt would let anyone send mail to a stranger by typing their address. The page itself says the ticket was received and shows its reference.
- **A signed-in person may leave an address too.** The field is optional and empty for them. Their email says only that an answer is waiting, with a link. A signed-out person's email holds the answer, since they have nowhere else to read it.
- **The inbox is plain pages drawn by the Worker,** in Musubi's colours and type, with no app build. One person uses it.
- **The person can write again on a ticket they can open.** That puts it back in the owner's list. Someone signed out replies to the email, which reaches the support mailbox, or sends a new ticket.

## Approaches considered

| Approach | Why, or why not |
|---|---|
| **A support service of its own** (chosen) | Pulse can join without a rebuild, and customers' messages stay out of the sign-in database and the wedding database. Deletion has to reach one more place. |
| Inside osn-api | Less to set up. Messages and wedding details would share a database with sign-in data. |
| One store in each product | Deletion is simplest. The code is built once for each product, and one answer to a shared limit has to be written in several places. |
| A bought help desk | Another company would hold customers' messages, at a monthly price for each person. |

## What people see

### Asking for help

- **Hosts and vendors:** a "Help" row in the account menu, "Help with this page" at the foot of each module, and a link on the notice of a reached limit. Requests are listed on a Help page, reached from the account menu.
- **Musubi account holders:** a "Help" row in the account menu and one in Settings.
- **Guests:** "Help" at the foot of the invite. It opens with "Your hosts can answer questions about the wedding, such as changing your reply." Below it is a button to write to us when the page itself is not working. It does not send the couple a message.
- **Signed-out people:** `/help` on `cireweddings.com` and on `musubi.social`, linked from each sign-in screen. The support address stays on the terms pages, for when the form is down too.

The form has one box, the thing it is about, and an email address. The attachment is shown in words before sending and has a Remove button.

| Sender | What is attached | Email address |
|---|---|---|
| Host | The page, the wedding's name, and the limit when there is one | Optional |
| Vendor | The page and the listing's name | Optional |
| Musubi account holder | The page | Optional |
| Guest | The invite page and the wedding's name. Never their name, household or code | Required |
| Signed out | The page they came from, when it is one of ours | Required |

Under the box: "Please leave out card numbers and health details." Under Send: "A person reads every request. Only you can see this one." The second sentence is left out for signed-out people and guests, who are told "We'll email the answer to this address."

### A ticket

A ticket is drawn as an entry, not as speech bubbles: what was asked, with its date; what it was about; its status (**Sent**, **Answered** or **Closed**); and each answer under the heading "Answer from support", with its date. An answered ticket has "Write again" and "That fixed it", which closes it. The account menu's Help row shows a dot while an answer is unread.

### A limit that has been reached

When Cire's emails for the day are used up, every host sees the same notice with the same code, whether or not they have emails waiting. It says that emails may take a few days to go out. `MAIL-30DEC` names the limit and the UTC day, and nothing else. The notice and the code never depend on the wedding, a household or an address.

| Limit | The customer | The owner |
|---|---|---|
| Cire's emails for the day | The notice, with `MAIL-30DEC` | An alert, and how many tickets cite it |
| Free weddings' shared AI for the day | No code. The AI feature's own notice offers more AI to buy | An alert |
| The wedding's own plan is full | "Our plan is full" filled in as what the ticket is about, with no code | A ticket like any other |
| Cire is down | The support address on the terms pages | An email to the support mailbox |

### The inbox

One page at `support.musubi.social`, for the owner.

- **To answer:** alerts first, then tickets, the longest waiting at the top. Tickets that cite one code are one row, with a count.
- **A ticket:** product, kind of sender, what it is about, the messages, a box to answer in, and whether the emailed answer went out. Buttons to close it and to delete it.
- **A group:** the alert, its tickets, and one box. "Answer all 6" puts the same answer on each ticket that is still waiting. A reminder says: "Answer about the limit, never about one guest or address." A ticket that joins later shows that answer, ready to send.
- **Search** by reference or email address, for a request from someone who wants their data or wants it deleted.

An alert says which limit, which day, how many tickets cite it, and what to do next, such as "Buy Resend Pro, then raise the cap". It is cleared by hand.

The owner gets one email for each new alert, and at most one an hour that says new tickets are waiting. Neither holds a customer's words, name or address.

## Design

### Where it lives

A new package, `musubi/support` (`@musubi/support`): one Worker deployed by the musubi stack with its own D1 database, built as `musubi/ai` is. Products reach it over private service bindings. Its only public route is the inbox.

| Entrypoint | Bound by | Can |
|---|---|---|
| `CireSupport` | cire-api | Open a ticket, list and read one person's tickets, write again, close, raise and read a Cire limit, forget a person's Cire tickets, forget a wedding or a listing |
| `MusubiSupport` | osn-api | The same for Musubi tickets, and for every product: export a person's tickets, forget a deleted person, run the tidy-up, answer the health check |
| `fetch` | Cloudflare Access, then the Worker's own check | The inbox |

The product is set by the class, never by an argument, so Cire cannot read a Musubi ticket. cire-api and osn-api check who the person is before they call. A read always names the person, and a ticket of anyone else's answers as one that does not exist.

### Data

| Table | Holds |
|---|---|
| `tickets` | Id, reference, product, kind of sender, the profile when signed in, the reply address when given, page, wedding or listing id and name, limit and day when cited, status, times |
| `messages` | Ticket, author (`customer` or `support`), text, time |
| `limits` | Limit and day, once each; when it was raised; when the owner cleared it; the answer last sent to its group |
| `outbox` | Each email still to send: what kind, which ticket or limit, tries, last failure code |

A reference looks like `CS-7K4M2Q`: random, with no letters that look alike. It opens nothing by itself.

States: `new` (waiting for the owner), `answered`, `closed`. Writing again moves `answered` or `closed` to `new`. An answer moves `new` to `answered`. Each move names the state it expects, so two at once cannot both win.

### Sending email

The Worker sends through Cloudflare's `send_email` binding. Each email is a row in `outbox`, written in the same batch as the thing it is about, then tried at once in the background. One that fails is tried again by the tidy-up, which osn-api already runs for Musubi AI every six hours; the dev account has no cron to spare. After three days the inbox marks it "not delivered", or "may not have arrived" when one of its sends ended without an answer.

Answers come from "Cire support" or "Musubi support" on that product's own domain, with replies going to the support mailbox. The dev account is on Workers Free, which sends to verified addresses only, so on dev an answer reaches nobody but the owner.

### Who can open the inbox

Cloudflare Access asks for proof before the page loads. The Worker then checks Access's signed token on every request: its signature, issuer, audience and expiry, and that its email is the owner's. With any of those settings missing, the inbox answers 503 and opens for no one. Forms are accepted only from the inbox's own origin.

### Holding off spam

| Sender | Limit |
|---|---|
| Signed in | 10 messages a day for each profile, and 500 in one ticket |
| Guest or signed out | Turnstile, 5 a minute for each network address, and 200 tickets a day in all |

A message is at most 4,000 characters. On a deployed tier with no Turnstile secret, the signed-out form is not offered and the page shows the support address instead. Past the day's 200, it does the same, and the owner gets an alert.

### Before it is ready

Production releases go out daily, so each product shows Help only when its API reports that support is on. It is on only where the binding exists and `SUPPORT_ENABLED` is `"true"`. Production has neither until the last phase.

### Errors

- The service does not answer: "We couldn't send this. Your message is still here." The text stays in the box, and the support address is shown.
- Sent twice: the form sends a random key with each ticket, and a second send with the same key answers with the first ticket.
- The email address is mistyped: Cloudflare may take the email and the mailbox refuse it later, so the inbox says "Email accepted", and "not delivered" only for one Cloudflare never took. The person can be reached no other way, so the form asks them to check it before sending.

## Privacy

- **Kept:** the message, what it is about, and the address when given. For a signed-in person, their profile id. No IP address, device or household.
- **For how long:** 12 months after the last message. Alerts, 12 months.
- **Deleting an account** deletes the person's tickets in every product. "Remove my Cire data" deletes their Cire tickets. A purged wedding is taken off every ticket that names it.
- **Someone signed out** asks by email, as for any other data. The owner finds their tickets by address, and deletes them in the inbox.
- **Export:** "Download my data" on Musubi includes the person's tickets.
- **Logs and measurements** never hold a message, an address, a name or a reference.
- Cloudflare is already named as a processor. Its new use for customer email is added to its row.
- Both products' privacy notices, the guest notice, the data map and the retention page are changed. **The notice wording goes to the owner before it merges.**

## Testing

1. In workerd, with the bundle the stack deploys and a stand-in for the email binding and for Access: open, answer, write again, close; a group answered once; each limit above; each refusal of a wrong product, wrong person or wrong Access token; an email that fails and is sent later; forgetting, export and the 12-month clean-up. It writes `results.json`, the same on two runs.
2. In a browser, end to end: a host sends a ticket from a page, the owner answers it in the inbox, and the host reads it. A guest does the same and gets the answer in the mail stand-in. Screenshots at laptop and phone size, light and dark.
3. A check that two weddings, one with emails waiting and one without, get the same notice, byte for byte.

## Phases

Each is one pull request and one session.

1. **The service and the inbox,** on dev. No product shows Help yet.
2. **Cire hosts and vendors:** the form, the Help page, deletion and export.
3. **Musubi, guests and signed-out people:** their forms, and answers by email.
4. **Limits:** the notice, the code and the alerts. It needs `feat/host-sends-invites` (#2471) merged, because that branch builds the daily email count.
5. **Production:** the Worker and database, Access, the two sending domains, the privacy notices, and Help switched on.

The AI alert can be raised once phase 2 binds `CireSupport` to cire-api. The session building Musubi AI in Cire's plans (#3019) calls it from there.

## Out of scope

- Chat, attachments and screenshots, saved replies, help articles, a second person answering, and Pulse (#3272).
- Support that other organisations give through Zap (#579, #581).
- Raising the email cap or changing any plan.

## What the owner has to do

- **Phase 1:** verify your address as a destination in the dev Cloudflare account, and add the dev inbox to a Cloudflare Access application there.
- **Phase 5:** the same on the production account, where Access has to be turned on first (free for up to 50 people), and add both sending domains to Cloudflare's email service. Approve the notice wording.

## Done when

- A host, a vendor, a guest, a Musubi account holder and a signed-out person can each send a ticket on production and get the answer, on a day when no Resend email can be sent.
- The owner answers all of them from one page that nobody else can open.
- When the day's emails are used up, the owner gets one email about it, and hosts can cite the code.
- Nothing a host sees tells them about a single household or email.
- Deleting an account, removing Cire data and downloading data all cover tickets.
