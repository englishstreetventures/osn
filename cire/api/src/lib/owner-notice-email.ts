/**
 * Emails a wedding's owners when one of them changes who owns it.
 *
 * Every owner acts alone: any owner may make someone an owner, remove or
 * demote another, step down, or delete the wedding. These notices tell the
 * others:
 *
 *  - an owner added, promoted, removed or demoted (`wedding-owner-change`)
 *    goes to the owner who did it and every other owner, and — for a removal
 *    or demotion — to the person affected;
 *  - a delete (`wedding-delete-started`) goes to every owner, the one who
 *    deleted included, with the restore deadline;
 *  - an upgrade payment cire refunded because it could not grant it
 *    (`upgrade-refund`) goes to every owner, once, after Stripe accepted the
 *    refund. It names no actor and no reason, and spends a refund budget of
 *    the wedding's own, so refunds and owner changes cannot use up each
 *    other's;
 *  - an owner who removed their Cire data and so left the wedding
 *    (`wedding-owner-change`, as one who stepped down) goes to the owners who
 *    remain, not to the one who left, and spends the wedding's budget only:
 *    cire keeps nothing naming the person afterwards, a budget row included;
 *  - an owner who retired the Stripe account money gifts are paid into
 *    (`registry-payout-retired`) goes to every owner, the holder whose account
 *    another owner replaced included, and spends a retire budget of the
 *    wedding's own (`retire:<wedding>`), so a loop of owner changes, which
 *    spends the wedding's and the actor's budgets, cannot keep a replace from
 *    its holder. The holder's copy of a replace is sent outside any budget:
 *    each one needs them to have connected an account again, so a loop of
 *    retires cannot keep it from them either. An owner the actor seated in the
 *    last {@link FRESH_SEAT_MS} is not mailed, as for an owner change, unless
 *    they are the holder: they connected the account themselves;
 *  - the owner who held that account deleted their OSN account
 *    (`registry-payout-holder-erased`): goes to every owner left, never to a
 *    profile of the erased account, names no one, and spends the wedding's
 *    budget only, since the erasure has no acting owner and cire keeps nothing
 *    naming the person, a budget row included. The account erasure sends it as
 *    each wedding's batch commits (`services/account-erasure.ts`), so one
 *    erasure sends at most one notice per wedding whose payout account the
 *    person held, each wedding needing a paid tier and a connected account of
 *    its own; no per-person cap bounds it, since none can be kept without
 *    naming the person. A mark per wedding and account in the deletion-record
 *    bucket, holding a keyed digest of each owner told, keeps a database
 *    restore, which puts the seat back for the next call to take, from telling
 *    any owner twice while the mark lasts, 31 days
 *    (`lib/owner-notice-markers.ts`).
 *
 * Each owner-change, delete and retire notice names who acted. The actor gets their own copy because a session
 * someone else is using is exactly the case where the real owner needs to
 * see what was done in their name.
 *
 * The person affected is not mailed when the actor seated them less than
 * {@link FRESH_SEAT_MS} ago, nor when they were just added or promoted: any
 * owner can seat any OSN user without asking, so mailing a fresh seat would
 * let an owner send Cire-branded mail, carrying a wedding name they wrote, to
 * anyone. The other owners are still told.
 *
 * Fail-soft throughout: the write has committed before this runs, and a notice
 * that cannot be sent (no address, osn-api down, Resend down) is logged and
 * counted, never returned to the caller.
 *
 * An email budget keyed both by wedding and by the owner who acted bounds how
 * much mail one person can cause per UTC day, for every notice with an
 * actor; the notices with none (a refund, an owner who left, an erased
 * holder) spend a wedding's budget alone, bounded as each says above. It counts emails, not notices,
 * because one notice reaches every owner; a promote/demote loop or a wedding
 * stacked with owners then runs out of budget rather than spending the mail
 * provider's daily allowance, which the platform's sign-in codes share. It
 * lives in D1 (`owner_notice_budget`), so every Worker isolate reads the same
 * count, and a fresh wedding does not reset the acting owner's. A delete
 * notice spends only the actor's budget, so a wedding's owners cannot be kept
 * from hearing of its deletion by spending the wedding's budget first.
 */

