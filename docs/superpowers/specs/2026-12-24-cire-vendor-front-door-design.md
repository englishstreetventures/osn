# Cire vendors: a front door that works — design

Date: 2026-12-24 · Status: approved by the owner on 2026-12-24 · Epics: englishstreetventures/osn#453, englishstreetventures/osn#2674 · Closes englishstreetventures/osn#1621, englishstreetventures/osn#1987

This is step 1 of the vendor and planner work. The next step, linking a booked vendor to a wedding, has its own design. Sections 1 and 2 are built, and section 3 but for the public page, which is phase 4.

## Goal

Any couple can find a vendor and write to them. Any vendor, or a colleague the vendor allows, can answer. A vendor has a page good enough to send to a client.

## Before this design

- A listing a vendor makes in the portal records nobody for its chats (`upsertListingForOrg`, `cire/api/src/services/directory.ts`). A couple's message to it waits for ever, and a reply answers 409 `awaiting_vendor`.
- On a claimed listing only the person who claimed it can reply or quote (`mayReply`, `cire/api/src/routes/vendor-enquiries.ts`). Zap takes a message only from a chat's members, and cire-api cannot add one to a chat that exists.
- Browsing the directory and sending an enquiry need the Crimson tier (`cire/api/src/routes/vendor-directory.ts`, `organiser-enquiries.ts`). The owner decided on 2026-12-05 that the directory is free to couples.
- A listing is text: name, categories, description, contact details, area and price guide. It has no photo, no package and no address to share.

## Decisions

### The owner's

- 2026-12-05: "…offering our wedding vendor directories to couples for free as well and instead only paywalling them on booking via cire and getting the centralised organisation."
- 2026-12-05: a vendor with a subscription gets an in-app conversation, and one without gets the enquiry by email. This design keeps that rule.
- 2026-12-24, asked during phase 1 how a new chat should start: "Couple alone".
- 2026-12-24, asked what happens to an enquiry whose sender deletes their account before the vendor answers: "Close the conversation".
- 2026-12-24, asked whether to fix the enquiry emails' links (osn#1987) in phase 1: "Fix it here".
- 2026-12-24: a vendor booked on a wedding sees their own part of it free. Vendor Pro covers the vendor's own workspace.

### My calls, for the owner to correct

1. **Who replies.** Any member of the vendor's organisation may reply and quote. They join the chat with their first reply, and the couple see who wrote.
2. **Who edits.** Only an admin of the organisation edits the listing, its photos and its page. Any member still keeps the calendar.
3. **What opens on every tier.** Browsing, availability, sending an enquiry, and reading and answering its thread. Crimson keeps the couple's own vendor list, adding a vendor by hand, and links to the budget.
4. **The page is public**, at `cireweddings.com/vendors/<name>`, and an admin publishes it. It is off until they do, for listings that exist now too.
5. **The page and photos are free.** The directory is worth browsing only if listings look good, and the subscription sells tools, not visibility.
6. **Limits.** 12 photos of up to 5 MB each and 6 packages for each listing.

## Out of scope

Weddings from outside Cire, an enquiry form for the vendor's own website, accepting a quote, contracts, payments, reviews, roles beyond admin and member (osn#2678), and distance search (osn#475).

## Approaches

**How a colleague replies**

1. *Add them to the chat when they first reply (chosen).* One new internal Zap route, and a chat that opens with the couple alone. Each message carries its true author, and leaving the organisation ends the right to reply.
2. *Send every reply as the claimant.* No Zap change, but the couple see the wrong author, and all replies stop when that person leaves.
3. *Add the whole organisation when the chat opens.* Simple, but people who never answer enquiries gain a couple's messages, and later joiners are missed.

**Where the public page lives**

1. *The marketing site's Worker, with this one route rendered on request (chosen).* The address is on the main domain, search engines read real HTML, and an edit shows at once. The site is fully static today, so it gains its first server route.
2. *The guest site.* It already renders on request, but its addresses belong to weddings, so a vendor and a wedding could want the same one.
3. *Static pages built at release.* Nothing to run, but an edit would wait for the next release.

## Design

### 1. Replies

