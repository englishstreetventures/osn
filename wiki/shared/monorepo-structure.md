---
title: Monorepo Structure
aliases:
  - workspace layout
  - directory structure
  - domain layout
tags:
  - architecture
  - monorepo
  - workspaces
status: current
related:
  - "[[backend-patterns]]"
  - "[[osn-and-musubi]]"
  - "[[component-library]]"
  - "[[osn-core]]"
  - "[[pulse]]"
  - "[[zap]]"
  - "[[social]]"
  - "[[osn-landing]]"
  - "[[cire]]"
  - "[[ai-worker]]"
  - "[[support]]"
packages:
  - "@osn/api"
  - "@osn/auth-ui"
  - "@osn/client"
  - "@osn/db"
  - "@shared/ui"
  - "@musubi/landing"
  - "@musubi/social"
  - "@musubi/infra"
  - "@musubi/ai"
  - "@musubi/support"
  - "@pulse/web"
  - "@pulse/api"
  - "@pulse/db"
  - "@pulse/landing"
  - "@pulse/infra"
  - "@zap/api"
  - "@zap/db"
  - "@zap/infra"
  - "@cire/api"
  - "@cire/db"
  - "@cire/landing"
  - "@cire/host"
  - "@cire/theme"
  - "@cire/vendor"
  - "@cire/invites"
  - "@cire/invite-designs"
  - "@cire/envelope"
  - "@cire/ui"
  - "@cire/waves"
  - "@cire/dietary"
  - "@cire/guest-email"
  - "@cire/places"
  - "@cire/build-tools"
  - "@cire/infra"
  - "@cire/billing"
  - "@shared/billing"
  - "@shared/billing-worker"
  - "@shared/color"
  - "@shared/coordination"
  - "@shared/crypto"
  - "@shared/db-utils"
  - "@shared/design-tokens"
  - "@shared/dev-urls"
  - "@shared/email"
  - "@shared/feature-flags"
  - "@shared/infra"
  - "@shared/legal"
  - "@shared/observability"
  - "@shared/openapi-tools"
  - "@shared/osn-auth-client"
  - "@shared/rate-limit"
  - "@shared/realtime"
  - "@shared/rp-auth"
  - "@shared/sortable"
  - "@shared/temporal"
  - "@shared/toast"
  - "@shared/turnstile"
  - "@shared/typescript-config"
  - "@tools/e2e"
  - "@tools/lab"
  - "@tools/local-ai"
  - "@tools/local-billing"
  - "@tools/local-support"
  - "@tools/local-stripe"
  - "@tools/merge-desk"
  - "@tools/metrics"
  - "@tools/oxlint-house"
  - "@tools/pr-metrics"
  - "@tools/stryker"
last-reviewed: 2026-12-31
---

# Monorepo Structure

The monorepo is organised by **domain**. Six top-level directories, six workspace-name prefixes, one prefix per directory — no mixing. A seventh, `tools/`, holds the local-only developer tooling under `@tools/*`.

## Directory-to-Prefix Mapping

| Dir | Prefix | What lives here |
|-----|--------|-----------------|
| `osn/` | `@osn/*` | OSN the system — auth, social graph, organisations, recommendations, SDK, DB, and the auth views paired with its named ceremonies |
| `musubi/` | `@musubi/*` | Musubi, our implementation — the identity/social app, its marketing site, the AI Worker and the support Worker |
| `pulse/` | `@pulse/*` | Events stack — client, events API (port 3001), DB |
| `zap/` | `@zap/*` | Messaging stack — API (port 3002), DB. App is planned |
| `cire/` | `@cire/*` | Wedding-invite stack — guest site, organiser portal, vendor portal, API, DB, theme validators, house components, marketing site |
| `shared/` | `@shared/*` | Cross-cutting utilities and the UI primitives, consumable by any stack |
| `tools/` | `@tools/*` | Local-only developer tooling — never shipped to a user |

## Full Directory Tree

