import { afterEach, beforeAll, describe, expect, it, setSystemTime } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, events, imports, weddingHosts, weddings } from "@cire/db";
import { Temporal } from "@shared/temporal";

import { createApp } from "../../src/app";
import { createDb, seedBootstrapWedding } from "../../src/db/setup";
import { createR2Stub } from "../../src/services/r2-imports";
import { TEST_CF_IP, TEST_ORIGIN } from "../test-helpers";
import { seedOrganiserSession } from "../test-helpers/organiser-session";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";

const SECOND_WEDDING_ID = "wed_second";
const SECOND_CF_IP = "203.0.113.77";
const PER_MINUTE = 10;
const LIMITED = ["preview", "apply", "revert"] as const;

const EVENTS_CSV = [
  "Event Name,Start,Timezone",
  "Kitchen Tea,2026-11-20T16:00,Australia/Sydney",
].join("\n");

let auth: OsnTestAuth;

beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

afterEach(() => {
  setSystemTime();
});

interface Sent {
  weddingId?: string;
  address?: string;
  credential?: Record<string, string>;
}

function build() {
  const db = createDb(":memory:");
  seedBootstrapWedding(db);
  const r2 = createR2Stub();
  const app = createApp(db, { r2, osnTestKey: auth.key });

  const seat = (
    role: "editor" | "viewer",
    weddingId = BOOTSTRAP_WEDDING_ID,
    profile = `usr_${crypto.randomUUID()}`,
  ): string => {
    db.insert(weddingHosts)
      .values({
        id: `whost_${crypto.randomUUID()}`,
        weddingId,
        osnProfileId: profile,
        addedByOsnProfileId: "usr_dev_bootstrap_owner",
        role,
        createdAt: Temporal.Now.instant(),
      })
      .run();
    return profile;
  };

  const request = async (
    profile: string,
    op: string,
    body?: object,
    { weddingId = BOOTSTRAP_WEDDING_ID, address = TEST_CF_IP, credential }: Sent = {},
  ) =>
    new Request(`http://localhost/api/organiser/weddings/${weddingId}/changes/${op}`, {
      method: body ? "POST" : "GET",
      headers: {
        "cf-connecting-ip": address,
        Origin: TEST_ORIGIN,
        "Content-Type": "application/json",
        ...(credential ?? { Authorization: `Bearer ${await auth.sign(profile)}` }),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  const send = async (profile: string, op: string, body?: object, sent?: Sent): Promise<Response> =>
    app.fetch(await request(profile, op, body, sent));

  const statuses = async (
    profile: string,
    op: string,
    body: object,
    times: number,
    sent?: Sent,
  ) => {
    const seen: number[] = [];
    for (let i = 0; i < times; i += 1) {
      // oxlint-disable-next-line no-await-in-loop
      seen.push((await send(profile, op, body, sent)).status);
    }
    return seen;
  };

  const refusedUnread = async (profile: string, op: string, body: object, how?: Sent) => {
    const sent = await request(profile, op, body, how);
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

const all = (status: number, times = PER_MINUTE) => Array.from({ length: times }, () => status);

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
    for (const op of LIMITED) {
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

  it.each(LIMITED)(
    "counts ten of %s until the minute is over, and then admits more",
    async (op) => {
      const { seat, send, statuses, refusedUnread } = build();
      const editor = seat("editor");
      const began = Temporal.Now.instant().epochMilliseconds;
      setSystemTime(began);
      expect(await statuses(editor, op, {}, PER_MINUTE)).toEqual(all(400));

      setSystemTime(began + 59_000);
      await refusedUnread(editor, op, {});

      setSystemTime(began + 60_001);
      expect((await send(editor, op, {})).status).toBe(400);
    },
  );

  it("counts an organiser's previews together from any address and for any wedding", async () => {
    const { db, seat, statuses, refusedUnread } = build();
    const now = Temporal.Now.instant();
    db.insert(weddings)
      .values({
        id: SECOND_WEDDING_ID,
        slug: "second",
        displayName: "Second",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    const editor = seat("editor");
    seat("editor", SECOND_WEDDING_ID, editor);
    expect(await statuses(editor, "preview", {}, PER_MINUTE)).toEqual(all(400));

    await refusedUnread(editor, "preview", {}, { address: SECOND_CF_IP });
    await refusedUnread(editor, "preview", {}, { weddingId: SECOND_WEDDING_ID });
  });

  it("counts an organiser signed in by cookie, with what they send by token", async () => {
    const { db, seat, statuses, refusedUnread } = build();
    const editor = seat("editor");
    const cookie = `cire_org_session=${await seedOrganiserSession(db, editor)}`;
    const signedIn = { credential: { cookie } };
    expect(await statuses(editor, "preview", {}, PER_MINUTE, signedIn)).toEqual(all(400));

    await refusedUnread(editor, "preview", {}, signedIn);
    await refusedUnread(editor, "preview", {});
  });

  it("answers a cookie that names no live session with 401, however often it is sent", async () => {
    const { seat, statuses } = build();
    const dead = { credential: { cookie: "cire_org_session=not-a-live-session-token" } };
    expect(await statuses(seat("editor"), "preview", {}, PER_MINUTE + 1, dead)).toEqual(
      all(401, PER_MINUTE + 1),
    );
  });

  it.each(LIMITED)(
    "answers someone who may not edit the wedding with 403 to %s, however often they ask",
    async (op) => {
      const { seat, statuses } = build();
      expect(await statuses(seat("viewer"), op, {}, PER_MINUTE + 1)).toEqual(
        all(403, PER_MINUTE + 1),
      );
    },
  );
});
