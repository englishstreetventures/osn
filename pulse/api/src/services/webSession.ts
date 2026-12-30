import { pulseWebSessions } from "@pulse/db/schema";
import { Db } from "@pulse/db/service";
import { generateToken, hashToken } from "@shared/crypto/tokens";
import { commitBatchResults, jsonEachIn, rowsChanged } from "@shared/db-utils";
import type { OsnIdentity } from "@shared/osn-auth-client/oidc-rp";
import type { Temporal } from "@shared/temporal";
import { and, eq, exists, gte, inArray, isNull, lte, ne, sql } from "drizzle-orm";
import { Data, Effect } from "effect";

import { after, currentTime } from "../lib/clock";
import {
  metricWebSessionCreated,
  metricWebSessionProfileRefreshed,
  metricWebSessionSwept,
} from "../metrics";
import { getProfileDisplays } from "./graphBridge";

class WebSessionInvalid extends Data.TaggedError("WebSessionInvalid")<{
  reason: "missing" | "expired";
}> {}

class WebSessionRevoked extends Data.TaggedError("WebSessionRevoked")<{}> {}

export class WebSessionWriteError extends Data.TaggedError("WebSessionWriteError")<{
  op: "insert" | "delete" | "revokeAllForProfiles" | "sweep" | "refreshProfile";
  reason: string;
}> {}

const DEFAULT_TTL_SECONDS = 7 * 24 * 60 * 60;

const REVOKE_MARK_SECONDS = 60 * 60;

const REVOKE_MARK_PREFIX = "pwr_";

const PROFILE_FRESH_MS = 5 * 60 * 1000;

const PROFILE_LOOKUP_WAIT = "1 second";

/**
 * The ID token's profile claims at sign-in — the same shape the shared relying
 * party hands back, named for this file's own vocabulary.
 */
export type WebIdentity = OsnIdentity;

interface CreatedWebSession {
  token: string;
  expiresAt: Temporal.Instant;
}

export interface ValidatedWebSession extends WebIdentity {
  /** The row's id, for the profile refresh's write. Never sent to a client. */
  id: string;
  /** When the profile columns were last taken from OSN; null for never. */
  profileCheckedAt: Temporal.Instant | null;
  expiresAt: Temporal.Instant;
}

function writeProfile<T>(write: () => PromiseLike<T>): Effect.Effect<void> {
  return Effect.tryPromise({
    try: () => write(),
    catch: (e) => new WebSessionWriteError({ op: "refreshProfile", reason: String(e) }),
  }).pipe(
    Effect.asVoid,
    Effect.catch((err) =>
      Effect.logError("web session profile refresh write failed", { reason: err.reason }),
    ),
  );
}

