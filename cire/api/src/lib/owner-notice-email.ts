import { ownerNoticeBudget, weddingHosts, weddings } from "@cire/db";
import { EmailError, EmailService } from "@shared/email";
import type { EmailTemplateData, SendEmailInput } from "@shared/email";
import { LEGAL_ENTITY } from "@shared/legal";
import { Temporal } from "@shared/temporal";
import { and, eq, lt, sql } from "drizzle-orm";
import { Cause, Effect, type Layer } from "effect";

import { commitBatchResults, DbService, dbQuery } from "../db";
import { metricOwnerNotice, metricOwnerNoticeMarkerCall } from "../metrics";
import type { OwnerNoticeKind, OwnerNoticeMarkerOp, OwnerNoticeResult } from "../metrics";
import { runCire } from "../observability";
import type { HostRole } from "../services/hosts";
import type { OsnOrganiserEmailLookup, OsnProfileDisplayResolver } from "../services/osn-bridge";
import type { RetireReason } from "../services/registry";
import type { RefundNotice, RefundNoticeResult } from "../services/upgrades";
import { getWaitUntil } from "./execution-ctx";
import { formatMinor } from "./money";
import { noticeBudgetDay, noticeBudgetKey } from "./notice-budget";
import { OwnerNoticeMarkerError, type OwnerNoticeMarkerStore } from "./owner-notice-markers";

const OWNER_NOTICE_EMAILS_PER_DAY = 30;

const TIER_NAMES = { gold: "Gold", crimson: "Crimson" } as const;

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
  readonly subjectSeat?: {
    readonly addedByOsnProfileId: string;
    readonly createdAt: Temporal.Instant;
  };
  /** Defaults to now; a test passes a fixed clock. */
  readonly now?: Temporal.Instant;
}

interface DeleteStartedInput {
  readonly weddingId: string;
  readonly actorOsnProfileId: string;
  readonly restoreUntil: Temporal.Instant;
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
  readonly now?: Temporal.Instant;
}

function mailsSubject(input: OwnerChangedInput): boolean {
  if (input.change === "added" || input.change === "promoted") return false;
  if (input.actorOsnProfileId === input.subjectOsnProfileId) return true;
  const seat = input.subjectSeat;
  if (!seat || seat.addedByOsnProfileId !== input.actorOsnProfileId) return true;
  const now = input.now ?? Temporal.Now.instant();
  return now.epochMilliseconds - seat.createdAt.epochMilliseconds >= FRESH_SEAT_MS;
}

interface Recipient<A extends string = Audience> {
  readonly osnProfileId: string;
  readonly audience: A;
  readonly unbudgeted?: true;
}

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
export function formatRestoreUntil(at: Temporal.Instant): string {
  return `${RESTORE_FORMAT.format(at.epochMilliseconds)} UTC`;
}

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

