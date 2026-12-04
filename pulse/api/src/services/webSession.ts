import { pulseWebSessions } from "@pulse/db/schema";
import { Db } from "@pulse/db/service";
import { generateToken, hashToken } from "@shared/crypto/tokens";
import { rowsChanged } from "@shared/db-utils";
import type { OsnIdentity } from "@shared/osn-auth-client/oidc-rp";
import { and, eq, isNull, lte } from "drizzle-orm";
import { Data, Effect } from "effect";

import {
  metricWebSessionCreated,
  metricWebSessionProfileRefreshed,
  metricWebSessionSwept,
} from "../metrics";
import { getProfileDisplays } from "./graphBridge";

class WebSessionInvalid extends Data.TaggedError("WebSessionInvalid")<{
  reason: "missing" | "expired";
}> {}

class WebSessionWriteError extends Data.TaggedError("WebSessionWriteError")<{
  op: "insert" | "delete" | "deleteAllForProfile" | "sweep" | "refreshProfile";
  reason: string;
}> {}

/**
 * Seven days, matching cire's organiser session.
 *
 * Renewal costs the user nothing: while their OSN session is alive — thirty
 * days — the OIDC redirect round-trips without a prompt, so a lapsed Pulse
 * session is an invisible flicker, not a passkey ceremony. Short window, free
 * renewal.
 */
const DEFAULT_TTL_SECONDS = 7 * 24 * 60 * 60;

/**
 * How long the row's profile columns are shown before OSN is asked again: an
 * access token's life, so a bearer caller and a cookie caller see a rename
 * within the same window.
 */
const PROFILE_FRESH_MS = 5 * 60 * 1000;

/**
 * How long a profile refresh waits for OSN. Past it the stored columns stand
 * and the lookup is aborted. Chosen, not measured: well above a healthy
 * service-to-service call, well below a stalled page.
 */
const PROFILE_LOOKUP_WAIT = "1 second";

/**
 * The ID token's profile claims at sign-in — the same shape the shared relying
 * party hands back, named for this file's own vocabulary.
 */
export type WebIdentity = OsnIdentity;

interface CreatedWebSession {
  token: string;
  expiresAt: Date;
}

export interface ValidatedWebSession extends WebIdentity {
  /** The row's id, for the profile refresh's write. Never sent to a client. */
  id: string;
  /** When the profile columns were last taken from OSN; null for never. */
  profileCheckedAt: Date | null;
  expiresAt: Date;
}

/**
 * Run a profile-refresh UPDATE. A failure is logged and swallowed: the answer
 * stands, and the checkpoint not moving means the next request tries again.
 */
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
  create(
    identity: WebIdentity,
    ttlSeconds: number = DEFAULT_TTL_SECONDS,
  ): Effect.Effect<CreatedWebSession, WebSessionWriteError, Db> {
    return Effect.gen(function* () {
      const { db } = yield* Db;
      const token = generateToken();
      const tokenHash = yield* hashToken(token);
      const now = new Date();
      const expiresAt = new Date(now.getTime() + ttlSeconds * 1000);
      yield* Effect.tryPromise({
        try: () =>
          db.insert(pulseWebSessions).values({
            id: `pws_${crypto.randomUUID()}`,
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
        catch: (e) => new WebSessionWriteError({ op: "insert", reason: String(e) }),
      }).pipe(
        Effect.tapError((err) =>
          Effect.logError("web session insert failed", { reason: err.reason }),
        ),
      );
      yield* Effect.sync(() => metricWebSessionCreated("ok"));
      return { token, expiresAt };
    }).pipe(
      Effect.tapError(() => Effect.sync(() => metricWebSessionCreated("error"))),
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
        // A failed read is indistinguishable from no row to the caller: both
        // mean "not signed in". Nothing here is worth a 500.
        catch: () => new WebSessionInvalid({ reason: "missing" }),
      });
      const row = rows[0];
      if (!row) {
        return yield* Effect.fail(new WebSessionInvalid({ reason: "missing" }));
      }
      if (row.expiresAt.getTime() <= Date.now()) {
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
    now: Date = new Date(),
  ): Effect.Effect<ValidatedWebSession, never, Db> {
    const checked = session.profileCheckedAt;
    if (checked !== null && now.getTime() - checked.getTime() < PROFILE_FRESH_MS) {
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
   * Sign out everywhere for one OSN profile. Called on `?all=1` sign-out, and
   * the hook an OSN-side account deletion or OIDC connection revocation should
   * reach for: this is the only browser credential Pulse holds.
   */
  revokeAllForProfile(osnProfileId: string): Effect.Effect<void, WebSessionWriteError, Db> {
    return Effect.gen(function* () {
      const { db } = yield* Db;
      yield* Effect.tryPromise({
        try: () =>
          db.delete(pulseWebSessions).where(eq(pulseWebSessions.osnProfileId, osnProfileId)),
        catch: (e) => new WebSessionWriteError({ op: "deleteAllForProfile", reason: String(e) }),
      }).pipe(
        Effect.tapError((err) =>
          Effect.logError("web session deleteAllForProfile failed", { reason: err.reason }),
        ),
      );
    }).pipe(Effect.withSpan("pulse.webSession.revokeAllForProfile"));
  },

  /**
   * Prune every session past its expiry (`<= now`). `validate` only *reports*
   * expiry, so without this the table grows without bound. Returns the number
   * of rows deleted.
   */
  sweepExpired(now: Date = new Date()): Effect.Effect<number, WebSessionWriteError, Db> {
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
