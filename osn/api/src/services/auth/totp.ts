/**
 * TOTP (RFC 6238) — enrolment, verification and removal.
 *
 * A second factor that depends on neither the account's mailbox nor its passkey
 * device, and works offline. It is a step-up factor at named purposes and a
 * recovery factor at `POST /login/recovery/totp/complete`, which mints a
 * restricted recovery session. It is never a login factor:
 * wiki/osn/passkey-primary.md's "passkeys are the only primary factor" rule
 * holds.
 *
 * Three properties carry the security of this module, and each is enforced in
 * one place rather than at every call site:
 *
 * - **The secret is never stored in the clear.** `lib/totp-secret-crypto.ts`
 *   owns encryption; the raw bytes exist only as a local inside a verify.
 * - **Every accepted code is single use** (RFC 6238 §5.2), enforced by the
 *   conditional UPDATE in `consumeStep` rather than by a read-then-write.
 * - **Every failure looks the same on the wire.** Wrong code, replayed code, no
 *   credential and locked-out all answer one message and cost roughly one
 *   verification, so the route is not an oracle for whether an account has a
 *   second factor.
 *
 * See wiki/osn/totp.md.
 */

import { accounts, securityEvents, totpCredentials } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { base32Encode, generateTotpSecret, totpUri, verifyTotpCode } from "@shared/crypto/totp";
import { commitBatch, rowsChanged } from "@shared/db-utils";
import { EmailService } from "@shared/email";
import type { StepUpPurpose, TotpVerifyResult } from "@shared/observability/metrics";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { Effect } from "effect";

import { forkBackground } from "../../lib/background";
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
import { TOTP_ENROLL_TTL_MS, TOTP_LOCKOUT_THRESHOLD, TOTP_MAX_ENROLL_ATTEMPTS } from "./constants";
import type { AuthContext } from "./context";
import { AuthError, type CoordinationError, DatabaseError } from "./errors";
import { genId } from "./helpers";
import type { SecurityEventsModule } from "./security-events";
import type { MintingSession, StepUpModule } from "./step-up";
import { storeCall } from "./store-call";
import type { SessionMeta } from "./types";

