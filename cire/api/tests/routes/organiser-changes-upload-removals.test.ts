import { beforeAll, describe, expect, it } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, events, families, guests, sessions, weddings } from "@cire/db";
import { eq } from "drizzle-orm";
import { Effect } from "effect";

import { buildEventsTemplateCsv } from "../../../host/src/lib/import-templates";
import { createApp } from "../../src/app";
import { DbService } from "../../src/db";
import { createDb, seedBootstrapWedding } from "../../src/db/setup";
import { createR2Stub } from "../../src/services/r2-imports";
import { appRequest, beforeStatement, mintSession } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";

const CHANGES = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/changes`;
const EVENT_ROWS = [
  "Event Name,Start,Timezone",
  "Mehndi,2026-09-18T16:00,Australia/Sydney",
  "Reception,2026-09-20T16:00,Australia/Sydney",
] as const;
const GUEST_ROWS = [
  "Family ID,Family Name,Guest First Name,Guest Last Name,Mehndi,Reception",
  "1,Testfamily,Ada,Testfamily,yes,yes",
  "2,Sampleton,Bo,Sampleton,no,yes",
  "3,Rowe,Cy,Rowe,no,yes",
] as const;
const EVENTS_CSV = EVENT_ROWS.join("\n");
const GUESTS_CSV = GUEST_ROWS.join("\n");
const ONE_LEFT = GUEST_ROWS.slice(0, 2).join("\n");

interface Counts {
  events: number;
  households: number;
}

let auth: OsnTestAuth;
let bearer: string;

beforeAll(async () => {
  auth = await makeOsnTestAuth();
  bearer = await auth.sign("usr_dev_bootstrap_owner");
});

async function seeded() {
  const db = createDb(":memory:");
  seedBootstrapWedding(db);
  const app = createApp(db, { r2: createR2Stub(), osnTestKey: auth.key });
  const post = (op: string, body: object) =>
    appRequest(app, `${CHANGES}/${op}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${bearer}` },
      body: JSON.stringify(body),
    });
  const preview = async (body: object) => {
    const res = await post("preview", body);
    expect(res.status).toBe(200);
    return (await res.json()) as { changeId: string; clears: Counts | null };
  };
  const { changeId, clears } = await preview({ eventsCsv: EVENTS_CSV, guestsCsv: GUESTS_CSV });
  expect(clears).toBeNull();
  expect((await post("apply", { changeId })).status).toBe(200);
  const names = () =>
    db
      .select({ name: families.familyName })
      .from(families)
      .all()
      .map((f) => f.name)
      .toSorted();
  return { db, post, preview, names };
}

const ALL = ["Rowe", "Sampleton", "Testfamily"];

describe("an upload that deletes households", () => {
  it("applies only with the preview's count sent back", async () => {
    const { post, preview, names } = await seeded();
    const { changeId, clears } = await preview({ guestsCsv: ONE_LEFT });
    expect(clears).toEqual({ events: 0, households: 2 });

    const bare = await post("apply", { changeId });
    expect(bare.status).toBe(400);
    expect(await bare.json()).toEqual({
      error:
        "This upload deletes events or households. Reload the page, then confirm it from the preview.",
      reason: "unconfirmed_clear",
    });

    for (const confirmClears of [
      { events: 0, households: 1 },
      { events: 0, households: 3 },
      { events: 1, households: 2 },
      { events: 0, households: 0 },
    ]) {
      const wrong = await post("apply", { changeId, confirmClears });
      expect(wrong.status).toBe(409);
      expect(await wrong.json()).toEqual({ error: "State changed — re-preview" });
    }
    expect(names()).toEqual(ALL);

    expect((await post("apply", { changeId, confirmClears: clears })).status).toBe(200);
    expect(names()).toEqual(["Testfamily"]);
  });

  it("asks for one household, and for both sheets at once", async () => {
    const { preview } = await seeded();
    const one = { guestsCsv: GUEST_ROWS.slice(0, 3).join("\n") };
    expect((await preview(one)).clears).toEqual({ events: 0, households: 1 });
    expect((await preview({ ...one, eventsCsv: EVENTS_CSV })).clears).toEqual({
      events: 0,
      households: 1,
    });
  });

  it("counts a household added by hand only when the upload removes those too", async () => {
    const { db, preview } = await seeded();
    db.update(families).set({ source: "manual" }).where(eq(families.familyName, "Rowe")).run();
    expect((await preview({ guestsCsv: ONE_LEFT })).clears).toEqual({ events: 0, households: 1 });
    expect((await preview({ guestsCsv: ONE_LEFT, removeManual: true })).clears).toEqual({
      events: 0,
      households: 2,
    });
  });

  it("logs the refusal with the door it came through and no household's name", async () => {
    const { post, preview } = await seeded();
    const { changeId } = await preview({ guestsCsv: ONE_LEFT });
    const logs = await captureLogs(() => post("apply", { changeId }));
    expect(logs).toContain("change refused: clear not confirmed");
    expect(logs).toMatch(/changeKind\W+import/);
    expect(logs).not.toContain("Sampleton");
  });
});

describe("the sessions of guests an upload removes", () => {
  it("end with the guest, as do those with no member in the household they leave; the others stay", async () => {
    const { db, post, preview } = await seeded();
    const testfamily = db
      .select()
      .from(families)
      .where(eq(families.familyName, "Testfamily"))
      .get()!;
    const both = [...GUEST_ROWS, "1,Testfamily,Di,Testfamily,yes,yes"].join("\n");
    const added = await preview({ guestsCsv: both });
    expect((await post("apply", { changeId: added.changeId })).status).toBe(200);
    const idOf = (name: string) =>
      db.select().from(guests).where(eq(guests.firstName, name)).get()!.id;
    const [ada, di] = [idOf("Ada"), idOf("Di")];
    const elsewhere = db.select().from(families).where(eq(families.familyName, "Rowe")).get()!;
    const mint = (member: string | null, familyId = testfamily.id) =>
      Effect.runPromise(
        mintSession(familyId, 60, member).pipe(Effect.provideService(DbService, db)),
      );
    await mint(ada);
    await mint(di);
    await mint(null);
    await mint(null, elsewhere.id);

    const { changeId } = await preview({ guestsCsv: GUESTS_CSV });
    expect((await post("apply", { changeId })).status).toBe(200);
    expect(
      db
        .select()
        .from(sessions)
        .all()
        .map((s) => [s.familyId, s.memberGuestId])
        .toSorted((a, b) => Number(a[1] === null) - Number(b[1] === null)),
    ).toEqual([
      [testfamily.id, ada],
      [elsewhere.id, null],
    ]);
  });
});

describe("an upload that deletes events", () => {
  const ONE_EVENT = EVENT_ROWS.slice(0, 2).join("\n");

  it("applies only with the preview's count sent back", async () => {
    const { db, post, preview, names } = await seeded();
    const { changeId, clears } = await preview({ eventsCsv: ONE_EVENT });
    expect(clears).toEqual({ events: 1, households: 0 });

    const bare = await post("apply", { changeId });
    expect(bare.status).toBe(400);
    expect(await bare.json()).toEqual({
      error:
        "This upload deletes events or households. Reload the page, then confirm it from the preview.",
      reason: "unconfirmed_clear",
    });
    for (const confirmClears of [
      { events: 0, households: 0 },
      { events: 2, households: 0 },
      { events: 1, households: 1 },
    ]) {
      const wrong = await post("apply", { changeId, confirmClears });
      expect(wrong.status).toBe(409);
      expect(await wrong.json()).toEqual({ error: "State changed — re-preview" });
    }
    expect(db.select().from(events).all()).toHaveLength(2);

    expect((await post("apply", { changeId, confirmClears: clears })).status).toBe(200);
    expect(
      db
        .select()
        .from(events)
        .all()
        .map((e) => e.name),
    ).toEqual(["Mehndi"]);
    expect(names()).toEqual(ALL);
  });

  it("counts every event the unedited template leaves out", async () => {
    const { preview } = await seeded();
    const template = buildEventsTemplateCsv();
    expect((await preview({ eventsCsv: template })).clears).toEqual({ events: 1, households: 0 });
    const neither = template.replace("\r\nReception,", "\r\nParty,");
    expect((await preview({ eventsCsv: neither })).clears).toEqual({ events: 2, households: 0 });
  });

  it("counts events and households together when both sheets delete some", async () => {
    const { db, post, preview, names } = await seeded();
    const { changeId, clears } = await preview({
      eventsCsv: ONE_EVENT,
      guestsCsv: [
        "Family ID,Family Name,Guest First Name,Guest Last Name,Mehndi",
        "1,Testfamily,Ada,Testfamily,yes",
      ].join("\n"),
    });
    expect(clears).toEqual({ events: 1, households: 2 });
    for (const confirmClears of [
      { events: 1, households: 0 },
      { events: 0, households: 2 },
    ]) {
      expect((await post("apply", { changeId, confirmClears })).status).toBe(409);
    }
    expect((await post("apply", { changeId, confirmClears: clears })).status).toBe(200);
    expect(db.select().from(events).all()).toHaveLength(1);
    expect(names()).toEqual(["Testfamily"]);
  });

  it("asks nothing when the sheet adds an event and changes another", async () => {
    const { db, post, preview } = await seeded();
    const { changeId, clears } = await preview({
      eventsCsv: [
        ...EVENT_ROWS.slice(0, 2),
        "Reception,2026-09-20T18:00,Australia/Sydney",
        "Brunch,2026-09-21T10:00,Australia/Sydney",
      ].join("\n"),
    });
    expect(clears).toBeNull();
    expect((await post("apply", { changeId })).status).toBe(200);
    expect(db.select().from(events).all()).toHaveLength(3);
  });
});

describe("the log of an upload refused for its deletions", () => {
  it.each([
    ["events", { eventsCsv: EVENT_ROWS.slice(0, 2).join("\n") }, true, false],
    ["households", { guestsCsv: ONE_LEFT }, false, true],
  ])("says whether it deletes events or households: %s", async (_, body, deletes, drops) => {
    const { post, preview } = await seeded();
    const { changeId } = await preview(body);
    const logs = await captureLogs(() => post("apply", { changeId }));
    expect(logs).toMatch(new RegExp(`clearsEvents\\W+${deletes}`));
    expect(logs).toMatch(new RegExp(`clearsHouseholds\\W+${drops}`));
  });
});

describe("an upload applied as another change lands", () => {
  const ONE_EVENT = EVENT_ROWS.slice(0, 2).join("\n");

  it.each([
    ["showed nothing to confirm", EVENTS_CSV, null],
    ["showed counts", ONE_EVENT, { events: 1, households: 0 }],
  ])("is told the wedding moved when its preview %s", async (_, eventsCsv, counts) => {
    const { db, post, preview } = await seeded();
    const { changeId, clears } = await preview({ eventsCsv });
    expect(clears).toEqual(counts);
    beforeStatement(db, / from "events" /, () => {
      const existing = db.select().from(events).where(eq(events.name, "Reception")).get()!;
      db.insert(events)
        .values({ ...existing, id: "evt_theirs", slug: "sangeet", name: "Sangeet" })
        .run();
      const { rev } = db.select({ rev: weddings.changeRev }).from(weddings).get()!;
      db.update(weddings)
        .set({ changeRev: rev + 1 })
        .run();
    });

    const res = await post("apply", { changeId, ...(clears && { confirmClears: clears }) });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: "State changed — re-preview",
      reason: "head_moved",
      baseRevision: "1",
      currentRevision: "2",
    });
    expect(db.select().from(events).all()).toHaveLength(3);
  });
});

describe("the invitations a preview counts", () => {
  const invitations = async (body: object) => {
    const { preview } = await seeded();
    const { invitationRemoves, plan } = (await preview(body)) as unknown as {
      invitationRemoves: number;
      plan: { eventLinkRemoves: unknown[] };
    };
    return [invitationRemoves, plan.eventLinkRemoves.length];
  };

  it("are those of a deleted event, a deleted household and a removed guest", async () => {
    expect(await invitations({ eventsCsv: EVENT_ROWS.slice(0, 2).join("\n") })).toEqual([3, 0]);
    expect(await invitations({ guestsCsv: ONE_LEFT })).toEqual([2, 0]);
  });

  it("count one invitation once when its event and its guest both go", async () => {
    expect(
      await invitations({
        eventsCsv: EVENT_ROWS.slice(0, 2).join("\n"),
        guestsCsv: [
          "Family ID,Family Name,Guest First Name,Guest Last Name,Mehndi",
          "1,Testfamily,Ada,Testfamily,yes",
        ].join("\n"),
      }),
    ).toEqual([3, 0]);
  });

  it("leave out one a kept guest loses, which the plan already lists", async () => {
    const uninvited = GUESTS_CSV.replace("Ada,Testfamily,yes,yes", "Ada,Testfamily,yes,no");
    expect(await invitations({ guestsCsv: uninvited })).toEqual([0, 1]);
  });
});

describe("an upload that deletes no household", () => {
  it("applies without being asked", async () => {
    const { post, preview, names } = await seeded();
    const { changeId, clears } = await preview({ guestsCsv: GUESTS_CSV });
    expect(clears).toBeNull();
    expect((await post("apply", { changeId })).status).toBe(200);
    expect(names()).toEqual(ALL);
  });

  it("refuses counts that name a deletion the plan does not hold", async () => {
    const { post, preview } = await seeded();
    const { changeId } = await preview({ guestsCsv: GUESTS_CSV });
    const wrong = await post("apply", { changeId, confirmClears: { events: 0, households: 1 } });
    expect(wrong.status).toBe(409);
    const none = await post("apply", { changeId, confirmClears: { events: 0, households: 0 } });
    expect(none.status).toBe(200);
  });
});

describe("an editor save that keeps households", () => {
  it("applies whatever counts it sends, and deletes the ones it leaves out", async () => {
    const { db, post, preview, names } = await seeded();
    const kept = db.select().from(families).where(eq(families.familyName, "Rowe")).get()!;
    const { changeId, clears } = await preview({
      desiredState: {
        events: [],
        families: [{ id: kept.id, familyName: "Rowe", publicId: kept.publicId, guests: [] }],
      },
      scope: "guests",
      removeManual: true,
      baseRevision: "1",
    });
    expect(clears).toBeNull();
    const res = await post("apply", { changeId, confirmClears: { events: 4, households: 9 } });
    expect(res.status).toBe(200);
    expect(names()).toEqual(["Rowe"]);
  });
});
