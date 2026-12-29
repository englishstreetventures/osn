import { events, families, guestEvents, guests } from "@cire/db";
import { countryName } from "@cire/places";
import type { Temporal } from "@shared/temporal";
import { and, eq, getTableColumns, isNull, ne } from "drizzle-orm";
import { Effect } from "effect";

import { DbService, dbQuery } from "../db";
import { serialiseCsv } from "../lib/csv";
import { startOrder } from "../lib/event-order";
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
import type { ChangeScope, EmailRecord } from "../schemas/import";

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
 *    The guests sheet of a change to the events alone leaves out the address,
 *    its consent record, the external ID and the household code
 *    ({@link stateExportService.snapshot}).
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

const readEvents = (weddingId: string) =>
  Effect.gen(function* () {
    const db = yield* DbService;
    return yield* dbQuery(() =>
      db
        .select({ ...getTableColumns(events), runOfShow: runOfShowColumn })
        .from(events)
        .where(eq(events.weddingId, weddingId))
        .orderBy(...startOrder)
        .all(),
    );
  });

type EventRow = Effect.Success<ReturnType<typeof readEvents>>[number];

function eventsSheet(rows: readonly EventRow[], fidelity: ExportFidelity): string {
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
}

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

const guestScopeOf = (weddingId: string) =>
  and(
    eq(families.weddingId, weddingId),
    ne(families.kind, "host"),
    isNull(guests.plusOneOfGuestId),
  );

