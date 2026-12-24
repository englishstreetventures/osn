import { accounts, passkeys, securityEvents, sessions, users } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { commitBatch, jsonEachIn } from "@shared/db-utils";
import { EmailService } from "@shared/email";
import { Temporal } from "@shared/temporal";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import { and, eq, inArray } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { Effect } from "effect";

import { forkBackground } from "../../lib/background";
import { fromEpochSeconds, now, toDbDate, toEpochSeconds } from "../../lib/clock";
import {
  classifyError,
  metricAuthRegisterStep,
  metricPasskeyLoginDiscoverable,
  metricRecoveryPasskeyReclaim,
  metricSecurityEventRecorded,
  metricSessionSecurityInvalidation,
  withAuthLogin,
} from "../../metrics";
import {
  CHALLENGE_CLAIM_MARGIN,
  CHALLENGE_TTL,
  DELETED_HANDLE_PREFIX,
  MAX_PASSKEYS_PER_ACCOUNT,
  RECOVERY_COOLDOWN,
  RECOVERY_ENROLMENT_PASSKEY_CEILING,
} from "./constants";
import type { AuthContext } from "./context";
import { AuthError, type CoordinationError, DatabaseError } from "./errors";
import { genId, MAX_IDENTIFIER_LENGTH, normaliseIdentifier, probeAccountId } from "./helpers";
import { recordAssertion } from "./passkey-counter";
import { defaultPasskeyLabel } from "./passkey-label";
import type { ProfilesModule } from "./profiles";
import type { SecurityEventsModule } from "./security-events";
import type { SessionsModule } from "./sessions";
import type { StepUpModule } from "./step-up";
import { storeCall } from "./store-call";
import type { TokensModule } from "./tokens";
import type {
  PasskeyProvenance,
  ProfileWithEmail,
  PublicProfile,
  SessionMeta,
  TokenSet,
} from "./types";
import { toPublicProfile } from "./types";
import {
  creationOptions,
  type CreationOptions,
  requestOptions,
  type RequestOptions,
  storedTransports,
} from "./webauthn-options";

const textEncoder = new TextEncoder();

function signedChallenge(assertion: AuthenticationResponseJSON): string | null {
  const encoded: unknown = assertion.response?.clientDataJSON;
  if (typeof encoded !== "string") return null;
  try {
    const clientData: unknown = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    const challenge =
      typeof clientData === "object" && clientData !== null
        ? (clientData as { challenge?: unknown }).challenge
        : undefined;
    return typeof challenge === "string" ? challenge : null;
  } catch {
    return null;
  }
}

