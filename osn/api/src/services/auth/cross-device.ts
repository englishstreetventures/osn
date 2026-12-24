import { createHash } from "node:crypto";

import { securityEvents, sessions } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { timingSafeEqualString } from "@shared/crypto/timing-safe";
import { rowsChanged } from "@shared/db-utils";
import { EmailService } from "@shared/email";
import { Temporal } from "@shared/temporal";
import { and, eq, gt } from "drizzle-orm";
import { Effect } from "effect";

import { forkBackground } from "../../lib/background";
import { now, toEpochSeconds, ttlUntil } from "../../lib/clock";
import { metricSecurityEventRecorded, withCrossDeviceOp } from "../../metrics";
import { CDL_TTL } from "./constants";
import type { AuthContext } from "./context";
import { AuthError, type CoordinationError, DatabaseError } from "./errors";
import { genId } from "./helpers";
import type { ProfilesModule } from "./profiles";
import type { SecurityEventsModule } from "./security-events";
import { storeCall } from "./store-call";
import type { CrossDeviceRequest } from "./stores";
import type { TokensModule } from "./tokens";
import type { PublicProfile, SessionMeta, TokenSet } from "./types";
import { toPublicProfile } from "./types";

export function createCrossDeviceModule(
  ctx: AuthContext,
  profiles: ProfilesModule,
  tokens: TokensModule,
  securityEventsModule: SecurityEventsModule,
) {
  const { stores, hashIp } = ctx;
  const { findDefaultProfile } = profiles;
  const { claimReservation, makeRoomForReservation, reserveSession } = tokens;

  const releaseSession = (
    accountId: string,
    id: string,
  ): Effect.Effect<boolean, DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const deleted = yield* Effect.tryPromise({
        try: () =>
          db
            .delete(sessions)
            .where(
              and(
                eq(sessions.id, id),
                eq(sessions.accountId, accountId),
                gt(sessions.expiresAt, toEpochSeconds(now())),
              ),
            ),
        catch: (cause) => new DatabaseError({ cause }),
      });
      return rowsChanged(deleted) === 1;
    });
  const tidyAway = (requestId: string) =>
    storeCall(stores.crossDeviceRequests, "delete", () =>
      stores.crossDeviceRequests.delete(requestId),
    ).pipe(Effect.ignore);

  const notifyCrossDeviceLoginByAccountId = (accountId: string) =>
    securityEventsModule.notifySecurityEventByAccountId(
      accountId,
      "cross_device_login",
      "cross-device-login",
      {},
    );

  const beginCrossDeviceLogin = (
    sessionMeta?: SessionMeta,
  ): Effect.Effect<
    { requestId: string; cdlSecret: string; expiresAt: number },
    AuthError | CoordinationError,
    never
  > =>
    Effect.gen(function* () {
      const requestId = genId("cdl_");
      const secretBytes = new Uint8Array(32);
      crypto.getRandomValues(secretBytes);
      const secret = Buffer.from(secretBytes).toString("hex");
      const secretHash = createHash("sha256").update(secret).digest("hex");
      const at = now();
      const expiresAt = at.add(CDL_TTL);

      yield* storeCall(stores.crossDeviceRequests, "set", () =>
        stores.crossDeviceRequests.set(
          requestId,
          {
            requestId,
            secretHash,
            status: "pending",
            uaLabel: sessionMeta?.uaLabel ?? null,
            expiresAt: expiresAt.epochMilliseconds,
            createdAt: at.epochMilliseconds,
          },
          CDL_TTL,
        ),
      );

      return { requestId, cdlSecret: secret, expiresAt: toEpochSeconds(expiresAt) };
    }).pipe(withCrossDeviceOp("begin"));

  const getCrossDeviceLoginStatus = (
    requestId: string,
    secret: string,
  ): Effect.Effect<
    | { status: "pending"; uaLabel: string | null }
    | { status: "approved"; session: TokenSet; profile: PublicProfile }
    | { status: "rejected" }
    | { status: "expired" },
    AuthError | DatabaseError | CoordinationError,
    Db
  > =>
    Effect.gen(function* () {
      const entry = yield* storeCall(stores.crossDeviceRequests, "get", () =>
        stores.crossDeviceRequests.get(requestId),
      );
      if (!entry) {
        return { status: "expired" as const };
      }

      const providedHash = createHash("sha256").update(secret).digest("hex");
      if (!timingSafeEqualString(providedHash, entry.secretHash)) {
        return yield* Effect.fail(new AuthError({ message: "Invalid secret" }));
      }

      if (now().epochMilliseconds > entry.expiresAt) {
        yield* forkBackground(tidyAway(requestId));
        return { status: "expired" as const };
      }

      if (entry.status === "rejected") {
        yield* forkBackground(tidyAway(requestId));
        return { status: "rejected" as const };
      }

      if (entry.status === "approved") {
        const taken = yield* storeCall(stores.crossDeviceRequests, "take", () =>
          stores.crossDeviceRequests.take(requestId),
        );
        if (
          taken?.status !== "approved" ||
          !taken.accountId ||
          !taken.profileId ||
          !taken.sessionId
        ) {
          return { status: "expired" as const };
        }
        const claimed = yield* claimReservation(taken.accountId, taken.sessionId, taken.profileId);
        if (!claimed) return { status: "expired" as const };
        return {
          status: "approved" as const,
          session: claimed.session,
          profile: toPublicProfile(claimed.profile, claimed.profile.email),
        };
      }

      return { status: "pending" as const, uaLabel: entry.uaLabel };
    }).pipe(withCrossDeviceOp("poll"));

  const approveCrossDeviceLogin = (
    requestId: string,
    secret: string,
    accountId: string,
    sessionMeta?: SessionMeta,
  ): Effect.Effect<void, AuthError | DatabaseError | CoordinationError, Db | EmailService> =>
    Effect.gen(function* () {
      const [entry, profile] = yield* Effect.all(
        [
          storeCall(stores.crossDeviceRequests, "get", () =>
            stores.crossDeviceRequests.get(requestId),
          ),
          findDefaultProfile(accountId),
        ],
        { concurrency: "unbounded" },
      );
      if (!entry) {
        return yield* Effect.fail(new AuthError({ message: "Request not found or expired" }));
      }

      if (entry.status !== "pending") {
        return yield* Effect.fail(new AuthError({ message: "Request already processed" }));
      }

      const providedHash = createHash("sha256").update(secret).digest("hex");
      if (!timingSafeEqualString(providedHash, entry.secretHash)) {
        return yield* Effect.fail(new AuthError({ message: "Invalid secret" }));
      }

      if (now().epochMilliseconds > entry.expiresAt) {
        yield* forkBackground(tidyAway(requestId));
        return yield* Effect.fail(new AuthError({ message: "Request expired" }));
      }

      if (!profile) {
        return yield* Effect.fail(new AuthError({ message: "Profile not found" }));
      }

      const sessionId = yield* reserveSession(
        accountId,
        requestId,
        Temporal.Instant.fromEpochMilliseconds(entry.expiresAt).round({
          smallestUnit: "second",
          roundingMode: "ceil",
        }),
        { uaLabel: entry.uaLabel, ip: null },
      );

      const approvedEntry: CrossDeviceRequest = {
        ...entry,
        status: "approved",
        accountId,
        profileId: profile.id,
        sessionId,
      };
      const decided = yield* storeCall(stores.crossDeviceRequests, "swap", () =>
        stores.crossDeviceRequests.swap(
          requestId,
          entry,
          approvedEntry,
          ttlUntil(Temporal.Instant.fromEpochMilliseconds(entry.expiresAt)),
        ),
      ).pipe(Effect.tapError(() => releaseSession(accountId, sessionId).pipe(Effect.ignore)));
      if (!decided) {
        yield* releaseSession(accountId, sessionId).pipe(Effect.ignore);
        return yield* Effect.fail(new AuthError({ message: "Request already processed" }));
      }
      const { db } = yield* Db;
      const nowSec = toEpochSeconds(now());
      const [roomMade, recorded] = yield* Effect.all(
        [
          makeRoomForReservation(accountId, requestId),
          Effect.tryPromise({
            try: () =>
              db.insert(securityEvents).values({
                id: genId("sev_"),
                accountId,
                kind: "cross_device_login",
                createdAt: nowSec,
                uaLabel: sessionMeta?.uaLabel ?? null,
                ipHash: sessionMeta?.ip ? hashIp(sessionMeta.ip) : null,
              }),
            catch: (cause) => new DatabaseError({ cause }),
          }),
        ],
        { concurrency: "unbounded", mode: "result" },
      );
      if (recorded._tag === "Success") metricSecurityEventRecorded("cross_device_login");

      yield* forkBackground(
        notifyCrossDeviceLoginByAccountId(accountId).pipe(
          Effect.timeout("10 seconds"),
          Effect.catch(() => Effect.void),
        ),
      );

      if (roomMade._tag === "Failure") return yield* Effect.fail(roomMade.failure);
      if (recorded._tag === "Failure") return yield* Effect.fail(recorded.failure);
    }).pipe(withCrossDeviceOp("approve"));

  const rejectCrossDeviceLogin = (
    requestId: string,
    secret: string,
  ): Effect.Effect<void, AuthError | CoordinationError, never> =>
    Effect.gen(function* () {
      const entry = yield* storeCall(stores.crossDeviceRequests, "get", () =>
        stores.crossDeviceRequests.get(requestId),
      );
      if (!entry) {
        return yield* Effect.fail(new AuthError({ message: "Request not found or expired" }));
      }

      if (entry.status !== "pending") {
        return yield* Effect.fail(new AuthError({ message: "Request already processed" }));
      }

      const providedHash = createHash("sha256").update(secret).digest("hex");
      if (!timingSafeEqualString(providedHash, entry.secretHash)) {
        return yield* Effect.fail(new AuthError({ message: "Invalid secret" }));
      }

      const decided = yield* storeCall(stores.crossDeviceRequests, "swap", () =>
        stores.crossDeviceRequests.swap(
          requestId,
          entry,
          { ...entry, status: "rejected" },
          ttlUntil(Temporal.Instant.fromEpochMilliseconds(entry.expiresAt)),
        ),
      );
      if (!decided) {
        return yield* Effect.fail(new AuthError({ message: "Request already processed" }));
      }
    }).pipe(withCrossDeviceOp("reject"));

  return {
    beginCrossDeviceLogin,
    getCrossDeviceLoginStatus,
    approveCrossDeviceLogin,
    rejectCrossDeviceLogin,
  };
}
