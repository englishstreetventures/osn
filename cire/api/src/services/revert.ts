import { events, families, guests, imports, weddings } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { and, asc, desc, eq, lt, ne } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { Effect, Data, Option, Schema } from "effect";

import { DbService, dbQuery } from "../db";
import { EVENT_ID_HEADER } from "../lib/sheet-headers";
import { metricImportReverted } from "../metrics";
import { ChangeScope } from "../schemas/import";
import type {
  DesiredFamily,
  EventLink,
  ImportPlan,
  ImportSummary,
  ParsedEvent,
} from "../schemas/import";
import {
  ChangeConflict,
  claimChanges,
  commitClaimStatement,
  currentEventsAsParsed,
  holdsWithJoySheet,
  underClaim,
} from "./changes";
import { normaliseName, nullableString } from "./guest-event-validation";
import { applyImport, diffAgainstDb, ImportError } from "./import";
import { R2Service, fetchUpload, R2Error } from "./r2-imports";
import { parseCsv, parseEventsCsv, parseGuestsCsv } from "./spreadsheet";
import type { SheetKind, SpreadsheetParseError } from "./spreadsheet";
import { CapacityExceeded } from "./tiers";
import { splitSameName } from "./upload-match";

export class NoPriorImport extends Data.TaggedError("NoPriorImport")<{
  readonly currentImportId: string;
}> {}

export class RevertParseError extends Data.TaggedError("RevertParseError")<{
  readonly reason: string;
}> {}

class ChangeNotApplied extends Data.TaggedError("ChangeNotApplied")<{
  readonly status: string;
}> {}

type RevertError =
  | ChangeConflict
  | ChangeNotApplied
  | NoPriorImport
  | R2Error
  | RevertParseError
  | ImportError
  | CapacityExceeded;

const StoredScope = Schema.Struct({ scope: ChangeScope });

/**
 * The halves a revert of this change restores: the `scope` the preview stored on
 * the change row's summary (`ChangeSummary` in `routes/organiser-changes.ts`).
 *
 * A row with no readable scope — written before scopes existed, or a summary
 * that does not parse — restores both halves. That is the right default here
 * even though apply refuses an editor row without a scope: at apply, `both`
 * would read an events draft's empty household list as "remove every household",
 * but a before-image always captures both halves, so `both` is the complete
 * pre-change state and cannot become a mass delete.
 */
export function storedRevertScope(summary: string): ChangeScope {
  let parsed: unknown;
  try {
    parsed = JSON.parse(summary);
  } catch {
    return "both";
  }
  return revertScopeOf(parsed);
}

/** {@link storedRevertScope} for a summary the caller has already parsed. */
export function revertScopeOf(parsedSummary: unknown): ChangeScope {
  return Option.match(Schema.decodeUnknownOption(StoredScope)(parsedSummary), {
    onNone: (): ChangeScope => "both",
    onSome: (stored) => stored.scope,
  });
}

const parseFailed = (sheet: SheetKind) => (e: SpreadsheetParseError) =>
  new RevertParseError({ reason: `${sheet} parse failed: ${e._tag}` });

function reconcileToSnapshot(
  targetImportId: string,
  weddingId: string,
  eventsCsv: string,
  guestsCsv: string,
  finalize: BatchItem<"sqlite">[] = [],
): Effect.Effect<ImportSummary, RevertParseError | ImportError | CapacityExceeded, DbService> {
  return Effect.gen(function* () {
    const hasEvents = eventsCsv.trim().length > 0;
    const hasGuests = guestsCsv.trim().length > 0;
    if (!hasEvents && !hasGuests) {
      return yield* Effect.fail(new RevertParseError({ reason: "snapshot carries neither sheet" }));
    }
    const scope: ChangeScope = !hasEvents ? "guests" : !hasGuests ? "events" : "both";

    const desiredEvents = hasEvents
      ? yield* parseEventsCsv(eventsCsv, { allowNoRows: true, stored: true }).pipe(
          Effect.mapError(parseFailed("events")),
        )
      : yield* currentEventsAsParsed(weddingId);
    const desiredFamilies = hasGuests
      ? yield* parseGuestsCsv(guestsCsv, desiredEvents, { allowNoRows: true }).pipe(
          Effect.mapError(parseFailed("guests")),
          Effect.flatMap((parsed) => splitSameName(parsed, weddingId)),
        )
      : [];

    const plan = yield* diffAgainstDb(desiredEvents, desiredFamilies, weddingId, {
      scope,
      warnings: false,
      emails: "ignore",
    }).pipe(Effect.orDie);
    return yield* applyImport(targetImportId, plan, weddingId, finalize);
  });
}

