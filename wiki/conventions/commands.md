---
title: CLI Commands Reference
description: Full reference for all CLI commands used in the OSN monorepo
tags: [convention, reference]
related:
  - "[[contributing]]"
  - "[[testing-patterns]]"
  - "[[devloop-urls]]"
  - "[[support]]"
last-reviewed: 2026-12-31
---

# CLI Commands Reference

## Development

```bash
bun run dev              # Start all dev servers (turbo)
bun run build            # Build all packages (turbo)
bun run typecheck        # Type-check all packages (turbo: bun check, with the .astro mapper in Astro sites)
```

Dev servers answer on named HTTPS hosts, not ports — `https://id.musubi.localhost`, `https://host.cire.localhost` — and each worktree gets its own stack. `bun run --cwd tools/local-ai start` runs the Musubi AI Worker alone, with a stand-in for the model, on port 8791 ([[ai-worker#Running it locally]]), and `bun run --cwd tools/local-support start` runs the Musubi support Worker, its inbox included, on port 8792 ([[support#Running it locally]]). The names, the one-time `portless proxy start`, and the `PORTLESS=0` fallback are in [[devloop-urls]].

## Testing

```bash
bun run test                              # Run all tests (turbo, skips packages without test script)

# Package-specific (run once)
bun run --cwd pulse/api test:run          # Pulse API tests
bun run --cwd osn/api test:run            # OSN API (auth + graph + orgs) tests
bun run --cwd osn/client test:run         # OSN Client SDK tests
bun run --cwd osn/auth-ui test:run        # OSN auth views (SignIn, Register, StepUpDialog, …)
bun run --cwd shared/ui test:run          # Shared UI primitives — the unit project only
bun run --cwd pulse/db test:run           # Pulse DB schema tests
bun run --cwd cire/api test               # instead of test:run where there is none

# Watch mode
bun run --cwd osn/api test                # a Vitest package: its `test` script watches in a terminal
bun run --cwd pulse/db test --watch       # a `bun test` package: ask for it

# The real-Chromium tier, per package
bun run --cwd shared/ui test:browser      # Modal, form and data primitives under real CSS

# The end-to-end suite: boots the stack on fixed ports, writes e2e-artifacts/
bun run test:e2e
bun run test:e2e:repro                    # twice; fails unless results.json matches byte for byte
bun run test:e2e:stripe                   # one flow against a Stripe sandbox; needs its key and account
bun run test:e2e:perf                     # times the Guests views on a production build; gates locally
```

The root `test`, `test:d1`, `test:browser` and `test:scripts`, the end-to-end suite and mutation runs wait for their turn on the owner's Mac, so run them in the background: [[agent-tooling#The heavy test queue]]. When package runs from other sessions keep the machine busy all the same, use `bash scripts/heavy.sh bunx turbo test --continue --concurrency=2`: several suites boot Miniflare or a DOM, and at Turbo's default of ten tasks at once they pass their time limits. Run a package that still fails on its own before you read the failure as a defect.

_Measured 2026-12-23 — one tree, 70 tasks: ten at once at a load average of 108, 9 failed; two at once at about 25, one failed, and it passed alone._

The E2E suite refuses to start while anything holds its ports, so stop `bun run dev` first. What it boots and how to read its artifact: [[testing-patterns#The end-to-end suite]]; what the Stripe run needs: [[testing-patterns#A gift against Stripe's test mode]]; the timing run: [[testing-patterns#Timing the Guests views]].

`@shared/ui` splits its suite into a `unit` project and a `browser` one, so
`test` and `test:run` there cover the unit project alone and `test:browser` is a
separate script. `@osn/auth-ui` has a single config and no `test:browser`.

Some packages run their unit tests with `bun test` and the rest with Vitest: [[testing-patterns#Which runner]]. When you call Vitest yourself, use `bunx --no-install --bun vitest`, in a package that lists `vitest`, instead of plain `vitest`: the `--bun` flag is required for `bun:sqlite` module access. A package's own `test` and `test:run` scripts already carry the flags its tests need — most of those that run Vitest say `bunx --bun vitest`, and the few whose tests never load `bun:sqlite` call plain `vitest` — so prefer those scripts. The one exception is a mutation run (`test:mutation`, cire only): Stryker starts Vitest under Node itself — [[testing-patterns#Mutation testing]].

## Code Quality

```bash
bun run lint             # Run oxlint across the monorepo
bun run fmt              # Format code with bun fmt
bun run fmt:check        # Check formatting (used in CI)
bun scripts/check-wikilinks.ts  # Every wikilink in wiki/ resolves; exit 1 lists the ones that do not
```

To format some files by hand, pass source files only (`bunx --bun oxfmt musubi/social/src`). Never pass a folder that holds Markdown, JSON or CSS, `wiki/` above all: `bun run fmt` leaves those out with a glob, and a direct `oxfmt` rewrites every one.

Pre-commit hooks (via lefthook) automatically run oxlint + bun fmt on staged files, and an advisory secret scan (`scripts/secret-scan.sh staged`). Pre-push hooks run the type checker.

`scripts/check-wikilinks.ts` resolves links as Obsidian does, with the vault root at `wiki/`, matching the file name without regard to case. A link to a gitignored page counts as broken: it resolves on one machine and nowhere else. It skips code blocks, because a TOML array header such as `[[env.production.d1_databases]]` has a wikilink's shape.

## Database

Run these from the relevant package directory:

```bash
bun run db:generate --name <snake_case>  # Write the next migration (osn, pulse, zap, cire, musubi/ai, musubi/support)
bun run db:migrate --name <snake_case>   # The same, in osn, pulse and zap
bun run db:push          # Push schema changes to the local database
bun run db:studio        # Open Drizzle Studio (visual DB browser)

# Example: open Drizzle Studio for Pulse DB
bun run --cwd pulse/db db:studio
```

### Migrations

A migration is one file, `<migrations dir>/<YYYYMMDDHHMMSS>_<name>.sql`,
stamped in UTC, with no journal or snapshot beside it, so two pull requests that
each add one never conflict. `db:generate` (`scripts/db-generate.ts`) writes it:
it diffs the working tree's schema against `HEAD`'s, so commit one migration
before generating the next. It never guesses a rename (exit 2, then pass
`--hints`), refuses a copy-and-swap table rebuild, and takes `--custom` for a
hand-written one. Never run `drizzle-kit generate` or `drizzle-kit up` in a db
package: the first writes files wrangler never applies, the second renames
migrations every deployed database has already run.

`db-generate.ts` forces `NOT NULL` onto a primary key that is not an integer. It refuses a table rebuild because D1 enforces foreign keys, so dropping a parent table cascades into its children. A deployed database records each migration it applied by file name and never reads that file again: an edited file never runs again, and a renamed one runs a second time. So a merged migration is never edited, renamed or deleted. The `migrations:rewrite` label lifts those refusals in `scripts/guard-migration-history.ts`, but not the one for an empty file, nor those that keep cire's long-lived chain (`cire/db/migrations-archive/long-lived/`), which dev's and production's ledgers hold by name and hash. No `.sql` file there is edited, deleted or renamed, and the label lets one in only as a move out of `cire/db/migrations/` under the same name, byte for byte and mode 100644: a squash (`cire/db/README.md`). Nor, label or not, is a `.sql` file in `cire/db/migrations/`, other than the baseline `0001_initial.sql`, deleted or renamed unless the long-lived chain holds it under the same name.

CI proves the result. The lockstep tests replay each chain against its schema;
`scripts/check-migration-orders.ts` replays a pull request's new files in the
two orders a database can meet them, and refuses a new cire, osn, zap, billing, Musubi AI or Musubi support file
that sorts before a file already on `main`: Alchemy migrates those databases
and from `2.0.0-beta.86` refuses a migration that sorts before one it applied. The fix is to rename
the new file to the current UTC time, keeping the rest of its name; `scripts/guard-migration-history.ts`
(the `Migration history` check) refuses an edited, renamed, deleted or empty
migration. That check runs `main`'s copy of the guard, so a pull request's own
edits to it apply only once it merges. The merge queue runs the first two on
every group, so two migrations that each pass alone but clash together never
both land. That holds only while the `main` ruleset has the merge queue on
and requires `CI`,
`Require changeset` and `Migration history`; without the queue, each pull
request is checked against `main` alone. A pull
request ejected from the queue for a clash regenerates its migration on top of
the new `main`. The details, written for cire but true of every database:
[[cire-development#Adding a column]] and `cire/db/README.md`.

Retiring a column the serving Worker names takes two releases there too. In osn
the first takes it out of `osn/db/src/schema/index.ts` and lists it in
`UNDECLARED_COLUMNS` in `osn/db/tests/ddl-lockstep.test.ts`. Osn has no
`setup.ts`: its test databases are built from the schema, so they lack the
column, and a test that needs the shape production holds adds it back.
`sessions.ip_hash` is the example; englishstreetventures/osn#2431 drops it.

## Versioning

```bash
bun run changeset        # Create a new changeset (required for every PR)
```

**Important notes:**

- Every PR must include a changeset -- CI will fail without one
- Changeset packages must use the workspace `name` field exactly (e.g. `"@pulse/web"`, not `"pulse"`)
- `bun run version` runs automatically on merge to main -- do not run manually
- The Changeset Check workflow runs `bunx changeset status` to catch typos before merge

## Maintenance

```bash
bun run clean            # git clean -fdX (remove ignored files); people only, the guard refuses it to agents
bun run reset            # clean + reinstall all dependencies
```

## Workspace Installs

Use `--cwd` (not `--filter`) for workspace-scoped installs:

```bash
bun add solid-js --cwd musubi/landing
bun add drizzle-orm --cwd pulse/db
bun add <package> --cwd <workspace-path>
```

## Related

- [[contributing]] -- PR workflow and conventions
- [[testing-patterns]] -- test patterns and examples
