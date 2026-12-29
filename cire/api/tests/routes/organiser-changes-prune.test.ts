import { beforeAll, describe, expect, it } from "bun:test";

import { imports } from "@cire/db";
import { isNotNull } from "drizzle-orm";

import { BEFORE_IMAGE_RETENTION } from "../../src/services/checkpoint";
import { failStatements } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { changeRoutes } from "../test-helpers/change-routes";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";

let auth: OsnTestAuth;

beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

const EVENTS_SHEET = [
  "Event Name,Start,Timezone,Address",
  "Mehndi,2026-09-18T16:00,Australia/Sydney,1 Sample Street",
].join("\n");
const GUESTS_SHEET = [
  "Family ID,Family Name,Guest First Name,Guest Last Name,Mehndi",
  "1,Testfamily,Ada,Testfamily,yes",
].join("\n");
const UPLOAD = { eventsCsv: EVENTS_SHEET, guestsCsv: GUESTS_SHEET };

type Wedding = ReturnType<typeof changeRoutes>;

const move = (address: string) => (wire: { name: string }[]) =>
  wire.map((event) => Object.assign(event, { address }));

async function saved(wedding: Wedding, count: number, from = 0): Promise<string[]> {
  const ids: string[] = [];
  for (let i = from; i < from + count; i += 1) {
    // eslint-disable-next-line no-await-in-loop -- each save is made at the head the last one left
    ids.push(await wedding.saveEvents(move(`${i} Banksia Lane`)));
  }
  return ids;
}

const kept = ({ db }: Wedding) =>
  db.select().from(imports).where(isNotNull(imports.beforeEventsR2Key)).all().length;

const failingPrune = (sql: string) => /^update "imports" set/i.test(sql) && /json_each/i.test(sql);

describe("restore points count the changes that can be reverted", () => {
  it("a reverted change takes none of the ten, and its own is dropped", async () => {
    const wedding = changeRoutes(auth);
    await wedding.apply(UPLOAD);
    const ids = await saved(wedding, BEFORE_IMAGE_RETENTION);
    const undone = ids.at(-1)!;
    expect((await wedding.post("revert", { changeId: undone })).status).toBe(200);
    ids.push(...(await saved(wedding, 1, 50)));

    const open = (await wedding.history()).filter(({ revertable }) => revertable);
    const applied = ids.filter((id) => id !== undone);
    expect(applied).toHaveLength(BEFORE_IMAGE_RETENTION);
    expect(open.map(({ id }) => id)).toEqual(expect.arrayContaining(applied));
    expect(wedding.r2._store.has(`imports/${undone}/before/events.csv`)).toBe(false);
    expect(wedding.r2._store.has(`imports/${undone}/before/guests.csv`)).toBe(false);
  });
});

describe("dropping old restore points after an apply", () => {
  it("runs after the answer where the request has an execution context", async () => {
    const work: Promise<unknown>[] = [];
    const wedding = changeRoutes(auth, (promise) => work.push(promise));
    await wedding.apply(UPLOAD);
    await saved(wedding, BEFORE_IMAGE_RETENTION);
    await Promise.all(work.splice(0));
    const before = kept(wedding);

    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const drop = wedding.r2.delete;
    const dropped: (string | string[])[] = [];
    wedding.r2.delete = async (key) => {
      await gate;
      dropped.push(key);
      return drop(key);
    };
    await saved(wedding, 1, 50);
    expect({ dropped, kept: kept(wedding) }).toEqual({ dropped: [], kept: before + 1 });

    release();
    await Promise.all(work);
    expect(dropped.length).toBeGreaterThan(0);
    expect(kept(wedding)).toBe(before);
  });

  it("is done by the time the answer comes where there is none", async () => {
    const wedding = changeRoutes(auth);
    await wedding.apply(UPLOAD);
    await saved(wedding, BEFORE_IMAGE_RETENTION + 2);
    expect(kept(wedding)).toBe(BEFORE_IMAGE_RETENTION + 1);
  });

  it.each([
    ["after the answer", true],
    ["before the answer", false],
  ] as const)("a failure %s is logged and leaves the change applied", async (_, withContext) => {
    const work: Promise<unknown>[] = [];
    const wedding = changeRoutes(
      auth,
      withContext ? (promise) => void work.push(promise) : undefined,
    );
    await wedding.apply(UPLOAD);
    await saved(wedding, BEFORE_IMAGE_RETENTION);
    await Promise.all(work.splice(0));

    const broken = failStatements(wedding.db, failingPrune);
    const logs = await captureLogs(async () => {
      await saved(wedding, 1, 50);
      const settled = await Promise.allSettled(work.splice(0));
      expect(settled.every(({ status }) => status === "fulfilled")).toBe(true);
    });
    expect(broken.failed()).toBe(1);
    expect(logs).toContain("before-image prune failed");
    broken.restore();
    expect((await wedding.history())[0]).toMatchObject({ status: "applied", revertable: true });

    await saved(wedding, 1, 60);
    await Promise.all(work);
    expect(kept(wedding)).toBe(BEFORE_IMAGE_RETENTION + 1);
  });
});
