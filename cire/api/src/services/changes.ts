import { events, imports, weddings } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { and, asc, eq, exists, isNull, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { Cause, Data, Effect, Option, Schema } from "effect";

import { DbService, dbQuery } from "../db";
import type { Db } from "../db";
import { weddingIsLive } from "../db/live-wedding";
import {
  ChangeScope,
  DesiredState,
  MAX_ABOUT_LENGTH,
  MAX_CELL_LENGTH,
  MAX_ROWS,
} from "../schemas/import";
import type { ImportPlan, ParsedEvent, ParsedFamily, Provenance } from "../schemas/import";
import { decodePalette, safeHttpUrl } from "./claim";
import { tidyEditorEvent } from "./guest-event-validation";
import { RECONCILE_GRACE_MS } from "./r2-reconcile";
import { parseEventsCsv } from "./spreadsheet";
import type { SpreadsheetParseError } from "./spreadsheet";
import { settleUpload, type WithJoyReport } from "./upload-match";
import { translateWithJoy } from "./withjoy";

const CSV_SLOTS = ["eventsCsv", "guestsCsv"] as const;

const FileAnswer = Schema.Struct({
  row: Schema.Number.check(
    Schema.isInt(),
    Schema.makeFilter((row) => (row > 1 ? undefined : "row 1 is the header")),
  ),
  about: Schema.String.check(Schema.isMaxLength(MAX_ABOUT_LENGTH)),
  person: Schema.optional(Schema.Literals(["same", "new"])),
  place: Schema.optional(Schema.Literals(["keep", "move"])),
});

const CsvChangeBody = Schema.Struct({
  eventsCsv: Schema.optional(Schema.String),
  guestsCsv: Schema.optional(Schema.String),
  removeManual: Schema.optional(Schema.Boolean),
  mainEvent: Schema.optional(
    Schema.String.check(
      Schema.isMaxLength(MAX_CELL_LENGTH),
      Schema.makeFilter((name) => (name.trim().length > 0 ? undefined : "a blank event name")),
    ),
  ),
  answers: Schema.optional(Schema.Array(FileAnswer).check(Schema.isMaxLength(MAX_ROWS))),
}).check(
  Schema.makeFilter((body) =>
    CSV_SLOTS.some((slot) => body[slot] !== undefined)
      ? undefined
      : "at least one of eventsCsv / guestsCsv is required",
  ),
);
type CsvChangeBody = Schema.Schema.Type<typeof CsvChangeBody>;

const DesiredStateChangeBody = Schema.Struct({
  desiredState: DesiredState,
  scope: Schema.optional(ChangeScope),
  removeManual: Schema.Literal(true),
  baseRevision: Schema.String,
});
type DesiredStateChangeBody = Schema.Schema.Type<typeof DesiredStateChangeBody>;

const ChangeBody = Schema.Union([DesiredStateChangeBody, CsvChangeBody]);
type ChangeBody = Schema.Schema.Type<typeof ChangeBody>;

const ExclusiveFrontDoor = Schema.Unknown.check(
  Schema.makeFilter((raw) =>
    typeof raw === "object" &&
    raw !== null &&
    "desiredState" in raw &&
    CSV_SLOTS.some((slot) => slot in raw)
      ? "a change is either an editor draft (desiredState) or a spreadsheet upload (eventsCsv/guestsCsv), never both"
      : undefined,
  ),
);

interface DecodedChange {
  /** The desired state both shapes reduce to — the input `diffAgainstDb` reads. */
  readonly desiredState: DesiredState;
  /**
   * True for the editor front door, which states it in its body: the draft is
   * the whole truth, so the diff manages every row it was shown. For a CSV
   * upload this is the caller's `removeManual` toggle (default false —
   * provenance default).
   */
  readonly removeManual: boolean;
  /**
   * The head revision the editor read before loading its draft's rows, or
   * `null` for a spreadsheet upload (a sheet is not built from loaded rows).
   */
  readonly baseRevision: string | null;
  /**
   * Whether an id-less desired row may match an existing row by NAME. `true` for
   * a spreadsheet upload (a sheet without the fidelity columns has no ids at
   * all); `false` for the editor front door, whose draft carries an id for every
   * row that exists — so an id-less row there means "newly added", and adopting
   * a same-named existing row would silently undo the organiser's deletion of
   * it. See {@link import.DiffOptions.matchByName}.
   */
  readonly matchByName: boolean;
  /**
   * The CSV texts to persist when the change came in as a spreadsheet upload,
   * so the change row keeps the uploaded sheets for apply's re-diff.
   * A sheet the organiser did not upload is `null` — the row stores `""` in that
   * slot and {@link DecodedChange.scope} is what tells apply to skip it.
   * The whole field is `null` for a DesiredState-JSON editor save.
   */
  readonly uploadedCsv: {
    readonly eventsCsv: string | null;
    readonly guestsCsv: string | null;
  } | null;
  /**
   * What the preview tells the couple of a WithJoy file; null for any other
   * change. {@link DecodedChange.uploadedCsv} then holds its translation, never
   * the file.
   */
  readonly withJoy: WithJoyReport | null;
  /** `'import'` (spreadsheet) or `'editor'` (draft-save) — the change kind (E3). */
  readonly kind: "import" | "editor";
  /**
   * Which halves of the wedding this change is authoritative over. `"both"` for
   * a two-sheet upload and for an editor save that sends no scope; a
   * single-sheet upload is `"events"` / `"guests"`, and each editor sends its
   * own half. Persisted on the change row's summary so apply (which re-diffs
   * against live state) manages the same halves the preview was computed under,
   * and a revert restores only those halves.
   */
  readonly scope: ChangeScope;
  /**
   * The `source` stamped on every household and guest the change creates
   * ({@link createSourceFor}), passed to the diff as `createSource`.
   */
  readonly createSource: Provenance;
}

/**
 * The provenance a change of this kind stamps on the rows it creates: `'manual'`
 * for an editor save, `'import'` for a spreadsheet upload. Apply re-derives it
 * from the stored `kind`, so preview and apply stamp the same value.
 */
export function createSourceFor(kind: "import" | "editor"): Provenance {
  return kind === "editor" ? "manual" : "import";
}

/**
 * The header `GET /events` answers the wedding's change revision in, the value
 * `GET /changes/head` answers as `revision`. The portal is on another origin,
 * so the app's CORS policy exposes it.
 */
export const CHANGE_REVISION_HEADER = "Change-Revision";

/**
 * The wedding's CURRENT events, in the parser's shape.
 *
 * A guests-only upload still needs the event list: the guest sheet's attendance
 * columns are matched by name against it, and the diff resolves those names to
 * event ids.
 *
 * This maps DB rows STRAIGHT to `ParsedEvent`. The obvious-looking alternative —
 * serialise through `state-export.ts` and re-parse with `parseEventsCsv`, reusing
 * E1's tested export→import fixpoint — is wrong here, in two ways:
 *
 *  1. **Correctness.** `parseEventsCsv` applies the guards that exist to sanitise
 *     an UNTRUSTED UPLOAD: the formula-injection scan (rejecting any cell
 *     starting `=`, `+`, `-`, `@`) and the ISO-timestamp shape check. Our own
 *     rows have never had to satisfy those — an event created in the editor can
 *     legitimately have an address of `-12 Smith Street` or a dress code of
 *     `- black tie`. Round-tripping through the parser would fail on that live
 *     data and, because the error is stamped `sheet: "events"`, would blame a
 *     file the organiser never uploaded and cannot fix from the upload form.
 *  2. **Cost.** It spent a second D1 read of `events` plus an O(events × cells)
 *     serialise / re-parse / re-validate pass, on a path whose consumers read
 *     only `name` (`parseGuestsCsv`'s column matching) and `id`.
 *
 * The projection below is the full `ParsedEvent` shape rather than the two fields
 * today's consumers touch, so the value stays an honest desired-state event and a
 * future reader of `desiredState.events` isn't handed a half-built record. The
 * place, run of show, getting-there notes and guest policy are left out: absent
 * says nothing about them, a guests-scoped change emits no event op to write
 * them, and the run of show would cost a second read.
 */
export function currentEventsAsParsed(
  weddingId: string,
): Effect.Effect<ParsedEvent[], never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const rows = yield* dbQuery(() =>
      db
        .select({
          id: events.id,
          name: events.name,
          startAt: events.startAt,
          endAt: events.endAt,
          timezone: events.timezone,
          description: events.description,
          venueName: events.venueName,
          address: events.address,
          dressCodeDescription: events.dressCodeDescription,
          dressCodePalette: events.dressCodePalette,
          pinterestUrl: events.pinterestUrl,
          mapsUrl: events.mapsUrl,
        })
        .from(events)
        .where(eq(events.weddingId, weddingId))
        .orderBy(asc(events.sortOrder), asc(events.name))
        .all(),
    );

    return rows.map((e, i) => ({
      id: e.id,
      name: e.name,
      startAt: e.startAt,
      endAt: e.endAt,
      timezone: e.timezone,
      description: e.description,
      venueName: e.venueName,
      address: e.address,
      dressCodeDescription: e.dressCodeDescription,
      dressCodePalette: decodePalette(e.dressCodePalette).palette ?? [],
      pinterestUrl: safeHttpUrl(e.pinterestUrl),
      mapsUrl: safeHttpUrl(e.mapsUrl),
      sortOrder: i,
    }));
  }).pipe(Effect.withSpan("cire.changes.currentEventsAsParsed"));
}

