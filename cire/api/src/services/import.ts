import {
  events,
  families,
  guests,
  guestEvents,
  removedHouseholds,
  rsvps,
  seatingAssignments,
  seatingPlans,
  seatingTables,
  sessions,
  taskTemplateDismissals,
  tasks,
  weddingHosts,
  weddings,
} from "@cire/db";
import { epochSecondsToInstant, toEpochSeconds } from "@cire/db/instant";
import { formatDietaryCell, parsePresets } from "@cire/dietary";
import { isValidGuestEmail, normaliseGuestEmail } from "@cire/guest-email";
import { jsonEachIn } from "@shared/db-utils";
import { Temporal } from "@shared/temporal";
import {
  and,
  asc,
  eq,
  exists,
  inArray,
  isNotNull,
  isNull,
  ne,
  notExists,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { AnySQLiteColumn } from "drizzle-orm/sqlite-core";
import { Effect, Data, type Types } from "effect";

import {
  bound,
  commitGroupedBatchResults,
  DbService,
  dbQuery,
  driverErrorText,
  outerColumn,
  startsNewChunk,
} from "../db";
import type { Db } from "../db";
import { anchoredRunAt } from "../lib/run-time";
import { metricGuestEmailChanged, metricGuestMoved, metricImportApplied } from "../metrics";
import type { GuestMoveVia } from "../metrics";
import type {
  ChangeScope,
  EventCreate,
  EventLink,
  EventRemove,
  EventUpdate,
  FamilyCreate,
  FamilyRemove,
  FamilyUpdate,
  GuestCreate,
  GuestMove,
  GuestRemove,
  GuestUpdate,
  ImportPlan,
  DesiredFamily,
  DesiredGuest,
  GuestEmailWrite,
  ImportSummary,
  LinkedTask,
  ParsedEvent,
  Provenance,
  RunOfShowItem,
} from "../schemas/import";
import { perHeadLinesNaming } from "./budget";
import {
  hashGuestEmail,
  leaveSeatsStatement,
  NO_ADDRESS,
  sha256Hex,
  suppressedAmong,
} from "./email-suppression";
import { compareEvent, type StoredEvent } from "./event-details";
import { generateFamilyCode } from "./family-code";
import type { CodeStyle } from "./family-code";
import {
  HELD_EVENT_RULES,
  normaliseName,
  REFUSED_EVENT_FIELDS,
  refusedEventFields,
  sameRunOfShow,
} from "./guest-event-validation";
import type { RefusedEventField } from "./guest-event-validation";
import { moveGuestsGroup } from "./guest-move";
import { clearViaLinkSentBy } from "./linked-account-email";
import { isPinItLink, resolvePinUrl } from "./pinterest-resolve";
import { recordRemovedStatement } from "./removed-households";
import { answersLoss, answersLossWarning, settleUninvited } from "./rsvp-answers";
import { runOfShowColumn, runOfShowFrom, runOfShowStatements } from "./run-of-show";
import { seatingLoss, seatingLossWarning } from "./seating";
import { reanchorTemplateDueDates } from "./tasks";
import {
  BASE_GUEST_CAP,
  CapacityExceeded,
  capForTier,
  normaliseTier,
  roomForOneMoreGuest,
  tierService,
} from "./tiers";

/**
 * The write set did not commit in full. Batches before the failed one may have
 * committed (see {@link commitWriteSet}), so a caller treats this as a change
 * that may have written part of its data.
 */
export class ImportError extends Data.TaggedError("ImportError")<{
  readonly reason: string;
  readonly cause?: unknown;
  /**
   * Set when the guest cap refused a batch while it was being written: the
   * check before the write passed, and another writer took the place between
   * it and the batch. Carries the numbers for the same answer as a refusal
   * before the write.
   */
  readonly capacity?: CapacityExceeded;
}> {}

/**
 * An id-authoritative desired state (the editor front door — see
 * {@link DiffOptions.matchByName}) named a row that no longer exists, or an
 * event it can no longer resolve.
 *
 * Only the editor can raise this, and when it does the draft is provably stale:
 * it carries ids it can only have got from a load, so an id that resolves to
 * nothing means someone else deleted that row since. Refusing is the whole point
 * — with name fallback off, a dangling row is not "unmatched", it is a REMOVE
 * plus a CREATE: the RSVPs attached to it are deleted, and a household comes back
 * with a fresh row carrying the claim code the draft still remembers, resurrecting
 * an invite a co-host may have deliberately revoked. The editor's base revision
 * refuses a draft once ANY change has committed since its load; this is the
 * row-level check behind it, for a write that did not move the revision.
 */
export class StaleDesiredState extends Data.TaggedError("StaleDesiredState")<{
  /** How many desired rows or attendance names failed to resolve (never the values). */
  readonly unresolved: number;
}> {}

/**
 * An editor save sets an event field to a value its rule refuses, or sends an
 * event that holds one (see {@link DiffOptions.holdChangedEventFields}).
 */
export class InvalidEventFields extends Data.TaggedError("InvalidEventFields")<{
  /** Which fields, never their values. */
  readonly fields: readonly RefusedEventField[];
}> {}

export function mintEventSlug(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return base || "event";
}

/**
 * Mint a slug for `name` that is unused within the wedding (`used` holds the
 * wedding's surviving slugs + ones minted earlier in this apply), suffixing
 * `-2`, `-3`, … on a clash. Slugs are unique per wedding, not globally
 * (migration 0051), so only intra-wedding collisions need breaking — e.g. a
 * sheet with both "Ceremony" and "Ceremony!" rows.
 */
export function mintUniqueEventSlug(name: string, used: Set<string>): string {
  const base = mintEventSlug(name);
  let slug = base;
  for (let n = 2; used.has(slug); n += 1) slug = `${base}-${n}`;
  used.add(slug);
  return slug;
}

/**
 * Compute a fully-deterministic plan to reconcile parsed CSV data against the
 * current DB, scoped to a single `weddingId`. Match rules:
 *  - Events: by stable `id` when the parsed event carries one (from the
 *    `Event ID` fidelity column), else by `Event Name` (case-insensitive).
 *    Existing not in sheet → remove. New → create.
 *  - Families: by stable `id` when present (full-fidelity `Family ID`), else by
 *    `family_name` (case-insensitive trim). A name-only sheet keeps the "different
 *    name = remove + create" behaviour; an id-carrying sheet turns a rename into
 *    an in-place UPDATE (`familyUpdates` — the row + its claim code survive and
 *    the new name is written through).
 *  - Guests within matched family: by stable `id` when present (`Guest ID`), else
 *    by `(family, firstName)`. Last-name / nickname change OK (→ guestUpdate);
 *    an id-less first-name change is remove + create, an id-carrying one is an
 *    update (rename-safe).
 *  - A guest whose id is in another household of the wedding moves to the one
 *    they are listed in (→ `guestMoves`), with their row and their plus-one, only
 *    when their record says `moved` or {@link DiffOptions.restore} is set.
 *    Otherwise the id resolves to nothing, as one that is gone does.
 *  - A `settled` household, and each guest in it, is matched by id or created,
 *    never by name.
 *
 * ID-AWARE MATCHING (E2): ids are OPTIONAL and per-record. When present, they
 * are matched first (a rename ⇒ update); an id that resolves to no existing row
 * falls back to name matching, then to create. When ABSENT the code paths below
 * are byte-identical to the pre-E2 name-only diff — the existing import and its
 * tests are not perturbed. A stable id only ever RESOLVES a match; it never
 * changes which write ops are emitted for an already-name-matched record.
 *
 * Tenant scoping: every read is constrained to `weddingId`. `events` and
 * `families` carry the column directly; `guests` and `guest_events` do not, so
 * they're reached by an inner join through `families`. This join is load-bearing
 * — `guest_events` has no `wedding_id` at all, so a naive per-table
 * `WHERE wedding_id = ?` couldn't scope the link table and would read a second
 * wedding's links as removals. applyImport holds every statement it writes to
 * the same wedding again, through the same columns and joins, so a plan that
 * names another wedding's row writes nothing there.
 *
 * PROVENANCE (E4, [[guest-event-editor]] §6 "Provenance default"): a family/
 * guest carries a `source` of `'import'` (spreadsheet-created) or `'manual'`
 * (editor-created). By default a CSV import manages ONLY `source = 'import'`
 * rows — a manually-added household/guest that is absent from the sheet is left
 * INTACT, never removed. `options.removeManual = true` widens the diff to manage
 * everything (restoring "the sheet is the whole truth"), which is what the
 * editor's DesiredState front door and the toggle both pass. The filter only
 * affects the REMOVAL decision for an UNMATCHED existing row: a manual row that
 * IS present in the desired state still matches (by id or name) and updates
 * normally. Events carry no provenance (the sheet is authoritative for the
 * schedule), so `removeManual` never touches event removals.
 */
export interface DiffOptions {
  /**
   * When `false` (default — a CSV import), an unmatched existing family/guest is
   * removed ONLY if its `source = 'import'`; a `'manual'` (editor-created) row is
   * preserved. When `true` (the "also remove manually-added rows" toggle, and
   * every editor save via the DesiredState front door), unmatched rows are
   * removed regardless of source — the desired state is the whole truth.
   */
  readonly removeManual?: boolean;
  /**
   * SCOPE (partial uploads): which halves of the desired state are authoritative
   * — see {@link ChangeScope}. Defaults to `"both"` (the historical two-sheet
   * import and every editor save), so an omitted option is byte-identical to the
   * pre-partial diff.
   *
   * `"events"` and `"guests"` exist so an organiser can upload ONE sheet. The
   * unmanaged half is not merely "left unchanged by coincidence" — it is never
   * read into the diff at all, so an absent household can't be mistaken for a
   * deleted one. The scope only ever SUPPRESSES ops for the unmanaged half; the
   * managed half diffs exactly as it would in a two-sheet import.
   *
   * Cross-half fallout is still correct: an events-only upload that REMOVES an
   * event drops that event's `guest_events` links + RSVPs (applyImport deletes
   * them by the `event_id`s the change removes from this wedding), because the
   * event genuinely no longer exists. What it
   * does not do is touch a household or a guest row.
   */
  readonly scope?: ChangeScope;
  /**
   * Whether an id-less desired row may match an existing row BY NAME.
   *
   * `true` (default — a CSV upload): a sheet without the fidelity id columns has
   * no other way to say "this is the same household/guest", so name matching is
   * the whole matching story. Unchanged from the historical import.
   *
   * `false` (the editor's DesiredState front door): the draft is built from
   * server rows, so it carries an id for EVERY row that exists and omits it only
   * for a row the organiser just added. Honouring that literally is what makes a
   * deletion stick: with name matching on, deleting "Sam" and adding a different
   * "Sam" in one save resolved the new row to the deleted row — no `guestRemove`
   * was emitted, the old row (and its RSVPs) survived under the new name, and
   * the organiser saw the guest they deleted come back on reload.
   */
  readonly matchByName?: boolean;
  /**
   * The wedding's events as `{id, name}`, when the caller has already read
   * them for this change. The diff then skips its own read of `events`. It
   * must be the complete, current list for `weddingId`: every match and every
   * event removal is decided against it. It carries no details, so a
   * diff given it reports none changed or cleared; its one caller, a guests
   * revert, updates no event.
   */
  readonly existingEvents?: readonly { readonly id: string; readonly name: string }[];
  /**
   * The `source` every household and guest this plan creates is stamped with,
   * overriding any the desired row carries. The editor front door passes
   * `'manual'`. Omitted, a create takes the desired row's own `source` (only
   * a before-image carries one) and otherwise `'import'`.
   */
  readonly createSource?: Provenance;
  /**
   * Whether to work out what only the preview shows: the RSVPs a removed guest
   * would lose, the seats and tables the change clears, the guests it leaves
   * invited to no event, and the replies and budget lines a removed event
   * takes. `true` (default) for the preview. The apply and every revert pass
   * `false`: they never read `plan.warnings`, so those reads would be thrown
   * away.
   */
  readonly warnings?: boolean;
  /**
   * How the desired rows' email addresses are reconciled — see
   * {@link EmailMode}. Omitted, `"upload"`.
   */
  readonly emails?: EmailMode;
  /**
   * The desired rows are a before-image's, which hold the id and the invite code
   * of every household and the id of every guest. A household is found by its id,
   * then by its code, and a guest by their id alone; neither by name, since two of
   * them may share one. A guest found in another household moves back to the one
   * the image has them in. One who is gone is made again under the id the image
   * has for them, unless a row of any wedding holds it or an earlier row of the
   * image took it, so an earlier before-image still finds them. One with no
   * `externalId` had none, so the revert clears it. Only a revert sets it.
   */
  readonly restore?: boolean;
  /**
   * Hold the name, Start, End and timezone of each desired event to their rules
   * (`refusedEventFields`) where the event is new or the field differs from the
   * value stored on the event it updates, and refuse the plan with
   * {@link InvalidEventFields} otherwise. A field left as stored passes, so a row
   * saved before the rules never keeps its wedding from saving. Both links are
   * held whether or not they changed: null, or an http(s) URL. The editor front
   * door passes `true`; a sheet's parser holds every row to the rules itself, and
   * a revert restores what was stored. A guests-scoped change writes no event,
   * so it holds only the name of an event it adds: attendance is linked by name.
   */
  readonly holdChangedEventFields?: boolean;
}

/**
 * Which door a change's addresses come through, and so what it may do to them.
 *
 *  - `"editor"` — the guest editor. Sends an address only for a row the
 *    organiser edited, with the address it loaded (`emailExpected`); a row
 *    whose stored address has moved since is left as it is. It may remove an
 *    address a guest gave themselves, never replace one.
 *  - `"upload"` — a spreadsheet. Sets and clears the hosts' addresses; never
 *    touches one a guest gave themselves.
 *  - `"restore"` — a before-image revert. Restores an address with the consent
 *    record the before-image holds, never one without a record, never one the
 *    guest has withdrawn (on the suppression list for the wedding, for that seat,
 *    or for a seat that is gone or goes in the same change), and never changes an
 *    address a guest gave themselves.
 */
export type EmailMode = "editor" | "upload" | "restore";

interface EmailCandidate {
  readonly guestId: string;
  readonly attestationKey: string;
  readonly stored: string | null;
  readonly storedSource: "guest" | "organiser_attested" | null;
  readonly desired: DesiredGuest;
}

function storedForm(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const normalised = normaliseGuestEmail(value);
  return normalised.length === 0 ? null : normalised;
}

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

function attestationDigest(entries: readonly string[]): Effect.Effect<string | undefined> {
  if (entries.length === 0) return Effect.succeed(undefined);
  return Effect.promise(() => sha256Hex(entries.toSorted().join("\n")));
}

interface EmailPlan {
  readonly writes: GuestEmailWrite[];
  readonly warnings: string[];
  readonly attestationDigest: string | undefined;
}

function planEmailWrites(
  candidates: readonly EmailCandidate[],
  mode: EmailMode,
  weddingId: string,
  removing: ReadonlySet<string>,
): Effect.Effect<EmailPlan, never, DbService> {
  return Effect.gen(function* () {
    const warnings: string[] = [];
    let keptForGuests = 0;
    let stale = 0;
    let unrecorded = 0;
    const planned: { candidate: EmailCandidate; email: string | null }[] = [];
    for (const candidate of candidates) {
      const { desired } = candidate;
      if (desired.email === undefined) continue;
      const email = storedForm(desired.email);
      if (email !== null && !isValidGuestEmail(email)) continue;
      if (email === candidate.stored) continue;
      if (
        mode === "editor" &&
        desired.emailExpected !== undefined &&
        storedForm(desired.emailExpected) !== candidate.stored
      ) {
        stale += 1;
        continue;
      }
      if (candidate.storedSource === "guest" && !(mode === "editor" && email === null)) {
        keptForGuests += 1;
        continue;
      }
      if (mode === "restore" && email !== null && desired.emailRecord === undefined) {
        unrecorded += 1;
        continue;
      }
      planned.push({ candidate, email });
    }

    const hashes = yield* Effect.promise(() =>
      Promise.all(
        planned.map(({ email }) =>
          email === null ? Promise.resolve(null) : hashGuestEmail(weddingId, email),
        ),
      ),
    );
    const setHashes = hashes.filter((h): h is string => h !== null);
    const { suppressed, seated } = yield* Effect.all(
      {
        suppressed: suppressedAmong(
          weddingId,
          setHashes,
          mode === "restore" ? removing : undefined,
        ),
        seated:
          mode === "restore"
            ? seatedAttesters(planned, weddingId)
            : Effect.succeed(new Set<string>()),
      },
      { concurrency: "unbounded" },
    );

    const writes: GuestEmailWrite[] = [];
    const attested: string[] = [];
    let withdrawn = 0;
    let readded = 0;
    let unsubscribed = 0;
    planned.forEach(({ candidate, email }, i) => {
      const emailHash = hashes[i] ?? null;
      const write: Types.Mutable<GuestEmailWrite> = {
        guestId: candidate.guestId,
        email,
        emailHash,
        emailWas: candidate.stored,
        emailSourceWas: candidate.storedSource,
      };
      if (mode === "restore" && email !== null) {
        if (emailHash !== null && suppressed.of(emailHash, candidate.guestId) !== null) {
          withdrawn += 1;
          return;
        }
        const record = candidate.desired.emailRecord;
        if (record !== undefined) {
          write.record =
            record.attestedBy !== null && !seated.has(record.attestedBy)
              ? { ...record, attestedBy: null }
              : record;
        }
      } else if (emailHash !== null) {
        const why = suppressed.of(emailHash, candidate.guestId);
        if (why === "opted_out") readded += 1;
        if (why === "unsubscribed") unsubscribed += 1;
        attested.push(`${candidate.attestationKey}:${emailHash}:${why ?? ""}`);
      }
      writes.push(write);
    });

    if (keptForGuests > 0) {
      warnings.push(
        `${count(keptForGuests, "email address a guest gave themselves was", "email addresses guests gave themselves were")} left as they are: only the guest can change one.`,
      );
    }
    if (stale > 0) {
      warnings.push(
        `${count(stale, "email address has", "email addresses have")} changed since you opened the editor and ${stale === 1 ? "was" : "were"} left as ${stale === 1 ? "it is" : "they are"}.`,
      );
    }
    if (readded > 0) {
      warnings.push(
        `${count(readded, "email address you are adding was", "email addresses you are adding were")} removed or replaced by the guest, who asked not to be emailed there: ${readded === 1 ? "it is" : "they are"} stored, and no wedding email will be sent to ${readded === 1 ? "it" : "them"}.`,
      );
    }
    if (unsubscribed > 0) {
      warnings.push(
        `${count(unsubscribed, "email address you are adding was", "email addresses you are adding were")} unsubscribed from this wedding's emails. ${unsubscribed === 1 ? "It is" : "They are"} stored, but the guest has to confirm before any other wedding email goes to ${unsubscribed === 1 ? "it" : "them"}.`,
      );
    }
    if (withdrawn > 0 || unrecorded > 0) {
      yield* Effect.logInfo("revert left addresses unrestored", { withdrawn, unrecorded });
    }
    return { writes, warnings, attestationDigest: yield* attestationDigest(attested) };
  });
}

function seatedAttesters(
  planned: readonly { candidate: EmailCandidate; email: string | null }[],
  weddingId: string,
): Effect.Effect<Set<string>, never, DbService> {
  return Effect.gen(function* () {
    const named = [
      ...new Set(
        planned.flatMap(({ candidate }) => {
          const by = candidate.desired.emailRecord?.attestedBy;
          return by === undefined || by === null ? [] : [by];
        }),
      ),
    ];
    if (named.length === 0) return new Set<string>();
    const db = yield* DbService;
    const rows = yield* dbQuery(() =>
      db
        .select({ profileId: weddingHosts.osnProfileId })
        .from(weddingHosts)
        .where(
          and(
            eq(weddingHosts.weddingId, weddingId),
            inArray(weddingHosts.osnProfileId, jsonEachIn(named)),
          ),
        )
        .all(),
    );
    return new Set(rows.map((r) => r.profileId));
  });
}

/**
 * How many addresses a plan sets on the organiser's word: every write that
 * sets an address without carrying a consent record. Apply refuses such a
 * plan without the organiser's attestation, and the preview reports this
 * count so the portal shows the attestation box.
 */
export function emailsNeedingAttestation(plan: Pick<ImportPlan, "emailWrites">): number {
  return (plan.emailWrites ?? []).filter((w) => w.email !== null && w.record === undefined).length;
}

/** The organiser whose attestation stands behind the addresses an apply sets. */
export interface EmailStamp {
  readonly osnProfileId: string;
  /** `ORGANISER_EMAIL_ATTESTATION.version`. */
  readonly version: string;
}

interface ExistingEvent extends StoredEvent {
  readonly id: string;
  readonly name: string;
  readonly sortOrder?: number;
}

function updateColumns(event: ParsedEvent) {
  return {
    name: event.name,
    startAt: event.startAt,
    endAt: event.endAt,
    timezone: event.timezone,
    address: event.address,
    dressCodeDescription: event.dressCodeDescription,
    dressCodePalette: JSON.stringify(event.dressCodePalette),
    pinterestUrl: event.pinterestUrl,
    mapsUrl: event.mapsUrl,
    sortOrder: event.sortOrder,
    description: event.description,
    venueName: event.venueName,
    city: event.place === undefined ? undefined : (event.place?.city ?? null),
    country: event.place === undefined ? undefined : (event.place?.country ?? null),
    gettingThere: event.gettingThere,
    childrenPolicy: event.childrenPolicy,
    plusOnePolicy: event.plusOnePolicy,
    guestPolicyNote: event.guestPolicyNote,
  } satisfies Partial<typeof events.$inferInsert>;
}

function writeChangesNothing(stored: ExistingEvent, { event }: EventUpdate): boolean {
  if (event.runOfShow !== undefined) return false;
  if (event.pinterestUrl !== null && isPinItLink(event.pinterestUrl)) return false;
  const columns = updateColumns(event);
  return (Object.keys(columns) as (keyof typeof columns)[]).every(
    (column) => columns[column] === undefined || columns[column] === stored[column],
  );
}

/** What {@link diffAgainstDb} finds: the plan an apply writes, and what a preview says of it. */
export interface DiffedPlan extends ImportPlan {
  /**
   * The events of `eventUpdates` whose details differ from what is stored,
   * under the names the change gives them. `eventUpdates` holds every event the
   * change matched.
   */
  readonly eventsChanged: readonly { readonly id: string; readonly name: string }[];
  /**
   * Whether the change takes something away: an event, a household, a guest or
   * an invitation it removes, a detail of an event it clears, or answers to the
   * RSVP questions that a guest's move deletes. `warnings` cannot say, since a
   * line there may report no loss. On apply it leaves the answers out.
   */
  readonly loses: boolean;
  /**
   * How many guests' replies go with the removed events, the hosts' own preview
   * household left out. Absent on apply.
   */
  readonly replyRemoves?: number;
  /**
   * How many per-head budget lines name a removed event. A revert makes the
   * event again under a new id, so it does not give them the event back. Absent
   * on apply.
   */
  readonly budgetLinesLost?: number;
}

function listed(words: readonly string[]): string {
  return words.length <= 1
    ? (words[0] ?? "")
    : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

function withoutUnchangedRunOfShow(
  parsed: ParsedEvent,
  stored: readonly RunOfShowItem[],
): ParsedEvent {
  if (parsed.runOfShow === undefined || !sameRunOfShow(parsed.runOfShow, stored)) return parsed;
  const { runOfShow: _unchanged, ...rest } = parsed;
  return rest;
}

type GuestName = Pick<typeof guests.$inferSelect, "firstName" | "lastName">;

function guestsLeftWithNoEvent(
  weddingId: string,
  removedEventIds: readonly string[],
): Effect.Effect<GuestName[], never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    return yield* dbQuery(() =>
      db
        .select({ firstName: guests.firstName, lastName: guests.lastName })
        .from(guests)
        .innerJoin(families, eq(guests.familyId, families.id))
        .where(
          and(
            eq(families.weddingId, weddingId),
            ne(families.kind, "host"),
            isNull(guests.plusOneOfGuestId),
            notExists(
              db
                .select({ one: sql`1` })
                .from(guestEvents)
                .where(
                  and(
                    eq(guestEvents.guestId, guests.id),
                    notInArray(guestEvents.eventId, jsonEachIn(removedEventIds)),
                  ),
                ),
            ),
          ),
        )
        .orderBy(asc(families.familyName), asc(families.id), asc(guests.sortOrder), asc(guests.id))
        .all(),
    );
  });
}

