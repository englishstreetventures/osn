import { BOOTSTRAP_WEDDING_ID } from "@cire/db";
import { EmailService, plainName } from "@shared/email";
import { Temporal } from "@shared/temporal";
import { Cause, type Duration, Effect, Exit, type Layer, Option } from "effect";

import { commitBatchResults, DbService, dbQuery } from "../db";
import { mailboxTag } from "../lib/guest-comms-links";
import {
  alertGuestMailFailing,
  type OpsAlertChannel,
  retryGuestMailAlerts,
} from "../lib/guest-mail-alert";
import { slugifyDisplayName } from "../lib/slug";
import { metricGuestMailWaiting } from "../metrics";
import {
  type GuestCommsLinks,
  type GuestCommsSendOptions,
  type GuestCommsSendResult,
  type GuestCommsSkipReason,
  type GuestMessage,
  guestCommsDelivery,
  guestCommsService,
} from "./guest-comms";
import {
  type DueEmail,
  dropExpiredStatement,
  dropWentStatement,
  dueQuery,
  settleWaitingStatement,
  takeStatement,
  waitForNextDayStatement,
  waitsQuery,
} from "./guest-mail-waiting";
import { restoreStopState } from "./purge-stop";

/** What {@link createSavedAddressMail} needs. */
export interface SavedAddressMailOptions {
  readonly emailLayer: Layer.Layer<EmailService>;
  /** `null` when the link secret or cire-api's origin is missing: no email then. */
  readonly links: GuestCommsLinks | null;
  /** The guest site's origin, where a wedding's invitation page is. */
  readonly webOrigin: string;
  readonly restoreStop: GuestCommsSendOptions["restoreStop"];
  readonly alert: OpsAlertChannel | null;
  /** How long one try at Resend may take. */
  readonly timeout?: Duration.Input;
  /** How long the operator's alert may take. */
  readonly alertTimeout?: Duration.Input;
}

/** What a save needs to count itself for its household; absent where the save sends no email. */
export interface SaveCounting {
  /** The address's `mailboxTag`. */
  readonly tag: (address: string) => Promise<string>;
}

/** The email a save made, which waits under `sendId` until it has gone. */
export interface PromisedMail {
  readonly guestId: string;
  readonly weddingId: string;
  readonly savedAt: Temporal.Instant;
  readonly sendId: string;
}

const TIMEOUT: Duration.Input = "5 seconds";
const SLUG_SUFFIX = /-[0-9a-f]{6}$/;

interface NamedWedding {
  readonly weddingName: string;
  readonly weddingSlug: string;
}

const invitationUrl = (
  webOrigin: string,
  { weddingName, weddingSlug }: NamedWedding,
): string | null => {
  const ofName =
    SLUG_SUFFIX.test(weddingSlug) &&
    weddingSlug.replace(SLUG_SUFFIX, "") === slugifyDisplayName(weddingName);
  return ofName && plainName(weddingName) !== null
    ? `${webOrigin.replace(/\/+$/, "")}/cire/invite?slug=${encodeURIComponent(weddingSlug)}`
    : null;
};

const SENDER_LIMIT = "sender_limit" satisfies GuestCommsSkipReason;
const MAILBOX_LIMIT = "mailbox_limit" satisfies GuestCommsSkipReason;

type End = "settled" | "kept" | "next_day" | "unsure";

const heldForToday = (logged: GuestCommsSendResult["logged"], firstTry: boolean): boolean =>
  logged.some(
    ({ reason, via }) => reason === SENDER_LIMIT || (!firstTry && via && reason === MAILBOX_LIMIT),
  );

const endOf = ({ logged, trouble }: GuestCommsSendResult, firstTry: boolean): End => {
  if (logged.some((r) => r.result === "unknown" && r.kind !== "address_confirmation")) {
    return "unsure";
  }
  const mayGo = logged.some(
    (r) => r.result === "not_sent" || (r.result === "failed" && r.reason === "dispatch_failed"),
  );
  if (mayGo) return trouble === "daily_quota" ? "next_day" : "kept";
  return heldForToday(logged, firstTry) ? "next_day" : "settled";
};

