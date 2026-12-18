import { securityEvents } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { Effect } from "effect";

import { now, toEpochSeconds } from "../../lib/clock";
import { metricSecurityEventRecorded } from "../../metrics";
import type { AuthContext } from "./context";
import { DatabaseError } from "./errors";
import { genId } from "./helpers";
import type { SessionMeta } from "./types";

/** The security event kinds an emailed link writes. */
export type LinkEventKind =
  | "recovery_otp_lockout"
  | "recovery_link_declined"
  | "step_up_link_lockout"
  | "step_up_link_declined";

export const recordLinkEvent = (
  hashIp: AuthContext["hashIp"],
  accountId: string,
  kind: LinkEventKind,
  eventMeta?: SessionMeta,
): Effect.Effect<void, never, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const nowSec = toEpochSeconds(now());
    yield* Effect.tryPromise({
      try: () =>
        db.insert(securityEvents).values({
          id: genId("sev_"),
          accountId,
          kind,
          createdAt: nowSec,
          acknowledgedAt: null,
          ipHash: eventMeta?.ip ? hashIp(eventMeta.ip) : null,
          uaLabel: eventMeta?.uaLabel ?? null,
        }),
      catch: (cause) => new DatabaseError({ cause }),
    }).pipe(
      Effect.tap(() => Effect.sync(() => metricSecurityEventRecorded(kind))),
      Effect.catch((cause) =>
        Effect.logWarning("auth.email_link.event: audit write failed").pipe(
          Effect.annotateLogs({ kind, error: String(cause) }),
        ),
      ),
    );
  }).pipe(Effect.withSpan("auth.email_link.event"));
