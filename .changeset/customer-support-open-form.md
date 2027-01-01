---
"@cire/api": minor
"@cire/infra": minor
"@shared/infra": minor
"@shared/dev-urls": patch
"@tools/e2e": patch
---

`/api/support/open` takes a request for help from the invite and from cireweddings.com, which may call no other route of cire-api from a browser. Its read says whether the form may be offered, and its send opens a ticket with no profile on it, after a Turnstile check and at most 5 times a minute from one address. Without `SUPPORT_TURNSTILE_SECRET_KEY` the form stays shut on a deployed tier, and no tier opens it yet.
