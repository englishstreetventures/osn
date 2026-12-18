import {
  deletionJobs,
  oauthAuthorizationCodes,
  passkeys,
  rotatedSessions,
  sessions,
  users,
} from "@osn/db/schema";
import { Db, type DbService } from "@osn/db/service";
import { timingSafeEqualString } from "@shared/crypto/timing-safe";
import { rowsChanged } from "@shared/db-utils";
import type { SecurityInvalidationTrigger } from "@shared/observability/metrics";
import { Temporal } from "@shared/temporal";
import {
  and,
  desc,
  eq,
  exists,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  not,
  notExists,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import { Effect } from "effect";

import { canBatch } from "../../lib/batch";
import { now, toEpochSeconds } from "../../lib/clock";
import {
  metricSessionFamilyRevoked,
  metricSessionReuseDetected,
  metricRecoverySessionEnd,
  metricSessionSecurityInvalidation,
  withSessionOp,
} from "../../metrics";
import { accountHasJobPredatingRestoreRecord } from "../deletion-job-shape";
import { MAX_SESSIONS_PER_ACCOUNT, ROTATION_GRACE } from "./constants";
import { AuthError, DatabaseError } from "./errors";
import { deriveSessionBinding, hashSessionToken, sessionHandleFromHash } from "./helpers";
import type { SessionSummary } from "./types";

type CallerSessionResolution =
  | {
      readonly _tag: "resolved";
      readonly sessionHash: string;
      readonly restricted: boolean;
    }
  | { readonly _tag: "none" }
  | { readonly _tag: "stale" };

const liveFamilyOf = (db: DbService["db"], sessionHash: string) =>
  db.select({ familyId: sessions.familyId }).from(sessions).where(eq(sessions.id, sessionHash));

const familyOf = (
  db: DbService["db"],
  sessionHash: string,
  at: Temporal.Instant,
  withinGrace = false,
) =>
  db
    .select({ familyId: sessions.familyId })
    .from(sessions)
    .where(eq(sessions.id, sessionHash))
    .unionAll(
      db
        .select({ familyId: rotatedSessions.familyId })
        .from(rotatedSessions)
        .where(
          and(
            eq(rotatedSessions.tokenHash, sessionHash),
            gt(rotatedSessions.expiresAt, at.epochMilliseconds),
            withinGrace
              ? gt(rotatedSessions.rotatedAt, at.subtract(ROTATION_GRACE).epochMilliseconds)
              : undefined,
          ),
        ),
    );

/**
 * Rows outside the family of the live session `sessionHash` names, for the
 * account-wide deletes that spare the caller's device. A hash already rotated
 * out, revoked or never issued spares nothing.
 */
export const outsideFamilyOf = (
  db: DbService["db"],
  familyColumn: typeof sessions.familyId | typeof rotatedSessions.familyId,
  sessionHash: string,
) => notInArray(familyColumn, liveFamilyOf(db, sessionHash));

/**
 * Sessions in the family of the live session `sessionHash` names, for the
 * restriction lift. A hash already rotated out, revoked or never issued names
 * none.
 */
export const inLiveFamilyOf = (db: DbService["db"], sessionHash: string) =>
  inArray(sessions.familyId, liveFamilyOf(db, sessionHash));

/**
 * True when the account `accountId` names may hold an ordinary (unrestricted)
 * session: it holds a passkey, or it has a deletion job.
 *
 * An ordinary session is one that renews at `/token`, signs its holder in to
 * relying parties at `/authorize`, and mints access tokens and sessions for
 * other devices. Sign-up and recovery hand an account with no passkey only a
 * restricted session, which enrols a passkey and does nothing else; every
 * reader that turns a session into more access tests this too, so a session
 * an account with no passkey holds by any other road (one an earlier osn-api
 * wrote, a recovery code's, a kept one after a cancelled deletion) is no
 * session there. A deletion job keeps its account's sessions: the deletion
 * window's own audience reaches only the routes that cancel or export, and a
 * job that predates the restore record took the account's passkeys and left
 * one session as its only way to cancel.
 *
 * `accountId` is a column, to test each row's own account, or a value, which
 * SQLite reads once for the whole statement. Two index probes:
 * `passkeys_account_id_idx` and the `deletion_jobs` primary key.
 */
export const ordinarySessionAllowed = (
  db: DbService["db"],
  accountId: typeof sessions.accountId | string,
) =>
  or(
    exists(
      db
        .select({ one: sql`1` })
        .from(passkeys)
        .where(eq(passkeys.accountId, accountId)),
    ),
    exists(
      db
        .select({ one: sql`1` })
        .from(deletionJobs)
        .where(eq(deletionJobs.accountId, accountId)),
    ),
  )!;

const rotatedOutPastGrace = (db: DbService["db"], sessionHash: string, at: Temporal.Instant) =>
  exists(
    db
      .select({ one: sql`1` })
      .from(rotatedSessions)
      .where(
        and(
          eq(rotatedSessions.tokenHash, sessionHash),
          gt(rotatedSessions.expiresAt, at.epochMilliseconds),
          lte(rotatedSessions.rotatedAt, at.subtract(ROTATION_GRACE).epochMilliseconds),
        ),
      ),
  );

const END_RECORD_CANDIDATES = 100;

function matchBinding(
  sessionIds: readonly string[],
  profileId: string,
  sessionBinding: string,
): string | null {
  const match = sessionIds.find((id) =>
    timingSafeEqualString(deriveSessionBinding(id, profileId), sessionBinding),
  );
  return match ?? null;
}

export function createSessionsModule() {
  // DEFER: a sign-in spares the family of an account whose deletion job predates the restore record until englishstreetventures/osn#2299 lands.
  const endFamilyOfToken = (
    sessionToken: string,
    at: "logout" | "sign-in",
  ): Effect.Effect<void, DatabaseError, Db> =>
    Effect.gen(function* () {
      const sessionId = hashSessionToken(sessionToken);
      const { db } = yield* Db;
      const nowAt = now();
      const sparesLegacyCancelHandle = at === "sign-in";
      const rotatedOut = db
        .select({
          accountId: rotatedSessions.accountId,
          familyId: rotatedSessions.familyId,
          rotatedAt: rotatedSessions.rotatedAt,
        })
        .from(rotatedSessions)
        .where(
          and(
            eq(rotatedSessions.tokenHash, sessionId),
            gt(rotatedSessions.expiresAt, nowAt.epochMilliseconds),
            notExists(
              db
                .select({ one: sql`1` })
                .from(sessions)
                .where(eq(sessions.id, sessionId)),
            ),
          ),
        )
        .limit(1);
      const removal = db
        .delete(sessions)
        .where(
          and(
            inArray(sessions.familyId, familyOf(db, sessionId, nowAt)),
            sparesLegacyCancelHandle
              ? or(
                  not(accountHasJobPredatingRestoreRecord(db, sessions.accountId)),
                  rotatedOutPastGrace(db, sessionId, nowAt),
                )
              : undefined,
          ),
        );
      const mark = db
        .update(sessions)
        .set({
          replacedAt:
            sql<number>`coalesce(${sessions.replacedAt}, ${toEpochSeconds(nowAt)})`.mapWith(Number),
        })
        .where(
          and(
            inArray(sessions.familyId, familyOf(db, sessionId, nowAt)),
            accountHasJobPredatingRestoreRecord(db, sessions.accountId),
            not(rotatedOutPastGrace(db, sessionId, nowAt)),
          ),
        );
      const { record, removed } = yield* Effect.tryPromise({
        try: async () => {
          if (canBatch(db)) {
            if (sparesLegacyCancelHandle) {
              const [records, , result] = await db.batch([rotatedOut, mark, removal]);
              return { record: records[0], removed: rowsChanged(result) };
            }
            const [records, result] = await db.batch([rotatedOut, removal]);
            return { record: records[0], removed: rowsChanged(result) };
          }
          const records = await rotatedOut.then(
            (rows) => rows,
            () => [],
          );
          if (sparesLegacyCancelHandle) await mark;
          return { record: records[0], removed: rowsChanged(await removal) };
        },
        catch: (cause) => new DatabaseError({ cause }),
      });
      if (record === undefined) return;
      const graceEnds = Temporal.Instant.fromEpochMilliseconds(record.rotatedAt).add(
        ROTATION_GRACE,
      );
      if (Temporal.Instant.compare(nowAt, graceEnds) < 0) return;

      if (removed > 0) {
        metricSessionFamilyRevoked();
        yield* Effect.logWarning(`Session token reuse detected at ${at} — family revoked`);
      }
      const recordsRemoved = yield* Effect.tryPromise({
        try: async () =>
          rowsChanged(
            await db
              .delete(rotatedSessions)
              .where(
                and(
                  eq(rotatedSessions.accountId, record.accountId),
                  eq(rotatedSessions.familyId, record.familyId),
                ),
              ),
          ),
        catch: (cause) => new DatabaseError({ cause }),
      }).pipe(
        Effect.catch(() =>
          Effect.logError(
            "Session token reuse: the family's rotation records could not be removed",
          ).pipe(Effect.map(() => 0)),
        ),
      );
      if (recordsRemoved === 0) return;
      metricSessionReuseDetected();
      if (removed === 0) {
        yield* Effect.logInfo(
          `Session token reuse detected at ${at} — no session of the family was left`,
        );
      }
    });

  const invalidateSession = (sessionToken: string): Effect.Effect<void, DatabaseError, Db> =>
    endFamilyOfToken(sessionToken, "logout");

  const endReplacedSession = (sessionToken: string): Effect.Effect<void, DatabaseError, Db> =>
    endFamilyOfToken(sessionToken, "sign-in").pipe(Effect.withSpan("auth.session.end_replaced"));

  const liveSessionRows = (
    accountId: string,
  ): Effect.Effect<{ id: string; restricted: boolean }[], DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const nowSec = toEpochSeconds(now());
      const rows = yield* Effect.tryPromise({
        try: () =>
          db
            .select({ id: sessions.id, restrictedUntil: sessions.restrictedUntil })
            .from(sessions)
            .where(and(eq(sessions.accountId, accountId), gt(sessions.expiresAt, nowSec)))
            .orderBy(desc(sessions.lastUsedAt))
            .limit(MAX_SESSIONS_PER_ACCOUNT),
        catch: (cause) => new DatabaseError({ cause }),
      });
      return rows.map((row) => ({ id: row.id, restricted: row.restrictedUntil !== null }));
    });

  const resolveSessionByBinding = (
    accountId: string,
    profileId: string,
    sessionBinding: string,
  ): Effect.Effect<string | null, DatabaseError, Db> =>
    Effect.gen(function* () {
      const rows = yield* liveSessionRows(accountId);
      return matchBinding(
        rows.map((row) => row.id),
        profileId,
        sessionBinding,
      );
    }).pipe(Effect.withSpan("auth.session.resolve_binding"));

  const classifyCallerSession = (
    accountId: string,
    profileId: string,
    caller: { cookieSessionHash?: string | null; sessionBinding?: string | null },
  ): Effect.Effect<CallerSessionResolution, DatabaseError, Db> =>
    Effect.gen(function* () {
      const { cookieSessionHash, sessionBinding } = caller;
      if (!cookieSessionHash && !sessionBinding) return { _tag: "none" } as const;
      const rows = yield* liveSessionRows(accountId);
      const ids = rows.map((row) => row.id);
      const hash =
        cookieSessionHash && ids.includes(cookieSessionHash)
          ? cookieSessionHash
          : sessionBinding
            ? matchBinding(ids, profileId, sessionBinding)
            : null;
      const row = hash === null ? undefined : rows.find((r) => r.id === hash);
      if (!row) return { _tag: "stale" } as const;
      return { _tag: "resolved", sessionHash: row.id, restricted: row.restricted } as const;
    }).pipe(Effect.withSpan("auth.session.classify_caller"));

  const resolveLiveOrdinarySession = (
    accountId: string,
    profileId: string,
    caller: { cookieSessionHash: string | null; sessionBinding: string | null },
    options?: { readonly requirePasskey?: boolean },
  ): Effect.Effect<
    { sessionHash: string; familyId: string; passkeyless: boolean } | null,
    DatabaseError,
    Db
  > =>
    Effect.gen(function* () {
      const { cookieSessionHash, sessionBinding } = caller;
      if (!cookieSessionHash && !sessionBinding) return null;
      const { db } = yield* Db;
      const nowSec = toEpochSeconds(now());
      const rows = yield* Effect.tryPromise({
        try: () =>
          db
            .select({
              id: sessions.id,
              familyId: sessions.familyId,
              allowed: options?.requirePasskey
                ? sql<number>`${ordinarySessionAllowed(db, accountId)}`.mapWith(Number)
                : sql<number>`1`.mapWith(Number),
            })
            .from(sessions)
            .where(
              and(
                eq(sessions.accountId, accountId),
                isNull(sessions.restrictedUntil),
                gt(sessions.expiresAt, nowSec),
              ),
            )
            .orderBy(desc(sessions.lastUsedAt))
            .limit(MAX_SESSIONS_PER_ACCOUNT),
        catch: (cause) => new DatabaseError({ cause }),
      });
      const ids = rows.map((row) => row.id);
      const hash =
        cookieSessionHash && ids.includes(cookieSessionHash)
          ? cookieSessionHash
          : sessionBinding
            ? matchBinding(ids, profileId, sessionBinding)
            : null;
      const row = hash === null ? undefined : rows.find((r) => r.id === hash);
      return row
        ? { sessionHash: row.id, familyId: row.familyId, passkeyless: !row.allowed }
        : null;
    }).pipe(Effect.withSpan("auth.session.check_live"));

  const endRestrictedSession = (
    profileId: string,
    sessionBinding: string,
    cookieSessionHash: string | null,
  ): Effect.Effect<{ ended: boolean; endedCookieSession: boolean }, DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const at = now();
      const account = db
        .select({ accountId: users.accountId })
        .from(users)
        .where(eq(users.id, profileId));
      const restrictedRows = db
        .select({ hash: sessions.id, accountId: sessions.accountId, familyId: sessions.familyId })
        .from(sessions)
        .where(and(inArray(sessions.accountId, account), isNotNull(sessions.restrictedUntil)))
        .orderBy(desc(sessions.lastUsedAt))
        .limit(MAX_SESSIONS_PER_ACCOUNT);
      const records = db
        .select({
          hash: rotatedSessions.tokenHash,
          accountId: rotatedSessions.accountId,
          familyId: rotatedSessions.familyId,
        })
        .from(rotatedSessions)
        .where(
          and(
            inArray(rotatedSessions.accountId, account),
            inArray(
              rotatedSessions.familyId,
              db
                .select({ familyId: sessions.familyId })
                .from(sessions)
                .where(
                  and(inArray(sessions.accountId, account), isNotNull(sessions.restrictedUntil)),
                ),
            ),
            gt(rotatedSessions.expiresAt, at.epochMilliseconds),
          ),
        )
        .orderBy(desc(rotatedSessions.rotatedAt))
        .limit(END_RECORD_CANDIDATES);
      const { candidates, cookieFamily } = yield* Effect.tryPromise({
        try: async () => {
          if (cookieSessionHash === null) {
            const [rows, recs] = canBatch(db)
              ? await db.batch([restrictedRows, records])
              : ([await restrictedRows, await records] as const);
            return { candidates: [...rows, ...recs], cookieFamily: undefined };
          }
          const cookieRead = familyOf(db, cookieSessionHash, at).limit(1);
          const [rows, recs, cookieRows] = canBatch(db)
            ? await db.batch([restrictedRows, records, cookieRead])
            : ([await restrictedRows, await records, await cookieRead] as const);
          return { candidates: [...rows, ...recs], cookieFamily: cookieRows[0]?.familyId };
        },
        catch: (cause) => new DatabaseError({ cause }),
      });
      const hash = matchBinding(
        candidates.map((c) => c.hash),
        profileId,
        sessionBinding,
      );
      const match = hash === null ? undefined : candidates.find((c) => c.hash === hash);
      if (!match) {
        metricRecoverySessionEnd("none");
        return { ended: false, endedCookieSession: false };
      }
      const removed = yield* Effect.tryPromise({
        try: () =>
          db
            .delete(sessions)
            .where(
              and(
                eq(sessions.accountId, match.accountId),
                eq(sessions.familyId, match.familyId),
                isNotNull(sessions.restrictedUntil),
              ),
            )
            .returning({ id: sessions.id }),
        catch: (cause) => new DatabaseError({ cause }),
      });
      const ended = removed.length > 0;
      metricRecoverySessionEnd(ended ? "ended" : "none");
      return { ended, endedCookieSession: ended && cookieFamily === match.familyId };
    }).pipe(withSessionOp("end_recovery"));

  const invalidateOtherAccountSessions = (
    accountId: string,
    keepSessionHash: string,
    trigger: SecurityInvalidationTrigger = "passkey_register",
  ): Effect.Effect<void, DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      yield* Effect.tryPromise({
        try: () =>
          db
            .delete(sessions)
            .where(
              and(
                eq(sessions.accountId, accountId),
                outsideFamilyOf(db, sessions.familyId, keepSessionHash),
              ),
            ),
        catch: (cause) => new DatabaseError({ cause }),
      });
      metricSessionSecurityInvalidation(trigger);
    }).pipe(Effect.withSpan("auth.session.invalidate_other"));

  const listAccountSessions = (
    accountId: string,
    currentSessionHash: string | null,
  ): Effect.Effect<{ sessions: SessionSummary[] }, DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const rows = yield* Effect.tryPromise({
        try: () =>
          db
            .select({
              id: sessions.id,
              uaLabel: sessions.uaLabel,
              signedInAt:
                sql<number>`coalesce(${sessions.authenticatedAt}, ${sessions.createdAt})`.mapWith(
                  Number,
                ),
              lastUsedAt: sessions.lastUsedAt,
              expiresAt: sessions.expiresAt,
              isCurrent:
                currentSessionHash === null
                  ? sql<boolean>`0`.mapWith(Boolean)
                  : inArray(
                      sessions.familyId,
                      familyOf(db, currentSessionHash, now(), true),
                    ).mapWith(Boolean),
            })
            .from(sessions)
            .where(
              and(eq(sessions.accountId, accountId), gt(sessions.expiresAt, toEpochSeconds(now()))),
            )
            .orderBy(desc(sessions.lastUsedAt))
            .limit(MAX_SESSIONS_PER_ACCOUNT),
        catch: (cause) => new DatabaseError({ cause }),
      });
      return {
        sessions: rows.map((row) => ({
          id: sessionHandleFromHash(row.id),
          uaLabel: row.uaLabel,
          signedInAt: row.signedInAt,
          lastUsedAt: row.lastUsedAt,
          expiresAt: row.expiresAt,
          isCurrent: row.isCurrent,
        })),
      };
    }).pipe(withSessionOp("list"));

  const revokeAccountSession = (
    accountId: string,
    sessionHandle: string,
    currentSessionHash: string | null,
  ): Effect.Effect<{ revokedSelf: boolean }, AuthError | DatabaseError, Db> =>
    Effect.gen(function* () {
      if (!/^[0-9a-f]{16}$/.test(sessionHandle)) {
        return { revokedSelf: false };
      }
      const { db } = yield* Db;
      const upper = `${sessionHandle}g`;
      const families = db
        .select({ familyId: sessions.familyId })
        .from(sessions)
        .where(and(gte(sessions.id, sessionHandle), lt(sessions.id, upper)))
        .unionAll(
          db
            .select({ familyId: rotatedSessions.familyId })
            .from(rotatedSessions)
            .where(
              and(
                gte(rotatedSessions.tokenHash, sessionHandle),
                lt(rotatedSessions.tokenHash, upper),
              ),
            ),
        );
      const removal = db
        .delete(sessions)
        .where(and(eq(sessions.accountId, accountId), inArray(sessions.familyId, families)))
        .returning({ familyId: sessions.familyId });
      const { callerFamily, removed } = yield* Effect.tryPromise({
        try: async () => {
          if (currentSessionHash === null) {
            return { callerFamily: undefined, removed: await removal };
          }
          const callerRead = familyOf(db, currentSessionHash, now()).limit(1);
          const [callerRows, removedRows] = canBatch(db)
            ? await db.batch([callerRead, removal])
            : ([await callerRead, await removal] as const);
          return { callerFamily: callerRows[0]?.familyId, removed: removedRows };
        },
        catch: (cause) => new DatabaseError({ cause }),
      });
      if (removed.length > 0) metricSessionSecurityInvalidation("session_revoke");
      return {
        revokedSelf:
          callerFamily !== undefined && removed.some((row) => row.familyId === callerFamily),
      };
    }).pipe(withSessionOp("revoke"));

  const revokeAllOtherAccountSessions = (
    accountId: string,
    currentSessionHash: string,
  ): Effect.Effect<void, DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      yield* Effect.tryPromise({
        try: () =>
          db
            .delete(sessions)
            .where(
              and(
                eq(sessions.accountId, accountId),
                outsideFamilyOf(db, sessions.familyId, currentSessionHash),
              ),
            ),
        catch: (cause) => new DatabaseError({ cause }),
      });
      yield* Effect.tryPromise({
        try: () =>
          db
            .delete(oauthAuthorizationCodes)
            .where(eq(oauthAuthorizationCodes.accountId, accountId)),
        catch: (cause) => new DatabaseError({ cause }),
      });
      metricSessionSecurityInvalidation("session_revoke_all");
    }).pipe(withSessionOp("revoke_all"));

  return {
    invalidateSession,
    endReplacedSession,
    resolveSessionByBinding,
    classifyCallerSession,
    resolveLiveOrdinarySession,
    endRestrictedSession,
    invalidateOtherAccountSessions,
    listAccountSessions,
    revokeAccountSession,
    revokeAllOtherAccountSessions,
  };
}

export type SessionsModule = ReturnType<typeof createSessionsModule>;
