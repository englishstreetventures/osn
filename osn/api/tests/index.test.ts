import { organisations } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { describe, it, expect, beforeAll } from "vitest";

import { createApp, type App } from "../src/app";
import { buildAppDeps } from "../src/build-deps";
import { createInMemoryCoordination } from "../src/lib/coordination/memory";
import { osnLoggerLayer } from "../src/observability";
import { createAuthService } from "../src/services/auth";
import { settledHandle } from "./helpers/background";
import { createTestLayer, createTestLayerWithSqlite } from "./helpers/db";
import { registerThroughRoutes } from "./helpers/registration";

async function buildWorkersApp(): Promise<App> {
  const dbAndEmailLayer = createTestLayer();
  const built = await buildAppDeps(
    { OSN_ISSUER_URL: "http://localhost:4000" },
    {
      coordination: () => createInMemoryCoordination(),
      dbAndEmailLayer,
      observabilityLayer: osnLoggerLayer,
      includeObservabilityPlugin: false,
    },
  );
  expect(built.deps.includeObservabilityPlugin).toBe(false);
  expect(built.deps.observabilityLayer).toBe(osnLoggerLayer);
  return createApp(built.deps);
}

describe("OSN auth server (Workers-shaped factory wiring)", () => {
  let app: App;
  beforeAll(async () => {
    app = await buildWorkersApp();
  });

  describe("GET /health", () => {
    it("returns ok status from shared observability health route", async () => {
      const res = await app.handle(new Request("http://localhost/health"));
      expect(res.status).toBe(200);
      const json = (await res.json()) as { status: string; service: string };
      expect(json.status).toBe("ok");
      expect(json.service).toBe("osn-api");
    });
  });

  describe("GET /.well-known/openid-configuration", () => {
    it("returns OIDC discovery document", async () => {
      const res = await app.handle(
        new Request("http://localhost/.well-known/openid-configuration"),
      );
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        issuer: string;
        token_endpoint: string;
        grant_types_supported: string[];
      };
      expect(json.issuer).toContain("localhost");
      expect(json.token_endpoint).toContain("/oidc/token");
      expect(json.grant_types_supported).toEqual(["authorization_code", "refresh_token"]);
    });
  });
});

describe("the billing binding, through the app's own wiring", () => {
  it("DELETE /organisations/:handle sends the organisation's forget straight away", async () => {
    const dbAndEmailLayer = createTestLayer();
    const calls: string[] = [];
    const built = await buildAppDeps(
      { OSN_ISSUER_URL: "https://id.musubi.social", OSN_CORS_ORIGIN: "https://musubi.social" },
      {
        coordination: () => createInMemoryCoordination(),
        dbAndEmailLayer,
        observabilityLayer: osnLoggerLayer,
        includeObservabilityPlugin: false,
        billing: {
          forget: async (ref) => {
            calls.push(ref);
            return { ok: true, forgotten: true };
          },
        },
      },
    );
    const app = createApp(built.deps);
    const run = <A>(effect: Effect.Effect<A, unknown, Db>): Promise<A> =>
      Effect.runPromise(
        effect.pipe(Effect.provide(dbAndEmailLayer)) as Effect.Effect<A, never, never>,
      );
    const auth = createAuthService(built.deps.authConfig);
    const user = await run(auth.registerProfile("alice@example.com", "alice"));
    const { accessToken } = await run(
      auth.issueTokens(user.id, user.accountId, user.email, user.handle, user.displayName),
    );
    const created = await app.handle(
      new Request("https://id.musubi.social/organisations", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
          Origin: "https://musubi.social",
        },
        body: JSON.stringify({ handle: "acme", name: "Acme" }),
      }),
    );
    expect(created.status).toBe(201);
    const [organisation] = await run(
      Effect.gen(function* () {
        const { db } = yield* Db;
        return yield* Effect.promise(() =>
          db
            .select({ id: organisations.id })
            .from(organisations)
            .where(eq(organisations.handle, "acme")),
        );
      }),
    );

    const deleted = await settledHandle(
      app,
      new Request("https://id.musubi.social/organisations/acme", {
        method: "DELETE",
        headers: { Authorization: `Bearer ${accessToken}`, Origin: "https://musubi.social" },
      }),
    );

    expect(deleted.status).toBe(200);
    expect(calls).toEqual([`https://id.musubi.social:${organisation!.id}`]);
  });
});

describe("cire's client id, through the app's own wiring", () => {
  it("GET /authorize signs a person of two profiles in to a client that names no app as their main one", async () => {
    const { layer, sqlite, email } = createTestLayerWithSqlite();
    const built = await buildAppDeps(
      { OSN_ENV: "local", TRUSTED_PROXY_COUNT: "1", CIRE_OIDC_CLIENT_ID: " cid_portal " },
      {
        coordination: () => createInMemoryCoordination(),
        dbAndEmailLayer: layer,
        observabilityLayer: osnLoggerLayer,
        includeObservabilityPlugin: false,
      },
    );
    const app = createApp(built.deps);
    const headers = { origin: "http://localhost:1422", "x-forwarded-for": "203.0.113.7" };
    const { cookie, profileId } = await registerThroughRoutes(
      app,
      () => email.recorded(),
      "ada@example.com",
      "ada",
      { headers },
    );
    sqlite.run(
      `INSERT INTO users (id, account_id, handle, is_default, created_at, updated_at)
       SELECT 'usr_ada_second', account_id, 'ada_second', 0, created_at + 60, updated_at FROM users`,
    );
    sqlite.run(
      `INSERT INTO oauth_clients
         (id, client_id, name, redirect_uris, sector_identifier, is_first_party, created_at)
       VALUES ('oc_portal', 'cid_portal', 'Portal', '["https://portal.example/cb"]', 'portal.example', 1, 0)`,
    );

    const query = new URLSearchParams({
      client_id: "cid_portal",
      redirect_uri: "https://portal.example/cb",
      response_type: "code",
      scope: "openid",
      code_challenge: "c".repeat(43),
      code_challenge_method: "S256",
    });
    const res = await app.handle(
      new Request(`http://localhost/authorize?${query}`, { headers: { ...headers, cookie } }),
    );

    expect(res.status).toBe(302);
    const target = new URL(res.headers.get("location")!);
    expect(target.origin + target.pathname).toBe("https://portal.example/cb");
    expect(target.searchParams.get("code")).toMatch(/^cod_/);
    expect(sqlite.query("SELECT profile_id FROM oauth_authorization_codes").all()).toEqual([
      { profile_id: profileId },
    ]);
  });
});
