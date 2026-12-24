/** The bearers an operator puts on the Worker for one run and deletes after. */
export interface RunSecrets {
  readonly CIRE_OPERATOR_ERASURE_SECRET?: string;
  readonly CIRE_DELETION_REPLAY_SECRET?: string;
  readonly CIRE_AI_PROBE_SECRET?: string;
}

/** A run's bearer: one value, or what the Worker holds as a request arrives. */
export type RunSecret = string | null | ((request: Request) => string | null);

const secretsByRequest = new WeakMap<Request, RunSecrets>();

/**
 * Ties the in-flight request to the `env` it arrived with. The Worker's
 * `fetch` calls this before it dispatches into the app, which an isolate
 * keeps across a secret put or deleted.
 */
export function setRunSecrets(request: Request, env: RunSecrets): void {
  secretsByRequest.set(request, env);
}

/** Reads `name` from the `env` a request arrived with; null when the Worker holds none. */
export const runSecretOf =
  (name: keyof RunSecrets) =>
  (request: Request): string | null =>
    secretsByRequest.get(request)?.[name] ?? null;

/** The bearer `secret` gives for `request`. */
export const runSecretFor = (secret: RunSecret, request: Request): string | null =>
  typeof secret === "function" ? secret(request) : secret;
