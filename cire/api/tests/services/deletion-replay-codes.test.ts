import { describe, expect, it, spyOn } from "bun:test";

import { families, removedHouseholds, weddings } from "@cire/db";
import type { DeletionRecord } from "@shared/db-utils/deletion-records";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";
import { Effect, Exit } from "effect";

import { DbService } from "../../src/db";
import type { TestDb } from "../../src/db/setup";
import { runCire } from "../../src/observability";
import { claimService } from "../../src/services/claim";
import {
  CIRE_REPLAY_COST,
  CIRE_REPLAY_DRY_COST,
  replayCireRecords,
} from "../../src/services/deletion-replay";
import { beforeStatement, recordStatements } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { captureSpans } from "../test-helpers/capture-spans";
import {
  at,
  bucketWith,
  codeReplaced,
  codesReminted,
  dryThenLive,
  fromRestorePoint,
  makeDb,
  MIN,
  operatorEntries,
  replayed,
  replayInput,
  rowsOf,
  run,
  S,
  SEEDED,
  UNTIL_MS,
  wedding,
} from "../test-helpers/deletion-replay";

const ONE = "household_code_replaced";
const ALL = "household_codes_reminted";
const W = "w_codes";
const A = "fam_a";
const B = "fam_b";
const HOST = "fam_host";
const SENT = Temporal.Instant.fromEpochMilliseconds(SEEDED.epochMilliseconds + MIN);
const OPENED = Temporal.Instant.fromEpochMilliseconds(SEEDED.epochMilliseconds + 2 * MIN);

interface Household {
  readonly weddingId?: string;
  readonly kind?: "guest" | "host";
  readonly createdAtMs?: number;
  readonly changedAtMs?: number;
  readonly updatedAtMs?: number;
}

const oldCode = (id: string) => `OLD-${id.toUpperCase()}`;

function household(db: TestDb, id: string, row: Household = {}): void {
  const createdAt = Temporal.Instant.fromEpochMilliseconds(
    row.createdAtMs ?? SEEDED.epochMilliseconds,
  );
  db.insert(families)
    .values({
      id,
      weddingId: row.weddingId ?? W,
      publicId: oldCode(id),
      familyName: `Family ${id}`,
      kind: row.kind ?? "guest",
      codeSharedAt: SENT,
      firstOpenedAt: OPENED,
      codeChangedAt:
        row.changedAtMs === undefined
          ? null
          : Temporal.Instant.fromEpochMilliseconds(row.changedAtMs),
      createdAt,
      updatedAt: Temporal.Instant.fromEpochMilliseconds(
        row.updatedAtMs ?? createdAt.epochMilliseconds,
      ),
    })
    .run();
}

function restored(rows: Partial<Record<string, Household>> = {}): TestDb {
  const db = makeDb();
  wedding(db, W);
  household(db, A, rows[A]);
  household(db, B, rows[B]);
  household(db, HOST, { kind: "host", ...rows[HOST] });
  return db;
}

const secondsOf = (value: Temporal.Instant | null) =>
  value === null ? null : Math.floor(value.epochMilliseconds / S);
const sec = (ms: number) => Math.floor(ms / S);

const row = (db: TestDb, id: string) => {
  const found = db.select().from(families).where(eq(families.id, id)).get()!;
  return {
    code: found.publicId,
    sent: found.codeSharedAt,
    opened: found.firstOpenedAt,
    changed: secondsOf(found.codeChangedAt),
    updated: secondsOf(found.updatedAt),
  };
};
const codeOf = (db: TestDb, id: string) => row(db, id).code;
const kept = (db: TestDb, id: string) => codeOf(db, id) === oldCode(id);
const styleOf = (db: TestDb, id = W) =>
  db.select({ s: weddings.codeStyle }).from(weddings).where(eq(weddings.id, id)).get()?.s;
const styleIn = (code: string) => (code.split("-").length === 3 ? "simple" : "secure");

const replaced = (id: string, atMs: number) => codeReplaced(W, id, atMs);
const reminted = (style: "simple" | "secure" | null, atMs: number, doneAt?: number) =>
  codesReminted(W, style, atMs, doneAt);

