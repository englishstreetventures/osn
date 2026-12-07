# Phase 2 — Solid 2 cut-over Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every workspace package that uses Solid runs on `solid-js` 2 and `@solidjs/web` 2, in one branch and one pull request, with every suite green and no visible change.

**Architecture:** First move every test off `@solidjs/testing-library` onto a same-API tests-only package while still on Solid 1, so the cut-over changes one import inside that package instead of 471 files. Then bump the toolchain in one commit, and make the packages green in dependency order: shared libraries, then cire apps, then musubi, pulse and tools.

**Tech Stack:** `solid-js` 2.0.5, `@solidjs/web` 2.0.5, `@solidjs/vite-plugin` 3.0.1, `@astrojs/solid-js` 8.0.0, `astro` 7.4.14, `vite` ≥ 8.4.0, `@solidjs/router` 2.0.1, `@kobalte/core` 2.1.0, `@testing-library/dom`.

**Spec:** `docs/superpowers/specs/2026-12-07-solid-2-ui-sdk-design.md` (§Phase 2, §Decisions) — issue #2713

## Global Constraints

- Lockstep: no package may stay on Solid 1 when the branch is done; `git grep -n '"solid-js": "^1' -- '*package.json'` prints nothing.
- Rewrites follow `documentation/solid-2.0/MIGRATION.md` in `solidjs/solid`: `createResource` → async memo under `<Loading>`, `refetch` → `refresh`, errors → `<Errored>`, `<Suspense>` → `<Loading>`, `createComputed` → `createMemo` or an effect, `produce` → the store setter's function form, `batch` removed, `solid-js/web` → `@solidjs/web`.
- A refetch that shows a pending state today still shows one (`isPending` / `affects()`); never stale data silently.
- `jsxImportSource: "@solidjs/web"` in each of the 7 tsconfigs that set it today.
- `seroval` override: `~1.6.11` → `~1.8.x` at the version `solid-js` 2.0.5 resolves; keep the comment's reason.
- Island hydration: carry withastro/astro#18923 as a `patchedDependencies` patch, comment naming the upstream pull request.
- Libraries on Solid 1 peers (`lucide-solid`, `@tanstack/solid-virtual`): Solid 2 release if one exists; else a test proving it works plus an `overrides` entry with the reason; else the nearest maintained replacement.
- Bundle budget: compare each app's build with `scripts/bundle-size-budgets.txt` by hand (the guard only warns). Only `cire/host` may be raised, by the measured overage, with a dated comment saying phase 3 restores it.
- Mutation testing: `test:mutation --changed` on cire files whose behaviour-bearing code changed; skip import-only and test-helper-only files.
- No test deleted for the migration. No visual change. Changesets for every touched package (`@cire/*` and `@tools/*` included). The session may hand off mid-phase through `HANDOFF-solid-2-ui-sdk.md`; still one branch, one pull request.

## Review Focus

1. Typing into an Astro island that hydrates after another island keeps its text and focus (the #18810 bug class) — E2E in Task 4.
2. A page whose data refetches (refresh after a mutation) shows the same pending cue as before — each rewritten resource with a refetch keeps or gains a test asserting the cue.
3. An error from a former `createResource` fetch still renders the same error UI, not a blank island — a test per rewritten resource with an error branch.
4. Kobalte 2.1 popovers, menus, tooltips and tabs open, close on Escape and return focus — existing `shared/ui` tests, run on Solid 2.
5. Toasts and drag-reorder (`@shared/toast`, `@shared/sortable`) still fire in the apps that use them — their existing tests plus one E2E flow each touching them.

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
- [ ] **Step 7:** Commit.

### Task 2: Toolchain bump, hydration patch, seroval

**Files:**
- Modify: every Solid `package.json` (list in `git grep -l '"solid-js"' -- '*package.json'`), every `vite.config.*`/`vitest.config.*`/`astro.config.mjs` importing `vite-plugin-solid`, the 7 tsconfigs with `jsxImportSource`, root `package.json` (`overrides.seroval`, `patchedDependencies`), `tools/solid-testing/src/index.ts` (render from `@solidjs/web`)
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

### Task 5: Musubi, Pulse and tools green on Solid 2

**Packages:** `musubi/social`, `musubi/landing`, `pulse/web`, `pulse/landing`, `tools/lab`, `tools/metrics`.

- [ ] **Step 1:** `@solidjs/router` 2 in `musubi/social` and `pulse/web` (`src/PulseRoot.tsx` since phase 1): apply its migration notes; route tables unchanged; phase 1's `tools/e2e/tests/flows/pulse-routes.flow.ts` stays green.
- [ ] **Step 2:** Rewrite removed APIs; tests per Review Focus 2–3.
- [ ] **Step 3:** Each package: `typecheck`, `test:run`, `test:browser`, `build`; `musubi/social/tests/browser-floor.test.ts` green.
- [ ] **Step 4:** Whole repo: `bun run build`, `bun run typecheck`, `bun run lint`, `bun run test`, `bun run test:d1`, `bun run test:browser`, `bun run test:e2e`.
- [ ] **Step 5:** Commit.

### Task 6: Wiki and changesets

- [ ] **Step 1:** Invoke `write-wiki`; update `wiki/shared/frontend-patterns.md`, `wiki/shared/component-library.md`, `wiki/conventions/testing-patterns.md` (the test helper is `@tools/solid-testing`), and every page `grep -rln "createResource\|vite-plugin-solid\|solid-js/web\|@solidjs/testing-library\|<Suspense" wiki/` lists.
- [ ] **Step 2:** `git diff --name-only origin/main...HEAD | bash scripts/changeset-required.sh`; add a changeset per package it names (major for published libraries' Solid peer change, minor otherwise).
- [ ] **Step 3:** Commit.
