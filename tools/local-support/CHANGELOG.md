# @tools/local-support

## 0.1.3

### Patch Changes

- 46f6ff1: Move the dependencies to releases past their wait: Elysia 2.0.0-rc.13, UI SDK 0.1.0-beta.26, TypeScript 7.1.2, Astro 7.5.5, Vite 8.4.6, Wrangler 4.171.0 and the rest. The two Astro patches go, since their fix is released. Cire host setup links its own stylesheet before it opens. A dialog or menu that is removed while it closes tells its host nothing, and the command palette opens on its first row each time.
- Updated dependencies [46f6ff1]
  - @musubi/infra@0.14.2
  - @musubi/support@0.3.1

## 0.1.2

### Patch Changes

- 8f1d75f: The support Worker's `status` answers `signedOutFull` too: whether today's 200 guest and signed-out tickets have all arrived. The inbox says "Email accepted" once Cloudflare has taken an answer, since the mailbox can still refuse it. The owner hears that the day is full when its 200th ticket arrives, and at a refusal if that alert was not written or has been cleared. A repeat of an earlier send writes an alert that was not written, and leaves one they have cleared. A ticket that fills the day again gives the open alert a new time, so a page drawn earlier cannot clear it. An alert that cannot be written is logged with its method.
- Updated dependencies [8f1d75f]
  - @musubi/support@0.3.0
  - @musubi/infra@0.14.1

## 0.1.1

### Patch Changes

- f3a09a5: cire-api serves support requests from hosts and vendors under `/api/support`, over a service binding to the Musubi support Worker. The routes are closed unless `SUPPORT_OPEN` is `"true"`, which no deployed tier sets. On dev, a deleted account or profile, a removal of someone's Cire data and a purged wedding are queued in `support_forgets`, in osn-api's and cire's databases, until the Worker has twice confirmed that it forgot them. An account export holds the person's support tickets there. Production binds no support Worker, queues nothing for one and exports nothing from one. The Worker's `open` for Cire takes `begunAt`, and its `forgetPeople` a time for each person. `dev:cire` and `dev:osn` start the Worker locally.
- Updated dependencies [f3a09a5]
  - @musubi/infra@0.14.0
  - @musubi/support@0.2.0

## 0.1.0

### Minor Changes

- 2abc668: Runs the Musubi support Worker on your machine, with stand-ins for Cloudflare Access and email, so you can open the inbox and call either entrypoint over HTTP (`bun run --cwd tools/local-support start`).

### Patch Changes

- Updated dependencies [2abc668]
- Updated dependencies [2abc668]
  - @musubi/infra@0.13.5
  - @musubi/support@0.1.0
