/**
 * Token issuance, server-side session refresh + rotation (Copenhagen Book
 * C1), rotated-token reuse detection (C2), and access-token verification.
 */

import { accounts, rotatedSessions, sessions, users } from "@osn/db/schema";
import { Db, type DbService } from "@osn/db/service";
import { commitBatch, rowsChanged } from "@shared/db-utils";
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
  LAST_USED_AT_COALESCE_MS,
  MAX_SESSIONS_PER_ACCOUNT,
  PENDING_DELETION_TOKEN_AUDIENCE,
  RECOVERY_SESSION_TTL_SEC,
  RECOVERY_TOKEN_AUDIENCE,
  ROTATED_SESSION_SWEEP_CHUNK,
  ROTATED_SESSION_SWEEP_MAX_CHUNKS,
  ROTATED_SESSION_SWEEP_PAUSE_MS,
  ROTATION_GRACE_MS,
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
 * {@link ROTATED_SESSION_SWEEP_PAUSE_MS} pause between two, and at most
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
  opts: { nowMs?: number; maxChunks?: number } = {},
): Effect.Effect<{ deleted: number }, DatabaseError, Db> =>
  Effect.suspend(() =>
    runRetentionSweep({
      table: "rotated_sessions",
      chunk: expiredChunk(
        rotatedSessions,
        lte(rotatedSessions.expiresAt, opts.nowMs ?? Date.now()),
      ),
      chunkSize: ROTATED_SESSION_SWEEP_CHUNK,
      maxChunks: opts.maxChunks ?? ROTATED_SESSION_SWEEP_MAX_CHUNKS,
      pauseMs: ROTATED_SESSION_SWEEP_PAUSE_MS,
      span: "auth.session.rotated_sweep",
      fullChunkWarning: "auth.session.rotated_sweep ended on a full chunk",
    }),
  );

