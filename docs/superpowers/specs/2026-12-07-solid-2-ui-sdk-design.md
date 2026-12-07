# Solid 2 and a UI SDK pilot — design

Date: 2026-12-07. Owner-approved approach: three phases, each one pull request and one session. Epic #2711; phases #2712, #2713, #2714.

## Intent

Move every frontend in the monorepo to Solid 2, so the apps can use Vercel's UI SDK (`@ui-sdk/solid`), then try UI SDK in `cire/host` on two widgets and measure what it does to the bundle. UI SDK gives low-level behaviours (popup, roving focus, typeahead, reorder, resize, virtualizer) and 50+ unstyled components. Kobalte gives only whole components, so every widget outside its set is hand-written today. UI SDK runs only on Solid 2 (`peerDependencies: solid-js ^2.0.0, @solidjs/web ^2.0.0`), and Kobalte 0.13 is its last Solid 1 line, so the move to Solid 2 has to happen first.

## Goals

1. **Phase 1:** `pulse/web` runs without SolidStart, as an Astro app with Solid islands (server output, islands client-only for now), still on Solid 1. Every route and test it has today still works.
2. **Phase 2:** every workspace package that uses Solid runs on `solid-js` 2 and `@solidjs/web` 2 in one lockstep change. Every build, type check, unit, browser, D1 and E2E suite passes, and every Astro island hydrates without replacing its server DOM.
3. **Phase 3:** `cire/host`'s `ColorPicker` and `CommandPalette` run on `@ui-sdk/solid`, look the same as before, keep their keyboard behaviour, and the pull request records each island's bundle size before and after.

## Non-goals

- No change to how styling works: Tailwind v4, the `--ui-*` token contract in `shared/design-tokens`, CVA + `clsx`, `data-theme` and owned component source all stay.
- No removal of Kobalte outside the two pilot widgets. Phase 2 moves Kobalte to `2.1.0`; phase 3 replaces it only inside those two files.
- No server rendering of `pulse/web` pages yet: islands stay client-only until #2059 forwards the session to the rendering server.
- No new features, no redesign, no copy changes.
- No use of UI SDK's agent layer (`createAgent`, `registerTools`) in the pilot.

## Anti-goals (a failure even if it builds)

- An Astro island loses typed input or focus on hydration. The bug class is withastro/astro#18810: a page-wide `_$HY.done` flag makes later islands `render()` over their server DOM. It was closed on 2026-12-03 as fixed by #18923. Phase 2 checks that the fix is in the installed `@astrojs/solid-js` and covers it with a test.
- Any app over its bundle budget (`scripts/guard-bundle-size.sh`), or a budget raised to make room — except the one temporary raise the owner allowed for phase 2 (§Decisions). The guard only warns (exit 0), so each phase compares its build against `scripts/bundle-size-budgets.txt` by hand and quotes the numbers in its pull request.
- A visual change a user could notice on any screen.
- A refresh that once showed a loading state now shows stale data silently. In Solid 2 the old value stays while new data loads. Where today's UI shows a pending state on refetch, the rewrite keeps one, using `isPending` or `affects()`.

## Constraints

