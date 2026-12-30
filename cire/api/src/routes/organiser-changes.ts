import { imports, weddings } from "@cire/db";
import { ORGANISER_EMAIL_ATTESTATION } from "@cire/guest-email";
import type { RateLimiterBackend } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { and, desc, eq, lt, sql } from "drizzle-orm";
import { Effect, Option, Schema } from "effect";
import { Elysia } from "elysia";

import { DbService, dbQuery } from "../db";
import type { Db } from "../db";
import { PAYLOAD_TOO_LARGE, readBoundedJson } from "../lib/bounded-json";
import { afterWrite } from "../lib/deletion-records";
import { metricGuestEmailBlocked } from "../metrics";
import { osnAuth } from "../middleware/osn-auth";
import type { OsnAuthOptions } from "../middleware/osn-auth";
import { limitByUser } from "../middleware/rate-limit";
import { weddingEditor } from "../middleware/wedding-editor";
import { runCire } from "../observability";
import { ApplyBody, ChangeScope, DesiredState, RevertBody } from "../schemas/import";
import type { ParsedFamily } from "../schemas/import";
import {
  AnswersMissing,
  claimChanges,
  commitClaimStatement,
  committedRevision,
  createSourceFor,
  currentEventsAsParsed,
  ChangeTooLarge,
  decodeChangeBody,
  MAX_CHANGE_BYTES,
  textBytes,
  headRevision,
  holdsWithJoySheet,
  refuseUnlessMoved,
  RemovalsUnconfirmed,
  removalsToConfirm,
  PREVIEW_EXPIRES_AFTER_MS,
  underClaim,
} from "../services/changes";
import type { ChangeConflict } from "../services/changes";
import { captureBeforeImage, pruneBeforeImages } from "../services/checkpoint";
import { eventFieldsRefusal } from "../services/guest-event-validation";
import {
  applyImport,
  diffAgainstDb,
  type DiffedPlan,
  type EmailMode,
  emailsNeedingAttestation,
} from "../services/import";
import type { DeletableBucket } from "../services/r2-cleanup";
import { R2Service, fetchUpload, storeUpload } from "../services/r2-imports";
import type { R2Bucket } from "../services/r2-imports";
import { createWeddingSignals, type WeddingSignals } from "../services/realtime";
import { revertImport, revertScopeOf } from "../services/revert";
import { parseEventsCsv } from "../services/spreadsheet";
import type {
  MalformedSpreadsheetReason,
  SheetKind,
  SpreadsheetParseError,
} from "../services/spreadsheet";
import { CapacityExceeded } from "../services/tiers";
import { settleUpload, sheetForLog } from "../services/upload-match";

const MAX_REFLECTED_LABEL = 64;

function truncateLabel(s: string): string {
  return s.length > MAX_REFLECTED_LABEL ? `${s.slice(0, MAX_REFLECTED_LABEL)}…` : s;
}
interface ParseErrorBody {
  error: string;
  reason?: MalformedSpreadsheetReason;
  row?: number | null;
  column?: number | string | null;
  sheet: SheetKind | null;
}

function parseErrorBody(e: SpreadsheetParseError): ParseErrorBody {
  const sheet = e.sheet ?? null;
  switch (e._tag) {
    case "MalformedSpreadsheet":
      return {
        error: "Malformed spreadsheet",
        reason: e.reason,
        row: e.atRow ?? null,
        column: e.atColumn ?? null,
        sheet,
      };
    case "FormulaInjectionDetected":
      return {
        error: "Formula-injection guard tripped",
        row: e.row,
        column: e.column,
        sheet,
      };
    case "MissingRequiredColumn":
      return { error: "Missing required column", column: e.column, sheet };
    case "UnmatchedEventColumn":
      return { error: "Unmatched event column", column: truncateLabel(e.column), sheet };
  }
}

function catchParseErrors(set: { status?: number | string }) {
  const handle = (e: SpreadsheetParseError) =>
    Effect.gen(function* () {
      if (e._tag === "FormulaInjectionDetected") {
        yield* Effect.logWarning("formula injection rejected", {
          row: e.row,
          column: e.column,
          sheet: e.sheet ?? null,
        });
      }
      set.status = 422;
      return parseErrorBody(e);
    });
  return {
    MalformedSpreadsheet: handle,
    FormulaInjectionDetected: handle,
    MissingRequiredColumn: handle,
    UnmatchedEventColumn: handle,
  };
}

function planToShow(
  plan: DiffedPlan,
): Omit<
  DiffedPlan,
  | "emailWrites"
  | "emailAttestationDigest"
  | "invitationRemoves"
  | "guestMoves"
  | "codeStyle"
  | "eventsChanged"
  | "eventsLeftAlone"
  | "loses"
  | "replyRemoves"
  | "budgetLinesLost"