```
osn/                   # OSN the system — headless, plus the views of its own ceremonies
  api/                 # @osn/api — Bun/Elysia identity server (port 4000): auth, graph, organisations, recommendations
  auth-ui/             # @osn/auth-ui — SolidJS views for OSN's ceremonies (<SignIn>, <Register>, <StepUpDialog>, <TotpView>, …), built on @shared/ui
  client/              # @osn/client — SDK: OsnAuthService, useAuth, graph/org/recommendation clients
  db/                  # @osn/db — Drizzle + SQLite (accounts, profiles, passkeys, sessions, graph, orgs, service accounts)
  ios/                 # Musubi iOS app target — thin; the code is in shared/swift/OSNShared
musubi/                # Musubi — our implementation of OSN
  social/              # @musubi/social — SolidJS web app for identity + graph management (port 1422; prod musubi.social)
  landing/             # @musubi/landing — Astro + Solid marketing site (port 4324)
  ai/                  # @musubi/ai — the Musubi AI Worker: finds who pays for a model call, holds and charges it; its D1 schema and migrations (dev only today)
  support/             # @musubi/support — the Musubi support Worker: the tickets of Cire and Musubi, the owner's inbox and its emails; its D1 schema and migrations (dev only today)
  infra/               # @musubi/infra — the Alchemy stack `musubi`: osn-api, its D1 and seed, the Musubi AI Worker and its D1, the Musubi support Worker and its D1, musubi social, musubi landing
pulse/
  web/                 # @pulse/web — Solid 2 app, @solidjs/vite-plugin start mode, client-rendered
    src/               #   SolidJS frontend
  api/                 # @pulse/api — Elysia + Eden events server (port 3001)
  db/                  # @pulse/db — Drizzle + SQLite (events, RSVPs)
  landing/             # @pulse/landing — Astro + Solid marketing site (port 4325); worker/ serves /api/geo beside its assets on dev
  infra/               # @pulse/infra — the Alchemy stack `pulse`: pulse landing (dev only today)
  ios/                 # Pulse iOS app target
zap/
  api/                 # @zap/api — Elysia messaging server (port 3002) — M0 scaffolded; M1+ in flight (see the `product:zap` issues)
  db/                  # @zap/db — Drizzle schema (chats, messages, group state)
  infra/               # @zap/infra — the Alchemy stack `zap`: zap-api and its D1 (dev only today)
                       # @zap/app — planned (SolidJS messaging client)
cire/
  invites/             # @cire/invites — Astro + SolidJS guest invite site (port 4321; prod invite.cireweddings.com)
  host/                # @cire/host — Astro + SolidJS organiser portal (port 4322; prod host.cireweddings.com)
  vendor/              # @cire/vendor — Astro + SolidJS vendor portal (port 4326; prod vendor.cireweddings.com)
  api/                 # @cire/api — Elysia on Cloudflare Workers (port 8787; prod api.cireweddings.com)
  db/                  # @cire/db — Drizzle schema + D1 migrations
  theme/               # @cire/theme — zero-dep shared theming validators (CSS-colour allow-list)
  ui/                  # @cire/ui — cire's house component layer on top of @shared/ui
  waves/               # @cire/waves — the two waves that open the invite builder's narrow preview: Gilded (ours) and Distortion (a Solid wrapper round Distortion Waves' core, vendored in `vendor/`, MIT)
  invite-designs/      # @cire/invite-designs — the invite design catalog: ids, names, free or premium (premium opens with Crimson)
  envelope/            # @cire/envelope — the envelope opening: its catalog (`.`, no DOM, read by cire-api; every envelope premium), the head boot script (`./boot`) and the Three.js scene and wax seal (`./scene`)
  dietary/             # @cire/dietary — the dietary-requirement vocabulary (`.`) and what a couple can send with a vendor enquiry (`./enquiry-details`), shared by cire-api, cire's sites and @cire/ui; no dependencies
  guest-email/         # @cire/guest-email — the one rule for a guest's email address and its consent wordings, shared by cire-api, the portal and the invite; no dependencies
  places/              # @cire/places — the countries a couple can be based in, by name, code and other names, and the currencies a wedding can use, each country with its own; `/cities`, the list of towns and its search, which only the portal reads; `/country-name`, a country's name alone, for the portal's first load; `/amount`, a currency's decimals and rounding, and `/gift-amount`, what a money gift can be and Stripe's figure for it; read by cire-api, both portals and the guest site; no dependencies
  build-tools/         # @cire/build-tools — build code for the Astro apps: the integration that points each build's `_headers` CSP at its own cire-api, and the Chrome origin-trial tokens the apps serve
  landing/             # @cire/landing — Astro + Solid marketing site for the apex (port 4323; prod cireweddings.com)
  billing/             # @cire/billing — Cire's billing Worker: the vendor plans, the catalogue and the entry that deploys @shared/billing-worker
  infra/               # @cire/infra — the Alchemy stack `cire`: cire-api with its D1, buckets and seeds, cire-invites, the billing Worker and its D1, the three cire sites
shared/
  billing/             # @shared/billing — code-defined plans, Stripe subscriptions and webhooks, feature access from D1, plan sync to Stripe
  billing-worker/      # @shared/billing-worker — the billing Worker a product deploys with its own catalogue: binding calls, webhook, cron, D1 schema and migrations
  color/               # @shared/color — OKLCH parsing / conversion / contrast maths, lifted out of @cire/theme so no @shared/* depends on a @cire/* one
  coordination/        # @shared/coordination — the CoordinationStore Durable Object (one object per key) and its typed client: osn-api's limiters, ceremonies and lockouts
  crypto/              # @shared/crypto — ARC tokens (S2S), recovery codes, RFC 6238 TOTP; Signal Protocol pending
  db-utils/            # @shared/db-utils — createDrizzleClient, makeDbLive, commitBatch, rowsChanged, the search helpers
  design-tokens/       # @shared/design-tokens — the ui-* contract every shared component reads, its scales, and the WCAG conformance harness
  dev-urls/            # @shared/dev-urls — the dev-env launcher: derives every sibling app's origin from this app's own PORTLESS_URL
  email/               # @shared/email — EmailService Tag: Resend / Cloudflare / Log / Noop transports
  feature-flags/       # @shared/feature-flags — key-optional, fail-safe GrowthBook flag client
  infra/               # @shared/infra — pinned Alchemy, the Worker and storage builders, the secret inventory, the dev host layout, the dev-hosts and plan-summary CLIs
  legal/               # @shared/legal — the operator identity every published legal page must state
  observability/       # @shared/observability — redacting logger, Workers trace mirror, Bun OTLP layer, metric helpers, Elysia plugin
  openapi-tools/       # @shared/openapi-tools — OpenAPI spec generation and normalisation (specs land in shared/openapi/)
  osn-auth-client/     # @shared/osn-auth-client — downstream access-JWT verification (JWKS cache, `extractClaims`)
  rate-limit/          # @shared/rate-limit — per-IP / per-user fixed-window limiter primitives, getClientIp trust policy
  realtime/            # @shared/realtime — invalidation signals over WebSocket: the per-topic Durable Object hub, publish/subscribe helpers, the browser client and useTopic
  rp-auth/             # @shared/rp-auth — browser half of an OSN relying party: the redirect sign-in flow and its cookie contract
  sortable/            # @shared/sortable — drag for SolidJS: re-order lists (pointer sensor, closestCenter, the whole keyboard / screen-reader path) and drop zones for moving an item between containers
  temporal/            # @shared/temporal — Temporal on every runtime: the runtime's own, else temporal-polyfill's side-effect-free build; writes no global
  toast/               # @shared/toast — SolidJS toasts themed through --toast-* custom properties
  turnstile/           # @shared/turnstile — key-optional, fail-closed Turnstile verifier
  typescript-config/   # @shared/typescript-config — base.json, node.json, solid.json
  ui/                  # @shared/ui — the SolidJS primitives (Button, Card, Modal, Field, Table, Input, Select, Orb, …) plus clsx(); vendor/ holds the orb's upstream drawing engine
  openapi/             # generated OpenAPI documents — not a workspace
  swift/               # OSNShared — the local SPM package the iOS targets depend on; not a workspace
  test-config/         # shared Vitest guard config — not a workspace
tools/                 # local-only developer tooling, never shipped
  e2e/                 # @tools/e2e — the end-to-end suite (`bun run test:e2e`)
  lab/                 # @tools/lab — component / three.js scratchpad (`bun run dev:lab`)
  local-ai/            # @tools/local-ai — the Musubi AI Worker run in workerd against a stand-in for Anthropic (`bun run dev:osn` or `dev:cire`, or alone: `bun run --cwd tools/local-ai start`), and its tests
  local-billing/       # @tools/local-billing — Cire's billing Worker run locally in workerd (`bun run dev:cire`, or alone: `bun run --cwd tools/local-billing start`)
  local-support/       # @tools/local-support — the Musubi support Worker run in workerd with stand-ins for Cloudflare Access and email (`bun run dev:osn` or `dev:cire`, or alone: `bun run --cwd tools/local-support start`), and its tests
  local-stripe/        # @tools/local-stripe — an in-process Stripe that answers the billing Worker's calls
  merge-desk/          # @tools/merge-desk — the merge desk: cleans up after a merge, answers red CI and keeps the line of pull requests ([[agent-tooling#The merge desk]])
  metrics/             # @tools/metrics — session-metrics dashboard over .claude/metrics
  pr-metrics/          # @tools/pr-metrics — the session-performance cards themselves
  oxlint/house/        # @tools/oxlint-house — this repo's own lint rules (oxlint/anti-slop beside it is a vendored upstream copy)
  stryker/             # @tools/stryker — runs Stryker mutation testing for a cire package (`test:mutation`)
  bend/                # not a workspace — the Bend toolchain every law set shares: the pins (bend.env for Bend, lean.env for the Lean that builds its BendTT kernel), their installers, the proof kit and bend.sh; the law sets live in <workspace>/laws/<topic>/ (osn/api/laws/account-deletion/, cire/api/laws/account-deletion/)
```

