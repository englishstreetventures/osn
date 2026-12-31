import { weddingHosts, weddings } from "@cire/db";
import { toEpochSeconds } from "@cire/db/instant";
import { Temporal } from "@shared/temporal";
import { epochMillisecondsToIso } from "@shared/temporal/iso";
import { and, asc, eq, isNull, or, sql } from "drizzle-orm";
import { Data, Effect } from "effect";

import { commitBatch, DbService, dbQuery } from "../db";
import { RESTORE_WINDOW_S, restoreUntil } from "../db/live-wedding";
import { slugifyDisplayName } from "../lib/slug";
import { metricWeddingCreated } from "../metrics";
import { policyFor } from "../middleware/wedding-role";
import type { OnboardingStep } from "../schemas/onboarding";
import type { CodeStyle } from "./family-code";
import { normaliseHostRole } from "./hosts";
import type { WeddingRole } from "./hosts";
import { creationBoundAt, creationBoundColumns, type GuestDataBound } from "./retention";
import { capForTier, normaliseTier } from "./tiers";
import type { Tier } from "./tiers";

type WeddingSummary = {
  id: string;
  slug: string;
  displayName: string;
  /** The caller's role on this wedding — the app-layer role of their seat,
   *  `owner` included. Lets the portal label each wedding and gate
   *  write/management surfaces; the API gates remain the enforcement, so a
   *  portal that does not recognise a role may mislabel it but can never widen
   *  what it reaches. */
  role: WeddingRole;
  /** The wedding's plan tier — what the portal locks modules by. */
  tier: Tier;
  /** `premium_templates` where the wedding may use them, which the invite
   *  builder reads. Merged in by the route — see `listedEntitlements`. */
  entitlements: "premium_templates"[];
  /** The guest ceiling the tier gives the wedding. */
  guestCap: number;
  /** Set only when the guest-data sweep is within 90 days of deleting the
   *  wedding's guest data by its creation, or past that point, and only for a
   *  seat that can set the events' dates (owner, editor). The route fills in
   *  the events' names. */
  guestDataBound?: GuestDataBound;
  /** The page setup has reached. Set only while the wedding is in setup, and
   *  only for an owner, the one seat that can save it. */
  setup?: { step: OnboardingStep };
};

/** A soft-deleted wedding its owner can still restore, as the list shows it. */
type DeletedWeddingSummary = {
  id: string;
  slug: string;
  displayName: string;
  deletedAt: Temporal.Instant;
  restoreUntil: Temporal.Instant;
};

/** The organiser's weddings: live ones to open, deleted ones to restore. */
type MemberWeddings = {
  weddings: WeddingSummary[];
  /** Only weddings the caller OWNS, and only inside the restore window. Never
   *  in `weddings`, so no reader of that list can open a deleted wedding. */
  deleted: DeletedWeddingSummary[];
};

class WeddingCreateError extends Data.TaggedError("WeddingCreateError")<{
  readonly reason: string;
  readonly cause?: unknown;
}> {}

const FIRST_SETUP_STEP: OnboardingStep = "partner";

function mintWeddingId(): string {
  return `wed_${crypto.randomUUID().replace(/-/g, "")}`;
}

