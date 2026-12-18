import { accounts, securityEvents, totpCredentials } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { base32Encode, generateTotpSecret, totpUri, verifyTotpCode } from "@shared/crypto/totp";
import { commitBatch, rowsChanged } from "@shared/db-utils";
import { EmailService } from "@shared/email";
import type { StepUpPurpose, TotpVerifyResult } from "@shared/observability/metrics";
import type { Temporal } from "@shared/temporal";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { Effect } from "effect";

import { forkBackground } from "../../lib/background";
import { now, toEpochSeconds } from "../../lib/clock";
import {
  currentTotpKeyVersion,
  decryptTotpSecret,
  encryptTotpSecret,
  fromJsonSafe,
  toJsonSafe,
  type EncryptedTotpSecret,
  type TotpKeyRing,
} from "../../lib/totp-secret-crypto";
import {
  metricSecurityEventRecorded,
  metricTotpLockout,
  metricTotpRekeyed,
  metricTotpVerified,
  withTotpOp,
  type TotpLockoutScope,
} from "../../metrics";
import { claimEntry, guessEntry, spendEntry } from "./attempts";
import { TOTP_ENROLL_TTL, TOTP_LOCKOUT_THRESHOLD, TOTP_MAX_ENROLL_ATTEMPTS } from "./constants";
import type { AuthContext } from "./context";
import { AuthError, type CoordinationError, DatabaseError } from "./errors";
import { genId } from "./helpers";
import type { SecurityEventsModule } from "./security-events";
import type { MintingSession, StepUpModule, StepUpVerifyContext } from "./step-up";
import { storeCall } from "./store-call";
import type { SessionMeta } from "./types";

const GENERIC_CODE_FAILURE = "Invalid or expired code";

export interface TotpStatus {
  enrolled: boolean;
  label: string | null;
  lastUsedAt: number | null;
  createdAt: number | null;
}

