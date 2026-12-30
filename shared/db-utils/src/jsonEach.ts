import {
  getTableColumns,
  sql,
  type Column,
  type InferInsertModel,
  type SQL,
  type Table,
} from "drizzle-orm";

/**
 * A `col IN (...)` right-hand side whose parameter list is a single bound
 * JSON array instead of one bound parameter per element. Use it as the
 * second argument to drizzle's `inArray`:
 *
 *   inArray(events.id, jsonEachIn(ids))
 *
 * — or splice it directly into a raw `sql` template where the array needs
 * to appear more than once in one statement (two predicates that both want
 * the same set can share one `jsonEachIn(...)` call and its one bound
 * param each time it's spliced in, rather than each re-deriving the list).
 *
 * `values` may be empty — `json_each('[]')` is a legal zero-row source, so
 * this degrades to "matches nothing" the same way `inArray(col, [])` does,
 * without a special case here.
 */
export function jsonEachIn(values: readonly (string | number)[]): SQL {
  return sql`(SELECT value FROM json_each(${JSON.stringify(values)}))`;
}

/**
 * A multi-row `INSERT INTO <table> (...) SELECT ... FROM json_each(?)`
 * statement, standing in for drizzle's `db.insert(table).values(rows)` at
 * any site where the row count times the column count can cross D1's
 * 100-parameter cap (a 31-column table breaks past 3 rows; a 6-column one
 * past 16).
 *
 * Every row must carry the same set of keys, and that is **enforced**, not
 * assumed. An earlier version of this comment claimed the requirement
 * "matches `.values(rows)`'s own uniform-shape assumption". It does not:
 * drizzle lets each row omit an optional column independently and applies
 * that column's schema default per row, where this helper derives one
 * column list from the first row and reads every other row through it. A
 * row missing one of those keys would get `NULL` written — not the schema
 * default the equivalent `.values(rows)` call would have applied — and a
 * row carrying an extra key would have it dropped from the insert
 * entirely. Both silently. So the key sets are compared up front and a
 * mismatch throws.
 *
 * A key that isn't one of the table's own columns throws rather than silently
 * dropping data — `constructor`, `toString` and `__proto__` included, which
 * name members of `Object.prototype`, not columns. An empty `rows` also
 * throws, since an empty INSERT is a caller bug to fix at the call site (every
 * site here already guards `rows.length === 0` before reaching this point).
 *
 * Two value types this cannot carry, both of which would write wrong data
 * rather than fail, so both throw:
 *
 *  - **An integer outside ±2^53.** The payload is JSON, and JSON numbers
 *    are IEEE-754 doubles: `9007199254740993` comes back as
 *    `9007199254740992`. Verified on real D1, silently.
 *  - **A blob-mode column.** `mapToDriverValue` hands back a `Buffer`,
 *    which `JSON.stringify` turns into `{"type":"Buffer","data":[…]}` —
 *    an object `json_extract` cannot give back to a BLOB column.
 *
 * Neither is reachable from today's two call sites, but this helper is in
 * `@shared/db-utils` rather than scoped to one package, so its second
 * caller is the one these guards are for.
 *
 * The result is a plain `SQL` statement, run with `db.run(...)` rather than
 * chained off `db.insert(...)` — so `.returning()` isn't available. How many
 * rows it wrote is on the run result: read it with `rowsChanged`. Two options
 * stand in for the rest of the builder:
 *
 *  - **`where`** is one condition for the whole insert, checked as the
 *    statement runs: every row is written when it holds and none when it does
 *    not. It names other tables through a subquery (`exists(...)`), since the
 *    statement's own source is the JSON payload.
 *  - **`onConflictDoNothing`** names the columns of one unique index. A row
 *    whose values another row already holds there is skipped, and any other
 *    constraint still fails the statement.
 */
export function insertManyViaJsonEach<TTable extends Table>(
  table: TTable,
  rows: readonly InferInsertModel<TTable>[],
  options: { where?: SQL; onConflictDoNothing?: readonly Column[] } = {},
): SQL {
  if (rows.length === 0) {
    throw new Error("insertManyViaJsonEach: rows must be non-empty — guard at the call site");
  }
  if (options.onConflictDoNothing?.length === 0) {
    throw new Error(
      "insertManyViaJsonEach: onConflictDoNothing must name the columns of a unique index",
    );
  }

  const allColumns = getTableColumns(table);
  const keys = Object.keys(rows[0]!) as (keyof InferInsertModel<TTable> & string)[];
  const columns: Column[] = keys.map((key) => {
    const column: Column | undefined = Object.hasOwn(allColumns, key) ? allColumns[key] : undefined;
    if (!column) {
      throw new Error(`insertManyViaJsonEach: "${key}" is not a column of this table`);
    }
    if (column.dataType === "object buffer") {
      throw new Error(
        `insertManyViaJsonEach: "${key}" is a blob column, which cannot survive the JSON payload — insert it with .values() in chunks under the parameter cap`,
      );
    }
    return column;
  });

  const keySet = new Set<string>(keys);
  for (const [index, row] of rows.entries()) {
    const rowKeys = Object.keys(row);
    const mismatch =
      rowKeys.length !== keys.length ? rowKeys : rowKeys.filter((key) => !keySet.has(key));
    if (mismatch.length > 0 || rowKeys.length !== keys.length) {
      throw new Error(
        `insertManyViaJsonEach: row ${index} has a different key set from row 0 — every row must name the same columns, or one of them would silently be written as NULL`,
      );
    }
  }

  const driverRows = rows.map((row) =>
    columns.map((column, i) => {
      const value = row[keys[i]!];
      if (value === null || value === undefined) return null;
      const driverValue: unknown = column.mapToDriverValue(value);
      if (typeof driverValue === "number" && !Number.isSafeInteger(driverValue)) {
        if (Number.isInteger(driverValue)) {
          throw new Error(
            `insertManyViaJsonEach: ${driverValue} is outside ±2^53 and cannot survive a JSON payload intact`,
          );
        }
      }
      return driverValue;
    }),
  );

  const columnList = sql.raw(columns.map((c) => `"${c.name}"`).join(", "));
  const selectList = sql.raw(
    columns.map((c, i) => `json_extract(value, '$[${i}]') AS "${c.name}"`).join(", "),
  );

  const insert = sql`INSERT INTO ${table} (${columnList}) SELECT ${selectList} FROM json_each(${JSON.stringify(driverRows)})`;
  const { where, onConflictDoNothing } = options;
  if (!onConflictDoNothing) return where ? sql`${insert} WHERE ${where}` : insert;
  const target = sql.raw(onConflictDoNothing.map((c) => `"${c.name}"`).join(", "));
  // WARNING: SQLite reads ON CONFLICT after a bare SELECT as a join's ON, so a WHERE always comes first.
  return sql`${insert} WHERE ${where ?? sql.raw("true")} ON CONFLICT (${target}) DO NOTHING`;
}
