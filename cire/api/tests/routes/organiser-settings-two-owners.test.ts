import { beforeAll, describe, expect, it } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, registrySettings, weddings } from "@cire/db";
import { createRateLimiter } from "@shared/rate-limit";
import { eq } from "drizzle-orm";
import { Effect } from "effect";

import { createApp } from "../../src/app";
import { DbService } from "../../src/db";
import { createDb, DEV_OWNER_PROFILE_ID, seedDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { weddingSettingsService } from "../../src/services/wedding-settings";
import { appRequest, beforeStatement, jsonBody } from "../test-helpers";
import { instantOf } from "../test-helpers/instant";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";

const OWNER = DEV_OWNER_PROFILE_ID;
const PATH = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/settings`;
const LOCKED = { error: "currency_locked_by_cash_gifts" };

let auth: OsnTestAuth;
beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

type Saved = Partial<typeof weddings.$inferInsert>;

const store = (db: TestDb, saved: Saved) =>
  db.update(weddings).set(saved).where(eq(weddings.id, BOOTSTRAP_WEDDING_ID)).run();

function turnGiftsOn(db: TestDb, settles: string) {
  const now = instantOf(new Date());
  db.insert(registrySettings)
    .values({
      weddingId: BOOTSTRAP_WEDDING_ID,
      published: true,
      cashGiftsEnabled: true,
      stripeAccountId: "acct_couple",
      stripeConnectedByOsnProfileId: OWNER,
      stripeChargesEnabled: true,
      stripeDefaultCurrency: settles,
      createdAt: now,
      updatedAt: now,
    })
    .run();
}

function build(saved: Saved = {}, options: Parameters<typeof createApp>[1] = {}) {
  const db = createDb(":memory:");
  seedDb(db);
  store(db, { currency: "AUD", budgetTotalMinor: null, country: null, ...saved });
  const app = createApp(db, { osnTestKey: auth.key, ...options });
  return {
    db,
    row: () => db.select().from(weddings).where(eq(weddings.id, BOOTSTRAP_WEDDING_ID)).get()!,
    betweenReadAndWrite: (write: () => void) => beforeStatement(db, /^update "weddings"/, write),
    save: async (body: unknown) =>
      appRequest(app, PATH, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${await auth.sign(OWNER)}`,
        },
        body: typeof body === "string" ? body : JSON.stringify(body),
      }),
  };
}

const fromAustralia = { country: "US", startingCurrency: { from: "AUD", to: "USD" } };

describe("the currency setup gives a wedding for its country", () => {
  it("moves with the country while no budget is saved and the currency is the one it replaces", async () => {
    const { row, save } = build();
    const res = await save(fromAustralia);
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toMatchObject({ wedding: { country: "US", currency: "USD" } });
    expect(row()).toMatchObject({ country: "US", currency: "USD" });
  });

  it.each([
    [
      "a budget in another currency",
      { currency: "GBP", budgetTotalMinor: 4_000_000 },
      { currency: "GBP", budgetTotalMinor: 4_000_000 },
    ],
    [
      "a budget in the same one",
      { budgetTotalMinor: 4_000_000 },
      { currency: "AUD", budgetTotalMinor: 4_000_000 },
    ],
    [
      "another currency and no budget",
      { currency: "JPY" },
      { currency: "JPY", budgetTotalMinor: null },
    ],
  ])("saves the country and leaves %s a co-owner saved meanwhile", async (_what, theirs, after) => {
    const { db, row, save, betweenReadAndWrite } = build();
    betweenReadAndWrite(() => store(db, theirs));
    const res = await save(fromAustralia);
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toMatchObject({ wedding: { country: "US", ...after } });
    expect(row()).toMatchObject({ country: "US", ...after });
  });

  it("is refused with the country while money gifts settle in the one it would replace", async () => {
    const { db, row, save } = build();
    turnGiftsOn(db, "AUD");
    const res = await save(fromAustralia);
    expect([res.status, await jsonBody(res)]).toEqual([409, LOCKED]);
    expect(row()).toMatchObject({ country: null, currency: "AUD" });
  });

  it("lets the country through money gifts when the currency would not have moved", async () => {
    const { db, row, save } = build({ currency: "GBP" });
    turnGiftsOn(db, "GBP");
    const res = await save(fromAustralia);
    expect(res.status).toBe(200);
    expect(row()).toMatchObject({ country: "US", currency: "GBP" });
  });

  it("leaves a currency chosen by hand in the same save as the one that counts", async () => {
    const { row, save } = build();
    expect((await save({ ...fromAustralia, currency: "EUR" })).status).toBe(200);
    expect(row()).toMatchObject({ country: "US", currency: "EUR" });
  });

  it("is refused by name when it is not on the list", async () => {
    const { row, save } = build();
    const res = await save({ country: "US", startingCurrency: { from: "AUD", to: "ZZZ" } });
    expect([res.status, await jsonBody(res)]).toEqual([400, { error: "unknown_currency" }]);
    expect(row()).toMatchObject({ country: null, currency: "AUD" });
  });
});

