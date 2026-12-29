import { beforeAll, describe, expect, it } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, events } from "@cire/db";

import { createApp } from "../../src/app";
import { createDb, seedBootstrapWedding } from "../../src/db/setup";
import { createR2Stub } from "../../src/services/r2-imports";
import { appRequest } from "../test-helpers";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";

const WEDDING = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}`;
const JAIPUR = { city: "Jaipur", country: "IN" };

let auth: OsnTestAuth;
let bearer: string;

beforeAll(async () => {
  auth = await makeOsnTestAuth();
  bearer = await auth.sign("usr_dev_bootstrap_owner");
});

interface Preview {
  loses: boolean;
  eventsChanged: number;
  warnings: string[];
}

function wedding(stored: { city: string; country: string } | null) {
  const db = createDb(":memory:");
  seedBootstrapWedding(db);
  db.insert(events)
    .values({
      id: "evt_tea",
      weddingId: BOOTSTRAP_WEDDING_ID,
      slug: "tea",
      name: "Tea",
      description: "",
      startAt: "2026-11-20T16:00:00+11:00",
      endAt: "",
      timezone: "Australia/Sydney",
      address: "124 Sample Avenue",
      sortOrder: 0,
      ...stored,
    })
    .run();
  const app = createApp(db, { r2: createR2Stub(), osnTestKey: auth.key });
  const get = (path: string) =>
    appRequest(app, `${WEDDING}${path}`, { headers: { Authorization: `Bearer ${bearer}` } });
  const preview = async (body: object) => {
    const res = await appRequest(app, `${WEDDING}/changes/preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${bearer}` },
      body: JSON.stringify(body),
    });
    expect(res.status).toBe(200);
    const { loses, eventsChanged, warnings } = (await res.json()) as Preview;
    return { loses, eventsChanged, warnings };
  };
  const save = async (over: object) => {
    const { revision } = (await (await get("/changes/head")).json()) as { revision: string };
    const [{ place: _place, ...row }] = (await (await get("/events")).json()) as [
      Record<string, unknown>,
    ];
    return preview({
      desiredState: { events: [{ ...row, dressCodePalette: [], ...over }], families: [] },
      scope: "events",
      removeManual: true,
      baseRevision: revision,
    });
  };
  const sheet = async () => (await get("/export/events.csv")).text();
  return { save, preview, sheet };
}

const NOTHING = { loses: false, eventsChanged: 0, warnings: [] };
const CHANGED = { loses: false, eventsChanged: 1, warnings: [] };
const lost = (what: string) => ({
  loses: true,
  eventsChanged: 1,
  warnings: [`Event "Tea" would lose its ${what}.`],
});

describe("an event's city among the details a change is compared by", () => {
  it.each([
    ["is sent again", JAIPUR, { place: JAIPUR }],
    ["is not mentioned", JAIPUR, {}],
    [
      "is sent again, stored with a space at its end",
      { city: "Jaipur ", country: "IN" },
      { place: JAIPUR },
    ],
    ["was none and stays none", null, { place: null }],
  ])("changes nothing when it %s", async (_, stored, over) => {
    expect(await wedding(stored).save(over)).toEqual(NOTHING);
  });

  it.each([
    ["given", null, JAIPUR],
    ["changed", JAIPUR, { city: "Udaipur", country: "IN" }],
    [
      "kept in another country",
      { city: "Richmond", country: "AU" },
      { city: "Richmond", country: "GB" },
    ],
  ])("counts the event as changed, with nothing lost, when it is %s", async (_, stored, place) => {
    expect(await wedding(stored).save({ place })).toEqual(CHANGED);
  });

  it("is lost when it is cleared, in the order the form shows the details", async () => {
    expect(await wedding(JAIPUR).save({ place: null })).toEqual(lost("city"));
    expect(await wedding(JAIPUR).save({ place: null, address: null })).toEqual(
      lost("address and city"),
    );
  });

  it("is unchanged by the wedding's own sheet, and lost to blank cells", async () => {
    const { preview, sheet } = wedding(JAIPUR);
    const eventsCsv = await sheet();
    expect(eventsCsv).toContain("Jaipur,India");
    expect(await preview({ eventsCsv })).toEqual(NOTHING);
    expect(await preview({ eventsCsv: eventsCsv.replace("Jaipur,India", ",") })).toEqual(
      lost("city"),
    );
  });
});
