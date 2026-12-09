import { normaliseHandleQuery } from "@shared/db-utils/search";
import type { RateLimiterBackend } from "@shared/rate-limit";
import { Effect } from "effect";
import { Elysia } from "elysia";

import { osnAuth } from "../middleware/osn-auth";
import type { OsnAuthOptions } from "../middleware/osn-auth";
import { rateLimitMiddleware } from "../middleware/rate-limit";
import { runCire } from "../observability";
import type { OsnConnectionSearchResolver, OsnHandleSearchResolver } from "../services/osn-bridge";

const PREFIX = "/api/organiser";

const MAX_SUGGESTIONS = 8;

const MIN_GLOBAL_SEARCH_LEN = 2;

interface Suggestion {
  profileId: string;
  handle: string;
  displayName: string | null;
  connected: boolean;
}

/**
 * Handle autocomplete for the add-co-host input. NOT wedding-scoped — it answers
 * "who might this organiser mean?", which any signed-in organiser may ask while
 * typing a co-host's handle. So it's gated by `osnAuth()` only (a valid OSN
 * access token), never `weddingOwner()`: the suggestion list isn't tied to a
 * wedding, and gating per-wedding would wrongly block an organiser autocompleting
 * before they've picked which wedding to add the host to.
 *
 * Two sources, deliberately ordered:
 *
 *   1. The caller's own **OSN connections** (`resolveOsnConnectionSearch`),
 *      matched on handle prefix or display-name substring. These come first
 *      because a wedding's co-hosts are nearly always people the organiser
 *      already knows on OSN — a partner, a sibling, the planner they connected
 *      with — and because picking a connection is the case where the organiser
 *      can be confident they've got the right @handle rather than a stranger
 *      with a confusable one.
 *   2. The global handle prefix search (`resolveOsnHandleSearch`), which fills
 *      the remainder. Kept because a co-host is *not required* to be a
 *      connection, and dropping it would turn "not connected yet" into "cannot
 *      be added" — a regression for exactly the planner-hired-last-week case.
 *      It is asked as the signed-in organiser, so osn-api leaves out anyone
 *      with a block against them, either way round: `POST /hosts` would refuse
 *      that person, and offering them first would tell the organiser why.
 *      Connections need no such filter, since a block deletes the connection.
 *
 * A profile that appears in both is emitted once, from the connections source,
 * so `connected` is never understated.
 *
 * The caller's own profile is filtered out of both: whoever is adding already
 * holds a seat on the wedding (`POST /hosts` answers 409 `already_host`), so
 * suggesting themselves only leads to a dead end.
 *
 * Behaviour mirrors the host-list display path: KEY-OPTIONAL + FAIL-SOFT. With
 * no ARC resolvers (no ARC key) or an unavailable lookup, the route returns an
 * empty list — the manual type-and-submit add path on `POST /hosts` still works,
 * autocomplete just suggests nothing. Never a 503/500 for an autocomplete miss.
 *
 * An EMPTY query is valid and is not the same as a missing one: it returns the
 * organiser's first page of connections and nothing from the global search,
 * which is what lets the portal open its dropdown on focus, before a keystroke.
 * Enumeration guardrails (min prefix length on the global search, ordering,
 * result caps) live in osn-api; this route adds a light per-IP rate limit so an
 * organiser can't drive unbounded ARC-sign + S2S amplification by spamming
 * keystrokes. The limiter is mounted ahead of `osnAuth()`, so a refused request
 * costs no session lookup or token verify — and a caller who fails sign-in
 * spends the same per-IP budget as one who passes.
 */
export const createOrganiserHandleSearchRoutes = (
  osnAuthOptions: OsnAuthOptions,
  limiter: RateLimiterBackend,
  resolveOsnHandleSearch?: OsnHandleSearchResolver,
  resolveOsnConnectionSearch?: OsnConnectionSearchResolver,
) =>
  new Elysia({ prefix: PREFIX })
    .use(rateLimitMiddleware(limiter))
    .use(osnAuth(osnAuthOptions))
    .get("/handle-search", async ({ query, set, osnProfileId }) => {
      if (!osnProfileId) {
        set.status = 401;
        return { error: "unauthorised" };
      }
      const viewerId = osnProfileId;

      const q = typeof query.q === "string" ? query.q : "";
      const normalised = normaliseHandleQuery(q);

      if (!resolveOsnConnectionSearch && !resolveOsnHandleSearch) {
        return { profiles: [] };
      }

      const connectionSearch = resolveOsnConnectionSearch;
      const handleSearch = resolveOsnHandleSearch;

      return runCire(
        Effect.tryPromise({
          try: async (): Promise<Suggestion[]> => {
            const [connections, handles] = await Promise.all([
              connectionSearch
                ? connectionSearch(viewerId, q).catch(() => [])
                : Promise.resolve([]),
              handleSearch && normalised.length >= MIN_GLOBAL_SEARCH_LEN
                ? handleSearch(q, viewerId).catch(() => [])
                : Promise.resolve([]),
            ]);

            const out: Suggestion[] = [];
            const seen = new Set<string>([viewerId]);

            for (const c of connections) {
              if (out.length >= MAX_SUGGESTIONS) break;
              if (seen.has(c.profileId)) continue;
              seen.add(c.profileId);
              out.push({
                profileId: c.profileId,
                handle: c.handle,
                displayName: c.displayName,
                connected: true,
              });
            }
            for (const h of handles) {
              if (out.length >= MAX_SUGGESTIONS) break;
              if (seen.has(h.profileId)) continue;
              seen.add(h.profileId);
              out.push({
                profileId: h.profileId,
                handle: h.handle,
                displayName: h.displayName,
                connected: false,
              });
            }
            return out;
          },
          catch: () => null,
        }).pipe(
          Effect.orElseSucceed(() => null),
          Effect.map((suggestions) => ({ profiles: suggestions ?? [] })),
        ),
      );
    });
