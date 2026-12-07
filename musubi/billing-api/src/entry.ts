/**
 * The Worker's module: its `fetch` and `scheduled` handlers, and
 * `BillingService`, the entrypoint products bind to
 * (`{ entrypoint: "BillingService" }`). Kept apart from `index.ts` because
 * `cloudflare:workers` exists only on workerd; tests call `service.ts`, which
 * this class only forwards to.
 */

import { WorkerEntrypoint } from "cloudflare:workers";

import { serviceDepsFor, type Env } from "./index";
import type { VendorFeatureId } from "./plans";
import * as service from "./service";

const UNAVAILABLE: service.Refusal = { ok: false, error: "unavailable" };

export class BillingService extends WorkerEntrypoint<Env> {
  #deps(): service.ServiceDeps | null {
    return serviceDepsFor(this.env);
  }

  check(ref: string, feature: VendorFeatureId) {
    const deps = this.#deps();
    return deps === null ? Promise.resolve(UNAVAILABLE) : service.check(deps, ref, feature);
  }

  status(ref: string) {
    const deps = this.#deps();
    return deps === null ? Promise.resolve(UNAVAILABLE) : service.status(deps, ref);
  }

  checkout(input: service.CheckoutRequest) {
    const deps = this.#deps();
    return deps === null ? Promise.resolve(UNAVAILABLE) : service.checkout(deps, input);
  }

  portal(input: service.PortalRequest) {
    const deps = this.#deps();
    return deps === null ? Promise.resolve(UNAVAILABLE) : service.portal(deps, input);
  }

  catalogue() {
    const deps = this.#deps();
    return deps === null ? Promise.resolve(UNAVAILABLE) : service.catalogue(deps);
  }

  forget(ref: string) {
    const deps = this.#deps();
    return deps === null ? Promise.resolve(UNAVAILABLE) : service.forget(deps, ref);
  }
}

export { default } from "./index";
