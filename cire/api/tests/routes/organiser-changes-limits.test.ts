import { beforeAll, describe, expect, it } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, events, imports, weddingHosts } from "@cire/db";
import { Temporal } from "@shared/temporal";

import { createApp } from "../../src/app";
import { createDb, seedBootstrapWedding } from "../../src/db/setup";
import { createR2Stub } from "../../src/services/r2-imports";
import { TEST_CF_IP, TEST_ORIGIN } from "../test-helpers";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";

const CHANGES = `http://localhost/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/changes`;
const PER_MINUTE = 10;

const EVENTS_CSV = [
  "Event Name,Start,Timezone",
  "Kitchen Tea,2026-11-20T16:00,Australia/Sydney",
].join("\n");

let auth: OsnTestAuth;

beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

function build() {
  const db = createDb(":memory:");
  seedBootstrapWedding(db);
  const r2 = createR2Stub();
  const app = createApp(db, { r2, osnTestKey: auth.key });

  const seat = (role: "editor" | "viewer"): string => {
    const profile = `usr_${crypto.randomUUID()}`;
    db.insert(weddingHosts)
      .values({
        id: `whost_${crypto.randomUUID()}`,
        weddingId: BOOTSTRAP_WEDDING_ID,
        osnProfileId: profile,
        addedByOsnProfileId: "usr_dev_bootstrap_owner",
        role,
        createdAt: Temporal.Now.instant(),
      })
      .run();
    return profile;
  };

  const request = async (profile: string, op: string, body?: object) =>
    new Request(`${CHANGES}/${op}`, {
      method: body ? "POST" : "GET",
      headers: {
        "cf-connecting-ip": TEST_CF_IP,
        Origin: TEST_ORIGIN,
        "Content-Type": "application/json",
        Authorization: `Bearer ${await auth.sign(profile)}`,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  const send = async (profile: string, op: string, body?: object): Promise<Response> =>
    app.fetch(await request(profile, op, body));

  const statuses = async (profile: string, op: string, body: object, times: number) => {
    const seen: number[] = [];
    for (let i = 0; i < times; i += 1) {
      // oxlint-disable-next-line no-await-in-loop
      seen.push((await send(profile, op, body)).status);
    }
    return seen;
  };

  const refusedUnread = async (profile: string, op: string, body: object) => {
    const sent = await request(profile, op, body);
    const res = await app.fetch(sent);
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("60");
    expect(await res.json()).toEqual({ error: "Too many requests" });
    expect(sent.bodyUsed).toBe(false);
  };

  const preview = async (profile: string): Promise<string> => {
    const res = await send(profile, "preview", { eventsCsv: EVENTS_CSV });
    expect(res.status).toBe(200);
    return ((await res.json()) as { changeId: string }).changeId;
  };

  const rows = () => db.select({ id: imports.id, status: imports.status }).from(imports).all();
  return { db, r2, seat, send, statuses, refusedUnread, preview, rows };
}

const all = (status: number) => Array.from({ length: PER_MINUTE }, () => status);

describe("how many changes an organiser can make in a minute", () => {
  it("previews ten, and refuses the next with nothing stored", async () => {
    const { r2, seat, statuses, refusedUnread, rows } = build();
    const editor = seat("editor");
    const sheet = { eventsCsv: EVENTS_CSV };
    expect(await statuses(editor, "preview", sheet, PER_MINUTE)).toEqual(all(200));
    const files = r2._store.size;
    expect(files).toBeGreaterThan(0);

    await refusedUnread(editor, "preview", sheet);

    expect(rows()).toHaveLength(PER_MINUTE);
    expect(r2._store.size).toBe(files);
  });

  it("counts a preview that is refused for what it holds", async () => {
    const { seat, statuses, refusedUnread } = build();
    const editor = seat("editor");
    expect(await statuses(editor, "preview", {}, PER_MINUTE)).toEqual(all(400));
    await refusedUnread(editor, "preview", { eventsCsv: EVENTS_CSV });
  });

  it("counts each organiser of a wedding apart", async () => {
    const { seat, statuses, refusedUnread, preview } = build();
    const [spent, other] = [seat("editor"), seat("editor")];
    await statuses(spent, "preview", {}, PER_MINUTE);
    await refusedUnread(spent, "preview", {});
    await preview(other);
  });

  it("still tells an organiser the head and the history once every change is spent", async () => {
    const { seat, send, statuses, refusedUnread } = build();
    const editor = seat("editor");
    for (const op of ["preview", "apply", "revert"]) {
      // oxlint-disable-next-line no-await-in-loop
      await statuses(editor, op, {}, PER_MINUTE);
      // oxlint-disable-next-line no-await-in-loop
      await refusedUnread(editor, op, {});
    }
    for (let i = 0; i <= PER_MINUTE; i += 1) {
      // oxlint-disable-next-line no-await-in-loop
      expect((await send(editor, "head")).status).toBe(200);
    }
    expect((await send(editor, "list")).status).toBe(200);
  });

  it("applies ten, apart from the previews, and leaves the refused one to apply later", async () => {
    const { db, seat, statuses, refusedUnread, preview, rows } = build();
    const editor = seat("editor");
    const changeId = await preview(editor);
    await statuses(editor, "preview", {}, PER_MINUTE - 1);
    await refusedUnread(editor, "preview", {});
    expect(await statuses(editor, "apply", { changeId: "chg_none" }, PER_MINUTE)).toEqual(all(404));

    await refusedUnread(editor, "apply", { changeId });

    expect(rows()).toEqual([{ id: changeId, status: "preview" }]);
    expect(db.select().from(events).all()).toHaveLength(0);
  });

  it("reverts ten, apart from the applies, and leaves the refused one applied", async () => {
    const { db, seat, send, statuses, refusedUnread, preview, rows } = build();
    const editor = seat("editor");
    const changeId = await preview(editor);
    expect((await send(editor, "apply", { changeId })).status).toBe(200);
    await statuses(editor, "apply", {}, PER_MINUTE - 1);
    await refusedUnread(editor, "apply", {});
    expect(await statuses(editor, "revert", { changeId: "chg_none" }, PER_MINUTE)).toEqual(
      all(404),
    );

    await refusedUnread(editor, "revert", { changeId });

    expect(rows()).toEqual([{ id: changeId, status: "applied" }]);
    expect(db.select().from(events).all()).toHaveLength(1);
  });

  it("answers someone who may not edit the wedding with 403, however often they ask", async () => {
    const { seat, statuses } = build();
    const viewer = seat("viewer");
    expect(await statuses(viewer, "preview", {}, PER_MINUTE + 1)).toEqual([...all(403), 403]);
  });
});