import { ownerNoticeBudget, weddingHosts, weddings } from "@cire/db";
import { EmailService } from "@shared/email";
import type { EmailTemplateData, SendEmailInput } from "@shared/email";
import { LEGAL_ENTITY } from "@shared/legal";
import { and, eq, lt, sql } from "drizzle-orm";
import { Cause, Effect, type Layer } from "effect";

import { commitBatchResults, DbService, dbQuery } from "../db";
import { metricOwnerNotice, metricOwnerNoticeMarkerCall } from "../metrics";
import type { OwnerNoticeKind, OwnerNoticeMarkerOp, OwnerNoticeResult } from "../metrics";
import { runCire } from "../observability";
import type { HostRole } from "../services/hosts";
import type { OsnOrganiserEmailLookup, OsnProfileDisplayResolver } from "../services/osn-bridge";
import type { RetireReason } from "../services/registry";
import type { RefundNotice } from "../services/upgrades";
import { getWaitUntil } from "./execution-ctx";
import { formatMinor } from "./money";
import { OwnerNoticeMarkerError, type OwnerNoticeMarkerStore } from "./owner-notice-markers";

/** Owner-notice emails one wedding, or one acting owner, may cause per UTC
 *  day. A real ownership change mails a handful of people; this is room for
 *  several on one day. */
const OWNER_NOTICE_EMAILS_PER_DAY = 30;

/** The tiers as the couple reads them. */
const TIER_NAMES = { gold: "Gold", crimson: "Crimson" } as const;

/** A seat the actor created this recently does not mail its holder. */
const FRESH_SEAT_MS = 24 * 60 * 60 * 1000;

export interface OwnerNoticeDeps {
  /** osn-api's address lookup; keeps "osn-api did not answer" apart from "no address". */
  readonly lookup: OsnOrganiserEmailLookup;
  /** Names the actor and the subject. Absent or failing ⇒ a generic name. */
  readonly resolveDisplays?: OsnProfileDisplayResolver;
  readonly emailLayer: Layer.Layer<EmailService>;
  /** The organiser portal, linked from every notice. */
  readonly portalUrl: string;
  /** Emails per key per UTC day; defaults to {@link OWNER_NOTICE_EMAILS_PER_DAY}. */
  readonly emailsPerDay?: number;
}

export interface OwnerChangedInput {
  readonly weddingId: string;
  /** Who made the change. */
  readonly actorOsnProfileId: string;
  /** The seat changed; the actor's own when they stepped down or left. */
  readonly subjectOsnProfileId: string;
  readonly change: "added" | "promoted" | "removed" | "demoted";
  /** The role a demoted owner now holds. */
  readonly newRole?: HostRole;
  /** Who created the subject's seat, and when — what decides whether the
   *  subject is mailed. */
  readonly subjectSeat?: { readonly addedByOsnProfileId: string; readonly createdAt: Date };
  /** Defaults to now; a test passes a fixed clock. */
  readonly now?: Date;
}

interface DeleteStartedInput {
  readonly weddingId: string;
  readonly actorOsnProfileId: string;
  readonly restoreUntil: Date;
  /** The restore window in days. */
  readonly restoreDays: number;
}

type Audience = EmailTemplateData<"wedding-owner-change">["audience"];
type RetiredAudience = EmailTemplateData<"registry-payout-retired">["audience"];

/** An owner retired the wedding's payout account (`registryService.retireStripeAccount`). */
export interface PayoutRetiredInput {
  readonly weddingId: string;
  /** Who retired it. */
  readonly actorOsnProfileId: string;
  /** The standing the retire's write recorded. */
  readonly reason: RetireReason;
  /** The owner money gifts were handed to, on a hand-over; else null. */
  readonly handToOsnProfileId: string | null;
  /** The seated holder whose account another owner replaced, on a replace; else null. */
  readonly holderOsnProfileId: string | null;
  /** Defaults to now; a test passes a fixed clock. */
  readonly now?: Date;
}

/** Whether the person whose seat changed hears of it themselves. Never for an
 *  add or a promotion; never for a seat the actor created in the last
 *  {@link FRESH_SEAT_MS}; otherwise yes. */
function mailsSubject(input: OwnerChangedInput): boolean {
  if (input.change === "added" || input.change === "promoted") return false;
  if (input.actorOsnProfileId === input.subjectOsnProfileId) return true;
  const seat = input.subjectSeat;
  if (!seat || seat.addedByOsnProfileId !== input.actorOsnProfileId) return true;
  const now = input.now ?? new Date();
  return now.getTime() - seat.createdAt.getTime() >= FRESH_SEAT_MS;
}

