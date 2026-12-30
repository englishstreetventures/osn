import type { DeletionRecordStore } from "@shared/db-utils/deletion-records";
import type { RateLimiterBackend } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { epochMillisecondsToIso } from "@shared/temporal/iso";
import { Effect, Schema } from "effect";
import { Elysia } from "elysia";
import type { HTTPHeaders } from "elysia";

import { DbService } from "../db";
import type { Db } from "../db";
import { EffectDbService, type EffectD1Db } from "../db/effect-handle";
import { csvAttachment, exportDefect } from "../lib/csv-attachment";
import { recordAfterWrite, runToTheEnd } from "../lib/deletion-records";
import { osnAuth } from "../middleware/osn-auth";
import type { OsnAuthOptions } from "../middleware/osn-auth";
import { rateLimitMiddleware, rateLimitMiddlewareByUser } from "../middleware/rate-limit";
import { weddingEditor } from "../middleware/wedding-editor";
import { weddingMember } from "../middleware/wedding-member";
import { weddingOwner } from "../middleware/wedding-owner";
import { runCire } from "../observability";
import { CreateWeddingBody, MarkSharedBody, RemintBody } from "../schemas/wedding";
import { cateringExportService } from "../services/catering-export";
import { CHANGE_REVISION_HEADER } from "../services/changes";
import { claimService } from "../services/claim";
import type { CodeStyle } from "../services/family-code";
import { familyDeactivateService } from "../services/family-deactivate";
import { giftExportService } from "../services/gift-export";
import { hostCodeService } from "../services/host-code";
import { markSharedService } from "../services/mark-shared";
import type { OsnProfileDisplayResolver } from "../services/osn-bridge";
import { planningExportService } from "../services/planning-export";
import { regenerateCodeService } from "../services/regenerate-code";
import { remintCodesService } from "../services/remint-codes";
import { retentionService } from "../services/retention";
import { rsvpAnswersViewService } from "../services/rsvp-answers-view";
import { rsvpExportService, toCsv } from "../services/rsvp-export";
import { seatingExportService } from "../services/seating-export";
import { downloadFidelity, stateExportService } from "../services/state-export";
import { tableExportService } from "../services/table-export";
import { legacyEntitlementKeys, tierService } from "../services/tiers";
import { weddingsService } from "../services/weddings";
import { claimRefused } from "./organiser-changes";

const manualParse = { parse: () => ({}) };

const onEffectDb = <A>(
  effectDb: EffectD1Db | undefined,
  read: Effect.Effect<A, never, EffectDbService>,
): Effect.Effect<A> =>
  effectDb === undefined
    ? Effect.die(new Error("organiser export: no EffectDbService was provided"))
    : read.pipe(Effect.provideService(EffectDbService, effectDb));

const rosterDefect = (set: { status?: number | string }, read: string, weddingId: string) =>
  Effect.gen(function* () {
    yield* Effect.logError("organiser roster read failed", { read, weddingId });
    set.status = 500;
    return { error: "Internal error" };
  });

const noStore = (set: { headers: HTTPHeaders }) => {
  set.headers["cache-control"] = "no-store";
};

/**
 * Wedding-scoped organiser routes, mounted under /api/organiser. osnAuth()
 * gates every route in this instance (osnProfileId resolved on every request).
 *
 * The per-wedding subtree splits by authorisation level (roles matrix,
 * platform-plan §3.5):
 *  - DASHBOARD READS (`/guests`, `/events`) use `weddingMember()` — owner OR
 *    any co-host (editor AND viewer). Co-hosts get the read dashboard, nothing
 *    destructive. The CSV exports (owners only) + `/rsvps` view are in a
 *    sibling instance (`createOrganiserExportRoutes`) behind a per-user
 *    limiter.
 *  - CODE MANAGEMENT (family deactivate/reactivate here, and
 *    `regenerate-code` in {@link createOrganiserRegenerateCodeRoute}) uses
 *    `weddingOwner()` — claim codes are the guest credential, so cutting one
 *    off or rotating it is owner-only.
 */
