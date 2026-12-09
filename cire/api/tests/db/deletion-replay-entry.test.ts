import { afterAll, beforeAll, beforeEach, describe, expect, it, setDefaultTimeout } from "bun:test";

import {
  emailSuppressions,
  families,
  guests,
  organiserSessions,
  weddingHosts,
  weddingReplayHolds,
  weddings,
} from "@cire/db";
import {
  type DeletionRecord,
  type ErasureOutcome,
  r2DeletionRecordStore,
  recordKey,
} from "@shared/db-utils/deletion-records";
import {
  HOLDS_LIST_KEY,
  operatorListKey,
  REPLAY_MAX_RECORDS,
  SWEEP_STOP_KEY,
} from "@shared/db-utils/deletion-replay";
import { asc, eq } from "drizzle-orm";
import { Effect } from "effect";
import { Miniflare } from "miniflare";

import { createD1Db } from "../../src/db/index";
import type { Db } from "../../src/db/index";
import { DDL } from "../../src/db/setup";
import handler from "../../src/index";
import { REPLAY_ERASURE_COST } from "../../src/services/account-erasure";
import {
  CIRE_REPLAY_COST,
  CIRE_REPLAY_DRY_COST,
  CIRE_REPLAY_STATEMENT_BUDGET,
} from "../../src/services/deletion-replay";
import { hashGuestEmail } from "../../src/services/email-suppression";
import { ddlStatements } from "../test-helpers/ddl-statements";
import { ownerSeat } from "../test-helpers/wedding";

setDefaultTimeout(30_000);

const SECRET = "deletion-replay-d1-".repeat(3);
const PATH = "https://api.example.com/internal/deletion-records/replay";
const HOOK_STATEMENTS = 3;
const CALL_LIMIT = CIRE_REPLAY_STATEMENT_BUDGET + HOOK_STATEMENTS;

const S = 1_000;
const MIN = 60 * S;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const SEEDED = new Date(Date.now() - 90 * DAY);

const ACCOUNT = "acc_erased_seed9";
const P = "usr_erased_seed9";
const Q = "usr_owner_seed9";
const BYSTANDER = "usr_bystander_seed9";
const W_SOLE = "wed_sole_seed9";
const W_SHARED = "wed_shared_seed9";
const W_KEPT = "wed_kept_seed9";
const W_STOOD = "wed_stood_seed9";
const W_BYSTANDER = "wed_bystander_seed9";
const W_DELETED = ["wed_a_seed9", "wed_b_seed9"];
const W_GUESTS = "wed_guests_seed9";
const G_HELD = "gst_held_seed9";
const G_GONE = "gst_gone_seed9";
const G_ADDRESS = "ada.seed9@example.test";

let mf: Miniflare;
let d1: D1Database;
let bucket: R2Bucket;
let db: Db;

const fakeRateLimiter = { limit: async () => ({ success: true }) };

const ctx = {
  waitUntil: () => {},
  passThroughOnException: () => {},
  props: {},
} as unknown as ExecutionContext;

interface Tally {
  statements: number;
}

function countingBinding(base: D1Database, tally: Tally): D1Database {
  const real = new WeakMap<object, D1PreparedStatement>();
  const wrap = (statement: D1PreparedStatement): D1PreparedStatement => {
    const count = () => {
      tally.statements += 1;
    };
    const counted = {
      bind: (...values: unknown[]) => wrap(statement.bind(...values)),
      run: () => (count(), statement.run()),
      all: () => (count(), statement.all()),
      first: (...args: [string?]) => (count(), statement.first(...(args as [string]))),
      raw: (...args: [{ columnNames?: false }?]) => (count(), statement.raw(...args)),
    } as unknown as D1PreparedStatement;
    real.set(counted, statement);
    return counted;
  };
  const client = (target: Pick<D1Database, "prepare" | "batch">) => ({
    prepare: (query: string) => wrap(target.prepare(query)),
    batch: (statements: D1PreparedStatement[]) => {
      tally.statements += statements.length;
      return target.batch(statements.map((statement) => real.get(statement) ?? statement));
    },
  });
  return {
    ...client(base),
    exec: (query: string) => base.exec(query),
    dump: () => base.dump(),
    withSession: (constraint?: string) => {
      const session = base.withSession(constraint);
      return { ...client(session), getBookmark: () => session.getBookmark() };
    },
  } as unknown as D1Database;
}