export const webSessionService = {
  /**
   * Makes a session for a sign-in that began at `began`: the moment its
   * callback arrived, before the code was exchanged. One batch writes the row
   * and deletes it again when the profile's sessions were ended at or after
   * that moment ({@link webSessionService.revokeAllForProfiles}), so a sign-in
   * under way at a revoke never outlives it; it then fails with
   * `WebSessionRevoked`. Times are whole seconds, so one that began in the
   * revoke's own second is refused too.
   */
  create(
    identity: WebIdentity,
    began: Temporal.Instant,
    ttlSeconds: number = DEFAULT_TTL_SECONDS,
  ): Effect.Effect<CreatedWebSession, WebSessionWriteError | WebSessionRevoked, Db> {
    return Effect.gen(function* () {
      const { db } = yield* Db;
      const token = generateToken();
      const tokenHash = yield* hashToken(token);
      const now = currentTime();
      const expiresAt = after(now, ttlSeconds * 1000);
      const id = `pws_${crypto.randomUUID()}`;
      const revokedSince = db
        .select({ id: pulseWebSessions.id })
        .from(pulseWebSessions)
        .where(
          and(
            eq(pulseWebSessions.id, `${REVOKE_MARK_PREFIX}${identity.osnProfileId}`),
            gte(pulseWebSessions.createdAt, began),
          ),
        );
      const [, dropped] = yield* Effect.tryPromise({
        try: () =>
          commitBatchResults(db, [
            db.insert(pulseWebSessions).values({
              id,
              token: tokenHash,
              osnProfileId: identity.osnProfileId,
              osnSub: identity.osnSub,
              email: identity.email,
              handle: identity.handle,
              displayName: identity.displayName,
              avatarUrl: identity.avatarUrl,
              profileCheckedAt: now,
              expiresAt,
              createdAt: now,
            }),
            db
              .delete(pulseWebSessions)
              .where(and(eq(pulseWebSessions.id, id), exists(revokedSince))),
          ]),
        catch: (e) => new WebSessionWriteError({ op: "insert", reason: String(e) }),
      }).pipe(
        Effect.tapError((err) =>
          Effect.logError("web session insert failed", { reason: err.reason }),
        ),
      );
      if (rowsChanged(dropped) > 0) {
        yield* Effect.logInfo("web sign-in refused: the profile's sessions were ended meanwhile");
        return yield* Effect.fail(new WebSessionRevoked());
      }
      yield* Effect.sync(() => metricWebSessionCreated("ok"));
      return { token, expiresAt };
    }).pipe(
      Effect.tapError((err) =>
        Effect.sync(() =>
          metricWebSessionCreated(err._tag === "WebSessionRevoked" ? "revoked" : "error"),
        ),
      ),
      Effect.withSpan("pulse.webSession.create"),
    );
  },

  /**
   * Resolve a cookie value to its identity. A database read cannot mint a
   * session — only the SHA-256 hash is stored, so the lookup hashes first.
   *
   * Expiry is reported, not deleted: `sweepExpired` owns removal, and a read
   * path that wrote would turn every unauthenticated GET into a write.
   */
  validate(token: string): Effect.Effect<ValidatedWebSession, WebSessionInvalid, Db> {
    return Effect.gen(function* () {
      const { db } = yield* Db;
      if (!token) {
        return yield* Effect.fail(new WebSessionInvalid({ reason: "missing" }));
      }
      const tokenHash = yield* hashToken(token);
      const rows = yield* Effect.tryPromise({
        try: () =>
          db.select().from(pulseWebSessions).where(eq(pulseWebSessions.token, tokenHash)).limit(1),
        catch: () => new WebSessionInvalid({ reason: "missing" }),
      });
      const row = rows[0];
      if (!row) {
        return yield* Effect.fail(new WebSessionInvalid({ reason: "missing" }));
      }
      if (row.expiresAt.epochMilliseconds <= currentTime().epochMilliseconds) {
        return yield* Effect.fail(new WebSessionInvalid({ reason: "expired" }));
      }
      return {
        id: row.id,
        osnProfileId: row.osnProfileId,
        osnSub: row.osnSub,
        email: row.email,
        handle: row.handle,
        displayName: row.displayName,
        avatarUrl: row.avatarUrl,
        profileCheckedAt: row.profileCheckedAt,
        expiresAt: row.expiresAt,
      };
    }).pipe(Effect.withSpan("pulse.webSession.validate"));
  },

  /**
   * The session with its handle, display name and avatar as OSN has them,
   * for a response that shows them. Never fails.
   *
   * Columns taken from OSN under five minutes ago are returned as they are.
   * Older ones are asked for again: OSN's answer is written to the row and
   * returned. When OSN does not answer — an error, the wait running out, a
   * profile it does not know — the stored columns are returned and only the
   * checkpoint moves, so the next try is five minutes on rather than on every
   * request. That write is conditional on the checkpoint this request read,
   * so it can never land over an answer another request has just written;
   * OSN's answer is written unconditionally, so a failed try can never keep
   * one out. Both are UPDATEs, so a session signed out meanwhile stays gone.
   *
   * Nothing records a name from here: a creator's name is read from OSN at
   * the write (`lib/creator.ts`).
   */
  refreshProfile(
    session: ValidatedWebSession,
    now: Temporal.Instant = currentTime(),
  ): Effect.Effect<ValidatedWebSession, never, Db> {
    const checked = session.profileCheckedAt;
    if (checked !== null && now.epochMilliseconds - checked.epochMilliseconds < PROFILE_FRESH_MS) {
      return Effect.succeed(session);
    }
    return Effect.gen(function* () {
      const { db } = yield* Db;
      const display = yield* getProfileDisplays([session.osnProfileId]).pipe(
        Effect.map((found) => found.get(session.osnProfileId) ?? null),
        Effect.timeoutOrElse({
          duration: PROFILE_LOOKUP_WAIT,
          orElse: () => Effect.succeed(null),
        }),
        Effect.catch(() => Effect.succeed(null)),
      );

      if (display === null) {
        yield* Effect.logWarning("web session profile lookup unavailable");
        yield* writeProfile(() =>
          db
            .update(pulseWebSessions)
            .set({ profileCheckedAt: now })
            .where(
              and(
                eq(pulseWebSessions.id, session.id),
                checked === null
                  ? isNull(pulseWebSessions.profileCheckedAt)
                  : eq(pulseWebSessions.profileCheckedAt, checked),
              ),
            ),
        );
        yield* Effect.sync(() => metricWebSessionProfileRefreshed("unavailable"));
        return session;
      }

      const profile = {
        handle: display.handle,
        displayName: display.displayName,
        avatarUrl: display.avatarUrl,
      };
      yield* writeProfile(() =>
        db
          .update(pulseWebSessions)
          .set({ ...profile, profileCheckedAt: now })
          .where(eq(pulseWebSessions.id, session.id)),
      );
      yield* Effect.sync(() => metricWebSessionProfileRefreshed("ok"));
      return { ...session, ...profile, profileCheckedAt: now };
    }).pipe(Effect.withSpan("pulse.webSession.refreshProfile"));
  },

  revoke(token: string): Effect.Effect<void, WebSessionWriteError, Db> {
    return Effect.gen(function* () {
      const { db } = yield* Db;
      const tokenHash = yield* hashToken(token);
      yield* Effect.tryPromise({
        try: () => db.delete(pulseWebSessions).where(eq(pulseWebSessions.token, tokenHash)),
        catch: (e) => new WebSessionWriteError({ op: "delete", reason: String(e) }),
      }).pipe(
        Effect.tapError((err) =>
          Effect.logError("web session delete failed", { reason: err.reason }),
        ),
      );
    }).pipe(Effect.withSpan("pulse.webSession.revoke"));
  },

  /**
   * Ends every web session of `osnProfileIds`, the only browser credential
   * Pulse holds, and answers how many ended. Called on `?all=1` sign-out, and
   * by osn-api when the account signs out everywhere else, changes its email,
   * disowns a recovery or asks for its deletion.
   *
   * It leaves one row a profile marking when this happened, for an hour, which
   * refuses a sign-in that began by then ({@link webSessionService.create}). An
   * ID token lives five minutes, so no such sign-in is left when the row goes.
   * A mark's times only move forward. No cookie names a mark: a session is
   * found by the SHA-256 of its cookie, and a mark's token is its own id. The
   * mark is written before the sessions are deleted, since bun:sqlite runs the
   * two one at a time: a sign-in landing between them meets the mark.
   */
  revokeAllForProfiles(
    osnProfileIds: ReadonlyArray<string>,
  ): Effect.Effect<number, WebSessionWriteError, Db> {
    return Effect.gen(function* () {
      if (osnProfileIds.length === 0) return 0;
      const { db } = yield* Db;
      const now = currentTime();
      const createdAt = pulseWebSessions.createdAt.mapToDriverValue(now);
      const expiresAt = pulseWebSessions.expiresAt.mapToDriverValue(
        after(now, REVOKE_MARK_SECONDS * 1000),
      );
      const [, ended] = yield* Effect.tryPromise({
        try: () =>
          commitBatchResults(db, [
            db
              .insert(pulseWebSessions)
              .select(
                sql`select ${REVOKE_MARK_PREFIX} || value, ${REVOKE_MARK_PREFIX} || value, value, '', null, null, null, null, null, ${expiresAt}, ${createdAt} from json_each(${JSON.stringify(osnProfileIds)}) where true`,
              )
              .onConflictDoUpdate({
                target: pulseWebSessions.id,
                set: {
                  createdAt: sql`max(${pulseWebSessions.createdAt}, excluded.created_at)`,
                  expiresAt: sql`max(${pulseWebSessions.expiresAt}, excluded.expires_at)`,
                },
              }),
            db
              .delete(pulseWebSessions)
              .where(
                and(
                  inArray(pulseWebSessions.osnProfileId, jsonEachIn(osnProfileIds)),
                  ne(
                    pulseWebSessions.id,
                    sql`${REVOKE_MARK_PREFIX} || ${pulseWebSessions.osnProfileId}`,
                  ),
                ),
              ),
          ]),
        catch: (e) => new WebSessionWriteError({ op: "revokeAllForProfiles", reason: String(e) }),
      }).pipe(
        Effect.tapError((err) =>
          Effect.logError("web session revokeAllForProfiles failed", { reason: err.reason }),
        ),
      );
      return rowsChanged(ended);
    }).pipe(Effect.withSpan("pulse.webSession.revokeAllForProfiles"));
  },

  /**
   * Prune every session and revoke mark past its expiry (`<= now`). `validate`
   * only *reports* expiry, so without this the table grows without bound. Run
   * by `accountErasure.runLeaveSweeps`. Returns the number of rows deleted.
   */
  sweepExpired(
    now: Temporal.Instant = currentTime(),
  ): Effect.Effect<number, WebSessionWriteError, Db> {
    return Effect.gen(function* () {
      const { db } = yield* Db;
      const result = yield* Effect.tryPromise({
        try: () => db.delete(pulseWebSessions).where(lte(pulseWebSessions.expiresAt, now)),
        catch: (e) => new WebSessionWriteError({ op: "sweep", reason: String(e) }),
      }).pipe(
        Effect.tapError((err) =>
          Effect.logError("web session sweep failed", { reason: err.reason }),
        ),
      );
      const deleted = rowsChanged(result);
      yield* Effect.sync(() => metricWebSessionSwept("ok", deleted));
      yield* Effect.logInfo("web session sweep complete", { deleted });
      return deleted;
    }).pipe(
      Effect.tapError(() => Effect.sync(() => metricWebSessionSwept("error"))),
      Effect.withSpan("pulse.webSession.sweepExpired"),
    );
  },
};