export const createOrganiserWeddingsRoutes = (db: Db, osnAuthOptions: OsnAuthOptions) =>
  new Elysia({ prefix: "/api/organiser" })
    .use(osnAuth(osnAuthOptions))
    .get("/weddings", ({ osnProfileId, set }) => {
      if (!osnProfileId) {
        set.status = 401;
        return { error: "unauthorised" };
      }
      return runCire(
        Effect.gen(function* () {
          const list = yield* weddingsService.listForMember(osnProfileId);
          const [premium, undated] = yield* Effect.all(
            [
              tierService.premiumTemplateHolders(list.weddings.map((w) => w.id)),
              retentionService.undatedEventNames(
                list.weddings
                  .filter((w) => w.guestDataBound?.reason === "unreadable-date")
                  .map((w) => w.id),
              ),
            ],
            { concurrency: "unbounded" },
          );
          for (const w of list.weddings) {
            w.entitlements = legacyEntitlementKeys(w.tier, premium.has(w.id));
            const named = undated.get(w.id);
            if (w.guestDataBound && named) {
              w.guestDataBound = {
                ...w.guestDataBound,
                events: named.names,
                eventCount: named.count,
              };
            }
          }
          return {
            weddings: list.weddings,
            deleted: list.deleted.map((w) => ({
              id: w.id,
              slug: w.slug,
              displayName: w.displayName,
              deletedAt: epochMillisecondsToIso(w.deletedAt.epochMilliseconds),
              restoreUntil: epochMillisecondsToIso(w.restoreUntil.epochMilliseconds),
            })),
          };
        }).pipe(
          Effect.provideService(DbService, db),
          Effect.catchDefect(() =>
            Effect.sync(() => {
              set.status = 500;
              return { error: "Internal error" };
            }),
          ),
        ),
      );
    })
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingMember(db, { changeRev: true }))
        .get("/guests", ({ weddingId, set }) => {
          if (!weddingId) {
            set.status = 500;
            return { error: "Internal error" };
          }
          noStore(set);
          return runCire(
            claimService.getAllGuests(weddingId).pipe(
              Effect.provideService(DbService, db),
              Effect.catchDefect(() => rosterDefect(set, "guests", weddingId)),
            ),
          );
        })
        .get("/households", ({ weddingId, set }) => {
          if (!weddingId) {
            set.status = 500;
            return { error: "Internal error" };
          }
          noStore(set);
          return runCire(
            claimService.getAllHouseholds(weddingId).pipe(
              Effect.provideService(DbService, db),
              Effect.catchDefect(() => rosterDefect(set, "households", weddingId)),
            ),
          );
        })
        .get("/events", ({ weddingId, weddingSlug, weddingChangeRev, set }) => {
          if (!weddingId || !weddingSlug || weddingChangeRev === undefined) {
            set.status = 500;
            return { error: "Internal error" };
          }
          noStore(set);
          set.headers[CHANGE_REVISION_HEADER] = weddingChangeRev;
          return runCire(
            claimService.listEvents(weddingId, weddingSlug).pipe(
              Effect.provideService(DbService, db),
              Effect.catchDefect(() =>
                Effect.sync(() => {
                  set.status = 500;
                  return { error: "Internal error" };
                }),
              ),
            ),
          );
        }),
    )
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingOwner(db))
        .post("/families/:familyId/deactivate", ({ weddingId, params, set }) => {
          if (!weddingId) {
            set.status = 500;
            return { error: "Internal error" };
          }
          return runCire(
            familyDeactivateService.setDeactivated(weddingId, params.familyId, true).pipe(
              Effect.provideService(DbService, db),
              Effect.map((r) => ({ familyId: r.familyId, deactivatedAt: r.deactivatedAt })),
              Effect.catchTags({
                FamilyNotInWedding: () =>
                  Effect.sync(() => {
                    set.status = 404;
                    return { error: "family_not_found" };
                  }),
                DeactivateWriteError: () =>
                  Effect.sync(() => {
                    set.status = 500;
                    return { error: "Could not deactivate family" };
                  }),
              }),
              Effect.catchDefect(() =>
                Effect.sync(() => {
                  set.status = 500;
                  return { error: "Internal error" };
                }),
              ),
            ),
          );
        })
        .post("/families/:familyId/reactivate", ({ weddingId, params, set }) => {
          if (!weddingId) {
            set.status = 500;
            return { error: "Internal error" };
          }
          return runCire(
            familyDeactivateService.setDeactivated(weddingId, params.familyId, false).pipe(
              Effect.provideService(DbService, db),
              Effect.map((r) => ({ familyId: r.familyId, deactivatedAt: r.deactivatedAt })),
              Effect.catchTags({
                FamilyNotInWedding: () =>
                  Effect.sync(() => {
                    set.status = 404;
                    return { error: "family_not_found" };
                  }),
                DeactivateWriteError: () =>
                  Effect.sync(() => {
                    set.status = 500;
                    return { error: "Could not reactivate family" };
                  }),
              }),
              Effect.catchDefect(() =>
                Effect.sync(() => {
                  set.status = 500;
                  return { error: "Internal error" };
                }),
              ),
            ),
          );
        }),
    );

