import { Schema } from "effect";

const MAX_TABLE_NAME_CHARS = 80;
/** Most chairs one table holds; a chair is numbered from 0 to one below it. */
export const MAX_TABLE_CAPACITY = 100;
/** Most tables one plan holds — and so the longest reorder a request sends,
 *  and the most tables one copy of a plan writes. */
export const MAX_TABLES_PER_PLAN = 100;
/** Most seating rows — tables and seats — one wedding may copy into new plans
 *  in one UTC day. D1 bills a row written for the row and one for each index
 *  it enters, four for a table or a seat, so a wedding's copies write at most
 *  about 12,000 rows a day, an eighth of the account's 100,000 on Workers
 *  Free. A full plan for a 1,000-guest event is about 1,100 rows, so a couple
 *  can copy one twice a day, and a smaller plan more often. */
export const MAX_COPIED_ROWS_PER_DAY = 3000;
/** Most D1 rows one wedding's seating may spend in one UTC day: layout
 *  saves, room features, table creates, edits, reorders and deletes, and
 *  every seat write, landed or refused. A request is charged what D1 bills
 *  for the most it can write — one row a moved table, feature, room or
 *  reordered table; two for a rename; four for a table or feature made or
 *  deleted (the row and its three index entries) and for each seat a plain
 *  table delete cascades; five for a seat, a guest in a seats batch or a
 *  table put back, and for each guest a chair-count change renumbers — plus
 *  one for this count's own row. So one wedding's seating writes at most
 *  about 20,000 billed rows a day, a fifth of the account's 100,000 on
 *  Workers Free. A room change on a full plan costs 122, so about 160 of
 *  them a day; a seat costs 5, so about 4,000; a full seats batch costs 501,
 *  so about 39. */
export const MAX_LAYOUT_ROWS_PER_DAY = 20_000;
/** Most guests one seats batch moves: a swap, a party seated together, or
 *  the undo of either. */
export const MAX_SEATS_PER_BATCH = 100;
/** Highest place in the order a table put back may ask for. */
export const MAX_TABLE_SORT_ORDER = 1_000_000;
/** Most tables one bulk create makes, or one bulk delete names: the portal's
 *  "Add N rounds", and its undo. */
export const MAX_TABLES_PER_BULK = 30;
/** Most seating plans one event holds. Each copy writes up to 100 tables and
 *  a seat for every guest the event invites, so the cap bounds what one
 *  event's plans cost the database. */
export const MAX_PLANS_PER_EVENT = 5;
/** Most room features — dance floor, stage, bar, doors — one plan holds, and
 *  so the most one layout write moves. */
export const MAX_FEATURES_PER_PLAN = 20;
/** Furthest a table or feature centre sits from the room's top-left, on
 *  either axis; the database's layout triggers and CHECKs hold the same. */
export const MAX_POSITION_CM = 12_000;
/** A real room's shortest and longest side. */
export const MIN_ROOM_CM = 400;
export const MAX_ROOM_CM = 12_000;
/** A feature's shortest side; its longest is {@link MAX_POSITION_CM}. */
export const MIN_FEATURE_CM = 50;
/** The room shapes a plan may take, width to length. */
export const ROOM_RATIOS = ["1:1", "4:3", "3:2", "16:9", "2:1"] as const;

const Name = Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_TABLE_NAME_CHARS));

const Capacity = Schema.Number.check(
  Schema.isInt(),
  Schema.isBetween({ minimum: 1, maximum: MAX_TABLE_CAPACITY }),
);

const Id = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(64),
  Schema.isPattern(/^[\w-]+$/),
);

const between = (minimum: number, maximum: number) =>
  Schema.Number.check(Schema.isInt(), Schema.isBetween({ minimum, maximum }));

const Position = between(0, MAX_POSITION_CM);
const Rotation = between(0, 359);
const RoomSide = between(MIN_ROOM_CM, MAX_ROOM_CM);
const FeatureSide = between(MIN_FEATURE_CM, MAX_POSITION_CM);

