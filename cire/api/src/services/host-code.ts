import { events, families, guests, guestEvents } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { and, eq } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { Effect, Data } from "effect";

import { commitBatch, DbService, dbQuery } from "../db";
import { metricHostCodeEnsured } from "../metrics";

export class HostCodeError extends Data.TaggedError("HostCodeError")<{
  readonly reason: string;
  readonly cause?: unknown;
}> {}

const HOST_FAMILY_NAME = "Host Preview";
const HOST_GUEST_FIRST = "Wedding";
const HOST_GUEST_LAST = "Host";

function mintHostPublicId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const suffix = Array.from(bytes, (b) => b.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
  return `HOST-${suffix}`;
}

export const hostCodeService = {
  /**
   * Idempotently provision the host preview code for a wedding and return its
   * claim code PLUS the wedding's slug. The organiser dashboard opens the guest
   * invite at `${CIRE_WEB_URL}/cire/invite?slug=<slug>&code=<publicId>`.
   * The query identifies the wedding being previewed. Find-or-creates
   * the single host family + its one synthetic guest, then (re-)links that guest
   * to **every** event in the wedding so the preview always reflects the current
   * event list — including events added by a later spreadsheet import (which
   * deliberately skips host families). Two first calls at once end on one
   * family and one guest: the wedding's unique host family, and a guest id made
   * from it, decide which insert stands.
   *
   * weddingId is caller-supplied and already membership-checked by
   * `weddingMember()` upstream (any role — previewing is the read experience);
   * this method does not re-authorise. `slug` is the wedding's slug, which the
   * same gate read with the owner; it is handed back unchanged for the link.
   */
  ensureForWedding(
    weddingId: string,
    slug: string,
  ): Effect.Effect<{ publicId: string; slug: string }, HostCodeError, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const now = Temporal.Now.instant();

      const write = <A>(op: string, run: () => A | Promise<A>) =>
        Effect.tryPromise({
          try: () => Promise.resolve(run()),
          catch: (cause) => new HostCodeError({ reason: op, cause }),
        }).pipe(
          Effect.tapError((err) => Effect.logError("host-code write failed", { op: err.reason })),
        );

      const readHost = dbQuery(() =>
        db
          .select({ id: families.id, publicId: families.publicId })
          .from(families)
          .where(and(eq(families.weddingId, weddingId), eq(families.kind, "host")))
          .all(),
      );
      let [host] = yield* readHost;
      if (!host) {
        yield* write("insert family", () =>
          db
            .insert(families)
            .values({
              id: crypto.randomUUID(),
              weddingId,
              publicId: mintHostPublicId(),
              familyName: HOST_FAMILY_NAME,
              kind: "host",
              createdAt: now,
              updatedAt: now,
            })
            .onConflictDoNothing()
            .run(),
        );
        [host] = yield* readHost;
      }
      if (!host) {
        return yield* Effect.fail(new HostCodeError({ reason: "read host family" }));
      }
      const { id: familyId, publicId } = host;

      const [hostGuest] = yield* dbQuery(() =>
        db.select({ id: guests.id }).from(guests).where(eq(guests.familyId, familyId)).all(),
      );
      let hostGuestId: string;
      if (hostGuest) {
        hostGuestId = hostGuest.id;
      } else {
        hostGuestId = `${familyId}-host`;
        yield* write("insert guest", () =>
          db
            .insert(guests)
            .values({
              id: hostGuestId,
              familyId,
              firstName: HOST_GUEST_FIRST,
              lastName: HOST_GUEST_LAST,
              sortOrder: 0,
              createdAt: now,
              updatedAt: now,
            })
            .onConflictDoNothing()
            .run(),
        );
      }

      const eventRows = yield* dbQuery(() =>
        db.select({ id: events.id }).from(events).where(eq(events.weddingId, weddingId)).all(),
      );
      const existingLinks = yield* dbQuery(() =>
        db
          .select({ eventId: guestEvents.eventId })
          .from(guestEvents)
          .where(eq(guestEvents.guestId, hostGuestId))
          .all(),
      );
      const linked = new Set(existingLinks.map((l) => l.eventId));
      const missing = eventRows.filter((e) => !linked.has(e.id));
      if (missing.length > 0) {
        const statements = missing.map((e) =>
          db
            .insert(guestEvents)
            .values({ guestId: hostGuestId, eventId: e.id })
            .onConflictDoNothing(),
        ) as BatchItem<"sqlite">[];
        yield* write("link events", () => commitBatch(db, statements));
      }

      return { publicId, slug };
    }).pipe(
      Effect.tap(() => Effect.sync(() => metricHostCodeEnsured("ok"))),
      Effect.tapError(() => Effect.sync(() => metricHostCodeEnsured("error"))),
      Effect.withSpan("cire.host_code.ensure"),
    );
  },
};
