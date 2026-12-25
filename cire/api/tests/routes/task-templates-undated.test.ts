import { afterAll, beforeAll, describe, expect, it, setSystemTime } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, events, taskTemplateDismissals } from "@cire/db";
import { createRateLimiter } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";

import { createApp } from "../../src/app";
import { createDb, seedDb } from "../../src/db/setup";
import { appRequest, jsonBody, setTier } from "../test-helpers";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";

const OWNER = "usr_dev_bootstrap_owner";
const BASE = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}`;
const STARTER = `${BASE}/tasks/templates/starter`;

interface Task {
  id: string;
  dueAt: string | null;
  dueSource: "manual" | "template";
  timeframeBucket: string;
  templateItem: string | null;
}

let auth: OsnTestAuth;
beforeAll(async () => {
  setSystemTime(Temporal.Instant.from("2025-06-01T00:00:00Z").epochMilliseconds);
  auth = await makeOsnTestAuth();
});
afterAll(() => {
  setSystemTime();
});

async function build() {
  const db = createDb(":memory:");
  seedDb(db);
  setTier(db, BOOTSTRAP_WEDDING_ID, "gold");
  db.delete(events).where(eq(events.weddingId, BOOTSTRAP_WEDDING_ID)).run();
  const app = createApp(db, {
    osnTestKey: auth.key,
    taskWriteLimiter: createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 }),
  });
  const send = async (method: string, path: string, body?: unknown) =>
    appRequest(app, path, {
      method,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${await auth.sign(OWNER)}`,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const ok = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const res = await send(method, path, body);
    expect(res.status).toBe(200);
    return (await res.json()) as T;
  };
  const setMonth = (weddingMonth: string | null) => ok("PUT", `${BASE}/settings`, { weddingMonth });
  const list = async () => (await ok<{ tasks: Task[] }>("GET", `${BASE}/tasks`)).tasks;
  await setMonth("2027-03");
  return { db, send, ok, setMonth, list };
}

const seeded = (rows: readonly Task[], key: string): Task => {
  const row = rows.find((t) => t.templateItem === key);
  if (!row) throw new Error(`no task seeded from ${key}`);
  return row;
};

describe("adding a starter task with no due date", () => {
  it("leaves only the named items undated, and in their own bucket", async () => {
    const { ok } = await build();
    const { added, tasks } = await ok<{ added: number; tasks: Task[] }>("POST", STARTER, {
      items: ["agree-budget", "send-invitations"],
      undated: ["book-venues"],
    });
    expect(added).toBe(3);
    expect(seeded(tasks, "book-venues")).toMatchObject({
      dueAt: null,
      dueSource: "manual",
      timeframeBucket: "12m",
    });
    for (const [key, dueAt] of [
      ["agree-budget", "2026-03-01"],
      ["send-invitations", "2026-12-01"],
    ] as const) {
      expect(seeded(tasks, key)).toMatchObject({ dueAt, dueSource: "template" });
    }
  });

  it("gives it no date when the month moves nearer, further away or goes, nor when it is reopened", async () => {
    const { ok, setMonth, list } = await build();
    const { tasks } = await ok<{ tasks: Task[] }>("POST", STARTER, {
      items: ["send-invitations"],
      undated: ["book-venues"],
    });
    const { id } = seeded(tasks, "book-venues");
    for (const [month, invitationsDue] of [
      ["2027-01", "2026-10-03"],
      ["2029-06", "2029-03-03"],
      [null, null],
    ] as const) {
      await setMonth(month);
      const rows = await list();
      expect(seeded(rows, "send-invitations").dueAt).toBe(invitationsDue);
      expect(seeded(rows, "book-venues").dueAt).toBeNull();
    }
    await ok("PATCH", `${BASE}/tasks/${id}`, { status: "done" });
    await setMonth("2027-02");
    const { task } = await ok<{ task: Task }>("PATCH", `${BASE}/tasks/${id}`, { status: "open" });
    expect(task.dueAt).toBeNull();
  });

  it("brings back an item the couple removed, undated, and forgets the removal", async () => {
    const { db, ok } = await build();
    const { tasks } = await ok<{ tasks: Task[] }>("POST", STARTER, { items: ["book-venues"] });
    await ok("DELETE", `${BASE}/tasks/${seeded(tasks, "book-venues").id}`);
    const back = await ok<{ added: number; tasks: Task[] }>("POST", STARTER, {
      items: [],
      undated: ["book-venues"],
    });
    expect(back.added).toBe(1);
    expect(seeded(back.tasks, "book-venues").dueAt).toBeNull();
    expect(db.select().from(taskTemplateDismissals).all()).toEqual([]);
  });

  it("adds an item named in both lists once, with no due date", async () => {
    const { ok } = await build();
    const { added, tasks } = await ok<{ added: number; tasks: Task[] }>("POST", STARTER, {
      items: ["book-venues"],
      undated: ["book-venues"],
    });
    expect(added).toBe(1);
    expect(tasks).toHaveLength(1);
    expect(seeded(tasks, "book-venues")).toMatchObject({ dueAt: null, dueSource: "manual" });
  });

  it("refuses an undated item the template does not have, and a malformed list, and adds nothing", async () => {
    const { send, list } = await build();
    const items = ["send-invitations"];
    for (const undated of [
      ["not-an-item"],
      ["book-venues", "not-an-item"],
      "send-invitations",
      null,
      [42],
      [""],
      ["a".repeat(65)],
      Array.from({ length: 101 }, () => "send-invitations"),
    ]) {
      const res = await send("POST", STARTER, { items, undated });
      expect(res.status, JSON.stringify(undated)).toBe(400);
      expect(await jsonBody(res)).toEqual({ error: "Missing or invalid fields" });
    }
    expect(await list()).toEqual([]);
  });
});
