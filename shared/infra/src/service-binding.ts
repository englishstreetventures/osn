import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Effect from "effect/Effect";

import type { StackKey } from "./stacks";

/** A Worker another stack deploys, and the entrypoint class a binding to it reaches. */
export interface ServiceTarget {
  readonly stack: StackKey;
  /** The Worker's logical id in that stack, which keys its state row. */
  readonly worker: string;
  /** The `WorkerEntrypoint` class the Worker exports by this name. */
  readonly entrypoint: string;
}

/** The billing Worker's `BillingService`, which a product binds to ask about its organisations. */
export const BILLING_SERVICE: ServiceTarget = {
  stack: "musubi",
  worker: "BillingApi",
  entrypoint: "BillingService",
};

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