const placedOrNot = <A extends { readonly xCm?: number | null; readonly yCm?: number | null }>(
  value: A,
) =>
  (value.xCm === undefined || value.xCm === null) ===
  (value.yCm === undefined || value.yCm === null);

/** A new table: its name and chairs, and optionally its shape, which is fixed
 *  from then on, and its place in the room. */
export const CreateTableBody = Schema.Struct({
  name: Name,
  capacity: Capacity,
  kind: Schema.optional(Schema.Literals(["round", "long", "top"])),
  xCm: Schema.optional(Position),
  yCm: Schema.optional(Position),
  rotation: Schema.optional(Rotation),
}).check(Schema.makeFilter(placedOrNot, { title: "a place needs both x and y" }));
export type CreateTableBody = Schema.Schema.Type<typeof CreateTableBody>;

/** Several new tables at once, each as {@link CreateTableBody}, made in the
 *  order given. */
export const CreateTablesBody = Schema.Struct({
  tables: Schema.Array(CreateTableBody).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(MAX_TABLES_PER_BULK),
  ),
});
export type CreateTablesBody = Schema.Schema.Type<typeof CreateTablesBody>;

/** A partial patch: an absent field is left as it is. `unseat` names the
 *  guests a lower capacity sends back to Not seated, as the refusal without
 *  it listed them. */
export const UpdateTableBody = Schema.Struct({
  name: Schema.optional(Name),
  capacity: Schema.optional(Capacity),
  unseat: Schema.optional(Schema.Array(Id).check(Schema.isMaxLength(MAX_TABLE_CAPACITY))),
});
export type UpdateTableBody = Schema.Schema.Type<typeof UpdateTableBody>;

const TablePlace = Schema.Struct({
  xCm: Schema.NullOr(Position),
  yCm: Schema.NullOr(Position),
  rotation: Rotation,
}).check(Schema.makeFilter(placedOrNot, { title: "a place needs both x and y" }));

const FeaturePlace = Schema.Struct({
  xCm: Position,
  yCm: Position,
  rotation: Rotation,
  widthCm: FeatureSide,
  lengthCm: FeatureSide,
});

const Room = Schema.Struct({
  ratio: Schema.Literals(ROOM_RATIOS),
  widthCm: Schema.NullOr(RoomSide),
  lengthCm: Schema.NullOr(RoomSide),
}).check(
  Schema.makeFilter((room) => (room.widthCm === null) === (room.lengthCm === null), {
    title: "a real size needs both sides",
  }),
);

const uniqueIds = (rows: ReadonlyArray<{ readonly id: string }>) =>
  new Set(rows.map((row) => row.id)).size === rows.length;

/**
 * A layout write: the room and where tables and features stand, each with
 * `was`, what the writer last read. The write lands whole only while every
 * row it names is at `was` or already at its target, so a stale tab cannot
 * move something another has moved since, and a retry is harmless.
 */
export const LayoutBody = Schema.Struct({
  room: Schema.optional(
    Schema.Struct({ ...Room.fields, was: Room }).check(
      Schema.makeFilter((room) => (room.widthCm === null) === (room.lengthCm === null), {
        title: "a real size needs both sides",
      }),
    ),
  ),
  tables: Schema.Array(
    Schema.Struct({ id: Id, ...TablePlace.fields, was: TablePlace }).check(
      Schema.makeFilter(placedOrNot, { title: "a place needs both x and y" }),
    ),
  ).check(
    Schema.isMaxLength(MAX_TABLES_PER_PLAN),
    Schema.makeFilter(uniqueIds, { title: "each table once" }),
  ),
  features: Schema.Array(
    Schema.Struct({ id: Id, ...FeaturePlace.fields, was: FeaturePlace }),
  ).check(
    Schema.isMaxLength(MAX_FEATURES_PER_PLAN),
    Schema.makeFilter(uniqueIds, { title: "each feature once" }),
  ),
}).check(
  Schema.makeFilter(
    (body) => body.room !== undefined || body.tables.length > 0 || body.features.length > 0,
    { title: "something to move" },
  ),
);
export type LayoutBody = Schema.Schema.Type<typeof LayoutBody>;