export function createTotpModule(
  ctx: AuthContext,
  securityEventsModule: SecurityEventsModule,
  stepUp: StepUpModule,
) {
  const { config, stores, hashIp, totpLockoutStore } = ctx;
  const { issueStepUpToken, verifyStepUpForTotpEnroll, verifyStepUpForTotpDisable } = stepUp;

  const keyRing = (): Effect.Effect<TotpKeyRing, AuthError> =>
    config.totpEncryptionKeys && config.totpEncryptionKeys.size > 0
      ? Effect.succeed(config.totpEncryptionKeys)
      : Effect.fail(new AuthError({ message: "TOTP is not configured" }));

  const confirmedCredential = (accountId: string) =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const rows = yield* Effect.tryPromise({
        try: () =>
          db
            .select()
            .from(totpCredentials)
            .where(
              and(eq(totpCredentials.accountId, accountId), isNotNull(totpCredentials.confirmedAt)),
            )
            .limit(1),
        catch: (cause) => new DatabaseError({ cause }),
      });
      return rows[0] ?? null;
    });

  const consumeStep = (
    credentialId: string,
    step: number,
    at: Temporal.Instant,
    rekey: EncryptedTotpSecret | null,
  ) =>
    Effect.gen(function* () {
      const { db } = yield* Db;

      const changes: Partial<typeof totpCredentials.$inferInsert> = {
        lastUsedStep: step,
        lastUsedAt: toEpochSeconds(at),
      };
      if (rekey) {
        changes.secretCiphertext = Buffer.from(rekey.ciphertext);
        changes.iv = Buffer.from(rekey.iv);
        changes.keyVersion = rekey.keyVersion;
      }

      const result = yield* Effect.tryPromise({
        try: () =>
          db
            .update(totpCredentials)
            .set(changes)
            .where(
              and(
                eq(totpCredentials.id, credentialId),
                isNotNull(totpCredentials.confirmedAt),
                sql`(${totpCredentials.lastUsedStep} is null or ${totpCredentials.lastUsedStep} < ${step})`,
              ),
            ),
        catch: (cause) => new DatabaseError({ cause }),
      });
      return rowsChanged(result) > 0;
    });

  const lockoutKey = (accountId: string, scope: TotpLockoutScope): string =>
    scope === "step_up" ? accountId : `${scope}:${accountId}`;

  const rejectCode = (scope: TotpLockoutScope, attempts: number, result: TotpVerifyResult) =>
    Effect.gen(function* () {
      metricTotpLockout(attempts >= TOTP_LOCKOUT_THRESHOLD ? "locked" : "recorded", scope);
      metricTotpVerified(result);
      return yield* Effect.fail(new AuthError({ message: GENERIC_CODE_FAILURE }));
    });

  const checkTotpCode = (
    accountId: string,
    code: string,
    scope: TotpLockoutScope,
  ): Effect.Effect<void, AuthError | DatabaseError, Db> =>
    Effect.gen(function* () {
      const ring = yield* keyRing();

      const key = lockoutKey(accountId, scope);
      const [attempts, credential] = yield* Effect.all(
        [Effect.promise(() => totpLockoutStore.recordFailure(key)), confirmedCredential(accountId)],
        { concurrency: "unbounded" },
      );
      if (attempts === "unknown" || attempts > TOTP_LOCKOUT_THRESHOLD) {
        yield* Effect.promise(() => verifyTotpCode({ secret: new Uint8Array(0), code }));
        if (attempts === "unknown") {
          metricTotpLockout("unavailable", scope);
        } else {
          metricTotpLockout("locked", scope);
          metricTotpVerified("locked_out");
        }
        return yield* Effect.fail(new AuthError({ message: GENERIC_CODE_FAILURE }));
      }

      const opened = credential
        ? yield* Effect.promise(() =>
            decryptTotpSecret(ring, accountId, credential).catch(() => null),
          )
        : null;
      if (credential && !opened) {
        yield* Effect.logError("auth.totp credential is unreadable under every configured key", {
          keyVersion: credential.keyVersion,
        });
      }

      const matched = yield* Effect.promise(() =>
        verifyTotpCode({ secret: opened?.secret ?? new Uint8Array(0), code }),
      );
      if (!matched || !credential || !opened) {
        return yield* rejectCode(
          scope,
          attempts,
          credential ? (opened ? "invalid" : "unreadable") : "not_enrolled",
        );
      }

      const currentVersion = currentTotpKeyVersion(ring);
      const needsRekey = opened.keyVersion !== currentVersion;

      const rekey = needsRekey
        ? yield* Effect.promise(() =>
            encryptTotpSecret(ring, accountId, opened.secret).catch(() => null),
          )
        : null;
      if (needsRekey && !rekey) {
        yield* Effect.logError("auth.totp re-encryption failed; leaving the row on its old key", {
          keyVersion: credential.keyVersion,
        });
        metricTotpRekeyed("failed");
      }

      const claimed = yield* consumeStep(credential.id, matched.step, now(), rekey);
      if (!claimed) {
        return yield* rejectCode(scope, attempts, "replayed");
      }
      if (rekey) metricTotpRekeyed("ok");

      yield* forkBackground(Effect.promise(() => totpLockoutStore.reset(key, attempts)));
      metricTotpLockout("reset", scope);
      metricTotpVerified("ok");
    });

  const burnTotpCheckCost = (
    code: string,
    probe: string,
  ): Effect.Effect<void, AuthError | DatabaseError, Db> =>
    Effect.gen(function* () {
      yield* keyRing();
      const key = lockoutKey(probe, "recovery");
      yield* Effect.all(
        [Effect.promise(() => totpLockoutStore.recordFailure(key)), confirmedCredential(probe)],
        { concurrency: "unbounded", discard: true },
      );
      yield* Effect.promise(() => verifyTotpCode({ secret: new Uint8Array(0), code }));
    });

  const beginTotpEnrollment = (
    accountId: string,
    stepUpToken: string,
    opts?: { readonly email?: string; readonly stepUpContext?: StepUpVerifyContext },
  ): Effect.Effect<
    { otpauthUri: string; totpSecret: string },
    AuthError | DatabaseError | CoordinationError,
    Db
  > =>
    Effect.gen(function* () {
      yield* verifyStepUpForTotpEnroll(accountId, stepUpToken, opts?.stepUpContext);
      const ring = yield* keyRing();

      const existing = yield* confirmedCredential(accountId);
      if (existing) {
        return yield* Effect.fail(
          new AuthError({ message: "An authenticator app is already set up on this account" }),
        );
      }

      let accountEmail = opts?.email;
      if (accountEmail === undefined) {
        const { db } = yield* Db;
        const accountRows = yield* Effect.tryPromise({
          try: () =>
            db
              .select({ email: accounts.email })
              .from(accounts)
              .where(eq(accounts.id, accountId))
              .limit(1),
          catch: (cause) => new DatabaseError({ cause }),
        });
        const account = accountRows[0];
        if (!account) {
          return yield* Effect.fail(new AuthError({ message: "Account not found" }));
        }
        accountEmail = account.email;
      }

      const secret = generateTotpSecret();
      const encrypted = yield* Effect.tryPromise({
        try: () => encryptTotpSecret(ring, accountId, secret),
        catch: (cause) => new DatabaseError({ cause }),
      });

      yield* storeCall(stores.pendingTotpEnrollments, "set", () =>
        stores.pendingTotpEnrollments.set(
          accountId,
          {
            ...toJsonSafe(encrypted),
            expiresAt: now().add(TOTP_ENROLL_TTL).epochMilliseconds,
          },
          TOTP_ENROLL_TTL,
        ),
      );

      return {
        otpauthUri: totpUri({ secret, accountName: accountEmail, issuer: config.rpName }),
        totpSecret: base32Encode(secret),
      };
    }).pipe(withTotpOp("enroll_begin"));

  const completeTotpEnrollment = (
    accountId: string,
    code: string,
    label: string | null,
    eventMeta?: SessionMeta,
  ): Effect.Effect<
    { enrolled: true },
    AuthError | DatabaseError | CoordinationError,
    Db | EmailService
  > =>
    Effect.gen(function* () {
      const ring = yield* keyRing();

      const guessed = yield* guessEntry(
        stores.pendingTotpEnrollments,
        accountId,
        TOTP_MAX_ENROLL_ATTEMPTS,
      );
      if (!guessed) {
        return yield* Effect.fail(new AuthError({ message: GENERIC_CODE_FAILURE }));
      }
      const { entry: pending, standing } = guessed;
      if (standing === "spent") {
        metricTotpVerified("invalid");
        return yield* Effect.fail(new AuthError({ message: GENERIC_CODE_FAILURE }));
      }

      const existing = yield* confirmedCredential(accountId);
      if (existing) {
        return yield* Effect.fail(
          new AuthError({ message: "An authenticator app is already set up on this account" }),
        );
      }

      const opened = yield* Effect.tryPromise({
        try: () => decryptTotpSecret(ring, accountId, fromJsonSafe(pending)),
        catch: (cause) => new DatabaseError({ cause }),
      });

      const matched = yield* Effect.promise(() => verifyTotpCode({ secret: opened.secret, code }));
      if (!matched) {
        if (standing === "last") {
          yield* spendEntry(stores.pendingTotpEnrollments, accountId, pending);
        }
        metricTotpVerified("invalid");
        return yield* Effect.fail(new AuthError({ message: GENERIC_CODE_FAILURE }));
      }

      if (!(yield* claimEntry(stores.pendingTotpEnrollments, accountId, pending))) {
        metricTotpVerified("invalid");
        return yield* Effect.fail(new AuthError({ message: GENERIC_CODE_FAILURE }));
      }

      const { db } = yield* Db;
      const nowSec = toEpochSeconds(now());
      const stored = fromJsonSafe(pending);
      yield* Effect.tryPromise({
        try: () =>
          commitBatch(db, [
            db.insert(totpCredentials).values({
              id: genId("totp_"),
              accountId,
              secretCiphertext: Buffer.from(stored.secretCiphertext),
              iv: Buffer.from(stored.iv),
              keyVersion: opened.keyVersion,
              label,
              confirmedAt: nowSec,
              lastUsedAt: nowSec,
              lastUsedStep: matched.step,
              createdAt: nowSec,
            }),
            db.insert(securityEvents).values({
              id: genId("sev_"),
              accountId,
              kind: "totp_enrolled",
              createdAt: nowSec,
              acknowledgedAt: null,
              ipHash: eventMeta?.ip ? hashIp(eventMeta.ip) : null,
              uaLabel: eventMeta?.uaLabel ?? null,
            }),
          ]),
        catch: (cause) => new DatabaseError({ cause }),
      });

      metricSecurityEventRecorded("totp_enrolled");
      metricTotpVerified("ok");

      yield* forkBackground(
        securityEventsModule
          .notifySecurityEventByAccountId(accountId, "totp_enrolled", "totp-enrolled", {})
          .pipe(
            Effect.timeout("10 seconds"),
            Effect.catch(() => Effect.void),
          ),
      );

      return { enrolled: true as const };
    }).pipe(withTotpOp("enroll_complete"));

  const disableTotp = (
    accountId: string,
    stepUpToken: string,
    eventMeta?: SessionMeta,
    stepUpContext?: StepUpVerifyContext,
  ): Effect.Effect<
    { disabled: boolean },
    AuthError | DatabaseError | CoordinationError,
    Db | EmailService
  > =>
    Effect.gen(function* () {
      yield* verifyStepUpForTotpDisable(accountId, stepUpToken, stepUpContext);

      const credential = yield* confirmedCredential(accountId);
      if (!credential) {
        return { disabled: false };
      }

      const { db } = yield* Db;
      const nowSec = toEpochSeconds(now());
      yield* Effect.tryPromise({
        try: () =>
          commitBatch(db, [
            db.delete(totpCredentials).where(eq(totpCredentials.id, credential.id)),
            db.insert(securityEvents).values({
              id: genId("sev_"),
              accountId,
              kind: "totp_disabled",
              createdAt: nowSec,
              acknowledgedAt: null,
              ipHash: eventMeta?.ip ? hashIp(eventMeta.ip) : null,
              uaLabel: eventMeta?.uaLabel ?? null,
            }),
          ]),
        catch: (cause) => new DatabaseError({ cause }),
      });

      metricSecurityEventRecorded("totp_disabled");

      yield* storeCall(stores.pendingTotpEnrollments, "delete", () =>
        stores.pendingTotpEnrollments.delete(accountId),
      );

      yield* forkBackground(
        securityEventsModule
          .notifySecurityEventByAccountId(accountId, "totp_disabled", "totp-disabled", {})
          .pipe(
            Effect.timeout("10 seconds"),
            Effect.catch(() => Effect.void),
          ),
      );

      return { disabled: true };
    }).pipe(withTotpOp("disable"));

  const getTotpStatus = (
    accountId: string,
  ): Effect.Effect<TotpStatus, AuthError | DatabaseError, Db> =>
    Effect.gen(function* () {
      const credential = yield* confirmedCredential(accountId);
      return {
        enrolled: credential !== null,
        label: credential?.label ?? null,
        lastUsedAt: credential?.lastUsedAt ?? null,
        createdAt: credential?.createdAt ?? null,
      };
    }).pipe(withTotpOp("status"));

  const completeStepUpTotp = (
    minting: MintingSession,
    code: string,
    purpose?: StepUpPurpose,
  ): Effect.Effect<{ stepUpToken: string; expiresIn: number }, AuthError | DatabaseError, Db> =>
    Effect.gen(function* () {
      yield* checkTotpCode(minting.accountId, code, "step_up");
      const stepUpToken = yield* issueStepUpToken(minting, "totp", purpose);
      return { stepUpToken, expiresIn: ctx.stepUpTokenTtl.total("seconds") };
    }).pipe(withTotpOp("verify"));

  return {
    beginTotpEnrollment,
    completeTotpEnrollment,
    disableTotp,
    getTotpStatus,
    completeStepUpTotp,
    checkTotpCode,
    burnTotpCheckCost,
  };
}

export type TotpModule = ReturnType<typeof createTotpModule>;
