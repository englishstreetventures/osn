import { ownerNoticeBudget } from "@cire/db";
import { toEpochSeconds } from "@cire/db/instant";
import { type GuestMailTrouble, renderTemplate } from "@shared/email";
import type { DeploymentEnvironment } from "@shared/observability/config";
import type { Temporal } from "@shared/temporal";
import { and, eq, gte } from "drizzle-orm";
import { type Duration, Effect, Option } from "effect";

import { DbService, dbQuery } from "../db";
import { metricGuestMailAlert } from "../metrics";
import {
  GUEST_MAIL_ALERT_PREFIX,
  isUndeliveredAlert,
  noticeBudgetDay,
  noticeBudgetKey,
} from "./notice-budget";

/** One message, as a Worker's `send_email` binding takes it. */
export interface OpsMessage {
  readonly to: string;
  readonly from: string;
  readonly subject: string;
  readonly text: string;
  readonly html: string;
}

/**
 * How the operator is told that guest email is failing: Cloudflare's own email
 * service, since Resend, which carries every other alert, is what has failed.
 */
export interface OpsAlertChannel {
  readonly binding: {
    readonly send: (message: OpsMessage) => Promise<{ readonly messageId: string }>;
  };
  readonly to: string;
  readonly from: string;
  readonly env: "dev" | "production";
}

/**
 * The channel this deployment is set up for, or null where the binding, the
 * operator's address (`CIRE_OPS_EMAIL`), the sender (`CIRE_OPS_EMAIL_FROM`) or a
 * deployed tier is missing.
 */
export function opsAlertChannel(env: {
  readonly OPS_EMAIL?: OpsAlertChannel["binding"];
  readonly CIRE_OPS_EMAIL?: string;
  readonly CIRE_OPS_EMAIL_FROM?: string;
  readonly tier: DeploymentEnvironment;
}): OpsAlertChannel | null {
  const to = env.CIRE_OPS_EMAIL?.trim();
  const from = env.CIRE_OPS_EMAIL_FROM?.trim();
  if (!env.OPS_EMAIL || !to || !from || env.tier === "local") return null;
  return {
    binding: env.OPS_EMAIL,
    to,
    from,
    env: env.tier === "production" ? "production" : "dev",
  };
}

const DEFAULT_TIMEOUT: Duration.Input = "5 seconds";

const codeOf = (error: unknown): string => {
  const code = typeof error === "object" && error !== null && "code" in error ? error.code : null;
  return typeof code === "string" && /^[A-Z_]{1,64}$/.test(code) ? code : "unknown";
};

const CLAIM_S = 5 * 60;

interface Alert {
  readonly reason: GuestMailTrouble;
  readonly day: string;
  readonly claim: number;
}

const claimAt = (now: Temporal.Instant): number => -toEpochSeconds(now);

const deliver = (
  channel: OpsAlertChannel,
  { reason, day, claim }: Alert,
  timeout: Duration.Input,
): Effect.Effect<void, never, DbService> =>
  Effect.gen(function* () {
    const db = yield* DbService;
    const settle = (sent: 0 | 1) =>
      dbQuery(() =>
        db
          .update(ownerNoticeBudget)
          .set({ sent })
          .where(
            and(
              eq(ownerNoticeBudget.key, noticeBudgetKey.guestMailAlert(reason)),
              eq(ownerNoticeBudget.day, day),
              eq(ownerNoticeBudget.sent, claim),
            ),
          ),
      );
    const { subject, text, html } = renderTemplate("guest-mail-failing", {
      env: channel.env,
      reason,
    });
    const failure = yield* Effect.tryPromise({
      try: async () => {
        await channel.binding.send({ to: channel.to, from: channel.from, subject, text, html });
      },
      catch: codeOf,
    }).pipe(
      Effect.as(null),
      Effect.catch((code) => Effect.succeed(code)),
      Effect.timeoutOption(timeout),
      Effect.map(Option.getOrElse(() => "timeout" as string | null)),
    );
    if (failure !== null) {
      yield* Effect.sync(() => metricGuestMailAlert("failed"));
      yield* Effect.logError("the operator's alert about guest email was not delivered", {
        reason,
        code: failure,
      });
      yield* settle(0);
      return;
    }
    yield* settle(1);
    yield* Effect.sync(() => metricGuestMailAlert("sent"));
  });

/**
 * Tell the operator that guest email is failing, for `reason`, once a UTC day:
 * the first failure logs an error and sends one email. A later one that day
 * does nothing, whatever became of that email ({@link retryGuestMailAlerts}).
 */
export const alertGuestMailFailing = (
  channel: OpsAlertChannel | null,
  reason: GuestMailTrouble,
  now: Temporal.Instant,
  timeout: Duration.Input = DEFAULT_TIMEOUT,
): Effect.Effect<void, never, DbService> =>
  Effect.gen(function* () {
    const db = yield* DbService;
    const day = noticeBudgetDay(now);
    const claim = channel === null ? 0 : claimAt(now);
    const claimed = yield* dbQuery(() =>
      db
        .insert(ownerNoticeBudget)
        .values({ key: noticeBudgetKey.guestMailAlert(reason), day, sent: claim })
        .onConflictDoNothing()
        .returning({ key: ownerNoticeBudget.key }),
    );
    if (claimed.length === 0) return;
    yield* Effect.logError("guest email is failing", { reason });
    if (channel === null) {
      yield* Effect.sync(() => metricGuestMailAlert("no_channel"));
      return;
    }
    yield* deliver(channel, { reason, day, claim }, timeout);
  }).pipe(Effect.withSpan("cire.guest_mail.alert", { attributes: { reason } }));

/**
 * Send again, once each, the alerts that were not delivered and are at most 3 days
 * old. For the hourly run.
 * A run takes them before it sends, by the time in `sent`, so two at once send
 * each alert once; one a Worker was cut off with is taken again 5 minutes later, so
 * an alert may come twice and is never lost.
 */
export const retryGuestMailAlerts = (
  channel: OpsAlertChannel | null,
  now: Temporal.Instant,
  timeout: Duration.Input = DEFAULT_TIMEOUT,
): Effect.Effect<void, never, DbService> =>
  Effect.gen(function* () {
    if (channel === null) return;
    const db = yield* DbService;
    const claim = claimAt(now);
    const waiting = yield* dbQuery(() =>
      db
        .update(ownerNoticeBudget)
        .set({ sent: claim })
        .where(and(isUndeliveredAlert(now), gte(ownerNoticeBudget.sent, claim + CLAIM_S)))
        .returning({ key: ownerNoticeBudget.key, day: ownerNoticeBudget.day }),
    );
    for (const { key, day } of waiting) {
      const reason = key.slice(GUEST_MAIL_ALERT_PREFIX.length) as GuestMailTrouble;
      yield* deliver(channel, { reason, day, claim }, timeout);
    }
  });
