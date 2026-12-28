import { beforeEach, describe, expect, it } from "bun:test";

import { guests } from "@cire/db";
import { rowsChanged } from "@shared/db-utils";
import { eq } from "drizzle-orm";

import {
  commitBatch,
  commitBatchResults,
  commitGroupedBatchesReturning,
  driverErrorText,
} from "../../src/db/index";
import { createDb, seedDb, type TestDb } from "../../src/db/setup";

let db: TestDb;
let bo: typeof guests.$inferSelect;

const nicknameOfBo = () =>
  db.select({ nickname: guests.nickname }).from(guests).where(eq(guests.id, bo.id));
const nameBo = (nickname: string) =>
  db.update(guests).set({ nickname }).where(eq(guests.id, bo.id));
const boAgain = () => db.insert(guests).values(bo);
const failure = (commit: Promise<unknown>): Promise<string> =>
  commit.then(() => "committed", driverErrorText);

beforeEach(() => {
  db = createDb(":memory:");
  seedDb(db);
  bo = db.select().from(guests).where(eq(guests.firstName, "Bo")).get()!;
});

describe("a batch on bun:sqlite", () => {
  it("sees one state while another request writes between its turns", async () => {
    const batch = commitBatchResults(db, [
      nicknameOfBo(),
      nicknameOfBo(),
      nicknameOfBo(),
      nicknameOfBo(),
    ]);
    for (let turn = 1; turn <= 40; turn += 1) {
      nameBo(`other ${turn}`).run();
      // oxlint-disable-next-line no-await-in-loop -- each turn is one chance for a write to land inside the batch
      await Promise.resolve();
    }

    const [first, ...rest] = await batch;
    expect(rest).toEqual([first, first, first]);
    expect(nicknameOfBo().get()).toEqual({ nickname: "other 40" });
  });

  it("leaves nothing of itself when a later statement fails, and gives the database's reason", async () => {
    expect(await failure(commitBatch(db, [nameBo("half"), boAgain()]))).toContain(
      "UNIQUE constraint failed: guests.id",
    );
    expect(nicknameOfBo().get()).toEqual({ nickname: bo.nickname });

    expect(await failure(commitBatchResults(db, [nameBo("half"), boAgain()]))).toContain(
      "UNIQUE constraint failed: guests.id",
    );
    expect(nicknameOfBo().get()).toEqual({ nickname: bo.nickname });
  });

  it("holds a trailing read's batch to the same rule", async () => {
    expect(
      await failure(
        commitGroupedBatchesReturning(db, [[nameBo("half")], [boAgain()]], nicknameOfBo()),
      ),
    ).toContain("UNIQUE constraint failed: guests.id");
    expect(nicknameOfBo().get()).toEqual({ nickname: bo.nickname });

    expect(await commitGroupedBatchesReturning(db, [[nameBo("whole")]], nicknameOfBo())).toEqual([
      { nickname: "whole" },
    ]);
  });

  it("answers each statement in the shape its caller reads on D1", async () => {
    const [ran, missed, returned, none, rows] = await commitBatchResults(db, [
      nameBo("B"),
      db.update(guests).set({ nickname: "x" }).where(eq(guests.id, "no-one")),
      nameBo("Bee").returning(),
      db.delete(guests).where(eq(guests.id, "no-one")).returning({ id: guests.id }),
      db.select().from(guests).where(eq(guests.id, bo.id)),
    ]);

    expect(rowsChanged(ran)).toBe(1);
    expect(rowsChanged(missed)).toBe(0);
    expect(returned).toEqual([{ ...bo, nickname: "Bee" }]);
    expect(none).toEqual([]);
    expect(rows).toEqual([{ ...bo, nickname: "Bee" }]);
  });
});
