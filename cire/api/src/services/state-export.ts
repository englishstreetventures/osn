import { events, families, guestEvents, guests } from "@cire/db";
import { countryName } from "@cire/places";
import type { Temporal } from "@shared/temporal";
import { and, asc, eq, getTableColumns, isNull, ne } from "drizzle-orm";
import { Effect } from "effect";

import { DbService, dbQuery } from "../db";
import { serialiseCsv } from "../lib/csv";
import { formatWallTime } from "../lib/event-time";
import {
  EVENT_ID_HEADER,
  EVENT_SHEET_HEADERS,
  FAMILY_CODE_HEADER,
  FAMILY_SOURCE_HEADER,
  GUEST_EMAIL_HEADER,
  GUEST_EMAIL_RECORD_HEADER,
  GUEST_EXTERNAL_ID_HEADER,
  GUEST_ID_HEADER,
  GUEST_NICKNAME_HEADER,
  GUEST_SHEET_FIXED_HEADERS,
  GUEST_SOURCE_HEADER,
} from "../lib/sheet-headers";
import { MAX_ROWS } from "../schemas/import";
import type { EmailRecord } from "../schemas/import";

const UNREADABLE_TIME_MS = 0;

function emailRecordCell(row: {
  email: string | null;
  emailSource: "guest" | "organiser_attested" | null;
  emailConsentAt: Temporal.Instant | null;
  emailConsentVersion: string | null;
  emailAttestedBy: string | null;
}): string {
  if (
    row.email === null ||
    row.emailSource === null ||
    row.emailConsentAt === null ||
    row.emailConsentAt.epochMilliseconds === UNREADABLE_TIME_MS ||
    row.emailConsentVersion === null
  ) {
    return "";
  }
  const record: EmailRecord = {
    source: row.emailSource,
    consentAt: row.emailConsentAt.epochMilliseconds,
    version: row.emailConsentVersion,
    attestedBy: row.emailAttestedBy,
  };
  return JSON.stringify(record);
}
import { decodePalette, safeHttpUrl } from "./claim";
import {
  CHILDREN_POLICY_LABEL,
  PLUS_ONE_POLICY_LABEL,
  runOfShowCell,
} from "./guest-event-validation";
import { runOfShowColumn, runOfShowFrom } from "./run-of-show";

/**
 * Round-trip exports: the wedding's CURRENT events + guests serialised in the
 * IMPORT template schema, so a download can be edited in any spreadsheet tool
 * and re-uploaded through the import — and so the E3 checkpoint writer can
 * snapshot state in the same format the reconcile pipeline reads. Companion to
 * the reporting exports in `table-export.ts` (dashboard-shaped, NOT
 * re-importable); same wedding scoping, host-family exclusion, and shared
 * serialiser (`lib/csv.ts`). See [[guest-event-editor]] §5.
 *
 * Fidelity:
 *  - `"import"` (default) — exactly the organiser template columns. `Family ID`
 *    carries neutral sequential `fam-001` grouping keys (the parser ignores the
 *    column; claim codes are deliberately NOT included at this level).
 *  - `"full"` — appends the fidelity columns: `Event ID` (events sheet),
 *    `Guest ID` + `Family Code` (guests sheet), and `Family ID` carries the
 *    internal family id. The parser honours them, so a re-import matches rows by
 *    id. A full download contains live claim codes.
 *  - `"snapshot"` — what the checkpoint writes as a change's before-image, and
 *    never a download. It is `"full"` with six differences, each so a revert
 *    puts back exactly what is stored:
 *     - one household-only row (Family ID, Family Name and Family Code set,
 *       every guest cell blank) for each household that has no guests;
 *     - `Family Source` and `Guest Source` columns carrying each row's
 *       provenance;
 *     - a last `Guest External ID` column when some guest holds an ID from the
 *       service their file came from;
 *     - Start and End as stored, offset included, so an event whose zone does
 *       not resolve still restores the instant it had;
 *     - the event's country as its code, since a runtime may rename a country
 *       before the image is read back;
 *     - no `'` formula guard, since no spreadsheet tool opens it.
 *    Only the revert's readers (`parseEventsCsv` / `parseGuestsCsv` with
 *    `{ snapshot: true }`) read it; the upload parser refuses its rows.
 */
type ExportFidelity = "import" | "full" | "snapshot";

/**
 * The fidelities a download may be served at. `"snapshot"` is not one: it
 * drops the spreadsheet formula guard, so it must only ever reach the
 * checkpoint's R2 store. Routes take a value of this type from
 * {@link downloadFidelity} and call the `download*` methods, which cannot be
 * handed `"snapshot"`.
 */
type DownloadFidelity = Exclude<ExportFidelity, "snapshot">;

/** A download's `?fidelity=` query value, narrowed: `full` or `import`. */
export function downloadFidelity(query: string | undefined): DownloadFidelity {
  return query === "full" ? "full" : "import";
}

