import { Database } from "bun:sqlite";

import { Db } from "@osn/db/service";
import {
  type DeletionRecord,
  r2DeletionRecordStore,
  recordKey,
} from "@shared/db-utils/deletion-records";
import {
  type DeletionRecordBucket,
  HOLDS_LIST_KEY,
  memoryDeletionRecordBucket,
  operatorListKey,
  REPLAY_MAX_AGE_MS,
  REPLAY_MAX_RECORDS,
  SWEEP_STOP_KEY,
} from "@shared/db-utils/deletion-replay";
import type { EmailService } from "@shared/email";
import type { RateLimiterBackend } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { Effect, Layer, Logger } from "effect";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { withBackgroundSink } from "../../src/lib/background";
import { now as clockNow, toEpochSeconds } from "../../src/lib/clock";
import type { AccountErasureRateLimiters } from "../../src/routes/account-erasure";
import { createDeletionReplayRoutes } from "../../src/routes/deletion-replay";
import { runHardDeleteSweep } from "../../src/services/account-erasure";
import { createAuthService } from "../../src/services/auth";
import {
  OSN_REPLAY_KINDS,
  REPLAY_LOG_RETENTION_MS,
  REPLAY_STATEMENT_BUDGET,
  REPLAY_STEP_COST,
} from "../../src/services/deletion-replay";
import { createProfileService } from "../../src/services/profile";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { createTestLayerWithSqlite } from "../helpers/db";
import { holdQueries } from "../helpers/held-query";
import { createAccountErasureRoutes } from "../helpers/routes";
import { mintStepUpToken } from "../helpers/step-up-session";

let config: Awaited<ReturnType<typeof makeTestAuthConfig>>;

beforeAll(async () => {
  config = await makeTestAuthConfig();
});

beforeEach(() => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ ok: true }));
});

afterEach(() => {
  vi.restoreAllMocks();
});

const SECRET = "replay-secret-for-tests-0123456789abcdef";
const CIRE = {
  url: "https://cire-api.test",
  secret: "r".repeat(32),
  clientId: "cid_cire",
};
const AHEAD_MS = 60_000;
const HOLD_STATEMENTS = 3;
const IP = { "x-forwarded-for": "1.2.3.4" };
const DAY_MS = 86_400_000;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const allowAll = (): AccountErasureRateLimiters => {
  const backend = { check: async () => true } as RateLimiterBackend;
  return {
    accountDelete: backend,
    accountRestore: backend,
    accountDeletionStatus: backend,
    accountDataLink: backend,
  };
};

const runOn = <A, E>(layer: Layer.Layer<Db | EmailService>, effect: Effect.Effect<A, E, Db>) =>
  Effect.runPromise(effect.pipe(Effect.provide(layer)) as Effect.Effect<A, E, never>);

