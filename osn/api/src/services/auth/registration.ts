import { accounts, organisations, users } from "@osn/db/schema";
import { Db, type DbService } from "@osn/db/service";
import { timingSafeEqualString } from "@shared/crypto/timing-safe";
import { commitBatch, driverErrorText, rowsChanged } from "@shared/db-utils";
import { EmailService } from "@shared/email";
import { and, eq, notExists, sql } from "drizzle-orm";
import { unionAll } from "drizzle-orm/sqlite-core";
import { Effect, Schema } from "effect";

import { forkBackground } from "../../lib/background";
import { canBatch } from "../../lib/batch";
import { bound } from "../../lib/bound";
import { now, toDbDate, toEpochSeconds, ttlUntil } from "../../lib/clock";
import { handleArms, heldHandleRow } from "../../lib/handle-hold";
import { UNIQUE_CONSTRAINT_ERROR } from "../../lib/unique-constraint";
import { metricAuthHandleCheck, metricEmailLinkSend, withAuthRegister } from "../../metrics";
import { normaliseDisplayName } from "../display-name";
import { spendEntry } from "./attempts";
import { isReservedHandle, MIN_AGE_YEARS } from "./constants";
import type { AuthContext } from "./context";
import type { EmailLinkModule } from "./email-link";
import type { EmailVerificationInput, EmailVerificationModule } from "./email-verification-token";
import {
  AgeRestrictionError,
  AuthError,
  type CoordinationError,
  DatabaseError,
  ValidationError,
} from "./errors";
import {
  ageInYears,
  BirthdateSchema,
  EmailSchema,
  genId,
  HandleSchema,
  logDevLink,
  mailboxKey,
} from "./helpers";
import type { ProfilesModule } from "./profiles";
import { storeCall } from "./store-call";
import type {
  EmailLinkChallenge,
  EmailLinkClaim,
  PendingRegistration,
  PendingSignUp,
} from "./stores";
import type { TokensModule } from "./tokens";
import type { ProfileWithEmail, SessionMeta } from "./types";

const DECOY_SIGN_UP: PendingSignUp = { email: "", handle: "", displayName: null };

/** What a sign-up status poll answers. */
export type RegistrationStatus =
  | {
      readonly status: "pending";
      /** The number the waiting screen shows, for a tab that has lost it. */
      readonly pairingCode?: string;
    }
  | { readonly status: "expired" }
  | { readonly status: "conflict" }
  | {
      readonly status: "complete";
      readonly profileId: string;
      readonly handle: string;
      readonly email: string;
      readonly displayName: string | null;
      readonly accessToken: string;
      readonly refreshToken: string;
      readonly expiresIn: number;
    };

