/**
 * Where the local dev server sends Stripe calls when a stand-in answers them:
 * `STRIPE_API_URL` for the API host, `STRIPE_CONNECT_URL` for Connect's OAuth
 * token and deauthorize calls. The E2E suite sets both, to its own stand-in.
 *
 * Read by `src/local.ts` alone. Every call carries the platform's secret key,
 * so each must be a loopback origin and nothing else; anything else stops the
 * server rather than sending the key somewhere. The Worker never reads either,
 * and the secret inventory forbids both on every deployed tier. A refusal names
 * the variable, never its value.
 */

import { loopbackOrigin } from "./loopback-origin";

const STAND_IN = "a local Stripe stand-in";

/** The stand-in's origins, each present only when its variable is set. */
export interface LocalStripeOrigins {
  apiBase?: string;
  connectBase?: string;
}

export function localStripeOrigins(env: {
  readonly STRIPE_API_URL?: string;
  readonly STRIPE_CONNECT_URL?: string;
}): LocalStripeOrigins {
  const origins: LocalStripeOrigins = {};
  const apiBase = loopbackOrigin("STRIPE_API_URL", env.STRIPE_API_URL, STAND_IN);
  if (apiBase !== undefined) origins.apiBase = apiBase;
  const connectBase = loopbackOrigin("STRIPE_CONNECT_URL", env.STRIPE_CONNECT_URL, STAND_IN);
  if (connectBase !== undefined) origins.connectBase = connectBase;
  return origins;
}
