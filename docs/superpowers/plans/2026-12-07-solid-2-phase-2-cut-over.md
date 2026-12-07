# Phase 2 — Solid 2 cut-over Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every workspace package that uses Solid runs on `solid-js` 2 and `@solidjs/web` 2, in one branch and one pull request, with every suite green and no visible change; `pulse/web` runs on `@solidjs/vite-plugin`'s start mode instead of SolidStart.

**Architecture:** First, while still on Solid 1, move every test onto a tests-only package with the same API as `@solidjs/testing-library` plus a router helper, and write the Pulse route flows green against today's SolidStart. Then bump the toolchain in one commit, and make the packages green in dependency order: shared libraries, cire apps, musubi and the rest, then `pulse/web` whole (Solid 2, router 2 and start mode together, since SolidStart has no Solid 2 release). Every E2E run waits until every app is green, because the stack boots all of them.

**Tech Stack:** `solid-js` 2.0.5, `@solidjs/web` 2.0.5, `@solidjs/vite-plugin` 3.0.1, `@astrojs/solid-js` 8.0.0, `astro` 7.4.14, `vite` ≥ 8.4.0, `@solidjs/router` 2.0.1, `@kobalte/core` 2.1.0, `@testing-library/dom`, `lucide`, `@tanstack/virtual-core`.

**Spec:** `docs/superpowers/specs/2026-12-07-solid-2-ui-sdk-design.md` (§Phase 2, §Decisions) — issue #2713

**Plan review:** `docs/superpowers/plans/2026-12-08-solid-2-phase-2-plan-review.md` holds this plan's `stress-plan` attack (26 findings, every one fixed here). `2026-12-08-solid-2-pulse-plan-review.md` holds the attack on the dropped Astro plan.

## Global Constraints

