import { createHash } from "node:crypto";

import { directoryVendors, organiserSessions, weddingHosts, weddings } from "@cire/db";
import { singleLine } from "@shared/email";
import { and, eq } from "drizzle-orm";
import { Clock, Data, Effect, type Schema } from "effect";

import { DbService, dbQuery } from "../db";
import { databaseNowMs } from "../db/clock";
import { weddingIsLive } from "../db/live-wedding";
import { askWorker, type WorkerCallFailure } from "../lib/ask-worker";
import {
  type SupportAbout,
  type SupportAsker,
  type SupportBinding,
  SupportDoneAnswer,
  SupportListAnswer,
  SupportOpenAnswer,
  type SupportOpenInput,
  SupportOpenSignedOutAnswer,
  type SupportOpenSignedOutInput,
  SupportReadAnswer,
  type SupportRefusal,
  SupportStatusAnswer,
  type SupportTicketInput,
  SupportUnreadAnswer,
  type SupportWriteAgainInput,
} from "../lib/support-worker";
import { metricSupportCall, type SupportOperation } from "../metrics";

const CALL_TIMEOUT_MS = 10_000;

const STATUS_TIMEOUT_MS = 2_000;

/** How long the summary may take in all, since a page is drawn on it. */
export const UNREAD_TIMEOUT_MS = 2_000;

/** Starts a limit that several steps share, and answers how many of its milliseconds are left each time it is asked. */
export const countdown = (limitMs: number): Effect.Effect<Effect.Effect<number>> =>
  Effect.map(Clock.currentTimeMillis, (start) =>
    Effect.map(Clock.currentTimeMillis, (now) => Math.max(0, start + limitMs - now)),
  );

/**
 * A call that came to nothing. `unavailable` is also a Worker that is not
 * bound, threw, did not answer in time, or answered outside its contract.
 * Sending the same `sendKey` again after it is safe.
 */
export class SupportRefused extends Data.TaggedError("SupportRefused")<{
  readonly reason: SupportRefusal;
}> {}

type Refused = { readonly ok: false; readonly error: SupportRefusal };

type Unanswered = WorkerCallFailure | "not_bound";

/** Why a call to the Worker came to nothing: its own refusal, or why there was no answer to read. */
export type SupportFailure = SupportRefusal | Unanswered;

/**
 * Makes one call to the Musubi support Worker and counts it, with its outcome
 * on the caller's span. Never fails: an answer no one could read, or a Worker
 * that is not bound, answers as `unavailable`, with the true reason in
 * `failure`, which is null where the Worker did what it was asked.
 */
export const askSupport = <Ok extends { readonly ok: true }, Raw>(
  operation: SupportOperation,
  call: (() => Promise<Raw>) | null,
  answer: Schema.Codec<Ok | Refused>,
  timeoutMs: number,
): Effect.Effect<{
  readonly answered: Ok | Refused;
  readonly failure: SupportFailure | null;
}> => {
  const asked: Effect.Effect<Ok | Refused, Unanswered> =
    call === null ? Effect.fail("not_bound") : askWorker(call, answer, timeoutMs);
  return asked.pipe(
    Effect.map((answered) => ({ answered, failure: answered.ok ? null : answered.error })),
    Effect.catch((failure) =>
      Effect.succeed({ answered: { ok: false, error: "unavailable" } as const, failure }),
    ),
    Effect.tap(({ answered }) => {
      const outcome = answered.ok ? "ok" : answered.error;
      metricSupportCall(operation, outcome);
      return Effect.annotateCurrentSpan({ outcome });
    }),
  );
};

const calling = <Ok extends { readonly ok: true }, Raw>(
  operation: SupportOperation,
  call: (() => Promise<Raw>) | null,
  answer: Schema.Codec<Ok | Refused>,
  timeoutMs: number = CALL_TIMEOUT_MS,
): Effect.Effect<Ok, SupportRefused> =>
  askSupport(operation, call, answer, timeoutMs).pipe(
    Effect.tap(({ answered, failure }) =>
      answered.ok || failure === answered.error
        ? Effect.void
        : Effect.logError("Musubi support call failed", { operation, reason: failure }),
    ),
    Effect.flatMap(({ answered }) =>
      answered.ok
        ? Effect.succeed(answered)
        : Effect.fail(new SupportRefused({ reason: answered.error })),
    ),
    Effect.withSpan(`cire.support.${operation}`),
  );

/**
 * cire-api's calls to the Musubi support Worker. Most are for one person, who
 * the caller has checked: the Worker takes the profile it is given. Each fails
 * with a {@link SupportRefused}. A call that got no answer it could read also
 * logs one error with a fixed reason, and never the text of an error, which may
 * name a person. `unread` waits 2 seconds or what its caller has left, `status`
 * 2 seconds, and every other call 10.
 */
