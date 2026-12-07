# Phase 2 — Solid 2 cut-over Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every workspace package that uses Solid runs on `solid-js` 2 and `@solidjs/web` 2, in one branch and one pull request, with every suite green and no visible change; `pulse/web` runs on `@solidjs/vite-plugin`'s start mode instead of SolidStart.

**Architecture:** First move every test off `@solidjs/testing-library` onto a same-API tests-only package while still on Solid 1, so the cut-over changes one import inside that package instead of 471 files. Then bump the toolchain in one commit, and make the packages green in dependency order: shared libraries, then cire apps, then musubi, pulse and tools. `pulse/web` leaves SolidStart in Task 2's bump (SolidStart has no Solid 2 release) and is made to work on start mode in Task 5.

**Tech Stack:** `solid-js` 2.0.5, `@solidjs/web` 2.0.5, `@solidjs/vite-plugin` 3.0.1, `@astrojs/solid-js` 8.0.0, `astro` 7.4.14, `vite` ≥ 8.4.0, `@solidjs/router` 2.0.1, `@kobalte/core` 2.1.0, `@testing-library/dom`.

**Spec:** `docs/superpowers/specs/2026-12-07-solid-2-ui-sdk-design.md` (§Phase 2, §Decisions) — issue #2713

**Plan review:** `docs/superpowers/plans/2026-12-08-solid-2-pulse-plan-review.md` holds the attack on the dropped Astro plan and how each finding closed; this plan's own `stress-plan` runs in phase 2's session.

## Global Constraints

- Lockstep: no package may stay on Solid 1 when the branch is done; `git grep -n '"solid-js": "^1' -- '*package.json'` prints nothing.
- Rewrites follow `documentation/solid-2.0/MIGRATION.md` in `solidjs/solid`: `createResource` → async memo under `<Loading>`, `refetch` → `refresh`, errors → `<Errored>`, `<Suspense>` → `<Loading>`, `createComputed` → `createMemo` or an effect, `produce` → the store setter's function form, `batch` removed, `solid-js/web` → `@solidjs/web`.
- A refetch that shows a pending state today still shows one (`isPending` / `affects()`); never stale data silently.
- `jsxImportSource: "@solidjs/web"` in each of the 7 tsconfigs that set it today.
- `seroval` override: `~1.6.11` → `~1.8.x` at the version `solid-js` 2.0.5 resolves; keep the comment's reason.
- Island hydration: carry withastro/astro#18923 as a `patchedDependencies` patch, comment naming the upstream pull request.
- Libraries on Solid 1 peers (`lucide-solid`, `@tanstack/solid-virtual`): Solid 2 release if one exists; else a test proving it works plus an `overrides` entry with the reason; else the nearest maintained replacement.
- Bundle budget: compare each app's build with `scripts/bundle-size-budgets.txt` by hand (the guard only warns). Only `cire/host` may be raised, by the measured overage, with a dated comment saying phase 3 restores it.
- `pulse/web` runs in start mode's client mode: `solid({ start: true })` with no `ssr`, so pages render in the browser as today (keep the `ssr: false` reason from today's `pulse/web/vite.config.ts` as a comment). Client mode is marked experimental in the plugin's README (§options.start); if it cannot meet a gate, the fallback is the same plugin without `start` (an authored `index.html` and client entry, a plain SPA), recorded in `NEW-FEAT.md` with the failure. Dev keeps `devPort(1420)` with `strictPort` and portless `dev:app`; `useParams()` keys stay `id`, `orgHandle`, `venueHandle`; no infra change.
- Mutation testing: `test:mutation --changed` on cire files whose behaviour-bearing code changed; skip import-only and test-helper-only files.
- No test deleted for the migration. No visual change. Changesets for every touched package (`@cire/*` and `@tools/*` included). The session may hand off mid-phase through `HANDOFF-solid-2-ui-sdk.md`; still one branch, one pull request.

## Review Focus