const opens = async (db: TestDb, code: string) =>
  Exit.isSuccess(
    await Effect.runPromiseExit(
      claimService.lookup(code).pipe(Effect.provideService(DbService, db)),
    ),
  );

describe("a household's replaced code, replayed on the restored rows", () => {
  it("R1: the restored code opens nothing, and the household has a new one, neither sent nor opened", async () => {
    const db = restored({ [A]: { updatedAtMs: at(5) } });
    const other = row(db, B);
    expect(await opens(db, oldCode(A))).toBe(true);
    const bucket = await bucketWith([replaced(A, at(30))]);

    expect(await replayed(db, bucket)).toEqual({ [ONE]: { applied: 1 } });

    const { code, ...rest } = row(db, A);
    expect(rest).toEqual({
      sent: null,
      opened: null,
      changed: sec(at(30)),
      updated: sec(at(30)),
    });
    expect(code).toMatch(/^[A-Z]+-[A-Z]+-[0-9A-Z]{5}-[0-9A-Z]{5}$/);
    expect(await opens(db, oldCode(A))).toBe(false);
    expect(await opens(db, code)).toBe(true);
    expect(row(db, B)).toEqual(other);
    expect(await operatorEntries(bucket)).toEqual([]);
  });

  it("R1: a row written since the code was replaced keeps the time it was written", async () => {
    const db = restored({ [A]: { updatedAtMs: UNTIL_MS + MIN } });
    await replayed(db, await bucketWith([replaced(A, at(30))]));
    expect(row(db, A)).toMatchObject({ changed: sec(at(30)), updated: sec(UNTIL_MS + MIN) });
  });

  it("R2: a re-mint gives every guest household a new code, never the host's preview, and moves the style", async () => {
    const db = restored();
    const host = row(db, HOST);
    const bucket = await bucketWith([reminted("simple", at(30), at(30) + 2 * S)]);

    expect(await replayed(db, bucket)).toEqual({ [ALL]: { applied: 1 } });

    for (const id of [A, B]) {
      const { code, ...rest } = row(db, id);
      expect(styleIn(code)).toBe("simple");
      expect(rest).toMatchObject({ sent: null, opened: null, changed: sec(at(30)) + 2 });
    }
    expect(codeOf(db, A)).not.toBe(codeOf(db, B));
    expect(row(db, HOST)).toEqual(host);
    expect(styleOf(db)).toBe("simple");
    expect(await operatorEntries(bucket)).toEqual([]);
  });

  it("R2: the host's preview takes a new code from its own record, at that record's time, whatever a re-mint says", async () => {
    const db = restored();
    const bucket = await bucketWith([replaced(HOST, at(20)), reminted("simple", at(30))]);
    expect(await replayed(db, bucket)).toEqual({ [ONE]: { applied: 1 }, [ALL]: { applied: 1 } });
    expect({ kept: kept(db, HOST), changed: row(db, HOST).changed }).toEqual({
      kept: false,
      changed: sec(at(20)),
    });
  });

  it("R2: two households that draw the same code, or one the wedding has, are given codes of their own", async () => {
    const db = restored({ [B]: { changedAtMs: at(10) } });
    for (const id of [A, B]) {
      db.update(families).set({ familyName: "Same" }).where(eq(families.id, id)).run();
    }
    const real = crypto.getRandomValues.bind(crypto);
    const drawn = [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1];
    const zeros = drawn.map(() => 0);
    const withDraws = async (draws: number[], record: DeletionRecord) => {
      const spy = spyOn(crypto, "getRandomValues").mockImplementation((buffer) => {
        if (!(buffer instanceof Uint16Array)) return real(buffer);
        const next = draws.shift();
        if (next === undefined) return real(buffer);
        buffer[0] = next;
        return buffer;
      });
      try {
        return await replayed(db, await bucketWith([record]));
      } finally {
        spy.mockRestore();
      }
    };

    await withDraws([...zeros], replaced(B, at(20)));
    const taken = codeOf(db, B);
    expect(taken).toMatch(/^SAME-[A-Z]+-00000-00000$/);
    await withDraws([...zeros, ...drawn], replaced(A, at(20)));
    expect(codeOf(db, A)).toMatch(/^SAME-[A-Z]+-11111-11111$/);

    expect(await withDraws([...zeros, ...zeros], reminted("secure", at(30)))).toEqual({
      [ALL]: { applied: 1 },
    });
    expect(new Set([codeOf(db, A), codeOf(db, B), taken]).size).toBe(3);
  });

  const DONE = 3 * S;
  const cases: ReadonlyArray<readonly [string, DeletionRecord, number, boolean]> = [
    ["the second before the record", replaced(A, at(30)), at(30) - S, false],
    ["the record's own second", replaced(A, at(30)), at(30) - 700, true],
    ["the second after the record", replaced(A, at(30)), at(30) + S, true],
    ["since the restore", replaced(A, at(30)), UNTIL_MS + MIN, true],
    ["the second before the re-mint", reminted(null, at(30), at(30) + DONE), at(30) - S, false],
    ["the re-mint's own second", reminted(null, at(30), at(30) + DONE), at(30), true],
    ["the second a re-mint finished", reminted(null, at(30), at(30) + DONE), at(30) + DONE, true],
    ["since the restore of a re-mint", reminted(null, at(30), at(30) + DONE), UNTIL_MS, true],
  ];
  it.each(cases)(
    "R3: a code last changed in %s is replaced or kept with its marks as it should be",
    async (_name, record, changedAtMs, stays) => {
      const db = restored({ [A]: { changedAtMs }, [B]: { changedAtMs: UNTIL_MS } });
      const before = row(db, A);
      const counts = await replayed(db, await bucketWith([record]));
      expect(kept(db, A)).toBe(stays);
      if (stays) expect(row(db, A)).toEqual(before);
      expect(counts).toEqual({ [record.kind]: stays ? { unchanged: 1 } : { applied: 1 } });
      expect(kept(db, B)).toBe(true);
    },
  );

  it.each([
    ["its own record", replaced(A, at(30))],
    ["a re-mint", reminted("secure", at(30))],
  ])(
    "R4: whoever opens the old code after the restore does not keep it, by %s",
    async (_n, one) => {
      const db = restored();
      db.update(families).set({ firstOpenedAt: null }).where(eq(families.id, A)).run();
      expect(await opens(db, oldCode(A))).toBe(true);
      expect(row(db, A).opened).not.toBeNull();
      await replayed(db, await bucketWith([one]));
      expect(kept(db, A)).toBe(false);
      expect(row(db, A).opened).toBeNull();
    },
  );

  it.each([
    ["the second before a re-mint finished", at(30) + S, false],
    ["the second it finished", at(30) + 2 * S, false],
    ["the second after", at(30) + 3 * S, true],
  ])("R5: a household created in %s", async (_name, createdAtMs, stays) => {
    const db = restored({ [A]: { createdAtMs } });
    await replayed(db, await bucketWith([reminted("secure", at(30), at(30) + 2 * S)]));
    expect({ a: kept(db, A), b: kept(db, B) }).toEqual({ a: stays, b: false });
  });

  it("R6: a second run of the same window changes no row, whatever it holds", async () => {
    const db = restored({
      [A]: { changedAtMs: at(20) },
      [B]: { changedAtMs: at(10) },
    });
    household(db, "fam_during", { changedAtMs: at(20) });
    household(db, "fam_new", { createdAtMs: at(40) });
    const bucket = await bucketWith([
      replaced(B, at(5)),
      reminted("simple", at(20), at(20) + 10 * S),
      replaced("fam_during", at(20) + 5 * S),
      replaced(A, at(35)),
    ]);
    const first = await replayed(db, bucket);
    expect(first[ONE]).toEqual({ applied: 3 });
    expect(first[ALL]).toEqual({ applied: 1 });
    const after = rowsOf(db);
    expect(await replayed(db, bucket)).toEqual({
      [ONE]: { unchanged: 3 },
      [ALL]: { unchanged: 1 },
    });
    expect(rowsOf(db)).toEqual(after);
  });

  it("R7: touches no household a record does not name, nor another wedding's that it does", async () => {
    const db = restored();
    wedding(db, "w_else");
    household(db, "fam_else", { weddingId: "w_else" });
    const others = [row(db, B), row(db, HOST), row(db, "fam_else")];
    const bucket = await bucketWith([replaced("fam_else", at(20)), replaced(A, at(30))]);
    expect(await replayed(db, bucket)).toEqual({ [ONE]: { applied: 1, needs_operator: 1 } });
    expect([row(db, B), row(db, HOST), row(db, "fam_else")]).toEqual(others);
    await replayed(db, await bucketWith([reminted("simple", at(30))]));
    expect(row(db, "fam_else")).toEqual(others[2]!);
    expect(styleOf(db, "w_else")).toBe("secure");
  });

  const newest = at(30) + S;
  it.each([
    [
      "regenerated, then re-minted",
      [replaced(A, at(20)), reminted("simple", at(30), newest)],
      "simple",
      newest,
    ],
    [
      "re-minted, then regenerated",
      [reminted("simple", at(20)), replaced(A, newest)],
      "simple",
      newest,
    ],
    [
      "re-minted, then every one regenerated",
      [reminted("simple", at(20)), replaced(B, at(25)), replaced(A, newest)],
      "simple",
      newest,
    ],
    ["re-minted twice", [reminted("simple", at(20)), reminted("secure", newest)], "secure", newest],
    [
      "re-minted, then a re-mint that failed",
      [reminted("simple", at(20)), reminted(null, at(30), newest)],
      "simple",
      newest,
    ],
    ["a re-mint that failed, alone", [reminted(null, at(30), newest)], "secure", newest],
  ] as ReadonlyArray<readonly [string, DeletionRecord[], "simple" | "secure", number]>)(
    "R8: %s: one new code each, in the style of the last re-mint that names one",
    async (_name, records, style, changed) => {
      const db = restored();
      const counts = await replayed(db, await bucketWith(records));
      expect(Object.values(counts).every((c) => Object.keys(c).join() === "applied")).toBe(true);
      expect(styleOf(db)).toBe(style);
      for (const id of [A, B]) {
        expect({ id, kept: kept(db, id), in: styleIn(codeOf(db, id)) }).toEqual({
          id,
          kept: false,
          in: style,
        });
      }
      expect(row(db, A).changed).toBe(sec(changed));
    },
  );

  it("R8: a household the restore brought back with the re-mint's code leaves the style as restored", async () => {
    const db = restored({ [A]: { changedAtMs: at(20) }, [B]: { changedAtMs: at(20) } });
    await replayed(db, await bucketWith([reminted("simple", at(20)), replaced(A, at(30))]));
    expect({ a: kept(db, A), b: kept(db, B), style: styleOf(db) }).toEqual({
      a: false,
      b: true,
      style: "secure",
    });
  });

  it("R8: a re-mint every household has moved on from counts unchanged beside a newer code that applies", async () => {
    const db = restored({ [A]: { changedAtMs: at(25) }, [B]: { changedAtMs: at(25) } });
    const bucket = await bucketWith([reminted("secure", at(20)), replaced(A, at(30))]);
    expect(await replayed(db, bucket)).toEqual({ [ONE]: { applied: 1 }, [ALL]: { unchanged: 1 } });
    expect({ a: kept(db, A), b: kept(db, B) }).toEqual({ a: false, b: true });
  });

  it("R9: a code changed while the replay ran is kept, and its record counts unchanged", async () => {
    const db = restored();
    const live = Temporal.Instant.fromEpochMilliseconds(UNTIL_MS + MIN);
    beforeStatement(db, /^update "?families"?/i, () => {
      db.update(families)
        .set({ publicId: "LIVE-CODE", codeChangedAt: live })
        .where(eq(families.id, A))
        .run();
    });
    const bucket = await bucketWith([replaced(A, at(30)), replaced(B, at(30))]);
    expect(await replayed(db, bucket)).toEqual({ [ONE]: { applied: 1, unchanged: 1 } });
    expect(row(db, A)).toMatchObject({ code: "LIVE-CODE", changed: sec(live.epochMilliseconds) });
    expect(kept(db, B)).toBe(false);
  });

  it("R9: a style changed while the replay ran is kept", async () => {
    const db = restored();
    db.update(weddings).set({ codeStyle: "simple" }).where(eq(weddings.id, W)).run();
    beforeStatement(db, /^update /i, () => {
      db.update(weddings).set({ codeStyle: "secure" }).where(eq(weddings.id, W)).run();
    });
    await replayed(db, await bucketWith([reminted("simple", at(30))]));
    expect(styleOf(db)).toBe("secure");
  });

  it("R9: a re-mint made while the replay ran keeps its style as well as its codes", async () => {
    const db = restored();
    const live = Temporal.Instant.fromEpochMilliseconds(UNTIL_MS + MIN);
    beforeStatement(db, /^update /i, () => {
      for (const id of [A, B]) {
        db.update(families)
          .set({ publicId: `LIVE-${id}`, codeChangedAt: live })
          .where(eq(families.id, id))
          .run();
      }
    });
    const bucket = await bucketWith([reminted("simple", at(30)), replaced(HOST, at(31))]);
    expect(await replayed(db, bucket)).toEqual({ [ONE]: { applied: 1 }, [ALL]: { unchanged: 1 } });
    expect({ style: styleOf(db), a: codeOf(db, A), b: codeOf(db, B) }).toEqual({
      style: "secure",
      a: `LIVE-${A}`,
      b: `LIVE-${B}`,
    });
  });

  it("R10: a dry run counts what the live one then does, and writes nothing", async () => {
    const db = restored({ [B]: { changedAtMs: at(40) } });
    const bucket = await bucketWith([
      replaced(A, at(10)),
      replaced("fam_gone", at(15)),
      reminted("simple", at(20)),
      replaced(B, at(30)),
      codesReminted("w_gone", "simple", at(30)),
      codeReplaced("w_gone", "fam_x", at(31)),
    ]);
    const counts = {
      [ONE]: { applied: 1, unchanged: 2, needs_operator: 1 },
      [ALL]: { applied: 1, unchanged: 1 },
    };
    expect(await dryThenLive(db, bucket)).toEqual({ dry: counts, live: counts, dryWrote: false });
    expect(kept(db, A)).toBe(false);
  });

  it("R11: a household the wedding does not have goes to the operator by its wedding; a wedding that is gone does not", async () => {
    const db = restored();
    const bucket = await bucketWith([
      replaced("fam_again", at(20)),
      codeReplaced("w_gone", "fam_x", at(21)),
      codesReminted("w_gone", "simple", at(22)),
    ]);
    expect(await replayed(db, bucket)).toEqual({
      [ONE]: { needs_operator: 1, unchanged: 1 },
      [ALL]: { unchanged: 1 },
    });
    expect(await operatorEntries(bucket)).toEqual([{ reason: "household_missing", subject: W }]);
    expect({ a: kept(db, A), b: kept(db, B) }).toEqual({ a: true, b: true });
  });

  it("R11: a wedding with no household left sends its records to the operator, and the call goes on", async () => {
    const db = restored();
    wedding(db, "w_empty");
    const bucket = await bucketWith([
      codeReplaced("w_empty", "fam_x", at(20)),
      codesReminted("w_empty", "simple", at(21)),
      replaced(A, at(30)),
    ]);
    expect(await replayed(db, bucket)).toEqual({
      [ONE]: { needs_operator: 1, applied: 1 },
      [ALL]: { unchanged: 1 },
    });
    expect(await operatorEntries(bucket)).toEqual([
      { reason: "household_missing", subject: "w_empty" },
    ]);
  });

  it.each([
    ["the read and the clean-up when no code is older", [replaced(A, at(30))], UNTIL_MS, 2],
    ["no style when the re-mint kept it", [reminted("secure", at(30))], at(10), 3],
  ] as const)("R12: sends %s", async (_name, records, changedAtMs, extra) => {
    const sent = async (window: DeletionRecord[]) => {
      const db = restored({ [A]: { changedAtMs }, [B]: { changedAtMs } });
      const bucket = await bucketWith(window);
      const statements = recordStatements(db);
      await replayed(db, bucket);
      return statements.length;
    };
    expect((await sent([...records])) - (await sent([]))).toBe(extra);
  });

  it("R12: the last wedding a call can just afford goes in that call", async () => {
    const db = makeDb();
    const fits = 4;
    const records = Array.from({ length: fits }, (_, n) => {
      wedding(db, `w_${n}`);
      household(db, `fam_${n}`, { weddingId: `w_${n}` });
      return codeReplaced(`w_${n}`, `fam_${n}`, at(n));
    });
    const only = await run(
      db,
      replayCireRecords(
        replayInput(await bucketWith(records), { budget: fits * CIRE_REPLAY_COST.codes }),
      ),
    );
    expect({ done: only.done, applied: only.counts[ONE].applied }).toEqual({
      done: true,
      applied: fits,
    });
  });

  it("R12: sends the statements it is charged, live and dry, for a wedding of any size", async () => {
    const sent = async (records: DeletionRecord[], dryRun: boolean) => {
      const db = restored();
      for (let i = 0; i < 120; i += 1) household(db, `fam_${i}`);
      const bucket = await bucketWith(records);
      const statements = recordStatements(db);
      await replayed(db, bucket, { dryRun });
      return statements.length;
    };
    const records = [reminted("simple", at(30)), replaced(A, at(31))];
    expect((await sent(records, false)) - (await sent([], false))).toBe(CIRE_REPLAY_COST.codes);
    expect((await sent(records, true)) - (await sent([], true))).toBe(CIRE_REPLAY_DRY_COST.codes);
  });

  it("R12: a wedding the call cannot afford waits for the next call", async () => {
    const db = makeDb();
    const fits = Math.floor(11 / CIRE_REPLAY_COST.codes);
    const records = Array.from({ length: fits + 1 }, (_, n) => {
      wedding(db, `w_${n}`);
      household(db, `fam_${n}`, { weddingId: `w_${n}` });
      return codeReplaced(`w_${n}`, `fam_${n}`, at(n));
    });
    const bucket = await bucketWith(records);
    const first = await run(db, replayCireRecords(replayInput(bucket, { budget: 11 })));
    expect({ done: first.done, applied: first.counts[ONE].applied }).toEqual({
      done: false,
      applied: fits,
    });
    expect(kept(db, `fam_${fits}`)).toBe(true);
    const next = await run(
      db,
      replayCireRecords(replayInput(bucket, { budget: 11 }, first.cursor)),
    );
    expect({ done: next.done, applied: next.counts[ONE].applied }).toEqual({
      done: true,
      applied: 1,
    });
  });

  it("R13: no log, span or answer carries a code or an id, and the step has a span of its own", async () => {
    const db = restored();
    const bucket = await bucketWith([
      replaced(A, at(20)),
      replaced("fam_again", at(21)),
      reminted("simple", at(30)),
    ]);
    let answer = "";
    let logs = "";
    const spans = await captureSpans(async () => {
      logs = await captureLogs(async () => {
        answer = JSON.stringify(
          await runCire(
            replayCireRecords(replayInput(bucket)).pipe(Effect.provideService(DbService, db)),
          ),
        );
      });
    });
    const step = spans.filter(({ name }) => name === "cire.deletion_replay.codes");
    expect(step.map(({ attributes }) => attributes)).toEqual([
      expect.objectContaining({ dry_run: false, records: 3 }),
    ]);
    const said = [answer, logs, JSON.stringify(spans)].join("\n");
    for (const secret of [W, A, B, "fam_again", oldCode(A), codeOf(db, A), codeOf(db, B)]) {
      expect(said).not.toContain(secret);
    }
  });

  it("R14: a code given while a re-mint ran, which it then replaced, is replaced again; the re-mint's own is kept", async () => {
    const start = fromRestorePoint(-20);
    const db = restored({
      [A]: { changedAtMs: start + 4 * S },
      [B]: { changedAtMs: start },
    });
    const bucket = await bucketWith([
      reminted("simple", start, start + 30 * S),
      replaced(A, start + 4 * S),
    ]);
    expect(await replayed(db, bucket)).toEqual({ [ONE]: { applied: 1 }, [ALL]: { applied: 1 } });
    expect({ a: kept(db, A), b: kept(db, B) }).toEqual({ a: false, b: true });
    expect(row(db, A).changed).toBe(sec(start) + 30);
  });
});

