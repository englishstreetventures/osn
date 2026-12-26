import { afterEach, beforeAll, describe, expect, it, setSystemTime } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, weddingHosts, weddings } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";

import { createApp } from "../../src/app";
import { createDb, DEV_OWNER_PROFILE_ID, seedDb } from "../../src/db/setup";
import { appRequest, jsonBody } from "../test-helpers";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";

const OWNER = DEV_OWNER_PROFILE_ID;
const EDITOR = "usr_editor";
const PATH = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/settings`;
const MALFORMED = { error: "Missing or invalid fields" };

let auth: OsnTestAuth;
beforeAll(async () => {
  auth = await makeOsnTestAuth();
});
afterEach(() => {
  setSystemTime();
});

type Saved = Partial<typeof weddings.$inferInsert>;

function build(saved: Saved = {}) {
  const db = createDb(":memory:");
  seedDb(db);
  db.insert(weddingHosts)
    .values({
      id: "whost_editor",
      weddingId: BOOTSTRAP_WEDDING_ID,
      osnProfileId: EDITOR,
      addedByOsnProfileId: OWNER,
      role: "editor",
      createdAt: Temporal.Now.instant(),
    })
    .run();
  db.update(weddings)
    .set({ updatedAt: Temporal.Instant.from("2026-01-02T03:04:05Z"), ...saved })
    .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
    .run();
  const app = createApp(db, { osnTestKey: auth.key });
  const row = () => db.select().from(weddings).where(eq(weddings.id, BOOTSTRAP_WEDDING_ID)).get()!;
  const send = async (method: "GET" | "PUT", body?: unknown, as = OWNER) =>
    appRequest(app, PATH, {
      method,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${await auth.sign(as)}`,
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  return {
    row,
    read: () => send("GET"),
    save: (body: unknown, as?: string) => send("PUT", body, as),
  };
}

async function expectRefused(saved: Saved, body: unknown, answer: { error: string }) {
  const { row, save } = build(saved);
  const before = row();
  const res = await save(body);
  expect([res.status, await jsonBody(res)]).toEqual([400, answer]);
  expect(row()).toEqual(before);
}

async function expectSaved(saved: Saved, body: unknown, after: Saved) {
  const { row, save } = build(saved);
  const res = await save(body);
  expect(res.status).toBe(200);
  expect(row()).toMatchObject(after);
}

describe("the country in the wedding's settings", () => {
  it("is saved, answered, read back and cleared by an owner", async () => {
    const { row, read, save } = build();
    for (const country of ["GB", "AU", null]) {
      const saved = await save({ country });
      expect(saved.status).toBe(200);
      expect(await jsonBody(saved)).toMatchObject({ wedding: { country } });
      expect(await jsonBody(await read())).toMatchObject({ wedding: { country } });
      expect(row().country).toBe(country);
    }
  });

  it("stays as it is through a save that does not name it", async () => {
    await expectSaved(
      { country: "GB" },
      { guestCountEstimate: 80 },
      { country: "GB", guestCountEstimate: 80 },
    );
  });

  it.each([["AU"], [null]])(
    "is an owner's alone: an editor sending %j gets 403",
    async (country) => {
      const { row, save } = build({ country: "GB" });
      const before = row();
      const res = await save({ country }, EDITOR);
      expect([res.status, await jsonBody(res)]).toEqual([
        403,
        { error: "owner_only_fields", fields: ["country"] },
      ]);
      expect(row()).toEqual(before);
    },
  );

  it.each([["ZZ"], ["UK"], ["AQ"], ["gb"], ["GBR"], [""], [44]])(
    "is refused by name when it is not on the list: %j",
    async (country) => {
      await expectRefused(
        { country: "GB" },
        { country, displayName: "Renamed" },
        {
          error: "unknown_country",
        },
      );
    },
  );

  it("leaves every other malformed field its own answer", async () => {
    await expectRefused({}, { country: "GB", guestCountEstimate: 2.5 }, MALFORMED);
    await expectRefused({}, { guestCountEstimate: 2.5 }, MALFORMED);
  });

  it.each([
    ["before it", { displayName: "x".repeat(500) }],
    ["after it", { rsvpDeadlineTimezone: "Mars/Olympus_Mons" }],
  ])("is not named when a field %s is malformed too", async (_where, other) => {
    await expectRefused({}, { country: "ZZ", ...other }, MALFORMED);
  });
});

describe("a currency that is not on the list", () => {
  it.each([["ZZZ"], ["XAU"], ["HRK"]])("is refused when it is new: %s", async (currency) => {
    await expectRefused(
      { currency: "AUD" },
      { currency, displayName: "Renamed" },
      {
        error: "unknown_currency",
      },
    );
  });

  it("is refused in place of another that is not on it either", async () => {
    await expectRefused({ currency: "HRK" }, { currency: "ZZZ" }, { error: "unknown_currency" });
  });

  it("does not stop a wedding that already holds it from saving", async () => {
    await expectSaved(
      { currency: "HRK" },
      { currency: "HRK", guestCountEstimate: 80 },
      { currency: "HRK", guestCountEstimate: 80 },
    );
  });
});

describe("a month that has passed", () => {
  it.each([
    ["the month", { weddingMonth: "2020-05" }],
    ["an older portal's date", { weddingDate: "2020-05-20" }],
  ])("is refused when it is new, sent as %s", async (_sent, body) => {
    await expectRefused(
      { weddingMonth: "2020-06" },
      { ...body, displayName: "Renamed" },
      {
        error: "wedding_month_in_past",
      },
    );
    await expectRefused({ weddingMonth: null }, body, { error: "wedding_month_in_past" });
  });

  it.each([
    ["the month", { weddingMonth: "2020-05" }],
    ["an older portal's date", { weddingDate: "2020-05-20" }],
  ])("does not stop a wedding that already holds it from saving, sent as %s", async (_s, body) => {
    await expectSaved(
      { weddingMonth: "2020-05" },
      { ...body, guestCountEstimate: 80 },
      { weddingMonth: "2020-05", guestCountEstimate: 80 },
    );
  });

  it("is still this month until the last place on earth has left it", async () => {
    setSystemTime(Temporal.Instant.from("2031-03-01T11:59:59.999Z").epochMilliseconds);
    await expectSaved({}, { weddingMonth: "2031-02" }, { weddingMonth: "2031-02" });
    setSystemTime(Temporal.Instant.from("2031-03-01T12:00:00.000Z").epochMilliseconds);
    await expectRefused({}, { weddingMonth: "2031-02" }, { error: "wedding_month_in_past" });
    await expectSaved({}, { weddingMonth: "2031-03" }, { weddingMonth: "2031-03" });
  });
});