1. Typing into an Astro island that hydrates after another island keeps its text and focus (the #18810 bug class) — E2E in Task 4.
2. A page whose data refetches (refresh after a mutation) shows the same pending cue as before — each rewritten resource with a refetch keeps or gains a test asserting the cue.
3. An error from a former `createResource` fetch still renders the same error UI, not a blank island — a test per rewritten resource with an error branch.
4. Kobalte 2.1 popovers, menus, tooltips and tabs open, close on Escape and return focus — existing `shared/ui` tests, run on Solid 2.
5. `pulse/web`: a deep link (`/events/<id>`, `/venues/<org>/<venue>`) loaded cold renders that page with its params; an unknown path answers as it did on SolidStart; the onboarding gate still sends a new user to `/welcome`; the Calendar tab and menus that call `useNavigate()` still navigate; the header stays signed in across navigation with one session probe — Task 5.
6. Toasts and drag-reorder (`@shared/toast`, `@shared/sortable`) still fire in the apps that use them — their existing tests plus one E2E flow each touching them.

---

### Task 1: `@tools/solid-testing`, on Solid 1, and every test moved onto it

**Files:**
- Create: `tools/solid-testing/package.json` (`"name": "@tools/solid-testing"`, `"version": "0.0.0"`, private), `tools/solid-testing/src/index.ts`, `tools/solid-testing/tests/render.test.tsx`
- Modify: every file `git grep -l "@solidjs/testing-library"` lists (471 test files today) and the `package.json` of each package that depends on it

**Interfaces:**
- Produces, from `@tools/solid-testing`: the subset of `@solidjs/testing-library` 0.8.10's API the repo imports — find it with `git grep -ho "import {[^}]*} from \"@solidjs/testing-library\"" | tr ',' '\n' | sort -u`; at least `render(ui: () => JSX.Element, options?: { container?: HTMLElement; baseElement?: HTMLElement; wrapper?: Component }) => RenderResult`, `renderHook`, `cleanup`, `screen`, `fireEvent`, re-exported from `@testing-library/dom`. Same names, same return shapes.

- [ ] **Step 1:** Write `render.test.tsx`: renders a button, `screen.getByRole("button")` finds it, `unmount()` removes it, `cleanup()` empties `document.body`, `wrapper` wraps the tree, `renderHook` returns a signal's current value.
- [ ] **Step 2:** Run `bun run --cwd tools/solid-testing test` — FAIL (no module).
- [ ] **Step 3:** Implement on Solid 1's `render` from `solid-js/web` and `@testing-library/dom`'s `getQueriesForElement`; auto-`cleanup` in `afterEach` when vitest globals exist, as 0.8.10 does.
- [ ] **Step 4:** Run it — PASS.
- [ ] **Step 5:** Swap the import in every test file and the dependency in every `package.json` (one scripted sed; `bun add @tools/solid-testing@workspace:* --cwd <pkg>`); remove `@solidjs/testing-library`.
- [ ] **Step 6:** Run every package's `test:run` (or `test`) and `test:browser` — same pass count as on `main` before the swap; record both counts in `NEW-FEAT.md`.
- [ ] **Step 7:** Before anything moves off Solid 1, run `pulse/web` on `main`'s SolidStart (`bun run --cwd pulse/web dev:app`) and record in `NEW-FEAT.md`: what an unknown path (`/nope`) answers (status and what renders), and how a cold `/events/<id>` loads. Task 5 asserts both.
- [ ] **Step 8:** Commit.

### Task 2: Toolchain bump, hydration patch, seroval

**Files:**
- Modify: every Solid `package.json` (list in `git grep -l '"solid-js"' -- '*package.json'`), every `vite.config.*`/`vitest.config.*`/`astro.config.mjs` importing `vite-plugin-solid`, the 7 tsconfigs with `jsxImportSource`, root `package.json` (`overrides.seroval`, `patchedDependencies`), `tools/solid-testing/src/index.ts` (render from `@solidjs/web`), `pulse/web/package.json` (remove `@solidjs/start` and `nitro`, add `@solidjs/vite-plugin`), `pulse/web/vite.config.ts` (`solidStart({ ssr: false })` and `nitro()` become `solid({ start: true })`; `tailwindcss()` and `server` stay)
- Create: `patches/@astrojs%2Fsolid-js-renderer@0.2.0.patch` (or the package that holds the island mount code in 8.0.0 — find `_$HY` or `hydrate(` in its dist)

- [ ] **Step 1:** Bump versions per the Tech Stack line; replace `vite-plugin-solid` with `@solidjs/vite-plugin` in every config; `astro add`-equivalent `jsxImportSource` change.
- [ ] **Step 2:** Run the codemod `solid-migration-assistant` transform for import subpaths, then `git grep -l 'solid-js/web'` and move the rest by hand.
- [ ] **Step 3:** Port #18923's diff into the patch (`bun patch <pkg>`, then `bun patch --commit`). Make every version change in Step 1 with `bun add <pkg>@<version> --cwd <dir>` per `AGENTS.md` §Installs, never a bare `bun install`; check the lockfile diff only swaps the bumped trees, then `bun install --frozen-lockfile` passes.
- [ ] **Step 4:** `bun audit --audit-level=high` clean; `seroval` resolves to one `1.8.x` version (`bun pm ls seroval`).
- [ ] **Step 5:** Commit. Gates are expected red until Tasks 3–5; say so in the commit body.

### Task 3: Shared libraries green on Solid 2

**Packages:** `shared/ui`, `shared/toast`, `shared/sortable`, `shared/realtime`, `shared/rp-auth`, `osn/client`, `osn/auth-ui`, `cire/ui`, `cire/waves`.

- [ ] **Step 1:** For each package, run `typecheck` and `test:run`; list failures in `NEW-FEAT.md`.
- [ ] **Step 2:** Kobalte 2.1 in `shared/ui` and `cire/ui`: apply its changelog's renames; keep every component's props and rendered classes the same.
- [ ] **Step 3:** Rewrite removed APIs per Global Constraints; for each rewritten resource with a refetch or error branch, add or keep the test Review Focus 2–3 name.
- [ ] **Step 4:** All nine packages: `typecheck`, `test:run`, `test:browser` green; `cire/ui` and `cire/waves` mutation run on behaviour-changed files.
- [ ] **Step 5:** Commit.

### Task 4: Cire apps green on Solid 2

**Packages:** `cire/host`, `cire/invites`, `cire/vendor`, `cire/landing`.

- [ ] **Step 1:** Write the E2E flow `tools/e2e/tests/flows/cire-island-hydration.flow.ts`: on a `cire/invites` page with two hydrating islands, focus the input in the second, type `abc` before it hydrates, wait for hydration, assert value `abc` and `document.activeElement` is that input; save a trace and screenshot. Run it — FAIL without the patch applied (temporarily revert the patch to see it fail, then restore).
- [ ] **Step 2:** `lucide-solid` and `@tanstack/solid-virtual` in `cire/host`: apply the Global Constraints order; record which branch was taken and why in `NEW-FEAT.md`.
- [ ] **Step 3:** Rewrite removed APIs; tests per Review Focus 2–3.
- [ ] **Step 4:** Each app: `typecheck`, `test:run`, `test:browser`, `build`; mutation on behaviour-changed files; `bun run test:e2e` once.
- [ ] **Step 5:** Bundle sizes vs `scripts/bundle-size-budgets.txt`; raise `cire/host` only as Global Constraints allow.
- [ ] **Step 6:** Commit.

### Task 5: `pulse/web` on start mode

**Files:**
- Modify: `pulse/web/src/app.tsx` (drop `FileRoutes` from `@solidjs/start/router`; an explicit route table of the ten files under `src/routes/`, each `lazy()`, inside today's `AuthProvider` → `Router root={Layout}`), `pulse/web/tsconfig.json` (`types` drops `@solidjs/start/env`, line 7), `pulse/web/vitest.config.ts` (coverage excludes at lines 62-63 name the deleted entries), `pulse/web/README.md` and `.env.example` where they describe SolidStart, `tools/e2e/tests/support/pulse-explore.ts:166` (`[data-start-dev-toolbar]` is SolidStart's toolbar; keep the hide rule only if start mode draws one, i.e. if `@solidjs/start-devtools` is installed — it is an optional peer and the plan does not add it), `lefthook.yml:110` and `:117` comments naming `@solidjs/start` and `nitro`
- Delete: `pulse/web/src/entry-client.tsx`, `pulse/web/src/entry-server.tsx` (start mode generates both from `src/app.tsx`; README §options.start, "Entry resolution"), and the `<head>` they set (`<title>Pulse</title>`, charset, viewport) moves to a `src/Document.tsx` shell
- Create: `tools/e2e/tests/flows/pulse-routes.flow.ts`; modify `tools/e2e/src/seed.ts` (`seedPulse`) and `tools/e2e/tests/flows/pulse-event-rsvp.flow.ts`

- [ ] **Step 1: Failing E2E flow** `pulse-routes.flow.ts`, signed out (no sign-in or sign-up: the budgets in `tools/e2e/tests/flows.test.ts` lines 119-124 and 152-157 are at their caps). `seedPulse` (`tools/e2e/src/seed.ts:448`) writes only the schema today: add one public event, one series and one venue with its organisation handle there, columns from `pulse/db`'s schema (stop with `NEEDS INPUT` if a row needs an osn-side record the seed does not write). Load each of the ten paths cold with the seeded ids (not made-up ones, so a lost `params` value cannot pass as "not found"), and assert the page's own landmark; assert the unknown path answers as Task 1 Step 7 recorded. Six routes have selectors in `pulse/web/tests/routes/*.test.tsx`; for `calendar`, `series/[id]`, `privacy` and `terms` take the landmark from the route file. Save a trace and one screenshot per route. Check `lsof -nP -iTCP:4000 -sTCP:LISTEN` before running.
- [ ] **Step 2: Signed-in checks in `pulse-event-rsvp.flow.ts`**, which already signs in and deep-links `/events/<id>`: assert the onboarding gate's `/welcome` redirect, the Calendar tab click (a `useNavigate()` call, `pulse/web/src/explore/ExploreNav.tsx:97`) reaching the calendar, and the header staying signed in with exactly one `GET /api/auth/session` across those navigations.
- [ ] **Step 3: Start mode** per Global Constraints and the Task 2 config change; route table, `Document.tsx`, deletions above.
- [ ] **Step 4:** Both flows pass; `bun run --cwd pulse/web test:run`, `test:browser`, `typecheck`, `build`; `git grep -n "@solidjs/start\|nitro" -- pulse/web` prints nothing; `bun run --cwd tools/e2e test` (its budget tests) passes.
- [ ] **Step 5:** Commit.

### Task 6: Musubi, Pulse and tools green on Solid 2

**Packages:** `musubi/social`, `musubi/landing`, `pulse/web`, `pulse/landing`, `tools/lab`, `tools/metrics`.

- [ ] **Step 1:** `@solidjs/router` 2 in `musubi/social` and `pulse/web` (`src/app.tsx`): apply its migration notes; route tables unchanged; `pulse-routes.flow.ts` stays green.
- [ ] **Step 2:** Rewrite removed APIs; tests per Review Focus 2–3.
- [ ] **Step 3:** Each package: `typecheck`, `test:run`, `test:browser`, `build`; `musubi/social/tests/browser-floor.test.ts` green.
- [ ] **Step 4:** Whole repo: `bun run build`, `bun run typecheck`, `bun run lint`, `bun run test`, `bun run test:d1`, `bun run test:browser`, `bun run test:e2e`, `bun run test:scripts`.
- [ ] **Step 5:** Commit.

### Task 7: Wiki and changesets

- [ ] **Step 1:** Invoke `write-wiki`; update `wiki/shared/frontend-patterns.md`, `wiki/shared/component-library.md`, `wiki/conventions/testing-patterns.md` (the test helper is `@tools/solid-testing`), and every page `grep -rln "createResource\|vite-plugin-solid\|solid-js/web\|@solidjs/testing-library\|<Suspense\|SolidStart\|@solidjs/start" wiki/` lists. Comment on #2059 and #2084 that `pulse/web` now runs on start mode's client mode and server rendering is `ssr: true` from here.
- [ ] **Step 2:** `git diff --name-only origin/main...HEAD | bash scripts/changeset-required.sh`; add a changeset per package it names (major for published libraries' Solid peer change, minor otherwise), `@pulse/web` and `@tools/e2e` included.
- [ ] **Step 3:** Commit.
