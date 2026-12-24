import { accounts, securityEvents } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { type EmailTemplateData, EmailService, type SendEmailInput } from "@shared/email";
import type { SecurityEventKind } from "@shared/observability/metrics";
import type { Temporal } from "@shared/temporal";
import { and, desc, eq, gt, isNull, lte, ne, or } from "drizzle-orm";
import { Effect } from "effect";

import { canBatch } from "../../lib/batch";
import { fromEpochSeconds, now, toEpochSeconds } from "../../lib/clock";
import {
  metricSecurityEventAcknowledged,
  metricSecurityEventNotified,
  metricSecurityEventNotifyDuration,
} from "../../metrics";
import { EMAIL_CHANGE_ACK_HOLD } from "./constants";
import type { AuthContext } from "./context";
import { AuthError, DatabaseError, EmailChangeHeldError } from "./errors";
import type { StepUpModule } from "./step-up";
import type { SecurityEventSummary } from "./types";

type SecurityNoticeTemplate =
  | "account-deletion-scheduled"
  | "account-deletion-cancelled"
  | "passkey-added"
  | "passkey-removed"
  | "totp-enrolled"
  | "totp-disabled"
  | "cross-device-login"
  | "recovery-used"
  | "email-changed";

export function createSecurityEventsModule(ctx: AuthContext, stepUp: StepUpModule) {
  const { config, recoveryGenerateAllowedAmr } = ctx;
  const { verifyStepUpToken } = stepUp;

  const outsideHold = (at: Temporal.Instant) =>
    or(
      ne(securityEvents.kind, "email_changed"),
      lte(securityEvents.createdAt, toEpochSeconds(at.subtract(EMAIL_CHANGE_ACK_HOLD))),
    );

  const listUnacknowledgedSecurityEvents = (
    accountId: string,
  ): Effect.Effect<{ events: SecurityEventSummary[] }, DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const at = now();
      const projection = {
        id: securityEvents.id,
        kind: securityEvents.kind,
        createdAt: securityEvents.createdAt,
        uaLabel: securityEvents.uaLabel,
        ipHash: securityEvents.ipHash,
      };
      const unacknowledged = and(
        eq(securityEvents.accountId, accountId),
        isNull(securityEvents.acknowledgedAt),
      );
      const newest = db
        .select(projection)
        .from(securityEvents)
        .where(unacknowledged)
        .orderBy(desc(securityEvents.createdAt))
        .limit(50);
      const held = db
        .select(projection)
        .from(securityEvents)
        .where(
          and(
            unacknowledged,
            eq(securityEvents.kind, "email_changed"),
            gt(securityEvents.createdAt, toEpochSeconds(at.subtract(EMAIL_CHANGE_ACK_HOLD))),
          ),
        )
        .limit(50);
      const [page, heldRows] = yield* Effect.tryPromise({
        try: () => (canBatch(db) ? db.batch([newest, held]) : Promise.all([newest, held])),
        catch: (cause) => new DatabaseError({ cause }),
      });
      const seen = new Set(page.map((row) => row.id));
      const rows = [...page, ...heldRows.filter((row) => !seen.has(row.id))].toSorted(
        (a, b) => b.createdAt - a.createdAt,
      );
      return {
        events: rows.map((row) => ({
          id: row.id,
          kind: row.kind as SecurityEventKind,
          createdAt: row.createdAt,
          uaLabel: row.uaLabel,
          ipHash: row.ipHash,
        })),
      };
    }).pipe(Effect.withSpan("auth.security_event.list"));

  const acknowledgeSecurityEvent = (
    accountId: string,
    eventId: string,
    stepUpToken: string,
  ): Effect.Effect<
    { acknowledged: boolean },
    AuthError | DatabaseError | EmailChangeHeldError,
    Db
  > =>
    Effect.gen(function* () {
      yield* verifyStepUpToken(
        stepUpToken,
        accountId,
        recoveryGenerateAllowedAmr,
        "security_event_ack",
      );

      if (!/^sev_[a-f0-9]{12}$/.test(eventId)) {
        return { acknowledged: false };
      }
      const { db } = yield* Db;
      const at = now();
      const changed = yield* Effect.tryPromise({
        try: () =>
          db
            .update(securityEvents)
            .set({ acknowledgedAt: toEpochSeconds(at) })
            .where(
              and(
                eq(securityEvents.id, eventId),
                eq(securityEvents.accountId, accountId),
                isNull(securityEvents.acknowledgedAt),
                outsideHold(at),
              ),
            )
            .returning({ kind: securityEvents.kind }),
        catch: (cause) => new DatabaseError({ cause }),
      });
      const match = changed[0];
      if (!match) {
        const [row] = yield* Effect.tryPromise({
          try: () =>
            db
              .select({ kind: securityEvents.kind, createdAt: securityEvents.createdAt })
              .from(securityEvents)
              .where(
                and(
                  eq(securityEvents.id, eventId),
                  eq(securityEvents.accountId, accountId),
                  isNull(securityEvents.acknowledgedAt),
                ),
              )
              .limit(1),
          catch: (cause) => new DatabaseError({ cause }),
        });
        const holdEndsAt = row
          ? toEpochSeconds(fromEpochSeconds(row.createdAt).add(EMAIL_CHANGE_ACK_HOLD))
          : 0;
        if (row?.kind === "email_changed" && holdEndsAt > toEpochSeconds(at)) {
          return yield* Effect.fail(new EmailChangeHeldError({ holdEndsAt }));
        }
        return { acknowledged: false };
      }
      metricSecurityEventAcknowledged(match.kind as SecurityEventKind);
      return { acknowledged: true };
    }).pipe(Effect.withSpan("auth.security_event.ack"));

  const acknowledgeAllSecurityEvents = (
    accountId: string,
    stepUpToken: string,
  ): Effect.Effect<{ acknowledged: number }, AuthError | DatabaseError, Db> =>
    Effect.gen(function* () {
      yield* verifyStepUpToken(
        stepUpToken,
        accountId,
        recoveryGenerateAllowedAmr,
        "security_event_ack",
      );

      const { db } = yield* Db;
      const at = now();
      const acked = yield* Effect.tryPromise({
        try: () =>
          db
            .update(securityEvents)
            .set({ acknowledgedAt: toEpochSeconds(at) })
            .where(
              and(
                eq(securityEvents.accountId, accountId),
                isNull(securityEvents.acknowledgedAt),
                outsideHold(at),
              ),
            )
            .returning({ kind: securityEvents.kind }),
        catch: (cause) => new DatabaseError({ cause }),
      });
      for (const row of acked) {
        metricSecurityEventAcknowledged(row.kind as SecurityEventKind);
      }
      return { acknowledged: acked.length };
    }).pipe(Effect.withSpan("auth.security_event.ack_all"));

  const dispatch = <T extends SecurityNoticeTemplate>(
    recipient: string,
    kind: SecurityEventKind,
    template: T,
    data: Omit<EmailTemplateData<T>, "instanceName">,
  ): Effect.Effect<void, AuthError, EmailService> =>
    Effect.gen(function* () {
      const email = yield* EmailService;
      const startMs = now().epochMilliseconds;
      const input = {
        template,
        to: recipient,
        data: { ...data, instanceName: config.instanceName },
      } as SendEmailInput;
      yield* email.send(input).pipe(
        Effect.mapError(() => new AuthError({ message: "notify_dispatch_failed" })),
        Effect.tap(() =>
          Effect.sync(() => {
            metricSecurityEventNotifyDuration((now().epochMilliseconds - startMs) / 1000, "ok");
            metricSecurityEventNotified(kind, "sent");
          }),
        ),
        Effect.tapError(() =>
          Effect.sync(() => {
            metricSecurityEventNotifyDuration((now().epochMilliseconds - startMs) / 1000, "error");
            metricSecurityEventNotified(kind, "failed");
          }),
        ),
      );
    });

  const notifySecurityEventByAccountId = <T extends SecurityNoticeTemplate>(
    accountId: string,
    kind: SecurityEventKind,
    template: T,
    data: Omit<EmailTemplateData<T>, "instanceName">,
  ): Effect.Effect<void, AuthError | DatabaseError, Db | EmailService> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const rows = yield* Effect.tryPromise({
        try: () => db.select().from(accounts).where(eq(accounts.id, accountId)).limit(1),
        catch: (cause) => new DatabaseError({ cause }),
      });
      const recipient = rows[0]?.email;
      if (!recipient) {
        metricSecurityEventNotified(kind, "skipped");
        return;
      }
      yield* dispatch(recipient, kind, template, data);
    }).pipe(Effect.withSpan("auth.security_event.notify", { attributes: { kind } }));

  const notifySecurityEventTo = <T extends SecurityNoticeTemplate>(
    recipient: string,
    kind: SecurityEventKind,
    template: T,
    data: Omit<EmailTemplateData<T>, "instanceName">,
  ): Effect.Effect<void, AuthError, EmailService> =>
    dispatch(recipient, kind, template, data).pipe(
      Effect.withSpan("auth.security_event.notify", { attributes: { kind } }),
    );

  return {
    listUnacknowledgedSecurityEvents,
    acknowledgeSecurityEvent,
    acknowledgeAllSecurityEvents,
    notifySecurityEventByAccountId,
    notifySecurityEventTo,
  };
}

export type SecurityEventsModule = ReturnType<typeof createSecurityEventsModule>;
