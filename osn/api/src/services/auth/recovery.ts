import { accounts, recoveryCodes, securityEvents, sessions } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import {
  generateRecoveryCodes as cryptoGenerateRecoveryCodes,
  hashRecoveryCode,
  RECOVERY_CODE_COUNT,
} from "@shared/crypto";
import { commitBatch } from "@shared/db-utils";
import { EmailService } from "@shared/email";
import type { SecurityEventKind } from "@shared/observability/metrics";
import { and, count, eq, isNull, or, sql } from "drizzle-orm";
import { Effect } from "effect";

import { forkBackground } from "../../lib/background";
import { RECOVERY_LOCKOUT_THRESHOLD } from "../../lib/recovery-lockout-store";
import {
  metricRecoveryCodeConsumed,
  metricRecoveryCodesGenerated,
  metricRecoveryLockout,
  metricSecurityEventNotified,
  metricSecurityEventNotifyDuration,
  metricSecurityEventRecorded,
  metricSessionSecurityInvalidation,
  withAuthLogin,
  withAuthRecovery,
} from "../../metrics";
import type { AuthContext } from "./context";
import { AuthError, DatabaseError } from "./errors";
import { genId, normaliseIdentifier, probeAccountId } from "./helpers";
import type { ProfilesModule } from "./profiles";
import type { TokensModule } from "./tokens";
import type { ProfileWithEmail, PublicProfile, SessionMeta, TokenSet } from "./types";
import { toPublicProfile } from "./types";

