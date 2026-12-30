import {
  families,
  guests,
  hostRsvpNotices,
  RSVP_CHANGE_KINDS,
  rsvpChanges,
  weddingHosts,
  type RsvpChangeKind,
  type RsvpHostChangeKind,
} from "@cire/db";
import { epochSecondsToInstant } from "@cire/db/instant";
import { serialisePresets, type DietaryPreset } from "@cire/dietary";
import { rowsChanged } from "@shared/db-utils";
import { Temporal } from "@shared/temporal";
import { epochMillisecondsToIso } from "@shared/temporal/iso";
import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  gt,
  inArray,
  isNull,
  lt,
  sql,
  type SQL,
} from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { Data, Effect } from "effect";

import type { Db } from "../db";
import { DbService } from "../db";
import { metricRsvpChangeSwept } from "../metrics";
import { decideCapability, type WeddingRole } from "../middleware/wedding-role";
import { oneChunk, SWEEP_CHUNKS_PER_RUN, sweepInChunks } from "./chunked-sweep";
import { normaliseHostRole } from "./hosts";

/** Change rows older than this are deleted by the daily cron. */
export const RSVP_CHANGE_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

/** The most change rows one feed read takes. Past it the card's count is a floor. */
export const UNSEEN_SCAN_LIMIT = 5000;

/** The most guest×event pairs the RSVP table badges in one visit. */
export const UNSEEN_PAIR_LIMIT = 500;

/** How many households the feed lists by name. */
export const FEED_ITEM_LIMIT = 5;

export class RsvpChangeError extends Data.TaggedError("RsvpChangeError")<{
  op: "feed" | "seen" | "digest" | "sweep";
  reason: string;
}> {}

/** One change to record. `eventId` is null for the plus-one kinds. */
export interface RsvpChangeInput {
  guestId: string;
  eventId: string | null;
  kind: RsvpChangeKind;
}

/** The kinds a plus-one write records, always with `eventId: null`. */
export type PlusOneChangeKind = Extract<RsvpChangeKind, `plus_one_${string}`>;

/** A stored reply as the comparison needs it: presets as the column holds them. */
export interface PriorReply {
  status: string;
  dietary: string;
  dietaryPresets: string;
}

/** An incoming reply, after the route has normalised it. */
interface IncomingReply {
  guestId: string;
  eventId: string;
  status: string;
  dietary: string;
  dietaryPresets: readonly DietaryPreset[];
}

export const pairKey = (guestId: string, eventId: string): string => `${guestId}::${eventId}`;

/**
 * Which replies are changes, and of what kind.
 *
 * A pair with no stored reply is `reply_new`; one whose status, dietary text or
 * dietary picks differ is `reply_edited`; an identical re-submit is nothing.
 * Picks are compared in their stored, canonical form, so the order a client
 * sends them in never reads as an edit. A pair named twice in one body is
 * judged once, from its last entry, which is the one the upsert keeps. A stored
 * pair whose answers to the couple's questions change, named by `pairKey` in
 * `answered`, is `reply_edited` too.
 */
export function classifyRsvpChanges(
  prior: ReadonlyMap<string, PriorReply>,
  replies: readonly IncomingReply[],
  answered: ReadonlySet<string> = new Set(),
): RsvpChangeInput[] {
  const lastByPair = new Map<string, IncomingReply>();
  for (const reply of replies) {
    const key = pairKey(reply.guestId, reply.eventId);
    lastByPair.delete(key);
    lastByPair.set(key, reply);
  }

  const changes: RsvpChangeInput[] = [];
  for (const [key, reply] of lastByPair) {
    const before = prior.get(key);
    if (!before) {
      changes.push({ guestId: reply.guestId, eventId: reply.eventId, kind: "reply_new" });
      continue;
    }
    const edited =
      answered.has(key) ||
      before.status !== reply.status ||
      before.dietary !== reply.dietary ||
      before.dietaryPresets !== serialisePresets(reply.dietaryPresets);
    if (edited) {
      changes.push({ guestId: reply.guestId, eventId: reply.eventId, kind: "reply_edited" });
    }
  }
  return changes;
}