function invitationsTo(eventIds: readonly string[]): Effect.Effect<number, never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const [row] = yield* dbQuery(() =>
      db
        .select({ n: sql<number>`count(*)`.mapWith(Number) })
        .from(guestEvents)
        .innerJoin(guests, eq(guests.id, guestEvents.guestId))
        .innerJoin(families, eq(families.id, guests.familyId))
        .where(and(ne(families.kind, "host"), inArray(guestEvents.eventId, jsonEachIn(eventIds))))
        .all(),
    );
    return row?.n ?? 0;
  });
}

function repliesTo(eventIds: readonly string[]): Effect.Effect<number, never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const [row] = yield* dbQuery(() =>
      db
        .select({ n: sql<number>`count(*)`.mapWith(Number) })
        .from(rsvps)
        .innerJoin(guests, eq(guests.id, rsvps.guestId))
        .innerJoin(families, eq(families.id, guests.familyId))
        .where(and(ne(families.kind, "host"), inArray(rsvps.eventId, jsonEachIn(eventIds))))
        .all(),
    );
    return row?.n ?? 0;
  });
}

const NO_EVENT_NAMES_SHOWN = 5;

function noEventWarning(uninvited: readonly GuestName[]): string | null {
  const total = uninvited.length;
  if (total === 0) return null;
  const names = uninvited
    .slice(0, NO_EVENT_NAMES_SHOWN)
    .map((g) => `${g.firstName} ${g.lastName}`.trim());
  if (total > NO_EVENT_NAMES_SHOWN) names.push(`${total - NO_EVENT_NAMES_SHOWN} more`);
  return `Once applied, ${count(total, "guest on the list is", "guests on the list are")} invited to no event, whether or not this change touched them: ${listed(names)}.`;
}

