/**
 * A stand-in for workerd's `cloudflare:workers`, which exists only on
 * workerd: `vitest.config.ts` aliases the module here, so a test can load
 * the entry module and call its entrypoint classes as workerd would construct
 * them, with the Worker's `env`.
 */
export class WorkerEntrypoint<Env = unknown> {
  constructor(
    readonly ctx: unknown,
    readonly env: Env,
  ) {}
}