const TUPLE_FIELDS = [
  "weddingId",
  "guestId",
  "eventId",
  "kind",
  "createdAt",
  "actorGuestId",
  "actorOsnProfileId",
] as const;

type ChangeTuple = [
  weddingId: string,
  guestId: string,
  eventId: string | null,
  kind: RsvpChangeKind | RsvpHostChangeKind,
  createdAt: unknown,
  actorGuestId: string | null,
  actorOsnProfileId: string | null,
];

const CHANGE = sql.identifier("change");

const tupleField = (position: number): SQL =>
  sql`json_extract(${CHANGE}.value, ${`$[${position}]`})`;

function insertChanges(db: Db, tuples: readonly ChangeTuple[], when?: SQL): BatchItem<"sqlite"> {
  const payload = JSON.stringify(tuples);
  const selectList = Object.keys(getTableColumns(rsvpChanges)).map((key): SQL => {
    if (key === "seq") return sql`NULL`;
    if (key === "familyId") return sql`${guests.familyId}`;
    const position = (TUPLE_FIELDS as readonly string[]).indexOf(key);
    if (position < 0) throw new Error(`rsvp_changes column "${key}" has no tuple position`);
    return tupleField(position);
  });
  const ofGuest = eq(guests.id, tupleField(TUPLE_FIELDS.indexOf("guestId")));
  return db
    .insert(rsvpChanges)
    .select(
      sql`SELECT ${sql.join(selectList, sql`, `)} FROM json_each(${payload}) AS ${CHANGE} CROSS JOIN ${guests} WHERE ${and(ofGuest, when)}`,
    );
}

/**
 * One `INSERT … SELECT … FROM json_each(?)` for the household's whole change
 * set, or `null` when there is nothing to record. It names no organiser. Each
 * row takes its household from its guest's own row, as the statement runs, so a
 * guest who moves meanwhile is logged where they are; one who is gone has none.
 *
 * It is an insert builder rather than `db.run(sql)` because a builder runs
 * when the batch runs, on both drivers; `db.run` on bun:sqlite runs the
 * moment it is called.
 *
 * The guest plus-one writes (`services/plus-one.ts`) record a
 * {@link PlusOneChangeKind} through this in their own batch, with
 * `eventId: null` and the guest who brought the plus-one. They pass `when`, a
 * condition the insert's SELECT must meet, so the row is written only when the
 * write it describes happens: it is evaluated inside the batch, against what
 * the statements before it wrote.
 */
export function buildRecordStatement(
  db: Db,
  input: {
    weddingId: string;
    changes: readonly RsvpChangeInput[];
    /** The household member who made every change here; null when none chosen. */
    actorGuestId?: string | null;
  },
  now: Temporal.Instant,
  when?: SQL,
): BatchItem<"sqlite"> | null {
  const { changes } = input;
  if (changes.length === 0) return null;
  const createdAt = rsvpChanges.createdAt.mapToDriverValue(now);
  return insertChanges(
    db,
    changes.map((change): ChangeTuple => [
      input.weddingId,
      change.guestId,
      change.eventId,
      change.kind,
      createdAt,
      input.actorGuestId ?? null,
      null,
    ]),
    when,
  );
}

/**
 * The row an organiser's save records when it sets the status and gives no
 * dietary answer, which is every no: kind `host_status_set`, keyed on the guest
 * whose reply it is and that guest's household, naming the organiser and no
 * household member. Rides the status write's own batch
 * (`rsvpService.recordStatus`), so the two commit together or not at all.
 */
export function buildHostStatusStatement(
  db: Db,
  input: {
    weddingId: string;
    guestId: string;
    eventId: string;
    /** The organiser who saved the status. */
    osnProfileId: string;
  },
  now: Temporal.Instant,
): BatchItem<"sqlite"> {
  return insertChanges(db, [
    [
      input.weddingId,
      input.guestId,
      input.eventId,
      "host_status_set",
      rsvpChanges.createdAt.mapToDriverValue(now),
      null,
      input.osnProfileId,
    ],
  ]);
}

/**
 * The household's own rows: every reader that tells organisers about changes
 * — the card, the badges, the digest — reads only these. {@link
 * buildRecordStatement} is the only writer of a null actor, and it writes only
 * {@link RSVP_CHANGE_KINDS}; {@link buildHostStatusStatement} always names one.
 * The term is also what lets SQLite range over the household's rows alone, in
 * `rsvp_changes_wedding_actor_idx` and `rsvp_changes_household_created_at_idx`.
 */
