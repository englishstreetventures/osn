# @tools/stryker

## 0.0.15

### Patch Changes

- 46f6ff1: Move the dependencies to releases past their wait: Elysia 2.0.0-rc.13, UI SDK 0.1.0-beta.26, TypeScript 7.1.2, Astro 7.5.5, Vite 8.4.6, Wrangler 4.171.0 and the rest. The two Astro patches go, since their fix is released. Cire host setup links its own stylesheet before it opens. A dialog or menu that is removed while it closes tells its host nothing, and the command palette opens on its first row each time.

## 0.0.14

### Patch Changes

- 70d420e: Mutation runs can mutate a component's markup: Stryker's switches no longer make Solid create a memo where a part reads the prop.

## 0.0.13

### Patch Changes

- 951d5ec: `test:mutation --changed` takes a changed file whose name holds glob characters, as an Astro dynamic route does (`[key].json.ts`): the entry escapes them, so Stryker reads it as that one file and keeps the line range.

## 0.0.12

### Patch Changes

- 0157797: The mutation runner listens for a stop signal before it starts its child, so a signal sent at once still reaches the child.

## 0.0.11

### Patch Changes

- 17bd64c: A scrolling `SegmentedTabs` shows the start of a choice wider than its strip. `test:mutation` says how to mutate around a component's markup when a run on one fails.

## 0.0.10

### Patch Changes

- 14f7643: Mutation runs and end-to-end runs on a Mac wait for one turn shared by every worktree. A mutation run starts four test runners, three for `@cire/api`, and gives each mutant at least 30 seconds beyond its expected time, so a busy machine does not report mutants as killed by timing them out. A second stop signal within 15 seconds does not cut short the end-to-end suite's shutdown.

## 0.0.9

### Patch Changes

- faa7c57: Delete prose comments. What stays: directives, one-line `// WARNING:` and `// DEFER:` comments, TSDoc on exports and licence headers. The lab story test is now `tests/stories.dom.test.tsx` in the `unit-dom` project. No behaviour change.

## 0.0.8

### Patch Changes

- 7383fc6: Every `@cire/*` package and four `@tools/*` packages now have a `version` field and a `CHANGELOG.md`, rebuilt from the 869 changesets that sat unreleased in `.changeset/` because these packages had no version. `changeset version` now writes their changelogs and deletes their changesets.

## 0.0.7

### Patch Changes

- Tests only: one `rootMutateEntry` case that its neighbours already fail on is removed, checked by breaking the source and watching both fail.

## 0.0.6

### Patch Changes

- Mutation runs use Stryker 10.1.1. Its vitest runner joins a test's suite chain with `>` under Vitest 5, so the repository no longer patches it.

## 0.0.5

### Patch Changes

- Move to TypeScript 7.1 (`typescript@7.1.0-beta`). The cire Astro sites drop `astro check` and `@astrojs/check` and type-check with `tsc -p . --runExternalCode` and `@astrojs/ts-content-mapper`, which also checks the shared `@cire/ui` privacy notice that `astro check` never reached; `astro` moves to 7.4.2 and `@astrojs/cloudflare` to 14.4.2, the adapter release built for it; the Astro builds in CI and deploy jobs now run on Node 24, since astro 7.4 needs Node 22.23.4 or later. The tests that used TypeScript 6's compiler API use TypeScript 7.1's API, and Stryker runs without it.

## 0.0.4

### Patch Changes

- Type-check with Bun's built-in checker. Each package's `check` script is now `typecheck` and runs `bun check` in place of `tsc --noEmit`, with the test tsconfigs checked the same way. The Astro packages keep `astro check`. Cold `turbo typecheck` across the workspaces takes 15.8 s, down from 42.3 s with `tsc`, and a deliberate type error still fails with exit 1.

  Three test files are reformatted by `bun fmt`, which the repo now uses in place of oxfmt.

## 0.0.3

### Patch Changes

- The cire mutation sandbox skips `e2e-artifacts/`, so a mutation run no longer fails when the e2e suite is running alongside it.

## 0.0.2

### Patch Changes

- Name the GitHub organisation `englishstreetventures` in the `repository` URL and in the comments and tests that cite a repository or issue.

  Comments and tests that pointed at an issue in the private tracker now state the constraint without the reference.

## 0.0.1

### Patch Changes

- New workspace: the `test:mutation` command every cire package runs, built on Stricli, and the Stryker options the cire configs share.
