import { beforeAll, describe, expect, it } from "bun:test";

import { taskAssignees, tasks, weddingHosts } from "@cire/db";
import { createRateLimiter } from "@shared/rate-limit";
import { eq } from "drizzle-orm";

import { createApp } from "../../src/app";
import { createDb } from "../../src/db/setup";
import { CIRE_METRICS } from "../../src/metrics";
import type { OsnProfileDisplay } from "../../src/services/osn-bridge";
import { appRequest, failStatements, setTier } from "../test-helpers";
import { instantOf } from "../test-helpers/instant";
import { counterValue } from "../test-helpers/metrics-harness";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";
import { insertWedding } from "../test-helpers/wedding";

const WED = "wed_rsm";
const OTHER = "wed_rsm_other";
const API = `/api/organiser/weddings/${WED}`;

const PEOPLE = {
  owner: "usr_rsm_owner",
  helper: "usr_rsm_helper",
  ann: "usr_rsm_ann",
  ben: "usr_rsm_ben",
  cy: "usr_rsm_cy",
  foreign: "usr_rsm_foreign",
} as const;
type Person = keyof typeof PEOPLE;
const seatOf = (person: Person) => `whost_rsm_${person}`;
const mention = (person: Person) => `@[${seatOf(person)}]`;

let auth: OsnTestAuth;
beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

function build() {
  const db = createDb(":memory:");
  const now = new Date();
  insertWedding(db, { id: WED, slug: "rsm", displayName: "RSM", tier: "gold" });
  insertWedding(db, { id: OTHER, slug: "rsm-other", displayName: "Other" });
  const seat = (person: Person, role: "owner" | "editor" | "helper", weddingId = WED) =>
    db
      .insert(weddingHosts)
      .values({
        id: seatOf(person),
        weddingId,
        osnProfileId: PEOPLE[person],
        addedByOsnProfileId: PEOPLE.owner,
        role,
        createdAt: now,
      })
      .run();
  seat("owner", "owner");
  seat("helper", "helper");
  seat("ann", "editor");
  seat("ben", "editor");
  seat("cy", "editor");
  seat("foreign", "owner", OTHER);
  setTier(db, WED, "gold");
  const task = (id: string, bucket: string, notes: string | null) =>
    db
      .insert(tasks)
      .values({
        id,
        weddingId: WED,
        title: `Title ${id}`,
        notes,
        timeframeBucket: bucket,
        sortOrder: 0,
        createdAt: instantOf(now),
      })
      .run();
  const hold = (taskId: string, person: Person) =>
    db
      .insert(taskAssignees)
      .values({ taskId, hostId: seatOf(person), weddingId: WED, assignedAt: instantOf(now) })
      .run();
  return { db, task, hold };
}

const display = (id: string): OsnProfileDisplay => ({
  handle: id.replace("usr_", ""),
  displayName: `${id} name`,
  avatarUrl: `https://photos.example/${id}.png`,
});

type Resolver = (ids: readonly string[]) => Promise<Map<string, OsnProfileDisplay>>;
const everyone: Resolver = async (ids) => new Map(ids.map((id) => [id, display(id)]));

async function call(
  db: ReturnType<typeof build>["db"],
  who: Person,
  path: string,
  options: { resolver?: Resolver; notes?: string } = {},
) {
  const app = createApp(db, {
    osnTestKey: auth.key,
    runSheetReadLimiter: createRateLimiter({ maxRequests: 1_000, windowMs: 60_000 }),
    resolveOsnProfileDisplays: options.resolver ?? everyone,
  });
  const headers: Record<string, string> = {
    Authorization: `Bearer ${await auth.sign(PEOPLE[who])}`,
  };
  if (options.notes === undefined) return appRequest(app, `${API}${path}`, { headers });
  return appRequest(app, `${API}${path}`, {
    method: "PATCH",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ notes: options.notes }),
  });
}