export const householdChanges: SQL = isNull(rsvpChanges.actorOsnProfileId);

const seenMarker = (weddingId: string, osnProfileId: string): SQL =>
  sql`coalesce((SELECT ${hostRsvpNotices.seenSeq} FROM ${hostRsvpNotices} WHERE ${hostRsvpNotices.weddingId} = ${weddingId} AND ${hostRsvpNotices.osnProfileId} = ${osnProfileId}), 0)`;

const unseenIn = (weddingId: string, osnProfileId: string): SQL | undefined =>
  and(
    eq(rsvpChanges.weddingId, weddingId),
    gt(rsvpChanges.seq, seenMarker(weddingId, osnProfileId)),
    householdChanges,
  );

/** One row of {@link buildUnseenHouseholdsQuery}: a (household, kind) group. */
interface UnseenHouseholdRow {
  familyId: string;
  familyName: string;
  kind: RsvpChangeKind;
  /** The group's newest seq. */
  last: number;
  /** The group's newest `created_at`, as stored (epoch seconds). */
  at: number;
  /** Distinct households in the whole window. */
  households: number;
  /** Rows in the window: past {@link UNSEEN_SCAN_LIMIT}, the count is a floor. */
  scanned: number;
}

/**
 * The card's read: the newest `UNSEEN_SCAN_LIMIT + 1` unseen rows, folded in
 * SQL to one row per (household, kind) for the {@link FEED_ITEM_LIMIT}
 * households with the newest change, each row carrying the window's household
 * and row counts. At most five kinds for five households reach the Worker. The
 * household names are joined after the fold, outside the window.
 */
export function buildUnseenHouseholdsQuery(db: Db, weddingId: string, osnProfileId: string) {
  const w = db.$with("w").as(
    db
      .select({
        seq: rsvpChanges.seq,
        familyId: rsvpChanges.familyId,
        kind: rsvpChanges.kind,
        createdAt: rsvpChanges.createdAt,
      })
      .from(rsvpChanges)
      .where(unseenIn(weddingId, osnProfileId))
      .orderBy(desc(rsvpChanges.seq))
      .limit(UNSEEN_SCAN_LIMIT + 1),
  );
  const newestFamilies = db
    .select({ familyId: w.familyId })
    .from(w)
    .groupBy(w.familyId)
    .orderBy(sql`max(${w.seq}) DESC`)
    .limit(FEED_ITEM_LIMIT);
  return db
    .with(w)
    .select({
      familyId: w.familyId,
      familyName: families.familyName,
      kind: sql<RsvpChangeKind>`${w.kind}`,
      last: sql<number>`max(${w.seq})`.mapWith(Number).as("last"),
      at: sql<number>`max(${w.createdAt})`.mapWith(Number).as("at"),
      households: sql<number>`(SELECT count(DISTINCT "family_id") FROM "w")`
        .mapWith(Number)
        .as("households"),
      scanned: sql<number>`(SELECT count(*) FROM "w")`.mapWith(Number).as("scanned"),
    })
    .from(w)
    .innerJoin(families, eq(families.id, w.familyId))
    .where(inArray(w.familyId, newestFamilies))
    .groupBy(w.familyId, w.kind);
}

/** One row of {@link buildUnseenPairsQuery}: a changed guest×event pair. */
interface UnseenPairRow {
  guestId: string;
  eventId: string | null;
  /** The pair's oldest unseen seq in the window. */
  first: number;
  /** Its newest. */
  last: number;
}

/**
 * The RSVP table's read: the OLDEST `UNSEEN_SCAN_LIMIT + 1` unseen rows,
 * grouped by guest×event, in the order each pair first changed, one pair past
 * {@link UNSEEN_PAIR_LIMIT}. Oldest first is what lets the table mark seen only
 * what it badged (see {@link summarisePairs}).
 */