const RESTORE_MANAGES_MANUAL = true;

/** One row of a before-image's events sheet: its name and its stored id. */
interface SnapshotEventKey {
  readonly name: string;
  readonly id: string | undefined;
}

function readSnapshotEventKeys(
  eventsCsv: string,
): Effect.Effect<SnapshotEventKey[], RevertParseError> {
  return Effect.gen(function* () {
    const [header = [], ...rows] = parseCsv(eventsCsv);
    const headerNorm = header.map(normaliseName);
    const idxName = headerNorm.indexOf(normaliseName("Event Name"));
    if (idxName === -1) {
      return yield* Effect.fail(
        new RevertParseError({ reason: "events snapshot has no Event Name column" }),
      );
    }
    const idxId = headerNorm.indexOf(normaliseName(EVENT_ID_HEADER));
    return rows
      .filter((row) => row.some((cell) => cell.trim().length > 0))
      .map((row) => ({
        name: (row[idxName] ?? "").trim(),
        id: idxId === -1 ? undefined : (nullableString(row[idxId] ?? "") ?? undefined),
      }));
  });
}

/** A before-image's households with attendance renamed to the live schedule. */
interface TranslatedAttendance {
  readonly families: DesiredFamily[];
  /** Every live event some snapshot event resolved to. */
  readonly knownEventIds: ReadonlySet<string>;
}

/**
 * Rewrite a before-image's attendance, which names events as they were called
 * at the checkpoint, to the names the same events carry NOW — for a
 * guests-scoped revert, which reconciles attendance against the live schedule.
 *
 * Each snapshot event resolves to a live event by `Event ID` first, so a rename
 * since the checkpoint is followed. Only when the id is gone does it fall back
 * to the name, as the rest of the revert does — the event was deleted and
 * re-created under the same name since. Each live event is claimed at most once,
 * so a name fallback can never take an event another snapshot event holds by id.
 * An invitation to an event that resolves to nothing is dropped: the event no
 * longer exists, and a guests revert does not bring events back.
 *
 * `knownEventIds` is every live event some snapshot event resolved to. The
 * snapshot is silent about the others — they were created after the checkpoint
 * — so the caller keeps their invitations rather than reading the silence as
 * "nobody was invited".
 */
export function translateAttendance(
  snapshotFamilies: readonly DesiredFamily[],
  snapshotEvents: readonly SnapshotEventKey[],
  liveEvents: readonly { readonly id: string; readonly name: string }[],
): TranslatedAttendance {
  const liveById = new Map(liveEvents.map((e) => [e.id, e]));
  const claimed = new Set<string>();
  const resolved: ({ readonly id: string; readonly name: string } | undefined)[] = [];

  snapshotEvents.forEach((snap, i) => {
    const live = snap.id === undefined ? undefined : liveById.get(snap.id);
    if (live && !claimed.has(live.id)) {
      resolved[i] = live;
      claimed.add(live.id);
    }
  });
  snapshotEvents.forEach((snap, i) => {
    if (resolved[i]) return;
    const norm = normaliseName(snap.name);
    const live = liveEvents.find((e) => !claimed.has(e.id) && normaliseName(e.name) === norm);
    if (live) {
      resolved[i] = live;
      claimed.add(live.id);
    }
  });

  const liveNameBySnapshotName = new Map<string, string>();
  snapshotEvents.forEach((snap, i) => {
    const live = resolved[i];
    const norm = normaliseName(snap.name);
    if (live && !liveNameBySnapshotName.has(norm)) liveNameBySnapshotName.set(norm, live.name);
  });

  const translated = snapshotFamilies.map((family) => ({
    ...family,
    guests: family.guests.map((guest) => ({
      ...guest,
      eventNames: [
        ...new Set(
          guest.eventNames.flatMap((name) => {
            const live = liveNameBySnapshotName.get(normaliseName(name));
            return live === undefined ? [] : [live];
          }),
        ),
      ],
    })),
  }));
  return { families: translated, knownEventIds: claimed };
}

