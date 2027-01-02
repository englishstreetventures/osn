import { describe, expect, it } from "bun:test";

import {
  emailSuppressions,
  families,
  guestAccountLinks,
  guests,
  organiserSessions,
  registrySettings,
  sessions as householdSessions,
  weddingHosts,
  weddingReplayHolds,
  weddings,
} from "@cire/db";
import {
  type DeletionRecord,
  type ErasureOutcome,
  r2DeletionRecordStore,
} from "@shared/db-utils/deletion-records";
import {
  type DeletionRecordBucket,
  HOLDS_LIST_KEY,
  memoryDeletionRecordBucket,
  type OperatorEntry,
  operatorListKey,
  type ReplayCounts,
  REPLAY_MAX_RECORDS,
  SWEEP_STOP_KEY,
} from "@shared/db-utils/deletion-replay";
import { Temporal } from "@shared/temporal";
import { eq, inArray, sql } from "drizzle-orm";
import { Cause, Effect, Exit, Option } from "effect";

import { DbService } from "../../src/db";
import { createDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { erasureOutcome } from "../../src/lib/deletion-records";
import { CIRE_METRICS } from "../../src/metrics";
import { runCire } from "../../src/observability";
import {
  accountErasureService,
  erasureProgress,
  REPLAY_ERASURE_COST,
} from "../../src/services/account-erasure";
import { accountLinkService } from "../../src/services/account-link";
import {
  CIRE_REPLAY_BUDGET_FLOOR,
  CIRE_REPLAY_COST,
  CIRE_REPLAY_DRY_COST,
  CIRE_REPLAY_RELEASE_MAX,
  CIRE_REPLAY_STATEMENT_BUDGET,
  CireReplayDbError,
  type CireReplayResult,
  releaseCireHolds,
  replayCireRecords,
  SweepsNotStopped,
} from "../../src/services/deletion-replay";
import {
  addressKey,
  hashGuestEmail,
  mailboxKey,
  seatStopKey,
} from "../../src/services/email-suppression";
import { guestCommsService } from "../../src/services/guest-comms";
import { guestEmailService } from "../../src/services/guest-email";
import { weddingLifecycleService } from "../../src/services/wedding-lifecycle";
import { beforeStatement, recordStatements } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { captureSpans } from "../test-helpers/capture-spans";
import { fullWeddingStatements } from "../test-helpers/full-wedding";
import { counterValue } from "../test-helpers/metrics-harness";
import { insertWedding } from "../test-helpers/wedding";

const S = 1_000;
const MIN = 60 * S;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const SINCE_MS = Temporal.Instant.from("2026-12-01T00:00:00.000Z").epochMilliseconds;
const UNTIL_MS = SINCE_MS + 6 * HOUR;
const NOW_MS = UNTIL_MS + HOUR;
const RUN = NOW_MS;
const SEEDED = Temporal.Instant.fromEpochMilliseconds(SINCE_MS - 90 * DAY);
const RESTORE_WINDOW_MS = 7 * DAY;
const at = (minutes: number): number => SINCE_MS + minutes * MIN + 789;
const seconds = (ms: number): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(Math.floor(ms / S) * S);

const ACCOUNT = "acc_erased";
const P = "usr_erased";
const P2 = "usr_erased_second";
const PROFILES = [P, P2];
const Q = "usr_other_owner";
const BYSTANDER_ACCOUNT = "acc_bystander";
const B = "usr_bystander";
const BYSTANDER_WEDDING = "w_bystander";

type Role = "owner" | "editor" | "viewer";

const makeDb = (): TestDb => createDb(":memory:");

const run = <A, E>(db: TestDb, effect: Effect.Effect<A, E, DbService>) =>
  Effect.runPromise(effect.pipe(Effect.provideService(DbService, db)));

function wedding(
  db: TestDb,
  id: string,
  deletedAt: Temporal.Instant | null = null,
  deletedBy?: string,
) {
  insertWedding(db, {
    id,
    slug: `slug-${id}`,
    displayName: `Wedding ${id}`,
    createdAt: SEEDED,
    deletedAt,
    deletedByOsnProfileId: deletedBy ?? (deletedAt === null ? null : Q),
  });
}

function seat(db: TestDb, weddingId: string, profile: string, role: Role, daysAgo = 30) {
  db.insert(weddingHosts)
    .values({
      id: `whost_${weddingId}_${profile}`,
      weddingId,
      osnProfileId: profile,
      addedByOsnProfileId: profile,
      role,
      createdAt: Temporal.Instant.fromEpochMilliseconds(SINCE_MS - daysAgo * DAY),
    })
    .run();
}

function signedIn(db: TestDb, profile: string) {
  db.insert(organiserSessions)
    .values({
      id: `oss_${profile}`,
      token: `tok_${profile}`,
      osnProfileId: profile,
      osnSub: "sub",
      expiresAt: Temporal.Instant.fromEpochMilliseconds(NOW_MS + DAY),
      createdAt: SEEDED,
    })
    .run();
}

function seedNamed(
  db: TestDb,
  w: string,
  owner: string,
  profile: string,
  linkAccount: string,
  now = SEEDED,
) {
  for (const statement of fullWeddingStatements(w, { owner, now })) db.run(statement);
  for (const statement of [
    `UPDATE weddings SET updated_by_osn_profile_id = '${profile}' WHERE id = '${w}'`,
    `UPDATE guests SET email_attested_by_osn_profile_id = '${profile}' WHERE id = 'gst_${w}'`,
    `UPDATE directory_vendors SET claimed_by_profile_id = '${profile}' WHERE id = 'dv_${w}'`,
    `UPDATE registry_settings SET stripe_connected_by_osn_profile_id = '${profile}' WHERE wedding_id = '${w}'`,
    `UPDATE rsvps SET recorded_by_osn_profile_id = '${profile}', submitted_by_guest_id = 'gst_${w}', submitted_via_link = 1 WHERE id = 'rsvp_${w}'`,
    `UPDATE rsvp_changes SET actor_osn_profile_id = '${profile}' WHERE wedding_id = '${w}'`,
    `UPDATE vendor_enquiries SET created_by = '${profile}', zap_chat_id = 'chat_${w}' WHERE id = 'enq_${w}'`,
    `UPDATE guest_account_links SET osn_account_id = '${linkAccount}', osn_profile_id = '${profile}' WHERE id = 'gal_${w}'`,
  ]) {
    db.run(sql.raw(statement));
  }
  if (profile !== owner) seat(db, w, profile, "editor");
}

function seedBystander(db: TestDb) {
  seedNamed(db, BYSTANDER_WEDDING, B, B, BYSTANDER_ACCOUNT);
  signedIn(db, B);
}

function seedAccount(db: TestDb, opts: { qOwnsShared?: boolean } = {}) {
  wedding(db, "w_sole");
  seat(db, "w_sole", P, "owner", 40);
  seat(db, "w_sole", Q, "viewer");
  wedding(db, "w_shared");
  seat(db, "w_shared", P, "owner", 30);
  if (opts.qOwnsShared ?? true) seat(db, "w_shared", Q, "owner", 20);
  seedNamed(db, "w_lower", Q, P2, ACCOUNT);
  signedIn(db, P);
  signedIn(db, P2);
  seedBystander(db);
}

async function seedGuest(
  db: TestDb,
  w: string,
  guestId: string,
  address: string,
  source: "guest" | "organiser_attested",
) {
  wedding(db, w);
  seat(db, w, Q, "owner");
  db.insert(families)
    .values({
      id: `fam_${guestId}`,
      weddingId: w,
      publicId: `CODE-${guestId.toUpperCase()}`,
      familyName: "Family",
      createdAt: SEEDED,
      updatedAt: SEEDED,
    })
    .run();
  db.insert(guests)
    .values({
      id: guestId,
      familyId: `fam_${guestId}`,
      firstName: "Ada",
      createdAt: SEEDED,
      updatedAt: SEEDED,
      email: address,
      emailSource: source,
      emailHash: await hashGuestEmail(w, address),
      emailConsentAt: SEEDED,
      emailConsentVersion: "guest-email-2026-10-21",
    })
    .run();
}

const TABLE_NAMES = (db: TestDb) =>
  db
    .all<{ name: string }>(
      sql.raw(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      ),
    )
    .map((row) => row.name);

function rowsOf(
  db: TestDb,
  drop: Readonly<Record<string, ReadonlyArray<string>>> = {},
): Record<string, Array<Record<string, unknown>>> {
  return Object.fromEntries(
    TABLE_NAMES(db)
      .filter((name) => name !== "wedding_replay_holds")
      .map((name) => [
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

function signedOut<T extends Record<string, Array<Record<string, unknown>>>>(rows: T): T {
  return {
    ...rows,
    organiser_sessions: rows.organiser_sessions!.filter((row) => String(row.id).startsWith("osr_")),
    sessions: [],
    ...("guest_mail_waiting" in rows ? { guest_mail_waiting: [] } : {}),
    guest_account_links: rows.guest_account_links!.map((row) =>
      Object.fromEntries(
        Object.entries(row).map(([column, value]) => [
          column,
          column === "account_email" ? null : value,
        ]),
      ),
    ),
  };
}

function sessionsTheRecordsLeave(db: TestDb): () => string[] {
  const held = db.select().from(organiserSessions).all();
  const client = db.$client;
  const query = client.query.bind(client);
  let signOuts = 0;
  let putBack = false;
  let left: string[] = [];
  Object.defineProperty(client, "query", {
    configurable: true,
    value: (text: string) => {
      const inSignOut = /^delete from "(sessions|guest_mail_waiting)"/.test(text);
      if (signOuts === 1 && !putBack && held.length > 0 && !inSignOut) {
        putBack = true;
        db.insert(organiserSessions).values(held).onConflictDoNothing().run();
      }
      if (text.startsWith('delete from "organiser_sessions" where substr(')) {
        signOuts += 1;
        if (signOuts === 2) left = sessionsOf(db);
      }
      return query(text);
    },
  });
  return () => left;
}

function bystanderRows(db: TestDb) {
  return Object.fromEntries(
    TABLE_NAMES(db).map((name) => [
      name,
      db
        .all<Record<string, unknown>>(sql.raw(`SELECT * FROM "${name}" ORDER BY rowid`))
        .filter((row) => JSON.stringify(row).includes("bystander")),
    ]),
  );
}

const weddingRow = (db: TestDb, id: string) =>
  db.select().from(weddings).where(eq(weddings.id, id)).get();

const seatsOf = (db: TestDb, weddingId: string) =>
  db
    .select({ profile: weddingHosts.osnProfileId, role: weddingHosts.role })
    .from(weddingHosts)
    .where(eq(weddingHosts.weddingId, weddingId))
    .all()
    .toSorted((a, b) => a.profile.localeCompare(b.profile));

const holdsOf = (db: TestDb) =>
  db
    .select({
      weddingId: weddingReplayHolds.weddingId,
      deletedAt: weddingReplayHolds.deletedAt,
      releasedAt: weddingReplayHolds.releasedAt,
      key: weddingReplayHolds.key,
    })
    .from(weddingReplayHolds)
    .all();

const sessionsOf = (db: TestDb) =>
  db
    .select({ profile: organiserSessions.osnProfileId })
    .from(organiserSessions)
    .all()
    .map((row) => row.profile)
    .toSorted();

const connectorOf = (db: TestDb, weddingId: string) =>
  db
    .select({ connector: registrySettings.stripeConnectedByOsnProfileId })
    .from(registrySettings)
    .where(eq(registrySettings.weddingId, weddingId))
    .get()?.connector;

const linkCount = (db: TestDb, w: string) =>
  db.all<{ n: number }>(
    sql.raw(`SELECT count(*) AS n FROM guest_account_links WHERE wedding_id = '${w}'`),
  )[0]?.n;

const linkedAt = (db: TestDb, w: string, atMs: number) =>
  db.run(
    sql.raw(
      `UPDATE guest_account_links SET linked_at = ${Math.floor(atMs / S)} WHERE id = 'gal_${w}'`,
    ),
  );

const linkMarks = (db: TestDb) =>
  db.all<{ id: string; v: number }>(
    sql.raw(
      "SELECT id, submitted_via_link AS v FROM rsvps WHERE id IN ('rsvp_w_links', 'rsvp_w_linked_later') ORDER BY id",
    ),
  );

const SCOPE = {
  account_erased: "account",
  cire_data_erased: "all_but_payout",
  organiser_data_removed: "host",
} as const;
type ErasureKind = keyof typeof SCOPE;

function erasure(
  kind: ErasureKind,
  atMs: number,
  outcome?: ErasureOutcome,
  profileIds: ReadonlyArray<string> = PROFILES,
): DeletionRecord {
  const head = { v: 1 as const, at: atMs, accountId: ACCOUNT, profileIds: [...profileIds] };
  const record: DeletionRecord =
    kind === "account_erased"
      ? { ...head, kind }
      : { ...head, kind, deleteEverything: true, deleteActions: [] };
  return outcome === undefined ? record : ({ ...record, outcome } as DeletionRecord);
}

const outcome = (fields: Partial<ErasureOutcome>): ErasureOutcome => ({
  deletedWeddings: [],
  removedSeats: [],
  unsettledWeddings: [],
  cleanUp: "not_run",
  finished: false,
  ...fields,
});

async function liveErase(db: TestDb, kind: ErasureKind, atMs: number): Promise<DeletionRecord> {
  const progress = erasureProgress();
  const { result } = await run(
    db,
    accountErasureService.eraseWithOutcomes(
      {
        accountId: ACCOUNT,
        profileIds: PROFILES,
        scope: SCOPE[kind],
        now: Temporal.Instant.fromEpochMilliseconds(atMs),
        aiExpected: false,
        supportExpected: false,
      },
      progress,
    ),
  );
  return erasure(kind, atMs, erasureOutcome(progress, result.status === "done"));
}

async function liveDelete(db: TestDb, weddingId: string, profileId: string, atMs: number) {
  await run(
    db,
    weddingLifecycleService.softDelete({
      weddingId,
      osnProfileId: profileId,
      confirmSlug: `slug-${weddingId}`,
      now: Temporal.Instant.fromEpochMilliseconds(atMs),
    }),
  );
  return deleted(weddingId, profileId, atMs);
}

async function liveRestore(db: TestDb, weddingId: string, profileId: string, atMs: number) {
  await run(
    db,
    weddingLifecycleService.restore({
      weddingId,
      osnProfileId: profileId,
      now: Temporal.Instant.fromEpochMilliseconds(atMs),
    }),
  );
  return restored(weddingId, profileId, atMs);
}

const deleted = (weddingId: string, profileId: string, atMs: number): DeletionRecord => ({
  v: 1,
  kind: "wedding_deleted",
  at: atMs,
  weddingId,
  profileId,
});

const restored = (weddingId: string, profileId: string, atMs: number): DeletionRecord => ({
  v: 1,
  kind: "wedding_restored",
  at: atMs,
  weddingId,
  profileId,
});

const emailRemoved = (weddingId: string, guestId: string, atMs: number): DeletionRecord => ({
  v: 1,
  kind: "guest_email_removed",
  at: atMs,
  weddingId,
  guestId,
});

const unsubscribeRecord = (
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

const linksRemoved = (atMs: number, profileIds = PROFILES): DeletionRecord => ({
  v: 1,
  kind: "guest_links_removed",
  at: atMs,
  accountId: ACCOUNT,
  profileIds: [...profileIds],
});

async function bucketWith(
  records: ReadonlyArray<DeletionRecord>,
  opts: { stop?: boolean } = {},
): Promise<{ bucket: DeletionRecordBucket; keys: string[] }> {
  const bucket = memoryDeletionRecordBucket();
  if (opts.stop ?? true) await bucket.put(SWEEP_STOP_KEY, "restore\n");
  const store = r2DeletionRecordStore(bucket);
  const keys: string[] = [];
  for (const record of records) keys.push((await Effect.runPromise(store.write(record))).key);
  return { bucket, keys };
}

interface Call {
  readonly dryRun?: boolean;
  readonly cursor?: string | null;
  readonly budget?: number;
  readonly aiExpected?: boolean;
}

const replayInput = (bucket: DeletionRecordBucket, call: Call = {}) => ({
  bucket,
  sinceMs: SINCE_MS,
  untilMs: UNTIL_MS,
  run: RUN,
  dryRun: call.dryRun ?? false,
  cursor: call.cursor ?? null,
  nowMs: NOW_MS,
  aiExpected: call.aiExpected ?? false,
  supportExpected: false,
  ...(call.budget === undefined ? {} : { statementBudget: call.budget }),
});

const replay = (db: TestDb, bucket: DeletionRecordBucket, call: Call = {}) =>
  run(db, replayCireRecords(replayInput(bucket, call)));

async function replayAll(
  db: TestDb,
  bucket: DeletionRecordBucket,
  call: Call = {},
): Promise<CireReplayResult[]> {
  const results: CireReplayResult[] = [];
  let cursor: string | null = null;
  do {
    const result: CireReplayResult = await replay(db, bucket, { ...call, cursor });
    results.push(result);
    cursor = result.cursor;
  } while (cursor !== null);
  return results;
}

const tally = (counts: ReplayCounts<string>) =>
  Object.fromEntries(
    Object.entries(counts).flatMap(([kind, byOutcome]) => {
      const kept = Object.entries(byOutcome).filter(([, n]) => n > 0);
      return kept.length === 0 ? [] : [[kind, Object.fromEntries(kept)]];
    }),
  );

const tallyAll = (results: ReadonlyArray<CireReplayResult>) => {
  const sum: Record<string, Record<string, number>> = {};
  for (const result of results) {
    for (const [kind, byOutcome] of Object.entries(tally(result.counts))) {
      for (const [counted, n] of Object.entries(byOutcome as Record<string, number>)) {
        sum[kind] = { ...sum[kind], [counted]: (sum[kind]?.[counted] ?? 0) + n };
      }
    }
  }
  return sum;
};

async function readList(
  bucket: DeletionRecordBucket,
  key: string,
): Promise<OperatorEntry[] | null> {
  const object = await bucket.get(key);
  if (object === null) return null;
  return (JSON.parse(await object.text()) as { entries: OperatorEntry[] }).entries;
}

async function operatorEntries(bucket: DeletionRecordBucket) {
  const entries = (await readList(bucket, operatorListKey(SINCE_MS, RUN))) ?? [];
  return entries.map((e) => ({ reason: e.reason, subject: e.subject, key: e.key, kind: e.kind }));
}

async function bucketObjects(bucket: DeletionRecordBucket) {
  const { objects } = await bucket.list({});
  return Promise.all(
    objects.map(async ({ key }) => [key, await (await bucket.get(key))!.text()] as const),
  );
}

const ERASED_ONCE_COST =
  REPLAY_ERASURE_COST.deleteWeddings +
  REPLAY_ERASURE_COST.removeSeats +
  CIRE_REPLAY_COST.holdDeleted +
  REPLAY_ERASURE_COST.cleanUp.account +
  REPLAY_ERASURE_COST.clearDeleters +
  REPLAY_ERASURE_COST.endSessions;

describe("each kind replays its live call on the rows restored to before it", () => {
  for (const kind of ["account_erased", "organiser_data_removed", "cire_data_erased"] as const) {
    it(`${kind} leaves the rows its live call left`, async () => {
      const live = makeDb();
      seedAccount(live);
      const record = await liveErase(live, kind, at(30));
      expect(record).toMatchObject({
        outcome: { deletedWeddings: ["w_sole"], cleanUp: "done", finished: true },
      });

      const db = makeDb();
      seedAccount(db);
      const bystander = bystanderRows(db);
      const { bucket } = await bucketWith([record]);
      const left = sessionsTheRecordsLeave(db);
      const [result] = await replayAll(db, bucket);

      expect(tally(result!.counts)).toEqual({ [kind]: { applied: 1 } });
      expect(left()).toEqual(sessionsOf(live));
      expect(rowsOf(db)).toEqual(signedOut(rowsOf(live)));
      expect(bystanderRows(db)).toEqual(signedOut(bystander));
      expect(await operatorEntries(bucket)).toEqual([]);
    });
  }

  it("guest_links_removed clears submitted_via_link then deletes only the account's links", async () => {
    const seed = (db: TestDb) => {
      seedNamed(db, "w_links", Q, P, ACCOUNT);
      seedBystander(db);
    };
    const live = makeDb();
    seed(live);
    await run(
      live,
      accountLinkService.removeForAccount({ accountId: ACCOUNT, profileIds: PROFILES }),
    );

    const db = makeDb();
    seed(db);
    const bystander = bystanderRows(db);
    const { bucket } = await bucketWith([linksRemoved(at(30))]);
    const [result] = await replayAll(db, bucket);

    expect(tally(result!.counts)).toEqual({ guest_links_removed: { applied: 1 } });
    expect(linkCount(db, "w_links")).toBe(0);
    expect(
      db.all<{ v: number }>(
        sql.raw("SELECT submitted_via_link AS v FROM rsvps WHERE id = 'rsvp_w_links'"),
      ),
    ).toEqual([{ v: 0 }]);
    expect(linkCount(db, BYSTANDER_WEDDING)).toBe(1);
    expect(rowsOf(db)).toEqual(signedOut(rowsOf(live)));
    expect(bystanderRows(db)).toEqual(signedOut(bystander));
  });

  it("wedding_deleted soft-deletes at the record's time, names its deleter, and holds the wedding", async () => {
    const seed = (db: TestDb) => {
      wedding(db, "w_del");
      seat(db, "w_del", P, "owner");
      seat(db, "w_del", Q, "owner");
      seedBystander(db);
    };
    const live = makeDb();
    seed(live);
    const record = await liveDelete(live, "w_del", P, at(30));

    const db = makeDb();
    seed(db);
    const bystander = bystanderRows(db);
    const { bucket } = await bucketWith([record]);
    const [result] = await replayAll(db, bucket);

    expect(tally(result!.counts)).toEqual({ wedding_deleted: { applied: 1 } });
    expect(rowsOf(db)).toEqual(signedOut(rowsOf(live)));
    expect(weddingRow(db, "w_del")).toMatchObject({ deletedByOsnProfileId: P });
    expect(weddingRow(db, "w_del")?.deletedAt).toEqual(seconds(at(30)));
    expect(bystanderRows(db)).toEqual(signedOut(bystander));
  });

  it("wedding_restored restores the wedding inside its window as at the record's time, and ends its hold", async () => {
    const seed = (db: TestDb) => {
      wedding(db, "w_res", Temporal.Instant.fromEpochMilliseconds(SINCE_MS - DAY), P);
      seat(db, "w_res", P, "owner");
      seedBystander(db);
    };
    const live = makeDb();
    seed(live);
    const record = await liveRestore(live, "w_res", P, at(30));

    const db = makeDb();
    seed(db);
    const { bucket } = await bucketWith([record]);
    const [result] = await replayAll(db, bucket);

    expect(tally(result!.counts)).toEqual({ wedding_restored: { applied: 1 } });
    expect(rowsOf(db)).toEqual(signedOut(rowsOf(live)));
    expect(result!.holdsPlaced).toBe(1);
    expect(result!.held).toBe(0);
    expect(await readList(bucket, HOLDS_LIST_KEY)).toEqual([]);
  });

  it.each([
    ["wedding_deleted", deleted, false],
    ["wedding_deleted", deleted, true],
    ["wedding_restored", restored, false],
    ["wedding_restored", restored, true],
  ] as const)(
    "%s goes to the operator when the stored deletion time names no moment",
    async (kind, record, dryRun) => {
      const db = makeDb();
      wedding(db, "w_bad", seconds(SINCE_MS - DAY), P);
      seat(db, "w_bad", P, "owner");
      db.run(sql`UPDATE weddings SET deleted_at = 'not a time' WHERE id = 'w_bad'`);
      const { bucket } = await bucketWith([record("w_bad", P, at(30))]);
      const result = await replay(db, bucket, { dryRun });
      expect(tally(result.counts)).toEqual({ [kind]: { needs_operator: 1 } });
      expect(
        db.all(sql`SELECT deleted_at AS at, deleted_by_osn_profile_id AS actor FROM weddings`),
      ).toEqual([{ at: "not a time", actor: P }]);
    },
  );

  const unsubscribed = async (db: TestDb, weddingId: string, guestId: string, address: string) =>
    db
      .insert(emailSuppressions)
      .values({
        id: `sup_${guestId}`,
        weddingId,
        emailHash: mailboxKey(await hashGuestEmail(weddingId, address)),
        guestId,
        reason: "unsubscribed",
        createdAt: Temporal.Instant.fromEpochMilliseconds(at(0)),
      })
      .run();

  it("guest_email_removed removes whichever address the restored row holds", async () => {
    const live = makeDb();
    await seedGuest(live, "w_guest", "gst_ada", "ada@example.test", "guest");
    await unsubscribed(live, "w_guest", "gst_ada", "ada@example.test");
    seedBystander(live);
    await run(
      live,
      guestEmailService.removeOwn({
        guestId: "gst_ada",
        weddingId: "w_guest",
        email: "ada@example.test",
        rsvpClosed: false,
      }),
    );
    const record = emailRemoved("w_guest", "gst_ada", at(30));
    const times = { guests: ["updated_at"], email_suppressions: ["id", "created_at"] };

    const db = makeDb();
    await seedGuest(db, "w_guest", "gst_ada", "ada@example.test", "guest");
    await unsubscribed(db, "w_guest", "gst_ada", "ada@example.test");
    seedBystander(db);
    const bystander = bystanderRows(db);
    const { bucket } = await bucketWith([record]);
    const [result] = await replayAll(db, bucket);
    expect(tally(result!.counts)).toEqual({ guest_email_removed: { applied: 1 } });
    expect(rowsOf(db, times)).toEqual(signedOut(rowsOf(live, times)));
    expect(
      db
        .select({ guestId: emailSuppressions.guestId, reason: emailSuppressions.reason })
        .from(emailSuppressions)
        .where(eq(emailSuppressions.weddingId, "w_guest"))
        .orderBy(emailSuppressions.reason)
        .all(),
    ).toEqual([
      { guestId: "gst_ada", reason: "guest_removed_own" },
      { guestId: null, reason: "unsubscribed" },
    ]);
    expect(
      db
        .select({ at: emailSuppressions.createdAt })
        .from(emailSuppressions)
        .where(eq(emailSuppressions.reason, "guest_removed_own"))
        .all(),
    ).toEqual([{ at: seconds(at(30)) }]);
    expect(bystanderRows(db)).toEqual(signedOut(bystander));

    const other = makeDb();
    await seedGuest(other, "w_guest", "gst_ada", "bea@example.test", "organiser_attested");
    const second = await bucketWith([record]);
    await replayAll(other, second.bucket);
    expect(other.select().from(guests).where(eq(guests.id, "gst_ada")).get()).toMatchObject({
      email: null,
      emailHash: null,
      emailSource: null,
      emailConsentAt: null,
    });
    expect(
      other
        .select({ hash: emailSuppressions.emailHash, reason: emailSuppressions.reason })
        .from(emailSuppressions)
        .all(),
    ).toEqual([
      {
        hash: addressKey(await hashGuestEmail("w_guest", "bea@example.test")),
        reason: "guest_removed",
      },
    ]);
  });

  it("guest_email_removed leaves an address the guest gave from the second after the removal, a removal in the minute before the restore point included, and sends the guest to the operator refused, live or dry", async () => {
    const givenAt = async (
      db: TestDb,
      guestId: string,
      address: string,
      source: "guest" | "organiser_attested",
      consentAt: number,
    ) =>
      db
        .update(guests)
        .set({
          email: address,
          emailHash: await hashGuestEmail(`w_${guestId}`, address),
          emailSource: source,
          emailConsentAt: Temporal.Instant.fromEpochMilliseconds(consentAt),
        })
        .where(eq(guests.id, guestId))
        .run();
    const db = makeDb();
    await seedGuest(db, "w_gst_old", "gst_old", "old@example.test", "guest");
    await seedGuest(db, "w_gst_new", "gst_new", "old@example.test", "guest");
    await seedGuest(db, "w_gst_put", "gst_put", "old@example.test", "guest");
    await givenAt(db, "gst_old", "restored@example.test", "guest", at(10) - S);
    await givenAt(db, "gst_new", "given-later@example.test", "guest", SINCE_MS - 30 * S);
    await givenAt(db, "gst_put", "put-back@example.test", "organiser_attested", UNTIL_MS + MIN);
    await unsubscribed(db, "w_gst_new", "gst_new", "given-later@example.test");
    seedBystander(db);
    const bystander = bystanderRows(db);
    const later = db.select().from(guests).where(eq(guests.id, "gst_new")).get();
    const { bucket, keys } = await bucketWith([
      emailRemoved("w_gst_new", "gst_new", SINCE_MS - 30 * S - 500),
      emailRemoved("w_gst_old", "gst_old", at(10)),
      emailRemoved("w_gst_put", "gst_put", at(30)),
    ]);
    const counted = { guest_email_removed: { applied: 2, refused: 1 } };

    expect(tallyAll(await replayAll(db, bucket, { dryRun: true }))).toEqual(counted);
    expect(tallyAll(await replayAll(db, bucket))).toEqual(counted);
    expect(db.select().from(guests).where(eq(guests.id, "gst_new")).get()).toEqual(later);
    for (const cleared of ["gst_old", "gst_put"]) {
      expect(db.select().from(guests).where(eq(guests.id, cleared)).get()).toMatchObject({
        email: null,
        emailSource: null,
        emailConsentAt: null,
      });
    }
    expect(
      db
        .select({
          guest: emailSuppressions.guestId,
          hash: emailSuppressions.emailHash,
          reason: emailSuppressions.reason,
        })
        .from(emailSuppressions)
        .where(inArray(emailSuppressions.weddingId, ["w_gst_old", "w_gst_new", "w_gst_put"]))
        .all()
        .toSorted((a, b) => String(a.guest).localeCompare(String(b.guest))),
    ).toEqual([
      {
        guest: "gst_new",
        hash: mailboxKey(await hashGuestEmail("w_gst_new", "given-later@example.test")),
        reason: "unsubscribed",
      },
      {
        guest: "gst_old",
        hash: addressKey(await hashGuestEmail("w_gst_old", "restored@example.test")),
        reason: "guest_removed_own",
      },
      {
        guest: "gst_put",
        hash: addressKey(await hashGuestEmail("w_gst_put", "put-back@example.test")),
        reason: "guest_removed",
      },
    ]);
    expect(await operatorEntries(bucket)).toEqual([
      { reason: "refused", subject: "gst_new", key: keys[0], kind: "guest_email_removed" },
    ]);
    expect(bystanderRows(db)).toEqual(signedOut(bystander));
  });

  it("an address counts as one the removal found when given in the removal's own second, or with no stamp or no source", async () => {
    const db = makeDb();
    await seedGuest(db, "w_edge", "gst_edge", "edge@example.test", "guest");
    await seedGuest(db, "w_unstamped", "gst_unstamped", "unstamped@example.test", "guest");
    await seedGuest(db, "w_unsourced", "gst_unsourced", "unsourced@example.test", "guest");
    const stamp = (guestId: string, fields: Partial<typeof guests.$inferInsert>) =>
      db.update(guests).set(fields).where(eq(guests.id, guestId)).run();
    stamp("gst_edge", { emailConsentAt: seconds(at(10)) });
    stamp("gst_unstamped", { emailConsentAt: null });
    stamp("gst_unsourced", {
      emailSource: null,
      emailConsentAt: Temporal.Instant.fromEpochMilliseconds(UNTIL_MS + MIN),
    });
    const { bucket } = await bucketWith([
      emailRemoved("w_edge", "gst_edge", at(10)),
      emailRemoved("w_unstamped", "gst_unstamped", at(20)),
      emailRemoved("w_unsourced", "gst_unsourced", at(30)),
    ]);
    const input = replayInput(bucket);
    const dry = await run(db, replayCireRecords({ ...input, dryRun: true }));
    const live = await run(db, replayCireRecords(input));
    for (const result of [dry, live]) {
      expect(tally(result.counts)).toEqual({ guest_email_removed: { applied: 3 } });
    }
    for (const guestId of ["gst_edge", "gst_unstamped", "gst_unsourced"]) {
      expect(db.select().from(guests).where(eq(guests.id, guestId)).get()?.email).toBeNull();
    }
  });

  it("a guest's removal counts applied, unchanged when no address is left, and refused when the seat is gone, live or dry", async () => {
    const db = makeDb();
    await seedGuest(db, "w_has", "gst_has", "has@example.test", "guest");
    await seedGuest(db, "w_none", "gst_none", "none@example.test", "guest");
    db.update(guests)
      .set({
        email: null,
        emailHash: null,
        emailSource: null,
        emailConsentAt: null,
        emailConsentVersion: null,
      })
      .where(eq(guests.id, "gst_none"))
      .run();
    seedBystander(db);
    const bystander = bystanderRows(db);
    const { bucket, keys } = await bucketWith([
      emailRemoved("w_has", "gst_has", at(10)),
      emailRemoved("w_none", "gst_none", at(20)),
      emailRemoved("w_gone", "gst_gone", at(30)),
    ]);
    const counted = { guest_email_removed: { applied: 1, unchanged: 1, refused: 1 } };

    expect(tallyAll(await replayAll(db, bucket, { dryRun: true }))).toEqual(counted);
    expect(tallyAll(await replayAll(db, bucket))).toEqual(counted);
    expect(await operatorEntries(bucket)).toEqual([
      { reason: "refused", subject: "gst_gone", key: keys[2], kind: "guest_email_removed" },
    ]);
    expect(bystanderRows(db)).toEqual(signedOut(bystander));
  });
});

describe("a guest's unsubscribe, replayed on the restored rows", () => {
  const W = "w_unsub";
  const W2 = "w_unsub_other";
  const ADA = "ada@example.test";
  const ACCT = "acct@example.test";
  const LATER = Temporal.Instant.fromEpochMilliseconds(UNTIL_MS + MIN);

  const hashIn = (weddingId: string, address: string) => hashGuestEmail(weddingId, address);

  const weddingOf = (db: TestDb, w: string) => {
    wedding(db, w);
    seat(db, w, Q, "owner");
  };

  const addSeat = async (
    db: TestDb,
    w: string,
    guestId: string,
    address: string | null,
    { source = "organiser_attested", consentAt = SEEDED } = {} as {
      source?: "guest" | "organiser_attested";
      consentAt?: Temporal.Instant;
    },
  ) => {
    db.insert(families)
      .values({
        id: `fam_${guestId}`,
        weddingId: w,
        publicId: `CODE-${guestId.toUpperCase()}`,
        familyName: "Family",
        createdAt: SEEDED,
        updatedAt: SEEDED,
      })
      .run();
    db.insert(guests)
      .values({
        id: guestId,
        familyId: `fam_${guestId}`,
        firstName: "Ada",
        createdAt: SEEDED,
        updatedAt: SEEDED,
        email: address,
        emailSource: address === null ? null : source,
        emailHash: address === null ? null : await hashIn(w, address),
        emailConsentAt: address === null ? null : consentAt,
        emailConsentVersion: address === null ? null : "guest-email-2026-10-21",
      })
      .run();
  };

  const link = (
    db: TestDb,
    w: string,
    guestId: string,
    account: string,
    accountEmail: string | null,
    madeAt = SEEDED,
  ) =>
    db
      .insert(guestAccountLinks)
      .values({
        id: `gal_${guestId}`,
        guestId,
        familyId: `fam_${guestId}`,
        weddingId: w,
        osnAccountId: account,
        osnProfileId: `usr_${account}`,
        accountEmail,
        emailNoticeVersion: accountEmail === null ? null : "account-email-2026-12-15",
        mailStoppedAt: null,
        linkedAt: madeAt,
        updatedAt: madeAt,
      })
      .run();

  const stops = (db: TestDb, w: string) =>
    db
      .select({
        hash: emailSuppressions.emailHash,
        guestId: emailSuppressions.guestId,
        reason: emailSuppressions.reason,
        at: emailSuppressions.createdAt,
      })
      .from(emailSuppressions)
      .where(eq(emailSuppressions.weddingId, w))
      .all()
      .toSorted((a, b) =>
        `${a.hash} ${a.guestId ?? ""}`.localeCompare(`${b.hash} ${b.guestId ?? ""}`),
      );

  const linksOf = (db: TestDb) =>
    db
      .select({
        id: guestAccountLinks.id,
        accountEmail: guestAccountLinks.accountEmail,
        mailStoppedAt: guestAccountLinks.mailStoppedAt,
      })
      .from(guestAccountLinks)
      .all()
      .toSorted((a, b) => a.id.localeCompare(b.id));

  const addressOf = (db: TestDb, guestId: string) =>
    db.select({ email: guests.email }).from(guests).where(eq(guests.id, guestId)).get()?.email;

  const by = (stop: { hash: string; guestId: string | null }) =>
    `${stop.hash} ${stop.guestId ?? ""}`;
  const sorted = <T extends { hash: string; guestId: string | null }>(rows: T[]) =>
    rows.toSorted((a, b) => by(a).localeCompare(by(b)));

  it("P1 an address's unsubscribe leaves the rows the live one left, and stops a restored link keeping its spelling before the addresses are cleared", async () => {
    const seed = async (db: TestDb) => {
      weddingOf(db, W);
      await addSeat(db, W, "gst_a", ADA, { source: "guest" });
      await addSeat(db, W, "gst_b", ADA);
      await addSeat(db, W, "gst_c", "cy@example.test");
      link(db, W, "gst_c", "acc_c", ADA);
      weddingOf(db, W2);
      await addSeat(db, W2, "gst_other", ADA);
    };
    const live = makeDb();
    await seed(live);
    await run(
      live,
      guestCommsService.unsubscribe(
        {
          weddingId: W,
          guestId: "gst_a",
          emailHash: await hashIn(W, ADA),
          osnAccountId: null,
          sentAt: SEEDED,
        },
        Temporal.Instant.fromEpochMilliseconds(at(30)),
      ),
    );

    const db = makeDb();
    await seed(db);
    const { bucket } = await bucketWith([unsubscribeRecord(W, await hashIn(W, ADA), null, at(30))]);
    const results = await replayAll(db, bucket);

    expect(tallyAll(results)).toEqual({ guest_unsubscribed: { applied: 1 } });
    const ids = { email_suppressions: ["id"] };
    expect(rowsOf(db, ids)).toEqual(rowsOf(live, ids));
    expect(linksOf(db)).toEqual([
      { id: "gal_gst_c", accountEmail: null, mailStoppedAt: seconds(at(30)) },
    ]);
    expect(addressOf(db, "gst_other")).toBe(ADA);
    expect(await operatorEntries(bucket)).toEqual([]);
  });

  it("P2 an account's unsubscribe stops the account's links made before it, and none made since", async () => {
    const db = makeDb();
    weddingOf(db, W);
    await addSeat(db, W, "gst_a", ADA);
    link(db, W, "gst_a", "acc_x", ACCT);
    await addSeat(db, W, "gst_b", "bo@example.test");
    link(db, W, "gst_b", "acc_x", ACCT, Temporal.Instant.fromEpochMilliseconds(UNTIL_MS));
    const { bucket } = await bucketWith([
      unsubscribeRecord(W, await hashIn(W, ACCT), "acc_x", at(30)),
    ]);

    expect(tallyAll(await replayAll(db, bucket))).toEqual({ guest_unsubscribed: { applied: 1 } });
    const t = seconds(at(30));
    expect(stops(db, W)).toEqual(
      sorted([
        {
          hash: mailboxKey(await hashIn(W, ACCT)),
          guestId: null,
          reason: "account_stopped",
          at: t,
        },
        {
          hash: seatStopKey(await hashIn(W, ADA)),
          guestId: null,
          reason: "account_stopped",
          at: t,
        },
        {
          hash: seatStopKey(await hashIn(W, ADA)),
          guestId: "gst_a",
          reason: "account_stopped",
          at: t,
        },
        { hash: "link:gal_gst_a", guestId: "gst_a", reason: "account_stopped", at: t },
      ]),
    );
    expect(linksOf(db)).toEqual([
      { id: "gal_gst_a", accountEmail: null, mailStoppedAt: t },
      { id: "gal_gst_b", accountEmail: null, mailStoppedAt: null },
    ]);
    expect(addressOf(db, "gst_a")).toBe(ADA);
    expect(addressOf(db, "gst_b")).toBe("bo@example.test");
  });

  it("P3 an address its guest gave after the unsubscribe stays, and the mailbox is still stopped; one the hosts gave since is cleared", async () => {
    const db = makeDb();
    weddingOf(db, W);
    await addSeat(db, W, "gst_a", ADA, {
      source: "guest",
      consentAt: Temporal.Instant.fromEpochMilliseconds(UNTIL_MS),
    });
    weddingOf(db, W2);
    await addSeat(db, W2, "gst_b", ADA, { consentAt: LATER });
    const { bucket } = await bucketWith([
      unsubscribeRecord(W, await hashIn(W, ADA), null, at(10)),
      unsubscribeRecord(W2, await hashIn(W2, ADA), null, at(20)),
    ]);

    expect(tallyAll(await replayAll(db, bucket))).toEqual({ guest_unsubscribed: { applied: 2 } });
    expect(addressOf(db, "gst_a")).toBe(ADA);
    expect(stops(db, W)).toEqual([
      {
        hash: mailboxKey(await hashIn(W, ADA)),
        guestId: null,
        reason: "unsubscribed",
        at: seconds(at(10)),
      },
    ]);
    expect(addressOf(db, "gst_b")).toBeNull();
    expect(stops(db, W2)).toEqual([
      {
        hash: mailboxKey(await hashIn(W2, ADA)),
        guestId: "gst_b",
        reason: "unsubscribed",
        at: seconds(at(20)),
      },
    ]);
  });

  it("P3b an unsubscribe in the minute before the restore point takes what was there then, and leaves an address its guest gave and a link made between it and the restore point", async () => {
    const before = Temporal.Instant.fromEpochMilliseconds(SINCE_MS - 40 * S);
    const between = Temporal.Instant.fromEpochMilliseconds(SINCE_MS - 10 * S);
    const db = makeDb();
    weddingOf(db, W);
    await addSeat(db, W, "gst_gave_before", ADA, { source: "guest", consentAt: before });
    await addSeat(db, W, "gst_gave_between", ADA, { source: "guest", consentAt: between });
    await addSeat(db, W, "gst_gave_next_second", ADA, {
      source: "guest",
      consentAt: Temporal.Instant.fromEpochMilliseconds(
        seconds(SINCE_MS - 30 * S).epochMilliseconds + S,
      ),
    });
    await addSeat(db, W, "gst_linked_before", null);
    await addSeat(db, W, "gst_linked_between", null);
    link(db, W, "gst_linked_before", "acc_x", ACCT, before);
    link(db, W, "gst_linked_between", "acc_x", ACCT, between);
    const { bucket } = await bucketWith([
      unsubscribeRecord(W, await hashIn(W, ADA), null, SINCE_MS - 30 * S),
      unsubscribeRecord(W, await hashIn(W, ACCT), "acc_x", SINCE_MS - 25 * S),
    ]);

    expect(tallyAll(await replayAll(db, bucket))).toEqual({ guest_unsubscribed: { applied: 2 } });
    expect(addressOf(db, "gst_gave_before")).toBeNull();
    expect(addressOf(db, "gst_gave_between")).toBe(ADA);
    expect(addressOf(db, "gst_gave_next_second")).toBe(ADA);
    expect(linksOf(db).map(({ id, mailStoppedAt }) => ({ id, mailStoppedAt }))).toEqual([
      { id: "gal_gst_linked_before", mailStoppedAt: seconds(SINCE_MS - 25 * S) },
      { id: "gal_gst_linked_between", mailStoppedAt: null },
    ]);
    expect(stops(db, W).map((stop) => stop.hash)).toContain(mailboxKey(await hashIn(W, ADA)));
  });

  it("P4 moves no time back: a later mailbox, seat and link row keep their time, and a seat's row under no seat keeps its earlier one", async () => {
    const db = makeDb();
    weddingOf(db, W);
    await addSeat(db, W, "gst_a", ADA);
    link(db, W, "gst_a", "acc_x", ACCT);
    const EARLIER = Temporal.Instant.fromEpochMilliseconds(SINCE_MS - DAY);
    const row = (
      id: string,
      emailHash: string,
      guestId: string | null,
      createdAt: Temporal.Instant,
    ) => ({
      id,
      weddingId: W,
      emailHash,
      guestId,
      reason: "account_stopped" as const,
      createdAt: createdAt,
    });
    db.insert(emailSuppressions)
      .values([
        row("sup_mailbox", mailboxKey(await hashIn(W, ACCT)), null, LATER),
        row("sup_seat", seatStopKey(await hashIn(W, ADA)), "gst_a", LATER),
        row("sup_link", "link:gal_gst_a", "gst_a", LATER),
        row("sup_no_seat", seatStopKey(await hashIn(W, ADA)), null, EARLIER),
      ])
      .run();
    const { bucket } = await bucketWith([
      unsubscribeRecord(W, await hashIn(W, ACCT), "acc_x", at(30)),
    ]);

    await replayAll(db, bucket);
    expect(
      db
        .select({ id: emailSuppressions.id, at: emailSuppressions.createdAt })
        .from(emailSuppressions)
        .all()
        .toSorted((a, b) => a.id.localeCompare(b.id)),
    ).toEqual([
      { id: "sup_link", at: LATER },
      { id: "sup_mailbox", at: LATER },
      { id: "sup_no_seat", at: EARLIER },
      { id: "sup_seat", at: LATER },
    ]);
    expect(linksOf(db)).toEqual([
      { id: "gal_gst_a", accountEmail: null, mailStoppedAt: seconds(at(30)) },
    ]);
  });

  it("P5 counts a record whose wedding is gone unchanged, live or dry, and sends the operator nothing", async () => {
    const db = makeDb();
    const { bucket } = await bucketWith([
      unsubscribeRecord("w_gone", await hashIn("w_gone", ADA), null, at(10)),
      unsubscribeRecord("w_gone", await hashIn("w_gone", ACCT), "acc_x", at(20)),
    ]);
    const counted = { guest_unsubscribed: { unchanged: 2 } };

    expect(tallyAll(await replayAll(db, bucket, { dryRun: true }))).toEqual(counted);
    expect(tallyAll(await replayAll(db, bucket))).toEqual(counted);
    expect(await operatorEntries(bucket)).toEqual([]);
    expect(db.select().from(emailSuppressions).all()).toEqual([]);
  });

  it("P5c a dry run counts applied a record whose wedding stands, and writes nothing", async () => {
    const db = makeDb();
    weddingOf(db, W);
    await addSeat(db, W, "gst_a", ADA);
    const held = rowsOf(db);
    const { bucket } = await bucketWith([unsubscribeRecord(W, await hashIn(W, ADA), null, at(10))]);

    expect(tallyAll(await replayAll(db, bucket, { dryRun: true }))).toEqual({
      guest_unsubscribed: { applied: 1 },
    });
    expect(rowsOf(db)).toEqual(held);
  });

  it("P5b counts unchanged a record the restored rows already hold", async () => {
    const db = makeDb();
    weddingOf(db, W);
    await addSeat(db, W, "gst_a", ADA);
    await addSeat(db, W, "gst_b", "bo@example.test");
    link(db, W, "gst_b", "acc_x", ACCT);
    const target = async (guestId: string, address: string, osnAccountId: string | null) => ({
      weddingId: W,
      guestId,
      emailHash: await hashIn(W, address),
      osnAccountId,
      sentAt: SEEDED,
    });
    await run(
      db,
      guestCommsService.unsubscribe(
        await target("gst_a", ADA, null),
        Temporal.Instant.fromEpochMilliseconds(at(30)),
      ),
    );
    await run(
      db,
      guestCommsService.unsubscribe(
        await target("gst_b", ACCT, "acc_x"),
        Temporal.Instant.fromEpochMilliseconds(at(30)),
      ),
    );
    const held = rowsOf(db);
    const { bucket } = await bucketWith([
      unsubscribeRecord(W, await hashIn(W, ADA), null, at(30)),
      unsubscribeRecord(W, await hashIn(W, ACCT), "acc_x", at(30)),
    ]);

    expect(tallyAll(await replayAll(db, bucket))).toEqual({
      guest_unsubscribed: { unchanged: 2 },
    });
    expect(rowsOf(db)).toEqual(held);
  });

  it("P6 applies a mailbox's records once, at the newest record's time", async () => {
    const db = makeDb();
    weddingOf(db, W);
    await addSeat(db, W, "gst_a", ADA);
    const hash = await hashIn(W, ADA);
    const { bucket } = await bucketWith([
      unsubscribeRecord(W, hash, null, at(10)),
      unsubscribeRecord(W, hash, null, at(30)),
    ]);
    let result: CireReplayResult | undefined;
    const spans = await captureSpans(async () => {
      result = await runCire(
        replayCireRecords(replayInput(bucket)).pipe(Effect.provideService(DbService, db)),
      );
    });

    expect(tally(result!.counts)).toEqual({ guest_unsubscribed: { applied: 2 } });
    expect(spans.filter((s) => s.name === "cire.deletion_replay.unsubscribe")).toHaveLength(1);
    expect(stops(db, W)).toEqual([
      {
        hash: mailboxKey(hash),
        guestId: "gst_a",
        reason: "unsubscribed",
        at: seconds(at(30)),
      },
    ]);
    const guest = db.select().from(guests).where(eq(guests.id, "gst_a")).get();
    expect(guest?.email).toBeNull();
    expect(guest?.updatedAt).toEqual(seconds(at(30)));
  });

  it("P6b applies one mailbox's records from two accounts apart, each stopping its own account's links", async () => {
    const db = makeDb();
    weddingOf(db, W);
    await addSeat(db, W, "gst_a", null);
    await addSeat(db, W, "gst_b", null);
    link(db, W, "gst_a", "acc_x", "acct+x@fastmail.com");
    link(db, W, "gst_b", "acc_y", "acct+y@fastmail.com");
    const { bucket } = await bucketWith([
      unsubscribeRecord(W, await hashIn(W, "acct+x@fastmail.com"), "acc_x", at(10)),
      unsubscribeRecord(W, await hashIn(W, "acct+y@fastmail.com"), "acc_y", at(20)),
    ]);

    expect(tallyAll(await replayAll(db, bucket))).toEqual({ guest_unsubscribed: { applied: 2 } });
    expect(
      stops(db, W)
        .filter((stop) => stop.hash.startsWith("link:"))
        .map((stop) => stop.hash),
    ).toEqual(["link:gal_gst_a", "link:gal_gst_b"]);
  });
});

describe("the sign-out after a restore", () => {
  const W = "w_signed";
  const ADA = "ada@example.test";
  const MARK = `osr_${P}`;

  const world = async (db: TestDb) => {
    for (const statement of fullWeddingStatements("w_full", { owner: Q, now: SEEDED })) {
      db.run(statement);
    }
    signedIn(db, P);
    signedIn(db, Q);
    db.insert(organiserSessions)
      .values({
        id: MARK,
        token: `${MARK} req`,
        osnProfileId: P,
        osnSub: "",
        expiresAt: Temporal.Instant.fromEpochMilliseconds(NOW_MS + MIN),
        createdAt: Temporal.Instant.fromEpochMilliseconds(UNTIL_MS - MIN),
      })
      .run();
    await seedGuest(db, W, "gst_kept", "kept@example.test", "guest");
    db.insert(families)
      .values({
        id: "fam_gst_spelt",
        weddingId: W,
        publicId: "CODE-SPELT",
        familyName: "Family",
        createdAt: SEEDED,
        updatedAt: SEEDED,
      })
      .run();
    db.insert(guests)
      .values({
        id: "gst_spelt",
        familyId: "fam_gst_spelt",
        firstName: "Cy",
        createdAt: SEEDED,
        updatedAt: SEEDED,
      })
      .run();
    db.insert(guestAccountLinks)
      .values({
        id: "gal_spelt",
        guestId: "gst_spelt",
        familyId: "fam_gst_spelt",
        weddingId: W,
        osnAccountId: "acc_spelt",
        osnProfileId: "usr_spelt",
        accountEmail: ADA,
        emailNoticeVersion: "account-email-2026-12-15",
        mailStoppedAt: null,
        linkedAt: SEEDED,
        updatedAt: SEEDED,
      })
      .run();
  };

  const organiserIds = (db: TestDb) =>
    db
      .select({ id: organiserSessions.id })
      .from(organiserSessions)
      .all()
      .map((r) => r.id)
      .toSorted();
  const householdIds = (db: TestDb) =>
    db
      .select({ id: householdSessions.id })
      .from(householdSessions)
      .all()
      .map((r) => r.id);
  const accountEmails = (db: TestDb) =>
    db
      .select({ id: guestAccountLinks.id, email: guestAccountLinks.accountEmail })
      .from(guestAccountLinks)
      .all()
      .toSorted((a, b) => a.id.localeCompare(b.id));
  const RESTORED_EMAILS = [
    { id: "gal_spelt", email: ADA },
    { id: "gal_w_full", email: "account@example.test" },
  ];

  const twoCalls = async () => [
    unsubscribeRecord("w_gone", await hashGuestEmail("w_gone", ADA), null, at(10)),
    unsubscribeRecord(W, await hashGuestEmail(W, ADA), null, at(30)),
  ];
  const ONE_SUBJECT = { budget: CIRE_REPLAY_COST.unsubscribe.account };

  it("S1 the first live call ends every organiser and household session but the revoke marks, and clears no address", async () => {
    const db = makeDb();
    await world(db);
    const { bucket } = await bucketWith(await twoCalls());

    const first = await replay(db, bucket, ONE_SUBJECT);
    expect(first.done).toBe(false);
    expect(first).toMatchObject({
      sessionsEnded: 2,
      householdSessionsEnded: 1,
      accountEmailsCleared: 0,
    });
    expect(organiserIds(db)).toEqual([MARK]);
    expect(householdIds(db)).toEqual([]);
    expect(accountEmails(db)).toEqual(RESTORED_EMAILS);
  });

  it("S2 the finishing call ends the sign-ins made since the first call and clears every address, once the run's unsubscribes have read the spellings", async () => {
    const db = makeDb();
    await world(db);
    const { bucket } = await bucketWith(await twoCalls());

    const first = await replay(db, bucket, ONE_SUBJECT);
    signedIn(db, B);
    db.insert(householdSessions)
      .values({
        id: "ses_gap",
        familyId: "fam_gst_kept",
        token: "tok_gap",
        expiresAt: Temporal.Instant.fromEpochMilliseconds(NOW_MS + DAY),
        createdAt: Temporal.Instant.fromEpochMilliseconds(NOW_MS),
      })
      .run();
    const last = await replay(db, bucket, {
      ...ONE_SUBJECT,
      cursor: first.cursor,
    });

    expect(last.done).toBe(true);
    expect(last).toMatchObject({
      sessionsEnded: 1,
      householdSessionsEnded: 1,
      accountEmailsCleared: 1,
    });
    expect(organiserIds(db)).toEqual([MARK]);
    expect(householdIds(db)).toEqual([]);
    expect(accountEmails(db)).toEqual([
      { id: "gal_spelt", email: null },
      { id: "gal_w_full", email: null },
    ]);
    expect(
      db
        .select({ at: guestAccountLinks.mailStoppedAt })
        .from(guestAccountLinks)
        .where(eq(guestAccountLinks.id, "gal_spelt"))
        .get(),
    ).toEqual({ at: seconds(at(30)) });
  });

  it("S3 a dry run's first call counts the sessions and addresses and writes nothing", async () => {
    const db = makeDb();
    await world(db);
    const { bucket } = await bucketWith(await twoCalls());
    const before = rowsOf(db);

    const [first] = await replayAll(db, bucket, { dryRun: true });
    expect(first).toMatchObject({
      sessionsEnded: 2,
      householdSessionsEnded: 1,
      accountEmailsCleared: 2,
    });
    expect(rowsOf(db)).toEqual(before);
  });

  it("S4 a window too large to read still ends the sessions on its first live call, and clears no address", async () => {
    const db = makeDb();
    await world(db);
    const { bucket } = await bucketWith(
      Array.from({ length: REPLAY_MAX_RECORDS + 1 }, (_, i) =>
        emailRemoved("w_gone", `gst_${i}`, at(i % 300)),
      ),
    );

    const exit = await Effect.runPromise(
      Effect.exit(
        replayCireRecords(replayInput(bucket)).pipe(Effect.provideService(DbService, db)),
      ),
    );
    expect(Exit.isFailure(exit)).toBe(true);
    if (Exit.isFailure(exit)) {
      expect(Option.getOrUndefined(Cause.findErrorOption(exit.cause))).toMatchObject({
        _tag: "ReplayWindowTooLarge",
      });
    }
    expect(organiserIds(db)).toEqual([MARK]);
    expect(householdIds(db)).toEqual([]);
    expect(accountEmails(db)).toEqual(RESTORED_EMAILS);
  });
});

describe("the records of one account", () => {
  const seedShared = (db: TestDb, opts: { qOwns: boolean }) => {
    wedding(db, "w");
    seat(db, "w", P, "owner", 40);
    if (opts.qOwns) seat(db, "w", Q, "owner", 10);
    signedIn(db, P);
    seedBystander(db);
  };

  it("A wedding the record does not list as deleted stays live.", async () => {
    const live = makeDb();
    seedShared(live, { qOwns: true });
    const record = await liveErase(live, "account_erased", at(30));
    expect(record).toMatchObject({
      outcome: { deletedWeddings: [], removedSeats: [{ weddingId: "w", profileId: P }] },
    });

    const db = makeDb();
    seedShared(db, { qOwns: true });
    const bystander = bystanderRows(db);
    const { bucket } = await bucketWith([record]);
    await replayAll(db, bucket);

    expect(weddingRow(db, "w")?.deletedAt).toBeNull();
    expect(seatsOf(db, "w")).toEqual([{ profile: Q, role: "owner" }]);
    expect(await operatorEntries(bucket)).toEqual([]);
    expect(bystanderRows(db)).toEqual(signedOut(bystander));
  });

  it("No live wedding is left without an owner.", async () => {
    const live = makeDb();
    seedShared(live, { qOwns: true });
    const record = await liveErase(live, "account_erased", at(30));

    const db = makeDb();
    seedShared(db, { qOwns: false });
    const bystander = bystanderRows(db);
    const { bucket, keys } = await bucketWith([record]);
    const left = sessionsTheRecordsLeave(db);
    const [result] = await replayAll(db, bucket);

    expect(weddingRow(db, "w")?.deletedAt).toBeNull();
    expect(seatsOf(db, "w")).toEqual([{ profile: P, role: "owner" }]);
    expect(await operatorEntries(bucket)).toEqual([
      { reason: "would_leave_no_owner", subject: "w", key: keys[0], kind: "account_erased" },
    ]);
    expect(tally(result!.counts)).toEqual({ account_erased: { applied: 1 } });
    expect(left()).toEqual([B]);
    expect(bystanderRows(db)).toEqual(signedOut(bystander));
  });

  it("A done record completes despite a restored payout hold.", async () => {
    const seed = (db: TestDb, connector: string) => {
      seedShared(db, { qOwns: true });
      db.insert(registrySettings)
        .values({
          weddingId: "w",
          stripeAccountId: "acct_w",
          stripeConnectedByOsnProfileId: connector,
          createdAt: SEEDED,
          updatedAt: SEEDED,
        })
        .run();
    };
    const live = makeDb();
    seed(live, Q);
    const record = await liveErase(live, "organiser_data_removed", at(30));
    expect(record).toMatchObject({
      outcome: { removedSeats: [{ weddingId: "w", profileId: P }], cleanUp: "done" },
    });

    const db = makeDb();
    seed(db, P);
    const bystander = bystanderRows(db);
    const { bucket } = await bucketWith([record]);
    const left = sessionsTheRecordsLeave(db);
    await replayAll(db, bucket);

    expect(seatsOf(db, "w")).toEqual([{ profile: Q, role: "owner" }]);
    expect(connectorOf(db, "w")).toBeNull();
    expect(left()).toEqual([B]);
    expect(bystanderRows(db)).toEqual(signedOut(bystander));
  });

  it("A partial record removes only its listed seats.", async () => {
    const db = makeDb();
    wedding(db, "w_a");
    seat(db, "w_a", P, "owner");
    wedding(db, "w_b");
    seat(db, "w_b", Q, "owner");
    seat(db, "w_b", P, "owner");
    seat(db, "w_b", P2, "editor");
    wedding(db, "w_c");
    seat(db, "w_c", P, "owner");
    seat(db, "w_c", Q, "owner");
    db.insert(registrySettings)
      .values({
        weddingId: "w_c",
        stripeAccountId: "acct_c",
        stripeConnectedByOsnProfileId: P,
        createdAt: SEEDED,
        updatedAt: SEEDED,
      })
      .run();
    seedBystander(db);
    const bystander = bystanderRows(db);
    const record = erasure(
      "account_erased",
      at(30),
      outcome({
        deletedWeddings: ["w_a"],
        removedSeats: [
          { weddingId: "w_a", profileId: P },
          { weddingId: "w_b", profileId: P2 },
        ],
      }),
    );
    const { bucket } = await bucketWith([record]);
    await replayAll(db, bucket);

    expect(weddingRow(db, "w_a")?.deletedAt).toEqual(seconds(at(30)));
    expect(seatsOf(db, "w_a")).toEqual([]);
    expect(seatsOf(db, "w_b")).toEqual([
      { profile: P, role: "owner" },
      { profile: Q, role: "owner" },
    ]);
    expect(seatsOf(db, "w_c")).toEqual([
      { profile: P, role: "owner" },
      { profile: Q, role: "owner" },
    ]);
    expect(connectorOf(db, "w_c")).toBe(P);
    expect(bystanderRows(db)).toEqual(signedOut(bystander));
  });

  it("a listed seat given once the restore finished stays, names no wedding, and counts as another owner", async () => {
    const seatAt = (db: TestDb, w: string, profile: string, atMs: number) =>
      db
        .insert(weddingHosts)
        .values({
          id: `whost_${w}_${profile}`,
          weddingId: w,
          osnProfileId: profile,
          addedByOsnProfileId: Q,
          role: "owner",
          createdAt: Temporal.Instant.fromEpochMilliseconds(atMs),
        })
        .run();
    const db = makeDb();
    wedding(db, "w_back");
    seatAt(db, "w_back", P, UNTIL_MS);
    wedding(db, "w_edge");
    seatAt(db, "w_edge", P, UNTIL_MS - S);
    seat(db, "w_edge", Q, "owner");
    wedding(db, "w_pair");
    seatAt(db, "w_pair", P, UNTIL_MS - S);
    seatAt(db, "w_pair", P2, UNTIL_MS);
    seedBystander(db);
    const bystander = bystanderRows(db);
    const { bucket } = await bucketWith([
      erasure(
        "organiser_data_removed",
        at(30),
        outcome({
          removedSeats: [
            { weddingId: "w_back", profileId: P },
            { weddingId: "w_edge", profileId: P },
            { weddingId: "w_pair", profileId: P },
            { weddingId: "w_pair", profileId: P2 },
          ],
        }),
      ),
    ]);

    const [result] = await replayAll(db, bucket);
    expect(tally(result!.counts)).toEqual({ organiser_data_removed: { applied: 1 } });
    expect(seatsOf(db, "w_back")).toEqual([{ profile: P, role: "owner" }]);
    expect(seatsOf(db, "w_edge")).toEqual([{ profile: Q, role: "owner" }]);
    expect(seatsOf(db, "w_pair")).toEqual([{ profile: P2, role: "owner" }]);
    expect(await operatorEntries(bucket)).toEqual([]);
    expect(bystanderRows(db)).toEqual(signedOut(bystander));
  });

  it("a replayed guest_links_removed leaves a link made once the restore finished, and the mark on the reply sent through it", async () => {
    const db = makeDb();
    seedNamed(db, "w_links", Q, P, ACCOUNT);
    seedNamed(db, "w_linked_later", Q, P, ACCOUNT);
    linkedAt(db, "w_links", UNTIL_MS - S);
    linkedAt(db, "w_linked_later", UNTIL_MS);
    seedBystander(db);
    const bystander = bystanderRows(db);
    const { bucket } = await bucketWith([linksRemoved(at(30))]);

    const [dry] = await replayAll(db, bucket, { dryRun: true });
    expect(tally(dry!.counts)).toEqual({ guest_links_removed: { applied: 1 } });
    await replayAll(db, bucket);
    expect(linkCount(db, "w_links")).toBe(0);
    expect(linkCount(db, "w_linked_later")).toBe(1);
    expect(linkMarks(db)).toEqual([
      { id: "rsvp_w_linked_later", v: 1 },
      { id: "rsvp_w_links", v: 0 },
    ]);
    expect(bystanderRows(db)).toEqual(signedOut(bystander));
    expect(tallyAll(await replayAll(db, bucket))).toEqual({
      guest_links_removed: { unchanged: 1 },
    });
  });

  it("a replayed cire_data_erased leaves a guest link made once the restore finished, and the mark on the reply sent through it", async () => {
    const db = makeDb();
    seedNamed(db, "w_links", Q, P, ACCOUNT);
    seedNamed(db, "w_linked_later", Q, P, ACCOUNT);
    linkedAt(db, "w_links", UNTIL_MS - S);
    linkedAt(db, "w_linked_later", UNTIL_MS);
    seedBystander(db);
    const bystander = bystanderRows(db);
    const { bucket } = await bucketWith([
      erasure("cire_data_erased", at(30), outcome({ cleanUp: "done", finished: true })),
    ]);

    const [dry] = await replayAll(db, bucket, { dryRun: true });
    expect(tally(dry!.counts)).toEqual({ cire_data_erased: { applied: 1 } });
    await replayAll(db, bucket);
    expect(linkCount(db, "w_links")).toBe(0);
    expect(linkCount(db, "w_linked_later")).toBe(1);
    expect(linkMarks(db)).toEqual([
      { id: "rsvp_w_linked_later", v: 1 },
      { id: "rsvp_w_links", v: 0 },
    ]);
    expect(bystanderRows(db)).toEqual(signedOut(bystander));
  });

  it("a replayed cire_data_erased leaves whole every row the person wrote once the restore finished, a wedding they deleted since included", async () => {
    const since = UNTIL_MS + 30 * DAY;
    const db = makeDb();
    seedNamed(db, "w_restored", Q, P, ACCOUNT);
    seedNamed(db, "w_since", P, P, ACCOUNT, Temporal.Instant.fromEpochMilliseconds(since));
    db.run(
      sql.raw(
        `UPDATE weddings SET deleted_at = ${Math.floor(since / S)}, deleted_by_osn_profile_id = '${P}' WHERE id = 'w_since'`,
      ),
    );
    seedBystander(db);
    const bystander = bystanderRows(db);
    const sinceRows = () =>
      Object.fromEntries(
        Object.entries(rowsOf(db)).map(([table, rows]) => [
          table,
          rows.filter((row) => JSON.stringify(row).includes("w_since")),
        ]),
      );
    const before = sinceRows();
    const { bucket } = await bucketWith([
      erasure("cire_data_erased", at(30), outcome({ cleanUp: "done", finished: true })),
    ]);

    const [result] = await replayAll(db, bucket);

    expect(tally(result!.counts)).toEqual({ cire_data_erased: { applied: 1 } });
    expect(linkCount(db, "w_restored")).toBe(0);
    expect(sinceRows()).toEqual(signedOut(before));
    expect(bystanderRows(db)).toEqual(signedOut(bystander));
  });

  it("An unsettled wedding is settled only by a later deletion.", async () => {
    const db = makeDb();
    wedding(db, "w");
    seat(db, "w", P, "owner");
    seat(db, "w", Q, "owner");
    seat(db, "w", P2, "editor");
    seedBystander(db);
    const bystander = bystanderRows(db);
    const { bucket, keys } = await bucketWith([
      erasure("account_erased", at(10), outcome({ unsettledWeddings: ["w"] })),
      erasure(
        "account_erased",
        at(20),
        outcome({ removedSeats: [{ weddingId: "w", profileId: P2 }], cleanUp: "done" }),
      ),
    ]);
    await replayAll(db, bucket);

    expect(weddingRow(db, "w")?.deletedAt).toBeNull();
    expect(seatsOf(db, "w")).toEqual([
      { profile: P, role: "owner" },
      { profile: Q, role: "owner" },
    ]);
    expect(await operatorEntries(bucket)).toEqual([
      { reason: "unsettled_wedding", subject: "w", key: keys[0], kind: "account_erased" },
    ]);
    expect(bystanderRows(db)).toEqual(signedOut(bystander));
  });

  it("a later deletion settles an unsettled wedding, and a seat the account still holds there goes to the operator", async () => {
    const db = makeDb();
    wedding(db, "w");
    seat(db, "w", P, "owner");
    seat(db, "w", P2, "owner");
    wedding(db, "w_free");
    seat(db, "w_free", P, "owner");
    seat(db, "w_free", Q, "owner");
    seedBystander(db);
    const bystander = bystanderRows(db);
    const { bucket, keys } = await bucketWith([
      erasure("account_erased", at(10), outcome({ unsettledWeddings: ["w", "w_free"] })),
      erasure(
        "account_erased",
        at(20),
        outcome({
          deletedWeddings: ["w", "w_free"],
          removedSeats: [
            { weddingId: "w", profileId: P },
            { weddingId: "w_free", profileId: P },
          ],
        }),
      ),
    ]);
    await replayAll(db, bucket);

    expect(weddingRow(db, "w")?.deletedAt).toEqual(seconds(at(20)));
    expect(seatsOf(db, "w")).toEqual([{ profile: P2, role: "owner" }]);
    expect(seatsOf(db, "w_free")).toEqual([{ profile: Q, role: "owner" }]);
    expect(await operatorEntries(bucket)).toEqual([
      { reason: "seat_after_later_delete", subject: "w", key: keys[0], kind: "account_erased" },
    ]);
    expect(
      holdsOf(db)
        .map((h) => [h.weddingId, h.deletedAt])
        .toSorted(),
    ).toEqual([
      ["w", seconds(at(20))],
      ["w_free", seconds(at(20))],
    ]);
    expect(bystanderRows(db)).toEqual(signedOut(bystander));
  });

  it("a deletion before the record that left a wedding unsettled does not settle it", async () => {
    const db = makeDb();
    wedding(db, "w");
    seat(db, "w", P, "owner");
    seat(db, "w", Q, "owner");
    seedBystander(db);
    const bystander = bystanderRows(db);
    const { bucket, keys } = await bucketWith([
      erasure("account_erased", at(10), outcome({ deletedWeddings: ["w"] })),
      erasure("account_erased", at(20), outcome({ unsettledWeddings: ["w"] })),
      erasure("account_erased", at(30)),
    ]);
    await replayAll(db, bucket);

    expect(weddingRow(db, "w")?.deletedAt).toEqual(seconds(at(10)));
    expect(
      (await operatorEntries(bucket)).toSorted((a, b) => a.reason.localeCompare(b.reason)),
    ).toEqual([
      { reason: "no_outcome", subject: ACCOUNT, key: keys[2], kind: "account_erased" },
      { reason: "unsettled_wedding", subject: "w", key: keys[1], kind: "account_erased" },
    ]);
    expect(bystanderRows(db)).toEqual(signedOut(bystander));
  });

  it("one record with two unsettled weddings lists both", async () => {
    const db = makeDb();
    for (const w of ["w_one", "w_two"]) {
      wedding(db, w);
      seat(db, w, P, "owner");
    }
    const { bucket, keys } = await bucketWith([
      erasure("account_erased", at(10), outcome({ unsettledWeddings: ["w_one", "w_two"] })),
    ]);
    await replayAll(db, bucket);

    expect(await operatorEntries(bucket)).toEqual([
      { reason: "unsettled_wedding", subject: "w_one", key: keys[0], kind: "account_erased" },
      { reason: "unsettled_wedding", subject: "w_two", key: keys[0], kind: "account_erased" },
    ]);
    expect(weddingRow(db, "w_one")?.deletedAt).toBeNull();
    expect(weddingRow(db, "w_two")?.deletedAt).toBeNull();
  });

  it("a record with no outcome goes to the operator, and an account_erased one still ends the sessions", async () => {
    const db = makeDb();
    wedding(db, "w");
    seat(db, "w", P, "owner");
    signedIn(db, P);
    seedBystander(db);
    const bystander = bystanderRows(db);
    const { bucket, keys } = await bucketWith([erasure("account_erased", at(10))]);
    const left = sessionsTheRecordsLeave(db);
    const [result] = await replayAll(db, bucket);

    expect(tally(result!.counts)).toEqual({ account_erased: { needs_operator: 1 } });
    expect(await operatorEntries(bucket)).toEqual([
      { reason: "no_outcome", subject: ACCOUNT, key: keys[0], kind: "account_erased" },
    ]);
    expect(left()).toEqual([B]);
    expect(seatsOf(db, "w")).toEqual([{ profile: P, role: "owner" }]);
    expect(bystanderRows(db)).toEqual(signedOut(bystander));

    for (const [kind, sessions] of [
      ["organiser_data_removed", [P]],
      ["cire_data_erased", []],
    ] as const) {
      const other = makeDb();
      signedIn(other, P);
      const second = await bucketWith([erasure(kind, at(10))]);
      const otherLeft = sessionsTheRecordsLeave(other);
      const [otherResult] = await replayAll(other, second.bucket);
      expect(tally(otherResult!.counts)).toEqual({ [kind]: { needs_operator: 1 } });
      expect(otherLeft()).toEqual([...sessions]);
    }
  });

  it("an unsettled clean-up goes to the operator and runs no clean-up", async () => {
    const db = makeDb();
    seedNamed(db, "w_named", Q, P, ACCOUNT);
    signedIn(db, P);
    const { bucket, keys } = await bucketWith([
      erasure("organiser_data_removed", at(10), outcome({ cleanUp: "unsettled" })),
    ]);
    const left = sessionsTheRecordsLeave(db);
    const [result] = await replayAll(db, bucket);

    expect(tally(result!.counts)).toEqual({ organiser_data_removed: { needs_operator: 1 } });
    expect(await operatorEntries(bucket)).toEqual([
      {
        reason: "unsettled_clean_up",
        subject: ACCOUNT,
        key: keys[0],
        kind: "organiser_data_removed",
      },
    ]);
    expect(connectorOf(db, "w_named")).toBe(P);
    expect(left()).toEqual([P]);
  });

  it("the clean-up runs once, in the account scope if an account_erased record says done, else all_but_payout, else host", async () => {
    const seed = () => {
      const db = makeDb();
      seedNamed(db, "w", Q, P, ACCOUNT);
      db.run(sql.raw(`UPDATE wedding_hosts SET role = 'owner' WHERE id = 'whost_w_${P}'`));
      seedBystander(db);
      return db;
    };
    const done = outcome({ cleanUp: "done" });
    const cases = [
      { records: [erasure("organiser_data_removed", at(10), done)], links: 1, connector: P },
      {
        records: [
          erasure("organiser_data_removed", at(10), done),
          erasure("cire_data_erased", at(20), done),
        ],
        links: 0,
        connector: P,
      },
      {
        records: [
          erasure("cire_data_erased", at(10), done),
          erasure("account_erased", at(20), done),
        ],
        links: 0,
        connector: null,
      },
    ];
    for (const { records, links, connector } of cases) {
      const db = seed();
      const bystander = bystanderRows(db);
      const statements = recordStatements(db);
      const { bucket } = await bucketWith(records);
      await replayAll(db, bucket);
      expect(linkCount(db, "w")).toBe(links);
      expect(connectorOf(db, "w")).toBe(connector);
      expect(
        statements.filter((s) => s.sql.startsWith('delete from "host_rsvp_notices"')).length,
      ).toBe(1);
      expect(bystanderRows(db)).toEqual(signedOut(bystander));
    }
  });

  it("a finished record clears every deleter naming the account; otherwise one a seat keeps goes to the operator", async () => {
    const seed = () => {
      const db = makeDb();
      wedding(db, "w_d", Temporal.Instant.fromEpochMilliseconds(SINCE_MS - 20 * DAY), P);
      wedding(db, "w_x");
      seat(db, "w_x", Q, "owner");
      seat(db, "w_x", P2, "editor");
      db.update(weddingHosts)
        .set({ addedByOsnProfileId: P2 })
        .where(eq(weddingHosts.osnProfileId, Q))
        .run();
      signedIn(db, P);
      seedBystander(db);
      return db;
    };
    const unfinished = seed();
    const first = await bucketWith([
      erasure("organiser_data_removed", at(10), outcome({ cleanUp: "done" })),
    ]);
    const unfinishedLeft = sessionsTheRecordsLeave(unfinished);
    const [kept] = await replayAll(unfinished, first.bucket);
    expect(weddingRow(unfinished, "w_d")?.deletedByOsnProfileId).toBe(P);
    expect(await operatorEntries(first.bucket)).toEqual([
      {
        reason: "deleter_kept",
        subject: ACCOUNT,
        key: first.keys[0],
        kind: "organiser_data_removed",
      },
    ]);
    expect(tally(kept!.counts)).toEqual({ organiser_data_removed: { applied: 1 } });
    expect(unfinishedLeft()).toEqual([B, P]);

    const finished = seed();
    const bystander = bystanderRows(finished);
    const second = await bucketWith([
      erasure("organiser_data_removed", at(10), outcome({ cleanUp: "done", finished: true })),
    ]);
    const finishedLeft = sessionsTheRecordsLeave(finished);
    await replayAll(finished, second.bucket);
    expect(weddingRow(finished, "w_d")?.deletedByOsnProfileId).toBeNull();
    expect(await operatorEntries(second.bucket)).toEqual([]);
    expect(finishedLeft()).toEqual([B]);
    expect(bystanderRows(finished)).toEqual(signedOut(bystander));

    finished.update(weddings).set({ deletedByOsnProfileId: P }).where(eq(weddings.id, "w_d")).run();
    const [again] = await replayAll(finished, second.bucket);
    expect(tally(again!.counts)).toEqual({ organiser_data_removed: { applied: 1 } });
    expect(weddingRow(finished, "w_d")?.deletedByOsnProfileId).toBeNull();
  });

  it.each([
    ["made before the call ended goes to the operator", 19, ["deleter_kept"]],
    ["made after it is no one's to settle", 21, []],
  ])(
    "a deleter naming the account, once an unfinished removal's clean-up ran, on a wedding %s",
    async (_name, madeAt, reasons) => {
      const db = makeDb();
      wedding(db, "w_d", Temporal.Instant.fromEpochMilliseconds(at(30)), P);
      db.update(weddings)
        .set({ createdAt: Temporal.Instant.fromEpochMilliseconds(at(madeAt)) })
        .where(eq(weddings.id, "w_d"))
        .run();
      wedding(db, "w_x");
      seat(db, "w_x", Q, "owner");
      seat(db, "w_x", P2, "editor");
      const { bucket } = await bucketWith([
        erasure("organiser_data_removed", at(10), outcome({ cleanUp: "done", doneAt: at(20) })),
      ]);

      await replayAll(db, bucket);

      expect(weddingRow(db, "w_d")?.deletedByOsnProfileId).toBe(P);
      expect((await operatorEntries(bucket)).map((entry) => entry.reason)).toEqual([...reasons]);
    },
  );

  it("a seat two records list goes up to the later bound, though the newer record ended first", async () => {
    const db = makeDb();
    wedding(db, "w");
    seat(db, "w", Q, "owner");
    seat(db, "w", P, "editor");
    db.update(weddingHosts)
      .set({ createdAt: Temporal.Instant.fromEpochMilliseconds(at(60)) })
      .where(eq(weddingHosts.osnProfileId, P))
      .run();
    const removedSeats = [{ weddingId: "w", profileId: P }];
    const { bucket } = await bucketWith([
      erasure("organiser_data_removed", at(10), outcome({ removedSeats })),
      erasure("organiser_data_removed", at(20), outcome({ removedSeats, doneAt: at(21) })),
    ]);

    await replayAll(db, bucket);

    expect(seatsOf(db, "w")).toEqual([{ profile: Q, role: "owner" }]);
  });

  it("a revoke mark made after the record that ends the sessions stays, though a later unfinished removal ended after it, live or dry", async () => {
    const db = makeDb();
    db.insert(organiserSessions)
      .values({
        id: `osr_${P}`,
        token: `revoked_${P}`,
        osnProfileId: P,
        osnSub: "",
        expiresAt: Temporal.Instant.fromEpochMilliseconds(NOW_MS + DAY),
        createdAt: Temporal.Instant.fromEpochMilliseconds(at(20)),
      })
      .run();
    const { bucket } = await bucketWith([
      erasure("cire_data_erased", at(10), outcome({ finished: true, doneAt: at(11) })),
      erasure("organiser_data_removed", at(30), outcome({ doneAt: at(40) })),
    ]);
    const unchanged = {
      cire_data_erased: { unchanged: 1 },
      organiser_data_removed: { unchanged: 1 },
    };

    expect(tallyAll(await replayAll(db, bucket, { dryRun: true }))).toEqual(unchanged);
    expect(tallyAll(await replayAll(db, bucket))).toEqual(unchanged);
    expect(sessionsOf(db)).toEqual([P]);
  });

  it("an account's records that delete weddings send one delete for all of them, so twenty fit a call", async () => {
    const ids = Array.from({ length: 20 }, (_, i) => `w_many_${i}`);
    const db = makeDb();
    for (const id of ids) {
      wedding(db, id);
      seat(db, id, P, "owner");
    }
    signedIn(db, P);
    seedBystander(db);
    const bystander = bystanderRows(db);
    const records = ids.map((id, i) =>
      erasure(
        "account_erased",
        at(10 + i),
        outcome({ deletedWeddings: [id], cleanUp: "done", finished: i === ids.length - 1 }),
      ),
    );
    const { bucket } = await bucketWith(records);
    const statements = recordStatements(db);

    const results = await replayAll(db, bucket);
    expect(results).toHaveLength(1);
    expect(tally(results[0]!.counts)).toEqual({ account_erased: { applied: ids.length } });
    expect(
      statements.filter((s) => s.sql.startsWith('update "weddings" set "deleted_at"')),
    ).toHaveLength(REPLAY_ERASURE_COST.deleteWeddings);
    for (const [i, id] of ids.entries()) {
      expect(weddingRow(db, id)?.deletedAt).toEqual(seconds(at(10 + i)));
    }
    expect(await operatorEntries(bucket)).toEqual([]);
    expect(bystanderRows(db)).toEqual(signedOut(bystander));
  });

  it("an account runs when the budget covers its cost exactly, and goes to the operator too_large one statement short, its sessions ended", async () => {
    const seed = () => {
      const db = makeDb();
      wedding(db, "w");
      seat(db, "w", P, "owner");
      seat(db, "w", Q, "owner");
      signedIn(db, P);
      seedBystander(db);
      return db;
    };
    const cases = [
      {
        records: [
          erasure(
            "account_erased",
            at(10),
            outcome({ deletedWeddings: ["w"], cleanUp: "done", finished: true }),
          ),
          erasure(
            "account_erased",
            at(20),
            outcome({ deletedWeddings: ["w"], cleanUp: "done", finished: true }),
          ),
        ],
        cost:
          REPLAY_ERASURE_COST.deleteWeddings +
          CIRE_REPLAY_COST.holdDeleted +
          REPLAY_ERASURE_COST.cleanUp.account +
          REPLAY_ERASURE_COST.clearDeleters +
          REPLAY_ERASURE_COST.endSessions,
        ends: true,
      },
      {
        records: [
          erasure(
            "account_erased",
            at(10),
            outcome({
              deletedWeddings: ["w"],
              removedSeats: [{ weddingId: "w", profileId: P }],
              cleanUp: "not_run",
              finished: true,
            }),
          ),
        ],
        cost:
          REPLAY_ERASURE_COST.deleteWeddings +
          REPLAY_ERASURE_COST.removeSeats +
          CIRE_REPLAY_COST.holdDeleted +
          REPLAY_ERASURE_COST.clearDeleters +
          REPLAY_ERASURE_COST.endSessions,
        ends: true,
      },
      {
        records: [
          erasure("account_erased", at(10), outcome({ unsettledWeddings: ["w"] })),
          erasure(
            "account_erased",
            at(20),
            outcome({ deletedWeddings: ["w"], removedSeats: [{ weddingId: "w", profileId: P }] }),
          ),
        ],
        cost:
          REPLAY_ERASURE_COST.deleteWeddings +
          REPLAY_ERASURE_COST.removeSeats +
          CIRE_REPLAY_COST.seatsLeft +
          CIRE_REPLAY_COST.holdDeleted +
          REPLAY_ERASURE_COST.endSessions,
        ends: true,
      },
      {
        records: [erasure("organiser_data_removed", at(10), outcome({ cleanUp: "done" }))],
        cost: REPLAY_ERASURE_COST.cleanUp.host + CIRE_REPLAY_COST.deletersKept,
        ends: false,
      },
    ];
    for (const { records, cost } of cases) {
      const fits = seed();
      const bystander = bystanderRows(fits);
      const covered = await bucketWith(records);
      await replayAll(fits, covered.bucket, { budget: cost });
      expect((await operatorEntries(covered.bucket)).map((e) => e.reason)).not.toContain(
        "too_large",
      );
      expect(bystanderRows(fits)).toEqual(signedOut(bystander));
    }

    const splittable = cases.filter(({ cost }) => cost > CIRE_REPLAY_BUDGET_FLOOR);
    expect(splittable).toHaveLength(2);
    for (const { records, cost, ends } of splittable) {
      const short = seed();
      const rows = rowsOf(short);
      const { bucket } = await bucketWith(records);
      const left = sessionsTheRecordsLeave(short);
      await replayAll(short, bucket, { budget: cost - 1 });
      expect((await operatorEntries(bucket)).map((e) => e.reason)).toEqual(
        records.map(() => "too_large"),
      );
      expect(left()).toEqual(ends ? [B] : [B, P]);
      expect(rowsOf(short)).toEqual(signedOut(rows));
    }
  });
});

describe("a wedding's delete and restore", () => {
  const seedOwned = (db: TestDb, deletedAt: Temporal.Instant | null = null) => {
    wedding(db, "w", deletedAt, deletedAt === null ? undefined : P);
    seat(db, "w", P, "owner");
    seat(db, "w", Q, "owner");
    seedBystander(db);
  };

  it("wedding_deleted then wedding_restored ends restored and unheld", async () => {
    const db = makeDb();
    seedOwned(db);
    const bystander = bystanderRows(db);
    const { bucket } = await bucketWith([deleted("w", P, at(10)), restored("w", Q, at(20))]);
    const [result] = await replayAll(db, bucket);

    expect(weddingRow(db, "w")).toMatchObject({ deletedAt: null, deletedByOsnProfileId: null });
    expect(holdsOf(db)).toEqual([]);
    expect(result!.held).toBe(0);
    expect(tally(result!.counts)).toEqual({
      wedding_deleted: { unchanged: 1 },
      wedding_restored: { unchanged: 1 },
    });
    expect(bystanderRows(db)).toEqual(signedOut(bystander));
  });

  it("a replayed delete with no restore is held", async () => {
    const db = makeDb();
    seedOwned(db);
    const bystander = bystanderRows(db);
    const { bucket } = await bucketWith([deleted("w", P, at(10))]);
    const [result] = await replayAll(db, bucket);

    expect(holdsOf(db)).toEqual([
      {
        weddingId: "w",
        deletedAt: seconds(at(10)),
        releasedAt: null,
        key: expect.stringMatching(/^[0-9a-f]{32}$/),
      },
    ]);
    expect(result!.held).toBe(1);
    expect(await readList(bucket, HOLDS_LIST_KEY)).toEqual([
      { key: holdsOf(db)[0]!.key, kind: "held_wedding", reason: "window_open", subject: "w" },
    ]);
    expect(bystanderRows(db)).toEqual(signedOut(bystander));
  });

  it("a replayed delete of a wedding with no owner left is not held", async () => {
    const db = makeDb();
    wedding(db, "w");
    seat(db, "w", P, "editor");
    seedBystander(db);
    const bystander = bystanderRows(db);
    const { bucket } = await bucketWith([deleted("w", P, at(10))]);
    await replayAll(db, bucket);

    expect(weddingRow(db, "w")?.deletedAt).toEqual(seconds(at(10)));
    expect(holdsOf(db)).toEqual([]);
    expect(bystanderRows(db)).toEqual(signedOut(bystander));
  });

  it("delete, restore, delete in one window ends held on the last delete", async () => {
    const db = makeDb();
    seedOwned(db);
    const bystander = bystanderRows(db);
    const { bucket } = await bucketWith([
      deleted("w", P, at(10)),
      restored("w", Q, at(20)),
      deleted("w", Q, at(30)),
    ]);
    const [result] = await replayAll(db, bucket);

    expect(weddingRow(db, "w")).toMatchObject({ deletedByOsnProfileId: Q });
    expect(weddingRow(db, "w")?.deletedAt).toEqual(seconds(at(30)));
    expect(holdsOf(db).map((h) => [h.weddingId, h.deletedAt, h.releasedAt])).toEqual([
      ["w", seconds(at(30)), null],
    ]);
    expect(tally(result!.counts)).toEqual({
      wedding_deleted: { applied: 2 },
      wedding_restored: { applied: 1 },
    });
    expect(bystanderRows(db)).toEqual(signedOut(bystander));
  });

  it("wedding_deleted then a refused wedding_restored ends deleted, held and on the operator list", async () => {
    const deletedAt = Temporal.Instant.fromEpochMilliseconds(
      seconds(at(120)).epochMilliseconds - RESTORE_WINDOW_MS,
    );
    const db = makeDb();
    seedOwned(db, deletedAt);
    const bystander = bystanderRows(db);
    const { bucket, keys } = await bucketWith([deleted("w", Q, at(60)), restored("w", P, at(120))]);
    const [result] = await replayAll(db, bucket);

    expect(weddingRow(db, "w")?.deletedAt).toEqual(seconds(deletedAt.epochMilliseconds));
    expect(holdsOf(db).map((h) => [h.weddingId, h.deletedAt])).toEqual([
      ["w", seconds(deletedAt.epochMilliseconds)],
    ]);
    expect(tally(result!.counts)).toEqual({
      wedding_deleted: { unchanged: 1 },
      wedding_restored: { refused: 1 },
    });
    expect(await operatorEntries(bucket)).toEqual([
      { reason: "refused", subject: "w", key: keys[1], kind: "wedding_restored" },
    ]);
    expect(bystanderRows(db)).toEqual(signedOut(bystander));
  });

  it("a delete or restore of a wedding the restored rows do not hold is refused", async () => {
    const db = makeDb();
    const { bucket, keys } = await bucketWith([
      deleted("w_gone", P, at(10)),
      restored("w_gone", P, at(20)),
    ]);
    const [result] = await replayAll(db, bucket);

    expect(tally(result!.counts)).toEqual({
      wedding_deleted: { refused: 1 },
      wedding_restored: { refused: 1 },
    });
    expect(await operatorEntries(bucket)).toEqual([
      { reason: "refused", subject: "w_gone", key: keys[0], kind: "wedding_deleted" },
      { reason: "refused", subject: "w_gone", key: keys[1], kind: "wedding_restored" },
    ]);
  });

  it("an account erasure replayed before an earlier wedding_deleted of the same wedding gives no refused entry", async () => {
    const db = makeDb();
    seedOwned(db);
    const bystander = bystanderRows(db);
    const { bucket } = await bucketWith([
      deleted("w", P, at(10)),
      erasure(
        "account_erased",
        at(20),
        outcome({ deletedWeddings: ["w"], removedSeats: [{ weddingId: "w", profileId: P }] }),
      ),
      restored("w", Q, at(30)),
    ]);
    const [result] = await replayAll(db, bucket);

    expect(tally(result!.counts)).toEqual({
      account_erased: { applied: 1 },
      wedding_deleted: { unchanged: 1 },
      wedding_restored: { applied: 1 },
    });
    expect(await operatorEntries(bucket)).toEqual([]);
    expect(weddingRow(db, "w")?.deletedAt).toBeNull();
    expect(seatsOf(db, "w")).toEqual([{ profile: Q, role: "owner" }]);
    expect(bystanderRows(db)).toEqual(signedOut(bystander));
  });

  it("a wedding whose row changes between the replay's read and its write goes to the operator as raced", async () => {
    const db = makeDb();
    seedOwned(db);
    const bystander = bystanderRows(db);
    const elsewhere = Temporal.Instant.fromEpochMilliseconds(SINCE_MS + 5 * HOUR);
    beforeStatement(db, /^update "weddings"/, () => {
      db.update(weddings).set({ deletedAt: elsewhere }).where(eq(weddings.id, "w")).run();
    });
    const { bucket, keys } = await bucketWith([deleted("w", P, at(10))]);
    const [result] = await replayAll(db, bucket);

    expect(tally(result!.counts)).toEqual({ wedding_deleted: { needs_operator: 1 } });
    expect(await operatorEntries(bucket)).toEqual([
      { reason: "raced", subject: "w", key: keys[0], kind: "wedding_deleted" },
    ]);
    expect(weddingRow(db, "w")?.deletedAt).toEqual(elsewhere);
    expect(bystanderRows(db)).toEqual(signedOut(bystander));
  });

  it("a restore whose wedding is deleted again between the replay's read and its write goes to the operator as raced, and the hold follows the later delete", async () => {
    const db = makeDb();
    seedOwned(db, Temporal.Instant.fromEpochMilliseconds(SINCE_MS - DAY));
    const bystander = bystanderRows(db);
    const later = Temporal.Instant.fromEpochMilliseconds(SINCE_MS + 5 * HOUR);
    beforeStatement(db, /^update "weddings"/, () => {
      db.update(weddings)
        .set({ deletedAt: later, deletedByOsnProfileId: Q })
        .where(eq(weddings.id, "w"))
        .run();
    });
    const { bucket, keys } = await bucketWith([restored("w", P, at(30))]);
    const [result] = await replayAll(db, bucket);

    expect(tally(result!.counts)).toEqual({ wedding_restored: { needs_operator: 1 } });
    expect(await operatorEntries(bucket)).toEqual([
      { reason: "raced", subject: "w", key: keys[0], kind: "wedding_restored" },
    ]);
    expect(weddingRow(db, "w")).toMatchObject({ deletedByOsnProfileId: Q });
    expect(weddingRow(db, "w")?.deletedAt).toEqual(later);
    expect(holdsOf(db)).toEqual([
      { weddingId: "w", deletedAt: later, releasedAt: null, key: expect.any(String) },
    ]);
    expect(bystanderRows(db)).toEqual(signedOut(bystander));
  });

  it("a restore that finds the wedding deleted after the record's time leaves it deleted and held, live or dry", async () => {
    const db = makeDb();
    seedOwned(db);
    const liveDeleteAt = UNTIL_MS + 10 * MIN;
    await liveDelete(db, "w", Q, liveDeleteAt);
    const bystander = bystanderRows(db);
    const rows = rowsOf(db);
    const { bucket } = await bucketWith([deleted("w", P, at(10)), restored("w", Q, at(20))]);
    const neither = { wedding_deleted: { unchanged: 1 }, wedding_restored: { unchanged: 1 } };

    const [dry] = await replayAll(db, bucket, { dryRun: true });
    expect(tally(dry!.counts)).toEqual(neither);
    expect(rowsOf(db)).toEqual(rows);
    const [result] = await replayAll(db, bucket);

    expect(tally(result!.counts)).toEqual(neither);
    expect(rowsOf(db)).toEqual(signedOut(rows));
    expect(weddingRow(db, "w")).toMatchObject({ deletedByOsnProfileId: Q });
    expect(weddingRow(db, "w")?.deletedAt).toEqual(seconds(liveDeleteAt));
    expect(holdsOf(db).map((h) => [h.weddingId, h.deletedAt, h.releasedAt])).toEqual([
      ["w", seconds(liveDeleteAt), null],
    ]);
    expect(await operatorEntries(bucket)).toEqual([]);
    expect(bystanderRows(db)).toEqual(signedOut(bystander));
  });

  it("a second run after a later erasure of the sole owner never restores the wedding, and counts every record unchanged", async () => {
    const seed = (db: TestDb) => {
      wedding(db, "w_sole");
      seat(db, "w_sole", P, "owner");
      signedIn(db, P);
      seedBystander(db);
    };
    const live = makeDb();
    seed(live);
    const records = [
      await liveDelete(live, "w_sole", P, at(10)),
      await liveRestore(live, "w_sole", P, at(20)),
      await liveErase(live, "account_erased", at(30)),
    ];
    const db = makeDb();
    seed(db);
    const bystander = bystanderRows(db);
    const { bucket } = await bucketWith(records);

    const first = await replayAll(db, bucket);
    expect(tallyAll(first)).toEqual({
      account_erased: { applied: 1 },
      wedding_deleted: { unchanged: 1 },
      wedding_restored: { unchanged: 1 },
    });
    expect(weddingRow(db, "w_sole")?.deletedAt).toEqual(seconds(at(30)));
    expect(seatsOf(db, "w_sole")).toEqual([]);
    const after = rowsOf(db);

    const budget = ERASED_ONCE_COST + CIRE_REPLAY_COST.wedding - 1;
    const weddingCall = await replay(db, bucket, { budget });
    expect(weddingCall.cursor).not.toBeNull();
    expect(tally(weddingCall.counts)).toEqual({
      wedding_deleted: { unchanged: 1 },
      wedding_restored: { unchanged: 1 },
    });
    expect(weddingRow(db, "w_sole")?.deletedAt).toEqual(seconds(at(30)));
    const accountCall = await replay(db, bucket, { cursor: weddingCall.cursor });
    expect(accountCall.cursor).toBeNull();

    expect(tallyAll([weddingCall, accountCall])).toEqual({
      account_erased: { unchanged: 1 },
      wedding_deleted: { unchanged: 1 },
      wedding_restored: { unchanged: 1 },
    });
    expect(rowsOf(db)).toEqual(after);
    expect(holdsOf(db)).toEqual([]);
    expect(bystanderRows(db)).toEqual(signedOut(bystander));
  });

  it("a restore stamped in the same second as the deletion it finds still restores the wedding", async () => {
    const db = makeDb();
    seedOwned(db);
    const bystander = bystanderRows(db);
    const { bucket } = await bucketWith([deleted("w", P, at(10)), restored("w", Q, at(10) + 100)]);
    const [result] = await replayAll(db, bucket);

    expect(weddingRow(db, "w")).toMatchObject({ deletedAt: null, deletedByOsnProfileId: null });
    expect(holdsOf(db)).toEqual([]);
    expect(tally(result!.counts)).toEqual({
      wedding_deleted: { unchanged: 1 },
      wedding_restored: { unchanged: 1 },
    });
    expect(bystanderRows(db)).toEqual(signedOut(bystander));
  });
});

describe("a run", () => {
  async function everyKind(db: TestDb) {
    seedAccount(db);
    wedding(db, "w_del");
    seat(db, "w_del", Q, "owner");
    await seedGuest(db, "w_guest", "gst_ada", "ada@example.test", "guest");
    seedNamed(db, "w_links", Q, "usr_guest_profile", "acc_guest");
    const live = makeDb();
    seedAccount(live);
    return [
      await liveErase(live, "account_erased", at(30)),
      deleted("w_del", Q, at(40)),
      emailRemoved("w_guest", "gst_ada", at(50)),
      {
        v: 1,
        kind: "guest_links_removed",
        at: at(60),
        accountId: "acc_guest",
        profileIds: ["usr_guest_profile"],
      } satisfies DeletionRecord,
    ];
  }

  it("a second run changes nothing and counts every record unchanged", async () => {
    const db = makeDb();
    const records = await everyKind(db);
    const bystander = bystanderRows(db);
    const { bucket } = await bucketWith(records);
    const first = await replayAll(db, bucket);
    expect(tallyAll(first)).toEqual({
      account_erased: { applied: 1 },
      wedding_deleted: { applied: 1 },
      guest_email_removed: { applied: 1 },
      guest_links_removed: { applied: 1 },
    });
    const after = rowsOf(db);
    const holds = holdsOf(db);

    const second = await replayAll(db, bucket);
    expect(tallyAll(second)).toEqual({
      account_erased: { unchanged: 1 },
      wedding_deleted: { unchanged: 1 },
      guest_email_removed: { unchanged: 1 },
      guest_links_removed: { unchanged: 1 },
    });
    expect(rowsOf(db)).toEqual(after);
    expect(holdsOf(db)).toEqual(holds);
    expect(bystanderRows(db)).toEqual(signedOut(bystander));
  });

  it("a dry run writes nothing and matches a live run on records with no dependent steps", async () => {
    const db = makeDb();
    const records = await everyKind(db);
    const { bucket } = await bucketWith(records, { stop: false });
    const rows = rowsOf(db);
    const objects = await bucketObjects(bucket);

    const dry = await replayAll(db, bucket, { dryRun: true });
    expect(rowsOf(db)).toEqual(rows);
    expect(holdsOf(db)).toEqual([]);
    expect(await bucketObjects(bucket)).toEqual(objects);
    expect(dry[0]).toMatchObject({
      operatorList: null,
      holdsList: null,
      held: null,
      sweepsStopped: false,
    });

    await bucket.put(SWEEP_STOP_KEY, "restore\n");
    const live = await replayAll(db, bucket);
    expect(tallyAll(dry)).toEqual(tallyAll(live));
    expect(tallyAll(live)).toEqual({
      account_erased: { applied: 1 },
      wedding_deleted: { applied: 1 },
      guest_email_removed: { applied: 1 },
      guest_links_removed: { applied: 1 },
    });
  });

  it("a dry run of delete-then-restore reports the restore against the rows as they stand", async () => {
    const db = makeDb();
    wedding(db, "w");
    seat(db, "w", P, "owner");
    const { bucket } = await bucketWith([deleted("w", P, at(10)), restored("w", P, at(20))]);

    const [dry] = await replayAll(db, bucket, { dryRun: true });
    expect(tally(dry!.counts)).toEqual({
      wedding_deleted: { applied: 1 },
      wedding_restored: { unchanged: 1 },
    });
    expect(weddingRow(db, "w")?.deletedAt).toBeNull();
  });

  it("an account subject that does not fit the remaining budget waits for the next call and is applied once", async () => {
    const live = makeDb();
    seedAccount(live);
    const record = await liveErase(live, "account_erased", at(30));
    const db = makeDb();
    seedAccount(db);
    wedding(db, "w_first");
    seat(db, "w_first", Q, "owner");
    const bystander = bystanderRows(db);
    const { bucket, keys } = await bucketWith([deleted("w_first", Q, at(10)), record]);
    const budget = ERASED_ONCE_COST + CIRE_REPLAY_COST.wedding - 1;

    const first = await replay(db, bucket, { budget });
    expect(first).toMatchObject({ done: false, cursor: keys[1] });
    expect(tally(first.counts)).toEqual({ wedding_deleted: { applied: 1 } });
    expect(seatsOf(db, "w_shared")).toContainEqual({ profile: P, role: "owner" });

    const second = await replay(db, bucket, { budget, cursor: first.cursor });
    expect(second.done).toBe(true);
    expect(tally(second.counts)).toEqual({ account_erased: { applied: 1 } });
    for (const w of ["w_sole", "w_shared", "w_lower"]) {
      expect(seatsOf(db, w)).toEqual(seatsOf(live, w));
      expect(weddingRow(db, w)).toEqual(weddingRow(live, w));
    }
    expect(bystanderRows(db)).toEqual(signedOut(bystander));
  });

  it("a guest subject that does not fit the remaining budget waits for the next call", async () => {
    const db = makeDb();
    const names = ["one", "two", "three"];
    for (const n of names) await seedGuest(db, `w_${n}`, `gst_${n}`, `${n}@example.test`, "guest");
    seedBystander(db);
    const bystander = bystanderRows(db);
    const { bucket, keys } = await bucketWith(
      names.map((n, i) => emailRemoved(`w_${n}`, `gst_${n}`, at(10 * (i + 1)))),
    );
    const budget = 2 * CIRE_REPLAY_COST.guest;

    const first = await replay(db, bucket, { budget });
    expect(first).toMatchObject({ done: false, cursor: keys[2] });
    expect(tally(first.counts)).toEqual({ guest_email_removed: { applied: 2 } });
    const second = await replay(db, bucket, { budget, cursor: first.cursor });
    expect(second.done).toBe(true);
    expect(tally(second.counts)).toEqual({ guest_email_removed: { applied: 1 } });
    expect(bystanderRows(db)).toEqual(signedOut(bystander));
  });

  it("an account too big for a fresh call has its sessions ended, goes to the operator too_large, and nothing else changes", async () => {
    const live = makeDb();
    seedAccount(live);
    const record = await liveErase(live, "account_erased", at(30));
    const db = makeDb();
    seedAccount(db);
    const rows = rowsOf(db);
    const { bucket, keys } = await bucketWith([record, linksRemoved(at(40))]);
    const budget = ERASED_ONCE_COST + REPLAY_ERASURE_COST.removeGuestLinks - 1;
    const tooLarge = {
      account_erased: { needs_operator: 1 },
      guest_links_removed: { needs_operator: 1 },
    };

    const statements = recordStatements(db);
    const [dry] = await replayAll(db, bucket, { budget, dryRun: true });
    expect(tally(dry!.counts)).toEqual(tooLarge);
    expect(rowsOf(db)).toEqual(rows);

    statements.length = 0;
    const left = sessionsTheRecordsLeave(db);
    const [result] = await replayAll(db, bucket, { budget });
    expect(tally(result!.counts)).toEqual(tooLarge);
    expect(
      statements.filter((s) => s.sql.startsWith('delete from "organiser_sessions" where "')),
    ).toHaveLength(REPLAY_ERASURE_COST.endSessions);
    expect(left()).toEqual([B]);
    expect(rowsOf(db)).toEqual(signedOut(rows));
    expect(await operatorEntries(bucket)).toEqual([
      { reason: "too_large", subject: ACCOUNT, key: keys[0], kind: "account_erased" },
      { reason: "too_large", subject: ACCOUNT, key: keys[1], kind: "guest_links_removed" },
    ]);
  });

  it("a too_large account ends its sessions in a call with one statement left, and waits for the next call with none", async () => {
    const live = makeDb();
    seedAccount(live);
    const record = await liveErase(live, "account_erased", at(30));
    const db = makeDb();
    seedAccount(db);
    const first = { weddingId: "w_first", address: "first@example.test" };
    const { bucket, keys } = await bucketWith([
      unsubscribeRecord(
        first.weddingId,
        await hashGuestEmail(first.weddingId, first.address),
        "acc_first",
        at(10),
      ),
      record,
    ]);
    const budget = CIRE_REPLAY_COST.unsubscribe.account;
    const statements = recordStatements(db);
    const erasureEnds = () =>
      statements.filter((s) => s.sql.startsWith('delete from "organiser_sessions" where "')).length;

    const call = await replay(db, bucket, { budget });
    expect(call).toMatchObject({ done: false, cursor: keys[1] });
    expect(erasureEnds()).toBe(0);
    const last = await replay(db, bucket, { budget, cursor: call.cursor });
    expect(last.done).toBe(true);
    expect(tally(last.counts)).toEqual({ account_erased: { needs_operator: 1 } });
    expect(erasureEnds()).toBe(REPLAY_ERASURE_COST.endSessions);

    const exact = makeDb();
    seedAccount(exact);
    const exactStatements = recordStatements(exact);
    const left = sessionsTheRecordsLeave(exact);
    const one = await replay(exact, bucket, {
      budget: CIRE_REPLAY_COST.unsubscribe.account + REPLAY_ERASURE_COST.endSessions,
    });
    expect(one.done).toBe(true);
    expect(
      exactStatements.filter((s) => s.sql.startsWith('delete from "organiser_sessions" where "')),
    ).toHaveLength(REPLAY_ERASURE_COST.endSessions);
    expect(left()).toEqual([B]);
  });

  const HOLD_HOOKS = 3;
  const FIRST_SIGN_OUT = 3;
  const LAST_SIGN_OUT = 3;
  const DRY_SIGN_OUT = 1;

  const EVERY_KIND_COST =
    ERASED_ONCE_COST +
    CIRE_REPLAY_COST.wedding +
    CIRE_REPLAY_COST.guest +
    REPLAY_ERASURE_COST.removeGuestLinks;

  it("a call spends no more statements than its subjects are charged and the hooks' nine", async () => {
    const db = makeDb();
    const records = await everyKind(db);
    const { bucket } = await bucketWith(records);
    const statements = recordStatements(db);
    const result = await replay(db, bucket, { budget: EVERY_KIND_COST });
    expect(result.done).toBe(true);
    expect(statements.length).toBeLessThanOrEqual(
      EVERY_KIND_COST + HOLD_HOOKS + FIRST_SIGN_OUT + LAST_SIGN_OUT,
    );
    expect(EVERY_KIND_COST).toBeLessThanOrEqual(CIRE_REPLAY_STATEMENT_BUDGET);
  });

  it("where the Musubi AI Worker is expected, a call that takes seats is charged and sends one statement more, and queues each seat's person", async () => {
    const answers = [];
    for (const aiExpected of [false, true]) {
      const db = makeDb();
      const records = await everyKind(db);
      const { bucket } = await bucketWith(records);
      const seats = () =>
        db
          .select({ wedding: weddingHosts.weddingId, profile: weddingHosts.osnProfileId })
          .from(weddingHosts)
          .all()
          .map(({ wedding: w, profile }) => `${w} ${profile}`);
      const before = seats();
      const statements = recordStatements(db);
      const budget = EVERY_KIND_COST + (aiExpected ? 1 : 0);
      const short = aiExpected
        ? await replay(makeDb(), bucket, { budget: budget - 1, aiExpected })
        : null;
      const result = await replay(db, bucket, { budget, aiExpected });
      const sent = statements.length;
      const after = new Set(seats());
      const queued = db.all<{ wedding: string; profile: string }>(
        sql`SELECT wedding_id AS wedding, profile_id AS profile FROM ai_endings`,
      );
      answers.push({
        done: result.done,
        short: short?.done ?? null,
        sent,
        queued: queued.map(({ wedding: w, profile }) => `${w} ${profile}`).toSorted(),
        gone: before.filter((id) => !after.has(id)).toSorted(),
      });
    }
    const [off, on] = answers;
    expect(off).toMatchObject({ done: true, queued: [] });
    expect(on).toMatchObject({ done: true, short: false, sent: off!.sent + 1 });
    expect(on!.gone.length).toBeGreaterThan(0);
    expect(on!.queued).toEqual(on!.gone);
    expect(EVERY_KIND_COST + 1).toBeLessThanOrEqual(CIRE_REPLAY_STATEMENT_BUDGET);
  });

  it.each([
    { to: "an address", osnAccountId: null, charge: CIRE_REPLAY_COST.unsubscribe.address },
    { to: "an account", osnAccountId: "acc_x", charge: CIRE_REPLAY_COST.unsubscribe.account },
  ])(
    "an unsubscribe from an email to $to is charged the statements it sends, so two fit a call of twice that and not one less",
    async ({ osnAccountId, charge }) => {
      const seeded = async () => {
        const db = makeDb();
        for (const w of ["w_one", "w_two"]) {
          // oxlint-disable-next-line no-await-in-loop -- one wedding at a time
          await seedGuest(db, w, `gst_${w}`, "ada@example.test", "guest");
        }
        return db;
      };
      const { bucket } = await bucketWith([
        unsubscribeRecord(
          "w_one",
          await hashGuestEmail("w_one", "ada@example.test"),
          osnAccountId,
          at(10),
        ),
        unsubscribeRecord(
          "w_two",
          await hashGuestEmail("w_two", "ada@example.test"),
          osnAccountId,
          at(20),
        ),
      ]);

      const db = await seeded();
      const statements = recordStatements(db);
      const both = await replay(db, bucket, { budget: 2 * charge });
      expect(both.done).toBe(true);
      expect(tally(both.counts)).toEqual({ guest_unsubscribed: { applied: 2 } });
      expect(statements).toHaveLength(2 * charge + HOLD_HOOKS + FIRST_SIGN_OUT + LAST_SIGN_OUT);

      const short = await seeded();
      const one = await replay(short, bucket, { budget: 2 * charge - 1 });
      expect(one.done).toBe(false);
      expect(tally(one.counts)).toEqual({ guest_unsubscribed: { applied: 1 } });
    },
  );

  it("a live account's stages reach the database as one batch, and a wedding's write and hold as another", async () => {
    const db = makeDb();
    seedAccount(db);
    wedding(db, "w_del");
    seat(db, "w_del", Q, "owner");
    const live = makeDb();
    seedAccount(live);
    const records = [
      await liveErase(live, "account_erased", at(30)),
      linksRemoved(at(35)),
      deleted("w_del", Q, at(40)),
    ];
    const { bucket } = await bucketWith(records);
    const batches: number[] = [];
    Object.defineProperty(db, "batch", {
      configurable: true,
      value: async (statements: ReadonlyArray<PromiseLike<unknown>>) => {
        batches.push(statements.length);
        const results: unknown[] = [];
        for (const statement of statements) results.push(await statement);
        return results;
      },
    });

    const result = await replay(db, bucket);
    expect(result.done).toBe(true);
    expect(tally(result.counts)).toEqual({
      account_erased: { applied: 1 },
      guest_links_removed: { applied: 1 },
      wedding_deleted: { applied: 1 },
    });
    expect(batches).toEqual([
      FIRST_SIGN_OUT,
      ERASED_ONCE_COST + REPLAY_ERASURE_COST.removeGuestLinks,
      CIRE_REPLAY_COST.wedding - 1,
      LAST_SIGN_OUT,
    ]);
    expect(weddingRow(db, "w_del")?.deletedAt).toEqual(seconds(at(40)));
    expect(holdsOf(db).map((h) => h.weddingId)).toEqual(["w_del"]);
  });

  const batchesOf = (db: TestDb) => {
    const batches: number[] = [];
    Object.defineProperty(db, "batch", {
      configurable: true,
      value: async (statements: ReadonlyArray<PromiseLike<unknown>>) => {
        batches.push(statements.length);
        const results: unknown[] = [];
        for (const statement of statements) results.push(await statement);
        return results;
      },
    });
    return batches;
  };
  const placedHolds = () =>
    counterValue(CIRE_METRICS.deletionReplayHolds, { action: "placed", dry_run: false });
  const seatOf = (profileId: string) => [{ weddingId: "w1", profileId }];
  const ACCOUNT_SHAPES = [
    {
      shape: "every stage but the later-settled read",
      records: () => [
        erasure(
          "account_erased",
          at(10),
          outcome({
            deletedWeddings: ["w1"],
            removedSeats: seatOf(P),
            cleanUp: "done",
            finished: true,
          }),
        ),
        linksRemoved(at(11)),
      ],
      cost: ERASED_ONCE_COST + REPLAY_ERASURE_COST.removeGuestLinks,
      held: 1,
    },
    {
      shape: "links alone",
      records: () => [linksRemoved(at(10))],
      cost: REPLAY_ERASURE_COST.removeGuestLinks,
      held: 0,
    },
    {
      shape: "a finished erasure with no clean-up",
      records: () => [
        erasure("account_erased", at(10), outcome({ deletedWeddings: ["w1"], finished: true })),
      ],
      cost:
        REPLAY_ERASURE_COST.deleteWeddings +
        CIRE_REPLAY_COST.holdDeleted +
        REPLAY_ERASURE_COST.clearDeleters +
        REPLAY_ERASURE_COST.endSessions,
      held: 1,
    },
    {
      shape: "a host's clean-up alone",
      records: () => [erasure("organiser_data_removed", at(10), outcome({ cleanUp: "done" }))],
      cost: REPLAY_ERASURE_COST.cleanUp.host + CIRE_REPLAY_COST.deletersKept,
      held: 0,
    },
    {
      shape: "a wedding a later record settled",
      records: () => [
        erasure("account_erased", at(10), outcome({ unsettledWeddings: ["w1"] })),
        erasure(
          "account_erased",
          at(11),
          outcome({ deletedWeddings: ["w1"], removedSeats: seatOf(P) }),
        ),
      ],
      cost:
        REPLAY_ERASURE_COST.deleteWeddings +
        REPLAY_ERASURE_COST.removeSeats +
        CIRE_REPLAY_COST.seatsLeft +
        CIRE_REPLAY_COST.holdDeleted +
        REPLAY_ERASURE_COST.endSessions,
      held: 1,
    },
    {
      shape: "seats alone",
      records: () => [
        erasure("organiser_data_removed", at(10), outcome({ removedSeats: seatOf(P) })),
      ],
      cost: REPLAY_ERASURE_COST.removeSeats,
      held: 0,
    },
  ];
  const seedShape = (db: TestDb) => {
    wedding(db, "w1");
    seat(db, "w1", P, "owner");
    seat(db, "w1", Q, "owner");
    signedIn(db, P);
  };

  it.each(ACCOUNT_SHAPES)(
    "a live account sends exactly its charge as one batch, and counts the holds it places: $shape",
    async ({ records, cost, held }) => {
      const db = makeDb();
      seedShape(db);
      const { bucket } = await bucketWith(records());
      const batches = batchesOf(db);
      const before = await placedHolds();

      expect((await replay(db, bucket)).done).toBe(true);
      expect(batches).toEqual([FIRST_SIGN_OUT, cost, LAST_SIGN_OUT]);
      expect((await placedHolds()) - before).toBe(held);
    },
  );

  it.each(ACCOUNT_SHAPES)(
    "a dry call charges an account exactly the reads it sends: $shape",
    async ({ records }) => {
      const db = makeDb();
      seedShape(db);
      const gone = Array.from({ length: CIRE_REPLAY_STATEMENT_BUDGET }, (_, i) =>
        deleted(`w_gone_${i}`, Q, at(20) + i),
      );
      const { bucket } = await bucketWith([...records(), ...gone]);
      const statements = recordStatements(db);

      const result = await replay(db, bucket, { dryRun: true });
      expect(result.done).toBe(false);
      expect(statements).toHaveLength(CIRE_REPLAY_STATEMENT_BUDGET + 1 + DRY_SIGN_OUT);
    },
  );

  it("a dry call counts a record applied when one stage alone would change a row, a revoke mark the sign-out keeps included, as the live call does", async () => {
    const cases = [
      {
        records: [erasure("organiser_data_removed", at(10), outcome({ removedSeats: seatOf(P) }))],
        seed: (db: TestDb) => {
          wedding(db, "w1");
          seat(db, "w1", P, "owner");
          seat(db, "w1", Q, "owner");
        },
      },
      {
        records: [erasure("account_erased", at(10), outcome({ finished: true }))],
        seed: (db: TestDb) => {
          wedding(db, "w_by", Temporal.Instant.fromEpochMilliseconds(SINCE_MS - DAY), P);
          seat(db, "w_by", Q, "owner");
        },
      },
      {
        records: [erasure("cire_data_erased", at(10), outcome({}))],
        seed: (db: TestDb) => {
          signedIn(db, P);
          db.insert(organiserSessions)
            .values({
              id: `osr_${P}`,
              token: `osr_${P} req`,
              osnProfileId: P,
              osnSub: "",
              expiresAt: Temporal.Instant.fromEpochMilliseconds(NOW_MS + MIN),
              createdAt: Temporal.Instant.fromEpochMilliseconds(UNTIL_MS - MIN),
            })
            .run();
        },
      },
    ];
    for (const { records, seed } of cases) {
      const db = makeDb();
      seed(db);
      // oxlint-disable-next-line no-await-in-loop -- one case at a time
      const { bucket } = await bucketWith(records);
      // oxlint-disable-next-line no-await-in-loop -- one case at a time
      const dry = await replay(db, bucket, { dryRun: true });
      // oxlint-disable-next-line no-await-in-loop -- one case at a time
      const live = await replay(db, bucket);
      expect(tally(dry.counts)).toEqual(tally(live.counts));
      expect(Object.values(tally(live.counts))).toEqual([{ applied: 1 }]);
    }
  });

  it("a dry call counts a record unchanged when no stage would change a row, as the live call does", async () => {
    const cases = [
      { records: [linksRemoved(at(10))], seed: () => undefined },
      {
        records: [erasure("cire_data_erased", at(10), outcome({}))],
        seed: (db: TestDb) => signedIn(db, P),
      },
      {
        records: [erasure("organiser_data_removed", at(10), outcome({ cleanUp: "done" }))],
        seed: (db: TestDb) => {
          wedding(db, "w_by", Temporal.Instant.fromEpochMilliseconds(SINCE_MS - DAY), P);
          seat(db, "w_by", Q, "owner");
          db.insert(weddingHosts)
            .values({
              id: "whost_w_by_kept",
              weddingId: "w_by",
              osnProfileId: P,
              addedByOsnProfileId: Q,
              role: "owner",
              createdAt: SEEDED,
            })
            .run();
        },
      },
    ];
    for (const { records, seed } of cases) {
      const db = makeDb();
      seed(db);
      // oxlint-disable-next-line no-await-in-loop -- one case at a time
      const { bucket } = await bucketWith(records);
      // oxlint-disable-next-line no-await-in-loop -- one case at a time
      const dry = await replay(db, bucket, { dryRun: true });
      // oxlint-disable-next-line no-await-in-loop -- one case at a time
      const live = await replay(db, bucket);
      expect(tally(dry.counts)).toEqual(tally(live.counts));
      expect(Object.values(tally(live.counts))).toEqual([{ unchanged: 1 }]);
    }
  });

  it("a wedding already as its record left it sends its hold alone, and counts the hold it places", async () => {
    const db = makeDb();
    wedding(db, "w_old", Temporal.Instant.fromEpochMilliseconds(SINCE_MS - 8 * DAY), Q);
    seat(db, "w_old", Q, "owner");
    const { bucket } = await bucketWith([deleted("w_old", Q, at(40))]);
    const batches = batchesOf(db);
    const before = await placedHolds();

    const result = await replay(db, bucket);
    expect(tally(result.counts)).toEqual({ wedding_deleted: { unchanged: 1 } });
    expect(batches).toEqual([FIRST_SIGN_OUT, 1, LAST_SIGN_OUT]);
    expect((await placedHolds()) - before).toBe(1);
    expect(holdsOf(db).map((h) => h.weddingId)).toEqual(["w_old"]);
  });

  it("a too_large account with no sessions to end is charged nothing", async () => {
    const db = makeDb();
    const gone = Array.from({ length: CIRE_REPLAY_STATEMENT_BUDGET }, (_, i) =>
      deleted(`w_gone_${i}`, Q, at(20) + i),
    );
    const { bucket } = await bucketWith([
      erasure("organiser_data_removed", at(10), outcome({ cleanUp: "done" })),
      ...gone,
    ]);
    const budget = REPLAY_ERASURE_COST.cleanUp.host + CIRE_REPLAY_COST.deletersKept - 1;
    const statements = recordStatements(db);

    const result = await replay(db, bucket, { dryRun: true, budget });
    expect(tally(result.counts)).toEqual({
      organiser_data_removed: { needs_operator: 1 },
      wedding_deleted: { refused: budget },
    });
    expect(statements).toHaveLength(budget + 1 + DRY_SIGN_OUT);
  });

  it("a too_large account with no sessions to end is listed in a live call with no statement left", async () => {
    const db = makeDb();
    wedding(db, "w_first");
    seat(db, "w_first", Q, "owner");
    const { bucket, keys } = await bucketWith([
      unsubscribeRecord(
        "w_first",
        await hashGuestEmail("w_first", "first@example.test"),
        "acc_first",
        at(10),
      ),
      erasure("organiser_data_removed", at(20), outcome({ cleanUp: "done" })),
    ]);
    const budget = CIRE_REPLAY_COST.unsubscribe.account;
    const statements = recordStatements(db);

    const call = await replay(db, bucket, { budget });
    expect(call).toMatchObject({ done: true, cursor: null });
    expect(tally(call.counts)).toEqual({
      guest_unsubscribed: { applied: 1 },
      organiser_data_removed: { needs_operator: 1 },
    });
    expect(await operatorEntries(bucket)).toEqual([
      { reason: "too_large", subject: ACCOUNT, key: keys[1], kind: "organiser_data_removed" },
    ]);
    expect(statements).toHaveLength(budget + HOLD_HOOKS + FIRST_SIGN_OUT + LAST_SIGN_OUT);
  });

  it("a dry call charges each subject the reads it sends, and still sends an account too big for a live call to the operator", async () => {
    const seed = async () => {
      const live = makeDb();
      seedAccount(live);
      const record = await liveErase(live, "account_erased", at(30));
      const db = makeDb();
      seedAccount(db);
      for (const w of ["w_first", "w_second"]) {
        wedding(db, w);
        seat(db, w, Q, "owner");
      }
      return {
        db,
        records: [record, deleted("w_first", Q, at(40)), deleted("w_second", Q, at(50))],
      };
    };
    const accountReads = 5 * CIRE_REPLAY_DRY_COST.accountStage;
    const dryCharged = accountReads + 2 * CIRE_REPLAY_DRY_COST.wedding;

    const { db, records } = await seed();
    const { bucket } = await bucketWith(records);
    const statements = recordStatements(db);
    const dry = await replayAll(db, bucket, { dryRun: true, budget: ERASED_ONCE_COST });
    expect(dry).toHaveLength(1);
    expect(statements).toHaveLength(dryCharged + 1 + DRY_SIGN_OUT);
    const live = await replayAll(db, bucket, { budget: ERASED_ONCE_COST });
    expect(live).toHaveLength(2);
    expect(tallyAll(dry)).toEqual(tallyAll(live));

    const short = await seed();
    const shortBucket = await bucketWith(short.records);
    const [refused] = await replayAll(short.db, shortBucket.bucket, {
      dryRun: true,
      budget: ERASED_ONCE_COST - 1,
    });
    expect(tally(refused!.counts)).toEqual({
      account_erased: { needs_operator: 1 },
      wedding_deleted: { applied: 2 },
    });
  });

  it("a budget below a wedding's, a guest's or an unsubscribe's cost is raised to the largest, so the first subject of every call still runs", async () => {
    const db = makeDb();
    wedding(db, "w");
    seat(db, "w", Q, "owner");
    await seedGuest(db, "w_guest", "gst_ada", "ada@example.test", "guest");
    seedBystander(db);
    const bystander = bystanderRows(db);
    const { bucket } = await bucketWith([
      deleted("w", Q, at(10)),
      emailRemoved("w_guest", "gst_ada", at(20)),
      unsubscribeRecord(
        "w_guest",
        await hashGuestEmail("w_guest", "ada@example.test"),
        "acc_x",
        at(30),
      ),
    ]);

    const results = await replayAll(db, bucket, { budget: 1 });
    expect(CIRE_REPLAY_BUDGET_FLOOR).toBe(CIRE_REPLAY_COST.unsubscribe.account);
    expect(results).toHaveLength(2);
    expect(tallyAll(results)).toEqual({
      wedding_deleted: { applied: 1 },
      guest_email_removed: { applied: 1 },
      guest_unsubscribed: { applied: 1 },
    });
    expect(bystanderRows(db)).toEqual(signedOut(bystander));
  });

  it("a wedding sent to the operator is listed once when a later call of the run evaluates its record again", async () => {
    const live = makeDb();
    wedding(live, "w");
    seat(live, "w", P, "owner");
    seat(live, "w", Q, "owner", 10);
    const record = await liveErase(live, "account_erased", at(30));
    const db = makeDb();
    wedding(db, "w");
    seat(db, "w", P, "owner");
    wedding(db, "w_later");
    seat(db, "w_later", Q, "owner");
    seedBystander(db);
    const bystander = bystanderRows(db);
    const { bucket, keys } = await bucketWith([record, deleted("w_later", Q, at(40))]);
    const accountCost =
      REPLAY_ERASURE_COST.removeSeats +
      REPLAY_ERASURE_COST.cleanUp.account +
      REPLAY_ERASURE_COST.clearDeleters +
      REPLAY_ERASURE_COST.endSessions;

    const first = await replay(db, bucket, { budget: accountCost });
    expect(first).toMatchObject({ done: false, cursor: keys[1] });
    const second = await replay(db, bucket, { budget: accountCost, cursor: keys[0] });
    expect(second.done).toBe(false);
    await replay(db, bucket, { budget: accountCost, cursor: second.cursor });

    expect(await operatorEntries(bucket)).toEqual([
      { reason: "would_leave_no_owner", subject: "w", key: keys[0], kind: "account_erased" },
    ]);
    expect(bystanderRows(db)).toEqual(signedOut(bystander));
  });

  it("an operator entry's subject is the stripped id, and the bystander's rows stay", async () => {
    const db = makeDb();
    wedding(db, "w_only");
    seat(db, "w_only", P, "owner");
    signedIn(db, P);
    seedBystander(db);
    const bystander = bystanderRows(db);
    const { bucket } = await bucketWith([
      deleted("w_missing", P, at(10)),
      erasure("cire_data_erased", at(20)),
      erasure(
        "account_erased",
        at(30),
        outcome({ removedSeats: [{ weddingId: "w_only", profileId: P }] }),
        [P],
      ),
    ]);
    await replayAll(db, bucket);

    const entries = await operatorEntries(bucket);
    expect(entries.map((e) => [e.reason, e.subject]).toSorted()).toEqual([
      ["no_outcome", ACCOUNT],
      ["refused", "w_missing"],
      ["would_leave_no_owner", "w_only"],
    ]);
    for (const entry of entries) expect(entry.subject).not.toContain(":");
    expect(
      db.select().from(organiserSessions).where(eq(organiserSessions.osnProfileId, P)).all(),
    ).toEqual([]);
    expect(bystanderRows(db)).toEqual(signedOut(bystander));
  });

  it("an unreadable wedding_restored goes to the operator and holds nothing more", async () => {
    const db = makeDb();
    wedding(db, "w_held", Temporal.Instant.fromEpochMilliseconds(SINCE_MS - DAY), P);
    seat(db, "w_held", P, "owner");
    wedding(db, "w_old", Temporal.Instant.fromEpochMilliseconds(SINCE_MS - 8 * DAY), P);
    seat(db, "w_old", P, "owner");
    const { bucket } = await bucketWith([]);
    const key = `records/${String(at(30)).padStart(13, "0")}-wedding_restored-${"ab".repeat(16)}.json`;
    await bucket.put(key, "{ not a record");

    const [result] = await replayAll(db, bucket);
    expect(result).toMatchObject({ unreadable: 1, holdsPlaced: 1, held: 1 });
    expect(holdsOf(db).map((h) => h.weddingId)).toEqual(["w_held"]);
    expect(await operatorEntries(bucket)).toEqual([
      { reason: "unreadable", subject: null, key, kind: "wedding_restored" },
    ]);
  });
});

describe("the stop and the holds", () => {
  const seedDeleted = (db: TestDb) => {
    wedding(db, "w_held", Temporal.Instant.fromEpochMilliseconds(SINCE_MS - DAY), P);
    seat(db, "w_held", P, "owner");
    wedding(db, "w_old", Temporal.Instant.fromEpochMilliseconds(SINCE_MS - 8 * DAY), P);
    seat(db, "w_old", P, "owner");
    wedding(db, "w_ownerless", Temporal.Instant.fromEpochMilliseconds(SINCE_MS - DAY), P);
    seat(db, "w_ownerless", P, "editor");
  };

  it("a live call without sweep/stop fails and writes nothing", async () => {
    const db = makeDb();
    seedDeleted(db);
    const { bucket } = await bucketWith([deleted("w_held", P, at(10))], { stop: false });
    const error = await run(db, Effect.flip(replayCireRecords(replayInput(bucket))));

    expect(error).toBeInstanceOf(SweepsNotStopped);
    expect(error).toMatchObject({ _tag: "SweepsNotStopped" });
    expect(holdsOf(db)).toEqual([]);
    expect(await readList(bucket, HOLDS_LIST_KEY)).toBeNull();
  });

  it("a run's first live call holds every wedding that stood soft-deleted at the restore point and lists the holds", async () => {
    const dryDb = makeDb();
    seedDeleted(dryDb);
    const dry = await bucketWith([
      erasure("account_erased", at(10), outcome({ deletedWeddings: ["w_old"] })),
    ]);
    const [counted] = await replayAll(dryDb, dry.bucket, { dryRun: true });
    expect(counted).toMatchObject({ holdsPlaced: 1, held: null, holdsList: null });
    expect(holdsOf(dryDb)).toEqual([]);

    const db = makeDb();
    seedDeleted(db);
    const { bucket } = await bucketWith([]);
    const [result] = await replayAll(db, bucket);
    expect(result).toMatchObject({ holdsPlaced: 1, held: 1, holdsList: true, sweepsStopped: true });
    const [hold] = holdsOf(db);
    expect(await readList(bucket, HOLDS_LIST_KEY)).toEqual([
      { key: hold!.key, kind: "held_wedding", reason: "window_open", subject: "w_held" },
    ]);
  });

  it("a later call places holds again and writes the list on the run's last call", async () => {
    const db = makeDb();
    seedDeleted(db);
    const budget = CIRE_REPLAY_BUDGET_FLOOR;
    const dryPerCall = budget / CIRE_REPLAY_DRY_COST.wedding;
    const livePerCall = Math.floor(budget / CIRE_REPLAY_COST.wedding);
    const ids = Array.from({ length: dryPerCall + 1 }, (_, i) => `w_${String(i).padStart(2, "0")}`);
    for (const w of ids) {
      wedding(db, w);
      seat(db, w, Q, "owner");
    }
    const { bucket, keys } = await bucketWith(ids.map((w, i) => deleted(w, Q, at(10 + i))));

    const dry = await replay(db, bucket, { dryRun: true, budget });
    expect(dry).toMatchObject({
      done: false,
      cursor: keys[dryPerCall],
      holdsPlaced: 1,
    });
    const dryLast = await replay(db, bucket, { dryRun: true, budget, cursor: dry.cursor });
    expect(dryLast).toMatchObject({ done: true, holdsPlaced: null });

    const first = await replay(db, bucket, { budget });
    expect(first).toMatchObject({
      done: false,
      cursor: keys[livePerCall],
      holdsPlaced: 1,
      held: 1,
    });
    db.update(weddings)
      .set({ deletedAt: Temporal.Instant.fromEpochMilliseconds(SINCE_MS - HOUR) })
      .where(eq(weddings.id, "w_old"))
      .run();
    const second = await replay(db, bucket, { budget, cursor: first.cursor });
    expect(second).toMatchObject({ done: false, holdsPlaced: 1, held: null, holdsList: null });
    let last = second;
    while (last.cursor !== null) last = await replay(db, bucket, { budget, cursor: last.cursor });
    expect(last).toMatchObject({
      done: true,
      holdsPlaced: 0,
      held: ids.length + 2,
      holdsList: true,
    });
    expect(
      ((await readList(bucket, HOLDS_LIST_KEY)) ?? []).map((e) => e.subject).toSorted(),
    ).toEqual([...ids, "w_held", "w_old"]);
  });

  it("a holds list that cannot be written is answered and logged, with no id", async () => {
    const db = makeDb();
    seedDeleted(db);
    const { bucket } = await bucketWith([]);
    const failing: DeletionRecordBucket = {
      ...bucket,
      put: (key, value, options) =>
        key === HOLDS_LIST_KEY
          ? Promise.reject(new Error("down"))
          : bucket.put(key, value, options),
    };
    let result: CireReplayResult | undefined;
    const logs = await captureLogs(async () => {
      result = await runCire(
        replayCireRecords(replayInput(failing)).pipe(Effect.provideService(DbService, db)),
      );
    });
    expect(result).toMatchObject({ holdsList: false, held: 1 });
    expect(logs).toContain("deletion replay holds list not written");
    expect(logs).not.toContain("w_held");
  });

  it("the operator's release frees the holds it names, counts the rest, and lists what is left", async () => {
    const db = makeDb();
    seedDeleted(db);
    const { bucket } = await bucketWith([]);
    await replayAll(db, bucket);
    const [hold] = holdsOf(db);
    const keys = [hold!.key, hold!.key, "f".repeat(32)];
    const metric = CIRE_METRICS.deletionReplayHolds;
    const released = (dryRun: boolean) =>
      counterValue(metric, { action: "released", dry_run: dryRun });
    const before = [await released(true), await released(false)];

    const dry = await run(db, releaseCireHolds({ bucket, keys, nowMs: NOW_MS, dryRun: true }));
    expect(dry).toEqual({ released: 1, notHeld: 1, held: null, holdsList: null });
    expect(holdsOf(db)[0]!.releasedAt).toBeNull();

    const live = await run(db, releaseCireHolds({ bucket, keys, nowMs: NOW_MS, dryRun: false }));
    expect(live).toEqual({ released: 1, notHeld: 1, held: 0, holdsList: true });
    expect(holdsOf(db)[0]!.releasedAt).not.toBeNull();
    expect(await readList(bucket, HOLDS_LIST_KEY)).toEqual([]);

    expect(await run(db, releaseCireHolds({ bucket, keys, nowMs: NOW_MS, dryRun: false }))).toEqual(
      {
        released: 0,
        notHeld: 2,
        held: 0,
        holdsList: true,
      },
    );
    expect([await released(true), await released(false)]).toEqual([before[0]! + 1, before[1]! + 1]);

    expect(CIRE_REPLAY_RELEASE_MAX).toBe(200);
    const many = Array.from({ length: CIRE_REPLAY_RELEASE_MAX + 1 }, (_, i) =>
      i.toString(16).padStart(32, "0"),
    );
    expect(
      await run(db, releaseCireHolds({ bucket, keys: many, nowMs: NOW_MS, dryRun: true })),
    ).toEqual({ released: 0, notHeld: CIRE_REPLAY_RELEASE_MAX + 1, held: null, holdsList: null });
  });
});

describe("what leaves the process", () => {
  it("the answer, the logs and the spans carry counts and tokens, never an id", async () => {
    const db = makeDb();
    const records = await (async () => {
      seedAccount(db, { qOwnsShared: false });
      wedding(db, "w_del");
      seat(db, "w_del", Q, "owner");
      await seedGuest(db, "w_guest", "gst_ada", "ada@example.test", "guest");
      const live = makeDb();
      seedAccount(live);
      return [
        await liveErase(live, "account_erased", at(30)),
        deleted("w_del", Q, at(40)),
        restored("w_missing", Q, at(45)),
        emailRemoved("w_guest", "gst_ada", at(50)),
        erasure("cire_data_erased", at(55)),
        unsubscribeRecord(
          "w_guest",
          await hashGuestEmail("w_guest", "ada@example.test"),
          "acc_x",
          at(58),
        ),
      ];
    })();
    const mailbox = mailboxKey(await hashGuestEmail("w_guest", "ada@example.test"));
    const { bucket } = await bucketWith(records);
    let answer: unknown;
    let release: unknown;
    let logs = "";
    const spans = await captureSpans(async () => {
      logs = await captureLogs(async () => {
        const first = await runCire(
          replayCireRecords(replayInput(bucket)).pipe(Effect.provideService(DbService, db)),
        );
        const last = await runCire(
          replayCireRecords(replayInput(bucket, { cursor: first.cursor })).pipe(
            Effect.provideService(DbService, db),
          ),
        );
        answer = [first, last];
        release = await runCire(
          releaseCireHolds({ bucket, keys: ["0".repeat(32)], nowMs: NOW_MS, dryRun: false }).pipe(
            Effect.provideService(DbService, db),
          ),
        );
      });
    });

    const outward = JSON.stringify({ answer, release, logs, spans });
    for (const id of [
      ACCOUNT,
      P,
      P2,
      Q,
      "w_sole",
      "w_shared",
      "w_lower",
      "w_del",
      "w_missing",
      "w_guest",
      "gst_ada",
      "acc_x",
      mailbox,
    ]) {
      expect(outward).not.toContain(id);
    }
    expect(JSON.stringify(await operatorEntries(bucket))).toContain("w_shared");
    const names = new Set(spans.map((s) => s.name));
    for (const name of [
      "cire.deletion_replay.call",
      "cire.deletion_replay.account",
      "cire.deletion_replay.wedding",
      "cire.deletion_replay.guest",
      "cire.deletion_replay.unsubscribe",
      "cire.deletion_replay.sign_out",
      "cire.deletion_replay.release",
    ]) {
      expect(names).toContain(name);
    }
    const attributesOf = (name: string) =>
      spans.filter((s) => s.name === name).map((s) => s.attributes);
    expect(attributesOf("cire.deletion_replay.call")).toEqual([
      expect.objectContaining({ dry_run: false, records: records.length }),
      expect.objectContaining({ dry_run: false, records: records.length }),
    ]);
    expect(attributesOf("cire.deletion_replay.account")).toEqual([
      expect.objectContaining({ dry_run: false, records: 2, cost: expect.any(Number) }),
    ]);
    expect(attributesOf("cire.deletion_replay.wedding")).toEqual([
      expect.objectContaining({ dry_run: false, records: 1 }),
      expect.objectContaining({ dry_run: false, records: 1 }),
    ]);
    expect(attributesOf("cire.deletion_replay.guest")).toEqual([
      expect.objectContaining({ dry_run: false, records: 1 }),
    ]);
    expect(attributesOf("cire.deletion_replay.unsubscribe")).toEqual([
      expect.objectContaining({ dry_run: false, records: 1 }),
      expect.objectContaining({ dry_run: false, records: 1 }),
    ]);
    const signOutCounts = {
      sessionsEnded: expect.any(Number),
      householdSessionsEnded: expect.any(Number),
      accountEmailsCleared: expect.any(Number),
    };
    expect(attributesOf("cire.deletion_replay.sign_out")).toEqual([
      expect.objectContaining({ dry_run: false, clear_addresses: false, ...signOutCounts }),
      expect.objectContaining({ dry_run: false, clear_addresses: true, ...signOutCounts }),
    ]);
    expect(attributesOf("cire.deletion_replay.release")).toEqual([
      expect.objectContaining({ dry_run: false }),
    ]);
    expect(logs).not.toContain("holds list not written");
  });

  it("a statement that fails fails the call with the step it was in, and no id", async () => {
    const ids = /w_fail|gst_fail|acc_erased|usr_/;
    const cases = [
      {
        step: "wedding",
        pattern: /^select "deleted_at".* from "weddings"/,
        records: [deleted("w_fail", P, at(10))],
      },
      {
        step: "guest",
        pattern: /^update "guests"/,
        records: [emailRemoved("w_fail", "gst_fail", at(10))],
      },
      {
        step: "account",
        pattern: /^select distinct "wedding_id" from "wedding_hosts"/,
        records: [
          erasure("account_erased", at(10), outcome({ unsettledWeddings: ["w_fail"] })),
          erasure("account_erased", at(20), outcome({ deletedWeddings: ["w_fail"] })),
        ],
      },
      {
        step: "account",
        dryRun: true,
        pattern: /^select count\(\*\) from "organiser_sessions"/,
        records: [erasure("cire_data_erased", at(10), outcome({}))],
      },
      {
        step: "seats_left",
        dryRun: true,
        pattern: /^select distinct "wedding_id" from "wedding_hosts"/,
        records: [
          erasure("account_erased", at(10), outcome({ unsettledWeddings: ["w_fail"] })),
          erasure("account_erased", at(20), outcome({ deletedWeddings: ["w_fail"] })),
        ],
      },
      {
        step: "unsubscribe",
        pattern: /^update "email_suppressions"/,
        records: [
          unsubscribeRecord(
            "w_fail",
            await hashGuestEmail("w_fail", "fail@example.test"),
            null,
            at(10),
          ),
        ],
      },
      {
        step: "unsubscribe",
        pattern: /^select distinct "account_email"/,
        records: [
          unsubscribeRecord(
            "w_fail",
            await hashGuestEmail("w_fail", "fail@example.test"),
            "acc_x",
            at(10),
          ),
        ],
      },
      {
        step: "codes",
        pattern: /^update "families"/,
        records: [
          {
            v: 1,
            kind: "household_code_replaced",
            at: at(10),
            weddingId: "w_fail",
            familyId: "fam_gst_fail",
          } satisfies DeletionRecord,
        ],
      },
      {
        step: "sign_out",
        pattern: /^delete from "sessions"/,
        records: [deleted("w_fail", P, at(10))],
      },
      {
        step: "sign_out",
        dryRun: true,
        pattern: /^SELECT \(SELECT count/,
        records: [deleted("w_fail", P, at(10))],
      },
    ];
    for (const { step, pattern, records, dryRun } of cases) {
      const db = makeDb();
      await seedGuest(db, "w_fail", "gst_fail", "fail@example.test", "guest");
      seat(db, "w_fail", P, "owner");
      const { bucket } = await bucketWith(records);
      beforeStatement(db, pattern, () => {
        throw new Error("D1_ERROR: w_fail gst_fail acc_erased usr_erased");
      });
      const error = await run(
        db,
        Effect.flip(replayCireRecords(replayInput(bucket, { dryRun: dryRun ?? false }))),
      );

      expect(error).toBeInstanceOf(CireReplayDbError);
      expect(error).toMatchObject({ _tag: "CireReplayDbError", step });
      expect(JSON.stringify(error)).not.toMatch(ids);
      expect(String(error)).not.toMatch(ids);
    }
  });

  it("a replaced code is replaced again for a household whose creation time names no moment", async () => {
    const db = makeDb();
    await seedGuest(db, "w_code", "gst_code", "code@example.test", "guest");
    db.run(sql`UPDATE families SET created_at = 'not a time' WHERE id = 'fam_gst_code'`);
    const codeOf = () =>
      db.all<{ code: string }>(
        sql`SELECT public_id AS code FROM families WHERE id = 'fam_gst_code'`,
      )[0]!.code;
    const before = codeOf();
    const { bucket } = await bucketWith([
      {
        v: 1,
        kind: "household_code_replaced",
        at: at(10),
        weddingId: "w_code",
        familyId: "fam_gst_code",
      },
    ]);
    const result = await replay(db, bucket);
    expect(tally(result.counts)).toEqual({ household_code_replaced: { applied: 1 } });
    expect(codeOf()).not.toBe(before);
  });

  it("counts every record of a guest whose newest alone is read", async () => {
    const db = makeDb();
    await seedGuest(db, "w_count", "gst_count", "count@example.test", "organiser_attested");
    const { bucket } = await bucketWith(
      [10, 20, 30].map((minute) => emailRemoved("w_count", "gst_count", at(minute))),
    );
    const counted = () =>
      counterValue(CIRE_METRICS.deletionReplayRecords, {
        kind: "guest_email_removed",
        outcome: "applied",
        dry_run: false,
      });
    const before = await counted();
    await replayAll(db, bucket);
    expect((await counted()) - before).toBe(3);
  });

  it("counts each record on cire.deletion.replay.records by kind, outcome and dry run", async () => {
    const db = makeDb();
    wedding(db, "w");
    seat(db, "w", P, "owner");
    wedding(db, "w_held", Temporal.Instant.fromEpochMilliseconds(SINCE_MS - DAY), P);
    seat(db, "w_held", P, "owner");
    const { bucket } = await bucketWith([deleted("w", P, at(10))]);
    await bucket.put(
      `records/${String(at(20)).padStart(13, "0")}-profile_deleted-${"cd".repeat(16)}.json`,
      "{}",
    );
    const metric = CIRE_METRICS.deletionReplayRecords;
    const applied = { kind: "wedding_deleted", outcome: "applied", dry_run: true };
    const unknown = { kind: "unknown", outcome: "unreadable", dry_run: true };
    const holds = CIRE_METRICS.deletionReplayHolds;
    const placed = { action: "placed", dry_run: false };
    const counted = { action: "placed", dry_run: true };
    const values = async () => [
      await counterValue(metric, applied),
      await counterValue(metric, unknown),
      await counterValue(holds, placed),
      await counterValue(holds, counted),
    ];
    const before = await values();

    await replayAll(db, bucket, { dryRun: true });
    await replayAll(db, bucket);

    expect(await values()).toEqual([
      before[0]! + 1,
      before[1]! + 1,
      before[2]! + 2,
      before[3]! + 1,
    ]);
  });
});
