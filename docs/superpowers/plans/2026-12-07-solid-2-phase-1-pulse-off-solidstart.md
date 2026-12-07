# Phase 1 — `pulse/web` off SolidStart, onto Astro Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `pulse/web` runs as an Astro app (server output, Cloudflare adapter) whose ten routes are Astro pages, each with one client-only Solid root island, with no `@solidjs/start` or `nitro`, still on Solid 1.

**Architecture:** Copy `cire/invites`' Astro setup (`astro.config.mjs`: `output: "server"`, `@astrojs/cloudflare`, `@astrojs/solid-js`). A shared `PulseRoot` island wraps today's `Layout` and providers around one route component; each page in `src/pages/` renders it `client:only="solid-js"`. `<ClientRouter />` in the shared Astro layout keeps navigation smooth. Route components stay where they are.

**Tech Stack:** Astro 7.4.12, `@astrojs/solid-js` 7.1.6, `@astrojs/cloudflare` 14.4.9 (the versions `cire/invites` pins), Solid 1.9, Tailwind v4.

**Spec:** `docs/superpowers/specs/2026-12-07-solid-2-ui-sdk-design.md` (§Phase 1) — issue #2712

## Global Constraints

- Solid stays at `^1.9.18`; no Solid 2 package enters this phase.
- Every island is `client:only="solid-js"`: pages behave as today (client-rendered). Server rendering is #2059's later work; keep the `ssr: false` reason from `pulse/web/vite.config.ts` as a comment beside the islands.
- Dev server keeps `devPort(1420)` with `strictPort`, and portless `dev:app`.
- No visual, copy or behaviour change on any route; `useParams()` keys stay `id`, `orgHandle`, `venueHandle`.
- No infra change (`pulse/infra` deploys only `pulse/landing`).
- Repo rules from `AGENTS.md`: changeset for `@pulse/web`, `bun add --cwd`, tests under `tests/`; type-check `.astro` files as `wiki/shared/frontend-patterns.md` §Type-checking `.astro` files says.

## Review Focus

1. A deep link (`/events/abc`, `/venues/org/venue`) loaded cold renders that page with its params — E2E in Step 2.
2. An unknown path answers what SolidStart answered (check today's behaviour first and keep it; an Astro `404.astro` page if that is it).
3. Auth state survives moving between pages under `<ClientRouter />` (the `AuthProvider` re-mounts per page; the session must come back from its store without a sign-in prompt).
4. Onboarding gate still redirects a new user to `/welcome` from any page.
5. In-app links that used `@solidjs/router`'s `<A>`/`useNavigate` still work across page boundaries (they become full Astro navigations).

---

### Task 1: Astro shell for all ten routes

**Files:**
- Create: `pulse/web/astro.config.mjs`, `pulse/web/src/layouts/PulseLayout.astro` (html shell, `<ClientRouter />`, `app.css`), `pulse/web/src/PulseRoot.tsx`, one page per route under `pulse/web/src/pages/` (`index.astro`, `calendar.astro`, `close-friends.astro`, `events/[id].astro`, `privacy.astro`, `series/[id].astro`, `settings.astro`, `terms.astro`, `venues/[orgHandle]/[venueHandle].astro`, `welcome.astro`), `tools/e2e/tests/flows/pulse-routes.flow.ts`
- Modify: `pulse/web/src/app.tsx` (export `Layout` for `PulseRoot`; drop `FileRoutes`), `pulse/web/package.json`, `pulse/web/tsconfig.json`, `pulse/web/vitest.config.ts` if it imports the old Vite config
- Delete: `pulse/web/src/entry-client.tsx`, `pulse/web/src/entry-server.tsx`, `pulse/web/vite.config.ts` (its settings move into `astro.config.mjs`)

**Interfaces:**
- Produces: `PulseRoot(props: { route: RouteName; params: Record<string, string>; url: string }): JSX.Element` in `src/PulseRoot.tsx`, where `RouteName` is the union of the ten route file names. It renders `AuthProvider` → `Router` (`url` set so `useParams`/`useLocation` keep working) → `Layout` → the route component.

- [ ] **Step 1: Record today's behaviour** — on `main`, run `pulse/web` dev and note what an unknown path renders and how `/events/abc` loads; write both into `NEW-FEAT.md`.
- [ ] **Step 2: Write the failing E2E flow** `pulse-routes.flow.ts`: for each of the ten paths (params `abc`, `org`, `venue`), load it cold and assert the page's own landmark renders (reuse the selectors in `pulse/web/tests/routes/*.test.tsx`); navigate home → `/calendar` through the header link and assert the signed-in state persists; save a trace and one screenshot per route. Run it against the new stack — FAIL (no Astro app yet). Check `lsof -nP -iTCP:4000 -sTCP:LISTEN` first.
- [ ] **Step 3: Astro config** — copy `cire/invites/astro.config.mjs`'s adapter and Solid setup; add `@tailwindcss/vite`; server port as Global Constraints; remove `@solidjs/start` and `nitro`, add `astro`, `@astrojs/solid-js`, `@astrojs/cloudflare` at `cire/invites`' versions with `bun add --cwd pulse/web`.
- [ ] **Step 4: PulseRoot, layout and pages** — implement per Interfaces; each page passes `Astro.params` and `Astro.url.pathname`.
- [ ] **Step 5: Wire the E2E stack** — update `tools/e2e/src/stack.ts`/`launcher.ts` where they start `pulse/web` with Vite, so they start Astro.
- [ ] **Step 6: Run gates** — the flow passes; `bun run --cwd pulse/web test:run`, `test:browser`, `typecheck`, `build`; `bun run lint`, `bun run fmt`.
- [ ] **Step 7: Docs and changeset** — `write-wiki` first; update every page `grep -rln "SolidStart\|@solidjs/start\|pulse/web" wiki/` lists that describes Pulse web's framework; comment on #2059 and #2084 that `pulse/web` is now Astro with client-only islands and server rendering is per page from here; `bun run changeset` for `@pulse/web` (minor).
- [ ] **Step 8: Commit** — `Pulse web: move off SolidStart onto Astro with Solid islands`.