function reinviteToRecreatedEvents(
  plan: ImportPlan,
  snapshotEvents: readonly ParsedEvent[],
  guestsCsv: Effect.Effect<string, R2Error, R2Service>,
  weddingId: string,
): Effect.Effect<EventLink[], RevertParseError | R2Error, DbService | R2Service> {
  return Effect.gen(function* () {
    if (plan.eventCreates.length === 0) return [];
    const recreatedIdByName = new Map(
      plan.eventCreates.map((ec) => [normaliseName(ec.event.name), ec.id]),
    );

    const snapshotFamilies = yield* parseGuestsCsv(yield* guestsCsv, snapshotEvents, {
      snapshot: true,
    }).pipe(Effect.mapError(parseFailed("guests")));
    const wanted: EventLink[] = [];
    for (const family of snapshotFamilies) {
      for (const guest of family.guests) {
        if (guest.id === undefined) continue;
        for (const name of guest.eventNames) {
          const eventId = recreatedIdByName.get(normaliseName(name));
          if (eventId !== undefined) wanted.push({ guestId: guest.id, eventId });
        }
      }
    }
    if (wanted.length === 0) return [];

    const db = yield* DbService;
    const live = yield* dbQuery(() =>
      db
        .select({ id: guests.id, plusOneOf: guests.plusOneOfGuestId })
        .from(guests)
        .innerJoin(families, eq(guests.familyId, families.id))
        .where(and(eq(families.weddingId, weddingId), ne(families.kind, "host")))
        .all(),
    );
    const liveIds = new Set(live.map((g) => g.id));
    const plusOneOf = new Map(
      live.flatMap((g) => (g.plusOneOf === null ? [] : [[g.plusOneOf, g.id] as const])),
    );
    return wanted
      .filter((link) => liveIds.has(link.guestId))
      .flatMap((link) => {
        const plusOneId = plusOneOf.get(link.guestId);
        return plusOneId === undefined
          ? [link]
          : [link, { guestId: plusOneId, eventId: link.eventId }];
      });
  });
}

function restoreBeforeImage(
  changeId: string,
  weddingId: string,
  scope: ChangeScope,
  keys: { readonly events: string; readonly guests: string },
  finalize: BatchItem<"sqlite">[],
): Effect.Effect<
  ImportSummary,
  RevertParseError | ImportError | CapacityExceeded | R2Error,
  DbService | R2Service