describe("the code of a household deleted from the restored rows", () => {
  function gone(
    db: TestDb,
    id: string,
    more: Household & {
      readonly removedAtMs?: number;
      readonly nameKey?: string;
      readonly code?: string;
    } = {},
  ) {
    db.insert(removedHouseholds)
      .values({
        weddingId: more.weddingId ?? W,
        publicId: more.code ?? oldCode(id),
        householdId: id,
        nameKey: more.nameKey ?? `family ${id}`,
        codeChangedAt:
          more.changedAtMs === undefined
            ? null
            : Temporal.Instant.fromEpochMilliseconds(more.changedAtMs),
        createdAt: Temporal.Instant.fromEpochMilliseconds(
          more.createdAtMs ?? SEEDED.epochMilliseconds,
        ),
        removedAt: Temporal.Instant.fromEpochMilliseconds(more.removedAtMs ?? UNTIL_MS + MIN),
      })
      .run();
  }
  const left = (db: TestDb) =>
    db
      .select({ id: removedHouseholds.householdId })
      .from(removedHouseholds)
      .all()
      .map(({ id }) => id)
      .toSorted();

  it("R13: goes when a record says it was replaced, however late the delete, and no other does", async () => {
    const db = restored();
    gone(db, "gone_old", { changedAtMs: at(10) });
    gone(db, "gone_never_changed");
    gone(db, "gone_since", { changedAtMs: at(40) });
    gone(db, "gone_other", { changedAtMs: at(10) });
    const records = await bucketWith([
      replaced("gone_old", at(30)),
      replaced("gone_never_changed", at(30)),
      replaced("gone_since", at(30)),
    ]);
    await replayed(db, records);
    expect(left(db)).toEqual(["gone_other", "gone_since"]);
  });

  it("R13: goes with a re-mint, unless its code came from it or after it, though no household is left", async () => {
    const db = makeDb();
    wedding(db, W);
    wedding(db, "w_else");
    gone(db, "gone_old", { changedAtMs: at(10) });
    gone(db, "gone_never_changed");
    gone(db, "gone_made_since", { createdAtMs: UNTIL_MS });
    gone(db, "gone_by_it", { changedAtMs: at(30) });
    gone(db, "gone_since", { changedAtMs: at(40) });
    gone(db, "gone_else", { weddingId: "w_else" });
    const record = reminted("simple", at(30), at(30) + 5 * S);
    await replayed(db, await bucketWith([record]));
    const stays = ["gone_by_it", "gone_else", "gone_made_since", "gone_since"];
    expect(left(db)).toEqual(stays);
    await replayed(db, await bucketWith([record]));
    expect(left(db)).toEqual(stays);
  });

  it("R13: goes when a live household had it and is given another, and one of its name is turned off", async () => {
    const db = restored({ [B]: { changedAtMs: at(40) } });
    gone(db, "gone_before", { code: oldCode(A), changedAtMs: at(40) });
    gone(db, "gone_named", { nameKey: "family fam_a", changedAtMs: at(40) });
    gone(db, "gone_of_b", { nameKey: "family fam_b", changedAtMs: at(40) });
    await replayed(db, await bucketWith([replaced(A, at(30)), replaced(B, at(30))]));
    expect(left(db)).toEqual(["gone_named", "gone_of_b"]);
    const off = db
      .select()
      .from(removedHouseholds)
      .all()
      .filter((r) => r.deactivatedAt !== null);
    expect(off.map((r) => r.householdId)).toEqual(["gone_named"]);
  });

  it("R13: is settled by its own record, not the operator, and counts the same on a dry run", async () => {
    const db = restored();
    wedding(db, "w_else");
    gone(db, "gone_old", { changedAtMs: at(10) });
    gone(db, "gone_older", { changedAtMs: at(5) });
    gone(db, "gone_since", { changedAtMs: at(40) });
    gone(db, "gone_else", { weddingId: "w_else", changedAtMs: at(10) });
    const bucket = await bucketWith([
      replaced("gone_old", at(30)),
      replaced("gone_older", at(30)),
      replaced("gone_since", at(30)),
      replaced("gone_else", at(30)),
    ]);
    const counts = { [ONE]: { applied: 2, unchanged: 1, needs_operator: 1 } };
    expect(await dryThenLive(db, bucket)).toEqual({ dry: counts, live: counts, dryWrote: false });
    expect(await operatorEntries(bucket)).toEqual([{ reason: "household_missing", subject: W }]);
    expect(left(db)).toEqual(["gone_else", "gone_since"]);
  });

  it("R13: goes when its household is live again with a newer code, which stays, as another's kept code does", async () => {
    const db = restored({ [A]: { changedAtMs: at(40) }, [B]: { changedAtMs: at(40) } });
    gone(db, A, { code: "EARLIER-A", changedAtMs: at(10) });
    gone(db, B, { code: "EARLIER-B", changedAtMs: at(10) });
    const bucket = await bucketWith([replaced(A, at(30))]);
    const counts = { [ONE]: { unchanged: 1 } };
    expect(await dryThenLive(db, bucket)).toEqual({ dry: counts, live: counts, dryWrote: false });
    expect(left(db)).toEqual([B]);
    expect({ a: kept(db, A), b: kept(db, B) }).toEqual({ a: true, b: true });
  });

  it("R13: goes to the operator when a live household has its code under another id", async () => {
    const db = restored();
    gone(db, "gone_back", { code: oldCode(B), changedAtMs: at(10) });
    const bucket = await bucketWith([replaced("gone_back", at(30))]);
    const counts = { [ONE]: { needs_operator: 1 } };
    expect(await dryThenLive(db, bucket)).toEqual({ dry: counts, live: counts, dryWrote: false });
    expect(await operatorEntries(bucket)).toEqual([{ reason: "household_missing", subject: W }]);
    expect(kept(db, B)).toBe(true);
  });

  it.each([
    ["alone", []],
    ["beside a live household's new code", [replaced(A, at(30))]],
  ])("R13: turns off those of its name when its own record ends it, %s", async (_, more) => {
    const db = restored();
    gone(db, "gone_old", { nameKey: "smith", changedAtMs: at(10) });
    gone(db, "gone_named", { nameKey: "smith", changedAtMs: at(40) });
    gone(db, "gone_since", { nameKey: "lee", changedAtMs: at(40) });
    gone(db, "gone_lee", { nameKey: "lee", changedAtMs: at(10) });
    await replayed(
      db,
      await bucketWith([replaced("gone_old", at(30)), replaced("gone_since", at(30)), ...more]),
    );
    expect(left(db)).toEqual(["gone_lee", "gone_named", "gone_since"]);
    const off = db.select().from(removedHouseholds).all();
    expect(off.filter((r) => r.deactivatedAt !== null).map((r) => r.householdId)).toEqual([
      "gone_named",
    ]);
  });

  it("R13: stays when it changed in the record's second, and goes when it was made in it", async () => {
    const db = restored();
    gone(db, "gone_by_record", { changedAtMs: at(30) });
    await replayed(db, await bucketWith([replaced("gone_by_record", at(30))]));
    expect(left(db)).toEqual(["gone_by_record"]);
    db.delete(removedHouseholds).run();
    gone(db, "gone_made_then", { createdAtMs: at(30) });
    await replayed(db, await bucketWith([reminted("secure", at(30))]));
    expect(left(db)).toEqual([]);
  });

  it("R13: stays on a dry run, and goes on the live one, when no household is left", async () => {
    const db = makeDb();
    wedding(db, W);
    gone(db, "gone_old");
    const bucket = await bucketWith([reminted("secure", at(30))]);
    expect((await dryThenLive(db, bucket)).dryWrote).toBe(false);
    expect(left(db)).toEqual([]);
  });

  it("R13: stays on a dry run", async () => {
    const db = restored();
    gone(db, "gone_old");
    const bucket = await bucketWith([reminted("secure", at(30))]);
    expect((await dryThenLive(db, bucket)).dryWrote).toBe(false);
    expect(left(db)).toEqual([]);
  });
});