function plannedMoves(
  desired: readonly DesiredFamily[],
  householdIds: readonly string[],
  stored: ReadonlyMap<string, { readonly familyId: string; readonly firstName: string }>,
  restore: boolean,
): Map<string, GuestMove> {
  const known = desired.flatMap((family, i) =>
    family.guests.flatMap((guest) => {
      const row = guest.id === undefined ? undefined : stored.get(guest.id);
      return row === undefined || guest.id === undefined
        ? []
        : [
            {
              id: guest.id,
              row,
              familyId: householdIds[i]!,
              moves: restore || guest.moved === true,
            },
          ];
    }),
  );
  const atHome = new Set(known.filter((g) => g.row.familyId === g.familyId).map((g) => g.id));
  const moves = new Map<string, GuestMove>();
  for (const { id, row, familyId, moves: allowed } of known) {
    if (!allowed || atHome.has(id) || moves.has(id)) continue;
    moves.set(id, { id, firstName: row.firstName, fromFamilyId: row.familyId, familyId });
  }
  return moves;
}

function idsNoGuestHolds(ids: readonly string[]): Effect.Effect<Set<string>, never, DbService> {
  return Effect.gen(function* () {
    const free = new Set(ids);
    if (free.size === 0) return free;
    const db = yield* DbService;
    const held = yield* dbQuery(() =>
      db
        .select({ id: guests.id })
        .from(guests)
        .where(inArray(guests.id, jsonEachIn([...free])))
        .all(),
    );
    for (const { id } of held) free.delete(id);
    return free;
  });
}

