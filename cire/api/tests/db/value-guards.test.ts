import { Database } from "bun:sqlite";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { families, guests, tasks, weddingHosts, weddings } from "@cire/db";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { getTableConfig, type SQLiteColumn, type SQLiteTable } from "drizzle-orm/sqlite-core";
import { Effect } from "effect";

import { listMigrations, migrationStatements } from "../../../../scripts/migration-files";
import { createD1Db, DbService, type Db } from "../../src/db";
import { taskTemplatesService } from "../../src/services/task-templates";
import { tasksService } from "../../src/services/tasks";
import { weddingSettingsService } from "../../src/services/wedding-settings";
import { chainRunning, MIGRATIONS_DIR } from "../test-helpers/live-migrations";
import { Miniflare } from "../test-helpers/miniflare";

const GUARDS = "wedding_guest_task_value_sets";
const MF_TIMEOUT_MS = 60_000;
const WEDDING = "wed_guards";
const HOUSEHOLD = "fam_guards";
const ODD = "later";

type Value = string | number | null;
type Row = Record<string, Value>;

interface Store {
  readonly db: Db;
  readonly run: (statement: string, ...values: Value[]) => Promise<unknown>;
  readonly all: (statement: string, ...values: Value[]) => Promise<Row[]>;
}

const NEW_ROW: ReadonlyMap<SQLiteTable, (id: string) => Row> = new Map<
  SQLiteTable,
  (id: string) => Row
>([
  [weddings, (id) => ({ slug: id, display_name: "W", created_at: 1, updated_at: 1 })],
  [
    weddingHosts,
    (id) => ({
      wedding_id: WEDDING,
      osn_profile_id: id,
      added_by_osn_profile_id: "usr_a",
      role: "editor",
      created_at: 1,
    }),
  ],
  [
    families,
    (id) => ({
      wedding_id: WEDDING,
      public_id: id,
      family_name: "F",
      created_at: 1,
      updated_at: 1,
    }),
  ],
  [guests, () => ({ family_id: HOUSEHOLD, first_name: "G", created_at: 1, updated_at: 1 })],
  [tasks, () => ({ wedding_id: WEDDING, title: "T", timeframe_bucket: "6m", created_at: 1 })],
]);

interface Guarded {
  readonly name: string;
  readonly table: SQLiteTable;
  readonly tableName: string;
  readonly column: SQLiteColumn;
  readonly values: readonly string[];
  readonly newRowValues: readonly string[];
  readonly refusal: string;
  readonly unguarded: string;
}

function guarded(
  table: SQLiteTable,
  column: SQLiteColumn,
  unguarded: SQLiteColumn,
  refusal: string,
  updateOnly: readonly string[] = [],
): Guarded {
  const tableName = getTableConfig(table).name;
  const name = `${tableName}.${column.name}`;
  if (column.enumValues === undefined) throw new Error(`${name} declares no values`);
  return {
    name,
    table,
    tableName,
    column,
    values: column.enumValues,
    newRowValues: column.enumValues.filter((value) => !updateOnly.includes(value)),
    refusal,
    unguarded: unguarded.name,
  };
}

const TIER = "wedding tier or its source is not a known value";
const SEAT = "seat role or run sheet scope is not a known value";
const GUEST = "guest or email source is not a known value";

const ADDED: readonly Guarded[] = [
  guarded(weddings, weddings.tier, weddings.displayName, TIER),
  guarded(weddings, weddings.tierSource, weddings.displayName, TIER),
  guarded(weddingHosts, weddingHosts.role, weddingHosts.addedByOsnProfileId, SEAT, ["host"]),
  guarded(weddingHosts, weddingHosts.runSheetScope, weddingHosts.addedByOsnProfileId, SEAT),
  guarded(families, families.source, families.familyName, "household source is not a known value"),
  guarded(guests, guests.source, guests.firstName, GUEST),
  guarded(guests, guests.emailSource, guests.firstName, GUEST),
  guarded(tasks, tasks.dueSource, tasks.title, "task due date source is not a known value"),
];

const COLUMNS: readonly Guarded[] = [
  ...ADDED,
  guarded(tasks, tasks.status, tasks.title, "task status is not a known value"),
];