/** The most text one change may carry, as sent and as stored, in bytes. */
export const MAX_CHANGE_BYTES = 1024 * 1024;

/** The size of these texts together, in bytes of UTF-8. */
export function textBytes(...texts: readonly string[]): number {
  const encoder = new TextEncoder();
  return texts.reduce((total, text) => total + encoder.encode(text).length, 0);
}

/** A change's text is longer than {@link MAX_CHANGE_BYTES}. */
export class ChangeTooLarge extends Data.TaggedError("ChangeTooLarge") {}

/**
 * Decode either request shape into a normalised {@link DecodedChange}. Sheets
 * past {@link MAX_CHANGE_BYTES} are refused before either is parsed. The CSV
 * shape runs the same parser the import always has (`parseEventsCsv` /
 * `parseGuestsCsv`), so both front doors produce an identical DesiredState the
 * one pipeline consumes. A guests sheet from WithJoy is translated first, and
 * the households of either are settled against the wedding's
 * ({@link settleUpload}), as apply does again from the stored sheet.
 */
export function decodeChangeBody(
  raw: unknown,
  weddingId: string,
): Effect.Effect<
  DecodedChange,
  SpreadsheetParseError | Schema.SchemaError | ChangeTooLarge,
  DbService
> {
  return Effect.gen(function* () {
    const body = yield* Schema.decodeUnknownEffect(ChangeBody)(
      yield* Schema.decodeUnknownEffect(ExclusiveFrontDoor)(raw),
    );

    if ("desiredState" in body) {
      return {
        desiredState: {
          ...body.desiredState,
          events: body.desiredState.events.map(tidyEditorEvent),
        },
        removeManual: body.removeManual,
        baseRevision: body.baseRevision,
        matchByName: false,
        uploadedCsv: null,
        withJoy: null,
        kind: "editor",
        scope: body.scope ?? "both",
        createSource: createSourceFor("editor"),
      } satisfies DecodedChange;
    }

    if (textBytes(body.eventsCsv ?? "", body.guestsCsv ?? "") > MAX_CHANGE_BYTES) {
      return yield* new ChangeTooLarge();
    }

    const scope: ChangeScope =
      body.eventsCsv === undefined ? "guests" : body.guestsCsv === undefined ? "events" : "both";

    const desiredEvents =
      body.eventsCsv === undefined
        ? yield* currentEventsAsParsed(weddingId)
        : yield* parseEventsCsv(body.eventsCsv);
    const translated =
      body.guestsCsv === undefined
        ? null
        : yield* translateWithJoy(body.guestsCsv, desiredEvents, {
            mainEvent: body.mainEvent ?? null,
            answers: new Map(body.answers?.map(({ row, ...answer }) => [row, answer])),
          });
    const guestsCsv = translated?.csv ?? body.guestsCsv;
    const { families, who } =
      guestsCsv === undefined
        ? { families: [], who: null }
        : yield* settleUpload(guestsCsv, weddingId, {
            withJoy: translated !== null,
            removeManual: body.removeManual ?? false,
            events: desiredEvents,
          });

    return {
      desiredState: {
        events: desiredEvents as readonly ParsedEvent[],
        families: families as readonly ParsedFamily[],
      },
      removeManual: body.removeManual ?? false,
      baseRevision: null,
      matchByName: true,
      uploadedCsv: { eventsCsv: body.eventsCsv ?? null, guestsCsv: guestsCsv ?? null },
      withJoy: translated && who ? { ...translated.report, ...who } : null,
      kind: "import",
      scope,
      createSource: createSourceFor("import"),
    } satisfies DecodedChange;
  });
}