export function diffAgainstDb(
  parsedEvents: readonly ParsedEvent[],
  parsedFamilies: readonly DesiredFamily[],
  weddingId: string,
  options: DiffOptions = {},
): Effect.Effect<DiffedPlan, StaleDesiredState | InvalidEventFields, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const removeManual = options.removeManual ?? false;
    const scope = options.scope ?? "both";
    const matchByName = options.matchByName ?? true;
    const restore = options.restore === true;
    let unresolvedIds = 0;
    const manageEvents = scope !== "guests";
    const manageGuests = scope !== "events";

    const [weddingRow] = manageGuests
      ? yield* dbQuery(() =>
          db
            .select({ codeStyle: weddings.codeStyle, tier: weddings.tier })
            .from(weddings)
            .where(eq(weddings.id, weddingId))
            .all(),
        )
      : [];
    const codeStyle: CodeStyle = weddingRow?.codeStyle ?? "secure";

    const statesRunOfShow = manageEvents && parsedEvents.some((e) => e.runOfShow !== undefined);
    const ofWedding = eq(events.weddingId, weddingId);
    const existingEvents: readonly ExistingEvent[] = options.existingEvents
      ? options.existingEvents
      : manageEvents
        ? yield* dbQuery(() =>
            db
              .select({
                id: events.id,
                name: events.name,
                startAt: events.startAt,
                endAt: events.endAt,
                timezone: events.timezone,
                venueName: events.venueName,
                address: events.address,
                city: events.city,
                country: events.country,
                description: events.description,
                dressCodeDescription: events.dressCodeDescription,
                dressCodePalette: events.dressCodePalette,
                mapsUrl: events.mapsUrl,
                pinterestUrl: events.pinterestUrl,
                runOfShow: statesRunOfShow ? runOfShowColumn : sql<string | null>`NULL`,
                gettingThere: events.gettingThere,
                childrenPolicy: events.childrenPolicy,
                plusOnePolicy: events.plusOnePolicy,
                guestPolicyNote: events.guestPolicyNote,
                sortOrder: events.sortOrder,
              })
              .from(events)
              .where(ofWedding)
              .all(),
          )
        : yield* dbQuery(() =>
            db.select({ id: events.id, name: events.name }).from(events).where(ofWedding).all(),
          );
    const existingEventByNorm = new Map(existingEvents.map((e) => [normaliseName(e.name), e]));
    const existingEventById = new Map(existingEvents.map((e) => [e.id, e]));

    const eventCreates: EventCreate[] = [];
    const eventUpdates: EventUpdate[] = [];
    const eventsLeftAlone: string[] = [];
    const eventRemoves: EventRemove[] = [];
    const eventIdByNorm = new Map<string, string>();
    const matchedEventIds = new Set<string>();
    const clearWarnings: string[] = [];
    const eventsChanged: { id: string; name: string }[] = [];
    const refusedFields = new Set<RefusedEventField>();
    const holdFields = options.holdChangedEventFields === true;

    if (manageEvents) {
      for (const parsed of parsedEvents) {
        const norm = normaliseName(parsed.name);
        const byId = parsed.id !== undefined ? existingEventById.get(parsed.id) : undefined;
        if (parsed.id !== undefined && !byId) unresolvedIds += 1;
        const candidate = byId ?? (matchByName ? existingEventByNorm.get(norm) : undefined);
        const existing = candidate && !matchedEventIds.has(candidate.id) ? candidate : undefined;
        if (holdFields) {
          for (const field of refusedEventFields(parsed, existing)) refusedFields.add(field);
        }
        if (existing) {
          const stored = runOfShowFrom(existing.runOfShow);
          const update = {
            id: existing.id,
            event: withoutUnchangedRunOfShow(parsed, stored),
          };
          eventUpdates.push(update);
          if (writeChangesNothing(existing, update)) eventsLeftAlone.push(existing.id);
          eventIdByNorm.set(norm, existing.id);
          matchedEventIds.add(existing.id);
          const { changed, cleared } = compareEvent(existing, parsed);
          if (changed) eventsChanged.push({ id: existing.id, name: parsed.name });
          if (cleared.length > 0) {
            clearWarnings.push(`Event "${parsed.name}" would lose its ${listed(cleared)}.`);
          }
        } else {
          const id = crypto.randomUUID();
          eventCreates.push({ id, event: parsed });
          eventIdByNorm.set(norm, id);
        }
      }
      for (const existing of existingEvents) {
        if (!matchedEventIds.has(existing.id)) {
          eventRemoves.push({ id: existing.id, name: existing.name });
        }
      }
    } else {
      for (const existing of existingEvents) {
        eventIdByNorm.set(normaliseName(existing.name), existing.id);
        matchedEventIds.add(existing.id);
      }
      if (
        holdFields &&
        parsedEvents.some((e) => e.id === undefined && !HELD_EVENT_RULES.name(e.name))
      ) {
        refusedFields.add("name");
      }
      if (!matchByName) {
        for (const parsed of parsedEvents) {
          if (parsed.id === undefined) continue;
          const live = existingEventById.get(parsed.id);
          if (!live || normaliseName(live.name) !== normaliseName(parsed.name)) unresolvedIds += 1;
        }
      }
    }

    const linkedTasks: LinkedTask[] = [];
    if (eventRemoves.length > 0) {
      const linkedRows = yield* dbQuery(() =>
        db
          .select({
            id: tasks.id,
            title: tasks.title,
            eventId: tasks.eventId,
            offsetMinutes: tasks.runOffsetMinutes,
          })
          .from(tasks)
          .where(
            and(
              eq(tasks.weddingId, weddingId),
              inArray(tasks.eventId, jsonEachIn(eventRemoves.map((e) => e.id))),
            ),
          )
          .orderBy(asc(tasks.eventId), asc(tasks.sortOrder), asc(tasks.id))
          .all(),
      );
      for (const linked of linkedRows) {
        const eventId = linked.eventId!;
        const event = existingEventById.get(eventId);
        const frozenRunAt =
          event?.startAt !== undefined &&
          event.timezone !== undefined &&
          linked.offsetMinutes !== null
            ? anchoredRunAt(event.startAt, event.timezone, linked.offsetMinutes)
            : null;
        linkedTasks.push({
          id: linked.id,
          title: linked.title,
          eventId,
          offsetMinutes: linked.offsetMinutes,
          frozenRunAt,
          frozenTimezone: frozenRunAt === null ? null : event!.timezone!,
        });
      }
    }

    const desiredFamilies = manageGuests ? parsedFamilies : [];

    const existingFamilies = manageGuests
      ? yield* dbQuery(() =>
          db
            .select()
            .from(families)
            .where(and(eq(families.weddingId, weddingId), ne(families.kind, "host")))
            .all(),
        )
      : [];
    const existingFamilyByNorm = new Map(
      existingFamilies.map((f) => [normaliseName(f.familyName), f]),
    );
    const existingFamilyById = new Map(existingFamilies.map((f) => [f.id, f]));
    const existingFamilyByCode = new Map(existingFamilies.map((f) => [f.publicId, f]));

    const familyCreates: FamilyCreate[] = [];
    const familyUpdates: FamilyUpdate[] = [];
    const familyRemoves: FamilyRemove[] = [];

    const goneSince = restore
      ? desiredFamilies.filter(
          (f) =>
            f.id !== undefined &&
            !existingFamilyById.has(f.id) &&
            (f.publicId === undefined || !existingFamilyByCode.has(f.publicId)),
        )
      : [];
    const lastCodes =
      goneSince.length === 0
        ? []
        : yield* dbQuery(() =>
            db
              .select({ id: removedHouseholds.householdId, code: removedHouseholds.publicId })
              .from(removedHouseholds)
              .where(
                and(
                  sql`+${removedHouseholds.weddingId} = ${weddingId}`,
                  inArray(removedHouseholds.householdId, jsonEachIn(goneSince.map((f) => f.id!))),
                ),
              )
              .all(),
          );
    const lastCodeOf = new Map(lastCodes.map(({ id, code }) => [id, code]));
    const liveByCode = (parsed: (typeof desiredFamilies)[number]) => {
      const last = parsed.id === undefined ? undefined : lastCodeOf.get(parsed.id);
      return (
        (parsed.publicId === undefined ? undefined : existingFamilyByCode.get(parsed.publicId)) ??
        (last === undefined ? undefined : existingFamilyByCode.get(last))
      );
    };

    const familyIdByParsedIndex: string[] = [];
    const matchedFamilyIds = new Set<string>();

    desiredFamilies.forEach((parsed, i) => {
      const norm = normaliseName(parsed.familyName);
      const byId = parsed.id !== undefined ? existingFamilyById.get(parsed.id) : undefined;
      if (parsed.id !== undefined && !byId) unresolvedIds += 1;
      const certain = byId ?? (restore ? liveByCode(parsed) : undefined);
      const byName = matchByName && !restore && parsed.settled !== true;
      const candidate = certain ?? (byName ? existingFamilyByNorm.get(norm) : undefined);
      const existing = candidate && !matchedFamilyIds.has(candidate.id) ? candidate : undefined;
      if (existing) {
        familyIdByParsedIndex[i] = existing.id;
        matchedFamilyIds.add(existing.id);
        if (existing === certain && existing.familyName !== parsed.familyName) {
          familyUpdates.push({ id: existing.id, familyName: parsed.familyName });
        }
      } else {
        const id = crypto.randomUUID();
        familyCreates.push({
          id,
          publicId:
            (restore ? undefined : parsed.publicId) ??
            generateFamilyCode(parsed.familyName, codeStyle),
          familyName: parsed.familyName,
          source: options.createSource ?? parsed.source ?? "import",
          restores: restore ? { id: parsed.id, publicId: parsed.publicId } : undefined,
        });
        familyIdByParsedIndex[i] = id;
      }
    });
    for (const existing of existingFamilies) {
      if (matchedFamilyIds.has(existing.id)) continue;
      if (!removeManual && existing.source === "manual") continue;
      familyRemoves.push({ id: existing.id, familyName: existing.familyName });
    }

    const removedFamilyIds = new Set(familyRemoves.map((f) => f.id));
    const existingGuestRows = manageGuests
      ? yield* dbQuery(() =>
          db
            .select({
              id: guests.id,
              familyId: guests.familyId,
              firstName: guests.firstName,
              lastName: guests.lastName,
              nickname: guests.nickname,
              sortOrder: guests.sortOrder,
              source: guests.source,
              plusOneOf: guests.plusOneOfGuestId,
              email: guests.email,
              emailSource: guests.emailSource,
              externalId: guests.externalId,
            })
            .from(guests)
            .innerJoin(families, eq(guests.familyId, families.id))
            .where(and(eq(families.weddingId, weddingId), ne(families.kind, "host")))
            .all(),
        )
      : [];
    const existingGuests = existingGuestRows.filter((g) => g.plusOneOf === null);
    const existingPlusOnes = existingGuestRows.filter(
      (g): g is typeof g & { plusOneOf: string } => g.plusOneOf !== null,
    );
    const plusOneIds = new Set(existingPlusOnes.map((p) => p.id));
    const guestFamilies =
      plusOneIds.size === 0
        ? desiredFamilies
        : desiredFamilies.map((family) =>
            family.guests.some((g) => g.id !== undefined && plusOneIds.has(g.id))
              ? {
                  ...family,
                  guests: family.guests.filter((g) => g.id === undefined || !plusOneIds.has(g.id)),
                }
              : family,
          );

    type ExistingGuest = (typeof existingGuests)[number];
    const guestsByFamily = new Map<string, ExistingGuest[]>();
    const existingGuestById = new Map(existingGuests.map((g) => [g.id, g]));
    for (const g of existingGuests) {
      const list = guestsByFamily.get(g.familyId);
      if (list) list.push(g);
      else guestsByFamily.set(g.familyId, [g]);
    }

    const moveOf = plannedMoves(guestFamilies, familyIdByParsedIndex, existingGuestById, restore);
    const guestMoves = [...moveOf.values()];

    const guestCreates: GuestCreate[] = [];
    const guestUpdates: GuestUpdate[] = [];
    const emailCandidates: EmailCandidate[] = [];
    const guestRemoves: GuestRemove[] = [];
    const eventLinkCreates: EventLink[] = [];
    const eventLinkRemoves: EventLink[] = [];

    const guestIdByParsedIndex: string[][] = [];
    const freeIds = restore
      ? yield* idsNoGuestHolds(
          guestFamilies.flatMap((family) =>
            family.guests.flatMap(({ id }) =>
              id === undefined || existingGuestById.has(id) ? [] : [id],
            ),
          ),
        )
      : new Set<string>();
    guestFamilies.forEach((parsedFamily, familyIndex) => {
      const familyId = familyIdByParsedIndex[familyIndex]!;
      const isNewFamily = !matchedFamilyIds.has(familyId);
      const existingList = isNewFamily
        ? []
        : (guestsByFamily.get(familyId) ?? []).filter((g) => !moveOf.has(g.id));
      const resolvedIds: string[] = [];
      guestIdByParsedIndex[familyIndex] = resolvedIds;

      const matchedGuestIds = new Set<string>();

      const byFirstName = new Map<string, ExistingGuest[]>();
      for (const g of existingList) {
        const key = normaliseName(g.firstName);
        const queue = byFirstName.get(key);
        if (queue) queue.push(g);
        else byFirstName.set(key, [g]);
      }
      const takeByName = (firstName: string): ExistingGuest | undefined => {
        const queue = byFirstName.get(normaliseName(firstName)) ?? [];
        while (queue.length > 0) {
          const candidate = queue.shift()!;
          if (!matchedGuestIds.has(candidate.id)) return candidate;
        }
        return undefined;
      };

      const matched: (ExistingGuest | undefined)[] = [];
      const matchedById: boolean[] = [];

      parsedFamily.guests.forEach((parsedGuest, i) => {
        if (parsedGuest.id === undefined) return;
        const candidate = existingGuestById.get(parsedGuest.id);
        const home = candidate && (moveOf.get(candidate.id)?.familyId ?? candidate.familyId);
        if (!candidate || home !== familyId) {
          unresolvedIds += 1;
          return;
        }
        if (matchedGuestIds.has(candidate.id)) return;
        matched[i] = candidate;
        matchedById[i] = true;
        matchedGuestIds.add(candidate.id);
      });

      if (matchByName && !restore && parsedFamily.settled !== true) {
        parsedFamily.guests.forEach((parsedGuest, i) => {
          if (matched[i]) return;
          const existing = takeByName(parsedGuest.firstName);
          if (!existing) return;
          matched[i] = existing;
          matchedGuestIds.add(existing.id);
        });
      }

      parsedFamily.guests.forEach((parsedGuest, index) => {
        const existing = matched[index];
        const sortOrder = parsedGuest.sortOrder ?? index;
        const externalId = parsedGuest.externalId ?? (restore ? null : parsedGuest.externalId);
        if (existing) {
          resolvedIds[index] = existing.id;
          const firstNameChanged =
            matchedById[index] === true && existing.firstName !== parsedGuest.firstName;
          const externalIdChanged = externalId !== undefined && existing.externalId !== externalId;
          if (
            firstNameChanged ||
            externalIdChanged ||
            existing.lastName !== parsedGuest.lastName ||
            existing.nickname !== parsedGuest.nickname ||
            existing.sortOrder !== sortOrder
          ) {
            const update: Types.Mutable<GuestUpdate> = {
              id: existing.id,
              lastName: parsedGuest.lastName,
              nickname: parsedGuest.nickname,
              sortOrder,
            };
            if (firstNameChanged) update.firstName = parsedGuest.firstName;
            if (externalIdChanged) update.externalId = externalId;
            guestUpdates.push(update);
          }
          emailCandidates.push({
            guestId: existing.id,
            attestationKey: existing.id,
            stored: existing.email,
            storedSource: existing.emailSource,
            desired: parsedGuest,
          });
        } else {
          const id =
            parsedGuest.id !== undefined && freeIds.delete(parsedGuest.id)
              ? parsedGuest.id
              : crypto.randomUUID();
          const create: Types.Mutable<GuestCreate> = {
            id,
            familyId,
            firstName: parsedGuest.firstName,
            lastName: parsedGuest.lastName,
            nickname: parsedGuest.nickname,
            sortOrder,
            source: options.createSource ?? parsedGuest.source ?? "import",
          };
          if (externalId !== undefined && externalId !== null) create.externalId = externalId;
          guestCreates.push(create);
          resolvedIds[index] = id;
          emailCandidates.push({
            guestId: id,
            attestationKey: `new:${familyIndex}:${index}`,
            stored: null,
            storedSource: null,
            desired: parsedGuest,
          });
        }
      });

      if (!isNewFamily) {
        for (const existing of existingList) {
          if (matchedGuestIds.has(existing.id)) continue;
          if (!removeManual && existing.source === "manual") continue;
          guestRemoves.push({ id: existing.id, firstName: existing.firstName });
        }
      }
    });

    for (const g of existingGuests) {
      if (removedFamilyIds.has(g.familyId) && !moveOf.has(g.id)) {
        guestRemoves.push({ id: g.id, firstName: g.firstName });
      }
    }

    const plusOneWarnings: string[] = [];
    const removingGuestIds = new Set(guestRemoves.map((g) => g.id));
    const inviterFirstName = new Map(existingGuests.map((g) => [g.id, g.firstName]));
    for (const plusOne of existingPlusOnes) {
      if (!removingGuestIds.has(plusOne.plusOneOf) || removingGuestIds.has(plusOne.id)) continue;
      guestRemoves.push({ id: plusOne.id, firstName: plusOne.firstName, cascaded: true });
      removingGuestIds.add(plusOne.id);
      plusOneWarnings.push(
        `Removing guest ${inviterFirstName.get(plusOne.plusOneOf) ?? "(unknown)"} also removes their plus-one ${plusOne.firstName}.`,
      );
    }

    if (!matchByName) {
      for (const family of guestFamilies) {
        for (const guest of family.guests) {
          for (const name of guest.eventNames) {
            if (!eventIdByNorm.has(normaliseName(name))) unresolvedIds += 1;
          }
        }
      }
    }
    if (!matchByName && unresolvedIds > 0) {
      return yield* Effect.fail(new StaleDesiredState({ unresolved: unresolvedIds }));
    }
    if (refusedFields.size > 0) {
      return yield* Effect.fail(
        new InvalidEventFields({
          fields: REFUSED_EVENT_FIELDS.filter((f) => refusedFields.has(f)),
        }),
      );
    }

    const existingLinks = manageGuests
      ? yield* dbQuery(() =>
          db
            .select({ guestId: guestEvents.guestId, eventId: guestEvents.eventId })
            .from(guestEvents)
            .innerJoin(guests, eq(guestEvents.guestId, guests.id))
            .innerJoin(families, eq(guests.familyId, families.id))
            .where(and(eq(families.weddingId, weddingId), ne(families.kind, "host")))
            .all(),
        )
      : [];
    const existingLinkSet = new Set(existingLinks.map((l) => `${l.guestId}::${l.eventId}`));
    const desiredLinks = new Set<string>();
    const desiredEventsByGuest = new Map<string, string[]>();

    guestFamilies.forEach((parsedFamily, familyIndex) => {
      const resolvedIds = guestIdByParsedIndex[familyIndex]!;
      parsedFamily.guests.forEach((parsedGuest, guestIndex) => {
        const guestId = resolvedIds[guestIndex]!;
        const invitedTo =
          parsedGuest.eventIds === undefined
            ? parsedGuest.eventNames.map((name) => eventIdByNorm.get(normaliseName(name)))
            : new Set(parsedGuest.eventIds.filter((id) => matchedEventIds.has(id)));
        for (const eventId of invitedTo) {
          if (!eventId) continue;
          const key = `${guestId}::${eventId}`;
          desiredLinks.add(key);
          if (!existingLinkSet.has(key)) {
            eventLinkCreates.push({ guestId, eventId });
          }
          const list = desiredEventsByGuest.get(guestId);
          if (list) list.push(eventId);
          else desiredEventsByGuest.set(guestId, [eventId]);
        }
      });
    });

    const listedGuestIds = new Set(guestIdByParsedIndex.flat());
    const keptGuests = existingGuests.filter(
      (g) => !listedGuestIds.has(g.id) && !removingGuestIds.has(g.id),
    );
    const keptGuestIds = new Set(keptGuests.map((g) => g.id));
    const removedEventIds = new Set(eventRemoves.map((e) => e.id));
    for (const link of existingLinks) {
      if (!keptGuestIds.has(link.guestId) || removedEventIds.has(link.eventId)) continue;
      desiredLinks.add(`${link.guestId}::${link.eventId}`);
      const list = desiredEventsByGuest.get(link.guestId);
      if (list) list.push(link.eventId);
      else desiredEventsByGuest.set(link.guestId, [link.eventId]);
    }

    for (const plusOne of existingPlusOnes) {
      if (removingGuestIds.has(plusOne.id)) continue;
      for (const eventId of desiredEventsByGuest.get(plusOne.plusOneOf) ?? []) {
        const key = `${plusOne.id}::${eventId}`;
        if (desiredLinks.has(key)) continue;
        desiredLinks.add(key);
        if (!existingLinkSet.has(key)) {
          eventLinkCreates.push({ guestId: plusOne.id, eventId });
        }
      }
    }

    const removedGuestIds = new Set(guestRemoves.map((g) => g.id));
    let invitationRemoves = 0;
    for (const link of existingLinks) {
      if (removedGuestIds.has(link.guestId) || removedEventIds.has(link.eventId)) {
        invitationRemoves += 1;
        continue;
      }
      const key = `${link.guestId}::${link.eventId}`;
      if (!desiredLinks.has(key)) {
        eventLinkRemoves.push({ guestId: link.guestId, eventId: link.eventId });
      }
    }

    const {
      writes: emailWrites,
      warnings: emailWarnings,
      attestationDigest: emailAttestationDigest,
    } = yield* planEmailWrites(
      emailCandidates,
      options.emails ?? "upload",
      weddingId,
      removingGuestIds,
    );
    const warnings: string[] = [...clearWarnings, ...plusOneWarnings, ...emailWarnings];

    const askedCodes = new Set(restore ? [] : desiredFamilies.map((d) => d.publicId));
    const carriedCodes = familyCreates
      .map((f, i) => ({ i, publicId: f.publicId }))
      .filter((f) => askedCodes.has(f.publicId));
    if (carriedCodes.length > 0) {
      let kept = carriedCodes.length;
      const taken = yield* dbQuery(() =>
        db
          .select({ id: families.id, publicId: families.publicId })
          .from(families)
          .where(inArray(families.publicId, jsonEachIn(carriedCodes.map((c) => c.publicId))))
          .all(),
      );
      const liveCodes = new Set(
        taken.filter((t) => !removedFamilyIds.has(t.id)).map((t) => t.publicId),
      );
      for (const c of carriedCodes) {
        if (!liveCodes.has(c.publicId)) continue;
        kept -= 1;
        const create = familyCreates[c.i]!;
        familyCreates[c.i] = {
          ...create,
          publicId: generateFamilyCode(create.familyName, codeStyle),
        };
        warnings.push(
          `Household "${create.familyName}" asked for an invite code that is already in use, so a new code was minted for it.`,
        );
      }
      if (kept > 0 && (options.warnings ?? true)) {
        warnings.push(
          `${kept === 1 ? "1 household will use the invite code" : `${kept} households will use the invite codes`} in this file. A code you have since deactivated or replaced will work again.`,
        );
      }
    }

    let replyRemoves: number | undefined;
    let budgetLinesLost: number | undefined;
    let answersGo = false;
    if (options.warnings ?? true) {
      const removedIds = eventRemoves.map((e) => e.id);
      const guestsBeingLost = guestRemoves.map((g) => ({ id: g.id, firstName: g.firstName }));
      const moved = new Map(
        existingGuestRows.flatMap((g) => {
          const move = moveOf.get(g.plusOneOf ?? g.id);
          return move === undefined ? [] : [[g.id, move.familyId] as const];
        }),
      );
      const familyOfGuest = new Map([
        ...existingGuestRows.map((g) => [g.id, moved.get(g.id) ?? g.familyId] as const),
        ...guestCreates.map((g) => [g.id, g.familyId] as const),
      ]);
      const stillInvited = manageGuests
        ? [...desiredLinks].flatMap((link) => {
            const [guestId = "", eventId = ""] = link.split("::");
            const familyId = familyOfGuest.get(guestId);
            return familyId === undefined ? [] : [{ guestId, familyId, eventId }];
          })
        : null;
      const [rsvpRows, loss, lostAnswers, eventLinks, replies, lines] = yield* Effect.all(
        [
          guestsBeingLost.length > 0
            ? dbQuery(() =>
                db
                  .select()
                  .from(rsvps)
                  .where(inArray(rsvps.guestId, jsonEachIn(guestsBeingLost.map((g) => g.id))))
                  .all(),
              )
            : Effect.succeed([]),
          seatingLoss(weddingId, {
            guestIds: guestRemoves.map((g) => g.id),
            eventIds: removedIds,
            links: eventLinkRemoves,
          }),
          answersLoss(weddingId, {
            guestIds: guestRemoves.map((g) => g.id),
            eventIds: removedIds,
            links: eventLinkRemoves,
            stillInvited,
            moved,
          }),
          !manageGuests && removedIds.length > 0 ? invitationsTo(removedIds) : Effect.succeed(0),
          removedIds.length > 0 ? repliesTo(removedIds) : Effect.succeed(0),
          removedIds.length > 0 ? perHeadLinesNaming(weddingId, removedIds) : Effect.succeed(0),
        ],
        { concurrency: "unbounded" },
      );
      invitationRemoves += eventLinks;
      replyRemoves = replies;
      budgetLinesLost = lines;
      answersGo = lostAnswers > 0;
      const lostFirst = new Map(guestsBeingLost.map((g) => [g.id, g.firstName]));
      for (const r of rsvpRows) {
        const firstName = lostFirst.get(r.guestId) ?? "(unknown)";
        warnings.push(
          `Removing guest ${firstName} would lose their RSVP: status=${r.status}, dietary=${formatDietaryCell(parsePresets(r.dietaryPresets ?? ""), r.dietary ?? "")}`,
        );
      }
      const seatingWarning = seatingLossWarning(loss);
      if (seatingWarning) warnings.push(seatingWarning);
      const answersWarning = answersLossWarning(lostAnswers);
      if (answersWarning) warnings.push(answersWarning);

      let uninvited: readonly GuestName[] = [];
      if (manageGuests && eventIdByNorm.size > 0) {
        const onList = guestFamilies.flatMap((family, familyIndex) =>
          family.guests.map((guest, i) => ({
            id: guestIdByParsedIndex[familyIndex]![i]!,
            firstName: guest.firstName,
            lastName: guest.lastName,
          })),
        );
        uninvited = [...onList, ...keptGuests].filter((g) => !desiredEventsByGuest.has(g.id));
      } else if (
        !manageGuests &&
        eventIdByNorm.size > 0 &&
        (eventRemoves.length > 0 || existingEvents.length === 0)
      ) {
        uninvited = yield* guestsLeftWithNoEvent(weddingId, removedIds);
      }
      const uninvitedWarning = noEventWarning(uninvited);
      if (uninvitedWarning) warnings.push(uninvitedWarning);
    }

    let derivedCap: number | undefined;
    if (guestCreates.length > 0) {
      const currentRealGuests = existingGuestRows.length;
      const resulting = currentRealGuests - guestRemoves.length + guestCreates.length;
      if (currentRealGuests + guestCreates.length > BASE_GUEST_CAP) {
        derivedCap = capForTier(normaliseTier(weddingRow?.tier));
        if (resulting > derivedCap) {
          warnings.push(
            `This import brings you to ${resulting} guests; your plan is capped at ${derivedCap}. Upgrade to add more.`,
          );
        }
      }
    }

    return {
      eventCreates,
      eventUpdates,
      eventsLeftAlone,
      eventRemoves,
      eventsChanged,
      loses:
        clearWarnings.length > 0 ||
        answersGo ||
        [eventRemoves, familyRemoves, guestRemoves, eventLinkRemoves].some(
          (removed) => removed.length > 0,
        ),
      replyRemoves,
      budgetLinesLost,
      familyCreates,
      codeStyle: familyCreates.length > 0 ? codeStyle : undefined,
      familyUpdates,
      familyRemoves,
      guestCreates,
      guestUpdates,
      guestRemoves,
      guestMoves: guestMoves.length > 0 ? guestMoves : undefined,
      eventLinkCreates,
      eventLinkRemoves,
      emailWrites,
      emailAttestationDigest,
      warnings,
      linkedTasks: linkedTasks.length > 0 ? linkedTasks : undefined,
      invitationRemoves: (options.warnings ?? true) ? invitationRemoves : undefined,
      derivedCap,
    };
  }).pipe(Effect.withSpan("cire.import.diff"));
}