export function createPasskeysModule(
  ctx: AuthContext,
  profiles: ProfilesModule,
  tokens: TokensModule,
  sessions_: SessionsModule,
  stepUp: StepUpModule,
  securityEventsModule: SecurityEventsModule,
) {
  const { config, stores, hashIp, serverMac, challengeClaims, passkeyRegisterAllowedAmr } = ctx;
  const { resolveIdentifier, findDefaultProfile } = profiles;
  const { issueTokens, liftSessionRestriction } = tokens;
  const { invalidateOtherAccountSessions } = sessions_;
  const { verifyStepUpForPasskeyRegister } = stepUp;
  const notifyPasskeyRegisteredByAccountId = (accountId: string) =>
    securityEventsModule.notifySecurityEventByAccountId(
      accountId,
      "passkey_register",
      "passkey-added",
      {},
    );

  const callerRestriction = (
    accountId: string,
    sessionHash: string,
  ): Effect.Effect<{ legacyFirst: boolean; bypass: boolean; signUp: boolean }, DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const rows = yield* Effect.tryPromise({
        try: () =>
          db
            .select({
              restrictedUntil: sessions.restrictedUntil,
              restrictedAmr: sessions.restrictedAmr,
              expiresAt: sessions.expiresAt,
            })
            .from(sessions)
            .where(and(eq(sessions.id, sessionHash), eq(sessions.accountId, accountId)))
            .limit(1),
        catch: (cause) => new DatabaseError({ cause }),
      });
      const row = rows[0];
      const none = { legacyFirst: false, bypass: false, signUp: false };
      if (!row || row.restrictedUntil === null) return none;
      const nowSec = toEpochSeconds(now());
      if (row.restrictedUntil <= nowSec || row.expiresAt <= nowSec) return none;
      return {
        legacyFirst: row.restrictedAmr === null,
        bypass: row.restrictedAmr !== null && passkeyRegisterAllowedAmr.has(row.restrictedAmr),
        signUp: row.restrictedAmr === "signup",
      };
    });

  const beginPasskeyRegistration = (
    accountId: string,
    stepUpToken?: string,
    caller?: { readonly recoverySessionHash: string },
  ): Effect.Effect<
    { options: CreationOptions },
    AuthError | DatabaseError | CoordinationError,
    Db
  > =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const [accountResult, profileResult, existingPasskeys, restriction] = yield* Effect.all(
        [
          Effect.tryPromise({
            try: () => db.select().from(accounts).where(eq(accounts.id, accountId)).limit(1),
            catch: (cause) => new DatabaseError({ cause }),
          }),
          Effect.tryPromise({
            try: () => db.select().from(users).where(eq(users.accountId, accountId)).limit(1),
            catch: (cause) => new DatabaseError({ cause }),
          }),
          Effect.tryPromise({
            try: () => db.select().from(passkeys).where(eq(passkeys.accountId, accountId)),
            catch: (cause) => new DatabaseError({ cause }),
          }),
          caller
            ? callerRestriction(accountId, caller.recoverySessionHash)
            : Effect.succeed({ legacyFirst: false, bypass: false, signUp: false }),
        ],
        { concurrency: "unbounded" },
      );
      const account = accountResult[0];
      const profile = profileResult[0];
      if (!account || !profile) {
        return yield* Effect.fail(new AuthError({ message: "Account not found" }));
      }

      const recoveryEnrolment = existingPasskeys.length > 0 && restriction.bypass;
      const signUpEnrolment = existingPasskeys.length === 0 && restriction.signUp;

      if (!recoveryEnrolment && existingPasskeys.length >= MAX_PASSKEYS_PER_ACCOUNT) {
        return yield* Effect.fail(
          new AuthError({ message: "Passkey limit reached for this account" }),
        );
      }

      const recentlyRecovered =
        account.lastRecoveredAt !== null &&
        Temporal.Instant.compare(
          now(),
          fromEpochSeconds(account.lastRecoveredAt).add(RECOVERY_COOLDOWN),
        ) < 0;
      const firstPasskey = existingPasskeys.length === 0;
      const bypass = caller
        ? signUpEnrolment || restriction.bypass || (firstPasskey && restriction.legacyFirst)
        : firstPasskey && recentlyRecovered;
      let provenanceAmr: PasskeyProvenance =
        (caller && !signUpEnrolment) || recentlyRecovered ? "recovery" : "webauthn";
      if (!bypass) {
        if (!stepUpToken) {
          return yield* Effect.fail(new AuthError({ message: "Step-up required" }));
        }
        provenanceAmr = yield* verifyStepUpForPasskeyRegister(accountId, stepUpToken);
      }

      const label = profile.handle.startsWith(DELETED_HANDLE_PREFIX)
        ? account.email
        : `@${profile.handle}`;

      const registrationOpts: Parameters<typeof generateRegistrationOptions>[0] = {
        rpName: config.rpName,
        rpID: config.rpId,
        userID: new Uint8Array(textEncoder.encode(account.passkeyUserId)),
        userName: label,
        userDisplayName: profile.displayName ?? label,
        attestationType: "none",
        excludeCredentials: existingPasskeys.map((pk) => ({
          id: pk.credentialId,
          transports: storedTransports(pk.transports),
        })),
        authenticatorSelection: {
          residentKey: "preferred",
          userVerification: "required",
        },
      };
      if (config.supportedAlgorithmIDs !== undefined) {
        registrationOpts.supportedAlgorithmIDs = [...config.supportedAlgorithmIDs];
      }

      const options = yield* Effect.tryPromise({
        try: () => generateRegistrationOptions(registrationOpts).then(creationOptions),
        catch: (cause) => new AuthError({ message: String(cause) }),
      });

      yield* storeCall(stores.registrationChallenges, "set", () =>
        stores.registrationChallenges.set(
          accountId,
          {
            challenge: options.challenge,
            expiresAt: now().add(CHALLENGE_TTL).epochMilliseconds,
            provenanceAmr,
            recoveryEnrolment,
            signUpEnrolment,
          },
          CHALLENGE_TTL,
        ),
      );

      return { options };
    });

  const completePasskeyRegistration = (
    accountId: string,
    attestation: RegistrationResponseJSON,
    callerSessionHash: string | null,
    eventMeta?: SessionMeta,
  ): Effect.Effect<
    { passkeyId: string },
    AuthError | DatabaseError | CoordinationError,
    Db | EmailService
  > =>
    Effect.gen(function* () {
      const entry = yield* storeCall(stores.registrationChallenges, "take", () =>
        stores.registrationChallenges.take(accountId),
      );
      if (!entry || now().epochMilliseconds > entry.expiresAt) {
        return yield* Effect.fail(new AuthError({ message: "Challenge expired or not found" }));
      }

      const verifyOpts: Parameters<typeof verifyRegistrationResponse>[0] = {
        response: attestation,
        expectedChallenge: entry.challenge,
        expectedOrigin: config.origin,
        expectedRPID: config.rpId,
      };
      if (config.supportedAlgorithmIDs !== undefined) {
        verifyOpts.supportedAlgorithmIDs = [...config.supportedAlgorithmIDs];
      }

      const verification = yield* Effect.tryPromise({
        try: () => verifyRegistrationResponse(verifyOpts),
        catch: (cause) => new AuthError({ message: String(cause) }),
      });

      if (!verification.verified || !verification.registrationInfo) {
        return yield* Effect.fail(new AuthError({ message: "Passkey registration not verified" }));
      }

      const info = verification.registrationInfo as typeof verification.registrationInfo & {
        aaguid?: string;
        credentialBackedUp?: boolean;
        credentialDeviceType?: "singleDevice" | "multiDevice";
      };
      const aaguid = typeof info.aaguid === "string" ? info.aaguid : null;
      const backedUp = info.credentialBackedUp ?? null;
      const eligible = info.credentialDeviceType === "multiDevice";
      const { db } = yield* Db;
      const id = genId("pk_");
      const ts = now();
      const nowSec = toEpochSeconds(ts);

      const securityEventRow: typeof securityEvents.$inferInsert = {
        id: genId("sev_"),
        accountId,
        kind: "passkey_register",
        createdAt: nowSec,
        acknowledgedAt: null,
        ipHash: eventMeta?.ip ? hashIp(eventMeta.ip) : null,
        uaLabel: eventMeta?.uaLabel ?? null,
      };

      const recoveryEnrolment = entry.recoveryEnrolment ?? false;

      const passkeyCount = yield* Effect.tryPromise({
        try: () =>
          db
            .select({
              id: passkeys.id,
              createdAt: passkeys.createdAt,
              provenanceAmr: passkeys.provenanceAmr,
              label: passkeys.label,
            })
            .from(passkeys)
            .where(eq(passkeys.accountId, accountId)),
        catch: (cause) => new DatabaseError({ cause }),
      });

      let reclaimIds: readonly string[] = [];
      if (recoveryEnrolment) {
        const surplus = passkeyCount.length + 1 - RECOVERY_ENROLMENT_PASSKEY_CEILING;
        if (surplus > 0) {
          const [account] = yield* Effect.tryPromise({
            try: () =>
              db
                .select({ lastRecoveredAt: accounts.lastRecoveredAt })
                .from(accounts)
                .where(eq(accounts.id, accountId))
                .limit(1),
            catch: (cause) => new DatabaseError({ cause }),
          });
          const recoveredAt = account?.lastRecoveredAt ?? null;
          const candidates =
            recoveredAt === null
              ? []
              : passkeyCount
                  .filter(
                    (pk) =>
                      pk.provenanceAmr === "recovery" &&
                      Math.floor(pk.createdAt.getTime() / 1000) >= recoveredAt,
                  )
                  .toSorted(
                    (a, b) =>
                      b.createdAt.getTime() - a.createdAt.getTime() ||
                      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
                  );
          reclaimIds = candidates.slice(0, surplus).map((pk) => pk.id);
        }
        metricRecoveryPasskeyReclaim(
          surplus <= 0
            ? "headroom_used"
            : reclaimIds.length === surplus
              ? "reclaimed"
              : "ceiling_yielded",
        );
      } else if (passkeyCount.length >= MAX_PASSKEYS_PER_ACCOUNT) {
        return yield* Effect.fail(
          new AuthError({ message: "Passkey limit reached for this account" }),
        );
      }

      const reportedAttachment: unknown = attestation.authenticatorAttachment;
      const reportedTransports: unknown = info.credential.transports;
      const transports = Array.isArray(reportedTransports)
        ? reportedTransports.filter((t): t is string => typeof t === "string")
        : null;
      const label = defaultPasskeyLabel(
        {
          attachment: typeof reportedAttachment === "string" ? reportedAttachment : null,
          transports,
          uaLabel: eventMeta?.uaLabel,
        },
        new Set(
          passkeyCount
            .filter((pk) => !reclaimIds.includes(pk.id))
            .flatMap((pk) => (pk.label === null ? [] : [pk.label])),
        ),
      );

      const reclaimStatements: BatchItem<"sqlite">[] =
        reclaimIds.length > 0
          ? [
              db
                .delete(passkeys)
                .where(
                  and(
                    eq(passkeys.accountId, accountId),
                    inArray(passkeys.id, jsonEachIn(reclaimIds)),
                  ),
                ),
              db.insert(securityEvents).values({
                id: genId("sev_"),
                accountId,
                kind: "passkey_reclaimed",
                createdAt: nowSec,
                acknowledgedAt: null,
                ipHash: eventMeta?.ip ? hashIp(eventMeta.ip) : null,
                uaLabel: eventMeta?.uaLabel ?? null,
              }),
            ]
          : [];

      yield* Effect.tryPromise({
        try: () =>
          commitBatch(db, [
            ...reclaimStatements,
            db.insert(passkeys).values({
              id,
              accountId,
              credentialId: info.credential.id,
              publicKey: Buffer.from(info.credential.publicKey).toString("base64"),
              counter: info.credential.counter,
              transports: transports && transports.length > 0 ? JSON.stringify(transports) : null,
              createdAt: toDbDate(ts),
              label,
              provenanceAmr: entry.provenanceAmr ?? "recovery",
              lastUsedAt: null,
              aaguid,
              backupEligible: eligible,
              backupState: backedUp,
              updatedAt: nowSec,
            }),
            db.insert(securityEvents).values(securityEventRow),
            ...(callerSessionHash
              ? [liftSessionRestriction(db, accountId, callerSessionHash, ts)]
              : []),
          ]),
        catch: (cause) => new DatabaseError({ cause }),
      });

      metricSecurityEventRecorded("passkey_register");
      if (entry.signUpEnrolment === true) metricAuthRegisterStep("passkey_enroll");
      if (reclaimIds.length > 0) {
        metricSecurityEventRecorded("passkey_reclaimed");
      }

      if (callerSessionHash) {
        yield* invalidateOtherAccountSessions(accountId, callerSessionHash);
      } else {
        yield* Effect.logWarning("auth.passkey.register: nuking all sessions (no caller session)");
        yield* Effect.tryPromise({
          try: () => db.delete(sessions).where(eq(sessions.accountId, accountId)),
          catch: (cause) => new DatabaseError({ cause }),
        });
        metricSessionSecurityInvalidation("passkey_register");
      }

      yield* forkBackground(
        notifyPasskeyRegisteredByAccountId(accountId).pipe(
          Effect.timeout("10 seconds"),
          Effect.catch(() => Effect.void),
        ),
      );

      if (reclaimIds.length > 0) {
        yield* forkBackground(
          securityEventsModule
            .notifySecurityEventByAccountId(accountId, "passkey_reclaimed", "passkey-removed", {})
            .pipe(
              Effect.timeout("10 seconds"),
              Effect.catch(() => Effect.void),
            ),
        );
      }

      return { passkeyId: id };
    });

  const beginPasskeyLogin = (
    identifier: string | null,
  ): Effect.Effect<
    {
      options: RequestOptions;
      challengeId?: string;
    },
    AuthError | DatabaseError | CoordinationError,
    Db
  > =>
    Effect.gen(function* () {
      if (identifier === null) {
        const options = yield* Effect.tryPromise({
          try: () =>
            generateAuthenticationOptions({
              rpID: config.rpId,
              allowCredentials: [],
              userVerification: "required",
              challenge: serverMac.mintChallenge(now().add(CHALLENGE_TTL)),
            }).then(requestOptions),
          catch: (cause) => new AuthError({ message: String(cause) }),
        });
        return { options, challengeId: options.challenge };
      }

      const normalised = normaliseIdentifier(identifier);
      if (normalised.length > MAX_IDENTIFIER_LENGTH) {
        return yield* Effect.fail(new AuthError({ message: "Invalid request" }));
      }
      const profile = yield* resolveIdentifier(identifier);

      const { db } = yield* Db;
      const profilePasskeys = profile
        ? yield* Effect.tryPromise({
            try: () => db.select().from(passkeys).where(eq(passkeys.accountId, profile.accountId)),
            catch: (cause) => new DatabaseError({ cause }),
          })
        : yield* Effect.tryPromise({
            try: () => db.select().from(passkeys).where(eq(passkeys.accountId, probeAccountId())),
            catch: (cause) => new DatabaseError({ cause }),
          });

      const realCredentials =
        profile && profilePasskeys.length > 0
          ? profilePasskeys.map((pk) => ({
              id: pk.credentialId,
              transports: storedTransports(pk.transports),
            }))
          : null;
      const allowCredentials = realCredentials ?? [
        {
          id: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url"),
        },
      ];

      const options = yield* Effect.tryPromise({
        try: () =>
          generateAuthenticationOptions({
            rpID: config.rpId,
            allowCredentials,
            userVerification: "required",
          }).then(requestOptions),
        catch: (cause) => new AuthError({ message: String(cause) }),
      });

      yield* storeCall(stores.loginChallenges, "set", () =>
        stores.loginChallenges.set(
          realCredentials ? normalised : serverMac.probeKey(normalised),
          {
            challenge: options.challenge,
            expiresAt: now().add(CHALLENGE_TTL).epochMilliseconds,
          },
          CHALLENGE_TTL,
        ),
      );

      return { options };
    }).pipe(Effect.withSpan("auth.login.passkey.begin"));

  type PasskeyLoginContext =
    | { kind: "identified"; identifier: string }
    | { kind: "discoverable"; challengeId: string };

  const verifyPasskeyAssertion = (
    context: PasskeyLoginContext,
    assertion: AuthenticationResponseJSON,
  ): Effect.Effect<ProfileWithEmail, AuthError | DatabaseError | CoordinationError, Db> =>
    Effect.gen(function* () {
      const notFound = new AuthError({ message: "Challenge expired or not found" });
      let expectedChallenge: string;
      let discoverable: { readonly nonce: string } | null = null;
      const { db } = yield* Db;
      const findCredential = Effect.tryPromise({
        try: () =>
          db.select().from(passkeys).where(eq(passkeys.credentialId, assertion.id)).limit(1),
        catch: (cause) => new DatabaseError({ cause }),
      });
      if (context.kind === "identified") {
        const key = normaliseIdentifier(context.identifier);
        if (key.length > MAX_IDENTIFIER_LENGTH) {
          return yield* Effect.fail(new AuthError({ message: "Invalid request" }));
        }
        const entry = yield* storeCall(stores.loginChallenges, "take", () =>
          stores.loginChallenges.take(key),
        );
        if (!entry || now().epochMilliseconds > entry.expiresAt) {
          yield* findCredential;
          return yield* Effect.fail(notFound);
        }
        expectedChallenge = entry.challenge;
      } else {
        const signed = signedChallenge(assertion);
        if (signed === null || signed !== context.challengeId) return yield* Effect.fail(notFound);
        const opened = serverMac.openChallenge(signed);
        if (!opened.ok) return yield* Effect.fail(notFound);
        expectedChallenge = signed;
        discoverable = opened;
      }

      const pkResult = yield* findCredential;
      const pk = pkResult[0];
      if (!pk) {
        return yield* Effect.fail(new AuthError({ message: "Invalid request" }));
      }

      let profile: ProfileWithEmail | null;
      if (context.kind === "identified") {
        profile = yield* resolveIdentifier(context.identifier);
        if (!profile || profile.accountId !== pk.accountId) {
          return yield* Effect.fail(new AuthError({ message: "Invalid request" }));
        }
      } else {
        const accountRow = yield* Effect.tryPromise({
          try: () => db.select().from(accounts).where(eq(accounts.id, pk.accountId)).limit(1),
          catch: (cause) => new DatabaseError({ cause }),
        });
        const account = accountRow[0];
        if (!account) {
          return yield* Effect.fail(new AuthError({ message: "Invalid request" }));
        }
        const userHandle = assertion.response.userHandle;
        if (typeof userHandle !== "string" || userHandle.length === 0) {
          return yield* Effect.fail(new AuthError({ message: "Invalid request" }));
        }
        const decodedHandle = Buffer.from(userHandle, "base64url").toString("utf8");
        if (decodedHandle !== account.passkeyUserId) {
          return yield* Effect.fail(new AuthError({ message: "Invalid request" }));
        }
        profile = yield* findDefaultProfile(pk.accountId);
        if (!profile) {
          return yield* Effect.fail(new AuthError({ message: "Profile not found" }));
        }
      }

      const verifyResult = yield* Effect.promise(() =>
        verifyAuthenticationResponse({
          response: assertion,
          expectedChallenge,
          expectedOrigin: config.origin,
          expectedRPID: config.rpId,
          requireUserVerification: true,
          credential: {
            id: pk.credentialId,
            publicKey: new Uint8Array(Buffer.from(pk.publicKey, "base64")),
            counter: pk.counter,
            transports: storedTransports(pk.transports),
          },
        }).then(
          (v) => ({ ok: true as const, v }),
          (e: unknown) => ({ ok: false as const, e }),
        ),
      );
      if (!verifyResult.ok) {
        yield* Effect.logWarning("auth.passkey.verify threw", {
          cause: verifyResult.e instanceof Error ? verifyResult.e.message : String(verifyResult.e),
        });
        return yield* Effect.fail(new AuthError({ message: "Passkey verification failed" }));
      }
      const verification = verifyResult.v;
      if (!verification.verified) {
        return yield* Effect.fail(new AuthError({ message: "Passkey verification failed" }));
      }

      if (discoverable) {
        const { nonce } = discoverable;
        const won = yield* storeCall(challengeClaims, "claim", () =>
          challengeClaims.claim(nonce, CHALLENGE_TTL.add(CHALLENGE_CLAIM_MARGIN)),
        );
        if (!won) return yield* Effect.fail(notFound);
      }

      const written = yield* recordAssertion(pk, verification.authenticationInfo.newCounter);
      if (!written) {
        return yield* Effect.fail(new AuthError({ message: "Passkey verification failed" }));
      }

      return profile;
    });

  const completePasskeyLoginDirect = (
    input:
      | { identifier: string; assertion: AuthenticationResponseJSON }
      | { challengeId: string; assertion: AuthenticationResponseJSON },
    sessionMeta?: SessionMeta,
  ): Effect.Effect<
    { session: TokenSet; profile: PublicProfile },
    AuthError | DatabaseError | CoordinationError,
    Db
  > =>
    Effect.gen(function* () {
      const isDiscoverable = "challengeId" in input;
      const context: PasskeyLoginContext = isDiscoverable
        ? { kind: "discoverable", challengeId: input.challengeId }
        : { kind: "identified", identifier: input.identifier };
      const profile = yield* verifyPasskeyAssertion(context, input.assertion).pipe(
        Effect.tap(() =>
          isDiscoverable ? Effect.sync(() => metricPasskeyLoginDiscoverable("ok")) : Effect.void,
        ),
        Effect.tapError((e) =>
          isDiscoverable
            ? Effect.sync(() => metricPasskeyLoginDiscoverable(classifyError(e)))
            : Effect.void,
        ),
      );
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
    }).pipe(withAuthLogin("passkey"));

  return {
    beginPasskeyRegistration,
    completePasskeyRegistration,
    beginPasskeyLogin,
    completePasskeyLoginDirect,
  };
}
