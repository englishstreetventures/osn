import { registrySettings, weddings } from "@cire/db";
import { isCountryCode, isCurrencyCode } from "@cire/places";
import { Temporal } from "@shared/temporal";
import { and, eq, isNotNull, ne, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { Data, Effect } from "effect";

import { commitBatchResults, DbService, dbQuery, outerColumn } from "../db";
import { isRsvpClosed } from "../lib/rsvp-deadline";
import { hasMonthPassed } from "../lib/wedding-month";
import { metricWeddingSettingsSaved } from "../metrics";
import type { UpdateSettingsBody } from "../schemas/settings";
import { showsNothing } from "../schemas/wedding-name";
import type { CodeStyle } from "./family-code";
import { peopleCountSql } from "./hosts";
import { reanchorTemplateDueDates } from "./tasks";
import { normaliseTier, PLAN_LIMITS, realGuestCountSql } from "./tiers";
import type { Tier } from "./tiers";

/** The wedding profile as the Settings surface reads/writes it. Superset of
 *  `WeddingSummary` (the list shape) — everything an organiser edits here.
 *  Deliberately location-free: an event's place is its venue name and
 *  free-text `address`, so the wedding holds only the MAIN currency +
 *  budget. */
type WeddingProfile = {
  id: string;
  slug: string;
  displayName: string;
  /** Where the couple are based, an ISO 3166 code, or null while they have not said. */
  country: string | null;
  /** The month the wedding starts in (`YYYY-MM`), or null while not decided. */
  weddingMonth: string | null;
  // DEFER: weddingDate, the month's 1st, is answered beside weddingMonth until englishstreetventures/osn#2979 lands.
  weddingDate: string | null;
  guestCountEstimate: number | null;
  currency: string;
  budgetTotalMinor: number | null;
  /** The "kindly respond by" date (`YYYY-MM-DD`), or null for no deadline. The
   *  only field here guests feel: past it the invite stops accepting RSVPs. */
  rsvpDeadline: string | null;
  /** IANA zone `rsvpDeadline`'s day is measured in; null ⇒ UTC at read time.
   *  Always null when `rsvpDeadline` is (see `update`). */
  rsvpDeadlineTimezone: string | null;
  /** The style new household codes are made in. */
  codeStyle: CodeStyle;
};

/** The wedding's plan, what is used of it, and the limits of every plan. */
interface PlanUse {
  tier: Tier;
  /** Real guests: the host-preview household never counts. */
  guests: number;
  /** Everyone who counts towards the people limit, which leaves out the first
   *  two owners. */
  people: number;
  limits: Record<Tier, { guests: number; people: number }>;
}

export class WeddingNotFound extends Data.TaggedError("WeddingNotFound")<{
  readonly weddingId: string;
}> {}

class SettingsWriteError extends Data.TaggedError("SettingsWriteError")<{
  readonly reason: string;
  readonly cause?: unknown;
}> {}

class WeddingNameShowsNothing extends Data.TaggedError("WeddingNameShowsNothing") {}

class RsvpDeadlineInPast extends Data.TaggedError("RsvpDeadlineInPast")<{
  readonly date: string;
  readonly timezone: string | null;
}> {}

class UnknownCountry extends Data.TaggedError("UnknownCountry") {}

class UnknownCurrency extends Data.TaggedError("UnknownCurrency") {}

class WeddingMonthInPast extends Data.TaggedError("WeddingMonthInPast") {}
class RsvpDeadlineMoved extends Data.TaggedError("RsvpDeadlineMoved") {}

/**
 * The patch would change the wedding's currency while money gifts are on and
 * the connected Stripe account settles in another currency, or has not said
 * which. 409-class.
 *
 * Every gift is charged in the wedding's currency, and money gifts can only be
 * switched on while the account settles in that same currency
 * (`registryService.updateSettings`). Changing the currency underneath them
 * would leave guests paying into an account that converts each gift on Stripe's
 * terms. The couple turn money gifts off first; switching them back on checks
 * the new currency.
 */
export class CurrencyLockedByCashGifts extends Data.TaggedError("CurrencyLockedByCashGifts") {}

class BudgetCurrencyChanged extends Data.TaggedError("BudgetCurrencyChanged")<{
  readonly currency: string;
  readonly budgetTotalMinor: number | null;
}> {}

const PROFILE_COLUMNS = {
  id: weddings.id,
  slug: weddings.slug,
  displayName: weddings.displayName,
  country: weddings.country,
  weddingMonth: weddings.weddingMonth,
  guestCountEstimate: weddings.guestCountEstimate,
  currency: weddings.currency,
  budgetTotalMinor: weddings.budgetTotalMinor,
  rsvpDeadline: weddings.rsvpDeadline,
  rsvpDeadlineTimezone: weddings.rsvpDeadlineTimezone,
  codeStyle: weddings.codeStyle,
};

type SettingsSaveError =
  | WeddingNotFound
  | SettingsWriteError
  | WeddingNameShowsNothing
  | RsvpDeadlineInPast
  | RsvpDeadlineMoved
  | UnknownCountry
  | UnknownCurrency
  | WeddingMonthInPast
  | CurrencyLockedByCashGifts
  | BudgetCurrencyChanged;

type SettingsPatch = UpdateSettingsBody & {
  readonly budgetTotalTypedIn?: string;
};

type SavedProfile = Omit<WeddingProfile, "weddingDate">;

const withLegacyDate = (profile: SavedProfile): WeddingProfile => ({
  ...profile,
  // DEFER: weddingDate is answered beside weddingMonth until englishstreetventures/osn#2979 lands.
  weddingDate: profile.weddingMonth === null ? null : `${profile.weddingMonth}-01`,
});

const monthIn = (patch: UpdateSettingsBody): string | null | undefined => {
  if (patch.weddingMonth !== undefined) return patch.weddingMonth;
  // DEFER: weddingDate alone sets the month until englishstreetventures/osn#2979 lands.
  if (patch.weddingDate === undefined || patch.weddingDate === null) return patch.weddingDate;
  return patch.weddingDate.slice(0, 7);
};

const giftsSettleIn = (currency: string): SQL =>
  sql`not exists (select 1 from ${registrySettings} where ${registrySettings.weddingId} = ${outerColumn(weddings.id)} and ${registrySettings.cashGiftsEnabled} = 1 and ${registrySettings.stripeAccountId} is not null and (${registrySettings.stripeDefaultCurrency} is null or upper(${registrySettings.stripeDefaultCurrency}) <> ${currency}))`;

type StartingCurrency = NonNullable<UpdateSettingsBody["startingCurrency"]>;

const movedFrom = ({ from, to }: StartingCurrency): SQL<string> =>
  sql`case when ${weddings.currency} = ${from} and ${weddings.budgetTotalMinor} is null then ${to} else ${weddings.currency} end`;

const startingCurrencyIn = (patch: UpdateSettingsBody): StartingCurrency | undefined =>
  patch.currency === undefined ? patch.startingCurrency : undefined;

const deadlineAfter = (patch: UpdateSettingsBody, current: WeddingProfile) => {
  const { rsvpDeadline: date = current.rsvpDeadline } = patch;
  const { rsvpDeadlineTimezone: timezone = current.rsvpDeadlineTimezone } = patch;
  const isSent = patch.rsvpDeadline !== undefined || patch.rsvpDeadlineTimezone !== undefined;
  const hasPassed = isSent && date !== null && isRsvpClosed(date, timezone, Temporal.Now.instant());
  return { date, timezone, isSent, hasPassed };
};

const passedMonthIn = (patch: UpdateSettingsBody): string | null => {
  const month = monthIn(patch);
  return month && hasMonthPassed(month, Temporal.Now.instant()) ? month : null;
};

const refuseNewValues = (patch: SettingsPatch, current: WeddingProfile) =>
  Effect.gen(function* () {
    const { displayName, country, currency, budgetTotalTypedIn } = patch;
    if (budgetTotalTypedIn !== undefined && budgetTotalTypedIn !== current.currency) {
      return yield* new BudgetCurrencyChanged({
        currency: current.currency,
        budgetTotalMinor: current.budgetTotalMinor,
      });
    }
    if (
      displayName !== undefined &&
      showsNothing(displayName) &&
      displayName.trim() !== current.displayName.trim()
    ) {
      return yield* new WeddingNameShowsNothing();
    }
    if (country && country !== current.country && !isCountryCode(country)) {
      return yield* new UnknownCountry();
    }
    const starting = startingCurrencyIn(patch);
    if (currency !== undefined && currency !== current.currency && !isCurrencyCode(currency)) {
      return yield* new UnknownCurrency();
    }
    if (starting && !isCurrencyCode(starting.to)) return yield* new UnknownCurrency();
    const month = passedMonthIn(patch);
    if (month !== null && month !== current.weddingMonth) return yield* new WeddingMonthInPast();
    const { date, timezone, hasPassed } = deadlineAfter(patch, current);
    const isMoved = date !== current.rsvpDeadline || timezone !== current.rsvpDeadlineTimezone;
    if (hasPassed && isMoved) return yield* new RsvpDeadlineInPast({ date: date!, timezone });
  });

const stillHolds = (patch: SettingsPatch, current: WeddingProfile): (SQL | undefined)[] => {
  const { country, currency, budgetTotalTypedIn } = patch;
  const starting = startingCurrencyIn(patch);
  const month = passedMonthIn(patch);
  const deadline = deadlineAfter(patch, current);
  return [
    budgetTotalTypedIn === undefined ? undefined : eq(weddings.currency, budgetTotalTypedIn),
    country && !isCountryCode(country) ? eq(weddings.country, country) : undefined,
    currency === undefined
      ? undefined
      : or(
          eq(weddings.currency, currency),
          isCurrencyCode(currency) ? giftsSettleIn(currency) : undefined,
        ),
    starting &&
      or(
        ne(weddings.currency, starting.from),
        isNotNull(weddings.budgetTotalMinor),
        giftsSettleIn(starting.to),
      ),
    month !== null ? eq(weddings.weddingMonth, month) : undefined,
    deadline.hasPassed
      ? and(
          eq(weddings.rsvpDeadline, deadline.date!),
          sql`${weddings.rsvpDeadlineTimezone} is ${deadline.timezone}`,
        )
      : undefined,
  ];
};

export const weddingSettingsService = {
  /**
   * The wedding's profile. The caller has already passed a per-`:weddingId`
   * authz gate, so a miss means the row vanished between the gate and this
   * read — surfaced as the same 404.
   */
  get(weddingId: string): Effect.Effect<WeddingProfile, WeddingNotFound, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const [row] = yield* dbQuery(() =>
        db.select(PROFILE_COLUMNS).from(weddings).where(eq(weddings.id, weddingId)).limit(1).all(),
      );
      if (!row) return yield* new WeddingNotFound({ weddingId });
      return withLegacyDate(row);
    }).pipe(Effect.withSpan("cire.wedding_settings.get"));
  },

  /**
   * {@link weddingSettingsService.get} with the wedding's plan beside it: the
   * tier, how many guests and people the wedding holds, and every tier's
   * limits. One statement, so the counts and the tier are of the same moment.
   */
  getWithPlan(
    weddingId: string,
  ): Effect.Effect<{ wedding: WeddingProfile; plan: PlanUse }, WeddingNotFound, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const [row] = yield* dbQuery(() =>
        db
          .select({
            ...PROFILE_COLUMNS,
            tier: weddings.tier,
            guests: realGuestCountSql(weddingId),
            people: peopleCountSql(weddingId),
          })
          .from(weddings)
          .where(eq(weddings.id, weddingId))
          .limit(1)
          .all(),
      );
      if (!row) return yield* new WeddingNotFound({ weddingId });
      const { tier, guests, people, ...profile } = row;
      return {
        wedding: withLegacyDate(profile),
        plan: { tier: normaliseTier(tier), guests, people, limits: PLAN_LIMITS },
      };
    }).pipe(Effect.withSpan("cire.wedding_settings.getWithPlan"));
  },

  /**
   * Apply a validated settings patch (PATCH semantics: only provided fields
   * change; explicit `null` clears a nullable column). The patch has already
   * passed the schema boundary, so every value is shape-valid. A `displayName`
   * that shows nothing is the exception: sent back as it is stored it changes
   * nothing, and any other is refused. The SLUG is
   * never written here — renaming would free the old slug for another
   * organiser to claim while printed invite links still point at it;
   * a rename feature needs slug tombstoning first. Answers the profile as
   * saved; {@link weddingSettingsService.save} also says whether the save
   * re-dated any checklist task.
   */
  update(
    weddingId: string,
    patch: SettingsPatch,
    updatedByOsnProfileId: string,
  ): Effect.Effect<WeddingProfile, SettingsSaveError, DbService> {
    return weddingSettingsService
      .save(weddingId, patch, updatedByOsnProfileId)
      .pipe(Effect.map(({ wedding }) => wedding));
  },

  /**
   * {@link weddingSettingsService.update}, answering also how many checklist
   * tasks the save re-dated: a save that carries the month re-dates, in the
   * same batch, every open task whose due date follows the wedding and is
   * not the one the new month gives, and an open checklist shows those dates. The
   * profile is read back from the write itself, so it holds what another
   * owner's save stored in the meantime.
   *
   * A country or currency that is not on `@cire/places`' lists, and a month or
   * deadline that has passed, are refused only where they differ from the saved
   * ones, so a wedding that already holds one can still save the rest of its
   * settings. The write's own `WHERE` holds each of these rules, the money-gifts
   * lock and `budgetTotalTypedIn` to the row as it is written, so a save that
   * another owner's lands inside is refused as if it had come after;
   * `startingCurrency` moves the currency there too, or leaves it.
   * `budgetTotalTypedIn` is the currency the total was typed in: it sets none, and
   * nothing is saved unless the wedding's is the same.
   *
   * A patch naming one half of the deadline takes the other from the wedding, and
   * writes only while the wedding still holds the pair it read; when another
   * save moves it, the patch is decided once more on what that save stored.
   */
  save(
    weddingId: string,
    patch: SettingsPatch,
    updatedByOsnProfileId: string,
  ): Effect.Effect<
    { wedding: WeddingProfile; tasksRedated: number },
    SettingsSaveError,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const weddingMonth = monthIn(patch);
      const starting = startingCurrencyIn(patch);
      const namesOneHalf =
        (patch.rsvpDeadline === undefined) !== (patch.rsvpDeadlineTimezone === undefined);

      const writeAgainst = (current: WeddingProfile) =>
        Effect.gen(function* () {
          yield* refuseNewValues(patch, current);

          const changes: Partial<typeof weddings.$inferInsert> = {
            ...(patch.displayName !== undefined &&
              !showsNothing(patch.displayName) && { displayName: patch.displayName }),
            ...(patch.country !== undefined && { country: patch.country }),
            ...(weddingMonth !== undefined && { weddingMonth }),
            ...(patch.guestCountEstimate !== undefined && {
              guestCountEstimate: patch.guestCountEstimate,
            }),
            ...(patch.currency !== undefined && { currency: patch.currency }),
            ...(patch.budgetTotalMinor !== undefined && {
              budgetTotalMinor: patch.budgetTotalMinor,
            }),
            ...(patch.rsvpDeadline !== undefined && { rsvpDeadline: patch.rsvpDeadline }),
            ...(patch.rsvpDeadlineTimezone !== undefined && {
              rsvpDeadlineTimezone: patch.rsvpDeadlineTimezone,
            }),
          };

          const deadline = deadlineAfter(patch, current);
          if (deadline.isSent && deadline.date === null) changes.rsvpDeadlineTimezone = null;

          const pairAsRead = namesOneHalf
            ? and(
                sql`${weddings.rsvpDeadline} is ${current.rsvpDeadline}`,
                sql`${weddings.rsvpDeadlineTimezone} is ${current.rsvpDeadlineTimezone}`,
              )
            : undefined;
          const write = db
            .update(weddings)
            .set({
              ...changes,
              ...(starting && { currency: movedFrom(starting) }),
              updatedByOsnProfileId,
              updatedAt: Temporal.Now.instant(),
            })
            .where(and(eq(weddings.id, weddingId), ...stillHolds(patch, current), pairAsRead))
            .returning(PROFILE_COLUMNS);

          return yield* Effect.tryPromise({
            try: async (): Promise<[SavedProfile[], { id: string }[]]> => {
              if (weddingMonth === undefined) return [await Promise.resolve(write.all()), []];
              const results = await commitBatchResults(db, [
                write,
                reanchorTemplateDueDates(db, weddingId),
              ]);
              return [results[0] as SavedProfile[], results[1] as { id: string }[]];
            },
            catch: (cause) => new SettingsWriteError({ reason: "update", cause }),
          });
        });

      let current = yield* weddingSettingsService.get(weddingId);
      for (let tries = 0; tries < 2; tries++) {
        const [[saved], redated] = yield* writeAgainst(current);
        if (saved) return { wedding: withLegacyDate(saved), tasksRedated: redated.length };
        const now = yield* weddingSettingsService.get(weddingId);
        const deadlineMoved =
          now.rsvpDeadline !== current.rsvpDeadline ||
          now.rsvpDeadlineTimezone !== current.rsvpDeadlineTimezone;
        const movesCurrency = patch.currency !== undefined || starting !== undefined;
        if (!namesOneHalf || (movesCurrency && !deadlineMoved)) {
          yield* refuseNewValues(patch, now);
          return yield* movesCurrency
            ? new CurrencyLockedByCashGifts()
            : new SettingsWriteError({ reason: "changed meanwhile" });
        }
        current = now;
      }
      return yield* new RsvpDeadlineMoved();
    }).pipe(
      Effect.tap(() => Effect.sync(() => metricWeddingSettingsSaved("ok"))),
      Effect.tapErrorTag("SettingsWriteError", () =>
        Effect.sync(() => metricWeddingSettingsSaved("error")),
      ),
      Effect.withSpan("cire.wedding_settings.update"),
    );
  },
};
