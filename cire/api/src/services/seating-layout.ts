import { seatingFeatures, seatingPlans, seatingTables } from "@cire/db";
import { jsonEachIn } from "@shared/db-utils";
import { Temporal } from "@shared/temporal";
import { and, count, eq, exists, inArray, type SQL, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { Data, Effect } from "effect";

import { bound, commitBatchResults, type Db, DbService, dbQuery, outerColumn } from "../db";
import {
  metricSeatingFeatureWrite,
  metricSeatingLayoutWrite,
  metricSeatingWriteRefused,
} from "../metrics";
import type { CreateFeatureBody, LayoutBody } from "../schemas/seating";
import { MAX_FEATURES_PER_PLAN } from "../schemas/seating";
import {
  featureColumns,
  keyPath,
  type SeatingFeatureDto,
  SeatingChanged,
  SeatingPlanNotFound,
  SeatingTableNotFound,
} from "./seating";
import {
  BUDGET_ROW_COST,
  chargeLanded,
  chargeLayout,
  chargeOutcome,
  chargeResult,
  clearEarlierDays,
  INDEXED_ROW_COST,
  layoutCharge,
  type SeatingLayoutBudget,
} from "./seating-budget";

/** No such room feature at this wedding, or in this plan of it. 404-class. */
export class SeatingFeatureNotFound extends Data.TaggedError("SeatingFeatureNotFound") {}
/** The plan already holds {@link MAX_FEATURES_PER_PLAN} features. 409-class. */
export class SeatingFeatureLimit extends Data.TaggedError("SeatingFeatureLimit") {}

type Room = { ratio: string; widthCm: number | null; lengthCm: number | null };

const roomIs = (room: Room) =>
  sql`seat_lay_plan.room_ratio = ${room.ratio} AND seat_lay_plan.room_width_cm IS ${room.widthCm} AND seat_lay_plan.room_length_cm IS ${room.lengthCm}`;

const memberOf = (column: SQL, field: string) => sql`${keyPath(column)} || ${`.${field}`}`;

const tableAt = (at: "" | "w") =>
  sql.raw(
    `seat_lay_tab.x_cm IS json_extract(lay_t.value, '$.${at}x') AND seat_lay_tab.y_cm IS json_extract(lay_t.value, '$.${at}y') AND seat_lay_tab.rotation = json_extract(lay_t.value, '$.${at}r')`,
  );

const featureAt = (at: "" | "w") =>
  sql.raw(
    ["x_cm", "y_cm", "rotation", "width_cm", "length_cm"]
      .map(
        (column, i) =>
          `seat_lay_feat.${column} = json_extract(lay_f.value, '$.${at}${"xyrwl"[i]}')`,
      )
      .join(" AND "),
  );

interface LayoutScope {
  weddingId: string;
  planId: string;
  tables: string;
  features: string;
}

const planHere = (scope: LayoutScope, also: SQL = sql``) =>
  sql`EXISTS (SELECT 1 FROM ${seatingPlans} AS seat_lay_plan WHERE seat_lay_plan.id = ${scope.planId} AND seat_lay_plan.wedding_id = ${scope.weddingId}${also})`;

const tableMissing = (scope: LayoutScope, at: SQL = sql``) =>
  sql`EXISTS (SELECT 1 FROM json_each(${scope.tables}) AS lay_t WHERE NOT EXISTS (SELECT 1 FROM ${seatingTables} AS seat_lay_tab WHERE seat_lay_tab.id = lay_t.key AND seat_lay_tab.plan_id = ${scope.planId} AND seat_lay_tab.wedding_id = ${scope.weddingId}${at}))`;

const featureMissing = (scope: LayoutScope, at: SQL = sql``) =>
  sql`EXISTS (SELECT 1 FROM json_each(${scope.features}) AS lay_f WHERE NOT EXISTS (SELECT 1 FROM ${seatingFeatures} AS seat_lay_feat WHERE seat_lay_feat.id = lay_f.key AND seat_lay_feat.plan_id = ${scope.planId} AND seat_lay_feat.wedding_id = ${scope.weddingId}${at}))`;

function layoutGuard(scope: LayoutScope, room?: { target: Room; was: Room }): SQL {
  const roomHolds = room ? sql` AND ((${roomIs(room.was)}) OR (${roomIs(room.target)}))` : sql``;
  return sql`(${planHere(scope, roomHolds)} AND NOT ${tableMissing(scope, sql` AND ((${tableAt("w")}) OR (${tableAt("")}))`)} AND NOT ${featureMissing(scope, sql` AND ((${featureAt("w")}) OR (${featureAt("")}))`)})`;
}

const featureOfWedding = (db: Db, input: { weddingId: string; featureId: string }) => {
  const feature = alias(seatingFeatures, "seat_feat_here");
  return exists(
    db
      .select({ one: sql`1` })
      .from(feature)
      .where(and(eq(feature.id, input.featureId), eq(feature.weddingId, input.weddingId))),
  );
};

export const seatingLayoutService = {
  /**
   * Move the room, tables and features of one plan in one batch, all or
   * nothing. The batch's charge against the wedding's daily layout budget
   * checks that every row it names is at its `was` or already at its target,
   * and each write runs only where that charge landed; rows already at their
   * target are left alone, so a repeat of a write that landed answers as a
   * success and writes nothing, though it is charged.
   */
  saveLayout(
    input: { weddingId: string; planId: string } & LayoutBody,
  ): Effect.Effect<
    void,
    | SeatingPlanNotFound
    | SeatingTableNotFound
    | SeatingFeatureNotFound
    | SeatingChanged
    | SeatingLayoutBudget,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const { weddingId, planId } = input;
      const tables = JSON.stringify(
        Object.fromEntries(
          input.tables.map((t) => [
            t.id,
            { x: t.xCm, y: t.yCm, r: t.rotation, wx: t.was.xCm, wy: t.was.yCm, wr: t.was.rotation },
          ]),
        ),
      );
      const features = JSON.stringify(
        Object.fromEntries(
          input.features.map((f) => [
            f.id,
            {
              x: f.xCm,
              y: f.yCm,
              r: f.rotation,
              w: f.widthCm,
              l: f.lengthCm,
              wx: f.was.xCm,
              wy: f.was.yCm,
              wr: f.was.rotation,
              ww: f.was.widthCm,
              wl: f.was.lengthCm,
            },
          ]),
        ),
      );
      const room = input.room
        ? {
            target: {
              ratio: input.room.ratio,
              widthCm: input.room.widthCm,
              lengthCm: input.room.lengthCm,
            },
            was: input.room.was,
          }
        : undefined;
      const scope = { weddingId, planId, tables, features };
      const charge = layoutCharge(weddingId);
      const landed = chargeLanded(db, charge);
      const cost = (room ? 1 : 0) + input.tables.length + input.features.length + BUDGET_ROW_COST;
      const now = Temporal.Now.instant();

      const tablePath = (field: string) =>
        sql`json_extract(${tables}, ${memberOf(outerColumn(seatingTables.id), field)})`;
      const featurePath = (field: string) =>
        sql`json_extract(${features}, ${memberOf(outerColumn(seatingFeatures.id), field)})`;
      const [tx, ty, tr] = [tablePath("x"), tablePath("y"), tablePath("r")];
      const [fx, fy, fr, fw, fl] = ["x", "y", "r", "w", "l"].map(featurePath) as [
        SQL,
        SQL,
        SQL,
        SQL,
        SQL,
      ];

      const writes = [
        ...(room
          ? [
              db
                .update(seatingPlans)
                .set({
                  roomRatio: room.target.ratio,
                  roomWidthCm: room.target.widthCm,
                  roomLengthCm: room.target.lengthCm,
                  updatedAt: now,
                })
                .where(
                  and(
                    eq(seatingPlans.id, planId),
                    eq(seatingPlans.weddingId, weddingId),
                    landed,
                    sql`NOT (${outerColumn(seatingPlans.roomRatio)} = ${room.target.ratio} AND ${outerColumn(seatingPlans.roomWidthCm)} IS ${room.target.widthCm} AND ${outerColumn(seatingPlans.roomLengthCm)} IS ${room.target.lengthCm})`,
                  ),
                )
                .returning({ id: seatingPlans.id }),
            ]
          : []),
        ...(input.tables.length > 0
          ? [
              db
                .update(seatingTables)
                .set({ xCm: tx, yCm: ty, rotation: tr, updatedAt: now })
                .where(
                  and(
                    eq(seatingTables.planId, planId),
                    eq(seatingTables.weddingId, weddingId),
                    inArray(seatingTables.id, jsonEachIn(input.tables.map((t) => t.id))),
                    landed,
                    sql`NOT (${outerColumn(seatingTables.xCm)} IS ${tx} AND ${outerColumn(seatingTables.yCm)} IS ${ty} AND ${outerColumn(seatingTables.rotation)} = ${tr})`,
                  ),
                )
                .returning({ id: seatingTables.id }),
            ]
          : []),
        ...(input.features.length > 0
          ? [
              db
                .update(seatingFeatures)
                .set({
                  xCm: fx,
                  yCm: fy,
                  rotation: fr,
                  widthCm: fw,
                  lengthCm: fl,
                  updatedAt: now,
                })
                .where(
                  and(
                    eq(seatingFeatures.planId, planId),
                    eq(seatingFeatures.weddingId, weddingId),
                    inArray(seatingFeatures.id, jsonEachIn(input.features.map((f) => f.id))),
                    landed,
                    sql`NOT (${outerColumn(seatingFeatures.xCm)} = ${fx} AND ${outerColumn(seatingFeatures.yCm)} = ${fy} AND ${outerColumn(seatingFeatures.rotation)} = ${fr} AND ${outerColumn(seatingFeatures.widthCm)} = ${fw} AND ${outerColumn(seatingFeatures.lengthCm)} = ${fl})`,
                  ),
                )
                .returning({ id: seatingFeatures.id }),
            ]
          : []),
      ];
      const [, charged, ...written] = (yield* dbQuery(() =>
        commitBatchResults(db, [
          clearEarlierDays(db, charge),
          chargeLayout(db, charge, {
            cost,
            outcome: chargeOutcome(
              charge,
              layoutGuard(scope, room),
              [
                [sql`NOT ${planHere(scope)}`, "plan"],
                [tableMissing(scope), "table"],
                [featureMissing(scope), "feature"],
              ],
              "changed",
            ),
          }),
          ...writes,
        ]),
      )) as [unknown, Array<{ token: string | null }>, ...Array<Array<{ id: string }>>];
      const outcome = yield* chargeResult(charge, charged);
      if (outcome === "plan") return yield* Effect.fail(new SeatingPlanNotFound());
      if (outcome === "table") return yield* Effect.fail(new SeatingTableNotFound());
      if (outcome === "feature") return yield* Effect.fail(new SeatingFeatureNotFound());
      if (outcome !== "ok") {
        metricSeatingWriteRefused("seating_changed");
        return yield* Effect.fail(new SeatingChanged());
      }
      if (room && (written[0]?.length ?? 0) > 0) metricSeatingLayoutWrite("room");
      else if (written.some((rows) => rows.length > 0)) metricSeatingLayoutWrite("move");
    }).pipe(
      Effect.withSpan("cire.seating.saveLayout", {
        attributes: { tables: input.tables.length, features: input.features.length },
      }),
    );
  },

  /** Add a room feature to a plan, while it holds fewer than
   *  {@link MAX_FEATURES_PER_PLAN} and the wedding's layout budget has room. */
  createFeature(
    input: { weddingId: string; planId: string } & CreateFeatureBody,
  ): Effect.Effect<
    SeatingFeatureDto,
    SeatingPlanNotFound | SeatingFeatureLimit | SeatingLayoutBudget,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const now = Temporal.Now.instant();
      const charge = layoutCharge(input.weddingId);
      const peers = alias(seatingFeatures, "seat_feat_peers");
      const plan = exists(
        db
          .select({ one: sql`1` })
          .from(seatingPlans)
          .where(
            and(eq(seatingPlans.id, input.planId), eq(seatingPlans.weddingId, input.weddingId)),
          ),
      );
      const room = sql`(${db
        .select({ n: count() })
        .from(peers)
        .where(eq(peers.planId, input.planId))}) < ${MAX_FEATURES_PER_PLAN}`;
      const [, charged, created] = (yield* dbQuery(() =>
        commitBatchResults(db, [
          clearEarlierDays(db, charge),
          chargeLayout(db, charge, {
            cost: INDEXED_ROW_COST + BUDGET_ROW_COST,
            outcome: chargeOutcome(charge, and(plan, room)!, [[sql`NOT ${plan}`, "plan"]], "limit"),
          }),
          db
            .insert(seatingFeatures)
            .select(
              db
                .select({
                  id: bound(`sft_${crypto.randomUUID()}`, seatingFeatures.id),
                  weddingId: seatingPlans.weddingId,
                  planId: seatingPlans.id,
                  kind: bound(input.kind, seatingFeatures.kind),
                  name: bound(input.name, seatingFeatures.name),
                  xCm: bound(input.xCm, seatingFeatures.xCm),
                  yCm: bound(input.yCm, seatingFeatures.yCm),
                  rotation: bound(input.rotation, seatingFeatures.rotation),
                  widthCm: bound(input.widthCm, seatingFeatures.widthCm),
                  lengthCm: bound(input.lengthCm, seatingFeatures.lengthCm),
                  createdAt: bound(now, seatingFeatures.createdAt),
                  updatedAt: bound(now, seatingFeatures.updatedAt),
                })
                .from(seatingPlans)
                .where(
                  and(
                    eq(seatingPlans.id, input.planId),
                    eq(seatingPlans.weddingId, input.weddingId),
                    room,
                    chargeLanded(db, charge),
                  ),
                ),
            )
            .returning(featureColumns),
        ]),
      )) as [unknown, Array<{ token: string | null }>, SeatingFeatureDto[]];
      const outcome = yield* chargeResult(charge, charged);
      if (outcome === "plan") return yield* Effect.fail(new SeatingPlanNotFound());
      if (outcome === "limit") {
        metricSeatingWriteRefused("feature_limit");
        return yield* Effect.fail(new SeatingFeatureLimit());
      }
      const feature = created[0];
      if (!feature) return yield* Effect.die(new Error("charged feature create wrote no row"));
      metricSeatingFeatureWrite("create");
      return feature;
    }).pipe(Effect.withSpan("cire.seating.createFeature"));
  },

  /** Rename a room feature of this wedding; charged to its layout budget. */
  renameFeature(input: {
    weddingId: string;
    featureId: string;
    name: string;
  }): Effect.Effect<SeatingFeatureDto, SeatingFeatureNotFound | SeatingLayoutBudget, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const charge = layoutCharge(input.weddingId);
      const ofWedding = and(
        eq(seatingFeatures.id, input.featureId),
        eq(seatingFeatures.weddingId, input.weddingId),
      );
      const [, charged, renamed] = (yield* dbQuery(() =>
        commitBatchResults(db, [
          clearEarlierDays(db, charge),
          chargeLayout(db, charge, {
            cost: 1 + BUDGET_ROW_COST,
            outcome: chargeOutcome(charge, featureOfWedding(db, input), [], "gone"),
          }),
          db
            .update(seatingFeatures)
            .set({ name: input.name, updatedAt: Temporal.Now.instant() })
            .where(and(ofWedding, chargeLanded(db, charge)))
            .returning(featureColumns),
        ]),
      )) as [unknown, Array<{ token: string | null }>, SeatingFeatureDto[]];
      const outcome = yield* chargeResult(charge, charged);
      if (outcome !== "ok") return yield* Effect.fail(new SeatingFeatureNotFound());
      const feature = renamed[0];
      if (!feature) return yield* Effect.die(new Error("charged feature rename wrote no row"));
      metricSeatingFeatureWrite("rename");
      return feature;
    }).pipe(Effect.withSpan("cire.seating.renameFeature"));
  },

  /** Delete a room feature of this wedding; charged to its layout budget. */
  removeFeature(
    weddingId: string,
    featureId: string,
  ): Effect.Effect<void, SeatingFeatureNotFound | SeatingLayoutBudget, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const charge = layoutCharge(weddingId);
      const [, charged, removed] = (yield* dbQuery(() =>
        commitBatchResults(db, [
          clearEarlierDays(db, charge),
          chargeLayout(db, charge, {
            cost: INDEXED_ROW_COST + BUDGET_ROW_COST,
            outcome: chargeOutcome(
              charge,
              featureOfWedding(db, { weddingId, featureId }),
              [],
              "gone",
            ),
          }),
          db
            .delete(seatingFeatures)
            .where(
              and(
                eq(seatingFeatures.id, featureId),
                eq(seatingFeatures.weddingId, weddingId),
                chargeLanded(db, charge),
              ),
            )
            .returning({ id: seatingFeatures.id }),
        ]),
      )) as [unknown, Array<{ token: string | null }>, Array<{ id: string }>];
      const outcome = yield* chargeResult(charge, charged);
      if (outcome !== "ok") return yield* Effect.fail(new SeatingFeatureNotFound());
      if (removed.length === 0) {
        return yield* Effect.die(new Error("charged feature delete removed no row"));
      }
      metricSeatingFeatureWrite("remove");
    }).pipe(Effect.withSpan("cire.seating.removeFeature"));
  },
};