/** `YYYY-MM-DD` in UTC. */
const utcDay = (at: Date): string => at.toISOString().slice(0, 10);

/** One recipient of a notice, before their address is known. */
interface Recipient<A extends string = Audience> {
  readonly osnProfileId: string;
  readonly audience: A;
  /**
   * Sent whatever the budget says, and not counted in it: only for a copy
   * whose every send needs the recipient's own act first.
   */
  readonly unbudgeted?: true;
}

/** `Display Name (@handle)`, `@handle`, or `null` when OSN could not say. */
function nameOf(
  displays: ReadonlyMap<string, { handle: string; displayName: string | null }>,
  osnProfileId: string,
): string | null {
  const display = displays.get(osnProfileId);
  if (!display) return null;
  return display.displayName ? `${display.displayName} (@${display.handle})` : `@${display.handle}`;
}

const RESTORE_FORMAT = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
});

/** e.g. "9 October 2026 at 14:05 UTC". */
export function formatRestoreUntil(at: Date): string {
  return `${RESTORE_FORMAT.format(at)} UTC`;
}

/** The wedding's name and its owners as they stand now, in one query. Reads a
 *  soft-deleted wedding too: the delete notice is sent after the delete. */
function weddingOwners(
  weddingId: string,
): Effect.Effect<{ name: string; owners: string[] } | null, never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const rows = yield* dbQuery(() =>
      db
        .select({ name: weddings.displayName, owner: weddingHosts.osnProfileId })
        .from(weddings)
        .leftJoin(
          weddingHosts,
          and(eq(weddingHosts.weddingId, weddings.id), eq(weddingHosts.role, "owner")),
        )
        .where(eq(weddings.id, weddingId))
        .all(),
    );
    const [first] = rows;
    if (!first) return null;
    return {
      name: first.name,
      owners: rows.flatMap((r) => (r.owner === null ? [] : [r.owner])),
    };
  });
}

/** One owner seat: who holds it, who created it, and when. */
interface OwnerSeat {
  readonly osnProfileId: string;
  readonly addedByOsnProfileId: string;
  readonly createdAt: Date;
}

/** The wedding's name and its owner seats as they stand now, in one query. */
function weddingOwnerSeats(
  weddingId: string,
): Effect.Effect<{ name: string; seats: OwnerSeat[] } | null, never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const rows = yield* dbQuery(() =>
      db
        .select({
          name: weddings.displayName,
          osnProfileId: weddingHosts.osnProfileId,
          addedByOsnProfileId: weddingHosts.addedByOsnProfileId,
          createdAt: weddingHosts.createdAt,
        })
        .from(weddings)
        .leftJoin(
          weddingHosts,
          and(eq(weddingHosts.weddingId, weddings.id), eq(weddingHosts.role, "owner")),
        )
        .where(eq(weddings.id, weddingId))
        .all(),
    );
    const [first] = rows;
    if (!first) return null;
    return {
      name: first.name,
      seats: rows.flatMap((r) =>
        r.osnProfileId === null || r.addedByOsnProfileId === null || r.createdAt === null
          ? []
          : [
              {
                osnProfileId: r.osnProfileId,
                addedByOsnProfileId: r.addedByOsnProfileId,
                createdAt: r.createdAt,
              },
            ],
      ),
    };
  });
}