function commitWriteSet(db: Db, groups: BatchItem<"sqlite">[][]): Promise<unknown[]> {
  return commitGroupedBatchResults(db, groups);
}

/** What the apply does with the tasks linked to the events it removes. */
export interface ApplyImportOptions {
  /**
   * The ids of the preview's `linkedTasks` the organiser chose to remove with
   * their events. Only an id still linked to an event this apply removes is
   * removed; absent keeps every linked task.
   */
  readonly removeLinkedTasks?: readonly string[];
  /**
   * The organiser's attestation for the addresses this plan sets on their
   * word (`emailsNeedingAttestation`). A plan that sets one without it fails
   * before any write: the route refuses such an apply first, so this is the
   * service's own guard.
   */
  readonly emailStamp?: EmailStamp;
  /** What this change is, for the count of guests it moves. Omitted, an upload. */
  readonly via?: GuestMoveVia;
}

function householdOf(db: Db, weddingId: string, familyId: string | SQL): SQL {
  return exists(
    db
      .select({ one: sql`1` })
      .from(families)
      .where(and(eq(families.id, familyId), eq(families.weddingId, weddingId))),
  );
}

function eventOf(db: Db, weddingId: string, eventId: string): SQL {
  return exists(
    db
      .select({ one: sql`1` })
      .from(events)
      .where(and(eq(events.id, eventId), eq(events.weddingId, weddingId))),
  );
}