/**
 * The email that follows a guest's own save of an address: whether it can go,
 * the first try once the save is answered, and the later tries of one that did
 * not go. Nothing here fails: what goes wrong is logged, with no address, hash
 * or id, and the email waits (`services/guest-mail-waiting.ts`).
 *
 * The email links the wedding's page for its guests only while the wedding's name
 * is one a stranger may read (`plainName`) and the slug is that name's: nobody
 * has checked the address, and a slug keeps the first name a wedding had.
 *
 * - `counting`: what a save on a wedding counts itself with, or undefined where
 *   it sends no email: delivery is off, or the wedding is the sample one on a
 *   deployed tier.
 * - `send`: the first try at the email a save made, for after the save is
 *   answered.
 * - `drain`: the hourly run. It tells the operator what an alert could not,
 *   drops the emails that went and those too old to send, and tries those due,
 *   the weddings in turn, stopping at the first that Resend does not take. While a
 *   restore's stop stands it does nothing.
 *
 * @see wiki/cire/cire-guest-comms.md
 */
export function createSavedAddressMail(options: SavedAddressMailOptions) {
  const { emailLayer, links, webOrigin, restoreStop, alert, alertTimeout } = options;

  const canDeliver = Effect.map(
    EmailService,
    (email) => guestCommsDelivery(email, links).state === "on",
  ).pipe(Effect.provide(emailLayer));

  const compose = (wedding: NamedWedding): GuestMessage => ({
    template: "guest-address-saved",
    data: { invitationUrl: invitationUrl(webOrigin, wedding) },
  });

  const attempt = (
    mail: PromisedMail,
    {
      firstTry,
      again,
      attempts,
      now,
    }: { firstTry: boolean; again: boolean; attempts: number; now: Temporal.Instant },
  ): Effect.Effect<boolean, never, DbService> =>
    Effect.gen(function* () {
      const { guestId, weddingId, savedAt, sendId } = mail;
      const exit = yield* Effect.exit(
        guestCommsService
          .send(
            { weddingId, kind: "address_saved", guestId, savedAt, sendId, again, compose },
            { links, now, timeout: options.timeout ?? TIMEOUT, restoreStop },
          )
          .pipe(Effect.provide(emailLayer)),
      );
      if (Exit.isFailure(exit)) {
        const failure = Cause.findErrorOption(exit.cause);
        yield* Effect.logError("a saved address's email did not go; it waits", {
          reason: Option.isSome(failure) ? failure.value._tag : "defect",
        });
        yield* Effect.sync(() => metricGuestMailWaiting("kept"));
        return false;
      }
      const db = yield* DbService;
      const { logged, trouble } = exit.value;
      const end = endOf(exit.value, firstTry);
      if (end === "settled") {
        const unseen = logged.length === 0;
        yield* dbQuery(() => settleWaitingStatement(db, mail, unseen ? savedAt : undefined));
        const stays = unseen && (yield* dbQuery(() => waitsQuery(db, mail))).length > 0;
        const went = logged.some((r) => r.result === "sent");
        yield* Effect.sync(() =>
          metricGuestMailWaiting(stays ? "kept" : went ? "sent" : "dropped"),
        );
      } else {
        yield* Effect.sync(() => metricGuestMailWaiting("kept"));
        if (end === "next_day") {
          yield* dbQuery(() => waitForNextDayStatement(db, mail, attempts, now));
        }
      }
      if (trouble !== null) {
        yield* alertGuestMailFailing(alert, trouble, now, alertTimeout);
      }
      return end === "settled" || heldForToday(logged, firstTry);
    });

  const contained = (what: string, work: Effect.Effect<void, never, DbService>) =>
    work.pipe(Effect.catchCause(() => Effect.logError(what, { reason: "defect" })));

  const retry = (due: DueEmail, now: Temporal.Instant): Effect.Effect<boolean, never, DbService> =>
    Effect.gen(function* () {
      const db = yield* DbService;
      const [taken] = yield* dbQuery(() => takeStatement(db, due, crypto.randomUUID(), now));
      if (taken === undefined) return true;
      const { guestId, weddingId, attempts } = due;
      const { savedAt, sendId, unsureSince } = taken;
      return yield* attempt(
        { guestId, weddingId, savedAt, sendId },
        { firstTry: false, again: unsureSince !== null, attempts, now },
      );
    });

  return {
    counting(weddingId: string): Effect.Effect<SaveCounting | undefined> {
      if (links === null) return Effect.succeed(undefined);
      if (restoreStop.deployed && weddingId === BOOTSTRAP_WEDDING_ID) {
        return Effect.succeed(undefined);
      }
      return canDeliver.pipe(
        Effect.map((on) =>
          on
            ? { tag: async (address: string) => mailboxTag((await links.keys()).mailbox, address) }
            : undefined,
        ),
      );
    },

    send(
      mail: PromisedMail,
      now: Temporal.Instant = Temporal.Now.instant(),
    ): Effect.Effect<void, never, DbService> {
      return contained(
        "a saved address's email broke",
        attempt(mail, { firstTry: true, again: false, attempts: 0, now }).pipe(Effect.asVoid),
      ).pipe(Effect.withSpan("cire.guest_email.mail"));
    },

    drain(now: Temporal.Instant): Effect.Effect<void, never, DbService> {
      return contained(
        "the run of waiting guest emails broke",
        Effect.gen(function* () {
          const stop = yield* restoreStopState({ ...restoreStop, nowMs: now.epochMilliseconds });
          if (stop.stopped) {
            yield* Effect.logWarning("waiting guest emails paused by the restore stop");
            return;
          }
          yield* retryGuestMailAlerts(alert, now, alertTimeout);
          const db = yield* DbService;
          const [went, expired, due] = yield* Effect.promise(() =>
            commitBatchResults(db, [
              dropWentStatement(db, now),
              dropExpiredStatement(db, now),
              dueQuery(db, now),
            ]),
          );
          const gone = (went as readonly unknown[]).length;
          if (gone > 0) yield* Effect.sync(() => metricGuestMailWaiting("sent", gone));
          const count = (expired as readonly unknown[]).length;
          if (count > 0) {
            yield* Effect.sync(() => metricGuestMailWaiting("expired", count));
            yield* Effect.logWarning("waiting guest emails dropped, too old to send", { count });
          }
          if (!(yield* canDeliver)) return;
          for (const email of due as readonly DueEmail[]) {
            if (!(yield* retry(email, now))) return;
          }
        }),
      ).pipe(Effect.withSpan("cire.guest_mail.drain"));
    },
  };
}

/** {@link createSavedAddressMail}'s service. */
export type SavedAddressMail = ReturnType<typeof createSavedAddressMail>;

/** The service from a deployment's settings, for the app and the hourly run alike. */
export const savedAddressMailFrom = ({
  linkKeys,
  apiOrigin,
  webOrigin,
  ...rest
}: Omit<SavedAddressMailOptions, "links"> & {
  readonly linkKeys: GuestCommsLinks["keys"] | null;
  readonly apiOrigin: string | undefined;
}): SavedAddressMail => {
  const links =
    linkKeys === null || !apiOrigin
      ? null
      : {
          apiOrigin: apiOrigin.replace(/\/+$/, ""),
          keys: linkKeys,
          privacyNoticeUrl: `${webOrigin.replace(/\/+$/, "")}/privacy`,
        };
  return createSavedAddressMail({ ...rest, webOrigin, links });
};
