import type { Db } from "@shared/db-utils";
import { epochMilliseconds } from "@shared/temporal/now";
import { sql } from "drizzle-orm";
import { Effect } from "effect";

import type { Done, EmailKind } from "./contract";
import { aYearBefore, dayOf } from "./day";
import { dropOwnerEmails, giveUpWaiting, reportGivenUp } from "./outbox";
import { batch, type StorageFailed } from "./storage";

const A_RUN = 500;

/**
 * Deletes the tickets whose last message and the limits whose day is more than
 * 12 months back, 500 of each, gives up the emails that have waited 72 hours,
 * and deletes the owner's after 7 days. It sends nothing.
 */
export const tidy = (db: Db): Effect.Effect<Done, StorageFailed> =>
  Effect.gen(function* () {
    const at = epochMilliseconds();
    const past = aYearBefore(at);
    const [, , given] = yield* batch<[never, never, { readonly kind: EmailKind }, never]>(db, [
      sql`DELETE FROM tickets WHERE id IN (
        SELECT id FROM tickets WHERE status IN ('new', 'answered', 'closed') AND last_message_at < ${past} LIMIT ${A_RUN})`,
      sql`DELETE FROM limits WHERE (kind, day) IN (
        SELECT kind, day FROM limits WHERE day < ${dayOf(past)} LIMIT ${A_RUN})`,
      giveUpWaiting(at),
      dropOwnerEmails(at),
    ]);
    yield* reportGivenUp(given, "WAITED");
    return { ok: true };
  });