interface OwnerSeat {
  readonly osnProfileId: string;
  readonly addedByOsnProfileId: string;
  readonly createdAt: Temporal.Instant;
}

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

  const spend = (keys: readonly string[], wanted: number, now: Temporal.Instant) =>
    Effect.gen(function* () {
      const db = yield* DbService;
      const day = noticeBudgetDay(now);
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

  const sendAll = (inputs: readonly SendEmailInput[], onNoneSent: () => void) =>
    Effect.gen(function* () {
      const email = yield* EmailService;
      if (email.sendBatch) {
        yield* email
          .sendBatch(inputs)
          .pipe(
            Effect.tapError((error) =>
              refusedOutright(error) ? Effect.sync(onNoneSent) : Effect.void,
            ),
          );
        return;
      }
      yield* Effect.forEach(inputs, (input) => email.send(input), {
        concurrency: 4,
        discard: true,
      });
    }).pipe(Effect.provide(deps.emailLayer));

  const deliverTracked = <A extends string>(
    kind: OwnerNoticeKind,
    weddingId: string,
    actorOsnProfileId: string,
    now: Temporal.Instant,
    build: () => Effect.Effect<
      { recipients: Recipient<A>[]; named: string[]; render: RenderFor<A> } | "already_sent" | null,
      never,
      DbService
    >,
  ): Effect.Effect<Delivery, never, DbService> => {
    const where = kind === "payout_holder_erased" ? { kind } : { weddingId, kind };
    let maySend = false;
    return Effect.gen(function* () {
      const plan = yield* build();
      if (plan === "already_sent") return notSent("already_sent");
      if (!plan || plan.recipients.length === 0) return notSent("no_recipients");

      const [answer, displays] = yield* resolve(
        plan.recipients.map((r) => r.osnProfileId),
        plan.named,
      );
      if (!answer.answered && answer.emails.size === 0) return notSent("failed");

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

      const keys =
        kind === "delete_started"
          ? [noticeBudgetKey.actor(actorOsnProfileId)]
          : kind === "upgrade_refund"
            ? [noticeBudgetKey.refund(weddingId)]
            : kind === "payout_retired"
              ? [noticeBudgetKey.retire(weddingId)]
              : kind === "owner_left" || kind === "payout_holder_erased"
                ? [noticeBudgetKey.wedding(weddingId)]
                : [noticeBudgetKey.wedding(weddingId), noticeBudgetKey.actor(actorOsnProfileId)];
      const allowed = yield* spend(keys, inputs.length, now);
      const budgeted = [...unbudgeted, ...inputs.slice(0, allowed)];
      if (budgeted.length === 0) return notSent("throttled");
      yield* Effect.annotateCurrentSpan({
        recipients: budgeted.length,
        over_budget: inputs.length - allowed,
      });

      maySend = true;
      yield* sendAll(
        budgeted.map(({ input }) => input),
        () => {
          maySend = false;
        },
      );
      return {
        result: "sent",
        sentTo: budgeted.flatMap(({ reaches }) => reaches),
        unsure: false,
      } as const;
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("owner notice failed").pipe(
          Effect.annotateLogs({ ...where, error: errorTag(Cause.squash(cause)) }),
          Effect.map(() => ({ ...notSent("failed"), unsure: maySend })),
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

  const deliverVoid = <A extends string>(...args: Parameters<typeof deliverTracked<A>>) =>
    deliverTracked<A>(...args).pipe(Effect.asVoid);

  return {
    ownerChanged(input: OwnerChangedInput): Effect.Effect<void, never, DbService> {
      const now = input.now ?? Temporal.Now.instant();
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

    ownerLeft(input: {
      readonly weddingId: string;
      readonly leaverOsnProfileId: string;
    }): Effect.Effect<void, never, DbService> {
      return deliverVoid(
        "owner_left",
        input.weddingId,
        input.leaverOsnProfileId,
        Temporal.Now.instant(),
        () =>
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

    deleteStarted(input: DeleteStartedInput): Effect.Effect<void, never, DbService> {
      return deliverVoid(
        "delete_started",
        input.weddingId,
        input.actorOsnProfileId,
        Temporal.Now.instant(),
        () =>
          Effect.gen(function* () {
            const wedding = yield* weddingOwners(input.weddingId);
            if (!wedding) return null;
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

    payoutRetired(input: PayoutRetiredInput): Effect.Effect<void, never, DbService> {
      const now = input.now ?? Temporal.Now.instant();
      return deliverVoid("payout_retired", input.weddingId, input.actorOsnProfileId, now, () =>
        Effect.gen(function* () {
          const wedding = yield* weddingOwnerSeats(input.weddingId);
          if (!wedding) return null;
          const named = input.handToOsnProfileId;
          const holder = input.holderOsnProfileId;
          const freshlySeated = (seat: OwnerSeat) =>
            seat.addedByOsnProfileId === input.actorOsnProfileId &&
            now.epochMilliseconds - seat.createdAt.epochMilliseconds < FRESH_SEAT_MS;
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
                ? {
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

    payoutHolderErased(input: {
      readonly weddingId: string;
      readonly accountId: string;
      readonly erasedProfileIds: ReadonlyArray<string>;
      readonly markers: OwnerNoticeMarkerStore;
    }): Effect.Effect<void, never, DbService> {
      const kind = "payout_holder_erased" as const;
      const markId = { kind, weddingId: input.weddingId, accountId: input.accountId };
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
      const readMark = markerCall(
        "read",
        Effect.suspend(() => input.markers.read(markId)),
        "unread" as const,
      );
      return Effect.gen(function* () {
        const first = yield* readMark;
        const told = new Set(first === "unread" || first === null ? [] : first.told);
        const digestOf = (owner: string) =>
          Effect.suspend(() => input.markers.digest(input.weddingId, owner)).pipe(
            Effect.catchCause(() => Effect.succeed(null)),
          );
        const delivery = yield* deliverTracked(
          kind,
          input.weddingId,
          "",
          Temporal.Now.instant(),
          () =>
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
        const again = first === "unread" ? yield* readMark : null;
        const next = new Set(again !== null && again !== "unread" ? again.told : told);
        for (const owner of delivery.sentTo) {
          const digest = yield* digestOf(owner);
          if (digest !== null) next.add(digest);
        }
        yield* markerCall(
          "write",
          input.markers.mark({
            v: 1,
            ...markId,
            at: Temporal.Now.instant().epochMilliseconds,
            told: [...next].toSorted(),
          }),
          undefined,
        );
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("owner notice failed").pipe(
            Effect.annotateLogs({ kind, error: errorTag(Cause.squash(cause)) }),
          ),
        ),
      );
    },

    refundIssued(input: RefundNotice): Effect.Effect<RefundNoticeResult, never, DbService> {
      return deliverTracked("upgrade_refund", input.weddingId, "", Temporal.Now.instant(), () =>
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
      ).pipe(
        Effect.map(({ result, unsure }) =>
          result === "sent" ? "sent" : unsure ? "unknown" : "not_sent",
        ),
      );
    },
  };
}

function errorTag(error: unknown): string {
  if (typeof error === "object" && error !== null && "_tag" in error) {
    const tag = (error as { _tag: unknown })._tag;
    if (typeof tag === "string") return tag;
  }
  return "defect";
}

interface Delivery {
  readonly result: OwnerNoticeResult;
  readonly sentTo: ReadonlyArray<string>;
  readonly unsure: boolean;
}

const notSent = (result: Exclude<OwnerNoticeResult, "sent">): Delivery => ({
  result,
  sentTo: [],
  unsure: false,
});

const refusedOutright = (error: EmailError): boolean =>
  error.reason === "render_failed" || (error.status !== undefined && error.status < 500);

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