async function world() {
  const base = createTestLayerWithSqlite();
  const layer = Layer.merge(Layer.succeed(Db, { db: base.db }), base.email.layer);
  const bucket = memoryDeletionRecordBucket();
  await bucket.put(SWEEP_STOP_KEY, "restore");
  const store = r2DeletionRecordStore(bucket);
  const auth = createAuthService(config);
  const profiles = createProfileService(auth, { aiExpected: false, supportExpected: false });
  const signIn = async (email: string, handle: string) => {
    const profile = await runOn(layer, auth.registerProfile(email, handle, handle));
    const tokens = await runOn(
      layer,
      auth.issueTokens(profile.id, profile.accountId, profile.email, profile.handle, null),
    );
    return { profile, authed: { ...IP, Authorization: `Bearer ${tokens.accessToken}` } };
  };
  const eraser = await signIn("eraser@example.com", "eraser");
  const bystander = await signIn("bystander@example.com", "bystander");
  const bystanderSecond = await runOn(
    layer,
    profiles.createProfile(bystander.profile.accountId, "bystander2"),
  );
  const erasure = createAccountErasureRoutes(
    config,
    layer,
    undefined,
    allowAll(),
    { secure: false },
    { trustedProxyCount: 1 },
    undefined,
    undefined,
    undefined,
    store,
  );
  const stepUp = (purpose: "account_delete" | "account_restore") =>
    runOn(layer, mintStepUpToken(auth, eraser.profile.accountId, "otp", purpose));
  const post = (
    app: { handle: (r: Request) => Promise<Response> },
    path: string,
    method: string,
    body: unknown,
  ) =>
    app.handle(
      new Request(`http://localhost${path}`, {
        method,
        headers: { ...eraser.authed, "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    );
  return {
    base,
    layer,
    bucket,
    store,
    auth,
    profiles,
    eraser,
    bystander,
    bystanderSecond,
    requestDeletion: async (body: Record<string, unknown> = {}) => {
      const res = await post(erasure, "/account", "DELETE", {
        confirm_handle: "eraser",
        step_up_token: await stepUp("account_delete"),
        ...body,
      });
      expect(res.status).toBe(202);
    },
    withdraw: async () => {
      const res = await post(erasure, "/account/restore", "POST", {
        step_up_token: await stepUp("account_restore"),
      });
      expect(await res.json()).toEqual({ cancelled: true });
    },
    deleteProfile: async (profileId: string) => {
      const { accountId } = eraser.profile;
      const at = clockNow().epochMilliseconds;
      await Effect.runPromise(
        store.write({ v: 1, kind: "profile_deleted", at, accountId, profileId }),
      );
      await runOn(layer, profiles.deleteProfile(accountId, profileId));
    },
    addProfile: (handle: string) =>
      runOn(layer, profiles.createProfile(eraser.profile.accountId, handle)),
    signedInTo: (app: string, profileId: string) => {
      base.sqlite.run(
        `INSERT INTO profile_apps (id, profile_id, app, scope, enabled_at)
         VALUES (?, ?, ?, 'openid', 1000)`,
        [`pap_${app}`, profileId, app],
      );
    },
    snapshot: () => ({ bytes: base.sqlite.serialize(), at: clockNow().epochMilliseconds }),
    record: (record: DeletionRecord) => Effect.runPromise(store.write(record)),
  };
}

type World = Awaited<ReturnType<typeof world>>;

interface Answer {
  readonly status: number;
  readonly body: Record<string, unknown>;
}

function restore(
  w: World,
  snapshot: { bytes: Uint8Array },
  options: {
    bucket?: DeletionRecordBucket | null;
    secret?: string | undefined;
    now?: () => number;
    aiExpected?: boolean;
    supportExpected?: boolean;
  } = {},
) {
  const sqlite = Database.deserialize(snapshot.bytes);
  sqlite.run("PRAGMA foreign_keys = ON");
  const statements: string[] = [];
  const db = drizzle({ client: sqlite, logger: { logQuery: (sql) => statements.push(sql) } });
  const held = holdQueries(db);
  const lines: string[] = [];
  const logged = Logger.layer([
    Logger.map(Logger.formatStructured, (line) => {
      lines.push(JSON.stringify(line));
    }),
  ]);
  const route = createDeletionReplayRoutes(
    {
      secret: "secret" in options ? options.secret : SECRET,
      bucket: options.bucket === undefined ? w.bucket : options.bucket,
      authConfig: config,
      cireOrganiserRevoke: CIRE,
      aiExpected: options.aiExpected ?? true,
      supportExpected: options.supportExpected ?? true,
    },
    Layer.succeed(Db, { db: held.db }),
    logged,
    undefined,
    {
      now: () =>
        Temporal.Instant.fromEpochMilliseconds(
          options.now?.() ?? clockNow().epochMilliseconds + AHEAD_MS,
        ),
    },
  );
  const call = async (
    body: Record<string, unknown>,
    authorization: string | null = `Bearer ${SECRET}`,
  ): Promise<Answer> => {
    const handed: Promise<unknown>[] = [];
    const res = await withBackgroundSink({ waitUntil: (p) => handed.push(p) }, async () =>
      route.handle(
        new Request("http://localhost/internal/deletion-records/replay", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(authorization === null ? {} : { authorization }),
          },
          body: JSON.stringify(body),
        }),
      ),
    );
    await Promise.all(handed);
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  const row = <T>(sql: string, ...params: Array<string | number>) =>
    sqlite.query(sql).get(...params) as T | null;
  const rows = <T>(sql: string, ...params: Array<string | number>) =>
    sqlite.query(sql).all(...params) as T[];
  const dump = () =>
    JSON.stringify(
      rows<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      ).map(({ name }) => [name, rows(`SELECT * FROM "${name}" ORDER BY rowid`)]),
    );
  const dumpBesideHolds = () =>
    JSON.stringify(
      rows<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      ).map(({ name }) => [
        name,
        rows<Record<string, unknown>>(`SELECT * FROM "${name}" ORDER BY rowid`).map(
          ({ replay_hold: _h, replay_since: _s, ...rest }) => rest,
        ),
      ]),
    );
  const holdOf = (accountId: string) =>
    row<{ replay_hold: string | null }>(
      "SELECT replay_hold FROM deletion_jobs WHERE account_id = ?",
      accountId,
    )?.replay_hold;
  const accountRows = (accountId: string) =>
    JSON.stringify([
      rows("SELECT * FROM accounts WHERE id = ?", accountId),
      rows("SELECT * FROM users WHERE account_id = ? ORDER BY id", accountId),
      rows("SELECT * FROM sessions WHERE account_id = ? ORDER BY id", accountId),
      rows("SELECT * FROM deletion_jobs WHERE account_id = ?", accountId),
      rows("SELECT * FROM handle_holds WHERE account_id = ?", accountId),
    ]);
  let lastList: string | null = null;
  const bodyOf = (since: number, extra: Record<string, unknown> = {}) => {
    const run = clockNow().epochMilliseconds;
    return { since, restoredAt: run + 1_000, run, dryRun: false, ...extra };
  };
  const replay = async (since: number, extra: Record<string, unknown> = {}) => {
    const answers: Answer[] = [];
    const body = bodyOf(since, extra);
    if (body.dryRun === false) lastList = operatorListKey(since, body.run);
    let cursor: unknown = undefined;
    for (let i = 0; i < 80; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- each call goes on from the last
      const answer = await call({ ...body, ...(cursor ? { cursor } : {}) });
      expect(answer.status).toBe(200);
      answers.push(answer);
      if (answer.body.done === true) break;
      cursor = answer.body.cursor;
    }
    return { answers, counts: summed(answers) };
  };
  const list = async () => {
    if (lastList === null) return [];
    const object = await w.bucket.get(lastList);
    if (object === null) return [];
    return (
      JSON.parse(await object.text()) as {
        entries: Array<{ kind: string; reason: string; subject: string | null }>;
      }
    ).entries.map(({ kind, reason, subject }) => ({ kind, reason, subject }));
  };
  const holds = async () => {
    const object = await w.bucket.get(HOLDS_LIST_KEY);
    if (object === null) return null;
    return (
      JSON.parse(await object.text()) as {
        entries: Array<{ key: string; kind: string; reason: string; subject: string | null }>;
      }
    ).entries;
  };
  return {
    sqlite,
    held,
    statements,
    lines,
    call,
    row,
    rows,
    dump,
    dumpBesideHolds,
    holdOf,
    accountRows,
    bodyOf,
    replay,
    list,
    holds,
  };
}

type Counts = Record<string, Record<string, number>>;

function summed(answers: ReadonlyArray<Answer>): Counts {
  const total: Counts = {};
  for (const answer of answers) {
    for (const [kind, outcomes] of Object.entries(answer.body.counts as Counts)) {
      total[kind] ??= { applied: 0, unchanged: 0, refused: 0, needs_operator: 0 };
      for (const [outcome, n] of Object.entries(outcomes)) total[kind][outcome]! += n;
    }
  }
  return total;
}

function counts(cells: Record<string, Partial<Record<string, number>>>): Counts {
  return Object.fromEntries(
    OSN_REPLAY_KINDS.map((kind) => [
      kind,
      { applied: 0, unchanged: 0, refused: 0, needs_operator: 0, ...cells[kind] },
    ]),
  );
}

describe("an account deletion accepted after the restore point", () => {
  it("is scheduled again with its recorded job, window and answers, every session ended, the bystander untouched", async () => {
    const w = await world();
    const snap = w.snapshot();
    await w.requestDeletion({ delete_everything: true });
    const live = w.base.sqlite
      .query("SELECT * FROM deletion_jobs WHERE account_id = ?")
      .get(w.eraser.profile.accountId) as Record<string, unknown>;
    const r = restore(w, snap);
    const bystanderBefore = r.accountRows(w.bystander.profile.accountId);
    expect(
      r.row("SELECT 1 FROM deletion_jobs WHERE account_id = ?", w.eraser.profile.accountId),
    ).toBeNull();
    const keysBefore = (await w.bucket.list({ prefix: "records/" })).objects.length;

    const { counts: got } = await r.replay(snap.at);

    expect(got).toEqual(counts({ account_deletion_requested: { applied: 1 } }));
    const job = r.row<Record<string, unknown>>(
      "SELECT * FROM deletion_jobs WHERE account_id = ?",
      w.eraser.profile.accountId,
    );
    for (const column of [
      "job_id",
      "soft_deleted_at",
      "hard_delete_at",
      "delete_everything",
      "choices",
    ]) {
      expect(job?.[column]).toEqual(live[column]);
    }
    expect([
      job?.pulse_done_at,
      job?.zap_done_at,
      job?.cire_done_at,
      job?.purge_started_at,
    ]).toEqual([null, null, null, null]);
    expect(
      r.row<{ deleted_at: number }>(
        "SELECT deleted_at FROM accounts WHERE id = ?",
        w.eraser.profile.accountId,
      )?.deleted_at,
    ).toBe(live.soft_deleted_at);
    expect(
      r.rows("SELECT 1 FROM handle_holds WHERE account_id = ?", w.eraser.profile.accountId),
    ).toHaveLength(1);
    expect(
      r.rows("SELECT 1 FROM sessions WHERE account_id = ?", w.eraser.profile.accountId),
    ).toEqual([]);
    expect(job?.replay_hold).toBeNull();
    expect(job?.replay_since).toBe(snap.at);
    expect((await w.bucket.list({ prefix: "records/" })).objects).toHaveLength(keysBefore);
    expect(r.accountRows(w.bystander.profile.accountId)).toBe(bystanderBefore);
  });

  it("keeps each recorded answer on the replayed job", async () => {
    const w = await world();
    const snap = w.snapshot();
    const r = restore(w, snap);
    const jobId = `djob_${"c".repeat(32)}`;
    await w.record({
      v: 1,
      kind: "account_deletion_requested",
      at: clockNow().epochMilliseconds,
      accountId: w.eraser.profile.accountId,
      jobId,
      hardDeleteAt: toEpochSeconds(clockNow()) + 7 * 86_400,
      deleteEverything: false,
      choices: [
        {
          action: "osn:organisation:org_aaaaaaaaaaaa",
          choice: "successor",
          successorProfileId: "usr_bbbbbbbbbbbb",
        },
        { action: "cire:wedding:w1", choice: "delete" },
      ],
    });
    await r.replay(snap.at);
    const job = r.row<{ choices: string; delete_everything: number }>(
      "SELECT choices, delete_everything FROM deletion_jobs WHERE account_id = ?",
      w.eraser.profile.accountId,
    );
    expect(JSON.parse(job?.choices ?? "null")).toEqual({
      "osn:organisation:org_aaaaaaaaaaaa": {
        choice: "successor",
        successorProfileId: "usr_bbbbbbbbbbbb",
      },
      "cire:wedding:w1": { choice: "delete" },
    });
    expect(job?.delete_everything).toBe(0);
  });

  it("is not purged a second before its recorded window ends, and is once it has", async () => {
    const w = await world();
    const snap = w.snapshot();
    await w.requestDeletion();
    const r = restore(w, snap);
    await r.replay(snap.at);
    const job = r.row<{ hard_delete_at: number }>(
      "SELECT hard_delete_at FROM deletion_jobs WHERE account_id = ?",
      w.eraser.profile.accountId,
    )!;
    r.sqlite.run(
      "UPDATE deletion_jobs SET pulse_done_at = 1, zap_done_at = 1, cire_done_at = 1 WHERE account_id = ?",
      [w.eraser.profile.accountId],
    );
    const sweep = (nowMs: number) =>
      Effect.runPromise(
        runHardDeleteSweep({
          aiExpected: false,
          supportExpected: false,
          now: Temporal.Instant.fromEpochMilliseconds(nowMs),
        }).pipe(Effect.provide(Layer.succeed(Db, { db: drizzle({ client: r.sqlite }) }))),
      );
    expect(await sweep((job.hard_delete_at - 1) * 1_000)).toEqual({ purged: 0 });
    expect(await sweep(job.hard_delete_at * 1_000)).toEqual({ purged: 1 });
    expect(r.row("SELECT 1 FROM accounts WHERE id = ?", w.eraser.profile.accountId)).toBeNull();
    expect(
      r.row("SELECT 1 FROM accounts WHERE id = ?", w.bystander.profile.accountId),
    ).not.toBeNull();
  });
});

describe("a withdrawal", () => {
  it("wins over the request it withdrew: the account stays live with no job, and a second run changes nothing", async () => {
    const w = await world();
    const snap = w.snapshot();
    await w.requestDeletion();
    await w.withdraw();
    const r = restore(w, snap);
    const before = r.dump();
    const first = await r.replay(snap.at);
    expect(first.counts).toEqual(
      counts({
        account_deletion_requested: { unchanged: 1 },
        account_deletion_withdrawn: { unchanged: 1 },
      }),
    );
    expect(r.dump()).toBe(before);
  });

  it("cancels the job the restored rows hold, and puts the handle back", async () => {
    const w = await world();
    await w.requestDeletion();
    const snap = w.snapshot();
    await w.withdraw();
    const r = restore(w, snap);
    expect(
      r.row("SELECT 1 FROM deletion_jobs WHERE account_id = ?", w.eraser.profile.accountId),
    ).not.toBeNull();
    const bystanderBefore = r.accountRows(w.bystander.profile.accountId);

    const { counts: got } = await r.replay(snap.at);

    expect(got.account_deletion_withdrawn).toEqual({
      applied: 1,
      unchanged: 0,
      refused: 0,
      needs_operator: 0,
    });
    expect(
      r.row("SELECT 1 FROM deletion_jobs WHERE account_id = ?", w.eraser.profile.accountId),
    ).toBeNull();
    expect(
      r.row<{ deleted_at: number | null }>(
        "SELECT deleted_at FROM accounts WHERE id = ?",
        w.eraser.profile.accountId,
      ),
    ).toEqual({ deleted_at: null });
    expect(r.row("SELECT handle FROM users WHERE id = ?", w.eraser.profile.id)).toEqual({
      handle: "eraser",
    });
    expect(r.accountRows(w.bystander.profile.accountId)).toBe(bystanderBefore);
  });

  it("of a job a sweep has begun purging is left to the operator, the job kept", async () => {
    const w = await world();
    await w.requestDeletion();
    const snap = w.snapshot();
    await w.withdraw();
    const r = restore(w, snap);
    r.sqlite.run("UPDATE deletion_jobs SET purge_started_at = 1 WHERE account_id = ?", [
      w.eraser.profile.accountId,
    ]);

    const { counts: got } = await r.replay(snap.at);

    expect(got.account_deletion_withdrawn).toEqual({
      applied: 0,
      unchanged: 0,
      refused: 0,
      needs_operator: 1,
    });
    expect(
      r.row("SELECT 1 FROM deletion_jobs WHERE account_id = ?", w.eraser.profile.accountId),
    ).not.toBeNull();
    expect(r.holdOf(w.eraser.profile.accountId)).toBeNull();
    expect(await r.list()).toEqual([
      {
        kind: "account_deletion_withdrawn",
        reason: "purge_started",
        subject: w.eraser.profile.accountId,
      },
    ]);
  });

  it("whose job a live cancel removes between the replay's read and its cancel is left to the operator, and the next step decided afresh", async () => {
    const w = await world();
    const second = await w.addProfile("erasertwo");
    await w.requestDeletion();
    const snap = w.snapshot();
    await w.withdraw();
    await w.deleteProfile(second.id);
    const r = restore(w, snap);
    const cancelRead = r.held.hold(
      /^select .* from "deletion_jobs" where "deletion_jobs"\."account_id" = \?/,
    );
    const replaying = r.replay(snap.at);
    await cancelRead.reached;
    r.sqlite.run("DELETE FROM deletion_jobs WHERE account_id = ?", [w.eraser.profile.accountId]);
    r.sqlite.run("UPDATE accounts SET deleted_at = NULL WHERE id = ?", [
      w.eraser.profile.accountId,
    ]);
    cancelRead.release();
    const { counts: got } = await replaying;
    expect(got.account_deletion_withdrawn).toEqual({
      applied: 0,
      unchanged: 0,
      refused: 0,
      needs_operator: 1,
    });
    expect(got.profile_deleted?.applied).toBe(1);
    expect(r.row("SELECT 1 FROM users WHERE id = ?", second.id)).toBeNull();
    expect((await r.list()).map((e) => e.reason)).toEqual(["raced"]);
  });

  it.each([
    [true, 1],
    [false, 0],
  ])(
    "queues a replayed profile's Musubi AI forget where the Worker is expected: %s",
    async (aiExpected, rows) => {
      const w = await world();
      const second = await w.addProfile("erasertwo");
      const snap = w.snapshot();
      await w.deleteProfile(second.id);
      const r = restore(w, snap, { aiExpected });
      const { counts: got } = await r.replay(snap.at);
      expect(got.profile_deleted?.applied).toBe(1);
      expect(
        r.rows("SELECT kind, id FROM ai_forgets WHERE kind = 'profile' AND id = ?", second.id),
      ).toHaveLength(rows);
    },
  );

  it.each([
    [true, 1],
    [false, 0],
  ])(
    "queues a replayed profile's tickets to go where the Musubi support Worker is expected: %s",
    async (supportExpected, rows) => {
      const w = await world();
      const second = await w.addProfile("erasertwo");
      const snap = w.snapshot();
      await w.deleteProfile(second.id);
      const r = restore(w, snap, { supportExpected });
      const { counts: got } = await r.replay(snap.at);
      expect(got.profile_deleted?.applied).toBe(1);
      expect(
        r.rows("SELECT profile_id FROM support_forgets WHERE profile_id = ?", second.id),
      ).toHaveLength(rows);
    },
  );

  it("recorded after its job's window ended is refused, the job kept", async () => {
    const w = await world();
    await w.requestDeletion();
    const snap = w.snapshot();
    const r = restore(w, snap);
    const job = r.row<{ job_id: string; hard_delete_at: number }>(
      "SELECT job_id, hard_delete_at FROM deletion_jobs WHERE account_id = ?",
      w.eraser.profile.accountId,
    )!;
    r.sqlite.run("UPDATE deletion_jobs SET hard_delete_at = ? WHERE account_id = ?", [
      toEpochSeconds(clockNow()) - 60,
      w.eraser.profile.accountId,
    ]);
    await w.record({
      v: 1,
      kind: "account_deletion_withdrawn",
      at: clockNow().epochMilliseconds,
      accountId: w.eraser.profile.accountId,
      jobId: job.job_id,
    });
    const { counts: got } = await r.replay(snap.at);
    expect(got.account_deletion_withdrawn?.refused).toBe(1);
    expect(
      r.row("SELECT 1 FROM deletion_jobs WHERE account_id = ?", w.eraser.profile.accountId),
    ).not.toBeNull();
  });

  it("naming another job than the one the restored rows hold restores nothing", async () => {
    const w = await world();
    await w.requestDeletion();
    const snap = w.snapshot();
    const r = restore(w, snap);
    const before = r.dumpBesideHolds();
    await w.record({
      v: 1,
      kind: "account_deletion_withdrawn",
      at: clockNow().epochMilliseconds,
      accountId: w.eraser.profile.accountId,
      jobId: `djob_${"d".repeat(32)}`,
    });
    const { counts: got } = await r.replay(snap.at);
    expect(got.account_deletion_withdrawn).toEqual({
      applied: 0,
      unchanged: 1,
      refused: 0,
      needs_operator: 0,
    });
    expect(r.dumpBesideHolds()).toBe(before);
    expect(r.holdOf(w.eraser.profile.accountId)).toMatch(/^[0-9a-f]{32}$/);
  });
});

describe("what the records cannot settle goes to the operator", () => {
  it("a request where the restored rows hold another job that no record withdrew", async () => {
    const w = await world();
    await w.requestDeletion();
    const snap = w.snapshot();
    const r = restore(w, snap);
    const before = r.dumpBesideHolds();
    await w.record({
      v: 1,
      kind: "account_deletion_requested",
      at: clockNow().epochMilliseconds,
      accountId: w.eraser.profile.accountId,
      jobId: `djob_${"e".repeat(32)}`,
      hardDeleteAt: toEpochSeconds(clockNow()) + 7 * 86_400,
      deleteEverything: false,
      choices: [],
    });
    const { counts: got } = await r.replay(snap.at);
    expect(got.account_deletion_requested).toEqual({
      applied: 0,
      unchanged: 1,
      refused: 0,
      needs_operator: 1,
    });
    expect(r.dumpBesideHolds()).toBe(before);
    expect(r.holdOf(w.eraser.profile.accountId)).toMatch(/^[0-9a-f]{32}$/);
    expect((await r.list()).map((e) => e.reason)).toEqual(["other_job"]);
  });

  it("a request older than a withdrawal no one can read, or than a withdrawal the logs show was lost", async () => {
    for (const lost of ["unreadable", "logs"] as const) {
      // oxlint-disable-next-line no-await-in-loop -- one world each
      const w = await world();
      const snap = w.snapshot();
      await w.requestDeletion();
      if (lost === "unreadable") {
        await w.bucket.put(
          `records/${String(clockNow().epochMilliseconds + 1)}-account_deletion_withdrawn-${"f".repeat(32)}.json`,
          "{",
        );
      }
      const r = restore(w, snap);
      const before = r.dump();
      // oxlint-disable-next-line no-await-in-loop -- one world each
      const { counts: got } = await r.replay(
        snap.at,
        lost === "logs" ? { holdRequestsBefore: clockNow().epochMilliseconds } : {},
      );
      expect(got.account_deletion_requested).toEqual({
        applied: 0,
        unchanged: 0,
        refused: 0,
        needs_operator: 1,
      });
      expect(r.dump()).toBe(before);
      // oxlint-disable-next-line no-await-in-loop -- one world each
      const listed = await r.list();
      expect(listed.map((e) => e.reason).toSorted()).toEqual(
        lost === "unreadable" ? ["unreadable", "withdrawal_lost"] : ["withdrawal_lost"],
      );
    }
  });

  it("an unreadable withdrawal holds back a request on a later call, and each call answers the hold fields its place in the run gives", async () => {
    const w = await world();
    const eraserExtra = [];
    for (const handle of ["erasera", "eraserb", "eraserc"]) {
      // oxlint-disable-next-line no-await-in-loop -- in order
      eraserExtra.push(await w.addProfile(handle));
    }
    const requester = await runOn(
      w.layer,
      w.auth.registerProfile("requester@example.com", "requester", "requester"),
    );
    const third = await runOn(
      w.layer,
      w.auth.registerProfile("third@example.com", "third", "third"),
    );
    const thirdExtra = [];
    for (const handle of ["thirda", "thirdb", "thirdc"]) {
      // oxlint-disable-next-line no-await-in-loop -- in order
      thirdExtra.push(await runOn(w.layer, w.profiles.createProfile(third.accountId, handle)));
    }
    const snap = w.snapshot();
    const r = restore(w, snap);
    const bystanderBefore = r.accountRows(w.bystander.profile.accountId);
    const t0 = clockNow().epochMilliseconds;
    for (const [i, profile] of eraserExtra.entries()) {
      // oxlint-disable-next-line no-await-in-loop -- in order
      await w.record({
        v: 1,
        kind: "profile_deleted",
        at: t0 + i,
        accountId: w.eraser.profile.accountId,
        profileId: profile.id,
      });
    }
    const requestAt = t0 + 10;
    await w.record({
      v: 1,
      kind: "account_deletion_requested",
      at: requestAt,
      accountId: requester.accountId,
      jobId: `djob_${"9".repeat(32)}`,
      hardDeleteAt: Math.floor(requestAt / 1000) + 7 * 86_400,
      deleteEverything: true,
      choices: [],
    });
    await w.bucket.put(
      `records/${String(requestAt + 10)}-account_deletion_withdrawn-${"f".repeat(32)}.json`,
      "{",
    );
    for (const [i, profile] of thirdExtra.entries()) {
      // oxlint-disable-next-line no-await-in-loop -- in order
      await w.record({
        v: 1,
        kind: "profile_deleted",
        at: requestAt + 20 + i,
        accountId: third.accountId,
        profileId: profile.id,
      });
    }

    const { answers } = await r.replay(snap.at);

    expect(answers.map((a) => a.body.done)).toEqual([false, false, true]);
    expect(answers[0]?.body.counts).toEqual(counts({ profile_deleted: { applied: 2 } }));
    expect(answers[1]?.body.counts).toEqual(
      counts({
        account_deletion_requested: { needs_operator: 1 },
        profile_deleted: { applied: 2 },
      }),
    );
    expect(answers[2]?.body.counts).toEqual(counts({ profile_deleted: { applied: 2 } }));
    expect(answers.map((a) => a.body.unreadable)).toEqual([1, 0, 0]);
    expect(
      r.row<{ deleted_at: number | null }>(
        "SELECT deleted_at FROM accounts WHERE id = ?",
        requester.accountId,
      )?.deleted_at,
    ).toBeNull();
    expect(
      r.row("SELECT 1 FROM deletion_jobs WHERE account_id = ?", requester.accountId),
    ).toBeNull();
    expect((await r.list()).map((e) => e.reason).toSorted()).toEqual([
      "unreadable",
      "withdrawal_lost",
    ]);
    expect(
      answers.map(({ body: { holdsPlaced, held, holdsList } }) => ({
        holdsPlaced,
        held,
        holdsList,
      })),
    ).toEqual([
      { holdsPlaced: 0, held: 0, holdsList: true },
      { holdsPlaced: 0, held: null, holdsList: null },
      { holdsPlaced: 0, held: 0, holdsList: true },
    ]);
    expect(r.accountRows(w.bystander.profile.accountId)).toBe(bystanderBefore);
  });
});

describe("a profile deletion", () => {
  it("deletes that profile alone", async () => {
    const w = await world();
    const second = await w.addProfile("erasertwo");
    const snap = w.snapshot();
    await w.deleteProfile(second.id);
    const r = restore(w, snap);
    const bystanderBefore = r.accountRows(w.bystander.profile.accountId);
    const { counts: got } = await r.replay(snap.at);
    expect(got).toEqual(counts({ profile_deleted: { applied: 1 } }));
    expect(r.row("SELECT 1 FROM users WHERE id = ?", second.id)).toBeNull();
    expect(r.row("SELECT 1 FROM users WHERE id = ?", w.eraser.profile.id)).not.toBeNull();
    expect(r.accountRows(w.bystander.profile.accountId)).toBe(bystanderBefore);
  });

  function tellingCire(r: ReturnType<typeof restore>, since: number) {
    const asked: unknown[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_, init) => {
      asked.push(JSON.parse(String(init?.body)));
      return Response.json({ ok: true });
    });
    const replay = async (extra?: Record<string, unknown>) =>
      (await r.replay(since, extra)).counts.profile_deleted;
    return { asked, replay };
  }
  const askToDelete = (osnProfileId: string) => ({
    osnProfileId,
    links: "delete",
    requestId: expect.stringMatching(UUID),
  });
  const expectAsked = (asked: readonly unknown[], expected: readonly unknown[]) => {
    expect(asked).toHaveLength(expected.length);
    expect(asked).toEqual(expect.arrayContaining([...expected]));
  };

  it("tells cire to delete that profile's links when it is deleted again, on an account that has never used cire too, and nothing on a dry run or a second run", async () => {
    const w = await world();
    const second = await w.addProfile("erasertwo");
    const snap = w.snapshot();
    await w.deleteProfile(second.id);
    const { asked, replay } = tellingCire(restore(w, snap), snap.at);

    expect(await replay({ dryRun: true })).toMatchObject({ applied: 1 });
    expect(asked).toEqual([]);
    expect(await replay()).toMatchObject({ applied: 1 });
    expect(asked).toEqual([askToDelete(second.id)]);
    expect(await replay()).toMatchObject({ unchanged: 1 });
    expect(asked).toHaveLength(1);
  });

  it("of a profile that alone held Cire sends one request, for itself", async () => {
    const w = await world();
    const second = await w.addProfile("erasertwo");
    await w.addProfile("erasertri");
    w.signedInTo("cire", second.id);
    const snap = w.snapshot();
    await w.deleteProfile(second.id);
    const r = restore(w, snap);
    const { asked, replay } = tellingCire(r, snap.at);

    expect(await replay()).toMatchObject({ applied: 1 });

    expect(asked).toEqual([askToDelete(second.id)]);
    expect(r.rows("SELECT id FROM profile_apps")).toEqual([]);
  });

  it("names no other profile to cire when another one holds Cire, and the deleted one another app", async () => {
    const w = await world();
    const second = await w.addProfile("erasertwo");
    w.signedInTo("cire", w.eraser.profile.id);
    w.signedInTo("cid_other_app", second.id);
    const snap = w.snapshot();
    await w.deleteProfile(second.id);
    const r = restore(w, snap);
    const { asked, replay } = tellingCire(r, snap.at);

    expect(await replay()).toMatchObject({ applied: 1 });

    expect(asked).toEqual([askToDelete(second.id)]);
    expect(r.rows("SELECT id FROM profile_apps")).toEqual([{ id: "pap_cire" }]);
  });

  it("tells cire nothing when the deletion is refused", async () => {
    const w = await world();
    w.signedInTo("cire", w.eraser.profile.id);
    const snap = w.snapshot();
    await w.record({
      v: 1,
      kind: "profile_deleted",
      at: clockNow().epochMilliseconds,
      accountId: w.eraser.profile.accountId,
      profileId: w.eraser.profile.id,
    });
    const r = restore(w, snap);
    const before = r.dump();
    const { asked, replay } = tellingCire(r, snap.at);

    expect(await replay()).toMatchObject({ applied: 0, refused: 1 });
    expect(asked).toEqual([]);
    expect(r.dump()).toBe(before);
  });

  it("tells cire to delete the links of each of two profiles, and names no other profile, though the first alone held Cire", async () => {
    const w = await world();
    const second = await w.addProfile("erasertwo");
    const third = await w.addProfile("erasertri");
    w.signedInTo("cire", second.id);
    const snap = w.snapshot();
    const at = clockNow().epochMilliseconds;
    for (const [i, profileId] of [second.id, third.id].entries()) {
      // oxlint-disable-next-line no-await-in-loop -- in order
      await w.record({
        v: 1,
        kind: "profile_deleted",
        at: at + i,
        accountId: w.eraser.profile.accountId,
        profileId,
      });
    }
    const { asked, replay } = tellingCire(restore(w, snap), snap.at);

    expect(await replay()).toMatchObject({ applied: 2 });

    expectAsked(asked, [askToDelete(second.id), askToDelete(third.id)]);
  });

  it("of the main profile deletes it, and makes the oldest profile left the main one", async () => {
    const w = await world();
    const newer = await w.addProfile("erasernewer");
    const older = await w.addProfile("eraserolder");
    w.base.sqlite.run("UPDATE users SET created_at = created_at + 20 WHERE id = ?", [newer.id]);
    w.base.sqlite.run("UPDATE users SET created_at = created_at + 10 WHERE id = ?", [older.id]);
    const snap = w.snapshot();
    await w.record({
      v: 1,
      kind: "profile_deleted",
      at: clockNow().epochMilliseconds,
      accountId: w.eraser.profile.accountId,
      profileId: w.eraser.profile.id,
    });
    const r = restore(w, snap);
    const { asked, replay } = tellingCire(r, snap.at);

    expect(await replay()).toMatchObject({ applied: 1 });

    expect(asked).toEqual([askToDelete(w.eraser.profile.id)]);
    expect(
      r.rows(
        "SELECT id, is_default FROM users WHERE account_id = ? ORDER BY created_at",
        w.eraser.profile.accountId,
      ),
    ).toEqual([
      { id: older.id, is_default: 1 },
      { id: newer.id, is_default: 0 },
    ]);
  });

  it("of the main profile makes the one with the lower id main, of two as old as each other", async () => {
    const w = await world();
    const left = [await w.addProfile("erasera"), await w.addProfile("eraserb")];
    w.base.sqlite.run(
      "UPDATE users SET created_at = (SELECT max(created_at) FROM users) WHERE id IN (?, ?)",
      left.map(({ id }) => id),
    );
    const snap = w.snapshot();
    await w.deleteProfile(w.eraser.profile.id);
    const r = restore(w, snap);

    await r.replay(snap.at);

    const [lower, higher] = left.map(({ id }) => id).toSorted();
    expect(
      r.rows(
        "SELECT id, is_default FROM users WHERE account_id = ? ORDER BY id",
        w.eraser.profile.accountId,
      ),
    ).toEqual([
      { id: lower, is_default: 1 },
      { id: higher, is_default: 0 },
    ]);
  });

  it("is refused for the account's last profile and an organisation's owner, and left to the operator on a pending account", async () => {
    const w = await world();
    const second = await w.addProfile("erasertwo");
    const snap = w.snapshot();
    const r = restore(w, snap);
    const at = clockNow().epochMilliseconds;
    for (const [i, profileId] of [w.eraser.profile.id, second.id].entries()) {
      // oxlint-disable-next-line no-await-in-loop -- in order
      await w.record({
        v: 1,
        kind: "profile_deleted",
        at: at + i,
        accountId: w.eraser.profile.accountId,
        profileId,
      });
    }
    const { counts: got } = await r.replay(snap.at);
    expect(got.profile_deleted).toEqual({
      applied: 1,
      unchanged: 0,
      refused: 1,
      needs_operator: 0,
    });
    expect(r.rows("SELECT id FROM users WHERE account_id = ?", w.eraser.profile.accountId)).toEqual(
      [{ id: second.id }],
    );
    expect((await r.list()).map((e) => e.reason)).toEqual(["profile_refused"]);

    const wo = await world();
    const owner = await wo.addProfile("eraserown");
    const snapO = wo.snapshot();
    const ro = restore(wo, snapO);
    ro.sqlite.run(
      "INSERT INTO organisations (id, handle, name, owner_id, created_at, updated_at) VALUES ('org_000000000001', 'ownedclub', 'Owned', ?, 0, 0)",
      [owner.id],
    );
    await wo.record({
      v: 1,
      kind: "profile_deleted",
      at: clockNow().epochMilliseconds,
      accountId: wo.eraser.profile.accountId,
      profileId: owner.id,
    });
    const before = ro.dump();
    const { counts: gotO } = await ro.replay(snapO.at);
    expect(gotO.profile_deleted).toEqual({
      applied: 0,
      unchanged: 0,
      refused: 1,
      needs_operator: 0,
    });
    expect(ro.dump()).toBe(before);

    const w2 = await world();
    const third = await w2.addProfile("erasertri");
    await w2.requestDeletion();
    const snap2 = w2.snapshot();
    const r2 = restore(w2, snap2);
    await w2.record({
      v: 1,
      kind: "profile_deleted",
      at: clockNow().epochMilliseconds,
      accountId: w2.eraser.profile.accountId,
      profileId: third.id,
    });
    const { counts: got2 } = await r2.replay(snap2.at);
    expect(got2.profile_deleted).toEqual({
      applied: 0,
      unchanged: 0,
      refused: 0,
      needs_operator: 1,
    });
    expect((await r2.list()).map((e) => e.reason)).toEqual(["withdrawal_lost", "account_pending"]);
  });
});

