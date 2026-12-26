# Phase 6: a token audience per app

Status: outline

**Goal** — A token minted for one app is refused everywhere else.

**Spec** — `docs/superpowers/specs/2026-12-22-apps-per-profile-design.md` §Tokens. Part of #2778.

**Place in the order** — sixth, after phase 2 for the record. Phase 7 is the first client to ask for `pulse-access`.

## Scope

- osn-api: the `app` and `enable` fields on `POST /token`, the spec's answers in its order, the audience per app, and the three names in `RESERVED_OIDC_CLIENT_IDS`.
- osn-api: a migration settles `profile_apps` from `app_enrollments`, which Pulse's join and leave calls and the account deletion have gone on writing alone since phase 2: an account that joined gets a row for its main profile, and one that left has its row turned off. A row the person turned off in Musubi stays off. From then on join and leave write the main profile's `profile_apps` row in their own batch.
- zap-api accepts `zap-access` alone, cire-api `cire-access` alone. pulse-api accepts `pulse-access` and, until phase 7, `osn-access`.
- osn-api's own routes keep `osn-access`, now Musubi's.

## Files

`osn/api/src/routes/auth/tokens.ts`, `services/auth/tokens.ts`, `services/auth/constants.ts`; `pulse/api/src/lib/caller.ts`; `zap/api/src/routes/chats.ts`; `cire/api/src/middleware/osn-auth.ts`, `cire/api/src/app.ts` and `OSN_AUDIENCE` where it is set (`cire/api/wrangler.toml`, `cire/infra/src/declaration.ts`); `shared/openapi/osn.json`; `wiki/osn/identity-model.md`, `wiki/osn/sessions.md`, `wiki/osn/oidc-provider.md`.

## Global Constraints

- With no `app`, `/token` behaves as today, `osn-access` included.
- Every refusal comes before the cookie is rotated.
- A recovery or pending-deletion session never gets an app's token.
- No route accepts two audiences, but for pulse-api until phase 7.
- #2780's acting audiences are neither minted nor accepted here.
- No step reads a production database; each migration settles the rows itself (`AGENTS.md` §Standing rules, Production data).
- Public text never names or describes a tracker finding.
- `landmines-style/no-comments` runs at `error`. Never run `bun fmt` over a package, the repository or an existing wiki page. A mock of a client returns every field of its type.

## Prove

- Each row of the spec's `/token` table; a refused call leaves the cookie able to renew.
- A `pulse-access` token is refused by zap-api, cire-api and each family of osn-api's account routes, and an `osn-access` one by zap-api and cire-api.
- No OIDC client can hold a new audience as its id.
- `bun run --cwd osn/api test:tear` still passes.
