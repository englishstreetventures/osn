/**
 * `POST /internal/display-names/normalise`: the operator's run that applies
 * the display-name rule to names stored before it, one page of profiles a
 * call.
 *
 * What it must never do: answer anyone without the operator's secret; write a
 * name in a dry run; overwrite a name its owner changed after the run read it,
 * or write after another call moved the run on; pass a profile without
 * deciding it, or decide one twice in a run; leave a name the rule refuses,
 * whatever the column holds; or put a name or a profile id in a log line or an
 * answer.
 */

import { Database } from "bun:sqlite";

import { Db } from "@osn/db/service";
import { applySchema } from "@osn/db/testing";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { Layer, Logger } from "effect";
import { describe, expect, it } from "vitest";

import { createDisplayNameSweepRoutes } from "../../src/routes/display-name-sweep";
import { holdQueries } from "../helpers/held-query";

const SECRET = "display-name-secret-for-tests-0123456789abcdef";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** 2026-12-01 00:00 UTC, in seconds; every planted row was last written then. */
const T0 = Date.UTC(2026, 11, 1) / 1_000;
/** When the calls run, in seconds. */
const NOW = T0 + 86_400;

interface LogLine {
  readonly level: string;
  readonly message: unknown;
  readonly annotations?: unknown;
}

type Answer = { status: number; body: Record<string, unknown> };

function setup(options: { secret?: string } = {}) {
  const sqlite = new Database(":memory:");
  applySchema(sqlite);
  const held = holdQueries(drizzle({ client: sqlite }));
  const logs: LogLine[] = [];
  const loggerLayer = Logger.layer([
    Logger.map(Logger.formatStructured, (line) => {
      logs.push(line as LogLine);
    }),
  ]);
  const app = createDisplayNameSweepRoutes(
    { secret: "secret" in options ? options.secret : SECRET },
    Layer.succeed(Db, { db: held.db }),
    loggerLayer,
    undefined,
    { now: () => new Date(NOW * 1_000) },
  );

  /** A profile `id` holding `name`, on an account of its own. */
  function profile(id: string, name: string | Uint8Array | null): void {
    sqlite.run(
      `INSERT INTO accounts (id, email, passkey_user_id, max_profiles, created_at, updated_at)
       VALUES (?, ?, ?, 5, ?, ?)`,
      [`acc_${id}`, `${id}@example.test`, crypto.randomUUID(), T0, T0],
    );
    sqlite.run(
      `INSERT INTO users (id, account_id, handle, display_name, is_default, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, ?, ?)`,
      [id, `acc_${id}`, `h_${id}`, name, T0, T0],
    );
  }

  /** What `id` holds now: its name (a blob as its bytes) and when it was last written. */
  const row = (id: string) =>
    sqlite
      .query<{ name: unknown; updated: number }, [string]>(
        "SELECT display_name AS name, updated_at AS updated FROM users WHERE id = ?",
      )
      .get(id);

  const runs = () =>
    sqlite
      .query<{ run_id: string; dry_run: number; cursor: string | null }, []>(
        "SELECT run_id, dry_run, cursor FROM display_name_sweeps",
      )
      .all();

  async function call(
    body: Record<string, unknown>,
    headers: Record<string, string> = { authorization: `Bearer ${SECRET}` },
  ): Promise<Answer> {
    const response = await app.handle(
      new Request("http://osn.test/internal/display-names/normalise", {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
      }),
    );
    const text = await response.text();
    return { status: response.status, body: text === "" ? {} : JSON.parse(text) };
  }

  /** Calls until the run finishes; the answers, in order. */
  async function runToEnd(dryRun: boolean): Promise<Answer[]> {
    const answers: Answer[] = [];
    let runId: unknown;
    for (let i = 0; i < 50; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- each call goes on from where the last stopped
      const answer = await call(runId === undefined ? { dryRun } : { dryRun, runId });
      answers.push(answer);
      if (answer.status !== 200 || answer.body.finished === true) break;
      runId = answer.body.runId;
    }
    return answers;
  }

  return { sqlite, held, logs, profile, row, runs, call, runToEnd };
}