const WithJoySummary = Schema.fromJsonString(Schema.Struct({ sheet: Schema.Literal("withjoy") }));

/**
 * Whether a change's stored guests sheet is the translation of a WithJoy file.
 * The server writes the mark at preview, from the file's headers; a summary
 * without it is a Cire sheet's.
 */
export function holdsWithJoySheet(summary: string): boolean {
  return Option.isSome(Schema.decodeUnknownOption(WithJoySummary)(summary));
}

/**
 * The wedding's current head revision: its `weddings.change_rev` counter as a
 * decimal string (§6 "Concurrency guard").
 *
 * The counter moves in the same D1 batch as every committed apply or revert
 * ({@link commitClaimStatement}), and whenever a change that may have written
 * part of its data gives up ({@link releaseClaim}), so it moves exactly when
 * the wedding does. A `preview` writes nothing, so it never moves it.
 */
export function headRevision(weddingId: string): Effect.Effect<string, never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const [row] = yield* dbQuery(() =>
      db.select({ rev: weddings.changeRev }).from(weddings).where(eq(weddings.id, weddingId)).all(),
    );
    return String(row?.rev ?? 0);
  }).pipe(Effect.withSpan("cire.changes.headRevision"));
}

/**
 * The wedding changed, or is changing, after a request read its head at
 * `baseRevision`: its head is now `currentRevision`, or a change holds its
 * claim. See {@link refuseUnlessMoved}.
 */
