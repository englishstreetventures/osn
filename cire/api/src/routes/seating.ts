import type { RateLimiterBackend } from "@shared/rate-limit";
import { Effect, Schema } from "effect";
import { Elysia } from "elysia";

import { DbService } from "../db";
import type { Db } from "../db";
import { osnAuth } from "../middleware/osn-auth";
import type { OsnAuthOptions } from "../middleware/osn-auth";
import { rateLimitMiddlewareByUser } from "../middleware/rate-limit";
import { weddingEditor } from "../middleware/wedding-editor";
import { weddingMember } from "../middleware/wedding-member";
import { weddingTier } from "../middleware/wedding-tier";
import { runCire } from "../observability";
import {
  ChartQuery,
  CreateFeatureBody,
  CreatePlanBody,
  CreateTableBody,
  CreateTablesBody,
  LayoutBody,
  RemoveTableBody,
  RemoveTableIds,
  RemoveTableQuery,
  RemoveTablesQuery,
  RenameFeatureBody,
  RenamePlanBody,
  ReorderTablesBody,
  RestoreTableBody,
  SeatGuestBody,
  SeatsBody,
  SelectPlanBody,
  UpdateTableBody,
} from "../schemas/seating";
import { seatingService } from "../services/seating";
import { seatingLayoutService } from "../services/seating-layout";
import { seatingSeatsService } from "../services/seating-seats";

const manualParse = { parse: () => ({}) };

const removeTableBody = async (request: Request): Promise<RemoveTableBody | "none" | "invalid"> => {
  const text = await request.text().catch(() => null);
  if (text === null) return "invalid";
  if (text.trim() === "") return "none";
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return "invalid";
  }
  const decoded = Schema.decodeUnknownOption(RemoveTableBody)(parsed);
  return decoded._tag === "Some" ? decoded.value : "invalid";
};

type SetLike = { status?: number | string };

const refuse = (set: SetLike, status: number, error: string) =>
  Effect.sync(() => {
    set.status = status;
    return { error };
  });

const invalidBody = (set: SetLike) => refuse(set, 400, "Missing or invalid fields");

const budgetSpent = (set: SetLike) => refuse(set, 409, "layout_budget");

const noWedding = (set: SetLike) => {
  set.status = 500;
  return { error: "Internal error" };
};

const defect = (set: SetLike, weddingId: string, operation: string) =>
  Effect.logError("seating request failed", { weddingId, operation }).pipe(
    Effect.andThen(refuse(set, 500, "Internal error")),
  );

const createSeatingReadRoutes = (db: Db, osnAuthOptions: OsnAuthOptions) =>
  new Elysia({ prefix: "/api/organiser" })
    .use(osnAuth(osnAuthOptions))
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingMember(db))
        .use(weddingTier(db, "gold"))
        .get("/seating/events/:eventId", ({ weddingId, params, query, set }) => {
          if (!weddingId) return noWedding(set);
          set.headers["cache-control"] = "no-store";
          return runCire(
            Effect.gen(function* () {
              const { plan } = yield* Schema.decodeUnknownEffect(ChartQuery)(query);
              return yield* seatingService.chart(weddingId, params.eventId, plan);
            }).pipe(
              Effect.provideService(DbService, db),
              Effect.catchTags({
                SchemaError: () => invalidBody(set),
                SeatingEventNotFound: () => refuse(set, 404, "event_not_found"),
                SeatingPlanNotFound: () => refuse(set, 404, "plan_not_found"),
              }),
              Effect.catchDefect(() => defect(set, weddingId, "chart")),
            ),
          );
        }),
    );