const guardOf = (column: SQLiteColumn): Guarded =>
  COLUMNS.find((guard) => guard.column === column)!;

const insert = (store: Store, table: SQLiteTable, id: string, over: Row = {}) => {
  const row: Row = { id, ...NEW_ROW.get(table)!(id), ...over };
  const columns = Object.keys(row);
  return store.run(
    `INSERT INTO ${getTableConfig(table).name} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
    ...Object.values(row),
  );
};

const update = (store: Store, { tableName }: Guarded, id: string, set: Row) =>
  store.run(
    `UPDATE ${tableName} SET ${Object.keys(set)
      .map((column) => `${column} = ?`)
      .join(", ")} WHERE id = ?`,
    ...Object.values(set),
    id,
  );

const read = async (store: Store, { tableName }: Guarded, id: string) =>
  (await store.all(`SELECT * FROM ${tableName} WHERE id = ?`, id))[0];

const refusalOf = (write: Promise<unknown>): Promise<string> =>
  write.then(
    () => "accepted",
    (error: unknown) => String(error),
  );

const idOf = (what: string, { name }: Guarded) => `${what}_${name}`;

async function apply(store: Store, path: string): Promise<void> {
  for (const statement of migrationStatements(readFileSync(path, "utf8"))) {
    // oxlint-disable-next-line no-await-in-loop -- statements run in order
    await store.run(statement);
  }
}

async function seedParents(store: Store): Promise<void> {
  await insert(store, weddings, WEDDING);
  await insert(store, families, HOUSEHOLD);
}

function newRows(openStore: () => Promise<Store>) {
  describe("on the live chain", () => {
    let store: Store;

    beforeAll(async () => {
      store = await openStore();
      for (const file of listMigrations(MIGRATIONS_DIR)) {
        // oxlint-disable-next-line no-await-in-loop -- migrations run in order
        await apply(store, join(MIGRATIONS_DIR, file));
      }
      await seedParents(store);
    }, MF_TIMEOUT_MS);

    describe.each([...COLUMNS])("$name", (guard) => {
      const column = guard.column.name;

      it("takes every value of its set, on an insert and on an update", async () => {
        for (const value of guard.newRowValues) {
          const id = `${idOf("known", guard)}_${value}`;
          // oxlint-disable-next-line no-await-in-loop -- one value at a time
          await insert(store, guard.table, id, { [column]: value });
          // oxlint-disable-next-line no-await-in-loop -- one value at a time
          expect((await read(store, guard, id))?.[column]).toBe(value);
        }
        const moved = idOf("moved", guard);
        await insert(store, guard.table, moved);
        for (const value of guard.values) {
          // oxlint-disable-next-line no-await-in-loop -- one value at a time
          await update(store, guard, moved, { [column]: value });
          // oxlint-disable-next-line no-await-in-loop -- one value at a time
          expect((await read(store, guard, moved))?.[column]).toBe(value);
        }
      });

      const capitals = guard.newRowValues[0]!.toUpperCase();
      it.each([ODD, "platinum", "", capitals])("refuses %p on an insert", async (value) => {
        const id = idOf("refused", guard);
        expect(await refusalOf(insert(store, guard.table, id, { [column]: value }))).toContain(
          guard.refusal,
        );
        expect(await read(store, guard, id)).toBeFalsy();
      });

      it("refuses another value on an update, and leaves the row as it was", async () => {
        const id = idOf("held", guard);
        await insert(store, guard.table, id, { [column]: guard.newRowValues[0]! });
        const row = await read(store, guard, id);
        expect(
          await refusalOf(
            update(store, guard, id, { [column]: ODD, [guard.unguarded]: "changed" }),
          ),
        ).toContain(guard.refusal);
        expect(await read(store, guard, id)).toEqual(row!);
      });

      it("leaves NULL to the column's own constraint", async () => {
        const id = idOf("null", guard);
        const added = await refusalOf(insert(store, guard.table, id, { [column]: null }));
        const row = idOf("nulled", guard);
        await insert(store, guard.table, row, { [column]: guard.newRowValues[0]! });
        const cleared = await refusalOf(update(store, guard, row, { [column]: null }));
        for (const answer of [added, cleared]) {
          if (guard.column.notNull) expect(answer).toContain("NOT NULL constraint failed");
          else expect(answer).toBe("accepted");
        }
      });

      it("is held to the schema's values and no others, less any a new row may not take", async () => {
        const triggers = await store.all(
          "SELECT sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = ?",
          guard.tableName,
        );
        const lists = (event: "INSERT" | "UPDATE") =>
          triggers
            .map(({ sql }) => String(sql))
            .filter((sql) => sql.includes(` BEFORE ${event} `))
            .flatMap((sql) =>
              Array.from(
                sql.matchAll(new RegExp(`NEW\\.\`${column}\` NOT IN \\(([^)]*)\\)`, "g")),
                ([, list]) =>
                  list!
                    .split(",")
                    .map((value) => value.trim().replaceAll("'", ""))
                    .toSorted(),
              ),
            );
        expect(lists("INSERT")).toEqual([guard.newRowValues.toSorted()]);
        expect(lists("UPDATE")).toEqual([guard.values.toSorted()]);
      });
    });

    it("wants a new seat to name its role, one of owner, editor, viewer and helper", async () => {
      const seat = store.run(
        "INSERT INTO wedding_hosts (id, wedding_id, osn_profile_id, added_by_osn_profile_id, created_at) VALUES ('seat_unnamed', ?, 'usr_unnamed', 'usr_a', 1)",
        WEDDING,
      );
      expect(await refusalOf(seat)).toContain(SEAT);
      expect(await refusalOf(insert(store, weddingHosts, "seat_host", { role: "host" }))).toContain(
        SEAT,
      );
      expect(
        await store.all("SELECT id FROM wedding_hosts WHERE id IN ('seat_unnamed', 'seat_host')"),
      ).toEqual([]);
    });

    it("lets a task be made, finished and reopened, and a starter task's date be set by hand", async () => {
      const run = <A, E>(effect: Effect.Effect<A, E, DbService>) =>
        Effect.runPromise(effect.pipe(Effect.provideService(DbService, store.db)));
      const weddingId = "wed_flow";
      await insert(store, weddings, weddingId);
      await run(weddingSettingsService.update(weddingId, { weddingMonth: "2099-06" }, "usr_a"));

      const { id: taskId } = await run(
        tasksService.create({
          weddingId,
          title: "Book venue",
          timeframeBucket: "12m",
          notes: null,
          dueAt: null,
        }),
      );
      const done = await run(tasksService.update({ weddingId, taskId, patch: { status: "done" } }));
      expect(done).toMatchObject({ status: "done", completedAt: expect.any(Number) });
      const reopened = await run(
        tasksService.update({ weddingId, taskId, patch: { status: "open" } }),
      );
      expect(reopened).toMatchObject({ status: "open", completedAt: null });

      await run(
        taskTemplatesService.apply({ weddingId, templateId: "starter", keys: ["agree-budget"] }),
      );
      const starter = () =>
        store.db
          .select({ id: tasks.id, dueAt: tasks.dueAt, dueSource: tasks.dueSource })
          .from(tasks)
          .where(and(eq(tasks.weddingId, weddingId), eq(tasks.templateItem, "agree-budget")))
          .all();
      const [seeded] = await starter();
      expect(seeded).toMatchObject({ dueAt: "2098-06-01", dueSource: "template" });
      await run(
        tasksService.update({ weddingId, taskId: seeded!.id, patch: { dueAt: "2098-07-15" } }),
      );
      expect(await starter()).toEqual([
        { id: seeded!.id, dueAt: "2098-07-15", dueSource: "manual" },
      ]);
    });
  });
}

