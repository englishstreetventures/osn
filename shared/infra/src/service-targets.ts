import type { StackKey } from "./stacks";

/**
 * A Worker a stack deploys, and the entrypoint class a binding to it reaches.
 * A Worker in another stack binds it with `serviceBinding()`; a Worker in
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
 * The Musubi support Worker's `MusubiSupport`, which reaches every product's
 * tickets and which osn-api alone binds. Both are in the musubi stack, so it is
 * bound in-stack.
 */
export const MUSUBI_SUPPORT: ServiceTarget = {
  stack: "musubi",
  worker: "MusubiSupport",
  entrypoint: "MusubiSupport",
};

/**
 * The Musubi support Worker's `CireSupport`, the tickets of Cire alone, which
 * cire-api alone binds, from the cire stack.
 */
export const MUSUBI_SUPPORT_CIRE: ServiceTarget = {
  stack: "musubi",
  worker: "MusubiSupport",
  entrypoint: "CireSupport",
};
