---
title: Feature flags — GrowthBook (key-optional, fail-safe)
tags: [systems, cire, feature-flags, growthbook]
related:
  - "[[cire-organiser]]"
  - "[[cire-workerd]]"
last-reviewed: 2026-12-31
---
# Feature flags — GrowthBook

Flag + experiment evaluation for `cire/api`, via the shared
`@shared/feature-flags` package (used by every Workers backend). Chosen over an
all-in-one analytics-plus-flags tool so flags and analytics stay separate —
GrowthBook does flags/experiments only.

## Why GrowthBook on Workers

Flags evaluate **offline** at the edge. cire/api hands the GrowthBook SDK a
pre-fetched payload (`initSync`); the SDK does no I/O and needs no Node APIs, so
it runs cleanly in workerd. The only network is a cached fetch of the SDK payload,
and that fetch fails safe. A flag read never blocks a request on GrowthBook and
never throws.

## Design (mirrors `[[cire-auth]]`-era key-optional integrations)

- **Key-optional.** `GROWTHBOOK_CLIENT_KEY` unset ⇒ every flag reads its coded
  default from the `FLAGS` registry with zero network. This is the state before
  a GrowthBook account exists — the code ships and deploys inert and behaves
  exactly as it did before flags. Same pattern as `@shared/turnstile` and the
  maps-embed key.
- **Fail-safe ladder.** Fresh CDN fetch → last-good cached payload → registry
  default.
- **Two-layer cache.** Per-isolate in-memory memo + an OPTIONAL shared KV
  namespace (`KV_GB_PAYLOAD`). TTL 60s. KV absent ⇒ per-isolate cache only
  (still correct — just re-fetches once per cold isolate per TTL).
- **Stale while it refreshes.** Pass the request's `waitUntil`
  (`forRequest(attributes, { waitUntil })`) and a payload up to two TTLs old
  (120 s) answers at once while the refresh, and its KV write, run in the
  background under that `waitUntil`. An older payload, or no payload, is
  refreshed in line. Without a `waitUntil` a stale payload is always
  refreshed in line: leave it out where the flag guards a write.
- **Typed registry.** `FLAGS` (in `shared/feature-flags/src/index.ts`) is the
  single source of truth for which flags exist and their fail-safe defaults.
  Callers reference flags by a typed key — a typo is a compile error.

## Wiring in `cire/api`

The provider is built once per isolate in `src/index.ts` (from
`GROWTHBOOK_CLIENT_KEY` / `GROWTHBOOK_API_HOST` / optional `KV_GB_PAYLOAD`),
alongside the cached Elysia app, and **decorated** onto the request context as
`flags`. Any route handler evaluates a flag with:

```ts
async ({ flags, session }) => {
  const f = await flags.forRequest({ id: session.familyId });
  return f.isOn("cire.account-linking") ? renderLinking() : null;
};
```

`forRequest(attributes)` binds the request's targeting attributes (`id` is the
bucketing key for percentage rollouts). Evaluation itself is synchronous. In a
Worker, pass `{ waitUntil: getWaitUntil(request) }` (`cire/api/src/lib/execution-ctx.ts`)
as the second argument so a stale payload never holds the response. For
tests, `createStaticFlags({ "cire.account-linking": true })` builds a provider
with explicit values and no network.

## First gate — OSN account linking

`cire.account-linking` (default **off**) gates the whole guest "Link your
Musubi account" surface. It does **not** gate the household member step
("Who are you?", reply attribution, `member_required`, "Answered by"), which
every guest household gets whatever the flag says ([[cire-auth]]) — except in
a wedding listed in the `CIRE_MEMBER_STEP_EXCLUDED_WEDDING_IDS` secret, whose
households get the step only while linking is on for them: the flag on *and*
the ARC bridge configured, as `isAccountLinkingOn` reads it
([[production-deploy]]). cire-api evaluates it per household
(`flags.forRequest({ id: familyId })`) in these places:

- **The claim payload.** `POST /api/claim` and `GET /api/claim/session` report
  `accountLink: { enabled: false }` while the flag is off, and the guest site
  (`cire/invites` `PulseAccountLink`) draws no box. The check lives in
  `cire/api/src/lib/account-linking.ts`; it also needs an ARC resolver, and it
  never rejects — a flag provider that throws reads as off. The payload waits
  at most 250 ms for the flag (`ACCOUNT_LINK_FLAG_WAIT` in
  `cire/api/src/services/claim.ts`). The check passes the request's
  `waitUntil`, so an isolate with a recent payload answers at once; only an
  in-line fetch can run past 250 ms, which hides the box for that one response
  rather than holding the invite back. A slow or failing flag never hides the
  member step: the payload carries `member` either way, except for an excluded
  wedding, whose step rides the same answer as its box.
- **`POST /api/claim/member`** (`routes/claim.ts`) records the member whatever
  the flag says, and answers `accountLink: { enabled: false }` while it is
  off; for an excluded wedding with the flag off it answers 404. The same
  stale-ok read as the payload.
- **`POST /api/rsvp`** (`routes/rsvp.ts`) stamps the sender on every reply
  (none for an excluded wedding with the flag off), and sets
  `submitted_via_link` only while the flag is on. The same stale-ok read as
  the payload.
- **`POST /api/account/link`** (`routes/account-link.ts`) answers **503**
  ("disabled") while the flag is off, as defence in depth: a crafted request
  can't link. It passes no `waitUntil`, so it never acts on a stale payload.
- **`DELETE /api/account/link/:guestId`** reads it the same way: while it is
  off, every unlink but the linked account's own answers 403 `not_your_seat`,
  linked seat or not, with no call to osn-api.
- **`PUT` / `DELETE /api/plus-one/:guestId`** read it only for a wedding listed
  in the exclusion, to record no actor on the change while it is off.

Removing links does not read it. A guest's removal from the organiser portal
(`POST /api/organiser/account/guest-removal/preview` and
`DELETE /api/organiser/account/guest-links`, [[cire-auth#A guest removes their Cire data]])
an account deletion's erasure and the deletion of the profile that made a link
delete links made while the flag was on, and clear `submitted_via_link` on the
replies those seats sent, whatever the flag says now. So does a guest-list save
that removes a guest, for the replies that guest sent.

Turn the flag on in the GrowthBook dashboard (feature key `cire.account-linking`)
to reveal it. Add further flags to the registry + the dashboard as features land.

## Config

`wrangler.toml` carries `GROWTHBOOK_API_HOST` (top-level + `env.production`, both
pinned to `https://cdn.growthbook.io`), plus commented `GROWTHBOOK_CLIENT_KEY`
and `KV_GB_PAYLOAD` setup. Named envs do NOT inherit top-level `[vars]` /
`[[kv_namespaces]]`, so both are redeclared per-env.

## GrowthBook Cloud setup (one-time)

See `shared/feature-flags/README.md` for the full checklist. In short: create a
GrowthBook Cloud account (free Starter — unlimited flags + experiments, 3
seats), make an SDK connection, set `GROWTHBOOK_CLIENT_KEY` (secret or var),
optionally create the `KV_GB_PAYLOAD` namespace, redeploy. Flag changes take
effect within the cache TTL (~60s). No webhook required.

## Observability

The payload fetch is a plain `fetch`, which Cloudflare traces as a `fetch` span
on a Worker. Flag reads themselves emit no logs. See
`[[cire-workerd]]`.
