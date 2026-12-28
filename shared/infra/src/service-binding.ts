import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Effect from "effect/Effect";

import type { ServiceTarget } from "./service-targets";

/**
 * A service binding to `target` from a Worker in any stack, for its `env`.
 * The Worker is referenced by logical id, never yielded, so the binding
 * stack adds no dependency on it and does not deploy it. Its script name
 * resolves at plan time from `target.stack`'s state on the same stage: a
 * stage that stack has not deployed fails the plan instead of binding
 * nothing. A service binding reaches only a Worker in the same account,
 * which each tier's stacks share.
 */
export const serviceBinding = (target: ServiceTarget) =>
  Cloudflare.Worker.ref(target.worker, { stack: target.stack }).pipe(
    Effect.map((worker) => Cloudflare.WorkerEntrypoint(worker, target.entrypoint)),
  );
