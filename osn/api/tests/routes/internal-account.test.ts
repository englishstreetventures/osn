import { accounts, serviceAccounts, serviceAccountKeys } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import type { Db as DbTag } from "@osn/db/service";
import {
  generateArcKeyPair,
  exportKeyToJwk,
  createArcToken,
  clearPublicKeyCache,
} from "@shared/crypto";
import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { describe, it, expect, beforeEach, beforeAll } from "vitest";

import { now as clockNow, toDbDate, toEpochSeconds } from "../../src/lib/clock";
import { createInternalAccountRoutes } from "../../src/routes/internal-account";
import { createAuthService } from "../../src/services/auth";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { createTestLayer } from "../helpers/db";

let config: Awaited<ReturnType<typeof makeTestAuthConfig>>;

beforeAll(async () => {
  config = await makeTestAuthConfig();
});

describe("internal account emails", () => {
  let layer: ReturnType<typeof createTestLayer>;
  let app: ReturnType<typeof createInternalAccountRoutes>;
  let auth: ReturnType<typeof createAuthService>;

  const runWithLayer = <A>(eff: Effect.Effect<A, unknown, DbTag>): Promise<A> =>
    Effect.runPromise(eff.pipe(Effect.provide(layer)) as Effect.Effect<A, never, never>);

  async function setupArcToken(scopes: string, serviceId = "cire-api"): Promise<string> {
    const kp = await generateArcKeyPair();
    const pubJwk = await exportKeyToJwk(kp.publicKey);
    const now = toDbDate(clockNow());
    const keyId = crypto.randomUUID();

    await runWithLayer(
      Effect.gen(function* () {
        const { db } = yield* Db;
        yield* Effect.promise(() =>
          db
            .insert(serviceAccounts)
            .values({
              serviceId,
              allowedScopes: scopes,
              createdAt: now,
              updatedAt: now,
            })
            .onConflictDoUpdate({
              target: serviceAccounts.serviceId,
              set: { allowedScopes: scopes },
            }),
        );
        yield* Effect.promise(() =>
          db.insert(serviceAccountKeys).values({
            keyId,
            serviceId,
            publicKeyJwk: pubJwk,
            registeredAt: now,
            expiresAt: null,
            revokedAt: null,
          }),
        );
      }),
    );

    return createArcToken(kp.privateKey, {
      iss: serviceId,
      aud: "osn-api",
      scope: scopes,
      kid: keyId,
    });
  }

  async function post(token: string | null, profileIds: string[]): Promise<Response> {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (token) headers.Authorization = `ARC ${token}`;
    return app.handle(
      new Request("http://localhost/internal/accounts/emails", {
        method: "POST",
        headers,
        body: JSON.stringify({ profile_ids: profileIds }),
      }),
    );
  }

  beforeEach(() => {
    clearPublicKeyCache();
    layer = createTestLayer();
    app = createInternalAccountRoutes(config, layer);
    auth = createAuthService(config);
  });

  it("returns 401 without an authorization header", async () => {
    const res = await post(null, ["usr_anything"]);
    expect(res.status).toBe(401);
  });

  it("returns 401 for a token carrying a different scope", async () => {
    const token = await setupArcToken("graph:read");
    const res = await post(token, ["usr_anything"]);
    expect(res.status).toBe(401);
  });

  it("returns 401 for a correctly scoped token issued by another service", async () => {
    const user = await runWithLayer(auth.registerProfile("couple@example.com", "couple"));
    const token = await setupArcToken("account:email-read", "pulse-api");

    const res = await post(token, [user.id]);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Unauthorized" });
  });

  it("returns the address of the account owning a known profile", async () => {
    const user = await runWithLayer(auth.registerProfile("couple@example.com", "couple"));
    const token = await setupArcToken("account:email-read");

    const res = await post(token, [user.id]);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      emails: [{ profile_id: user.id, email: "couple@example.com" }],
    });
  });

  it("answers an unknown id exactly as it answers a tombstoned one", async () => {
    const user = await runWithLayer(auth.registerProfile("gone@example.com", "gone"));
    await runWithLayer(
      Effect.gen(function* () {
        const { db } = yield* Db;
        yield* Effect.promise(() =>
          db
            .update(accounts)
            .set({ deletedAt: toEpochSeconds(clockNow()) })
            .where(eq(accounts.email, "gone@example.com")),
        );
      }),
    );
    const token = await setupArcToken("account:email-read");

    const tombstoned = await post(token, [user.id]);
    const unknown = await post(token, ["usr_neverexisted"]);

    expect(tombstoned.status).toBe(200);
    expect(unknown.status).toBe(200);
    expect(await tombstoned.json()).toEqual({ emails: [] });
    expect(await unknown.json()).toEqual({ emails: [] });
  });

  it("rejects a request over the id cap before reading anything", async () => {
    const token = await setupArcToken("account:email-read");
    const res = await post(
      token,
      Array.from({ length: 101 }, (_, i) => `usr_${i}`),
    );
    expect(res.status).toBe(422);
  });
});