> {
  return Effect.gen(function* () {
    let plan: ImportPlan;
    if (scope === "guests") {
      const [eventsCsv, guestsCsv] = yield* Effect.all(
        [fetchUpload(keys.events), fetchUpload(keys.guests)],
        { concurrency: 2 },
      );
      const snapshotEvents = yield* readSnapshotEventKeys(eventsCsv);
      const snapshotFamilies = yield* parseGuestsCsv(guestsCsv, snapshotEvents, {
        snapshot: true,
      }).pipe(Effect.mapError(parseFailed("guests")));
      const db = yield* DbService;
      const liveEvents = yield* dbQuery(() =>
        db
          .select({ id: events.id, name: events.name })
          .from(events)
          .where(eq(events.weddingId, weddingId))
          .orderBy(asc(events.sortOrder), asc(events.name))
          .all(),
      );
      const { families: desired, knownEventIds } = translateAttendance(
        snapshotFamilies,
        snapshotEvents,
        liveEvents,
      );
      const diffed = yield* diffAgainstDb([], desired, weddingId, {
        scope,
        existingEvents: liveEvents,
        removeManual: RESTORE_MANAGES_MANUAL,
        warnings: false,
        emails: "restore",
        restore: true,
      }).pipe(Effect.orDie);
      plan = {
        ...diffed,
        eventLinkRemoves: diffed.eventLinkRemoves.filter((link) => knownEventIds.has(link.eventId)),
      };
    } else if (scope === "events") {
      const snapshotEvents = yield* parseEventsCsv(yield* fetchUpload(keys.events), {
        snapshot: true,
      }).pipe(Effect.mapError(parseFailed("events")));
      const diffed = yield* diffAgainstDb(snapshotEvents, [], weddingId, {
        scope,
        removeManual: RESTORE_MANAGES_MANUAL,
        warnings: false,
      }).pipe(Effect.orDie);
      const reinvites = yield* reinviteToRecreatedEvents(
        diffed,
        snapshotEvents,
        fetchUpload(keys.guests),
        weddingId,
      );
      plan = { ...diffed, eventLinkCreates: [...diffed.eventLinkCreates, ...reinvites] };
    } else {
      const [eventsCsv, guestsCsv] = yield* Effect.all(
        [fetchUpload(keys.events), fetchUpload(keys.guests)],
        { concurrency: 2 },
      );
      const snapshotEvents = yield* parseEventsCsv(eventsCsv, { snapshot: true }).pipe(
        Effect.mapError(parseFailed("events")),
      );
      const snapshotFamilies = yield* parseGuestsCsv(guestsCsv, snapshotEvents, {
        snapshot: true,
      }).pipe(Effect.mapError(parseFailed("guests")));
      plan = yield* diffAgainstDb(snapshotEvents, snapshotFamilies, weddingId, {
        scope,
        removeManual: RESTORE_MANAGES_MANUAL,
        warnings: false,
        emails: "restore",
        restore: true,
      }).pipe(Effect.orDie);
    }
    return yield* applyImport(changeId, plan, weddingId, finalize, { via: "revert" });
  });
}

/**
 * Revert a change (import or editor save): put back the halves of the wedding
 * it saved — its stored `scope` ({@link storedRevertScope}) — as they were
 * before it was applied.
 *
 * BEFORE-IMAGE PATH (E3, [[guest-event-editor]] §4): when the change row carries
 * a before-image (`beforeEventsR2Key`/`beforeGuestsR2Key`, captured at apply
 * time), reconcile the change's halves to those snapshot CSVs
 * ({@link restoreBeforeImage}). This restores the pre-change state of those
 * halves REGARDLESS of what interleaved between changes (other imports, editor
 * saves) — it is not the "re-apply the previous import's sheets" heuristic.
 * Rows that still exist match by id, so a rename since is undone in place, and a
 * guest who has gone to another household since goes back with their reply. A
 * household whose row is gone is found by its invite code, never by its name,
 * which another household may share; one found by neither is made again with that
 * code. A guest whose row is gone is made again under the id the before-image has
 * for them, unless a row holds it.
 *
 * LEGACY FALLBACK: a row with NO before-image (NULL keys — an import applied
 * before E3, or one whose before-image was pruned) keeps the old behaviour:
 * re-fetch the most-recent-earlier applied import's uploaded sheets and re-apply
 * them — only the sheet for the change's half when its scope names one. A sheet
 * that came from WithJoy is not re-applied: it says who the file held, not what
 * the wedding looked like.
 *
 * Non-goals ([[guest-event-editor]] §4), true of BOTH paths and not claimed
 * otherwise: a revert does not restore cascade-deleted RSVPs, nor the
 * image/crop of a re-created event — an id-matched update leaves those
 * columns untouched, and a recreate cannot recover them. The revert plan
 * therefore never asserts it restores them.
 *
 * Failure modes:
 *  - `ChangeNotApplied` — the change is a `preview` or already `reverted`.
 *  - `NoPriorImport` — legacy path only: there is no earlier `applied` import,
 *    it did not carry the sheet for the change's half, or that sheet came from
 *    WithJoy.
 */
