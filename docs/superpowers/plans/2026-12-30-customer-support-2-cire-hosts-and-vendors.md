# Customer support, phase 2: Cire hosts and vendors

Status: outline

**Spec:** `docs/superpowers/specs/2026-12-30-customer-support-design.md`. **After:** phase 1 merged and deployed to dev.

## Scope

- cire-api binds `CireSupport` as `SUPPORT` across the stacks, as it binds `AI`, and serves signed-in routes for hosts and vendors: open, list, read, write again, close, unread. It checks the person's seat on the wedding, or their claim on the listing, before it attaches either.
- An answer from cire-api that says whether support is on. The portals show Help only when it is.
- The host portal: "Help" in the account menu with its unread dot, "Help with this page" at the foot of each module, the form, and the Help page that lists requests. The same in the vendor portal. Each asks `list` and `unread` for its own sender, so its dot and its list come from the same tickets.
- "Our plan is full" as a filled-in reason, from the plan notices.
- Emails to signed-in people who left an address: that an answer is waiting, with a link.
- Deletion: "Remove my Cire data" calls `forgetPeople`, and the wedding purge and a deleted listing call `forgetSubjects`, each through a queue table as `ai_endings` is.
- osn-api: account deletion, and the deletion of one profile of an account, each call `forget` for every product through a queue as `ai_forgets` is, and the account export includes tickets.
- **A ticket that `open` commits after `forget`:** a route that opens a ticket first checks that no deletion of the account, the profile or the Cire data has begun, and refuses if one has, so only an `open` already past that check can land late, and it ends within its request. The queue asks twice: at once, and again at the first scheduled run an hour or more after. The row goes only when the second is answered. Both queues do this, and `forget`, `forgetPeople` and `forgetSubjects` may each be asked any number of times.
- **A `forgetPeople` that arrives late:** someone who removed their Cire data can sign in again and write. `forgetPeople` takes the time they asked, stored on the queue row, and deletes only tickets opened by then. `forget` takes no time, since a deleted profile never comes back. Cases: a ticket opened before the time and committed after the first ask goes at the second; one opened after it stays through both.
- The settings `SUPPORT_HOST_ORIGIN`, `SUPPORT_VENDOR_ORIGIN` and `SUPPORT_ACCOUNT_ORIGIN` come to hold the Help page's address, path included. Rename them for what they then hold, in the same commit.
- The smoke check on the inbox's own host that Access guards it (`access` on its target, `scripts/smoke-check.ts`), once the owner has set Access up there.
- On dev, after the deploy, a ticket sent from the host portal with the owner's own verified address, and the "answer is waiting" email received there: the first proof that Cloudflare sends.
- One E2E flow, joined to an existing organiser sign-in, since the suite sits at its cap: a host sends from a page, the owner answers in the inbox, the host reads it. It also shows that a co-host's list is empty.

## Files it touches

`cire/api/src/{app,worker-app}.ts`, new `cire/api/src/routes/support.ts` and `services/support.ts`; `cire/db` (one queue table and its migration); `cire/host/src/components/{ModuleShell,ModuleSidebar}.tsx` and new Help components; `cire/vendor/src`; `cire/ui` when both portals share a component; `cire/host/DESIGN.md` (its own section); `osn/api/src/services/{account-export,ai-forgets,profile}.ts` and siblings; `musubi/support/src/{contract,entry,env,tickets}.ts`; `shared/infra/src/service-targets.ts`, for the `CireSupport` target; the way a local cire-api, which has no service binding, reaches the Worker: `cire/api/src/local.ts`, new `cire/api/src/lib/local-support.ts`, `shared/dev-urls/src/app-env.ts`, the root `package.json` (`dev:cire`), and the URL's row in `shared/infra/src/secrets/inventory.ts`, forbidden on both deployed tiers; `osn/db` (one queue table); `cire/infra`, `musubi/infra`; `tools/e2e/tests/flows/`; `wiki/cire/`, `wiki/osn/account-deletion.md`, `wiki/compliance/{dsar,data-map,retention}.md`.

## Global Constraints

- Only the person who wrote a ticket can read it. A co-host sees nothing of it, not even that it exists.
- A guest's name, household or code is never attached to a ticket.
- Tickets are drawn as entries, never as chat bubbles. No typing marks, no presence, no promise of a reply time.
- The address field is optional, and empty: never filled in from the account.
- When a send fails, the text stays in the box and the support address is shown.
- Production shows nothing: it has no binding, and Help stays hidden.
- `credentials: "include"` on every browser call.
- Look: `cire/host/DESIGN.md`; a `designer` owns the screens.

## Place in the order

Second. A shared component that two or more surfaces use gets its own pull request below this one.