describe("a run", () => {
  it("writes nothing on a dry run, and counts what the live run then does", async () => {
    const w = await world();
    const second = await w.addProfile("erasertwo");
    const snap = w.snapshot();
    await w.deleteProfile(second.id);
    await w.requestDeletion();
    const r = restore(w, snap);
    const before = r.dump();
    const keys = JSON.stringify((await w.bucket.list({ prefix: "" })).objects);
    const dry = await r.replay(snap.at, { dryRun: true });
    expect(r.dump()).toBe(before);
    expect(JSON.stringify((await w.bucket.list({ prefix: "" })).objects)).toBe(keys);
    expect(dry.answers.every((a) => a.body.operatorList === null)).toBe(true);
    const live = await r.replay(snap.at);
    expect(live.counts).toEqual(dry.counts);
    expect(live.counts).toEqual(
      counts({ profile_deleted: { applied: 1 }, account_deletion_requested: { applied: 1 } }),
    );
  });

  it("changes nothing on a second run, and counts every record unchanged", async () => {
    const w = await world();
    const second = await w.addProfile("erasertwo");
    const snap = w.snapshot();
    await w.deleteProfile(second.id);
    await w.requestDeletion();
    const r = restore(w, snap);
    await r.replay(snap.at);
    const after = r.dump();
    const again = await r.replay(snap.at);
    expect(r.dump()).toBe(after);
    expect(again.counts).toEqual(
      counts({ profile_deleted: { unchanged: 1 }, account_deletion_requested: { unchanged: 1 } }),
    );
  });

  it("pages a window past one call's budget, splitting an account, and a run stopped part way and begun again ends the same", async () => {
    const w = await world();
    const extra = [];
    for (const handle of ["erasera", "eraserb", "eraserc", "eraserd"]) {
      // oxlint-disable-next-line no-await-in-loop -- in order
      extra.push(await w.addProfile(handle));
    }
    const others: string[] = [];
    for (let i = 0; i < 8; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- seeding
      const p = await runOn(
        w.layer,
        w.auth.registerProfile(`other${i}@example.com`, `other${i}`, `other${i}`),
      );
      others.push(p.accountId);
    }
    const snap = w.snapshot();
    const requestOf = (accountId: string, i: number): DeletionRecord => ({
      v: 1,
      kind: "account_deletion_requested",
      at: clockNow().epochMilliseconds,
      accountId,
      jobId: `djob_other${i}`,
      hardDeleteAt: toEpochSeconds(clockNow()) + 7 * 86_400,
      deleteEverything: true,
      choices: [],
    });
    for (let i = 0; i < 4; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- in order
      await w.record(requestOf(others[i]!, i));
    }
    for (const p of extra) {
      // oxlint-disable-next-line no-await-in-loop -- in order
      await w.deleteProfile(p.id);
    }
    await w.requestDeletion();
    for (let i = 4; i < 8; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- in order
      await w.record(requestOf(others[i]!, i));
    }

    const whole = restore(w, snap);
    const run = await whole.replay(snap.at);
    expect(run.answers.length).toBeGreaterThan(1);
    expect(run.counts).toEqual(
      counts({ profile_deleted: { applied: 4 }, account_deletion_requested: { applied: 9 } }),
    );

    const stopped = restore(w, snap);
    const first = await stopped.call(stopped.bodyOf(snap.at));
    expect(first.body.done).toBe(false);
    await stopped.replay(snap.at);
    const settled = (r: ReturnType<typeof restore>) =>
      JSON.stringify([
        r.rows("SELECT id, deleted_at FROM accounts ORDER BY id"),
        r.rows("SELECT id, account_id, handle FROM users ORDER BY id"),
        r.rows(
          "SELECT account_id, job_id, soft_deleted_at, hard_delete_at FROM deletion_jobs ORDER BY account_id",
        ),
        r.rows("SELECT account_id FROM handle_holds ORDER BY account_id"),
        r.rows("SELECT id FROM sessions ORDER BY id"),
      ]);
    expect(settled(stopped)).toBe(settled(whole));
    const dry = await restore(w, snap).replay(snap.at, { dryRun: true });
    expect(dry.counts).toEqual(run.counts);
  });

  it("applies in one call as many accounts' deletions as its statement budget holds", async () => {
    const w = await world();
    const people: string[] = [];
    for (const handle of ["fits_one", "fits_two", "fits_three"]) {
      // oxlint-disable-next-line no-await-in-loop -- seeding
      const p = await runOn(w.layer, w.auth.registerProfile(`${handle}@test.com`, handle, handle));
      people.push(p.accountId);
    }
    const snap = w.snapshot();
    for (const [i, accountId] of people.entries()) {
      // oxlint-disable-next-line no-await-in-loop -- in order
      await w.record({
        v: 1,
        kind: "account_deletion_requested",
        at: clockNow().epochMilliseconds,
        accountId,
        jobId: `djob_fits${i}`,
        hardDeleteAt: toEpochSeconds(clockNow()) + 7 * 86_400,
        deleteEverything: true,
        choices: [],
      });
    }
    const r = restore(w, snap);

    const { answers } = await r.replay(snap.at);

    const each = REPLAY_STEP_COST.state + REPLAY_STEP_COST.account_deletion_requested;
    expect(3 * each).toBeLessThanOrEqual(REPLAY_STATEMENT_BUDGET);
    expect(answers.map(({ body }) => body.counts)).toEqual([
      counts({ account_deletion_requested: { applied: 3 } }),
    ]);
    expect(r.statements.length).toBeLessThanOrEqual(REPLAY_STATEMENT_BUDGET + HOLD_STATEMENTS);
  });

  it("stays inside its statement budget, each step costing no more than planned", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ ok: true }));
    const w = await world();
    w.signedInTo("cire", w.eraser.profile.id);
    const extra = [];
    for (const handle of ["erasera", "eraserb", "eraserc", "eraserd"]) {
      // oxlint-disable-next-line no-await-in-loop -- in order
      extra.push(await w.addProfile(handle));
    }
    await w.requestDeletion();
    const snap = w.snapshot();
    await w.withdraw();
    for (const p of extra) {
      // oxlint-disable-next-line no-await-in-loop -- in order
      await w.deleteProfile(p.id);
    }
    await w.requestDeletion();
    const r = restore(w, snap);
    const perCall: number[] = [];
    let cursor: unknown;
    const body = r.bodyOf(snap.at);
    for (let i = 0; i < 20; i += 1) {
      const before = r.statements.length;
      // oxlint-disable-next-line no-await-in-loop -- each call goes on from the last
      const answer = await r.call({ ...body, ...(cursor ? { cursor } : {}) });
      perCall.push(r.statements.length - before);
      if (answer.body.done === true) break;
      cursor = answer.body.cursor;
    }
    expect(perCall.length).toBeGreaterThan(1);
    expect(Math.max(...perCall)).toBeLessThanOrEqual(REPLAY_STATEMENT_BUDGET + HOLD_STATEMENTS);
    expect(REPLAY_STATEMENT_BUDGET + HOLD_STATEMENTS).toBeLessThanOrEqual(47);
    expect(perCall.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(
      perCall.length * REPLAY_STEP_COST.state +
        REPLAY_STEP_COST.account_deletion_withdrawn +
        4 * REPLAY_STEP_COST.profile_deleted +
        REPLAY_STEP_COST.account_deletion_requested +
        HOLD_STATEMENTS,
    );
  });
});