export function buildUnseenPairsQuery(db: Db, weddingId: string, osnProfileId: string) {
  const w = db.$with("w").as(
    db
      .select({ seq: rsvpChanges.seq, guestId: rsvpChanges.guestId, eventId: rsvpChanges.eventId })
      .from(rsvpChanges)
      .where(unseenIn(weddingId, osnProfileId))
      .orderBy(asc(rsvpChanges.seq))
      .limit(UNSEEN_SCAN_LIMIT + 1),
  );
  return db
    .with(w)
    .select({
      guestId: w.guestId,
      eventId: w.eventId,
      first: sql<number>`min(${w.seq})`.mapWith(Number).as("first"),
      last: sql<number>`max(${w.seq})`.mapWith(Number).as("last"),
    })
    .from(w)
    .groupBy(w.guestId, w.eventId)
    .orderBy(sql`min(${w.seq})`)
    .limit(UNSEEN_PAIR_LIMIT + 1);
}

/** A household's unseen changes, folded for the feed card. */
export interface UnseenHousehold {
  familyId: string;
  familyName: string;
  /** In {@link RSVP_CHANGE_KINDS} order. */
  kinds: RsvpChangeKind[];
  /** Its newest change, as ISO text with milliseconds. */
  at: string;
}

interface UnseenSummary {
  /** Households with an unseen change, among the rows read. */
  households: number;
  /** More rows are unseen than one read takes, so `households` is a floor. */
  truncated: boolean;
  /** The households with the newest change, newest first. */
  items: UnseenHousehold[];
}

/** Fold the card's rows (see {@link buildUnseenHouseholdsQuery}). */
export function summariseHouseholds(rows: readonly UnseenHouseholdRow[]): UnseenSummary {
  const byFamily = new Map<
    string,
    { familyName: string; kinds: Set<RsvpChangeKind>; last: number; at: number }
  >();
  for (const row of rows) {
    const family = byFamily.get(row.familyId);
    if (!family) {
      byFamily.set(row.familyId, {
        familyName: row.familyName,
        kinds: new Set([row.kind]),
        last: row.last,
        at: row.at,
      });
      continue;
    }
    family.kinds.add(row.kind);
    family.last = Math.max(family.last, row.last);
    family.at = Math.max(family.at, row.at);
  }
  const items = [...byFamily.entries()]
    .toSorted(([, a], [, b]) => b.last - a.last)
    .map(([familyId, f]) => ({
      familyId,
      familyName: f.familyName,
      kinds: RSVP_CHANGE_KINDS.filter((kind) => f.kinds.has(kind)),
      at: epochMillisecondsToIso(epochSecondsToInstant(f.at).epochMilliseconds),
    }));
  const [first] = rows;
  return {
    households: first?.households ?? 0,
    truncated: (first?.scanned ?? 0) > UNSEEN_SCAN_LIMIT,
    items,
  };
}

export interface UnseenRows {
  /**
   * What the table sends back to mark seen: every unseen change at or below it
   * sits in one of `rows`. 0 when nothing is unseen.
   */
  markSeq: number;
  /** Changed rows to badge; `eventId: null` means every row of that guest. */
  rows: { guestId: string; eventId: string | null }[];
}

/**
 * Fold the table's pairs (see {@link buildUnseenPairsQuery}), oldest first.
 *
 * With more pairs than `pairLimit`, the marker stops just below the first
 * pair left out: a change at or below it has a seq below that pair's first,
 * so its own pair first changed earlier and is one of those shown. Otherwise
 * every row the read took is in a shown pair, and the marker is the newest of
 * them; any row past the read's window is newer still. Either way the marker
 * is past the old one whenever anything is unseen, and nothing is marked seen
 * that the table did not badge.
 */
export function summarisePairs(pairs: readonly UnseenPairRow[], pairLimit: number): UnseenRows {
  const shown = pairs.slice(0, pairLimit);
  const next = pairs[pairLimit];
  const markSeq = next
    ? next.first - 1
    : shown.reduce((newest, pair) => Math.max(newest, pair.last), 0);
  return { markSeq, rows: shown.map(({ guestId, eventId }) => ({ guestId, eventId })) };
}

const newestSeq = (weddingId: string): SQL =>
  sql`(SELECT coalesce(max(${rsvpChanges.seq}), 0) FROM ${rsvpChanges} WHERE ${rsvpChanges.weddingId} = ${weddingId} AND ${householdChanges})`;