/**
 * One household's new code, split into its own instance behind a limiter keyed
 * on the caller's profile, between sign-in and the owner gate: each new code
 * writes one record outside the database, in `deletionRecords`, so that a
 * restore of the database does not bring the old code back. The record is
 * written once the code is, or once the code kept for a household a change has
 * deleted is ended, and also when either write failed, since it may have
 * landed; the answer stands whether or not the record can be written.
 */
export const createOrganiserRegenerateCodeRoute = (
  db: Db,
  osnAuthOptions: OsnAuthOptions,
  limiter: RateLimiterBackend,
  deletionRecords?: DeletionRecordStore,
) =>
  new Elysia({ prefix: "/api/organiser" })
    .use(osnAuth(osnAuthOptions))
    .use(rateLimitMiddlewareByUser(limiter))
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingOwner(db))
        .post("/families/:familyId/regenerate-code", ({ weddingId, params, request, set }) => {
          if (!weddingId) {
            set.status = 500;
            return { error: "Internal error" };
          }
          const { familyId } = params;
          const recordChange = ({ changedAt }: { readonly changedAt: number }, failed = false) =>
            Effect.promise(() =>
              recordAfterWrite(
                deletionRecords,
                { v: 1, kind: "household_code_replaced", at: changedAt, weddingId, familyId },
                request,
                { failed },
              ),
            );
          return runToTheEnd(
            request,
            regenerateCodeService.regenerate(weddingId, familyId).pipe(
              Effect.provideService(DbService, db),
              Effect.tap((code) => recordChange(code)),
              Effect.tapError((error) =>
                error._tag === "RegenerateWriteError"
                  ? recordChange(error, true)
                  : error._tag === "FamilyNotInWedding" && error.changedAt !== undefined
                    ? recordChange({ changedAt: error.changedAt })
                    : Effect.void,
              ),
              Effect.map((r) => ({ familyId: r.familyId, publicId: r.publicId })),
              Effect.catchTags({
                FamilyNotInWedding: () =>
                  Effect.sync(() => {
                    set.status = 404;
                    return { error: "family_not_found" };
                  }),
                CodeReplaced: () =>
                  Effect.sync(() => {
                    set.status = 409;
                    return { error: "code_changed" };
                  }),
                RegenerateWriteError: () =>
                  Effect.sync(() => {
                    set.status = 500;
                    return { error: "Could not regenerate code" };
                  }),
              }),
              Effect.catchDefect(() =>
                Effect.sync(() => {
                  set.status = 500;
                  return { error: "Internal error" };
                }),
              ),
            ),
          );
        }),
    );

