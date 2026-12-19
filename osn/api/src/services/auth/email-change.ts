import {
  accounts,
  emailChanges,
  oauthAuthorizationCodes,
  securityEvents,
  sessions,
} from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { driverErrorText, rowsChanged } from "@shared/db-utils";
import { EmailService } from "@shared/email";
import type { SecurityEventKind } from "@shared/observability/metrics";
import type { Temporal } from "@shared/temporal";
import { and, count as countFn, eq, exists, gte, lt, notExists, sql } from "drizzle-orm";
import { Effect, Schema } from "effect";

import { forkBackground } from "../../lib/background";
import { canBatch } from "../../lib/batch";
import { bound } from "../../lib/bound";
import { duration, now, toDbDate, toEpochSeconds } from "../../lib/clock";
import { UNIQUE_CONSTRAINT_ERROR } from "../../lib/unique-constraint";
import {
  metricEmailLinkSend,
  metricSecurityEventRecorded,
  metricSessionSecurityInvalidation,
  withEmailChange,
} from "../../metrics";
import type { AuthContext } from "./context";
import type { EmailLinkModule } from "./email-link";
import { AuthError, type CoordinationError, DatabaseError, ValidationError } from "./errors";
import { EmailSchema, genId, logDevLink, mailboxKey } from "./helpers";
import type { SecurityEventsModule } from "./security-events";
import { outsideFamilyOf } from "./sessions";
import type { StepUpModule } from "./step-up";
import { storeCall } from "./store-call";
import type { SessionMeta } from "./types";

/** What `POST /account/email/begin` answers the tab that began, on every branch. */
export interface EmailChangeBegun {
  readonly requestId: string;
  readonly claimSecret: string;
  /** The number the tab shows, which the reader picks on the link's page. */
  readonly pairingCode: string;
  /** Unix seconds. */
  readonly expiresAt: number;
}

/** What an email change's status poll answers. `confirmed` is not a claim: complete claims. */
export type EmailChangeStatus =
  | { readonly status: "pending"; readonly pairingCode?: string }
  | { readonly status: "confirmed" }
  | { readonly status: "expired" };

const EXPIRED = { status: "expired" } as const;

const eventIdOf = (changeId: string): string => `sev_${changeId.slice("ech_".length)}`;

const LINK_REFUSED = "Invalid or expired link";
const CHANGE_LIMIT_REACHED = "Email change limit reached (2 per 7 days)";

type OnChanged = (accountId: string) => Effect.Effect<void, never, Db>;

