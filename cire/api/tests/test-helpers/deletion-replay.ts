import { hostRsvpNotices, organiserSessions, weddingHosts } from "@cire/db";
import {
  type DeletionRecord,
  type ErasureOutcome,
  r2DeletionRecordStore,
} from "@shared/db-utils/deletion-records";
import {
  type DeletionRecordBucket,
  memoryDeletionRecordBucket,
  type OperatorEntry,
  operatorListKey,
  SWEEP_STOP_KEY,
} from "@shared/db-utils/deletion-replay";
import { Temporal } from "@shared/temporal";
import { and, eq, sql } from "drizzle-orm";
import { Effect } from "effect";

import { DbService } from "../../src/db";
import { createDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { type CireReplayResult, replayCireRecords } from "../../src/services/deletion-replay";
import { mailboxKey } from "../../src/services/email-suppression";
import { fullWeddingStatements } from "./full-wedding";
import { insertWedding } from "./wedding";

export const S = 1_000;
export const MIN = 60 * S;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;
/** The restore point: 2026-12-01T00:00:00Z. */
export const SINCE_MS = Temporal.Instant.from("2026-12-01T00:00:00.000Z").epochMilliseconds;
/** When the restore finished, six hours later. */
export const UNTIL_MS = SINCE_MS + 6 * HOUR;
export const NOW_MS = UNTIL_MS + HOUR;
/** When a fixture's rows were written: long before the restore point. */
export const SEEDED = Temporal.Instant.fromEpochMilliseconds(SINCE_MS - 90 * DAY);
/** A time `minutes` after the restore point, not on a whole second. */
export const at = (minutes: number): number => SINCE_MS + minutes * MIN + 789;
/** A time `s` seconds from the restore point: minus for the minute before it. */
export const fromRestorePoint = (s: number): number => SINCE_MS + s * S;

export const ACCOUNT = "acc_erased";
export const P = "usr_erased";
export const P2 = "usr_erased_second";
export const PROFILES = [P, P2];
export const Q = "usr_other_owner";

export const makeDb = (): TestDb => createDb(":memory:");

export const run = <A, E>(db: TestDb, effect: Effect.Effect<A, E, DbService>) =>
  Effect.runPromise(effect.pipe(Effect.provideService(DbService, db)));

export function wedding(db: TestDb, id: string): void {
  insertWedding(db, { id, slug: `slug-${id}`, displayName: `Wedding ${id}`, createdAt: SEEDED });
}

export function seat(
  db: TestDb,
  weddingId: string,
  profile: string,
  role: "owner" | "editor" | "viewer",
  createdAt = SEEDED,
): void {
  db.insert(weddingHosts)
    .values({
      id: `whost_${weddingId}_${profile}`,
      weddingId,
      osnProfileId: profile,
      addedByOsnProfileId: Q,
      role,
      createdAt,
    })
    .run();
}

/** A whole wedding `Q` owns, whose guest `gst_<w>` is linked to `account` and has replied through the link. */
export function linkedWedding(
  db: TestDb,
  w: string,
  account = ACCOUNT,
  linkedAtMs = SEEDED.epochMilliseconds,
): void {
  for (const statement of fullWeddingStatements(w, { owner: Q, now: SEEDED })) db.run(statement);
  for (const statement of [
    `UPDATE rsvps SET submitted_by_guest_id = 'gst_${w}', submitted_via_link = 1 WHERE id = 'rsvp_${w}'`,
    `UPDATE guest_account_links SET osn_account_id = '${account}', osn_profile_id = '${P}', mail_stopped_at = NULL, linked_at = ${Math.floor(linkedAtMs / S)} WHERE id = 'gal_${w}'`,
  ]) {
    db.run(sql.raw(statement));
  }
}

/** Whether `w`'s guest is linked, and whether their reply still says it came through the link. */
export const linkOf = (db: TestDb, w: string) => ({
  linked: db.all(sql.raw(`SELECT 1 FROM guest_account_links WHERE id = 'gal_${w}'`)).length === 1,
  mark:
    db.all<{ v: number }>(
      sql.raw(`SELECT submitted_via_link AS v FROM rsvps WHERE id = 'rsvp_${w}'`),
    )[0]?.v === 1,
});

export function notice(
  db: TestDb,
  weddingId: string,
  profile: string,
  row: {
    enabled?: boolean;
    seenSeq?: number;
    digestSeq?: number;
    generation?: number;
    updatedAtMs?: number;
  } = {},
): void {
  db.insert(hostRsvpNotices)
    .values({
      weddingId,
      osnProfileId: profile,
      digestEnabled: row.enabled ?? true,
      seenSeq: row.seenSeq ?? 0,
      digestSeq: row.digestSeq ?? 0,
      digestGeneration: row.generation ?? 0,
      updatedAt: Temporal.Instant.fromEpochMilliseconds(
        row.updatedAtMs ?? SEEDED.epochMilliseconds,
      ),
    })
    .run();
}

export const noticeOf = (db: TestDb, weddingId: string, profile: string) =>
  db
    .select()
    .from(hostRsvpNotices)
    .where(and(eq(hostRsvpNotices.weddingId, weddingId), eq(hostRsvpNotices.osnProfileId, profile)))
    .get();

/** The mark left when `profile`'s sessions were revoked, which outlives a sign-out. */
export function revokeMark(db: TestDb, profile: string, createdAtMs: number): void {
  db.insert(organiserSessions)
    .values({
      id: `osr_${profile}`,
      token: `revoked_${profile}`,
      osnProfileId: profile,
      osnSub: "",
      expiresAt: Temporal.Instant.fromEpochMilliseconds(NOW_MS + DAY),
      createdAt: Temporal.Instant.fromEpochMilliseconds(createdAtMs),
    })
    .run();
}

export const revokeMarks = (db: TestDb): string[] =>
  db
    .select({ id: organiserSessions.id })
    .from(organiserSessions)
    .all()
    .map((row) => row.id)
    .filter((id) => id.startsWith("osr_"))
    .toSorted();

export const seatsOf = (db: TestDb, weddingId: string): string[] =>
  db
    .select({ profile: weddingHosts.osnProfileId })
    .from(weddingHosts)
    .where(eq(weddingHosts.weddingId, weddingId))
    .all()
    .map((row) => row.profile)
    .toSorted();

type Rows = Record<string, Array<Record<string, unknown>>>;

/** Every row of every table but the replay's own holds, without the columns `drop` names for a table. */
export function rowsOf(
  db: TestDb,
  drop: Readonly<Record<string, ReadonlyArray<string>>> = {},
): Rows {
  const names = db.all<{ name: string }>(
    sql.raw(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> 'wedding_replay_holds' ORDER BY name",
    ),
  );
  return Object.fromEntries(
    names.map(({ name }) => [
      name,
      db
        .all<Record<string, unknown>>(sql.raw(`SELECT * FROM "${name}" ORDER BY rowid`))
        .map((row) =>
          Object.fromEntries(
            Object.entries(row).filter(([column]) => !(drop[name] ?? []).includes(column)),
          ),
        ),
    ]),
  );
}

/** `rows` as a run's sign-out leaves them: no session but a revoke mark, no link's address and no waiting guest email. */
export const signedOut = (rows: Rows): Rows => ({
  ...rows,
  organiser_sessions: rows.organiser_sessions!.filter((row) => String(row.id).startsWith("osr_")),
  sessions: [],
  guest_mail_waiting: [],
  guest_account_links: rows.guest_account_links!.map((row) =>
    Object.assign({}, row, { account_email: null }),
  ),
});

export const digestStopped = (
  weddingId: string,
  profileId: string,
  atMs: number,
): DeletionRecord => ({ v: 1, kind: "rsvp_digest_stopped", at: atMs, weddingId, profileId });

export const unlinked = (
  weddingId: string,
  guestId: string,
  osnAccountId: string,
  atMs: number,
): DeletionRecord => ({ v: 1, kind: "guest_unlinked", at: atMs, weddingId, guestId, osnAccountId });

export const unsubscribed = (
  weddingId: string,
  emailHash: string,
  osnAccountId: string | null,
  atMs: number,
): DeletionRecord => ({
  v: 1,
  kind: "guest_unsubscribed",
  at: atMs,
  weddingId,
  mailbox: mailboxKey(emailHash),
  osnAccountId,
});

export const linksRemoved = (atMs: number, doneAt?: number): DeletionRecord => ({
  v: 1,
  kind: "guest_links_removed",
  at: atMs,
  accountId: ACCOUNT,
  profileIds: [...PROFILES],
  ...(doneAt === undefined ? {} : { doneAt }),
});

export const codeReplaced = (
  weddingId: string,
  familyId: string,
  atMs: number,
): DeletionRecord => ({ v: 1, kind: "household_code_replaced", at: atMs, weddingId, familyId });

/** A re-mint in `codeStyle` (null: one that failed), whose last batch answered at `doneAt`. */
export const codesReminted = (
  weddingId: string,
  codeStyle: "simple" | "secure" | null,
  atMs: number,
  doneAt = atMs,
): DeletionRecord => ({
  v: 1,
  kind: "household_codes_reminted",
  at: atMs,
  weddingId,
  codeStyle,
  doneAt,
});

export const emailRemoved = (weddingId: string, guestId: string, atMs: number): DeletionRecord => ({
  v: 1,
  kind: "guest_email_removed",
  at: atMs,
  weddingId,
  guestId,
});

export const outcome = (fields: Partial<ErasureOutcome> = {}): ErasureOutcome => ({
  deletedWeddings: [],
  removedSeats: [],
  unsettledWeddings: [],
  cleanUp: "done",
  finished: true,
  ...fields,
});

export const erasure = (
  kind: "account_erased" | "cire_data_erased" | "organiser_data_removed",
  atMs: number,
  outcomeOf?: ErasureOutcome,
): DeletionRecord => {
  const head = {
    v: 1 as const,
    at: atMs,
    accountId: ACCOUNT,
    profileIds: [...PROFILES],
    ...(outcomeOf === undefined ? {} : { outcome: outcomeOf }),
  };
  return kind === "account_erased"
    ? { ...head, kind }
    : { ...head, kind, deleteEverything: true, deleteActions: [] };
};

/** A bucket holding the restore stop and `records`, written in order. */
export async function bucketWith(
  records: ReadonlyArray<DeletionRecord>,
): Promise<DeletionRecordBucket> {
  const bucket = memoryDeletionRecordBucket();
  await bucket.put(SWEEP_STOP_KEY, "restore\n");
  const store = r2DeletionRecordStore(bucket);
  // oxlint-disable-next-line no-await-in-loop -- in order
  for (const record of records) await Effect.runPromise(store.write(record));
  return bucket;
}

export interface ReplayCall {
  readonly aiExpected?: boolean;
  readonly dryRun?: boolean;
  readonly budget?: number;
  readonly untilMs?: number;
}

export const replayInput = (
  bucket: DeletionRecordBucket,
  call: ReplayCall = {},
  cursor: string | null = null,
) => ({
  bucket,
  sinceMs: SINCE_MS,
  untilMs: call.untilMs ?? UNTIL_MS,
  run: NOW_MS,
  dryRun: call.dryRun ?? false,
  cursor,
  nowMs: NOW_MS,
  aiExpected: call.aiExpected ?? false,
  supportExpected: false,
  ...(call.budget === undefined ? {} : { statementBudget: call.budget }),
});

/** Runs a replay to its end and answers its counts, only those above zero. */
export async function replayed(
  db: TestDb,
  bucket: DeletionRecordBucket,
  call: ReplayCall = {},
): Promise<Record<string, Record<string, number>>> {
  const sum: Record<string, Record<string, number>> = {};
  let cursor: string | null = null;
  do {
    // oxlint-disable-next-line no-await-in-loop -- each call takes the last one's cursor
    const result: CireReplayResult = await run(
      db,
      replayCireRecords(replayInput(bucket, call, cursor)),
    );
    for (const [kind, byOutcome] of Object.entries(result.counts)) {
      for (const [counted, n] of Object.entries(byOutcome)) {
        if (n > 0) sum[kind] = { ...sum[kind], [counted]: (sum[kind]?.[counted] ?? 0) + n };
      }
    }
    cursor = result.cursor;
  } while (cursor !== null);
  return sum;
}

/**
 * A dry run, then a live one, on the same rows: the dry run writes nothing and
 * counts what the live one then does. Answers that count.
 */
export async function dryThenLive(
  db: TestDb,
  bucket: DeletionRecordBucket,
  call: ReplayCall = {},
): Promise<{
  readonly dry: Record<string, Record<string, number>>;
  readonly live: Record<string, Record<string, number>>;
  readonly dryWrote: boolean;
}> {
  const before = JSON.stringify(rowsOf(db));
  const dry = await replayed(db, bucket, { ...call, dryRun: true });
  const dryWrote = JSON.stringify(rowsOf(db)) !== before;
  return { dry, live: await replayed(db, bucket, call), dryWrote };
}

/** What a run left for the operator, by reason and subject. */
export async function operatorEntries(bucket: DeletionRecordBucket) {
  const list = await bucket.get(operatorListKey(SINCE_MS, NOW_MS));
  if (list === null) return [];
  const { entries } = JSON.parse(await list.text()) as { entries: OperatorEntry[] };
  return entries.map(({ reason, subject }) => ({ reason, subject }));
}
