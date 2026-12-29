import { families, guests, sessions, weddings } from "@cire/db";
import { generateToken, hashToken } from "@shared/crypto/tokens";
import { jsonEachIn, rowsChanged } from "@shared/db-utils";
import { Temporal } from "@shared/temporal";
import { and, eq, exists, gt, isNull, lte, notInArray, sql } from "drizzle-orm";
import { Effect, Data } from "effect";

import { bound, commitBatchResults, DbService, dbQuery } from "../db";
import { weddingIsLive } from "../db/live-wedding";
import { metricSessionCreated, metricSessionSwept } from "../metrics";
import { oneChunk, SWEEP_CHUNKS_PER_RUN, sweepInChunks } from "./chunked-sweep";

export class SessionInvalid extends Data.TaggedError("SessionInvalid")<{
  reason: "missing" | "expired";
}> {}

class SessionWriteError extends Data.TaggedError("SessionWriteError")<{
  op: "insert" | "delete" | "deleteAllForFamily" | "sweep" | "setMember";
  reason: string;
}> {}

const DEFAULT_TTL_SECONDS = 30 * 24 * 60 * 60;

interface CreatedSession {
  token: string;
  expiresAt: Temporal.Instant;
}

interface OpenedSession extends CreatedSession {
  /** The household member it starts with, or null. */
  memberGuestId: string | null;
}

interface ValidatedSession {
  familyId: string;
  expiresAt: Temporal.Instant;
  /** The household member this session chose, or null. */
  memberGuestId: string | null;
}