/**
 * The wedding's downloads and the dashboard's RSVP view, split into their own
 * instance so per-user rate limiters gate these reads and not the dashboard's
 * `/guests` + `/events` reads above. A caller can trigger these reads in a loop
 * and burn D1 read quota / Worker CPU on the Free tier, so each group answers
 * to a per-user cap: the downloads and `/module-rows` to the export limiter
 * (`limiter`, 10 a minute by default), `/rsvps` to its own read limiter
 * (`rsvpsReadLimiter`, 60 a minute by default). Same sibling-instance pattern
 * as the preview + remint routes.
 *
 * Two gates. Every CSV download here is `weddingOwner()`: a file leaves the
 * portal and goes wherever its holder sends it, so taking the wedding's data
 * away is an owner's call, and editors and viewers read it on screen instead.
 * The one file every reader may take is the run sheet's
 * (`routes/run-sheet.ts`). The row counts behind the budget, checklist, gift
 * and seating downloads (`/module-rows`) sit with them. The dashboard's RSVP
 * view (`/rsvps`) is a screen read, so it stays `weddingMember()`, and it
 * answers to a per-user read limiter of its own (`rsvpsReadLimiter`), not the
 * export one: the portal reads it again while the host watches replies arrive,
 * and that must not spend their downloads.
 *
 * The gift-log download is not here: it has an instance of its own
 * ({@link createOrganiserGiftExportRoutes}), where a tighter limiter answers
 * before this group's shared one. Its row count stays in `/module-rows`.
 *
 * The per-user limiter keys on `osnProfileId` (not the client IP): the caller
 * is already authenticated and wedding-scoped, so keying on their identity
 * rather than their edge IP is both more accurate (one person per bucket) and
 * consistent with the per-user limiters of sibling services.
 */
