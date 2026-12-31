# @tools/local-support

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