> & { readonly guestMoves: number } {
  const {
    emailWrites: _emailWrites,
    emailAttestationDigest: _digest,
    invitationRemoves: _invitationRemoves,
    guestMoves = [],
    codeStyle: _codeStyle,
    eventsChanged: _eventsChanged,
    eventsLeftAlone: _eventsLeftAlone,
    loses: _loses,
    replyRemoves: _replyRemoves,
    budgetLinesLost: _budgetLinesLost,
    ...rest
  } = plan;
  return { ...rest, guestMoves: guestMoves.length };
}

const withoutExternalId = <T extends { readonly externalId?: string | null }>({
  externalId: _externalId,
  ...guest
}: T): Omit<T, "externalId"> => guest;

function emailModeFor(kind: "import" | "editor"): EmailMode {
  return kind === "editor" ? "editor" : "upload";
}

const UNCONFIRMED_REMOVALS = {
  editor:
    "This save deletes every event or household. Reload the page, then confirm it from the preview.",
  import:
    "This upload deletes events or households. Reload the page, then confirm it from the preview.",
} as const;

const MAX_APPLY_BYTES = 64 * 1024;
const MAX_REVERT_BYTES = 1024;

const manualParse = { parse: () => ({}) };

const manual = (limiter: RateLimiterBackend) => ({
  ...manualParse,
  beforeHandle: limitByUser(limiter),
});

function paymentRequired(set: { status?: number | string }, e: CapacityExceeded) {
  set.status = 402;
  return {
    error: "payment_required",
    // DEFER: the legacy entitlement field stays until englishstreetventures/osn#1315 lands.
    entitlement: "capacity",
    tier: e.requiredTier,
    limit: e.limit,
    current: e.current,
  } as const;
}

function staleDraft(set: { status?: number | string }) {
  set.status = 409;
  return { error: "State changed — reload the editor", reason: "stale_draft" as const };
}

function previewExpired(set: { status?: number | string }) {
  set.status = 409;
  return {
    error: "This preview has expired — preview the change again",
    reason: "preview_expired" as const,
  };
}

/**
 * The 409 for a change that could not take the wedding (`claimChanges`). The
 * two causes want different remedies: a head that moved means the preview is
 * out of date (`head_moved`, the reason apply's own head check gives too, so
 * an editor can offer to reload with its edits kept), while another change
 * still writing means the same preview can be confirmed again in a moment.
 */
export function claimRefused(set: { status?: number | string }, e: ChangeConflict, retry: string) {
  set.status = 409;
  return e.reason === "in_progress"
    ? {
        error: "Another change is being saved — try again in a moment",
        reason: "change_in_progress" as const,
      }
    : { error: retry, reason: "head_moved" as const };
}

const MAX_NAMED_EVENTS = 3;
const MAX_HISTORY_NAME = 120;

function historyName(name: string): string {
  const characters = [...name];
  return characters.length > MAX_HISTORY_NAME
    ? `${characters.slice(0, MAX_HISTORY_NAME).join("")}…`
    : name;
}

interface EventChange {
  name: string;
  change: "added" | "changed" | "removed";
}

function namedEvents(plan: DiffedPlan): EventChange[] | undefined {
  const touched = [
    ...plan.eventCreates.map(({ event }) => ({ name: event.name, change: "added" as const })),
    ...plan.eventsChanged.map(({ name }) => ({ name, change: "changed" as const })),
    ...plan.eventRemoves.map(({ name }) => ({ name, change: "removed" as const })),
  ];
  if (touched.length > MAX_NAMED_EVENTS) return undefined;
  return touched.map(({ name, change }) => ({ name: historyName(name), change }));
}

interface ChangeSummary {
  baseRevision: string;
  removeManual: boolean;
  matchByName?: boolean;
  scope?: ChangeScope;
  sheet?: "withjoy";
  emailAttestationDigest?: string;
  eventCreates: number;
  eventUpdates: number;
  eventRemoves: number;
  events?: EventChange[];
  familyCreates: number;
  familyUpdates: number;
  familyRemoves: number;
  guestCreates: number;
  guestRemoves: number;
  guestUpdates: number;
  guestMoves?: number;
}

function desiredStateFromRow(
  row: {
    kind: "import" | "editor";
    eventsR2Key: string;
    guestsR2Key: string;
    summary: string;
  },
  scope: ChangeScope,
  weddingId: string,
  removeManual: boolean,
) {
  return Effect.gen(function* () {
    if (row.kind === "editor") {
      const json = yield* fetchUpload(row.eventsR2Key);
      const draft = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(DesiredState))(json);
      return { ...draft, unanswered: 0 };
    }
    const events =
      scope === "guests"
        ? yield* currentEventsAsParsed(weddingId)
        : yield* parseEventsCsv(yield* fetchUpload(row.eventsR2Key), { stored: true });
    if (scope === "events") return { events, families: [], unanswered: 0 };
    const { families, unanswered } = yield* settleUpload(
      yield* fetchUpload(row.guestsR2Key),
      weddingId,
      { withJoy: holdsWithJoySheet(row.summary), removeManual, events },
    );
    return { events, families: families as ParsedFamily[], unanswered };
  });
}

