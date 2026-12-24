import { registrySettings, weddings } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { and, eq, or, sql } from "drizzle-orm";
import { Data, Effect } from "effect";

import { commitBatchResults, DbService, dbQuery, outerColumn } from "../db";
import { isRsvpClosed } from "../lib/rsvp-deadline";
import { metricWeddingSettingsSaved } from "../metrics";
import type { UpdateSettingsBody } from "../schemas/settings";
import { showsNothing } from "../schemas/wedding-name";
import { reanchorTemplateDueDates } from "./tasks";

/** The wedding profile as the Settings surface reads/writes it. Superset of
 *  `WeddingSummary` (the list shape) — everything an organiser edits here.
 *  Deliberately location-free: an event's place is its venue name and
 *  free-text `address`, so the wedding holds only the MAIN currency +
 *  budget. */
type WeddingProfile = {
  id: string;
  slug: string;
  displayName: string;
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
};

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

const PROFILE_COLUMNS = {
  id: weddings.id,
  slug: weddings.slug,
  displayName: weddings.displayName,
  weddingMonth: weddings.weddingMonth,
  guestCountEstimate: weddings.guestCountEstimate,
  currency: weddings.currency,
  budgetTotalMinor: weddings.budgetTotalMinor,
  rsvpDeadline: weddings.rsvpDeadline,
  rsvpDeadlineTimezone: weddings.rsvpDeadlineTimezone,
};

type SettingsSaveError =
  | WeddingNotFound
  | SettingsWriteError
  | WeddingNameShowsNothing
  | RsvpDeadlineInPast
  | RsvpDeadlineMoved
  | CurrencyLockedByCashGifts;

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
    patch: UpdateSettingsBody,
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
   * owner's save stored in the meantime. A patch naming one half of the
   * deadline takes the other from the wedding, and writes only while the
   * wedding still holds the pair it read; when another save moves it, the
   * patch is decided once more on what that save stored.
   */
  save(
    weddingId: string,
    patch: UpdateSettingsBody,
    updatedByOsnProfileId: string,
  ): Effect.Effect<
    { wedding: WeddingProfile; tasksRedated: number },
    SettingsSaveError,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const weddingMonth = monthIn(patch);
      const displayName =
        patch.displayName !== undefined && !showsNothing(patch.displayName)
          ? patch.displayName
          : undefined;
      const namesOneHalf =
        (patch.rsvpDeadline === undefined) !== (patch.rsvpDeadlineTimezone === undefined);
      const touchesDeadline =
        patch.rsvpDeadline !== undefined || patch.rsvpDeadlineTimezone !== undefined;
      const unlocked =
        patch.currency === undefined
          ? undefined
          : or(
              eq(weddings.currency, patch.currency),
              sql`not exists (select 1 from ${registrySettings} where ${registrySettings.weddingId} = ${outerColumn(weddings.id)} and ${registrySettings.cashGiftsEnabled} = 1 and ${registrySettings.stripeAccountId} is not null and (${registrySettings.stripeDefaultCurrency} is null or upper(${registrySettings.stripeDefaultCurrency}) <> ${patch.currency}))`,
            );

      const writeAgainst = (current: WeddingProfile) =>
        Effect.gen(function* () {
          if (
            patch.displayName !== undefined &&
            displayName === undefined &&
            patch.displayName.trim() !== current.displayName.trim()
          ) {
            return yield* new WeddingNameShowsNothing();
          }

          const changes: Partial<typeof weddings.$inferInsert> = {
            ...(displayName !== undefined && { displayName }),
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

          const { rsvpDeadline: date = current.rsvpDeadline } = patch;
          const { rsvpDeadlineTimezone: timezone = current.rsvpDeadlineTimezone } = patch;
          if (touchesDeadline && date === null) changes.rsvpDeadlineTimezone = null;

          const movesDeadline =
            date !== current.rsvpDeadline || timezone !== current.rsvpDeadlineTimezone;
          if (touchesDeadline && movesDeadline && date !== null) {
            if (isRsvpClosed(date, timezone, Temporal.Now.instant())) {
              return yield* new RsvpDeadlineInPast({ date, timezone });
            }
          }

          const pairAsRead = namesOneHalf
            ? and(
                sql`${weddings.rsvpDeadline} is ${current.rsvpDeadline}`,
                sql`${weddings.rsvpDeadlineTimezone} is ${current.rsvpDeadlineTimezone}`,
              )
            : undefined;
          const write = db
            .update(weddings)
            .set({ ...changes, updatedByOsnProfileId, updatedAt: Temporal.Now.instant() })
            .where(and(eq(weddings.id, weddingId), unlocked, pairAsRead))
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
        if (patch.currency !== undefined && !(namesOneHalf && deadlineMoved)) {
          return yield* new CurrencyLockedByCashGifts();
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
