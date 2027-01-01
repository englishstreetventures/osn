# Customer support, phase 3: plan review

`stress-plan`, 2027-01-01, against `origin/main` 942318beca: 3 high, 11 medium, 11 low, none critical. 23 are fixed in the plan, one is rejected, and one is a choice for the owner.

| # | Finding | What the plan now does |
|---|---|---|
| H1 | Elysia reads a declared body before any gate runs, and refuses a bad one with 422 | osn-api's routes read and check the body in the handler, as `routes/ai-operator.ts` does |
| H2 | The secret had no way to reach a Worker | `deploy.yml` and `SHARED_SECRET_VALUES` are in the lists |
| H3 | A check named a script cire-api does not have | `test` |
| M1 | A limiter that throws is a 429, not a 503 | Each API states its own rule |
| M2 | The kept answer was not fully defined | Failures are kept 10 seconds, reads are limited by address, a send never asks |
| M3 | The daily limit | A choice for the owner, before a form opens |
| M4 | The shared origin check would let everyone in on an empty list | The open routes have their own, which refuses |
| M5 | A lost setting would drop the bot check | `required` unless told otherwise |
| M6 | Extra keys are dropped by default, not refused | The option is named on both APIs |
| M7 | The reviewed lists of anonymous routes were missing | Both are in the plan |
| M8 | Routes are compiled at build time | Always mounted, gated inside |
| M9 | Part A and #3378 edit the same files | Named, with the order |
| M10 | A local signed-out send had no origin to come from | `MARKETING_ORIGIN` in the dev environment and the E2E stack |
| M11 | The local mail reader had no refusal of its own | It has one |
| L1 | The production limiter's id is fixed by a rule | 1008 |
| L2 | The token's life is a setting | A test holds it to an hour |
| L3 | The open routes on osn-api need an `Origin` check of their own | The routes compare `Origin` themselves |
| L4 | A short `sendKey` can clash | A UUID |
| L5 | A Turnstile token from another form works | Rejected: the support form gives the same token for the same work |
| L6 | A1's check missed two of its edits | Typechecks added; CI runs the flow |
| L7 | `cire-auth.md` would become false | In the docs list |
| L8 | Part B named no metric | It does |
| L9 | The landing's stylesheet leaves Help out too | Both are named |
| L10 | The move of the Help parts was understated | The rest is listed |
| L11 | The kept answer differs between isolates | Said in decision 4, and goes in `support.md` |