describe("a save another owner's save lands inside", () => {
  it("does not put back the currency it read once money gifts are on in the new one", async () => {
    const { db, row, save, betweenReadAndWrite } = build();
    betweenReadAndWrite(() => {
      store(db, { currency: "GBP" });
      turnGiftsOn(db, "GBP");
    });
    const res = await save({ currency: "AUD", displayName: "Renamed" });
    expect([res.status, await jsonBody(res)]).toEqual([409, LOCKED]);
    expect(row()).toMatchObject({ currency: "GBP", displayName: "Cire Wedding" });
  });

  it.each([
    ["a currency off the list", { currency: "HRK" }, { currency: "EUR" }, "unknown_currency"],
    [
      "a month that has passed",
      { weddingMonth: "2020-05" },
      { weddingMonth: "2099-05" },
      "wedding_month_in_past",
    ],
    [
      "a deadline that has passed",
      { rsvpDeadline: "2020-05-01" },
      { rsvpDeadline: "2099-05-01" },
      "rsvp_deadline_in_past",
    ],
  ])("does not put back %s that was replaced", async (_what, held, theirs, error) => {
    const { db, row, save, betweenReadAndWrite } = build(held);
    betweenReadAndWrite(() => store(db, theirs));
    const res = await save({ ...held, guestCountEstimate: 80 });
    expect([res.status, await jsonBody(res)]).toEqual([400, { error }]);
    expect(row()).toMatchObject(theirs);
    expect(row().guestCountEstimate).not.toBe(80);
  });
});

describe("a country the service is given off the list", () => {
  const saveCountry = (db: TestDb, country: string) =>
    Effect.runPromise(
      weddingSettingsService
        .update(BOOTSTRAP_WEDDING_ID, { country, guestCountEstimate: 80 }, OWNER)
        .pipe(Effect.provideService(DbService, db), Effect.flip),
    );

  it("is refused where it differs from the saved one", async () => {
    const { db, row } = build({ country: "GB" });
    expect(await saveCountry(db, "ZZ")).toMatchObject({ _tag: "UnknownCountry" });
    expect(row().country).toBe("GB");
  });
});

describe("the size and the rate of a settings save", () => {
  it("answers 413 to a body over 4 KB, writing nothing, and reads one of exactly 4 KB", async () => {
    const { row, save } = build();
    const padded = (bytes: number) => JSON.stringify({ guestCountEstimate: 80 }).padEnd(bytes, " ");
    const over = await save(padded(4097));
    expect([over.status, await jsonBody(over)]).toEqual([413, { error: "Payload too large" }]);
    expect(row().guestCountEstimate).not.toBe(80);
    expect((await save(padded(4096))).status).toBe(200);
    expect(row().guestCountEstimate).toBe(80);
  });

  it("answers 429 with a wait once an organiser has spent the limit, writing nothing", async () => {
    const { row, save } = build(
      {},
      { settingsWriteLimiter: createRateLimiter({ maxRequests: 1, windowMs: 60_000 }) },
    );
    expect((await save({ guestCountEstimate: 80 })).status).toBe(200);
    const res = await save({ guestCountEstimate: 90 });
    expect([res.status, res.headers.get("retry-after")]).toEqual([429, "60"]);
    expect(await jsonBody(res)).toEqual({ error: "Too many requests" });
    expect(row().guestCountEstimate).toBe(80);
  });
});
