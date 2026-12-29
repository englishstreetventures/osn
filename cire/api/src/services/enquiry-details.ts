import { events, weddings } from "@cire/db";
import {
  cleanLine,
  EVENT_NAMES_CONSENT,
  type EnquiryDetails,
  type EnquiryEventDetail,
  eventNameToSend,
  isRealDay,
  packDetails,
  placeFinder,
} from "@cire/dietary/enquiry-details";
import { asc, eq } from "drizzle-orm";
import { Data, Effect } from "effect";

import { DbService, dbQuery } from "../db";
import { eventDay, startsOnARealDay } from "../lib/event-day";
import { startOrder } from "../lib/event-order";
import { metricEnquiryDetail } from "../metrics";
import type { EnquiryDetailsBody } from "../schemas/enquiry-details";
import { MAX_EVENTS } from "../schemas/import";

/**
 * A picked event is not as the composer showed it: renamed, moved, deleted, or
 * never this wedding's. One answer for all four. 409 `event_details_changed`.
 */
export class EventDetailsChanged extends Data.TaggedError("EventDetailsChanged") {}
/** The area holds a link, or where one of the wedding's events is held. 400 `area_names_place`. */
export class AreaNamesPlace extends Data.TaggedError("AreaNamesPlace") {}
/**
 * An event's name was picked under words this API does not know: the portal and
 * the API are from different commits. 422 `event_names_consent_outdated`.
 */
export class NamesConsentOutdated extends Data.TaggedError("NamesConsentOutdated") {}

/** One of the wedding's events as the composer lists it. Where it is held is never here. */
export interface OfferedEvent {
  id: string;
  /** One clean line, as a vendor would read it. */
  name: string;
  date: string;
  /** False when the name is blank or says where the event is held: only its date can go. */
  canSendName: boolean;
}

/** What the composer may offer the couple to send. It chooses none of it. */
export interface DetailsOffer {
  events: OfferedEvent[];
  /** The guest number in Settings, or null when none is set. */
  guestCountEstimate: number | null;
}

const readEvents = (weddingId: string) =>
  Effect.gen(function* () {
    const db = yield* DbService;
    const rows = yield* dbQuery(() =>
      db
        .select({
          id: events.id,
          name: events.name,
          date: eventDay,
          dated: startsOnARealDay.mapWith(Boolean),
          venueName: events.venueName,
          address: events.address,
          mapsUrl: events.mapsUrl,
        })
        .from(events)
        .where(eq(events.weddingId, weddingId))
        .orderBy(asc(eventDay), ...startOrder)
        .limit(MAX_EVENTS)
        .all(),
    );
    const saysWhere = placeFinder(rows);
    const offered = rows
      .filter((row) => row.dated)
      .map((row): OfferedEvent => {
        const name = eventNameToSend(row.name);
        return {
          id: row.id,
          name,
          date: row.date,
          canSendName: name !== "" && !saysWhere(row.name),
        };
      });
    return { offered, saysWhere };
  });

/** The wedding's events that hold a real date, in date order, and Settings' guest number. */
export const offerDetails = (weddingId: string): Effect.Effect<DetailsOffer, never, DbService> =>
  Effect.gen(function* () {
    const db = yield* DbService;
    const [{ offered }, [wedding]] = yield* Effect.all(
      [
        readEvents(weddingId),
        dbQuery(() =>
          db
            .select({ guestCountEstimate: weddings.guestCountEstimate })
            .from(weddings)
            .where(eq(weddings.id, weddingId))
            .all(),
        ),
      ],
      { concurrency: 2 },
    );
    return { events: offered, guestCountEstimate: wedding?.guestCountEstimate ?? null };
  }).pipe(Effect.withSpan("cire.enquiryDetails.offer"));

/** Whether a posted `details` chose anything at all. */
export const choseSomething = (chosen: EnquiryDetailsBody): boolean =>
  (chosen.events?.length ?? 0) > 0 ||
  cleanLine(chosen.area ?? "") !== "" ||
  chosen.guestCount !== undefined;

/** Whether a posted `details` picks an event's name under no version of the words this API knows. */
export const namesUnderOtherWords = (
  chosen: EnquiryDetailsBody,
  consentVersion: string | undefined,
): boolean =>
  consentVersion !== EVENT_NAMES_CONSENT.version &&
  (chosen.events?.some((event) => event.name !== undefined) ?? false);

