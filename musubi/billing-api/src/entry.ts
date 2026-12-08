/**
 * The Worker's module: its `fetch` and `scheduled` handlers, and its two
 * entrypoints. `BillingService` is the one products bind to
 * (`{ entrypoint: "BillingService" }`): every call. `BillingErasure` is the
 * one osn-api binds (`{ entrypoint: "BillingErasure" }`): `forget` alone, to
 * erase a deleted organisation's billing, and nothing else. Kept apart from
 * `index.ts` because `cloudflare:workers` exists only on workerd; tests call
 * `service.ts`, which both classes only forward to, and load this file
 * through a stand-in for `cloudflare:workers` (`tests/support/`).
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