export class MovedSinceRead extends Data.TaggedError("MovedSinceRead")<{
  readonly baseRevision: string;
  readonly currentRevision: string;
}> {}

/**
 * Fail with `refusal`, unless the wedding has moved since `baseRevision` —
 * then with {@link MovedSinceRead}. For a refusal decided from rows read after
 * the head was: the diff refuses an event field a save "changes" from the
 * stored row, and a change that commits between the head read and the rows
 * read makes a draft's value as loaded look like such a change. Then the draft
 * is stale and its editor must reload, not fix a field nobody touched. Every
 * writer of an event moves the head when it commits, and holds the claim while
 * it writes, so a head still at `baseRevision` with no claim held means the
 * rows read were the ones the draft was loaded from. Read only on the refusal
 * path, so an accepted change pays nothing.
 */
export function refuseUnlessMoved<E>(
  weddingId: string,
  baseRevision: string,
  refusal: E,
): Effect.Effect<never, E | MovedSinceRead, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const [row] = yield* dbQuery(() =>
      db
        .select({ rev: weddings.changeRev, claim: weddings.changeClaim })
        .from(weddings)
        .where(eq(weddings.id, weddingId))
        .all(),
    );
    const currentRevision = String(row?.rev ?? 0);
    if (currentRevision !== baseRevision || (row?.claim ?? null) !== null) {
      return yield* Effect.fail(new MovedSinceRead({ baseRevision, currentRevision }));
    }
    return yield* Effect.fail(refusal);
  }).pipe(Effect.withSpan("cire.changes.refuseUnlessMoved"));
}

