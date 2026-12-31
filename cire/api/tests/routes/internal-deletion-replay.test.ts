import { describe, expect, it } from "bun:test";

import {
  aiEndings,
  families,
  guests,
  organiserSessions,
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
  type DeletionRecordBucket,
  memoryDeletionRecordBucket,
  REPLAY_CURSOR_PATTERN,
  REPLAY_MAX_AGE_MS,
  REPLAY_MAX_RECORDS,
  SWEEP_STOP_KEY,
} from "@shared/db-utils/deletion-replay";
import { createRateLimiter, type RateLimiterBackend } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { eq, sql } from "drizzle-orm";
import { Effect } from "effect";

import { createApp } from "../../src/app";
import type { AppOptions } from "../../src/app";
import { createDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { CIRE_METRICS } from "../../src/metrics";
import { CIRE_REPLAY_RELEASE_MAX } from "../../src/services/deletion-replay";
import { failStatements, jsonBody, recordStatements } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { counterValue } from "../test-helpers/metrics-harness";
import { insertWedding } from "../test-helpers/wedding";

const SECRET = "deletion-replay-".repeat(3);
const WRONG = "wrong-bearer-".repeat(4);
const PATH = "/internal/deletion-records/replay";
const OFF = { error: "The deletion replay is off on this instance" };
const UNAUTHORIZED = { error: "Unauthorized" };
const TOO_MANY = { error: "Too many requests" };
const IP = "203.0.113.7";

const S = 1_000;
const MIN = 60 * S;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const SINCE = Temporal.Now.instant().epochMilliseconds - 2 * HOUR;
const RESTORED_AT = SINCE + HOUR;
const RUN = SINCE + 90 * MIN;
const SEEDED = Temporal.Instant.fromEpochMilliseconds(SINCE - 90 * DAY);
const at = (minutes: number): number => SINCE + minutes * MIN;

const ACCOUNT = "acc_erased_seed7";
const P = "usr_erased_seed7";
const Q = "usr_owner_seed7";
const BYSTANDER = "usr_bystander_seed7";
const W_SOLE = "wed_sole_seed7";
const W_SHARED = "wed_shared_seed7";
const W_LIVE = "wed_live_seed7";
const W_STOOD = "wed_stood_seed7";
const W_BYSTANDER = "wed_bystander_seed7";
const GUEST = "gst_guest_seed7";
const GONE_GUEST = "gst_gone_seed7";
const FAMILY = "fam_guest_seed7";
const SEEDED_IDS = [
  ACCOUNT,
  P,
  Q,
  BYSTANDER,
  W_SOLE,
  W_SHARED,
  W_LIVE,
  W_STOOD,
  W_BYSTANDER,
  GUEST,
  GONE_GUEST,
  FAMILY,
];

function wedding(
  db: TestDb,
  id: string,
  owners: readonly string[],
  deletedAt: Temporal.Instant | null = null,
) {
  insertWedding(db, {
    id,
    slug: `slug-${id}`,
    displayName: `Wedding ${id}`,
    owners,
    createdAt: SEEDED,
    deletedAt,
    deletedByOsnProfileId: deletedAt === null ? null : (owners[0] ?? null),
  });
}

function signedIn(db: TestDb, profile: string) {
  db.insert(organiserSessions)
    .values({
      id: `oss_${profile}`,
      token: `tok_${profile}`,
      osnProfileId: profile,
      osnSub: "sub",
      expiresAt: Temporal.Instant.fromEpochMilliseconds(
        Temporal.Now.instant().epochMilliseconds + DAY,
      ),
      createdAt: SEEDED,
    })
    .run();
}

function seed(db: TestDb) {
  wedding(db, W_SOLE, [P]);
  wedding(db, W_SHARED, [P, Q]);
  wedding(db, W_LIVE, [Q]);
  wedding(db, W_STOOD, [Q], Temporal.Instant.fromEpochMilliseconds(SINCE - DAY));
  wedding(db, W_BYSTANDER, [BYSTANDER]);
  db.insert(families)
    .values({
      id: FAMILY,
      weddingId: W_LIVE,
      publicId: "CODE-SEED7",
      familyName: "Family",
      createdAt: SEEDED,
      updatedAt: SEEDED,
    })
    .run();
  db.insert(guests)
    .values({
      id: GUEST,
      familyId: FAMILY,
      firstName: "Ada",
      email: "ada@example.test",
      emailSource: "guest",
      createdAt: SEEDED,
      updatedAt: SEEDED,
    })
    .run();
  signedIn(db, P);
  signedIn(db, BYSTANDER);
}

const outcome = (fields: Partial<ErasureOutcome>): ErasureOutcome => ({
  deletedWeddings: [],
  removedSeats: [],
  unsettledWeddings: [],
  cleanUp: "not_run",
  finished: false,
  ...fields,
});

const RECORDS: ReadonlyArray<DeletionRecord> = [
  {
    v: 1,
    kind: "account_erased",
    at: at(5),
    accountId: ACCOUNT,
    profileIds: [P],
    outcome: outcome({
      deletedWeddings: [W_SOLE],
      removedSeats: [
        { weddingId: W_SOLE, profileId: P },
        { weddingId: W_SHARED, profileId: P },
      ],
      cleanUp: "done",
      finished: true,
    }),
  },
  { v: 1, kind: "wedding_deleted", at: at(10), weddingId: W_LIVE, profileId: Q },
  { v: 1, kind: "guest_email_removed", at: at(15), weddingId: W_LIVE, guestId: GUEST },
  { v: 1, kind: "guest_email_removed", at: at(20), weddingId: W_LIVE, guestId: GONE_GUEST },
];

interface BucketUse {
  calls: number;
}

function counted(bucket: DeletionRecordBucket, use: BucketUse): DeletionRecordBucket {
  return {
    put: (...a) => ((use.calls += 1), bucket.put(...a)),
    delete: (...a) => ((use.calls += 1), bucket.delete(...a)),
    get: (...a) => ((use.calls += 1), bucket.get(...a)),
    head: (...a) => ((use.calls += 1), bucket.head(...a)),
    list: (...a) => ((use.calls += 1), bucket.list(...a)),
  };
}

function countedLimiter(
  backend: RateLimiterBackend = { check: () => Promise.resolve(true) },
): RateLimiterBackend & { readonly checks: string[] } {
  const checks: string[] = [];
  return {
    checks,
    check: (key: string) => {
      checks.push(key);
      return backend.check(key);
    },
  };
}

interface SetupOptions {
  readonly secret?: string | null;
  readonly bucket?: "bound" | null;
  readonly noStop?: boolean;
  readonly records?: ReadonlyArray<DeletionRecord>;
  readonly wrap?: (bucket: DeletionRecordBucket) => DeletionRecordBucket;
  readonly limiter?: RateLimiterBackend & { readonly checks: string[] };
  readonly app?: AppOptions;
}

async function setup(options: SetupOptions = {}) {
  const db = createDb(":memory:");
  seed(db);
  const raw = memoryDeletionRecordBucket();
  if (!options.noStop) await raw.put(SWEEP_STOP_KEY, "restore");
  const store = r2DeletionRecordStore(raw);
  for (const record of options.records ?? RECORDS) {
    // oxlint-disable-next-line no-await-in-loop -- in order
    await Effect.runPromise(store.write(record));
  }
  const use: BucketUse = { calls: 0 };
  const wrapped = counted((options.wrap ?? ((b) => b))(raw), use);
  const limiter = options.limiter ?? countedLimiter();
  const app = createApp(db, {
    deletionReplaySecret: options.secret === undefined ? SECRET : options.secret,
    deletionRecordBucket: options.bucket === null ? null : wrapped,
    deletionReplayLimiter: limiter,
    ...options.app,
  });
  const statements = recordStatements(db);
  return { db, raw, app, use, statements, limiter };
}

type Setup = Awaited<ReturnType<typeof setup>>;

interface Answer {
  readonly status: number;
  readonly body: unknown;
}

const answered: Answer[] = [];

let lastRetryAfter: string | null = null;

async function call(
  h: Pick<Setup, "app">,
  body: unknown,
  authorization: string | null = `Bearer ${SECRET}`,
  extraHeaders: Record<string, string | null> = {},
): Promise<Answer> {
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries({
    "content-type": "application/json",
    "cf-connecting-ip": IP,
    ...extraHeaders,
  })) {
    if (value !== null) headers[name] = value;
  }
  if (authorization !== null) headers.authorization = authorization;
  const res = await h.app.handle(
    new Request(`http://localhost${PATH}`, {
      method: "POST",
      headers,
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
  expect(res.headers.get("cache-control")).toBe("no-store");
  lastRetryAfter = res.headers.get("retry-after");
  const answer = { status: res.status, body: await jsonBody(res) };
  answered.push(answer);
  return answer;
}

const replayBody = (fields: Record<string, unknown> = {}) => ({
  since: SINCE,
  restoredAt: RESTORED_AT,
  run: RUN,
  dryRun: false,
  ...fields,
});

const everyRow = (db: TestDb) =>
  Object.fromEntries(
    db
      .all<{ name: string }>(
        sql.raw(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
        ),
      )
      .map(({ name }) => [name, db.all(sql.raw(`SELECT * FROM "${name}" ORDER BY rowid`))]),
  );

const bystanderRows = (db: TestDb) =>
  Object.values(everyRow(db))
    .flat()
    .filter((row) => JSON.stringify(row).includes("bystander"));

const isSession = (row: unknown): boolean =>
  String((row as { id?: unknown }).id ?? "").startsWith("oss_");

const holdKeys = (db: TestDb) =>
  db
    .select({ weddingId: weddingReplayHolds.weddingId, key: weddingReplayHolds.key })
    .from(weddingReplayHolds)
    .all()
    .toSorted((a, b) => a.weddingId.localeCompare(b.weddingId));

const deletedAtOf = (db: TestDb, id: string) =>
  db.select({ d: weddings.deletedAt }).from(weddings).where(eq(weddings.id, id)).get()?.d ?? null;

const zero = { applied: 0, unchanged: 0, refused: 0, needs_operator: 0 };
const noCounts = {
  organiser_data_removed: zero,
  cire_data_erased: zero,
  account_erased: zero,
  guest_links_removed: zero,
  wedding_deleted: zero,
  wedding_restored: zero,
  guest_email_removed: zero,
  guest_unsubscribed: zero,
  rsvp_digest_stopped: zero,
  guest_unlinked: zero,
  household_code_replaced: zero,
  household_codes_reminted: zero,
};

const MALFORMED: ReadonlyArray<readonly [string, unknown]> = [
  ["text that is not JSON", "{"],
  ["null", null],
  ["an array", []],
  ["a string", "soon"],
  ["a replay body with a since that is not a number", replayBody({ since: "soon" })],
  ["a replay body with a fractional since", replayBody({ since: SINCE + 0.5 })],
  ["a replay body with a negative restoredAt", replayBody({ restoredAt: -1 })],
  ["a replay body with a run past 13 digits", replayBody({ run: 10_000_000_000_000 })],
  ["a replay body with no dryRun", { since: SINCE, restoredAt: RESTORED_AT, run: RUN }],
  ["a replay body with no run", { since: SINCE, restoredAt: RESTORED_AT, dryRun: true }],
  ["a replay body whose dryRun is a string", replayBody({ dryRun: "true" })],
  ["a replay body with a field cire takes none of", replayBody({ holdRequestsBefore: SINCE })],
  ["a replay body with a cursor that is not a string", replayBody({ cursor: 7 })],
  ["a replay body with a cursor past 80 characters", replayBody({ cursor: "1".repeat(81) })],
  ["a body holding both shapes", replayBody({ release: ["a".repeat(32)] })],
  ["a release of no keys", { release: [], dryRun: true }],
  [
    `a release of ${CIRE_REPLAY_RELEASE_MAX + 1} keys`,
    {
      release: Array.from({ length: CIRE_REPLAY_RELEASE_MAX + 1 }, (_, i) =>
        i.toString(16).padStart(32, "0"),
      ),
      dryRun: true,
    },
  ],
  ["a release key in capitals", { release: ["A".repeat(32)], dryRun: true }],
  ["a release key one character short", { release: ["a".repeat(31)], dryRun: true }],
  ["a release key with a character before it", { release: [`x${"a".repeat(32)}`], dryRun: true }],
  ["a release key with a character after it", { release: [`${"a".repeat(32)}x`], dryRun: true }],
  ["a release key that is a wedding id", { release: [W_STOOD], dryRun: true }],
  ["a release with no dryRun", { release: ["a".repeat(32)] }],
  ["a release with a since", { release: ["a".repeat(32)], dryRun: true, since: SINCE }],
];

describe("POST /internal/deletion-records/replay — refusals, in order", () => {
  it.each(MALFORMED)(
    "answers 422 to %s, before the secret, the bucket or the database",
    async (_label, body) => {
      for (const h of [await setup({ secret: null, bucket: null }), await setup()]) {
        // oxlint-disable-next-line no-await-in-loop -- one at a time
        expect(await call(h, body, null)).toEqual({
          status: 422,
          body: { error: "invalid_request" },
        });
        expect(h.use.calls).toBe(0);
        expect(h.statements).toEqual([]);
        expect(h.limiter.checks).toEqual([]);
      }
    },
  );

  it.each([
    ["no secret is set", null],
    ["the secret is under 32 characters", "x".repeat(31)],
  ])("answers 501 when %s, whatever the bearer, before the bucket", async (_label, secret) => {
    const h = await setup({ secret, bucket: null });
    for (const authorization of [null, `Bearer ${secret ?? SECRET}`, `Bearer ${WRONG}`]) {
      // oxlint-disable-next-line no-await-in-loop -- one at a time
      expect(await call(h, replayBody(), authorization)).toEqual({ status: 501, body: OFF });
    }
    expect(await call(h, { release: ["a".repeat(32)], dryRun: false }, null)).toEqual({
      status: 501,
      body: OFF,
    });
    expect(h.statements).toEqual([]);
    expect(h.limiter.checks).toEqual([]);
  });

  it("is on with a secret of exactly 32 characters", async () => {
    const secret = "y".repeat(32);
    const h = await setup({ secret });
    expect((await call(h, replayBody({ dryRun: true }), `Bearer ${secret}`)).status).toBe(200);
  });

  it.each([
    ["no bearer", null],
    ["a wrong bearer", `Bearer ${WRONG}`],
    ["the secret with no scheme", SECRET],
    ["the secret under another scheme", `Token ${SECRET}`],
    ["the secret under a lower-case scheme", `bearer ${SECRET}`],
    ["the secret with a character after it", `Bearer ${SECRET}x`],
    ["the secret cut short by one character", `Bearer ${SECRET.slice(0, -1)}`],
  ])(
    "answers 401 to %s, spending the limiter, before the bucket or the database",
    async (_label, authorization) => {
      const h = await setup({ bucket: null });
      expect(await call(h, replayBody(), authorization)).toEqual({
        status: 401,
        body: UNAUTHORIZED,
      });
      expect(await call(h, { release: ["a".repeat(32)], dryRun: true }, authorization)).toEqual({
        status: 401,
        body: UNAUTHORIZED,
      });
      expect(h.statements).toEqual([]);
      expect(h.limiter.checks).toEqual([IP, IP]);
    },
  );

  it("answers 429 with retry-after once a refused address has spent its limit, before the bucket; the operator's bearer never spends it", async () => {
    const limiter = countedLimiter(createRateLimiter({ maxRequests: 2, windowMs: 60_000 }));
    const h = await setup({ limiter });
    const statuses: number[] = [];
    for (let i = 0; i < 3; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- one at a time
      const answer = await call(h, replayBody(), `Bearer ${WRONG}`);
      statuses.push(answer.status);
    }
    expect(statuses).toEqual([401, 401, 429]);
    expect(lastRetryAfter).toBe("60");
    expect(answered.at(-1)?.body).toEqual(TOO_MANY);
    expect(h.use.calls).toBe(0);
    expect(h.statements).toEqual([]);
    expect(limiter.checks).toEqual([IP, IP, IP]);
    expect((await call(h, replayBody({ dryRun: true }))).status).toBe(200);
    expect((await call(h, { release: ["a".repeat(32)], dryRun: true })).status).toBe(200);
    expect(limiter.checks).toEqual([IP, IP, IP]);
    expect((await call(h, replayBody(), null, { "cf-connecting-ip": "203.0.113.8" })).status).toBe(
      401,
    );
  });

  it("answers 429 to a refused bearer from an address it cannot resolve, without spending the limiter", async () => {
    const h = await setup({ bucket: null });
    for (const address of [null, "not-an-address"]) {
      // oxlint-disable-next-line no-await-in-loop -- one at a time
      expect(
        await call(h, replayBody(), `Bearer ${WRONG}`, { "cf-connecting-ip": address }),
      ).toEqual({ status: 429, body: TOO_MANY });
      expect(lastRetryAfter).toBe("60");
    }
    expect(h.limiter.checks).toEqual([]);
  });

  it("lets ten refused bearers a minute through from one address by default, then answers 429", async () => {
    const db = createDb(":memory:");
    const app = createApp(db, {
      deletionReplaySecret: SECRET,
      deletionRecordBucket: memoryDeletionRecordBucket(),
    });
    const own = { "cf-connecting-ip": "203.0.113.99" };
    const statuses: number[] = [];
    for (let i = 0; i < 11; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- one at a time
      statuses.push((await call({ app }, replayBody(), `Bearer ${WRONG}`, own)).status);
    }
    expect(statuses).toEqual([...Array.from({ length: 10 }, () => 401), 429]);
  });

  it("counts each refused bearer on cire.deletion.replay.bearer_refusals by result alone, and the operator's bearer not at all", async () => {
    const refusals = (result: string) =>
      counterValue(CIRE_METRICS.deletionReplayBearerRefusals, { result });
    const before = [await refusals("unauthorised"), await refusals("limited")];
    const limiter = countedLimiter(createRateLimiter({ maxRequests: 2, windowMs: 60_000 }));
    const h = await setup({ limiter });
    for (let i = 0; i < 3; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- one at a time
      await call(h, replayBody(), `Bearer ${WRONG}`);
    }
    await call(h, { release: ["a".repeat(32)], dryRun: true }, null, {
      "cf-connecting-ip": "not-an-address",
    });
    expect((await call(h, replayBody({ dryRun: true }))).status).toBe(200);
    expect((await call(h, { dryRun: "no" }, `Bearer ${WRONG}`)).status).toBe(422);

    expect([await refusals("unauthorised"), await refusals("limited")]).toEqual([
      before[0]! + 2,
      before[1]! + 2,
    ]);
  });

  it("answers 501 no_bucket with no bucket bound, before the window's bounds or the release's keys", async () => {
    const h = await setup({ bucket: null });
    for (const body of [
      replayBody(),
      replayBody({ since: Temporal.Now.instant().epochMilliseconds + HOUR }),
      replayBody({ cursor: "not-a-cursor" }),
      { release: ["a".repeat(32), "a".repeat(32)], dryRun: false },
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one at a time
      expect(await call(h, body)).toEqual({ status: 501, body: { error: "no_bucket" } });
    }
    expect(h.statements).toEqual([]);
  });

  it("answers 400 to a window out of bounds, a cursor that is not one, or a repeated key, reading nothing", async () => {
    const h = await setup({ noStop: true });
    const now = Temporal.Now.instant().epochMilliseconds;
    const cases: ReadonlyArray<readonly [Record<string, unknown>, string]> = [
      [replayBody({ since: now + HOUR, restoredAt: now + 2 * HOUR }), "bad_restore_point"],
      [replayBody({ since: now - REPLAY_MAX_AGE_MS - HOUR }), "bad_restore_point"],
      [replayBody({ restoredAt: SINCE }), "bad_restored_at"],
      [replayBody({ restoredAt: now + HOUR }), "bad_restored_at"],
      [replayBody({ restoredAt: SINCE, cursor: "acc_x.1" }), "bad_restored_at"],
      [replayBody({ cursor: "acc_x.1" }), "bad_cursor"],
      [replayBody({ cursor: `${at(5)}-account_erased-${"A".repeat(32)}` }), "bad_cursor"],
      [{ release: ["a".repeat(32), "b".repeat(32), "a".repeat(32)], dryRun: true }, "bad_release"],
    ];
    for (const [body, error] of cases) {
      // oxlint-disable-next-line no-await-in-loop -- one at a time
      expect(await call(h, body)).toEqual({ status: 400, body: { error } });
    }
    expect(h.use.calls).toBe(0);
    expect(h.statements).toEqual([]);
  });

  it("answers 409 sweeps_not_stopped to a live call with no sweep stop, writing nothing; a dry run needs none", async () => {
    const h = await setup({ noStop: true });
    const before = everyRow(h.db);
    expect(await call(h, replayBody())).toEqual({
      status: 409,
      body: { error: "sweeps_not_stopped" },
    });
    expect(everyRow(h.db)).toEqual(before);
    expect((await call(h, replayBody({ dryRun: true }))).status).toBe(200);
    expect(everyRow(h.db)).toEqual(before);
  });

  const overfill = async (h: Awaited<ReturnType<typeof setup>>) => {
    for (let i = 0; i < REPLAY_MAX_RECORDS - RECORDS.length + 1; i += 1) {
      const record: DeletionRecord = {
        v: 1,
        kind: "wedding_deleted",
        at: at(30) + i,
        weddingId: `wed_extra_seed7_${i}`,
        profileId: Q,
      };
      // oxlint-disable-next-line no-await-in-loop -- seeding
      await h.raw.put(recordKey(record), JSON.stringify(record));
    }
  };

  it("answers 409 window_too_large with the window's size, writing nothing but the holds and the sign-out", async () => {
    const h = await setup();
    await overfill(h);
    const before = { ...everyRow(h.db), wedding_replay_holds: [], organiser_sessions: [] };
    let answer: Answer | undefined;
    const logs = await captureLogs(async () => {
      answer = await call(h, replayBody());
    });
    expect(answer).toEqual({
      status: 409,
      body: { error: "window_too_large", records: REPLAY_MAX_RECORDS + 1 },
    });
    expect({ ...everyRow(h.db), wedding_replay_holds: [] }).toEqual(before);
    expect(holdKeys(h.db).map((row) => row.weddingId)).toEqual([W_STOOD]);
    expect(logs).toContain("deletion replay window too large");
    expect(logs).toContain(`records: ${REPLAY_MAX_RECORDS + 1}`);
  });

  it("answers 409 window_changed to a cursor whose record is not in the window", async () => {
    const h = await setup();
    const elsewhere = `${String(at(50))}-wedding_deleted-${"c".repeat(32)}`;
    expect(await call(h, replayBody({ cursor: elsewhere }))).toEqual({
      status: 409,
      body: { error: "window_changed" },
    });
  });

  it("answers 409 sweeps_not_stopped before window_too_large, holding nothing", async () => {
    const h = await setup({ noStop: true });
    await overfill(h);
    const before = everyRow(h.db);
    expect(await call(h, replayBody())).toEqual({
      status: 409,
      body: { error: "sweeps_not_stopped" },
    });
    expect(everyRow(h.db)).toEqual(before);
  });

  it("answers 409 window_too_large before window_changed", async () => {
    const h = await setup();
    await overfill(h);
    const elsewhere = `${String(at(50))}-wedding_deleted-${"c".repeat(32)}`;
    expect(await call(h, replayBody({ cursor: elsewhere }))).toEqual({
      status: 409,
      body: { error: "window_too_large", records: REPLAY_MAX_RECORDS + 1 },
    });
  });

  it("answers 503 bucket_unavailable when the bucket cannot list the window, logging only the tag", async () => {
    const h = await setup({
      wrap: (bucket) => ({ ...bucket, list: () => Promise.reject(new Error(`r2 down ${W_SOLE}`)) }),
    });
    let answer: Answer | undefined;
    const logs = await captureLogs(async () => {
      answer = await call(h, replayBody());
    });
    expect(answer).toEqual({ status: 503, body: { error: "bucket_unavailable" } });
    expect(logs).toContain("deletion replay call failed");
    expect(logs).toContain("tag: ReplayStoreError");
    expect(logs).not.toContain("r2 down");
  });

  it("answers 500 internal when the bucket answers a listing that is not one, logging it as a defect", async () => {
    const h = await setup({
      wrap: (bucket) => ({
        ...bucket,
        list: () => Promise.resolve({ objects: null, truncated: false } as never),
      }),
    });
    let answer: Answer | undefined;
    const logs = await captureLogs(async () => {
      answer = await call(h, replayBody());
    });
    expect(answer).toEqual({ status: 500, body: { error: "internal" } });
    expect(logs).toContain("deletion replay call failed");
    expect(logs).toContain("tag: defect");
  });

  it("answers 500 internal when the database fails, for a replay and a release, logging only the tag", async () => {
    const h = await setup();
    const failing = failStatements(h.db, (query) => query.includes("wedding_replay_holds"));
    let answers: Answer[] = [];
    const logs = await captureLogs(async () => {
      answers = [
        await call(h, replayBody()),
        await call(h, replayBody({ dryRun: true })),
        await call(h, { release: ["a".repeat(32)], dryRun: false }),
      ];
    });
    expect(answers).toEqual([
      { status: 500, body: { error: "internal" } },
      { status: 500, body: { error: "internal" } },
      { status: 500, body: { error: "internal" } },
    ]);
    expect(failing.failed()).toBeGreaterThanOrEqual(3);
    expect(logs).toContain("deletion replay call failed");
    expect(logs).toContain("tag: WeddingHoldError");
    expect(logs).not.toContain("injected database failure");
  });
});

describe("POST /internal/deletion-records/replay — answers", () => {
  it("replays a live call's records and answers counts, flags and no cursor, leaving the bystander's rows", async () => {
    const h = await setup();
    const bystander = bystanderRows(h.db);
    expect(bystander.length).toBeGreaterThanOrEqual(3);
    expect(await call(h, replayBody())).toEqual({
      status: 200,
      body: {
        ok: true,
        dryRun: false,
        done: true,
        cursor: null,
        records: 4,
        unreadable: 0,
        counts: {
          ...noCounts,
          account_erased: { ...zero, applied: 1 },
          wedding_deleted: { ...zero, applied: 1 },
          guest_email_removed: { ...zero, applied: 1, refused: 1 },
        },
        holdsPlaced: 1,
        held: 2,
        operatorList: 1,
        holdsList: true,
        sweepsStopped: true,
        sessionsEnded: 2,
        householdSessionsEnded: 0,
        accountEmailsCleared: 0,
      },
    });
    expect(deletedAtOf(h.db, W_LIVE)).not.toBeNull();
    expect(deletedAtOf(h.db, W_SOLE)).not.toBeNull();
    expect(holdKeys(h.db).map((row) => row.weddingId)).toEqual([W_LIVE, W_STOOD]);
    expect(bystanderRows(h.db)).toEqual(bystander.filter((row) => !isSession(row)));
    const again = await call(h, replayBody());
    expect(again.body).toMatchObject({
      ok: true,
      done: true,
      holdsPlaced: 0,
      counts: {
        account_erased: { ...zero, unchanged: 1 },
        wedding_deleted: { ...zero, unchanged: 1 },
        guest_email_removed: { ...zero, unchanged: 1, refused: 1 },
      },
    });
  });

  it("queues the end of each seat's Musubi AI loans where the Worker is expected", async () => {
    const h = await setup({ app: { ai: { binding: null, expected: true } } });
    expect((await call(h, replayBody())).status).toBe(200);
    const queued = h.db
      .select({ weddingId: aiEndings.weddingId, profileId: aiEndings.profileId })
      .from(aiEndings)
      .all();
    expect(queued.toSorted((a, b) => (a.weddingId < b.weddingId ? -1 : 1))).toEqual([
      { weddingId: W_SHARED, profileId: P },
      { weddingId: W_SOLE, profileId: P },
    ]);
  });

  it("queues the erased person's support tickets, with the time their record gives, only where that Worker is expected", async () => {
    for (const expected of [false, true]) {
      // oxlint-disable no-await-in-loop -- one app at a time
      const h = await setup({ app: { support: { binding: null, expected, open: false } } });
      expect((await call(h, replayBody())).status).toBe(200);
      // oxlint-enable no-await-in-loop
      const queued = h.db.all<{ kind: string; id: string; askedAt: number }>(
        sql`SELECT kind, id, asked_at AS askedAt FROM support_forgets`,
      );
      expect(queued.map(({ kind, id }) => `${kind} ${id}`)).toEqual(
        expected ? [`person ${P}`] : [],
      );
    }
  });

  it("answers a dry run's counts and writes nothing", async () => {
    const h = await setup({ noStop: true });
    const before = everyRow(h.db);
    expect(await call(h, replayBody({ dryRun: true }))).toEqual({
      status: 200,
      body: {
        ok: true,
        dryRun: true,
        done: true,
        cursor: null,
        records: 4,
        unreadable: 0,
        counts: {
          ...noCounts,
          account_erased: { ...zero, applied: 1 },
          wedding_deleted: { ...zero, applied: 1 },
          guest_email_removed: { ...zero, applied: 1, refused: 1 },
        },
        holdsPlaced: 1,
        held: null,
        operatorList: null,
        holdsList: null,
        sweepsStopped: false,
        sessionsEnded: 2,
        householdSessionsEnded: 0,
        accountEmailsCleared: 0,
      },
    });
    expect(everyRow(h.db)).toEqual(before);
  });

  it("answers a cursor where its budget ran out, and the next call goes on from it", async () => {
    const ids = Array.from(
      { length: 14 },
      (_, i) => `wed_many_seed7_${String(i).padStart(2, "0")}`,
    );
    const h = await setup({
      records: ids.map((weddingId, i) => ({
        v: 1,
        kind: "wedding_deleted",
        at: at(5) + i,
        weddingId,
        profileId: Q,
      })),
    });
    for (const id of ids) wedding(h.db, id, [Q]);
    const first = await call(h, replayBody());
    expect(first.body).toMatchObject({ ok: true, done: false, records: 14 });
    const cursor = (first.body as { cursor: unknown }).cursor;
    expect(typeof cursor).toBe("string");
    expect(String(cursor)).toMatch(new RegExp(REPLAY_CURSOR_PATTERN));
    const firstApplied = (first.body as { counts: { wedding_deleted: { applied: number } } }).counts
      .wedding_deleted.applied;
    expect(firstApplied).toBe(13);
    const second = await call(h, replayBody({ cursor }));
    expect(second.body).toMatchObject({
      ok: true,
      done: true,
      cursor: null,
      counts: { wedding_deleted: { ...zero, applied: 1 } },
    });
    for (const id of ids) expect(deletedAtOf(h.db, id)).not.toBeNull();
  });

  it("releases holds by key: a dry release counts, a live one releases and writes the list", async () => {
    const h = await setup();
    await call(h, replayBody());
    const [held] = holdKeys(h.db);
    const key = held?.key ?? "none";
    const unknown = "f".repeat(32);
    expect(await call(h, { release: [key, unknown], dryRun: true })).toEqual({
      status: 200,
      body: { ok: true, dryRun: true, released: 1, notHeld: 1, held: null, holdsList: null },
    });
    expect(await call(h, { release: [key, unknown], dryRun: false })).toEqual({
      status: 200,
      body: { ok: true, dryRun: false, released: 1, notHeld: 1, held: 1, holdsList: true },
    });
    expect(await call(h, { release: [key], dryRun: false })).toEqual({
      status: 200,
      body: { ok: true, dryRun: false, released: 0, notHeld: 1, held: 1, holdsList: true },
    });
  });

  it(`takes a release of exactly ${CIRE_REPLAY_RELEASE_MAX} keys`, async () => {
    const h = await setup();
    const keys = Array.from({ length: CIRE_REPLAY_RELEASE_MAX }, (_, i) =>
      i.toString(16).padStart(32, "0"),
    );
    expect(await call(h, { release: keys, dryRun: true })).toEqual({
      status: 200,
      body: {
        ok: true,
        dryRun: true,
        released: 0,
        notHeld: CIRE_REPLAY_RELEASE_MAX,
        held: null,
        holdsList: null,
      },
    });
  });

  it("is mounted before the CSRF origin guard: a foreign Origin is no refusal", async () => {
    const h = await setup();
    const answer = await call(h, replayBody({ dryRun: true }), `Bearer ${SECRET}`, {
      origin: "https://evil.example",
    });
    expect(answer.status).toBe(200);
  });
});

describe("POST /internal/deletion-records/replay — what it says", () => {
  it("names no seeded account, profile, wedding, guest or hold key in any answer or log line", async () => {
    const h = await setup();
    let keys: string[] = [];
    const logs = await captureLogs(async () => {
      await call(h, replayBody({ dryRun: true }));
      await call(h, replayBody());
      keys = holdKeys(h.db).map((row) => row.key);
      await call(h, { release: keys, dryRun: true });
      await call(h, { release: keys, dryRun: false });
      await call(h, replayBody({ cursor: `${String(at(50))}-wedding_deleted-${"c".repeat(32)}` }));
      const failing = failStatements(h.db, (query) => query.includes("wedding_replay_holds"));
      await call(h, replayBody());
      failing.restore();
    });
    expect(keys).toHaveLength(2);
    const said = JSON.stringify(answered) + logs;
    for (const id of [...SEEDED_IDS, ...keys]) expect(said).not.toContain(id);
  });
});