/** One person's place at one wedding, whose digest a stop turns off. */
export interface DigestSeat {
  readonly weddingId: string;
  readonly osnProfileId: string;
}

/**
 * What a replay's stop leaves alone, in whole seconds of Unix time: a seat
 * given at or after `keepFromS`, and a digest whose row was last written from
 * `keepFromS` up to, not including, `keepToS`, which its host turned on again
 * before the restore point.
 */
export interface DigestStopBounds {
  readonly keepFromS: number;
  readonly keepToS: number;
}

/** The digest a stop link was sent for: its seat, where the link names one, and its generation. */
export interface DigestLink {
  readonly seatId: string | null;
  readonly generation: number;
}

/** Whether a seat of this role gets the daily digest: the one rule, for the run and for a stop link. */
export const receivesDigest = (role: WeddingRole): boolean =>
  decideCapability(role, "editor").allowed;

const DIGEST_STORED_ROLES = weddingHosts.role.enumValues.filter((stored) =>
  receivesDigest(normaliseHostRole(stored)),
);

// oxlint-disable-next-line house/no-unbounded-in-array -- at most the column's five declared values
const seatReceivesDigest = inArray(weddingHosts.role, DIGEST_STORED_ROLES);

const linkStands = (seat: DigestSeat, link: DigestLink): SQL =>
  sql`${and(
    seatReceivesDigest,
    link.seatId === null ? undefined : eq(weddingHosts.id, link.seatId),
    sql`coalesce((SELECT ${hostRsvpNotices.digestGeneration} FROM ${hostRsvpNotices} WHERE ${hostRsvpNotices.weddingId} = ${seat.weddingId} AND ${hostRsvpNotices.osnProfileId} = ${seat.osnProfileId}), 0) = ${link.generation}`,
  )}`;

const seatOfDigest = (seat: DigestSeat, bounds?: DigestStopBounds): SQL =>
  sql`${and(
    eq(weddingHosts.weddingId, seat.weddingId),
    eq(weddingHosts.osnProfileId, seat.osnProfileId),
    bounds && sql`${weddingHosts.createdAt} < ${bounds.keepFromS}`,
  )}`;

const digestStops = (bounds?: DigestStopBounds): SQL =>
  bounds === undefined
    ? sql`${hostRsvpNotices.digestEnabled} = 1`
    : sql`${hostRsvpNotices.digestEnabled} = 1 AND NOT (${hostRsvpNotices.updatedAt} >= ${bounds.keepFromS} AND ${hostRsvpNotices.updatedAt} < ${bounds.keepToS})`;

/**
 * The `updated_at` a write to a notice row that is already there sets: its own
 * time, or the row's when that is later. A replay of a digest stop reads a time
 * after the stop as a digest turned on again ({@link DigestStopBounds}), so no
 * write that took its time earlier may move it back.
 */
export const laterNoticeTime = sql`max(${hostRsvpNotices.updatedAt}, excluded.updated_at)`;

/** What a stop may be limited to: a replay's window, or the digest one link was sent for. */
export interface DigestStopLimits {
  readonly bounds?: DigestStopBounds;
  readonly link?: DigestLink;
}

const insertNoticeOfSeat = (
  db: Db,
  seat: DigestSeat,
  at: Temporal.Instant,
  marks: { readonly seenSeq?: SQL; readonly digestEnabled?: boolean },
  only: DigestStopLimits = {},
) => {
  const columns = {
    weddingId: sql`${weddingHosts.weddingId}`,
    osnProfileId: sql`${weddingHosts.osnProfileId}`,
    seenSeq: marks.seenSeq ?? sql`0`,
    digestSeq: sql`0`,
    digestEnabled: marks.digestEnabled === false ? sql`0` : sql`1`,
    updatedAt: sql`${hostRsvpNotices.updatedAt.mapToDriverValue(at)}`,
    digestGeneration: sql`0`,
  } satisfies Record<keyof typeof hostRsvpNotices.$inferSelect, SQL>;
  return db.insert(hostRsvpNotices).select(
    sql`SELECT ${sql.join(
      Object.keys(getTableColumns(hostRsvpNotices)).map(
        (key) => columns[key as keyof typeof columns],
      ),
      sql`, `,
    )} FROM ${weddingHosts} WHERE ${and(seatOfDigest(seat, only.bounds), only.link && linkStands(seat, only.link))}`,
  );
};