const readHouseholds = (weddingId: string, fidelity: ExportFidelity) =>
  Effect.gen(function* () {
    const db = yield* DbService;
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
    const rows = yield* fidelity === "snapshot"
      ? dbQuery(() =>
          db
            .select(snapshotColumns)
            .from(families)
            .leftJoin(guests, eq(guests.familyId, families.id))
            .where(guestScopeOf(weddingId))
            .all(),
        )
      : dbQuery(() =>
          db
            .select(guestColumns)
            .from(guests)
            .innerJoin(families, eq(guests.familyId, families.id))
            .where(guestScopeOf(weddingId))
            .all(),
        );

    const byFamily = new Map<string, Household>();
    for (const row of rows) {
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
    return households;
  });

const readInvitations = (weddingId: string) =>
  Effect.gen(function* () {
    const db = yield* DbService;
    const links = yield* dbQuery(() =>
      db
        .select({ guestId: guestEvents.guestId, eventId: guestEvents.eventId })
        .from(guestEvents)
        .innerJoin(guests, eq(guestEvents.guestId, guests.id))
        .innerJoin(families, eq(guests.familyId, families.id))
        .where(guestScopeOf(weddingId))
        .all(),
    );
    return new Set(links.map((l) => `${l.guestId}::${l.eventId}`));
  });

interface GuestsSheetInput {
  readonly events: readonly { readonly id: string; readonly name: string }[];
  readonly households: readonly Household[];
  readonly invited: ReadonlySet<string>;
}

interface GuestsColumn {
  readonly header: string;
  readonly cell: (household: Household, guest: Guest | undefined, familyKey: string) => string;
}

interface GuestsSheet {
  readonly csv: string;
  readonly rows: number;
}

function guestsSheet(
  { events: eventRows, households, invited }: GuestsSheetInput,
  fidelity: ExportFidelity,
  scope: ChangeScope,
): GuestsSheet {
  const withIds = fidelity !== "import";
  const snapshot = fidelity === "snapshot";
  const withContact = scope !== "events";
  const [familyId, familyName, first, last] = GUEST_SHEET_FIXED_HEADERS;
  const columns: GuestsColumn[] = [
    { header: familyId, cell: (_h, _g, familyKey) => familyKey },
    { header: familyName, cell: (h) => h.familyName },
    { header: first, cell: (_h, g) => g?.firstName ?? "" },
    { header: last, cell: (_h, g) => g?.lastName ?? "" },
    { header: GUEST_NICKNAME_HEADER, cell: (_h, g) => g?.nickname ?? "" },
  ];
  if (withContact) columns.push({ header: GUEST_EMAIL_HEADER, cell: (_h, g) => g?.email ?? "" });
  for (const e of eventRows) {
    columns.push({
      header: e.name,
      cell: (_h, g) => (g !== undefined && invited.has(`${g.guestId}::${e.id}`) ? "x" : ""),
    });
  }
  if (withIds && withContact) {
    columns.push({ header: FAMILY_CODE_HEADER, cell: (h) => h.publicId });
  }
  if (withIds) columns.push({ header: GUEST_ID_HEADER, cell: (_h, g) => g?.guestId ?? "" });
  if (snapshot) {
    columns.push(
      { header: FAMILY_SOURCE_HEADER, cell: (h) => h.source },
      { header: GUEST_SOURCE_HEADER, cell: (_h, g) => g?.source ?? "" },
    );
  }
  if (snapshot && withContact) {
    columns.push({ header: GUEST_EMAIL_RECORD_HEADER, cell: (_h, g) => g?.emailRecord ?? "" });
    if (households.some((h) => h.guests.some((g) => g.externalId !== null))) {
      columns.push({ header: GUEST_EXTERNAL_ID_HEADER, cell: (_h, g) => g?.externalId ?? "" });
    }
  }

  const data = households.flatMap((h, familyIndex) => {
    const familyKey = withIds ? h.familyId : `fam-${String(familyIndex + 1).padStart(3, "0")}`;
    const rows: readonly (Guest | undefined)[] = h.guests.length === 0 ? [undefined] : h.guests;
    return rows.map((g) => columns.map(({ cell }) => cell(h, g, familyKey)));
  });
  return {
    csv: serialiseCsv(
      columns.map(({ header }) => header),
      data,
      { guard: !snapshot },
    ),
    rows: data.length,
  };
}

const warnOverRowCap = (weddingId: string, exportedRows: number) =>
  exportedRows > MAX_ROWS
    ? Effect.logWarning("state export exceeds import row cap", {
        exportedRows,
        importCap: MAX_ROWS,
        weddingId,
      })
    : Effect.void;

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
   * Events sheet: one row per event in date order. The parser assigns
   * `sortOrder` from row order, which decides only between events that start
   * together, and those keep their order. `Location` carries the venue's name,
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
    return readEvents(weddingId).pipe(
      Effect.map((rows) => eventsSheet(rows, fidelity)),
      Effect.withSpan("cire.state-export.eventsCsv"),
    );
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
      const [eventRows, households, invited] = yield* Effect.all(
        [
          dbQuery(() =>
            db
              .select({ id: events.id, name: events.name })
              .from(events)
              .where(eq(events.weddingId, weddingId))
              .orderBy(...startOrder)
              .all(),
          ),
          readHouseholds(weddingId, fidelity),
          readInvitations(weddingId),
        ],
        { concurrency: 3 },
      );
      const sheet = guestsSheet({ events: eventRows, households, invited }, fidelity, "both");
      yield* warnOverRowCap(weddingId, sheet.rows);
      return sheet.csv;
    }).pipe(Effect.withSpan("cire.state-export.guestsCsv"));
  },

  /**
   * Both sheets at `"snapshot"` fidelity, as the before-image of a change of
   * `scope`, from one read each of the events, the households and the
   * invitations. A revert of a change to the events alone reads the guests
   * sheet only to invite guests again to an event it re-creates, so that
   * sheet leaves out `Guest Email`, `Guest Email Record`, `Guest External ID`
   * and `Family Code`.
   */
  snapshot(
    weddingId: string,
    scope: ChangeScope,
  ): Effect.Effect<{ eventsCsv: string; guestsCsv: string }, never, DbService> {
    return Effect.gen(function* () {
      const [eventRows, households, invited] = yield* Effect.all(
        [readEvents(weddingId), readHouseholds(weddingId, "snapshot"), readInvitations(weddingId)],
        { concurrency: 3 },
      );
      const sheet = guestsSheet({ events: eventRows, households, invited }, "snapshot", scope);
      yield* warnOverRowCap(weddingId, sheet.rows);
      return { eventsCsv: eventsSheet(eventRows, "snapshot"), guestsCsv: sheet.csv };
    }).pipe(Effect.withSpan("cire.state-export.snapshot"));
  },
};