const COUNTS = [
  "scanned",
  "kept",
  "trimmed",
  "blanked",
  "tooLong",
  "unassigned",
  "hidden",
  "marks",
  "invisible",
  "notText",
  "written",
] as const;

/** The counts of a run's answers, added up. */
function totals(answers: readonly Answer[]): Record<(typeof COUNTS)[number], number> {
  const sum = Object.fromEntries(COUNTS.map((key) => [key, 0])) as Record<
    (typeof COUNTS)[number],
    number
  >;
  for (const answer of answers) {
    for (const key of COUNTS) sum[key] += Number(answer.body[key] ?? 0);
  }
  return sum;
}

/** One row for each way a stored name can fall foul of the rule, and two it keeps or trims. */
const PLANTED: ReadonlyArray<readonly [id: string, name: string | Uint8Array, after: unknown]> = [
  ["usr_p01", "Ada\u2065", null], // an unassigned code point
  ["usr_p02", "\u202Enimda", null], // a right-to-left override
  ["usr_p03", `a${"\u0301".repeat(8)}`, null], // eight marks on one letter
  ["usr_p04", "\u200D", null], // shows nothing
  ["usr_p05", "c".repeat(101), null], // over 100 characters, read whole
  ["usr_p06", "é".repeat(160), null], // over 300 bytes, decided unread
  ["usr_p07", "Ada\u0000Lovelace", null], // a NUL, decided unread
  ["usr_p08", new Uint8Array([0x41, 0x64, 0x61]), null], // not text at all
  ["usr_p09", "   ", null], // spaces: no name
  ["usr_p10", "  Grace  ", "Grace"], // trimmed
  ["usr_p11", "Kai Sørensen", "Kai Sørensen"], // kept
];

const PLANTED_COUNTS = {
  scanned: 11,
  kept: 1,
  trimmed: 1,
  blanked: 1,
  tooLong: 2,
  unassigned: 1,
  hidden: 2,
  marks: 1,
  invisible: 1,
  notText: 1,
};

describe("refusals before anything is read or written", () => {
  it.each([
    ["unset", undefined],
    ["shorter than 32 characters", "a".repeat(31)],
  ])("answers 501 while the secret is %s", async (_, secret) => {
    const h = setup({ secret });
    h.profile("usr_a", "\u202Enimda");
    const answer = await h.call({ dryRun: false }, { authorization: `Bearer ${secret ?? ""}` });
    expect(answer.status).toBe(501);
    expect(h.runs()).toEqual([]);
    expect(h.row("usr_a")?.name).toBe("\u202Enimda");
  });

  it.each([
    ["no Authorization header", {}],
    ["a wrong secret", { authorization: "Bearer wrong-secret-wrong-secret-wrong-secret" }],
    ["the secret with one character more", { authorization: `Bearer ${SECRET}x` }],
    ["the secret under another scheme", { authorization: `Basic ${SECRET}` }],
  ])("answers 401 to %s and writes nothing", async (_, headers) => {
    const h = setup();
    h.profile("usr_a", "\u202Enimda");
    const answer = await h.call({ dryRun: false }, headers);
    expect(answer.status).toBe(401);
    expect(h.runs()).toEqual([]);
    expect(h.row("usr_a")?.name).toBe("\u202Enimda");
  });

  it("answers 422 to a malformed run id or body", async () => {
    const h = setup();
    h.profile("usr_a", "\u202Enimda");
    expect((await h.call({ dryRun: false, runId: "not-a-run" })).status).toBe(422);
    expect((await h.call({ dryRun: false, runId: crypto.randomUUID().toUpperCase() })).status).toBe(
      422,
    );
    expect((await h.call({ dryRun: "no" })).status).toBe(422);
    expect((await h.call({})).status).toBe(422);
    expect(h.runs()).toEqual([]);
    expect(h.row("usr_a")?.name).toBe("\u202Enimda");
  });
});

