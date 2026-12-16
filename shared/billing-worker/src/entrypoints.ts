import { WorkerEntrypoint } from "cloudflare:workers";

import type { BillingWorker, Env } from "./index";
import * as service from "./service";

const UNAVAILABLE: service.Refusal = { ok: false, error: "unavailable" };

type Entrypoint<Calls> = new (ctx: ExecutionContext, env: Env) => WorkerEntrypoint<Env> & Calls;

/** The classes `billingEntrypoints` makes, which the entry module extends. */
export interface BillingEntrypoints<PlanId extends string, FeatureId extends string> {
  readonly BillingService: Entrypoint<service.BillingServiceCalls<PlanId, FeatureId>>;
  readonly BillingErasure: Entrypoint<service.BillingErasureCalls>;
}

/**
 * The binding's two entrypoint classes for `worker`: `BillingService`, every
 * call, and `BillingErasure`, `forget` alone, which osn-api binds so it can
 * erase an organisation's billing and read, sell or change nothing. The entry
 * module extends each under its own name, so workerd finds them among its
 * exports. The one module that imports `cloudflare:workers`.
 */
export function billingEntrypoints<PlanId extends string, FeatureId extends string>(
  worker: BillingWorker<PlanId, FeatureId>,
): BillingEntrypoints<PlanId, FeatureId> {
  class BillingService
    extends WorkerEntrypoint<Env>
    implements service.BillingServiceCalls<PlanId, FeatureId>
  {
    check(ref: string, feature: FeatureId) {
      const deps = worker.serviceDepsFor(this.env);
      return deps === null ? Promise.resolve(UNAVAILABLE) : service.check(deps, ref, feature);
    }

    status(ref: string) {
      const deps = worker.serviceDepsFor(this.env);
      return deps === null ? Promise.resolve(UNAVAILABLE) : service.status(deps, ref);
    }

    checkout(input: service.CheckoutRequest<PlanId>) {
      const deps = worker.serviceDepsFor(this.env);
      return deps === null ? Promise.resolve(UNAVAILABLE) : service.checkout(deps, input);
    }

    portal(input: service.PortalRequest) {
      const deps = worker.serviceDepsFor(this.env);
      return deps === null ? Promise.resolve(UNAVAILABLE) : service.portal(deps, input);
    }

    catalogue() {
      const deps = worker.serviceDepsFor(this.env);
      return deps === null ? Promise.resolve(UNAVAILABLE) : service.catalogue(deps);
    }

    forget(ref: string) {
      const deps = worker.serviceDepsFor(this.env);
      return deps === null ? Promise.resolve(UNAVAILABLE) : service.forget(deps, ref);
    }
  }

  // WARNING: a method added to BillingErasure is a method osn-api can call.
  class BillingErasure extends WorkerEntrypoint<Env> implements service.BillingErasureCalls {
    forget(ref: string) {
      const deps = worker.serviceDepsFor(this.env);
      return deps === null ? Promise.resolve(UNAVAILABLE) : service.forget(deps, ref);
    }
  }

  return { BillingService, BillingErasure };
}