interface Sheet {
  items: { id: string; notes?: string }[];
  people: ({ hostId: string } & Record<string, unknown>)[];
}

async function sheetOf(res: Response) {
  expect(res.status).toBe(200);
  const raw = await res.text();
  return { raw, sheet: JSON.parse(raw) as Sheet };
}

const read = async (db: ReturnType<typeof build>["db"], who: Person, resolver?: Resolver) =>
  sheetOf(await call(db, who, "/run-sheet", { resolver }));

describe("GET /run-sheet: people mentioned in a task's notes", () => {
  it("names someone mentioned in a helper's own task who does not hold it, with no photo", async () => {
    const { db, task, hold } = build();
    task("keys", "day_of", `Get the keys from ${mention("ann")}`);
    hold("keys", "helper");
    const { sheet } = await read(db, "helper");
    expect(sheet.items.map((i) => i.notes)).toEqual([`Get the keys from ${mention("ann")}`]);
    expect(sheet.people).toEqual([
      {
        hostId: seatOf("helper"),
        handle: "rsm_helper",
        displayName: "usr_rsm_helper name",
        avatarUrl: "https://photos.example/usr_rsm_helper.png",
      },
      { hostId: seatOf("ann"), handle: "rsm_ann", displayName: "usr_rsm_ann name" },
    ]);
  });

  it("sends no photo for someone only mentioned, whoever reads", async () => {
    const { db, task } = build();
    task("keys", "day_of", mention("ann"));
    const { sheet } = await read(db, "owner");
    expect(sheet.people).toEqual([
      { hostId: seatOf("ann"), handle: "rsm_ann", displayName: "usr_rsm_ann name" },
    ]);
  });

  it("lists someone who both holds a task and is mentioned once, with their photo", async () => {
    const { db, task, hold } = build();
    task("keys", "day_of", `${mention("helper")} and ${mention("helper")}`);
    hold("keys", "helper");
    const { sheet } = await read(db, "helper");
    expect(sheet.people).toHaveLength(1);
    expect(sheet.people[0]).toMatchObject({
      hostId: seatOf("helper"),
      avatarUrl: "https://photos.example/usr_rsm_helper.png",
    });
  });

  it("gives a helper nothing of a task they do not hold, even one that mentions them", async () => {
    const { db, task, hold } = build();
    task("keys", "day_of", null);
    hold("keys", "helper");
    task("secret", "day_of", `${mention("helper")} must not see ${mention("ben")}`);
    const asked: string[] = [];
    const { raw, sheet } = await read(db, "helper", async (ids) => {
      asked.push(...ids);
      return everyone(ids);
    });
    expect(sheet.items.map((i) => i.id)).toEqual(["keys"]);
    for (const secret of ["secret", seatOf("ben"), "rsm_ben"]) expect(raw).not.toContain(secret);
    expect(asked).toEqual([PEOPLE.helper]);
  });

  it("leaves out people mentioned only in a held task that is not on the run sheet", async () => {
    const { db, task, hold } = build();
    task("keys", "day_of", null);
    task("later", "1m", mention("cy"));
    hold("keys", "helper");
    hold("later", "helper");
    const { raw } = await read(db, "helper");
    expect(raw).not.toContain("cy");
  });

  it("names nobody for a seat of another wedding, or one that has gone", async () => {
    const { db, task, hold } = build();
    task("keys", "day_of", `${mention("foreign")} ${mention("ann")}`);
    hold("keys", "helper");
    db.delete(weddingHosts)
      .where(eq(weddingHosts.id, seatOf("ann")))
      .run();
    for (const who of ["helper", "owner"] as const) {
      const { raw, sheet } = await read(db, who);
      expect(sheet.people.map((p) => p.hostId)).toEqual([seatOf("helper")]);
      expect(raw).not.toContain("rsm_ann name");
      expect(raw).not.toContain("rsm_foreign name");
    }
  });

  it("shows a new name after a rename, from the same stored notes", async () => {
    const { db, task, hold } = build();
    task("keys", "day_of", mention("ann"));
    hold("keys", "helper");
    const { sheet } = await read(
      db,
      "helper",
      async (ids) => new Map(ids.map((id) => [id, { ...display(id), handle: "renamed" }])),
    );
    expect(sheet.people.find((p) => p.hostId === seatOf("ann"))?.handle).toBe("renamed");
    expect(sheet.items[0]?.notes).toBe(mention("ann"));
  });

  it("gives no name for a placeholder handle, to a holder or someone mentioned", async () => {
    const { db, task, hold } = build();
    task("keys", "day_of", mention("ann"));
    hold("keys", "helper");
    const { raw, sheet } = await read(
      db,
      "helper",
      async (ids) =>
        new Map(
          ids.map((id) => [id, { handle: "deleted_0a1b2c", displayName: null, avatarUrl: null }]),
        ),
    );
    expect(sheet.people).toEqual([{ hostId: seatOf("helper") }, { hostId: seatOf("ann") }]);
    expect(raw).not.toContain("deleted_");
  });

  it("still answers when no name can be looked up", async () => {
    const { db, task, hold } = build();
    task("keys", "day_of", mention("ann"));
    hold("keys", "helper");
    const { sheet } = await read(db, "helper", () => Promise.reject(new Error("arc down")));
    expect(sheet.people).toEqual([{ hostId: seatOf("helper") }, { hostId: seatOf("ann") }]);
  });
});

