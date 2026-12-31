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
import { fileNamed, MIGRATIONS_DIR } from "../test-helpers/live-migrations";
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
  readonly refusal: string;
  readonly unguarded: string;
}

function guarded(
  table: SQLiteTable,
  column: SQLiteColumn,
  unguarded: SQLiteColumn,
  refusal: string,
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
  guarded(weddingHosts, weddingHosts.role, weddingHosts.addedByOsnProfileId, SEAT),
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

async function migrate(store: Store, seedOddRows: () => Promise<void>): Promise<void> {
  const guards = fileNamed(GUARDS);
  for (const file of listMigrations(MIGRATIONS_DIR)) {
    if (file === guards) await seedOddRows();
    for (const statement of migrationStatements(readFileSync(join(MIGRATIONS_DIR, file), "utf8"))) {
      // oxlint-disable-next-line no-await-in-loop -- migrations run in order
      await store.run(statement);
    }
  }
}

function contract(openStore: () => Promise<Store>) {
  let store: Store;
  const before = new Map<string, Row | undefined>();

  beforeAll(async () => {
    store = await openStore();
    await migrate(store, async () => {
      await insert(store, weddings, WEDDING);
      await insert(store, families, HOUSEHOLD);
      for (const guard of ADDED) {
        const id = idOf("odd", guard);
        // oxlint-disable-next-line no-await-in-loop -- one row at a time
        await insert(store, guard.table, id, { [guard.column.name]: ODD });
        // oxlint-disable-next-line no-await-in-loop -- one row at a time
        before.set(guard.name, await read(store, guard, id));
      }
    });
  }, MF_TIMEOUT_MS);

  describe.each([...COLUMNS])("$name", (guard) => {
    const column = guard.column.name;

    it("takes every value the schema declares, on an insert and on an update", async () => {
      await insert(store, guard.table, idOf("moved", guard));
      for (const value of guard.values) {
        const id = `${idOf("known", guard)}_${value}`;
        // oxlint-disable-next-line no-await-in-loop -- one value at a time
        await insert(store, guard.table, id, { [column]: value });
        // oxlint-disable-next-line no-await-in-loop -- one value at a time
        await update(store, guard, idOf("moved", guard), { [column]: value });
        // oxlint-disable-next-line no-await-in-loop -- one value at a time
        const rows = [await read(store, guard, id), await read(store, guard, idOf("moved", guard))];
        expect(rows.map((row) => row?.[column])).toEqual([value, value]);
      }
    });

    it.each([ODD, "platinum", "", "UPPER"])("refuses %p on an insert", async (given) => {
      const value = given === "UPPER" ? guard.values[0]!.toUpperCase() : given;
      const id = idOf("refused", guard);
      expect(await refusalOf(insert(store, guard.table, id, { [column]: value }))).toContain(
        guard.refusal,
      );
      expect(await read(store, guard, id)).toBeFalsy();
    });

    it("refuses another value on an update, and leaves the row as it was", async () => {
      const id = idOf("held", guard);
      await insert(store, guard.table, id, { [column]: guard.values[0]! });
      const row = await read(store, guard, id);
      expect(
        await refusalOf(update(store, guard, id, { [column]: ODD, [guard.unguarded]: "changed" })),
      ).toContain(guard.refusal);
      expect(await read(store, guard, id)).toEqual(row!);
    });

    it("leaves NULL to the column's own constraint", async () => {
      const id = idOf("null", guard);
      const added = await refusalOf(insert(store, guard.table, id, { [column]: null }));
      const row = idOf("nulled", guard);
      await insert(store, guard.table, row, { [column]: guard.values[0]! });
      const cleared = await refusalOf(update(store, guard, row, { [column]: null }));
      for (const answer of [added, cleared]) {
        if (guard.column.notNull) expect(answer).toContain("NOT NULL constraint failed");
        else expect(answer).toBe("accepted");
      }
    });

    it("is held to the schema's values and no others", async () => {
      const triggers = await store.all(
        "SELECT sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = ?",
        guard.tableName,
      );
      const lists = triggers.flatMap(({ sql }) =>
        [...String(sql).matchAll(new RegExp(`NEW\\.\`${column}\` NOT IN \\(([^)]*)\\)`, "g"))].map(
          ([, list]) => list!.split(",").map((value) => value.trim().replaceAll("'", "")),
        ),
      );
      expect(lists.map((list) => list.toSorted())).toEqual([
        guard.values.toSorted(),
        guard.values.toSorted(),
      ]);
    });
  });

  describe.each([...ADDED])("a row that held another $name before the guard", (guard) => {
    const column = guard.column.name;
    const id = idOf("odd", guard);

    it("is kept as it was, and can be edited until its value moves into the set", async () => {
      const row = await read(store, guard, id);
      expect(row).toEqual(before.get(guard.name)!);
      expect(row?.[column]).toBe(ODD);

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
      await update(store, guard, id, { [column]: guard.values[0]! });
      expect(await refusalOf(update(store, guard, id, { [column]: ODD }))).toContain(guard.refusal);
      expect((await read(store, guard, id))?.[column]).toBe(guard.values[0]!);
    });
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
    expect(await starter()).toEqual([{ id: seeded!.id, dueAt: "2098-07-15", dueSource: "manual" }]);
  });
}

describe("value guards, on bun:sqlite", () => {
  contract(async () => {
    const client = new Database(":memory:");
    client.exec("PRAGMA foreign_keys = ON;");
    return {
      db: drizzle({ client }),
      run: async (statement, ...values) => client.query(statement).run(...values),
      all: async (statement, ...values) => client.query<Row, Value[]>(statement).all(...values),
    };
  });
});

describe.skipIf(process.env.CIRE_D1_TIER !== "1")("value guards, on a local D1", () => {
  let mf: Miniflare | undefined;
  afterAll(async () => {
    await mf?.dispose();
  }, MF_TIMEOUT_MS);

  contract(async () => {
    mf = new Miniflare({
      modules: true,
      script: "export default { fetch() { return new Response('ok'); } };",
      d1Databases: { DB: ":memory:" },
    });
    const d1 = (await mf.getD1Database("DB")) as unknown as D1Database;
    return {
      db: createD1Db(d1),
      run: (statement, ...values) =>
        d1
          .prepare(statement)
          .bind(...values)
          .run(),
      all: async (statement, ...values) =>
        (
          await d1
            .prepare(statement)
            .bind(...values)
            .all<Row>()
        ).results,
    };
  });
});
