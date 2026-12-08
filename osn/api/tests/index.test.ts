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
import { createTestLayer } from "./helpers/db";

/**
 * Builds the app through createApp with the wiring src/index.ts's buildAll
 * uses — includeObservabilityPlugin: false and the redacting osnLoggerLayer —
 * and checks that it still mounts GET /health and the OIDC discovery document.
 */
async function buildWorkersApp(): Promise<App> {
  const dbAndEmailLayer = createTestLayer();
  // OSN_ENV unset ⇒ local: no secret requirements, localhost issuer/CORS
  // defaults, no Secure cookies — exactly the local `wrangler dev` env.
  const built = await buildAppDeps(
    { OSN_ISSUER_URL: "http://localhost:4000" },
    {
      coordination: () => createInMemoryCoordination(),
      dbAndEmailLayer,
      observabilityLayer: osnLoggerLayer,
      includeObservabilityPlugin: false,
    },
  );
  // The Workers wiring omits the per-request observability plugin and uses the
  // redacting logger.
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
      // healthRoutes stay mounted with includeObservabilityPlugin: false.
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

/**
 * The billing binding the Workers entry passes reaches the organisation
 * routes through `buildAppDeps` and `createApp`: the owner's delete sends the
 * deleted organisation's forget at once, not on the next cron run.
 */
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
