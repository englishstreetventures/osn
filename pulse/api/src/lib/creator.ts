import { displayNameRefusal, trimDisplayName } from "@osn/db/display-name";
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

/**
 * The names the claims carry, in order: a bearer token's own (five minutes old
 * at most), then the handle. Never any part of the email address: the stored
 * name is shown to everyone who can see the event.
 */
const namesFromClaims = (claims: Claims): readonly (string | null)[] => [
  claims.displayName,
  claims.handle ? `@${claims.handle}` : null,
];

/**
 * The first of `names` the display-name rule lets a row hold, trimmed as the
 * rule stores it (`@osn/db/display-name`, which osn-api applies to its own
 * column). A refused name, or one of spaces alone, gives way to the next; null
 * when none is left.
 */
const firstStorable = (names: readonly (string | null)[]): string | null => {
  for (const name of names) {
    if (name === null || displayNameRefusal(name) !== undefined) continue;
    const stored = trimDisplayName(name);
    if (stored !== null) return stored;
  }
  return null;
};

/**
 * The creator a new event or series records, with the name OSN has for the
 * caller now. A name is copied into the row and shown to everyone who sees the
 * event, so it is read from OSN at the write rather than from anything the
 * request carries: a web session's stored name can be days old, and its
 * claims carry none (`lib/caller.ts`). When OSN does not answer, the claims'
 * names stand in. Whichever source answers, its first name the display-name
 * rule accepts is stored, trimmed: the display name, then the `@handle`. When
 * it accepts neither, the row records no name; the email address is never used.
 * Never fails.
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
      createdByName: firstStorable(
        display ? [display.displayName, `@${display.handle}`] : namesFromClaims(claims),
      ),
      createdByAvatar: null,
    })),
    Effect.withSpan("pulse.creator.resolve"),
  );
}
