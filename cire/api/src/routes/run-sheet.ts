import type { RateLimiterBackend } from "@shared/rate-limit";
import { Effect } from "effect";
import { Elysia } from "elysia";

import { DbService } from "../db";
import type { Db } from "../db";
import { csvAttachment, exportDefect } from "../lib/csv-attachment";
import { osnAuth } from "../middleware/osn-auth";
import type { OsnAuthOptions } from "../middleware/osn-auth";
import { rateLimitMiddlewareByUser } from "../middleware/rate-limit";
import { weddingRunSheet } from "../middleware/wedding-run-sheet";
import { weddingTier } from "../middleware/wedding-tier";
import { runCire } from "../observability";
import { type OsnProfileDisplayResolver, shownHandle } from "../services/osn-bridge";
import { runSheetService } from "../services/run-sheet";
import { runSheetExportService } from "../services/run-sheet-export";

interface RunSheetPersonDto {
  hostId: string;
  handle?: string;
  displayName?: string;
  avatarUrl?: string;
}

interface RunSheetLimiters {
  /** The live view's, spent by every open tab on each publish. */
  read: RateLimiterBackend;
  /** The one every CSV download shares. */
  export: RateLimiterBackend;
}

/**
 * The day-of run sheet — READ ONLY, for every role a wedding has:
 *
 *   GET /api/organiser/weddings/:weddingId/run-sheet
 *   GET /api/organiser/weddings/:weddingId/run-sheet.csv
 *
 * Gated by `weddingRunSheet()`, not `weddingMember()`: the run sheet is the one
 * surface a helper may read, and the member gate refuses them. Then the Gold
 * tier (402 `payment_required` below it, for every role, a helper included),
 * then a per-organiser limiter (429). The two routes have one each: the live
 * view's, since each read can look up the names of the people on it over ARC
 * and a publish sends every open tab to read again, and the one every CSV
 * download shares.
 *
 * The view answers `{ scope, viewerHostId, readAt, items, people }`, narrowed
 * by `runSheetService.read` to what `scope` entitles the reader to. Names are
 * looked up only for the people in the answer — those holding its tasks, and
 * those its tasks' notes mention, who come without their photo — and never fail
 * the read: an unreachable lookup leaves each person their seat id alone. Pass
 * a cached resolver (`cacheProfileDisplayResolver`): every open run sheet reads
 * again on each publish, and a task change changes no name. The answer itself
 * is never cached.
 *
 * The file holds what the same reader's view does, from the same narrowed read
 * (`runSheetExportService`). It is the one CSV download that is not an owner's
 * alone: whoever may read a run sheet may keep a copy of what they read.
 */
export const createRunSheetRoutes = (
  db: Db,
  osnAuthOptions: OsnAuthOptions,
  limiters: RunSheetLimiters,
  resolveOsnProfileDisplays?: OsnProfileDisplayResolver,
) =>
  new Elysia({ prefix: "/api/organiser" })
    .use(osnAuth(osnAuthOptions))
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingRunSheet(db))
        .use(weddingTier(db, "gold"))
        .use(rateLimitMiddlewareByUser(limiters.read))
        .get("/run-sheet", ({ weddingId, weddingHostId, weddingRunSheetScope, set }) => {
          set.headers["cache-control"] = "no-store";
          if (!weddingId || !weddingHostId || !weddingRunSheetScope) {
            set.status = 500;
            return { error: "Internal error" };
          }
          return runCire(
            Effect.gen(function* () {
              const { scope, viewerHostId, readAt, items, people } = yield* runSheetService.read({
                weddingId,
                scope: weddingRunSheetScope,
                viewerHostId: weddingHostId,
              });
              const displays = yield* runSheetService.displays(
                weddingId,
                people,
                resolveOsnProfileDisplays,
              );
              const shown = people.map((seat) => {
                const person: RunSheetPersonDto = { hostId: seat.hostId };
                const display = displays.get(seat.osnProfileId);
                const handle = display ? shownHandle(display) : null;
                if (handle) person.handle = handle;
                if (display?.displayName) person.displayName = display.displayName;
                if (seat.holds && display?.avatarUrl) person.avatarUrl = display.avatarUrl;
                return person;
              });
              return { scope, viewerHostId, readAt, items, people: shown };
            }).pipe(
              Effect.provideService(DbService, db),
              Effect.catchDefect(() =>
                Effect.sync(() => {
                  set.status = 500;
                  return { error: "Internal error" };
                }),
              ),
            ),
          );
        }),
    )
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingRunSheet(db))
        .use(weddingTier(db, "gold"))
        .use(rateLimitMiddlewareByUser(limiters.export))
        .get(
          "/run-sheet.csv",
          ({ weddingId, weddingSlug, weddingHostId, weddingRunSheetScope, set }) => {
            if (!weddingId || !weddingSlug || !weddingHostId || !weddingRunSheetScope) {
              set.status = 500;
              return { error: "Internal error" };
            }
            return runCire(
              runSheetExportService
                .csv(
                  {
                    weddingId,
                    scope: weddingRunSheetScope,
                    viewerHostId: weddingHostId,
                    output: "csv",
                  },
                  resolveOsnProfileDisplays,
                )
                .pipe(
                  Effect.map(({ csv }) => csvAttachment(csv, `cire-run-sheet-${weddingSlug}.csv`)),
                  Effect.catchDefect(() => exportDefect(set, "run-sheet.csv", weddingId)),
                  Effect.provideService(DbService, db),
                ),
            );
          },
        ),
    );
