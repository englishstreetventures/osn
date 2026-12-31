# Customer support, phase 4: limits people can cite

Status: outline

**Spec:** `docs/superpowers/specs/2026-12-30-customer-support-design.md`. **After:** phase 2 merged, and `feat/host-sends-invites` (englishstreetventures/osn#2471) merged, since that branch builds Cire's daily email count and its alert.

## Scope

- cire-api raises `cire_mail` when the day's emails for Cire are used up with the cap that was reached, and keeps trying until the support service answers.
- One route tells every host the same thing: whether today's limit is reached, and its code. cire-api decides the first from its own count of the day's emails, and asks the support service only for the alert's code and last answer. Clearing an alert is the owner's own tidying: it takes the notice from no host, so `limit()` answers a cleared alert's code too, and the count that raised it stays the one thing that decides. The host portal shows the notice, with "Get help with this", which opens the form with the limit attached and explains it before the person writes.
- The operator's email about guest mail (`cire/api/src/lib/guest-mail-alert.ts` on that branch) becomes the support service's `owner_limit` email for the daily cap, so the owner gets one email and not two. Its other reasons stay as they are.
- Free weddings' daily AI limit raises `cire_free_ai`. Check first whether #3019 has already built that call.
- The limit's page already offers the last answer to a ticket that joins later. What is left: the ticket's own page, and a cited day that has no alert.
- A test that a wedding with emails waiting and one without get the same bytes from the route, and an E2E flow of the notice, the form and one answer to a group.

## Files it touches

`cire/api/src/lib/{guest-mail-alert,notice-budget}.ts`, `cire/api/src/routes/support.ts`, the hourly run; `cire/host/src/components/` for the notice; `cire/host/DESIGN.md` (its own section); `musubi/support/src/{limits,owner}.ts`; `tools/e2e/`; `wiki/cire/cire-guest-comms.md`, `wiki/musubi/support.md`, `wiki/shared/{email,free-tier-limits}.md`.

## Global Constraints

- Never show a host why one email did not go. The notice, its code and its timing depend on the day alone, never on the wedding, a household or an address.
- A code names a limit and a UTC day, and nothing else: `MAIL-30DEC`.
- AI has no code. No AI notice offers support as the way to get more.
- The cap stays. Nothing here raises it or buys a plan.
- The answer to a group is about the limit, never about one guest.

## Place in the order

Fourth. If #2471 has not merged when phase 3 ends, phase 5 goes first and leaves the notice out.
