import { beforeAll, describe, expect, it } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, weddingHosts } from "@cire/db";
import { Temporal } from "@shared/temporal";

import { appRequest, recordStatements, TEST_ORIGIN } from "../test-helpers";
import { changeRoutes, OWNER } from "../test-helpers/change-routes";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";

const VIEWER = "usr_viewer";
const HEADER = "change-revision";
const EVENTS_SHEET = [
  "Event Name,Start,Timezone,Address",
  "Mehndi,2026-09-18T16:00,Australia/Sydney,1 Sample Street",
].join("\n");

let auth: OsnTestAuth;

beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

function build() {
  const wedding = changeRoutes(auth);
  wedding.db
    .insert(weddingHosts)
    .values({
      id: "seat_viewer",
      weddingId: BOOTSTRAP_WEDDING_ID,
      osnProfileId: VIEWER,
      role: "viewer",
      addedByOsnProfileId: OWNER,
      createdAt: Temporal.Now.instant(),
    })
    .run();
  const revisionOf = async (profile: string) => {
    const res = await wedding.send("/events", {}, profile);
    expect(res.status).toBe(200);
    return res.headers.get(HEADER);
  };
  return { ...wedding, revisionOf };
}

describe("the revision the events are answered at", () => {
  it.each([
    ["an owner", OWNER],
    ["a viewer", VIEWER],
  ])("is the change head, for %s, and moves with each apply and revert", async (_, profile) => {
    const { apply, saveEvents, post, head, revisionOf } = build();
    expect(await revisionOf(profile)).toBe(await head());
    await apply({ eventsCsv: EVENTS_SHEET });
    const uploaded = await revisionOf(profile);
    expect(uploaded).toBe(await head());

    const changeId = await saveEvents((wire) =>
      wire.map((event) => Object.assign(event, { address: "2 Sample Street" })),
    );
    const edited = await revisionOf(profile);
    expect(edited).toBe(await head());
    expect((await post("revert", { changeId })).status).toBe(200);
    const reverted = await revisionOf(profile);
    expect(reverted).toBe(await head());
    expect(new Set([uploaded, edited, reverted]).size).toBe(3);
  });

  it("costs no query of its own", async () => {
    const { db, apply, send } = build();
    await apply({ eventsCsv: EVENTS_SHEET });
    const statements = recordStatements(db);
    await send("/events");
    const reads = statements.map(({ sql }) => sql);
    expect(reads.filter((sql) => /from "weddings"/.test(sql))).toHaveLength(1);
    expect(reads).toHaveLength(2);
  });

  it("is not told to a caller with no seat", async () => {
    const { send } = build();
    const res = await send("/events", {}, "usr_stranger");
    expect(res.status).toBe(403);
    expect(res.headers.has(HEADER)).toBe(false);
  });

  it("is not told of a wedding there is not", async () => {
    const { app } = build();
    const res = await appRequest(app, "/api/organiser/weddings/wed_unknown/events", {
      headers: { Authorization: `Bearer ${await auth.sign(OWNER)}` },
    });
    expect(res.status).toBe(404);
    expect(res.headers.has(HEADER)).toBe(false);
  });

  it("can be read by a script on the portal's origin, and by no other", async () => {
    const { app } = build();
    const exposed = async (Origin: string) => {
      const res = await appRequest(app, `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/events`, {
        headers: { Origin, Authorization: `Bearer ${await auth.sign(OWNER)}` },
      });
      return {
        origin: res.headers.get("access-control-allow-origin"),
        headers: res.headers.get("access-control-expose-headers")?.toLowerCase().split(/,\s*/),
      };
    };
    const own = await exposed(TEST_ORIGIN);
    expect(own.origin).toBe(TEST_ORIGIN);
    expect(own.headers).toContain(HEADER);
    expect((await exposed("https://elsewhere.example")).origin).toBeNull();
  });
});
