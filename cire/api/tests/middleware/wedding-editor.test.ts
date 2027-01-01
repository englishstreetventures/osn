import { describe, it, expect } from "bun:test";

import { weddingHosts } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { Elysia } from "elysia";

import { createDb } from "../../src/db/setup";
import { weddingEditor } from "../../src/middleware/wedding-editor";
import { appRequest, jsonBody } from "../test-helpers";
import { storedBeforeGuard } from "../test-helpers/stored-before-guard";
import { insertWedding } from "../test-helpers/wedding";

const WEDDING_ID = "wed_alice";
const OWNER = "usr_alice";
const EDITOR = "usr_bob";
const VIEWER = "usr_carol";
const LEGACY_HOST = "usr_dora";
const HELPER = "usr_erin";

function buildDb() {
  const db = createDb(":memory:");
  const now = Temporal.Now.instant();
  insertWedding(db, {
    id: WEDDING_ID,
    slug: "alice-wedding",
    displayName: "Alice's Wedding",
    createdAt: now,
    updatedAt: now,
    owners: [OWNER],
  });
  db.insert(weddingHosts)
    .values({
      id: "whost_bob",
      weddingId: WEDDING_ID,
      osnProfileId: EDITOR,
      addedByOsnProfileId: OWNER,
      role: "editor",
      createdAt: now,
    })
    .run();
  db.insert(weddingHosts)
    .values({
      id: "whost_carol",
      weddingId: WEDDING_ID,
      osnProfileId: VIEWER,
      addedByOsnProfileId: OWNER,
      role: "viewer",
      createdAt: now,
    })
    .run();
  db.insert(weddingHosts)
    .values({
      id: "whost_helper",
      weddingId: WEDDING_ID,
      osnProfileId: HELPER,
      addedByOsnProfileId: OWNER,
      role: "helper",
      createdAt: now,
    })
    .run();
  storedBeforeGuard(db.$client, "wedding_hosts_role_values", () =>
    db
      .insert(weddingHosts)
      .values({
        id: "whost_dora",
        weddingId: WEDDING_ID,
        osnProfileId: LEGACY_HOST,
        addedByOsnProfileId: OWNER,
        role: "host",
        createdAt: now,
      })
      .run(),
  );
  return db;
}

function buildApp(profileId?: string) {
  const db = buildDb();
  return new Elysia()
    .derive(() => ({ osnProfileId: profileId }))
    .group("/weddings/:weddingId", (group) =>
      group.use(weddingEditor(db)).get("/probe", ({ weddingId, weddingIsOwner, weddingRole }) => ({
        weddingId,
        weddingIsOwner,
        weddingRole,
      })),
    );
}

describe("weddingEditor", () => {
  it("admits the owner", async () => {
    const app = buildApp(OWNER);
    const res = await appRequest(app, `/weddings/${WEDDING_ID}/probe`);
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({
      weddingId: WEDDING_ID,
      weddingIsOwner: true,
      weddingRole: "owner",
    });
  });

  it("admits an editor co-host", async () => {
    const app = buildApp(EDITOR);
    const res = await appRequest(app, `/weddings/${WEDDING_ID}/probe`);
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({
      weddingId: WEDDING_ID,
      weddingIsOwner: false,
      weddingRole: "editor",
    });
  });

  it("admits a legacy 'host' seat as an editor (normalisation)", async () => {
    const app = buildApp(LEGACY_HOST);
    const res = await appRequest(app, `/weddings/${WEDDING_ID}/probe`);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { weddingRole: string }).weddingRole).toBe("editor");
  });

  it("rejects a viewer co-host with 403 read_only_role", async () => {
    const app = buildApp(VIEWER);
    const res = await appRequest(app, `/weddings/${WEDDING_ID}/probe`);
    expect(res.status).toBe(403);
    expect(await jsonBody(res)).toEqual({ error: "read_only_role" });
  });

  it("REFUSES a helper with 403 forbidden, not read_only_role", async () => {
    const app = buildApp(HELPER);
    const res = await appRequest(app, `/weddings/${WEDDING_ID}/probe`);
    expect(res.status).toBe(403);
    expect(await jsonBody(res)).toEqual({ error: "forbidden" });
  });

  it("returns 403 forbidden for a stranger (neither owner nor host)", async () => {
    const app = buildApp("usr_mallory");
    const res = await appRequest(app, `/weddings/${WEDDING_ID}/probe`);
    expect(res.status).toBe(403);
    expect(await jsonBody(res)).toEqual({ error: "forbidden" });
  });

  it("returns 404 when the wedding does not exist", async () => {
    const app = buildApp(OWNER);
    const res = await appRequest(app, "/weddings/wed_nope/probe");
    expect(res.status).toBe(404);
    expect(await jsonBody(res)).toEqual({ error: "wedding_not_found" });
  });

  it("returns 401 when no osnProfileId was derived upstream", async () => {
    const app = buildApp(undefined);
    const res = await appRequest(app, `/weddings/${WEDDING_ID}/probe`);
    expect(res.status).toBe(401);
  });

  it("derives the wedding's slug for the owner and an editor co-host alike", async () => {
    const db = buildDb();
    const slugApp = (profileId: string) =>
      new Elysia()
        .derive(() => ({ osnProfileId: profileId }))
        .group("/weddings/:weddingId", (group) =>
          group.use(weddingEditor(db)).get("/probe", ({ weddingSlug }) => ({ weddingSlug })),
        );
    const asOwner = await appRequest(slugApp(OWNER), `/weddings/${WEDDING_ID}/probe`);
    const asEditor = await appRequest(slugApp(EDITOR), `/weddings/${WEDDING_ID}/probe`);
    expect(await jsonBody(asOwner)).toEqual({ weddingSlug: "alice-wedding" });
    expect(await jsonBody(asEditor)).toEqual({ weddingSlug: "alice-wedding" });
  });
});