function rowsFromBefore(openStore: () => Promise<Store>) {
  describe("on rows from before them", () => {
    let store: Store;
    const before = new Map<string, Row | undefined>();
    const after = new Map<string, Row | undefined>();

    const snapshot = async (into: Map<string, Row | undefined>) => {
      for (const guard of ADDED) {
        // oxlint-disable-next-line no-await-in-loop -- one row at a time
        into.set(guard.name, await read(store, guard, idOf("odd", guard)));
      }
    };

    beforeAll(async () => {
      store = await openStore();
      const { chain, path: guards } = chainRunning(GUARDS);
      for (const path of chain) {
        if (path === guards) {
          // oxlint-disable-next-line no-await-in-loop -- rows go in between two migrations
          await seedParents(store);
          for (const guard of ADDED) {
            // oxlint-disable-next-line no-await-in-loop -- one row at a time
            await insert(store, guard.table, idOf("odd", guard), { [guard.column.name]: ODD });
          }
          // oxlint-disable-next-line no-await-in-loop -- rows go in between two migrations
          await insert(store, weddingHosts, "seat_host", { role: "host" });
          // oxlint-disable-next-line no-await-in-loop -- read between two migrations
          await snapshot(before);
        }
        // oxlint-disable-next-line no-await-in-loop -- migrations run in order
        await apply(store, path);
        // oxlint-disable-next-line no-await-in-loop -- read between two migrations
        if (path === guards) await snapshot(after);
      }
    }, MF_TIMEOUT_MS);

    describe.each([...ADDED])("a row that held another $name before the guard", (guard) => {
      const column = guard.column.name;
      const id = idOf("odd", guard);

      it("is kept as it was, and can be edited until its value moves into the set", async () => {
        expect(after.get(guard.name)).toEqual(before.get(guard.name)!);
        expect(after.get(guard.name)?.[column]).toBe(ODD);

        await update(store, guard, id, { [guard.unguarded]: "edited" });
        await update(store, guard, id, { [column]: ODD, [guard.unguarded]: "edited again" });
        for (const other of ADDED.filter((g) => g.table === guard.table && g !== guard)) {
          // oxlint-disable-next-line no-await-in-loop -- one column at a time
          await update(store, guard, id, { [other.column.name]: other.values[1]! });
          expect(
            // oxlint-disable-next-line no-await-in-loop -- one column at a time
            await refusalOf(update(store, guard, id, { [other.column.name]: ODD })),
          ).toContain(guard.refusal);
        }
        expect(await read(store, guard, id)).toMatchObject({
          [column]: ODD,
          [guard.unguarded]: "edited again",
        });

        expect(await refusalOf(update(store, guard, id, { [column]: "sooner" }))).toContain(
          guard.refusal,
        );
        await update(store, guard, id, { [column]: guard.newRowValues[0]! });
        expect(await refusalOf(update(store, guard, id, { [column]: ODD }))).toContain(
          guard.refusal,
        );
        expect((await read(store, guard, id))?.[column]).toBe(guard.newRowValues[0]!);
      });
    });

    it("a seat stored as `host` can be edited in its other columns, and keeps its role", async () => {
      const seat = guardOf(weddingHosts.role);
      await update(store, seat, "seat_host", { run_sheet_scope: "full", role: "host" });
      await update(store, seat, "seat_host", { added_by_osn_profile_id: "usr_b" });
      expect(await read(store, seat, "seat_host")).toMatchObject({
        role: "host",
        run_sheet_scope: "full",
        added_by_osn_profile_id: "usr_b",
      });
    });
  });
}

