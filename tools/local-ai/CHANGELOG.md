# @tools/local-ai

## 0.2.8

### Patch Changes

- 46f6ff1: Move the dependencies to releases past their wait: Elysia 2.0.0-rc.13, UI SDK 0.1.0-beta.26, TypeScript 7.1.2, Astro 7.5.5, Vite 8.4.6, Wrangler 4.171.0 and the rest. The two Astro patches go, since their fix is released. Cire host setup links its own stylesheet before it opens. A dialog or menu that is removed while it closes tells its host nothing, and the command palette opens on its first row each time.
- Updated dependencies [46f6ff1]
  - @musubi/ai@0.2.4
  - @musubi/infra@0.14.2

## 0.2.7

### Patch Changes

- @musubi/infra@0.14.1

## 0.2.6

### Patch Changes

- f3a09a5: cire-api serves support requests from hosts and vendors under `/api/support`, over a service binding to the Musubi support Worker. The routes are closed unless `SUPPORT_OPEN` is `"true"`, which no deployed tier sets. On dev, a deleted account or profile, a removal of someone's Cire data and a purged wedding are queued in `support_forgets`, in osn-api's and cire's databases, until the Worker has twice confirmed that it forgot them. An account export holds the person's support tickets there. Production binds no support Worker, queues nothing for one and exports nothing from one. The Worker's `open` for Cire takes `begunAt`, and its `forgetPeople` a time for each person. `dev:cire` and `dev:osn` start the Worker locally.
- Updated dependencies [f3a09a5]
  - @musubi/infra@0.14.0

## 0.2.5

### Patch Changes

- Updated dependencies [2abc668]
  - @musubi/infra@0.13.5
  - @musubi/ai@0.2.3

## 0.2.4

### Patch Changes

- @musubi/infra@0.13.4

## 0.2.3

### Patch Changes

- @musubi/infra@0.13.3

## 0.2.2

### Patch Changes

- @musubi/ai@0.2.2
  - @musubi/infra@0.13.2

## 0.2.1

### Patch Changes

- @musubi/ai@0.2.1
  - @musubi/infra@0.13.1

## 0.2.0

### Minor Changes

- 55103a1: cire-api is bound to the Musubi AI Worker on dev. It can run a feature through it, ends what a host lends a wedding when their seat goes, and has a purged wedding forgotten, from a queue it sends until the Worker answers: 200 rows a call and at most 1,000 a daily run. `CireAi.endAccess` ends up to 200 loans and forgets up to 200 weddings in one call, in place of `endLoans` and `forgetGroup`. An operator's route, on dev and local alone, sends one probe. A host's removal of their Cire data takes at most 6 owner seats a call, always whole weddings, and answers `not_finished` until the rest are gone. An account's erasure takes at most two owned weddings a call where the Worker is expected, and three elsewhere.
- 55103a1: `bun run dev:osn` and `bun run dev:cire` start a local Musubi AI Worker on `https://ai.musubi.localhost`, with a stand-in for the model, and `dev-env` names it to osn-api and cire-api in `AI_HTTP_URL`. `bun run --cwd tools/local-ai start` runs it alone, on port 8791.

### Patch Changes

- Updated dependencies [55103a1]
- Updated dependencies [55103a1]
  - @musubi/ai@0.2.0
  - @musubi/infra@0.13.0

## 0.1.2

### Patch Changes

- Updated dependencies [6c73a1d]
  - @musubi/infra@0.12.20

## 0.1.1

### Patch Changes

- Updated dependencies [a8ad9e8]
  - @musubi/infra@0.12.19
  - @musubi/ai@0.1.1

## 0.1.0

### Minor Changes

- 9081f85: The Musubi AI Worker makes our products' AI model calls. It finds who pays for a call, holds the most the call can cost, asks Claude once and charges the real cost, within a cap for the day and limits on free use. It deploys to dev alone, with AI off, and no product calls it yet. osn-api checks its health at `GET /health/ai` and has it clear old ids in the six-hourly run.

### Patch Changes

- Updated dependencies [9081f85]
  - @musubi/ai@0.1.0
  - @musubi/infra@0.12.18
