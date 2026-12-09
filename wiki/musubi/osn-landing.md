---
title: Musubi Landing
aliases:
  - OSN Landing
description: Marketing site for Musubi — static Astro brochure emphasising user-owned connections and the opt-in app ecosystem
tags: [app, marketing]
status: active
packages:
  - "@musubi/landing"
related:
  - "[[osn-core]]"
  - "[[social]]"
  - "[[pulse-landing]]"
  - "[[cire-landing]]"
last-reviewed: 2026-12-09
---

# Musubi Landing

`@musubi/landing` (`musubi/landing`, dev port **4324**) is the **marketing site** for
Musubi — the page that explains the platform thesis (you own your identity and your
social graph; apps opt in and out around it) and points visitors at the Musubi
app (`@musubi/social`). It is a pure brochure: no sign-in, no first-party
API calls.

## Stack

Same stack as [[cire-landing]]: **static Astro + SolidJS islands + Tailwind v4**
(`output: "static"`, no Cloudflare adapter). The signature visuals use plain
canvas + `requestAnimationFrame`, with no animation library. Builds to plain
HTML (`astro build`), which a Worker serves from its static assets.

## Deployment

On production the musubi stack deploys it as the `musubi-landing` Worker on
`https://www.musubi.social`, built in `production-release.yml`'s `sites` job with
`SITE=https://www.musubi.social` and `PUBLIC_APP_URL=https://musubi.social`. Its
Deployment record comes from the `record-musubi-landing` job, in the
`production-records` Environment ([[infrastructure-as-code#Production sites]]). On dev
the musubi stack in `deploy.yml` deploys it as `musubi-landing-dev`
([[infrastructure-as-code#Sites]]). The `osn-landing` Pages project still serves an old
preview build at `osn-landing.pages.dev`; no workflow deploys it, and the owner deletes
it with the other Pages projects.

- Fonts: **Space Grotesk** (display) + **Inter** (body), loaded with the same
  preload + `noscript` strategy as `cire/landing`.
- Tokens: a dark-grey oklch palette in `src/styles/global.css` (`@theme`) with a
  calm blue/indigo accent (`--color-accent`) and a cyan secondary
  (`--color-accent-2`), plus a reusable `.dot-grid` background utility for the
  dotted motif.
- Shared primitives ported from `cire/landing`: the `[data-reveal]`
  scroll-reveal utility + its `IntersectionObserver` bootstrap in
  `BaseLayout.astro`, and the reduced-motion global opt-out.

## Visual identity — dotted / network motif

Two self-contained Solid islands carry the "your social graph" idea:

- **`ConstellationCanvas.tsx`** (`client:load`, mounted in `BaseLayout` behind
  every page, like cire's `VineCanvas`) — an animated field of dots with thin
  links drawn between near neighbours, a picture of a social graph. The layer is
  **`position: fixed` and the canvas is sized to the viewport** (not the full
  document), so the backing store stays a few MB no matter how long the page is;
  it sits at `z-index:-1`, low opacity, `pointer-events:none`. Node count is
  capped by viewport area; the rAF loop pauses on `visibilitychange` and is
  cleaned up in `onCleanup`.
- **`ConnectionsHero.tsx`** (`client:load`, full-screen `min-h-[100svh]`) — the
  hero. A small person-graph whose edges draw in sequentially on mount, around an
  ownership-themed headline + two CTAs ("Get started" → app, "Explore the
  ecosystem" → `#apps`).

Both honour `prefers-reduced-motion` (render a still final state, no animation
loop) and stop cleanly when no 2-D context exists (so they render statically
under jsdom / SSR). No `console.*` anywhere (observability rule).

> Implementation note: the canvas draw/resize/render closures are written as
> arrow `const`s (not hoisted `function` declarations) so TypeScript keeps the
> non-null narrowing of the 2-D context past the `if (!ctx) return` guard.

## Page structure (`src/pages/index.astro`)

1. **Connections hero** — signature graph animation + headline + CTAs.
2. **Promise** — the thesis: decouple the social graph from apps; you own
   identity + relationships.
3. **Features** — benefits, grounded in real OSN capabilities: own your graph
   (connections, close friends, block-once-applies-everywhere), one identity →
   many profiles, apps opt-in/out, privacy by design (E2E messaging, granular
   visibility, hidden attendance), passwordless + secure (passkey-only login,
   recovery codes, per-device sessions), data transparency. See [[osn-core]],
   [[social]], [[passkey-primary]].
4. **Apps** (`id="apps"`) — the ecosystem: [[pulse]], [[zap]], [[cire]], each an
   independent opt-in.
5. **Principles** — modularity, data transparency, privacy by design, open
   standards (OIDC, self-hosting planned).
6. **FAQ** — native `<details>` accordion, works with zero JS.
7. **Final CTA + footer** — repeats the primary CTA; `SiteFooter.astro` carries
   `/privacy` + `/terms`, published notices that take the operator's details
   from `@shared/legal` ([[gdpr]], item 4).

## Configuration

`src/lib/site.ts` is the single source of truth for external targets + metadata
(`SITE_NAME`, tagline, description, anchors). CTA targets are build-time env:

| Var | Purpose | Dev default |
|---|---|---|
| `PUBLIC_APP_URL` | Primary CTA → the Musubi app (`@musubi/social`); production `https://musubi.social` | `http://localhost:1422` |
| `SITE` | Canonical origin for SEO meta; production `https://www.musubi.social` | config default |

`public/_headers` ships a tight CSP: no external image host (`img-src 'self'
data:`), `font-src 'self'` with no Google origin in `style-src` or `font-src`,
since `astro.config.mjs` self-hosts the faces at build time, so no visitor's IP
reaches Google and no font subprocessor needs naming; and an immutable cache on
`/_astro/*`.

## Tests

`tests/self-hosted-fonts.test.ts` asserts that no layout and no CSP reaches `fonts.googleapis.com` or `fonts.gstatic.com`; a re-added font `<link>` renders fine in dev and only leaks every visitor's IP to Google. The hero has no component test: it is static copy over a canvas animation, and a render check of its headline catches no bug. Run with `bun run --cwd musubi/landing test:run`.

## Deferred

- **Marketing depth** — pricing, deeper feature pages, SEO/blog content.
