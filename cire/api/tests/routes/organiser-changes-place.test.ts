import { beforeAll, describe, expect, it } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, events, families, imports } from "@cire/db";
import { eq } from "drizzle-orm";

import { createApp } from "../../src/app";
import { effectDbFor } from "../../src/db/effect-handle";
import { localD1Binding } from "../../src/db/local-d1";
import { createDb, seedBootstrapWedding } from "../../src/db/setup";
import { createR2Stub } from "../../src/services/r2-imports";
import { appRequest } from "../test-helpers";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";

const WEDDING = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}`;
const CHANGES = `${WEDDING}/changes`;
const JAIPUR = { city: "Jaipur", country: "IN" };
const UDAIPUR = { city: "Udaipur", country: "IN" };
const NO_PLACE = { city: null, country: null };
const PLAIN_HEADER = "Event Name,Start,Timezone";
const PLACE_HEADER = `${PLAIN_HEADER},City,Country`;
const CITY_REFUSED = "City must be one line of at most 120 characters, none of them hidden";
const TEA = "Kitchen Tea,2026-11-20T16:00,Australia/Sydney";

let auth: OsnTestAuth;
let bearer: string;

beforeAll(async () => {
  auth = await makeOsnTestAuth();
  bearer = await auth.sign("usr_dev_bootstrap_owner");
});

const editorEvent = (extra: object = {}) => ({
  name: "Kitchen Tea",
  startAt: "2026-11-20T16:00:00+11:00",
  endAt: "",
  timezone: "Australia/Sydney",
  location: null,
  address: null,
  dressCodeDescription: null,
  dressCodePalette: [],
  pinterestUrl: null,
  mapsUrl: null,
  sortOrder: 0,
  ...extra,
});

function build() {
  const db = createDb(":memory:");
  seedBootstrapWedding(db);
  const r2 = createR2Stub();
  const app = createApp(db, {
    r2,
    osnTestKey: auth.key,
    effectDb: effectDbFor(localD1Binding(db.$client), "fetch"),
  });
  const get = (path: string) =>
    appRequest(app, path, { method: "GET", headers: { Authorization: `Bearer ${bearer}` } });
  const post = (op: string, body: object) =>
    appRequest(app, `${CHANGES}/${op}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${bearer}` },
      body: JSON.stringify(body),
    });
  const editorPreview = async (changed: readonly object[]) => {
    const { revision } = (await (await get(`${CHANGES}/head`)).json()) as { revision: string };
    return post("preview", {
      desiredState: { events: changed, families: [] },
      scope: "events",
      removeManual: true,
      baseRevision: revision,
    });
  };
  const applied = async (preview: Response) => {
    expect(preview.status).toBe(200);
    const body = (await preview.json()) as { changeId: string; warnings: string[] };
    expect((await post("apply", { changeId: body.changeId })).status).toBe(200);
    return body;
  };
  const save = async (...changed: readonly object[]) => applied(await editorPreview(changed));
  const upload = async (eventsCsv: string) => applied(await post("preview", { eventsCsv }));
  const place = (name = "Kitchen Tea") => {
    const row = db.select().from(events).where(eq(events.name, name)).get()!;
    return { city: row.city, country: row.country };
  };
  const idOf = (name = "Kitchen Tea") =>
    db.select({ id: events.id }).from(events).where(eq(events.name, name)).get()!.id;
  return { db, r2, app, get, post, editorPreview, save, upload, place, idOf };
}

type Built = ReturnType<typeof build>;

const listed = async ({ get }: Built) =>
  ((await (await get(`${WEDDING}/events`)).json()) as { place: unknown }[]).map((row) => row.place);

describe("an event's place, saved in the editor", () => {
  it("reads back, is kept by a save that does not mention it, and is cleared by null", async () => {
    const built = build();
    await built.save(editorEvent({ place: { city: " Jaipur ", country: "IN" } }));
    expect(await listed(built)).toEqual([JAIPUR]);
    const id = built.idOf();

    await built.save(editorEvent({ id, address: "124 Sample Avenue" }));
    expect(await listed(built)).toEqual([JAIPUR]);

    await built.save(editorEvent({ id, place: UDAIPUR }));
    expect(built.place()).toEqual(UDAIPUR);

    await built.save(editorEvent({ id, place: null }));
    expect(await listed(built)).toEqual([null]);
    expect(built.place()).toEqual(NO_PLACE);
  });

  it("is nothing on a new event saved without one", async () => {
    const built = build();
    await built.save(editorEvent());
    expect(await listed(built)).toEqual([null]);
  });

  it.each([
    ["a country off the list", { city: "Jaipur", country: "ZZ" }],
    ["a code in small letters", { city: "Jaipur", country: "in" }],
    ["a blank city", { city: "  ", country: "IN" }],
    ["a city on two lines", { city: "Jaipur\nRajasthan", country: "IN" }],
    ["a city of 121 characters", { city: "x".repeat(121), country: "IN" }],
    ["a city nobody can see", { city: "\u200D", country: "IN" }],
    ["a city with a hidden character", { city: "Jaipur\u202EaidnI", country: "IN" }],
    ["a city alone", { city: "Jaipur" }],
    ["a country alone", { country: "IN" }],
    ["a city with no country", { city: "Jaipur", country: null }],
    ["a country with no city", { city: null, country: "IN" }],
  ])("is refused as %s, and nothing is stored", async (_, place) => {
    const { db, editorPreview } = build();
    expect((await editorPreview([editorEvent({ place })])).status).toBe(400);
    expect(db.select().from(imports).all()).toHaveLength(0);
    expect(db.select().from(events).all()).toHaveLength(0);
  });

  it("takes a city of 120 characters", async () => {
    const { save, place } = build();
    const longest = { city: "x".repeat(120), country: "IN" };
    await save(editorEvent({ place: longest }));
    expect(place()).toEqual(longest);
  });

  it("warns when a save would clear it, and not when there was none", async () => {
    const { save, editorPreview, idOf } = build();
    await save(editorEvent({ place: JAIPUR }));
    const warnings = async (extra: object) => {
      const res = await editorPreview([editorEvent({ id: idOf(), ...extra })]);
      return ((await res.json()) as { warnings: string[] }).warnings;
    };
    expect(await warnings({ place: null })).toEqual(['Event "Kitchen Tea" would lose its city.']);
    expect(await warnings({ place: UDAIPUR })).toEqual([]);
    expect(await warnings({})).toEqual([]);
    await save(editorEvent({ id: idOf(), place: null }));
    expect(await warnings({ place: null })).toEqual([]);
  });
});

describe("an event's place in an uploaded sheet", () => {
  it.each([
    ["a city with no country", "Jaipur,", "City needs a Country beside it", 4],
    ["a country with no city", ",India", "Country needs a City beside it", 5],
    [
      "a country nobody knows",
      "Jaipur,Atlantis",
      "Country must be a country's name or two-letter code",
      5,
    ],
    ["a city of 121 characters", `${"x".repeat(121)},India`, CITY_REFUSED, 4],
    ["a city on two lines", '"Jaipur\nRajasthan",India', CITY_REFUSED, 4],
    ["a city nobody can see", "\u200D,India", CITY_REFUSED, 4],
    ["a city with a hidden character", "Jaipur\u202EaidnI,India", CITY_REFUSED, 4],
  ])("is refused as %s, by row and column", async (_, cells, reason, column) => {
    const { db, post } = build();
    const res = await post("preview", { eventsCsv: `${PLACE_HEADER}\n${TEA},${cells}` });
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({
      error: "Malformed spreadsheet",
      reason,
      row: 2,
      column,
      sheet: "events",
    });
    expect(db.select().from(imports).all()).toHaveLength(0);
  });

  it.each(["UK", "gb", "United Kingdom"])("stores GB for %s", async (country) => {
    const { upload, place } = build();
    await upload(`${PLACE_HEADER}\n${TEA}, London ,${country}`);
    expect(place()).toEqual({ city: "London", country: "GB" });
  });

  it("is kept by a sheet without both columns, and cleared by blank cells", async () => {
    const { save, upload, place } = build();
    await save(editorEvent({ place: JAIPUR }));
    for (const sheet of [
      `${PLAIN_HEADER}\n${TEA}`,
      `${PLAIN_HEADER},Country\n${TEA},ask Priya about visas`,
      `${PLAIN_HEADER},City\n${TEA},Udaipur`,
    ]) {
      // eslint-disable-next-line no-await-in-loop -- each upload is made over the last
      expect((await upload(sheet)).warnings).toEqual([]);
      expect(place()).toEqual(JAIPUR);
    }
    expect((await upload(`${PLACE_HEADER}\n${TEA}, ,`)).warnings).toEqual([
      'Event "Kitchen Tea" would lose its city.',
    ]);
    expect(place()).toEqual(NO_PLACE);
    await upload(`${PLACE_HEADER}\n${TEA},Jaipur,IN`);
    await upload(`${PLACE_HEADER}\n${TEA}`);
    expect(place()).toEqual(NO_PLACE);
  });

  it("stores nothing from a Country column of the host's own notes", async () => {
    const { upload, place } = build();
    await upload(`${PLAIN_HEADER},Country\n${TEA},ask Priya about visas`);
    expect(place()).toEqual(NO_PLACE);
  });

  it("comes back from a download as it was, whatever the country is called", async () => {
    const { db, get, save, upload } = build();
    await save(
      editorEvent({ name: "Henna", place: { city: "Bodrum", country: "TR" } }),
      editorEvent({ name: "Lunch", place: { city: "Abidjan", country: "CI" }, sortOrder: 1 }),
      editorEvent({
        name: "Dinner",
        place: { city: "'s-Hertogenbosch", country: "NL" },
        sortOrder: 2,
      }),
      editorEvent({ name: "Brunch", sortOrder: 3 }),
    );
    const rows = () =>
      db
        .select()
        .from(events)
        .orderBy(events.sortOrder)
        .all()
        .map((row) => Object.assign(row, { updatedAt: null }));
    const before = rows();
    expect(before.map((row) => row.country)).toEqual(["TR", "CI", "NL", null]);

    for (const fidelity of ["import", "full"]) {
      // eslint-disable-next-line no-await-in-loop -- each download is of what the last upload left
      const sheet = await (await get(`${WEDDING}/export/events.csv?fidelity=${fidelity}`)).text();
      expect(sheet).toContain(",'s-Hertogenbosch,Netherlands,");
      // eslint-disable-next-line no-await-in-loop -- see above
      expect((await upload(sheet)).warnings).toEqual([]);
      expect(rows()).toEqual(before);
    }

    const report = await (await get(`${WEDDING}/events.csv`)).text();
    expect(report).toContain(",'s-Hertogenbosch,Netherlands,");
    const cells = report.split("\r\n").map((line) => line.split(",").slice(0, 9));
    expect(cells[0]!.slice(7)).toEqual(["City", "Country"]);
    expect(cells.find(([name]) => name === "Brunch")!.slice(7)).toEqual(["", ""]);
  });
});

describe("an event's place in a sheet that is already stored", () => {
  const TARGETS = [
    ["a notes column named Country", "Udaipur,Bali, Indonesia"],
    ["a country nobody knows", "Udaipur,Atlantis"],
    ["half a pair", "Udaipur,"],
    ["a city over its limit", `${"x".repeat(121)},India`],
  ] as const;
  const storedSheet = (cells: string) => {
    const [city, ...country] = cells.split(",");
    return `${PLACE_HEADER}\n${TEA},${city},"${country.join(",")}"`;
  };

  it.each(TARGETS)("is left alone by a revert to an import holding %s", async (_, cells) => {
    const { db, r2, post, save, upload, place, idOf } = build();
    const earlier = await upload(`${PLAIN_HEADER}\n${TEA}`);
    const later = await save(editorEvent({ id: idOf(), place: JAIPUR }));
    const { eventsR2Key } = db
      .select()
      .from(imports)
      .where(eq(imports.id, earlier.changeId))
      .get()!;
    await r2.put(eventsR2Key, storedSheet(cells));
    db.update(imports).set({ uploadedAt: 1 }).where(eq(imports.id, earlier.changeId)).run();
    db.update(imports)
      .set({ beforeEventsR2Key: null, beforeGuestsR2Key: null })
      .where(eq(imports.id, later.changeId))
      .run();

    expect((await post("revert", { changeId: later.changeId })).status).toBe(200);
    expect(place()).toEqual(JAIPUR);
  });

  it("is left alone by an apply of a sheet previewed before the columns were read", async () => {
    const { db, r2, post, save, place } = build();
    await save(editorEvent({ place: JAIPUR }));
    const preview = await post("preview", { eventsCsv: `${PLAIN_HEADER}\n${TEA}` });
    const { changeId } = (await preview.json()) as { changeId: string };
    const { eventsR2Key } = db.select().from(imports).where(eq(imports.id, changeId)).get()!;
    await r2.put(eventsR2Key, storedSheet(TARGETS[0][1]));

    expect((await post("apply", { changeId })).status).toBe(200);
    expect(place()).toEqual(JAIPUR);
  });
});

describe("an event's place in a change's before-image", () => {
  async function movedToUdaipur(edit: (sheet: string) => string = (sheet) => sheet) {
    const { db, r2, post, save, place, idOf } = build();
    await save(editorEvent({ place: JAIPUR }));
    const { changeId } = await save(editorEvent({ id: idOf(), place: UDAIPUR }));
    expect(place()).toEqual(UDAIPUR);
    const key = db.select().from(imports).where(eq(imports.id, changeId)).get()!.beforeEventsR2Key!;
    const image = r2._store.get(key)!;
    expect(image).toContain(",City,Country,");
    expect(image).toContain(",Jaipur,IN,");
    await r2.put(key, edit(image));
    expect((await post("revert", { changeId })).status).toBe(200);
    return place();
  }

  it("is put back by a revert", async () => {
    expect(await movedToUdaipur()).toEqual(JAIPUR);
  });

  it("is left as it is by an image from before the columns", async () => {
    const without = (sheet: string) =>
      sheet.replace(",City,Country,", ",").replace(",Jaipur,IN,", ",");
    expect(await movedToUdaipur(without)).toEqual(UDAIPUR);
  });

  it("is read from a country's name as well as its code", async () => {
    const named = (sheet: string) => sheet.replace(",Jaipur,IN,", ",Bodrum,Turkey,");
    expect(await movedToUdaipur(named)).toEqual({ city: "Bodrum", country: "TR" });
  });

  it("is nothing where the image holds no good pair", async () => {
    const bad = (sheet: string) => sheet.replace(",Jaipur,IN,", ",Jaipur,Atlantis,");
    expect(await movedToUdaipur(bad)).toEqual(NO_PLACE);
  });
});

describe("an event's place and the guest", () => {
  it("is in no answer to a claim", async () => {
    const { app, db, post } = build();
    const preview = await post("preview", {
      eventsCsv: `${PLACE_HEADER}\n${TEA},Jaipur,India`,
      guestsCsv:
        "Family ID,Family Name,Guest First Name,Guest Last Name,Kitchen Tea\n1,Testfamily,Ada,Testfamily,yes",
    });
    const { changeId } = (await preview.json()) as { changeId: string };
    expect((await post("apply", { changeId })).status).toBe(200);
    const { publicId } = db
      .select()
      .from(families)
      .where(eq(families.familyName, "Testfamily"))
      .get()!;
    const res = await appRequest(app, "/api/claim", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ publicId }),
    });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect((JSON.parse(text) as { events: object[] }).events).toHaveLength(1);
    expect(text).toContain("Kitchen Tea");
    expect(text).not.toContain("Jaipur");
    expect(text).not.toMatch(/"(?:place|city|country)"/);
  });
});
