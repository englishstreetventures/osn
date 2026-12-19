import {
  accounts,
  oauthAuthorizationCodes,
  passkeys,
  recoveryCodes,
  securityEvents,
  sessions,
  totpCredentials,
} from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { timingSafeEqualString } from "@shared/crypto/timing-safe";
import { commitBatch, jsonEachIn, rowsChanged } from "@shared/db-utils";
import { EmailService } from "@shared/email";
import { and, eq, exists, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { Effect } from "effect";

import { forkBackground } from "../../lib/background";
import { canBatch } from "../../lib/batch";
import { bound as boundParam } from "../../lib/bound";
import { duration, now, toEpochSeconds } from "../../lib/clock";
import {
  metricEmailLinkSend,
  metricRecoveryCooldown,
  metricRecoveryDisown,
  metricRecoveryEmailBegin,
  metricSecurityEventRecorded,
  metricSessionSecurityInvalidation,
  withAuthLogin,
  withAuthRecovery,
} from "../../metrics";
import {
  RECOVERY_COOLDOWN,
  RECOVERY_DISOWN_SECRET_BYTES,
  RECOVERY_DISOWN_TTL,
  RECOVERY_LINK_TTL,
} from "./constants";
import type { AuthContext } from "./context";
import type { EmailLinkModule } from "./email-link";
import { AuthError, type CoordinationError, DatabaseError } from "./errors";
import {
  frontendOrigin,
  genDisownToken,
  genId,
  hashSessionToken,
  logDevLink,
  looksLikeEmail,
  normaliseIdentifier,
  parseDisownToken,
} from "./helpers";
import type { ProfilesModule } from "./profiles";
import type { SecurityEventsModule } from "./security-events";
import { storeCall } from "./store-call";
import type { EmailLinkChallenge } from "./stores";
import type { TokensModule } from "./tokens";
import type { TotpModule } from "./totp";
import type {
  ProfileWithEmail,
  PublicProfile,
  RecoveryFactorAmr,
  SessionMeta,
  TokenSet,
} from "./types";
import { toPublicProfile } from "./types";

const GENERIC_FAILURE = "Invalid or expired code";

/** What email recovery's begin answers, on every branch: the request the tab that began holds. */
export interface RecoveryEmailBegun {
  readonly requestId: string;
  /** Kept by the tab that began; whoever holds it receives the restricted session. */
  readonly claimSecret: string;
  /** Shown by the tab that began; the link's confirm step asks for it. */
  readonly pairingCode: string;
  /** Unix seconds. */
  readonly expiresAt: number;
}

/** What an email-recovery status poll answers. */
export type RecoveryEmailStatus =
  | {
      readonly status: "pending";
      /** The number the waiting screen shows, for a tab that has lost it. */
      readonly pairingCode?: string;
    }
  | { readonly status: "expired" }
  | {
      readonly status: "complete";
      readonly session: TokenSet;
      readonly profile: PublicProfile;
    };

/** What `POST /recovery/disown` answers, on every branch. */
export interface RecoveryDisownAccepted {
  readonly status: "accepted";
}

const EXPIRED = { status: "expired" } as const;

export function createRecoveryFactorsModule(
  ctx: AuthContext,
  profiles: ProfilesModule,
  tokens: TokensModule,
  totp: TotpModule,
  securityEventsModule: SecurityEventsModule,
  links: EmailLinkModule,
) {
  const {
    config,
    stores,
    hashIp,
    serverMac,
    recoveryLinkAddressCap,
    recoveryResendCap,
    recoveryLinkCeiling,
    recoveryOtpLockoutStore,
  } = ctx;
  const { resolveIdentifier, findDefaultProfile } = profiles;
  const { issueRecoverySession } = tokens;
  const { checkTotpCode, burnTotpCheckCost } = totp;

  const linkTtlMinutes = RECOVERY_LINK_TTL.total("minutes");

  const disownUrl = (token: string): string =>
    `${frontendOrigin(config)}/recovery/disown#token=${encodeURIComponent(token)}`;

  const addressDigest = (address: string): string =>
    serverMac.probeKey(address.trim().toLowerCase());

  const sendRecoveryLink = (
    accountId: string,
    address: string,
    url: string,
    ttlMinutes: number,
    kind: "first" | "resend",
    sessionMeta?: SessionMeta,
  ): Effect.Effect<void, never, EmailService> =>
    Effect.gen(function* () {
      const lockout = yield* Effect.promise(() => recoveryOtpLockoutStore.status(accountId));
      const sendKey = serverMac.recoverySendKey(accountId, sessionMeta?.ip ?? "");
      const allowed =
        lockout.status === "open" &&
        (yield* Effect.promise(() => recoveryLinkAddressCap.check(sendKey))) &&
        (kind === "first" || (yield* Effect.promise(() => recoveryResendCap.check(accountId)))) &&
        (yield* Effect.promise(() => recoveryLinkCeiling.check(serverMac.probeKey(accountId))));
      if (!allowed) {
        metricEmailLinkSend("recovery", "capped");
        return;
      }
      const emailSvc = yield* EmailService;
      yield* emailSvc
        .send({
          template: "link-recovery",
          to: address,
          data: {
            url,
            ttlMinutes,
            instanceName: config.instanceName,
            device: sessionMeta?.uaLabel ?? null,
          },
        })
        .pipe(
          Effect.timeout("10 seconds"),
          Effect.tap(() => Effect.sync(() => metricEmailLinkSend("recovery", "sent"))),
          Effect.catch(() => Effect.sync(() => metricEmailLinkSend("recovery", "failed"))),
        );
    }).pipe(Effect.withSpan("auth.recovery.link_send"));

  const beginEmailRecovery = (
    identifier: string,
    sessionMeta?: SessionMeta,
  ): Effect.Effect<
    RecoveryEmailBegun,
    AuthError | DatabaseError | CoordinationError,
    Db | EmailService
  > =>
    Effect.gen(function* () {
      const normalised = normaliseIdentifier(identifier);
      if (!looksLikeEmail(normalised)) {
        return yield* Effect.fail(
          new AuthError({ message: "Enter the email address on the account" }),
        );
      }

      const profile = yield* resolveIdentifier(identifier);
      const bound = addressDigest(normalised);
      const opened = yield* links.open(
        "recovery",
        profile ? profile.accountId : bound,
        RECOVERY_LINK_TTL,
        { bound },
      );
      const answer: RecoveryEmailBegun = {
        requestId: opened.requestId,
        claimSecret: opened.claimSecret,
        pairingCode: opened.pairingCode,
        expiresAt: toEpochSeconds(opened.expiresAt),
      };
      if (!profile) {
        metricRecoveryEmailBegin("unknown_identifier");
        return answer;
      }

      yield* logDevLink("recovery", opened.url);
      yield* forkBackground(
        sendRecoveryLink(
          profile.accountId,
          profile.email,
          opened.url,
          linkTtlMinutes,
          "first",
          sessionMeta,
        ),
      );
      metricRecoveryEmailBegin("resolved");
      return answer;
    }).pipe(withAuthRecovery("email_begin"));

  const resendEmailRecovery = (
    requestId: string,
    claimSecret: string,
    sessionMeta?: SessionMeta,
  ): Effect.Effect<
    { status: "sent" | "limit" | "expired" },
    DatabaseError | CoordinationError,
    Db | EmailService
  > =>
    Effect.gen(function* () {
      const resent = yield* links.resend("recovery", requestId, claimSecret);
      if (resent.state === "expired") return EXPIRED;
      if (resent.state === "limit") return { status: "limit" } as const;
      if (resent.state === "confirmed") return { status: "sent" } as const;
      const profile = yield* findDefaultProfile(resent.subject);
      if (!resent.ended && profile && resent.bound === addressDigest(profile.email)) {
        const minutesLeft = Math.max(1, Math.ceil(now().until(resent.expiresAt).total("minutes")));
        yield* logDevLink("recovery", resent.url);
        yield* forkBackground(
          sendRecoveryLink(
            profile.accountId,
            profile.email,
            resent.url,
            minutesLeft,
            "resend",
            sessionMeta,
          ),
        );
      }
      return { status: "sent" } as const;
    }).pipe(withAuthRecovery("email_resend"));

  const finishEmailRecovery = (
    requestId: string,
    link: EmailLinkChallenge,
    sessionMeta?: SessionMeta,
  ): Effect.Effect<
    RecoveryEmailStatus,
    AuthError | DatabaseError | CoordinationError,
    Db | EmailService
  > =>
    Effect.gen(function* () {
      const profile = yield* findDefaultProfile(link.subject);
      if (!profile || link.bound !== addressDigest(profile.email)) {
        return yield* Effect.fail(new AuthError({ message: GENERIC_FAILURE }));
      }
      const claimed = yield* links.claim(requestId, link, {
        accountId: profile.accountId,
        profileId: profile.id,
        eventId: genId("sev_"),
      });
      if (!claimed) return EXPIRED;
      const { claim } = claimed;

      const done = yield* Effect.gen(function* () {
        if (claim.profileId !== profile.id || claim.eventId === undefined) {
          return yield* Effect.fail(new AuthError({ message: GENERIC_FAILURE }));
        }
        const finished = yield* completeRecoveryFactor(profile, "otp", sessionMeta, claim.eventId);
        if (!(yield* links.spend(requestId, claimed))) return null;
        return finished;
      }).pipe(
        Effect.tapError((e) =>
          (e._tag === "AuthError"
            ? links.spend(requestId, claimed)
            : links.letGo(requestId, claimed)
          ).pipe(Effect.ignore),
        ),
      );
      if (!done) return EXPIRED;
      return { status: "complete", session: done.session, profile: done.profile } as const;
    }).pipe(withAuthRecovery("email_complete"), withAuthLogin("email_recovery"));

  const emailRecoveryStatus = (
    requestId: string,
    claimSecret: string,
    sessionMeta?: SessionMeta,
  ): Effect.Effect<RecoveryEmailStatus, DatabaseError | CoordinationError, Db | EmailService> =>
    Effect.gen(function* () {
      const polled = yield* links.poll("recovery", requestId, claimSecret);
      if (polled.state === "pending") {
        return polled.pairingCode === undefined
          ? ({ status: "pending" } as const)
          : ({ status: "pending", pairingCode: polled.pairingCode } as const);
      }
      if (polled.state === "expired") return EXPIRED;
      return yield* finishEmailRecovery(requestId, polled.entry, sessionMeta).pipe(
        Effect.catchTag("AuthError", () => Effect.succeed(EXPIRED)),
      );
    }).pipe(Effect.withSpan("auth.recovery.email_status"));

  const completeRecoveryFactor = (
    profile: ProfileWithEmail,
    amr: RecoveryFactorAmr,
    sessionMeta?: SessionMeta,
    eventId?: string,
  ): Effect.Effect<
    { session: TokenSet; profile: PublicProfile },
    AuthError | DatabaseError | CoordinationError,
    Db | EmailService
  > =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const at = now();
      const nowSec = toEpochSeconds(at);
      const cooldownCutoff = toEpochSeconds(at.subtract(RECOVERY_COOLDOWN));
      let recoveredAt = nowSec;
      const claimEventId = eventId ?? genId("sev_");
      const ipHash = sessionMeta?.ip ? hashIp(sessionMeta.ip) : null;
      const uaLabel = sessionMeta?.uaLabel ?? null;

      const claimAccount = () =>
        db
          .update(accounts)
          .set({ lastRecoveredAt: nowSec })
          .where(
            and(
              eq(accounts.id, profile.accountId),
              or(isNull(accounts.lastRecoveredAt), lte(accounts.lastRecoveredAt, cooldownCutoff)),
            ),
          );

      const claimedCount = yield* Effect.tryPromise({
        try: async () => {
          if (canBatch(db)) {
            const recordEvent = db.insert(securityEvents).select(
              db
                .select({
                  id: boundParam(claimEventId, securityEvents.id),
                  accountId: boundParam(profile.accountId, securityEvents.accountId),
                  kind: boundParam("account_recovered" as const, securityEvents.kind),
                  createdAt: boundParam(nowSec, securityEvents.createdAt),
                  acknowledgedAt: boundParam(null, securityEvents.acknowledgedAt),
                  ipHash: boundParam(ipHash, securityEvents.ipHash),
                  uaLabel: boundParam(uaLabel, securityEvents.uaLabel),
                })
                .from(accounts)
                .where(and(eq(accounts.id, profile.accountId), sql`changes() = 1`)),
            );
            const wipeSessions = db.delete(sessions).where(
              and(
                eq(sessions.accountId, profile.accountId),
                sql`changes() = 1`,
                exists(
                  db
                    .select({ one: sql`1` })
                    .from(securityEvents)
                    .where(
                      and(
                        eq(securityEvents.id, claimEventId),
                        eq(securityEvents.accountId, profile.accountId),
                        eq(securityEvents.kind, "account_recovered"),
                      ),
                    ),
                ),
              ),
            );
            const [claimed] = await db.batch([claimAccount(), recordEvent, wipeSessions]);
            return rowsChanged(claimed);
          }

          const claimed = await claimAccount();
          const changed = rowsChanged(claimed);
          if (changed === 0) return 0;

          let eventInserted = false;
          try {
            await db.insert(securityEvents).values({
              id: claimEventId,
              accountId: profile.accountId,
              kind: "account_recovered",
              createdAt: nowSec,
              acknowledgedAt: null,
              ipHash,
              uaLabel,
            });
            eventInserted = true;
            await db.delete(sessions).where(eq(sessions.accountId, profile.accountId));
            return changed;
          } catch (error) {
            if (eventInserted) {
              await db
                .delete(securityEvents)
                .where(eq(securityEvents.id, claimEventId))
                .catch(() => undefined);
            }
            await db
              .update(accounts)
              .set({ lastRecoveredAt: profile.lastRecoveredAt })
              .where(and(eq(accounts.id, profile.accountId), eq(accounts.lastRecoveredAt, nowSec)))
              .catch(() => undefined);
            throw error;
          }
        },
        catch: (cause) => new DatabaseError({ cause }),
      });

      if (claimedCount === 0) {
        if (eventId === undefined) {
          metricRecoveryCooldown("second_recovery_refused");
          return yield* Effect.fail(new AuthError({ message: GENERIC_FAILURE }));
        }
        const rows = yield* Effect.tryPromise({
          try: () =>
            db
              .select({ createdAt: securityEvents.createdAt })
              .from(securityEvents)
              .innerJoin(accounts, eq(accounts.id, securityEvents.accountId))
              .where(
                and(
                  eq(securityEvents.id, eventId),
                  eq(securityEvents.accountId, profile.accountId),
                  eq(securityEvents.kind, "account_recovered"),
                  eq(accounts.lastRecoveredAt, securityEvents.createdAt),
                ),
              )
              .limit(1),
          catch: (cause) => new DatabaseError({ cause }),
        });
        const ownAt = rows[0]?.createdAt ?? null;
        if (ownAt === null) {
          metricRecoveryCooldown("second_recovery_refused");
          return yield* Effect.fail(new AuthError({ message: GENERIC_FAILURE }));
        }
        recoveredAt = ownAt;
      } else {
        metricSessionSecurityInvalidation("account_recovered");
        metricSecurityEventRecorded("account_recovered");
      }

      const disown = genDisownToken(RECOVERY_DISOWN_SECRET_BYTES);
      yield* storeCall(stores.recoveryDisownTokens, "set", () =>
        stores.recoveryDisownTokens.set(
          disown.lookupId,
          {
            secretHash: hashSessionToken(disown.secret),
            accountId: profile.accountId,
            recoveredAt,
            expiresAt: now().add(RECOVERY_DISOWN_TTL).epochMilliseconds,
          },
          RECOVERY_DISOWN_TTL,
        ),
      );

      yield* forkBackground(
        securityEventsModule
          .notifySecurityEventByAccountId(profile.accountId, "account_recovered", "recovery-used", {
            disownUrl: disownUrl(disown.token),
          })
          .pipe(
            Effect.timeout("10 seconds"),
            Effect.catch(() => Effect.void),
          ),
      );

      const session = yield* issueRecoverySession(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
        amr,
        sessionMeta,
      );

      return { session, profile: toPublicProfile(profile, profile.email) };
    });

  const completeTotpRecovery = (
    identifier: string,
    code: string,
    sessionMeta?: SessionMeta,
  ): Effect.Effect<
    { session: TokenSet; profile: PublicProfile },
    AuthError | DatabaseError | CoordinationError,
    Db | EmailService
  > =>
    Effect.gen(function* () {
      const normalised = normaliseIdentifier(identifier);
      const profile = yield* resolveIdentifier(identifier);

      if (!profile) {
        yield* burnTotpCheckCost(code, serverMac.probeKey(normalised));
        return yield* Effect.fail(new AuthError({ message: GENERIC_FAILURE }));
      }

      yield* checkTotpCode(profile.accountId, code, "recovery");
      return yield* completeRecoveryFactor(profile, "totp", sessionMeta);
    }).pipe(withAuthRecovery("totp_complete"), withAuthLogin("totp_recovery"));

  const DISOWN_ACCEPTED: RecoveryDisownAccepted = { status: "accepted" };

  const disownRecovery = (
    token: string,
    onRevoked?: (accountId: string) => Effect.Effect<void, never, Db>,
  ): Effect.Effect<RecoveryDisownAccepted, DatabaseError, Db> =>
    Effect.gen(function* () {
      const parsed = parseDisownToken(token);
      const lookupId = parsed?.lookupId ?? genId("rdt_");

      const entry = yield* storeCall(stores.recoveryDisownTokens, "get", () =>
        stores.recoveryDisownTokens.get(lookupId),
      ).pipe(Effect.catch(() => Effect.succeed(undefined)));

      const usable =
        parsed !== null &&
        entry !== undefined &&
        entry !== null &&
        now().epochMilliseconds <= entry.expiresAt &&
        timingSafeEqualString(entry.secretHash, hashSessionToken(parsed.secret));

      if (!usable) {
        yield* burnDisownProbeRead();
        metricRecoveryDisown(entry === undefined ? "store_error" : "invalid");
        return DISOWN_ACCEPTED;
      }

      const claimed = yield* storeCall(stores.recoveryDisownTokens, "consume", () =>
        stores.recoveryDisownTokens.consume(lookupId),
      ).pipe(Effect.catch(() => Effect.succeed(null)));
      if (claimed !== true) {
        metricRecoveryDisown(claimed === false ? "invalid" : "store_error");
        return DISOWN_ACCEPTED;
      }

      const outcome = yield* revokeDisownedRecovery(entry.accountId, entry.recoveredAt).pipe(
        Effect.tapError(() =>
          Effect.gen(function* () {
            metricRecoveryDisown("revoke_failed");
            yield* storeCall(stores.recoveryDisownTokens, "set", () =>
              stores.recoveryDisownTokens.set(
                lookupId,
                entry,
                duration({
                  milliseconds: Math.max(0, entry.expiresAt - now().epochMilliseconds),
                }),
              ),
            ).pipe(Effect.catch(() => Effect.void));
          }),
        ),
      );
      metricRecoveryDisown(outcome);
      if (onRevoked) {
        yield* onRevoked(entry.accountId);
      }
      return DISOWN_ACCEPTED;
    }).pipe(withAuthRecovery("disown"));

  const burnDisownProbeRead = (): Effect.Effect<void> =>
    storeCall(stores.recoveryDisownTokens, "get", () =>
      stores.recoveryDisownTokens.get(genId("rdt_")),
    ).pipe(
      Effect.catch(() => Effect.void),
      Effect.asVoid,
    );

  const revokeDisownedRecovery = (
    accountId: string,
    recoveredAt: number,
  ): Effect.Effect<"accepted" | "kept_last_passkey", DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const nowSec = toEpochSeconds(now());

      const laterEventMin = sql`(select min(${securityEvents.createdAt}) from ${securityEvents} where ${securityEvents.accountId} = ${accountId} and ${securityEvents.kind} in ('account_recovered', 'recovery_code_consume') and ${securityEvents.createdAt} > ${recoveredAt})`;
      const laterAccountAtSql = sql`(select case when ${accounts.lastRecoveredAt} > ${recoveredAt} then ${accounts.lastRecoveredAt} end from ${accounts} where ${accounts.id} = ${accountId})`;

      const joined = yield* Effect.tryPromise({
        try: () =>
          db
            .select({
              lastRecoveredAt: accounts.lastRecoveredAt,
              laterEventAt: sql<number | null>`${laterEventMin}`,
              passkeyId: passkeys.id,
              passkeyCreatedAt: passkeys.createdAt,
              passkeyProvenanceAmr: passkeys.provenanceAmr,
            })
            .from(accounts)
            .leftJoin(passkeys, eq(passkeys.accountId, accounts.id))
            .where(eq(accounts.id, accountId)),
        catch: (cause) => new DatabaseError({ cause }),
      });

      const current = joined[0]?.lastRecoveredAt ?? null;
      const laterAccountAt = current !== null && current > recoveredAt ? current : null;
      const laterEventRaw = joined[0]?.laterEventAt ?? null;
      const laterEventAt = laterEventRaw !== null ? Number(laterEventRaw) : null;
      const laterRecovery =
        laterAccountAt !== null && laterEventAt !== null
          ? Math.min(laterAccountAt, laterEventAt)
          : (laterAccountAt ?? laterEventAt);

      const accountPasskeys = joined
        .filter(
          (row): row is typeof row & { passkeyId: string; passkeyCreatedAt: Date } =>
            row.passkeyId !== null && row.passkeyCreatedAt !== null,
        )
        .map((row) => ({
          id: row.passkeyId,
          createdAt: row.passkeyCreatedAt,
          provenanceAmr: row.passkeyProvenanceAmr,
        }));

      const revocable = accountPasskeys.filter((row) => {
        const createdAtSec = Math.floor(row.createdAt.getTime() / 1000);
        if (createdAtSec < recoveredAt) return false;
        if (laterRecovery !== null && createdAtSec >= laterRecovery) return false;
        return (
          row.provenanceAmr === "recovery" ||
          row.provenanceAmr === "otp" ||
          row.provenanceAmr === "totp"
        );
      });
      const keepsOne = accountPasskeys.length > revocable.length;

      const securityEventRow: typeof securityEvents.$inferInsert = {
        id: genId("sev_"),
        accountId,
        kind: "recovery_disowned",
        createdAt: nowSec,
        acknowledgedAt: null,
        ipHash: null,
        uaLabel: null,
      };

      const statements: BatchItem<"sqlite">[] = [];
      if (revocable.length > 0 && keepsOne) {
        statements.push(
          db
            .delete(passkeys)
            .where(
              and(
                eq(passkeys.accountId, accountId),
                inArray(passkeys.id, jsonEachIn(revocable.map((row) => row.id))),
                sql`(${laterEventMin} is null or ${passkeys.createdAt} < ${laterEventMin})`,
                sql`(${laterAccountAtSql} is null or ${passkeys.createdAt} < ${laterAccountAtSql})`,
                sql`(select count(*) from ${passkeys} where ${passkeys.accountId} = ${accountId}) > ${revocable.length}`,
              ),
            ),
        );
      }
      const recoveryCodeWindow = and(
        eq(recoveryCodes.accountId, accountId),
        gte(recoveryCodes.createdAt, recoveredAt),
        sql`(${laterEventMin} is null or ${recoveryCodes.createdAt} < ${laterEventMin})`,
        sql`(${laterAccountAtSql} is null or ${recoveryCodes.createdAt} < ${laterAccountAtSql})`,
      );
      const totpWindow = and(
        eq(totpCredentials.accountId, accountId),
        gte(totpCredentials.createdAt, recoveredAt),
        sql`(${laterEventMin} is null or ${totpCredentials.createdAt} < ${laterEventMin})`,
        sql`(${laterAccountAtSql} is null or ${totpCredentials.createdAt} < ${laterAccountAtSql})`,
      );

      statements.push(
        db.delete(sessions).where(eq(sessions.accountId, accountId)),
        db.delete(oauthAuthorizationCodes).where(eq(oauthAuthorizationCodes.accountId, accountId)),
        db.delete(recoveryCodes).where(recoveryCodeWindow),
        db.delete(totpCredentials).where(totpWindow),
        db.insert(securityEvents).values(securityEventRow),
        db
          .update(accounts)
          .set({ lastRecoveredAt: null })
          .where(and(eq(accounts.id, accountId), eq(accounts.lastRecoveredAt, recoveredAt))),
      );

      yield* Effect.tryPromise({
        try: () => commitBatch(db, statements),
        catch: (cause) => new DatabaseError({ cause }),
      });

      yield* storeCall(stores.pendingTotpEnrollments, "delete", () =>
        stores.pendingTotpEnrollments.delete(accountId),
      ).pipe(Effect.catch(() => Effect.void));

      metricSessionSecurityInvalidation("recovery_disowned");
      metricSecurityEventRecorded("recovery_disowned");
      return revocable.length > 0 && !keepsOne ? "kept_last_passkey" : "accepted";
    });

  return {
    beginEmailRecovery,
    emailRecoveryStatus,
    resendEmailRecovery,
    completeTotpRecovery,
    disownRecovery,
  };
}