/** A new room feature, placed. */
export const CreateFeatureBody = Schema.Struct({
  kind: Schema.Literals(["dance", "stage", "bar", "doors"]),
  name: Name,
  ...FeaturePlace.fields,
});
export type CreateFeatureBody = Schema.Schema.Type<typeof CreateFeatureBody>;

export const RenameFeatureBody = Schema.Struct({ name: Name });
export type RenameFeatureBody = Schema.Schema.Type<typeof RenameFeatureBody>;

/** A table delete's query: `ifEmpty=1` deletes only a table nobody sits at;
 *  `expect=1` says the request carries a {@link RemoveTableBody}, so a body
 *  lost on the way is refused rather than read as none. */
export const RemoveTableQuery = Schema.Struct({
  ifEmpty: Schema.optional(Schema.Literal("1")),
  expect: Schema.optional(Schema.Literal("1")),
});
export type RemoveTableQuery = Schema.Schema.Type<typeof RemoveTableQuery>;

/** A bulk table delete's query: `ids`, comma-separated, and `ifEmpty=1`,
 *  which it always takes — it deletes only tables nobody sits at. */
export const RemoveTablesQuery = Schema.Struct({
  ids: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_TABLES_PER_BULK * 65)),
  ifEmpty: Schema.Literal("1"),
});
export type RemoveTablesQuery = Schema.Schema.Type<typeof RemoveTablesQuery>;

/** The tables a bulk delete names, `RemoveTablesQuery.ids` split on commas. */
export const RemoveTableIds = Schema.Array(Id).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(MAX_TABLES_PER_BULK),
  Schema.makeFilter((ids: ReadonlyArray<string>) => new Set(ids).size === ids.length, {
    title: "each table once",
  }),
);

/** The plan's tables in their new order. */
export const ReorderTablesBody = Schema.Struct({
  orderedIds: Schema.Array(Id).check(Schema.isMaxLength(MAX_TABLES_PER_PLAN)),
});
export type ReorderTablesBody = Schema.Schema.Type<typeof ReorderTablesBody>;

const Seat = Schema.Number.check(
  Schema.isInt(),
  Schema.isBetween({ minimum: 0, maximum: MAX_TABLE_CAPACITY - 1 }),
);

const uniqueBy = <A>(key: (item: A) => string | null) =>
  Schema.makeFilter((items: ReadonlyArray<A>) => {
    const keys = items.map(key).filter((k): k is string => k !== null);
    return new Set(keys).size === keys.length;
  });

const GuestChair = Schema.Struct({ guestId: Id, seat: Schema.NullOr(Seat) });

/**
 * A table delete's body: the guests the caller saw at the table and their
 * chairs. The delete lands only while exactly they sit there, each at that
 * chair (`null` for none, or one past the capacity), else 409
 * `seating_changed`. Never with `ifEmpty`.
 */
export const RemoveTableBody = Schema.Struct({
  expect: Schema.Array(GuestChair).check(
    Schema.isMaxLength(MAX_TABLE_CAPACITY),
    uniqueBy((row: { guestId: string }) => row.guestId),
  ),
});
export type RemoveTableBody = Schema.Schema.Type<typeof RemoveTableBody>;

/**
 * A deleted table put back: {@link CreateTableBody} with its long side's
 * chairs, its place in the order, and the guests to seat at it again, each
 * at a chair below the capacity or none. A guest who cannot sit there now
 * (withdrawn, no longer invited, or seated elsewhere in the plan) is left
 * out and named, not refused.
 */