const envOf = (tally: Tally, extra: Record<string, unknown> = {}) =>
  ({
    OSN_ENV: "production",
    WEB_ORIGIN: "https://app.example.com",
    OSN_JWKS_URL: "https://id.example.com/.well-known/jwks.json",
    OSN_ISSUER_URL: "https://id.example.com",
    OSN_AUDIENCE: "osn-access",
    CLAIM_RATE_LIMITER: fakeRateLimiter,
    DB: countingBinding(d1, tally),
    DELETION_RECORDS: bucket,
    CIRE_DELETION_REPLAY_SECRET: SECRET,
    ...extra,
  }) as unknown as Parameters<NonNullable<typeof handler.fetch>>[1];

async function replay(
  body: unknown,
  extra: Record<string, unknown> = {},
  authorization = `Bearer ${SECRET}`,
) {
  const tally: Tally = { statements: 0 };
  const request = new Request(PATH, {
    method: "POST",
    headers: {
      authorization,
      "content-type": "application/json",
      "cf-connecting-ip": "203.0.113.9",
    },
    body: JSON.stringify(body),
  }) as unknown as Parameters<NonNullable<typeof handler.fetch>>[0];
  const res = await handler.fetch!(request, envOf(tally, extra), ctx);
  return { status: res.status, body: (await res.json()) as Record<string, unknown>, ...tally };
}

const writeRecords = async (records: ReadonlyArray<DeletionRecord>) => {
  const store = r2DeletionRecordStore(bucket);
  for (const record of records) {
    // oxlint-disable-next-line no-await-in-loop -- in order
    await Effect.runPromise(store.write(record));
  }
};

async function rowsBesideHolds(): Promise<Record<string, unknown[]>> {
  const tables = await d1
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'wedding_replay_holds' ORDER BY name",
    )
    .all<{ name: string }>();
  const rows: Record<string, unknown[]> = {};
  for (const { name } of tables.results) {
    // oxlint-disable-next-line no-await-in-loop -- one table at a time
    rows[name] = (await d1.prepare(`SELECT * FROM "${name}" ORDER BY rowid`).all()).results;
  }
  return rows;
}

const seatsOf = async (weddingId: string) =>
  (
    await d1
      .prepare("SELECT osn_profile_id AS p FROM wedding_hosts WHERE wedding_id = ? ORDER BY p")
      .bind(weddingId)
      .all<{ p: string }>()
  ).results.map((row) => row.p);

const deletedAtOf = async (weddingId: string) =>
  (
    await d1
      .prepare("SELECT deleted_at AS d FROM weddings WHERE id = ?")
      .bind(weddingId)
      .first<{ d: number | null }>()
  )?.d ?? null;

beforeAll(async () => {
  delete process.env.OSN_ENV;
  mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok'); } };",
    d1Databases: { DB: ":memory:" },
    r2Buckets: ["DELETION_RECORDS"],
  });
  d1 = await mf.getD1Database("DB");
  for (const statement of ddlStatements(DDL)) {
    // oxlint-disable-next-line no-await-in-loop -- DDL in foreign-key order
    await d1.prepare(statement).run();
  }
  bucket = (await mf.getR2Bucket("DELETION_RECORDS")) as unknown as R2Bucket;
  db = createD1Db(d1);
});

afterAll(async () => {
  await mf?.dispose();
});