export function createRecoveryModule(
  ctx: AuthContext,
  profiles: ProfilesModule,
  tokens: TokensModule,
) {
  const { config, recoveryLockoutStore, hashIp, serverMac } = ctx;
  const { resolveIdentifier } = profiles;
  const { issueTokens } = tokens;
  const pepper = config.sessionIpPepper || undefined;
  const previousPepper = config.sessionIpPepperPrevious || undefined;

  const generateRecoveryCodesForAccount = (
    accountId: string,
    eventMeta?: SessionMeta,
  ): Effect.Effect<{ recoveryCodes: string[] }, DatabaseError, Db | EmailService> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const codes = cryptoGenerateRecoveryCodes(RECOVERY_CODE_COUNT);
      const nowSec = Math.floor(Date.now() / 1000);
      const rows = codes.map((code) => ({
        id: genId("rec_"),
        accountId,
        codeHash: hashRecoveryCode(code, pepper),
        usedAt: null,
        createdAt: nowSec,
      }));

      const securityEventRow: typeof securityEvents.$inferInsert = {
        id: genId("sev_"),
        accountId,
        kind: "recovery_code_generate",
        createdAt: nowSec,
        acknowledgedAt: null,
        ipHash: eventMeta?.ip ? hashIp(eventMeta.ip) : null,
        uaLabel: eventMeta?.uaLabel ?? null,
      };

      yield* Effect.tryPromise({
        try: () =>
          commitBatch(db, [
            db.delete(recoveryCodes).where(eq(recoveryCodes.accountId, accountId)),
            db.insert(recoveryCodes).values(rows),
            db.insert(securityEvents).values(securityEventRow),
          ]),
        catch: (cause) => new DatabaseError({ cause }),
      });

      metricRecoveryCodesGenerated();
      metricSessionSecurityInvalidation("recovery_code_generate");
      metricSecurityEventRecorded("recovery_code_generate");

      yield* forkBackground(
        notifyRecoveryByAccountId(accountId, "recovery_code_generate").pipe(
          Effect.timeout("10 seconds"),
          Effect.catch(() => Effect.void),
        ),
      );

      return { recoveryCodes: codes };
    }).pipe(withAuthRecovery("generate"));

  const notifyRecoveryByAccountId = (
    accountId: string,
    kind: SecurityEventKind,
  ): Effect.Effect<void, AuthError | DatabaseError, Db | EmailService> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const rows = yield* Effect.tryPromise({
        try: () => db.select().from(accounts).where(eq(accounts.id, accountId)).limit(1),
        catch: (cause) => new DatabaseError({ cause }),
      });
      const email = rows[0]?.email ?? null;
      yield* notifyRecovery(email, kind);
    });

  const notifyRecovery = (
    recipientEmail: string | null,
    kind: SecurityEventKind,
  ): Effect.Effect<void, AuthError, EmailService> =>
    Effect.gen(function* () {
      if (!recipientEmail) {
        metricSecurityEventNotified(kind, "skipped");
        return;
      }

      const template =
        kind === "recovery_code_generate" ? "recovery-generated" : "recovery-consumed";
      const email = yield* EmailService;
      const start = Date.now();
      yield* email
        .send({ template, to: recipientEmail, data: { instanceName: config.instanceName } })
        .pipe(
          Effect.mapError(() => new AuthError({ message: "notify_dispatch_failed" })),
          Effect.tap(() =>
            Effect.sync(() => {
              metricSecurityEventNotifyDuration((Date.now() - start) / 1000, "ok");
              metricSecurityEventNotified(kind, "sent");
            }),
          ),
          Effect.tapError(() =>
            Effect.sync(() => {
              metricSecurityEventNotifyDuration((Date.now() - start) / 1000, "error");
              metricSecurityEventNotified(kind, "failed");
            }),
          ),
        );
    }).pipe(Effect.withSpan("auth.security_event.notify", { attributes: { kind } }));

  const recordRecoveryLockoutEvent = (
    accountId: string,
    eventMeta?: SessionMeta,
  ): Effect.Effect<void, never, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const nowSec = Math.floor(Date.now() / 1000);
      yield* Effect.tryPromise({
        try: () =>
          db.insert(securityEvents).values({
            id: genId("sev_"),
            accountId,
            kind: "recovery_code_lockout",
            createdAt: nowSec,
            acknowledgedAt: null,
            ipHash: eventMeta?.ip ? hashIp(eventMeta.ip) : null,
            uaLabel: eventMeta?.uaLabel ?? null,
          }),
        catch: (cause) => new DatabaseError({ cause }),
      }).pipe(
        Effect.tap(() => Effect.sync(() => metricSecurityEventRecorded("recovery_code_lockout"))),
        Effect.catch((cause) =>
          Effect.logWarning("auth.recovery.lockout: audit write failed").pipe(
            Effect.annotateLogs({ error: String(cause) }),
          ),
        ),
      );
    }).pipe(Effect.withSpan("auth.recovery.lockout"));

  const consumeRecoveryCode = (
    identifier: string,
    code: string,
    eventMeta?: SessionMeta,
  ): Effect.Effect<{ profile: ProfileWithEmail }, AuthError | DatabaseError, Db | EmailService> =>
    Effect.gen(function* () {
      const normalised = normaliseIdentifier(identifier);
      const profile = yield* resolveIdentifier(identifier);
      const { db } = yield* Db;
      const probe = serverMac.probeKey(normalised);
      const nowSec = Math.floor(Date.now() / 1000);

      const candidateHashes: string[] = [];
      if (pepper) candidateHashes.push(hashRecoveryCode(code, pepper));
      if (previousPepper && previousPepper !== pepper) {
        candidateHashes.push(hashRecoveryCode(code, previousPepper));
      }
      candidateHashes.push(hashRecoveryCode(code));
      const codeHashMatch =
        candidateHashes.length === 1
          ? eq(recoveryCodes.codeHash, candidateHashes[0]!)
          : or(...candidateHashes.map((h) => eq(recoveryCodes.codeHash, h)))!;

      const tryConsume = (accountId: string) =>
        Effect.tryPromise({
          try: () =>
            db
              .update(recoveryCodes)
              .set({ usedAt: nowSec })
              .where(
                and(
                  eq(recoveryCodes.accountId, accountId),
                  codeHashMatch,
                  isNull(recoveryCodes.usedAt),
                ),
              )
              .returning({ id: recoveryCodes.id }),
          catch: (cause) => new DatabaseError({ cause }),
        });

      const classify = (accountId: string) =>
        Effect.tryPromise({
          try: () =>
            db
              .select({ usedAt: recoveryCodes.usedAt })
              .from(recoveryCodes)
              .where(and(eq(recoveryCodes.accountId, accountId), codeHashMatch))
              .limit(1),
          catch: (cause) => new DatabaseError({ cause }),
        });

      const padRefusal = Effect.gen(function* () {
        const sentinel = probeAccountId();
        yield* tryConsume(sentinel);
        yield* Effect.all(
          [classify(sentinel), Effect.promise(() => recoveryLockoutStore.recordFailure(probe))],
          { concurrency: "unbounded", discard: true },
        );
      });

      if (!profile) {
        yield* Effect.promise(() => recoveryLockoutStore.status(probe));
        yield* padRefusal;
        metricRecoveryCodeConsumed("invalid");
        return yield* Effect.fail(new AuthError({ message: "Invalid request" }));
      }

      const lockout = yield* Effect.promise(() => recoveryLockoutStore.status(profile.accountId));
      if (lockout.status !== "open") {
        yield* padRefusal;
        metricRecoveryLockout(lockout.status === "locked" ? "locked" : "unavailable");
        metricRecoveryCodeConsumed("invalid");
        return yield* Effect.fail(new AuthError({ message: "Invalid request" }));
      }

      const consumedRows = yield* tryConsume(profile.accountId);

      if (consumedRows.length === 0) {
        const [replayRows, attempts] = yield* Effect.all(
          [
            classify(profile.accountId),
            Effect.promise(() => recoveryLockoutStore.recordFailure(profile.accountId)),
          ],
          { concurrency: "unbounded" },
        );
        if (replayRows[0] && replayRows[0].usedAt !== null) {
          yield* Effect.logWarning("Used recovery code replayed");
          metricRecoveryCodeConsumed("used");
        } else {
          metricRecoveryCodeConsumed("invalid");
        }
        if (attempts === "unknown") {
          metricRecoveryLockout("unavailable");
        } else if (attempts === RECOVERY_LOCKOUT_THRESHOLD) {
          yield* forkBackground(recordRecoveryLockoutEvent(profile.accountId, eventMeta));
        }
        return yield* Effect.fail(new AuthError({ message: "Invalid request" }));
      }

      const securityEventRow: typeof securityEvents.$inferInsert = {
        id: genId("sev_"),
        accountId: profile.accountId,
        kind: "recovery_code_consume",
        createdAt: nowSec,
        acknowledgedAt: null,
        ipHash: eventMeta?.ip ? hashIp(eventMeta.ip) : null,
        uaLabel: eventMeta?.uaLabel ?? null,
      };

      yield* Effect.tryPromise({
        try: () =>
          commitBatch(db, [
            db.delete(sessions).where(eq(sessions.accountId, profile.accountId)),
            db.insert(securityEvents).values(securityEventRow),
            db
              .update(accounts)
              .set({ lastRecoveredAt: nowSec })
              .where(eq(accounts.id, profile.accountId)),
          ]),
        catch: (cause) => new DatabaseError({ cause }),
      });

      metricRecoveryCodeConsumed("success");
      if (lockout.failures > 0) {
        yield* forkBackground(
          Effect.promise(() => recoveryLockoutStore.reset(profile.accountId, lockout.failures)),
        );
        metricRecoveryLockout("reset");
      }
      metricSessionSecurityInvalidation("recovery_code_consume");
      metricSecurityEventRecorded("recovery_code_consume");

      yield* forkBackground(
        notifyRecovery(profile.email, "recovery_code_consume").pipe(
          Effect.timeout("10 seconds"),
          Effect.catch(() => Effect.void),
        ),
      );

      return { profile };
    }).pipe(withAuthRecovery("consume"));

  const completeRecoveryLogin = (
    identifier: string,
    code: string,
    sessionMeta?: SessionMeta,
  ): Effect.Effect<
    { session: TokenSet; profile: PublicProfile },
    AuthError | DatabaseError,
    Db | EmailService
  > =>
    Effect.gen(function* () {
      const { profile } = yield* consumeRecoveryCode(identifier, code, sessionMeta);
      const session = yield* issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
        undefined,
        sessionMeta,
        profile.accountDeletedAt,
      );
      return { session, profile: toPublicProfile(profile, profile.email) };
    }).pipe(withAuthLogin("recovery_code"));

  const countActiveRecoveryCodes = (
    accountId: string,
  ): Effect.Effect<
    { active: number; total: number; generatedAt: number | null },
    DatabaseError,
    Db
  > =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const rows = yield* Effect.tryPromise({
        try: () =>
          db
            .select({
              active:
                sql<number>`sum(case when ${recoveryCodes.usedAt} is null then 1 else 0 end)`.mapWith(
                  Number,
                ),
              total: count(),
              generatedAt: sql<number | null>`max(${recoveryCodes.createdAt})`.mapWith(Number),
            })
            .from(recoveryCodes)
            .where(eq(recoveryCodes.accountId, accountId)),
        catch: (cause) => new DatabaseError({ cause }),
      });
      return {
        active: rows[0]?.active ?? 0,
        total: rows[0]?.total ?? 0,
        generatedAt: rows[0]?.generatedAt ?? null,
      };
    });

  return {
    generateRecoveryCodesForAccount,
    notifyRecovery,
    notifyRecoveryByAccountId,
    consumeRecoveryCode,
    completeRecoveryLogin,
    countActiveRecoveryCodes,
  };
}