export const createOrganiserExportRoutes = (
  db: Db,
  osnAuthOptions: OsnAuthOptions,
  limiter: RateLimiterBackend,
  rsvpsReadLimiter: RateLimiterBackend,
  effectDb: EffectD1Db | undefined,
  resolveDisplays?: OsnProfileDisplayResolver,
) =>
  new Elysia({ prefix: "/api/organiser" })
    .use(osnAuth(osnAuthOptions))
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingOwner(db))
        .use(rateLimitMiddlewareByUser(limiter))
        .get("/rsvps.csv", ({ weddingId, weddingSlug, set }) => {
          if (!weddingId) {
            set.status = 500;
            return { error: "Internal error" };
          }
          return runCire(
            Effect.gen(function* () {
              const data = yield* onEffectDb(effectDb, rsvpExportService.build(weddingId));
              return csvAttachment(toCsv(data), `cire-rsvps-${weddingSlug ?? weddingId}.csv`);
            }).pipe(Effect.catchDefect(() => exportDefect(set, "rsvps.csv", weddingId))),
          );
        })
        .get("/guests.csv", ({ weddingId, weddingSlug, set }) => {
          if (!weddingId) {
            set.status = 500;
            return { error: "Internal error" };
          }
          return runCire(
            Effect.gen(function* () {
              const csv = yield* onEffectDb(effectDb, tableExportService.guestsCsv(weddingId));
              return csvAttachment(csv, `cire-guests-${weddingSlug ?? weddingId}.csv`);
            }).pipe(Effect.catchDefect(() => exportDefect(set, "guests.csv", weddingId))),
          );
        })
        .get("/events.csv", ({ weddingId, weddingSlug, set }) => {
          if (!weddingId) {
            set.status = 500;
            return { error: "Internal error" };
          }
          return runCire(
            Effect.gen(function* () {
              const csv = yield* onEffectDb(effectDb, tableExportService.eventsCsv(weddingId));
              return csvAttachment(csv, `cire-events-${weddingSlug ?? weddingId}.csv`);
            }).pipe(Effect.catchDefect(() => exportDefect(set, "events.csv", weddingId))),
          );
        })
        .get("/budget.csv", ({ weddingId, weddingSlug, set }) => {
          if (!weddingId) {
            set.status = 500;
            return { error: "Internal error" };
          }
          return runCire(
            Effect.gen(function* () {
              const csv = yield* planningExportService.budgetCsv(weddingId);
              return csvAttachment(csv, `cire-budget-${weddingSlug ?? weddingId}.csv`);
            }).pipe(
              Effect.provideService(DbService, db),
              Effect.catchDefect(() => exportDefect(set, "budget.csv", weddingId)),
            ),
          );
        })
        .get("/tasks.csv", ({ weddingId, weddingSlug, set }) => {
          if (!weddingId) {
            set.status = 500;
            return { error: "Internal error" };
          }
          return runCire(
            Effect.gen(function* () {
              const csv = yield* planningExportService.tasksCsv(weddingId, resolveDisplays);
              return csvAttachment(csv, `cire-tasks-${weddingSlug ?? weddingId}.csv`);
            }).pipe(
              Effect.provideService(DbService, db),
              Effect.catchDefect(() => exportDefect(set, "tasks.csv", weddingId)),
            ),
          );
        })
        .get("/seating.csv", ({ weddingId, weddingSlug, query, set }) => {
          if (!weddingId) {
            set.status = 500;
            return { error: "Internal error" };
          }
          return runCire(
            Effect.gen(function* () {
              const allPlans = query["plans"] === "all";
              const csv = yield* onEffectDb(
                effectDb,
                allPlans
                  ? seatingExportService.allPlansCsv(weddingId)
                  : seatingExportService.seatingCsv(weddingId),
              );
              const stem = allPlans ? "seating-plans" : "seating";
              return csvAttachment(csv, `cire-${stem}-${weddingSlug ?? weddingId}.csv`);
            }).pipe(Effect.catchDefect(() => exportDefect(set, "seating.csv", weddingId))),
          );
        })
        .get("/rsvp-answers.csv", ({ weddingId, weddingSlug, set }) => {
          if (!weddingId) {
            set.status = 500;
            return { error: "Internal error" };
          }
          return runCire(
            Effect.gen(function* () {
              const { csv } = yield* onEffectDb(
                effectDb,
                rsvpAnswersViewService.answersCsv(weddingId),
              );
              return csvAttachment(csv, `cire-rsvp-answers-${weddingSlug ?? weddingId}.csv`);
            }).pipe(Effect.catchDefect(() => exportDefect(set, "rsvp-answers.csv", weddingId))),
          );
        })
        .get("/catering.csv", ({ weddingId, weddingSlug, set }) => {
          if (!weddingId) {
            set.status = 500;
            return { error: "Internal error" };
          }
          return runCire(
            Effect.gen(function* () {
              const { csv } = yield* onEffectDb(
                effectDb,
                cateringExportService.cateringCsv(weddingId),
              );
              return csvAttachment(csv, `cire-catering-${weddingSlug ?? weddingId}.csv`);
            }).pipe(Effect.catchDefect(() => exportDefect(set, "catering.csv", weddingId))),
          );
        })
        .get("/catering-totals.csv", ({ weddingId, weddingSlug, set }) => {
          if (!weddingId) {
            set.status = 500;
            return { error: "Internal error" };
          }
          return runCire(
            Effect.gen(function* () {
              const csv = yield* onEffectDb(effectDb, cateringExportService.totalsCsv(weddingId));
              return csvAttachment(csv, `cire-catering-totals-${weddingSlug ?? weddingId}.csv`);
            }).pipe(Effect.catchDefect(() => exportDefect(set, "catering-totals.csv", weddingId))),
          );
        })
        .get("/module-rows", ({ weddingId, set }) => {
          if (!weddingId) {
            set.status = 500;
            return { error: "Internal error" };
          }
          noStore(set);
          return runCire(
            planningExportService.moduleRows(weddingId).pipe(
              Effect.provideService(DbService, db),
              Effect.catchDefect(() =>
                Effect.gen(function* () {
                  yield* Effect.logError("module rows read failed", { weddingId });
                  set.status = 500;
                  return { error: "Internal error" };
                }),
              ),
            ),
          );
        })
        .get("/export/events.csv", ({ weddingId, weddingSlug, query, set }) => {
          if (!weddingId) {
            set.status = 500;
            return { error: "Internal error" };
          }
          const fidelity = downloadFidelity(query.fidelity);
          return runCire(
            Effect.gen(function* () {
              const csv = yield* stateExportService.downloadEventsCsv(weddingId, fidelity);
              return csvAttachment(csv, `cire-export-events-${weddingSlug ?? weddingId}.csv`);
            }).pipe(
              Effect.provideService(DbService, db),
              Effect.catchDefect(() => exportDefect(set, "export/events.csv", weddingId)),
            ),
          );
        })
        .get("/export/guests.csv", ({ weddingId, weddingSlug, query, set }) => {
          if (!weddingId) {
            set.status = 500;
            return { error: "Internal error" };
          }
          const fidelity = downloadFidelity(query.fidelity);
          return runCire(
            Effect.gen(function* () {
              const csv = yield* stateExportService.downloadGuestsCsv(weddingId, fidelity);
              return csvAttachment(csv, `cire-export-guests-${weddingSlug ?? weddingId}.csv`);
            }).pipe(
              Effect.provideService(DbService, db),
              Effect.catchDefect(() => exportDefect(set, "export/guests.csv", weddingId)),
            ),
          );
        }),
    )
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingMember(db))
        .use(rateLimitMiddlewareByUser(rsvpsReadLimiter))
        .get("/rsvps", ({ weddingId, set }) => {
          if (!weddingId) {
            set.status = 500;
            return { error: "Internal error" };
          }
          return runCire(
            Effect.gen(function* () {
              const view = yield* onEffectDb(effectDb, rsvpExportService.buildView(weddingId));
              set.headers["cache-control"] = "no-store";
              return view;
            }).pipe(Effect.catchDefect(() => exportDefect(set, "rsvps", weddingId))),
          );
        }),
    );