export function createRegistrationModule(
  ctx: AuthContext,
  _profiles: ProfilesModule,
  tokens: TokensModule,
  links: EmailLinkModule,
  emailVerification: EmailVerificationModule,
) {
  const {
    config,
    stores,
    otpTtl,
    serverMac,
    heldHandleDigest,
    registrationSendCap,
    registrationLinkLockoutStore,
    registrationFirstLinkCap,
  } = ctx;
  const { issueSignUpSession } = tokens;

  const collisionProbe = (db: DbService["db"], email: string, handle: string) =>
    unionAll(
      db
        .select({ field: sql<string>`'email'`.as("field") })
        .from(accounts)
        .where(eq(accounts.email, email)),
      ...handleArms(db, heldHandleDigest, handle),
    );

  const registerProfile = (
    typedEmail: string,
    handle: string,
    displayName?: string,
  ): Effect.Effect<ProfileWithEmail, AuthError | ValidationError | DatabaseError, Db> =>
    Effect.gen(function* () {
      const email = typedEmail.toLowerCase();
      yield* Schema.decodeUnknownEffect(EmailSchema)(email).pipe(
        Effect.mapError((cause) => new ValidationError({ cause })),
      );
      yield* Schema.decodeUnknownEffect(HandleSchema)(handle).pipe(
        Effect.mapError((cause) => new ValidationError({ cause })),
      );
      const dn = yield* normaliseDisplayName(displayName).pipe(
        Effect.mapError((cause) => new ValidationError({ cause })),
      );

      if (isReservedHandle(handle)) {
        return yield* Effect.fail(new AuthError({ message: "Handle is reserved" }));
      }

      const { db } = yield* Db;
      const collisions = yield* Effect.tryPromise({
        try: () => collisionProbe(db, email, handle),
        catch: (cause) => new DatabaseError({ cause }),
      });
      if (collisions.some((c) => c.field === "email")) {
        return yield* Effect.fail(new AuthError({ message: "Email already registered" }));
      }
      if (collisions.some((c) => c.field === "handle")) {
        return yield* Effect.fail(new AuthError({ message: "Handle already taken" }));
      }

      const accountId = genId("acc_");
      const id = genId("usr_");
      const ts = toDbDate(now());

      yield* Effect.tryPromise({
        try: () =>
          commitBatch(db, [
            db.insert(accounts).values({
              id: accountId,
              email,
              passkeyUserId: crypto.randomUUID(),
              maxProfiles: 5,
              createdAt: ts,
              updatedAt: ts,
            }),
            db.insert(users).values({
              id,
              accountId,
              handle,
              displayName: dn,
              isDefault: true,
              createdAt: ts,
              updatedAt: ts,
            }),
          ]),
        catch: (cause) => new DatabaseError({ cause }),
      });

      return {
        id,
        accountId,
        handle,
        email,
        displayName: dn,
        avatarUrl: null,
        isDefault: true,
        createdAt: ts,
        updatedAt: ts,
        lastRecoveredAt: null,
      };
    });

  const isTaken = (email: string, handle: string): Effect.Effect<boolean, DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const collision = yield* Effect.tryPromise({
        try: () => collisionProbe(db, email, handle),
        catch: (cause) => new DatabaseError({ cause }),
      });
      return collision.length > 0;
    });

  const sendLink = (
    address: string,
    handle: string,
    url: string,
    ttlMinutes: number,
    kind: "first" | "resend",
  ) =>
    Effect.gen(function* () {
      const standing = yield* isTaken(address, handle).pipe(
        Effect.map((taken) => (taken ? "taken" : "free")),
        Effect.catchTag("DatabaseError", () => Effect.succeed("unknown" as const)),
      );
      if (standing === "taken") {
        metricEmailLinkSend("registration", "taken");
        return;
      }
      if (standing === "unknown") {
        metricEmailLinkSend("registration", "failed");
        yield* Effect.logError("sign-up link not sent: the account probe failed");
        return;
      }
      const strikeKey = serverMac.probeKey(address.toLowerCase());
      const capKey = serverMac.probeKey(mailboxKey(address));
      const strikes = yield* Effect.promise(() => registrationLinkLockoutStore.status(strikeKey));
      const cap = kind === "resend" ? registrationSendCap : registrationFirstLinkCap;
      const allowed = strikes.status === "open" && (yield* Effect.promise(() => cap.check(capKey)));
      if (!allowed) {
        metricEmailLinkSend("registration", "capped");
        return;
      }
      const emailSvc = yield* EmailService;
      yield* emailSvc
        .send({
          template: "link-registration",
          to: address,
          data: { url, ttlMinutes, instanceName: config.instanceName, handle },
        })
        .pipe(
          Effect.timeout("10 seconds"),
          Effect.tap(() => Effect.sync(() => metricEmailLinkSend("registration", "sent"))),
          Effect.catch(() => Effect.sync(() => metricEmailLinkSend("registration", "failed"))),
        );
    });

  const beginRegistration = (
    email: string,
    handle: string,
    birthdate: string,
    displayName?: string,
    previous?: { readonly requestId: string; readonly retireSecret: string },
    emailVerificationInput?: EmailVerificationInput,
  ): Effect.Effect<
    {
      requestId: string;
      claimSecret: string;
      retireSecret: string;
      pairingCode: string;
      expiresAt: number;
    },
    AgeRestrictionError | AuthError | ValidationError | DatabaseError | CoordinationError,
    Db | EmailService
  > =>
    Effect.gen(function* () {
      yield* Schema.decodeUnknownEffect(EmailSchema)(email).pipe(
        Effect.mapError((cause) => new ValidationError({ cause })),
      );
      yield* Schema.decodeUnknownEffect(HandleSchema)(handle).pipe(
        Effect.mapError((cause) => new ValidationError({ cause })),
      );
      yield* Schema.decodeUnknownEffect(BirthdateSchema)(birthdate).pipe(
        Effect.mapError((cause) => new ValidationError({ cause })),
      );
      const dn = yield* normaliseDisplayName(displayName).pipe(
        Effect.mapError((cause) => new ValidationError({ cause })),
      );

      if (ageInYears(birthdate) < MIN_AGE_YEARS) {
        return yield* Effect.fail(new AgeRestrictionError());
      }

      if (isReservedHandle(handle)) {
        return yield* Effect.fail(new AuthError({ message: "Handle is reserved" }));
      }

      const normalisedEmail = email.toLowerCase();

      if (previous) {
        const typedKey = serverMac.probeKey(normalisedEmail);
        yield* links.retire("registration", previous.requestId, previous.retireSecret, (entry) => {
          const parked = entry.signUp?.email ?? "";
          const parkedKey = serverMac.probeKey(parked);
          return timingSafeEqualString(parked === "" ? entry.subject : parkedKey, typedKey);
        });
      }

      const verified = emailVerificationInput
        ? yield* emailVerification.verify(normalisedEmail, emailVerificationInput)
        : false;

      const taken = yield* isTaken(normalisedEmail, handle);

      const key = taken ? serverMac.probeKey(normalisedEmail) : normalisedEmail;
      const ttl = otpTtl;
      const signUp: PendingSignUp = taken
        ? DECOY_SIGN_UP
        : { email: normalisedEmail, handle, displayName: dn };
      const opened = yield* links.openRetirable("registration", key, ttl, { signUp });
      const parked: PendingRegistration = {
        ...signUp,
        requestId: opened.requestId,
        expiresAt: opened.expiresAt.epochMilliseconds,
      };
      const written = yield* storeCall(stores.pendingRegistrations, "swap", () =>
        stores.pendingRegistrations.swap(key, null, parked, ttl),
      );
      const answer = {
        requestId: opened.requestId,
        claimSecret: opened.claimSecret,
        retireSecret: opened.retireSecret,
        pairingCode: opened.pairingCode,
        expiresAt: toEpochSeconds(opened.expiresAt),
      };
      if (verified && (yield* links.markVerified(opened, !taken && written))) return answer;
      if (taken || !written) return answer;

      yield* logDevLink("registration", opened.url);

      yield* forkBackground(
        sendLink(normalisedEmail, handle, opened.url, otpTtl.total("minutes"), "first"),
      );

      return answer;
    }).pipe(withAuthRegister("begin"));

  const resendRegistration = (
    requestId: string,
    claimSecret: string,
  ): Effect.Effect<
    { status: "sent" | "limit" | "expired" },
    CoordinationError,
    Db | EmailService
  > =>
    Effect.gen(function* () {
      const resent = yield* links.resend("registration", requestId, claimSecret);
      if (resent.state === "expired") return { status: "expired" } as const;
      if (resent.state === "limit") return { status: "limit" } as const;
      if (resent.state === "confirmed") return { status: "sent" } as const;
      const key = resent.ended ? serverMac.probeKey(resent.subject) : resent.subject;
      const parked: PendingRegistration = {
        ...(resent.ended ? DECOY_SIGN_UP : (resent.signUp ?? DECOY_SIGN_UP)),
        requestId,
        expiresAt: resent.expiresAt.epochMilliseconds,
      };
      yield* storeCall(stores.pendingRegistrations, "swap", () =>
        stores.pendingRegistrations.swap(key, null, parked, ttlUntil(resent.expiresAt)),
      );
      const pending = yield* storeCall(stores.pendingRegistrations, "get", () =>
        stores.pendingRegistrations.get(key),
      );
      if (pending?.requestId === requestId && pending.email) {
        const minutesLeft = Math.max(1, Math.ceil(now().until(resent.expiresAt).total("minutes")));
        yield* logDevLink("registration", resent.url);
        yield* forkBackground(
          sendLink(pending.email, pending.handle, resent.url, minutesLeft, "resend"),
        );
      }
      return { status: "sent" } as const;
    }).pipe(withAuthRegister("resend"));

  const insertClaimed = (
    claim: Pick<EmailLinkClaim, "accountId" | "profileId">,
    signUp: PendingSignUp,
  ): Effect.Effect<boolean, DatabaseError, Db> =>
    Effect.gen(function* () {
      if (isReservedHandle(signUp.handle)) return false;
      const { db } = yield* Db;
      const ts = toDbDate(now());
      const handleFree = and(
        notExists(heldHandleRow(db, heldHandleDigest, signUp.handle, now())),
        notExists(
          db
            .select({ one: sql`1` })
            .from(organisations)
            .where(eq(organisations.handle, signUp.handle)),
        ),
      );
      const account = db.insert(accounts).select(
        db
          .select({
            id: bound(claim.accountId, accounts.id),
            email: bound(signUp.email, accounts.email),
            passkeyUserId: bound(crypto.randomUUID(), accounts.passkeyUserId),
            maxProfiles: bound(5, accounts.maxProfiles),
            createdAt: bound(ts, accounts.createdAt),
            updatedAt: bound(ts, accounts.updatedAt),
          })
          .from(sql`(SELECT 1)`)
          .where(handleFree),
      );
      const profile = db.insert(users).select(
        db
          .select({
            id: bound(claim.profileId, users.id),
            accountId: bound(claim.accountId, users.accountId),
            handle: bound(signUp.handle, users.handle),
            displayName: bound(signUp.displayName, users.displayName),
            isDefault: bound(true, users.isDefault),
            createdAt: bound(ts, users.createdAt),
            updatedAt: bound(ts, users.updatedAt),
          })
          .from(accounts)
          .where(and(eq(accounts.id, claim.accountId), handleFree)),
      );
      return yield* Effect.tryPromise({
        try: async () => {
          try {
            const [, inserted] = canBatch(db)
              ? await db.batch([account, profile])
              : ([await account, await profile] as const);
            if (rowsChanged(inserted) > 0) return true;
          } catch (e) {
            if (!UNIQUE_CONSTRAINT_ERROR.test(driverErrorText(e))) throw e;
          }
          const own = await db
            .select({ id: users.id })
            .from(users)
            .where(and(eq(users.id, claim.profileId), eq(users.accountId, claim.accountId)))
            .limit(1);
          return own.length > 0;
        },
        catch: (cause) => new DatabaseError({ cause }),
      });
    });

  const finishRegistration = (
    requestId: string,
    link: EmailLinkChallenge,
    sessionMeta?: SessionMeta,
  ): Effect.Effect<RegistrationStatus, AuthError | DatabaseError | CoordinationError, Db> =>
    Effect.gen(function* () {
      const signUp = link.signUp;
      const pending = yield* storeCall(stores.pendingRegistrations, "get", () =>
        stores.pendingRegistrations.get(link.subject),
      );
      const parkedHere = pending?.requestId === requestId;
      const parked = link.status === "claimed" || (parkedHere && pending.email !== "");
      if (!signUp?.email || !parked) return { status: "expired" } as const;
      const claimed = yield* links.claim(requestId, link, {
        accountId: genId("acc_"),
        profileId: genId("usr_"),
      });
      if (!claimed) return { status: "expired" } as const;
      const { accountId, profileId } = claimed.claim;

      const finished = yield* Effect.gen(function* () {
        if (!(yield* insertClaimed(claimed.claim, signUp))) {
          yield* links.spend(requestId, claimed);
          return { kind: "conflict" } as const;
        }
        const issued = yield* issueSignUpSession(
          profileId,
          accountId,
          signUp.email,
          signUp.handle,
          signUp.displayName,
          sessionMeta,
        );
        if (!(yield* links.spend(requestId, claimed))) return { kind: "lost" } as const;
        return { kind: "complete", issued } as const;
      }).pipe(Effect.tapError(() => links.letGo(requestId, claimed).pipe(Effect.ignore)));

      if (finished.kind === "lost") return { status: "expired" } as const;

      if (parkedHere) {
        yield* forkBackground(
          spendEntry(stores.pendingRegistrations, link.subject, pending).pipe(Effect.ignore),
        );
      }

      if (finished.kind === "conflict") {
        return yield* Effect.fail(
          new AuthError({
            message: "Email or handle already registered",
            metricResult: "conflict",
          }),
        );
      }

      return {
        status: "complete",
        profileId,
        handle: signUp.handle,
        email: signUp.email,
        displayName: signUp.displayName,
        accessToken: finished.issued.accessToken,
        refreshToken: finished.issued.refreshToken,
        expiresIn: finished.issued.expiresIn,
      } as const;
    }).pipe(withAuthRegister("complete"));

  const registrationStatus = (
    requestId: string,
    claimSecret: string,
    sessionMeta?: SessionMeta,
  ): Effect.Effect<RegistrationStatus, AuthError | DatabaseError | CoordinationError, Db> =>
    Effect.gen(function* () {
      const polled = yield* links.poll("registration", requestId, claimSecret);
      if (polled.state === "pending") {
        return { status: "pending", pairingCode: polled.pairingCode } as const;
      }
      if (polled.state === "expired") return { status: "expired" } as const;
      return yield* finishRegistration(requestId, polled.entry, sessionMeta).pipe(
        Effect.catchTag("AuthError", (e) =>
          e.metricResult === "conflict"
            ? Effect.succeed({ status: "conflict" } as const)
            : Effect.fail(e),
        ),
      );
    }).pipe(Effect.withSpan("auth.register.status"));

  const checkHandle = (
    handle: string,
  ): Effect.Effect<{ available: boolean }, ValidationError | DatabaseError, Db> =>
    Effect.gen(function* () {
      yield* Schema.decodeUnknownEffect(HandleSchema)(handle).pipe(
        Effect.tapError(() => Effect.sync(() => metricAuthHandleCheck("invalid"))),
        Effect.mapError((cause) => new ValidationError({ cause })),
      );
      if (isReservedHandle(handle)) {
        metricAuthHandleCheck("taken");
        return { available: false };
      }
      const { db } = yield* Db;
      const existing = yield* Effect.tryPromise({
        try: () => unionAll(...handleArms(db, heldHandleDigest, handle)),
        catch: (cause) => new DatabaseError({ cause }),
      });
      const taken = existing.length > 0;
      metricAuthHandleCheck(taken ? "taken" : "available");
      return { available: !taken };
    }).pipe(Effect.withSpan("auth.handle.check"));

  return {
    registerProfile,
    beginRegistration,
    resendRegistration,
    registrationStatus,
    checkHandle,
  };
}
