import { describe, expect, it } from "bun:test";

import { tasks, weddingHosts } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { Effect } from "effect";

import { DbService } from "../../src/db";
import { createDb } from "../../src/db/setup";
import type { OsnProfileDisplayResolver } from "../../src/services/osn-bridge";
import { planningExportService } from "../../src/services/planning-export";
import { recordStatements } from "../test-helpers";
import { insertWedding } from "../test-helpers/wedding";

const WED = "wed_csvm";

function build(notes: string | null) {
  const db = createDb(":memory:");
  insertWedding(db, { id: WED, slug: "csvm", displayName: "CSV" });
  insertWedding(db, { id: "wed_csvm_other", slug: "csvm-other", displayName: "Other" });
  const seat = (name: string, weddingId = WED) =>
    db
      .insert(weddingHosts)
      .values({
        id: `whost_${name}`,
        weddingId,
        osnProfileId: `usr_${name}`,
        addedByOsnProfileId: "usr_x",
        role: "editor",
        createdAt: Temporal.Now.instant(),
      })
      .run();
  seat("ann");
  seat("ben");
  seat("foreign", "wed_csvm_other");
  db.insert(tasks)
    .values({
      id: "keys",
      weddingId: WED,
      title: "Keys",
      notes,
      timeframeBucket: "day_of",
      sortOrder: 0,
      createdAt: Temporal.Now.instant(),
    })
    .run();
  return db;
}

const names: OsnProfileDisplayResolver = async (ids) =>
  new Map(
    ids.map((id) => [
      id,
      {
        handle: id.replace("usr_", ""),
        displayName: id === "usr_ann" ? "Ann Lee" : null,
        avatarUrl: null,
      },
    ]),
  );

const csv = (db: ReturnType<typeof build>, resolver?: OsnProfileDisplayResolver) =>
  Effect.runPromise(
    planningExportService.tasksCsv(WED, resolver).pipe(Effect.provideService(DbService, db)),
  );

const NOTES = "Ask @[whost_ann] or @[whost_ben], not @[whost_foreign]";

describe("tasks.csv: mentions", () => {
  it("prints the name, else the handle, and a co-host for a seat that is not this wedding's", async () => {
    const asked: string[][] = [];
    const file = await csv(build(NOTES), async (ids) => {
      asked.push([...ids]);
      return names(ids);
    });
    expect(file).toContain("Ask Ann Lee or @ben, not a co-host");
    expect(file).not.toContain("whost_");
    expect(asked.map((ids) => ids.toSorted())).toEqual([["usr_ann", "usr_ben"]]);
  });

  it("still builds the file when names cannot be looked up", async () => {
    for (const resolver of [undefined, () => Promise.reject(new Error("arc down"))]) {
      expect(await csv(build(NOTES), resolver)).toContain(
        "Ask a co-host or a co-host, not a co-host",
      );
    }
  });

  it("prints a co-host for a placeholder handle", async () => {
    const file = await csv(
      build("Ask @[whost_ann]"),
      async (ids) =>
        new Map(
          ids.map((id) => [id, { handle: "deleted_0a1b2c", displayName: null, avatarUrl: null }]),
        ),
    );
    expect(file).toContain("Ask a co-host");
    expect(file).not.toContain("deleted_");
  });

  it("asks for the names of the people mentioned, and of nobody else", async () => {
    const asked: string[] = [];
    await csv(build("Ask @[whost_ann]"), async (ids) => {
      asked.push(...ids);
      return names(ids);
    });
    expect(asked).toEqual(["usr_ann"]);
  });

  it("reads no seats and asks for no names when nobody is mentioned", async () => {
    const db = build("Ask @ann");
    let asked = 0;
    const statements = recordStatements(db);
    const file = await csv(db, async (ids) => {
      asked += 1;
      return names(ids);
    });
    expect(file).toContain("Ask @ann");
    expect(asked).toBe(0);
    expect(statements.length).toBeGreaterThan(0);
    expect(JSON.stringify(statements)).not.toContain("wedding_hosts");
  });
});