/**
 * The one message every failing code check answers with. A caller learns that
 * the attempt failed and nothing else — not whether the account has a
 * credential, not whether the code was right but already spent.
 */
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

  /**
   * The encryption keys, or a failure. Every path that touches a secret goes
   * through here, so "no key configured" can only ever mean the feature is
   * unavailable — there is no branch anywhere that falls back to storing or
   * comparing a plaintext secret.
   *
   * An EMPTY ring counts as no ring. A `Map` is always truthy, so without the
   * size check an empty one would pass as a configured key and reach
   * `encryptTotpSecret`, which then has no version to write under.
   */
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

  /**
   * Claim `step` for a credential, or report that it is already spent — and, if
   * `rekey` is given, move the row onto the current encryption key in the same
   * breath.
   *
   * One conditional UPDATE, deliberately: a SELECT-then-UPDATE would let two
   * concurrent submissions of the same code both read a lower stored step and
   * both proceed, which is exactly the replay §5.2 forbids. SQLite and D1 both
   * apply a single statement atomically, so the loser of the race changes zero
   * rows and is rejected. It is NOT run inside `commitBatch`, which returns
   * `void` and would leave nothing to count.
   *
   * The re-encryption rides THIS statement rather than a second one, and that
   * is the whole design: `rekey` is ciphertext computed in memory from a secret
   * already decrypted, so nothing is read here that was not read before, the
   * `WHERE` is untouched, and the row is still claimed exactly once. Splitting
   * it into a read plus a write — or into two writes — would put the replay
   * back. The loser of a race changes zero rows, so it also writes no
   * ciphertext: a row can never end up with a version stamp that disagrees with
   * the key its ciphertext is under, because both move under the same
   * condition.
   */
  const consumeStep = (
    credentialId: string,
    step: number,
    nowSec: number,
    rekey: EncryptedTotpSecret | null,
  ) =>
    Effect.gen(function* () {
      const { db } = yield* Db;

      const changes: Partial<typeof totpCredentials.$inferInsert> = {
        lastUsedStep: step,
        lastUsedAt: nowSec,
      };
      if (rekey) {
        // `Buffer.from`, matching the insert in `completeTotpEnrollment`: the
        // columns are drizzle `blob({ mode: "buffer" })`, and what D1 does with
        // a bare `Uint8Array` on the WRITE side is the half the in-memory
        // driver cannot tell us about.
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

  /**
   * The lockout counter key for one code check.
   *
   * Two surfaces verify TOTP codes and they must NOT share a counter.
   * `POST /step-up/totp/complete` is authenticated: moving its counter requires
   * a valid access token for the account. `POST /login/recovery/totp/complete`
   * is not, and it accepts a handle — which is public. Sharing would let anyone
   * who knows a handle spend the account's five attempts and lock its step-up
   * for {@link TOTP_LOCKOUT_MS}, repeatedly and indefinitely, taking
   * `passkey_register`, `recovery_generate`, `totp_enroll`, `totp_disable`,
   * `account_delete` and `account_export` with it for any user whose only
   * non-passkey factor is TOTP. Fail-closed makes that worse, not better: one
   * store error would lock both surfaces at once.
   *
   * Splitting costs five extra guesses per window against a space of three
   * accepted codes in a million — nothing — and each surface keeps its own
   * threshold intact.
   */
  const lockoutKey = (accountId: string, scope: TotpLockoutScope): string =>
    scope === "step_up" ? accountId : `${scope}:${accountId}`;

  /**
   * Refuse a code that was compared and failed. `attempts` is the count this
   * attempt took on the way in, so nothing more is written here.
   */
  const rejectCode = (scope: TotpLockoutScope, attempts: number, result: TotpVerifyResult) =>
    Effect.gen(function* () {
      // "locked" on the attempt that reaches the threshold, so the dashboard
      // separates a fat-fingered code from an account under a grinding attack.
      metricTotpLockout(attempts >= TOTP_LOCKOUT_THRESHOLD ? "locked" : "recorded", scope);
      metricTotpVerified(result);
      return yield* Effect.fail(new AuthError({ message: GENERIC_CODE_FAILURE }));
    });

  /**
   * Verify `code` against the account's confirmed credential and consume the
   * step it matched. The single entry point for every TOTP check — the step-up
   * ceremony and account recovery both come through here — so the lockout, the
   * constant-cost "not enrolled" branch and single-use consumption cannot be
   * forgotten by a new caller.
   *
   * `scope` names the calling ceremony and selects the lockout counter; see
   * {@link lockoutKey} for why the two must not share one. It is a required
   * parameter rather than a defaulted one on purpose: a new caller has to say
   * which surface it is, and cannot inherit the authenticated one by omission.
   */
  const checkTotpCode = (
    accountId: string,
    code: string,
    scope: TotpLockoutScope,
  ): Effect.Effect<void, AuthError | DatabaseError, Db> =>
    Effect.gen(function* () {
      const ring = yield* keyRing();

      // Counted before the code is compared, in the one call that answers the
      // count, as `guessEntry` does for the code ceremonies: attempts sent at
      // once each take their own number, so at most TOTP_LOCKOUT_THRESHOLD
      // codes are compared in a window, however many arrive together. Every
      // attempt counts, a right code included; a right code clears the count
      // once it has been accepted.
      //
      // Fail-closed: a count the store could not make means no throttle at all
      // behind a six-digit code, so it refuses. See the posture note in
      // `lib/recovery-lockout-store.ts`.
      //
      // The count and the credential query wait on nothing from each other, so
      // they run side by side — on every branch, `burnTotpCheckCost` included,
      // so each still costs the same.
      const key = lockoutKey(accountId, scope);
      const [attempts, credential] = yield* Effect.all(
        [Effect.promise(() => totpLockoutStore.recordFailure(key)), confirmedCredential(accountId)],
        { concurrency: "unbounded" },
      );
      if (attempts === "unknown" || attempts > TOTP_LOCKOUT_THRESHOLD) {
        // Refused without checking the code, at what a compared code costs: a
        // verification against the dummy key. Otherwise a locked account, or a
        // store fault, would answer a real account sooner than an identifier
        // that names nobody (`burnTotpCheckCost`).
        yield* Effect.promise(() => verifyTotpCode({ secret: new Uint8Array(0), code }));
        if (attempts === "unknown") {
          metricTotpLockout("unavailable", scope);
        } else {
          metricTotpLockout("locked", scope);
          metricTotpVerified("locked_out");
        }
        return yield* Effect.fail(new AuthError({ message: GENERIC_CODE_FAILURE }));
      }

      // `null` for an absent credential, and also for a row no configured key
      // opens — a stamp naming a key nobody installed, a wrong key installed as
      // the previous one, a tampered row. Unreadable is NOT a server fault
      // here: it joins every other rejection, because a DatabaseError and a
      // 500 would tell an unauthenticated caller at
      // `POST /login/recovery/totp/complete` that the account has a
      // credential at all.
      const opened = credential
        ? yield* Effect.promise(() =>
            decryptTotpSecret(ring, accountId, credential).catch(() => null),
          )
        : null;
      if (credential && !opened) {
        // The operator's only signal that a rotation is mis-staged. The version
        // is a small integer and is not on the redact deny-list; the ciphertext,
        // the IV and the account are not here at all.
        yield* Effect.logError("auth.totp credential is unreadable under every configured key", {
          keyVersion: credential.keyVersion,
        });
      }

      // An absent or unreadable credential still pays for a verification.
      // `verifyTotpCode` runs an empty secret against its dummy key, deriving
      // and comparing the same number of candidates, so neither "no TOTP on
      // this account" nor "this row will not open" answers faster than "wrong
      // code" to anyone who can reach the route.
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

      // Move the row onto the current key when it is not already under it. The
      // test is what OPENED the row, never what the row claims: during a
      // rotation the two disagree, and trusting the claim is how a row ends up
      // carrying a stamp whose key cannot read it.
      //
      // A stale stamp on a row already under the current key is deliberately
      // left alone. Repairing it would rewrite the entire population once after
      // the outgoing key is deleted — every row re-encrypted under the key it
      // already uses — and would make rows ping-pong between two isolates that
      // are still running different rings, since a secret change does not cycle
      // warm ones. Nothing reads the stamp for a decision, so a stale one costs
      // nothing.
      const currentVersion = currentTotpKeyVersion(ring);
      const needsRekey = opened.keyVersion !== currentVersion;

      // A correct code has already authenticated its owner. Failing the verify
      // because a housekeeping re-encryption failed would be a self-inflicted
      // lockout during the very incident this drain exists to serve, so on any
      // failure the row stays where it is and the next verify tries again.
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

      const nowSec = Math.floor(Date.now() / 1000);
      const claimed = yield* consumeStep(credential.id, matched.step, nowSec, rekey);
      if (!claimed) {
        // The code was arithmetically correct and already spent — a replay, and
        // the one rejection worth distinguishing on a dashboard.
        return yield* rejectCode(scope, attempts, "replayed");
      }
      // Counted only once the UPDATE actually changed the row: the loser of a
      // race writes no ciphertext, and a drain gauge that counted intents would
      // read high exactly when it matters.
      if (rekey) metricTotpRekeyed("ok");

      // Takes back the count this attempt was given, after the answer, on
      // every success: this attempt was counted on the way in, so without the
      // reset a few right codes inside one window would lock the account. An
      // attempt counted after this one, before or after the answer, stands.
      yield* forkBackground(Effect.promise(() => totpLockoutStore.reset(key, attempts)));
      metricTotpLockout("reset", scope);
      metricTotpVerified("ok");
    });

  /**
   * Pay what {@link checkTotpCode} costs, against nothing.
   *
   * `completeTotpRecovery` runs this on the branch where the submitted
   * identifier resolves to no account, so "nobody has this address" costs what
   * "wrong code" costs. That route is unauthenticated and takes an EMAIL
   * ADDRESS as readily as a handle, so a cheaper miss here is a way for a
   * stranger to learn whether an address has an OSN account at all.
   *
   * It runs the same sequence a wrong code runs — the configuration check, the
   * attempt count beside the credential query, a verification against the
   * dummy key — against `probe`, the caller's probe key
   * (`serverMac.probeKey`), which matches no account. The same operations, not
   * reads standing in for writes: a Durable Object write costs more than a
   * read, and a stopwatch can tell. The count it writes at the probe key
   * expires with its window. The two are next to each other on purpose: a
   * round trip added to one belongs in the other.
   */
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

  /**
   * `POST /totp/enroll/begin` — mint a secret and park it, unconfirmed.
   *
   * Step-up gated: without it a stolen access token silently binds an
   * attacker's authenticator, and every gate that accepts a `totp` AMR would
   * then accept the attacker. The secret does not reach D1 until a code proves
   * the user actually holds it.
   */
  const beginTotpEnrollment = (
    accountId: string,
    stepUpToken: string,
  ): Effect.Effect<
    { otpauthUri: string; totpSecret: string },
    AuthError | DatabaseError | CoordinationError,
    Db
  > =>
    Effect.gen(function* () {
      yield* verifyStepUpForTotpEnroll(accountId, stepUpToken);
      const ring = yield* keyRing();

      const existing = yield* confirmedCredential(accountId);
      if (existing) {
        return yield* Effect.fail(
          new AuthError({ message: "An authenticator app is already set up on this account" }),
        );
      }

      const { db } = yield* Db;
      const accountRows = yield* Effect.tryPromise({
        try: () => db.select().from(accounts).where(eq(accounts.id, accountId)).limit(1),
        catch: (cause) => new DatabaseError({ cause }),
      });
      const account = accountRows[0];
      if (!account) {
        return yield* Effect.fail(new AuthError({ message: "Account not found" }));
      }

      const secret = generateTotpSecret();
      const encrypted = yield* Effect.tryPromise({
        try: () => encryptTotpSecret(ring, accountId, secret),
        catch: (cause) => new DatabaseError({ cause }),
      });

      yield* storeCall(stores.pendingTotpEnrollments, "set", () =>
        stores.pendingTotpEnrollments.set(
          accountId,
          { ...toJsonSafe(encrypted), expiresAt: Date.now() + TOTP_ENROLL_TTL_MS },
          TOTP_ENROLL_TTL_MS,
        ),
      );

      // The only response in the service that carries secret material. The
      // field names match the logger deny-list entries (`totpSecret`,
      // `otpauthUri`) — renaming either silently un-redacts it.
      return {
        otpauthUri: totpUri({ secret, accountName: account.email, issuer: config.rpName }),
        totpSecret: base32Encode(secret),
      };
    }).pipe(withTotpOp("enroll_begin"));

  /**
   * `POST /totp/enroll/complete` — prove possession, then persist.
   *
   * Not step-up gated: `begin` was, and the pending secret is the proof that a
   * gated `begin` happened. The row is written with the step this code matched
   * already consumed — the enrolment code is a real code, and leaving
   * `lastUsedStep` null would keep the digits the user just typed into a form
   * replayable at `/step-up/totp/complete` for the rest of their window.
   */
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

      // Read and counted in one call, before the code is compared; see `attempts.ts`.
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

      // Of two right codes sent at once, exactly one claims the pending secret;
      // none does once a new `begin` has parked another, so the credential is
      // only ever written from the secret the latest `begin` parked.
      if (!(yield* claimEntry(stores.pendingTotpEnrollments, accountId, pending))) {
        metricTotpVerified("invalid");
        return yield* Effect.fail(new AuthError({ message: GENERIC_CODE_FAILURE }));
      }

      const { db } = yield* Db;
      const nowSec = Math.floor(Date.now() / 1000);
      const stored = fromJsonSafe(pending);
      yield* Effect.tryPromise({
        try: () =>
          commitBatch(db, [
            db.insert(totpCredentials).values({
              id: genId("totp_"),
              accountId,
              secretCiphertext: Buffer.from(stored.secretCiphertext),
              iv: Buffer.from(stored.iv),
              // The version that actually OPENED the parked secret, not the one
              // parked alongside it. An enrolment begun before a rotation and
              // finished after it — the store's TTL is ten minutes, and it is
              // shared across isolates, so it survives a secret write — was encrypted
              // under a key the ring may now number differently. Writing the
              // parked number would mint a row mis-stamped on the day it is
              // born.
              keyVersion: opened.keyVersion,
              label,
              confirmedAt: nowSec,
              lastUsedAt: nowSec,
              // The enrolment code is spent. See the docstring.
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

  /** `DELETE /totp` — remove the credential, audibly. Step-up gated. */
  const disableTotp = (
    accountId: string,
    stepUpToken: string,
    eventMeta?: SessionMeta,
  ): Effect.Effect<
    { disabled: boolean },
    AuthError | DatabaseError | CoordinationError,
    Db | EmailService
  > =>
    Effect.gen(function* () {
      yield* verifyStepUpForTotpDisable(accountId, stepUpToken);

      const credential = yield* confirmedCredential(accountId);
      if (!credential) {
        // Idempotent, like /logout and DELETE /sessions/:id: nothing to remove
        // is not an error, and the caller already proved who they are.
        return { disabled: false };
      }

      const { db } = yield* Db;
      const nowSec = Math.floor(Date.now() / 1000);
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

      // The pending entry too: an in-flight enrolment must not survive a
      // disable and let a half-finished ceremony re-create the credential.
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

  /**
   * `GET /totp/status` — whether the account has a confirmed credential.
   *
   * Explicit projection, no step and no ciphertext: this is a Settings read,
   * and the only thing it may reveal is what the account holder already knows.
   */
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

  /**
   * `POST /step-up/totp/complete` — exchange a code for a step-up token.
   *
   * There is no matching `begin`: TOTP is challenge-free, so there is nothing
   * to mint or park, and whether the account can use this route is what
   * `GET /totp/status` answers. The token is bound to `minting`'s session
   * family, which the route's live-session check resolved.
   */
  const completeStepUpTotp = (
    minting: MintingSession,
    code: string,
    purpose?: StepUpPurpose,
  ): Effect.Effect<{ stepUpToken: string; expiresIn: number }, AuthError | DatabaseError, Db> =>
    Effect.gen(function* () {
      yield* checkTotpCode(minting.accountId, code, "step_up");
      const stepUpToken = yield* issueStepUpToken(minting, "totp", purpose);
      return { stepUpToken, expiresIn: ctx.stepUpTokenTtl };
    }).pipe(withTotpOp("verify"));

  return {
    beginTotpEnrollment,
    completeTotpEnrollment,
    disableTotp,
    getTotpStatus,
    completeStepUpTotp,
    // Exposed for `recovery-factors.ts`, which mints a restricted recovery
    // session from a TOTP code. Going through this function rather than
    // re-deriving the check is what gives that route the lockout, the
    // single-use step consumption and the constant-cost not-enrolled branch.
    checkTotpCode,
    // The cost of the above, against a probe id, for the branch that has no
    // account to check. Exposed for the same reason and to the same caller.
    burnTotpCheckCost,
  };
}

export type TotpModule = ReturnType<typeof createTotpModule>;