- **Release age.** `bunfig.toml` sets `minimumReleaseAge = 259200`. `solid-js`/`@solidjs/web` 2.0.5 and `@solidjs/compiler` 2.0.4 published 2026-12-06T10:16Z and `seroval` 1.8.6 at 10:49Z, so Task 2 starts no earlier than 2026-12-09T11:00Z. Never add a `minimumReleaseAgeExcludes` entry; wait.
- **Lockstep.** No package may stay on Solid 1 when the branch is done: `git grep -nE '"solid-js": "(\^1|>=1|~1)' -- '*package.json'` prints nothing (dependencies and peers; peers become `^2.0.0`).
- **Rewrites** follow `documentation/solid-2.0/MIGRATION.md` in `solidjs/solid`, its whole §"Quick rename / removal map", not a subset: `createResource` → async memo under `<Loading>`, `refetch` → `refresh`, errors and `<ErrorBoundary>` → `<Errored>`, `<Suspense>` → `<Loading>`, `createComputed` → `createMemo` or an effect, single-function `createEffect` → compute/apply form, `onMount` → `onSettled`, `Context.Provider` → the context as component, `classList` → `class` object, `splitProps` → `omit`, `unwrap` → `snapshot`, `produce` → the store setter's draft-first function form, `batch` removed, `createMemo` initial value → options argument, resource `mutate` → `createOptimisticStore` + `action`, and `<Index>`, `createSelector`, `<Dynamic>`, `onError` per the map. `solid-js/web` → `@solidjs/web`; `solid-js/store` per the map.
- **Setter timing.** Solid 2 shows a setter's value after the microtask flush. Test bodies that assert straight after an event go through `@tools/solid-testing`, which flushes; a test that still reads a stale value is fixed in its body, never by a sleep.
- **Context.** `useContext` on a context with no default throws `ContextNotFoundError` in Solid 2; a mock written `useContext(X) ?? base` gives the context a default or a provider instead.
- **Pending cue.** A refetch that shows a pending state today still shows one (`isPending` / `affects()`); never stale data silently.
- **Session first paint.** The `AuthProvider` session read (`shared/rp-auth/src/solid.tsx`) keeps today's first paint: a consumer outside any `<Loading>` (such as `pulse/web`'s `Header`, `pulse/web/src/app.tsx:28-30`) draws the signed-out state while the probe runs, never suspends.
- `jsxImportSource: "@solidjs/web"` in each of the 7 tsconfigs that set it today (6 app configs plus `shared/typescript-config/solid.json`).
- `seroval` override: `~1.6.11` → `~1.8.x` at the version `solid-js` 2.0.5 resolves. The override exists to patch a security advisory (#1416); keep one resolved version.
- **Island hydration:** carry withastro/astro#18923 (merged 2026-12-02) as `patchedDependencies` patches on both packages it changes, `@astrojs/solid-js-renderer` 0.2.0 and `@astrojs/runtime` 0.1.3, each with a comment naming the upstream pull request.
- **Libraries on Solid 1 peers.** Neither `lucide-solid` nor `@tanstack/solid-virtual` has a Solid 2 release, and both import APIs Solid 2 removes, so both take the third branch, a maintained replacement: `lucide` (same icon nodes) behind a thin Solid icon component in `cire/host`, and a `cire/host` wrapper over `@tanstack/virtual-core`. No `overrides` entry.
- **Bundle budget:** compare each app's build with `scripts/bundle-size-budgets.txt` by hand (the guard only warns). Only `cire/host` may be raised, by the measured overage, with a dated comment saying phase 3 restores it. Any other app over budget stops the work with `NEEDS INPUT` and the measured overage.
- **`pulse/web`** runs in start mode's client mode: `solid({ start: true })` with no `ssr`, so pages render in the browser as today (keep the `ssr: false` reason from today's `pulse/web/vite.config.ts` as a comment). Client mode is marked experimental in the plugin's README (§options.start); if it cannot meet a gate, the fallback is the same plugin without `start` (an authored `index.html` and client entry, a plain SPA), recorded in `NEW-FEAT.md` with the failure. Dev keeps `devPort(1420)` with `strictPort` and portless `dev:app`; `useParams()` keys stay `id`, `orgHandle`, `venueHandle`; no infra change (`pulse/web` is not deployed).
- **Router 2** has no component API: `createRouter({ routes, preloadLinks: intentPreload() })` (intent preload keeps today's hover preload of `<A>`), `<A>` → `<a>`, `MemoryRouter`/`createMemoryHistory` → `createRouter({ routes, history: memoryHistory() })`, the `root` prop → the router's render-prop child.
- **Red window.** Gates are red from Task 2 until Task 7. `scripts/pre-push-typecheck.sh` typechecks every push, so nothing is pushed in that window and nothing uses `--no-verify` or `LEFTHOOK=0`. A mid-phase handoff names the local worktree `~/.work/osn.git/solid-2-cut-over` and its last commit; the first push follows Task 7.
- **Mutation testing:** `test:mutation --changed` on cire files whose behaviour-bearing code changed; skip import-only and test-helper-only files.
- **Gate commands** per package (only scripts that exist):

  | Package | Gates |
  |---|---|
  | `shared/ui`, `cire/ui`, `cire/waves` | `typecheck`, `test:run`, `test:browser` |
  | `shared/toast`, `shared/sortable`, `shared/realtime`, `shared/rp-auth`, `osn/client`, `osn/auth-ui` | `typecheck`, `test:run` |
  | `cire/host`, `cire/vendor`, `musubi/social`, `pulse/web` | `typecheck`, `test:run`, `test:browser`, `build` |
  | `cire/invites` | `typecheck`, `test`, `test:browser`, `build` |
  | `cire/landing`, `musubi/landing`, `pulse/landing`, `tools/lab`, `tools/metrics` | `typecheck`, `test:run`, `build` |
  | `tools/solid-testing` | `typecheck`, `test:run` |

- No test deleted for the migration. No visual change. Changesets for every touched package (`@cire/*` and `@tools/*` included). The session may hand off mid-phase through `HANDOFF-solid-2-ui-sdk.md`; still one branch, one pull request.

## Review Focus

1. Typing into an Astro island that hydrates after another island keeps its text and focus (the #18810 bug class) — E2E written in Task 4, run in Task 7.
2. A page whose data refetches (refresh after a mutation) shows the same pending cue as before — each rewritten resource with a refetch keeps or gains a test asserting the cue.
3. An error from a former `createResource` fetch still renders the same error UI, not a blank island — a test per rewritten resource with an error branch.
4. Kobalte 2.1 popovers, menus, tooltips and tabs open, close on Escape and return focus — existing `shared/ui` tests, run on Solid 2.
5. `pulse/web`: a deep link (`/events/<id>`, `/venues/<org>/<venue>`) loaded cold renders that page with its params; an unknown path answers as it did on SolidStart; the onboarding gate still sends a new user to `/welcome`; the Calendar tab and menus that call `useNavigate()` still navigate; the header stays signed in across navigation with one session probe — flows from Task 1, kept green in Task 6; the signed-out first paint before the probe answers is Task 3 Step 4's test.
6. Toasts and drag-reorder (`@shared/toast`, `@shared/sortable`) still fire in the apps that use them — their existing tests plus one E2E flow each touching them.
7. `cire/host` icons and the virtualized list render the same markup as before the library swap.

---

### Task 1: On Solid 1 — `@tools/solid-testing`, every test moved onto it, and the Pulse route flows

**Files:**
- Create: `tools/solid-testing/package.json` (`"name": "@tools/solid-testing"`, `"version": "0.0.0"`, private), `tools/solid-testing/src/index.ts`, `tools/solid-testing/tests/render.test.tsx`, `tools/solid-testing/vitest.config.ts` (with the no-jest-dom marker `scripts/check-jest-dom-markers.sh` reads), `tools/solid-testing/tsconfig.json`
- Modify: root `package.json` `workspaces` (add `tools/solid-testing`; the list names `tools/*` packages one by one), every file `git grep -l "@solidjs/testing-library"` lists (471 test files) and the `package.json` of each package that depends on it, the router test files (`git grep -l "MemoryRouter\|createMemoryHistory" -- '*/tests/*'`)
- Create: `tools/e2e/tests/flows/pulse-routes.flow.ts`; modify `tools/e2e/src/seed.ts` (`seedPulse`, line 449), `tools/e2e/tests/seed.test.ts` (lines 55-63 assert no Pulse rows), `tools/e2e/tests/support/pulse-feed.ts` (lines 6-8, 65-68, 84-88 assume one event), `tools/e2e/tests/flows/pulse-event-rsvp.flow.ts`

**Interfaces:**
- Produces, from `@tools/solid-testing`: the names the repo imports from `@solidjs/testing-library` 0.8.10 — `render`, `cleanup`, `screen`, `waitFor`, `fireEvent`, `within`, `isInaccessible` (from `git grep -ho "import {[^}]*} from \"@solidjs/testing-library\"" | tr ',' '\n' | sort -u`; `renderHook` is never imported and is not provided). `render(ui: () => JSX.Element, options?: { container?: HTMLElement; baseElement?: HTMLElement; wrapper?: Component }) => RenderResult`, same return shape. Plus `renderAt(path: string, routes: RouteDefinition[], options?) => RenderResult`: mounts `routes` at `path` in an in-memory router (Solid 1: `<MemoryRouter>` with `createMemoryHistory`; Solid 2: `createRouter({ routes, history: memoryHistory() })`).

- [ ] **Step 1:** Write `render.test.tsx`: renders a button, `screen.getByRole("button")` finds it, `unmount()` removes it, `cleanup()` empties `document.body`, `wrapper` wraps the tree, `renderAt("/a/1", [{ path: "/a/:id", component }])` renders with `id === "1"`, and a click that sets a signal shows the new text when `fireEvent.click` returns (no `waitFor`).
- [ ] **Step 2:** Run `bun run --cwd tools/solid-testing test:run` — FAIL (no module).
- [ ] **Step 3:** Implement on Solid 1's `render` from `solid-js/web` and `@testing-library/dom`'s `getQueriesForElement`; auto-`cleanup` in `afterEach` when vitest globals exist, as 0.8.10 does.
- [ ] **Step 4:** Run it — PASS.
- [ ] **Step 5:** Swap the import in every test file and the dependency in every `package.json` (one reviewed script; `bun add @tools/solid-testing@workspace:* --cwd <pkg>`); remove `@solidjs/testing-library`. Move every router test onto `renderAt` with route-definition arrays (52 files import `MemoryRouter`, 31 `createMemoryHistory`).
- [ ] **Step 6:** In `cire/host`, a test per Solid-1-peer library pinning the markup it draws today: one icon from each `lucide-solid` import site's set of props (size, class, stroke) and the virtualized list's rows. Task 4 Step 2 keeps these green on the replacements.
- [ ] **Step 7:** Run every package's gates from Global Constraints — same pass count as on `main` before the swap; record both counts and each package's test wall time in `NEW-FEAT.md`.
- [ ] **Step 8: Pulse seed.** In `seedPulse` add one public event dated in the past and uncategorised, one series, and one venue with its organisation handle, owned by a profile no flow deletes (the account-deletion sweeper erases its person's Pulse data, `musubi-account-deletion.flow.ts:29`); columns from `pulse/db`'s schema (stop with `NEEDS INPUT` if a row needs an osn-side record the seed does not write). Update `seed.test.ts` and `pulse-feed.ts` to the new premise and check every Pulse flow's empty-state and layout assertions still hold with the row present (`pulse-event-rsvp` runs before `pulse-routes`).
- [ ] **Step 9: `pulse-routes.flow.ts`**, signed out (no sign-in or sign-up: the budgets in `tools/e2e/tests/flows.test.ts` lines 119-124 and 152-157 are at their caps). Load each of the ten paths cold with the seeded ids (not made-up ones, so a lost `params` value cannot pass as "not found") and assert the page's own landmark; load `/nope` and assert what SolidStart answers today (status and what renders), written down from this run. Six routes have selectors in `pulse/web/tests/routes/*.test.tsx`; for `calendar`, `series/[id]`, `privacy` and `terms` take the landmark from the route file. Save a trace and one screenshot per route. Check `lsof -nP -iTCP:4000 -sTCP:LISTEN` before running.
- [ ] **Step 10: Signed-in checks in `pulse-event-rsvp.flow.ts`**, which already signs in and deep-links `/events/<id>`: the onboarding gate's `/welcome` redirect, the Calendar tab click (a `useNavigate()` call, `pulse/web/src/explore/ExploreNav.tsx:97`) reaching the calendar, the header staying signed in with exactly one `GET /api/auth/session` across those navigations. The signed-out first paint is held by Task 3 Step 4's test, not here: an E2E cannot hold the probe open without racing it.
- [ ] **Step 11:** `bun run test:e2e` on this commit (still Solid 1, SolidStart) — both flows and every other flow PASS; `bun run --cwd tools/e2e test` passes. These flows are Task 6's baseline.
- [ ] **Step 12:** Commit.

### Task 2: Toolchain bump, hydration patches, seroval (not before 2026-12-09T11:00Z)

**Files:**
- Modify: every Solid `package.json` (`git grep -l '"solid-js"' -- '*package.json'`, 19 packages; peers to `^2.0.0`), `cire/build-tools/package.json:24` (astro 7.4.12 → 7.4.14), every `vite.config.*`/`vitest.config.*`/`astro.config.mjs` importing `vite-plugin-solid`, `cire/waves/tests/hooks.test.ts:24` (imports `vite-plugin-solid`; externalise `@solidjs/web` too), the 7 tsconfigs with `jsxImportSource`, root `package.json` (`overrides.seroval`, `patchedDependencies`), `tools/solid-testing/src/index.ts`, `scripts/check-jest-dom-markers.sh`, `scripts/tests/check-jest-dom-markers.test.ts`, `shared/test-config/no-jest-dom.ts`, `tools/lab/src/lab/infer-control.ts:11`, the dedupe lists in `tools/lab/vite.config.ts:20`, `tools/lab/vitest.config.ts:20`, `tools/metrics/vite.config.ts:21`, `tools/metrics/vitest.config.ts:10`, `pulse/web/package.json` (remove `@solidjs/start` and `nitro`, add `@solidjs/vite-plugin`), `pulse/web/vite.config.ts` (`solidStart({ ssr: false })` and `nitro()` become `solid({ start: true })`; `tailwindcss()` and `server` stay)
- Create: `patches/@astrojs%2Fsolid-js-renderer@0.2.0.patch`, `patches/@astrojs%2Fruntime@0.1.3.patch`

- [ ] **Step 1:** Bump versions per the Tech Stack line with `bun add <pkg>@<version> --cwd <dir>` per `AGENTS.md` §Installs, never a bare `bun install`; replace `vite-plugin-solid` with `@solidjs/vite-plugin` in every config; set `jsxImportSource`. Check the lockfile diff only swaps the bumped trees, then `bun install --frozen-lockfile` passes.
- [ ] **Step 2:** Move imports with one reviewed script (no codemod: `solid-migration-assistant` 0.2.1 writes no files): `solid-js/web` → `@solidjs/web`, `solid-js/store` per MIGRATION.md, and the dedupe lists. Then `git grep -n "solid-js/web\|solid-js/store\|vite-plugin-solid" -- ':!*CHANGELOG.md' ':!docs/'` prints nothing.
- [ ] **Step 3: Test environments.** `@solidjs/vite-plugin` compiles any `test.environment: "node"` project in server mode (`dist/esm/index.mjs:4512`) and ignores per-file `// @vitest-environment` docblocks. In each of the 15 Solid vitest configs that set `node` (`pulse/web`, `cire/host`, `cire/ui`, `cire/vendor`, `cire/waves`, `musubi/social`, `shared/ui`, `osn/auth-ui`, `osn/client`, `shared/toast`, `shared/sortable`, `shared/rp-auth`, `shared/realtime`, `tools/lab`, `tools/metrics`), set DOM projects to `environment: "happy-dom"` and move node-only tests into their own project. The plugin forces `sharedViteServer: false` under `test.projects`: record each package's test wall time before (Task 1 Step 7) and after in `NEW-FEAT.md`.
- [ ] **Step 4: jest-dom marker guard.** Make `scripts/check-jest-dom-markers.sh` match `@solidjs/vite-plugin` and exit non-zero when it checks 0 configs; update its test fixtures, `shared/test-config/no-jest-dom.ts` and `tools/lab/src/lab/infer-control.ts`. See it fail once (point it at an empty set), then pass.
- [ ] **Step 5: Hydration patches.** Port #18923's diff into both packages (`bun patch <pkg>`, then `bun patch --commit`): the renderer's `client.ts`/`server.ts` changes and the runtime's `internal/server/jsx.ts`, `core/render/slots.ts`, `server/render/slot.ts` and `server-islands.ts` changes, mapped onto the shipped `dist` files.
- [ ] **Step 6: `@tools/solid-testing` on Solid 2.** `render` from `@solidjs/web`; `render`, `renderAt` and every `fireEvent` call wrapped so `flush()` runs before they return; `renderAt` on `createRouter({ routes, history: memoryHistory() })`. `bun run --cwd tools/solid-testing test:run` PASS, including the click-visible-at-once case.
- [ ] **Step 7: Audit.** Run `lefthook.yml`'s audit command as written (`bun audit --audit-level=high --ignore=GHSA-fc5q-39xc-vjpf`, lines 127-129). Astro and vite are upgraded, so the ignore's rule (lines 89-121) applies: redo its reachability search on the new build output, update its comment (lines 110 and 117 name `@solidjs/start` and `nitro`), and stop with `NEEDS INPUT` for the owner's approval of the re-dated marker. `seroval` resolves to one `1.8.x` version (`bun pm ls seroval`).
- [ ] **Step 8:** Commit, not pushed. Gates are expected red until Task 7; say so in the commit body.

### Task 3: Shared libraries green on Solid 2

**Packages:** `shared/ui`, `shared/toast`, `shared/sortable`, `shared/realtime`, `shared/rp-auth`, `osn/client`, `osn/auth-ui`, `cire/ui`, `cire/waves`.

- [ ] **Step 1:** Write the removal-map inventory for every Solid package (each API in Global Constraints §Rewrites, with counts per package) into `NEW-FEAT.md`; Tasks 3–6 tick it down. For this task's packages run `typecheck` and `test:run`; list failures.
- [ ] **Step 2:** Kobalte 2.1 in `shared/ui` and `cire/ui`: apply its changelog's renames; keep every component's props and rendered classes the same.
- [ ] **Step 3:** Rewrite removed APIs per Global Constraints; `shared/rp-auth/src/solid.tsx`'s `mutate` (lines 59, 72) → `createOptimisticStore` + `action`; for each rewritten resource with a refetch or error branch, add or keep the test Review Focus 2–3 name. Fix context mocks per Global Constraints §Context.
- [ ] **Step 4:** In `shared/rp-auth`, a test that mounts a consumer outside any `<Loading>` while the session probe is pending and asserts it draws the signed-out state (Global Constraints §Session first paint); see it fail by suspending the read, then pass.
- [ ] **Step 5:** All nine packages: gates per the Global Constraints table; `cire/ui` and `cire/waves` mutation run on behaviour-changed files.
- [ ] **Step 6:** Commit, not pushed.

### Task 4: Cire apps green on Solid 2

**Packages:** `cire/host`, `cire/invites`, `cire/vendor`, `cire/landing`.

- [ ] **Step 1:** Write the E2E flow `tools/e2e/tests/flows/cire-island-hydration.flow.ts` (run in Task 7, since the stack boots every app): on a `cire/invites` page with two hydrating islands that needs no invitation claim — or, if every such page needs one, claim through `claimFromOrganiserAddress` or `throughKeyOnlyCireApi`, since the guest-claim budget (`tools/e2e/tests/flows.test.ts:58-89`) is 5 of 5 — focus the input in the second, type `abc` before it hydrates, wait for hydration, assert exactly one such input, value `abc`, and `document.activeElement` is that input; save a trace and screenshot.
- [ ] **Step 2:** Library replacements in `cire/host` (Global Constraints): `lucide` behind a thin Solid icon component drawing the same `<svg>` attributes `lucide-solid` drew (25 files), and a wrapper over `@tanstack/virtual-core` for the one virtualized list. Task 1 Step 6's markup tests stay green on the replacements. Record both and their bundle effect in `NEW-FEAT.md`.
- [ ] **Step 3:** Kobalte 2.1 in the 8 `cire/host` files that import `@kobalte/core` directly. Rewrite removed APIs, including `mutate` in `cire/host/src/components/EnquiriesView.tsx:84,141` and `cire/host/src/components/invite/InviteBuilder.tsx:258,297`; tests per Review Focus 2–3; context mocks in `cire/host/tests/components/OrganiserApp*.test.tsx`.
- [ ] **Step 4:** Each app: gates per the Global Constraints table; mutation on behaviour-changed files.
- [ ] **Step 5:** Bundle sizes vs `scripts/bundle-size-budgets.txt`; raise `cire/host` only as Global Constraints allow. If `cire/invites` (190660 of 200900) or `cire/vendor` (104196 of 108535) goes over, stop with `NEEDS INPUT` and the measured overage.
- [ ] **Step 6:** Commit, not pushed.

### Task 5: Musubi, `pulse/landing` and tools green on Solid 2

**Packages:** `musubi/social`, `musubi/landing`, `pulse/landing`, `tools/lab`, `tools/metrics`.

- [ ] **Step 1:** `@solidjs/router` 2 in `musubi/social`: `createRouter` with `intentPreload()`, `<A>` → `<a>` (count them in `NEW-FEAT.md`), routes and paths unchanged.
- [ ] **Step 2:** Rewrite removed APIs; tests per Review Focus 2–3.
- [ ] **Step 3:** Each package: gates per the Global Constraints table; `musubi/social/tests/browser-floor.test.ts` green.
- [ ] **Step 4:** Commit, not pushed.

### Task 6: `pulse/web` on Solid 2 and start mode

**Files:**
- Modify: `pulse/web/src/app.tsx` (drop `FileRoutes` from `@solidjs/start/router`; `createRouter({ routes, preloadLinks: intentPreload() })` with an explicit table of the ten files under `src/routes/`, each `lazy()`, inside today's `AuthProvider`, `Layout` as the router's render-prop child), every `pulse/web` file importing `A` from `@solidjs/router`, `pulse/web/tsconfig.json` (`types` drops `@solidjs/start/env`, line 7), `pulse/web/vitest.config.ts` (coverage excludes at lines 62-63 name the deleted entries), `pulse/web/src/app.css:10` (names `@solidjs/start`), `pulse/web/README.md` and `.env.example` where they describe SolidStart, `tools/e2e/tests/support/pulse-explore.ts:166` (`[data-start-dev-toolbar]` is SolidStart's toolbar; keep the hide rule only if start mode draws one, i.e. if `@solidjs/start-devtools` is installed — it is an optional peer and the plan does not add it)
- Delete: `pulse/web/src/entry-client.tsx`, `pulse/web/src/entry-server.tsx` (start mode generates both from `src/app.tsx`; README §options.start, "Entry resolution")
- Create: `pulse/web/src/Document.tsx`, the shell carrying what `entry-server.tsx` set: `<html lang="en">`, charset, viewport, `<title>Pulse</title>`

- [ ] **Step 1:** Start mode per Global Constraints and the Task 2 config change; route table, `Document.tsx`, deletions above. The file-routes adapter (`@solidjs/router/fs`) needs a separate `file-routes` plugin; not adopted.
- [ ] **Step 2:** Rewrite removed APIs (9 `createResource` files and the rest of the inventory); tests per Review Focus 2–3.
- [ ] **Step 3:** Gates per the Global Constraints table; `git grep -n "@solidjs/start\|nitro" -- pulse/web ':!*CHANGELOG.md'` prints nothing.
- [ ] **Step 4:** Commit, not pushed.

### Task 7: Whole repo green, then E2E

- [ ] **Step 1:** `bun run build`, `bun run typecheck`, `bun run lint`, `bun run test`, `bun run test:d1`, `bun run test:browser`, `bun run test:scripts`, `bun run --cwd tools/e2e test` (budget tests).
- [ ] **Step 2:** `bun run test:e2e`: every flow passes, including `pulse-routes`, `pulse-event-rsvp` (Task 1's assertions unchanged; the unknown-path answer matches Task 1 Step 9) and `cire-island-hydration`.
- [ ] **Step 3:** See `cire-island-hydration` fail without the patch: edit the patched renderer file in `node_modules` back to upstream 0.2.0, delete `node_modules/.vite` under `cire/invites`, run the flow — FAIL; restore with `bun install --frozen-lockfile` and clear `.vite` again — PASS. Never touch `bun.lock` or `patchedDependencies` for this.
- [ ] **Step 4:** Lockstep grep from Global Constraints prints nothing.
- [ ] **Step 5:** Commit, then the first push.

### Task 8: Wiki and changesets

- [ ] **Step 1:** Invoke `write-wiki`; update `wiki/shared/frontend-patterns.md`, `wiki/shared/component-library.md`, `wiki/conventions/testing-patterns.md` (the test helper is `@tools/solid-testing`, with `renderAt` and flushing `fireEvent`), and every page `grep -rln "createResource\|vite-plugin-solid\|solid-js/web\|@solidjs/testing-library\|<Suspense\|SolidStart\|@solidjs/start\|lucide-solid\|solid-virtual\|MemoryRouter" wiki/` lists. Record why `seroval` is overridden (the advisory patch of #1416) where the wiki lists overrides. Comment on #2059 and #2084 that `pulse/web` now runs on start mode's client mode and server rendering is `ssr: true` from here. Comment on #2713 that its Done-when grep excludes `CHANGELOG.md` and `docs/`.
- [ ] **Step 2:** `git diff --name-only origin/main...HEAD | bash scripts/changeset-required.sh`; a changeset per package it names, `minor` throughout (every Solid library is private), `@pulse/web`, `@tools/e2e` and `@tools/solid-testing` included.
- [ ] **Step 3:** Commit.
