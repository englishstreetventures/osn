import { describe, it, expect } from "bun:test";

import { families } from "@cire/db";
import { Effect } from "effect";
import { Elysia } from "elysia";

import { DbService } from "../../src/db";
import { createDb, seedDb } from "../../src/db/setup";
import { sessionAuth } from "../../src/middleware/auth";
import { sessionService } from "../../src/services/session";

function buildApp(secureCookies = false) {
  const db = createDb(":memory:");
  seedDb(db);
  const app = new Elysia({ aot: false })
    .use(sessionAuth(db, secureCookies))
    .get("/private", ({ familyId }) => ({ familyId }));
  return { app, db };
}

describe("sessionAuth middleware", () => {
  it("returns 401 when there is no Cookie header", async () => {
    const { app } = buildApp();
    const res = await app.fetch(new Request("http://localhost/private"));
    expect(res.status).toBe(401);
  });

  it("returns 401 when the Cookie header has no cire_session entry", async () => {
    const { app } = buildApp();
    const res = await app.fetch(
      new Request("http://localhost/private", {
        headers: { Cookie: "other=foo; pref=dark" },
      }),
    );
    expect(res.status).toBe(401);
  });

  it("returns 401 for an unknown session token", async () => {
    const { app } = buildApp();
    const res = await app.fetch(
      new Request("http://localhost/private", {
        headers: { Cookie: "cire_session=not-a-real-token" },
      }),
    );
    expect(res.status).toBe(401);
  });

  it("returns 401 for an expired token", async () => {
    const { app, db } = buildApp();
    const [first] = db.select({ id: families.id }).from(families).all();
    const familyId = first!.id;
    const { token } = await Effect.runPromise(
      sessionService.create(familyId, 0).pipe(Effect.provideService(DbService, db)),
    );
    const res = await app.fetch(
      new Request("http://localhost/private", {
        headers: { Cookie: `cire_session=${token}` },
      }),
    );
    expect(res.status).toBe(401);
  });
});

describe("sessionAuth with secureCookies: true", () => {
  it("accepts a live __Host-cire_session cookie and rejects legacy unprefixed or unknown tokens", async () => {
    const { app, db } = buildApp(true);
    const [first] = db.select({ id: families.id }).from(families).all();
    const familyId = first!.id;
    const { token } = await Effect.runPromise(
      sessionService.create(familyId, 3600).pipe(Effect.provideService(DbService, db)),
    );

    const ok = await app.fetch(
      new Request("http://localhost/private", {
        headers: { Cookie: `__Host-cire_session=${token}` },
      }),
    );
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ familyId });

    const refusedLegacy = await app.fetch(
      new Request("http://localhost/private", {
        headers: { Cookie: `cire_session=${token}` },
      }),
    );
    expect(refusedLegacy.status).toBe(401);

    const unknownHost = await app.fetch(
      new Request("http://localhost/private", {
        headers: { Cookie: "__Host-cire_session=not-a-real-token" },
      }),
    );
    expect(unknownHost.status).toBe(401);
  });
});