describe("a request a later record shows was withdrawn", () => {
  it("is left to the operator when a profile deletion, which only a live account makes, follows it", async () => {
    const w = await world();
    const second = await w.addProfile("erasertwo");
    const snap = w.snapshot();
    await w.requestDeletion();
    const r = restore(w, snap);
    const job = w.base.sqlite
      .query("SELECT job_id FROM deletion_jobs WHERE account_id = ?")
      .get(w.eraser.profile.accountId) as { job_id: string };
    await w.record({
      v: 1,
      kind: "profile_deleted",
      at: clockNow().epochMilliseconds,
      accountId: w.eraser.profile.accountId,
      profileId: second.id,
    });
    const { counts: got } = await r.replay(snap.at);
    expect(got).toEqual(
      counts({
        account_deletion_requested: { needs_operator: 1 },
        profile_deleted: { applied: 1 },
      }),
    );
    expect(
      r.row("SELECT 1 FROM deletion_jobs WHERE account_id = ?", w.eraser.profile.accountId),
    ).toBeNull();
    expect(r.row("SELECT 1 FROM users WHERE id = ?", second.id)).toBeNull();
    expect(job.job_id).toMatch(/^djob_/);
    expect((await r.list()).map((e) => e.reason)).toEqual(["withdrawal_lost"]);
  });

  it("is left to the operator when a withdrawal of another job follows it", async () => {
    const w = await world();
    const snap = w.snapshot();
    await w.requestDeletion();
    const r = restore(w, snap);
    await w.record({
      v: 1,
      kind: "account_deletion_withdrawn",
      at: clockNow().epochMilliseconds,
      accountId: w.eraser.profile.accountId,
      jobId: `djob_${"9".repeat(32)}`,
    });
    const before = r.dump();
    const { counts: got } = await r.replay(snap.at);
    expect(got.account_deletion_requested?.needs_operator).toBe(1);
    expect(r.dump()).toBe(before);
  });

  it("is not judged by a record written after the restore finished", async () => {
    const w = await world();
    const second = await w.addProfile("erasertwo");
    const snap = w.snapshot();
    await w.requestDeletion();
    const r = restore(w, snap);
    const body = r.bodyOf(snap.at);
    await w.record({
      v: 1,
      kind: "profile_deleted",
      at: body.restoredAt,
      accountId: w.eraser.profile.accountId,
      profileId: second.id,
    });
    const answer = await r.call(body);
    expect(answer.body.counts).toEqual(counts({ account_deletion_requested: { applied: 1 } }));
    expect(answer.body.records).toBe(1);
  });
});

