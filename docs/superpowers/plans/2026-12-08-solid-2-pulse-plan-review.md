# Plan review — `pulse/web` off SolidStart

The `stress-plan` attack on the phase 1 plan (`pulse/web` onto Astro with Solid islands, #2712), run on 2026-12-08 against `main` at 897197106, and how each finding closed. The plan itself is deleted: the owner dropped the Astro design and folded the move into phase 2 (`2026-12-07-solid-2-phase-2-cut-over.md`, Task 5), onto the start mode of `@solidjs/vite-plugin`.

Verdict: 16 findings. 5 closed by the owner's decision, 10 fixed in the phase 2 plan (four of them partly made moot by the new design), 1 closed because the new design removes what it found broken (3). None open.

| # | Sev | Finding | Closed by |
|---|---|---|---|
| 1 | Critical | Six `useNavigate()` calls only `pushState` inside Solid's router; a one-route island never shows the new page (onboarding gate, Calendar tab, menus) | Escalated. Owner dropped Astro; start mode keeps one router, so `navigate()` works as today. Phase 2 Review Focus 5 and Task 5 Step 2 assert it |
| 2 | High | `Router`'s `url` prop is ignored in the browser; with no `<Route path>` `useParams()` is `{}` | Escalated with 1. Task 5 keeps a route table; Step 1 loads each route with seeded ids |
| 3 | High | Astro's `envPrefix` is `PUBLIC_`, so `VITE_API_URL` is lost; E2E cannot see it | Design gone: start mode is Vite with its default `VITE_` prefix. Global Constraints keep `VITE_API_URL` as is |
| 4 | High | A new flow that signs in breaks `tools/e2e` sign-in and sign-up budgets (at their caps) | Escalated; owner chose the split. `pulse-routes` runs signed out; signed-in checks go in `pulse-event-rsvp.flow.ts` (Task 5 Steps 1–2) |
| 5 | High | Done-when does not prove the goal: made-up ids pass as "not found", missing regression flows, flash hidden by auto-wait, unknown path unasserted | Fixed: seeded ids via `seedPulse`, unknown path asserted from a recorded baseline (Task 1 Step 7), one-session-probe assertion, `tools/e2e` budget tests and `test:scripts` in the gates |
| 6 | High | E2E stack: `astro dev` needs `--ignore-lock`, a third workerd inspector-port racer, and `[data-start-dev-toolbar]` stops matching | (a), (b) design gone: no `astro dev`, and client start mode runs no workerd. (c) fixed: Task 5 Files names `pulse-explore.ts:166` |
| 7 | Medium | `AuthProvider` re-mounts per page: a session probe, onboarding fetch and signed-out flash per click | Escalated; this is the owner's ground for dropping Astro. Task 5 Step 2 asserts one session probe |
| 8 | Medium | Astro, Solid's router and `clearAuthError` all write `history.state` | Escalated with 7; one router writes history under start mode |
| 9 | Medium | Missing Astro deps and files (`wrangler`, `@cloudflare/vite-plugin`, `wrangler.jsonc`, `.astro` type check); `tsconfig` leftovers; no `strictPort` in Astro | Astro parts gone. `tsconfig.json`'s `@solidjs/start/env` fixed in Task 5 Files; `strictPort` stays in `vite.config.ts`'s `server` block |
| 10 | Medium | Hard-coded lists of Astro apps go stale; `lefthook.yml` comments name `@solidjs/start`, `nitro` | Astro lists unaffected now. `lefthook.yml:110`, `:117` fixed in Task 5 Files |
| 11 | Medium | "Header link home → `/calendar`" does not exist: the header is hidden on `/` and Calendar is a `navigate()` button | Fixed: Task 5 Step 2 names the Calendar tab's `navigate()` call |
| 12 | Low | Route-test selectors cover six of ten routes | Fixed: Task 5 Step 1 names the four without and where to take theirs |
| 13 | Low | Static imports of all ten routes lose per-route code splitting | Fixed: each route `lazy()` (spec §Phase 2, Task 5 Files) |
| 14 | Low | Changeset for `@tools/e2e` missing | Fixed: Task 7 Step 2 names `@pulse/web` and `@tools/e2e` |
| 15 | Low | Unknown-path answer likely changes and nothing gates it | Fixed: recorded in Task 1 Step 7 on SolidStart, asserted in Task 5 Step 1 |
| 16 | Low | Stale references: `vitest.config.ts:62-63`, `README.md`, `.env.example` | Fixed: Task 5 Files |

Finding sources: plan 14, issue 2 (findings 4 and 11 came from #2712's Done when).