describe("GET /tasks.csv: people mentioned in a task's notes", () => {
  it("prints the mentioned person's name, looked up by the route, and no seat id", async () => {
    const { db, task } = build();
    task("keys", "day_of", `Ask ${mention("ann")}, not ${mention("foreign")}`);
    const res = await call(db, "owner", "/tasks.csv");
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain("Ask usr_rsm_ann name, not a co-host");
    expect(text).not.toContain("whost_");
  });
});

describe("PATCH /tasks/:taskId: notes with a mention", () => {
  it("stores the notes byte for byte, a seat it does not know included", async () => {
    const { db, task } = build();
    task("keys", "day_of", null);
    const notes = `Ask ${mention("ann")},\r\nnot ${mention("foreign")} or @[front]`;
    const res = await call(db, "ann", "/tasks/keys", { notes });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { task: { notes: string } }).task.notes).toBe(notes);
    expect(db.select().from(tasks).where(eq(tasks.id, "keys")).get()?.notes).toBe(notes);
  });

  it("counts a notes write by whether it mentions anyone, and by how it ended", async () => {
    const { db, task } = build();
    task("keys", "day_of", null);
    const count = (mentions: string, result: string) =>
      counterValue(CIRE_METRICS.taskNotesChanged, { mentions, result });
    const cases = [
      ["keys", mention("ann"), "some", "ok"],
      ["keys", "plain", "none", "ok"],
      ["gone", "plain", "none", "task_not_found"],
    ] as const;
    for (const [id, notes, mentions, result] of cases) {
      const before = await count(mentions, result);
      await call(db, "ann", `/tasks/${id}`, { notes });
      expect(await count(mentions, result), `${mentions} ${result}`).toBe(before + 1);
    }
  });

  it("answers 500, counts the failure and keeps the notes when the database fails the write", async () => {
    const { db, task } = build();
    task("keys", "day_of", "as before");
    const count = () =>
      counterValue(CIRE_METRICS.taskNotesChanged, { mentions: "some", result: "error" });
    const before = await count();
    const failure = failStatements(db, (text) => text.startsWith('update "tasks"'));
    const res = await call(db, "ann", "/tasks/keys", { notes: mention("ann") });
    failure.restore();
    expect(res.status).toBe(500);
    expect(await count()).toBe(before + 1);
    expect(db.select().from(tasks).where(eq(tasks.id, "keys")).get()?.notes).toBe("as before");
  });
});
