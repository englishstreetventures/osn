---
"@cire/api": minor
"@cire/host": minor
"@cire/infra": patch
"@tools/e2e": patch
---

The couple is told before they send when a vendor replies by email. `POST /api/organiser/weddings/:weddingId/directory/:directoryVendorId/reach` answers `{ listing: { id, repliesByEmail, canReceive } }` from the same gate answer the open path uses, to an owner or editor of a Crimson wedding, behind a per-user limiter of its own (`enquiryReachLimiter`, 20 a minute), for live listings only. It writes nothing; it is a `POST` so the origin guard covers it, since each read may cost a billing call. The enquiry composer reads it when it opens, and aborts the read if it closes first: under the message box, above Send, it says "This vendor replies by email and will receive your email address." when that holds, and for a vendor that cannot take an enquiry it turns off the box and Send and says why. `POST …/enquiries` takes `repliesByEmailShown`, a boolean; an enquiry the gate would send by email without it answers 409 `replies_by_email` and writes, mails and posts nothing, and the composer then shows the line, announced, ending "Send again to go ahead.", with no toast, and sends again with it set. `cire.enquiry.disclosure_refused.count` counts those refusals. A new enquiry to a listing that is not live answers 404 before billing is asked.

An email enquiry's thread shows what happened in place of a reply box: sending, sent with the sender's address (named as such to the other hosts), sent without it, or given up. The enquiry answer gains `emailed`, `emailCarriesAddress` and `emailFailed` for this, and every writer keeps `email_carries_address` true to the email that went: the sweep records an address-less retry as such, and its thread-to-email conversion keeps what an email already sent carried. `open` answers what the row holds after its send.

The local dev server can answer the `BILLING` binding from a loopback stand-in (`BILLING_HTTP_URL`) and build the vendor chat client when `CIRE_LOCAL_VENDOR_CHAT` is `true`; both are forbidden on deployed tiers. The E2E suite runs cire-api with the vendor gate on, against billing and Zap stand-ins, and `cire-registry-money` enquires with a vendor before and after it subscribes.
