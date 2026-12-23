import { Schema } from "effect";

import { PAID_TIERS } from "../services/tiers";

const MAX_MODULE_CHARS = 32;

/**
 * `POST /upgrade/session`. `tier` is one of the paid tiers, the list the shop
 * sells from, so the two cannot disagree. `module` is where Stripe sends the
 * organiser back to, a module or `setup`; the route still checks it against
 * its own list, and anything that is not on it lands on Overview.
 */
export const StartUpgradeSessionBody = Schema.Struct({
  tier: Schema.Literals(PAID_TIERS),
  module: Schema.optional(Schema.String.check(Schema.isMaxLength(MAX_MODULE_CHARS))),
});
export type StartUpgradeSessionBody = Schema.Schema.Type<typeof StartUpgradeSessionBody>;