/**
 * Turns one person's digest off for one wedding, for a live stop and for the
 * replay of one after a restore (`bounds`). It changes a row only when the
 * digest was on, a missing row being one that is on, so the rows changed say
 * whether there was a stop to record; it writes nothing for someone with no
 * seat there, and never moves `updated_at` back, or a marker or the generation
 * at all. With `link` it also writes nothing unless, as the statement runs, the
 * seat receives the digest and the seat and the generation are the link's, a
 * missing row being generation 0.
 */
export function stopDigestStatement(
  db: Db,
  seat: DigestSeat,
  at: Temporal.Instant,
  only: DigestStopLimits = {},
) {
  return insertNoticeOfSeat(db, seat, at, { digestEnabled: false }, only).onConflictDoUpdate({
    target: [hostRsvpNotices.weddingId, hostRsvpNotices.osnProfileId],
    set: { digestEnabled: false, updatedAt: laterNoticeTime },
    setWhere: digestStops(only.bounds),
  });
}

/** The read of what {@link stopDigestStatement} would change: one row or none. */
export const digestStopQuery = (db: Db, seat: DigestSeat, bounds: DigestStopBounds) =>
  db
    .select({ weddingId: weddingHosts.weddingId })
    .from(weddingHosts)
    .leftJoin(
      hostRsvpNotices,
      and(
        eq(hostRsvpNotices.weddingId, weddingHosts.weddingId),
        eq(hostRsvpNotices.osnProfileId, weddingHosts.osnProfileId),
      ),
    )
    .where(
      and(
        seatOfDigest(seat, bounds),
        sql`(${hostRsvpNotices.weddingId} IS NULL OR (${digestStops(bounds)}))`,
      ),
    );

/** A digest as {@link rsvpChangeService.setDigest} left it. */
export interface DigestSetting {
  readonly enabled: boolean;
  readonly stopped: boolean;
}

const read = <A>(run: () => A | Promise<A>) =>
  Effect.tryPromise({
    try: () => Promise.resolve(run()),
    catch: (e) => new RsvpChangeError({ op: "feed", reason: String(e) }),
  });