export function createOwnerNotices(deps: OwnerNoticeDeps) {
  const perDay = deps.emailsPerDay ?? OWNER_NOTICE_EMAILS_PER_DAY;

  /**
   * Spend up to `wanted` emails from every key's budget for today and return
   * how many may be sent: one batch that clears earlier days and adds `wanted`
   * to each key, reading each total back. A key's allowance is what was left
   * before this call; the notice sends the smallest. Counting what was asked
   * for, not what was sent, can only make the budget stricter.
   */
  const spend = (keys: readonly string[], wanted: number, now: Date) =>
    Effect.gen(function* () {
      const db = yield* DbService;
      const day = utcDay(now);
      const results = yield* Effect.tryPromise(() =>
        commitBatchResults(db, [
          db.delete(ownerNoticeBudget).where(lt(ownerNoticeBudget.day, day)),
          ...keys.map((key) =>
            db
              .insert(ownerNoticeBudget)
              .values({ key, day, sent: wanted })
              .onConflictDoUpdate({
                target: [ownerNoticeBudget.key, ownerNoticeBudget.day],
                set: { sent: sql`${ownerNoticeBudget.sent} + ${wanted}` },
              })
              .returning({ sent: ownerNoticeBudget.sent }),
          ),
        ]),
      );
      const totals = results.slice(1).map((r) => (r as readonly { sent: number }[])[0]?.sent ?? 0);
      return Math.max(0, Math.min(wanted, ...totals.map((total) => perDay - (total - wanted))));
    });

  /** Addresses and names for these people, asked of osn-api at the same time. */
  const resolve = (recipients: readonly string[], named: readonly string[]) =>
    Effect.all(
      [
        Effect.promise(() => deps.lookup(recipients)),
        deps.resolveDisplays
          ? Effect.tryPromise(() => deps.resolveDisplays!(named)).pipe(
              Effect.orElseSucceed(() => new Map()),
            )
          : Effect.succeed(new Map()),
      ],
      { concurrency: 2 },
    );

  /** Sends every input in one provider call where the transport allows it. */
  const sendAll = (inputs: readonly SendEmailInput[]) =>
    Effect.gen(function* () {
      const email = yield* EmailService;
      if (email.sendBatch) {
        yield* email.sendBatch(inputs);
        return;
      }
      yield* Effect.forEach(inputs, (input) => email.send(input), {
        concurrency: 4,
        discard: true,
      });
    }).pipe(Effect.provide(deps.emailLayer));

  /**
   * The shared tail: look up, build one email per distinct address (first
   * recipient listed wins), spend the email budget, send, count. Never fails.
   * Says, beside the result, which recipients a copy went to: each recipient
   * whose address a sent copy carried, so owners sharing an address count
   * once each. A plan of `already_sent` sends nothing and is counted as such.
   *
   * The payout-holder notice's lines name no id at all, the wedding's included
   * (`payoutHolderErased`); the others carry the wedding's id.
   */
  const deliverTracked = <A extends string>(
    kind: OwnerNoticeKind,
    weddingId: string,
    actorOsnProfileId: string,
    now: Date,
    build: () => Effect.Effect<
      { recipients: Recipient<A>[]; named: string[]; render: RenderFor<A> } | "already_sent" | null,
      never,
      DbService
    >,
  ): Effect.Effect<Delivery, never, DbService> => {
    const where = kind === "payout_holder_erased" ? { kind } : { weddingId, kind };
    return Effect.gen(function* () {
      const plan = yield* build();
      if (plan === "already_sent") return notSent("already_sent");
      if (!plan || plan.recipients.length === 0) return notSent("no_recipients");

      const [answer, displays] = yield* resolve(
        plan.recipients.map((r) => r.osnProfileId),
        plan.named,
      );
      if (!answer.answered && answer.emails.size === 0) return notSent("failed");

      // One email per distinct address; each lists every recipient it reaches.
      const byAddress = new Map<string, string[]>();
      const inputs: { input: SendEmailInput; reaches: string[] }[] = [];
      const unbudgeted: { input: SendEmailInput; reaches: string[] }[] = [];
      for (const recipient of plan.recipients) {
        const to = answer.emails.get(recipient.osnProfileId);
        if (!to) continue;
        const reached = byAddress.get(to.toLowerCase());
        if (reached) {
          reached.push(recipient.osnProfileId);
          continue;
        }
        const reaches = [recipient.osnProfileId];
        byAddress.set(to.toLowerCase(), reaches);
        (recipient.unbudgeted ? unbudgeted : inputs).push({
          input: plan.render(recipient, to, displays),
          reaches,
        });
      }
      if (inputs.length === 0 && unbudgeted.length === 0) return notSent("no_recipients");

      // The budget is spent in recipient order, so the person affected is
      // mailed first and a short budget runs out on the owners at the end.
      const keys =
        kind === "delete_started"
          ? [`actor:${actorOsnProfileId}`]
          : kind === "upgrade_refund"
            ? [`refund:${weddingId}`]
            : kind === "payout_retired"
              ? [`retire:${weddingId}`]
              : kind === "owner_left" || kind === "payout_holder_erased"
                ? [`wedding:${weddingId}`]
                : [`wedding:${weddingId}`, `actor:${actorOsnProfileId}`];
      const allowed = yield* spend(keys, inputs.length, now);
      const budgeted = [...unbudgeted, ...inputs.slice(0, allowed)];
      if (budgeted.length === 0) return notSent("throttled");
      yield* Effect.annotateCurrentSpan({
        recipients: budgeted.length,
        over_budget: inputs.length - allowed,
      });

      yield* sendAll(budgeted.map(({ input }) => input));
      return {
        result: "sent",
        sentTo: budgeted.flatMap(({ reaches }) => reaches),
      } as const;
    }).pipe(
      Effect.catchCause((cause) =>
        // The failure's tag only: an address or a provider message never
        // reaches the log.
        Effect.logWarning("owner notice failed").pipe(
          Effect.annotateLogs({ ...where, error: errorTag(Cause.squash(cause)) }),
          Effect.as(notSent("failed")),
        ),
      ),
      Effect.tap(({ result }: Delivery) =>
        Effect.sync(() => metricOwnerNotice(kind, result)).pipe(
          Effect.andThen(
            result === "sent"
              ? Effect.void
              : result === "already_sent"
                ? Effect.logInfo("owner notice already sent").pipe(Effect.annotateLogs(where))
                : Effect.logWarning("owner notice not sent").pipe(
                    Effect.annotateLogs({ ...where, result }),
                  ),
          ),
        ),
      ),
      Effect.withSpan(`cire.ownerNotice.${kind}`),
    );
  };

  const deliver = <A extends string>(...args: Parameters<typeof deliverTracked<A>>) =>
    deliverTracked<A>(...args).pipe(Effect.map(({ result }) => result));

  const deliverVoid = <A extends string>(...args: Parameters<typeof deliverTracked<A>>) =>
    deliverTracked<A>(...args).pipe(Effect.asVoid);

  return {
    /** An owner was added, promoted, removed or demoted. */
    ownerChanged(input: OwnerChangedInput): Effect.Effect<void, never, DbService> {
      const now = input.now ?? new Date();
      return deliverVoid("owner_change", input.weddingId, input.actorOsnProfileId, now, () =>
        Effect.gen(function* () {
          const wedding = yield* weddingOwners(input.weddingId);
          if (!wedding) return null;
          const self = input.actorOsnProfileId === input.subjectOsnProfileId;
          const recipients: Recipient[] = [
            ...(mailsSubject(input)
              ? [{ osnProfileId: input.subjectOsnProfileId, audience: "subject" as const }]
              : []),
            ...(self
              ? []
              : [{ osnProfileId: input.actorOsnProfileId, audience: "actor" as const }]),
            ...wedding.owners
              .filter((id) => id !== input.subjectOsnProfileId && id !== input.actorOsnProfileId)
              .map((osnProfileId) => ({ osnProfileId, audience: "owner" as const })),
          ];
          const render: RenderFor = (recipient, to, displays) => ({
            template: "wedding-owner-change",
            to,
            data: {
              weddingName: wedding.name,
              actorName: nameOf(displays, input.actorOsnProfileId),
              subjectName: nameOf(displays, input.subjectOsnProfileId),
              change: input.change,
              newRole: input.newRole,
              audience: recipient.audience,
              self,
              portalUrl: deps.portalUrl,
            },
          });
          return {
            recipients,
            named: [input.actorOsnProfileId, input.subjectOsnProfileId],
            render,
          };
        }),
      );
    },

    /**
     * An owner left the wedding by removing their Cire data, which another
     * owner keeps. Told to the owners who remain: the one who left confirmed
     * it on Musubi and is told on screen.
     */
    ownerLeft(input: {
      readonly weddingId: string;
      readonly leaverOsnProfileId: string;
    }): Effect.Effect<void, never, DbService> {
      return deliverVoid("owner_left", input.weddingId, input.leaverOsnProfileId, new Date(), () =>
        Effect.gen(function* () {
          const wedding = yield* weddingOwners(input.weddingId);
          if (!wedding) return null;
          const recipients: Recipient[] = wedding.owners
            .filter((id) => id !== input.leaverOsnProfileId)
            .map((osnProfileId) => ({ osnProfileId, audience: "owner" as const }));
          const render: RenderFor = (_recipient, to, displays) => ({
            template: "wedding-owner-change",
            to,
            data: {
              weddingName: wedding.name,
              actorName: nameOf(displays, input.leaverOsnProfileId),
              subjectName: nameOf(displays, input.leaverOsnProfileId),
              change: "removed",
              audience: "owner",
              self: true,
              portalUrl: deps.portalUrl,
            },
          });
          return { recipients, named: [input.leaverOsnProfileId], render };
        }),
      );
    },

    /** An owner started deleting the wedding. */
    deleteStarted(input: DeleteStartedInput): Effect.Effect<void, never, DbService> {
      return deliverVoid(
        "delete_started",
        input.weddingId,
        input.actorOsnProfileId,
        new Date(),
        () =>
          Effect.gen(function* () {
            const wedding = yield* weddingOwners(input.weddingId);
            if (!wedding) return null;
            // The deleter first: on a one-owner wedding they are the only one who
            // can notice a delete made from a session that is not theirs.
            const recipients: Recipient[] = [
              { osnProfileId: input.actorOsnProfileId, audience: "actor" },
              ...wedding.owners
                .filter((id) => id !== input.actorOsnProfileId)
                .map((osnProfileId) => ({ osnProfileId, audience: "owner" as const })),
            ];
            const restoreUntil = formatRestoreUntil(input.restoreUntil);
            const render: RenderFor = (recipient, to, displays) => ({
              template: "wedding-delete-started",
              to,
              data: {
                weddingName: wedding.name,
                actorName: nameOf(displays, input.actorOsnProfileId),
                audience: recipient.audience === "actor" ? "actor" : "owner",
                restoreUntil,
                restoreDays: input.restoreDays,
                portalUrl: deps.portalUrl,
              },
            });
            return { recipients, named: [input.actorOsnProfileId], render };
          }),
      );
    },

    /**
     * An owner retired the Stripe account money gifts are paid into. Every
     * owner is told, in recipient order: the owner money gifts were handed to,
     * the holder whose account was replaced, the actor, then the rest. An owner
     * the actor seated less than {@link FRESH_SEAT_MS} ago is left out, unless
     * they are that holder.
     */
    payoutRetired(input: PayoutRetiredInput): Effect.Effect<void, never, DbService> {
      const now = input.now ?? new Date();
      return deliverVoid("payout_retired", input.weddingId, input.actorOsnProfileId, now, () =>
        Effect.gen(function* () {
          const wedding = yield* weddingOwnerSeats(input.weddingId);
          if (!wedding) return null;
          // The route names a hand-over target only on a hand-over, and a
          // holder only on a replace of a seated holder's account.
          const named = input.handToOsnProfileId;
          const holder = input.holderOsnProfileId;
          const freshlySeated = (seat: OwnerSeat) =>
            seat.addedByOsnProfileId === input.actorOsnProfileId &&
            now.getTime() - seat.createdAt.getTime() < FRESH_SEAT_MS;
          const mailed = wedding.seats.filter(
            (seat) =>
              seat.osnProfileId !== input.actorOsnProfileId &&
              (seat.osnProfileId === holder || !freshlySeated(seat)),
          );
          const addressed = (seat: OwnerSeat) =>
            seat.osnProfileId === named || seat.osnProfileId === holder;
          const recipients: Recipient<RetiredAudience>[] = [
            ...mailed.filter(addressed).map((seat) =>
              seat.osnProfileId === holder
                ? // Never held back by the budget: each replace needs the
                  // holder to have connected an account again, so they bound
                  // it themselves, and a loop of retires cannot keep it from them.
                  {
                    osnProfileId: seat.osnProfileId,
                    audience: "holder" as const,
                    unbudgeted: true as const,
                  }
                : { osnProfileId: seat.osnProfileId, audience: "named" as const },
            ),
            { osnProfileId: input.actorOsnProfileId, audience: "actor" },
            ...mailed
              .filter((seat) => !addressed(seat))
              .map((seat) => ({ osnProfileId: seat.osnProfileId, audience: "owner" as const })),
          ];
          const moneyGiftsUrl = `${deps.portalUrl}/#/w/${encodeURIComponent(input.weddingId)}/registry/settings`;
          const render: RenderFor<RetiredAudience> = (recipient, to, displays) => ({
            template: "registry-payout-retired",
            to,
            data: {
              weddingName: wedding.name,
              actorName: nameOf(displays, input.actorOsnProfileId),
              namedName: named === null ? null : nameOf(displays, named),
              holderName: holder === null ? null : nameOf(displays, holder),
              reason: input.reason,
              audience: recipient.audience,
              moneyGiftsUrl,
            },
          });
          return {
            recipients,
            named: [
              input.actorOsnProfileId,
              ...(named ? [named] : []),
              ...(holder ? [holder] : []),
            ],
            render,
          };
        }),
      );
    },

    /**
     * The owner who held the wedding's payout account deleted their OSN
     * account, and the erasure took their owner seat. Told to every owner
     * left outside `erasedProfileIds`, the account's profiles; none is named.
     *
     * Once per owner, wedding and account, across a database restore, while
     * the mark lasts (`lib/owner-notice-markers.ts`): the notice reads its mark
     * in `markers` first, mails only the owners whose keyed digest the mark
     * does not hold, and adds a digest for each owner a copy went to. So an
     * owner a restore seats again, whom the first send never reached, is told
     * by the next call, and no owner told is told twice. A mark that cannot be
     * read is no reason to keep the owners from hearing, so every owner is
     * mailed; the mark is read once more before the write and added to when it
     * is there, and written afresh only when it still cannot be read. One that
     * cannot be written costs at most one more copy each after a restore. With
     * no key (`CIRE_OWNER_NOTICE_MARK_SECRET`) every owner is mailed and no
     * mark is read or written. Neither failure reaches the erasure, and no line
     * or span here names an id.
     */
    payoutHolderErased(input: {
      readonly weddingId: string;
      readonly accountId: string;
      readonly erasedProfileIds: ReadonlyArray<string>;
      readonly markers: OwnerNoticeMarkerStore;
    }): Effect.Effect<void, never, DbService> {
      const kind = "payout_holder_erased" as const;
      const markId = { kind, weddingId: input.weddingId, accountId: input.accountId };
      /**
       * One call to the marks, traced and counted. Any failure, a crash
       * included, is logged by its reason alone (`defect` for a crash) and
       * answered with `orElse`.
       */
      const markerCall = <A, B>(
        op: OwnerNoticeMarkerOp,
        call: Effect.Effect<A, OwnerNoticeMarkerError>,
        orElse: B,
      ): Effect.Effect<A | B> =>
        call.pipe(
          Effect.tap(() => Effect.sync(() => metricOwnerNoticeMarkerCall(op, "ok"))),
          Effect.catchCause((cause) => {
            const error = Cause.squash(cause);
            const reason = error instanceof OwnerNoticeMarkerError ? error.reason : "defect";
            return Effect.logError(`owner notice marker ${op} failed`).pipe(
              Effect.annotateLogs({ kind, reason }),
              Effect.andThen(Effect.sync(() => metricOwnerNoticeMarkerCall(op, "failed"))),
              Effect.as(orElse),
            );
          }),
          Effect.withSpan(`cire.ownerNotice.marker.${op}`, { attributes: { kind } }),
        );
      // Built on each run, so a store that throws does so inside the notice.
      const readMark = markerCall(
        "read",
        Effect.suspend(() => input.markers.read(markId)),
        "unread" as const,
      );
      return Effect.gen(function* () {
        const first = yield* readMark;
        const told = new Set(first === "unread" || first === null ? [] : first.told);
        /** An owner's keyed digest, or null with no key: then nobody counts as told. */
        const digestOf = (owner: string) =>
          Effect.suspend(() => input.markers.digest(input.weddingId, owner)).pipe(
            Effect.catchCause(() => Effect.succeed(null)),
          );
        const delivery = yield* deliverTracked(kind, input.weddingId, "", new Date(), () =>
          Effect.gen(function* () {
            const wedding = yield* weddingOwners(input.weddingId);
            if (!wedding) return null;
            const erased = new Set(input.erasedProfileIds);
            const owners = wedding.owners.filter((id) => !erased.has(id));
            const untold: string[] = [];
            for (const owner of owners) {
              const digest = yield* digestOf(owner);
              if (digest === null || !told.has(digest)) untold.push(owner);
            }
            if (owners.length > 0 && untold.length === 0) return "already_sent" as const;
            const recipients: Recipient<"owner">[] = untold.map((osnProfileId) => ({
              osnProfileId,
              audience: "owner" as const,
            }));
            // One data object for every copy: the batch sender renders a shared
            // object once.
            const data = {
              weddingName: wedding.name,
              moneyGiftsUrl: `${deps.portalUrl}/#/w/${encodeURIComponent(input.weddingId)}/registry/settings`,
            };
            const render: RenderFor<"owner"> = (_recipient, to) => ({
              template: "registry-payout-holder-erased",
              to,
              data,
            });
            return { recipients, named: [], render };
          }),
        );
        if (delivery.sentTo.length === 0) return;
        // A first read that failed may have hidden a mark: read once more and,
        // if one is there, add to it rather than write over the owners it holds.
        const again = first === "unread" ? yield* readMark : null;
        const next = new Set(again !== null && again !== "unread" ? again.told : told);
        for (const owner of delivery.sentTo) {
          const digest = yield* digestOf(owner);
          if (digest !== null) next.add(digest);
        }
        yield* markerCall(
          "write",
          input.markers.mark({ v: 1, ...markId, at: Date.now(), told: [...next].toSorted() }),
          undefined,
        );
      }).pipe(
        // The notice can run inline, on the erasure's own fiber: nothing in
        // it may fail the erasure. The failure's tag only, as `deliver` logs.
        Effect.catchCause((cause) =>
          Effect.logWarning("owner notice failed").pipe(
            Effect.annotateLogs({ kind, error: errorTag(Cause.squash(cause)) }),
          ),
        ),
      );
    },

    /**
     * An upgrade payment cire could not grant was refunded, and Stripe
     * accepted it. Answers whether any owner was mailed.
     */
    refundIssued(input: RefundNotice): Effect.Effect<boolean, never, DbService> {
      return deliver("upgrade_refund", input.weddingId, "", new Date(), () =>
        Effect.gen(function* () {
          const wedding = yield* weddingOwners(input.weddingId);
          if (!wedding) return null;
          const recipients: Recipient[] = wedding.owners.map((osnProfileId) => ({
            osnProfileId,
            audience: "owner" as const,
          }));
          const amount =
            input.amountMinor === null || input.currency === null
              ? null
              : formatMinor(input.amountMinor, input.currency);
          const render: RenderFor = (_recipient, to) => ({
            template: "upgrade-refund",
            to,
            data: {
              weddingName: wedding.name,
              tierName: input.tier === null ? null : TIER_NAMES[input.tier],
              amount,
              contactEmail: LEGAL_ENTITY.supportEmail,
              portalUrl: deps.portalUrl,
            },
          });
          return { recipients, named: [], render };
        }),
      ).pipe(Effect.map((result) => result === "sent"));
    },
  };
}