/** The per-user limiters of the routes that write, one each. */
export interface ChangeLimiters {
  readonly preview: RateLimiterBackend;
  readonly apply: RateLimiterBackend;
  readonly revert: RateLimiterBackend;
}

/**
 * The general change route factory (guest+event editor E4,
 * [[guest-event-editor]] §7). Mounted at `changes`.
 *
 * osnAuth() gates every request; weddingEditor() proves the caller is the OWNER
 * or an EDITOR co-host of the :weddingId (404 unknown, 403 non-member, 403
 * `read_only_role` viewer), deriving `weddingId`. Every operation is
 * wedding-scoped through the path.
 *
 * The verbs:
 *  - `head` — the wedding's current head revision. The editor reads it BEFORE
 *    loading the rows it seeds a draft from, and sends it back with the preview.
 *  - `preview` — accepts EITHER a DesiredState JSON (editor draft-save) OR a
 *    spreadsheet upload carrying `eventsCsv`, `guestsCsv`, or BOTH (either sheet
 *    may be omitted — an organiser re-working only the guest list uploads only
 *    that sheet, and the schedule is left alone). Both funnel through
 *    `decodeChangeBody` → the one reconcile: DesiredState → `diffAgainstDb` →
 *    plan. An editor draft whose `baseRevision` is no longer the head is refused
 *    (409 `stale_draft`) before anything is stored. Persists a `preview` change
 *    row (input in R2, `baseRevision` + `removeManual` + `scope` in the
 *    summary). Returns `{changeId, plan, warnings, baseRevision, scope, clears,
 *    loses, eventsChanged, invitationRemoves, replyRemoves, budgetLinesLost,
 *    emailAttestations}`. `loses` says whether the change takes anything away,
 *    which `warnings` cannot, since one of its lines reports no loss;
 *    `eventsChanged` counts the events whose details differ, where the plan's
 *    `eventUpdates` lists every one it matched. The three counts after it are
 *    what goes with a deleted event, household or guest and the plan does not
 *    list: invitations, and with an event its replies and the per-head budget
 *    lines that name it. Of the guests who change household the plan says how
 *    many (`guestMoves`). A guests sheet from WithJoy may come with a
 *    `mainEvent` and `answers`; its preview adds `withJoy`: what the file holds,
 *    what is left behind, and who each guest is. Only its translation is stored,
 *    and the 1 MB cap also holds the file sent.
 *  - `apply` — `{changeId, confirmClears?}`. Re-reads the head revision and 409s
 *    if it moved since preview (optimistic concurrency — a co-host applied in
 *    between), then 409s `preview_expired` for a preview at least
 *    `PREVIEW_EXPIRES_AFTER_MS` old. Re-diffs against live state (TOCTOU); an
 *    editor save that empties a half of the wedding, or an upload that deletes
 *    an event or a household, needs `confirmClears` to match the preview's
 *    `clears`. A WithJoy file is settled again from the stored sheet, and
 *    refused (422 `answers_missing`) while a question of who a guest is has no
 *    answer. Takes the wedding's change claim at the preview's head (409 when
 *    another change holds it or the head moved), checkpoints the before-image
 *    (E3; 409 `preview_expired` again if the preview reached that age
 *    meanwhile), applies, and once it has answered drops old before-images.
 *    Returns `{summary, revision, createdEventIds}`, `revision` being the head
 *    after this change. `createdEventIds` are the stored ids of the events it
 *    made, in the order they were sent; the ids in a preview's plan are never
 *    stored.
 *  - `revert` — `{changeId}`. Before-image restore (E3). 409
 *    `restore_point_gone`, with nothing written, once the change's before-image
 *    has been pruned: no later press can succeed.
 *  - `list` — paginated change history (imports + editor saves). A row's
 *    `summary` counts in `eventUpdates` the events the change altered, and
 *    names the events it touched in `events` when there are at most three, each
 *    name cut at 120 characters. A row stored before `events` existed counted
 *    every event it matched.
 *
 * A change that removes an event a checklist task is linked to: the preview's
 * plan lists those tasks (`linkedTasks`), apply removes the ones named in
 * `removeLinkedTasks` and keeps every other one, unlinked, at the time it last
 * had, and the change's stored summary records how many of each
 * (`linkedTasksKept` / `linkedTasksRemoved`), for the revert's confirmation.
 *
 * An apply or revert that created, updated or removed an event moves the times
 * of the tasks linked to it, so it tells the wedding's open tabs
 * (`signals.tasksChanged`) after it commits — and after one that failed part
 * way, since some of it may have committed. A change to the guests alone tells
 * nobody.
 *
 * `preview`, `apply` and `revert` each spend a per-user limiter of their own,
 * past the editor gate and before the body is read, so a refused one (429)
 * stores nothing. A save is a preview and an apply, so neither spends the
 * other's. The reads, `head` and `list`, spend none: an open editor reads the
 * head by itself.
 */
