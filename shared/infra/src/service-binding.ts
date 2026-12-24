import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Effect from "effect/Effect";

import type { StackKey } from "./stacks";

/**
 * A Worker a stack deploys, and the entrypoint class a binding to it reaches.
 * A Worker in another stack binds it with {@link serviceBinding}; a Worker in
 * the same stack binds the resource itself, since a fresh stage of that stack
 * has no state to resolve it from (`cire/infra/alchemy.run.ts`).
 */
export interface ServiceTarget {
  readonly stack: StackKey;
  /** The Worker's logical id in that stack, which keys its state row. */
  readonly worker: string;
  /** The `WorkerEntrypoint` class the Worker exports by this name. */
  readonly entrypoint: string;
}

/**
 * Cire's billing Worker's `BillingService`, which cire-api binds to ask about
 * its organisations. Both are in the cire stack, so it is bound in-stack.
 */
export const CIRE_BILLING_SERVICE: ServiceTarget = {
  stack: "cire",
  worker: "BillingApiCire",
  entrypoint: "BillingService",
};

/**
 * Cire's billing Worker's `BillingErasure`, `forget` alone, which osn-api
 * binds to erase a deleted organisation's billing.
 */
export const CIRE_BILLING_ERASURE: ServiceTarget = {
  stack: "cire",
  worker: "BillingApiCire",
  entrypoint: "BillingErasure",
};

/**
 * The Musubi AI Worker's `AiAccount`, wallets and permissions, which osn-api
 * alone binds. Both are in the musubi stack, so it is bound in-stack.
 */
export const MUSUBI_AI_ACCOUNT: ServiceTarget = {
  stack: "musubi",
  worker: "MusubiAi",
  entrypoint: "AiAccount",
};

/**
 * The Musubi AI Worker's `CireAi`, calls and the ends of access, which
 * cire-api alone binds, from the cire stack.
 */
export const MUSUBI_AI_CIRE: ServiceTarget = {
  stack: "musubi",
  worker: "MusubiAi",
  entrypoint: "CireAi",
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