export function createEmailChangeModule(
  ctx: AuthContext,
  stepUp: StepUpModule,
  links: EmailLinkModule,
  securityEventsModule: SecurityEventsModule,
) {
  const {
    config,
    stores,
    otpTtl,
    serverMac,
    hashIp,
    emailChangeBeginCap,
    linkResendCap,
    registrationLinkLockoutStore,
  } = ctx;
  const { verifyStepUpForEmailChange } = stepUp;

  const EMAIL_CHANGE_LIMIT = 2;
  const EMAIL_CHANGE_WINDOW = duration({ hours: 7 * 24 });
  const linkTtlMinutes = otpTtl.total("minutes");

  const addressDigest = (address: string): string =>
    serverMac.probeKey(address.trim().toLowerCase());

  const addressTaken = (address: string): Effect.Effect<boolean, DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const rows = yield* Effect.tryPromise({
        try: () =>
          db
            .select({ email: accounts.email })
            .from(accounts)
            .where(eq(accounts.email, address))
            .limit(1),
        catch: (cause) => new DatabaseError({ cause }),
      });
      return rows.length > 0;
    });

  const changesSince = (
    accountId: string,
    windowStart: Temporal.Instant,
  ): Effect.Effect<number, DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      return yield* Effect.tryPromise({
        try: async () => {
          const [row] = await db
            .select({ count: countFn() })
            .from(emailChanges)
            .where(
              and(
                eq(emailChanges.accountId, accountId),
                gte(emailChanges.completedAt, toEpochSeconds(windowStart)),
              ),
            );
          return row?.count ?? 0;
        },
        catch: (cause) => new DatabaseError({ cause }),
      });
    });

  const sendEmailChangeLink = (
    address: string,
    url: string,
    ttlMinutes: number,
    kind: "first" | "resend",
  ): Effect.Effect<void, never, EmailService> =>
    Effect.gen(function* () {
      const strikes = yield* Effect.promise(() =>
        registrationLinkLockoutStore.status(addressDigest(address)),
      );
      const allowed =
        strikes.status === "open" &&
        (kind === "first" ||
          (yield* Effect.promise(() =>
            linkResendCap.check(`email_change:${serverMac.probeKey(mailboxKey(address))}`),
          )));
      if (!allowed) {
        metricEmailLinkSend("email_change", "capped");
        return;
      }
      const emailSvc = yield* EmailService;
      yield* emailSvc
        .send({
          template: "link-email-change",
          to: address,
          data: { url, ttlMinutes, instanceName: config.instanceName },
        })
        .pipe(
          Effect.timeout("10 seconds"),
          Effect.tap(() => Effect.sync(() => metricEmailLinkSend("email_change", "sent"))),
          Effect.catch(() => Effect.sync(() => metricEmailLinkSend("email_change", "failed"))),
        );
    }).pipe(Effect.withSpan("auth.account.email_change.link_send"));

  const beginEmailChange = (
    accountId: string,
    newEmail: string,
  ): Effect.Effect<
    EmailChangeBegun,
    AuthError | ValidationError | DatabaseError | CoordinationError,
    Db | EmailService
  > =>
    Effect.gen(function* () {
      yield* Schema.decodeUnknownEffect(EmailSchema)(newEmail).pipe(
        Effect.mapError((cause) => new ValidationError({ cause })),
      );
      const normalised = newEmail.toLowerCase();
      const { db } = yield* Db;

      const emailChangeAllowed = yield* Effect.promise(() => emailChangeBeginCap.check(accountId));
      if (!emailChangeAllowed) {
        return yield* Effect.fail(new AuthError({ message: "Too many email change attempts" }));
      }

      const currentAccount = yield* Effect.tryPromise({
        try: () =>
          db
            .select({ email: accounts.email })
            .from(accounts)
            .where(eq(accounts.id, accountId))
            .limit(1),
        catch: (cause) => new DatabaseError({ cause }),
      });
      const account = currentAccount[0];
      if (!account) {
        return yield* Effect.fail(new AuthError({ message: "Account not found" }));
      }
      if (account.email === normalised) {
        return yield* Effect.fail(new AuthError({ message: "New email matches current email" }));
      }

      const windowStart = now().subtract(EMAIL_CHANGE_WINDOW);
      if ((yield* changesSince(accountId, windowStart)) >= EMAIL_CHANGE_LIMIT) {
        return yield* Effect.fail(new AuthError({ message: CHANGE_LIMIT_REACHED }));
      }

      const taken = yield* addressTaken(normalised);
      const opened = yield* links.open("email_change", accountId, otpTtl, {
        bound: addressDigest(normalised),
      });
      yield* storeCall(stores.pendingEmailChanges, "set", () =>
        stores.pendingEmailChanges.set(
          accountId,
          {
            newEmail: normalised,
            requestId: opened.requestId,
            expiresAt: opened.expiresAt.epochMilliseconds,
          },
          otpTtl,
        ),
      );
      if (!taken) {
        yield* logDevLink("email-change", opened.url);
        yield* forkBackground(sendEmailChangeLink(normalised, opened.url, linkTtlMinutes, "first"));
      }
      return {
        requestId: opened.requestId,
        claimSecret: opened.claimSecret,
        pairingCode: opened.pairingCode,
        expiresAt: toEpochSeconds(opened.expiresAt),
      };
    }).pipe(withEmailChange("begin"));

  const emailChangeStatus = (
    accountId: string,
    requestId: string,
    claimSecret: string,
  ): Effect.Effect<EmailChangeStatus, CoordinationError> =>
    Effect.gen(function* () {
      const polled = yield* links.poll("email_change", requestId, claimSecret, accountId);
      if (polled.state === "confirmed") return { status: "confirmed" } as const;
      if (polled.state === "expired") return EXPIRED;
      return polled.pairingCode === undefined
        ? ({ status: "pending" } as const)
        : ({ status: "pending", pairingCode: polled.pairingCode } as const);
    }).pipe(Effect.withSpan("auth.account.email_change.status"));

  const resendEmailChange = (
    accountId: string,
    requestId: string,
    claimSecret: string,
  ): Effect.Effect<
    { status: "sent" | "limit" | "expired" },
    DatabaseError | CoordinationError,
    Db | EmailService
  > =>
    Effect.gen(function* () {
      const resent = yield* links.resend("email_change", requestId, claimSecret, accountId);
      if (resent.state === "expired") return EXPIRED;
      if (resent.state === "limit") return { status: "limit" } as const;
      if (resent.state === "confirmed") return { status: "sent" } as const;
      const pending = yield* storeCall(stores.pendingEmailChanges, "get", () =>
        stores.pendingEmailChanges.get(accountId),
      );
      const address = pending?.requestId === requestId ? pending.newEmail : null;
      const taken = yield* addressTaken(address ?? "");
      if (!resent.ended && address !== null && !taken && resent.bound === addressDigest(address)) {
        const minutesLeft = Math.max(1, Math.ceil(now().until(resent.expiresAt).total("minutes")));
        yield* logDevLink("email-change", resent.url);
        yield* forkBackground(sendEmailChangeLink(address, resent.url, minutesLeft, "resend"));
      }
      return { status: "sent" } as const;
    }).pipe(withEmailChange("resend"));

  const announceChange = (
    accountId: string,
    previousEmail: string,
    newEmail: string,
    onChanged: OnChanged,
  ) =>
    forkBackground(
      securityEventsModule
        .notifySecurityEventTo(previousEmail, "email_changed", "email-changed", { newEmail })
        .pipe(
          Effect.timeout("10 seconds"),
          Effect.catch(() => Effect.void),
        ),
    ).pipe(Effect.andThen(onChanged(accountId)));

  const commitEmailChange = (
    accountId: string,
    previousEmail: string,
    newEmail: string,
    currentSessionHash: string,
    at: Temporal.Instant,
    windowStart: Temporal.Instant,
    changeId: string,
    eventMeta: SessionMeta | undefined,
    onChanged: OnChanged,
  ): Effect.Effect<{ email: string }, AuthError | DatabaseError, Db | EmailService> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const nowSec = toEpochSeconds(at);
      const recentChanges = sql`(${db
        .select({ n: countFn() })
        .from(emailChanges)
        .where(
          and(
            eq(emailChanges.accountId, accountId),
            gte(emailChanges.completedAt, toEpochSeconds(windowStart)),
          ),
        )})`;
      const ownChangeRecorded = exists(
        db
          .select({ one: sql`1` })
          .from(emailChanges)
          .where(eq(emailChanges.id, changeId)),
      );
      const otherSessions = and(
        eq(sessions.accountId, accountId),
        outsideFamilyOf(db, sessions.familyId, currentSessionHash),
      );
      const swap = db
        .update(accounts)
        .set({ email: newEmail, updatedAt: toDbDate(at) })
        .where(
          and(
            eq(accounts.id, accountId),
            eq(accounts.email, previousEmail),
            lt(recentChanges, EMAIL_CHANGE_LIMIT),
          ),
        );
      const record = db.insert(emailChanges).select(
        db
          .select({
            id: bound(changeId, emailChanges.id),
            accountId: bound(accountId, emailChanges.accountId),
            previousEmail: bound(previousEmail, emailChanges.previousEmail),
            newEmail: bound(newEmail, emailChanges.newEmail),
            completedAt: bound(nowSec, emailChanges.completedAt),
          })
          .from(accounts)
          .where(
            and(
              eq(accounts.id, accountId),
              eq(accounts.email, newEmail),
              lt(recentChanges, EMAIL_CHANGE_LIMIT),
            ),
          ),
      );
      const wipe = db.delete(sessions).where(and(otherSessions, ownChangeRecorded));
      const dropCodes = db
        .delete(oauthAuthorizationCodes)
        .where(and(eq(oauthAuthorizationCodes.accountId, accountId), ownChangeRecorded));
      const event = db.insert(securityEvents).select(
        db
          .select({
            id: bound(eventIdOf(changeId), securityEvents.id),
            accountId: bound(accountId, securityEvents.accountId),
            kind: bound("email_changed" satisfies SecurityEventKind, securityEvents.kind),
            createdAt: bound(nowSec, securityEvents.createdAt),
            ipHash: bound(eventMeta?.ip ? hashIp(eventMeta.ip) : null, securityEvents.ipHash),
            uaLabel: bound(eventMeta?.uaLabel ?? null, securityEvents.uaLabel),
          })
          .from(emailChanges)
          .where(eq(emailChanges.id, changeId)),
      );
      const announceIfRecorded = recordOfChange(accountId, changeId).pipe(
        Effect.flatMap((recorded) =>
          recorded
            ? announceChange(accountId, recorded.previousEmail, newEmail, onChanged)
            : Effect.void,
        ),
        Effect.ignore,
      );

      const changed = yield* Effect.tryPromise({
        try: async () => {
          try {
            const [, recorded] = canBatch(db)
              ? await db.batch([swap, record, wipe, dropCodes, event])
              : ([await swap, await record, await wipe, await dropCodes, await event] as const);
            if (rowsChanged(recorded) !== 1)
              return { ok: false as const, reason: "capped" as const };
            return { ok: true as const, email: newEmail };
          } catch (e) {
            const msg = driverErrorText(e);
            if (UNIQUE_CONSTRAINT_ERROR.test(msg)) {
              return { ok: false as const, reason: "conflict" as const };
            }
            throw e;
          }
        },
        catch: (cause) => new DatabaseError({ cause }),
      }).pipe(Effect.tapError(() => announceIfRecorded));

      if (!changed.ok) {
        return yield* answerRecordedOr(
          changed.reason === "capped"
            ? new AuthError({ message: CHANGE_LIMIT_REACHED })
            : new AuthError({ message: LINK_REFUSED, metricResult: "conflict" }),
          accountId,
          newEmail,
          changeId,
          eventMeta,
          onChanged,
        );
      }

      metricSessionSecurityInvalidation("email_change");
      metricSecurityEventRecorded("email_changed");
      yield* announceChange(accountId, previousEmail, newEmail, onChanged);
      return { email: changed.email };
    });

  const recordedChange = (
    accountId: string,
    newEmail: string,
    changeId: string,
    eventMeta?: SessionMeta,
  ): Effect.Effect<{ email: string }, DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const eventId = eventIdOf(changeId);
      yield* Effect.tryPromise({
        try: () =>
          db.insert(securityEvents).select(
            db
              .select({
                id: bound(eventId, securityEvents.id),
                accountId: bound(accountId, securityEvents.accountId),
                kind: bound("email_changed" satisfies SecurityEventKind, securityEvents.kind),
                createdAt: emailChanges.completedAt,
                ipHash: bound(eventMeta?.ip ? hashIp(eventMeta.ip) : null, securityEvents.ipHash),
                uaLabel: bound(eventMeta?.uaLabel ?? null, securityEvents.uaLabel),
              })
              .from(emailChanges)
              .where(
                and(
                  eq(emailChanges.id, changeId),
                  notExists(
                    db
                      .select({ one: sql`1` })
                      .from(securityEvents)
                      .where(eq(securityEvents.id, eventId)),
                  ),
                ),
              ),
          ),
        catch: (cause) => new DatabaseError({ cause }),
      });
      return { email: newEmail };
    });

  const recordOfChange = (
    accountId: string,
    changeId: string,
  ): Effect.Effect<{ previousEmail: string } | undefined, DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const rows = yield* Effect.tryPromise({
        try: () =>
          db
            .select({ previousEmail: emailChanges.previousEmail })
            .from(emailChanges)
            .where(and(eq(emailChanges.id, changeId), eq(emailChanges.accountId, accountId)))
            .limit(1),
        catch: (cause) => new DatabaseError({ cause }),
      });
      return rows[0];
    });

  const answerRecordedOr = (
    refusal: AuthError,
    accountId: string,
    newEmail: string,
    changeId: string,
    eventMeta: SessionMeta | undefined,
    onChanged: OnChanged,
  ): Effect.Effect<{ email: string }, AuthError | DatabaseError, Db | EmailService> =>
    Effect.gen(function* () {
      const recorded = yield* recordOfChange(accountId, changeId);
      if (!recorded) return yield* Effect.fail(refusal);
      yield* announceChange(accountId, recorded.previousEmail, newEmail, onChanged);
      return yield* recordedChange(accountId, newEmail, changeId, eventMeta);
    });

  const completeEmailChange = (
    accountId: string,
    profileId: string,
    requestId: string,
    claimSecret: string,
    stepUpToken: string,
    currentSessionHash: string,
    eventMeta?: SessionMeta,
    onChanged: OnChanged = () => Effect.void,
  ): Effect.Effect<
    { email: string },
    AuthError | DatabaseError | CoordinationError,
    Db | EmailService
  > =>
    Effect.gen(function* () {
      const polled = yield* links.poll("email_change", requestId, claimSecret, accountId);
      if (polled.state !== "confirmed") {
        return yield* Effect.fail(new AuthError({ message: LINK_REFUSED }));
      }
      const entry = polled.entry;
      const pending = yield* storeCall(stores.pendingEmailChanges, "get", () =>
        stores.pendingEmailChanges.get(accountId),
      );
      if (
        !pending ||
        pending.requestId !== requestId ||
        entry.bound !== addressDigest(pending.newEmail)
      ) {
        return yield* Effect.fail(new AuthError({ message: LINK_REFUSED }));
      }

      yield* verifyStepUpForEmailChange(accountId, stepUpToken);

      const claimed = yield* links.claim(requestId, entry, {
        accountId,
        profileId,
        eventId: genId("ech_"),
      });
      if (!claimed) {
        return yield* Effect.fail(new AuthError({ message: LINK_REFUSED }));
      }
      const dropPending = Effect.gen(function* () {
        yield* forkBackground(
          storeCall(stores.pendingEmailChanges, "delete", () =>
            stores.pendingEmailChanges.delete(accountId, pending),
          ).pipe(Effect.ignore),
        );
      });

      const done = yield* Effect.gen(function* () {
        const changeId = claimed.claim.eventId;
        if (claimed.claim.accountId !== accountId || changeId === undefined) {
          return yield* Effect.fail(new AuthError({ message: LINK_REFUSED }));
        }
        const result = (yield* recordOfChange(accountId, changeId))
          ? yield* onChanged(accountId).pipe(
              Effect.andThen(recordedChange(accountId, pending.newEmail, changeId, eventMeta)),
            )
          : yield* finishChange(
              accountId,
              pending.newEmail,
              currentSessionHash,
              changeId,
              eventMeta,
              onChanged,
            );
        if (!(yield* links.spend(requestId, claimed))) return null;
        return result;
      }).pipe(
        Effect.tapError((e) =>
          e._tag === "AuthError"
            ? links.spend(requestId, claimed).pipe(Effect.ignore, Effect.andThen(dropPending))
            : links.letGo(requestId, claimed).pipe(Effect.ignore),
        ),
      );
      if (done === null) {
        return yield* Effect.fail(new AuthError({ message: LINK_REFUSED }));
      }
      yield* dropPending;
      return done;
    }).pipe(withEmailChange("complete"));

  const finishChange = (
    accountId: string,
    newEmail: string,
    currentSessionHash: string,
    changeId: string,
    eventMeta: SessionMeta | undefined,
    onChanged: OnChanged,
  ): Effect.Effect<{ email: string }, AuthError | DatabaseError, Db | EmailService> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const at = now();
      const windowStart = at.subtract(EMAIL_CHANGE_WINDOW);
      const rows = yield* Effect.tryPromise({
        try: () =>
          db
            .select({ email: accounts.email })
            .from(accounts)
            .where(eq(accounts.id, accountId))
            .limit(1),
        catch: (cause) => new DatabaseError({ cause }),
      });
      const current = rows[0];
      if (!current) {
        return yield* Effect.fail(new AuthError({ message: "Account not found" }));
      }
      if ((yield* changesSince(accountId, windowStart)) >= EMAIL_CHANGE_LIMIT) {
        return yield* answerRecordedOr(
          new AuthError({ message: CHANGE_LIMIT_REACHED }),
          accountId,
          newEmail,
          changeId,
          eventMeta,
          onChanged,
        );
      }
      return yield* commitEmailChange(
        accountId,
        current.email,
        newEmail,
        currentSessionHash,
        at,
        windowStart,
        changeId,
        eventMeta,
        onChanged,
      );
    });

  return {
    beginEmailChange,
    emailChangeStatus,
    resendEmailChange,
    completeEmailChange,
  };
}
