import { beforeAll, describe, expect, it } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  events,
  families,
  guestEvents,
  guests,
  imports,
  weddings,
} from "@cire/db";
import { Temporal } from "@shared/temporal";
import { asc, eq, sql } from "drizzle-orm";

import { createApp } from "../../src/app";
import { createDb, seedBootstrapWedding } from "../../src/db/setup";
import { serialiseCsv } from "../../src/lib/csv";
import type { RowAnswer } from "../../src/schemas/import";
import { createR2Stub } from "../../src/services/r2-imports";
import type { WithJoyReport } from "../../src/services/upload-match";
import { appRequest, beforeStatement, recordStatements } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { roomyChangeLimiters } from "../test-helpers/change-routes";
import { makeOsnTestAuth, type OsnTestAuth } from "../test-helpers/osn-token";

const CHANGES = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/changes`;
const EVENTS_CSV = [
  "Event Name,Start,Timezone",
  "Ceremony,2027-01-01T10:00,Australia/Sydney",
  "Rehearsal,2026-12-31T10:00,Australia/Sydney",
].join("\n");

let auth: OsnTestAuth;
let bearer: string;

beforeAll(async () => {
  auth = await makeOsnTestAuth();
  bearer = await auth.sign("usr_dev_bootstrap_owner");
});

interface Preview {
  readonly changeId: string;
  readonly clears: { readonly events: number; readonly households: number } | null;
  readonly plan: Readonly<Record<string, unknown>>;
  readonly withJoy?: WithJoyReport;
}

function setup() {
  const db = createDb(":memory:");
  seedBootstrapWedding(db);
  const r2 = createR2Stub();
  const app = createApp(db, { r2, osnTestKey: auth.key, ...roomyChangeLimiters() });
  const post = (op: string, body: object) =>
    appRequest(app, `${CHANGES}/${op}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${bearer}` },
      body: JSON.stringify(body),
    });
  const preview = async (body: object): Promise<Preview> => {
    const res = await post("preview", body);
    expect(res.status).toBe(200);
    return (await res.json()) as Preview;
  };
  const upload = async (body: object): Promise<Preview> => {
    const p = await preview(body);
    const res = await post("apply", {
      changeId: p.changeId,
      ...(p.clears === null ? {} : { confirmClears: p.clears }),
    });
    expect(res.status).toBe(200);
    return p;
  };
  const people = () =>
    db
      .select({
        name: sql<string>`trim(${guests.firstName} || ' ' || ${guests.lastName})`,
        household: families.familyName,
        externalId: guests.externalId,
      })
      .from(guests)
      .innerJoin(families, eq(families.id, guests.familyId))
      .orderBy(asc(guests.firstName))
      .all();
  const invited = () =>
    db
      .select({ name: guests.firstName, event: events.name })
      .from(guestEvents)
      .innerJoin(guests, eq(guests.id, guestEvents.guestId))
      .innerJoin(events, eq(events.id, guestEvents.eventId))
      .orderBy(asc(guests.firstName), asc(events.name))
      .all()
      .map((i) => `${i.name}: ${i.event}`);
  const summaryOf = (changeId: string) =>
    JSON.parse(db.select().from(imports).where(eq(imports.id, changeId)).get()!.summary) as Record<
      string,
      unknown
    >;
  const guestsSheet = (changeId: string) =>
    r2._store.get(db.select().from(imports).where(eq(imports.id, changeId)).get()!.guestsR2Key);
  return { db, post, preview, upload, people, invited, summaryOf, guestsSheet };
}

type Row = Readonly<Record<string, string>>;

function withJoy(rows: readonly Row[], extra: readonly string[] = []): string {
  const headers = [
    "First Name",
    "Last Name",
    "Email (Optional)",
    "Phone Number (Optional)",
    "Name on Envelope (Optional)",
    "Party (Optional)",
    "ID",
    "RSVP",
    ...extra,
  ];
  return serialiseCsv(
    headers,
    rows.map((r) => headers.map((h) => r[h] ?? r[h.replace(" (Optional)", "")] ?? "")),
    { guard: false },
  );
}

const person = (first: string, last: string, id: string, party: string, rest: Row = {}): Row => ({
  "First Name": first,
  "Last Name": last,
  ID: id,
  Party: party,
  Email: `${first.toLowerCase()}@example.test`,
  "Phone Number": "+61 400 000 000",
  ...rest,
});

const FIRST = withJoy(
  [
    person("Ana", "Lee", "wjid-ana", "a", { "RSVP / Rehearsal": "Accept" }),
    person("Ben", "Lee", "wjid-ben", "a"),
    person("John", "Roe", "wjid-john", "b"),
    person("Zoe", "Fox", "wjid-zoe", "c"),
  ],
  ["RSVP / Rehearsal", "Song?"],
);
const SECOND = withJoy([
  person("Ana", "Lee", "wjid-ana", "a"),
  person("Ben", "Lee", "wjid-ben", "b"),
  person("Jane", "Roe", "wjid-john", "b"),
  person("Kim", "Ash", "wjid-kim", "d"),
]);

const answersTo = (report: WithJoyReport, choices: Omit<RowAnswer, "about">) => [
  ...new Map(
    [...report.identity, ...report.regrouped].map((q) => [
      q.row,
      { row: q.row, about: q.about, ...choices },
    ]),
  ).values(),
];

describe("a WithJoy file through preview and apply", () => {
  it("R1: the apply writes what the preview planned, for the same file, main event and answers", async () => {
    const { db, upload, preview, people, invited, summaryOf } = setup();
    await upload({ eventsCsv: EVENTS_CSV });
    const first = await upload({ guestsCsv: FIRST, mainEvent: "Ceremony" });
    expect(first.withJoy).toMatchObject({
      kind: "export",
      households: 3,
      guests: 4,
      mainEvent: "Ceremony",
      sideEvents: {
        items: [{ name: "Rehearsal", matched: "Rehearsal", replied: 1, noReply: 3 }],
        more: 0,
      },
      identity: [],
      regrouped: [],
      added: { items: [], more: 0 },
    });
    expect(invited()).toEqual([
      "Ana: Ceremony",
      "Ana: Rehearsal",
      "Ben: Ceremony",
      "John: Ceremony",
      "Zoe: Ceremony",
    ]);

    const before = new Map(
      db
        .select()
        .from(guests)
        .all()
        .map((g) => [g.firstName, g.id]),
    );
    const open = (await preview({ guestsCsv: SECOND, mainEvent: "Ceremony" })).withJoy!;
    expect(open.identity.map((q) => [q.now, q.was])).toEqual([["Jane Roe", "John Roe"]]);
    expect(open.regrouped.map((q) => q.guest)).toEqual(["Ben Lee"]);
    const answered = [
      ...answersTo({ ...open, regrouped: [] }, { person: "same" }),
      ...answersTo({ ...open, identity: [] }, { place: "move" }),
    ];
    const second = await upload({ guestsCsv: SECOND, mainEvent: "Ceremony", answers: answered });
    expect(second.withJoy).toMatchObject({
      identity: [{ answer: "same" }],
      regrouped: [{ answer: "move", joins: ["Jane Roe"], inTheWay: [] }],
      added: { items: ["Kim Ash"] },
      leaving: { items: ["Zoe Fox"] },
    });
    expect(second.clears).toEqual({ events: 0, households: 1 });
    expect(first.plan.guestMoves).toBe(0);
    expect(second.plan.guestMoves).toBe(1);
    expect(summaryOf(first.changeId)).not.toHaveProperty("guestMoves");
    expect(summaryOf(second.changeId).guestMoves).toBe(1);
    expect(people()).toEqual([
      { name: "Ana Lee", household: "Lee", externalId: "wjid-ana" },
      { name: "Ben Lee", household: "Roe", externalId: "wjid-ben" },
      { name: "Jane Roe", household: "Roe", externalId: "wjid-john" },
      { name: "Kim Ash", household: "Ash", externalId: "wjid-kim" },
    ]);
    const after = new Map(
      db
        .select()
        .from(guests)
        .all()
        .map((g) => [g.firstName, g.id]),
    );
    expect(after.get("Ben")).toBe(before.get("Ben"));
    expect(after.get("Jane")).toBe(before.get("John"));
    const again = await preview({ guestsCsv: SECOND, mainEvent: "Ceremony", answers: answered });
    for (const ops of ["guestCreates", "guestUpdates", "guestRemoves", "familyCreates"]) {
      expect(again.plan[ops]).toEqual([]);
    }
  });

  it("R1: Keep and the choice to remove hand-added guests both reach the plan", async () => {
    const { db, upload, preview, people } = setup();
    await upload({ eventsCsv: EVENTS_CSV });
    await upload({ guestsCsv: FIRST, mainEvent: "Ceremony" });
    db.update(guests).set({ source: "manual" }).where(eq(guests.firstName, "Zoe")).run();
    const body = { guestsCsv: SECOND, mainEvent: "Ceremony" };
    const open = (await preview(body)).withJoy!;
    expect(open.leaving.items).toEqual([]);
    const answers = [
      ...answersTo({ ...open, regrouped: [] }, { person: "same" }),
      ...answersTo({ ...open, identity: [] }, { place: "keep" }),
    ];
    const { withJoy: report } = await upload({ ...body, answers, removeManual: true });
    expect(report).toMatchObject({
      regrouped: [{ guest: "Ben Lee", answer: "keep" }],
      leaving: { items: ["Zoe Fox"] },
    });
    expect(people().map((g) => `${g.name}: ${g.household}`)).toEqual([
      "Ana Lee: Lee",
      "Ben Lee: Lee",
      "Jane Roe: Roe",
      "Kim Ash: Ash",
    ]);
  });

  it("R1: the file and an events sheet sent together are read against that sheet's events", async () => {
    const { upload, invited } = setup();
    const { withJoy: report } = await upload({
      eventsCsv: EVENTS_CSV,
      guestsCsv: FIRST,
      mainEvent: "ceremony",
    });
    expect(report!.eventOptions).toEqual(["Ceremony", "Rehearsal"]);
    expect(invited()).toHaveLength(5);
  });

  it("R2 and R6: what is stored is the translation, and neither the answer nor the logs hold an ID, a name or an address of the file", async () => {
    const { upload, post, summaryOf, guestsSheet } = setup();
    await upload({ eventsCsv: EVENTS_CSV });
    let text = "";
    const logs = await captureLogs(async () => {
      text = await (await post("preview", { guestsCsv: FIRST, mainEvent: "Ceremony" })).text();
    });
    const { changeId } = JSON.parse(text) as Preview;
    const sheet = guestsSheet(changeId)!;
    expect(sheet).toStartWith("Family ID,Family Name,Guest First Name,Guest Last Name,Ceremony");
    expect(sheet).toContain("wjid-ana");
    for (const secret of ["example.test", "400 000 000", "Song?", "Accept"]) {
      expect(sheet).not.toContain(secret);
    }
    expect(summaryOf(changeId).sheet).toBe("withjoy");

    expect(text).toContain("Ana");
    expect(text).not.toContain("wjid-");
    expect(text).not.toContain("externalId");
    expect(logs).toContain("sheet=withjoy_export");
    for (const secret of ["wjid-", "example.test", "Ana", "Song", "Rehearsal"]) {
      expect(logs).not.toContain(secret);
    }

    await upload({ guestsCsv: FIRST, mainEvent: "Ceremony" });
    const updates = await (await post("preview", { guestsCsv: FIRST.replace("Lee", "Lo") })).text();
    expect((JSON.parse(updates) as Preview).plan.guestUpdates).toHaveLength(1);
    expect(updates).not.toContain("wjid-");
  });

  it("R3: a sheet cannot say it is a translation by its own columns", async () => {
    const { db, upload, post, summaryOf, invited, people } = setup();
    await upload({ eventsCsv: EVENTS_CSV });
    const claims = [
      "Family ID,Family Name,Guest First Name,Guest Last Name,WithJoy ID,Person,Place",
      "wj-1,Lee,Ana,Lee,x,,x",
    ].join("\n");
    const refused = await post("preview", { guestsCsv: claims });
    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({
      error: "Unmatched event column",
      column: "WithJoy ID",
    });

    const named = [
      EVENTS_CSV,
      ...["WithJoy ID", "Person", "Place"].map((name) => `${name},2027-01-02T10:00,UTC`),
    ].join("\n");
    await upload({ eventsCsv: named });
    const { changeId, withJoy: report } = await upload({ guestsCsv: claims });
    expect(report).toBeUndefined();
    expect(summaryOf(changeId).sheet).toBeUndefined();
    expect(invited()).toEqual(["Ana: Place", "Ana: WithJoy ID"]);
    expect(people()).toEqual([{ name: "Ana Lee", household: "Lee", externalId: null }]);
    expect(db.select().from(guests).all()).toHaveLength(1);
  });

  it("R4: a Cire sheet reads the same with a main event and answers beside it", async () => {
    const { upload, preview } = setup();
    await upload({ eventsCsv: EVENTS_CSV });
    const guestsCsv = [
      "Family ID,Family Name,Guest First Name,Guest Last Name,Ceremony,Rehearsal",
      "1,Lee,Ana,Lee,,x",
    ].join("\n");
    await upload({ guestsCsv });
    const claims = await preview({
      guestsCsv: guestsCsv.replace("Ana,Lee", "Ana,Lo"),
      mainEvent: "Ceremony",
      answers: [{ row: 2, person: "new", place: "move", about: "x" }],
    });
    expect(claims.withJoy).toBeUndefined();
    expect(claims.plan).toMatchObject({
      guestUpdates: [{ lastName: "Lo" }],
      guestCreates: [],
      eventLinkCreates: [],
    });
    expect(claims.plan.guestMoves).toBe(0);
  });

  it("refuses a main event or an answer of the wrong shape", async () => {
    const { upload, post } = setup();
    await upload({ eventsCsv: EVENTS_CSV });
    for (const picks of [
      { mainEvent: " " },
      { mainEvent: "x".repeat(10_001) },
      { answers: [{ row: 1, about: "a" }] },
      { answers: [{ row: 2.5, about: "a" }] },
      { answers: [{ row: 2, about: "a".repeat(201) }] },
      { answers: [{ row: 2 }] },
      { answers: [{ row: 2, about: "a", person: "both" }] },
      { answers: [{ row: 2, about: "a", place: "away" }] },
      { answers: Array.from({ length: 5001 }, () => ({ row: 2, about: "a" })) },
    ]) {
      const res = await post("preview", { guestsCsv: FIRST, ...picks });
      expect(res.status).toBe(400);
    }
    const widest = { row: 2, about: "a".repeat(200), person: "new", place: "move" };
    expect((await post("preview", { guestsCsv: FIRST, answers: [widest] })).status).toBe(200);
  });

  it("R5: the text sent is held to 1 MB, though what is stored of it is small, before the wedding is read", async () => {
    const { upload, post, db } = setup();
    await upload({ eventsCsv: EVENTS_CSV });
    const rows = (note: number) => [
      person("Ana", "Lee", "wjid-ana", "a", { Note: "n".repeat(note) }),
    ];
    const before = db.select().from(imports).all().length;
    const large = Array.from({ length: 150 }, (_, i) =>
      person("Ana", "Lee", `wjid-${i}`, `${i}`, { Note: "n".repeat(8000) }),
    );
    const statements = recordStatements(db);
    const res = await post("preview", { guestsCsv: withJoy(large, ["Note"]) });
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: "Upload too large (max 1MB total)" });
    expect(
      statements.filter(({ sql: text }) => /from "(events|guests|families)"/.test(text)),
    ).toEqual([]);
    expect(db.select().from(imports).all()).toHaveLength(before);
    expect((await post("preview", { guestsCsv: withJoy(rows(9000), ["Note"]) })).status).toBe(200);
  });

  it("R8: an unanswered question refuses the apply and writes nothing, and an answer to another question is dropped", async () => {
    const { db, upload, preview, post, people } = setup();
    await upload({ eventsCsv: EVENTS_CSV });
    await upload({ guestsCsv: FIRST, mainEvent: "Ceremony" });
    const before = people();
    const body = { guestsCsv: SECOND, mainEvent: "Ceremony" };
    const open = await preview(body);
    const given = answersTo(open.withJoy!, { person: "same" });
    const stale = given.map((a) => ({ ...a, about: `${a.about}x` }));
    for (const answers of [undefined, stale]) {
      const p = await preview({ ...body, answers });
      expect(p.withJoy!.identity).toMatchObject([{ answer: null }]);
      const refused = await post("apply", { changeId: p.changeId, confirmClears: p.clears });
      expect(refused.status).toBe(422);
      expect(await refused.json()).toMatchObject({ reason: "answers_missing" });
      expect(people()).toEqual(before);
      const row = db.select().from(imports).where(eq(imports.id, p.changeId)).get()!;
      expect(row).toMatchObject({ status: "preview", beforeGuestsR2Key: null });
    }
    const logs = await captureLogs(() => preview({ ...body, answers: given }));
    expect(logs).toContain("identitySame=1 identityNew=0 identityOpen=0 kept=1 moved=0");
    const p = await preview({ ...body, answers: given });
    expect((await post("apply", { changeId: p.changeId, confirmClears: p.clears })).status).toBe(
      200,
    );
  });

  it("R8: an apply with an unanswered question is told the wedding moved, once another change lands meanwhile", async () => {
    const { db, upload, preview, post, people } = setup();
    await upload({ eventsCsv: EVENTS_CSV });
    await upload({ guestsCsv: FIRST, mainEvent: "Ceremony" });
    const before = people();
    const open = await preview({ guestsCsv: SECOND, mainEvent: "Ceremony" });
    beforeStatement(db, / from "guests" /, () => {
      db.update(weddings)
        .set({ changeRev: sql`${weddings.changeRev} + 1` })
        .run();
    });
    const refused = await post("apply", { changeId: open.changeId, confirmClears: open.clears });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({
      error: "State changed — re-preview",
      reason: "head_moved",
      baseRevision: "2",
      currentRevision: "3",
    });
    expect(people()).toEqual(before);
  });

  it("R9: the guests of another wedding, and those of the couple's own household, are never read as this wedding's", async () => {
    const { db, upload, preview, people } = setup();
    await upload({ eventsCsv: EVENTS_CSV });
    const now = Temporal.Now.instant();
    const theirs = "wed_theirs";
    db.insert(weddings)
      .values({ ...db.select().from(weddings).get()!, id: theirs, slug: theirs })
      .run();
    for (const [id, weddingId, kind, firstName, lastName] of [
      ["ana", theirs, "guest", "Ana", "Lee"],
      ["zoe", BOOTSTRAP_WEDDING_ID, "host", "Zoe", "Fox"],
    ] as const) {
      db.insert(families)
        .values({
          id: `fam_${id}`,
          weddingId,
          publicId: `CODE-${id}`,
          familyName: lastName,
          kind,
          source: "import",
          createdAt: now,
          updatedAt: now,
        })
        .run();
      db.insert(guests)
        .values({
          id: `g_${id}`,
          familyId: `fam_${id}`,
          firstName,
          lastName,
          sortOrder: 0,
          source: "import",
          externalId: `wjid-${id}`,
          createdAt: now,
          updatedAt: now,
        })
        .run();
    }
    const nobody = { items: [], more: 0 };
    const p = await preview({ guestsCsv: FIRST, mainEvent: "Ceremony" });
    expect(p.withJoy).toMatchObject({ identity: [], added: nobody, leaving: nobody });
    expect(p.plan.guestCreates).toHaveLength(4);
    expect(p.clears).toBeNull();
    const cire = [
      "Family ID,Family Name,Guest First Name,Guest Last Name",
      "1,Lee,Ana,Lee",
      "2,Fox,Zoe,Fox",
    ].join("\n");
    const sheet = await preview({ guestsCsv: cire });
    expect(sheet.clears).toBeNull();
    expect(sheet.plan).toMatchObject({ guestUpdates: [], guestRemoves: [], familyRemoves: [] });
    expect(sheet.plan.guestCreates).toHaveLength(2);
    expect(people()).toHaveLength(2);
  });

  it("R7: a revert with no before-image does not replay a WithJoy file", async () => {
    const { db, upload, post, people } = setup();
    await upload({ eventsCsv: EVENTS_CSV });
    await upload({ guestsCsv: FIRST, mainEvent: "Ceremony" });
    const { changeId } = await upload({
      guestsCsv: [
        "Family ID,Family Name,Guest First Name,Guest Last Name,Ceremony",
        "1,Lee,Ana,Lee,x",
      ].join("\n"),
    });
    db.update(imports).set({ beforeEventsR2Key: null, beforeGuestsR2Key: null }).run();
    const before = people();
    const refused = await post("revert", { changeId });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ reason: "restore_point_gone" });
    expect(people()).toEqual(before);
    expect(db.select().from(imports).where(eq(imports.id, changeId)).get()!.status).toBe("applied");
  });

  it("reverts a WithJoy import to the wedding before it", async () => {
    const { upload, post, people } = setup();
    await upload({ eventsCsv: EVENTS_CSV });
    await upload({ guestsCsv: FIRST, mainEvent: "Ceremony" });
    const before = people();
    const open = await upload({
      guestsCsv: SECOND.replace("Jane", "John"),
      mainEvent: "Ceremony",
    });
    expect(people()).not.toEqual(before);
    expect((await post("revert", { changeId: open.changeId })).status).toBe(200);
    expect(people()).toEqual(before);
  });

  it("S12: two households of one name come back as they were through the routes too", async () => {
    const { upload, preview, people } = setup();
    await upload({ eventsCsv: EVENTS_CSV });
    await upload({
      guestsCsv: withJoy([
        person("Ana", "Smith", "wjid-1", "a"),
        person("Ben", "Smith", "wjid-2", "b"),
      ]),
    });
    const cire = [
      "Family ID,Family Name,Guest First Name,Guest Last Name",
      "fam-001,Smith,Ana,Smith",
      "fam-002,Smith,Ben,Smith",
    ].join("\n");
    const before = people();
    const p = await preview({ guestsCsv: cire });
    expect(p.clears).toBeNull();
    expect(p.plan).toMatchObject({ guestCreates: [], guestRemoves: [], familyRemoves: [] });
    await upload({ guestsCsv: cire });
    expect(people()).toEqual(before);
  });
});
