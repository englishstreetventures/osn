import { accounts, rotatedSessions, sessions, users } from "@osn/db/schema";
import { Db, type DbService } from "@osn/db/service";
import { commitBatch, rowsChanged } from "@shared/db-utils";
import { Temporal } from "@shared/temporal";
import {
  and,
  desc,
  eq,
  exists,
  getTableColumns,
  gt,
  inArray,
  isNotNull,
  isNull,
  lte,
  ne,
  or,
  sql,
} from "drizzle-orm";
import { Effect } from "effect";

import { canBatch } from "../../lib/batch";
import { bound } from "../../lib/bound";
import { duration, fromEpochSeconds, now, toEpochSeconds } from "../../lib/clock";
import { ROTATION_RACE_MESSAGE } from "../../lib/grant-failure";
import {
  metricSessionFamilyRevoked,
  metricSessionPasskeylessRefused,
  metricSessionReuseDetected,
  metricSessionRotationRace,
  withAuthTokenRefresh,
  withSessionRotation,
} from "../../metrics";
import { expiredChunk, runRetentionSweep } from "../retention";
import {
  ACCESS_TOKEN_AUDIENCE,
  LAST_USED_AT_COALESCE,
  MAX_SESSIONS_PER_ACCOUNT,
  PENDING_DELETION_TOKEN_AUDIENCE,
  RECOVERY_SESSION_TTL,
  RECOVERY_TOKEN_AUDIENCE,
  ROTATED_SESSION_SWEEP_CHUNK,
  ROTATED_SESSION_SWEEP_MAX_CHUNKS,
  ROTATED_SESSION_SWEEP_PAUSE,
  ROTATION_GRACE,
} from "./constants";
import type { AuthContext } from "./context";
import { AuthError, DatabaseError } from "./errors";
import {
  deriveSessionBinding,
  generateSessionToken,
  genId,
  hashSessionToken,
  signJwt,
  verifyJwt,
} from "./helpers";
import type { AccessTokenClaims } from "./helpers";
import { selectProfileById, type ProfilesModule } from "./profiles";
import { inLiveFamilyOf, ordinarySessionAllowed } from "./sessions";
import type {
  ProfileWithEmail,
  RecoveryFactorAmr,
  RestrictedSessionFactor,
  SessionMeta,
  TokenSet,
} from "./types";

/** The most chunks a tier may ask one sweep pass for. */
export const ROTATED_SESSION_SWEEP_MAX_CHUNKS_CEILING = 200;

/**
 * The tier's per-pass chunk cap, from `OSN_ROTATED_SESSION_SWEEP_MAX_CHUNKS`
 * (`osn/api/wrangler.toml` sets it for staging and production; the Worker's
 * `scheduled` handler reads it). Unset: {@link ROTATED_SESSION_SWEEP_MAX_CHUNKS},
 * which keeps a Workers Free tier inside its 50 D1 queries per invocation,
 * shared by every sweep of one cron tick. A whole number from 1 to
 * {@link ROTATED_SESSION_SWEEP_MAX_CHUNKS_CEILING}: that number, which keeps a
 * Workers Paid tier well inside its 1,000. Anything else is `"invalid"`, for
 * the caller to log and replace with the default.
 */
export function rotatedSweepMaxChunks(raw: string | undefined): number | "invalid" {
  if (raw === undefined || raw === "") return ROTATED_SESSION_SWEEP_MAX_CHUNKS;
  if (!/^[0-9]+$/.test(raw)) return "invalid";
  const chunks = Number(raw);
  return chunks >= 1 && chunks <= ROTATED_SESSION_SWEEP_MAX_CHUNKS_CEILING ? chunks : "invalid";
}