function guestOf(db: Db, weddingId: string, guestId: string): SQL {
  return exists(
    db
      .select({ one: sql`1` })
      .from(guests)
      .innerJoin(families, eq(families.id, guests.familyId))
      .where(and(eq(guests.id, guestId), eq(families.weddingId, weddingId))),
  );
}

function removedEventsGroup(
  db: Db,
  weddingId: string,
  eventIds: readonly string[],
  linked: readonly LinkedTask[],
  removing: ReadonlySet<string>,
  now: Temporal.Instant,
): BatchItem<"sqlite">[] {
  const group: BatchItem<"sqlite">[] = [];
  const removed = jsonEachIn(eventIds);
  const removedHere = db
    .select({ id: events.id })
    .from(events)
    .where(and(inArray(events.id, removed), eq(events.weddingId, weddingId)));
  const chosen = linked.filter((t) => removing.has(t.id)).map((t) => t.id);
  if (chosen.length > 0) {
    const doomed = and(
      eq(tasks.weddingId, weddingId),
      inArray(tasks.eventId, removed),
      inArray(tasks.id, jsonEachIn(chosen)),
    );
    group.push(
      db
        .insert(taskTemplateDismissals)
        .select(
          db
            .select({
              weddingId: tasks.weddingId,
              templateId: sql<string>`${tasks.templateId}`.as("template_id"),
              templateItem: sql<string>`${tasks.templateItem}`.as("template_item"),
              dismissedAt: bound(now, taskTemplateDismissals.dismissedAt),
            })
            .from(tasks)
            .where(and(doomed, isNotNull(tasks.templateId), isNotNull(tasks.templateItem))),
        )
        .onConflictDoNothing(),
      db.delete(tasks).where(doomed),
    );
  }
  const times = JSON.stringify(
    linked
      .filter((t) => t.offsetMinutes !== null && t.frozenRunAt !== null)
      .map((t) => ({ e: t.eventId, o: t.offsetMinutes, r: t.frozenRunAt, z: t.frozenTimezone })),
  );
  const frozen = (field: "r" | "z") =>
    sql`(SELECT json_extract(value, ${`$.${field}`}) FROM json_each(${times}) WHERE json_extract(value, '$.e') = ${tasks.eventId} AND json_extract(value, '$.o') = ${tasks.runOffsetMinutes})`;
  group.push(
    db
      .update(tasks)
      .set({
        runAt: frozen("r"),
        runTimezone: frozen("z"),
        eventId: null,
        runOffsetMinutes: null,
        eventRemovedAt: now,
      })
      .where(and(eq(tasks.weddingId, weddingId), inArray(tasks.eventId, removed))),
    db.delete(rsvps).where(inArray(rsvps.eventId, removedHere)),
    db.delete(guestEvents).where(inArray(guestEvents.eventId, removedHere)),
    db.delete(events).where(and(inArray(events.id, removed), eq(events.weddingId, weddingId))),
  );
  return group;
}

function writeSet() {
  const groups: BatchItem<"sqlite">[][] = [];
  let fill = 0;
  const add = (group: BatchItem<"sqlite">[]): void => {
    fill = startsNewChunk(fill, group.length) ? group.length : fill + group.length;
    groups.push(group);
  };
  return {
    groups,
    add,
    push: (...stmts: BatchItem<"sqlite">[]): void => {
      for (const stmt of stmts) add([stmt]);
    },
    endsBatch: (size: number, next: number | undefined): boolean =>
      next === undefined || startsNewChunk(startsNewChunk(fill, size) ? size : fill + size, next),
  };
}

