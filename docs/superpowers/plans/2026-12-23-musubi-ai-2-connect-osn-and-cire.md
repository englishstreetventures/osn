# Musubi AI, phase 2: osn-api and cire-api use the Worker

Status: outline

Issue: englishstreetventures/osn#2771 · Epic: englishstreetventures/osn#2770

Spec: `docs/superpowers/specs/2026-12-22-musubi-ai-worker-design.md` (approved 2026-12-23), §Who is paying, §Endings, §Done when.

**Scope**
- osn-api: a table joining an account to its random wallet id, made the first time it is asked for. A durable queue that calls `forgetWallet` and `forgetProfile` until the Worker confirms, as `osn/api/src/services/organisation-billing.ts` does for billing. Profile deletion is one immediate batch today with no retry of its own (`services/profile.ts:190`), so its forget is queued in that batch.
- osn-api: a `musubi_ai` section in `GET /account/export`, before the first wallet opens: the account's funds, permissions and calls, which `usage` answers but for the calls before the last 100, and its profiles' `free_use`, which no method answers yet. `wiki/compliance/dsar.md` §Art. 15 lists it once it ships.
- cire-api: an `AI` binding to `CireAi` on dev; a client that turns a throw, a timeout or no binding into `unavailable`, as `cire/api/src/services/billing.ts` does; `forgetGroup` when a wedding is purged; `endLoans` when a member leaves or is removed (`services/hosts.ts:879`).
- A script that adds funds on dev only, using `addFunds`'s own statements.
- One real call from cire-api on dev, by an operator route that exists on dev alone, and a check that the charge equals the provider's reported usage. Also read the dev logs for the call's text, which must not be there.
- The dev flag goes on.

**Files:** `osn/db/src/schema/index.ts` and a migration, `osn/api/src/services/`, `osn/api/src/index.ts`, `cire/api/src/services/`, `cire/api/src/index.ts`, `cire/infra/{alchemy.run.ts,src/declaration.ts}`, `shared/infra/src/service-binding.ts`, `tools/local-ai` (an HTTP bridge for cire-api's Bun dev server, as `tools/local-billing` has).

**Global Constraints**
- Everything in phase 1's Global Constraints that names data, money or the provider key still holds.
- No account id leaves osn-api, and no wallet id reaches Cire.
- A wedding, profile or account deletion never waits for the Worker, and is never lost if the Worker is down.
- Weddings deleted before the binding existed need nothing: the Worker holds nothing of theirs.

**Order:** stacked on phase 1. It merges only after phase 1 has deployed to dev, because cire's stack binds a Worker the musubi stack must already hold.

**Waits on the owner:** the dev `MUSUBI_AI_ANTHROPIC_KEY`, for the real call only.