export const rsvpChangeService = {
  /**
   * The card's summary of the caller's unseen changes. The caller's digest
   * setting is not read here: the route's gate reads it in its own statement
   * (`weddingMember(db, { rsvpDigest: true })`).
   */
  feed(
    weddingId: string,
    osnProfileId: string,
  ): Effect.Effect<UnseenSummary, RsvpChangeError, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const rows = yield* read(() => buildUnseenHouseholdsQuery(db, weddingId, osnProfileId).all());
      return summariseHouseholds(rows);
    }).pipe(Effect.withSpan("cire.rsvp_changes.feed"));
  },

  /** The RSVP table's changed rows, and the marker that covers exactly them. */
  unseenRows(
    weddingId: string,
    osnProfileId: string,
  ): Effect.Effect<UnseenRows, RsvpChangeError, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const pairs = yield* read(() => buildUnseenPairsQuery(db, weddingId, osnProfileId).all());
      return summarisePairs(pairs, UNSEEN_PAIR_LIMIT);
    }).pipe(Effect.withSpan("cire.rsvp_changes.unseenRows"));
  },

  /**
   * Move the caller's marker to `seq`, clamped to the wedding's newest change
   * and never backwards, so a bad value cannot hide changes that have not
   * happened yet. Returns the stored marker, 0 for someone whose seat has gone,
   * for whom it writes nothing.
   */
  markSeen(
    weddingId: string,
    osnProfileId: string,
    seq: number,
    now: Temporal.Instant = Temporal.Now.instant(),
  ): Effect.Effect<number, RsvpChangeError, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const rows = yield* Effect.tryPromise({
        try: () =>
          Promise.resolve(
            insertNoticeOfSeat(db, { weddingId, osnProfileId }, now, {
              seenSeq: sql`min(${seq}, ${newestSeq(weddingId)})`,
            })
              .onConflictDoUpdate({
                target: [hostRsvpNotices.weddingId, hostRsvpNotices.osnProfileId],
                set: {
                  seenSeq: sql`max(${hostRsvpNotices.seenSeq}, excluded.seen_seq)`,
                  updatedAt: laterNoticeTime,
                },
              })
              .returning({ seenSeq: hostRsvpNotices.seenSeq })
              .all(),
          ),
        catch: (e) => new RsvpChangeError({ op: "seen", reason: String(e) }),
      });
      return rows[0]?.seenSeq ?? 0;
    }).pipe(Effect.withSpan("cire.rsvp_changes.markSeen"));
  },

  /**
   * Turn the caller's digest on or off for this wedding. Turning it back on
   * moves their digest marker to the newest change, so the next email covers
   * what happens from now, not what happened while it was off. A digest that
   * was already on keeps its marker. Turning it back on also raises
   * `digest_generation`, which ends the stop links sent before: to the time in
   * seconds, or one past the last when that is higher, so a row a restore took
   * back never gives a number again that a link already carries. A digest that
   * was on keeps its generation, so of two switch-ons that meet, one raises it.
   * `stopped` says whether this call turned a digest off that was on
   * ({@link stopDigestStatement}): the caller records it.
   * Neither way writes a row for someone whose seat has gone.
   */
  setDigest(
    weddingId: string,
    osnProfileId: string,
    enabled: boolean,
    now: Temporal.Instant = Temporal.Now.instant(),
  ): Effect.Effect<DigestSetting, RsvpChangeError, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const result = yield* Effect.tryPromise({
        try: () =>
          Promise.resolve(
            enabled
              ? insertNoticeOfSeat(db, { weddingId, osnProfileId }, now, {})
                  .onConflictDoUpdate({
                    target: [hostRsvpNotices.weddingId, hostRsvpNotices.osnProfileId],
                    set: {
                      digestSeq: sql`CASE WHEN ${hostRsvpNotices.digestEnabled} = 0 THEN max(${hostRsvpNotices.digestSeq}, ${newestSeq(weddingId)}) ELSE ${hostRsvpNotices.digestSeq} END`,
                      digestEnabled: true,
                      digestGeneration: sql`CASE WHEN ${hostRsvpNotices.digestEnabled} = 0 THEN max(${hostRsvpNotices.digestGeneration} + 1, excluded.updated_at) ELSE ${hostRsvpNotices.digestGeneration} END`,
                      updatedAt: laterNoticeTime,
                    },
                  })
                  .run()
              : stopDigestStatement(db, { weddingId, osnProfileId }, now).run(),
          ),
        catch: (e) => new RsvpChangeError({ op: "digest", reason: String(e) }),
      });
      return { enabled, stopped: !enabled && rowsChanged(result) > 0 };
    }).pipe(Effect.withSpan("cire.rsvp_changes.setDigest"));
  },

  /**
   * Delete change rows past the retention window in chunks, at most `maxChunks`
   * a run ({@link sweepInChunks}). Returns rows deleted.
   */
  sweepExpired(
    now: Temporal.Instant = Temporal.Now.instant(),
    maxChunks: number = SWEEP_CHUNKS_PER_RUN,
  ): Effect.Effect<number, RsvpChangeError, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const cutoff = now.subtract({ milliseconds: RSVP_CHANGE_RETENTION_MS });
      const past = lt(rsvpChanges.createdAt, cutoff);
      const deleteChunk = Effect.tryPromise({
        try: () =>
          Promise.resolve(
            db
              .delete(rsvpChanges)
              .where(oneChunk(db, rsvpChanges, past))
              .run(),
          ),
        catch: (e) => new RsvpChangeError({ op: "sweep", reason: String(e) }),
      }).pipe(
        Effect.map(rowsChanged),
        Effect.tap((gone) => Effect.sync(() => metricRsvpChangeSwept("ok", gone))),
      );
      const deleted = yield* sweepInChunks("rsvp_changes", maxChunks, deleteChunk);
      yield* Effect.logInfo("rsvp change sweep complete", { deleted });
      return deleted;
    }).pipe(
      Effect.tapError(() => Effect.sync(() => metricRsvpChangeSwept("error"))),
      Effect.withSpan("cire.rsvp_changes.sweepExpired"),
    );
  },
};