beforeEach(async () => {
  for (const table of [
    "wedding_replay_holds",
    "organiser_sessions",
    "email_suppressions",
    "guests",
    "families",
    "wedding_hosts",
    "weddings",
  ]) {
    // oxlint-disable-next-line no-await-in-loop -- children before their weddings
    await d1.prepare(`DELETE FROM "${table}"`).run();
  }
  let cursor: string | undefined;
  do {
    // oxlint-disable-next-line no-await-in-loop -- one page at a time
    const page = await bucket.list(cursor === undefined ? {} : { cursor });
    if (page.objects.length > 0) {
      // oxlint-disable-next-line no-await-in-loop -- one page at a time
      await bucket.delete(page.objects.map((object) => object.key));
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor !== undefined);
});

const outcome = (fields: Partial<ErasureOutcome>): ErasureOutcome => ({
  deletedWeddings: [],
  removedSeats: [],
  unsettledWeddings: [],
  cleanUp: "not_run",
  finished: false,
  ...fields,
});

describe("the Worker entry's deletion replay, on D1 and R2", () => {
  it("answers 501 until a run puts its secret on the Worker, then checks the bearer", async () => {
    const now = Date.now();
    const body = { since: now - HOUR, restoredAt: now - MIN, run: now, dryRun: true };
    const off = await replay(body, { CIRE_DELETION_REPLAY_SECRET: undefined });
    expect({ status: off.status, statements: off.statements }).toEqual({
      status: 501,
      statements: 0,
    });
    const wrong = await replay(body, {}, `Bearer ${"not-the-secret-".repeat(3)}`);
    expect({ status: wrong.status, statements: wrong.statements }).toEqual({
      status: 401,
      statements: 0,
    });
  });

  it("holds the wedding that stood soft-deleted and replays one erasure, two deletes and two guests' removals, a dry call and a live one each inside the call's statements", async () => {
    const since = Date.now() - 2 * HOUR;
    const restoredAt = since + HOUR;
    const run = since + 90 * MIN;
    const at = (minutes: number): number => since + minutes * MIN;

    const wedding = (id: string, deletedAt: Date | null = null) => ({
      id,
      slug: `slug-${id}`,
      displayName: `Wedding ${id}`,
      createdAt: SEEDED,
      updatedAt: SEEDED,
      deletedAt,
      deletedByOsnProfileId: deletedAt === null ? null : Q,
    });
    await db
      .insert(weddings)
      .values([
        wedding(W_SOLE),
        wedding(W_SHARED),
        wedding(W_KEPT),
        wedding(W_STOOD, new Date(since - DAY)),
        wedding(W_BYSTANDER),
        wedding(W_GUESTS),
        ...W_DELETED.map((id) => wedding(id)),
      ]);
    await db
      .insert(weddingHosts)
      .values([
        ownerSeat(W_SOLE, P, SEEDED),
        ownerSeat(W_SHARED, P, SEEDED),
        ownerSeat(W_SHARED, Q, SEEDED),
        ownerSeat(W_KEPT, P, SEEDED),
        ownerSeat(W_STOOD, Q, SEEDED),
        ownerSeat(W_BYSTANDER, BYSTANDER, SEEDED),
        ownerSeat(W_GUESTS, Q, SEEDED),
        ...W_DELETED.map((id) => ownerSeat(id, Q, SEEDED)),
      ]);
    await db.insert(families).values({
      id: `fam_${G_HELD}`,
      weddingId: W_GUESTS,
      publicId: "CODE-SEED9",
      familyName: "Family",
      createdAt: SEEDED,
      updatedAt: SEEDED,
    });
    await db.insert(guests).values({
      id: G_HELD,
      familyId: `fam_${G_HELD}`,
      firstName: "Ada",
      createdAt: SEEDED,
      updatedAt: SEEDED,
      email: G_ADDRESS,
      emailSource: "organiser_attested",
      emailHash: await hashGuestEmail(W_GUESTS, G_ADDRESS),
      emailConsentAt: SEEDED,
      emailConsentVersion: "organiser-email-2026-10-21",
    });
    await db.insert(organiserSessions).values(
      [P, BYSTANDER].map((profile) => ({
        id: `oss_${profile}`,
        token: `tok_${profile}`,
        osnProfileId: profile,
        osnSub: "sub",
        expiresAt: new Date(Date.now() + DAY),
        createdAt: SEEDED,
      })),
    );

    const erasure: DeletionRecord = {
      v: 1,
      kind: "account_erased",
      at: at(5),
      accountId: ACCOUNT,
      profileIds: [P],
      outcome: outcome({
        deletedWeddings: [W_SOLE],
        removedSeats: [W_SOLE, W_SHARED, W_KEPT].map((weddingId) => ({ weddingId, profileId: P })),
        cleanUp: "done",
        finished: true,
      }),
    };
    const links: DeletionRecord = {
      v: 1,
      kind: "guest_links_removed",
      at: at(6),
      accountId: ACCOUNT,
      profileIds: [P],
    };
    const deletes = W_DELETED.map((weddingId, i): DeletionRecord => ({
      v: 1,
      kind: "wedding_deleted",
      at: at(10 + i),
      weddingId,
      profileId: Q,
    }));
    const removals = [G_HELD, G_GONE].map((guestId, i): DeletionRecord => ({
      v: 1,
      kind: "guest_email_removed",
      at: at(20 + i),
      weddingId: W_GUESTS,
      guestId,
    }));
    await writeRecords([erasure, links, ...deletes, ...removals]);
    await bucket.put(SWEEP_STOP_KEY, "restore");

    const accountCost =
      REPLAY_ERASURE_COST.deleteWeddings +
      REPLAY_ERASURE_COST.removeSeats +
      CIRE_REPLAY_COST.holdDeleted +
      REPLAY_ERASURE_COST.cleanUp.account +
      REPLAY_ERASURE_COST.clearDeleters +
      REPLAY_ERASURE_COST.endSessions +
      REPLAY_ERASURE_COST.removeGuestLinks;
    expect(
      accountCost +
        W_DELETED.length * CIRE_REPLAY_COST.wedding +
        removals.length * CIRE_REPLAY_COST.guest,
    ).toBe(CIRE_REPLAY_STATEMENT_BUDGET);

    const body = { since, restoredAt, run, dryRun: true };
    const bystanderBefore = JSON.stringify(await rowsBesideHolds());

    const before = await rowsBesideHolds();
    const dry = await replay(body);
    expect(dry.status).toBe(200);
    expect(dry.body).toMatchObject({
      ok: true,
      dryRun: true,
      done: true,
      records: 6,
      holdsPlaced: 1,
      counts: {
        account_erased: { applied: 1, unchanged: 0, refused: 0, needs_operator: 0 },
        guest_links_removed: { applied: 1, unchanged: 0, refused: 0, needs_operator: 0 },
        wedding_deleted: { applied: 2, unchanged: 0, refused: 0, needs_operator: 0 },
        guest_email_removed: { applied: 1, unchanged: 0, refused: 1, needs_operator: 0 },
      },
    });
    expect(dry.statements).toBeGreaterThan(0);
    expect(CALL_LIMIT).toBe(43);
    expect(dry.statements).toBeLessThanOrEqual(CALL_LIMIT);
    expect(await rowsBesideHolds()).toEqual(before);
    expect(await db.select().from(weddingReplayHolds)).toEqual([]);

    const live = await replay({ ...body, dryRun: false });
    expect(live.status).toBe(200);
    expect(live.body).toMatchObject({
      ok: true,
      dryRun: false,
      done: true,
      cursor: null,
      records: 6,
      holdsPlaced: 1,
      held: 1 + W_DELETED.length,
      operatorList: 2,
      holdsList: true,
      sweepsStopped: true,
      counts: {
        account_erased: { applied: 1, unchanged: 0, refused: 0, needs_operator: 0 },
        guest_links_removed: { applied: 1, unchanged: 0, refused: 0, needs_operator: 0 },
        wedding_deleted: { applied: 2, unchanged: 0, refused: 0, needs_operator: 0 },
        guest_email_removed: { applied: 1, unchanged: 0, refused: 1, needs_operator: 0 },
      },
    });
    expect(live.statements).toBeLessThanOrEqual(CALL_LIMIT);

    expect(await deletedAtOf(W_SOLE)).toBe(Math.floor(at(5) / S));
    expect(await seatsOf(W_SOLE)).toEqual([]);
    expect(await seatsOf(W_SHARED)).toEqual([Q]);
    expect(await seatsOf(W_KEPT)).toEqual([P]);
    expect(await deletedAtOf(W_KEPT)).toBeNull();
    const sessions = await db
      .select({ p: organiserSessions.osnProfileId })
      .from(organiserSessions)
      .orderBy(asc(organiserSessions.osnProfileId));
    expect(sessions).toEqual([{ p: BYSTANDER }]);
    const list = JSON.parse(
      (await (await bucket.get(operatorListKey(since, run)))?.text()) ?? "null",
    );
    expect(list).toEqual({
      v: 1,
      entries: [
        {
          key: expect.any(String),
          kind: "account_erased",
          reason: "would_leave_no_owner",
          subject: W_KEPT,
        },
        {
          key: expect.any(String),
          kind: "guest_email_removed",
          reason: "refused",
          subject: G_GONE,
        },
      ],
    });
    const [held] = await db
      .select({ email: guests.email })
      .from(guests)
      .where(eq(guests.id, G_HELD));
    expect(held).toEqual({ email: null });
    const suppressed = await db
      .select({ guestId: emailSuppressions.guestId })
      .from(emailSuppressions)
      .where(eq(emailSuppressions.weddingId, W_GUESTS));
    expect(suppressed).toEqual([{ guestId: G_HELD }]);

    for (const [i, id] of W_DELETED.entries()) {
      // oxlint-disable-next-line no-await-in-loop -- one at a time
      expect(await deletedAtOf(id)).toBe(Math.floor(at(10 + i) / S));
    }
    const holds = await db
      .select({ weddingId: weddingReplayHolds.weddingId, key: weddingReplayHolds.key })
      .from(weddingReplayHolds)
      .orderBy(asc(weddingReplayHolds.weddingId));
    expect(holds.map((hold) => hold.weddingId)).toEqual([...W_DELETED, W_STOOD].toSorted());
    for (const hold of holds) expect(hold.key).toMatch(/^[0-9a-f]{32}$/);
    expect(new Set(holds.map((hold) => hold.key)).size).toBe(holds.length);
    expect(await bucket.get(HOLDS_LIST_KEY)).not.toBeNull();

    const bystanderRows = (dump: string) =>
      Object.values(JSON.parse(dump) as Record<string, unknown[]>)
        .flat()
        .filter((row) => JSON.stringify(row).includes("bystander"));
    expect(bystanderRows(JSON.stringify(await rowsBesideHolds()))).toEqual(
      bystanderRows(bystanderBefore),
    );

    const said = JSON.stringify([dry.body, live.body]);
    for (const id of [
      ACCOUNT,
      P,
      Q,
      BYSTANDER,
      W_SOLE,
      W_SHARED,
      W_KEPT,
      W_STOOD,
      W_BYSTANDER,
      W_GUESTS,
      G_HELD,
      G_GONE,
      G_ADDRESS,
      ...W_DELETED,
      ...holds.map((hold) => hold.key),
    ]) {
      expect(said).not.toContain(id);
    }
  });

  it("reads a window at the cap and stops inside the call's statements", async () => {
    expect(CALL_LIMIT).toBe(43);
    const since = Date.now() - 5 * HOUR;
    const restoredAt = since + HOUR;
    const run = since + 2 * HOUR;
    await bucket.put(SWEEP_STOP_KEY, "restore");
    const records = Array.from({ length: REPLAY_MAX_RECORDS }, (_, i): DeletionRecord => ({
      v: 1,
      kind: "wedding_deleted",
      at: since + i * S,
      weddingId: `wed_cap_seed9_${i}`,
      profileId: Q,
    }));
    const batches = Array.from({ length: Math.ceil(records.length / 50) }, (_, i) =>
      records.slice(i * 50, (i + 1) * 50),
    );
    for (const batch of batches) {
      // oxlint-disable-next-line no-await-in-loop -- fifty at a time
      await Promise.all(
        batch.map((record) => bucket.put(recordKey(record), JSON.stringify(record))),
      );
    }

    for (const dryRun of [true, false]) {
      // oxlint-disable-next-line no-await-in-loop -- one at a time
      const answer = await replay({ since, restoredAt, run, dryRun });
      expect(answer.status).toBe(200);
      expect(answer.body).toMatchObject({
        ok: true,
        dryRun,
        done: false,
        records: REPLAY_MAX_RECORDS,
        counts: {
          wedding_deleted: {
            applied: 0,
            unchanged: 0,
            refused: Math.floor(
              CIRE_REPLAY_STATEMENT_BUDGET /
                (dryRun ? CIRE_REPLAY_DRY_COST.wedding : CIRE_REPLAY_COST.wedding),
            ),
            needs_operator: 0,
          },
        },
      });
      expect(answer.body.cursor).toEqual(expect.any(String));
      expect(answer.statements).toBeLessThanOrEqual(CALL_LIMIT);
    }
  });
});