export function revertImport(
  importId: string,
  weddingId: string,
): Effect.Effect<ImportSummary, RevertError, DbService | R2Service> {
  return Effect.gen(function* () {
    const db = yield* DbService;

    const [found] = yield* dbQuery(() =>
      db
        .select({ change: imports, head: weddings.changeRev })
        .from(imports)
        .innerJoin(weddings, eq(weddings.id, imports.weddingId))
        .where(and(eq(imports.id, importId), eq(imports.weddingId, weddingId)))
        .all(),
    );
    if (!found) {
      return yield* Effect.fail(new NoPriorImport({ currentImportId: importId }));
    }
    const current = found.change;
    if (current.status !== "applied") {
      return yield* Effect.fail(new ChangeNotApplied({ status: current.status }));
    }
    const scope = storedRevertScope(current.summary);

    const claim = yield* claimChanges(weddingId, String(found.head));
    const markReverted = [
      commitClaimStatement(db, claim, { id: current.id, status: "applied" }),
      db
        .update(imports)
        .set({ status: "reverted", revertedAt: Temporal.Now.instant().epochMilliseconds })
        .where(and(eq(imports.id, current.id), eq(imports.status, "applied"))),
    ];

    const hasBeforeImage = Boolean(current.beforeEventsR2Key && current.beforeGuestsR2Key);
    const restore = Effect.gen(function* () {
      if (current.beforeEventsR2Key && current.beforeGuestsR2Key) {
        return yield* restoreBeforeImage(
          current.id,
          weddingId,
          scope,
          { events: current.beforeEventsR2Key, guests: current.beforeGuestsR2Key },
          markReverted,
        );
      }

      const [prior] = yield* dbQuery(() =>
        db
          .select({
            id: imports.id,
            eventsR2Key: imports.eventsR2Key,
            guestsR2Key: imports.guestsR2Key,
            summary: imports.summary,
          })
          .from(imports)
          .where(
            and(
              eq(imports.weddingId, weddingId),
              eq(imports.status, "applied"),
              eq(imports.kind, "import"),
              ne(imports.id, current.id),
              lt(imports.uploadedAt, current.uploadedAt),
            ),
          )
          .orderBy(desc(imports.uploadedAt))
          .limit(1)
          .all(),
      );
      if (!prior || (scope !== "events" && holdsWithJoySheet(prior.summary))) {
        return yield* Effect.fail(new NoPriorImport({ currentImportId: importId }));
      }

      const eventsCsv = scope === "guests" ? "" : yield* fetchUpload(prior.eventsR2Key);
      const guestsCsv = scope === "events" ? "" : yield* fetchUpload(prior.guestsR2Key);
      const scopedHalf = scope === "events" ? eventsCsv : scope === "guests" ? guestsCsv : null;
      if (scopedHalf !== null && scopedHalf.trim().length === 0) {
        return yield* Effect.fail(new NoPriorImport({ currentImportId: importId }));
      }
      return yield* reconcileToSnapshot(prior.id, weddingId, eventsCsv, guestsCsv, markReverted);
    });
    const summary = yield* underClaim(claim, restore, (e) => e._tag !== "ImportError");

    yield* Effect.logInfo("change reverted", {
      scope,
      path: hasBeforeImage ? "before-image" : "legacy",
    });
    return summary;
  }).pipe(
    Effect.tap(() => Effect.sync(() => metricImportReverted("ok"))),
    Effect.tapError(() => Effect.sync(() => metricImportReverted("error"))),
    Effect.withSpan("cire.import.revert"),
  );
}
