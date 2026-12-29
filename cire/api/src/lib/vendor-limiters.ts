import { createWorkersRateLimiter } from "@shared/rate-limit";
import type { WorkersRateLimitBinding } from "@shared/rate-limit";
import { Effect } from "effect";

import type { AppOptions } from "../app";
import { RateLimiterUnbound } from "../middleware/rate-limit";
import { runCire } from "../observability";

/** The native binding behind the writes to a listing's photos. */
export interface VendorLimiterBindings {
  VENDOR_PHOTO_RATE_LIMITER?: WorkersRateLimitBinding;
}

/**
 * The limiter for the writes to a listing's photos, each upload of which spends
 * two Images transformations and two R2 writes.
 *
 *  - binding present: the native limiter.
 *  - binding missing in a deployed tier: a limiter that refuses with 503, so
 *    only these routes stop and the rest of the Worker serves.
 *  - binding missing locally: left out, so `createApp` uses its in-memory
 *    default and `bun run dev` works without the binding.
 */
export function vendorPhotoLimiters(
  env: VendorLimiterBindings,
  deployed: boolean,
): Pick<AppOptions, "vendorPhotoLimiter"> {
  const binding = env.VENDOR_PHOTO_RATE_LIMITER;
  if (binding) return { vendorPhotoLimiter: createWorkersRateLimiter(binding) };
  if (!deployed) return {};
  return {
    vendorPhotoLimiter: {
      async check() {
        await runCire(
          Effect.logError("VENDOR_PHOTO_RATE_LIMITER binding missing in a deployed tier", {
            detail: "refusing the route rather than count per isolate",
          }),
        );
        throw new RateLimiterUnbound("VENDOR_PHOTO_RATE_LIMITER");
      },
    },
  };
}
