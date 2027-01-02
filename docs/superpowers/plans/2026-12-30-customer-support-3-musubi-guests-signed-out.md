# Customer support, phase 3: Musubi, guests and signed-out people — Implementation Plan

> **For agentic workers:** steps use checkbox (`- [ ]`) syntax. Each part below is one pull request with one builder at a time.

**Goal:** a guest, a signed-out person and a Musubi account holder can each ask for help, and the first two get the answer by email.

**Spec:** `docs/superpowers/specs/2026-12-30-customer-support-design.md` (approved by the owner 2026-12-30). **How the service works:** `wiki/musubi/support.md`. **Base:** origin/main at 942318beca. "The portals' branch" is `feat/customer-support-cire-pages` (#3378, on #3372), not merged when this was written.

## Parts

| Part | Branch | Delivers | Base | Merges |
|---|---|---|---|---|
| A | `feat/customer-support-open-api` | The Worker's `status`, cire-api's routes for guests and signed-out people | main | When reviewed and green |
| B | `feat/customer-support-osn-api` | osn-api's routes, signed in and signed out | main, after A | When reviewed and green |
| C | `feat/customer-support-musubi-pages` | Help in Musubi social, the local mail reader | main, after #3378 merges | A draft until the owner marks it ready |
| D | `feat/customer-support-cire-open-pages` | `/help` on cireweddings.com, Help on the invite, the sign-in links | main, after #3378 and C | The same |

A and B draw no screen and use none of the Help components, so they do not wait for #3378. C and D do. A and #3378 both edit `cire/infra`'s declaration, `parity` and `reads` tests, `wiki/musubi/support.md` and `wiki/compliance/data-map.md`. A merges first and keeps its new code and tests in files of their own where it can; #3378 takes `main` in once, when the owner marks it ready. **Before C or D starts, check its section against main again**: its paths and props were read from a branch the owner has not approved.

**Nobody can write a ticket through A or B alone.** cire-api answers `support_off` until `SUPPORT_OPEN` is `"true"`, which #3378 sets on dev, and its open routes also need a Turnstile secret no tier holds. osn-api gets the same two gates, and C sets its `SUPPORT_OPEN`.

## Global Constraints

- No email goes to the address when a ticket arrives. Only an answer the owner sent is emailed.
- With no Turnstile secret on a deployed tier, the signed-out and guest forms are not offered, and the support address is shown. The check fails closed. Cire's own Turnstile check is not live today (`wiki/shared/turnstile.md`), so this phase settles its secret for dev and names it for phase 5.
- A guest's ticket carries the invite page and the wedding's name, and never their name, household or code. It never shows to a host.
- The page shows the reference after sending. The reference opens nothing.
- No IP address is stored.
- Resend is never used for support email.
- Each invite design draws the form in its own look; a `designer` owns the screens.
- No message text, address, name, reference, profile id, wedding id, slug or Turnstile token in a log line, span, metric or error.
- Production shows nothing: it has no binding, and Help stays hidden.
- A name on a ticket comes from the product's database, never from the browser.

## Decisions this plan makes

1. **A guest is known by the invite, not by who they are.** `GuestFooter` is on the page before a code is entered, and a guest whose code fails is the one who needs help most. So the guest route takes the invite's slug and **reads no cookie**. The wedding is looked up by slug, live weddings alone, as `getForSlug` does (`cire/api/src/services/invite.ts:600`). A ticket then cannot hold a household, because the route never learns one.
2. **The Turnstile secret for support has its own name on both APIs: `SUPPORT_TURNSTILE_SECRET_KEY`.** `TURNSTILE_SECRET_KEY` also turns on the check for guest claims on cire-api, and for registering and signing in on osn-api on dev. A wrong value there stopped every guest claim once (`wiki/shared/turnstile.md` §Activation). With a name of its own, opening support changes no other gate. The value is the existing widget's secret: one widget, one sitekey.
3. **The site's own origin alone may post to each form.** cireweddings.com is not in cire-api's `WEB_ORIGIN`, and adding it would let that site call every route with cookies. The CORS check admits it for the one path of the open routes, and the routes check `Origin` themselves (A2).
4. **`status()` says whether the day's 200 is reached**, so a full day shows the address before someone writes, as the spec's §Holding off spam says. It costs one read of `tickets_sender_idx`, at most about 200 rows. Each isolate keeps an answer for 60 seconds, and a failure for 10, so two visitors can see different answers for that long. No request waits on another's call: misses at the same moment each make their own, and the limit of 60 a minute for each address bounds them. A send never asks `status`: the Worker refuses one past the day's limit itself.
5. **"Email accepted", not "Email sent".** Cloudflare's binding answers when it takes an email, not when a mailbox does. The outline asks to measure a send to a mailbox that does not exist first; that needs the owner's setup on dev, which is not done. The new words are true whichever way the measurement goes, so they ship now, the spec's §Errors is corrected, and the measurement goes to phase 5's list.
6. **osn-api needs no `begunAt`.** Its queue asks twice, at least an hour apart, and an access token lives 5 minutes (`DEFAULT_ACCESS_TOKEN_TTL`, `osn/api/src/build-deps.ts:226`), so a ticket opened with a token from before a deletion is there before the second ask. An account's own deletion ends its sessions 7 days before the hard delete. `OSN_ACCESS_TOKEN_TTL` could stretch the token's life, so B1 holds that no tier declares more than an hour.
7. **Every route is always mounted, and every gate is inside its handler.** Routes are compiled when the bundle is built, so one mounted by a setting works on Bun and fails on workerd (`wiki/shared/backend-patterns.md` §Elysia AOT build). "Off" is an answer, 404 `support_off`.
8. **The check for a bot is `required` unless a caller says otherwise.** Each API passes `botCheck: "required" | "not-needed"`, `required` by default, and `not-needed` only where `OSN_ENV` is exactly `"local"`. A setting that is lost then shuts the form. osn-api elsewhere reads a missing `OSN_ENV` as local (`build-deps.ts:125`), so the open routes do not use that reading. cire-api's `local.ts`, which no deployed tier runs, is the one place that takes a missing `OSN_ENV` as `local`.
9. **A Musubi ticket belongs to the profile that wrote it.** The token names one profile, and the list shows that profile's tickets.

## Not covered by the spec

| Input or failure | What happens | Test |
|---|---|---|
| Turnstile is down or the token was used | 403 `turnstile_failed`; the text stays, the address shows | A3, B3 |
| The browser sends again after a lost answer | A new token, the same `sendKey`: the first ticket's reference | A3, B3 |
| An unknown, deleted or mistyped slug | 404 `wedding_not_found`, no ticket | A3 |
| A wedding purged while a guest sends | The purge's two asks take its name off | None new: `forgetSubjects` covers every sender |
| A new API meets an older Worker, whose `status` has no `signedOutFull` | Outside the contract, so `on: false` | A3 |
| cire-api's limiter binding is missing on a deployed tier | 503, never let through. One that throws is a 429 | A3 |
| Two people send the same `sendKey` | Cannot happen by chance: the open routes take a UUID alone. A shorter key would give the second the first's reference and drop their words | A3, B3 |

---

# Part A — the Worker's status, and cire-api's open routes

## Config values and who reads them

| Value | Set in | Read by |
|---|---|---|
| `SUPPORT_TURNSTILE_SECRET_KEY` | GitHub Environment secret; `optional` for cire-api on both tiers in `shared/infra/src/secrets/inventory.ts`, and in the `env` of the cire step of `.github/workflows/deploy.yml` (`:927`), without which it never reaches the Worker | `cire/api/src/worker-app.ts`, into `createTurnstileVerifier`. `local.ts` too, where unset means no check |
| `SUPPORT_OPEN_RATE_LIMITER` (5 a minute) | `RATE_LIMITS` in `cire/infra/src/declaration.ts:255`, namespace 1108; `cire/api/wrangler.toml` beside `SUPPORT_RATE_LIMITER`, both blocks, with production id 1008 (the dev id less 100, which the parity test holds) | `cire/api/src/worker-app.ts` |
| `MARKETING_ORIGIN` (exists) | `cire/infra/src/declaration.ts:498`, `:711` | `worker-app.ts:275`; now the open routes and the CORS check too. `cire/api/src/local.ts` reads it, from `shared/dev-urls/src/app-env.ts:74` and `tools/e2e/src/stack.ts`, neither of which gives it today |

`cire/infra/tests/reads.test.ts` and `parity.test.ts` list what a tier leaves unset: bring both up to date. `shared/infra/tests/workflow-secrets.test.ts` holds the workflow to the inventory.

## A1. `status` says whether the day is full

**Files:** `musubi/support/src/{contract,tickets,limits,entry}.ts`, `tools/local-support/tests/d1/limits.test.ts`, `musubi/support/src/inbox/pages.ts:67`, `tools/local-support/tests/d1/outbox.test.ts:254`, `tools/e2e/tests/flows/support-inbox.flow.ts:301`, the spec's §Errors.

**Produces:** `status(): Promise<{ ok: true; signedOutFull: boolean } | Refused>` on both classes, exported as `StatusAnswer`.

- [ ] Failing, in `limits.test.ts`: `signedOutFull` is false with 199 signed-out and guest tickets today, true with 200 (guests and both products counted together), false again after the owner deletes one, and yesterday's do not count. While support is off it answers `off`.
- [ ] Code: `status` reads `underSignedOut(at)` (`limits.ts:47`) once. `entry.ts` gives it the database.
- [ ] The owner is alerted when the day's 200th ticket is taken, not at the first refusal alone: a page that hides the form on a full day may never cause one. An alert that cannot be written leaves the ticket taken.
- [ ] `sent: "Email accepted"` in the inbox. The spec's §Errors line on a mistyped address says: Cloudflare may take the email and the mailbox refuse it later, so the inbox says "Email accepted", and "not delivered" only for one Cloudflare never took.

**Check:** `bun run --cwd tools/local-support test:d1`, and `typecheck` in `@musubi/support`, `@tools/local-support` and `tools/e2e`. CI's E2E job runs the inbox flow.

## A2. Who may call

**Files:** `cire/api/src/app.ts` (the `cors` at `:1028`, the mount), `cire/api/src/lib/origin-guard.ts`.

- [ ] Failing, in a new `cire/api/tests/routes/support-open.test.ts`:
  - a preflight and a `POST` from the landing's origin to `/api/support/open` get that origin in `Access-Control-Allow-Origin`; the same origin on any other route, `/api/support/tickets` and `/api/support/open/x` included, gets none;
  - a `POST` with no `Origin` or a foreign one is 403, and no limiter, Turnstile or Worker is asked;
  - `from: "guest"` from the landing, and `from: "signed_out"` from the invite, are 403.
- [ ] Code: the CORS `origin` function also answers true when the origin is `marketingOrigin` and the path is exactly `/api/support/open`. The open routes compare `Origin` with the one origin each kind of request may come from, and count a refusal in `originGuard`'s metric. They share no code with `originGuard`, which lets everyone in when its list is empty: here an origin that is not configured refuses. Mount the open routes **before** `originGuard(corsOrigins)` (`app.ts:1135`), and before `createSupportRoutes`, whose `osnAuth` must not run for them. The routes set and read no cookie.
- [ ] Origins: `guest` takes the invite's (`webOrigin`), `signed_out` takes `marketingOrigin`. Test each one missing alone: its kind of request is 403 and the other still works.

## A3. The routes

**Files:** new `cire/api/src/routes/support-open.ts`; `cire/api/src/{services/support,schemas/support,lib/support-worker,lib/local-support,lib/registry-limiters,metrics,worker-app,local}.ts`; tests; `cire/infra/tests/workerd/support-binding.test.ts`.

| Route | Answers |
|---|---|
| `GET /api/support/open` | 200 `{ on: boolean }`, `no-store`. 60 a minute for each address, an IPv6 one counted by its /64, on `SUPPORT_RATE_LIMITER` under the key `open:<address>`, else 429. True when `SUPPORT_OPEN` is `"true"`, the Worker is bound, `status` answers `ok` with `signedOutFull` false within 2 seconds, and there is a Turnstile verifier or `botCheck` is `not-needed`. What configuration alone settles is answered first, and asks neither the limiter nor the Worker. No cookie. Kept as decision 4 says |
| `POST /api/support/open` | 201 `{ reference }` |

Body, at most 32 KiB through `readBoundedJson`, decoded with Effect Schema: `{ from: "guest", slug, page: "invite" | "gifts", … }` or `{ from: "signed_out", page: "help" | "sign-in-host" | "sign-in-vendor", … }`, each with `sendKey` (a version 4 UUID, as `crypto.randomUUID()` makes), `text`, `replyTo` and an optional `turnstileToken`. Unknown keys are refused with `onExcessProperty: "error"`, since Effect Schema drops them by default, so a page cannot add a name.

The order of refusals, each before the next step's cost:

1. 403 origin: one that is neither the invite's nor the landing's. The kind of sender is in the body, so the other kind's origin is a 403 once the body is decoded, before Turnstile. 2. 404 `support_off`: `SUPPORT_OPEN`, the binding and the verifier alone, never `status`. 3. The limiter by address, 5 a minute, an IPv6 one counted by its /64 (`clientNetwork`): 429, or 503 `rate_limiter_unavailable` when its binding is missing on a deployed tier (`RateLimiterUnbound`, which `rateLimitMiddleware` does not catch, so the route has a gate of its own). A binding that throws reads as over the limit. An address that cannot be read is 429. 4. 413, then 400 `bad_request`. 5. Turnstile: 403 `turnstile_failed`, with an error in the log when Cloudflare refuses our own secret. 6. For a guest, 404 `wedding_not_found`. 7. The Worker's: `too_many` 429, `bad_request` 400, anything else 503 `support_unavailable`.

- [ ] Failing tests for each row and each refusal, in that order (a request that would earn two answers gets the first), and: a request with a valid `cire_session` cookie sends the Worker the same input as one without; a guest's input holds the wedding's id and `displayName` through `supportSubject`, and no other key; a signed-out input holds no subject; a deployed tier with no secret is off and a local one is open; a verifier that fails is 403 and the Worker is not asked; 61 seconds later the kept answer is read again, and 11 seconds later a kept failure is; a send makes no `status` call; an extra key is a 400.
- [ ] `SupportBinding` in `cire/api/src/lib/support-worker.ts` gains `openSignedOut` and `status` with answer schemas; `localSupportBinding` too. `metrics.ts`: `SupportOperation` gains `open_signed_out` and `status`, `TurnstileEndpoint` gains `support`.
- [ ] `turnstileGate`'s refusal text is for claims; the route answers its own `turnstile_failed`.
- [ ] `cire/infra/tests/workerd/routes.test.ts:19` lists each route that answers someone with no session and no `Origin`: add the `GET`. The `POST` is a 403 there, so it needs no entry.
- [ ] New `cire/infra/tests/workerd/support-open.test.ts`: with no secret the real bundle answers `on: false` and 404, whatever `SUPPORT_OPEN` says. With one, through both real bundles, a guest's and a signed-out person's ticket reach the Worker's database with no profile, and the logs hold no address, slug or name.
- [ ] Docs, with `write-wiki`: `wiki/musubi/support.md` (contract, who calls it, routes, "Nothing calls `openSignedOut`…", the bot check), `wiki/shared/{turnstile,rate-limiting,infrastructure-as-code}.md`, `wiki/shared/dev-environment.md` §Turnstile, `wiki/cire/cire-auth.md` §CSRF origin guard, `wiki/compliance/{data-map,subprocessors}.md` (the limiter's row, Turnstile's new use). `turnstile.md` says how to open it on dev: the dev domain on the widget's hostname list, then the secret, then a deploy.
- [ ] One changeset for each package changed.

**Check:** `bun run --cwd cire/api test` and `test:mutation --changed`, `bun run --cwd cire/infra test:run` and `test:d1`, and the tests of `@shared/infra` and `@shared/dev-urls` pass.

---

# Part B — osn-api's routes

## Config values and who reads them

| Value | Set in | Read by |
|---|---|---|
| `SUPPORT_OPEN` | `dev-env` for a local osn-api (`shared/dev-urls/src/app-env.ts`). Part C: `musubi/infra/src/declaration.ts`, dev alone | `osn/api/src/{worker-app,build-deps,local}.ts` |
| `SUPPORT_TURNSTILE_SECRET_KEY` | As in part A, `optional` for osn-api on both tiers; the musubi step of `deploy.yml` (`:466`); and a pair with cire-api in `SHARED_SECRET_VALUES` (`inventory.ts:398`) for both tiers | `osn/api/src/build-deps.ts`, beside `:593` |

`musubi/infra/tests/{reads,parity}.test.ts` list both.

## B1. The binding and the client

**Files:** `osn/api/src/services/support-account.ts` (its `SupportBinding`, `:57`), new `osn/api/src/services/support-tickets.ts`, `osn/api/src/lib/local-support.ts`, `musubi/infra/tests/workerd/bindings.test.ts:86`.

**Produces:** a client with `summary`, `list`, `open`, `read`, `writeAgain`, `close`, `openSignedOut` and `status`, built on `askWorker` (`osn/api/src/lib/ask-worker.ts:23`): 2 seconds for `unread` and `status`, 10 for the rest. It never fails; an answer outside the contract is `unavailable`.

- [ ] Failing: each method's answer decoded; a throw, a timeout and a bad shape read as `unavailable`; the type test holds the new binding to `MusubiSupportCalls`; neither tier declares an `OSN_ACCESS_TOKEN_TTL` over 3,600.

## B2. Signed-in routes

**Files:** new `osn/api/src/routes/support.ts`, copied in shape from `routes/recommendations.ts`; `routes/auth/limiters.ts`, `lib/coordination/{index,durable,memory}.ts`, `lib/native-rate-limiters.ts`, `build-deps.ts`, `app.ts`, `worker-app.ts`; `osn/api/tests/lib/coordination/budgets.test.ts` and its neighbours; `shared/openapi/osn.json` by its generator.

| Route | Answers |
|---|---|
| `GET /support` | `{ on, unread }`; `on: false` whenever the Worker cannot be asked |
| `GET /support/tickets` | `{ tickets }`, the newest 50 |
| `POST /support/tickets` | 201 `{ id, reference }` |
| `GET /support/tickets/:id` | `{ ticket, messages }` |
| `POST /support/tickets/:id/messages`, `POST /support/tickets/:id/close` | `{ ok: true }` |

- Authenticated by the Bearer access token, through `resolveAccessTokenPrincipal` (`lib/auth-derive.ts:11`); the profile is the token's. A new per-profile limit, `support`, 60 a minute on `RL_USER_60_60`.
- Order: 401 `unauthorized`, 404 `support_off`, 429 `rate_limited`, then what the request earns. `bad_request` 400, `not_found` 404, `ticket_full` 409, `too_many` 429, else 503 `support_unavailable`. Someone else's ticket answers as one that does not exist, to the byte.
- Bodies: Elysia reads and checks a declared body **before** any `beforeHandle`, the origin guard's included, and a body schema's refusal is a 422. So these routes copy `routes/ai-operator.ts:142-175`: `parse: () => ({})`, no `body` schema, the gates in the handler, then `readBoundedText` from `@shared/billing/webhook-body` (exported at `shared/billing/package.json:16`; osn-api gains the dependency) at 32 KiB, then `Value.Check` with `additionalProperties: false`. Past the bound, 413; a bad shape, 400. `detail.requestBody` describes the body for `shared/openapi/osn.json`.
- `page` is one of `help`, `settings`, `home`, `connections`, `organisations`. No subject, reason or limit.
- Every answer is `private, no-store`.

- [ ] Failing tests for each route, each refusal in order, another profile's ticket, a second profile of the same account seeing none of the first's, a body over the limit sent in chunks, and an extra key. An oversized body that is not JSON is 403 with a foreign origin and 401 with no token, and spends no limit.
- [ ] `osn/api/src/metrics.ts`: a counter of calls by operation and outcome, as cire-api's `cire.support.calls`, and `support` in `AuthTurnstileEndpoint` (`:169`).

## B3. The open routes

`GET /support/open` and `POST /support/open`, in osn-api's words: no slug, `page` one of `help`, `sign-in`, sender `signed_out`, `sendKey` a UUID. The order is A3's: origin, `support_off`, the limiter, the body, Turnstile, the Worker. `on` and what is kept are A3's too, with 60 a minute on `RL_AUTH_IP_60_60`. A new per-address limit, `supportOpen`, 5 a minute on `RL_AUTH_IP_5_60`, 429 when the address cannot be read or the limiter throws. There is no 503: a missing binding falls back to the coordination store. CORS (`app.ts:298-305`) already admits Musubi's own origin alone when deployed, and these routes compare `Origin` with `OSN_ORIGIN` themselves. Both limits count an IPv6 address by its /64. osn-api's `turnstileGate` reads `ok` alone, so it gains cire-api's error line for a secret Cloudflare refuses (`errorCodes` holds `invalid-input-secret` or `missing-input-secret`). Share no code with cire-api: each holds its own type of the binding, as they do today.

- [ ] Failing tests as A3's, less the guest's, two addresses in one /64 and a refused secret's error line among them. A request that carries a valid access token opens a ticket with no profile all the same.
- [ ] `musubi/infra/tests/workerd/routes.test.ts:17` lists each route that answers someone with no session: add these, as reviewed. With no secret the real bundle answers `on: false` and 404.
- [ ] `musubi/infra/tests/workerd/support-binding.ts`: a signed-in and a signed-out ticket through both real bundles; the deletion of the profile takes the first and leaves the second.
- [ ] Docs: `wiki/musubi/support.md`, `wiki/shared/rate-limiting.md`, `wiki/compliance/{data-map,subprocessors}.md`. A comment on englishstreetventures/osn#2989: a profile's deletion relies on the queue's two asks and the 5-minute token.

**Check:** `bun run --cwd osn/api test:run`, `test:d1`, `bun run --cwd musubi/infra test:run` and `test:d1`, and the tests of `@shared/infra` and `@shared/dev-urls` pass.

---

# Part C — Help in Musubi social

Waits for #3378. A `designer` owns it, on `musubi/social/DESIGN.md`, its own new section.

- **C1. One set of Help components.** `cire/ui/src/help/*` moves to a new package, `@shared/help`, not copied (`@shared/ui` holds primitives alone): its focus, failure and send-again behaviour is what should exist once. What is cire's in it (`Button`, `card`, `Eyebrow`) comes in from the caller, so cire's portals look the same to the pixel and their tests pass unchanged. The words "account menu" stay true in both products. With them go `optional-label`, `panel-focus`, the parts of `support-requests` that name no portal, their lab stories, exports and `tools/local-support/turbo.json`. `rules.ts` moves too, and `tools/local-support/tests/d1/help-rules.test.ts` follows it.
- **C2. The address reaches the notice.** The form takes an optional line under the address, filled by the caller, that links the product's privacy notice. Its words are the owner's; the pull request stays a draft until they give them.
- **C3. `/help` on musubi.social.** Signed in: the list, a ticket, and the form. Signed out: the form with a required address and Turnstile, or the support address when `GET /support/open` says off. Rows in the account menu (`components/AccountMenu.tsx`), with the unread dot, and in Settings. A link beside the sign-in form in `AuthDialogs.tsx` and `AuthorizeSignIn.tsx`, outside `@osn/auth-ui`. All hidden while support is off.
- **C4. Turnstile.** The widget is `osn/auth-ui/src/TurnstileWidget.tsx`; reset it after every send (`wiki/shared/turnstile.md` §single-use). Musubi's CSP already allows it.
- **C5. The switch.** `SUPPORT_OPEN: "true"` for osn-api on dev. `SUPPORT_ACCOUNT_HELP_URL` becomes `<app>/help` in `musubi/infra/src/declaration.ts:591` and `tools/local-support/src/runner.ts:38`.
- **C6. Reading the mail stand-in.** `GET /local/mail?to=` on the local bridge (`tools/local-support/src/bridge.ts`) answers what was sent to one address, kept in memory, the newest 200. It has a branch of its own before the inbox's, which takes every other path, and refuses an `Origin` itself; the check for this machine covers it already. `bridge.test.ts` covers each refusal.
- **C7. E2E.** An account holder asks, is answered in the inbox, sees the dot, reads. A signed-out person asks, and the answer reaches the stand-in from "Musubi support" with the reference and none of their words. The Resend stand-in is armed to refuse that address and is never asked. Screenshots at 1280 and 390px, light and dark.

# Part D — cireweddings.com, the invite and the sign-in links

Waits for C. A `designer` owns it.

- **D1. `/help` on the landing site.** A static page with one island, the site's first call to cire-api. It needs `PUBLIC_API_URL` and `PUBLIC_TURNSTILE_SITEKEY` in `deploy.yml` and `production-release.yml`, `tierHeaders` for its CSP, and `connect-src` (the API), `script-src` and `frame-src` (`https://challenges.cloudflare.com`) in `cire/landing/public/_headers`. The landing's origins in `cire/infra/src/declaration.ts:368` gain the API's. `/help?from=host` and `?from=vendor` name the sign-in page the person came from, and anything else is dropped. The footer links it.
- **D2. Help on the invite.** "Help" in `GuestFooter.astro`. It opens with "Your hosts can answer questions about the wedding, such as changing your reply.", then the button to write to us. Each of the three designs draws it in its own look (`cire/invites/DESIGN.md` §6). The form loads only when the button is pressed: the shared bundle has 12 B left under its budget. Both `cire/invites/src/styles/global.css` and `cire/landing/src/styles/global.css` leave the Help parts and `lazy-part.tsx` out of their stylesheets: change each to match what C1 moved, or the form ships with no style.
- **D3. The sign-in links.** `cire/ui/src/sign-in-card.astro` takes a help address; host has `CIRE_MARKETING_URL`, vendor needs the same build variable. The vendor claim page has its own signed-out block and gets the link too.
- **D4. One Turnstile widget.** `cire/invites/src/components/TurnstileWidget.tsx` moves to `@cire/ui` for the landing and the invite.
- **D5. E2E.** A guest before entering a code, and a signed-out person, each send a ticket and get the answer in the stand-in, with the Resend stand-in armed to refuse. The inbox shows the guest's wedding and no household. The co-host's Help page shows neither.
- **Open branches on these files:** `feat/host-sends-invites`, `fix/cire-text-size` and `feat/cire-vendor-photos-packages`. Look again before starting.

## What the plan's review changed

An attacker read this plan against the code on 2027-01-01: 25 findings, 23 fixed above, one rejected, one put to the owner. The findings are in `2026-12-30-customer-support-3-plan-review.md`.

- **Rejected, L5** (a Turnstile token solved on another of our forms works here): the support form gives out the same token for the same work, so checking which form it came from stops no one.
- **Put to the owner, M3:** one choice about the daily limit, needed before a form opens. **It does not hold up parts A and B:** either answer adds one step inside the open routes, or none, and changes no route, answer or table that they make. No deployed tier can open a form before then, since none holds the secret.

## Waiting on the owner

- The choice of M3, before the secret is set on any tier.
- The words of the privacy link on the signed-out form, before C or D merges.
- On dev: the dev domain on the Turnstile widget's hostname list, and the widget's secret as `SUPPORT_TURNSTILE_SECRET_KEY` in the `dev` Environment.
- `support@` mailboxes that exist on each tier, before anyone but the owner gets an answer.

## For phase 5

- `SUPPORT_TURNSTILE_SECRET_KEY` on both production APIs, after the sitekey has shipped in every form, and `cireweddings.com` on the widget's hostname list.
- Send to a mailbox that does not exist, and record what the binding answers. If Cloudflare reports the bounce, read it.