describe("one run", () => {
  it("counts in a dry run what an apply run then writes, and writes nothing itself", async () => {
    const h = setup();
    for (const [id, name] of PLANTED) h.profile(id, name);

    const dry = await h.runToEnd(true);
    expect(dry.at(-1)?.body).toMatchObject({ ok: true, dryRun: true, finished: true });
    expect(totals(dry)).toEqual({ ...PLANTED_COUNTS, written: 0 });
    for (const [id, name] of PLANTED) {
      const stored = h.row(id);
      expect({ id, name: stored?.name, updated: stored?.updated }).toEqual({
        id,
        name: name instanceof Uint8Array ? new Uint8Array(name) : name,
        updated: T0,
      });
    }

    const applied = await h.runToEnd(false);
    expect(totals(applied)).toEqual({ ...PLANTED_COUNTS, written: 10 });
  });

  it("stores none for every name the rule refuses or that shows nothing, trims a padded one, and keeps the rest as it was", async () => {
    const h = setup();
    for (const [id, name] of PLANTED) h.profile(id, name);

    const answers = await h.runToEnd(false);
    expect(answers.at(-1)?.body).toMatchObject({ ok: true, dryRun: false, finished: true });
    for (const [id, , after] of PLANTED) {
      const stored = h.row(id);
      const kept = id === "usr_p11";
      expect({ id, name: stored?.name, updated: stored?.updated }).toEqual({
        id,
        name: after,
        updated: kept ? T0 : NOW,
      });
    }

    // A second run finds nothing left to change.
    expect(totals(await h.runToEnd(false))).toMatchObject({ written: 0, kept: 2, scanned: 2 });
  });

  it("leaves alone a name its owner changed after the run read it", async () => {
    const h = setup();
    h.profile("usr_a", "\u202Enimda");
    const hold = h.held.hold(/^update "users"/);
    const pending = h.call({ dryRun: false });
    await hold.reached;
    h.sqlite.run("UPDATE users SET display_name = ? WHERE id = ?", ["Ada", "usr_a"]);
    hold.release();
    const answer = await pending;
    expect(answer.status).toBe(200);
    expect(answer.body).toMatchObject({ hidden: 1, written: 0, finished: true });
    expect(h.row("usr_a")?.name).toBe("Ada");
  });

  it.each([
    ["renamed", "Ada"],
    ["cleared", null],
  ])(
    "leaves alone a name refused unread that its owner %s after the run read it",
    async (_, after) => {
      const h = setup();
      h.profile("usr_a", "\u00E9".repeat(160)); // over 300 bytes: decided unread
      const hold = h.held.hold(/^update "users"/);
      const pending = h.call({ dryRun: false });
      await hold.reached;
      h.sqlite.run("UPDATE users SET display_name = ? WHERE id = ?", [after, "usr_a"]);
      hold.release();
      const answer = await pending;
      expect(answer.status).toBe(200);
      expect(answer.body).toMatchObject({ tooLong: 1, written: 0, finished: true });
      expect(h.row("usr_a")).toEqual({ name: after, updated: T0 });
    },
  );

  it("decides each profile once across pages and calls, however many it changes", async () => {
    const h = setup();
    const bad = new Set<string>();
    for (let i = 0; i < 260; i += 1) {
      const id = `usr_${String(i).padStart(4, "0")}`;
      const refused = i % 9 === 0 && bad.size < 30;
      if (refused) bad.add(id);
      h.profile(id, refused ? "\u202Enimda" : `Person ${i}`);
    }
    expect(bad.size).toBe(29);
    // One more, so a page holds more changes than one call writes.
    for (let i = 1; i <= 26; i += 1) {
      const id = `usr_0000_${String(i).padStart(2, "0")}`;
      bad.add(id);
      h.profile(id, "\u200B");
    }

    const answers = await h.runToEnd(false);
    expect(answers.every((answer) => answer.status === 200)).toBe(true);
    expect(answers.length).toBeGreaterThan(2);
    expect(totals(answers)).toMatchObject({
      scanned: 286,
      kept: 286 - bad.size,
      hidden: bad.size,
      written: bad.size,
    });
    const left = h.sqlite
      .query<{ n: number }, []>(
        "SELECT count(*) AS n FROM users WHERE display_name IN ('\u202Enimda', '\u200B')",
      )
      .get();
    expect(left?.n).toBe(0);
  });

  it("goes on past a last page that holds more changes than one call writes", async () => {
    const h = setup();
    // 60 profiles, a page short of full, 40 of them refused.
    for (let i = 0; i < 60; i += 1) {
      h.profile(`usr_${String(i).padStart(4, "0")}`, i % 3 === 2 ? `Person ${i}` : "\u202Enimda");
    }
    const first = await h.call({ dryRun: false });
    expect(first.body).toMatchObject({ finished: false, hidden: 25, written: 25 });
    const second = await h.call({ dryRun: false, runId: first.body.runId });
    expect(second.body).toMatchObject({ finished: true, hidden: 15, written: 15 });
    const left = h.sqlite
      .query<{ n: number }, []>(
        "SELECT count(*) AS n FROM users WHERE display_name = '\u202Enimda'",
      )
      .get();
    expect(left?.n).toBe(0);
  });
});

