import type { Claims } from "@shared/osn-auth-client/verify";
import { Effect } from "effect";

import { getProfileDisplays } from "../services/graphBridge";

/** Who created an event or series, as the row records it. */
export interface Creator {
  createdByProfileId: string;
  createdByName: string | null;
  createdByAvatar: string | null;
}

/**
 * How long a create waits for OSN to name its caller. Past it the claims'
 * own name stands in and the lookup is aborted. Chosen, not measured: well
 * above a healthy service-to-service call, well below a stalled request.
 */
const CREATOR_LOOKUP_WAIT = "1 second";

/** The name the claims carry: a bearer token's own (five minutes old at most), then the handle, then the address's local part. */
const nameFromClaims = (claims: Claims): string | null =>
  claims.displayName ??
  (claims.handle ? `@${claims.handle}` : null) ??
  (claims.email ? (claims.email.split("@")[0] ?? null) : null);

/**
 * The creator a new event or series records, with the name OSN has for the
 * caller now. A name is copied into the row and shown to everyone who sees the
 * event, so it is read from OSN at the write rather than from anything the
 * request carries: a web session's stored name can be days old, and its
 * claims carry none (`lib/caller.ts`). When OSN does not answer, the claims'
 * name stands in. Never fails.
 */
export function creatorFor(claims: Claims): Effect.Effect<Creator> {
  return getProfileDisplays([claims.profileId]).pipe(
    Effect.map((found) => found.get(claims.profileId) ?? null),
    Effect.timeoutOrElse({
      duration: CREATOR_LOOKUP_WAIT,
      orElse: () => Effect.succeed(null),
    }),
    Effect.catch(() => Effect.succeed(null)),
    Effect.tap((display) =>
      display === null ? Effect.logWarning("creator name lookup unavailable") : Effect.void,
    ),
    Effect.map((display) => ({
      createdByProfileId: claims.profileId,
      createdByName: display
        ? (display.displayName ?? `@${display.handle}`)
        : nameFromClaims(claims),
      createdByAvatar: null,
    })),
    Effect.withSpan("pulse.creator.resolve"),
  );
}