export const createOrganiserChangeRoutes = (
  db: Db,
  r2: R2Bucket | undefined,
  osnAuthOptions: OsnAuthOptions,
  limits: ChangeLimiters,
  signals: WeddingSignals = createWeddingSignals(undefined),
) =>
  new Elysia({ prefix: "/api/organiser" })
    .use(osnAuth(osnAuthOptions))
    .group("/weddings/:weddingId/changes", (group) =>
      group
        .use(weddingEditor(db))
        .get("/head", ({ weddingId, set }) => {
          if (!weddingId) {
            set.status = 500;
            return { error: "Internal error" };
          }
          set.headers["cache-control"] = "no-store";
          return runCire(
            headRevision(weddingId).pipe(
              Effect.map((revision) => ({ revision })),
              Effect.provideService(DbService, db),
            ),
          );
        })
        .post("/preview", manual(limits.preview), async ({ request, weddingId, set }) => {
          if (!weddingId) {
            set.status = 500;
            return { error: "Internal error" };
          }

          const raw = await readBoundedJson(request, MAX_CHANGE_BYTES);
          if (raw === null) {
            set.status = 413;
            return PAYLOAD_TOO_LARGE;
          }

          return runCire(
            Effect.gen(function* () {
              const baseRevision = yield* headRevision(weddingId);

              const decoded = yield* decodeChangeBody(raw.value, weddingId);

              if (decoded.baseRevision !== null && decoded.baseRevision !== baseRevision) {
                yield* Effect.logWarning("change refused: draft older than the latest change", {
                  changeKind: "editor",
                });
                return staleDraft(set);
              }

              const changeId = crypto.randomUUID();
              const eventsPayload = decoded.uploadedCsv
                ? (decoded.uploadedCsv.eventsCsv ?? "")
                : JSON.stringify(decoded.desiredState);
              const guestsPayload = decoded.uploadedCsv?.guestsCsv ?? "";
              if (textBytes(eventsPayload, guestsPayload) > MAX_CHANGE_BYTES) {
                return yield* new ChangeTooLarge();
              }

              const plan = yield* diffAgainstDb(
                decoded.desiredState.events,
                decoded.desiredState.families as ParsedFamily[],
                weddingId,
                {
                  removeManual: decoded.removeManual,
                  scope: decoded.scope,
                  matchByName: decoded.matchByName,
                  createSource: decoded.createSource,
                  emails: emailModeFor(decoded.kind),
                  holdChangedEventFields: decoded.kind === "editor",
                },
              ).pipe(
                Effect.catchTag("InvalidEventFields", (refusal) =>
                  refuseUnlessMoved(weddingId, baseRevision, refusal),
                ),
              );

              const { eventsKey, guestsKey } = yield* storeUpload(
                eventsPayload,
                guestsPayload,
                changeId,
              );

              const summary: ChangeSummary = {
                baseRevision,
                removeManual: decoded.removeManual,
                matchByName: decoded.matchByName,
                scope: decoded.scope,
                sheet: decoded.withJoy ? "withjoy" : undefined,
                emailAttestationDigest: plan.emailAttestationDigest,
                eventCreates: plan.eventCreates.length,
                eventUpdates: plan.eventsChanged.length,
                eventRemoves: plan.eventRemoves.length,
                events: namedEvents(plan),
                familyCreates: plan.familyCreates.length,
                familyUpdates: plan.familyUpdates.length,
                familyRemoves: plan.familyRemoves.length,
                guestCreates: plan.guestCreates.length,
                guestRemoves: plan.guestRemoves.length,
                guestUpdates: plan.guestUpdates.length,
                guestMoves: plan.guestMoves?.length,
              };

              const dbService = yield* DbService;
              yield* dbQuery(() =>
                dbService
                  .insert(imports)
                  .values({
                    id: changeId,
                    weddingId,
                    uploadedAt: Temporal.Now.instant().epochMilliseconds,
                    format: "csv",
                    eventsR2Key: eventsKey,
                    guestsR2Key: guestsKey,
                    summary: JSON.stringify(summary),
                    status: "preview",
                    kind: decoded.kind,
                  })
                  .run(),
              );

              yield* Effect.logInfo(
                `change preview accepted: kind=${decoded.kind} scope=${decoded.scope} families=${decoded.desiredState.families.length} events=${decoded.desiredState.events.length} removeManual=${decoded.removeManual}${decoded.kind === "import" ? ` ${sheetForLog(decoded.withJoy)}` : ""}`,
                { changeId },
              );

              const answer = {
                changeId,
                baseRevision,
                scope: decoded.scope,
                clears: removalsToConfirm(decoded.kind, decoded.desiredState, plan, decoded.scope),
                loses: plan.loses,
                eventsChanged: plan.eventsChanged.length,
                invitationRemoves: plan.invitationRemoves ?? 0,
                replyRemoves: plan.replyRemoves ?? 0,
                budgetLinesLost: plan.budgetLinesLost ?? 0,
                plan: {
                  ...planToShow(plan),
                  eventCreates: [...plan.eventCreates],
                  eventUpdates: [...plan.eventUpdates],
                  eventRemoves: [...plan.eventRemoves],
                  familyCreates: [...plan.familyCreates],
                  familyUpdates: [...plan.familyUpdates],
                  familyRemoves: [...plan.familyRemoves],
                  guestCreates: plan.guestCreates.map(withoutExternalId),
                  guestUpdates: plan.guestUpdates.map(withoutExternalId),
                  guestRemoves: [...plan.guestRemoves],
                  eventLinkCreates: [...plan.eventLinkCreates],
                  eventLinkRemoves: [...plan.eventLinkRemoves],
                  warnings: [...plan.warnings],
                },
                warnings: [...plan.warnings],
                emailAttestations: emailsNeedingAttestation(plan),
              };
              return decoded.withJoy ? { ...answer, withJoy: decoded.withJoy } : answer;
            }).pipe(
              Effect.provideService(DbService, db),
              Effect.provideService(R2Service, r2 as R2Bucket),
              Effect.catchTag("SchemaError", () =>
                Effect.sync(() => {
                  set.status = 400;
                  return { error: "Missing or invalid fields" };
                }),
              ),
              Effect.catchTags(catchParseErrors(set)),
              Effect.catchTag("ChangeTooLarge", () =>
                Effect.sync(() => {
                  set.status = 413;
                  return { error: "Upload too large (max 1MB total)" };
                }),
              ),
              Effect.catchTag("MovedSinceRead", () =>
                Effect.gen(function* () {
                  yield* Effect.logWarning("change refused: draft older than the latest change", {
                    changeKind: "editor",
                  });
                  return staleDraft(set);
                }),
              ),
              Effect.catchTag("InvalidEventFields", (e) =>
                Effect.gen(function* () {
                  yield* Effect.logWarning("change refused: an event field fails its rule", {
                    changeKind: "editor",
                    fields: e.fields.join(","),
                  });
                  set.status = 400;
                  return { error: eventFieldsRefusal(e.fields) };
                }),
              ),
              Effect.catchTag("StaleDesiredState", (e) =>
                Effect.gen(function* () {
                  yield* Effect.logWarning("change refused: stale desired state", {
                    changeKind: "editor",
                    unresolved: e.unresolved,
                  });
                  return staleDraft(set);
                }),
              ),
              Effect.catchTag("R2Error", () =>
                Effect.sync(() => {
                  set.status = 500;
                  return { error: "Storage error" };
                }),
              ),
            ),
          );
        })
        .post("/apply", manual(limits.apply), async ({ request, weddingId, osnProfileId, set }) => {
          if (!weddingId || !osnProfileId) {
            set.status = 500;
            return { error: "Internal error" };
          }

          const raw = await readBoundedJson(request, MAX_APPLY_BYTES);
          if (raw === null) {
            set.status = 413;
            return PAYLOAD_TOO_LARGE;
          }

          return runCire(
            Effect.gen(function* () {
              const { changeId, confirmClears, removeLinkedTasks, emailAttestation } =
                yield* Schema.decodeUnknownEffect(ApplyBody)(raw.value);
              const dbService = yield* DbService;

              const [found] = yield* dbQuery(() =>
                dbService
                  .select({ change: imports, head: weddings.changeRev })
                  .from(imports)
                  .innerJoin(weddings, eq(weddings.id, imports.weddingId))
                  .where(eq(imports.id, changeId))
                  .all(),
              );
              if (!found || found.change.weddingId !== weddingId) {
                set.status = 404;
                return { error: "Change not found" };
              }
              const row = found.change;
              if (row.status !== "preview") {
                set.status = 409;
                return { error: "Change is not in preview status" };
              }

              const stored = (() => {
                try {
                  return JSON.parse(row.summary) as Partial<ChangeSummary>;
                } catch {
                  return {} as Partial<ChangeSummary>;
                }
              })();
              const baseRevision = stored.baseRevision ?? "";
              const currentHead = String(found.head);
              if (currentHead !== baseRevision) {
                set.status = 409;
                return {
                  error: "State changed — re-preview",
                  reason: "head_moved" as const,
                  baseRevision,
                  currentRevision: currentHead,
                };
              }

              if (
                Temporal.Now.instant().epochMilliseconds - row.uploadedAt >=
                PREVIEW_EXPIRES_AFTER_MS
              ) {
                yield* Effect.logWarning("change refused: preview expired", {
                  changeKind: row.kind,
                });
                return previewExpired(set);
              }

              const storedScope = Schema.decodeUnknownOption(ChangeScope)(stored.scope);
              if (row.kind === "editor" && Option.isNone(storedScope)) {
                set.status = 409;
                return { error: "Change is missing its scope — re-preview" };
              }
              const scope = Option.getOrElse(storedScope, (): ChangeScope => "both");
              const removeManual = Option.getOrElse(
                Schema.decodeUnknownOption(Schema.Boolean)(stored.removeManual),
                () => false,
              );
              const desired = yield* desiredStateFromRow(row, scope, weddingId, removeManual);
              if (desired.unanswered > 0) {
                yield* refuseUnlessMoved(
                  weddingId,
                  baseRevision,
                  new AnswersMissing({ unanswered: desired.unanswered }),
                );
              }
              const plan = yield* diffAgainstDb(
                desired.events,
                desired.families as ParsedFamily[],
                weddingId,
                {
                  removeManual,
                  scope,
                  matchByName: Option.getOrElse(
                    Schema.decodeUnknownOption(Schema.Boolean)(stored.matchByName),
                    () => row.kind !== "editor",
                  ),
                  createSource: createSourceFor(row.kind),
                  emails: emailModeFor(row.kind),
                  warnings: false,
                  holdChangedEventFields: row.kind === "editor",
                },
              ).pipe(
                Effect.catchTag("InvalidEventFields", (refusal) =>
                  refuseUnlessMoved(weddingId, baseRevision, refusal),
                ),
              );

              const previewedDigest = Option.getOrUndefined(
                Schema.decodeUnknownOption(Schema.String)(stored.emailAttestationDigest),
              );
              if (plan.emailAttestationDigest !== previewedDigest) {
                yield* Effect.logWarning(
                  "change refused: attested addresses changed since preview",
                );
                metricGuestEmailBlocked("attestation_stale");
                set.status = 409;
                return { error: "State changed — re-preview" };
              }

              if (
                emailsNeedingAttestation(plan) > 0 &&
                emailAttestation !== ORGANISER_EMAIL_ATTESTATION.version
              ) {
                yield* Effect.logWarning("change refused: email attestation missing");
                metricGuestEmailBlocked("attestation_required");
                set.status = 422;
                return {
                  error: "Confirm the guests agreed to be emailed — re-open the preview",
                  reason: "email_attestation_required",
                };
              }

              const clears =
                removalsToConfirm(row.kind, desired, plan, scope) ??
                (row.kind === "import" && confirmClears !== undefined
                  ? { events: 0, households: 0 }
                  : null);
              if (clears !== null) {
                const reason =
                  confirmClears === undefined
                    ? "missing"
                    : confirmClears.events !== clears.events ||
                        confirmClears.households !== clears.households
                      ? "changed"
                      : null;
                if (reason !== null) {
                  yield* refuseUnlessMoved(
                    weddingId,
                    baseRevision,
                    new RemovalsUnconfirmed({ reason, kind: row.kind, removals: clears }),
                  );
                }
              }

              const claim = yield* claimChanges(weddingId, baseRevision);

              const linked = plan.linkedTasks ?? [];
              const chosen = new Set(removeLinkedTasks ?? []);
              const linkedRemoved = linked.filter((t) => chosen.has(t.id)).length;
              const linkedCounts =
                linked.length > 0
                  ? sql`json_set(${imports.summary}, '$.linkedTasksKept', ${linked.length - linkedRemoved}, '$.linkedTasksRemoved', ${linkedRemoved})`
                  : imports.summary;
              const touchesSchedule =
                plan.eventCreates.length + plan.eventUpdates.length + plan.eventRemoves.length > 0;

              const summary = yield* underClaim(
                claim,
                Effect.gen(function* () {
                  const before = yield* captureBeforeImage(
                    changeId,
                    weddingId,
                    scope,
                    row.uploadedAt,
                  );
                  return yield* applyImport(
                    changeId,
                    plan,
                    weddingId,
                    [
                      commitClaimStatement(dbService, claim, { id: changeId, status: "preview" }),
                      dbService
                        .update(imports)
                        .set({
                          status: "applied",
                          appliedAt: Temporal.Now.instant().epochMilliseconds,
                          beforeEventsR2Key: before.eventsKey,
                          beforeGuestsR2Key: before.guestsKey,
                          summary: linkedCounts,
                        })
                        .where(and(eq(imports.id, changeId), eq(imports.status, "preview"))),
                    ],
                    {
                      removeLinkedTasks,
                      emailStamp: { osnProfileId, version: ORGANISER_EMAIL_ATTESTATION.version },
                    },
                  );
                }),
                (e) =>
                  e._tag === "R2Error" ||
                  e._tag === "CapacityExceeded" ||
                  e._tag === "PreviewExpired",
              ).pipe(
                Effect.tapError((e) =>
                  e._tag === "ImportError" && touchesSchedule
                    ? signals.tasksChanged(weddingId, request)
                    : Effect.void,
                ),
              );
              if (touchesSchedule) yield* signals.tasksChanged(weddingId, request);

              const prune = pruneBeforeImages(weddingId, r2 as DeletableBucket | undefined).pipe(
                Effect.provideService(DbService, db),
              );
              yield* Effect.promise(() => afterWrite(request, prune));

              return {
                summary,
                revision: committedRevision(claim),
                createdEventIds: plan.eventCreates.map((event) => event.id),
              };
            }).pipe(
              Effect.provideService(DbService, db),
              Effect.provideService(R2Service, r2 as R2Bucket),
              Effect.catchTag("SchemaError", () =>
                Effect.sync(() => {
                  set.status = 400;
                  return { error: "Missing or invalid fields" };
                }),
              ),
              Effect.catchTags(catchParseErrors(set)),
              Effect.catchTag("AnswersMissing", (e) =>
                Effect.gen(function* () {
                  yield* Effect.logWarning("change refused: a guest question is not answered", {
                    unanswered: e.unanswered,
                  });
                  set.status = 422;
                  return {
                    error: "Say who each guest is — re-open the preview",
                    reason: "answers_missing" as const,
                  };
                }),
              ),
              Effect.catchTag("RemovalsUnconfirmed", (e) =>
                Effect.gen(function* () {
                  const attributes = {
                    changeKind: e.kind,
                    clearsEvents: e.removals.events > 0,
                    clearsHouseholds: e.removals.households > 0,
                  };
                  if (e.reason === "missing") {
                    yield* Effect.logWarning("change refused: clear not confirmed", attributes);
                    set.status = 400;
                    return { error: UNCONFIRMED_REMOVALS[e.kind], reason: "unconfirmed_clear" };
                  }
                  yield* Effect.logWarning(
                    "change refused: the removals it confirms are not the ones it makes",
                    attributes,
                  );
                  set.status = 409;
                  return { error: "State changed — re-preview" };
                }),
              ),
              Effect.catchTag("MovedSinceRead", (e) =>
                Effect.sync(() => {
                  set.status = 409;
                  return {
                    error: "State changed — re-preview",
                    reason: "head_moved" as const,
                    baseRevision: e.baseRevision,
                    currentRevision: e.currentRevision,
                  };
                }),
              ),
              Effect.catchTag("InvalidEventFields", (e) =>
                Effect.gen(function* () {
                  yield* Effect.logWarning("change refused: an event field fails its rule", {
                    changeKind: "editor",
                    fields: e.fields.join(","),
                  });
                  set.status = 400;
                  return { error: eventFieldsRefusal(e.fields) };
                }),
              ),
              Effect.catchTag("StaleDesiredState", (e) =>
                Effect.gen(function* () {
                  yield* Effect.logWarning("change refused: stale desired state", {
                    changeKind: "editor",
                    unresolved: e.unresolved,
                  });
                  return staleDraft(set);
                }),
              ),
              Effect.catchTag("R2Error", () =>
                Effect.sync(() => {
                  set.status = 500;
                  return { error: "Storage error" };
                }),
              ),
              Effect.catchTag("PreviewExpired", () =>
                Effect.gen(function* () {
                  yield* Effect.logWarning("change refused: preview expired before its store");
                  return previewExpired(set);
                }),
              ),
              Effect.catchTag("ChangeConflict", (e) =>
                Effect.gen(function* () {
                  yield* Effect.logWarning("change refused: the wedding is held or moved", {
                    conflict: e.reason,
                  });
                  return claimRefused(set, e, "State changed — re-preview");
                }),
              ),
              Effect.catchTag("ImportError", (e) =>
                Effect.gen(function* () {
                  if (e.capacity) {
                    yield* Effect.logWarning(
                      "change refused: no room under the guest cap while writing",
                    );
                    return { ...paymentRequired(set, e.capacity), reason: "head_moved" as const };
                  }
                  yield* Effect.logError("change apply failed");
                  set.status = 500;
                  return { error: "Apply failed" };
                }),
              ),
              Effect.catchTag("CapacityExceeded", (e) =>
                Effect.sync(() => paymentRequired(set, e)),
              ),
            ),
          );
        })
        .post("/revert", manual(limits.revert), async ({ request, weddingId, set }) => {
          if (!weddingId) {
            set.status = 500;
            return { error: "Internal error" };
          }

          const raw = await readBoundedJson(request, MAX_REVERT_BYTES);
          if (raw === null) {
            set.status = 413;
            return PAYLOAD_TOO_LARGE;
          }

          return runCire(
            Effect.gen(function* () {
              const { changeId } = yield* Schema.decodeUnknownEffect(RevertBody)(raw.value);
              const summary = yield* revertImport(changeId, weddingId).pipe(
                Effect.tapError((e) =>
                  e._tag === "ImportError" ? signals.tasksChanged(weddingId, request) : Effect.void,
                ),
              );
              if (summary.eventsCreated + summary.eventsUpdated + summary.eventsRemoved > 0) {
                yield* signals.tasksChanged(weddingId, request);
              }
              return { summary };
            }).pipe(
              Effect.provideService(DbService, db),
              Effect.provideService(R2Service, r2 as R2Bucket),
              Effect.catchTag("SchemaError", () =>
                Effect.sync(() => {
                  set.status = 400;
                  return { error: "Missing or invalid fields" };
                }),
              ),
              Effect.catchTag("ChangeNotFound", () =>
                Effect.sync(() => {
                  set.status = 404;
                  return { error: "Change not found" };
                }),
              ),
              Effect.catchTag("RestorePointGone", () =>
                Effect.gen(function* () {
                  yield* Effect.logWarning("revert refused: the restore point is gone");
                  set.status = 409;
                  return {
                    error: "This change can no longer be reverted: its restore point is gone",
                    reason: "restore_point_gone" as const,
                  };
                }),
              ),
              Effect.catchTag("ChangeNotApplied", () =>
                Effect.sync(() => {
                  set.status = 409;
                  return { error: "Change is not applied" };
                }),
              ),
              Effect.catchTag("R2Error", () =>
                Effect.sync(() => {
                  set.status = 500;
                  return { error: "Storage error" };
                }),
              ),
              Effect.catchTag("ChangeConflict", (e) =>
                Effect.gen(function* () {
                  yield* Effect.logWarning("revert refused: the wedding is held or moved", {
                    conflict: e.reason,
                  });
                  return claimRefused(
                    set,
                    e,
                    "Something changed while reverting — reload the history and try again",
                  );
                }),
              ),
              Effect.catchTag("RevertParseError", () =>
                Effect.sync(() => {
                  set.status = 500;
                  return { error: "Stored CSV failed to re-parse" };
                }),
              ),
              Effect.catchTag("ImportError", (e) =>
                Effect.gen(function* () {
                  if (e.capacity) {
                    yield* Effect.logWarning(
                      "revert refused: no room under the guest cap while writing",
                    );
                    return paymentRequired(set, e.capacity);
                  }
                  yield* Effect.logError("change revert failed");
                  set.status = 500;
                  return { error: "Revert failed" };
                }),
              ),
              Effect.catchTag("CapacityExceeded", (e) =>
                Effect.sync(() => paymentRequired(set, e)),
              ),
            ),
          );
        })
        .get("/list", async ({ weddingId, query, set }) => {
          if (!weddingId) {
            set.status = 500;
            return { error: "Internal error" };
          }

          const limitParam = query.limit;
          const parsedLimit = limitParam ? Number.parseInt(limitParam, 10) : NaN;
          const limit = Number.isFinite(parsedLimit) ? Math.min(100, Math.max(1, parsedLimit)) : 50;

          const cursorParam = query.cursor;
          const cursor = cursorParam ? Number.parseInt(cursorParam, 10) : NaN;
          const hasCursor = Number.isFinite(cursor);

          const scope = eq(imports.weddingId, weddingId);
          const rows = await db
            .select()
            .from(imports)
            .where(hasCursor ? and(scope, lt(imports.uploadedAt, cursor)) : scope)
            .orderBy(desc(imports.uploadedAt))
            .limit(limit + 1)
            .all();

          const page = rows.slice(0, limit);
          const nextCursor =
            rows.length > limit ? (page[page.length - 1]?.uploadedAt ?? null) : null;

          return {
            imports: page.map((r) => {
              const summary: unknown = (() => {
                try {
                  return JSON.parse(r.summary);
                } catch {
                  return {};
                }
              })();
              return {
                id: r.id,
                uploadedAt: r.uploadedAt,
                format: r.format,
                status: r.status,
                kind: r.kind,
                appliedAt: r.appliedAt,
                revertedAt: r.revertedAt,
                revertable: Boolean(r.beforeEventsR2Key && r.beforeGuestsR2Key),
                scope: revertScopeOf(summary),
                summary,
              };
            }),
            nextCursor,
          };
        }),
    );
