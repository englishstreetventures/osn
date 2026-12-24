import { beforeAll, describe, expect, it } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, events, imports } from "@cire/db";
import { eq } from "drizzle-orm";

import { createApp } from "../../src/app";
import { createDb, seedBootstrapWedding } from "../../src/db/setup";
import { createR2Stub } from "../../src/services/r2-imports";
import { appRequest } from "../test-helpers";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";

const WEDDING = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}`;
const PINTEREST = "Pinterest link must be an http(s) URL.";
const MAPS = "Maps link must be an http(s) URL.";
const SCRIPT = "javascript:alert(1)";

let auth: OsnTestAuth;
let bearer: string;

beforeAll(async () => {
  auth = await makeOsnTestAuth();
  bearer = await auth.sign("usr_dev_bootstrap_owner");
});

interface Links {
  pinterestUrl: string | null;
  mapsUrl: string | null;
}

function build() {
  const db = createDb(":memory:");
  seedBootstrapWedding(db);
  const r2 = createR2Stub();
  const app = createApp(db, { r2, osnTestKey: auth.key });
  const send = (method: string, path: string, body?: object) =>
    appRequest(app, `${WEDDING}${path}`, {
      method,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${bearer}` },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  const event = (links: Partial<Links>, over: object = {}) => ({
    name: "Mehndi",
    startAt: "2026-09-18T16:00:00+10:00",
    endAt: "",
    timezone: "Australia/Sydney",
    address: null,
    dressCodeDescription: null,
    dressCodePalette: [],
    pinterestUrl: null,
    mapsUrl: null,
    sortOrder: 0,
    ...links,
    ...over,
  });
  const preview = async (desiredEvents: object[], scope = "events") => {
    const head = (await (await send("GET", "/changes/head")).json()) as { revision: string };
    return send("POST", "/changes/preview", {
      desiredState: { events: desiredEvents, families: [] },
      scope,
      removeManual: true,
      baseRevision: head.revision,
    });
  };
  const save = async (desiredEvents: object[]) => {
    const res = await preview(desiredEvents);
    expect(res.status).toBe(200);
    const { changeId } = (await res.json()) as { changeId: string };
    const applied = await send("POST", "/changes/apply", { changeId });
    expect(applied.status).toBe(200);
  };
  const stored = () =>
    db
      .select({ id: events.id, pinterestUrl: events.pinterestUrl, mapsUrl: events.mapsUrl })
      .from(events)
      .all();
  return { db, r2, send, event, preview, save, stored };
}

describe("an editor save holds an event's links to http(s)", () => {
  const refused: [string, Partial<Links>, string][] = [
    ["a script in the map link", { mapsUrl: SCRIPT }, MAPS],
    ["a script in the Pinterest link", { pinterestUrl: SCRIPT }, PINTEREST],
    ["a script behind spaces and capitals", { mapsUrl: "  JavaScript:alert(1)" }, MAPS],
    ["a data link", { pinterestUrl: "data:text/html,<b>x</b>" }, PINTEREST],
    ["words that are no link", { mapsUrl: "the big hall" }, MAPS],
    ["both links at once", { mapsUrl: SCRIPT, pinterestUrl: SCRIPT }, `${PINTEREST} ${MAPS}`],
  ];

  it.each(refused)("refuses %s on a new event", async (_, links, error) => {
    const { db, event, preview, stored } = build();
    const res = await preview([event(links)]);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error });
    expect(stored()).toEqual([]);
    expect(db.select().from(imports).all()).toEqual([]);
  });

  it.each(refused)("refuses %s on an event already there", async (_, links, error) => {
    const { event, preview, save, stored } = build();
    await save([event({})]);
    const [row] = stored();
    const res = await preview([event(links, { id: row!.id })]);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error });
    expect(stored()).toEqual([row!]);
  });

  it("names no link when another field is refused with it", async () => {
    const { event, preview } = build();
    const res = await preview([event({ mapsUrl: SCRIPT }, { timezone: "Nowhere" })]);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Missing or invalid fields" });
  });

  it("stores a link trimmed, and a blank one as none", async () => {
    const { event, save, stored } = build();
    await save([event({ mapsUrl: "  https://maps.example.test/hall ", pinterestUrl: "   " })]);
    expect(stored()).toMatchObject([
      { mapsUrl: "https://maps.example.test/hall", pinterestUrl: null },
    ]);
  });

  it("saves an event whose stored link is not http(s), as the editor loads it", async () => {
    const { db, send, event, preview, save, stored } = build();
    await save([event({})]);
    const id = stored()[0]!.id;
    db.update(events).set({ mapsUrl: SCRIPT }).where(eq(events.id, id)).run();

    const loaded = (await (await send("GET", "/events")).json()) as {
      id: string;
      mapsUrl: string | null;
    }[];
    const mapsUrl = loaded.find((e) => e.id === id)!.mapsUrl;
    expect(mapsUrl).toBeNull();

    const sentBack = await preview([event({ mapsUrl: SCRIPT }, { id })]);
    expect(sentBack.status).toBe(400);
    expect(await sentBack.json()).toEqual({ error: MAPS });

    await save([event({ mapsUrl }, { id, address: "12 Banksia St" })]);
    expect(stored()).toEqual([{ id, mapsUrl: null, pinterestUrl: null }]);
  });

  it("lets a guest-list save through, since it writes no event", async () => {
    const { send, event, preview, save, stored } = build();
    await save([event({})]);
    const res = await preview([event({ mapsUrl: SCRIPT }, { id: stored()[0]!.id })], "guests");
    expect(res.status).toBe(200);
    const { changeId } = (await res.json()) as { changeId: string };
    expect((await send("POST", "/changes/apply", { changeId })).status).toBe(200);
    expect(stored()).toMatchObject([{ mapsUrl: null, pinterestUrl: null }]);
  });

  it("refuses at apply a stored draft that holds one", async () => {
    const { db, r2, send, event, preview, stored } = build();
    const res = await preview([event({})]);
    const { changeId } = (await res.json()) as { changeId: string };
    const row = db.select().from(imports).where(eq(imports.id, changeId)).get()!;
    await r2.put(
      row.eventsR2Key,
      JSON.stringify({ events: [event({ pinterestUrl: SCRIPT })], families: [] }),
    );
    const applied = await send("POST", "/changes/apply", { changeId });
    expect(applied.status).toBe(400);
    expect(await applied.json()).toEqual({ error: PINTEREST });
    expect(stored()).toEqual([]);
  });
});