function paletteCell(raw: string | null): string {
  const { palette } = decodePalette(raw);
  if (!palette || palette.length === 0) return "";
  return palette
    .map((s) => `${s.name.replace(/[|:]/g, " ").trim()}:${s.color.replace(/\|/g, " ").trim()}`)
    .join("|");
}

export const stateExportService = {
  /** {@link stateExportService.eventsCsv} for a download — never unguarded. */
  downloadEventsCsv(
    weddingId: string,
    fidelity: DownloadFidelity,
  ): Effect.Effect<string, never, DbService> {
    return stateExportService.eventsCsv(weddingId, fidelity);
  },

  /** {@link stateExportService.guestsCsv} for a download — never unguarded. */
  downloadGuestsCsv(
    weddingId: string,
    fidelity: DownloadFidelity,
  ): Effect.Effect<string, never, DbService> {
    return stateExportService.guestsCsv(weddingId, fidelity);
  },

  /**
   * Events sheet: one row per event in `sortOrder` order — the parser assigns
   * `sortOrder` from row order, so exporting in that order makes the
   * re-imported ordering a fixpoint. `Location` carries the venue's name,
   * `City` and `Country` its place, `Description` the event's description,
   * `Run of Show` one `HH:MM label` line per item in the organiser's order, and
   * `Children` and `Plus-Ones` their presets' words, at every fidelity, so a
   * re-import and a before-image both put them back. URLs pass the http(s)
   * guard so a legacy non-http value can't make the exported sheet
   * un-importable.
   */
  eventsCsv(
    weddingId: string,
    fidelity: ExportFidelity = "import",
  ): Effect.Effect<string, never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const rows = yield* dbQuery(() =>
        db
          .select({ ...getTableColumns(events), runOfShow: runOfShowColumn })
          .from(events)
          .where(eq(events.weddingId, weddingId))
          .orderBy(asc(events.sortOrder), asc(events.name))
          .all(),
      );

      const withIds = fidelity !== "import";
      const snapshot = fidelity === "snapshot";
      const header = withIds ? [...EVENT_SHEET_HEADERS, EVENT_ID_HEADER] : [...EVENT_SHEET_HEADERS];
      const data = rows.map((e) => {
        const cells = [
          e.name,
          snapshot ? e.startAt : formatWallTime(e.startAt),
          e.timezone,
          snapshot ? e.endAt : formatWallTime(e.endAt),
          e.venueName ?? "",
          e.address ?? "",
          e.city ?? "",
          e.country === null ? "" : snapshot ? e.country : countryName(e.country),
          e.description,
          e.dressCodeDescription ?? "",
          paletteCell(e.dressCodePalette),
          safeHttpUrl(e.pinterestUrl) ?? "",
          safeHttpUrl(e.mapsUrl) ?? "",
          runOfShowCell(runOfShowFrom(e.runOfShow)),
          e.gettingThere ?? "",
          e.childrenPolicy ? CHILDREN_POLICY_LABEL[e.childrenPolicy] : "",
          e.plusOnePolicy ? PLUS_ONE_POLICY_LABEL[e.plusOnePolicy] : "",
          e.guestPolicyNote ?? "",
        ];
        if (withIds) cells.push(e.id);
        return cells;
      });

      return serialiseCsv(header, data, { guard: !snapshot });
    }).pipe(Effect.withSpan("cire.state-export.eventsCsv"));
  },

  /**
   * Guests sheet: one row per guest, grouped by household (families ordered by
   * name, guests by their seeded `sortOrder` — the parser reassigns `sortOrder`
   * from row order, so this too is a fixpoint), with one attendance column per
   * event (in the events sheet's order) marked with the parser-truthy `x`.
   * Host-preview families are excluded, as everywhere else. At `"snapshot"`
   * fidelity a household with no guests gets a household-only row in its place
   * in the order.
   */
  guestsCsv(
    weddingId: string,
    fidelity: ExportFidelity = "import",
  ): Effect.Effect<string, never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;

      const withIds = fidelity !== "import";
      const snapshot = fidelity === "snapshot";

      const householdScope = and(eq(families.weddingId, weddingId), ne(families.kind, "host"));
      const guestScope = and(householdScope, isNull(guests.plusOneOfGuestId));
      const guestColumns = {
        guestId: guests.id,
        firstName: guests.firstName,
        lastName: guests.lastName,
        nickname: guests.nickname,
        email: guests.email,
        sortOrder: guests.sortOrder,
        familyId: families.id,
        familyName: families.familyName,
        publicId: families.publicId,
      };
      const snapshotColumns = {
        ...guestColumns,
        guestSource: guests.source,
        familySource: families.source,
        emailSource: guests.emailSource,
        emailConsentAt: guests.emailConsentAt,
        emailConsentVersion: guests.emailConsentVersion,
        emailAttestedBy: guests.emailAttestedByOsnProfileId,
        externalId: guests.externalId,
      };

      const [eventRows, householdRows, linkRows] = yield* Effect.all(
        [
          dbQuery(() =>
            db
              .select({ id: events.id, name: events.name })
              .from(events)
              .where(eq(events.weddingId, weddingId))
              .orderBy(asc(events.sortOrder), asc(events.name))
              .all(),
          ),
          snapshot
            ? dbQuery(() =>
                db
                  .select(snapshotColumns)
                  .from(families)
                  .leftJoin(guests, eq(guests.familyId, families.id))
                  .where(guestScope)
                  .all(),
              )
            : dbQuery(() =>
                db
                  .select(guestColumns)
                  .from(guests)
                  .innerJoin(families, eq(guests.familyId, families.id))
                  .where(guestScope)
                  .all(),
              ),
          dbQuery(() =>
            db
              .select({ guestId: guestEvents.guestId, eventId: guestEvents.eventId })
              .from(guestEvents)
              .innerJoin(guests, eq(guestEvents.guestId, guests.id))
              .innerJoin(families, eq(guests.familyId, families.id))
              .where(guestScope)
              .all(),
          ),
        ],
        { concurrency: 3 },
      );
      const invited = new Set(linkRows.map((l) => `${l.guestId}::${l.eventId}`));

      interface Guest {
        readonly guestId: string;
        readonly firstName: string;
        readonly lastName: string;
        readonly nickname: string | null;
        readonly email: string | null;
        readonly sortOrder: number;
        readonly source: string;
        readonly emailRecord: string;
        readonly externalId: string | null;
      }
      interface Household {
        readonly familyId: string;
        readonly familyName: string;
        readonly publicId: string;
        readonly source: string;
        readonly guests: Guest[];
      }
      const byFamily = new Map<string, Household>();
      for (const row of householdRows) {
        let household = byFamily.get(row.familyId);
        if (!household) {
          household = {
            familyId: row.familyId,
            familyName: row.familyName,
            publicId: row.publicId,
            source: "familySource" in row ? row.familySource : "import",
            guests: [],
          };
          byFamily.set(row.familyId, household);
        }
        if (row.guestId === null || row.firstName === null || row.lastName === null) continue;
        household.guests.push({
          guestId: row.guestId,
          firstName: row.firstName,
          lastName: row.lastName,
          nickname: row.nickname,
          email: row.email,
          sortOrder: row.sortOrder ?? 0,
          source: ("guestSource" in row ? row.guestSource : null) ?? "import",
          emailRecord: "emailSource" in row ? emailRecordCell(row) : "",
          externalId: "externalId" in row ? row.externalId : null,
        });
      }
      const householdKey = (h: Household) => h.familyName.trim().toLowerCase();
      const households = [...byFamily.values()].toSorted((a, b) => {
        const ka = householdKey(a);
        const kb = householdKey(b);
        return ka < kb ? -1 : ka > kb ? 1 : 0;
      });
      for (const h of households) {
        h.guests.sort((a, b) => a.sortOrder - b.sortOrder || (a.guestId < b.guestId ? -1 : 1));
      }

      const withExternalIds = households.some((h) => h.guests.some((g) => g.externalId !== null));
      const header = [
        ...GUEST_SHEET_FIXED_HEADERS,
        GUEST_NICKNAME_HEADER,
        GUEST_EMAIL_HEADER,
        ...eventRows.map((e) => e.name),
        ...(withIds ? [FAMILY_CODE_HEADER, GUEST_ID_HEADER] : []),
        ...(snapshot ? [FAMILY_SOURCE_HEADER, GUEST_SOURCE_HEADER, GUEST_EMAIL_RECORD_HEADER] : []),
        ...(withExternalIds ? [GUEST_EXTERNAL_ID_HEADER] : []),
      ];

      const data: string[][] = [];
      households.forEach((h, familyIndex) => {
        const familyKey = withIds ? h.familyId : `fam-${String(familyIndex + 1).padStart(3, "0")}`;
        if (h.guests.length === 0) {
          data.push([
            familyKey,
            h.familyName,
            "",
            "",
            "",
            "",
            ...eventRows.map(() => ""),
            h.publicId,
            "",
            h.source,
            "",
            "",
            ...(withExternalIds ? [""] : []),
          ]);
          return;
        }
        for (const g of h.guests) {
          const cells = [
            familyKey,
            h.familyName,
            g.firstName,
            g.lastName,
            g.nickname ?? "",
            g.email ?? "",
            ...eventRows.map((e) => (invited.has(`${g.guestId}::${e.id}`) ? "x" : "")),
          ];
          if (withIds) cells.push(h.publicId, g.guestId);
          if (snapshot) cells.push(h.source, g.source, g.emailRecord);
          if (withExternalIds) cells.push(g.externalId ?? "");
          data.push(cells);
        }
      });

      if (data.length > MAX_ROWS) {
        yield* Effect.logWarning("state export exceeds import row cap", {
          exportedRows: data.length,
          importCap: MAX_ROWS,
          weddingId,
        });
      }

      return serialiseCsv(header, data, { guard: !snapshot });
    }).pipe(Effect.withSpan("cire.state-export.guestsCsv"));
  },
};
