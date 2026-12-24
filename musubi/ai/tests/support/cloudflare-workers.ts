/**
 * A stand-in for workerd's `cloudflare:workers`, which exists only on
 * workerd: `vitest.config.ts` aliases the module here, so a test can load
 * `src/entry.ts` and construct its classes as workerd would.
 */
export class WorkerEntrypoint<Env = unknown> {
  constructor(
    readonly ctx: unknown,
    readonly env: Env,
  ) {}
}
