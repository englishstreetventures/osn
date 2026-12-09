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

/**
 * `forget` alone, for osn-api: a binding to this entrypoint can erase an
 * organisation's billing and can read, sell or change nothing. A method added
 * here is a method osn-api can call.
 */
export class BillingErasure extends WorkerEntrypoint<Env> {
  forget(ref: string) {
    const deps = serviceDepsFor(this.env);
    return deps === null ? Promise.resolve(UNAVAILABLE) : service.forget(deps, ref);
  }
}

export { default } from "./index";