export function insertHouseholds(
  db: Db,
  creates: readonly FamilyCreate[],
  weddingId: string,
  codeStyle: CodeStyle | undefined,
  now: Temporal.Instant,
): BatchItem<"sqlite"> {
  const rows = JSON.stringify(
    creates.map((fc) => [
      fc.id,
      fc.publicId,
      fc.familyName,
      fc.source ?? "import",
      fc.restores?.id ?? null,
      fc.restores?.publicId ?? null,
    ]),
  );
  const restores = creates.some((fc) => fc.restores !== undefined);
  const planned = sql`json_extract("household".value, '$[1]')`;
  const inStyle =
    codeStyle === undefined
      ? planned
      : sql`CASE WHEN (SELECT "style"."code_style" FROM "weddings" AS "style" WHERE "style"."id" = ${weddingId}) = ${codeStyle} THEN ${planned} END`;
  const keptBy = (column: AnySQLiteColumn, position: number) =>
    sql`(SELECT "kept"."public_id" FROM "removed_households" AS "kept" WHERE "kept"."wedding_id" = ${weddingId} AND "kept".${sql.identifier(column.name)} = json_extract("household".value, ${`$[${position}]`}) AND NOT EXISTS (SELECT 1 FROM "families" AS "live" WHERE "live"."public_id" = "kept"."public_id") LIMIT 1)`;
  const last = sql` LEFT JOIN "removed_households" AS "last" ON "last"."wedding_id" = ${weddingId} AND "last"."public_id" = coalesce(${keptBy(removedHouseholds.householdId, 4)}, ${keptBy(removedHouseholds.publicId, 5)})`;
  const field = (position: number, column: AnySQLiteColumn) =>
    sql`json_extract("household".value, ${`$[${position}]`})`.as(column.name);
  const unset = (column: AnySQLiteColumn) => sql`NULL`.as(column.name);
  const kept = (column: AnySQLiteColumn) =>
    restores ? sql.raw(`"last"."${column.name}"`).as(column.name) : unset(column);
  return db.insert(families).select(
    db
      .select({
        id: field(0, families.id),
        weddingId: bound(weddingId, families.weddingId),
        publicId: (restores ? sql`coalesce("last"."public_id", ${inStyle})` : inStyle).as(
          families.publicId.name,
        ),
        familyName: field(2, families.familyName),
        kind: bound("guest", families.kind),
        codeSharedAt: unset(families.codeSharedAt),
        codeChangedAt: kept(families.codeChangedAt),
        firstOpenedAt: unset(families.firstOpenedAt),
        deactivatedAt: kept(families.deactivatedAt),
        source: field(3, families.source),
        createdAt: restores
          ? sql`coalesce("last"."created_at", ${toEpochSeconds(now)})`.as(families.createdAt.name)
          : bound(now, families.createdAt),
        updatedAt: bound(now, families.updatedAt),
      })
      .from(sql`json_each(${rows}) AS "household"${restores ? last : sql``}`),
  );
}

const NO_ROOM_FOR_GUEST = "NOT NULL constraint failed: guests.family_id";

type GuestEmailColumns = Pick<
  typeof guests.$inferInsert,
  | "email"
  | "emailHash"
  | "emailSource"
  | "emailConsentAt"
  | "emailConsentVersion"
  | "emailAttestedByOsnProfileId"
>;

function insertGuest(
  db: Db,
  gc: GuestCreate,
  weddingId: string,
  now: Temporal.Instant,
  checkCap: boolean,
  email?: GuestEmailColumns,
): BatchItem<"sqlite"> {
  const household = householdOf(db, weddingId, gc.familyId);
  return db.insert(guests).values({
    ...email,
    id: gc.id,
    familyId: checkCap
      ? sql`CASE WHEN NOT ${household} OR ${roomForOneMoreGuest(weddingId)} THEN ${gc.familyId} END`
      : gc.familyId,
    firstName: sql`CASE WHEN ${household} THEN ${gc.firstName} END`,
    lastName: gc.lastName,
    nickname: gc.nickname,
    sortOrder: gc.sortOrder,
    externalId: gc.externalId,
    source: gc.source ?? "import",
    createdAt: now,
    updatedAt: now,
  });
}