describe("internal app enrolment writes", () => {
  let layer: ReturnType<typeof createTestLayer>;
  let app: ReturnType<typeof createInternalAccountRoutes>;

  const runWithLayer = <A>(eff: Effect.Effect<A, unknown, DbTag>): Promise<A> =>
    Effect.runPromise(eff.pipe(Effect.provide(layer)) as Effect.Effect<A, never, never>);

  async function tokenFor(serviceId: string): Promise<string> {
    const scopes = "app-enrollment:write";
    const kp = await generateArcKeyPair();
    const pubJwk = await exportKeyToJwk(kp.publicKey);
    const now = toDbDate(clockNow());
    const keyId = crypto.randomUUID();
    await runWithLayer(
      Effect.gen(function* () {
        const { db } = yield* Db;
        yield* Effect.promise(() =>
          db
            .insert(serviceAccounts)
            .values({ serviceId, allowedScopes: scopes, createdAt: now, updatedAt: now })
            .onConflictDoUpdate({
              target: serviceAccounts.serviceId,
              set: { allowedScopes: scopes },
            }),
        );
        yield* Effect.promise(() =>
          db.insert(serviceAccountKeys).values({
            keyId,
            serviceId,
            publicKeyJwk: pubJwk,
            registeredAt: now,
            expiresAt: null,
            revokedAt: null,
          }),
        );
      }),
    );
    return createArcToken(kp.privateKey, {
      iss: serviceId,
      aud: "osn-api",
      scope: scopes,
      kid: keyId,
    });
  }

  async function seedAccount(): Promise<string> {
    const accountId = "acc_" + crypto.randomUUID().replace(/-/g, "").slice(0, 12);
    const now = toDbDate(clockNow());
    await runWithLayer(
      Effect.gen(function* () {
        const { db } = yield* Db;
        yield* Effect.promise(() =>
          db.insert(accounts).values({
            id: accountId,
            email: `${accountId}@example.com`,
            passkeyUserId: crypto.randomUUID(),
            createdAt: now,
            updatedAt: now,
          }),
        );
      }),
    );
    return accountId;
  }

  const send = (path: "join" | "leave", token: string, body: object) =>
    app.handle(
      new Request(`http://localhost/internal/app-enrollment/${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", Authorization: `ARC ${token}` },
        body: JSON.stringify(body),
      }),
    );

  beforeEach(() => {
    clearPublicKeyCache();
    layer = createTestLayer();
    app = createInternalAccountRoutes(config, layer);
  });

  it.each(["join", "leave"] as const)(
    "%s refuses a service writing another app's enrolment, and admits its own",
    async (path) => {
      const accountId = await seedAccount();
      const pulse = await tokenFor("pulse-api");

      const other = await send(path, pulse, { account_id: accountId, app: "zap" });
      expect(other.status).toBe(401);

      const own = await send(path, pulse, { account_id: accountId, app: "pulse" });
      expect(own.status).toBe(200);
    },
  );

  it("refuses a service that is not an app", async () => {
    const accountId = await seedAccount();
    const cire = await tokenFor("cire-api");
    const res = await send("join", cire, { account_id: accountId, app: "pulse" });
    expect(res.status).toBe(401);
  });
});