- **One renderer per Astro app, one Solid per library.** The shared libraries (`@shared/ui`, `@cire/ui`, `@shared/toast`, `@shared/sortable`, `@shared/realtime`, `@shared/rp-auth`, `@cire/waves`, `@osn/auth-ui`, `@osn/client`) serve every app, so all Solid packages move in the same pull request.
- **Versions checked on npm, 2026-12-07:** `solid-js` 2.0.5, `@solidjs/web` 2.0.5, `@astrojs/solid-js` 8.0.0 (requires `vite ^8.4.0`; repo pins `8.3.8`; Node `>=22.23.4`), `@astrojs/solid-js-renderer` 0.2.0, `@solidjs/vite-plugin` 3.0.1 (replaces `vite-plugin-solid`), `@solidjs/router` 2.0.1, `@solidjs/meta` 2.0.0, `@kobalte/core` 2.1.0 (Solid 2), `@ui-sdk/solid` and `@ui-sdk/core` 0.1.0-beta.24, `astro` 7.4.14. `@solidjs/start` 2.2.4 still requires `solid-js ^1.9.15`, which is why phase 1 exists.
- **Still on Solid 1 peers:** `lucide-solid` 1.88.0 (`^1.4.7`), `@tanstack/solid-virtual` 3.13.59 (`^1.3.0`), `@solidjs/testing-library` 0.8.10 (`>=1.0.0`, built on Solid 1's render).
- **APIs Solid 2 removes** (from the Solid 2.0 post), with approximate counts in `*.ts`/`*.tsx` on `main` today: `createResource` ~86, `batch` ~160 (some are not Solid's), `createComputed` ~24, `produce` 7, `on`, `startTransition` and `createMutable` 0 or few. `solid-js/web` is imported in 21 places and becomes `@solidjs/web`. `<Suspense>` appears 47 times. The official guide is `documentation/solid-2.0/MIGRATION.md` in `solidjs/solid`. The codemod `solid-migration-assistant` only moves five import paths; every `createResource` rewrite is by hand.
- **Browser floor** (`.browserslistrc`): Chrome/Edge 111, Firefox 114, Safari 16.4. UI SDK's popups use the `popover` top layer and fall back to rendering into `<body>` where `showPopover` is missing (`supportsTopLayer()` in `@ui-sdk/core`), so the floor does not move.
- **CSP:** `cire/host/public/_headers` already allows `style-src 'unsafe-inline'` and `style-src-attr 'unsafe-inline'`, which covers the CSS UI SDK adds at mount and the `style` attributes it renders.
- **UI SDK setup:** `@import "@ui-sdk/core/layer.css";` above `@import "tailwindcss";` in the global stylesheet, and `optimizeDeps.exclude: ["@ui-sdk/core"]` in the Vite config, or its components throw in development.
- Repo rules apply as written in `AGENTS.md`: changesets for every touched package, `bun install --frozen-lockfile` and `bun add --cwd`, tests under `tests/`, E2E preferred, cire mutation testing on changed lines, one phase per session.

## Approaches

1. **Four phases** (pulse off SolidStart; remove the APIs Solid 2 drops while still on Solid 1; lockstep cut-over; pilot). The smallest risky diff, but one more pull request.
2. **Three phases** (pulse off SolidStart; one cut-over that does every API rewrite; pilot). **The owner chose this one.** Fewer pull requests and sessions; the cut-over review is large, so its builder splits the work into tasks inside the one branch (`superpowers:subagent-driven-development`).
3. **Per-product cut-over.** Rejected: a shared library cannot run on both majors.
4. **Pilot inside the cut-over.** Not chosen: it would mix a beta library into the riskiest pull request.

## The phases

### Phase 1 — `pulse/web` off SolidStart, onto Astro

The owner chose Astro with Solid islands (2026-12-07), so Pulse keeps a path to server rendering on Solid 2: #2059 (the rendering server reads the app session), #2084 (deploy server-rendered Pulse web to dev) and #2032 (event link previews) all assumed SolidStart, which has no Solid 2 release.

- Replace `@solidjs/start`, its `entry-client.tsx`/`entry-server.tsx` and `nitro` with Astro: `output: "server"` and the `@astrojs/cloudflare` adapter, set up as `cire/invites/astro.config.mjs` does, and `@astrojs/solid-js` 7 (Solid 1 in this phase).
- One Astro page per route file under `src/routes/` (ten: `index`, `calendar`, `close-friends`, `events/[id]`, `privacy`, `series/[id]`, `settings`, `terms`, `venues/[orgHandle]/[venueHandle]`, `welcome`), each rendering that route's component in one root island that also holds today's `Layout` (`AuthProvider`, `AuthErrorToast`, `OnboardingGate`, `Header`, `Toaster`).
- Islands are `client:only="solid-js"` in this phase, so every page behaves as it does today (client-rendered; the `ssr: false` reason in `vite.config.ts` still holds until #2059 lands). Turning server rendering on, page by page, is #2059's work.
- Navigation between pages uses Astro's `<ClientRouter />` so moving between routes does not flash a blank page. *Designer's call.*
- Keep the dev port behaviour (`devPort(1420)`, `strictPort`) and portless.
- `pulse/web` is not deployed today (`pulse/infra` deploys only `pulse/landing`), so no infra change; #2084 deploys it later.

### Phase 2 — Solid 2 cut-over

- Bump every Solid package together: `solid-js` and `@solidjs/web` 2, `@astrojs/solid-js` 8 with `vite` ≥ 8.4 and `astro` 7.4.14, `@solidjs/vite-plugin` 3 in place of `vite-plugin-solid`, `@solidjs/router` 2, `@kobalte/core` 2.1.0, and `jsxImportSource: "@solidjs/web"` in each `tsconfig`.
- Rewrite the removed APIs following the official migration guide: `createResource` to an async memo under `<Loading>`, `refetch` to `refresh`, error handling to `<Errored>`, `<Suspense>` to `<Loading>`, `createComputed` to `createMemo` or an effect, `produce` to the store setter's function form, `batch` removed, `solid-js/web` imports to `@solidjs/web`.
- For each library still on a Solid 1 peer, in this order: use its Solid 2 release if one exists; else prove it works under Solid 2 with a test and add an `overrides` entry with a comment saying why; else replace it with the nearest maintained library.
- Update the wiki pages that name Solid 1 APIs or versions: `wiki/shared/frontend-patterns.md`, `wiki/shared/component-library.md`, `wiki/conventions/testing-patterns.md`, and any others a `grep -rln "createResource\|vite-plugin-solid\|solid-js/web" wiki/` lists.

### Phase 3 — UI SDK pilot in `cire/host`

- Add `@ui-sdk/solid` and `@ui-sdk/core` to `cire/host`, add the layer import and `optimizeDeps` exclude, and rebuild `src/components/ColorPicker.tsx` (322 lines, Kobalte colour parts) and `src/components/CommandPalette.tsx` (331 lines) on `@ui-sdk/solid/color-picker` and `@ui-sdk/solid/command`.
- Style them with Tailwind classes on UI SDK's `data-*` state attributes and CSS variables, coloured through the existing `--ui-*` tokens. Do not import `@ui-sdk/core/web.css`.
- Both widgets keep their public props, so no caller changes.
- Record in the pull request, for each affected island chunk: gzip size before (Kobalte) and after (UI SDK), from the same build command on the same commit base.
- Add `wiki/decisions/ui-sdk-pilot.md`: what was measured, what it showed, and the recommendation on rolling UI SDK out further.

## Decisions

The owner's, 2026-12-07:

- **Astro island hydration fix.** `@astrojs/solid-js` 8.0.0 (published 2026-12-01) does not contain withastro/astro#18923 (merged for #18810 on 2026-12-03). Phase 2 carries that change as a `patchedDependencies` patch on the package that holds the island mount code, as the repo's two existing patches do, with a comment naming the upstream pull request, and an E2E test that types into an island that hydrates after another and checks the text and focus survive. The patch is removed once a release contains the fix.
- **Bundle budget.** If Solid 2 + Kobalte 2.1 alone push `cire/host` over its budget, phase 2 may raise that one budget by the measured overage, with a dated comment in `scripts/bundle-size-budgets.txt`. Phase 3 brings it back under the old number, or its decision record says why it cannot.
- **Mutation testing in phase 2.** Run `test:mutation --changed` on cire files whose behaviour-bearing code changed (`createResource`, `<Suspense>`, `createComputed`, `batch` rewrites). Skip files whose only change is an import path or the test-helper import.

The designer's calls (correct any before approving):

- **`@solidjs/testing-library` is replaced.** 0.8.10 imports `solid-js/web`, which Solid 2 removes, and it has no Solid 2 release. Phase 2 adds a tests-only workspace package under `tools/` that exports the same `render`/`renderHook`/`cleanup` API on `@solidjs/web` and `@testing-library/dom`, then changes the import in every test file (471 files) mechanically. No test is deleted for the migration.
- **`seroval` override widens.** Solid 2.0.5 depends on `seroval ^1.8.0`; the root `overrides` pins `~1.6.11` for a security fix. Phase 2 changes the pin to `~1.8.x` at the version `solid-js` resolves, which stays above the fixed floor, and the comment beside it keeps the reason.
- **Phase 2 may span sessions.** If it does not fit one session, it hands off mid-phase through `HANDOFF-solid-2-ui-sdk.md`, as `orchestrate` §One phase per session allows for a phase stopped short. It stays one branch and one pull request.

## Left to the builder

- How phase 2's work splits into tasks inside its branch, and their order.
- Which tests prove each phase, within the repo's testing rules (E2E preferred).
- Route-declaration style in phase 1 (a `routes` array or `<Route>` children).
- Per-component composition in phase 3: UI SDK's ready-made parts, or `definePrimitive`/`usePart` where the existing widget does something the ready-made one does not.