/**
 * Deletes expired `rotated_sessions` rows through `runRetentionSweep`, in
 * chunks of {@link ROTATED_SESSION_SWEEP_CHUNK} with a
 * {@link ROTATED_SESSION_SWEEP_PAUSE} pause between two, and at most
 * `maxChunks` of them (the tier's cap, {@link rotatedSweepMaxChunks}). A pass
 * that ends on a full chunk logs `auth.session.rotated_sweep ended on a full
 * chunk`. A row is expired once `expires_at <= now`: past that, reuse
 * detection ignores it. The chunk's `expires_at` range can use
 * `rotated_sessions_expires_idx`. Each pass, failed or not, is counted under
 * `table: "rotated_sessions"`.
 *
 * Standalone so the Workers `scheduled` handler and the Bun sweeper can run it
 * beside the account-deletion sweeps.
 */
export const runRotatedSessionSweep = (
  opts: { now?: Temporal.Instant; maxChunks?: number } = {},
): Effect.Effect<{ deleted: number }, DatabaseError, Db> =>
  Effect.suspend(() =>
    runRetentionSweep({
      table: "rotated_sessions",
      chunk: expiredChunk(
        rotatedSessions,
        lte(rotatedSessions.expiresAt, (opts.now ?? now()).epochMilliseconds),
      ),
      chunkSize: ROTATED_SESSION_SWEEP_CHUNK,
      maxChunks: opts.maxChunks ?? ROTATED_SESSION_SWEEP_MAX_CHUNKS,
      pauseMs: ROTATED_SESSION_SWEEP_PAUSE.total("milliseconds"),
      span: "auth.session.rotated_sweep",
      fullChunkWarning: "auth.session.rotated_sweep ended on a full chunk",
    }),
  );

