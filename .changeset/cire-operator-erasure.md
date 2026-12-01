---
"@cire/api": minor
"@cire/infra": patch
"@cire/landing": patch
---

An operator can erase a person's Cire data at their written request while they hold a wedding's payout account: `POST /internal/erase-cire-data`, behind a bearer secret (`CIRE_OPERATOR_ERASURE_SECRET`, at least 32 characters) the operator puts on the Worker for one run and deletes after; without it the route answers 503. The body names the account's profile ids; osn-api must place them all in one account (404 `unknown_account`, 409 `several_accounts`). Each live wedding the account alone owns needs a `delete` answer first (409 `open_actions`, naming each). The call records the request outside the database (kind `cire_data_erased`), then runs the account erasure in a new `all_but_payout` scope: everything an account's erasure takes, organiser sessions, guest account links, Stripe OAuth states, budget rows and every column naming the profiles, except each owner seat that holds a live wedding's payout account beside another owner, which keeps its notice row and the wedding's record of who holds the account. It answers 202 `not_finished` past three owned weddings, and once done names each wedding whose seat it kept, with its Money gifts link. New counter `cire.operator_erasure.requests`. The inventory declares the secret as optional on production; the hosts' privacy notice says what an emailed request keeps.