describe("the hold on every job that stood at the restore point", () => {
  it("holds a job whose window was open and whose purge had not begun, and no other", async () => {
    const w = await world();
    const names = ["inside", "ended", "endsnext", "purging", "live", "livelast"];
    const ids: Record<string, string> = {};
    for (const name of names) {
      // oxlint-disable-next-line no-await-in-loop -- seeding
      ids[name] = (
        await runOn(w.layer, w.auth.registerProfile(`${name}@example.com`, name, name))
      ).accountId;
    }
    const snap = w.snapshot();
    const r = restore(w, snap, { now: () => clockNow().epochMilliseconds + 20 * 60_000 });
    const since = Math.floor(snap.at / 1_000) * 1_000;
    const restoredAt = since + 10 * 60_000;
    const sinceSec = since / 1_000;
    const restoredSec = restoredAt / 1_000;
    const jobs: Record<string, [number, number, number | null]> = {
      inside: [sinceSec - 3 * 86_400, sinceSec + 4 * 86_400, null],
      ended: [sinceSec - 7 * 86_400, sinceSec, null],
      endsnext: [sinceSec - 7 * 86_400 + 1, sinceSec + 1, null],
      purging: [sinceSec - 8 * 86_400, sinceSec - 86_400, sinceSec - 60],
      live: [restoredSec, restoredSec + 7 * 86_400, null],
      livelast: [restoredSec - 1, restoredSec - 1 + 7 * 86_400, null],
    };
    for (const [name, [soft, hard, purge]] of Object.entries(jobs)) {
      r.sqlite.run(
        "INSERT INTO deletion_jobs (account_id, soft_deleted_at, hard_delete_at, purge_started_at, job_id) VALUES (?, ?, ?, ?, ?)",
        [ids[name]!, soft, hard, purge, `djob_${name}`],
      );
    }
    const answer = await r.call({
      since,
      restoredAt,
      run: restoredAt,
      dryRun: false,
    });
    expect(answer.status).toBe(200);
    expect(answer.body).toMatchObject({ holdsPlaced: 3, held: 3, holdsList: true });
    const heldNames = names.filter((name) => r.holdOf(ids[name]!) !== null);
    expect(heldNames).toEqual(["inside", "endsnext", "livelast"]);
    expect(r.holdOf(w.bystander.profile.accountId)).toBeUndefined();
    const listed = (await r.holds()) ?? [];
    const reasons: Record<string, string> = {
      inside: "logs_cover",
      endsnext: "logs_gone",
      livelast: "logs_cover",
    };
    expect(listed.map((e) => [e.kind, e.reason, e.subject]).toSorted()).toEqual(
      heldNames.map((name) => ["held_job", reasons[name], ids[name]!]).toSorted(),
    );
    expect(listed.every((e) => e.key === r.holdOf(e.subject!))).toBe(true);
  });
});