/**
 * The details to store, from the server's own rows: a picked event must be one
 * of this wedding's and still read as the composer showed it, and the area must
 * not say where one is held. Writes nothing.
 */
export const resolveDetails = (
  weddingId: string,
  chosen: EnquiryDetailsBody,
): Effect.Effect<EnquiryDetails | undefined, EventDetailsChanged | AreaNamesPlace, DbService> =>
  Effect.gen(function* () {
    const area = cleanLine(chosen.area ?? "");
    const picked = new Map((chosen.events ?? []).map((event) => [event.id, event]));
    if (picked.size === 0 && area === "") return packDetails({ guestCount: chosen.guestCount });

    const { offered, saysWhere } = yield* readEvents(weddingId);
    const sent: EnquiryEventDetail[] = [];
    for (const event of offered) {
      const pick = picked.get(event.id);
      if (!pick) continue;
      const nameStands = pick.name === undefined || (event.canSendName && pick.name === event.name);
      if (pick.date !== event.date || !nameStands) break;
      sent.push(
        pick.name === undefined ? { date: event.date } : { date: event.date, name: event.name },
      );
    }
    if (sent.length !== picked.size) {
      yield* Effect.annotateCurrentSpan("refused", "event_details_changed");
      return yield* Effect.fail(new EventDetailsChanged());
    }
    if (area !== "" && saysWhere(area)) {
      yield* Effect.annotateCurrentSpan("refused", "area_names_place");
      return yield* Effect.fail(new AreaNamesPlace());
    }
    return packDetails({ events: sent, area, guestCount: chosen.guestCount });
  }).pipe(Effect.withSpan("cire.enquiryDetails.resolve"));

/** The `vendor_enquiries` columns that hold an enquiry's details. */
export interface DetailColumns {
  sharedEvents: string | null;
  sharedArea: string | null;
  sharedGuestCount: number | null;
}

/** {@link DetailColumns}, with the version of the words the couple saw as they chose to send names. */
export interface WrittenDetailColumns extends DetailColumns {
  sharedNamesConsentVersion: string | null;
}

const holdsName = (details: EnquiryDetails | undefined): boolean =>
  details?.events?.some((event) => event.name) ?? false;

/**
 * The columns `details` are stored in: NULL for each one left out.
 * `consentVersion` is the version the composer named; it is stored with an
 * event's name and never without one.
 */
export const detailColumns = (
  details: EnquiryDetails | undefined,
  consentVersion: string | undefined,
): WrittenDetailColumns => ({
  sharedEvents: details?.events ? JSON.stringify(details.events) : null,
  sharedArea: details?.area ?? null,
  sharedGuestCount: details?.guestCount ?? null,
  sharedNamesConsentVersion: (holdsName(details) && consentVersion) || null,
});

function eventsIn(stored: string | null): EnquiryEventDetail[] {
  if (stored === null) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(stored);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.flatMap((entry: { date?: unknown; name?: unknown } | null) => {
    const date = entry?.date;
    const name = entry?.name;
    if (typeof date !== "string" || !isRealDay(date)) return [];
    return [typeof name === "string" && name !== "" ? { date, name } : { date }];
  });
}

/**
 * The details an enquiry was sent with, or `undefined` for none. A stored list
 * that does not read as events counts as none, so one bad row cannot fail a
 * whole inbox.
 */
export const storedDetails = (row: DetailColumns): EnquiryDetails | undefined =>
  packDetails({
    events: eventsIn(row.sharedEvents),
    area: row.sharedArea ?? "",
    guestCount: row.sharedGuestCount ?? undefined,
  });

/** Count each kind of detail a new enquiry carries, once. */
export const countDetails = (details: EnquiryDetails | undefined): Effect.Effect<void> =>
  Effect.sync(() => {
    if (details?.events) metricEnquiryDetail("event");
    if (holdsName(details)) metricEnquiryDetail("event_name");
    if (details?.area) metricEnquiryDetail("area");
    if (details?.guestCount !== undefined) metricEnquiryDetail("guests");
  });