export function createTokensModule(ctx: AuthContext, profiles: ProfilesModule) {
  const { config, accessTokenTtl, refreshTokenTtl, passkeyRegisterAllowedAmr } = ctx;
  const { findAccountById, findDefaultProfile } = profiles;

  /**
   * The audience of an access token for a session: a restricted session's
   * own (recovery's, or a sign-up's before its first passkey), whatever else
   * holds; else the pending-deletion audience
   * while the account's deletion is pending (`deletedAt` not null); else the
   * ordinary one.
   */
  const audienceFor = (restricted: boolean, deletedAt: number | null): string =>
    restricted
      ? RECOVERY_TOKEN_AUDIENCE
      : deletedAt !== null
        ? PENDING_DELETION_TOKEN_AUDIENCE
        : ACCESS_TOKEN_AUDIENCE;

  // -------------------------------------------------------------------------
  // Token issuance
  // -------------------------------------------------------------------------

  /**
   * Signs a short-lived ES256 access token JWT. Used by both initial login
   * (via `issueTokens`) and token refresh / profile switch (standalone).
   *
   * `audience` decides what the token can reach. It defaults to
   * {@link ACCESS_TOKEN_AUDIENCE}; the only other values it is ever given are
   * {@link RECOVERY_TOKEN_AUDIENCE}, for a restricted recovery session, and
   * {@link PENDING_DELETION_TOKEN_AUDIENCE}, for a session of an account whose
   * deletion is pending (see `audienceFor`).
   *
   * `ttlSec` shortens the configured lifetime — see {@link sessionBoundTtl},
   * which is the only thing that ever passes it.
   */
  const issueAccessToken = (
    profileId: string,
    email: string,
    handle: string,
    displayName: string | null,
    sessionBinding?: string | null,
    audience: string = ACCESS_TOKEN_AUDIENCE,
    ttlSec: number = accessTokenTtl,
  ) =>
    Effect.tryPromise({
      try: () => {
        // `accountId` is never in the access-token payload. Including it
        // would let any external observer (a downstream service, a JWT
        // decoder in the browser, a leaked log line) correlate two profiles
        // as belonging to the same account; see wiki/osn/identity-model.md.
        // A service that needs the account behind a step-up gets it
        // server-to-server instead: `/internal/step-up/verify` returns the
        // verified accountId to the calling service over an ARC-authenticated
        // channel.
        const payload: AccessTokenClaims = {
          sub: profileId,
          aud: audience,
          email,
          handle,
          scope: "openid profile",
        };
        if (displayName !== null) payload["displayName"] = displayName;
        // The session binding. One-way, per-profile (see
        // `deriveSessionBinding`) — lets a Bearer-only caller be matched to
        // its own session row without a cookie and without leaking either
        // the session id or the account behind the profile.
        if (sessionBinding) payload["osn_sid"] = sessionBinding;
        return signJwt(payload, config.jwtPrivateKey, config.jwtKid, ttlSec, config.issuerUrl);
      },
      catch: (cause) => new AuthError({ message: String(cause) }),
    });

  /**
   * The access-token lifetime a session of this kind may hand out.
   *
   * For an ordinary session (`restrictedUntil === null`) that is the configured
   * `accessTokenTtl` and nothing else. For a **restricted recovery session** it
   * is whatever is smaller: the configured lifetime, or the time the session row
   * itself has left. A restricted row's deadline is absolute — rotation copies
   * it forward rather than extending it — so without this cap the last token of
   * the window outlives the row that authorises it, and the browser is told a
   * later deadline than the one the server will honour. The screen holding it
   * then shows a live button that every request refuses.
   *
   * The floor of 1 covers the sub-second case where this clock read lands a
   * second after the one `verifyRefreshToken` admitted the row on.
   *
   * This bounds the token, not the session: `verifyJwt` allows 30 s of clock
   * skew, so a capped token still verifies for a little after its row is gone.
   * Nothing is granted in that window — the enrolment bypass tests the row's own
   * deadline (`callerRestriction` in `passkeys.ts`), never the token's.
   */
  const sessionBoundTtl = (restrictedUntil: number | null, nowSec: number): number =>
    restrictedUntil === null
      ? accessTokenTtl
      : Math.max(1, Math.min(accessTokenTtl, restrictedUntil - nowSec));

  /**
   * At the cap, deletes the least recently used `sessions` rows on
   * `accountId`, leaving one fewer than MAX_SESSIONS_PER_ACCOUNT of them. Rows
   * in `exceptFamilyId`, when it is not null, are neither counted nor deleted.
   */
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

  /**
   * Makes room for one more `sessions` row on `accountId`. At the cap it
   * deletes the least recently used rows, leaving one fewer than
   * MAX_SESSIONS_PER_ACCOUNT, so the insert that follows leaves the account
   * at the cap. Every new session — `issueTokens` and a restricted recovery
   * session — calls it first; rotation inserts a row only in place of the one
   * it then deletes, and a
   * reservation makes room only once it is to stand
   * ({@link makeRoomForReservation}).
   *
   * A stolen credential can never hold more than the cap's worth of sessions
   * open, and an account with many devices loses its least recently used
   * session instead of failing the new sign-in.
   */
  const makeRoomForSession = (accountId: string): Effect.Effect<void, DatabaseError, Db> =>
    evictLeastRecentlyUsed(accountId, null);

  /**
   * Inserts a `sessions` row for `accountId` in family `familyId`, live until
   * `expiresAtSec`, whose token nobody holds: the token it hashes is dropped
   * here, so the row can never be presented. It holds a place that any
   * revocation removes, and answers the row's id. It counts against the
   * session cap like any other row, but evicts nothing: until the caller runs
   * {@link makeRoomForReservation}, the account holds one row over the cap
   * for each reservation in flight.
   */
  const reserveSession = (
    accountId: string,
    familyId: string,
    expiresAtSec: number,
    sessionMeta: SessionMeta | undefined,
  ): Effect.Effect<string, DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const id = hashSessionToken(generateSessionToken());
      const nowSec = Math.floor(Date.now() / 1000);
      yield* Effect.tryPromise({
        try: () =>
          db.insert(sessions).values({
            id,
            accountId,
            familyId,
            expiresAt: expiresAtSec,
            createdAt: nowSec,
            authenticatedAt: nowSec,
            uaLabel: sessionMeta?.uaLabel ?? null,
            lastUsedAt: nowSec,
          }),
        catch: (cause) => new DatabaseError({ cause }),
      });
      return id;
    });

  /**
   * Brings an account holding a reservation in `familyId` back to the cap,
   * once that reservation is to stand. At the cap it deletes the least
   * recently used rows outside the family, leaving one fewer than
   * MAX_SESSIONS_PER_ACCOUNT of them, so with the one reservation the account
   * holds the cap. The family's other reservations are left out of the count:
   * each is released by the call that made it, and counting one would evict a
   * session for a row about to go.
   */
  const makeRoomForReservation = (
    accountId: string,
    familyId: string,
  ): Effect.Effect<void, DatabaseError, Db> => evictLeastRecentlyUsed(accountId, familyId);

  /**
   * Turns the reserved row `reservedId` into a live session for the profile
   * `profileId` and mints its tokens: the cross-device poll's last step, once
   * it has taken the approval.
   *
   * One batch, which D1 runs as one transaction and one round trip: the
   * profile read; an UPDATE that gives the row a fresh token's id, a family of
   * its own and a session's life, only while the row is live, its account is
   * not deleted or scheduled for deletion, and the profile is still in that
   * account; and a DELETE that removes the reservation when that UPDATE did
   * not take it. Answers null when it did not take it: a revocation removed
   * the row, it expired, or the account or profile no longer stands.
   *
   * Evicts nothing. The UPDATE changes no row count, so the account stays
   * where the approval's {@link makeRoomForReservation} left it, and another
   * request's reservation is never counted against this sign-in.
   */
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
      const nowSec = Math.floor(Date.now() / 1000);
      const profileRead = selectProfileById(db, profileId);
      const claim = db
        .update(sessions)
        .set({
          id: sessionId,
          familyId: genId("sfam_"),
          expiresAt: nowSec + refreshTokenTtl,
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
        session: { accessToken, refreshToken: sessionToken, expiresIn: accessTokenTtl },
        profile,
      };
    });

  /**
   * Full token issuance: creates a server-side session row and returns an
   * opaque session token (the "refresh token") alongside a short-lived
   * access token JWT. The session token is what the client persists; the
   * server only stores its SHA-256 hash (Copenhagen Book C1).
   *
   * `familyId` groups all rotated tokens in a single refresh chain.
   * On initial login it is generated fresh; on rotation it is propagated
   * from the previous session so reuse detection can revoke the entire family.
   */
  const issueSession = (
    profileId: string,
    accountId: string,
    email: string,
    handle: string,
    displayName: string | null,
    familyId: string | undefined,
    sessionMeta: SessionMeta | undefined,
    /**
     * What a restricted session records — the factor behind a recovery
     * session, or `signup` for a sign-up's session before its first passkey —
     * or `null` for an ordinary one. Non-null is what makes the session
     * restricted, and the value is stored: the enrolment bypass and the first
     * passkey's provenance read it back rather than trusting the token's
     * audience alone.
     */
    restrictedAmr: RestrictedSessionFactor | null,
    /**
     * The account's `deleted_at` as the caller read it, which decides whether
     * an unrestricted session's token is pending-deletion. `undefined` when
     * the caller did not read it: then it is read here, once. A restricted
     * session's audience does not depend on it, so it is never read for one.
     */
    accountDeletedAt: number | null | undefined,
  ): Effect.Effect<TokenSet, AuthError | DatabaseError, Db> =>
    Effect.gen(function* () {
      const restricted = restrictedAmr !== null;
      const deletedAt = restricted
        ? null
        : accountDeletedAt !== undefined
          ? accountDeletedAt
          : ((yield* findAccountById(accountId))?.deletedAt ?? null);
      // Generate opaque session token + store SHA-256 hash in DB. This runs
      // BEFORE the access token is signed: the JWT carries a binding to the
      // session it was minted from (`osn_sid`).
      const sessionToken = generateSessionToken();
      const sessionId = hashSessionToken(sessionToken);
      // One clock read, taken before the mint so the token's lifetime and the
      // row's deadline are computed against the same instant. Every field below
      // (`createdAt`, `authenticatedAt`, `lastUsedAt`, `expiresAt`) reads it
      // too, so they move together.
      const nowSec = Math.floor(Date.now() / 1000);
      // A restricted session's deadline is absolute: the row's `expiresAt` IS
      // its `restrictedUntil`, and neither the sliding window in
      // `verifyRefreshToken` nor rotation in `refreshTokens` moves it.
      const restrictedUntil = restricted ? nowSec + RECOVERY_SESSION_TTL_SEC : null;
      const accessToken = yield* issueAccessToken(
        profileId,
        email,
        handle,
        displayName,
        deriveSessionBinding(sessionId, profileId),
        audienceFor(restricted, deletedAt),
        sessionBoundTtl(restrictedUntil, nowSec),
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
            expiresAt: restrictedUntil ?? nowSec + refreshTokenTtl,
            createdAt: nowSec,
            // First authentication on this device. Copied forward on every
            // rotation so `auth_time`/`max_age` stay honest across silent refresh.
            authenticatedAt: nowSec,
            uaLabel: sessionMeta?.uaLabel ?? null,
            lastUsedAt: nowSec,
            restrictedUntil,
            restrictedAmr,
          }),
        catch: (cause) => new DatabaseError({ cause }),
      });

      return {
        accessToken,
        refreshToken: sessionToken,
        expiresIn: sessionBoundTtl(restrictedUntil, nowSec),
      };
    });

  /**
   * Ordinary, unrestricted session issuance. See {@link issueSession}.
   *
   * `accountDeletedAt` is the account's `deleted_at` when the caller has read
   * the account row already (every sign-in finder returns it as
   * `ProfileWithEmail.accountDeletedAt`); left out, it is read here.
   */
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

  /**
   * Issues a **restricted recovery session**: the session account recovery
   * hands out once an email OTP or a TOTP code has proved the user is who they
   * say. Its access token carries {@link RECOVERY_TOKEN_AUDIENCE}, so it is
   * rejected by every verifier in this service and in the three downstream
   * services except `resolvePasskeyEnrollPrincipal`. Enrolling a passkey is the
   * only thing it can do, and doing so lifts the restriction.
   *
   * Always a fresh family: a recovery session is a new chain, never a
   * continuation of whatever the user held before.
   *
   * `amr` names the factor that proved the user's identity, and it is
   * **required**. Enrolling past the step-up gate is the one privilege this
   * session has, and it is granted on the strength of that ceremony — so the
   * factor is refused here when `passkeyRegisterAllowedAmr` does not admit it,
   * and recorded on the session row so the gate can check it rather than infer
   * it from the audience. A caller cannot mint a session whose factor the
   * enrolment gate would not have accepted.
   *
   * The caller must set the session cookie exactly as `/login/recovery/complete`
   * does. `completePasskeyRegistration`'s other-session sweep resolves the
   * caller from that cookie (or from the token's `osn_sid`), and answers
   * `session_stale` when it can resolve neither.
   */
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
        // Same shape as any other refusal on this surface: the caller asked for
        // a session it may not have, and no session is issued.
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

  /**
   * Issues the session a completed sign-up hands the tab that began it: a
   * **restricted** one, because the new account has no passkey yet. Its access
   * token carries {@link RECOVERY_TOKEN_AUDIENCE}, so only the passkey-enrolment
   * routes accept it; `verifyRefreshToken` refuses its cookie to `/authorize`
   * and every other reader but rotation; its deadline is the recovery
   * session's 15 minutes, absolute. It records `signup` as its factor, which
   * the step-up bypass never admits and which tells `beginPasskeyRegistration`
   * that the first passkey is the account's own root credential (`webauthn`),
   * not a recovery's. Enrolling that passkey lifts the restriction, as for
   * recovery.
   *
   * Always a fresh family, and the caller sets the session cookie, as
   * {@link issueRecoverySession}'s callers do: enrolment resolves the caller
   * from it.
   */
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

  // -------------------------------------------------------------------------
  // Token refresh (server-side sessions — Copenhagen Book C1)
  // -------------------------------------------------------------------------

  /**
   * Verifies a session token by looking up its SHA-256 hash in the sessions
   * table. Implements sliding-window expiry: when less than half the TTL
   * remains, `expiresAt` is extended by the full TTL from now.
   *
   * Returns the session's `accountId`, `familyId` and `sessionId` (the hash),
   * its authentication time and its restriction, all from the one row read
   * here. `refreshTokens` rotates from the account, family, hash and
   * restriction; it copies the device onto the new session from the old row
   * as it stands when the insert runs, not from this read.
   *
   * Two callers: `refreshTokens` here, and the OIDC provider's `resolveSession`
   * (`routes/auth/oidc.ts`), which is how `/authorize` learns whether this
   * browser is signed in.
   *
   * **A restricted recovery session is rejected unless `allowRestricted` is
   * set.** That default is the point: this function answers "is this cookie a
   * live session", and a restricted session is not one for any purpose except
   * rotating itself. Without the default, a recovery cookie would complete an
   * OIDC authorization and sign the user into every relying party — laundering
   * a restricted session into full access at a different service, which is
   * exactly what the audience exists to prevent. `refreshTokens` is the only
   * caller that opts in.
   *
   * **An ordinary session of an account that may not hold one is rejected
   * too**, with no option to admit it: an account with no passkey and no
   * deletion job ({@link ordinarySessionAllowed}). Sign-up and recovery give
   * such an account only a restricted session, so a row like this was written
   * some other way — by an earlier osn-api, a recovery code, a cancelled
   * deletion's kept session — and it neither renews nor signs anyone in to a
   * relying party. Read in the same statement as the row; refused, never
   * deleted, so the session counts again once its account holds a passkey.
   */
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
              ordinaryAllowed: sql<number>`${ordinarySessionAllowed(db, sessions.accountId)}`,
            })
            .from(sessions)
            .where(eq(sessions.id, sessionId))
            .limit(1),
        catch: (cause) => new DatabaseError({ cause }),
      });
      const session = result[0];

      if (!session) {
        // Reuse detection (C2): the token was not found — it may have been
        // rotated out. If so, revoke the entire session family.
        yield* detectReuse(sessionId);
        return yield* Effect.fail(new AuthError({ message: "Invalid or expired session" }));
      }

      const nowSec = Math.floor(Date.now() / 1000);

      // Expired — clean up lazily. Only while it is still expired: a verify
      // of the same token a moment earlier may have found it live and
      // extended it (below) since this one read it, and that session stays.
      if (nowSec >= session.expiresAt) {
        yield* Effect.tryPromise({
          try: () =>
            db
              .delete(sessions)
              .where(and(eq(sessions.id, sessionId), lte(sessions.expiresAt, nowSec))),
          catch: (cause) => new DatabaseError({ cause }),
        });
        return yield* Effect.fail(new AuthError({ message: "Invalid or expired session" }));
      }

      // A restricted recovery session is not a session for anything but its
      // own rotation. Same error as an expired or unknown token, so a caller
      // cannot tell "restricted" from "gone".
      if (session.restrictedUntil !== null && !options?.allowRestricted) {
        return yield* Effect.fail(new AuthError({ message: "Invalid or expired session" }));
      }

      // Nor is a session marked replaced (`replaced_at`): a sign-in over the
      // cancel handle of a deletion job that predates the restore record
      // (`deletion-job-shape.ts`) marks it and leaves it live; another account
      // holds that browser now, so `/authorize` must not read it as signed in.
      // Same error again.
      if (session.replacedAt !== null && !options?.allowReplaced) {
        return yield* Effect.fail(new AuthError({ message: "Invalid or expired session" }));
      }

      // Nor is an ordinary session of an account with no passkey and no
      // deletion job. Same error again; counted as `forbidden`, since the
      // cookie is live and the session is not one.
      if (session.restrictedUntil === null && !Number(session.ordinaryAllowed)) {
        metricSessionPasskeylessRefused("session_cookie");
        return yield* Effect.fail(
          new AuthError({ message: "Invalid or expired session", metricResult: "forbidden" }),
        );
      }

      // Sliding window: extend when less than half the TTL remains.
      // `last_used_at` is coalesced (`LAST_USED_AT_COALESCE_MS`) — writing it
      // on every verify would add a DB round-trip per refresh. The Sessions
      // UI doesn't need sub-second accuracy; 60 s granularity shrinks writes
      // by roughly the refresh cadence.
      //
      // A restricted session never slides, and the guard has to be explicit:
      // its whole 15-minute life is far inside half of a 30-day TTL, so the
      // comparison alone is ALWAYS true and would extend the one session that
      // must expire on schedule. `last_used_at` is still touched — it is what
      // `liveSessionRows` orders by, and the enrolment sweep resolves the
      // caller's own session through that list.
      const halfTtl = Math.floor(refreshTokenTtl / 2);
      const shouldExtend = session.restrictedUntil === null && session.expiresAt - nowSec < halfTtl;
      const lastUsedMs = (session.lastUsedAt ?? session.createdAt) * 1000;
      const shouldTouchLastUsed = Date.now() - lastUsedMs >= LAST_USED_AT_COALESCE_MS;

      if (shouldExtend || shouldTouchLastUsed) {
        const updates: Record<string, number> = {};
        if (shouldExtend) updates["expiresAt"] = nowSec + refreshTokenTtl;
        if (shouldTouchLastUsed) updates["lastUsedAt"] = nowSec;
        yield* Effect.tryPromise({
          try: () => db.update(sessions).set(updates).where(eq(sessions.id, sessionId)),
          catch: (cause) => new DatabaseError({ cause }),
        });
      }

      // `authenticatedAt` is the moment the user actually authenticated on this
      // device, copied forward across every rotation (falling back to
      // `createdAt` for a row written before the column). It is the honest
      // `auth_time` for the OIDC provider: a 29-day-old passkey ceremony reads
      // as 29 days old even after dozens of silent refreshes, so a relying
      // party's `max_age` reflects real user presence, not the last background
      // refresh.
      return {
        accountId: session.accountId,
        familyId: session.familyId,
        sessionId,
        authenticatedAt: session.authenticatedAt ?? session.createdAt,
        restrictedUntil: session.restrictedUntil,
        replacedAt: session.replacedAt,
      };
    });

  // -------------------------------------------------------------------------
  // Reuse detection (Copenhagen Book C2)
  //
  // When a session hash is not found in the DB, it may have been rotated
  // out by a prior refresh. `refreshTokens` records every rotated-out hash
  // in `rotated_sessions`, in the same batch as the session that replaces
  // it, so a replayed old token finds its record and revokes the family.
  // -------------------------------------------------------------------------

  /**
   * The profile `profileId` names, with its account's email, last recovery and
   * deletion mark, in one statement. Unlike `findProfileById` it also finds a
   * profile of an account scheduled for deletion, so a refresh reads who owns
   * a named profile and whether it may mint for it from the one row.
   */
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

  /** How long a rotation record proves reuse: the life of the token it records. */
  const rotatedRecordTtlMs = refreshTokenTtl * 1000;

  /**
   * Checks if a missing session hash was recently rotated. If so, revokes
   * the entire family — both the legitimate holder and the attacker are
   * logged out, which is the correct security response per the Copenhagen
   * Book.
   *
   * Fails closed: a failed read is a `DatabaseError`, so the grant fails and
   * nothing is revoked. A storage error never passes for "not rotated", and
   * never manufactures a revocation either.
   */
  const detectReuse = (sessionHash: string): Effect.Effect<void, DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const nowMs = Date.now();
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
              and(eq(rotatedSessions.tokenHash, sessionHash), gt(rotatedSessions.expiresAt, nowMs)),
            )
            .limit(1),
        catch: (cause) => new DatabaseError({ cause }),
      });
      if (!record) return;

      // Grace window: a rotated-out hash replayed within ROTATION_GRACE_MS of
      // its rotation is benign concurrency — a legitimate client fired two
      // near-simultaneous grants of the same token (multi-tab reload, a
      // bootstrap racing a 401-refresh) or retried after a lost response. The
      // winning grant already rotated the family forward; this replay just
      // loses. Treat it as a race, NOT reuse — preserve the family so the user
      // stays signed in. A replay OUTSIDE the window is genuine reuse below.
      if (nowMs - record.rotatedAt < ROTATION_GRACE_MS) {
        metricSessionRotationRace();
        yield* Effect.logInfo(
          "Rotated-token replay within grace window — benign concurrent refresh, family preserved",
        );
        return;
      }

      // Replayed rotated-out token outside the grace window — revoke the
      // family's sessions and, with them, its rotation records: once the
      // family is gone a further replay from the same chain has nothing left
      // to revoke. The revoke is counted, and warned of, only when it removed
      // a session: a family already revoked (by handle, say) leaves records
      // that a stale replay still finds. Reuse is counted by the request
      // whose delete removes the records, so two requests replaying one token
      // at once (this grant and a sign-in or logout carrying it) count it once.
      const { accountId, familyId } = record;
      const removeSessions = db.delete(sessions).where(eq(sessions.familyId, familyId));
      // Led by `account_id` so it searches `rotated_sessions_account_family_idx`.
      const removeRecords = db
        .delete(rotatedSessions)
        .where(
          and(eq(rotatedSessions.accountId, accountId), eq(rotatedSessions.familyId, familyId)),
        );
      const { removed, recordsRemoved } = yield* Effect.tryPromise({
        // One batch on D1; one statement at a time on bun:sqlite.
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

  /**
   * Refreshes a session: verifies the session token, picks the profile the
   * access token is for, issues it, and **rotates** the session token
   * (Copenhagen Book C2): the new session row is inserted, then the old
   * hash's `rotated_sessions` record, then the old row deleted, so a replayed
   * old token triggers full family revocation (reuse detection). On D1 the
   * three are one batch, which commits whole or not at all; on bun:sqlite a
   * failed write removes what the grant wrote. Either way a failed write is a
   * `DatabaseError`, which `POST /token` reads as "session status unknown",
   * and the old session stays, able to rotate. A revoke of the family or the
   * account that lands at any point of a rotation leaves no session behind it.
   *
   * The access token is for `profileId` when the session's account owns that
   * profile, and for the account's default profile when the grant names none.
   * A grant naming a profile the account does not own — another account's, or
   * one that is gone — is refused before anything rotates or is minted: the
   * page that sent it holds a profile the cookie's account cannot act as, so
   * it is signed out rather than renewed as that account. Both cases send the
   * same statement and fail with the same error, so the refusal says nothing
   * about which profiles exist. A profile deleted while the grant runs fails it
   * as a rotation race: the old session is swapped out only while the profile
   * the new token was minted for is still the account's, so no token for it is
   * handed out.
   * Two sessions mint for the default profile although they name one their
   * account owns: a restricted recovery session, which mints only for it and
   * on its own audience, and a session of an account scheduled for deletion.
   *
   * An unrestricted session of an account whose deletion is pending gets the
   * pending-deletion audience, read from the account at this grant: a named
   * profile is minted for only while its account is live, and the default
   * profile carries its account's `deleted_at`. So a cancel needs no session
   * write; the next grant is ordinary again.
   */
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
        restrictedUntil,
        replacedAt,
        // The one caller allowed to rotate a restricted session — rotating it
        // is the only thing a restricted session is for — and a replaced one.
      } = yield* verifyRefreshToken(sessionToken, { allowRestricted: true, allowReplaced: true });
      const named = profileId === undefined ? null : yield* findNamedProfile(profileId);
      // A grant naming a profile the session's account does not own comes from
      // a page holding a profile this cookie's account cannot act as: refused
      // before anything rotates, so that page is signed out. Counted as
      // `forbidden`: the cookie is live, the grant is not.
      if (profileId !== undefined && named?.accountId !== accountId) {
        return yield* Effect.fail(
          new AuthError({ message: "Invalid or expired session", metricResult: "forbidden" }),
        );
      }
      // A session marked replaced (`replaced_at`: the cancel handle of a
      // deletion job that predates the restore record, which a sign-in on its
      // browser marked and left live) renews only naming a profile its own
      // account owns. A grant naming none may come from a page on a browser
      // another account holds: refused like the grant above. Cancelling the
      // deletion leaves the mark.
      if (replacedAt !== null && profileId === undefined) {
        return yield* Effect.fail(
          new AuthError({ message: "Invalid or expired session", metricResult: "forbidden" }),
        );
      }
      // The named profile is minted for only when this session may act as it:
      // an unrestricted session of an account not scheduled for deletion.
      const namedOwnLive =
        named !== null && named.accountDeletedAt === null && restrictedUntil === null;
      const profile = namedOwnLive ? named : yield* findDefaultProfile(accountId);
      if (!profile) {
        return yield* Effect.fail(new AuthError({ message: "Profile not found" }));
      }

      // Rotate: insert the new session in the same family, then delete the
      // old one. The new session id is minted first so the access token binds
      // to the session the caller will actually hold after this grant, not the
      // one being rotated out.
      const newSessionToken = generateSessionToken();
      const newSessionId = hashSessionToken(newSessionToken);

      // One clock read, taken before the mint so the token's lifetime is
      // measured against the same instant as the row fields below.
      const nowMs = Date.now();
      const nowSec = Math.floor(nowMs / 1000);

      // The restriction rides the SESSION ROW, not the token, so it survives
      // the silent refresh that would otherwise retire it five minutes in.
      // The row's deadline also caps the token: a restricted session does not
      // extend on rotation, so a full-length token here would outlive the row
      // that authorises it and tell the browser a deadline the server will not
      // honour.
      const accessToken = yield* issueAccessToken(
        profile.id,
        profile.email,
        profile.handle,
        profile.displayName,
        deriveSessionBinding(newSessionId, profile.id),
        audienceFor(restrictedUntil !== null, profile.accountDeletedAt ?? null),
        sessionBoundTtl(restrictedUntil, nowSec),
      );

      const { db } = yield* Db;
      const oldRow = eq(sessions.id, oldSessionId);
      const newRow = eq(sessions.id, newSessionId);
      // Unmarked at the read, and not minting for the profile it named: every
      // grant the mark would refuse should a sign-in mark the old row (only the
      // handle of a deletion job that predates the restore record is ever
      // marked), which is one naming no profile, and also one naming its own
      // profile from a restricted session or an account scheduled for
      // deletion. Those lose a race with the mark as a rotation race, as any
      // session does, and their retry renews.
      const refusedOnceMarked = replacedAt === null && !namedOwnLive;
      // The profile minted for is still this account's when the old session
      // is swapped out, the statement that decides the grant; one deleted
      // since the read leaves the grant a rotation race, and its retry reads
      // the profiles as they are.
      const profileStands = exists(
        db
          .select({ one: sql`1` })
          .from(users)
          .where(and(eq(users.id, profile.id), eq(users.accountId, sessions.accountId))),
      );

      // 1. The new session, written only while the old one stands. It copies
      //    the device from the old row as that row stands when the insert
      //    runs: the UA label, so the device keeps its identity
      //    across rotations, and any restriction, so one lifted since the read
      //    above stays lifted. The access token minted above keeps the read's
      //    audience, which is never wider than the row's.
      const mint = () =>
        db.insert(sessions).select(
          db
            .select({
              id: bound(newSessionId, sessions.id),
              accountId: sessions.accountId,
              familyId: sessions.familyId,
              // A restricted session keeps its original absolute deadline
              // across every rotation: a 30-day life here would outlive the
              // fifteen minutes it must die in, and the client refreshes
              // silently, so it would happen on its own.
              expiresAt: sql<number>`coalesce(${sessions.restrictedUntil}, ${
                nowSec + refreshTokenTtl
              })`.as(sessions.expiresAt.name),
              createdAt: bound(nowSec, sessions.createdAt),
              // The device's original authentication time, so a background
              // refresh cannot reset `auth_time` to now and satisfy a relying
              // party's `max_age` with no user present. A row older than the
              // column falls back to its `created_at`.
              authenticatedAt: sql<number>`coalesce(${sessions.authenticatedAt}, ${
                sessions.createdAt
              })`.as(sessions.authenticatedAt.name),
              uaLabel: sessions.uaLabel,
              lastUsedAt: bound(nowSec, sessions.lastUsedAt),
              restrictedUntil: sessions.restrictedUntil,
              // Carried with the deadline: the enrolment bypass reads the
              // factor off whichever row the caller currently holds.
              restrictedAmr: sessions.restrictedAmr,
              // A session marked replaced stays marked across rotations.
              replacedAt: sessions.replacedAt,
            })
            .from(sessions)
            // A grant the mark would have refused, read before a sign-in marked
            // the family (the handle of a deletion job that predates the
            // restore record), rotates nothing once the mark is on the old row:
            // the swap then fails as a rotation race, and the retry reads it.
            .where(refusedOnceMarked ? and(oldRow, isNull(sessions.replacedAt)) : oldRow),
        );
      // 2. The record of the rotated-out token, only once this request's new
      //    session is in, so reuse detection sees the old token replayed. Its
      //    key is the old token's hash: a second record for it fails the grant
      //    as a storage failure.
      const record = () =>
        db.insert(rotatedSessions).select(
          db
            .select({
              tokenHash: bound(oldSessionId, rotatedSessions.tokenHash),
              familyId: bound(familyId, rotatedSessions.familyId),
              accountId: bound(accountId, rotatedSessions.accountId),
              rotatedAt: bound(nowMs, rotatedSessions.rotatedAt),
              expiresAt: bound(nowMs + rotatedRecordTtlMs, rotatedSessions.expiresAt),
            })
            .from(sessions)
            .where(newRow),
        );
      // 3. The compare-and-swap: the old session goes only while the new one
      //    stands, the profile minted for is still the account's, and the
      //    account may still hold the session (restricted, or holding a
      //    passkey or a deletion job: a cancel that landed since the read
      //    above leaves an account with no passkey none). The grant succeeds
      //    only if all four held at this moment.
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

      // This request's record, and no other: its key is the old token's hash
      // and its `rotated_at` this request's clock read.
      const ownRecord = and(
        eq(rotatedSessions.tokenHash, oldSessionId),
        eq(rotatedSessions.rotatedAt, nowMs),
      );

      // At every moment of a rotation the family holds the old row, the new
      // row or both, so a delete of the family or the account that lands at
      // any point removes whatever stands and every later statement here finds
      // nothing. One batch on D1, which commits whole or not at all; one
      // statement at a time on bun:sqlite, each built once the one before has
      // run. Change counts go through `rowsChanged`, which reads D1's
      // `meta.changes`.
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
            // What this request wrote goes with the failure — the new row,
            // and the record when it landed — and the old row stays, as a
            // failed D1 batch leaves it, so the device's next grant of the
            // same token can write both again. A delete that fails too leaves
            // its row until it expires; that is logged below, and the grant
            // fails with the first error either way.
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
        // Lost: the old row was present at verify but gone, or the new one
        // gone, by the swap. A concurrent grant of this SAME token rotated it
        // (two tabs bootstrapping on reload, a cold-start bootstrap racing a
        // 401-refresh, a retried grant), a delete took the family or the
        // account mid-grant, the profile minted for was deleted, or a cancel
        // ended the deletion job that let an account with no passkey hold the
        // session (the retry is refused at `verifyRefreshToken`). Never
        // reuse: a replay of an already-rotated token fails
        // `verifyRefreshToken` and goes down `detectReuse` instead. The
        // family is preserved; this grant removes what it wrote — its new row,
        // and its record when that record landed — and fails.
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
        // Distinct from the "this token does not verify" failures above:
        // `POST /token` does not retract the session marker here. A winner's
        // cookie is alive; after a revoke the next grant answers "Invalid or
        // expired session", which does retract it. See `lib/grant-failure`.
        return yield* Effect.fail(new AuthError({ message: ROTATION_RACE_MESSAGE }));
      }

      return {
        accessToken,
        refreshToken: newSessionToken,
        expiresIn: sessionBoundTtl(restrictedUntil, nowSec),
      };
    }).pipe(withSessionRotation, withAuthTokenRefresh);

  // -------------------------------------------------------------------------
  // Verify access token (for protected routes)
  // -------------------------------------------------------------------------

  /**
   * Verifies an access-shaped JWT and pins its `aud` to `audience`.
   *
   * **Deliberately private.** Only three bindings exist —
   * {@link verifyAccessToken}, {@link verifyRecoveryAccessToken} and
   * {@link verifyPendingDeletionAccessToken} — and none is parameterised on the
   * service surface. A public "verify with whatever audience you like" is one
   * careless call away from a caller accepting the recovery audience at a route
   * the restriction exists to keep it out of.
   */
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
        // Pinning `aud` means only a token issued for this audience
        // authenticates here. Without it any ES256 JWT this issuer signed
        // with string sub/email/handle would be accepted.
        return yield* Effect.fail(new AuthError({ message: "Invalid token claims" }));
      }
      return {
        profileId: payload["sub"],
        email: payload["email"],
        handle: payload["handle"],
        displayName: typeof payload["displayName"] === "string" ? payload["displayName"] : null,
        // Absent on tokens minted before this claim existed, and on any
        // future path that mints one outside a session. Callers must treat
        // null as "session unknown", never as "no session".
        sessionBinding: typeof payload["osn_sid"] === "string" ? payload["osn_sid"] : null,
      };
    });

  /** The ordinary access-token verifier. Every route but passkey enrolment. */
  const verifyAccessToken = (token: string) =>
    verifyTokenWithAudience(token, ACCESS_TOKEN_AUDIENCE);

  /**
   * Verifies a restricted recovery session's access token.
   *
   * `resolveRecoveryTokenPrincipal` is the only caller. Its two routes are
   * passkey enrolment, which tries {@link verifyAccessToken} first, and
   * `POST /login/recovery/end`, which ends the token's own restricted session
   * and nothing else. A route that adopts this by mistake gets a token that
   * can do exactly one thing rather than one that can do everything.
   */
  const verifyRecoveryAccessToken = (token: string) =>
    verifyTokenWithAudience(token, RECOVERY_TOKEN_AUDIENCE);

  /**
   * Verifies the access token of a session of an account whose deletion is
   * pending ({@link PENDING_DELETION_TOKEN_AUDIENCE}).
   *
   * `resolveAccountWindowPrincipal` is the only caller, and it tries
   * {@link verifyAccessToken} first. The token proves only that the account's
   * deletion was pending when it was minted: a caller reads the account and
   * refuses it once the deletion is no longer pending.
   */
  const verifyPendingDeletionAccessToken = (token: string) =>
    verifyTokenWithAudience(token, PENDING_DELETION_TOKEN_AUDIENCE);

  /**
   * The statement that lifts the restriction from a restricted session (a
   * recovery's, or a sign-up's before its first passkey), turning it into an
   * ordinary one: `restrictedUntil` and `restrictedAmr` are cleared and the
   * absolute 15-minute deadline is replaced by a normal sliding TTL.
   * `completePasskeyRegistration` runs it in the batch that inserts the
   * passkey, after the insert, because enrolling a passkey is the one thing a
   * restricted session exists to do. The passkey and the lift therefore commit
   * together or not at all on D1, and no account holds a passkey beside a
   * session still restricted as a sign-up's.
   *
   * Four predicates, and each closes a different way this write could grant
   * more than it means to:
   *
   *  - in the family of the live session `sessionHash` names
   *    ({@link inLiveFamilyOf}) — the caller's own device, server-derived. A
   *    refresh of that session in flight has inserted its new session,
   *    restricted, before it deletes the old one, and the family reaches it;
   *    a refresh that inserts after this write copies the lifted row. A hash
   *    a refresh has already replaced names no live session and lifts
   *    nothing: a lift is a grant, and a rotated-out hash grants nothing.
   *    `completePasskeyRegistration` then sweeps with the same hash, which
   *    spares only a live session's family, so the replacement goes with
   *    every other session rather than staying restricted. Either way no
   *    restricted session of the caller's device outlives the enrolment.
   *  - `account_id = accountId` — scoped like every other session write that
   *    takes a hash (`invalidateOtherAccountSessions`, `revokeAccountSession`),
   *    so a hash belonging to another account can never be lifted through a
   *    caller who does not own it.
   *  - `restricted_until IS NOT NULL` keeps this off the ordinary path: an
   *    everyday passkey add must not have its session's expiry quietly reset.
   *  - `expires_at > now` — the 15-minute deadline is absolute, and nothing
   *    revives a row that has passed it. `liveSessionRows` has no expiry term,
   *    so a restricted row an instant past its deadline still classifies as the
   *    caller's session, and without this the enrolment would convert it into
   *    an ordinary 30-day one. Expiry is otherwise enforced in
   *    `verifyRefreshToken`, which this path never calls.
   *
   * A caller with no identifiable session gets no lift statement at all:
   * `completePasskeyRegistration` then revokes every session on the account,
   * restricted one included.
   */
  const liftSessionRestriction = (
    db: DbService["db"],
    accountId: string,
    sessionHash: string,
    nowSec: number,
  ) =>
    db
      .update(sessions)
      .set({
        restrictedUntil: null,
        restrictedAmr: null,
        expiresAt: nowSec + refreshTokenTtl,
      })
      .where(
        and(
          inLiveFamilyOf(db, sessionHash),
          eq(sessions.accountId, accountId),
          isNotNull(sessions.restrictedUntil),
          gt(sessions.expiresAt, nowSec),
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
