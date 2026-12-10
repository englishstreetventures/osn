import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Effect from "effect/Effect";

import type { StackKey } from "./stacks";

/**
 * A Worker a stack deploys, and the entrypoint class a binding to it reaches.
 * A Worker in another stack binds it with {@link serviceBinding}; a Worker in
 * the same stack binds the resource itself, since a fresh stage of that stack
 * has no state to resolve it from (`musubi/infra/alchemy.run.ts`).
 */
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
 * The billing Worker's `BillingErasure`, `forget` alone, which osn-api binds
 * to erase a deleted organisation's billing. Both are in the musubi stack, so
 * it is bound in-stack, never through {@link serviceBinding}.
 */
export const BILLING_ERASURE: ServiceTarget = {
  stack: "musubi",
  worker: "BillingApi",
  entrypoint: "BillingErasure",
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