/**
 * The gift-log CSV export, in an instance of its own so it answers to a
 * tighter per-user limiter of its own as well as the shared export one above.
 * It is the heaviest export — the read runs to `MAX_GIFT_EXPORT_ROWS` + 1 rows
 * and the whole file is serialised close to the Worker's CPU ceiling.
 *
 * The gift limiter answers first, so a gift download it refuses spends nothing
 * from the shared allowance; one it admits spends one of each. An owner's
 * exports therefore stay within the shared limit in all, and at most the gift
 * limit of them are gift downloads. Same gates in the same order as the other
 * owner's downloads: `osnAuth()`, then `weddingOwner()`, then the per-user limiters,
 * both keyed on `osnProfileId`.
 */
export const createOrganiserGiftExportRoutes = (
  db: Db,
  osnAuthOptions: OsnAuthOptions,
  giftLimiter: RateLimiterBackend,
  exportLimiter: RateLimiterBackend,
  effectDb: EffectD1Db | undefined,
) =>
  new Elysia({ prefix: "/api/organiser" })
    .use(osnAuth(osnAuthOptions))
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingOwner(db))
        .use(rateLimitMiddlewareByUser(giftLimiter))
        .use(rateLimitMiddlewareByUser(exportLimiter))
        .get("/gifts.csv", ({ weddingId, weddingSlug, set }) => {
          if (!weddingId) {
            set.status = 500;
            return { error: "Internal error" };
          }
          return runCire(
            Effect.gen(function* () {
              const csv = yield* onEffectDb(effectDb, giftExportService.giftsCsv(weddingId));
              return csvAttachment(csv, `cire-gifts-${weddingSlug ?? weddingId}.csv`);
            }).pipe(Effect.catchDefect(() => exportDefect(set, "gifts.csv", weddingId))),
          );
        }),
    );

/**
 * Create a new wedding owned by the caller, split into its own instance so the
 * per-IP rate limiter gates only this mutating insert and not the
 * `GET /weddings` list above. The limiter answers before osnAuth(), so a
 * refused request costs no session lookup or token verify. osnAuth() supplies
 * the owner — the body carries only the display name (slug + id are
 * server-generated). Same sibling-instance pattern as the preview +
 * account-link POSTs.
 */
