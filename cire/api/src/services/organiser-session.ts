import { guestAccountLinks, organiserSessions } from "@cire/db";
import { generateToken, hashToken } from "@shared/crypto/tokens";
import { rowsChanged } from "@shared/db-utils";
import type { OsnIdentity } from "@shared/osn-auth-client/oidc-rp";
import { Temporal } from "@shared/temporal";
import { and, eq, exists, gt, gte, isNull, lte, ne, not, sql, type SQL } from "drizzle-orm";
import { Data, Effect } from "effect";

import { commitBatch, commitBatchResults, DbService, dbQuery } from "../db";
import {
  metricOrganiserSessionCreated,
  metricOrganiserSessionProfileRefreshed,
  metricOrganiserSessionSwept,
} from "../metrics";
import { oneChunk, SWEEP_CHUNKS_PER_RUN, sweepInChunks } from "./chunked-sweep";
import {
  clearLinkedAccountEmailsStatement,
  clearViaLinkFor,
  keepLinkedAccountEmailsStatement,
} from "./linked-account-email";
import type { OsnProfileDisplayResolver } from "./osn-bridge";

export class OrganiserSessionInvalid extends Data.TaggedError("OrganiserSessionInvalid")<{
  reason: "missing" | "expired";
}> {}

class OrganiserSessionRevoked extends Data.TaggedError("OrganiserSessionRevoked")<{}> {}

export class OrganiserSessionWriteError extends Data.TaggedError("OrganiserSessionWriteError")<{
  op: "insert" | "delete" | "revokeAllForProfile" | "sweep" | "refreshProfile";
  reason: string;
}> {}

const DEFAULT_TTL_SECONDS = 7 * 24 * 60 * 60;

const REVOKE_MARK_SECONDS = 60 * 60;

const REVOKE_IDS_KEPT = 8;

const revokeMarkId = (osnProfileId: string): string => `osr_${osnProfileId}`;

const PROFILE_FRESH_MS = 5 * 60 * 1000;

const PROFILE_LOOKUP_WAIT = "1 second";

/**
 * The ID token's profile claims at sign-in — the same shape the shared relying
 * party hands back, named for this file's own vocabulary.
 */
export type OrganiserIdentity = OsnIdentity;

interface CreatedOrganiserSession {
  token: string;
  expiresAt: Temporal.Instant;
}

export interface ValidatedOrganiserSession extends OrganiserIdentity {
  /** The row's id, for the profile refresh's write. Never sent to a client. */
  id: string;
  /** When the profile columns were last taken from OSN; null for never. */
  profileCheckedAt: Temporal.Instant | null;
  expiresAt: Temporal.Instant;
}

function writeProfile<T>(write: () => T | Promise<T>): Effect.Effect<void> {
  return Effect.tryPromise({
    try: () => Promise.resolve(write()),
    catch: (e) => new OrganiserSessionWriteError({ op: "refreshProfile", reason: String(e) }),
  }).pipe(
    Effect.asVoid,
    Effect.catch((err) =>
      Effect.logError("organiser session profile refresh write failed", { reason: err.reason }),
    ),
  );
}

