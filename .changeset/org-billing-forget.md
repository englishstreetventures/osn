---
"@osn/db": patch
"@osn/api": patch
"@musubi/billing-api": patch
"@musubi/infra": patch
"@shared/infra": patch
"@tools/e2e": patch
---

Deleting an organisation now erases its billing. Every statement that deletes an organisation (the owner's delete, a decline with no one to pass to, and the owner's hard delete) queues the forget of its billing in the same batch, in the new `organisation_billing_forgets` table. osn-api then calls the billing Worker's `forget` for each queued organisation over a new `BILLING` service binding, in the background after the delete and on every cron run after the hard-delete sweep, and deletes the row only when the Worker answers `ok: true`; any other answer, a failure or a timeout leaves it for the next pass. A pass sends at most 8, 2 of them kept for rows that failed before; the cron makes another pass while the last was full and the Worker cleared at least one, up to `OSN_BILLING_FORGET_MAX_PASSES` (unset: 1; production sets 3). A deletion of an id still queued queues it again, and a pass clears and stamps only the rows it read, so a re-queue during a pass stays queued. An answer outside the contract is logged as `answer_outside_contract`, never the answer itself. The reference is `OSN_ISSUER_URL`'s origin and the organisation id, as cire-api builds it. The billing Worker serves `forget` alone on a new `BillingErasure` entrypoint, which the musubi stack binds to osn-api on dev and production; `BILLING_ERASURE` in `@shared/infra` names it, and the secret inventory forbids osn-api's `BILLING_HTTP_URL`, the Bun server's loopback stand-in, on both tiers. The account-deletion law set proves that a deleted organisation holds no billing at the Worker or has its forget queued, and the E2E suite's billing stand-in answers `forget`: the `musubi-org-detail` flow deletes an organisation that holds a subscription and checks the stand-in then refuses to bill it.