## Where to find things

| Question | Answer |
|---|---|
| Where does the OSN binary live? | `osn/api` — `@osn/api` is the only OSN runtime. There is no separate `@osn/core` library. |
| Where do auth route factories live? | `osn/api/src/routes/auth/` — `createAuthRoutes(config, dbLayer?)` composes per-domain route groups from `index.ts`. |
| Where do ARC token primitives live? | `@shared/crypto` (`shared/crypto/src/arc.ts`). |
| Where do shared auth UI components live? | `@osn/auth-ui/*` — the views for OSN's named ceremonies. Consumed by `@musubi/social` today. |
| Where do the UI primitives live? | `@shared/ui` — `@shared/ui/ui/<name>` for components, `@shared/ui/lib/utils` for `clsx()`. See [[component-library]]. |
| Where do Pulse → OSN calls go? | Through `pulse/api/src/services/graphBridge.ts` — see [[s2s-patterns]]. |

## Cross-package Dependencies

The dependency flow is strictly directional:

- `shared/*` packages depend on other `shared/*` packages and on no product package, with one exception: `@shared/crypto`'s ARC verifier reads osn-db's service-account tables through `@osn/db`
- `osn/*` packages depend on `shared/*` but never on `musubi/*`, `pulse/*`, `zap/*` or `cire/*`
- `musubi/*` packages depend on `osn/*` and `shared/*` — Musubi is a consumer of OSN, never the reverse
- `pulse/*` packages may depend on `osn/*` and `shared/*`: `pulse/api` calls osn-api over HTTP (`graphBridge`, `lib/osn-bridge.ts`) and imports one OSN module, the display-name rule `@osn/db/display-name` ([[s2s-patterns]])
- `zap/*` packages may depend on `osn/*` (for identity verification) and `shared/*`
- `cire/*` packages depend on `shared/*` and on other `cire/*` packages, but never on `pulse/*` or `zap/*`
- `zap/*` never depends on `pulse/*`; `pulse/api` depends on `@zap/db` to provision event chats (`services/zapBridge.ts`)

