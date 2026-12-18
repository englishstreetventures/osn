import { accounts, passkeys, recoveryCodes, sessions, users } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { EmailService } from "@shared/email";
import type {
  RecoveryCooldownOutcome,
  StepUpFactor,
  StepUpPurpose,
  StepUpVerifyResult,
} from "@shared/observability/metrics";
import { Temporal } from "@shared/temporal";
import {
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} from "@simplewebauthn/server";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { Effect } from "effect";

import { forkBackground } from "../../lib/background";
import { duration, fromEpochSeconds, now, toEpochSeconds } from "../../lib/clock";
import {
  metricEmailLinkSend,
  metricRecoveryCooldown,
  metricStepUpIssued,
  metricStepUpVerified,
  withStepUp,
} from "../../metrics";
import { CHALLENGE_TTL, RECOVERY_COOLDOWN, STEP_UP_CLAIM_MARGIN } from "./constants";
import type { AuthContext } from "./context";
import type { EmailLinkModule } from "./email-link";
import { AuthError, type CoordinationError, DatabaseError, PasskeyHeldError } from "./errors";
import {
  JWT_CLOCK_TOLERANCE_S,
  logDevLink,
  mailboxKey,
  signJwt,
  type StepUpTokenClaims,
  verifyJwt,
} from "./helpers";
import { recordAssertion } from "./passkey-counter";
import { storeCall } from "./store-call";
import type { EmailLinkChallenge } from "./stores";
import type { AssertingCredential, PasskeyProvenance, SessionMeta } from "./types";
import { requestOptions, type RequestOptions, storedTransports } from "./webauthn-options";

/**
 * What a gate hands {@link createStepUpModule}'s verifier so it can apply the
 * post-recovery cooldown. The caller does the reads — it already has the rows —
 * and the verifier makes the single decision.
 *
 * The first two carry `lastRecoveredAt` because the recovery window applies to
 * both, and `passkey_mutation` additionally carries the credential being acted
 * on, because that window's question is "is the target older than the thing
 * asking to remove it". `app_delete` carries nothing: only W1 applies there,
 * and it reads the token's own claims.
 */
type ProvenanceCheck =
  | {
      readonly gate: "passkey_mutation";
      /** The passkey being deleted or renamed. */
      readonly targetId: string;
      /** Unix seconds; null when the target does not exist on this account. */
      readonly targetCreatedAt: number | null;
      readonly lastRecoveredAt: number | null;
    }
  | { readonly gate: "email_change"; readonly lastRecoveredAt: number | null }
  | { readonly gate: "recovery_generate"; readonly lastRecoveredAt: number | null }
  | { readonly gate: "totp_mutation"; readonly lastRecoveredAt: number | null }
  | { readonly gate: "account_export"; readonly lastRecoveredAt: number | null }
  | { readonly gate: "app_delete" };

type ProvenanceGateSpec =
  | {
      readonly gate: "passkey_mutation";
      readonly targetId: string;
      readonly targetCreatedAt: number | null;
      readonly lastRecoveredAt: number | null;
    }
  | { readonly gate: "email_change"; readonly lastRecoveredAt?: number | null }
  | { readonly gate: "recovery_generate"; readonly lastRecoveredAt?: number | null }
  | { readonly gate: "totp_mutation"; readonly lastRecoveredAt?: number | null }
  | { readonly gate: "account_export"; readonly lastRecoveredAt?: number | null }
  | { readonly gate: "app_delete" };

/** Pre-resolved account/session facts a route already holds when verifying step-up. */
export interface StepUpVerifyContext {
  readonly lastRecoveredAt?: number | null;
  readonly knownLiveFamilyId?: string;
}

/** The one check both app-data gates hand the verifier. */
export const APP_DELETE_HOLD: ProvenanceCheck = { gate: "app_delete" };

const PROVENANCE_REFUSAL = {
  passkey_mutation: "passkey_mutation_refused",
  email_change: "email_change_refused",
  recovery_generate: "recovery_generate_refused",
  totp_mutation: "totp_mutation_refused",
  account_export: "account_export_refused",
  app_delete: "app_delete_refused",
} as const satisfies Record<ProvenanceCheck["gate"], RecoveryCooldownOutcome>;

/** The purposes spent as a token at `/internal/step-up/verify`, by their own app. */
export type ExternalStepUpPurpose = Extract<StepUpPurpose, "pulse_app_delete" | "zap_app_delete">;

/**
 * The session a step-up token is minted for: the account, and the family of
 * the caller's live session that the mint route's live-session check resolved
 * (`liveSession`, `lib/live-session.ts`). The token carries the family, and
 * `verifyStepUpToken` refuses it once that family has no live session.
 */
export interface MintingSession {
  readonly accountId: string;
  readonly familyId: string;
}

interface StepUpProvenanceClaims {
  readonly amr: readonly string[];
  readonly passkeyId: string | null;
  readonly provenance: PasskeyProvenance | null;
  readonly createdAt: number | null;
}

