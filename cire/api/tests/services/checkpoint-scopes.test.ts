import { beforeAll, describe, expect, it } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, guests, imports } from "@cire/db";
import { asc } from "drizzle-orm";
import { Effect } from "effect";

import { createApp } from "../../src/app";
import { DbService } from "../../src/db";
import { createDb, seedBootstrapWedding } from "../../src/db/setup";
import { pruneBeforeImages } from "../../src/services/checkpoint";
import { createR2Stub } from "../../src/services/r2-imports";
import { appRequest } from "../test-helpers";
import { roomyChangeLimiters } from "../test-helpers/change-routes";
import { makeOsnTestAuth } from "../test-helpers/osn-token";

const W = BOOTSTRAP_WEDDING_ID;
const CHANGES = `/api/organiser/weddings/${W}/changes`;

let auth: Awaited<ReturnType<typeof makeOsnTestAuth>>;
let headers: Record<string, string>;

beforeAll(async () => {
  auth = await makeOsnTestAuth();
  headers = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${await auth.sign("usr_dev_bootstrap_owner")}`,
  };
});

const eventsScope = JSON.stringify({ scope: "events" });

async function keptOf(oldestFirst: readonly string[]): Promise<number[]> {
  const db = createDb(":memory:");
  seedBootstrapWedding(db);
  for (const [i, summary] of oldestFirst.entries()) {
    db.insert(imports)
      .values({
        id: `imp-${i}`,
        weddingId: W,
        uploadedAt: i + 1,
        format: "csv",
        eventsR2Key: `imports/imp-${i}/events.csv`,
        guestsR2Key: `imports/imp-${i}/guests.csv`,
        summary,
        status: "applied",
        beforeEventsR2Key: `imports/imp-${i}/before/events.csv`,
        beforeGuestsR2Key: `imports/imp-${i}/before/guests.csv`,
      })
      .run();
  }
  await Effect.runPromise(
    pruneBeforeImages(W, undefined).pipe(Effect.provideService(DbService, db)),
  );
  return db
    .select()
    .from(imports)
    .orderBy(asc(imports.uploadedAt))
    .all()
    .flatMap((row, i) => (row.beforeEventsR2Key === null ? [] : [i]));
}

const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i);

describe("restore points: ten for the schedule, ten for everything else", () => {
  it("twelve event saves after a guest change drop the two oldest event saves only", async () => {
    const guestsScope = JSON.stringify({ scope: "guests" });
    expect(await keptOf([guestsScope, ...range(0, 12).map(() => eventsScope)])).toEqual([
      0,
      ...range(3, 13),
    ]);
  });

  it("twelve guest changes after an event save drop the two oldest guest changes only", async () => {
    const guestsScope = JSON.stringify({ scope: "guests" });
    expect(await keptOf([eventsScope, ...range(0, 12).map(() => guestsScope)])).toEqual([
      0,
      ...range(3, 13),
    ]);
  });

  it("counts a two-sheet change, an old row and an unreadable one with the guests'", async () => {
    const others = ["not json", "{}", JSON.stringify({ scope: "both" })];
    const guestsScope = JSON.stringify({ scope: "guests" });
    expect(await keptOf([...others, ...range(0, 8).map(() => guestsScope), eventsScope])).toEqual(
      range(1, 12),
    );
  });

  it("a guest list still reverts after eleven event saves, and the first of those does not", async () => {
    const db = createDb(":memory:");
    seedBootstrapWedding(db);
    const app = createApp(db, {
      r2: createR2Stub(),
      osnTestKey: auth.key,
      ...roomyChangeLimiters(),
    });
    const post = (op: string, body: object) =>
      appRequest(app, `${CHANGES}/${op}`, { method: "POST", headers, body: JSON.stringify(body) });
    const change = async (body: object) => {
      const preview = await post("preview", body);
      expect(preview.status).toBe(200);
      const { changeId } = (await preview.json()) as { changeId: string };
      expect((await post("apply", { changeId })).status).toBe(200);
      return changeId;
    };
    const schedule = (minute: number) => ({
      eventsCsv: [
        "Event Name,Start,Timezone",
        `Mehndi,2026-09-18T16:${minute},Australia/Sydney`,
      ].join("\n"),
    });
    await change(schedule(10));
    const list = await change({
      guestsCsv: [
        "Family ID,Family Name,Guest First Name,Guest Last Name,Mehndi",
        "1,Testfamily,Ada,Testfamily,yes",
      ].join("\n"),
    });
    const saves: string[] = [];
    for (const minute of range(20, 31)) {
      // eslint-disable-next-line no-await-in-loop -- each save prunes after the one before it
      saves.push(await change(schedule(minute)));
    }

    const res = await appRequest(app, `${CHANGES}/list`, { headers });
    const rows = ((await res.json()) as { imports: { id: string; revertable: boolean }[] }).imports;
    const revertable = new Set(rows.filter((row) => row.revertable).map((row) => row.id));
    expect(revertable).toEqual(new Set([list, ...saves.slice(1)]));

    expect(db.select().from(guests).all()).toHaveLength(1);
    expect((await post("revert", { changeId: list })).status).toBe(200);
    expect(db.select().from(guests).all()).toHaveLength(0);
  });
});