export const organiserSessionService = {
  /**
   * The session of one sign-in, made in one batch with the keeping of its
   * address for the guest seats its account linked
   * ({@link keepLinkedAccountEmailsStatement}). When that batch fails, the
   * session is made alone and the links stay as they were until the next
   * sign-in, so nothing about a link can stop someone signing in.
   *
   * `began` is when the sign-in came back to cire, before its code was
   * exchanged. When the profile's sessions were revoked in that second or
   * since ({@link organiserSessionService.revokeAllForProfile}), the same batch
   * takes the session away again and keeps no address, and the sign-in fails
   * with `OrganiserSessionRevoked`.
   */
  create(
    identity: OrganiserIdentity,
    began: Temporal.Instant,
    ttlSeconds: number = DEFAULT_TTL_SECONDS,
  ): Effect.Effect<
    CreatedOrganiserSession,
    OrganiserSessionWriteError | OrganiserSessionRevoked,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const id = `oss_${crypto.randomUUID()}`;
      const token = generateToken();
      const tokenHash = yield* hashToken(token);
      const now = Temporal.Now.instant();
      const expiresAt = now.add({ seconds: ttlSeconds });
      const session = db
        .insert(organiserSessions)
        .values({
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
        })
        .onConflictDoNothing({ target: organiserSessions.id });
      const dropIfRevoked = db.delete(organiserSessions).where(
        and(
          eq(organiserSessions.id, id),
          exists(
            db
              .select({ id: organiserSessions.id })
              .from(organiserSessions)
              .where(
                and(
                  eq(organiserSessions.id, revokeMarkId(identity.osnProfileId)),
                  gte(organiserSessions.createdAt, began),
                ),
              ),
          ),
        ),
      );
      const insert = (also: Parameters<typeof commitBatch>[1]) =>
        Effect.tryPromise({
          try: () => commitBatchResults(db, [session, dropIfRevoked, ...also]),
          catch: (e) => new OrganiserSessionWriteError({ op: "insert", reason: String(e) }),
        });
      const [, dropped] = yield* insert([
        keepLinkedAccountEmailsStatement(db, identity.osnProfileId, identity.email, id),
      ]).pipe(
        Effect.catchTag("OrganiserSessionWriteError", () =>
          Effect.logWarning("linked account email not kept; the session is made alone").pipe(
            Effect.andThen(insert([])),
          ),
        ),
        Effect.tapError((err) =>
          Effect.logError("organiser session insert failed", { reason: err.reason }),
        ),
      );
      if (rowsChanged(dropped) > 0) {
        yield* Effect.logInfo("organiser sign-in refused: the profile's sessions were revoked");
        return yield* Effect.fail(new OrganiserSessionRevoked());
      }
      yield* Effect.sync(() => metricOrganiserSessionCreated("ok"));
      return { token, expiresAt };
    }).pipe(
      Effect.tapError((err) =>
        Effect.sync(() =>
          metricOrganiserSessionCreated(
            err._tag === "OrganiserSessionRevoked" ? "revoked" : "error",
          ),
        ),
      ),
      Effect.withSpan("cire.organiserSession.create"),
    );
  },

  validate(
    token: string,
  ): Effect.Effect<ValidatedOrganiserSession, OrganiserSessionInvalid, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      if (!token) {
        return yield* Effect.fail(new OrganiserSessionInvalid({ reason: "missing" }));
      }
      const tokenHash = yield* hashToken(token);
      const [row] = yield* dbQuery(() =>
        db.select().from(organiserSessions).where(eq(organiserSessions.token, tokenHash)).all(),
      );
      if (!row) {
        return yield* Effect.fail(new OrganiserSessionInvalid({ reason: "missing" }));
      }
      if (row.expiresAt.epochMilliseconds <= Temporal.Now.instant().epochMilliseconds) {
        return yield* Effect.fail(new OrganiserSessionInvalid({ reason: "expired" }));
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
    }).pipe(Effect.withSpan("cire.organiserSession.validate"));
  },

  /**
   * The session with its handle, display name and photo as OSN has them, for
   * a response that shows them. Never fails.
   *
   * Columns taken from OSN under five minutes ago are returned as they are,
   * and so are the stored ones when no resolver is configured (local dev
   * without an ARC key builds none). Older ones are asked for again through
   * `resolveDisplays`, which must be uncached: a cache in front would add its
   * own life to the five minutes. OSN's answer is written to the row and
   * returned. When OSN does not answer — the resolver fails soft, so an error,
   * the wait running out and a profile it does not know all look the same —
   * the stored columns are returned and only the checkpoint moves, so the next
   * try is five minutes on rather than on every request. That write is
   * conditional on the checkpoint this request read, so it can never land over
   * an answer another request has just written; OSN's answer is written
   * unconditionally, so a failed try can never keep one out. Both are UPDATEs,
   * so a session signed out meanwhile stays gone.
   */
  refreshProfile(
    session: ValidatedOrganiserSession,
    resolveDisplays: OsnProfileDisplayResolver | undefined,
    now: Temporal.Instant = Temporal.Now.instant(),
  ): Effect.Effect<ValidatedOrganiserSession, never, DbService> {
    const checked = session.profileCheckedAt;
    if (
      !resolveDisplays ||
      (checked !== null && now.epochMilliseconds - checked.epochMilliseconds < PROFILE_FRESH_MS)
    ) {
      return Effect.succeed(session);
    }
    return Effect.gen(function* () {
      const db = yield* DbService;
      const display = yield* Effect.tryPromise((signal) =>
        resolveDisplays([session.osnProfileId], { signal }),
      ).pipe(
        Effect.map((found) => found.get(session.osnProfileId) ?? null),
        Effect.timeoutOrElse({
          duration: PROFILE_LOOKUP_WAIT,
          orElse: () => Effect.succeed(null),
        }),
        Effect.catch(() => Effect.succeed(null)),
      );

      if (display === null) {
        yield* Effect.logWarning("organiser session profile lookup unavailable");
        yield* writeProfile(() =>
          db
            .update(organiserSessions)
            .set({ profileCheckedAt: now })
            .where(
              and(
                eq(organiserSessions.id, session.id),
                checked === null
                  ? isNull(organiserSessions.profileCheckedAt)
                  : eq(organiserSessions.profileCheckedAt, checked),
              ),
            )
            .run(),
        );
        yield* Effect.sync(() => metricOrganiserSessionProfileRefreshed("unavailable"));
        return session;
      }

      const profile = {
        handle: display.handle,
        displayName: display.displayName,
        avatarUrl: display.avatarUrl,
      };
      yield* writeProfile(() =>
        db
          .update(organiserSessions)
          .set({ ...profile, profileCheckedAt: now })
          .where(eq(organiserSessions.id, session.id))
          .run(),
      );
      yield* Effect.sync(() => metricOrganiserSessionProfileRefreshed("ok"));
      return { ...session, ...profile, profileCheckedAt: now };
    }).pipe(Effect.withSpan("cire.organiserSession.refreshProfile"));
  },

  revoke(token: string): Effect.Effect<void, OrganiserSessionWriteError, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const tokenHash = yield* hashToken(token);
      yield* Effect.tryPromise({
        try: () =>
          Promise.resolve(
            db.delete(organiserSessions).where(eq(organiserSessions.token, tokenHash)).run(),
          ),
        catch: (e) => new OrganiserSessionWriteError({ op: "delete", reason: String(e) }),
      }).pipe(
        Effect.tapError((err) =>
          Effect.logError("organiser session delete failed", { reason: err.reason }),
        ),
      );
    }).pipe(Effect.withSpan("cire.organiserSession.revoke"));
  },

  /**
   * Sign out everywhere for one OSN profile and, with `links: "delete"`, delete
   * the guest links it made. Called on `?all=1` sign-out, and
   * the hook an OSN-side account deletion should reach for: cire holds no other
   * live credential for an organiser. The same batch forgets the address kept
   * for every guest seat the profile's account linked, found by `osnAccountId`
   * too when the caller knows it; the next sign-in keeps it again. It also
   * leaves a row marking when this happened, for an hour, which refuses a
   * sign-in that began by then ({@link organiserSessionService.create}). An ID
   * token lives five minutes, so no such sign-in is left when the row goes.
   *
   * The mark's time only moves forward, and the mark holds the ids of the
   * profile's last eight requests. `requestId` is the caller's own, the same in
   * every try of one request: one the mark holds already changes nothing. A
   * request no later than the mark ends no session, since every session left
   * began after the mark, and leaves the addresses such a session's sign-in
   * stored. A caller with no id gets a new one each time.
   *
   * `links` is for one profile of an account that lives on, and leaves every
   * address alone, since the account's address stands. `"delete"`, for a
   * profile that is gone, deletes the guest links it made in the same batch,
   * with the "signed in" mark on their replies, whatever the revoke mark holds:
   * a deleted profile's id never comes back. `"keep"` ends the sessions alone.
   */
  revokeAllForProfile(
    osnProfileId: string,
    osnAccountId?: string,
    requestId: string = crypto.randomUUID(),
    links?: "delete" | "keep",
  ): Effect.Effect<void, OrganiserSessionWriteError, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const now = Temporal.Now.instant();
      const mark = revokeMarkId(osnProfileId);
      const holdsId = gt(sql`instr(${organiserSessions.token}, ${requestId})`, 0);
      const marked = (held: SQL) =>
        exists(
          db
            .select({ id: organiserSessions.id })
            .from(organiserSessions)
            .where(and(eq(organiserSessions.id, mark), held)),
        );
      const seen = marked(holdsId);
      const later = marked(gte(organiserSessions.createdAt, now));
      const own = and(
        eq(organiserSessions.osnProfileId, osnProfileId),
        ne(organiserSessions.id, mark),
      );
      const linksMade = eq(guestAccountLinks.osnProfileId, osnProfileId);
      yield* Effect.tryPromise({
        try: () =>
          commitBatch(db, [
            ...(links === undefined
              ? [
                  clearLinkedAccountEmailsStatement(db, osnProfileId, osnAccountId, {
                    seen,
                    later,
                    at: sql`(select ${organiserSessions.createdAt} from ${organiserSessions} where ${organiserSessions.id} = ${mark})`,
                    signedIn: exists(
                      db.select({ id: organiserSessions.id }).from(organiserSessions).where(own),
                    ),
                  }),
                ]
              : []),
            ...(links === "delete"
              ? [clearViaLinkFor(db, linksMade), db.delete(guestAccountLinks).where(linksMade)]
              : []),
            db.delete(organiserSessions).where(and(own, not(seen), not(later))),
            db
              .insert(organiserSessions)
              .values({
                id: mark,
                token: `${mark} ${requestId}`,
                osnProfileId,
                osnSub: "",
                expiresAt: now.add({ seconds: REVOKE_MARK_SECONDS }),
                createdAt: now,
              })
              .onConflictDoUpdate({
                target: organiserSessions.id,
                set: {
                  token: sql`substr(excluded.token || substr(${organiserSessions.token}, ${mark.length + 1}), 1, ${mark.length + REVOKE_IDS_KEPT * (requestId.length + 1)})`,
                  createdAt: sql`max(${organiserSessions.createdAt}, excluded.created_at)`,
                  expiresAt: sql`max(${organiserSessions.expiresAt}, excluded.expires_at)`,
                },
                setWhere: not(holdsId),
              }),
          ]),
        catch: (e) =>
          new OrganiserSessionWriteError({ op: "revokeAllForProfile", reason: String(e) }),
      }).pipe(
        Effect.tapError((err) =>
          Effect.logError("organiser session revokeAllForProfile failed", { reason: err.reason }),
        ),
      );
    }).pipe(Effect.withSpan("cire.organiserSession.revokeAllForProfile"));
  },

  /**
   * Prune every session past its expiry (`<= now`). `validate` only *reports*
   * expiry, so without this the table grows without bound — the same
   * reasoning as the guest sweep. Run from the Worker's `scheduled` cron.
   * Deletes in chunks, at most `maxChunks` a run ({@link sweepInChunks}).
   * Returns the number of rows deleted.
   */
  sweepExpired(
    now: Temporal.Instant = Temporal.Now.instant(),
    maxChunks: number = SWEEP_CHUNKS_PER_RUN,
  ): Effect.Effect<number, OrganiserSessionWriteError, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const expired = lte(organiserSessions.expiresAt, now);
      const deleteChunk = Effect.tryPromise({
        try: () =>
          Promise.resolve(
            db
              .delete(organiserSessions)
              .where(oneChunk(db, organiserSessions, expired))
              .run(),
          ),
        catch: (e) => new OrganiserSessionWriteError({ op: "sweep", reason: String(e) }),
      }).pipe(
        Effect.map(rowsChanged),
        Effect.tap((gone) => Effect.sync(() => metricOrganiserSessionSwept("ok", gone))),
        Effect.tapError((err) =>
          Effect.logError("organiser session sweep failed", { reason: err.reason }),
        ),
      );
      const deleted = yield* sweepInChunks("organiser_sessions", maxChunks, deleteChunk);
      yield* Effect.logInfo("organiser session sweep complete", { deleted });
      return deleted;
    }).pipe(
      Effect.tapError(() => Effect.sync(() => metricOrganiserSessionSwept("error"))),
      Effect.withSpan("cire.organiserSession.sweepExpired"),
    );
  },
};
