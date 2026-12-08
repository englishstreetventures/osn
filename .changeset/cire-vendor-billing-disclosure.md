---
"@cire/api": minor
"@cire/host": minor
"@cire/infra": patch
"@tools/e2e": patch
---

The couple is told before they send when a vendor replies by email. `GET /api/organiser/weddings/:weddingId/directory/:directoryVendorId` answers `{ listing: { id, repliesByEmail, canReceive } }` from the same gate answer the open path uses, to an owner or editor of a Crimson wedding, behind the enquiry limiter, for live listings only. The enquiry composer reads it when it opens: it says "This vendor replies by email and will receive your email address." when that holds, and turns Send off for a vendor that cannot take an enquiry yet. `POST …/enquiries` takes `repliesByEmailShown`; an enquiry the gate would send by email without it answers 409 `replies_by_email` and writes, mails and posts nothing, and the composer then shows the line and sends again with it set. `cire.enquiry.disclosure_refused.count` counts those refusals.

An email enquiry's thread shows what happened in place of a reply box: sending, sent with the couple's address, or sent without it. The enquiry answer gains `emailed` and `emailCarriesAddress` for this.

The local dev server can answer the `BILLING` binding from a loopback stand-in (`BILLING_HTTP_URL`) and build the vendor chat client when `CIRE_LOCAL_VENDOR_CHAT` is `true`; both are forbidden on deployed tiers. The E2E suite runs cire-api with the vendor gate on, against billing and Zap stand-ins, and `cire-registry-money` enquires with a vendor before and after it subscribes.