export const weddingsService = {
  /**
   * Every wedding the given OSN profile can reach — one per seat they hold,
   * owned or co-hosted — oldest seat first, each tagged with that seat's role
   * (legacy `host` normalised to `editor`) so the portal can label it and gate
   * write + management surfaces. One query: a profile holds at most one seat
   * per wedding, so the join yields each wedding once.
   *
   * A soft-deleted wedding is never in `weddings`. It comes back in `deleted`
   * only to an owner, and only until its restore window closes; every other
   * seat loses it the moment it is deleted.
   *
   * The same statement says where each wedding stands against the guest-data
   * sweep's three years from creation (`creationBoundColumns`), so an owner or
   * editor is warned of it with no extra read.
   */
  listForMember(
    osnProfileId: string,
    now: Temporal.Instant = Temporal.Now.instant(),
  ): Effect.Effect<MemberWeddings, never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const windowStartS = toEpochSeconds(now) - RESTORE_WINDOW_S;
      const bound = creationBoundColumns(now);
      const rows = yield* dbQuery(() =>
        db
          .select({
            id: weddings.id,
            slug: weddings.slug,
            displayName: weddings.displayName,
            tier: weddings.tier,
            role: weddingHosts.role,
            deletedAt: weddings.deletedAt,
            onboardingStep: weddings.onboardingStep,
            onboardingCompletedAt: weddings.onboardingCompletedAt,
            boundState: bound.state,
            boundNoEvents: bound.noEvents,
            boundCreatedAt: bound.createdAt,
          })
          .from(weddingHosts)
          .innerJoin(weddings, eq(weddingHosts.weddingId, weddings.id))
          .where(
            and(
              eq(weddingHosts.osnProfileId, osnProfileId),
              or(
                isNull(weddings.deletedAt),
                and(eq(weddingHosts.role, "owner"), sql`${weddings.deletedAt} > ${windowStartS}`),
              ),
            ),
          )
          .orderBy(asc(weddingHosts.createdAt))
          .limit(200)
          .all(),
      );
      const live: WeddingSummary[] = [];
      const deleted: DeletedWeddingSummary[] = [];
      for (const w of rows) {
        if (w.deletedAt === null) {
          const tier = normaliseTier(w.tier);
          const role = normaliseHostRole(w.role);
          const summary: WeddingSummary = {
            id: w.id,
            slug: w.slug,
            displayName: w.displayName,
            role,
            tier,
            entitlements: [],
            guestCap: capForTier(tier),
          };
          if (w.boundState !== null && policyFor(role).capabilities.includes("editor")) {
            summary.guestDataBound = {
              state: w.boundState,
              reason: w.boundNoEvents ? "no-events" : "unreadable-date",
              from: epochMillisecondsToIso(creationBoundAt(w.boundCreatedAt).epochMilliseconds),
              events: [],
              eventCount: 0,
            };
          }
          if (
            w.onboardingStep !== null &&
            w.onboardingCompletedAt === null &&
            policyFor(role).capabilities.includes("manage")
          ) {
            summary.setup = { step: w.onboardingStep };
          }
          live.push(summary);
        } else {
          deleted.push({
            id: w.id,
            slug: w.slug,
            displayName: w.displayName,
            deletedAt: w.deletedAt,
            restoreUntil: restoreUntil(w.deletedAt),
          });
        }
      }
      return { weddings: live, deleted };
    }).pipe(Effect.withSpan("cire.wedding.listForMember"));
  },

  /**
   * Create a new wedding owned by the caller. Generates the id + a unique slug
   * (base slug from the display name, plus a short random suffix to avoid
   * collisions with another owner's wedding of the same name — slug is globally
   * unique) and lands on the chosen `codeStyle` (default `secure`). The owner is
   * taken from the verified OSN token upstream, never from the request body; the
   * style is validated against the `["simple","secure"]` enum at the schema
   * boundary before reaching here.
   *
   * The wedding row and the caller's `owner` seat commit in one batch, so no
   * wedding ever exists without an owner. The seat names its own holder as the
   * one who added it.
   *
   * It starts in setup at the partner page, as its names are what created it.
   *
   * Every attempt writes the same wedding id under a new slug, so an attempt
   * that landed though its answer was lost is found by that id and answered,
   * and never made twice.
   */
  createForOwner(
    osnProfileId: string,
    displayName: string,
    codeStyle: CodeStyle = "secure",
  ): Effect.Effect<WeddingSummary, WeddingCreateError, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const trimmed = displayName.trim();
      const base = slugifyDisplayName(trimmed);
      const now = Temporal.Now.instant();
      const id = mintWeddingId();
      const summaryAt = (slug: string): WeddingSummary => ({
        id,
        slug,
        displayName: trimmed,
        role: "owner",
        tier: "ivory",
        entitlements: [],
        guestCap: capForTier("ivory"),
        setup: { step: FIRST_SETUP_STEP },
      });

      const MAX_ATTEMPTS = 5;
      for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
        const suffix = crypto.randomUUID().replace(/-/g, "").slice(0, 6);
        const slug = `${base}-${suffix}`;

        const result = yield* Effect.tryPromise(() =>
          commitBatch(db, [
            db.insert(weddings).values({
              id,
              slug,
              displayName: trimmed,
              codeStyle,
              onboardingStep: FIRST_SETUP_STEP,
              createdAt: now,
              updatedAt: now,
            }),
            db.insert(weddingHosts).values({
              id: `whost_${crypto.randomUUID()}`,
              weddingId: id,
              osnProfileId,
              addedByOsnProfileId: osnProfileId,
              role: "owner",
              createdAt: now,
            }),
          ]),
        ).pipe(
          Effect.map(() => ({ ok: true as const })),
          Effect.catch((cause) => Effect.succeed({ ok: false as const, cause })),
        );

        if (result.ok) return summaryAt(slug);

        const landed = yield* Effect.tryPromise(async () =>
          db.select({ slug: weddings.slug }).from(weddings).where(eq(weddings.id, id)).all(),
        ).pipe(Effect.orElseSucceed(() => []));
        if (landed[0]) return summaryAt(landed[0].slug);
        if (attempt === MAX_ATTEMPTS - 1) {
          yield* Effect.logError("wedding create failed", { reason: "insert" });
          return yield* new WeddingCreateError({ reason: "insert", cause: result.cause });
        }
      }
      return yield* new WeddingCreateError({ reason: "exhausted" });
    }).pipe(
      Effect.tap(() => Effect.sync(() => metricWeddingCreated("ok"))),
      Effect.tapError(() => Effect.sync(() => metricWeddingCreated("error"))),
      Effect.withSpan("cire.wedding.createForOwner"),
    );
  },
};