describe("the run's state", () => {
  /** 201 profiles, so the first call of a run cannot finish it. */
  const plantPages = (h: ReturnType<typeof setup>) => {
    for (let i = 0; i < 201; i += 1) {
      h.profile(`usr_${String(i).padStart(4, "0")}`, i === 200 ? "\u202Enimda" : `Person ${i}`);
    }
  };

  it("answers no_run to a run a later start replaced, and writes nothing", async () => {
    const h = setup();
    plantPages(h);
    const first = await h.call({ dryRun: false });
    expect(first.body).toMatchObject({ finished: false });
    expect(first.body.runId).toMatch(UUID);
    const second = await h.call({ dryRun: true });
    expect(second.body.runId).not.toBe(first.body.runId);

    const stale = await h.call({ dryRun: false, runId: first.body.runId });
    expect(stale).toEqual({ status: 409, body: { error: "no_run" } });
    expect(h.row("usr_0200")?.name).toBe("\u202Enimda");
    expect(h.runs()).toEqual([{ run_id: second.body.runId, dry_run: 1, cursor: "usr_0199" }]);
  });

  it("answers no_run to a run id given with the other mode", async () => {
    const h = setup();
    plantPages(h);
    const first = await h.call({ dryRun: true });
    const other = await h.call({ dryRun: false, runId: first.body.runId });
    expect(other).toEqual({ status: 409, body: { error: "no_run" } });
    expect(h.row("usr_0200")?.name).toBe("\u202Enimda");
  });

  it("answers busy and writes nothing when the run moved on after the call read it", async () => {
    const h = setup();
    plantPages(h);
    const first = await h.call({ dryRun: false });
    const hold = h.held.hold(/^update "users"/);
    const pending = h.call({ dryRun: false, runId: first.body.runId });
    await hold.reached;
    // Another call of the same run moves its cursor between this call's read
    // and its write.
    h.sqlite.run("UPDATE display_name_sweeps SET cursor = 'usr_0200'");
    hold.release();
    expect(await pending).toEqual({ status: 409, body: { error: "busy" } });
    expect(h.row("usr_0200")).toEqual({ name: "\u202Enimda", updated: T0 });
  });

  it("answers busy and writes nothing when a later start replaced the run after the call read it", async () => {
    const h = setup();
    h.profile("usr_a", "\u202Enimda");
    const hold = h.held.hold(/^update "users"/);
    const pending = h.call({ dryRun: false });
    await hold.reached;
    // A new run starts between this call's read and its write, at the same
    // cursor this call read.
    const later = crypto.randomUUID();
    h.sqlite.run("DELETE FROM display_name_sweeps");
    h.sqlite.run("INSERT INTO display_name_sweeps (run_id, dry_run, cursor) VALUES (?, 0, '')", [
      later,
    ]);
    hold.release();
    expect(await pending).toEqual({ status: 409, body: { error: "busy" } });
    expect(h.row("usr_a")).toEqual({ name: "\u202Enimda", updated: T0 });
    expect(h.runs()).toEqual([{ run_id: later, dry_run: 0, cursor: "" }]);
  });

  it("keeps a finished run's row with no profile id, and answers a call to it again as finished", async () => {
    const h = setup();
    h.profile("usr_a", "\u202Enimda");
    const first = await h.call({ dryRun: false });
    expect(first.body).toMatchObject({ finished: true, written: 1 });
    expect(h.runs()).toEqual([{ run_id: first.body.runId, dry_run: 0, cursor: null }]);

    const again = await h.call({ dryRun: false, runId: first.body.runId });
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ finished: true, runId: first.body.runId });
    expect(totals([again])).toEqual(Object.fromEntries(COUNTS.map((key) => [key, 0])));
  });

  it("answers 500 internal, and logs it, when the database fails", async () => {
    const h = setup();
    h.profile("usr_a", "\u202Enimda");
    h.sqlite.run("DROP TABLE display_name_sweeps");
    const answer = await h.call({ dryRun: false });
    expect(answer).toEqual({ status: 500, body: { error: "internal" } });
    expect(h.logs.some((line) => line.message === "display name sweep failed")).toBe(true);
    expect(h.row("usr_a")?.name).toBe("\u202Enimda");
  });
});