/**
 * An apply does not carry the removals its change needs confirmed. `missing`:
 * the request confirmed none. `changed`: the change now removes `removals`,
 * and the request confirmed other counts.
 */
export class RemovalsUnconfirmed extends Data.TaggedError("RemovalsUnconfirmed")<{
  readonly reason: "missing" | "changed";
  readonly kind: "import" | "editor";
  readonly removals: RemovalCounts;
}> {}

/** An apply of a WithJoy file whose questions of who a guest is are not all answered. */
export class AnswersMissing extends Data.TaggedError("AnswersMissing")<{
  readonly unanswered: number;
}> {}

function counterOf(revision: string): number | null {
  return /^(0|[1-9]\d*)$/.test(revision) ? Number(revision) : null;
}

/**
 * How long a claim protects its holder. Past this, the holder's Worker is
 * taken to be dead and the next change to try expires it. An apply writes at
 * most a few hundred 50-statement batches, so this sits far above any live one.
 */
export const CLAIM_TTL_MS = 10 * 60 * 1000;

/**
 * An apply refuses a preview this old or older: before it reads anything in
 * R2, and again just before it stores the change's before-image. It is the
 * `cire-sheets` reconciler's grace window less an hour. A change's before-image
 * keys are fixed by its id, and an apply refused after storing it leaves the
 * preview open to a retry that stores it again under the same keys. The
 * reconciler reads an object's age from its listing, so every store of a key
 * must come before the first store of it leaves the grace window. The check
 * just before the store holds each store to this age; the hour covers the
 * store itself and any difference between the Worker's clock and R2's.
 */
export const PREVIEW_EXPIRES_AFTER_MS = RECONCILE_GRACE_MS - 60 * 60 * 1000;

/**
 * A change could not take the wedding.
 *  - `moved` — the head is no longer the one the change was prepared against
 *    (or a dead holder was just expired, which moves it): re-preview.
 *  - `in_progress` — an apply, a revert or a re-mint is writing right now: try again.
 */
export class ChangeConflict extends Data.TaggedError("ChangeConflict")<{
  readonly reason: "moved" | "in_progress";
}> {}

/** A held claim: the wedding it covers and the token that proves it is ours. */
export interface ChangeClaim {
  readonly weddingId: string;
  readonly token: string;
  /** The head the claim was taken at; the commit moves it one on. */
  readonly rev: number;
}

/**
 * Take the wedding for one apply or revert, if its head is still `expected`
 * and nobody else holds it. One conditional UPDATE, so of two changes prepared
 * against the same head exactly one gets it.
 *
 * On a refusal, one more read says why. A claim older than {@link CLAIM_TTL_MS}
 * belongs to a Worker that died, possibly part-way through its writes, so it is
 * expired AND the head moved, and this caller is told `moved`: every draft read
 * before or during the dead change must be re-read.
 */