export const createOrganiserWeddingCreateRoute = (
  db: Db,
  osnAuthOptions: OsnAuthOptions,
  limiter: RateLimiterBackend,
) =>
  new Elysia({ prefix: "/api/organiser" })
    .use(rateLimitMiddleware(limiter))
    .use(osnAuth(osnAuthOptions))
    .post("/weddings", manualParse, async ({ osnProfileId, request, set }) => {
      if (!osnProfileId) {
        set.status = 401;
        return { error: "unauthorised" };
      }

      const raw: unknown = await request.json().catch(() => null);

      return runCire(
        Effect.gen(function* () {
          const body = yield* Schema.decodeUnknownEffect(CreateWeddingBody)(raw);
          const wedding = yield* weddingsService.createForOwner(
            osnProfileId,
            body.displayName,
            body.codeStyle,
          );
          set.status = 201;
          return { wedding };
        }).pipe(
          Effect.provideService(DbService, db),
          Effect.catchTag("SchemaError", () =>
            Effect.sync(() => {
              set.status = 400;
              return { error: "Missing or invalid fields" };
            }),
          ),
          Effect.catchTag("WeddingCreateError", () =>
            Effect.sync(() => {
              set.status = 500;
              return { error: "Could not create wedding" };
            }),
          ),
          Effect.catchDefect(() =>
            Effect.sync(() => {
              set.status = 500;
              return { error: "Internal error" };
            }),
          ),
        ),
      );
    });

/**
 * Host preview-code provisioning, split into its own instance so the per-IP
 * rate limiter gates only this mutating route (the find-or-create + event-relink
 * amplifier) and not the dashboard's read endpoints above. Gated
 * osnAuth + weddingMember (any role): previewing the invite is the read
 * experience — it's the only way a co-host, including a read-only viewer, sees
 * the invite as a guest would — and the minted code is the wedding's synthetic
 * host-preview family (idempotent find-or-create, blocked from submitting
 * RSVPs), not a guest credential, so the owner-only code-management rule
 * doesn't apply. The organiser dashboard opens the guest invite with
 * `?code=<publicId>` so the host sees every event. The limiter answers before
 * osnAuth() and the member gate, so a refused request costs no session lookup,
 * token verify or gate query.
 */
export const createOrganiserPreviewRoutes = (
  db: Db,
  osnAuthOptions: OsnAuthOptions,
  limiter: RateLimiterBackend,
) =>
  new Elysia({ prefix: "/api/organiser" })
    .use(rateLimitMiddleware(limiter))
    .use(osnAuth(osnAuthOptions))
    .group("/weddings/:weddingId", (group) =>
      group.use(weddingMember(db)).post("/preview-code", ({ weddingId, weddingSlug, set }) => {
        if (!weddingId || !weddingSlug) {
          set.status = 500;
          return { error: "Internal error" };
        }
        return runCire(
          hostCodeService.ensureForWedding(weddingId, weddingSlug).pipe(
            Effect.provideService(DbService, db),
            Effect.catchTag("HostCodeError", () =>
              Effect.sync(() => {
                set.status = 500;
                return { error: "Internal error" };
              }),
            ),
            Effect.catchDefect(() =>
              Effect.sync(() => {
                set.status = 500;
                return { error: "Internal error" };
              }),
            ),
          ),
        );
      }),
    );

/**
 * Bulk claim-code re-mint onto a new style + per-family "mark shared" (the
 * Copy-message button), split into their own instance behind a per-IP limiter
 * so the destructive bulk-write + the high-frequency mark-shared writes don't
 * sit behind (or gate) the dashboard reads. Same sibling-instance pattern as
 * the preview + create routes.
 *
 * Two gates. Re-minting rotates every guest's credential, so it is
 * `weddingOwner()`. Marking a code shared is bookkeeping for whoever copied the
 * message — it records that a code went out, and changes no credential — so
 * it is `weddingEditor()`: an editor who sends the invites gets them counted.
 *
 * One limiter, mounted ahead of osnAuth() and both gates, so a refused request
 * costs no session lookup, token verify or gate query.
 *
 * A re-mint leaves one record for the wedding outside the database, in
 * `deletionRecords`, as one household's new code does
 * ({@link createOrganiserRegenerateCodeRoute}). One that failed may have
 * replaced some codes, so it leaves one too, which names no style.
 */