const createSeatingPlanRoutes = (
  db: Db,
  osnAuthOptions: OsnAuthOptions,
  limiter: RateLimiterBackend,
) =>
  new Elysia({ prefix: "/api/organiser" })
    .use(osnAuth(osnAuthOptions))
    .use(rateLimitMiddlewareByUser(limiter))
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingEditor(db))
        .use(weddingTier(db, "gold"))
        .post(
          "/seating/events/:eventId/plans",
          manualParse,
          async ({ weddingId, params, request, set }) => {
            if (!weddingId) return noWedding(set);
            const raw: unknown = await request.json().catch(() => null);
            return runCire(
              Effect.gen(function* () {
                const body = yield* Schema.decodeUnknownEffect(CreatePlanBody)(raw);
                const plan = yield* seatingService.createPlan({
                  weddingId,
                  eventId: params.eventId,
                  name: body.name,
                  copyFrom: body.copyFrom,
                });
                return { plan };
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.catchTags({
                  SchemaError: () => invalidBody(set),
                  SeatingEventNotFound: () => refuse(set, 404, "event_not_found"),
                  SeatingPlanNotFound: () => refuse(set, 404, "plan_not_found"),
                  SeatingPlanLimit: () => refuse(set, 409, "plan_limit"),
                  SeatingCopyBudget: () => refuse(set, 409, "copy_budget"),
                }),
                Effect.catchDefect(() => defect(set, weddingId, "createPlan")),
              ),
            );
          },
        )
        .delete("/seating/plans/:planId", ({ weddingId, params, set }) => {
          if (!weddingId) return noWedding(set);
          return runCire(
            seatingService.removePlan(weddingId, params.planId).pipe(
              Effect.map(() => ({ ok: true as const })),
              Effect.provideService(DbService, db),
              Effect.catchTags({
                SeatingPlanNotFound: () => refuse(set, 404, "plan_not_found"),
                SeatingPlanSelected: () => refuse(set, 409, "plan_selected"),
              }),
              Effect.catchDefect(() => defect(set, weddingId, "removePlan")),
            ),
          );
        }),
    );