export function claimChanges(
  weddingId: string,
  expected: string,
): Effect.Effect<ChangeClaim, ChangeConflict, DbService> {
  return Effect.gen(function* () {
    const rev = counterOf(expected);
    if (rev === null) return yield* Effect.fail(new ChangeConflict({ reason: "moved" }));
    const db = yield* DbService;
    const token = crypto.randomUUID();
    const now = Temporal.Now.instant().epochMilliseconds;
    const taken = yield* dbQuery(() =>
      db
        .update(weddings)
        .set({ changeClaim: token, changeClaimedAt: now })
        .where(
          and(
            eq(weddings.id, weddingId),
            eq(weddings.changeRev, rev),
            isNull(weddings.changeClaim),
            weddingIsLive,
          ),
        )
        .returning({ id: weddings.id })
        .all(),
    );
    if (Array.isArray(taken) && taken.length > 0) return { weddingId, token, rev };

    const [row] = yield* dbQuery(() =>
      db
        .select({
          rev: weddings.changeRev,
          claim: weddings.changeClaim,
          claimedAt: weddings.changeClaimedAt,
        })
        .from(weddings)
        .where(eq(weddings.id, weddingId))
        .all(),
    );
    if (row?.claim != null && (row.claimedAt ?? 0) < now - CLAIM_TTL_MS) {
      const seen = row.claim;
      yield* dbQuery(() =>
        db
          .update(weddings)
          .set({
            changeRev: sql`${weddings.changeRev} + 1`,
            changeClaim: null,
            changeClaimedAt: null,
          })
          .where(and(eq(weddings.id, weddingId), eq(weddings.changeClaim, seen)))
          .run(),
      );
      yield* Effect.logWarning("expired a change claim whose holder never finished");
      return yield* Effect.fail(new ChangeConflict({ reason: "moved" }));
    }
    const reason =
      row !== undefined && row.rev === rev && row.claim != null ? "in_progress" : "moved";
    return yield* Effect.fail(new ChangeConflict({ reason }));
  }).pipe(Effect.withSpan("cire.changes.claim"));
}

/**
 * Take the wedding for a write prepared against no head, as a re-mint is, at
 * whatever head it has now. A head that moves between the two reads, or a dead
 * holder expired by the first try, is tried once more; every refusal then is
 * `in_progress`, since trying again is all the caller can do. `head` is the
 * head the caller has just read.
 */
export function claimAtHead(
  weddingId: string,
  head: string,
): Effect.Effect<ChangeClaim, ChangeConflict, DbService> {
  return claimChanges(weddingId, head).pipe(
    Effect.catchTag("ChangeConflict", (e) =>
      e.reason === "moved"
        ? Effect.flatMap(headRevision(weddingId), (now) => claimChanges(weddingId, now))
        : Effect.fail(e),
    ),
    Effect.mapError(() => new ChangeConflict({ reason: "in_progress" })),
  );
}

/**
 * The statement that ends a claim with its change committed: it moves the
 * head one on and frees the wedding. It rides in the change's FINAL batch, and
 * `change` is the change's own row and the status it must still have there:
 * `preview` for an apply, `applied` for a revert, null for a write that has no
 * row, as a re-mint. If the claim is no longer this token's, or that row is
 * gone or has another status, it writes NULL into the NOT NULL `change_rev`,
 * which fails the statement and so, on D1, rolls back the whole batch it rides
 * in, status flip included.
 */
export function commitClaimStatement(
  db: Db,
  claim: ChangeClaim,
  change: { readonly id: string; readonly status: "preview" | "applied" } | null,
): BatchItem<"sqlite"> {
  const rowIsThere =
    change === null
      ? sql`1`
      : exists(
          db
            .select({ one: sql`1` })
            .from(imports)
            .where(and(eq(imports.id, change.id), eq(imports.status, change.status))),
        );
  return db
    .update(weddings)
    .set({
      changeRev: sql`CASE WHEN ${weddings.changeClaim} = ${claim.token} AND ${rowIsThere} THEN ${weddings.changeRev} + 1 ELSE NULL END`,
      changeClaim: null,
      changeClaimedAt: null,
    })
    .where(eq(weddings.id, claim.weddingId));
}