export const createOrganiserRemintRoutes = (
  db: Db,
  osnAuthOptions: OsnAuthOptions,
  limiter: RateLimiterBackend,
  deletionRecords?: DeletionRecordStore,
) =>
  new Elysia({ prefix: "/api/organiser" })
    .use(rateLimitMiddleware(limiter))
    .use(osnAuth(osnAuthOptions))
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingOwner(db))
        .post("/remint", manualParse, async ({ weddingId, request, set }) => {
          if (!weddingId) {
            set.status = 500;
            return { error: "Internal error" };
          }
          const raw: unknown = await request.json().catch(() => null);
          const recordChange = (changedAt: number, codeStyle: CodeStyle | null) =>
            Effect.promise(() =>
              recordAfterWrite(
                deletionRecords,
                {
                  v: 1,
                  kind: "household_codes_reminted",
                  at: changedAt,
                  weddingId,
                  codeStyle,
                  doneAt: Math.max(Temporal.Now.instant().epochMilliseconds, changedAt),
                },
                request,
              ),
            );
          return runToTheEnd(
            request,
            Effect.gen(function* () {
              const body = yield* Schema.decodeUnknownEffect(RemintBody)(raw);
              return yield* remintCodesService.remint(weddingId, body.codeStyle);
            }).pipe(
              Effect.provideService(DbService, db),
              Effect.tap((r) => recordChange(r.changedAt, r.codeStyle)),
              Effect.tapError((error) =>
                error._tag === "RemintWriteError" && error.changedAt !== undefined
                  ? recordChange(error.changedAt, null)
                  : Effect.void,
              ),
              Effect.map((r) => ({ codeStyle: r.codeStyle, reminted: r.reminted })),
              Effect.catchTag("SchemaError", () =>
                Effect.sync(() => {
                  set.status = 400;
                  return { error: "Missing or invalid fields" };
                }),
              ),
              Effect.catchTag("WeddingNotFound", () =>
                Effect.sync(() => {
                  set.status = 404;
                  return { error: "wedding_not_found" };
                }),
              ),
              Effect.catchTag("ChangeConflict", (e) =>
                Effect.gen(function* () {
                  yield* Effect.logWarning("re-mint refused: a change is being saved");
                  return claimRefused(set, e, "State changed — try again");
                }),
              ),
              Effect.catchTag("RemintWriteError", () =>
                Effect.sync(() => {
                  set.status = 500;
                  return { error: "Could not re-mint codes" };
                }),
              ),
              Effect.catchDefect(() =>
                Effect.sync(() => {
                  set.status = 500;
                  return { error: "Internal error" };
                }),
              ),
            ),
          );
        }),
    )
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingEditor(db))
        .post(
          "/families/:familyId/mark-shared",
          manualParse,
          async ({ weddingId, params, request, set }) => {
            if (!weddingId) {
              set.status = 500;
              return { error: "Internal error" };
            }
            const raw: unknown = await request.json().catch(() => null);
            return runCire(
              Schema.decodeUnknownEffect(MarkSharedBody)(raw).pipe(
                Effect.flatMap(({ publicId }) =>
                  markSharedService.markShared(weddingId, params.familyId, publicId),
                ),
                Effect.provideService(DbService, db),
                Effect.map((r) => ({ familyId: r.familyId, codeSharedAt: r.codeSharedAt })),
                Effect.catchTag("SchemaError", () =>
                  Effect.sync(() => {
                    set.status = 400;
                    return { error: "Missing or invalid fields" };
                  }),
                ),
                Effect.catchTag("CodeReplaced", () =>
                  Effect.sync(() => {
                    set.status = 409;
                    return { error: "code_changed" };
                  }),
                ),
                Effect.catchTag("FamilyNotInWedding", () =>
                  Effect.sync(() => {
                    set.status = 404;
                    return { error: "family_not_found" };
                  }),
                ),
                Effect.catchTag("MarkSharedWriteError", () =>
                  Effect.sync(() => {
                    set.status = 500;
                    return { error: "Could not mark shared" };
                  }),
                ),
                Effect.catchDefect(() =>
                  Effect.sync(() => {
                    set.status = 500;
                    return { error: "Internal error" };
                  }),
                ),
              ),
            );
          },
        ),
    );
