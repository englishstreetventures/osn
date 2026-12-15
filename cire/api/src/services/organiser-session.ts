import { organiserSessions } from "@cire/db";
import { generateToken, hashToken } from "@shared/crypto/tokens";
import { rowsChanged } from "@shared/db-utils";
import type { OsnIdentity } from "@shared/osn-auth-client/oidc-rp";
import { and, eq, isNull, lte } from "drizzle-orm";
import { Data, Effect } from "effect";

import { commitBatch, DbService, dbQuery } from "../db";
import {
  metricOrganiserSessionCreated,
  metricOrganiserSessionProfileRefreshed,
  metricOrganiserSessionSwept,
} from "../metrics";
import {
  clearLinkedAccountEmailsStatement,
  keepLinkedAccountEmailsStatement,
} from "./linked-account-email";
import type { OsnProfileDisplayResolver } from "./osn-bridge";

export class OrganiserSessionInvalid extends Data.TaggedError("OrganiserSessionInvalid")<{
  reason: "missing" | "expired";
}> {}

class OrganiserSessionWriteError extends Data.TaggedError("OrganiserSessionWriteError")<{
  op: "insert" | "delete" | "deleteAllForProfile" | "sweep" | "refreshProfile";
  reason: string;
}> {}

const DEFAULT_TTL_SECONDS = 7 * 24 * 60 * 60;

const PROFILE_FRESH_MS = 5 * 60 * 1000;

const PROFILE_LOOKUP_WAIT = "1 second";

/**
 * The ID token's profile claims at sign-in — the same shape the shared relying
 * party hands back, named for this file's own vocabulary.
 */
export type OrganiserIdentity = OsnIdentity;

interface CreatedOrganiserSession {
  token: string;
  expiresAt: Date;
}

export interface ValidatedOrganiserSession extends OrganiserIdentity {
  /** The row's id, for the profile refresh's write. Never sent to a client. */
  id: string;
  /** When the profile columns were last taken from OSN; null for never. */
  profileCheckedAt: Date | null;
  expiresAt: Date;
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
   */
  create(
    identity: OrganiserIdentity,
    ttlSeconds: number = DEFAULT_TTL_SECONDS,
  ): Effect.Effect<CreatedOrganiserSession, OrganiserSessionWriteError, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const token = generateToken();
      const tokenHash = yield* hashToken(token);
      const now = new Date();
      const expiresAt = new Date(now.getTime() + ttlSeconds * 1000);
      const session = db
        .insert(organiserSessions)
        .values({
          id: `oss_${crypto.randomUUID()}`,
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
      const insert = (statements: Parameters<typeof commitBatch>[1]) =>
        Effect.tryPromise({
          try: () => commitBatch(db, statements),
          catch: (e) => new OrganiserSessionWriteError({ op: "insert", reason: String(e) }),
        });
      yield* insert([
        session,
        keepLinkedAccountEmailsStatement(db, identity.osnProfileId, identity.email),
      ]).pipe(
        Effect.catchTag("OrganiserSessionWriteError", () =>
          Effect.logWarning("linked account email not kept; the session is made alone").pipe(
            Effect.andThen(insert([session])),
          ),
        ),
        Effect.tapError((err) =>
          Effect.logError("organiser session insert failed", { reason: err.reason }),
        ),
      );
      yield* Effect.sync(() => metricOrganiserSessionCreated("ok"));
      return { token, expiresAt };
    }).pipe(
      Effect.tapError(() => Effect.sync(() => metricOrganiserSessionCreated("error"))),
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
      if (row.expiresAt.getTime() <= Date.now()) {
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
   * and so are the stored ones when no resolver is configured (local dev and
   * the E2E stack build none). Older ones are asked for again through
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
    now: Date = new Date(),
  ): Effect.Effect<ValidatedOrganiserSession, never, DbService> {
    const checked = session.profileCheckedAt;
    if (
      !resolveDisplays ||
      (checked !== null && now.getTime() - checked.getTime() < PROFILE_FRESH_MS)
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
   * Sign out everywhere for one OSN profile. Called on `?all=1` sign-out, and
   * the hook an OSN-side account deletion should reach for: cire holds no other
   * live credential for an organiser. The same batch forgets the address kept
   * for every guest seat the profile's account linked, found by `osnAccountId`
   * too when the caller knows it; the next sign-in keeps it again.
   */
  revokeAllForProfile(
    osnProfileId: string,
    osnAccountId?: string,
  ): Effect.Effect<void, OrganiserSessionWriteError, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      yield* Effect.tryPromise({
        try: () =>
          commitBatch(db, [
            db.delete(organiserSessions).where(eq(organiserSessions.osnProfileId, osnProfileId)),
            clearLinkedAccountEmailsStatement(db, osnProfileId, osnAccountId),
          ]),
        catch: (e) =>
          new OrganiserSessionWriteError({ op: "deleteAllForProfile", reason: String(e) }),
      }).pipe(
        Effect.tapError((err) =>
          Effect.logError("organiser session deleteAllForProfile failed", { reason: err.reason }),
        ),
      );
    }).pipe(Effect.withSpan("cire.organiserSession.revokeAllForProfile"));
  },

  /**
   * Prune every session past its expiry (`<= now`). `validate` only *reports*
   * expiry, so without this the table grows without bound — the same
   * reasoning as the guest sweep. Run from the Worker's `scheduled` cron.
   * Returns the number of rows deleted.
   */
  sweepExpired(
    now: Date = new Date(),
  ): Effect.Effect<number, OrganiserSessionWriteError, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const result = yield* Effect.tryPromise({
        try: () =>
          Promise.resolve(
            db.delete(organiserSessions).where(lte(organiserSessions.expiresAt, now)).run(),
          ),
        catch: (e) => new OrganiserSessionWriteError({ op: "sweep", reason: String(e) }),
      }).pipe(
        Effect.tapError((err) =>
          Effect.logError("organiser session sweep failed", { reason: err.reason }),
        ),
      );
      const deleted = rowsChanged(result);
      yield* Effect.sync(() => metricOrganiserSessionSwept("ok", deleted));
      yield* Effect.logInfo("organiser session sweep complete", { deleted });
      return deleted;
    }).pipe(
      Effect.tapError(() => Effect.sync(() => metricOrganiserSessionSwept("error"))),
      Effect.withSpan("cire.organiserSession.sweepExpired"),
    );
  },
};
