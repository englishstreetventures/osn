---
"@cire/api": minor
"@cire/db": minor
"@cire/host": minor
"@cire/landing": minor
"@tools/e2e": patch
---

Every plan can browse the vendor directory and write to vendors. The couple's own vendor list, with its quotes and its links to the budget, stays part of Crimson.

- **API**: the directory, a listing's calendar and the enquiry routes need no plan. `POST …/directory/:id/add`, the vendor list's own routes and `POST …/enquiries/:id/add-to-budget` still answer 402 below Crimson. A directory listing says whether the wedding has written to it (`enquired`).
- **Limits**: a wedding opens at most 20 new enquiries in any 24 hours (429 `enquiry_limit`) and one to a listing in that time (409 `enquired_recently`), each with `nextAt`. A listing gets at most one email about a wedding in 24 hours, the daily run's included. The new `vendor_enquiry_sends` table holds the times, and an enquiry already stored is never refused.
- **An unclaimed listing gets one email** for an enquiry: at its address, or at its forwarding address when it has none. An enquiry's category must be one of the service categories.
- **`POST …/enquiries/:id/move`** moves an enquiry that went by email to a conversation in Cire once its vendor takes them there.
- **Host portal**: Vendors opens on every plan, on Browse below Crimson, where My vendors says what the plan adds. A listing says "Enquired" and links to the enquiry. A refused enquiry says when the next can go and keeps the message. An email enquiry's thread offers the move to a conversation. The enquiry dialog announces each answer in a notice of its own, and an event's name wraps whole at large text on a narrow screen.
- **Marketing site**: the plans, the terms, the refund policy and the hosts' and vendors' notices say what each plan opens, the limits, and how long a couple's copy of a vendor's details stays.
- **E2E**: `cire-vendor-every-plan` follows a couple on the free plan from the directory to a vendor's reply and to the day's limit.
