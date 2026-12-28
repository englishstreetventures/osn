import { families, guests, events, guestEvents, rsvps } from "@cire/db";
import { formatDietaryCell, parsePresets, type DietaryPreset } from "@cire/dietary";
import { and, asc, eq, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { Effect } from "effect";

import { EffectDbService } from "../db/effect-handle";
import { sanitiseCsvCell, serialiseCsv } from "../lib/csv";
import { eventsByStart } from "../lib/event-order";
import { withPlusOnesAfterInviters } from "./claim";
import { toldToCaterer } from "./meal-choices";
import type { ConsentSource } from "./rsvp";
import { dietaryUnlessDeclined, restsOnWordOf } from "./rsvp-answers";
import { invitedCountsByEvent } from "./table-export";

export { sanitiseCsvCell };

/**
 * Per-guest per-event RSVP cell. Distinguishes four states an organiser cares
 * about when chasing responses:
 *  - "not_invited" — the guest isn't on this event's invite list (no
 *    `guest_events` row). Rendered as a BLANK cell, never "No response".
 *  - "no_response" — invited but hasn't RSVP'd to this event yet.
 *  - "attending"   — RSVP'd `attending`.
 *  - "not_attending" — RSVP'd `declined`.
 *  - "maybe"       — RSVP'd `maybe` (the schema's third status; kept distinct so
 *    the export never silently reports a "maybe" as a firm yes/no).
 *
 * The DB `rsvps.status` enum is `attending | declined | maybe`; this maps it to
 * the human-facing cell label below.
 */
type EventCell = "not_invited" | "no_response" | "attending" | "not_attending" | "maybe";

/** One exported row per guest (including guests who haven't RSVP'd at all). */
interface RsvpExportRow {
  familyCode: string;
  familyName: string;
  firstName: string;
  lastName: string;
  /** RSVP cell per event, in the same order as `RsvpExport.events`. */
  cells: EventCell[];
  /**
   * Dietary note PER EVENT — index-aligned with {@link cells} and
   * `RsvpExport.events`, blank where the guest isn't invited, hasn't replied,
   * or left the field empty.
   *
   * This was a single string until it was reported from a live wedding: a guest
   * marked "fish only" for the mehendi and nothing for the other events, and the
   * download showed no dietary note at all for them. `rsvps.dietary` is stored
   * per (guest, event) — one reply per event, each with its own field — so
   * collapsing it to one cell had to pick a winner, and picking a winner means
   * silently dropping every other event's answer. There is no correct winner to
   * pick: a guest who eats fish at the mehendi and is vegetarian at the
   * reception has two true answers, and the caterer for each event needs THEIR
   * one. So the column follows the data and there is one per event.
   */
  dietary: string[];
  /** Writer provenance across this guest's replies (migration 0037):
   *   - "guest"     — every reply came through the invite, from the guest's
   *     own household, and the household wrote each one last.
   *   - "household" — the guest is a plus-one and at least one reply was the
   *     household's (`consent_source='inviter_attested'`): answered on the
   *     plus-one's behalf, on the household's word. The household wrote each
   *     reply last.
   *   - "guest_host_status" / "household_host_status" — as "guest" /
   *     "household", but an organiser set the status of at least one reply
   *     since (`recorded_by_osn_profile_id` set on a reply whose dietary
   *     answer is still the guest's or the household's).
   *   - "organiser" — at least one reply was organiser-recorded
   *     (`consent_source='organiser_attested'`) or holds a host's attestation
   *     beside the guest's own record, so the dietary/consent story is
   *     organiser-attested. Surfaced so a re-report distinguishes phone/paper
   *     RSVPs. Outranks the rest.
   *   "" when the guest has no RSVP at all. Which organiser never reaches the
   *   export. */
  recordedBy: RecordedBy;
  /** The full name of the guest who brought this one, when this guest is a
   *  plus-one; "" for everyone else. */
  plusOneOfName: string;
}

/** Who recorded a guest's replies — see {@link RsvpExportRow.recordedBy}. */
type RecordedBy =
  | ""
  | "guest"
  | "household"
  | "guest_host_status"
  | "household_host_status"
  | "organiser";

const fullName = (person: { firstName: string; lastName: string }) =>
  `${person.firstName} ${person.lastName}`.trim();

interface RsvpExportEvent {
  id: string;
  name: string;
}

interface RsvpExport {
  /** Events ordered by start time (then sortOrder, then id) — one CSV column each. */
  events: RsvpExportEvent[];
  /** Guest rows, ordered alphabetically by family code, stable within a family. */
  rows: RsvpExportRow[];
}

const CELL_LABEL = {
  not_invited: "",
  no_response: "No response",
  attending: "Attending",
  not_attending: "Not attending",
  maybe: "Maybe",
} satisfies Record<EventCell, string>;

function mapStatus(status: "attending" | "declined" | "maybe"): EventCell {
  if (status === "attending") return "attending";
  if (status === "declined") return "not_attending";
  return "maybe";
}

/** A guest's response to one event, for the in-dashboard view. `status` is the
 *  raw `rsvps.status` enum (the UI maps it to a label); `dietary` is that
 *  response's dietary note (may be blank, and is on a no). */
interface RsvpViewGuest {
  guestId: string;
  firstName: string;
  lastName: string;
  familyName: string;
  familyCode: string;
  status: "attending" | "declined" | "maybe";
  dietary: string;
  /** The guest's picks, parsed from the stored key list. The dashboard renders
   *  these beside whatever they typed under "Other", and the search filter
   *  matches on their labels. */
  dietaryPresets: readonly DietaryPreset[];
  /** Whether the caterer may be told these needs, by the rule `catering.csv`
   *  keeps ({@link toldToCaterer}). False on a yes with no consent record, from
   *  a household whose invite was withdrawn, or from a guest since taken off
   *  the event. */
  toldToCaterer: boolean;
  /** Provenance of this reply (migration 0037): `guest` (self-submitted),
   *  `organiser_attested` (an organiser recorded a phone/paper RSVP on the
   *  guest's behalf) or `inviter_attested` (the household recorded its
   *  plus-one's reply). `organiser_attested` too once a host has attested any
   *  of a guest's or household's reply. The dashboard badges organiser-entered
   *  answers so an overwrite of a guest reply is visible. */
  consentSource: ConsentSource;
  /** Whether an organiser made the row's latest write. On a row whose
   *  `consentSource` is still the guest's or the household's, a host changed
   *  the status and every answer is theirs. Which organiser stays
   *  server-side: the view never returns a profile id. */
  statusRecordedByHost: boolean;
  /** Set when the guest is a plus-one: the guest id of the member who brought
   *  them. A named plus-one is an ordinary guest, so they already count in the
   *  event's tallies; this only says who they came with. */
  plusOneOf: string | null;
  /** The full name of the member who brought them, beside `plusOneOf`. Read
   *  from the inviter's own row, so it is there even when the inviter has no
   *  entry under this event — a reply kept after the household was dropped
   *  from the event, say. */
  plusOneOfName: string | null;
  /** The household member who sent this reply, with whether the write came
   *  through a linked musubi account. Null for an organiser's write, a reply
   *  from before member attribution, or a member since removed. Never a handle
   *  or account detail. */
  submittedBy: { guestId: string; firstName: string; viaLink: boolean } | null;
}

/** An invited guest with no reply yet — the pool an organiser can record a
 *  phone/paper RSVP FOR (the guest edit control targets these + can overwrite a
 *  responded row). */
interface RsvpViewInvitedGuest {
  guestId: string;
  firstName: string;
  lastName: string;
  familyName: string;
  familyCode: string;
  /** As on {@link RsvpViewGuest}. */
  plusOneOf: string | null;
  /** As on {@link RsvpViewGuest}. */
  plusOneOfName: string | null;
}

/** One event with its responded guests + a status tally. `invited` is how many
 *  guests are on this event's list; `responded` = attending + declined + maybe.
 *  `noResponse` = invited − responded (never negative). `unresponded` lists the
 *  invited guests without a reply so an editor can record one on their behalf. */
export interface RsvpViewEvent {
  id: string;
  name: string;
  invited: number;
  attending: number;
  declined: number;
  maybe: number;
  responded: number;
  noResponse: number;
  guests: RsvpViewGuest[];
  unresponded: RsvpViewInvitedGuest[];
}

export interface RsvpView {
  events: RsvpViewEvent[];
}

export const rsvpExportService = {
  /**
   * Build the read-only in-dashboard RSVP view for one wedding: every event with
   * the guests who responded (status + dietary) and a per-event tally. Reuses the
   * same wedding-scoped, host-excluded data the CSV export reads, just shaped
   * BY EVENT instead of one-row-per-guest. weddingId is required (cross-tenant
   * leak otherwise, mirrors `build`). Events are ordered by start time; guests
   * within an event are ordered by family code then guest sort order.
   */
  buildView(weddingId: string): Effect.Effect<RsvpView, never, EffectDbService> {
    return Effect.gen(function* () {
      const db = yield* EffectDbService;
      const inviter = alias(guests, "inviter");
      const submitter = alias(guests, "submitter");
      const inviterOf = and(
        eq(guests.plusOneOfGuestId, inviter.id),
        eq(inviter.familyId, guests.familyId),
      );
      const submitterOf = and(
        eq(submitter.id, rsvps.submittedByGuestId),
        eq(submitter.familyId, guests.familyId),
      );

      const [eventRows, invitedByEvent, rsvpRows, invitedRows] = yield* Effect.all(
        [
          db
            .select({
              id: events.id,
              name: events.name,
              startAt: events.startAt,
              sortOrder: events.sortOrder,
            })
            .from(events)
            .where(eq(events.weddingId, weddingId))
            .all()
            .pipe(Effect.orDie),
          invitedCountsByEvent(weddingId),
          db
            .select({
              eventId: rsvps.eventId,
              guestId: rsvps.guestId,
              status: rsvps.status,
              ...dietaryUnlessDeclined,
              toldToCaterer,
              consentSource: restsOnWordOf,
              statusRecordedByHost:
                sql<number>`${rsvps.recordedByOsnProfileId} IS NOT NULL`.mapWith(Number),
              submittedByGuestId: rsvps.submittedByGuestId,
              submittedViaLink: rsvps.submittedViaLink,
              submittedByFirstName: submitter.firstName,
              firstName: guests.firstName,
              lastName: guests.lastName,
              sortOrder: guests.sortOrder,
              plusOneOf: guests.plusOneOfGuestId,
              inviterFirstName: inviter.firstName,
              inviterLastName: inviter.lastName,
              familyName: families.familyName,
              familyCode: families.publicId,
            })
            .from(rsvps)
            .innerJoin(guests, eq(rsvps.guestId, guests.id))
            .innerJoin(families, eq(guests.familyId, families.id))
            .leftJoin(
              guestEvents,
              and(eq(guestEvents.guestId, rsvps.guestId), eq(guestEvents.eventId, rsvps.eventId)),
            )
            .leftJoin(inviter, inviterOf)
            .leftJoin(submitter, submitterOf)
            .where(and(eq(families.weddingId, weddingId), ne(families.kind, "host")))
            .all()
            .pipe(Effect.orDie),
          db
            .select({
              eventId: guestEvents.eventId,
              guestId: guestEvents.guestId,
              firstName: guests.firstName,
              lastName: guests.lastName,
              sortOrder: guests.sortOrder,
              plusOneOf: guests.plusOneOfGuestId,
              inviterFirstName: inviter.firstName,
              inviterLastName: inviter.lastName,
              familyName: families.familyName,
              familyCode: families.publicId,
            })
            .from(guestEvents)
            .innerJoin(guests, eq(guestEvents.guestId, guests.id))
            .innerJoin(families, eq(guests.familyId, families.id))
            .leftJoin(inviter, inviterOf)
            .where(and(eq(families.weddingId, weddingId), ne(families.kind, "host")))
            .all()
            .pipe(Effect.orDie),
        ],
        { concurrency: 4 },
      );

      const orderedEvents = eventsByStart(eventRows);

      const inviterName = (row: {
        inviterFirstName: string | null;
        inviterLastName: string | null;
      }): string | null =>
        row.inviterFirstName === null
          ? null
          : fullName({ firstName: row.inviterFirstName, lastName: row.inviterLastName ?? "" });

      interface Acc {
        guests: (RsvpViewGuest & { sortOrder: number })[];
        attending: number;
        declined: number;
        maybe: number;
        responded: Set<string>;
      }
      const byEvent = new Map<string, Acc>();
      const accFor = (eventId: string): Acc => {
        let acc = byEvent.get(eventId);
        if (!acc) {
          acc = { guests: [], attending: 0, declined: 0, maybe: 0, responded: new Set() };
          byEvent.set(eventId, acc);
        }
        return acc;
      };
      for (const row of rsvpRows) {
        const acc = accFor(row.eventId);
        acc.responded.add(row.guestId);
        acc.guests.push({
          guestId: row.guestId,
          firstName: row.firstName,
          lastName: row.lastName,
          familyName: row.familyName,
          familyCode: row.familyCode,
          status: row.status,
          dietary: row.dietary,
          dietaryPresets: parsePresets(row.dietaryPresets),
          toldToCaterer: row.toldToCaterer,
          consentSource: row.consentSource,
          statusRecordedByHost: Boolean(row.statusRecordedByHost),
          plusOneOf: row.plusOneOf,
          plusOneOfName: inviterName(row),
          submittedBy:
            row.submittedByGuestId !== null && row.submittedByFirstName !== null
              ? {
                  guestId: row.submittedByGuestId,
                  firstName: row.submittedByFirstName,
                  viaLink: row.submittedViaLink,
                }
              : null,
          sortOrder: row.sortOrder,
        });
        if (row.status === "attending") acc.attending += 1;
        else if (row.status === "declined") acc.declined += 1;
        else acc.maybe += 1;
      }

      const unrespondedByEvent = new Map<
        string,
        (RsvpViewInvitedGuest & { sortOrder: number })[]
      >();
      for (const row of invitedRows) {
        const acc = accFor(row.eventId);
        if (acc.responded.has(row.guestId)) continue;
        let list = unrespondedByEvent.get(row.eventId);
        if (!list) {
          list = [];
          unrespondedByEvent.set(row.eventId, list);
        }
        list.push({
          guestId: row.guestId,
          firstName: row.firstName,
          lastName: row.lastName,
          familyName: row.familyName,
          familyCode: row.familyCode,
          plusOneOf: row.plusOneOf,
          plusOneOfName: inviterName(row),
          sortOrder: row.sortOrder,
        });
      }

      const byHousehold = <T extends { familyCode: string; sortOrder: number; guestId: string }>(
        a: T,
        b: T,
      ) => {
        if (a.familyCode !== b.familyCode) return a.familyCode < b.familyCode ? -1 : 1;
        if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
        return a.guestId < b.guestId ? -1 : a.guestId > b.guestId ? 1 : 0;
      };

      const viewEvents: RsvpViewEvent[] = orderedEvents.map((e) => {
        const acc = byEvent.get(e.id);
        const guestList = withPlusOnesAfterInviters((acc?.guests ?? []).toSorted(byHousehold)).map(
          ({ sortOrder: _sortOrder, ...g }) => g,
        );
        const attending = acc?.attending ?? 0;
        const declined = acc?.declined ?? 0;
        const maybe = acc?.maybe ?? 0;
        const responded = attending + declined + maybe;
        const invited = invitedByEvent.get(e.id) ?? 0;
        const unresponded = withPlusOnesAfterInviters(
          (unrespondedByEvent.get(e.id) ?? []).toSorted(byHousehold),
        ).map(({ sortOrder: _sortOrder, ...g }) => g);
        return {
          id: e.id,
          name: e.name,
          invited,
          attending,
          declined,
          maybe,
          responded,
          noResponse: Math.max(0, invited - responded),
          guests: guestList,
          unresponded,
        };
      });

      return { events: viewEvents };
    }).pipe(Effect.withSpan("cire.rsvp-export.buildView"));
  },

  /**
   * Build the RSVP export for one wedding. weddingId is required — an unscoped
   * variant would be a cross-tenant leak (mirrors `getAllGuests`). Host-kind
   * families (the organiser's own preview family) are excluded with the same
   * `ne(families.kind, "host")` filter the guest roster uses.
   *
   * ONE ROW PER GUEST, including guests with no RSVP at all. Ordered
   * alphabetically by family code (`families.public_id`), stable within a family
   * (by guest `sort_order`), with each plus-one straight after the guest who
   * brought them.
   */
  build(weddingId: string): Effect.Effect<RsvpExport, never, EffectDbService> {
    return Effect.gen(function* () {
      const db = yield* EffectDbService;

      const [eventRows, guestRows, rsvpRows] = yield* Effect.all(
        [
          db
            .select({
              id: events.id,
              name: events.name,
              startAt: events.startAt,
              sortOrder: events.sortOrder,
            })
            .from(events)
            .where(eq(events.weddingId, weddingId))
            .all()
            .pipe(Effect.orDie),
          db
            .select({
              guestId: guests.id,
              firstName: guests.firstName,
              lastName: guests.lastName,
              sortOrder: guests.sortOrder,
              plusOneOf: guests.plusOneOfGuestId,
              publicId: families.publicId,
              familyName: families.familyName,
              eventId: guestEvents.eventId,
            })
            .from(guests)
            .innerJoin(families, eq(guests.familyId, families.id))
            .leftJoin(guestEvents, eq(guestEvents.guestId, guests.id))
            .where(and(eq(families.weddingId, weddingId), ne(families.kind, "host")))
            .orderBy(asc(guests.sortOrder))
            .all()
            .pipe(Effect.orDie),
          db
            .select({
              guestId: rsvps.guestId,
              eventId: rsvps.eventId,
              status: rsvps.status,
              ...dietaryUnlessDeclined,
              consentSource: restsOnWordOf,
              statusRecordedByHost:
                sql<number>`${rsvps.recordedByOsnProfileId} IS NOT NULL`.mapWith(Number),
            })
            .from(rsvps)
            .innerJoin(guests, eq(rsvps.guestId, guests.id))
            .innerJoin(families, eq(guests.familyId, families.id))
            .where(and(eq(families.weddingId, weddingId), ne(families.kind, "host")))
            .all()
            .pipe(Effect.orDie),
        ],
        { concurrency: 3 },
      );

      const orderedEvents = eventsByStart(eventRows);

      interface GuestAcc {
        guestId: string;
        firstName: string;
        lastName: string;
        sortOrder: number;
        plusOneOf: string | null;
        publicId: string;
        familyName: string;
        invited: Set<string>;
      }
      const byGuest = new Map<string, GuestAcc>();
      for (const row of guestRows) {
        let acc = byGuest.get(row.guestId);
        if (!acc) {
          acc = {
            guestId: row.guestId,
            firstName: row.firstName,
            lastName: row.lastName,
            sortOrder: row.sortOrder,
            plusOneOf: row.plusOneOf,
            publicId: row.publicId,
            familyName: row.familyName,
            invited: new Set<string>(),
          };
          byGuest.set(row.guestId, acc);
        }
        if (row.eventId !== null) acc.invited.add(row.eventId);
      }

      const rsvpByGuest = new Map<
        string,
        Map<
          string,
          {
            status: "attending" | "declined" | "maybe";
            dietary: string;
            dietaryPresets: string;
            consentSource: ConsentSource;
            statusRecordedByHost: boolean;
          }
        >
      >();
      for (const row of rsvpRows) {
        let perGuest = rsvpByGuest.get(row.guestId);
        if (!perGuest) {
          perGuest = new Map();
          rsvpByGuest.set(row.guestId, perGuest);
        }
        perGuest.set(row.eventId, {
          status: row.status,
          dietary: row.dietary,
          dietaryPresets: row.dietaryPresets,
          consentSource: row.consentSource,
          statusRecordedByHost: Boolean(row.statusRecordedByHost),
        });
      }

      const orderedGuests = withPlusOnesAfterInviters(
        Array.from(byGuest.values()).toSorted((a, b) =>
          a.publicId < b.publicId ? -1 : a.publicId > b.publicId ? 1 : 0,
        ),
      );

      const rows: RsvpExportRow[] = [];
      for (const g of orderedGuests) {
        const cells: EventCell[] = orderedEvents.map((e) => {
          if (!g.invited.has(e.id)) return "not_invited";
          const rsvp = rsvpByGuest.get(g.guestId)?.get(e.id);
          if (!rsvp) return "no_response";
          return mapStatus(rsvp.status);
        });

        const dietary: string[] = orderedEvents.map((e) => {
          if (!g.invited.has(e.id)) return "";
          const reply = rsvpByGuest.get(g.guestId)?.get(e.id);
          if (!reply) return "";
          return formatDietaryCell(parsePresets(reply.dietaryPresets), reply.dietary);
        });

        const perGuest = rsvpByGuest.get(g.guestId);
        let recordedBy: RecordedBy = "";
        if (perGuest && perGuest.size > 0) {
          let organiser = false;
          let household = false;
          let hostStatus = false;
          for (const rsvp of perGuest.values()) {
            if (rsvp.consentSource === "organiser_attested") organiser = true;
            else if (rsvp.statusRecordedByHost) hostStatus = true;
            if (rsvp.consentSource === "inviter_attested") household = true;
          }
          if (organiser) recordedBy = "organiser";
          else if (household) recordedBy = hostStatus ? "household_host_status" : "household";
          else recordedBy = hostStatus ? "guest_host_status" : "guest";
        }

        const inviter = g.plusOneOf === null ? undefined : byGuest.get(g.plusOneOf);

        rows.push({
          familyCode: g.publicId,
          familyName: g.familyName,
          firstName: g.firstName,
          lastName: g.lastName,
          cells,
          dietary,
          recordedBy,
          plusOneOfName: inviter ? fullName(inviter) : "",
        });
      }

      return {
        events: orderedEvents.map((e) => ({ id: e.id, name: e.name })),
        rows,
      };
    }).pipe(Effect.withSpan("cire.rsvp-export.build"));
  },
};

const RECORDED_BY_LABEL = {
  "": "",
  guest: "Guest",
  household: "Household",
  guest_host_status: "Guest (status by organiser)",
  household_host_status: "Household (status by organiser)",
  organiser: "Organiser",
} satisfies Record<RecordedBy, string>;

/**
 * Fixed leading columns, then a PAIR per event — the status and that event's
 * dietary note, side by side — then recorded-by, then the name of the guest who
 * brought a plus-one. That last column is appended after the rest so an
 * organiser's saved formulas keep their column letters.
 *
 * Interleaved rather than a block of statuses followed by a block of dietary
 * notes: the person reading this is catering one event, and wants that event's
 * "Attending" sitting next to that event's "fish only" without counting columns
 * across the sheet. It also means adding an event inserts two adjacent columns
 * instead of one in each of two distant places.
 *
 * The single aggregate "Dietary Requirements" column this replaces could only
 * ever show one of a guest's answers — see {@link RsvpExportRow.dietary}.
 */
export function toCsv(data: RsvpExport): string {
  const header = [
    "Family Code",
    "Family Name",
    "Guest First Name",
    "Guest Last Name",
    ...data.events.flatMap((e) => [e.name, `${e.name} Dietary`]),
    "Recorded By",
    "Plus-one Of",
  ];

  const rows = data.rows.map((row) => [
    row.familyCode,
    row.familyName,
    row.firstName,
    row.lastName,
    ...row.cells.flatMap((c, i) => [CELL_LABEL[c], row.dietary[i] ?? ""]),
    RECORDED_BY_LABEL[row.recordedBy],
    row.plusOneOfName,
  ]);
  return serialiseCsv(header, rows);
}