export const createSupportClient = (binding: SupportBinding | null) => ({
  unread: (input: SupportAsker, timeoutMs: number = UNREAD_TIMEOUT_MS) =>
    calling("unread", binding && (() => binding.unread(input)), SupportUnreadAnswer, timeoutMs),
  list: (input: SupportAsker) =>
    calling("list", binding && (() => binding.list(input)), SupportListAnswer),
  open: (input: SupportOpenInput) =>
    calling("open", binding && (() => binding.open(input)), SupportOpenAnswer),
  read: (input: SupportTicketInput) =>
    calling("read", binding && (() => binding.read(input)), SupportReadAnswer),
  writeAgain: (input: SupportWriteAgainInput) =>
    calling("write_again", binding && (() => binding.writeAgain(input)), SupportDoneAnswer),
  close: (input: SupportTicketInput) =>
    calling("close", binding && (() => binding.close(input)), SupportDoneAnswer),
  openSignedOut: (input: SupportOpenSignedOutInput) =>
    calling(
      "open_signed_out",
      binding && (() => binding.openSignedOut(input)),
      SupportOpenSignedOutAnswer,
    ),
  status: () =>
    calling("status", binding && (() => binding.status()), SupportStatusAnswer, STATUS_TIMEOUT_MS),
});

/** Why a person may not open the ticket they asked for. */
export class SupportNotAllowed extends Data.TaggedError("SupportNotAllowed")<{
  readonly reason: "signed_out" | "wedding_not_found" | "forbidden";
}> {}

/** What a ticket is about, by the name cire's database holds. A name that shows nothing gives none. */
export const supportSubject = (id: string, stored: string): Pick<SupportAbout, "subject"> => {
  const name = singleLine(stored);
  return name === "" ? {} : { subject: { id, name } };
};

/**
 * The key a ticket is opened under: a digest of the browser's own `sendKey` and
 * the session it came in. A send repeated in one session is answered with the
 * first ticket. One repeated after a removal and a new sign-in opens a ticket
 * of its own, where the browser's key alone would be answered with the ticket
 * the removal deletes. Signing out and in between two sends makes a second
 * ticket too.
 */
export const openingKey = (sessionId: string, sendKey: string): string =>
  createHash("sha256")
    .update(JSON.stringify([sessionId, sendKey]))
    .digest("hex");

/** Runs a read on the database's primary. */
export type FromPrimary = <A>(read: () => Promise<A>) => Promise<A>;

/** What {@link beginTicket} found. */
export interface BegunTicket extends Pick<SupportAbout, "subject"> {
  /** The database's clock as the session was seen, in Unix milliseconds. */
  readonly begunAt: number;
}

/**
 * The last check before a ticket is opened: whether the session is still there,
 * and with a `weddingId` whether that wedding is live and the session's profile
 * holds a seat on it, of any role. One statement answers all of it with the
 * database's own clock, so a removal that ends the session either comes first,
 * and there is no ticket, or carries a time at or after `begunAt`. It must run
 * on the primary, where a removal commits: a replica may not have heard of it.
 *
 * With an `orgId`, whose membership the caller has checked, the same statement
 * finds the listing the organisation owns, of which there is at most one. One
 * whose claim an operator has yet to confirm has no owner, so it is not named.
 *
 * What was asked for is the ticket's subject, by its name from cire's database;
 * a name that shows nothing gives none.
 *
 * With no session it fails `signed_out` whatever the wedding is.
 */
export const beginTicket = (
  {
    sessionId,
    weddingId,
    orgId,
  }: {
    readonly sessionId: string;
    readonly weddingId?: string | undefined;
    readonly orgId?: string | undefined;
  },
  fromPrimary: FromPrimary = (read) => read(),
): Effect.Effect<BegunTicket, SupportNotAllowed, DbService> =>
  Effect.gen(function* () {
    const db = yield* DbService;
    const [row] = yield* dbQuery(() =>
      fromPrimary(async () =>
        db
          .select({
            begunAt: databaseNowMs,
            weddingName: weddings.displayName,
            seatId: weddingHosts.id,
            listingId: directoryVendors.id,
            listingName: directoryVendors.name,
          })
          .from(organiserSessions)
          .leftJoin(weddings, and(eq(weddings.id, weddingId ?? ""), weddingIsLive))
          .leftJoin(
            weddingHosts,
            and(
              eq(weddingHosts.weddingId, weddings.id),
              eq(weddingHosts.osnProfileId, organiserSessions.osnProfileId),
            ),
          )
          .leftJoin(directoryVendors, eq(directoryVendors.ownerOrgId, orgId ?? ""))
          .where(eq(organiserSessions.id, sessionId))
          .all(),
      ),
    );
    const refuse = (reason: SupportNotAllowed["reason"]) =>
      Effect.fail(new SupportNotAllowed({ reason }));
    if (row === undefined) return yield* refuse("signed_out");
    const { begunAt, weddingName, seatId, listingId, listingName } = row;
    if (weddingId === undefined) {
      return listingId === null || listingName === null
        ? { begunAt }
        : { begunAt, ...supportSubject(listingId, listingName) };
    }
    if (weddingName === null) return yield* refuse("wedding_not_found");
    if (seatId === null) return yield* refuse("forbidden");
    return { begunAt, ...supportSubject(weddingId, weddingName) };
  }).pipe(Effect.withSpan("cire.support.check"));