const createSeatingWriteRoutes = (db: Db, osnAuthOptions: OsnAuthOptions) =>
  new Elysia({ prefix: "/api/organiser" })
    .use(osnAuth(osnAuthOptions))
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingEditor(db))
        .use(weddingTier(db, "gold"))
        .put(
          "/seating/events/:eventId/selected-plan",
          manualParse,
          async ({ weddingId, params, request, set }) => {
            if (!weddingId) return noWedding(set);
            const raw: unknown = await request.json().catch(() => null);
            return runCire(
              Effect.gen(function* () {
                const body = yield* Schema.decodeUnknownEffect(SelectPlanBody)(raw);
                yield* seatingService.selectPlan({
                  weddingId,
                  eventId: params.eventId,
                  planId: body.planId,
                });
                return { ok: true as const };
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.catchTags({
                  SchemaError: () => invalidBody(set),
                  SeatingPlanNotFound: () => refuse(set, 404, "plan_not_found"),
                }),
                Effect.catchDefect(() => defect(set, weddingId, "selectPlan")),
              ),
            );
          },
        )
        .patch(
          "/seating/plans/:planId",
          manualParse,
          async ({ weddingId, params, request, set }) => {
            if (!weddingId) return noWedding(set);
            const raw: unknown = await request.json().catch(() => null);
            return runCire(
              Effect.gen(function* () {
                const body = yield* Schema.decodeUnknownEffect(RenamePlanBody)(raw);
                const plan = yield* seatingService.renamePlan({
                  weddingId,
                  planId: params.planId,
                  name: body.name,
                });
                return { plan };
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.catchTags({
                  SchemaError: () => invalidBody(set),
                  SeatingPlanNotFound: () => refuse(set, 404, "plan_not_found"),
                }),
                Effect.catchDefect(() => defect(set, weddingId, "renamePlan")),
              ),
            );
          },
        ),
    );

const createSeatingLayoutRoutes = (
  db: Db,
  osnAuthOptions: OsnAuthOptions,
  limiter: RateLimiterBackend,
) =>
  new Elysia({ prefix: "/api/organiser" })
    .use(osnAuth(osnAuthOptions))
    .use(rateLimitMiddlewareByUser(limiter))
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingEditor(db))
        .use(weddingTier(db, "gold"))
        .patch(
          "/seating/events/:eventId/tables/reorder",
          manualParse,
          async ({ weddingId, params, request, set }) => {
            if (!weddingId) return noWedding(set);
            const raw: unknown = await request.json().catch(() => null);
            return runCire(
              Effect.gen(function* () {
                const body = yield* Schema.decodeUnknownEffect(ReorderTablesBody)(raw);
                yield* seatingService.reorderTablesAtEvent(
                  weddingId,
                  params.eventId,
                  body.orderedIds,
                );
                return { ok: true as const };
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.catchTags({
                  SchemaError: () => invalidBody(set),
                  SeatingLayoutBudget: () => budgetSpent(set),
                }),
                Effect.catchDefect(() => defect(set, weddingId, "reorderTables")),
              ),
            );
          },
        )
        .put(
          "/seating/events/:eventId/guests/:guestId",
          manualParse,
          async ({ weddingId, params, request, set }) => {
            if (!weddingId) return noWedding(set);
            const raw: unknown = await request.json().catch(() => null);
            return runCire(
              Effect.gen(function* () {
                const body = yield* Schema.decodeUnknownEffect(SeatGuestBody)(raw);
                return yield* seatingService.seatAtEvent({
                  weddingId,
                  eventId: params.eventId,
                  guestId: params.guestId,
                  tableId: body.tableId,
                  seat: body.seat,
                });
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.catchTags({
                  SchemaError: () => invalidBody(set),
                  SeatingEventNotFound: () => refuse(set, 404, "event_not_found"),
                  SeatingTableNotFound: () => refuse(set, 404, "table_not_found"),
                  SeatingGuestNotFound: () => refuse(set, 404, "guest_not_found"),
                  SeatingHouseholdWithdrawn: () => refuse(set, 409, "household_withdrawn"),
                  SeatingTableFull: () => refuse(set, 409, "table_full"),
                  SeatingChairTaken: () => refuse(set, 409, "chair_taken"),
                  SeatingSeatOutOfRange: () => refuse(set, 409, "seat_out_of_range"),
                  SeatingLayoutBudget: () => budgetSpent(set),
                }),
                Effect.catchDefect(() => defect(set, weddingId, "seat")),
              ),
            );
          },
        )
        .patch(
          "/seating/plans/:planId/tables/reorder",
          manualParse,
          async ({ weddingId, params, request, set }) => {
            if (!weddingId) return noWedding(set);
            const raw: unknown = await request.json().catch(() => null);
            return runCire(
              Effect.gen(function* () {
                const body = yield* Schema.decodeUnknownEffect(ReorderTablesBody)(raw);
                yield* seatingService.reorderTables(weddingId, params.planId, body.orderedIds);
                return { ok: true as const };
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.catchTags({
                  SchemaError: () => invalidBody(set),
                  SeatingLayoutBudget: () => budgetSpent(set),
                }),
                Effect.catchDefect(() => defect(set, weddingId, "reorderTables")),
              ),
            );
          },
        )
        .put(
          "/seating/plans/:planId/guests/:guestId",
          manualParse,
          async ({ weddingId, params, request, set }) => {
            if (!weddingId) return noWedding(set);
            const raw: unknown = await request.json().catch(() => null);
            return runCire(
              Effect.gen(function* () {
                const body = yield* Schema.decodeUnknownEffect(SeatGuestBody)(raw);
                return yield* seatingService.seat({
                  weddingId,
                  planId: params.planId,
                  guestId: params.guestId,
                  tableId: body.tableId,
                  seat: body.seat,
                });
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.catchTags({
                  SchemaError: () => invalidBody(set),
                  SeatingPlanNotFound: () => refuse(set, 404, "plan_not_found"),
                  SeatingTableNotFound: () => refuse(set, 404, "table_not_found"),
                  SeatingGuestNotFound: () => refuse(set, 404, "guest_not_found"),
                  SeatingHouseholdWithdrawn: () => refuse(set, 409, "household_withdrawn"),
                  SeatingTableFull: () => refuse(set, 409, "table_full"),
                  SeatingChairTaken: () => refuse(set, 409, "chair_taken"),
                  SeatingSeatOutOfRange: () => refuse(set, 409, "seat_out_of_range"),
                  SeatingLayoutBudget: () => budgetSpent(set),
                }),
                Effect.catchDefect(() => defect(set, weddingId, "seat")),
              ),
            );
          },
        )
        .patch(
          "/seating/tables/:tableId",
          manualParse,
          async ({ weddingId, params, request, set }) => {
            if (!weddingId) return noWedding(set);
            const raw: unknown = await request.json().catch(() => null);
            return runCire(
              Effect.gen(function* () {
                const body = yield* Schema.decodeUnknownEffect(UpdateTableBody)(raw);
                return yield* seatingService.updateTable({
                  weddingId,
                  tableId: params.tableId,
                  name: body.name,
                  capacity: body.capacity,
                  unseat: body.unseat,
                });
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.catchTags({
                  SchemaError: () => invalidBody(set),
                  SeatingTableNotFound: () => refuse(set, 404, "table_not_found"),
                  SeatingCapacityBelowSeated: ({ wouldUnseat }) =>
                    Effect.sync(() => {
                      set.status = 409;
                      return { error: "capacity_below_seated", wouldUnseat };
                    }),
                  SeatingChanged: () => refuse(set, 409, "seating_changed"),
                  SeatingLayoutBudget: () => budgetSpent(set),
                }),
                Effect.catchDefect(() => defect(set, weddingId, "updateTable")),
              ),
            );
          },
        )
        .put(
          "/seating/plans/:planId/seats",
          manualParse,
          async ({ weddingId, params, request, set }) => {
            if (!weddingId) return noWedding(set);
            const raw: unknown = await request.json().catch(() => null);
            return runCire(
              Effect.gen(function* () {
                const body = yield* Schema.decodeUnknownEffect(SeatsBody)(raw);
                const seats = yield* seatingSeatsService.seatMany({
                  weddingId,
                  planId: params.planId,
                  seats: body.seats,
                });
                return { seats };
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.catchTags({
                  SchemaError: () => invalidBody(set),
                  SeatingPlanNotFound: () => refuse(set, 404, "plan_not_found"),
                  SeatingTableNotFound: () => refuse(set, 404, "table_not_found"),
                  SeatingGuestNotFound: () => refuse(set, 404, "guest_not_found"),
                  SeatingHouseholdWithdrawn: () => refuse(set, 409, "household_withdrawn"),
                  SeatingSeatOutOfRange: () => refuse(set, 409, "seat_out_of_range"),
                  SeatingTableFull: () => refuse(set, 409, "table_full"),
                  SeatingChairTaken: () => refuse(set, 409, "chair_taken"),
                  SeatingChanged: () => refuse(set, 409, "seating_changed"),
                  SeatingLayoutBudget: () => budgetSpent(set),
                }),
                Effect.catchDefect(() => defect(set, weddingId, "seatMany")),
              ),
            );
          },
        )
        .post(
          "/seating/events/:eventId/tables",
          manualParse,
          async ({ weddingId, params, request, set }) => {
            if (!weddingId) return noWedding(set);
            const raw: unknown = await request.json().catch(() => null);
            return runCire(
              Effect.gen(function* () {
                const body = yield* Schema.decodeUnknownEffect(CreateTableBody)(raw);
                const table = yield* seatingService.createTableAtEvent({
                  ...body,
                  weddingId,
                  eventId: params.eventId,
                });
                return { table };
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.catchTags({
                  SchemaError: () => invalidBody(set),
                  SeatingEventNotFound: () => refuse(set, 404, "event_not_found"),
                  SeatingTableLimit: () => refuse(set, 409, "table_limit"),
                  SeatingLayoutBudget: () => budgetSpent(set),
                }),
                Effect.catchDefect(() => defect(set, weddingId, "createTable")),
              ),
            );
          },
        )
        .post(
          "/seating/plans/:planId/tables",
          manualParse,
          async ({ weddingId, params, request, set }) => {
            if (!weddingId) return noWedding(set);
            const raw: unknown = await request.json().catch(() => null);
            return runCire(
              Effect.gen(function* () {
                if (typeof raw === "object" && raw !== null && "seats" in raw) {
                  const body = yield* Schema.decodeUnknownEffect(RestoreTableBody)(raw);
                  return yield* seatingService.restoreTable({
                    ...body,
                    weddingId,
                    planId: params.planId,
                  });
                }
                const body = yield* Schema.decodeUnknownEffect(CreateTableBody)(raw);
                const table = yield* seatingService.createTable({
                  ...body,
                  weddingId,
                  planId: params.planId,
                });
                return { table };
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.catchTags({
                  SchemaError: () => invalidBody(set),
                  SeatingPlanNotFound: () => refuse(set, 404, "plan_not_found"),
                  SeatingTableLimit: () => refuse(set, 409, "table_limit"),
                  SeatingLayoutBudget: () => budgetSpent(set),
                }),
                Effect.catchDefect(() => defect(set, weddingId, "createTable")),
              ),
            );
          },
        )
        .post(
          "/seating/plans/:planId/tables/bulk",
          manualParse,
          async ({ weddingId, params, request, set }) => {
            if (!weddingId) return noWedding(set);
            const raw: unknown = await request.json().catch(() => null);
            return runCire(
              Effect.gen(function* () {
                const body = yield* Schema.decodeUnknownEffect(CreateTablesBody)(raw);
                const tables = yield* seatingService.createTables({
                  weddingId,
                  planId: params.planId,
                  tables: body.tables,
                });
                return { tables };
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.catchTags({
                  SchemaError: () => invalidBody(set),
                  SeatingPlanNotFound: () => refuse(set, 404, "plan_not_found"),
                  SeatingTableLimit: () => refuse(set, 409, "table_limit"),
                  SeatingLayoutBudget: () => budgetSpent(set),
                }),
                Effect.catchDefect(() => defect(set, weddingId, "createTables")),
              ),
            );
          },
        )
        .delete("/seating/plans/:planId/tables", ({ weddingId, params, query, set }) => {
          if (!weddingId) return noWedding(set);
          return runCire(
            Effect.gen(function* () {
              const { ids } = yield* Schema.decodeUnknownEffect(RemoveTablesQuery)(query);
              const tableIds = yield* Schema.decodeUnknownEffect(RemoveTableIds)(ids.split(","));
              return yield* seatingService.removeTables({
                weddingId,
                planId: params.planId,
                tableIds,
              });
            }).pipe(
              Effect.provideService(DbService, db),
              Effect.catchTags({
                SchemaError: () => invalidBody(set),
                SeatingPlanNotFound: () => refuse(set, 404, "plan_not_found"),
                SeatingLayoutBudget: () => budgetSpent(set),
              }),
              Effect.catchDefect(() => defect(set, weddingId, "removeTables")),
            ),
          );
        })
        .delete(
          "/seating/tables/:tableId",
          manualParse,
          async ({ weddingId, params, query, request, set }) => {
            if (!weddingId) return noWedding(set);
            const body = await removeTableBody(request);
            return runCire(
              Effect.gen(function* () {
                const flags = yield* Schema.decodeUnknownEffect(RemoveTableQuery)(query);
                if (
                  body === "invalid" ||
                  (body === "none" && flags.expect === "1") ||
                  (body !== "none" && flags.ifEmpty === "1")
                ) {
                  return yield* invalidBody(set);
                }
                yield* seatingService.removeTable(weddingId, params.tableId, {
                  ifEmpty: flags.ifEmpty === "1",
                  expect: body === "none" ? undefined : body.expect,
                });
                return { ok: true as const };
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.catchTags({
                  SchemaError: () => invalidBody(set),
                  SeatingTableNotFound: () => refuse(set, 404, "table_not_found"),
                  SeatingTableNotEmpty: () => refuse(set, 409, "table_not_empty"),
                  SeatingChanged: () => refuse(set, 409, "seating_changed"),
                  SeatingLayoutBudget: () => budgetSpent(set),
                }),
                Effect.catchDefect(() => defect(set, weddingId, "removeTable")),
              ),
            );
          },
        )
        .patch(
          "/seating/plans/:planId/layout",
          manualParse,
          async ({ weddingId, params, request, set }) => {
            if (!weddingId) return noWedding(set);
            const raw: unknown = await request.json().catch(() => null);
            return runCire(
              Effect.gen(function* () {
                const body = yield* Schema.decodeUnknownEffect(LayoutBody)(raw);
                yield* seatingLayoutService.saveLayout({
                  ...body,
                  weddingId,
                  planId: params.planId,
                });
                return { ok: true as const };
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.catchTags({
                  SchemaError: () => invalidBody(set),
                  SeatingPlanNotFound: () => refuse(set, 404, "plan_not_found"),
                  SeatingTableNotFound: () => refuse(set, 404, "table_not_found"),
                  SeatingFeatureNotFound: () => refuse(set, 404, "feature_not_found"),
                  SeatingChanged: () => refuse(set, 409, "seating_changed"),
                  SeatingLayoutBudget: () => budgetSpent(set),
                }),
                Effect.catchDefect(() => defect(set, weddingId, "saveLayout")),
              ),
            );
          },
        )
        .post(
          "/seating/plans/:planId/features",
          manualParse,
          async ({ weddingId, params, request, set }) => {
            if (!weddingId) return noWedding(set);
            const raw: unknown = await request.json().catch(() => null);
            return runCire(
              Effect.gen(function* () {
                const body = yield* Schema.decodeUnknownEffect(CreateFeatureBody)(raw);
                const feature = yield* seatingLayoutService.createFeature({
                  ...body,
                  weddingId,
                  planId: params.planId,
                });
                return { feature };
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.catchTags({
                  SchemaError: () => invalidBody(set),
                  SeatingPlanNotFound: () => refuse(set, 404, "plan_not_found"),
                  SeatingFeatureLimit: () => refuse(set, 409, "feature_limit"),
                  SeatingLayoutBudget: () => budgetSpent(set),
                }),
                Effect.catchDefect(() => defect(set, weddingId, "createFeature")),
              ),
            );
          },
        )
        .patch(
          "/seating/features/:featureId",
          manualParse,
          async ({ weddingId, params, request, set }) => {
            if (!weddingId) return noWedding(set);
            const raw: unknown = await request.json().catch(() => null);
            return runCire(
              Effect.gen(function* () {
                const body = yield* Schema.decodeUnknownEffect(RenameFeatureBody)(raw);
                const feature = yield* seatingLayoutService.renameFeature({
                  ...body,
                  weddingId,
                  featureId: params.featureId,
                });
                return { feature };
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.catchTags({
                  SchemaError: () => invalidBody(set),
                  SeatingFeatureNotFound: () => refuse(set, 404, "feature_not_found"),
                  SeatingLayoutBudget: () => budgetSpent(set),
                }),
                Effect.catchDefect(() => defect(set, weddingId, "renameFeature")),
              ),
            );
          },
        )
        .delete("/seating/features/:featureId", ({ weddingId, params, set }) => {
          if (!weddingId) return noWedding(set);
          return runCire(
            seatingLayoutService.removeFeature(weddingId, params.featureId).pipe(
              Effect.map(() => ({ ok: true as const })),
              Effect.provideService(DbService, db),
              Effect.catchTags({
                SeatingFeatureNotFound: () => refuse(set, 404, "feature_not_found"),
                SeatingLayoutBudget: () => budgetSpent(set),
              }),
              Effect.catchDefect(() => defect(set, weddingId, "removeFeature")),
            ),
          );
        }),
    );

/**
 * The seating chart's module router, `/api/organiser/weddings/:weddingId/seating`.
 * Four sibling instances so the read gate (`weddingMember`), the write gate
 * (`weddingEditor`), the plan limiter and the layout limiter never apply to
 * each other's routes. The layout group holds every seating write a host
 * sends many of: layout moves, room features, table creates, edits and
 * deletes, table reorders, single seats and the seats batch
 * (`PUT …/seating/plans/:planId/seats`), each charged to the wedding's daily
 * layout budget and refused past it, 409 `layout_budget`, writing nothing. A
 * table create whose body carries `seats` puts a deleted table back with its
 * guests, and a table delete may name the seats it expects (`{ expect }`).
 * Two of its routes act on several tables:
 * `POST …/seating/plans/:planId/tables/bulk` `{ tables: [{name, capacity,
 * kind?, xCm?, yCm?, rotation?}] }` (1 to 30) makes them in order and answers
 * `{ tables }`, or 409 `table_limit` when they do not all fit; and
 * `DELETE …/seating/plans/:planId/tables?ids=<id,…>&ifEmpty=1` (1 to 30 ids)
 * deletes the empty ones and answers `{ removed, kept }`, kept being those
 * someone sits at. All sit behind the Gold tier gate, so a wedding below Gold gets 402
 * `payment_required`. The venue file, `seating.csv`, is an owner download and
 * lives with the other CSV exports (`createOrganiserExportRoutes`); it prints
 * each event's selected plan.
 */
export const createSeatingRoutes = (
  db: Db,
  osnAuthOptions: OsnAuthOptions,
  planLimiter: RateLimiterBackend,
  layoutLimiter: RateLimiterBackend,
) =>
  new Elysia()
    .use(createSeatingReadRoutes(db, osnAuthOptions))
    .use(createSeatingPlanRoutes(db, osnAuthOptions, planLimiter))
    .use(createSeatingWriteRoutes(db, osnAuthOptions))
    .use(createSeatingLayoutRoutes(db, osnAuthOptions, layoutLimiter));
