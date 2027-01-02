# @musubi/ai

## 0.2.4

### Patch Changes

- 46f6ff1: Move the dependencies to releases past their wait: Elysia 2.0.0-rc.13, UI SDK 0.1.0-beta.26, TypeScript 7.1.2, Astro 7.5.5, Vite 8.4.6, Wrangler 4.171.0 and the rest. The two Astro patches go, since their fix is released. Cire host setup links its own stylesheet before it opens. A dialog or menu that is removed while it closes tells its host nothing, and the command palette opens on its first row each time.
- Updated dependencies [46f6ff1]
  - @shared/db-utils@0.16.6
  - @shared/observability@0.30.11

## 0.2.3

### Patch Changes

- Updated dependencies [2abc668]
  - @shared/observability@0.30.10

## 0.2.2

### Patch Changes

- Updated dependencies [278f799]
  - @shared/temporal@0.4.0
  - @shared/db-utils@0.16.5
  - @shared/observability@0.30.9
  - @shared/rate-limit@0.4.8

## 0.2.1

### Patch Changes

- Updated dependencies [7ea04fa]
  - @shared/db-utils@0.16.4

## 0.2.0

### Minor Changes

- 55103a1: cire-api is bound to the Musubi AI Worker on dev. It can run a feature through it, ends what a host lends a wedding when their seat goes, and has a purged wedding forgotten, from a queue it sends until the Worker answers: 200 rows a call and at most 1,000 a daily run. `CireAi.endAccess` ends up to 200 loans and forgets up to 200 weddings in one call, in place of `endLoans` and `forgetGroup`. An operator's route, on dev and local alone, sends one probe. A host's removal of their Cire data takes at most 6 owner seats a call, always whole weddings, and answers `not_finished` until the rest are gone. An account's erasure takes at most two owned weddings a call where the Worker is expected, and three elsewhere.
- 55103a1: osn-api uses the Musubi AI Worker on dev, where its flag is now on. osn-api keeps a random wallet id for each account that opens one, adds the person's Musubi AI data to their export (2,000 calls a page, at most 40,000), and tells the Worker to forget every deleted wallet and profile, from a queue it sends until the Worker answers. An operator's route, on dev and local alone, opens a wallet and approves Cire to spend from it, and `musubi/ai/scripts/dev-ledger.ts` adds credits to it and reads what a call cost. The sweep of rotated sessions deletes at most 8 chunks a run where no limit is set, as on dev.

## 0.1.1

### Patch Changes

- Updated dependencies [a8ad9e8]
  - @shared/observability@0.30.9

## 0.1.0

### Minor Changes

- 9081f85: The Musubi AI Worker makes our products' AI model calls. It finds who pays for a call, holds the most the call can cost, asks Claude once and charges the real cost, within a cap for the day and limits on free use. It deploys to dev alone, with AI off, and no product calls it yet. osn-api checks its health at `GET /health/ai` and has it clear old ids in the six-hourly run.

### Patch Changes

- Updated dependencies [9081f85]
  - @shared/observability@0.30.8
