import { isCountryCode } from "@cire/places";
import { Schema, SchemaIssue, SchemaTransformation } from "effect";

import { isCalendarDay } from "../lib/calendar-day";
import { canonicalTimeZone } from "../lib/rsvp-deadline";
import { MAX_DISPLAY_NAME } from "../lib/slug";

const trimmed = (max: number) => Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(max));

/** A real calendar day, `YYYY-MM-DD`. */
export const CalendarDate = Schema.String.check(
  Schema.makeFilter((s) => (isCalendarDay(s) ? undefined : "not a real calendar date")),
);

const CalendarMonth = Schema.String.check(Schema.isPattern(/^\d{4}-(0[1-9]|1[0-2])$/));

/** An ISO 4217 code, as `weddings.currency` holds it. */
export const Currency = Schema.String.check(Schema.isPattern(/^[A-Z]{3}$/));

const StartingCurrency = Schema.Struct({ from: Currency, to: Currency });

const Country = Schema.String.check(
  Schema.makeFilter((s) => (isCountryCode(s) ? undefined : "not a country on the list")),
);

const TimeZone = Schema.String.check(
  Schema.isMaxLength(64),
  Schema.makeFilter((s) => (canonicalTimeZone(s) !== null ? undefined : "not a known time zone")),
).pipe(
  Schema.decodeTo(
    Schema.String,
    SchemaTransformation.transform({
      decode: (s) => canonicalTimeZone(s) ?? s,
      encode: (s) => s,
    }),
  ),
);

const GuestCountEstimate = Schema.Number.check(
  Schema.isInt(),
  Schema.isBetween({ minimum: 1, maximum: 10_000 }),
);

const BudgetTotalMinor = Schema.Number.check(
  Schema.isInt(),
  Schema.isBetween({ minimum: 0, maximum: 100_000_000_000 }),
);

/**
 * Body for `PUT /api/organiser/weddings/:weddingId/settings`, which has PATCH
 * semantics: omitted fields keep their stored value, an explicit `null` clears
 * a nullable field. `displayName`
 * and `currency` are NOT NULL columns, so they can be replaced but never
 * cleared. Location is deliberately absent — an event's place is its venue
 * name and free-text `address`; the wedding holds only the MAIN
 * currency + budget.
 * The SLUG is deliberately absent too (read-only in Settings): renaming frees
 * the old slug for another organiser to claim, and printed invite links can't
 * be recalled — a rename feature needs slug tombstoning first.
 *
 * `weddingMonth` is the month the wedding starts in (`YYYY-MM`); `null` means
 * not decided. A body without it may carry a `weddingDate`, whose month is
 * saved; in a body with both, `weddingMonth` wins, `null` included.
 *
 * `country` is where the couple are based, one of `@cire/places`' codes; `null`
 * means they have not said. A currency off that package's list and a month that
 * has passed get past this schema: `weddingSettingsService.save` refuses either
 * only where it differs from the saved one.
 *
 * `startingCurrency` is the currency setup gives a wedding for its country. It
 * replaces `from` with `to` only while the wedding still holds `from` and has no
 * budget saved; otherwise the currency stays and the rest is saved. A body that
 * also carries `currency`, which somebody chose, has that saved instead.
 *
 * `rsvpDeadline` is the one field here that guests feel: past it the invite
 * stops accepting RSVPs. `rsvpDeadlineTimezone` names the zone that day is
 * measured in (the portal sends the organiser's own). The service pairs them —
 * clearing the date clears the zone — so a zone can never outlive its date.
 */
export const UpdateSettingsBody = Schema.Struct({
  displayName: Schema.optional(trimmed(MAX_DISPLAY_NAME)),
  country: Schema.optional(Schema.NullOr(Country)),
  weddingMonth: Schema.optional(Schema.NullOr(CalendarMonth)),
  // DEFER: weddingDate is accepted beside weddingMonth until englishstreetventures/osn#2979 lands.
  weddingDate: Schema.optional(Schema.NullOr(CalendarDate)),
  guestCountEstimate: Schema.optional(Schema.NullOr(GuestCountEstimate)),
  currency: Schema.optional(Currency),
  startingCurrency: Schema.optional(StartingCurrency),
  budgetTotalMinor: Schema.optional(Schema.NullOr(BudgetTotalMinor)),
  rsvpDeadline: Schema.optional(Schema.NullOr(CalendarDate)),
  rsvpDeadlineTimezone: Schema.optional(Schema.NullOr(TimeZone)),
});
export type UpdateSettingsBody = Schema.Schema.Type<typeof UpdateSettingsBody>;

const problemsIn = SchemaIssue.makeFormatterStandardSchemaV1();

/** Decodes a settings body, reporting every malformed field and not the first alone. */
export const decodeSettingsBody = Schema.decodeUnknownEffect(UpdateSettingsBody, {
  errors: "all",
});

/** Whether the country is the only thing wrong with a body {@link decodeSettingsBody} refused. */
export const onlyCountryRefused = ({ issue }: Schema.SchemaError): boolean =>
  problemsIn(issue).issues.every(({ path }) => path?.[0] === "country");

const EDITOR_WRITABLE_SETTINGS = new Set<string>(["rsvpDeadline", "rsvpDeadlineTimezone"]);

type SettingsKey = keyof UpdateSettingsBody;

const isSettingsKey = (key: string): key is SettingsKey =>
  Object.hasOwn(UpdateSettingsBody.fields, key);

/**
 * The owner-only keys a patch actually carries — empty for a patch an editor
 * co-host may apply as-is. Keys whose value is `undefined` are ignored: PATCH
 * semantics mean "absent", not "clear", so they change nothing and must not
 * trip the gate. An explicit `null` IS a write (it clears the column) and does
 * trip it.
 *
 * Iterates the STRUCT'S OWN FIELD LIST and reads each key off the patch,
 * rather than walking the patch's own enumerable keys. Two reasons, one
 * structural and one about drift:
 *
 *  1. `weddingSettingsService.update` decides what to write with
 *     `patch.displayName !== undefined`, which resolves through the prototype
 *     chain. A checker using `Object.entries` would see only OWN keys, so the
 *     gate and the writer could disagree about what the patch contains — and a
 *     gate that disagrees with its writer is advisory. There is no
 *     prototype-pollution sink in this codebase today; this makes the
 *     agreement structural rather than dependent on that staying true.
 *  2. Deriving the key list from `UpdateSettingsBody.fields` means a field
 *     added to the struct is owner-only the moment it exists — the list cannot
 *     drift out of step with the schema, because it *is* the schema.
 */
export const ownerOnlySettingsIn = (patch: UpdateSettingsBody): string[] =>
  Object.keys(UpdateSettingsBody.fields).filter(
    (key) => isSettingsKey(key) && !EDITOR_WRITABLE_SETTINGS.has(key) && patch[key] !== undefined,
  );