const PROVENANCE_VALUES = new Set<string>(["webauthn", "otp", "totp", "recovery"]);

const STEP_UP_ACTION = {
  recovery_generate: "make new recovery codes",
  passkey_register: "add a passkey",
  passkey_delete: "rename or remove a passkey",
  email_change: "change the account's email address",
  security_event_ack: "dismiss a security alert",
  account_delete: "delete the account",
  account_export: "download a copy of the account's data",
  account_restore: "cancel the account's deletion",
  totp_enroll: "set up an authenticator app",
  totp_disable: "remove the authenticator app",
  cross_device_approve: "approve a sign-in on another device",
  pulse_app_delete: "delete the account's Pulse data",
  zap_app_delete: "delete the account's Zap data",
  cire_app_delete: "remove the account's Cire data",
} as const satisfies Record<StepUpPurpose, string>;

const isStepUpPurpose = (value: string): value is StepUpPurpose =>
  Object.hasOwn(STEP_UP_ACTION, value);

/** What `POST /step-up/email/begin` answers the tab that began. */
export interface StepUpEmailBegun {
  readonly requestId: string;
  readonly claimSecret: string;
  /** The number the tab shows, which the reader types on the link's page. */
  readonly pairingCode: string;
  /** Unix seconds. */
  readonly expiresAt: number;
}

/** What a step-up link's status poll answers. */
export type StepUpEmailStatus =
  | { readonly status: "pending"; readonly pairingCode?: string }
  | { readonly status: "expired" }
  | { readonly status: "complete"; readonly stepUpToken: string; readonly expiresIn: number };

const LINK_EXPIRED = { status: "expired" } as const;

interface ProvenanceRefusal {
  readonly outcome: RecoveryCooldownOutcome;
  readonly window: "w1" | "w2";
}

function provenanceRefusal(
  claims: StepUpProvenanceClaims,
  check: ProvenanceCheck,
  at: Temporal.Instant,
): ProvenanceRefusal | null {
  const outcome = PROVENANCE_REFUSAL[check.gate];
  const assertedByPasskey = claims.amr.includes("webauthn");

  if (check.gate === "app_delete" && !assertedByPasskey) return { outcome, window: "w1" };

  if (assertedByPasskey) {
    if (claims.provenance === null || claims.createdAt === null || claims.passkeyId === null) {
      return { outcome, window: "w1" };
    }
    const weak = claims.provenance !== "webauthn";
    const inOwnWindow =
      Temporal.Instant.compare(at, fromEpochSeconds(claims.createdAt).add(RECOVERY_COOLDOWN)) < 0;
    if (weak && inOwnWindow) {
      if (check.gate !== "passkey_mutation") return { outcome, window: "w1" };
      if (
        check.targetCreatedAt !== null &&
        check.targetId !== claims.passkeyId &&
        check.targetCreatedAt <= claims.createdAt
      ) {
        return { outcome, window: "w1" };
      }
    }
  }

  if (check.gate === "app_delete") return null;

  const recoveredAt = check.lastRecoveredAt;
  if (recoveredAt === null) return null;
  if (Temporal.Instant.compare(at, fromEpochSeconds(recoveredAt).add(RECOVERY_COOLDOWN)) >= 0) {
    return null;
  }

  if (check.gate === "email_change") {
    return claims.amr.includes("otp") ? { outcome, window: "w2" } : null;
  }

  const postRecoveryCredential =
    assertedByPasskey && claims.createdAt !== null && claims.createdAt >= recoveredAt;
  if (
    check.gate === "recovery_generate" ||
    check.gate === "totp_mutation" ||
    check.gate === "account_export"
  ) {
    return !assertedByPasskey || postRecoveryCredential ? { outcome, window: "w2" } : null;
  }

  if (!assertedByPasskey || postRecoveryCredential) {
    if (
      check.targetCreatedAt !== null &&
      check.targetId !== claims.passkeyId &&
      check.targetCreatedAt < recoveredAt
    ) {
      return { outcome, window: "w2" };
    }
  }
  return null;
}