/** The head once `claim`'s change has committed. Nothing else can commit while it is held. */
export function committedRevision(claim: ChangeClaim): string {
  return String(claim.rev + 1);
}

/**
 * Free a claim whose change did not commit. `moved` says whether the change
 * may have written any of its data: if so the head moves too, so a draft read
 * while those writes were landing is refused rather than trusted.
 */
export function releaseClaim(
  claim: ChangeClaim,
  moved: boolean,
): Effect.Effect<void, never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    yield* dbQuery(() =>
      db
        .update(weddings)
        .set({
          changeRev: moved ? sql`${weddings.changeRev} + 1` : weddings.changeRev,
          changeClaim: null,
          changeClaimedAt: null,
        })
        .where(and(eq(weddings.id, claim.weddingId), eq(weddings.changeClaim, claim.token)))
        .run(),
    );
  }).pipe(Effect.withSpan("cire.changes.releaseClaim"));
}

/**
 * Run `write` — everything a change does from its first write to its commit —
 * under `claim`, releasing the claim if it fails. A typed failure that
 * `before` recognises happened before any data statement was sent, so the head
 * stays put and the same preview can be retried (a 402 from the cap check
 * before the write, after an upgrade). Any other failure, a defect or an
 * interruption may have followed a committed batch, so the head moves.
 */
export function underClaim<A, E, R>(
  claim: ChangeClaim,
  write: Effect.Effect<A, E, R>,
  before: (e: E) => boolean,
): Effect.Effect<A, E, R | DbService> {
  return write.pipe(
    Effect.onError((cause) => {
      const failure = Cause.findErrorOption(cause);
      const wroteNothing =
        Option.isSome(failure) &&
        !Cause.hasDies(cause) &&
        !Cause.hasInterrupts(cause) &&
        before(failure.value);
      return releaseClaim(claim, !wroteNothing);
    }),
  );
}

/**
 * The removals an apply must confirm, by half. For an editor save, how many
 * rows it removes from each half of the wedding it leaves EMPTY: 0 for a half
 * the save still populates, does not manage, or that was already empty. For an
 * upload, how many events and households it removes.
 */
export interface RemovalCounts {
  readonly events: number;
  readonly households: number;
}

/**
 * Whether a change empties a managed half of the wedding — every event, or
 * every household — and by how many rows. `null` when it empties neither.
 *
 * An empty half of a draft is a legitimate "remove them all", but it is also
 * exactly what an editor bug that seeds a slice from nothing produces, so
 * apply refuses it unless the request echoes these counts back from the
 * preview that showed them.
 */
export function clearedHalves(
  desired: DesiredState,
  plan: Pick<ImportPlan, "eventRemoves" | "familyRemoves">,
  scope: ChangeScope,
): RemovalCounts | null {
  const eventsRemoved =
    scope !== "guests" && desired.events.length === 0 ? plan.eventRemoves.length : 0;
  const householdsRemoved =
    scope !== "events" && desired.families.length === 0 ? plan.familyRemoves.length : 0;
  return eventsRemoved > 0 || householdsRemoved > 0
    ? { events: eventsRemoved, households: householdsRemoved }
    : null;
}

/**
 * What the preview returns as `clears` and apply holds `confirmClears` to:
 * an editor save's {@link clearedHalves}, or the events and households an
 * upload deletes, whether or not any are left. `null` when there is nothing to
 * confirm.
 */
export function removalsToConfirm(
  kind: "import" | "editor",
  desired: DesiredState,
  plan: Pick<ImportPlan, "eventRemoves" | "familyRemoves">,
  scope: ChangeScope,
): RemovalCounts | null {
  if (kind === "editor") return clearedHalves(desired, plan, scope);
  const eventsRemoved = plan.eventRemoves.length;
  const householdsRemoved = plan.familyRemoves.length;
  return eventsRemoved > 0 || householdsRemoved > 0
    ? { events: eventsRemoved, households: householdsRemoved }
    : null;
}