export const sessionService = {
  /**
   * Mint a session for a household whose claim code the caller has just read.
   * The row is inserted only while the household still has that code, is active
   * and its wedding is live, so a sign-in that began with a code since replaced
   * mints nothing and fails {@link SessionInvalid} `missing`. `memberGuestId`
   * is the member it starts with — set only when the claim chose one for a
   * one-member household. The statement stores them only while they are in the
   * household and no plus-one; otherwise the session starts with no member, as
   * the answer says.
   */
  create(
    household: { readonly familyId: string; readonly publicId: string },
    ttlSeconds: number = DEFAULT_TTL_SECONDS,
    memberGuestId: string | null = null,
  ): Effect.Effect<OpenedSession, SessionWriteError | SessionInvalid, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const token = generateToken();
      const tokenHash = yield* hashToken(token);
      const now = Temporal.Now.instant();
      const expiresAt = now.add({ seconds: ttlSeconds });
      const member = db
        .select({ id: guests.id })
        .from(guests)
        .where(
          and(
            sql`${guests.id} = ${memberGuestId}`,
            eq(guests.familyId, families.id),
            isNull(guests.plusOneOfGuestId),
          ),
        );
      const minted = yield* Effect.tryPromise({
        try: () =>
          Promise.resolve(
            db
              .insert(sessions)
              .select(
                db
                  .select({
                    id: bound(crypto.randomUUID(), sessions.id),
                    familyId: families.id,
                    token: bound(tokenHash, sessions.token),
                    expiresAt: bound(expiresAt, sessions.expiresAt),
                    createdAt: bound(now, sessions.createdAt),
                    memberGuestId: sql<string | null>`${member}`.as(sessions.memberGuestId.name),
                  })
                  .from(families)
                  .innerJoin(weddings, eq(weddings.id, families.weddingId))
                  .where(
                    and(
                      eq(families.id, household.familyId),
                      eq(families.publicId, household.publicId),
                      isNull(families.deactivatedAt),
                      weddingIsLive,
                    ),
                  ),
              )
              .returning({ memberGuestId: sessions.memberGuestId })
              .all(),
          ),
        catch: (e) => new SessionWriteError({ op: "insert", reason: String(e) }),
      }).pipe(
        Effect.tapError((err) =>
          Effect.logError("session insert failed", { reason: err.reason }).pipe(
            Effect.andThen(Effect.sync(() => metricSessionCreated("error"))),
          ),
        ),
      );
      const [opened] = minted;
      if (opened === undefined) {
        return yield* Effect.fail(new SessionInvalid({ reason: "missing" }));
      }
      yield* Effect.sync(() => metricSessionCreated("ok"));
      return { token, expiresAt, memberGuestId: opened.memberGuestId };
    }).pipe(Effect.withSpan("cire.session.create"));
  },

  validate(token: string): Effect.Effect<ValidatedSession, SessionInvalid, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      if (!token) {
        return yield* Effect.fail(new SessionInvalid({ reason: "missing" }));
      }
      const tokenHash = yield* hashToken(token);
      const [row] = yield* dbQuery(() =>
        db
          .select({
            familyId: sessions.familyId,
            expiresAt: sessions.expiresAt,
            memberGuestId: sessions.memberGuestId,
          })
          .from(sessions)
          .innerJoin(families, eq(families.id, sessions.familyId))
          .innerJoin(weddings, eq(weddings.id, families.weddingId))
          .where(and(eq(sessions.token, tokenHash), weddingIsLive))
          .all(),
      );
      if (!row) {
        return yield* Effect.fail(new SessionInvalid({ reason: "missing" }));
      }
      if (row.expiresAt.epochMilliseconds <= Temporal.Now.instant().epochMilliseconds) {
        return yield* Effect.fail(new SessionInvalid({ reason: "expired" }));
      }
      return {
        familyId: row.familyId,
        expiresAt: row.expiresAt,
        memberGuestId: row.memberGuestId ?? null,
      };
    }).pipe(Effect.withSpan("cire.session.validate"));
  },

  revoke(token: string): Effect.Effect<void, SessionWriteError, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const tokenHash = yield* hashToken(token);
      yield* Effect.tryPromise({
        try: () => Promise.resolve(db.delete(sessions).where(eq(sessions.token, tokenHash)).run()),
        catch: (e) => new SessionWriteError({ op: "delete", reason: String(e) }),
      }).pipe(
        Effect.tapError((err) => Effect.logError("session delete failed", { reason: err.reason })),
      );
    }).pipe(Effect.withSpan("cire.session.revoke"));
  },

  /**
   * Rotate a guest session (C6): mint a fresh token for the same family and
   * revoke the presented one, **atomically in a single D1 batch** so there is
   * never a window where both the old and new token are valid (nor one where
   * neither is). Used after `POST /api/account/link` succeeds — a
   * session-fixation defence: any token an attacker may have planted before the
   * legitimate user linked their OSN account is invalidated in the same commit
   * the new cookie is minted.
   *
   * The old token is matched by SHA-256 hash, the same as `revoke`/`validate`.
   * The new row is copied from the old one inside the batch, so a session
   * ended or expired after the caller checked it and before the batch commits
   * (a sign-out, a code change) mints nothing, and the rotation fails
   * {@link SessionInvalid} `missing`, as `validate` would.
   */
  rotate(
    familyId: string,
    oldToken: string,
    ttlSeconds: number = DEFAULT_TTL_SECONDS,
  ): Effect.Effect<CreatedSession, SessionWriteError | SessionInvalid, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const newToken = generateToken();
      const newHash = yield* hashToken(newToken);
      const oldHash = yield* hashToken(oldToken);
      const now = Temporal.Now.instant();
      const expiresAt = now.add({ seconds: ttlSeconds });

      const results = yield* Effect.tryPromise({
        try: () =>
          commitBatchResults(db, [
            db
              .insert(sessions)
              .select(
                db
                  .select({
                    id: bound(crypto.randomUUID(), sessions.id),
                    familyId: sessions.familyId,
                    token: bound(newHash, sessions.token),
                    expiresAt: bound(expiresAt, sessions.expiresAt),
                    createdAt: bound(now, sessions.createdAt),
                    memberGuestId: sessions.memberGuestId,
                  })
                  .from(sessions)
                  .where(
                    and(
                      eq(sessions.token, oldHash),
                      eq(sessions.familyId, familyId),
                      gt(sessions.expiresAt, now),
                    ),
                  ),
              )
              .returning({ id: sessions.id }),
            db.delete(sessions).where(eq(sessions.token, oldHash)),
          ]),
        catch: (e) => new SessionWriteError({ op: "insert", reason: String(e) }),
      }).pipe(
        Effect.tapError((err) =>
          Effect.logError("session rotate failed", { reason: err.reason }).pipe(
            Effect.andThen(Effect.sync(() => metricSessionCreated("error"))),
          ),
        ),
      );
      const minted = results[0] as readonly { id: string }[];
      if (minted.length === 0) {
        return yield* Effect.fail(new SessionInvalid({ reason: "missing" }));
      }

      yield* Effect.sync(() => metricSessionCreated("ok"));
      return { token: newToken, expiresAt };
    }).pipe(Effect.withSpan("cire.session.rotate"));
  },

  /**
   * Set the member of the session behind `token`, which has none, or, with
   * `null`, clear the one it has. Answers whether the session row was written.
   * A member is not written over another, nor when they are not in the session's
   * household or are a plus-one: the statement checks it, since the guest may
   * have picked, or a change moved them, after the caller read the session.
   */
  setMember(
    token: string,
    familyId: string,
    memberGuestId: string | null,
  ): Effect.Effect<boolean, SessionWriteError, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const tokenHash = yield* hashToken(token);
      const open =
        memberGuestId === null
          ? undefined
          : and(
              isNull(sessions.memberGuestId),
              exists(
                db
                  .select({ id: guests.id })
                  .from(guests)
                  .where(
                    and(
                      eq(guests.id, memberGuestId),
                      eq(guests.familyId, familyId),
                      isNull(guests.plusOneOfGuestId),
                    ),
                  ),
              ),
            );
      const written = yield* Effect.tryPromise({
        try: () =>
          Promise.resolve(
            db
              .update(sessions)
              .set({ memberGuestId })
              .where(and(eq(sessions.token, tokenHash), eq(sessions.familyId, familyId), open))
              .returning({ id: sessions.id })
              .all(),
          ),
        catch: (e) => new SessionWriteError({ op: "setMember", reason: String(e) }),
      }).pipe(
        Effect.tapError((err) =>
          Effect.logError("session member write failed", { reason: err.reason }),
        ),
      );
      return written.length > 0;
    }).pipe(Effect.withSpan("cire.session.setMember"));
  },

  /**
   * Record `guestId` as the member the session behind `token` says it is, in
   * one statement that also checks the choice: the guest is a member of the
   * session's own guest household, not a plus-one, and not in one of
   * `excludedWeddings`. Answers whether the session row was written; `false`
   * leaves the caller to find which check refused it.
   */
  chooseMember(
    token: string,
    familyId: string,
    guestId: string,
    excludedWeddings: readonly string[],
  ): Effect.Effect<boolean, SessionWriteError, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const tokenHash = yield* hashToken(token);
      const choosable = db
        .select({ id: guests.id })
        .from(guests)
        .innerJoin(families, eq(families.id, guests.familyId))
        .where(
          and(
            eq(guests.id, guestId),
            eq(guests.familyId, familyId),
            isNull(guests.plusOneOfGuestId),
            eq(families.kind, "guest"),
            excludedWeddings.length > 0
              ? notInArray(families.weddingId, jsonEachIn(excludedWeddings))
              : undefined,
          ),
        );
      const written = yield* Effect.tryPromise({
        try: () =>
          Promise.resolve(
            db
              .update(sessions)
              .set({ memberGuestId: guestId })
              .where(
                and(
                  eq(sessions.token, tokenHash),
                  eq(sessions.familyId, familyId),
                  exists(choosable),
                ),
              )
              .returning({ id: sessions.id })
              .all(),
          ),
        catch: (e) => new SessionWriteError({ op: "setMember", reason: String(e) }),
      }).pipe(
        Effect.tapError((err) =>
          Effect.logError("session member write failed", { reason: err.reason }),
        ),
      );
      return written.length > 0;
    }).pipe(Effect.withSpan("cire.session.chooseMember"));
  },

  revokeAllForFamily(familyId: string): Effect.Effect<void, SessionWriteError, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      yield* Effect.tryPromise({
        try: () =>
          Promise.resolve(db.delete(sessions).where(eq(sessions.familyId, familyId)).run()),
        catch: (e) => new SessionWriteError({ op: "deleteAllForFamily", reason: String(e) }),
      }).pipe(
        Effect.tapError((err) =>
          Effect.logError("session deleteAllForFamily failed", { reason: err.reason }),
        ),
      );
    }).pipe(Effect.withSpan("cire.session.revokeAllForFamily"));
  },

  /**
   * Prune every session whose `expiresAt` has passed (`<= now`). A guest login
   * leaves a row that is dead the moment its 30-day window lapses but is never
   * deleted on the read path (`validate` only *reports* expiry); without this
   * the table grows unbounded. Run from the Worker's `scheduled`
   * cron handler. Boundary is inclusive so a row expiring exactly at `now` is
   * swept. Deletes in chunks, at most `maxChunks` a run
   * ({@link sweepInChunks}). Returns the number of rows deleted.
   */
  sweepExpired(
    now: Temporal.Instant = Temporal.Now.instant(),
    maxChunks: number = SWEEP_CHUNKS_PER_RUN,
  ): Effect.Effect<number, SessionWriteError, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const expired = lte(sessions.expiresAt, now);
      const deleteChunk = Effect.tryPromise({
        try: () =>
          Promise.resolve(
            db
              .delete(sessions)
              .where(oneChunk(db, sessions, expired))
              .run(),
          ),
        catch: (e) => new SessionWriteError({ op: "sweep", reason: String(e) }),
      }).pipe(
        Effect.map(rowsChanged),
        Effect.tap((gone) => Effect.sync(() => metricSessionSwept("ok", gone))),
        Effect.tapError((err) => Effect.logError("session sweep failed", { reason: err.reason })),
      );
      const deleted = yield* sweepInChunks("guest_sessions", maxChunks, deleteChunk);
      yield* Effect.logInfo("session sweep complete", { deleted });
      return deleted;
    }).pipe(
      Effect.tapError(() => Effect.sync(() => metricSessionSwept("error"))),
      Effect.withSpan("cire.session.sweepExpired"),
    );
  },
};