Cross-domain access (e.g. Pulse reading OSN's social graph) goes through a bridge module — see [[s2s-patterns]].

## Native apps (iOS)

Platform priority is iOS, then web, then Android (deferred). The iOS apps are Swift:

- **One local SPM package**, `shared/swift/OSNShared`, with four library products — `OSNKit`, `OSNAuth`, `OSNUI`, `OSNTesting`. Consumers depend on `.product(name: "OSNKit", package: "OSNShared")`.
- **App targets are thin.** All code lives in the package. Each `*.xcodeproj` is generated by XcodeGen from a committed `project.yml` and is gitignored.
- **Every target must compile against the macOS SDK too.** SPM sets `platforms:` per package, not per target, and `swift test` builds every target on the host, so a bare `import UIKit` anywhere in `OSNShared` fails CI. SwiftUI and Liquid Glass exist on macOS 26; code that genuinely needs UIKit goes behind `#if canImport(UIKit)` or into the app target.

## Tech Stack

Bun, TypeScript, Elysia, Effect v4 (backend only), Drizzle, SQLite locally and Cloudflare D1 in the deployed tiers (a Supabase Postgres migration is deferred — an open decision issue in `englishstreetventures/osn`), Eden+REST, WebSockets, Signal Protocol (planned), SolidJS, Astro, Turborepo, oxlint, Bun's formatter (`bun fmt`), `bun test` and Vitest, with @effect/vitest.

## Source Files

- [package.json](../../package.json) — root workspace configuration
