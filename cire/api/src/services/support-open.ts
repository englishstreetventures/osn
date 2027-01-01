import { weddings } from "@cire/db";
import { and, eq } from "drizzle-orm";
import { Clock, Effect } from "effect";

import { DbService, dbQuery } from "../db";
import { weddingIsLive } from "../db/live-wedding";
import type { SupportAbout } from "../lib/support-worker";
import { type createSupportClient, SupportNotAllowed, supportSubject } from "./support";

const ANSWER_KEPT_MS = 60_000;
const FAILURE_KEPT_MS = 10_000;

/**
 * Whether the Worker takes a ticket from someone with no session now. An answer
 * is kept for 60 seconds and a call that came to nothing, which reads as no, for
 * 10, by this instance alone. Requests that find nothing kept each make their
 * own call and answer with it, so none waits on another's. A call that ends late
 * replaces nothing kept from a call that began after it.
 */
export const keepStatus = (
  client: Pick<ReturnType<typeof createSupportClient>, "status">,
): Effect.Effect<boolean> => {
  let begun = 0;
  let kept = { takes: false, until: 0, call: 0 };
  return Effect.gen(function* () {
    if ((yield* Clock.currentTimeMillis) < kept.until) return kept.takes;
    begun += 1;
    const call = begun;
    const read = yield* client.status().pipe(
      Effect.map(({ signedOutFull }) => ({ takes: !signedOutFull, forMs: ANSWER_KEPT_MS })),
      Effect.catch(() => Effect.succeed({ takes: false, forMs: FAILURE_KEPT_MS })),
    );
    const now = yield* Clock.currentTimeMillis;
    if (call > kept.call) kept = { takes: read.takes, until: now + read.forMs, call };
    return read.takes;
  });
};

/**
 * The live wedding whose invite is at `slug`, by its name from cire's database,
 * as a guest's ticket names it. The failure does not carry the slug, which a log
 * or a span would keep.
 */
export const guestSubject = (
  slug: string,
): Effect.Effect<Pick<SupportAbout, "subject">, SupportNotAllowed, DbService> =>
  Effect.gen(function* () {
    const db = yield* DbService;
    const [wedding] = yield* dbQuery(() =>
      db
        .select({ id: weddings.id, name: weddings.displayName })
        .from(weddings)
        .where(and(eq(weddings.slug, slug), weddingIsLive))
        .all(),
    );
    return wedding === undefined
      ? yield* Effect.fail(new SupportNotAllowed({ reason: "wedding_not_found" }))
      : supportSubject(wedding.id, wedding.name);
  }).pipe(Effect.withSpan("cire.support.guest_wedding"));