/** A failure's `_tag`, or `defect` for anything without one. */
function errorTag(error: unknown): string {
  if (typeof error === "object" && error !== null && "_tag" in error) {
    const tag = (error as { _tag: unknown })._tag;
    if (typeof tag === "string") return tag;
  }
  return "defect";
}

/** How a notice ended, and the recipients a copy went to. */
interface Delivery {
  readonly result: OwnerNoticeResult;
  /** Each recipient whose address a sent copy carried; empty unless the result is `sent`. */
  readonly sentTo: ReadonlyArray<string>;
}

const notSent = (result: Exclude<OwnerNoticeResult, "sent">): Delivery => ({
  result,
  sentTo: [],
});

type RenderFor<A extends string = Audience> = (
  recipient: Recipient<A>,
  to: string,
  displays: ReadonlyMap<string, { handle: string; displayName: string | null }>,
) => SendEmailInput;

export type OwnerNotices = ReturnType<typeof createOwnerNotices>;

/**
 * Run a notice after the response, through the Worker's `waitUntil` when the
 * request has one, or inline otherwise (tests, the Bun dev server). Either way
 * it cannot fail the request.
 */
export function dispatchNotice(
  request: Request,
  notice: Effect.Effect<void, never, never>,
): Effect.Effect<void> {
  const waitUntil = getWaitUntil(request);
  if (!waitUntil) return notice;
  return Effect.sync(() => waitUntil(runCire(notice)));
}