export function applyImport(
  importId: string,
  plan: ImportPlan,
  weddingId: string,
  finalize: BatchItem<"sqlite">[] = [],
  options: ApplyImportOptions = {},
): Effect.Effect<ImportSummary, ImportError | CapacityExceeded, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;

    const leftAlone = new Set(plan.eventsLeftAlone ?? []);
    const eventUpdates = plan.eventUpdates.filter(({ id }) => !leftAlone.has(id));

    const resolvedPinByEventId = new Map<string, string | null>();
    yield* Effect.forEach(
      [...plan.eventCreates, ...eventUpdates],
      (e) =>
        Effect.gen(function* () {
          const original = e.event.pinterestUrl;
          if (!original) {
            resolvedPinByEventId.set(e.id, original);
            return;
          }
          const resolved = yield* Effect.promise(() => resolvePinUrl(original));
          resolvedPinByEventId.set(e.id, resolved);
        }),
      { concurrency: 4 },
    );
    const now = Temporal.Now.instant();
    const pinFor = (eventId: string, fallback: string | null): string | null =>
      resolvedPinByEventId.has(eventId) ? (resolvedPinByEventId.get(eventId) ?? null) : fallback;

    const statements = writeSet();
    const { groups, add: addGroup } = statements;
    const guestsHousehold = householdOf(db, weddingId, outerColumn(guests.familyId));

    if (plan.eventRemoves.length > 0) {
      const removedEventIds = jsonEachIn(plan.eventRemoves.map((er) => er.id));
      statements.push(
        db.delete(seatingAssignments).where(
          inArray(
            seatingAssignments.eventId,
            db
              .select({ id: events.id })
              .from(events)
              .where(and(inArray(events.id, removedEventIds), eq(events.weddingId, weddingId))),
          ),
        ),
        db
          .delete(seatingTables)
          .where(
            and(
              inArray(seatingTables.eventId, removedEventIds),
              eq(seatingTables.weddingId, weddingId),
            ),
          ),
        ...runOfShowStatements(
          db,
          weddingId,
          [],
          plan.eventRemoves.map((er) => er.id),
        ),
        db
          .delete(seatingPlans)
          .where(
            and(
              inArray(seatingPlans.eventId, removedEventIds),
              eq(seatingPlans.weddingId, weddingId),
            ),
          ),
      );
    }
    const linkedTasks = plan.linkedTasks ?? [];
    const removing = new Set(options.removeLinkedTasks ?? []);
    const onlyRemoves = plan.eventCreates.length + eventUpdates.length === 0;
    if (plan.eventRemoves.length > 0) {
      addGroup([
        ...removedEventsGroup(
          db,
          weddingId,
          plan.eventRemoves.map((er) => er.id),
          linkedTasks,
          removing,
          now,
        ),
        ...(onlyRemoves ? [reanchorTemplateDueDates(db, weddingId)] : []),
      ]);
    }

    const removedEventIds = new Set(plan.eventRemoves.map((er) => er.id));
    const netGuestDelta = plan.guestCreates.length - plan.guestRemoves.length;
    const [existingSlugRows] = yield* Effect.all(
      [
        plan.eventCreates.length > 0
          ? dbQuery(() =>
              db
                .select({ id: events.id, slug: events.slug })
                .from(events)
                .where(eq(events.weddingId, weddingId))
                .all(),
            )
          : Effect.succeed([]),
        plan.guestCreates.length > 0
          ? tierService.assertGuestCapacity(weddingId, netGuestDelta, plan.derivedCap)
          : Effect.void,
      ],
      { concurrency: "unbounded" },
    );
    const usedSlugs = new Set(
      existingSlugRows.filter((r) => !removedEventIds.has(r.id)).map((r) => r.slug),
    );

    const eventWrites: BatchItem<"sqlite">[] = [];
    for (const ec of plan.eventCreates) {
      eventWrites.push(
        db.insert(events).values({
          id: ec.id,
          weddingId,
          slug: mintUniqueEventSlug(ec.event.name, usedSlugs),
          name: ec.event.name,
          description: ec.event.description ?? "",
          startAt: ec.event.startAt,
          endAt: ec.event.endAt,
          timezone: ec.event.timezone,
          venueName: ec.event.venueName ?? null,
          city: ec.event.place?.city ?? null,
          country: ec.event.place?.country ?? null,
          address: ec.event.address,
          gettingThere: ec.event.gettingThere ?? null,
          childrenPolicy: ec.event.childrenPolicy ?? null,
          plusOnePolicy: ec.event.plusOnePolicy ?? null,
          guestPolicyNote: ec.event.guestPolicyNote ?? null,
          dressCodeDescription: ec.event.dressCodeDescription,
          dressCodePalette: JSON.stringify(ec.event.dressCodePalette),
          pinterestUrl: pinFor(ec.id, ec.event.pinterestUrl),
          mapsUrl: ec.event.mapsUrl,
          sortOrder: ec.event.sortOrder,
          createdAt: now,
          updatedAt: now,
        }),
      );
    }

    for (const eu of eventUpdates) {
      eventWrites.push(
        db
          .update(events)
          .set({
            ...updateColumns(eu.event),
            pinterestUrl: pinFor(eu.id, eu.event.pinterestUrl),
            updatedAt: now,
          })
          .where(and(eq(events.id, eu.id), eq(events.weddingId, weddingId))),
      );
    }

    const lastEventWrite = eventWrites.pop();
    statements.push(...eventWrites);
    if (lastEventWrite) addGroup([lastEventWrite, reanchorTemplateDueDates(db, weddingId)]);

    const restated = eventUpdates.filter((eu) => eu.event.runOfShow !== undefined);
    statements.push(
      ...runOfShowStatements(
        db,
        weddingId,
        [
          ...plan.eventCreates.map((ec) => ({ eventId: ec.id, items: ec.event.runOfShow ?? [] })),
          ...restated.map((eu) => ({ eventId: eu.id, items: eu.event.runOfShow ?? [] })),
        ],
        restated.map((eu) => eu.id),
      ),
    );

    const emailWrites = plan.emailWrites ?? [];
    const createdIds = new Set(plan.guestCreates.map((gc) => gc.id));
    const removals: BatchItem<"sqlite">[] = [];
    if (plan.guestRemoves.length > 0) {
      const guestIds = plan.guestRemoves.map((gr) => gr.id);
      removals.push(leaveSeatsStatement(db, { weddingId, guestIds }, now));
    }
    const removedGuests = plan.guestRemoves.filter((gr) => gr.cascaded !== true).map((gr) => gr.id);
    if (removedGuests.length > 0) {
      const theirs = (column: typeof guests.id | typeof guests.familyId) =>
        db
          .select({ id: column })
          .from(guests)
          .where(and(inArray(guests.id, jsonEachIn(removedGuests)), guestsHousehold));
      removals.push(
        clearViaLinkSentBy(
          db,
          sql`${and(inArray(guests.id, jsonEachIn(removedGuests)), guestsHousehold)}`,
        ),
        db
          .delete(sessions)
          .where(
            or(
              inArray(sessions.memberGuestId, theirs(guests.id)),
              and(
                isNull(sessions.memberGuestId),
                inArray(sessions.familyId, theirs(guests.familyId)),
              ),
            ),
          ),
      );
    }
    const removedFamilies = plan.familyRemoves.map((fr) => fr.id);
    if (removedFamilies.length > 0) {
      removals.push(
        recordRemovedStatement(db, weddingId, plan.familyRemoves, now),
        db
          .delete(families)
          .where(
            and(
              inArray(families.id, jsonEachIn(removedFamilies)),
              eq(families.weddingId, weddingId),
            ),
          ),
      );
    }
    if (removedGuests.length > 0) {
      removals.push(
        db
          .delete(guests)
          .where(and(inArray(guests.id, jsonEachIn(removedGuests)), guestsHousehold)),
      );
    }
    const guestMoves = plan.guestMoves ?? [];
    const movedInto = new Set(guestMoves.map((m) => m.familyId));
    const createdInto = new Set(plan.guestCreates.map((gc) => gc.familyId));
    const madeForMoves: FamilyCreate[] = [];
    const madeWithGuest = new Map<string, FamilyCreate>();
    const madeEmpty: FamilyCreate[] = [];
    for (const fc of plan.familyCreates) {
      if (movedInto.has(fc.id)) madeForMoves.push(fc);
      else if (createdInto.has(fc.id)) madeWithGuest.set(fc.id, fc);
      else madeEmpty.push(fc);
    }
    let guestsPlaced: BatchItem<"sqlite"> | undefined;
    if (guestMoves.length > 0) {
      const { group, placed } = moveGuestsGroup(
        db,
        {
          weddingId,
          moves: guestMoves,
          removedGuestIds: plan.guestRemoves.map((gr) => gr.id),
        },
        now,
      );
      addGroup(
        madeForMoves.length > 0
          ? [insertHouseholds(db, madeForMoves, weddingId, plan.codeStyle, now), ...group]
          : group,
      );
      guestsPlaced = placed;
    }
    if (removals.length > 0) addGroup(removals);
    for (const fc of madeEmpty)
      statements.push(insertHouseholds(db, [fc], weddingId, plan.codeStyle, now));

    for (const fu of plan.familyUpdates) {
      statements.push(
        db
          .update(families)
          .set({ familyName: fu.familyName, updatedAt: now })
          .where(and(eq(families.id, fu.id), eq(families.weddingId, weddingId))),
      );
    }

    const emailStamp = options.emailStamp;
    if (emailsNeedingAttestation(plan) > 0 && emailStamp === undefined) {
      return yield* Effect.fail(
        new ImportError({ reason: "an address is set without the organiser's attestation" }),
      );
    }
    const emailColumns = (w: GuestEmailWrite): GuestEmailColumns =>
      w.email === null
        ? NO_ADDRESS
        : w.record !== undefined
          ? {
              email: w.email,
              emailHash: w.emailHash,
              emailSource: w.record.source,
              emailConsentAt: epochSecondsToInstant(Math.floor(w.record.consentAt / 1000)),
              emailConsentVersion: w.record.version,
              emailAttestedByOsnProfileId: w.record.attestedBy,
            }
          : {
              email: w.email,
              emailHash: w.emailHash,
              emailSource: "organiser_attested",
              emailConsentAt: now,
              emailConsentVersion: emailStamp?.version ?? null,
              emailAttestedByOsnProfileId: emailStamp?.osnProfileId ?? null,
            };
    const emailOfCreate = new Map(
      emailWrites.filter((w) => createdIds.has(w.guestId)).map((w) => [w.guestId, w]),
    );

    const creates = plan.guestCreates.map((guest) => {
      const household = madeWithGuest.get(guest.familyId);
      madeWithGuest.delete(guest.familyId);
      return { guest, before: household === undefined ? [] : [household] };
    });
    for (const [index, { guest, before }] of creates.entries()) {
      const next = creates[index + 1];
      const checkCap = statements.endsBatch(
        before.length + 1,
        next === undefined ? undefined : next.before.length + 1,
      );
      const emailWrite = emailOfCreate.get(guest.id);
      addGroup([
        ...before.map((household) =>
          insertHouseholds(db, [household], weddingId, plan.codeStyle, now),
        ),
        insertGuest(
          db,
          guest,
          weddingId,
          now,
          checkCap,
          emailWrite === undefined ? undefined : emailColumns(emailWrite),
        ),
      ]);
    }

    for (const gu of plan.guestUpdates) {
      const set: Partial<typeof guests.$inferInsert> = {
        lastName: gu.lastName,
        nickname: gu.nickname,
        sortOrder: gu.sortOrder,
        updatedAt: now,
      };
      if (gu.firstName !== undefined) set.firstName = gu.firstName;
      if (gu.externalId !== undefined) set.externalId = gu.externalId;
      statements.push(
        db
          .update(guests)
          .set(set)
          .where(and(eq(guests.id, gu.id), guestsHousehold)),
      );
    }

    const emailUpdates = new Map<BatchItem<"sqlite">, GuestEmailWrite>();
    for (const w of emailWrites) {
      if (createdIds.has(w.guestId)) continue;
      const emailUpdate = db
        .update(guests)
        .set({ ...emailColumns(w), updatedAt: now })
        .where(
          and(
            eq(guests.id, w.guestId),
            w.emailWas === null ? isNull(guests.email) : eq(guests.email, w.emailWas),
            w.emailSourceWas === null
              ? isNull(guests.emailSource)
              : eq(guests.emailSource, w.emailSourceWas),
            guestsHousehold,
          ),
        )
        .returning({ id: guests.id });
      emailUpdates.set(emailUpdate, w);
      statements.push(emailUpdate);
    }

    for (const link of plan.eventLinkRemoves) {
      statements.push(
        db
          .delete(guestEvents)
          .where(
            and(
              eq(guestEvents.guestId, link.guestId),
              eq(guestEvents.eventId, link.eventId),
              guestOf(db, weddingId, link.guestId),
              eventOf(db, weddingId, link.eventId),
            ),
          ),
      );
    }
    for (const link of plan.eventLinkCreates) {
      statements.push(
        db
          .insert(guestEvents)
          .values({
            guestId: sql`CASE WHEN ${guestOf(db, weddingId, link.guestId)} THEN ${link.guestId} END`,
            eventId: sql`CASE WHEN ${eventOf(db, weddingId, link.eventId)} THEN ${link.eventId} END`,
          })
          .onConflictDoNothing(),
      );
    }
    addGroup(settleUninvited(db, weddingId));

    if (finalize.length > 0) addGroup(finalize);

    const results = yield* Effect.tryPromise({
      try: () => commitWriteSet(db, groups),
      catch: (cause) => new ImportError({ reason: "apply failed", cause }),
    }).pipe(
      Effect.catchTag("ImportError", (failure) =>
        driverErrorText(failure.cause).includes(NO_ROOM_FOR_GUEST)
          ? tierService.capacityRefusal(weddingId).pipe(
              Effect.mapError(
                (capacity) =>
                  new ImportError({
                    reason: "no room under the guest cap",
                    cause: failure.cause,
                    capacity,
                  }),
              ),
            )
          : Effect.fail(failure),
      ),
    );

    const written = groups.flat();
    const guestsMoved =
      guestsPlaced === undefined
        ? 0
        : (
            results[written.indexOf(guestsPlaced)] as readonly { plusOneOf: string | null }[]
          ).filter((g) => g.plusOneOf === null).length;
    const linkedRemoved = linkedTasks.filter((t) => removing.has(t.id)).length;
    yield* Effect.logInfo(
      `import applied: families=${plan.familyCreates.length} guests=${plan.guestCreates.length} guestsMoved=${guestsMoved} events=${plan.eventCreates.length} linkedTasksKept=${linkedTasks.length - linkedRemoved} linkedTasksRemoved=${linkedRemoved}`,
      { importId },
    );
    const emailsStored = [
      ...emailOfCreate.values(),
      ...written.flatMap((statement, i) => {
        const w = emailUpdates.get(statement);
        return w !== undefined && (results[i] as readonly unknown[]).length > 0 ? [w] : [];
      }),
    ];
    const emailsSet = emailsStored.filter((w) => w.email !== null).length;
    const emailsCleared = emailsStored.length - emailsSet;
    if (guestsMoved > 0) metricGuestMoved(options.via ?? "upload", guestsMoved);
    if (emailsSet > 0) metricGuestEmailChanged("organiser", "set", emailsSet);
    if (emailsCleared > 0) metricGuestEmailChanged("organiser", "cleared", emailsCleared);

    return {
      changeId: importId,
      eventsCreated: plan.eventCreates.length,
      eventsUpdated: plan.eventUpdates.length,
      eventsRemoved: plan.eventRemoves.length,
      familiesCreated: plan.familyCreates.length,
      familiesUpdated: plan.familyUpdates.length,
      familiesRemoved: plan.familyRemoves.length,
      guestsCreated: plan.guestCreates.length,
      guestsUpdated: plan.guestUpdates.length,
      guestsRemoved: plan.guestRemoves.length,
    };
  }).pipe(
    Effect.tap((summary) =>
      Effect.sync(() =>
        metricImportApplied("ok", {
          events: summary.eventsCreated,
          families: summary.familiesCreated,
          guests: summary.guestsCreated,
        }),
      ),
    ),
    Effect.tapError(() => Effect.sync(() => metricImportApplied("error"))),
    Effect.withSpan("cire.import.apply"),
  );
}