export function createStepUpModule(ctx: AuthContext, links: EmailLinkModule) {
  const {
    config,
    stores,
    serverMac,
    stepUpLinkLockoutStore,
    stepUpLinkCeiling,
    linkResendCap,
    jtiStore,
    otpTtl,
    stepUpTokenTtl,
    recoveryGenerateAllowedAmr,
    passkeyDeleteAllowedAmr,
    passkeyRegisterAllowedAmr,
    emailChangeAllowedAmr,
    appDeleteAllowedAmr,
    crossDeviceApproveAllowedAmr,
  } = ctx;

  const STEP_UP_AUDIENCE = "osn-step-up";

  const issueStepUpToken = (
    minting: MintingSession,
    factor: StepUpFactor,
    purpose?: StepUpPurpose,
    asserting?: AssertingCredential,
  ) =>
    Effect.gen(function* () {
      const AMR_FOR_FACTOR = {
        passkey: "webauthn",
        otp: "otp",
        totp: "totp",
        recovery_code: "recovery",
      } satisfies Record<StepUpFactor, string>;
      const amr = AMR_FOR_FACTOR[factor];
      const token = yield* Effect.tryPromise({
        try: () => {
          const claims: StepUpTokenClaims = {
            sub: minting.accountId,
            aud: STEP_UP_AUDIENCE,
            amr: [amr],
            jti: crypto.randomUUID(),
            osn_fam: minting.familyId,
          };
          if (purpose) claims.purpose = purpose;
          if (asserting) {
            claims.pk_id = asserting.id;
            claims.pk_provenance = asserting.provenance;
            claims.pk_created_at = asserting.createdAt;
          }
          return signJwt(
            claims,
            config.jwtPrivateKey,
            config.jwtKid,
            stepUpTokenTtl.total("seconds"),
            config.issuerUrl,
          );
        },
        catch: (cause) => new AuthError({ message: String(cause) }),
      });
      metricStepUpIssued(factor);
      return token;
    });

  const verifyStepUpToken = (
    token: string,
    expectedAccountId: string,
    allowedAmr: ReadonlySet<string>,
    expectedPurpose?: StepUpPurpose,
    provenance?: ProvenanceGateSpec,
    verifyCtx?: StepUpVerifyContext,
  ): Effect.Effect<
    {
      amr: string[];
      purpose: StepUpPurpose | null;
      accountId: string;
      assertingProvenance: PasskeyProvenance | null;
      assertingCreatedAt: number | null;
    },
    AuthError | DatabaseError,
    Db
  > =>
    Effect.gen(function* () {
      const record = (result: StepUpVerifyResult) =>
        Effect.sync(() => metricStepUpVerified(result, expectedPurpose ?? "none"));

      const payloadResult = yield* Effect.tryPromise({
        try: () => verifyJwt(token, config.jwtPublicKey, config.issuerUrl),
        catch: () => new AuthError({ message: "Invalid step-up token" }),
      }).pipe(Effect.tapError(() => record("invalid")));

      if (payloadResult["aud"] !== STEP_UP_AUDIENCE) {
        yield* record("wrong_audience");
        return yield* Effect.fail(new AuthError({ message: "Invalid step-up token" }));
      }
      if (typeof payloadResult["sub"] !== "string") {
        yield* record("wrong_subject");
        return yield* Effect.fail(new AuthError({ message: "Invalid step-up token" }));
      }
      if (payloadResult["sub"] !== expectedAccountId) {
        yield* record("wrong_subject");
        return yield* Effect.fail(new AuthError({ message: "Invalid step-up token" }));
      }
      const accountId = payloadResult["sub"];
      const jti = payloadResult["jti"];
      if (typeof jti !== "string") {
        yield* record("invalid");
        return yield* Effect.fail(new AuthError({ message: "Invalid step-up token" }));
      }
      const familyId = payloadResult["osn_fam"];
      if (typeof familyId !== "string" || familyId === "") {
        yield* record("invalid");
        return yield* Effect.fail(new AuthError({ message: "Invalid step-up token" }));
      }

      const amrRaw = payloadResult["amr"];
      const amr = Array.isArray(amrRaw)
        ? amrRaw.filter((v): v is string => typeof v === "string")
        : [];
      if (!amr.some((v) => allowedAmr.has(v))) {
        yield* record("amr_not_allowed");
        return yield* Effect.fail(new AuthError({ message: "Step-up factor not permitted" }));
      }

      const purposeClaim = payloadResult["purpose"];
      const tokenPurpose: StepUpPurpose | null =
        typeof purposeClaim === "string" ? (purposeClaim as StepUpPurpose) : null;
      if (expectedPurpose && tokenPurpose !== expectedPurpose) {
        yield* record("wrong_purpose");
        return yield* Effect.fail(new AuthError({ message: "Invalid step-up token" }));
      }

      const provenanceClaim = payloadResult["pk_provenance"];
      const createdAtClaim = payloadResult["pk_created_at"];
      const passkeyIdClaim = payloadResult["pk_id"];
      const assertingProvenance: PasskeyProvenance | null =
        typeof provenanceClaim === "string" && PROVENANCE_VALUES.has(provenanceClaim)
          ? (provenanceClaim as PasskeyProvenance)
          : null;
      const assertingCreatedAt = typeof createdAtClaim === "number" ? createdAtClaim : null;

      const { db } = yield* Db;
      const at = now();
      const nowSec = toEpochSeconds(at);
      const needsAccountRead =
        provenance !== undefined &&
        provenance.gate !== "app_delete" &&
        provenance.lastRecoveredAt === undefined;
      const needsSessionCheck = verifyCtx?.knownLiveFamilyId !== familyId;

      let resolvedLastRecoveredAt: number | null =
        provenance !== undefined && provenance.gate !== "app_delete"
          ? (provenance.lastRecoveredAt ?? null)
          : null;
      let sessionLive = !needsSessionCheck;

      if (needsAccountRead && needsSessionCheck) {
        const rows = yield* Effect.tryPromise({
          try: () =>
            db
              .select({
                lastRecoveredAt: accounts.lastRecoveredAt,
                sessionLive: sql<number>`exists (select 1 from ${sessions} where ${sessions.accountId} = ${accountId} and ${sessions.familyId} = ${familyId} and ${sessions.restrictedUntil} is null and ${sessions.expiresAt} > ${nowSec})`,
              })
              .from(accounts)
              .where(eq(accounts.id, accountId))
              .limit(1),
          catch: (cause) => new DatabaseError({ cause }),
        });
        resolvedLastRecoveredAt = rows[0]?.lastRecoveredAt ?? null;
        sessionLive = Number(rows[0]?.sessionLive ?? 0) === 1;
      } else if (needsAccountRead) {
        const rows = yield* Effect.tryPromise({
          try: () =>
            db
              .select({ lastRecoveredAt: accounts.lastRecoveredAt })
              .from(accounts)
              .where(eq(accounts.id, accountId))
              .limit(1),
          catch: (cause) => new DatabaseError({ cause }),
        });
        resolvedLastRecoveredAt = rows[0]?.lastRecoveredAt ?? null;
      } else if (needsSessionCheck) {
        const live = yield* Effect.tryPromise({
          try: () =>
            db
              .select({ id: sessions.id })
              .from(sessions)
              .where(
                and(
                  eq(sessions.accountId, accountId),
                  eq(sessions.familyId, familyId),
                  isNull(sessions.restrictedUntil),
                  gt(sessions.expiresAt, nowSec),
                ),
              )
              .limit(1),
          catch: (cause) => new DatabaseError({ cause }),
        });
        sessionLive = live.length > 0;
      }

      if (provenance) {
        const resolvedCheck: ProvenanceCheck =
          provenance.gate === "app_delete" || provenance.gate === "passkey_mutation"
            ? provenance
            : { gate: provenance.gate, lastRecoveredAt: resolvedLastRecoveredAt };
        let refusal = provenanceRefusal(
          {
            amr,
            passkeyId: typeof passkeyIdClaim === "string" ? passkeyIdClaim : null,
            provenance: assertingProvenance,
            createdAt: assertingCreatedAt,
          },
          resolvedCheck,
          at,
        );
        if (
          refusal !== null &&
          refusal.window === "w2" &&
          resolvedCheck.gate === "recovery_generate" &&
          resolvedLastRecoveredAt !== null
        ) {
          const [agg] = yield* Effect.tryPromise({
            try: () =>
              db
                .select({
                  total: sql<number>`count(*)`,
                  active: sql<number>`coalesce(sum(case when ${recoveryCodes.usedAt} is null then 1 else 0 end), 0)`,
                  maxUsedAt: sql<number | null>`max(${recoveryCodes.usedAt})`,
                })
                .from(recoveryCodes)
                .where(eq(recoveryCodes.accountId, accountId)),
            catch: (cause) => new DatabaseError({ cause }),
          });
          const total = Number(agg?.total ?? 0);
          const active = Number(agg?.active ?? 0);
          const maxUsedAt =
            agg?.maxUsedAt !== null && agg?.maxUsedAt !== undefined ? Number(agg.maxUsedAt) : null;
          if (
            total > 0 &&
            active === 0 &&
            maxUsedAt !== null &&
            maxUsedAt >= resolvedLastRecoveredAt
          ) {
            refusal = null;
          }
        }
        if (refusal) {
          yield* record("provenance_blocked");
          metricRecoveryCooldown(refusal.outcome);
          if (
            provenance.gate === "app_delete" &&
            assertingProvenance !== null &&
            assertingProvenance !== "webauthn" &&
            assertingCreatedAt !== null &&
            typeof passkeyIdClaim === "string"
          ) {
            return yield* Effect.fail(
              new PasskeyHeldError(
                toEpochSeconds(fromEpochSeconds(assertingCreatedAt).add(RECOVERY_COOLDOWN)),
              ),
            );
          }
          return yield* Effect.fail(
            new AuthError({
              message:
                "This credential is too new to make that change. Use a passkey you already had, or try again once the security hold ends.",
            }),
          );
        }
      }

      if (!sessionLive) {
        yield* record("session_ended");
        return yield* Effect.fail(new AuthError({ message: "Invalid step-up token" }));
      }

      const consumed = yield* Effect.tryPromise({
        try: () =>
          jtiStore.consume(
            jti,
            stepUpTokenTtl
              .add(duration({ seconds: JWT_CLOCK_TOLERANCE_S }))
              .add(STEP_UP_CLAIM_MARGIN),
          ),
        catch: () => new AuthError({ message: "Step-up token could not be verified" }),
      });
      if (!consumed) {
        yield* record("jti_replay");
        return yield* Effect.fail(new AuthError({ message: "Step-up token already used" }));
      }
      yield* record("ok");
      return { amr, purpose: tokenPurpose, accountId, assertingProvenance, assertingCreatedAt };
    });

  const beginStepUpPasskey = (
    accountId: string,
  ): Effect.Effect<
    { options: RequestOptions },
    AuthError | DatabaseError | CoordinationError,
    Db
  > =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const accountPasskeys = yield* Effect.tryPromise({
        try: () => db.select().from(passkeys).where(eq(passkeys.accountId, accountId)),
        catch: (cause) => new DatabaseError({ cause }),
      });
      if (accountPasskeys.length === 0) {
        return yield* Effect.fail(
          new AuthError({ message: "No passkeys registered for this account" }),
        );
      }
      const options = yield* Effect.tryPromise({
        try: () =>
          generateAuthenticationOptions({
            rpID: config.rpId,
            allowCredentials: accountPasskeys.map((pk) => ({
              id: pk.credentialId,
              transports: storedTransports(pk.transports),
            })),
            userVerification: "required",
          }).then(requestOptions),
        catch: (cause) => new AuthError({ message: String(cause) }),
      });
      yield* storeCall(stores.stepUpPasskeyChallenges, "set", () =>
        stores.stepUpPasskeyChallenges.set(
          accountId,
          {
            challenge: options.challenge,
            expiresAt: now().add(CHALLENGE_TTL).epochMilliseconds,
          },
          CHALLENGE_TTL,
        ),
      );
      return { options };
    }).pipe(withStepUp("begin"));

  const completeStepUpPasskey = (
    minting: MintingSession,
    assertion: AuthenticationResponseJSON,
    purpose?: StepUpPurpose,
  ): Effect.Effect<
    { stepUpToken: string; expiresIn: number },
    AuthError | DatabaseError | CoordinationError,
    Db
  > =>
    Effect.gen(function* () {
      const { accountId } = minting;
      const entry = yield* storeCall(stores.stepUpPasskeyChallenges, "take", () =>
        stores.stepUpPasskeyChallenges.take(accountId),
      );
      if (!entry || now().epochMilliseconds > entry.expiresAt) {
        return yield* Effect.fail(new AuthError({ message: "Challenge expired or not found" }));
      }

      const { db } = yield* Db;
      const pkResult = yield* Effect.tryPromise({
        try: () =>
          db.select().from(passkeys).where(eq(passkeys.credentialId, assertion.id)).limit(1),
        catch: (cause) => new DatabaseError({ cause }),
      });
      const pk = pkResult[0];
      if (!pk || pk.accountId !== accountId) {
        return yield* Effect.fail(new AuthError({ message: "Passkey not found" }));
      }

      const verification = yield* Effect.tryPromise({
        try: () =>
          verifyAuthenticationResponse({
            response: assertion,
            expectedChallenge: entry.challenge,
            expectedOrigin: config.origin,
            expectedRPID: config.rpId,
            requireUserVerification: true,
            credential: {
              id: pk.credentialId,
              publicKey: new Uint8Array(Buffer.from(pk.publicKey, "base64")),
              counter: pk.counter,
              transports: storedTransports(pk.transports),
            },
          }),
        catch: (cause) => new AuthError({ message: String(cause) }),
      });
      if (!verification.verified) {
        return yield* Effect.fail(new AuthError({ message: "Passkey verification failed" }));
      }

      const written = yield* recordAssertion(pk, verification.authenticationInfo.newCounter);
      if (!written) {
        return yield* Effect.fail(new AuthError({ message: "Passkey verification failed" }));
      }

      const stepUpToken = yield* issueStepUpToken(minting, "passkey", purpose, {
        id: pk.id,
        provenance:
          pk.provenanceAmr && PROVENANCE_VALUES.has(pk.provenanceAmr)
            ? (pk.provenanceAmr as PasskeyProvenance)
            : "webauthn",
        createdAt: Math.floor(pk.createdAt.getTime() / 1000),
      });
      return { stepUpToken, expiresIn: stepUpTokenTtl.total("seconds") };
    }).pipe(withStepUp("complete"));

  const addressDigest = (address: string): string =>
    serverMac.probeKey(address.trim().toLowerCase());

  const linkTtlMinutes = otpTtl.total("minutes");

  const accountEmail = (accountId: string): Effect.Effect<string | null, DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const rows = yield* Effect.tryPromise({
        try: () =>
          db
            .select({ email: accounts.email })
            .from(accounts)
            .where(eq(accounts.id, accountId))
            .limit(1),
        catch: (cause) => new DatabaseError({ cause }),
      });
      return rows[0]?.email ?? null;
    });

  const sendStepUpLink = (
    accountId: string,
    address: string,
    url: string,
    ttlMinutes: number,
    purpose: StepUpPurpose,
    kind: "first" | "resend",
    sessionMeta?: SessionMeta,
  ): Effect.Effect<void, never, EmailService> =>
    Effect.gen(function* () {
      const lockout = yield* Effect.promise(() => stepUpLinkLockoutStore.status(accountId));
      const allowed =
        lockout.status === "open" &&
        (kind === "first" ||
          ((yield* Effect.promise(() =>
            linkResendCap.check(`step_up:${serverMac.probeKey(mailboxKey(address))}`),
          )) &&
            (yield* Effect.promise(() => stepUpLinkCeiling.check(accountId)))));
      if (!allowed) {
        metricEmailLinkSend("step_up", "capped");
        return;
      }
      const emailSvc = yield* EmailService;
      yield* emailSvc
        .send({
          template: "link-step-up",
          to: address,
          data: {
            url,
            ttlMinutes,
            instanceName: config.instanceName,
            action: STEP_UP_ACTION[purpose],
            device: sessionMeta?.uaLabel ?? null,
          },
        })
        .pipe(
          Effect.timeout("10 seconds"),
          Effect.tap(() => Effect.sync(() => metricEmailLinkSend("step_up", "sent"))),
          Effect.catch(() => Effect.sync(() => metricEmailLinkSend("step_up", "failed"))),
        );
    }).pipe(Effect.withSpan("auth.step_up.link_send"));

  const beginStepUpEmail = (
    accountId: string,
    purpose: StepUpPurpose,
    sessionMeta?: SessionMeta,
  ): Effect.Effect<
    StepUpEmailBegun,
    AuthError | DatabaseError | CoordinationError,
    Db | EmailService
  > =>
    Effect.gen(function* () {
      const address = yield* accountEmail(accountId);
      if (address === null) {
        return yield* Effect.fail(new AuthError({ message: "Account not found" }));
      }
      if (!(yield* Effect.promise(() => stepUpLinkCeiling.check(accountId)))) {
        metricEmailLinkSend("step_up", "capped");
        return yield* Effect.fail(new AuthError({ message: "Step-up link ceiling reached" }));
      }
      const opened = yield* links.open("step_up", accountId, otpTtl, {
        bound: addressDigest(address),
        purpose,
      });
      yield* logDevLink("step-up", opened.url);
      yield* forkBackground(
        sendStepUpLink(
          accountId,
          address,
          opened.url,
          linkTtlMinutes,
          purpose,
          "first",
          sessionMeta,
        ),
      );
      return {
        requestId: opened.requestId,
        claimSecret: opened.claimSecret,
        pairingCode: opened.pairingCode,
        expiresAt: toEpochSeconds(opened.expiresAt),
      };
    }).pipe(withStepUp("begin"));

  const finishStepUp = (
    minting: MintingSession,
    profileId: string,
    requestId: string,
    link: EmailLinkChallenge,
    purposes: ReadonlySet<StepUpPurpose> | undefined,
  ): Effect.Effect<StepUpEmailStatus, AuthError | DatabaseError | CoordinationError, Db> =>
    Effect.gen(function* () {
      const { accountId } = minting;
      const address = yield* accountEmail(accountId);
      const purpose = link.purpose;
      if (
        address === null ||
        link.bound !== addressDigest(address) ||
        purpose === undefined ||
        !isStepUpPurpose(purpose) ||
        (purposes !== undefined && !purposes.has(purpose))
      ) {
        return yield* Effect.fail(new AuthError({ message: "Invalid or expired link" }));
      }
      const claimed = yield* links.claim(requestId, link, { accountId, profileId });
      if (!claimed) return LINK_EXPIRED;

      const minted = yield* Effect.gen(function* () {
        if (claimed.claim.accountId !== accountId) {
          return yield* Effect.fail(new AuthError({ message: "Invalid or expired link" }));
        }
        const stepUpToken = yield* issueStepUpToken(minting, "otp", purpose);
        if (!(yield* links.spend(requestId, claimed))) return null;
        return stepUpToken;
      }).pipe(
        Effect.tapError((e) =>
          (e._tag === "AuthError"
            ? links.spend(requestId, claimed)
            : links.letGo(requestId, claimed)
          ).pipe(Effect.ignore),
        ),
      );
      if (minted === null) return LINK_EXPIRED;
      return {
        status: "complete",
        stepUpToken: minted,
        expiresIn: stepUpTokenTtl.total("seconds"),
      } as const;
    }).pipe(withStepUp("complete"));

  const stepUpEmailStatus = (
    minting: MintingSession,
    profileId: string,
    requestId: string,
    claimSecret: string,
    purposes?: ReadonlySet<StepUpPurpose>,
  ): Effect.Effect<StepUpEmailStatus, DatabaseError | CoordinationError, Db> =>
    Effect.gen(function* () {
      const { accountId } = minting;
      const polled = yield* links.poll("step_up", requestId, claimSecret, accountId);
      if (polled.state === "pending") {
        return polled.pairingCode === undefined
          ? ({ status: "pending" } as const)
          : ({ status: "pending", pairingCode: polled.pairingCode } as const);
      }
      if (polled.state === "expired") return LINK_EXPIRED;
      return yield* finishStepUp(minting, profileId, requestId, polled.entry, purposes).pipe(
        Effect.catchTag("AuthError", () => Effect.succeed(LINK_EXPIRED)),
      );
    }).pipe(Effect.withSpan("auth.step_up.email_status"));

  const resendStepUpEmail = (
    accountId: string,
    requestId: string,
    claimSecret: string,
    sessionMeta?: SessionMeta,
    purposes?: ReadonlySet<StepUpPurpose>,
  ): Effect.Effect<
    { status: "sent" | "limit" | "expired" },
    DatabaseError | CoordinationError,
    Db | EmailService
  > =>
    Effect.gen(function* () {
      const resent = yield* links.resend("step_up", requestId, claimSecret, accountId);
      if (resent.state === "expired") return LINK_EXPIRED;
      if (resent.state === "limit") return { status: "limit" } as const;
      if (resent.state === "confirmed") return { status: "sent" } as const;
      const purpose = resent.purpose;
      if (
        purposes !== undefined &&
        !(purpose !== undefined && isStepUpPurpose(purpose) && purposes.has(purpose))
      ) {
        return LINK_EXPIRED;
      }
      const address = yield* accountEmail(accountId);
      if (
        address !== null &&
        resent.bound === addressDigest(address) &&
        purpose !== undefined &&
        isStepUpPurpose(purpose)
      ) {
        const minutesLeft = Math.max(1, Math.ceil(now().until(resent.expiresAt).total("minutes")));
        yield* logDevLink("step-up", resent.url);
        yield* forkBackground(
          sendStepUpLink(
            accountId,
            address,
            resent.url,
            minutesLeft,
            purpose,
            "resend",
            sessionMeta,
          ),
        );
      }
      return { status: "sent" } as const;
    }).pipe(withStepUp("resend"));

  const readMutationFacts = (
    accountId: string,
    targetPasskeyId: string,
  ): Effect.Effect<
    { targetCreatedAt: number | null; lastRecoveredAt: number | null },
    DatabaseError,
    Db
  > =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const [targetRows, accountRows] = yield* Effect.all(
        [
          Effect.tryPromise({
            try: () =>
              db
                .select({ createdAt: passkeys.createdAt })
                .from(passkeys)
                .where(and(eq(passkeys.id, targetPasskeyId), eq(passkeys.accountId, accountId)))
                .limit(1),
            catch: (cause) => new DatabaseError({ cause }),
          }),
          Effect.tryPromise({
            try: () =>
              db
                .select({ lastRecoveredAt: accounts.lastRecoveredAt })
                .from(accounts)
                .where(eq(accounts.id, accountId))
                .limit(1),
            catch: (cause) => new DatabaseError({ cause }),
          }),
        ],
        { concurrency: "unbounded" },
      );
      const target = targetRows[0];
      return {
        targetCreatedAt: target ? Math.floor(target.createdAt.getTime() / 1000) : null,
        lastRecoveredAt: accountRows[0]?.lastRecoveredAt ?? null,
      };
    });

  const verifyStepUpForPasskeyDelete = (
    accountId: string,
    stepUpToken: string,
    targetPasskeyId: string,
  ): Effect.Effect<void, AuthError | DatabaseError, Db> =>
    Effect.gen(function* () {
      const facts = yield* readMutationFacts(accountId, targetPasskeyId);
      yield* verifyStepUpToken(stepUpToken, accountId, passkeyDeleteAllowedAmr, "passkey_delete", {
        gate: "passkey_mutation",
        targetId: targetPasskeyId,
        targetCreatedAt: facts.targetCreatedAt,
        lastRecoveredAt: facts.lastRecoveredAt,
      });
    });

  const verifyStepUpForEmailChange = (
    accountId: string,
    stepUpToken: string,
    verifyCtx?: StepUpVerifyContext,
  ): Effect.Effect<void, AuthError | DatabaseError, Db> =>
    Effect.gen(function* () {
      yield* verifyStepUpToken(
        stepUpToken,
        accountId,
        emailChangeAllowedAmr,
        "email_change",
        { gate: "email_change", lastRecoveredAt: verifyCtx?.lastRecoveredAt },
        verifyCtx,
      );
    });

  const verifyStepUpForCrossDeviceApprove = (
    accountId: string,
    stepUpToken: string,
    verifyCtx?: StepUpVerifyContext,
  ): Effect.Effect<void, AuthError | DatabaseError, Db> =>
    Effect.gen(function* () {
      yield* verifyStepUpToken(
        stepUpToken,
        accountId,
        crossDeviceApproveAllowedAmr,
        "cross_device_approve",
        undefined,
        verifyCtx,
      );
    });

  const verifyStepUpForPasskeyRegister = (
    accountId: string,
    stepUpToken: string,
    verifyCtx?: StepUpVerifyContext,
  ): Effect.Effect<PasskeyProvenance, AuthError | DatabaseError, Db> =>
    Effect.gen(function* () {
      const result = yield* verifyStepUpToken(
        stepUpToken,
        accountId,
        passkeyRegisterAllowedAmr,
        "passkey_register",
        undefined,
        verifyCtx,
      );

      if (result.amr.includes("webauthn")) {
        const claim = result.assertingProvenance;
        const createdAt = result.assertingCreatedAt;
        if (claim === null || createdAt === null) return "recovery";
        const pastOwnWindow =
          Temporal.Instant.compare(now(), fromEpochSeconds(createdAt).add(RECOVERY_COOLDOWN)) >= 0;
        return pastOwnWindow ? "webauthn" : claim;
      }
      if (result.amr.includes("otp")) return "otp";
      if (result.amr.includes("totp")) return "totp";
      return "recovery";
    });

  const verifyStepUpForTotpEnroll = (
    accountId: string,
    stepUpToken: string,
    verifyCtx?: StepUpVerifyContext,
  ): Effect.Effect<void, AuthError | DatabaseError, Db> =>
    Effect.gen(function* () {
      yield* verifyStepUpToken(
        stepUpToken,
        accountId,
        passkeyRegisterAllowedAmr,
        "totp_enroll",
        { gate: "totp_mutation", lastRecoveredAt: verifyCtx?.lastRecoveredAt },
        verifyCtx,
      );
    });

  const verifyStepUpForTotpDisable = (
    accountId: string,
    stepUpToken: string,
    verifyCtx?: StepUpVerifyContext,
  ): Effect.Effect<void, AuthError | DatabaseError, Db> =>
    Effect.gen(function* () {
      yield* verifyStepUpToken(
        stepUpToken,
        accountId,
        passkeyRegisterAllowedAmr,
        "totp_disable",
        { gate: "totp_mutation", lastRecoveredAt: verifyCtx?.lastRecoveredAt },
        verifyCtx,
      );
    });

  const verifyStepUpForRecoveryGenerate = (
    accountId: string,
    stepUpToken: string,
    verifyCtx?: StepUpVerifyContext,
  ): Effect.Effect<void, AuthError | DatabaseError, Db> =>
    Effect.gen(function* () {
      yield* verifyStepUpToken(
        stepUpToken,
        accountId,
        recoveryGenerateAllowedAmr,
        "recovery_generate",
        { gate: "recovery_generate", lastRecoveredAt: verifyCtx?.lastRecoveredAt },
        verifyCtx,
      );
    });

  const verifyStepUpForAccountDelete = (
    accountId: string,
    stepUpToken: string,
    verifyCtx?: StepUpVerifyContext,
  ): Effect.Effect<void, AuthError | DatabaseError, Db> =>
    Effect.gen(function* () {
      yield* verifyStepUpToken(
        stepUpToken,
        accountId,
        recoveryGenerateAllowedAmr,
        "account_delete",
        undefined,
        verifyCtx,
      );
    });

  const verifyStepUpForAccountExport = (
    accountId: string,
    stepUpToken: string,
    verifyCtx?: StepUpVerifyContext,
  ): Effect.Effect<void, AuthError | DatabaseError, Db> =>
    Effect.gen(function* () {
      yield* verifyStepUpToken(
        stepUpToken,
        accountId,
        recoveryGenerateAllowedAmr,
        "account_export",
        { gate: "account_export", lastRecoveredAt: verifyCtx?.lastRecoveredAt },
        verifyCtx,
      );
    });

  const verifyStepUpForAccountRestore = (
    accountId: string,
    stepUpToken: string,
  ): Effect.Effect<void, AuthError | DatabaseError, Db> =>
    Effect.gen(function* () {
      yield* verifyStepUpToken(
        stepUpToken,
        accountId,
        recoveryGenerateAllowedAmr,
        "account_restore",
      );
    });

  const verifyStepUpForExternalPurpose = (
    stepUpToken: string,
    expectedPurpose: ExternalStepUpPurpose,
    profileId: string,
  ): Effect.Effect<{ accountId: string }, AuthError | DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const owners = yield* Effect.tryPromise({
        try: () =>
          db
            .select({ accountId: users.accountId })
            .from(users)
            .where(eq(users.id, profileId))
            .limit(1),
        catch: (cause) => new DatabaseError({ cause }),
      });
      const owner = owners[0];
      if (!owner) {
        metricStepUpVerified("wrong_subject", expectedPurpose);
        return yield* Effect.fail(new AuthError({ message: "Invalid step-up token" }));
      }
      const result = yield* verifyStepUpToken(
        stepUpToken,
        owner.accountId,
        appDeleteAllowedAmr,
        expectedPurpose,
        APP_DELETE_HOLD,
      );
      return { accountId: result.accountId };
    });

  return {
    issueStepUpToken,
    verifyStepUpToken,
    beginStepUpPasskey,
    completeStepUpPasskey,
    beginStepUpEmail,
    stepUpEmailStatus,
    resendStepUpEmail,
    verifyStepUpForPasskeyDelete,
    verifyStepUpForEmailChange,
    verifyStepUpForCrossDeviceApprove,
    verifyStepUpForPasskeyRegister,
    verifyStepUpForTotpEnroll,
    verifyStepUpForTotpDisable,
    verifyStepUpForRecoveryGenerate,
    verifyStepUpForAccountDelete,
    verifyStepUpForAccountExport,
    verifyStepUpForAccountRestore,
    verifyStepUpForExternalPurpose,
  };
}

export type StepUpModule = ReturnType<typeof createStepUpModule>;