- An enquiry to any listing an organisation owns opens a chat at once, with the couple's sender alone in it. The listing records nobody for its chats, so `directory_vendors.claimed_by_profile_id` decides nothing here.
- Enquiries that are waiting now are delivered by the daily run that already hands enquiries over after a claim is confirmed (`flushBufferedEnquiry`), which picks them by the listing's organisation.
- An enquiry Zap cannot take is kept and delivered by the same run. The vendor's email about it goes when the chat opens, and links to the vendor portal (osn#1987).
- If the person who wrote deletes their account before the vendor answers, the chat is deleted with their message. Both sides then see that the conversation has ended, and nobody can reply or quote.
- Zap lets a business chat open with one member. New Zap route `POST /internal/chats/:chatId/members`, for ARC callers with scope `chat:c2b`. It adds one profile to a business chat, answers the same for someone already in it, and refuses any other kind of chat and a full one.
- On a reply or quote, cire-api checks the caller's membership with OSN as now, adds them to the chat if needed, then sends. `canReply` becomes true for every member once the chat is open, and false on an enquiry sent by email or still waiting, and `not_claimant` goes. The same step lets a co-host of the couple reply, which the member rule stops today.
- If Zap cannot add them, the reply fails with the existing 503 and nothing is stored.
- Each message records which side sent it, the couple's or the vendor's, so a colleague's reply never shows on the couple's side. Vendor messages carry the sender's name; the couple's do not.
- A person added to a chat after it opened gets only their own messages from it in their account export.
- Saving a listing and claiming one take an admin of the organisation.

### 2. The directory on every tier

- The directory and enquiry routes lose the Crimson gate. `…/enquiries/:id/add-to-budget` keeps it. Role checks and rate limits stay.
- An enquiry still writes the couple's vendor row, so a couple who upgrades finds every vendor they wrote to already listed.
- In the host portal, Vendors opens for everyone on Directory and Enquiries. The vendor list shows the usual locked card below Crimson.
- Free accounts can now cause mail to vendors, so a wedding may open at most 20 enquiries in 24 hours, counted in the database.
- The plan list, terms, refunds and vendor privacy pages each say who can browse and enquire. They change in the same pull request.

### 3. Photos, packages and the page

| Table or column | Holds |
|---|---|
| `directory_vendor_photos` | id, listing, R2 key, alt text, position. The first photo is the cover |
| `directory_vendor_packages` | id, listing, name, description, price in minor units or none, currency, `from`, `per person` or `fixed`, position |
| `directory_vendors.page_slug` | unique, 3 to 60 characters, suggested from the business name |
| `directory_vendors.page_published_at` | null until an admin publishes |

- Photos use the existing image store: JPEG, PNG or WebP, type read from the file's own bytes. `storeAsset` files keys by wedding today, so it gains a listing form. The daily clean-up must read the new key column in the same pull request, or it would delete every vendor photo as unused.
- An admin can delete the listing. Its photos, packages and page go with it, and couples keep their own vendor rows.
- `GET /api/vendors/:slug` is public and cached for one minute. It returns name, categories, area, description, photos, packages, website and Instagram. **It never returns the email or phone number**; the page's button is "Enquire on Cire". An unpublished, draft or unknown name answers the same 404.
- The button opens the host portal at that vendor. A visitor with no account signs up free and lands on the enquiry.
- Changing the page's name frees the old one after 90 days, and the old address redirects until then.
- Directory cards show the cover photo.

### Errors a person sees

| Case | Words say |
|---|---|
| Page name taken | that it is taken, with a free one offered |
| Photo too large or wrong type | which photo, the limit and the types allowed |
| A member opens the editor | that an admin edits the listing, with a link to the organisation's page on Musubi, and that they can still answer enquiries |
| 20 enquiries sent today | when the next can be sent |

## Trader rules and privacy

`wiki/compliance/scope-matrix.md` puts the directory outside the EU's trader-identity rules because browsing is for signed-in couples and no contract is made in Cire. A public page changes the first reason. The assessment is written and filed before the page's pull request merges. If it finds the rules apply, publishing waits for the fields they need. The vendor privacy notice says what a published page shows and how to take it down.

## Tests

End to end, each leaving screenshots and a trace. The stack already runs the vendor portal.

- A vendor makes a listing, an Ivory couple enquires, and the reply reaches the couple.
- A colleague who did not make the listing replies, and the couple see that person's name.
- An admin adds photos and a package and publishes. A signed-out visitor opens the page, signs up and enquires.
- Refusals: a member editing the listing, another organisation's enquiry, a 21st enquiry, someone who has left the organisation, and the public route for an unpublished listing.
- The daily clean-up keeps a vendor photo in use and removes one whose row has gone.

## Pull requests, in order

1. **Replies**: section 1.
2. **Directory on every tier**: section 2.
3. **Photos and packages**: tables, editor, directory cards, deleting a listing.
4. **The public page**: the route, the page and the trader assessment. The owner sees the page rendered, on a phone and a desktop, before it merges.

Draft pull request #3106 rewrites how a listing is saved (`cire/api/src/services/directory.ts`). Pull request 1 leaves that file alone, so it need not wait. Pull request 3 changes it, and starts after #3106 merges.

## Left to the builder

Component layout inside the host and vendor design systems, image sizes, and how the marketing site serves one route on request while the rest stays static.