export const RestoreTableBody = Schema.Struct({
  ...CreateTableBody.fields,
  seatsA: Schema.optional(between(0, MAX_TABLE_CAPACITY)),
  sortOrder: Schema.optional(between(0, MAX_TABLE_SORT_ORDER)),
  seats: Schema.Array(GuestChair).check(
    Schema.isMaxLength(MAX_TABLE_CAPACITY),
    uniqueBy((row: { guestId: string }) => row.guestId),
    uniqueBy((row: { seat: number | null }) => (row.seat === null ? null : String(row.seat))),
  ),
}).check(
  Schema.makeFilter(placedOrNot, { title: "a place needs both x and y" }),
  Schema.makeFilter(
    (body) => body.seatsA === undefined || (body.kind === "long" && body.seatsA <= body.capacity),
    { title: "a side split needs a long table, and no more chairs than it has" },
  ),
  Schema.makeFilter(
    (body) =>
      body.seats.length <= body.capacity &&
      body.seats.every((row) => row.seat === null || row.seat < body.capacity),
    { title: "each guest at a chair the table has" },
  ),
);
export type RestoreTableBody = Schema.Schema.Type<typeof RestoreTableBody>;

const Place = Schema.Struct({ tableId: Schema.NullOr(Id), seat: Schema.NullOr(Seat) }).check(
  Schema.makeFilter((at) => at.tableId !== null || at.seat === null, {
    title: "a chair needs a table",
  }),
);

/**
 * Several guests moved in one plan at once: each to a table and chair, to a
 * table with no chair, or to nowhere (`tableId: null`), with `was`, where the
 * writer last read them. The write lands whole only while every guest is at
 * `was` or already at the target, so a stale tab moves nobody, and a retry
 * is harmless. Each guest once, each chair once.
 */
export const SeatsBody = Schema.Struct({
  seats: Schema.Array(Schema.Struct({ guestId: Id, ...Place.fields, was: Place })).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(MAX_SEATS_PER_BATCH),
    uniqueBy((row: { guestId: string }) => row.guestId),
    uniqueBy((row: { tableId: string | null; seat: number | null }) =>
      row.tableId === null || row.seat === null ? null : `${row.tableId}:${row.seat}`,
    ),
    Schema.makeFilter(
      (rows: ReadonlyArray<{ tableId: string | null; seat: number | null }>) =>
        rows.every((row) => row.tableId !== null || row.seat === null),
      { title: "a chair needs a table" },
    ),
  ),
});
export type SeatsBody = Schema.Schema.Type<typeof SeatsBody>;
/** One guest's move in a {@link SeatsBody}. */
export type SeatMove = SeatsBody["seats"][number];

/** Where a guest sits in a plan: a table, or `null` for nowhere, and the
 *  chair at it. With no `seat` the guest keeps their chair at that table, or
 *  takes its lowest free one. */
export const SeatGuestBody = Schema.Struct({
  tableId: Schema.NullOr(Id),
  seat: Schema.optional(Seat),
}).check(
  Schema.makeFilter((body) => body.tableId !== null || body.seat === undefined, {
    title: "a chair needs a table",
  }),
);
export type SeatGuestBody = Schema.Schema.Type<typeof SeatGuestBody>;

/** A new plan: blank, or a copy of another plan of the same event. */
export const CreatePlanBody = Schema.Struct({ name: Name, copyFrom: Schema.optional(Id) });
export type CreatePlanBody = Schema.Schema.Type<typeof CreatePlanBody>;

export const RenamePlanBody = Schema.Struct({ name: Name });
export type RenamePlanBody = Schema.Schema.Type<typeof RenamePlanBody>;

/** The plan the event's venue file reads. */
export const SelectPlanBody = Schema.Struct({ planId: Id });
export type SelectPlanBody = Schema.Schema.Type<typeof SelectPlanBody>;

/** The chart read's query: the plan to read, or none for the selected plan. */
export const ChartQuery = Schema.Struct({ plan: Schema.optional(Id) });
export type ChartQuery = Schema.Schema.Type<typeof ChartQuery>;