describe("the hold", () => {
  async function restoredJob() {
    const w = await world();
    await w.requestDeletion();
    const snap = w.snapshot();
    const r = restore(w, snap);
    return { w, snap, r, accountId: w.eraser.profile.accountId };
  }

  it("is placed by a run's first live call only, and a dry run counts it and writes nothing", async () => {
    const { snap, r, accountId } = await restoredJob();
    const before = r.dump();
    const dry = await r.replay(snap.at, { dryRun: true });
    expect(dry.answers[0]?.body).toMatchObject({ holdsPlaced: 1, held: null, holdsList: null });
    expect(r.dump()).toBe(before);
    expect(await r.holds()).toBeNull();
    const live = await r.replay(snap.at);
    expect(live.answers[0]?.body).toMatchObject({ holdsPlaced: 1, held: 1 });
    expect(r.holdOf(accountId)).toMatch(/^[0-9a-f]{32}$/);
    expect(
      r.row<{ replay_since: number }>(
        "SELECT replay_since FROM deletion_jobs WHERE account_id = ?",
        accountId,
      )?.replay_since,
    ).toBe(snap.at);
  });

  it("is released by its key alone; a release is never undone by a rerun, and a later restore holds the job again", async () => {
    const { w, snap, r, accountId } = await restoredJob();
    r.sqlite.run(
      "INSERT INTO deletion_jobs (account_id, soft_deleted_at, hard_delete_at, job_id) VALUES (?, ?, ?, 'djob_bystander')",
      [
        w.bystander.profile.accountId,
        Math.floor(snap.at / 1000) - 60,
        Math.floor(snap.at / 1000) + 86_400,
      ],
    );
    await r.replay(snap.at);
    const key = r.holdOf(accountId)!;
    const other = r.holdOf(w.bystander.profile.accountId)!;
    expect(key).toMatch(/^[0-9a-f]{32}$/);

    const before = r.dump();
    expect((await r.call({ release: [key], dryRun: true })).body).toEqual({
      ok: true,
      dryRun: true,
      released: 1,
      notHeld: 0,
      held: null,
      holdsList: null,
    });
    expect(r.dump()).toBe(before);

    const unknown = "0".repeat(32);
    expect((await r.call({ release: [key, unknown], dryRun: false })).body).toEqual({
      ok: true,
      dryRun: false,
      released: 1,
      notHeld: 1,
      held: 1,
      holdsList: true,
    });
    expect(r.holdOf(accountId)).toBeNull();
    expect(r.holdOf(w.bystander.profile.accountId)).toBe(other);
    expect((await r.holds())?.map((e) => e.key)).toEqual([other]);
    expect((await r.call({ release: [key], dryRun: false })).body).toMatchObject({
      released: 0,
      notHeld: 1,
    });
    expect((await r.call({ release: [key, key], dryRun: false })).body).toEqual({
      error: "bad_release",
    });

    await r.replay(snap.at);
    expect(r.holdOf(accountId)).toBeNull();
    await r.replay(snap.at + 1_000);
    expect(r.holdOf(accountId)).toMatch(/^[0-9a-f]{32}$/);
  });

  it("is written on a replayed request older than the logs that would show its withdrawal", async () => {
    const w = await world();
    const snap = w.snapshot();
    const r = restore(w, snap);
    const at = clockNow().epochMilliseconds - REPLAY_LOG_RETENTION_MS - 3_600_000;
    await w.record({
      v: 1,
      kind: "account_deletion_requested",
      at,
      accountId: w.eraser.profile.accountId,
      jobId: `djob_${"7".repeat(32)}`,
      hardDeleteAt: Math.floor(at / 1000) + 7 * 86_400,
      deleteEverything: true,
      choices: [],
    });
    const { answers, counts: got } = await r.replay(at - 1_000);
    expect(got.account_deletion_requested?.applied).toBe(1);
    expect(r.holdOf(w.eraser.profile.accountId)).toMatch(/^[0-9a-f]{32}$/);
    expect((await r.holds())?.map((e) => e.reason)).toEqual(["logs_gone"]);
    expect(answers).toHaveLength(1);
    expect(answers[0]?.body).toMatchObject({ holdsPlaced: 0, held: 1, holdsList: true });
  });

  it("answers the last holds-list write that failed on a run's last call, though the first was written", async () => {
    const w = await world();
    const snap = w.snapshot();
    let holdsWrites = 0;
    const secondFails: DeletionRecordBucket = {
      ...w.bucket,
      put: (key, value, options) => {
        if (key === HOLDS_LIST_KEY && ++holdsWrites === 2) {
          return Promise.reject(new Error("r2 down"));
        }
        return w.bucket.put(key, value, options);
      },
    };
    const r = restore(w, snap, { bucket: secondFails });
    const at = clockNow().epochMilliseconds - REPLAY_LOG_RETENTION_MS - 3_600_000;
    await w.record({
      v: 1,
      kind: "account_deletion_requested",
      at,
      accountId: w.eraser.profile.accountId,
      jobId: `djob_${"7".repeat(32)}`,
      hardDeleteAt: Math.floor(at / 1000) + 7 * 86_400,
      deleteEverything: true,
      choices: [],
    });
    const { answers } = await r.replay(at - 1_000);
    expect(holdsWrites).toBe(2);
    expect(answers).toHaveLength(1);
    expect(answers[0]?.body).toMatchObject({ held: 1, holdsList: false });
    expect(await r.holds()).toEqual([]);
  });

  it("needs the sweep stop for a live call, not for a dry run", async () => {
    const { w, snap, r, accountId } = await restoredJob();
    await w.bucket.delete(SWEEP_STOP_KEY);
    const before = r.dump();
    expect(await r.call(r.bodyOf(snap.at))).toEqual({
      status: 409,
      body: { error: "sweeps_not_stopped" },
    });
    expect(r.dump()).toBe(before);
    expect(r.statements).toEqual([]);
    const dry = await r.call(r.bodyOf(snap.at, { dryRun: true }));
    expect(dry.status).toBe(200);
    expect(dry.body.sweepsStopped).toBe(false);
    expect(r.holdOf(accountId)).toBeNull();
  });

  it("answers 409 for a cursor whose record is no longer in the window, writing nothing", async () => {
    const { w, snap, r } = await restoredJob();
    const body = r.bodyOf(snap.at);
    expect((await r.call(body)).status).toBe(200);
    const before = r.dump();
    const keys = JSON.stringify((await w.bucket.list({ prefix: "" })).objects);
    const answer = await r.call({
      ...body,
      cursor: `${String(snap.at + 5)}-profile_deleted-${"b".repeat(32)}`,
    });
    expect(answer).toEqual({ status: 409, body: { error: "window_changed" } });
    expect(r.dump()).toBe(before);
    expect(JSON.stringify((await w.bucket.list({ prefix: "" })).objects)).toBe(keys);
  });
});