describe("what it says", () => {
  it("puts no name and no profile id in a log line or an answer, and answers counts, flags and the run id alone", async () => {
    const h = setup();
    const planted = [
      ["usr_redact_a", "Zelda\u202Esecret-name-a"],
      ["usr_redact_b", "  Padded secret-name-b  "],
      ["usr_redact_c", "Kept secret-name-c"],
    ] as const;
    for (const [id, name] of planted) h.profile(id, name);
    const answers = [...(await h.runToEnd(true)), ...(await h.runToEnd(false))];

    const text = JSON.stringify(h.logs) + JSON.stringify(answers);
    for (const value of [...planted.flat(), "secret-name"]) {
      expect({ value, present: text.includes(value) }).toEqual({ value, present: false });
    }
    const runIds = new Set(answers.map((answer) => answer.body.runId));
    for (const id of runIds) {
      expect({ id, logged: JSON.stringify(h.logs).includes(String(id)) }).toEqual({
        id,
        logged: false,
      });
    }
    // The operator's script reads exactly these keys and refuses any other.
    for (const answer of answers) {
      expect(Object.keys(answer.body).toSorted()).toEqual(
        ["ok", "dryRun", "runId", "finished", ...COUNTS].toSorted(),
      );
    }
    for (const answer of answers) {
      const outOfShape = Object.entries(answer.body).filter(([key, value]) =>
        key === "runId"
          ? typeof value !== "string" || !UUID.test(value)
          : typeof value !== "boolean" && !Number.isSafeInteger(value),
      );
      expect(outOfShape).toEqual([]);
    }
    expect(h.logs.filter((line) => line.message === "display name sweep call")).toHaveLength(
      answers.length,
    );
  });

  it("puts no name and no profile id in the log line of a write that fails", async () => {
    const h = setup();
    h.profile("usr_redact_failed", "Zelda\u202Esecret-name-failed");
    h.sqlite.run(
      "CREATE TRIGGER refuse_update BEFORE UPDATE ON users BEGIN SELECT RAISE(ABORT, 'refused'); END",
    );
    const answer = await h.call({ dryRun: false });
    expect(answer).toEqual({ status: 500, body: { error: "internal" } });
    expect(h.logs.filter((line) => line.message === "display name sweep failed")).toHaveLength(1);
    const text = JSON.stringify(h.logs);
    for (const value of ["secret-name", "usr_redact_failed", "Zelda"]) {
      expect({ value, present: text.includes(value) }).toEqual({ value, present: false });
    }
  });
});
