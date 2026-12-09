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