describe("value guards, on bun:sqlite", () => {
  const open = async (): Promise<Store> => {
    const client = new Database(":memory:");
    client.exec("PRAGMA foreign_keys = ON;");
    return {
      db: drizzle({ client }),
      run: async (statement, ...values) => client.query(statement).run(...values),
      all: async (statement, ...values) => client.query<Row, Value[]>(statement).all(...values),
    };
  };
  newRows(open);
  rowsFromBefore(open);
});

describe.skipIf(process.env.CIRE_D1_TIER !== "1")("value guards, on a local D1", () => {
  let mf: Miniflare;

  beforeAll(() => {
    mf = new Miniflare({
      modules: true,
      script: "export default { fetch() { return new Response('ok'); } };",
      d1Databases: { LIVE: "live", BEFORE: "before" },
    });
  });

  afterAll(() => mf.dispose(), MF_TIMEOUT_MS);

  const open = (binding: "LIVE" | "BEFORE") => async (): Promise<Store> => {
    const d1 = (await mf.getD1Database(binding)) as unknown as D1Database;
    const bind = (statement: string, values: Value[]) => d1.prepare(statement).bind(...values);
    return {
      db: createD1Db(d1),
      run: (statement, ...values) => bind(statement, values).run(),
      all: async (statement, ...values) => (await bind(statement, values).all<Row>()).results,
    };
  };
  newRows(open("LIVE"));
  rowsFromBefore(open("BEFORE"));
});