describe("found in review", () => {
  it("cancels a job with no id when the withdrawal names none, and leaves a job with one", async () => {
    for (const legacy of [true, false]) {
      // oxlint-disable-next-line no-await-in-loop -- one world each
      const w = await world();
      // oxlint-disable-next-line no-await-in-loop -- one world each
      await w.requestDeletion();
      const snap = w.snapshot();
      const r = restore(w, snap);
      if (legacy) {
        r.sqlite.run("UPDATE deletion_jobs SET job_id = NULL WHERE account_id = ?", [
          w.eraser.profile.accountId,
        ]);
      }
      // oxlint-disable-next-line no-await-in-loop -- one world each
      await w.record({
        v: 1,
        kind: "account_deletion_withdrawn",
        at: clockNow().epochMilliseconds,
        accountId: w.eraser.profile.accountId,
        jobId: null,
      });
      // oxlint-disable-next-line no-await-in-loop -- one world each
      const { counts: got } = await r.replay(snap.at);
      expect({ legacy, applied: got.account_deletion_withdrawn?.applied }).toEqual({
        legacy,
        applied: legacy ? 1 : 0,
      });
      expect({ legacy, kept: r.holdOf(w.eraser.profile.accountId) !== undefined }).toEqual({
        legacy,
        kept: !legacy,
      });
    }
  });

  it("counts a schedule a live request beat to the write as raced, and a profile deletion the rows refuse after the read", async () => {
    const w = await world();
    const second = await w.addProfile("erasertwo");
    const snap = w.snapshot();
    await w.deleteProfile(second.id);
    const r = restore(w, snap);
    const profileRead = r.held.hold(/^select .* from "users"/);
    const replaying = r.replay(snap.at);
    await profileRead.reached;
    r.sqlite.run(
      "INSERT INTO organisations (id, handle, name, owner_id, created_at, updated_at) VALUES ('org_000000000002', 'racedclub', 'Raced', ?, 0, 0)",
      [second.id],
    );
    profileRead.release();
    const { counts: got } = await replaying;
    expect(got.profile_deleted).toEqual({
      applied: 0,
      unchanged: 0,
      refused: 0,
      needs_operator: 1,
    });
    expect((await r.list()).map((e) => e.reason)).toEqual(["raced"]);

    const w2 = await world();
    const snap2 = w2.snapshot();
    await w2.requestDeletion();
    const r2 = restore(w2, snap2);
    const insert = r2.held.hold(/^insert into "deletion_jobs"/);
    const replaying2 = r2.replay(snap2.at);
    await insert.reached;
    r2.sqlite.run(
      "INSERT INTO deletion_jobs (account_id, soft_deleted_at, hard_delete_at, job_id) VALUES (?, ?, ?, 'djob_live')",
      [
        w2.eraser.profile.accountId,
        toEpochSeconds(clockNow()),
        toEpochSeconds(clockNow()) + 86_400,
      ],
    );
    r2.sqlite.run("UPDATE accounts SET deleted_at = ? WHERE id = ?", [
      toEpochSeconds(clockNow()),
      w2.eraser.profile.accountId,
    ]);
    insert.release();
    const { counts: got2 } = await replaying2;
    expect(got2.account_deletion_requested?.needs_operator).toBe(1);
    expect((await r2.list()).map((e) => e.reason)).toEqual(["raced"]);
  });

  it("counts a schedule that meets a cancel under way as raced, and goes on", async () => {
    const w = await world();
    const snap = w.snapshot();
    await w.requestDeletion();
    const r = restore(w, snap);
    const insert = r.held.hold(/^insert into "deletion_jobs"/);
    const replaying = r.replay(snap.at);
    await insert.reached;
    r.sqlite.run("UPDATE accounts SET deleted_at = ? WHERE id = ?", [
      toEpochSeconds(clockNow()),
      w.eraser.profile.accountId,
    ]);
    insert.release();
    const { counts: got } = await replaying;
    expect(got.account_deletion_requested?.needs_operator).toBe(1);
    expect((await r.list()).map((e) => e.reason)).toEqual(["raced"]);
    expect(
      r.sqlite
        .query("SELECT 1 FROM deletion_jobs WHERE account_id = ?")
        .get(w.eraser.profile.accountId),
    ).toBeNull();
  });

  it("holds a job an earlier run scheduled once a rerun learns of a lost withdrawal", async () => {
    const w = await world();
    const snap = w.snapshot();
    await w.requestDeletion();
    const r = restore(w, snap);
    await r.replay(snap.at);
    expect(r.holdOf(w.eraser.profile.accountId)).toBeNull();
    const again = await r.replay(snap.at, { holdRequestsBefore: clockNow().epochMilliseconds });
    expect(again.counts.account_deletion_requested?.needs_operator).toBe(1);
    expect(r.holdOf(w.eraser.profile.accountId)).toMatch(/^[0-9a-f]{32}$/);
    expect((await r.holds())?.map((e) => e.subject)).toEqual([w.eraser.profile.accountId]);
  });

  it("places the holds on a live call that carries a cursor, whatever came before it", async () => {
    const w = await world();
    const second = await w.addProfile("erasertwo");
    await w.requestDeletion();
    const snap = w.snapshot();
    const r = restore(w, snap);
    await w.record({
      v: 1,
      kind: "profile_deleted",
      at: clockNow().epochMilliseconds,
      accountId: w.eraser.profile.accountId,
      profileId: second.id,
    });
    const listed = await w.bucket.list({ prefix: "records/" });
    const last = listed.objects[listed.objects.length - 1]!.key;
    const answer = await r.call({ ...r.bodyOf(snap.at), cursor: last.slice(8, -5) });
    expect(answer.status).toBe(200);
    expect(r.holdOf(w.eraser.profile.accountId)).toMatch(/^[0-9a-f]{32}$/);
  });

  it("keeps the key of a hold an earlier restore's replay placed, under the new restore point", async () => {
    const w = await world();
    await w.requestDeletion();
    const snap = w.snapshot();
    const r = restore(w, snap);
    const key = "e".repeat(32);
    r.sqlite.run(
      "UPDATE deletion_jobs SET replay_hold = ?, replay_since = 1 WHERE account_id = ?",
      [key, w.eraser.profile.accountId],
    );
    await r.replay(snap.at);
    expect(
      r.row(
        "SELECT replay_hold, replay_since FROM deletion_jobs WHERE account_id = ?",
        w.eraser.profile.accountId,
      ),
    ).toEqual({ replay_hold: key, replay_since: snap.at });
  });

  it("answers 503 when the bucket cannot list the window, the holds already placed, and 501 with no bucket", async () => {
    const w = await world();
    await w.requestDeletion();
    const snap = w.snapshot();
    const listless: DeletionRecordBucket = {
      ...w.bucket,
      list: () => Promise.reject(new Error("r2 down")),
    };
    const r = restore(w, snap, { bucket: listless });
    expect(await r.call(r.bodyOf(snap.at))).toEqual({
      status: 503,
      body: { error: "bucket_unavailable" },
    });
    expect(r.holdOf(w.eraser.profile.accountId)).toMatch(/^[0-9a-f]{32}$/);
    const none = restore(w, snap, { bucket: null });
    expect(await none.call(none.bodyOf(snap.at))).toEqual({
      status: 501,
      body: { error: "no_bucket" },
    });
    expect(none.statements).toEqual([]);
  });

  it("answers not_written when a later call finds no run list, and writes none", async () => {
    const w = await world();
    const extra = [];
    for (const handle of ["erasera", "eraserb", "eraserc", "eraserd"]) {
      // oxlint-disable-next-line no-await-in-loop -- in order
      extra.push(await w.addProfile(handle));
    }
    const snap = w.snapshot();
    for (const p of extra) {
      // oxlint-disable-next-line no-await-in-loop -- in order
      await w.deleteProfile(p.id);
    }
    await w.requestDeletion();
    const r = restore(w, snap);
    const body = r.bodyOf(snap.at);
    const first = await r.call(body);
    expect(first.body.done).toBe(false);
    await w.bucket.delete(operatorListKey(snap.at, body.run));
    const second = await r.call({ ...body, cursor: first.body.cursor });
    expect(second.body.operatorList).toBe("not_written");
    expect(await w.bucket.get(operatorListKey(snap.at, body.run))).toBeNull();
  });

  it("costs each kind of step no more than its planned statements", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ ok: true }));
    const cases = [
      ["account_deletion_requested", async (w: World) => w.requestDeletion()],
      ["profile_deleted", async (w: World, second: string) => w.deleteProfile(second)],
    ] as const;
    for (const [kind, act] of cases) {
      // oxlint-disable-next-line no-await-in-loop -- one world each
      const w = await world();
      w.signedInTo("cire", w.eraser.profile.id);
      // oxlint-disable-next-line no-await-in-loop -- one world each
      const second = await w.addProfile("erasersnap");
      const snap = w.snapshot();
      // oxlint-disable-next-line no-await-in-loop -- one world each
      await act(w, second.id);
      const r = restore(w, snap);
      const handed: Promise<unknown>[] = [];
      // oxlint-disable-next-line no-await-in-loop -- one world each
      const { counts: got } = await withBackgroundSink({ waitUntil: (p) => handed.push(p) }, () =>
        r.replay(snap.at),
      );
      // oxlint-disable-next-line no-await-in-loop -- one world each
      await Promise.all(handed);
      expect(got[kind]?.applied).toBe(1);
      expect({
        kind,
        within:
          r.statements.length <= REPLAY_STEP_COST[kind] + REPLAY_STEP_COST.state + HOLD_STATEMENTS,
      }).toEqual({ kind, within: true });
    }
    const w = await world();
    await w.requestDeletion();
    const snap = w.snapshot();
    await w.withdraw();
    const r = restore(w, snap);
    await r.replay(snap.at);
    expect(r.statements.length).toBeLessThanOrEqual(
      REPLAY_STEP_COST.account_deletion_withdrawn + REPLAY_STEP_COST.state + HOLD_STATEMENTS,
    );
  });

  it("plans a profile deletion at exactly the statements its dearest path runs, the read behind a refusal included", async () => {
    const w = await world();
    const second = await w.addProfile("erasersnap");
    const r = restore(w, w.snapshot());
    const batch = r.held.hold(/^delete from "connections"/);
    const deleting = Effect.runPromise(
      Effect.result(w.profiles.deleteProfile(w.eraser.profile.accountId, second.id)).pipe(
        Effect.provide(Layer.succeed(Db, { db: r.held.db })),
      ),
    );
    await batch.reached;
    r.sqlite.run(
      "INSERT INTO organisations (id, handle, name, owner_id, created_at, updated_at) VALUES ('org_000000000003', 'lateclub', 'Late', ?, 0, 0)",
      [second.id],
    );
    batch.release();

    expect(await deleting).toMatchObject({ _tag: "Failure", failure: { _tag: "AuthError" } });
    expect(r.statements).toHaveLength(REPLAY_STEP_COST.profile_deleted);
  });
});