export function createTokensModule(ctx: AuthContext, profiles: ProfilesModule) {
  const { config, accessTokenTtl, refreshTokenTtl, passkeyRegisterAllowedAmr } = ctx;
  const { findAccountById, findDefaultProfile } = profiles;

  const audienceFor = (restricted: boolean, deletedAt: number | null): string =>
    restricted
      ? RECOVERY_TOKEN_AUDIENCE
      : deletedAt !== null
        ? PENDING_DELETION_TOKEN_AUDIENCE
        : ACCESS_TOKEN_AUDIENCE;

  const issueAccessToken = (
    profileId: string,
    email: string,
    handle: string,
    displayName: string | null,
    sessionBinding?: string | null,
    audience: string = ACCESS_TOKEN_AUDIENCE,
    ttl: Temporal.Duration = accessTokenTtl,
  ) =>
    Effect.tryPromise({
      try: () => {
        const payload: AccessTokenClaims = {
          sub: profileId,
          aud: audience,
          email,
          handle,
          scope: "openid profile",
        };
        if (displayName !== null) payload["displayName"] = displayName;
        if (sessionBinding) payload["osn_sid"] = sessionBinding;
        return signJwt(
          payload,
          config.jwtPrivateKey,
          config.jwtKid,
          ttl.total("seconds"),
          config.issuerUrl,
        );
      },
      catch: (cause) => new AuthError({ message: String(cause) }),
    });

  const sessionBoundTtl = (
    restrictedUntil: Temporal.Instant | null,
    at: Temporal.Instant,
  ): Temporal.Duration =>
    restrictedUntil === null
      ? accessTokenTtl
      : duration({
          seconds: Math.max(
            1,
            Math.min(
              accessTokenTtl.total("seconds"),
              toEpochSeconds(restrictedUntil) - toEpochSeconds(at),
            ),
          ),
        });

  const evictLeastRecentlyUsed = (
    accountId: string,
    exceptFamilyId: string | null,
  ): Effect.Effect<void, DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      yield* Effect.tryPromise({
        try: async () => {
          const rows = await db
            .select({ id: sessions.id, lastUsedAt: sessions.lastUsedAt })
            .from(sessions)
            .where(
              exceptFamilyId === null
                ? eq(sessions.accountId, accountId)
                : and(eq(sessions.accountId, accountId), ne(sessions.familyId, exceptFamilyId)),
            )
            .orderBy(desc(sessions.lastUsedAt))
            .limit(MAX_SESSIONS_PER_ACCOUNT + 1);
          if (rows.length >= MAX_SESSIONS_PER_ACCOUNT) {
            const evictIds = rows.slice(MAX_SESSIONS_PER_ACCOUNT - 1).map((r) => r.id);
            // oxlint-disable-next-line house/no-unbounded-in-array -- at most two ids: the tail of a MAX_SESSIONS_PER_ACCOUNT + 1 read
            await db.delete(sessions).where(inArray(sessions.id, evictIds));
          }
        },
        catch: (cause) => new DatabaseError({ cause }),
      });
    });

  const makeRoomForSession = (accountId: string): Effect.Effect<void, DatabaseError, Db> =>
    evictLeastRecentlyUsed(accountId, null);

  const reserveSession = (
    accountId: string,
    familyId: string,
    expiresAt: Temporal.Instant,
    sessionMeta: SessionMeta | undefined,
  ): Effect.Effect<string, DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const id = hashSessionToken(generateSessionToken());
      const nowSec = toEpochSeconds(now());
      yield* Effect.tryPromise({
        try: () =>
          db.insert(sessions).values({
            id,
            accountId,
            familyId,
            expiresAt: toEpochSeconds(expiresAt),
            createdAt: nowSec,
            authenticatedAt: nowSec,
            uaLabel: sessionMeta?.uaLabel ?? null,
            lastUsedAt: nowSec,
          }),
        catch: (cause) => new DatabaseError({ cause }),
      });
      return id;
    });

  const makeRoomForReservation = (
    accountId: string,
    familyId: string,
  ): Effect.Effect<void, DatabaseError, Db> => evictLeastRecentlyUsed(accountId, familyId);

  const claimReservation = (
    accountId: string,
    reservedId: string,
    profileId: string,
  ): Effect.Effect<
    { session: TokenSet; profile: ProfileWithEmail } | null,
    AuthError | DatabaseError,
    Db
  > =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const sessionToken = generateSessionToken();
      const sessionId = hashSessionToken(sessionToken);
      const at = now();
      const nowSec = toEpochSeconds(at);
      const profileRead = selectProfileById(db, profileId);
      const claim = db
        .update(sessions)
        .set({
          id: sessionId,
          familyId: genId("sfam_"),
          expiresAt: toEpochSeconds(at.add(refreshTokenTtl)),
          createdAt: nowSec,
          authenticatedAt: nowSec,
          lastUsedAt: nowSec,
        })
        .where(
          and(
            eq(sessions.id, reservedId),
            eq(sessions.accountId, accountId),
            gt(sessions.expiresAt, nowSec),
            exists(
              db
                .select({ one: sql`1` })
                .from(users)
                .innerJoin(accounts, eq(accounts.id, users.accountId))
                .where(
                  and(
                    eq(users.id, profileId),
                    eq(users.accountId, accountId),
                    isNull(accounts.deletedAt),
                  ),
                ),
            ),
          ),
        );
      const release = db
        .delete(sessions)
        .where(and(eq(sessions.id, reservedId), eq(sessions.accountId, accountId)));
      const [profileRows, claimed] = yield* Effect.tryPromise({
        try: async () =>
          canBatch(db)
            ? await db.batch([profileRead, claim, release])
            : ([await profileRead, await claim, await release] as const),
        catch: (cause) => new DatabaseError({ cause }),
      });
      const profile = profileRows[0];
      if (rowsChanged(claimed) !== 1 || !profile || profile.accountId !== accountId) return null;

      const accessToken = yield* issueAccessToken(
        profile.id,
        profile.email,
        profile.handle,
        profile.displayName,
        deriveSessionBinding(sessionId, profile.id),
      );
      return {
        session: {
          accessToken,
          refreshToken: sessionToken,
          expiresIn: accessTokenTtl.total("seconds"),
        },
        profile,
      };
    });

  const issueSession = (
    profileId: string,
    accountId: string,
    email: string,
    handle: string,
    displayName: string | null,
    familyId: string | undefined,
    sessionMeta: SessionMeta | undefined,
    restrictedAmr: RestrictedSessionFactor | null,
    accountDeletedAt: number | null | undefined,
  ): Effect.Effect<TokenSet, AuthError | DatabaseError, Db> =>
    Effect.gen(function* () {
      const restricted = restrictedAmr !== null;
      const deletedAt = restricted
        ? null
        : accountDeletedAt !== undefined
          ? accountDeletedAt
          : ((yield* findAccountById(accountId))?.deletedAt ?? null);
      const sessionToken = generateSessionToken();
      const sessionId = hashSessionToken(sessionToken);
      const at = now();
      const nowSec = toEpochSeconds(at);
      const restrictedUntil = restricted
        ? fromEpochSeconds(nowSec).add(RECOVERY_SESSION_TTL)
        : null;
      const accessToken = yield* issueAccessToken(
        profileId,
        email,
        handle,
        displayName,
        deriveSessionBinding(sessionId, profileId),
        audienceFor(restricted, deletedAt),
        sessionBoundTtl(restrictedUntil, at),
      );
      const fam = familyId ?? genId("sfam_");

      yield* makeRoomForSession(accountId);
      const { db } = yield* Db;

      yield* Effect.tryPromise({
        try: () =>
          db.insert(sessions).values({
            id: sessionId,
            accountId,
            familyId: fam,
            expiresAt: toEpochSeconds(restrictedUntil ?? at.add(refreshTokenTtl)),
            createdAt: nowSec,
            authenticatedAt: nowSec,
            uaLabel: sessionMeta?.uaLabel ?? null,
            lastUsedAt: nowSec,
            restrictedUntil: restrictedUntil === null ? null : toEpochSeconds(restrictedUntil),
            restrictedAmr,
          }),
        catch: (cause) => new DatabaseError({ cause }),
      });

      return {
        accessToken,
        refreshToken: sessionToken,
        expiresIn: sessionBoundTtl(restrictedUntil, at).total("seconds"),
      };
    });

  const issueTokens = (
    profileId: string,
    accountId: string,
    email: string,
    handle: string,
    displayName: string | null,
    familyId?: string,
    sessionMeta?: SessionMeta,
    accountDeletedAt?: number | null,
  ): Effect.Effect<TokenSet, AuthError | DatabaseError, Db> =>
    issueSession(
      profileId,
      accountId,
      email,
      handle,
      displayName,
      familyId,
      sessionMeta,
      null,
      accountDeletedAt,
    );

  const issueRecoverySession = (
    profileId: string,
    accountId: string,
    email: string,
    handle: string,
    displayName: string | null,
    amr: RecoveryFactorAmr,
    sessionMeta?: SessionMeta,
  ): Effect.Effect<TokenSet, AuthError | DatabaseError, Db> =>
    Effect.gen(function* () {
      if (!passkeyRegisterAllowedAmr.has(amr)) {
        return yield* Effect.fail(
          new AuthError({ message: "Recovery factor not permitted for passkey enrolment" }),
        );
      }
      return yield* issueSession(
        profileId,
        accountId,
        email,
        handle,
        displayName,
        undefined,
        sessionMeta,
        amr,
        undefined,
      );
    });

  const issueSignUpSession = (
    profileId: string,
    accountId: string,
    email: string,
    handle: string,
    displayName: string | null,
    sessionMeta?: SessionMeta,
  ): Effect.Effect<TokenSet, AuthError | DatabaseError, Db> =>
    issueSession(
      profileId,
      accountId,
      email,
      handle,
      displayName,
      undefined,
      sessionMeta,
      "signup",
      undefined,
    );

  const verifyRefreshToken = (
    token: string,
    options?: { readonly allowRestricted?: boolean; readonly allowReplaced?: boolean },
  ): Effect.Effect<
    {
      accountId: string;
      familyId: string;
      sessionId: string;
      authenticatedAt: number;
      restrictedUntil: number | null;
      replacedAt: number | null;
    },
    AuthError | DatabaseError,
    Db
  > =>
    Effect.gen(function* () {
      const sessionId = hashSessionToken(token);
      const { db } = yield* Db;

      const result = yield* Effect.tryPromise({
        try: () =>
          db
            .select({
              ...getTableColumns(sessions),
              ordinaryAllowed:
                sql<number>`${ordinarySessionAllowed(db, sessions.accountId)}`.mapWith(Number),
            })
            .from(sessions)
            .where(eq(sessions.id, sessionId))
            .limit(1),
        catch: (cause) => new DatabaseError({ cause }),
      });
      const session = result[0];

      if (!session) {
        yield* detectReuse(sessionId);
        return yield* Effect.fail(new AuthError({ message: "Invalid or expired session" }));
      }

      const at = now();
      const nowSec = toEpochSeconds(at);

      if (Temporal.Instant.compare(at, fromEpochSeconds(session.expiresAt)) >= 0) {
        yield* Effect.tryPromise({
          try: () =>
            db
              .delete(sessions)
              .where(and(eq(sessions.id, sessionId), lte(sessions.expiresAt, nowSec))),
          catch: (cause) => new DatabaseError({ cause }),
        });
        return yield* Effect.fail(new AuthError({ message: "Invalid or expired session" }));
      }

      if (session.restrictedUntil !== null && !options?.allowRestricted) {
        return yield* Effect.fail(new AuthError({ message: "Invalid or expired session" }));
      }

      if (session.replacedAt !== null && !options?.allowReplaced) {
        return yield* Effect.fail(new AuthError({ message: "Invalid or expired session" }));
      }

      if (session.restrictedUntil === null && !session.ordinaryAllowed) {
        metricSessionPasskeylessRefused("session_cookie");
        return yield* Effect.fail(
          new AuthError({ message: "Invalid or expired session", metricResult: "forbidden" }),
        );
      }

      const halfTtl = Math.floor(refreshTokenTtl.total("seconds") / 2);
      const shouldExtend = session.restrictedUntil === null && session.expiresAt - nowSec < halfTtl;
      const lastUsed = fromEpochSeconds(session.lastUsedAt ?? session.createdAt);
      const shouldTouchLastUsed =
        Temporal.Instant.compare(now(), lastUsed.add(LAST_USED_AT_COALESCE)) >= 0;

      if (shouldExtend || shouldTouchLastUsed) {
        const updates: Record<string, number> = {};
        if (shouldExtend) updates["expiresAt"] = toEpochSeconds(at.add(refreshTokenTtl));
        if (shouldTouchLastUsed) updates["lastUsedAt"] = nowSec;
        yield* Effect.tryPromise({
          try: () => db.update(sessions).set(updates).where(eq(sessions.id, sessionId)),
          catch: (cause) => new DatabaseError({ cause }),
        });
      }

      return {
        accountId: session.accountId,
        familyId: session.familyId,
        sessionId,
        authenticatedAt: session.authenticatedAt ?? session.createdAt,
        restrictedUntil: session.restrictedUntil,
        replacedAt: session.replacedAt,
      };
    });

  const findNamedProfile = (
    profileId: string,
  ): Effect.Effect<
    (ProfileWithEmail & { accountDeletedAt: number | null }) | null,
    DatabaseError,
    Db
  > =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const rows = yield* Effect.tryPromise({
        try: () =>
          db
            .select({
              ...getTableColumns(users),
              email: accounts.email,
              lastRecoveredAt: accounts.lastRecoveredAt,
              accountDeletedAt: accounts.deletedAt,
            })
            .from(users)
            .innerJoin(accounts, eq(users.accountId, accounts.id))
            .where(eq(users.id, profileId))
            .limit(1),
        catch: (cause) => new DatabaseError({ cause }),
      });
      return rows[0] ?? null;
    });

  const detectReuse = (sessionHash: string): Effect.Effect<void, DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const at = now();
      const [record] = yield* Effect.tryPromise({
        try: () =>
          db
            .select({
              accountId: rotatedSessions.accountId,
              familyId: rotatedSessions.familyId,
              rotatedAt: rotatedSessions.rotatedAt,
            })
            .from(rotatedSessions)
            .where(
              and(
                eq(rotatedSessions.tokenHash, sessionHash),
                gt(rotatedSessions.expiresAt, at.epochMilliseconds),
              ),
            )
            .limit(1),
        catch: (cause) => new DatabaseError({ cause }),
      });
      if (!record) return;

      const graceEnds = Temporal.Instant.fromEpochMilliseconds(record.rotatedAt).add(
        ROTATION_GRACE,
      );
      if (Temporal.Instant.compare(at, graceEnds) < 0) {
        metricSessionRotationRace();
        yield* Effect.logInfo(
          "Rotated-token replay within grace window — benign concurrent refresh, family preserved",
        );
        return;
      }

      const { accountId, familyId } = record;
      const removeSessions = db.delete(sessions).where(eq(sessions.familyId, familyId));
      const removeRecords = db
        .delete(rotatedSessions)
        .where(
          and(eq(rotatedSessions.accountId, accountId), eq(rotatedSessions.familyId, familyId)),
        );
      const { removed, recordsRemoved } = yield* Effect.tryPromise({
        try: async () => {
          const [sessionsResult, recordsResult] = canBatch(db)
            ? await db.batch([removeSessions, removeRecords])
            : ([await removeSessions, await removeRecords] as const);
          return {
            removed: rowsChanged(sessionsResult),
            recordsRemoved: rowsChanged(recordsResult),
          };
        },
        catch: (cause) => new DatabaseError({ cause }),
      });
      if (removed > 0) {
        metricSessionFamilyRevoked();
        yield* Effect.logWarning("Session token reuse detected — family revoked");
      }
      if (recordsRemoved === 0) return;
      metricSessionReuseDetected();
      if (removed === 0) {
        yield* Effect.logInfo("Session token reuse detected — no session of the family was left");
      }
    }).pipe(Effect.withSpan("auth.session.reuse_detect"));

  const refreshTokens = (
    sessionToken: string,
    profileId?: string,
  ): Effect.Effect<
    { accessToken: string; refreshToken: string; expiresIn: number },
    AuthError | DatabaseError,
    Db
  > =>
    Effect.gen(function* () {
      const {
        accountId,
        familyId,
        sessionId: oldSessionId,
        restrictedUntil: restrictedUntilSec,
        replacedAt,
      } = yield* verifyRefreshToken(sessionToken, { allowRestricted: true, allowReplaced: true });
      const restrictedUntil =
        restrictedUntilSec === null ? null : fromEpochSeconds(restrictedUntilSec);
      const named = profileId === undefined ? null : yield* findNamedProfile(profileId);
      if (profileId !== undefined && named?.accountId !== accountId) {
        return yield* Effect.fail(
          new AuthError({ message: "Invalid or expired session", metricResult: "forbidden" }),
        );
      }
      if (replacedAt !== null && profileId === undefined) {
        return yield* Effect.fail(
          new AuthError({ message: "Invalid or expired session", metricResult: "forbidden" }),
        );
      }
      const namedOwnLive =
        named !== null && named.accountDeletedAt === null && restrictedUntil === null;
      const profile = namedOwnLive ? named : yield* findDefaultProfile(accountId);
      if (!profile) {
        return yield* Effect.fail(new AuthError({ message: "Profile not found" }));
      }

      const newSessionToken = generateSessionToken();
      const newSessionId = hashSessionToken(newSessionToken);

      const at = now();
      const nowMs = at.epochMilliseconds;
      const nowSec = toEpochSeconds(at);

      const accessToken = yield* issueAccessToken(
        profile.id,
        profile.email,
        profile.handle,
        profile.displayName,
        deriveSessionBinding(newSessionId, profile.id),
        audienceFor(restrictedUntil !== null, profile.accountDeletedAt ?? null),
        sessionBoundTtl(restrictedUntil, at),
      );

      const { db } = yield* Db;
      const oldRow = eq(sessions.id, oldSessionId);
      const newRow = eq(sessions.id, newSessionId);
      const refusedOnceMarked = replacedAt === null && !namedOwnLive;
      const profileStands = exists(
        db
          .select({ one: sql`1` })
          .from(users)
          .where(and(eq(users.id, profile.id), eq(users.accountId, sessions.accountId))),
      );

      const mint = () =>
        db.insert(sessions).select(
          db
            .select({
              id: bound(newSessionId, sessions.id),
              accountId: sessions.accountId,
              familyId: sessions.familyId,
              expiresAt: sql<number>`coalesce(${sessions.restrictedUntil}, ${toEpochSeconds(
                at.add(refreshTokenTtl),
              )})`
                .mapWith(Number)
                .as(sessions.expiresAt.name),
              createdAt: bound(nowSec, sessions.createdAt),
              authenticatedAt: sql<number>`coalesce(${sessions.authenticatedAt}, ${
                sessions.createdAt
              })`
                .mapWith(Number)
                .as(sessions.authenticatedAt.name),
              uaLabel: sessions.uaLabel,
              lastUsedAt: bound(nowSec, sessions.lastUsedAt),
              restrictedUntil: sessions.restrictedUntil,
              restrictedAmr: sessions.restrictedAmr,
              replacedAt: sessions.replacedAt,
            })
            .from(sessions)
            .where(refusedOnceMarked ? and(oldRow, isNull(sessions.replacedAt)) : oldRow),
        );
      const record = () =>
        db.insert(rotatedSessions).select(
          db
            .select({
              tokenHash: bound(oldSessionId, rotatedSessions.tokenHash),
              familyId: bound(familyId, rotatedSessions.familyId),
              accountId: bound(accountId, rotatedSessions.accountId),
              rotatedAt: bound(nowMs, rotatedSessions.rotatedAt),
              expiresAt: bound(
                at.add(refreshTokenTtl).epochMilliseconds,
                rotatedSessions.expiresAt,
              ),
            })
            .from(sessions)
            .where(newRow),
        );
      const swap = () =>
        db.delete(sessions).where(
          and(
            oldRow,
            exists(
              db
                .select({ one: sql`1` })
                .from(sessions)
                .where(newRow),
            ),
            profileStands,
            or(isNotNull(sessions.restrictedUntil), ordinarySessionAllowed(db, sessions.accountId)),
          ),
        );

      const ownRecord = and(
        eq(rotatedSessions.tokenHash, oldSessionId),
        eq(rotatedSessions.rotatedAt, nowMs),
      );

      let newRowLeft = false;
      let recordLeft = false;
      const written = yield* Effect.tryPromise({
        try: async () => {
          if (canBatch(db)) {
            const [, recorded, swapped] = await db.batch([mint(), record(), swap()]);
            return { recorded: rowsChanged(recorded), swapped: rowsChanged(swapped) };
          }
          let recordLanded = false;
          try {
            await mint();
            const recorded = rowsChanged(await record());
            recordLanded = recorded === 1;
            const swapped = rowsChanged(await swap());
            return { recorded, swapped };
          } catch (error) {
            await db
              .delete(sessions)
              .where(newRow)
              .then(
                () => undefined,
                () => {
                  newRowLeft = true;
                },
              );
            if (recordLanded) {
              await db
                .delete(rotatedSessions)
                .where(ownRecord)
                .then(
                  () => undefined,
                  () => {
                    recordLeft = true;
                  },
                );
            }
            throw error;
          }
        },
        catch: (cause) => new DatabaseError({ cause }),
      }).pipe(
        Effect.tapError(() => {
          const restricted = { restricted: String(restrictedUntil !== null) };
          return Effect.all([
            newRowLeft
              ? Effect.logError(
                  "Refresh rotation could not remove its own new session after a failed write",
                ).pipe(Effect.annotateLogs(restricted))
              : Effect.void,
            recordLeft
              ? Effect.logError(
                  "Refresh rotation could not remove its own rotation record after a failed write",
                ).pipe(Effect.annotateLogs(restricted))
              : Effect.void,
          ]);
        }),
      );

      if (written.swapped === 0) {
        yield* Effect.tryPromise({
          try: () =>
            commitBatch(db, [
              db.delete(sessions).where(newRow),
              ...(written.recorded === 1 ? [db.delete(rotatedSessions).where(ownRecord)] : []),
            ]),
          catch: (cause) => new DatabaseError({ cause }),
        });
        metricSessionRotationRace();
        yield* Effect.logInfo(
          "Refresh rotation CAS lost to a concurrent grant — benign race, family preserved",
        );
        return yield* Effect.fail(new AuthError({ message: ROTATION_RACE_MESSAGE }));
      }

      return {
        accessToken,
        refreshToken: newSessionToken,
        expiresIn: sessionBoundTtl(restrictedUntil, at).total("seconds"),
      };
    }).pipe(withSessionRotation, withAuthTokenRefresh);

  const verifyTokenWithAudience = (
    token: string,
    audience: string,
  ): Effect.Effect<
    {
      profileId: string;
      email: string;
      handle: string;
      displayName: string | null;
      sessionBinding: string | null;
    },
    AuthError
  > =>
    Effect.gen(function* () {
      const payload = yield* Effect.tryPromise({
        try: () => verifyJwt(token, config.jwtPublicKey, config.issuerUrl),
        catch: () => new AuthError({ message: "Invalid or expired access token" }),
      });
      if (
        typeof payload["sub"] !== "string" ||
        typeof payload["email"] !== "string" ||
        typeof payload["handle"] !== "string" ||
        payload["aud"] !== audience
      ) {
        return yield* Effect.fail(new AuthError({ message: "Invalid token claims" }));
      }
      return {
        profileId: payload["sub"],
        email: payload["email"],
        handle: payload["handle"],
        displayName: typeof payload["displayName"] === "string" ? payload["displayName"] : null,
        sessionBinding: typeof payload["osn_sid"] === "string" ? payload["osn_sid"] : null,
      };
    });

  const verifyAccessToken = (token: string) =>
    verifyTokenWithAudience(token, ACCESS_TOKEN_AUDIENCE);

  const verifyRecoveryAccessToken = (token: string) =>
    verifyTokenWithAudience(token, RECOVERY_TOKEN_AUDIENCE);

  const verifyPendingDeletionAccessToken = (token: string) =>
    verifyTokenWithAudience(token, PENDING_DELETION_TOKEN_AUDIENCE);

  const liftSessionRestriction = (
    db: DbService["db"],
    accountId: string,
    sessionHash: string,
    at: Temporal.Instant,
  ) =>
    db
      .update(sessions)
      .set({
        restrictedUntil: null,
        restrictedAmr: null,
        expiresAt: toEpochSeconds(at.add(refreshTokenTtl)),
      })
      .where(
        and(
          inLiveFamilyOf(db, sessionHash),
          eq(sessions.accountId, accountId),
          isNotNull(sessions.restrictedUntil),
          gt(sessions.expiresAt, toEpochSeconds(at)),
        ),
      );

  return {
    issueAccessToken,
    issueTokens,
    issueRecoverySession,
    issueSignUpSession,
    reserveSession,
    makeRoomForReservation,
    claimReservation,
    verifyRefreshToken,
    refreshTokens,
    verifyAccessToken,
    verifyRecoveryAccessToken,
    verifyPendingDeletionAccessToken,
    liftSessionRestriction,
  };
}

export type TokensModule = ReturnType<typeof createTokensModule>;
