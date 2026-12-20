import { seatingFeatures, seatingPlans, seatingTables } from "@cire/db";
import { jsonEachIn } from "@shared/db-utils";
import { and, count, eq, inArray, type SQL, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { Data, Effect } from "effect";

import { bound, commitBatchResults, DbService, dbQuery, outerColumn } from "../db";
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

/** No such room feature at this wedding, or in this plan of it. 404-class. */
export class SeatingFeatureNotFound extends Data.TaggedError("SeatingFeatureNotFound") {}
/** The plan already holds {@link MAX_FEATURES_PER_PLAN} features. 409-class. */
export class SeatingFeatureLimit extends Data.TaggedError("SeatingFeatureLimit") {}

type Room = { ratio: string; widthCm: number | null; lengthCm: number | null };

const roomIs = (room: Room) =>
  sql`seat_lay_plan.room_ratio = ${room.ratio} AND seat_lay_plan.room_width_cm IS ${room.widthCm} AND seat_lay_plan.room_length_cm IS ${room.lengthCm}`;

const memberOf = (column: SQL, field: string) => sql`${keyPath(column)} || ${`.${field}`}`;

function layoutGuard(input: {
  weddingId: string;
  planId: string;
  room?: { target: Room; was: Room };
  tables: string;
  features: string;
}): SQL {
  const roomHolds = input.room
    ? sql` AND ((${roomIs(input.room.was)}) OR (${roomIs(input.room.target)}))`
    : sql``;
  return sql`(EXISTS (SELECT 1 FROM ${seatingPlans} AS seat_lay_plan WHERE seat_lay_plan.id = ${input.planId} AND seat_lay_plan.wedding_id = ${input.weddingId}${roomHolds}) AND NOT EXISTS (SELECT 1 FROM json_each(${input.tables}) AS lay_t WHERE NOT EXISTS (SELECT 1 FROM ${seatingTables} AS seat_lay_tab WHERE seat_lay_tab.id = lay_t.key AND seat_lay_tab.plan_id = ${input.planId} AND seat_lay_tab.wedding_id = ${input.weddingId} AND ((seat_lay_tab.x_cm IS json_extract(lay_t.value, '$.wx') AND seat_lay_tab.y_cm IS json_extract(lay_t.value, '$.wy') AND seat_lay_tab.rotation = json_extract(lay_t.value, '$.wr')) OR (seat_lay_tab.x_cm IS json_extract(lay_t.value, '$.x') AND seat_lay_tab.y_cm IS json_extract(lay_t.value, '$.y') AND seat_lay_tab.rotation = json_extract(lay_t.value, '$.r'))))) AND NOT EXISTS (SELECT 1 FROM json_each(${input.features}) AS lay_f WHERE NOT EXISTS (SELECT 1 FROM ${seatingFeatures} AS seat_lay_feat WHERE seat_lay_feat.id = lay_f.key AND seat_lay_feat.plan_id = ${input.planId} AND seat_lay_feat.wedding_id = ${input.weddingId} AND ((seat_lay_feat.x_cm = json_extract(lay_f.value, '$.wx') AND seat_lay_feat.y_cm = json_extract(lay_f.value, '$.wy') AND seat_lay_feat.rotation = json_extract(lay_f.value, '$.wr') AND seat_lay_feat.width_cm = json_extract(lay_f.value, '$.ww') AND seat_lay_feat.length_cm = json_extract(lay_f.value, '$.wl')) OR (seat_lay_feat.x_cm = json_extract(lay_f.value, '$.x') AND seat_lay_feat.y_cm = json_extract(lay_f.value, '$.y') AND seat_lay_feat.rotation = json_extract(lay_f.value, '$.r') AND seat_lay_feat.width_cm = json_extract(lay_f.value, '$.w') AND seat_lay_feat.length_cm = json_extract(lay_f.value, '$.l'))))))`;
}

export const seatingLayoutService = {
  /**
   * Move the room, tables and features of one plan in one batch, all or
   * nothing. Rows already at their target are left alone, so a repeat of a
   * write that landed answers as a success and writes nothing.
   */
  saveLayout(
    input: { weddingId: string; planId: string } & LayoutBody,
  ): Effect.Effect<
    void,
    SeatingPlanNotFound | SeatingTableNotFound | SeatingFeatureNotFound | SeatingChanged,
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
      const guard = layoutGuard({ weddingId, planId, room, tables, features });
      const now = new Date();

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

      const statements = [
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
                    guard,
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
                    guard,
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
                    guard,
                    sql`NOT (${outerColumn(seatingFeatures.xCm)} = ${fx} AND ${outerColumn(seatingFeatures.yCm)} = ${fy} AND ${outerColumn(seatingFeatures.rotation)} = ${fr} AND ${outerColumn(seatingFeatures.widthCm)} = ${fw} AND ${outerColumn(seatingFeatures.lengthCm)} = ${fl})`,
                  ),
                )
                .returning({ id: seatingFeatures.id }),
            ]
          : []),
        db
          .select({ ok: sql<number>`${guard}`.as("ok") })
          .from(seatingPlans)
          .where(and(eq(seatingPlans.id, planId), eq(seatingPlans.weddingId, weddingId))),
      ];
      const results = (yield* dbQuery(() => commitBatchResults(db, [...statements]))) as Array<
        Array<{ id?: string; ok?: number }>
      >;
      const [read] = results[results.length - 1] ?? [];
      if (read?.ok) {
        const written = results.slice(0, -1);
        if (room && (written[0]?.length ?? 0) > 0) metricSeatingLayoutWrite("room");
        else if (written.some((rows) => rows.length > 0)) metricSeatingLayoutWrite("move");
        return;
      }
      if (!read) return yield* Effect.fail(new SeatingPlanNotFound());
      const tableIds = input.tables.map((t) => t.id);
      const featureIds = input.features.map((f) => f.id);
      const [foundTables, foundFeatures] = (yield* dbQuery(() =>
        commitBatchResults(db, [
          db
            .select({ id: seatingTables.id })
            .from(seatingTables)
            .where(
              and(
                inArray(seatingTables.id, jsonEachIn(tableIds)),
                eq(seatingTables.planId, planId),
                eq(seatingTables.weddingId, weddingId),
              ),
            ),
          db
            .select({ id: seatingFeatures.id })
            .from(seatingFeatures)
            .where(
              and(
                inArray(seatingFeatures.id, jsonEachIn(featureIds)),
                eq(seatingFeatures.planId, planId),
                eq(seatingFeatures.weddingId, weddingId),
              ),
            ),
        ]),
      )) as [Array<{ id: string }>, Array<{ id: string }>];
      if (foundTables.length < tableIds.length)
        return yield* Effect.fail(new SeatingTableNotFound());
      if (foundFeatures.length < featureIds.length) {
        return yield* Effect.fail(new SeatingFeatureNotFound());
      }
      metricSeatingWriteRefused("seating_changed");
      return yield* Effect.fail(new SeatingChanged());
    }).pipe(
      Effect.withSpan("cire.seating.saveLayout", {
        attributes: { tables: input.tables.length, features: input.features.length },
      }),
    );
  },

  /** Add a room feature to a plan, while it holds fewer than
   *  {@link MAX_FEATURES_PER_PLAN}. */
  createFeature(
    input: { weddingId: string; planId: string } & CreateFeatureBody,
  ): Effect.Effect<SeatingFeatureDto, SeatingPlanNotFound | SeatingFeatureLimit, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const now = new Date();
      const peers = alias(seatingFeatures, "seat_feat_peers");
      const [created] = (yield* dbQuery(() =>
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
                  sql`${db
                    .select({ n: count() })
                    .from(peers)
                    .where(eq(peers.planId, input.planId))} < ${MAX_FEATURES_PER_PLAN}`,
                ),
              ),
          )
          .returning(featureColumns)
          .all(),
      )) as SeatingFeatureDto[];
      if (created) {
        metricSeatingFeatureWrite("create");
        return created;
      }
      const [plan] = yield* dbQuery(() =>
        db
          .select({ id: seatingPlans.id })
          .from(seatingPlans)
          .where(
            and(eq(seatingPlans.id, input.planId), eq(seatingPlans.weddingId, input.weddingId)),
          )
          .all(),
      );
      if (!plan) return yield* Effect.fail(new SeatingPlanNotFound());
      metricSeatingWriteRefused("feature_limit");
      return yield* Effect.fail(new SeatingFeatureLimit());
    }).pipe(Effect.withSpan("cire.seating.createFeature"));
  },

  renameFeature(input: {
    weddingId: string;
    featureId: string;
    name: string;
  }): Effect.Effect<SeatingFeatureDto, SeatingFeatureNotFound, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const [renamed] = (yield* dbQuery(() =>
        db
          .update(seatingFeatures)
          .set({ name: input.name, updatedAt: new Date() })
          .where(
            and(
              eq(seatingFeatures.id, input.featureId),
              eq(seatingFeatures.weddingId, input.weddingId),
            ),
          )
          .returning(featureColumns)
          .all(),
      )) as SeatingFeatureDto[];
      if (!renamed) return yield* Effect.fail(new SeatingFeatureNotFound());
      metricSeatingFeatureWrite("rename");
      return renamed;
    }).pipe(Effect.withSpan("cire.seating.renameFeature"));
  },

  removeFeature(
    weddingId: string,
    featureId: string,
  ): Effect.Effect<void, SeatingFeatureNotFound, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const [removed] = yield* dbQuery(() =>
        db
          .delete(seatingFeatures)
          .where(and(eq(seatingFeatures.id, featureId), eq(seatingFeatures.weddingId, weddingId)))
          .returning({ id: seatingFeatures.id })
          .all(),
      );
      if (!removed) return yield* Effect.fail(new SeatingFeatureNotFound());
      metricSeatingFeatureWrite("remove");
    }).pipe(Effect.withSpan("cire.seating.removeFeature"));
  },
};