describe("the window", () => {
  it("ignores records older than a minute before the restore point, and takes those inside it", async () => {
    const w = await world();
    const snap = w.snapshot();
    const r = restore(w, snap);
    const at = (offset: number) => snap.at + offset;
    const request = (accountId: string, offset: number): DeletionRecord => ({
      v: 1,
      kind: "account_deletion_requested",
      at: at(offset),
      accountId,
      jobId: `djob_${String(Math.abs(offset)).padStart(32, "0")}`,
      hardDeleteAt: Math.floor(at(offset) / 1000) + 7 * 86_400,
      deleteEverything: true,
      choices: [],
    });
    await w.record(request(w.bystander.profile.accountId, -61_000));
    await w.record(request(w.eraser.profile.accountId, -30_000));
    const { counts: got } = await r.replay(snap.at);
    expect(got.account_deletion_requested?.applied).toBe(1);
    expect(
      r.row("SELECT 1 FROM deletion_jobs WHERE account_id = ?", w.bystander.profile.accountId),
    ).toBeNull();
    expect(
      r.row("SELECT 1 FROM deletion_jobs WHERE account_id = ?", w.eraser.profile.accountId),
    ).not.toBeNull();
  });

  it("refuses a window larger than one call reads, writing nothing but the holds", async () => {
    const w = await world();
    await w.requestDeletion();
    const snap = w.snapshot();
    const r = restore(w, snap);
    for (let i = 0; i < REPLAY_MAX_RECORDS; i += 1) {
      const record: DeletionRecord = {
        v: 1,
        kind: "profile_deleted",
        at: snap.at + i,
        accountId: w.bystander.profile.accountId,
        profileId: w.bystanderSecond.id,
      };
      // oxlint-disable-next-line no-await-in-loop -- seeding
      await w.bucket.put(recordKey(record), JSON.stringify(record));
    }
    const before = r.dumpBesideHolds();
    const answer = await r.call(r.bodyOf(snap.at));
    expect(answer).toEqual({
      status: 409,
      body: { error: "window_too_large", records: REPLAY_MAX_RECORDS + 1 },
    });
    expect(r.dumpBesideHolds()).toBe(before);
    expect(r.holdOf(w.eraser.profile.accountId)).toMatch(/^[0-9a-f]{32}$/);
    expect((await r.holds())?.map((e) => e.subject)).toEqual([w.eraser.profile.accountId]);
  });

  it("refuses a restore point past the age bound or in the future, a restore that ends before it, a lost-withdrawal time outside the window, and a cursor that is not one", async () => {
    const w = await world();
    const r = restore(w, w.snapshot());
    const now = clockNow().epochMilliseconds;
    const body = { since: now - DAY_MS, restoredAt: now - 1_000, run: now, dryRun: true };
    for (const since of [now + AHEAD_MS - REPLAY_MAX_AGE_MS - 1_000, now + 2 * AHEAD_MS]) {
      // oxlint-disable-next-line no-await-in-loop -- one at a time
      expect(await r.call({ ...body, since })).toEqual({
        status: 400,
        body: { error: "bad_restore_point" },
      });
    }
    for (const restoredAt of [body.since, now + 2 * AHEAD_MS]) {
      // oxlint-disable-next-line no-await-in-loop -- one at a time
      expect((await r.call({ ...body, restoredAt })).body).toEqual({ error: "bad_restored_at" });
    }
    for (const holdRequestsBefore of [body.since - 61_000, body.restoredAt + 1]) {
      // oxlint-disable-next-line no-await-in-loop -- one at a time
      expect((await r.call({ ...body, holdRequestsBefore })).body).toEqual({
        error: "bad_hold_requests_before",
      });
    }
    expect((await r.call({ ...body, cursor: "acc_x.1" })).status).toBe(422);
    expect((await r.call({ ...body, release: ["a".repeat(32)] })).status).toBe(422);
    expect(
      (await r.call({ since: body.since, restoredAt: body.restoredAt, dryRun: true })).status,
    ).toBe(422);
    expect((await r.call({ dryRun: true })).status).toBe(422);
    expect(r.statements).toEqual([]);
  });
});

describe("who may call it", () => {
  it("refuses, before any read of the bucket or the database, every caller without the secret", async () => {
    const w = await world();
    const snap = w.snapshot();
    let bucketCalls = 0;
    const counted: DeletionRecordBucket = {
      put: (...a) => ((bucketCalls += 1), w.bucket.put(...a)),
      delete: (...a) => ((bucketCalls += 1), w.bucket.delete(...a)),
      get: (...a) => ((bucketCalls += 1), w.bucket.get(...a)),
      head: (...a) => ((bucketCalls += 1), w.bucket.head(...a)),
      list: (...a) => ((bucketCalls += 1), w.bucket.list(...a)),
    };
    const tokens = await runOn(
      w.layer,
      w.auth.issueTokens(
        w.eraser.profile.id,
        w.eraser.profile.accountId,
        w.eraser.profile.email,
        "eraser",
        null,
      ),
    );
    const body = { since: snap.at, restoredAt: snap.at + 1, run: snap.at, dryRun: true };
    const on = restore(w, snap, { bucket: counted });
    for (const authorization of [
      null,
      "Bearer wrong-secret-0123456789abcdef0123456789",
      "Bearer change-notice-secret-0123456789abcdef0123",
      `Bearer ${tokens.accessToken}`,
      `ARC ${tokens.accessToken}`,
      SECRET,
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one at a time
      expect((await on.call(body, authorization)).status).toBe(401);
    }
    for (const secret of [undefined, "x".repeat(31)]) {
      const off = restore(w, snap, { bucket: counted, secret });
      // oxlint-disable-next-line no-await-in-loop -- one at a time
      expect((await off.call(body)).status).toBe(501);
      expect(off.statements).toEqual([]);
    }
    expect((await on.call({ since: "soon" })).status).toBe(422);
    expect(
      (await on.call({ release: ["a".repeat(32)], since: snap.at, dryRun: false }, null)).status,
    ).toBe(422);
    expect((await on.call({ release: ["a".repeat(32)], dryRun: false }, null)).status).toBe(401);
    expect(bucketCalls).toBe(0);
    expect(on.statements).toEqual([]);
  });

  it("names no account, profile or job in its answers or its log lines", async () => {
    const w = await world();
    const second = await w.addProfile("erasertwo");
    const snap = w.snapshot();
    await w.deleteProfile(second.id);
    await w.requestDeletion();
    await w.bucket.put(
      `records/${String(clockNow().epochMilliseconds + 5)}-account_deletion_withdrawn-${"a".repeat(32)}.json`,
      "{",
    );
    await w.bucket.put(SWEEP_STOP_KEY, "restore");
    const r = restore(w, snap);
    r.sqlite.run(
      "INSERT INTO deletion_jobs (account_id, soft_deleted_at, hard_delete_at, job_id) VALUES (?, ?, ?, 'djob_bystander')",
      [
        w.bystander.profile.accountId,
        Math.floor(snap.at / 1000) - 60,
        Math.floor(snap.at / 1000) + 86_400,
      ],
    );
    const run = await r.replay(snap.at);
    await r.replay(snap.at, { dryRun: true });
    const holdKey = r.holdOf(w.bystander.profile.accountId) ?? "none";
    const release = await r.call({ release: [holdKey], dryRun: false });
    expect(release.body).toMatchObject({ ok: true, released: 1, notHeld: 0 });
    const job = r.row<{ job_id: string }>(
      "SELECT job_id FROM deletion_jobs WHERE account_id = ?",
      w.eraser.profile.accountId,
    );
    const said = JSON.stringify([run.answers, release]) + r.lines.join("\n");
    expect(holdKey).toMatch(/^[0-9a-f]{32}$/);
    for (const id of [
      w.eraser.profile.accountId,
      w.eraser.profile.id,
      second.id,
      job?.job_id ?? "none",
      w.bystander.profile.accountId,
      holdKey,
    ]) {
      expect(said).not.toContain(id);
    }
  });
});
