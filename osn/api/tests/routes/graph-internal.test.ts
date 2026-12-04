import { accounts, serviceAccounts, serviceAccountKeys, users } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import type { Db as DbTag } from "@osn/db/service";
import {
  generateArcKeyPair,
  exportKeyToJwk,
  createArcToken,
  clearPublicKeyCache,
} from "@shared/crypto";
import { eq } from "drizzle-orm";
import { Effect, Layer, Logger } from "effect";
import { Elysia } from "elysia";
import { describe, it, expect, beforeEach, afterEach, beforeAll, vi } from "vitest";

import { osnLoggerLayer } from "../../src/observability";
import { createInternalGraphRoutes } from "../../src/routes/graph-internal";
import { createAuthService } from "../../src/services/auth";
import { createGraphService } from "../../src/services/graph";
import { makeTestAuthConfig } from "../helpers/auth-config";
import {
  createCapturingTestLayer,
  createTestLayer,
  createTestLayerWithSqlite,
} from "../helpers/db";

let config: Awaited<ReturnType<typeof makeTestAuthConfig>>;

beforeAll(async () => {
  config = await makeTestAuthConfig();
});

/** One structured log line, as `Logger.formatStructured` writes it. */
type LogLine = { level: string; message: unknown; annotations: Record<string, unknown> };

/** A logger layer that keeps every line in `lines`. */
const keepLines = (lines: LogLine[]): Layer.Layer<never> =>
  Logger.layer([Logger.map(Logger.formatStructured, (line) => void lines.push(line))]);

/** The error lines the routes wrote. */
const errorLines = (lines: LogLine[]): LogLine[] => lines.filter((line) => line.level === "ERROR");

describe("internal graph routes (ARC-protected)", () => {
  let layer: ReturnType<typeof createTestLayer>;
  let app: ReturnType<typeof createInternalGraphRoutes>;
  let auth: ReturnType<typeof createAuthService>;
  let graph: ReturnType<typeof createGraphService>;

  const runWithLayer = <A>(eff: Effect.Effect<A, unknown, DbTag>): Promise<A> =>
    Effect.runPromise(eff.pipe(Effect.provide(layer)) as Effect.Effect<A, never, never>);

  /** Register a service account and return a valid ARC token for it. */
  async function setupArcService(
    serviceId: string = "pulse-api",
    scopes: string = "graph:read",
    audience: string = "osn-api",
  ): Promise<{ token: string; keyPair: CryptoKeyPair; keyId: string }> {
    const kp = await generateArcKeyPair();
    const pubJwk = await exportKeyToJwk(kp.publicKey);
    const now = new Date();
    const keyId = crypto.randomUUID();

    await runWithLayer(
      Effect.gen(function* () {
        const { db } = yield* Db;
        yield* Effect.tryPromise({
          try: () =>
            db.insert(serviceAccounts).values({
              serviceId,
              allowedScopes: scopes,
              createdAt: now,
              updatedAt: now,
            }),
          catch: (e) => e,
        });
        yield* Effect.tryPromise({
          try: () =>
            db.insert(serviceAccountKeys).values({
              keyId,
              serviceId,
              publicKeyJwk: pubJwk,
              registeredAt: now,
              expiresAt: null,
              revokedAt: null,
            }),
          catch: (e) => e,
        });
      }),
    );

    const token = await createArcToken(kp.privateKey, {
      iss: serviceId,
      aud: audience,
      scope: scopes,
      kid: keyId,
    });

    return { token, keyPair: kp, keyId };
  }

  /** Register a user in the OSN DB. */
  async function registerProfile(email: string, handle: string): Promise<string> {
    const user = await runWithLayer(auth.registerProfile(email, handle));
    return user.id;
  }

  /** The account that owns a profile, read from `users`. */
  async function accountIdOf(profileId: string): Promise<string> {
    const rows = await runWithLayer(
      Effect.gen(function* () {
        const { db } = yield* Db;
        return yield* Effect.tryPromise({
          try: () =>
            db.select({ accountId: users.accountId }).from(users).where(eq(users.id, profileId)),
          catch: (e) => e,
        });
      }),
    );
    return rows[0]!.accountId;
  }

  beforeEach(() => {
    clearPublicKeyCache();
    layer = createTestLayer();
    app = createInternalGraphRoutes(layer);
    auth = createAuthService(config);
    graph = createGraphService();
  });

  // -------------------------------------------------------------------------
  // ARC auth guard
  // -------------------------------------------------------------------------

  describe("ARC auth guard", () => {
    it("returns 401 without authorization header", async () => {
      const res = await app.handle(
        new Request("http://localhost/graph/internal/either-blocked?profileA=a&profileB=b"),
      );
      expect(res.status).toBe(401);
    });

    it("returns 401 with Bearer token instead of ARC token", async () => {
      const res = await app.handle(
        new Request("http://localhost/graph/internal/either-blocked?profileA=a&profileB=b", {
          headers: { Authorization: "Bearer some-jwt" },
        }),
      );
      expect(res.status).toBe(401);
    });

    it("returns 401 with invalid ARC token", async () => {
      const res = await app.handle(
        new Request("http://localhost/graph/internal/either-blocked?profileA=a&profileB=b", {
          headers: { Authorization: "ARC not-a-valid-token" },
        }),
      );
      expect(res.status).toBe(401);
    });

    it("returns 401 with unregistered service", async () => {
      const kp = await generateArcKeyPair();
      const token = await createArcToken(kp.privateKey, {
        iss: "unknown-service",
        aud: "osn-api",
        scope: "graph:read",
        kid: "no-such-key",
      });

      const res = await app.handle(
        new Request("http://localhost/graph/internal/either-blocked?profileA=a&profileB=b", {
          headers: { Authorization: `ARC ${token}` },
        }),
      );
      expect(res.status).toBe(401);
    });

    it("returns 401 with wrong audience", async () => {
      const { keyPair: kp, keyId } = await setupArcService("pulse-api", "graph:read", "osn-api");
      // Create token with wrong audience
      const badToken = await createArcToken(kp.privateKey, {
        iss: "pulse-api",
        aud: "wrong-service",
        scope: "graph:read",
        kid: keyId,
      });

      const res = await app.handle(
        new Request("http://localhost/graph/internal/either-blocked?profileA=a&profileB=b", {
          headers: { Authorization: `ARC ${badToken}` },
        }),
      );
      expect(res.status).toBe(401);
    });

    it("returns 401 with wrong scope", async () => {
      const { keyPair: kp, keyId } = await setupArcService("pulse-api", "graph:read", "osn-api");
      // Create token with wrong scope (service is only allowed graph:read)
      const badToken = await createArcToken(kp.privateKey, {
        iss: "pulse-api",
        aud: "osn-api",
        scope: "graph:write",
        kid: keyId,
      });

      const res = await app.handle(
        new Request("http://localhost/graph/internal/either-blocked?profileA=a&profileB=b", {
          headers: { Authorization: `ARC ${badToken}` },
        }),
      );
      expect(res.status).toBe(401);
    });

    it("returns 401 with expired ARC token", async () => {
      const { keyPair: kp, keyId } = await setupArcService("pulse-api", "graph:read", "osn-api");
      // Create token with minimum TTL (1 second)
      const expiredToken = await createArcToken(
        kp.privateKey,
        { iss: "pulse-api", aud: "osn-api", scope: "graph:read", kid: keyId },
        1,
      );

      // The verifier reads `Date`, so moving it 2 s on expires the token.
      vi.useFakeTimers({ toFake: ["Date"] });
      try {
        vi.setSystemTime(Date.now() + 2_000);
        const res = await app.handle(
          new Request("http://localhost/graph/internal/either-blocked?profileA=a&profileB=b", {
            headers: { Authorization: `ARC ${expiredToken}` },
          }),
        );
        expect(res.status).toBe(401);
      } finally {
        vi.useRealTimers();
      }
    });

    it("rejects missing ARC token on all endpoints", async () => {
      const endpoints = [
        { url: "/graph/internal/either-blocked?profileA=a&profileB=b", method: "GET" },
        { url: "/graph/internal/connection-status?viewerId=a&targetId=b", method: "GET" },
        { url: "/graph/internal/connections?profileId=a", method: "GET" },
        {
          url: "/graph/internal/profile-displays",
          method: "POST",
          body: JSON.stringify({ profileIds: ["a"] }),
        },
        { url: "/graph/internal/profile-account?profileId=a", method: "GET" },
        { url: "/graph/internal/profile-by-handle?handle=alice", method: "GET" },
        { url: "/graph/internal/profile-search?prefix=al", method: "GET" },
        { url: "/graph/internal/connection-search?profileId=a", method: "GET" },
      ];

      for (const ep of endpoints) {
        const init: RequestInit = { method: ep.method };
        if (ep.body) {
          init.headers = { "Content-Type": "application/json" };
          init.body = ep.body;
        }
        // eslint-disable-next-line no-await-in-loop -- sequential endpoint verification
        const res = await app.handle(new Request(`http://localhost${ep.url}`, init));
        expect(res.status, `expected 401 on ${ep.method} ${ep.url}`).toBe(401);
      }
    });

    it("succeeds with valid ARC token", async () => {
      const { token } = await setupArcService();

      const res = await app.handle(
        new Request("http://localhost/graph/internal/either-blocked?profileA=a&profileB=b", {
          headers: { Authorization: `ARC ${token}` },
        }),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { blocked: boolean };
      expect(body.blocked).toBe(false);
    });
  });

  // -------------------------------------------------------------------------
  // Fallback runtime with an observability layer
  // -------------------------------------------------------------------------

  // The logger layer is merged into the fallback runtime, the path production
  // never takes because it passes the shared `appRuntime`. A layer graph that
  // fails to build, or a merge that shadows the DB layer, shows as a failed
  // request, so a status check is enough and does not tie the test to log
  // format.
  describe("fallback runtime with a logger layer", () => {
    it("serves an ARC-authed request under the merged db + logger layer", async () => {
      const { token } = await setupArcService();
      const withLogger = createInternalGraphRoutes(layer, undefined, undefined, osnLoggerLayer);

      const res = await withLogger.handle(
        new Request("http://localhost/graph/internal/either-blocked?profileA=a&profileB=b", {
          headers: { Authorization: `ARC ${token}` },
        }),
      );

      expect(res.status).toBe(200);
    });

    it("still fails closed with no ARC token", async () => {
      // The error path is where a handler would actually log.
      const withLogger = createInternalGraphRoutes(layer, undefined, undefined, osnLoggerLayer);

      const res = await withLogger.handle(
        new Request("http://localhost/graph/internal/either-blocked?profileA=a&profileB=b"),
      );

      expect(res.status).toBe(401);
    });
  });

  // A handler's failure line goes through the same runtime as its query. When
  // that runtime will not build, the line cannot be written either; the route
  // must still answer its own 500, not let the rejection reach Elysia's
  // default handler.
  describe("a runtime that will not build", () => {
    const SECRET = "test-internal-secret";
    const unbuildable = Layer.effect(Db, Effect.die(new Error("no database")));

    const send = (method: string, path: string, body: unknown) =>
      createInternalGraphRoutes(unbuildable, undefined, SECRET).handle(
        new Request(`http://localhost${path}`, {
          method,
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${SECRET}` },
          body: JSON.stringify(body),
        }),
      );

    it("register-service answers 500 with the generic body", async () => {
      const kp = await generateArcKeyPair();
      const res = await send("POST", "/graph/internal/register-service", {
        serviceId: "zap-api",
        keyId: "key-unbuilt",
        publicKeyJwk: await exportKeyToJwk(kp.publicKey),
        allowedScopes: "graph:read",
      });

      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: "Request failed" });
    });

    // The failure line is built from the error's chain. An error whose chain
    // cannot be read still leaves the route answering its own generic 500.
    it("register-service answers 500 with the generic body when the error's chain cannot be read", async () => {
      const unreadable = {
        get cause(): unknown {
          throw new Error("unreadable chain text");
        },
      };
      const throwing = Layer.succeed(Db, {
        db: {
          select() {
            throw unreadable;
          },
        },
      } as never);
      const kp = await generateArcKeyPair();
      const res = await createInternalGraphRoutes(throwing, undefined, SECRET).handle(
        new Request("http://localhost/graph/internal/register-service", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${SECRET}` },
          body: JSON.stringify({
            serviceId: "zap-api",
            keyId: "key-unreadable",
            publicKeyJwk: await exportKeyToJwk(kp.publicKey),
            allowedScopes: "graph:read",
          }),
        }),
      );

      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: "Request failed" });
    });

    it("service-scopes answers 500 with the generic body", async () => {
      const res = await send("PUT", "/graph/internal/service-scopes/zap-api", {
        scopes: ["graph:read"],
      });

      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: "Request failed" });
    });
  });

  // Each ARC route answers its own 500 when its read fails, and writes one line
  // naming its route's pattern: never an id the caller sent in the query or
  // the body. The tables these routes read are dropped; the key tables the ARC
  // check reads stay, so every request reaches its handler's query.
  describe("an ARC route whose read fails", () => {
    const ids = {
      a: "usr_leakcheck_a",
      b: "usr_leakcheck_b",
      handle: "leakcheckhandle",
    };
    const requests: ReadonlyArray<
      readonly [string, string, string, Record<string, unknown> | undefined]
    > = [
      ["/graph/internal/either-blocked", "GET", `?profileA=${ids.a}&profileB=${ids.b}`, undefined],
      [
        "/graph/internal/connection-status",
        "GET",
        `?viewerId=${ids.a}&targetId=${ids.b}`,
        undefined,
      ],
      ["/graph/internal/connections", "GET", `?profileId=${ids.a}`, undefined],
      ["/graph/internal/profile-account", "GET", `?profileId=${ids.a}`, undefined],
      ["/graph/internal/profile-by-handle", "GET", `?handle=${ids.handle}`, undefined],
      [
        "/graph/internal/profile-search",
        "GET",
        `?prefix=${ids.handle}&requesterId=${ids.a}`,
        undefined,
      ],
      [
        "/graph/internal/connection-search",
        "GET",
        `?profileId=${ids.a}&q=${ids.handle}`,
        undefined,
      ],
      ["/graph/internal/profile-displays", "POST", "", { profileIds: [ids.a, ids.b] }],
    ];

    it.each(requests)(
      "%s answers 500 and logs its pattern, not the ids",
      async (route, method, query, body) => {
        const withSqlite = createTestLayerWithSqlite();
        layer = withSqlite.layer;
        const { token } = await setupArcService(
          "read-fails-svc",
          "graph:read,graph:resolve-account",
        );
        withSqlite.sqlite.run("PRAGMA foreign_keys = OFF");
        for (const table of ["users", "blocks", "connections"]) {
          withSqlite.sqlite.run(`DROP TABLE ${table}`);
        }
        const lines: LogLine[] = [];
        const routes = createInternalGraphRoutes(layer, undefined, undefined, keepLines(lines));

        const res = await routes.handle(
          new Request(`http://localhost${route}${query}`, {
            method,
            headers: {
              Authorization: `ARC ${token}`,
              ...(body ? { "Content-Type": "application/json" } : {}),
            },
            ...(body ? { body: JSON.stringify(body) } : {}),
          }),
        );

        expect(res.status).toBe(500);
        const answer = (await res.json()) as { error: string };
        expect(answer).toEqual({ error: expect.any(String) });
        expect(answer.error).not.toMatch(/no such table/);
        const failures = errorLines(lines).filter(
          (line) => line.message === "graph internal route failed",
        );
        expect(failures.map((line) => line.annotations)).toEqual([
          {
            route,
            error_class: expect.stringMatching(/SQLiteError$/),
            error_code: expect.stringMatching(/^SQLITE_/),
          },
        ]);
        const logged = JSON.stringify(lines);
        for (const id of Object.values(ids)) expect(logged).not.toContain(id);
      },
    );
  });

  // -------------------------------------------------------------------------
  // /graph/internal/either-blocked
  // -------------------------------------------------------------------------

  describe("GET /graph/internal/either-blocked", () => {
    it("returns false when neither user has blocked the other", async () => {
      const { token } = await setupArcService();
      const alice = await registerProfile("alice@example.com", "alice");
      const bob = await registerProfile("bob@example.com", "bob");

      const res = await app.handle(
        new Request(
          `http://localhost/graph/internal/either-blocked?profileA=${alice}&profileB=${bob}`,
          {
            headers: { Authorization: `ARC ${token}` },
          },
        ),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { blocked: boolean };
      expect(body.blocked).toBe(false);
    });

    it("returns true when one user has blocked the other", async () => {
      const { token } = await setupArcService();
      const alice = await registerProfile("alice@example.com", "alice");
      const bob = await registerProfile("bob@example.com", "bob");

      await runWithLayer(graph.blockProfile(alice, bob));

      const res = await app.handle(
        new Request(
          `http://localhost/graph/internal/either-blocked?profileA=${alice}&profileB=${bob}`,
          {
            headers: { Authorization: `ARC ${token}` },
          },
        ),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { blocked: boolean };
      expect(body.blocked).toBe(true);
    });

    it("detects reverse block direction", async () => {
      const { token } = await setupArcService();
      const alice = await registerProfile("alice@example.com", "alice");
      const bob = await registerProfile("bob@example.com", "bob");

      await runWithLayer(graph.blockProfile(bob, alice));

      // Query with alice as userA, bob as userB — should still detect the block
      const res = await app.handle(
        new Request(
          `http://localhost/graph/internal/either-blocked?profileA=${alice}&profileB=${bob}`,
          {
            headers: { Authorization: `ARC ${token}` },
          },
        ),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { blocked: boolean };
      expect(body.blocked).toBe(true);
    });
  });

  // -------------------------------------------------------------------------
  // /graph/internal/connection-status
  // -------------------------------------------------------------------------

  describe("GET /graph/internal/connection-status", () => {
    it("returns 'none' for unrelated users", async () => {
      const { token } = await setupArcService();
      const alice = await registerProfile("alice@example.com", "alice");
      const bob = await registerProfile("bob@example.com", "bob");

      const res = await app.handle(
        new Request(
          `http://localhost/graph/internal/connection-status?viewerId=${alice}&targetId=${bob}`,
          { headers: { Authorization: `ARC ${token}` } },
        ),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { status: string };
      expect(body.status).toBe("none");
    });

    it("returns 'connected' for connected users", async () => {
      const { token } = await setupArcService();
      const alice = await registerProfile("alice@example.com", "alice");
      const bob = await registerProfile("bob@example.com", "bob");

      await runWithLayer(graph.sendConnectionRequest(alice, bob));
      await runWithLayer(graph.acceptConnection(bob, alice));

      const res = await app.handle(
        new Request(
          `http://localhost/graph/internal/connection-status?viewerId=${alice}&targetId=${bob}`,
          { headers: { Authorization: `ARC ${token}` } },
        ),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { status: string };
      expect(body.status).toBe("connected");
    });

    it("returns 'pending_sent' to the requester and 'pending_received' to the addressee", async () => {
      const { token } = await setupArcService();
      const alice = await registerProfile("alice@example.com", "alice");
      const bob = await registerProfile("bob@example.com", "bob");

      await runWithLayer(graph.sendConnectionRequest(alice, bob));

      const statusOf = async (viewerId: string, targetId: string) => {
        const res = await app.handle(
          new Request(
            `http://localhost/graph/internal/connection-status?viewerId=${viewerId}&targetId=${targetId}`,
            { headers: { Authorization: `ARC ${token}` } },
          ),
        );
        expect(res.status).toBe(200);
        return ((await res.json()) as { status: string }).status;
      };
      expect(await statusOf(alice, bob)).toBe("pending_sent");
      expect(await statusOf(bob, alice)).toBe("pending_received");
    });
  });

  // -------------------------------------------------------------------------
  // /graph/internal/connections
  // -------------------------------------------------------------------------

  describe("GET /graph/internal/connections", () => {
    it("returns empty list for user with no connections", async () => {
      const { token } = await setupArcService();
      const alice = await registerProfile("alice@example.com", "alice");
      const bob = await registerProfile("bob@example.com", "bob");
      const carol = await registerProfile("carol@example.com", "carol");
      // A pending request from alice and an accepted pair she is not in: a list
      // that ignored the status or the profile would return one of them.
      await runWithLayer(graph.sendConnectionRequest(alice, bob));
      await runWithLayer(graph.sendConnectionRequest(bob, carol));
      await runWithLayer(graph.acceptConnection(carol, bob));

      const res = await app.handle(
        new Request(`http://localhost/graph/internal/connections?profileId=${alice}`, {
          headers: { Authorization: `ARC ${token}` },
        }),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { connectionIds: string[] };
      expect(body.connectionIds).toEqual([]);
    });

    it("returns connection IDs", async () => {
      const { token } = await setupArcService();
      const alice = await registerProfile("alice@example.com", "alice");
      const bob = await registerProfile("bob@example.com", "bob");

      await runWithLayer(graph.sendConnectionRequest(alice, bob));
      await runWithLayer(graph.acceptConnection(bob, alice));

      const res = await app.handle(
        new Request(`http://localhost/graph/internal/connections?profileId=${alice}`, {
          headers: { Authorization: `ARC ${token}` },
        }),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { connectionIds: string[] };
      expect(body.connectionIds).toContain(bob);
    });
  });

  // -------------------------------------------------------------------------
  // POST /graph/internal/profile-displays
  // -------------------------------------------------------------------------

  describe("POST /graph/internal/profile-displays", () => {
    it("returns empty array for empty input", async () => {
      const { token } = await setupArcService();

      const res = await app.handle(
        new Request("http://localhost/graph/internal/profile-displays", {
          method: "POST",
          headers: {
            Authorization: `ARC ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ profileIds: [] }),
        }),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { profiles: unknown[] };
      expect(body.profiles).toEqual([]);
    });

    it("returns user display metadata", async () => {
      const { token } = await setupArcService();
      const alice = await registerProfile("alice@example.com", "alice");

      const res = await app.handle(
        new Request("http://localhost/graph/internal/profile-displays", {
          method: "POST",
          headers: {
            Authorization: `ARC ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ profileIds: [alice] }),
        }),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        profiles: {
          id: string;
          handle: string;
          displayName: string | null;
          avatarUrl: string | null;
        }[];
      };
      expect(body.profiles).toHaveLength(1);
      expect(body.profiles[0].id).toBe(alice);
      expect(body.profiles[0].handle).toBe("alice");
    });
  });

  describe("POST /graph/internal/profile-displays — a large batch", () => {
    it("binds 150 ids as one parameter and returns every match", async () => {
      // A batch may hold more ids than D1 allows parameters in one statement.
      // The real-D1 run of this is in tests/d1/.
      const capturing = createCapturingTestLayer();
      layer = capturing.layer;
      app = createInternalGraphRoutes(layer);
      const { token } = await setupArcService();
      const real = [
        await registerProfile("alice@example.com", "alice"),
        await registerProfile("bob@example.com", "bob"),
      ];
      const ids = [...real, ...Array.from({ length: 148 }, (_, i) => `usr_absent_${i}`)];
      capturing.captured.length = 0;

      const res = await app.handle(
        new Request("http://localhost/graph/internal/profile-displays", {
          method: "POST",
          headers: { Authorization: `ARC ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ profileIds: ids }),
        }),
      );

      expect(res.status).toBe(200);
      const body = (await res.json()) as { profiles: { id: string }[] };
      expect(body.profiles.map((p) => p.id).toSorted()).toEqual(real.toSorted());
      const reads = capturing.captured.filter((c) => c.sql.includes('"users"."id" in ('));
      expect(reads.map((c) => c.params.length)).toEqual([1]);
    });

    it("accepts 200 ids, the schema's cap, and refuses 201", async () => {
      // Pulse's attendee list sends up to 200 ids, so the cap may not drop below it.
      const { token } = await setupArcService();
      const send = (count: number) =>
        app.handle(
          new Request("http://localhost/graph/internal/profile-displays", {
            method: "POST",
            headers: { Authorization: `ARC ${token}`, "Content-Type": "application/json" },
            body: JSON.stringify({
              profileIds: Array.from({ length: count }, (_, i) => `usr_absent_${i}`),
            }),
          }),
        );

      expect((await send(200)).status).toBe(200);
      expect((await send(201)).status).toBe(422);
    });
  });

  // -------------------------------------------------------------------------
  // GET /graph/internal/profile-account
  // -------------------------------------------------------------------------

  describe("GET /graph/internal/profile-account", () => {
    // The endpoint requires the dedicated graph:resolve-account scope,
    // granted alongside graph:read as in the real pulse-api / cire-api
    // registrations.
    const RESOLVE_SCOPES = "graph:read,graph:resolve-account";

    it("returns the accountId that owns the profile", async () => {
      const { token } = await setupArcService("pulse-api", RESOLVE_SCOPES);
      // Another account's profile first, so a read that ignored the profile id
      // would answer bob's account.
      await registerProfile("bob@example.com", "bob");
      const alice = await registerProfile("alice@example.com", "alice");

      const res = await app.handle(
        new Request(`http://localhost/graph/internal/profile-account?profileId=${alice}`, {
          headers: { Authorization: `ARC ${token}` },
        }),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { accountId: string };
      expect(typeof body.accountId).toBe("string");
      expect(body.accountId).toMatch(/^acc_/);
      expect(body.accountId).toBe(await accountIdOf(alice));
    });

    it("does not resolve a soft-deleted account's profile (tombstone rule)", async () => {
      const { token } = await setupArcService("pulse-api", RESOLVE_SCOPES);
      const alice = await registerProfile("alice@example.com", "alice");
      const accountId = await accountIdOf(alice);
      await runWithLayer(
        Effect.gen(function* () {
          const { db } = yield* Db;
          yield* Effect.tryPromise({
            try: () =>
              db
                .update(accounts)
                .set({ deletedAt: Math.floor(Date.now() / 1000) })
                .where(eq(accounts.id, accountId)),
            catch: (e) => e,
          });
        }),
      );

      const res = await app.handle(
        new Request(`http://localhost/graph/internal/profile-account?profileId=${alice}`, {
          headers: { Authorization: `ARC ${token}` },
        }),
      );
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: "Profile not found" });
    });

    it("returns 404 when profile does not exist", async () => {
      const { token } = await setupArcService("pulse-api", RESOLVE_SCOPES);

      const res = await app.handle(
        new Request("http://localhost/graph/internal/profile-account?profileId=usr_missing", {
          headers: { Authorization: `ARC ${token}` },
        }),
      );
      expect(res.status).toBe(404);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe("Profile not found");
    });

    it("rejects missing ARC token with 401", async () => {
      const res = await app.handle(
        new Request("http://localhost/graph/internal/profile-account?profileId=usr_x"),
      );
      expect(res.status).toBe(401);
    });

    it("rejects a token carrying only graph:read with 401", async () => {
      const { token } = await setupArcService("pulse-api", "graph:read");
      const alice = await registerProfile("alice@example.com", "alice");

      const res = await app.handle(
        new Request(`http://localhost/graph/internal/profile-account?profileId=${alice}`, {
          headers: { Authorization: `ARC ${token}` },
        }),
      );
      expect(res.status).toBe(401);
    });
  });

  // -------------------------------------------------------------------------
  // GET /graph/internal/profile-by-handle
  // -------------------------------------------------------------------------

  describe("GET /graph/internal/profile-by-handle", () => {
    it("resolves a handle to its profile id, handle, and display name", async () => {
      const { token } = await setupArcService();
      const alice = await registerProfile("alice@example.com", "alice");

      const res = await app.handle(
        new Request("http://localhost/graph/internal/profile-by-handle?handle=alice", {
          headers: { Authorization: `ARC ${token}` },
        }),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        profileId: string;
        handle: string;
        displayName: string | null;
      };
      expect(body.profileId).toBe(alice);
      expect(body.handle).toBe("alice");
    });

    it("strips a leading @ and folds case before resolving", async () => {
      const { token } = await setupArcService();
      const alice = await registerProfile("alice@example.com", "alice");

      const res = await app.handle(
        new Request("http://localhost/graph/internal/profile-by-handle?handle=%40Alice", {
          headers: { Authorization: `ARC ${token}` },
        }),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { profileId: string };
      expect(body.profileId).toBe(alice);
    });

    it("returns 404 for an unknown handle", async () => {
      const { token } = await setupArcService();

      const res = await app.handle(
        new Request("http://localhost/graph/internal/profile-by-handle?handle=nobody", {
          headers: { Authorization: `ARC ${token}` },
        }),
      );
      expect(res.status).toBe(404);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe("Profile not found");
    });

    it("returns 404 for a handle that is only an @ sigil", async () => {
      const { token } = await setupArcService();

      const res = await app.handle(
        new Request("http://localhost/graph/internal/profile-by-handle?handle=%40", {
          headers: { Authorization: `ARC ${token}` },
        }),
      );
      expect(res.status).toBe(404);
    });

    it("does not resolve a soft-deleted account's handle (tombstone rule)", async () => {
      const { token } = await setupArcService();
      const alice = await registerProfile("alice@example.com", "alice");

      // Soft-delete the owning account — it must become invisible to S2S
      // resolution during the grace window, exactly like /profile-account.
      await runWithLayer(
        Effect.gen(function* () {
          const { db } = yield* Db;
          const rows = yield* Effect.tryPromise({
            try: () =>
              db.select({ accountId: users.accountId }).from(users).where(eq(users.id, alice)),
            catch: (e) => e,
          });
          const accountId = rows[0]!.accountId;
          yield* Effect.tryPromise({
            try: () =>
              db
                .update(accounts)
                .set({ deletedAt: Math.floor(Date.now() / 1000) })
                .where(eq(accounts.id, accountId)),
            catch: (e) => e,
          });
        }),
      );

      const res = await app.handle(
        new Request("http://localhost/graph/internal/profile-by-handle?handle=alice", {
          headers: { Authorization: `ARC ${token}` },
        }),
      );
      expect(res.status).toBe(404);
    });

    it("rejects missing ARC token with 401", async () => {
      const res = await app.handle(
        new Request("http://localhost/graph/internal/profile-by-handle?handle=alice"),
      );
      expect(res.status).toBe(401);
    });

    it("rejects a token with the wrong scope with 401 (pins requireArc args on this route)", async () => {
      // The service is allowed graph:read; a graph:write token must be rejected.
      // Asserted directly on /profile-by-handle so a fat-fingered scope constant
      // on this route is caught even though the guard is shared.
      const { keyPair: kp, keyId } = await setupArcService("pulse-api", "graph:read", "osn-api");
      const badToken = await createArcToken(kp.privateKey, {
        iss: "pulse-api",
        aud: "osn-api",
        scope: "graph:write",
        kid: keyId,
      });
      await registerProfile("alice@example.com", "alice");
      const res = await app.handle(
        new Request("http://localhost/graph/internal/profile-by-handle?handle=alice", {
          headers: { Authorization: `ARC ${badToken}` },
        }),
      );
      expect(res.status).toBe(401);
    });

    it("rejects a token with the wrong audience with 401", async () => {
      const { keyPair: kp, keyId } = await setupArcService("pulse-api", "graph:read", "osn-api");
      const badToken = await createArcToken(kp.privateKey, {
        iss: "pulse-api",
        aud: "wrong-service",
        scope: "graph:read",
        kid: keyId,
      });
      await registerProfile("alice@example.com", "alice");
      const res = await app.handle(
        new Request("http://localhost/graph/internal/profile-by-handle?handle=alice", {
          headers: { Authorization: `ARC ${badToken}` },
        }),
      );
      expect(res.status).toBe(401);
    });
  });

  // -------------------------------------------------------------------------
  // GET /graph/internal/profile-search  (co-host autocomplete)
  // -------------------------------------------------------------------------

  describe("GET /graph/internal/profile-search", () => {
    it("returns profiles whose handle starts with the prefix, in the handle index's order", async () => {
      const { token } = await setupArcService();
      // alina first, so insertion order is not handle order. The range seek on
      // the handle index returns rows in handle order with or without the
      // query's ORDER BY, so this checks the order, not the ORDER BY.
      const alina = await registerProfile("alina@example.com", "alina");
      const alice = await registerProfile("alice@example.com", "alice");
      await registerProfile("bob@example.com", "bob");

      const res = await app.handle(
        new Request("http://localhost/graph/internal/profile-search?prefix=al", {
          headers: { Authorization: `ARC ${token}` },
        }),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { profiles: { id: string; handle: string }[] };
      // Both al* handles match, bob is excluded, ordered alphabetically by handle
      // ("alice" < "alina").
      expect(body.profiles.map((p) => p.handle)).toEqual(["alice", "alina"]);
      expect(body.profiles.map((p) => p.id)).toEqual([alice, alina]);
    });

    it("strips a leading @ and folds case before matching", async () => {
      const { token } = await setupArcService();
      const alice = await registerProfile("alice@example.com", "alice");

      const res = await app.handle(
        new Request("http://localhost/graph/internal/profile-search?prefix=%40AL", {
          headers: { Authorization: `ARC ${token}` },
        }),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { profiles: { id: string }[] };
      expect(body.profiles.map((p) => p.id)).toContain(alice);
    });

    it("strips the @ even when the query is padded with whitespace", async () => {
      const { token } = await setupArcService();
      const alice = await registerProfile("alice@example.com", "alice");

      // A leading space, as a paste or a phone keyboard's auto-space adds,
      // must not keep the `@` in place.
      const res = await app.handle(
        new Request("http://localhost/graph/internal/profile-search?prefix=%20%40al%20", {
          headers: { Authorization: `ARC ${token}` },
        }),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { profiles: { id: string }[] };
      expect(body.profiles.map((p) => p.id)).toContain(alice);
    });

    it("treats `_` in the prefix literally rather than as a LIKE wildcard", async () => {
      const { token } = await setupArcService();
      await registerProfile("u1@example.com", "b_ob");
      await registerProfile("u2@example.com", "brob");

      const res = await app.handle(
        new Request("http://localhost/graph/internal/profile-search?prefix=b_o", {
          headers: { Authorization: `ARC ${token}` },
        }),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { profiles: { handle: string }[] };
      // "brob" would match if `_` were a single-char wildcard.
      expect(body.profiles.map((p) => p.handle)).toEqual(["b_ob"]);
    });

    it("gets the range's EXCLUSIVE upper bound right at the boundary", async () => {
      const { token } = await setupArcService();
      const user1 = await registerProfile("u1@example.com", "user1");
      const user19 = await registerProfile("u19@example.com", "user19");
      await registerProfile("u2@example.com", "user2");

      // `user1` → range ["user1", "user2"). The half-open bound must include
      // "user1" itself and everything extending it, and exclude "user2". Only
      // a real query can catch a divergence between JS `<` and SQLite's BINARY
      // collation — the unit test in @shared/db-utils re-implements the
      // comparison in JS, which is not the same proof.
      const res = await app.handle(
        new Request("http://localhost/graph/internal/profile-search?prefix=user1", {
          headers: { Authorization: `ARC ${token}` },
        }),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { profiles: { id: string; handle: string }[] };
      expect(body.profiles.map((p) => p.handle)).toEqual(["user1", "user19"]);
      expect(body.profiles.map((p) => p.id)).toEqual([user1, user19]);
    });

    it("returns an empty list for a prefix no handle could contain", async () => {
      const { token } = await setupArcService();
      await registerProfile("alice@example.com", "alice");

      // Handles are `^[a-z0-9_]+$`, so a query with a space, a dot or a `%`
      // cannot prefix one — the route skips the query rather than scanning.
      for (const prefix of ["al%25", "al.ice", "al%20ice"]) {
        // eslint-disable-next-line no-await-in-loop -- sequential assertions
        const res = await app.handle(
          new Request(`http://localhost/graph/internal/profile-search?prefix=${prefix}`, {
            headers: { Authorization: `ARC ${token}` },
          }),
        );
        expect(res.status).toBe(200);
        // eslint-disable-next-line no-await-in-loop -- sequential assertions
        const body = (await res.json()) as { profiles: unknown[] };
        expect(body.profiles).toEqual([]);
      }
    });

    it("returns an empty list (not an error) for a prefix below the minimum length", async () => {
      const { token } = await setupArcService();
      await registerProfile("alice@example.com", "alice");

      const res = await app.handle(
        new Request("http://localhost/graph/internal/profile-search?prefix=a", {
          headers: { Authorization: `ARC ${token}` },
        }),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { profiles: unknown[] };
      expect(body.profiles).toEqual([]);
    });

    it("returns an empty list for a prefix that is only an @ sigil", async () => {
      const { token } = await setupArcService();
      await registerProfile("alice@example.com", "alice");

      const res = await app.handle(
        new Request("http://localhost/graph/internal/profile-search?prefix=%40", {
          headers: { Authorization: `ARC ${token}` },
        }),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { profiles: unknown[] };
      expect(body.profiles).toEqual([]);
    });

    it("does not return matches from soft-deleted accounts (tombstone rule)", async () => {
      const { token } = await setupArcService();
      const alice = await registerProfile("alice@example.com", "alice");
      await registerProfile("alina@example.com", "alina");

      // Soft-delete alice's account — it must drop out of search results.
      await runWithLayer(
        Effect.gen(function* () {
          const { db } = yield* Db;
          const rows = yield* Effect.tryPromise({
            try: () =>
              db.select({ accountId: users.accountId }).from(users).where(eq(users.id, alice)),
            catch: (e) => e,
          });
          const accountId = rows[0]!.accountId;
          yield* Effect.tryPromise({
            try: () =>
              db
                .update(accounts)
                .set({ deletedAt: Math.floor(Date.now() / 1000) })
                .where(eq(accounts.id, accountId)),
            catch: (e) => e,
          });
        }),
      );

      const res = await app.handle(
        new Request("http://localhost/graph/internal/profile-search?prefix=al", {
          headers: { Authorization: `ARC ${token}` },
        }),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { profiles: { handle: string }[] };
      expect(body.profiles.map((p) => p.handle)).toEqual(["alina"]);
    });

    it("caps the result count at the hard maximum (10) even when limit is larger", async () => {
      const { token } = await setupArcService();
      // 12 handles sharing the "user" prefix — more than the hard cap.
      for (let i = 0; i < 12; i++) {
        const n = String(i).padStart(2, "0");
        // eslint-disable-next-line no-await-in-loop -- sequential seeding
        await registerProfile(`user${n}@example.com`, `user${n}`);
      }

      const res = await app.handle(
        new Request("http://localhost/graph/internal/profile-search?prefix=user&limit=50", {
          headers: { Authorization: `ARC ${token}` },
        }),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { profiles: unknown[] };
      expect(body.profiles).toHaveLength(10);
    });

    it("honours a smaller explicit limit", async () => {
      const { token } = await setupArcService();
      await registerProfile("sam@example.com", "sam");
      await registerProfile("samuel@example.com", "samuel");
      await registerProfile("samantha@example.com", "samantha");

      const res = await app.handle(
        new Request("http://localhost/graph/internal/profile-search?prefix=sam&limit=2", {
          headers: { Authorization: `ARC ${token}` },
        }),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { profiles: unknown[] };
      expect(body.profiles).toHaveLength(2);
    });

    it("rejects a missing ARC token with 401", async () => {
      const res = await app.handle(
        new Request("http://localhost/graph/internal/profile-search?prefix=al"),
      );
      expect(res.status).toBe(401);
    });

    it("rejects a token with the wrong scope with 401", async () => {
      const { keyPair: kp, keyId } = await setupArcService("pulse-api", "graph:read", "osn-api");
      const badToken = await createArcToken(kp.privateKey, {
        iss: "pulse-api",
        aud: "osn-api",
        scope: "graph:write",
        kid: keyId,
      });
      await registerProfile("alice@example.com", "alice");
      const res = await app.handle(
        new Request("http://localhost/graph/internal/profile-search?prefix=al", {
          headers: { Authorization: `ARC ${badToken}` },
        }),
      );
      expect(res.status).toBe(401);
    });

    describe("with a requesterId", () => {
      async function search(token: string, query: string): Promise<string[]> {
        const res = await app.handle(
          new Request(`http://localhost/graph/internal/profile-search?${query}`, {
            headers: { Authorization: `ARC ${token}` },
          }),
        );
        expect(res.status).toBe(200);
        const body = (await res.json()) as { profiles: { handle: string }[] };
        return body.profiles.map((p) => p.handle);
      }

      it("leaves out a profile that has blocked the requester", async () => {
        const { token } = await setupArcService();
        const owner = await registerProfile("owner@example.com", "owner");
        const alice = await registerProfile("alice@example.com", "alice");
        await registerProfile("alina@example.com", "alina");
        await runWithLayer(graph.blockProfile(alice, owner));

        expect(await search(token, `prefix=al&requesterId=${owner}`)).toEqual(["alina"]);
      });

      it("leaves out a profile the requester has blocked", async () => {
        const { token } = await setupArcService();
        const owner = await registerProfile("owner@example.com", "owner");
        const alice = await registerProfile("alice@example.com", "alice");
        await registerProfile("alina@example.com", "alina");
        await runWithLayer(graph.blockProfile(owner, alice));

        expect(await search(token, `prefix=al&requesterId=${owner}`)).toEqual(["alina"]);
      });

      it("still fills the page past a blocked profile", async () => {
        const { token } = await setupArcService();
        const owner = await registerProfile("owner@example.com", "owner");
        const sam = await registerProfile("sam@example.com", "sam");
        await registerProfile("samantha@example.com", "samantha");
        await registerProfile("samuel@example.com", "samuel");
        await runWithLayer(graph.blockProfile(sam, owner));

        // "sam" sorts first; with it left out the two after it fill the page.
        expect(await search(token, `prefix=sam&limit=2&requesterId=${owner}`)).toEqual([
          "samantha",
          "samuel",
        ]);
      });

      it("leaves out the requester, and fills the page without them", async () => {
        const { token } = await setupArcService();
        const sam = await registerProfile("sam@example.com", "sam");
        await registerProfile("samantha@example.com", "samantha");
        await registerProfile("samuel@example.com", "samuel");

        expect(await search(token, `prefix=sam&limit=2&requesterId=${sam}`)).toEqual([
          "samantha",
          "samuel",
        ]);
      });

      it("keeps a block between two other people out of it", async () => {
        const { token } = await setupArcService();
        const owner = await registerProfile("owner@example.com", "owner");
        const alice = await registerProfile("alice@example.com", "alice");
        const other = await registerProfile("other@example.com", "other");
        await runWithLayer(graph.blockProfile(alice, other));

        expect(await search(token, `prefix=al&requesterId=${owner}`)).toEqual(["alice"]);
      });

      it("filters nothing for a caller that names no requester", async () => {
        const { token } = await setupArcService();
        const owner = await registerProfile("owner@example.com", "owner");
        const alice = await registerProfile("alice@example.com", "alice");
        await runWithLayer(graph.blockProfile(alice, owner));

        expect(await search(token, "prefix=al")).toEqual(["alice"]);
      });

      it("still leaves out a soft-deleted account", async () => {
        const { token } = await setupArcService();
        const owner = await registerProfile("owner@example.com", "owner");
        const alice = await registerProfile("alice@example.com", "alice");
        await registerProfile("alina@example.com", "alina");
        await runWithLayer(
          Effect.gen(function* () {
            const { db } = yield* Db;
            const rows = yield* Effect.tryPromise({
              try: () =>
                db.select({ accountId: users.accountId }).from(users).where(eq(users.id, alice)),
              catch: (e) => e,
            });
            yield* Effect.tryPromise({
              try: () =>
                db
                  .update(accounts)
                  .set({ deletedAt: Math.floor(Date.now() / 1000) })
                  .where(eq(accounts.id, rows[0]!.accountId)),
              catch: (e) => e,
            });
          }),
        );

        expect(await search(token, `prefix=al&requesterId=${owner}`)).toEqual(["alina"]);
      });

      it("refuses an empty or over-long requesterId with 422", async () => {
        const { token } = await setupArcService();
        for (const requesterId of ["", "u".repeat(65)]) {
          const res = await app.handle(
            new Request(
              `http://localhost/graph/internal/profile-search?prefix=al&requesterId=${requesterId}`,
              { headers: { Authorization: `ARC ${token}` } },
            ),
          );
          expect(res.status, `length ${requesterId.length}`).toBe(422);
        }
      });
    });
  });

  // -------------------------------------------------------------------------
  // GET /graph/internal/connection-search  (co-host autocomplete, own graph)
  // -------------------------------------------------------------------------

  describe("GET /graph/internal/connection-search", () => {
    /** Set a profile's display name — registerProfile leaves it unset. */
    async function setDisplayName(profileId: string, displayName: string): Promise<void> {
      await runWithLayer(
        Effect.gen(function* () {
          const { db } = yield* Db;
          yield* Effect.tryPromise({
            try: () => db.update(users).set({ displayName }).where(eq(users.id, profileId)),
            catch: (e) => e,
          });
        }),
      );
    }

    /** Establish an accepted connection between two profiles. */
    async function connect(a: string, b: string): Promise<void> {
      await runWithLayer(graph.sendConnectionRequest(a, b));
      await runWithLayer(graph.acceptConnection(b, a));
    }

    const search = async (token: string, qs: string) =>
      app.handle(
        new Request(`http://localhost/graph/internal/connection-search?${qs}`, {
          headers: { Authorization: `ARC ${token}` },
        }),
      );

    const handlesOf = async (res: Response) => {
      const body = (await res.json()) as { profiles: { handle: string }[] };
      return body.profiles.map((p) => p.handle);
    };

    it("returns the viewer's accepted connections when the query is empty", async () => {
      const { token } = await setupArcService();
      const alice = await registerProfile("alice@example.com", "alice");
      const bob = await registerProfile("bob@example.com", "bob");
      const zoe = await registerProfile("zoe@example.com", "zoe");
      // zoe first, so connection order is not handle order; bob asks alice, so
      // she is the addressee of one pair and the requester of the other.
      await connect(alice, zoe);
      await connect(bob, alice);

      const res = await search(token, `profileId=${alice}&q=`);
      expect(res.status).toBe(200);
      // Ordered by handle, both directions of the pair resolved to the peer.
      expect(await handlesOf(res)).toEqual(["bob", "zoe"]);
    });

    it("returns connections when `q` is omitted entirely", async () => {
      const { token } = await setupArcService();
      const alice = await registerProfile("alice@example.com", "alice");
      const bob = await registerProfile("bob@example.com", "bob");
      await connect(alice, bob);

      const res = await search(token, `profileId=${alice}`);
      expect(res.status).toBe(200);
      expect(await handlesOf(res)).toEqual(["bob"]);
    });

    it("resolves the peer regardless of who requested the connection", async () => {
      const { token } = await setupArcService();
      const alice = await registerProfile("alice@example.com", "alice");
      const bob = await registerProfile("bob@example.com", "bob");
      // bob is the REQUESTER here — alice must still see bob, not herself.
      await connect(bob, alice);

      const res = await search(token, `profileId=${alice}`);
      expect(await handlesOf(res)).toEqual(["bob"]);
    });

    it("filters by handle prefix", async () => {
      const { token } = await setupArcService();
      const alice = await registerProfile("alice@example.com", "alice");
      const bob = await registerProfile("bob@example.com", "bob");
      const bella = await registerProfile("bella@example.com", "bella");
      const zoe = await registerProfile("zoe@example.com", "zoe");
      await connect(alice, bob);
      await connect(alice, bella);
      await connect(alice, zoe);

      const res = await search(token, `profileId=${alice}&q=be`);
      expect(await handlesOf(res)).toEqual(["bella"]);
    });

    it("matches a display-name substring, not just a handle prefix", async () => {
      const { token } = await setupArcService();
      const alice = await registerProfile("alice@example.com", "alice");
      const pk = await registerProfile("priya@example.com", "pk_1994");
      await setDisplayName(pk, "Anaya Priyadarshini");
      await connect(alice, pk);

      // "priya" is neither a prefix of the handle nor of the display name.
      const res = await search(token, `profileId=${alice}&q=priya`);
      const body = (await res.json()) as { profiles: unknown[] };
      // Assert the WHOLE row, not just the handle: this is the exact shape
      // cire's ARC bridge parses, and a dropped column would otherwise be
      // invisible here and degrade silently to nameless suggestions there.
      expect(body.profiles).toEqual([
        { id: pk, handle: "pk_1994", displayName: "Anaya Priyadarshini", avatarUrl: null },
      ]);
    });

    it("escapes LIKE wildcards on the display-name arm", async () => {
      const { token } = await setupArcService();
      const alice = await registerProfile("alice@example.com", "alice");
      const rao = await registerProfile("rao@example.com", "arao");
      await setDisplayName(rao, "Alina Rao");
      await connect(alice, rao);

      // `a%o` holds a character no handle can contain, so the prefix range is
      // null and ONLY the display-name LIKE runs — the one production call site
      // in this endpoint where the escaping matters. Unescaped, `%a%o%` would
      // match "Alina Rao".
      expect(await handlesOf(await search(token, `profileId=${alice}&q=a%25o`))).toEqual([]);
      // Control: the same row IS reachable by a literal substring.
      expect(await handlesOf(await search(token, `profileId=${alice}&q=rao`))).toEqual(["arao"]);
    });

    it("strips a leading @ and folds case before matching", async () => {
      const { token } = await setupArcService();
      const alice = await registerProfile("alice@example.com", "alice");
      const bob = await registerProfile("bob@example.com", "bob");
      await connect(alice, bob);

      const res = await search(token, `profileId=${alice}&q=%40BO`);
      expect(await handlesOf(res)).toEqual(["bob"]);
    });

    it("accepts a single character — there is no minimum-length floor here", async () => {
      const { token } = await setupArcService();
      const alice = await registerProfile("alice@example.com", "alice");
      const bob = await registerProfile("bob@example.com", "bob");
      await connect(alice, bob);

      // The floor on /profile-search exists to stop namespace enumeration; a
      // single accepted-connection list has no namespace to enumerate.
      const res = await search(token, `profileId=${alice}&q=b`);
      expect(await handlesOf(res)).toEqual(["bob"]);
    });

    it("treats `_` in the query literally rather than as a LIKE wildcard", async () => {
      const { token } = await setupArcService();
      const alice = await registerProfile("alice@example.com", "alice");
      const underscore = await registerProfile("u1@example.com", "b_ob");
      const plain = await registerProfile("u2@example.com", "brob");
      await connect(alice, underscore);
      await connect(alice, plain);

      const res = await search(token, `profileId=${alice}&q=b_o`);
      // "brob" would match if `_` were a single-char wildcard.
      expect(await handlesOf(res)).toEqual(["b_ob"]);
    });

    it("excludes pending (not yet accepted) connection requests", async () => {
      const { token } = await setupArcService();
      const alice = await registerProfile("alice@example.com", "alice");
      const bob = await registerProfile("bob@example.com", "bob");
      // Requested but never accepted — not a connection, and surfacing it would
      // leak that a request is in flight.
      await runWithLayer(graph.sendConnectionRequest(alice, bob));

      const res = await search(token, `profileId=${alice}`);
      expect(await handlesOf(res)).toEqual([]);
    });

    it("returns an empty list for a profile with no connections", async () => {
      const { token } = await setupArcService();
      const alice = await registerProfile("alice@example.com", "alice");
      const bob = await registerProfile("bob@example.com", "bob");
      const carol = await registerProfile("carol@example.com", "carol");
      // A pending request from alice and an accepted pair she is not in: a
      // search that ignored the status or the viewer would return one of them.
      await runWithLayer(graph.sendConnectionRequest(alice, bob));
      await connect(bob, carol);

      const res = await search(token, `profileId=${alice}`);
      expect(res.status).toBe(200);
      expect(await handlesOf(res)).toEqual([]);
    });

    it("does not leak another profile's connections into the viewer's list", async () => {
      const { token } = await setupArcService();
      const alice = await registerProfile("alice@example.com", "alice");
      const bob = await registerProfile("bob@example.com", "bob");
      const carol = await registerProfile("carol@example.com", "carol");
      // bob↔carol are connected; alice is connected to neither.
      await connect(bob, carol);

      const res = await search(token, `profileId=${alice}`);
      expect(await handlesOf(res)).toEqual([]);
    });

    it("does not return connections whose account is soft-deleted (tombstone rule)", async () => {
      const { token } = await setupArcService();
      const alice = await registerProfile("alice@example.com", "alice");
      const bob = await registerProfile("bob@example.com", "bob");
      const zoe = await registerProfile("zoe@example.com", "zoe");
      await connect(alice, bob);
      await connect(alice, zoe);

      await runWithLayer(
        Effect.gen(function* () {
          const { db } = yield* Db;
          const rows = yield* Effect.tryPromise({
            try: () =>
              db.select({ accountId: users.accountId }).from(users).where(eq(users.id, bob)),
            catch: (e) => e,
          });
          const accountId = rows[0]!.accountId;
          yield* Effect.tryPromise({
            try: () =>
              db
                .update(accounts)
                .set({ deletedAt: Math.floor(Date.now() / 1000) })
                .where(eq(accounts.id, accountId)),
            catch: (e) => e,
          });
        }),
      );

      const res = await search(token, `profileId=${alice}`);
      expect(await handlesOf(res)).toEqual(["zoe"]);
    });

    it("drops a connection once one side blocks the other", async () => {
      const { token } = await setupArcService();
      const alice = await registerProfile("alice@example.com", "alice");
      const bob = await registerProfile("bob@example.com", "bob");
      await connect(alice, bob);
      // Blocking deletes the connection row, so no separate block filter is
      // needed for a blocked pair to disappear from suggestions.
      await runWithLayer(graph.blockProfile(bob, alice));

      const res = await search(token, `profileId=${alice}`);
      expect(await handlesOf(res)).toEqual([]);
    });

    it("caps the result count at the hard maximum (10) even when limit is larger", async () => {
      const { token } = await setupArcService();
      const alice = await registerProfile("alice@example.com", "alice");
      for (let i = 0; i < 12; i++) {
        const n = String(i).padStart(2, "0");
        // eslint-disable-next-line no-await-in-loop -- sequential seeding
        const peer = await registerProfile(`user${n}@example.com`, `user${n}`);
        // eslint-disable-next-line no-await-in-loop -- sequential seeding
        await connect(alice, peer);
      }

      const res = await search(token, `profileId=${alice}&limit=50`);
      const body = (await res.json()) as { profiles: unknown[] };
      expect(body.profiles).toHaveLength(10);
    });

    it("honours a smaller explicit limit", async () => {
      const { token } = await setupArcService();
      const alice = await registerProfile("alice@example.com", "alice");
      const bob = await registerProfile("bob@example.com", "bob");
      const carol = await registerProfile("carol@example.com", "carol");
      await connect(alice, bob);
      await connect(alice, carol);

      const res = await search(token, `profileId=${alice}&limit=1`);
      const body = (await res.json()) as { profiles: unknown[] };
      expect(body.profiles).toHaveLength(1);
    });

    it("returns an empty list (never a 4xx) for a query past the length guard", async () => {
      const { token } = await setupArcService();
      const alice = await registerProfile("alice@example.com", "alice");
      const bob = await registerProfile("bob@example.com", "bob");
      // A display name long enough that an over-long query CAN legitimately
      // match a substring of it. Without this the assertion would hold whether
      // or not the guard existed — handles cap at 30 characters, so any long
      // query returns nothing anyway, and the test would prove nothing.
      await setDisplayName(bob, `Bartholomew ${"o".repeat(100)}`);
      await connect(alice, bob);

      // 70 chars — past MAX_CONNECTION_QUERY_LEN (64), so the guard fires
      // before any LIKE pattern is built.
      const over = await search(token, `profileId=${alice}&q=${"o".repeat(70)}`);
      // Degrades to "no suggestions" rather than an error the caller must
      // special-case — every failure on an autocomplete path should.
      expect(over.status).toBe(200);
      expect(await handlesOf(over)).toEqual([]);

      // 60 chars — inside the guard, and a real substring of that display
      // name. This is the half that makes the guard the only difference
      // between the two outcomes.
      const under = await search(token, `profileId=${alice}&q=${"o".repeat(60)}`);
      expect(await handlesOf(under)).toEqual(["bob"]);
    });

    it("returns 401 without an ARC token", async () => {
      const alice = await registerProfile("alice@example.com", "alice");
      const res = await app.handle(
        new Request(`http://localhost/graph/internal/connection-search?profileId=${alice}`),
      );
      expect(res.status).toBe(401);
    });

    it("returns 401 for a token without graph:read scope", async () => {
      const { token } = await setupArcService("pulse-api", "account:erase");
      const alice = await registerProfile("alice@example.com", "alice");
      const res = await search(token, `profileId=${alice}`);
      expect(res.status).toBe(401);
    });
  });

  // -------------------------------------------------------------------------
  // POST /graph/internal/register-service
  // -------------------------------------------------------------------------

  describe("POST /graph/internal/register-service", () => {
    const SECRET = "test-internal-secret";
    let validBody: {
      serviceId: string;
      keyId: string;
      publicKeyJwk: string;
      allowedScopes: string;
    };

    beforeEach(async () => {
      // The secret is a factory argument, so this block rebuilds the app with
      // it set.
      app = createInternalGraphRoutes(layer, undefined, SECRET);
      // The registration endpoint requires a genuinely importable JWK — generate a real key pair.
      const kp = await generateArcKeyPair();
      validBody = {
        serviceId: "zap-api",
        keyId: "key-reg-1",
        publicKeyJwk: await exportKeyToJwk(kp.publicKey),
        allowedScopes: "graph:read",
      };
    });

    const register = (body: Record<string, unknown>) =>
      app.handle(
        new Request("http://localhost/graph/internal/register-service", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${SECRET}` },
          body: JSON.stringify(body),
        }),
      );

    const serviceAccountRows = (serviceId: string) =>
      runWithLayer(
        Effect.gen(function* () {
          const { db } = yield* Db;
          return yield* Effect.tryPromise({
            try: () =>
              db.select().from(serviceAccounts).where(eq(serviceAccounts.serviceId, serviceId)),
            catch: (e) => e,
          });
        }),
      );

    const keyRows = (keyId: string) =>
      runWithLayer(
        Effect.gen(function* () {
          const { db } = yield* Db;
          return yield* Effect.tryPromise({
            try: () =>
              db.select().from(serviceAccountKeys).where(eq(serviceAccountKeys.keyId, keyId)),
            catch: (e) => e,
          });
        }),
      );

    it("logs the failure's classes and code, never the request or the database's text, when the key write fails", async () => {
      const withSqlite = createTestLayerWithSqlite();
      layer = withSqlite.layer;
      const lines: LogLine[] = [];
      app = createInternalGraphRoutes(layer, undefined, SECRET, keepLines(lines));
      withSqlite.sqlite.run(
        "CREATE TRIGGER refuse_key_insert BEFORE INSERT ON service_account_keys BEGIN SELECT RAISE(ABORT, 'refused by test'); END;",
      );

      const res = await register(validBody);

      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: "Request failed" });
      const errors = errorLines(lines);
      expect(errors).toHaveLength(1);
      expect(errors[0]?.message).toBe("graph internal route failed");
      expect(errors[0]?.annotations).toEqual({
        route: "/graph/internal/register-service",
        error_class: "Error > DrizzleQueryError > SQLiteError",
        error_code: "SQLITE_CONSTRAINT_TRIGGER",
      });
      const logged = JSON.stringify(lines);
      const jwk = JSON.parse(validBody.publicKeyJwk) as { x: string };
      for (const value of [validBody.serviceId, validBody.keyId, jwk.x, "refused by test"]) {
        expect(logged).not.toContain(value);
      }
    });

    it("returns 501 when INTERNAL_SERVICE_SECRET is unset", async () => {
      // Build with the secret undefined — the endpoint must answer 501.
      const unconfigured = createInternalGraphRoutes(layer, undefined, undefined);
      const res = await unconfigured.handle(
        new Request("http://localhost/graph/internal/register-service", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${SECRET}` },
          body: JSON.stringify(validBody),
        }),
      );
      expect(res.status).toBe(501);
    });

    it("returns 401 with wrong secret", async () => {
      const res = await app.handle(
        new Request("http://localhost/graph/internal/register-service", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: "Bearer wrong-secret" },
          body: JSON.stringify(validBody),
        }),
      );
      expect(res.status).toBe(401);
    });

    it("returns 400 when requested scope is not in allowlist", async () => {
      const res = await app.handle(
        new Request("http://localhost/graph/internal/register-service", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${SECRET}`,
          },
          body: JSON.stringify({ ...validBody, allowedScopes: "admin:write" }),
        }),
      );
      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: string };
      expect(body.error).toContain("Unknown scopes");
    });

    it("accepts account:email-read scope (needed for cire-api's retention sweep)", async () => {
      // Without this scope in PERMITTED_SCOPES the registration curl in the
      // deploy runbook is rejected, and cire-api can never obtain a key that
      // reaches POST /internal/accounts/emails — the year-end gift summary then
      // has no address to send to and fails silently in production.
      const res = await app.handle(
        new Request("http://localhost/graph/internal/register-service", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${SECRET}` },
          body: JSON.stringify({
            ...validBody,
            keyId: "key-account-email-read-1",
            allowedScopes: "graph:read,account:email-read",
          }),
        }),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { ok: boolean };
      expect(body.ok).toBe(true);
    });

    it("accepts org:read scope (needed for cire-api org-membership resolvers)", async () => {
      // org:read must be in PERMITTED_SCOPES so the registration curl in
      // the §6.2 runbook can widen cire-api's grant to include org:read.
      const res = await app.handle(
        new Request("http://localhost/graph/internal/register-service", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${SECRET}`,
          },
          body: JSON.stringify({
            ...validBody,
            keyId: "key-org-read-1",
            allowedScopes: "graph:read,graph:resolve-account,org:read",
          }),
        }),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { ok: boolean };
      expect(body.ok).toBe(true);
    });

    it("returns 200 and upserts the service account and key", async () => {
      const res = await app.handle(
        new Request("http://localhost/graph/internal/register-service", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${SECRET}`,
          },
          body: JSON.stringify(validBody),
        }),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { ok: boolean };
      expect(body.ok).toBe(true);

      // Verify key row was inserted
      const rows = await runWithLayer(
        Effect.gen(function* () {
          const { db } = yield* Db;
          return yield* Effect.tryPromise({
            try: () =>
              db
                .select()
                .from(serviceAccountKeys)
                .where(eq(serviceAccountKeys.keyId, validBody.keyId)),
            catch: (e) => e,
          });
        }),
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]?.serviceId).toBe(validBody.serviceId);

      const accountRows = await serviceAccountRows(validBody.serviceId);
      expect(accountRows).toHaveLength(1);
      expect(accountRows[0]?.allowedScopes).toBe("graph:read");
    });

    it("upserts on re-registration — allowedScopes updated", async () => {
      const makeRequest = (scopes: string) =>
        app.handle(
          new Request("http://localhost/graph/internal/register-service", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${SECRET}`,
            },
            body: JSON.stringify({ ...validBody, keyId: "key-upsert-1", allowedScopes: scopes }),
          }),
        );

      await makeRequest("graph:read");
      const res2 = await makeRequest("graph:read,org:read");
      expect(res2.status).toBe(200);
      const accountRows = await serviceAccountRows(validBody.serviceId);
      expect(accountRows).toHaveLength(1);
      expect(accountRows[0]?.allowedScopes).toBe("graph:read,org:read");
    });

    it("refuses a key id registered to another service with 409 and leaves the key with its owner", async () => {
      expect((await register(validBody)).status).toBe(200);

      const kp = await generateArcKeyPair();
      const res = await register({
        ...validBody,
        serviceId: "cire-api",
        publicKeyJwk: await exportKeyToJwk(kp.publicKey),
      });
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: "kid_serviceid_mismatch" });

      const rows = await keyRows(validBody.keyId);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.serviceId).toBe(validBody.serviceId);
      expect(rows[0]?.publicKeyJwk).toBe(validBody.publicKeyJwk);
      expect(await serviceAccountRows("cire-api")).toEqual([]);
    });

    it("refuses a public key that is not an importable JWK with 400 and stores nothing", async () => {
      const res = await register({ ...validBody, publicKeyJwk: '{"kty":"EC"}' });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "Invalid public key JWK" });

      expect(await keyRows(validBody.keyId)).toEqual([]);
      expect(await serviceAccountRows(validBody.serviceId)).toEqual([]);
    });
  });

  // -------------------------------------------------------------------------
  // workerd has no `crypto.timingSafeEqual` on the global Web Crypto object,
  // so the secret compare uses a constant-time equality that runs there.
  // These tests hide it on the global `crypto` for their duration.
  // -------------------------------------------------------------------------
  describe("secret compare without a global crypto.timingSafeEqual", () => {
    const SECRET = "test-internal-secret";
    beforeEach(() => {
      app = createInternalGraphRoutes(layer, undefined, SECRET);
      // Simulate workerd: the global Web Crypto exposes no timingSafeEqual.
      // In Bun it lives on the Crypto prototype, so shadow it on the instance
      // with `undefined` (configurable so afterEach can remove the shadow).
      Object.defineProperty(globalThis.crypto, "timingSafeEqual", {
        value: undefined,
        configurable: true,
        writable: true,
      });
    });

    afterEach(() => {
      // Remove the instance-level shadow so the prototype method is visible
      // again to the rest of the suite.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      delete (globalThis.crypto as any).timingSafeEqual;
    });

    it("register-service: wrong secret returns 401, never throws (no global timingSafeEqual)", async () => {
      const res = await app.handle(
        new Request("http://localhost/graph/internal/register-service", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: "Bearer wrong-secret" },
          body: JSON.stringify({
            serviceId: "cire-api",
            keyId: "key-no-tse-1",
            publicKeyJwk: "{}",
            allowedScopes: "graph:read",
          }),
        }),
      );
      expect(res.status).toBe(401);
    });

    it("register-service: valid secret proceeds (200) without global timingSafeEqual", async () => {
      const kp = await generateArcKeyPair();
      const res = await app.handle(
        new Request("http://localhost/graph/internal/register-service", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${SECRET}` },
          body: JSON.stringify({
            serviceId: "cire-api",
            keyId: "key-no-tse-2",
            publicKeyJwk: await exportKeyToJwk(kp.publicKey),
            allowedScopes: "graph:read",
          }),
        }),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { ok: boolean };
      expect(body.ok).toBe(true);
    });

    it("service-keys delete: valid secret returns 200 without global timingSafeEqual", async () => {
      const { keyId } = await setupArcService("no-tse-del-svc", "graph:read");
      const res = await app.handle(
        new Request(`http://localhost/graph/internal/service-keys/${keyId}`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${SECRET}` },
        }),
      );
      expect(res.status).toBe(200);
    });

    it.each([
      ["wrong secret returns 401, never throws", "Bearer wrong-secret", 401],
      ["valid secret returns 200", `Bearer ${SECRET}`, 200],
    ] as const)(
      "service-scopes put: %s without global timingSafeEqual",
      async (_, authorization, status) => {
        await setupArcService("no-tse-scopes-svc", "graph:read");
        const res = await app.handle(
          new Request("http://localhost/graph/internal/service-scopes/no-tse-scopes-svc", {
            method: "PUT",
            headers: { "Content-Type": "application/json", Authorization: authorization },
            body: JSON.stringify({ scopes: ["graph:read", "org:read"] }),
          }),
        );
        expect(res.status).toBe(status);
      },
    );
  });

  // -------------------------------------------------------------------------
  // DELETE /graph/internal/service-keys/:keyId
  // -------------------------------------------------------------------------

  describe("DELETE /graph/internal/service-keys/:keyId", () => {
    const SECRET = "test-internal-secret";

    beforeEach(() => {
      // Secret threaded into the factory — rebuild with it set for this block.
      app = createInternalGraphRoutes(layer, undefined, SECRET);
    });

    it("returns 501 when INTERNAL_SERVICE_SECRET is unset", async () => {
      const unconfigured = createInternalGraphRoutes(layer, undefined, undefined);
      const res = await unconfigured.handle(
        new Request("http://localhost/graph/internal/service-keys/some-key", {
          method: "DELETE",
          headers: { Authorization: `Bearer ${SECRET}` },
        }),
      );
      expect(res.status).toBe(501);
    });

    it("returns 401 with wrong secret", async () => {
      const res = await app.handle(
        new Request("http://localhost/graph/internal/service-keys/some-key", {
          method: "DELETE",
          headers: { Authorization: "Bearer wrong-secret" },
        }),
      );
      expect(res.status).toBe(401);
    });

    it("returns 200 and sets revokedAt on the key row", async () => {
      const { keyId } = await setupArcService("revoke-svc", "graph:read");

      const res = await app.handle(
        new Request(`http://localhost/graph/internal/service-keys/${keyId}`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${SECRET}` },
        }),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { ok: boolean };
      expect(body.ok).toBe(true);

      const rows = await runWithLayer(
        Effect.gen(function* () {
          const { db } = yield* Db;
          return yield* Effect.tryPromise({
            try: () =>
              db.select().from(serviceAccountKeys).where(eq(serviceAccountKeys.keyId, keyId)),
            catch: (e) => e,
          });
        }),
      );
      expect(rows[0]?.revokedAt).not.toBeNull();
    });

    const revokedAtOf = async (keyId: string) => {
      const rows = await runWithLayer(
        Effect.gen(function* () {
          const { db } = yield* Db;
          return yield* Effect.tryPromise({
            try: () =>
              db.select().from(serviceAccountKeys).where(eq(serviceAccountKeys.keyId, keyId)),
            catch: (e) => e,
          });
        }),
      );
      return rows[0]?.revokedAt;
    };

    it.each([
      ["no Authorization header", {}],
      ["a secret with one character too many", { Authorization: `Bearer ${SECRET}x` }],
    ] as const)("refuses %s with 401 and leaves the key live", async (_, headers) => {
      const { keyId } = await setupArcService("revoke-refused-svc", "graph:read");
      const res = await app.handle(
        new Request(`http://localhost/graph/internal/service-keys/${keyId}`, {
          method: "DELETE",
          headers,
        }),
      );
      expect(res.status).toBe(401);
      expect(await revokedAtOf(keyId)).toBeNull();
    });

    it("answers 500 without the database's text when the revoke write fails", async () => {
      const withSqlite = createTestLayerWithSqlite();
      layer = withSqlite.layer;
      const lines: LogLine[] = [];
      app = createInternalGraphRoutes(layer, undefined, SECRET, keepLines(lines));
      const { keyId } = await setupArcService("revoke-fails-svc", "graph:read");
      withSqlite.sqlite.run(
        "CREATE TRIGGER refuse_key_revoke BEFORE UPDATE ON service_account_keys BEGIN SELECT RAISE(ABORT, 'refused by test'); END;",
      );
      const res = await app.handle(
        new Request(`http://localhost/graph/internal/service-keys/${keyId}`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${SECRET}` },
        }),
      );
      expect(res.status).toBe(500);
      expect(await res.text()).not.toContain("refused by test");
      expect(await revokedAtOf(keyId)).toBeNull();
      // The route is the pattern, not the path, so the key id stays out of it.
      expect(errorLines(lines).map((line) => line.annotations)).toEqual([
        {
          route: "/graph/internal/service-keys/:keyId",
          error_class: expect.stringMatching(/SQLiteError$/),
          error_code: "SQLITE_CONSTRAINT_TRIGGER",
        },
      ]);
      expect(JSON.stringify(lines)).not.toContain(keyId);
    });

    // Workers serve these routes without ahead-of-time compilation, where
    // Elysia fills `route` on another path; the line still names the pattern.
    it("names the route's pattern on its failure line when served without compilation", async () => {
      const withSqlite = createTestLayerWithSqlite();
      layer = withSqlite.layer;
      const lines: LogLine[] = [];
      const dynamic = new Elysia({ aot: false }).use(
        createInternalGraphRoutes(layer, undefined, SECRET, keepLines(lines)),
      );
      const { keyId } = await setupArcService("revoke-dynamic-svc", "graph:read");
      withSqlite.sqlite.run(
        "CREATE TRIGGER refuse_key_revoke BEFORE UPDATE ON service_account_keys BEGIN SELECT RAISE(ABORT, 'refused by test'); END;",
      );

      const res = await dynamic.handle(
        new Request(`http://localhost/graph/internal/service-keys/${keyId}`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${SECRET}` },
        }),
      );

      expect(res.status).toBe(500);
      expect(errorLines(lines).map((line) => line.annotations["route"])).toEqual([
        "/graph/internal/service-keys/:keyId",
      ]);
      expect(JSON.stringify(lines)).not.toContain(keyId);
    });

    it("answers 404 for a key id that matches no key", async () => {
      const res = await app.handle(
        new Request("http://localhost/graph/internal/service-keys/no-such-key", {
          method: "DELETE",
          headers: { Authorization: `Bearer ${SECRET}` },
        }),
      );
      expect(res.status).toBe(404);
    });

    it("tells a repeat revoke that the key was already revoked", async () => {
      const { keyId } = await setupArcService("revoke-again-svc", "graph:read");
      const revoke = () =>
        app.handle(
          new Request(`http://localhost/graph/internal/service-keys/${keyId}`, {
            method: "DELETE",
            headers: { Authorization: `Bearer ${SECRET}` },
          }),
        );
      const first = await revoke();
      expect(await first.json()).toEqual({ ok: true });
      const second = await revoke();
      expect(second.status).toBe(200);
      expect(await second.json()).toEqual({ ok: true, alreadyRevoked: true });
    });

    it("refuses to re-register a revoked key id and keeps it revoked", async () => {
      const publicKeyJwk = await exportKeyToJwk((await generateArcKeyPair()).publicKey);
      const register = () =>
        app.handle(
          new Request("http://localhost/graph/internal/register-service", {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${SECRET}` },
            body: JSON.stringify({
              serviceId: "reregister-svc",
              keyId: "key-reregister-1",
              publicKeyJwk,
              allowedScopes: "graph:read",
            }),
          }),
        );
      expect((await register()).status).toBe(200);
      const revoked = await app.handle(
        new Request("http://localhost/graph/internal/service-keys/key-reregister-1", {
          method: "DELETE",
          headers: { Authorization: `Bearer ${SECRET}` },
        }),
      );
      expect(revoked.status).toBe(200);
      const firstRevokedAt = await revokedAtOf("key-reregister-1");
      expect(firstRevokedAt).not.toBeNull();

      const again = await register();
      expect(again.status).toBe(409);
      expect(await again.json()).toEqual({ error: "kid_revoked" });
      expect(await revokedAtOf("key-reregister-1")).toBe(firstRevokedAt);
    });

    // A revoke that commits between register-service's read of the key and
    // its upsert: the trigger revokes the key as the service row is written,
    // which lands after the read and before the key upsert.
    it("refuses a key id revoked while its registration runs, and keeps it revoked", async () => {
      const withSqlite = createTestLayerWithSqlite();
      layer = withSqlite.layer;
      app = createInternalGraphRoutes(layer, undefined, SECRET);
      const publicKeyJwk = await exportKeyToJwk((await generateArcKeyPair()).publicKey);
      const register = () =>
        app.handle(
          new Request("http://localhost/graph/internal/register-service", {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${SECRET}` },
            body: JSON.stringify({
              serviceId: "race-revoke-svc",
              keyId: "key-race-revoke-1",
              publicKeyJwk,
              allowedScopes: "graph:read",
            }),
          }),
        );
      expect((await register()).status).toBe(200);
      withSqlite.sqlite.run(
        "CREATE TRIGGER revoke_mid_registration AFTER UPDATE ON service_accounts WHEN NEW.service_id = 'race-revoke-svc' BEGIN UPDATE service_account_keys SET revoked_at = 1 WHERE key_id = 'key-race-revoke-1'; END;",
      );

      const again = await register();

      expect(again.status).toBe(409);
      expect(await again.json()).toEqual({ error: "kid_revoked" });
      expect(await revokedAtOf("key-race-revoke-1")).toBe(1);
    });

    it("a second revoke keeps the time the key was first revoked", async () => {
      const { keyId } = await setupArcService("revoke-twice-svc", "graph:read");
      const FIRST_REVOKED_AT = 1_000;
      await runWithLayer(
        Effect.gen(function* () {
          const { db } = yield* Db;
          return yield* Effect.tryPromise({
            try: () =>
              db
                .update(serviceAccountKeys)
                .set({ revokedAt: FIRST_REVOKED_AT })
                .where(eq(serviceAccountKeys.keyId, keyId)),
            catch: (e) => e,
          });
        }),
      );

      const res = await app.handle(
        new Request(`http://localhost/graph/internal/service-keys/${keyId}`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${SECRET}` },
        }),
      );
      expect(res.status).toBe(200);

      const rows = await runWithLayer(
        Effect.gen(function* () {
          const { db } = yield* Db;
          return yield* Effect.tryPromise({
            try: () =>
              db.select().from(serviceAccountKeys).where(eq(serviceAccountKeys.keyId, keyId)),
            catch: (e) => e,
          });
        }),
      );
      expect(rows[0]?.revokedAt).toBe(FIRST_REVOKED_AT);
    });

    it("after revocation, ARC-protected requests using the key return 401", async () => {
      const { token, keyId } = await setupArcService("evict-test-svc", "graph:read");

      // Confirm the token works before revocation
      const pre = await app.handle(
        new Request("http://localhost/graph/internal/either-blocked?profileA=a&profileB=b", {
          headers: { Authorization: `ARC ${token}` },
        }),
      );
      expect(pre.status).toBe(200);

      // Revoke the key — also evicts cache entry
      await app.handle(
        new Request(`http://localhost/graph/internal/service-keys/${keyId}`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${SECRET}` },
        }),
      );

      // Same token now rejected (cache evicted + key revoked in DB)
      const post = await app.handle(
        new Request("http://localhost/graph/internal/either-blocked?profileA=a&profileB=b", {
          headers: { Authorization: `ARC ${token}` },
        }),
      );
      expect(post.status).toBe(401);
    });
  });

  // -------------------------------------------------------------------------
  // PUT /graph/internal/service-scopes/:serviceId
  //
  // Sets the scopes of a service that already has a row and a live key, with
  // no key in the request. Every refusal leaves the service's row as it was.
  // -------------------------------------------------------------------------

  describe("PUT /graph/internal/service-scopes/:serviceId", () => {
    const SECRET = "test-internal-secret";
    const OLD = new Date(1_700_000_000_000);
    const nowSecs = () => Math.floor(Date.now() / 1000);

    beforeEach(() => {
      app = createInternalGraphRoutes(layer, undefined, SECRET);
    });

    const renew = (
      serviceId: string,
      body: unknown,
      headers: Record<string, string> = { Authorization: `Bearer ${SECRET}` },
      target: ReturnType<typeof createInternalGraphRoutes> = app,
    ) =>
      target.handle(
        new Request(
          `http://localhost/graph/internal/service-scopes/${encodeURIComponent(serviceId)}`,
          {
            method: "PUT",
            headers: { "Content-Type": "application/json", ...headers },
            body: JSON.stringify(body),
          },
        ),
      );

    /** A service row with an old `updated_at`, and one key row per entry. */
    async function seedService(
      serviceId: string,
      allowedScopes: string,
      keys: readonly { expiresAt: number | null; revokedAt: number | null }[],
    ): Promise<void> {
      const publicKeyJwk = await exportKeyToJwk((await generateArcKeyPair()).publicKey);
      await runWithLayer(
        Effect.gen(function* () {
          const { db } = yield* Db;
          yield* Effect.tryPromise({
            try: () =>
              db
                .insert(serviceAccounts)
                .values({ serviceId, allowedScopes, createdAt: OLD, updatedAt: OLD }),
            catch: (e) => e,
          });
          for (const key of keys) {
            yield* Effect.tryPromise({
              try: () =>
                db.insert(serviceAccountKeys).values({
                  keyId: crypto.randomUUID(),
                  serviceId,
                  publicKeyJwk,
                  registeredAt: OLD,
                  expiresAt: key.expiresAt,
                  revokedAt: key.revokedAt,
                }),
              catch: (e) => e,
            });
          }
        }),
      );
    }

    const serviceRow = (serviceId: string) =>
      runWithLayer(
        Effect.gen(function* () {
          const { db } = yield* Db;
          const rows = yield* Effect.tryPromise({
            try: () =>
              db.select().from(serviceAccounts).where(eq(serviceAccounts.serviceId, serviceId)),
            catch: (e) => e,
          });
          return rows[0];
        }),
      );

    const keyRows = (serviceId: string) =>
      runWithLayer(
        Effect.gen(function* () {
          const { db } = yield* Db;
          return yield* Effect.tryPromise({
            try: () =>
              db
                .select()
                .from(serviceAccountKeys)
                .where(eq(serviceAccountKeys.serviceId, serviceId))
                .orderBy(serviceAccountKeys.keyId),
            catch: (e) => e,
          });
        }),
      );

    /** The service's row is exactly as seeded. */
    async function expectUntouched(serviceId: string, allowedScopes: string): Promise<void> {
      const row = await serviceRow(serviceId);
      expect(row?.allowedScopes).toBe(allowedScopes);
      expect(row?.updatedAt.getTime()).toBe(OLD.getTime());
    }

    it("answers 501 and writes nothing when INTERNAL_SERVICE_SECRET is unset", async () => {
      await seedService("scopes-off-svc", "graph:read", [{ expiresAt: null, revokedAt: null }]);
      const unconfigured = createInternalGraphRoutes(layer, undefined, undefined);
      const res = await renew("scopes-off-svc", { scopes: ["org:read"] }, undefined, unconfigured);
      expect(res.status).toBe(501);
      await expectUntouched("scopes-off-svc", "graph:read");
    });

    it.each([
      ["no Authorization header", {}],
      ["a wrong secret", { Authorization: "Bearer wrong-secret" }],
      ["a secret with one character too many", { Authorization: `Bearer ${SECRET}x` }],
      ["the secret under another scheme", { Authorization: `Basic ${SECRET}` }],
    ] as const)("refuses %s with 401 and writes nothing", async (_, headers) => {
      await seedService("scopes-401-svc", "graph:read", [{ expiresAt: null, revokedAt: null }]);
      const res = await renew("scopes-401-svc", { scopes: ["org:read"] }, headers);
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "Unauthorized" });
      await expectUntouched("scopes-401-svc", "graph:read");
    });

    // The secret is checked before anything else, so a caller without it
    // learns nothing about scope names or which services exist.
    it.each([
      ["a scope PERMITTED_SCOPES does not hold", "scopes-order-svc", ["admin:write"]],
      ["a service with no row", "no-such-order-svc", ["graph:read"]],
      ["a service with no live key", "scopes-order-dead-svc", ["graph:read"]],
    ] as const)(
      "answers a wrong secret 401, and an unset one 501, before %s",
      async (_, id, scopes) => {
        await seedService("scopes-order-svc", "graph:read", [{ expiresAt: null, revokedAt: null }]);
        await seedService("scopes-order-dead-svc", "graph:read", [
          { expiresAt: null, revokedAt: 1 },
        ]);
        const wrong = await renew(id, { scopes }, { Authorization: "Bearer wrong-secret" });
        expect(wrong.status).toBe(401);
        expect(await wrong.json()).toEqual({ error: "Unauthorized" });
        const unconfigured = createInternalGraphRoutes(layer, undefined, undefined);
        const off = await renew(id, { scopes }, undefined, unconfigured);
        expect(off.status).toBe(501);
        expect(await serviceRow("no-such-order-svc")).toBeUndefined();
        await expectUntouched("scopes-order-svc", "graph:read");
      },
    );

    it.each([["admin:write"], ["Graph:Read"], [" graph:read"]])(
      "refuses the scope %j, which PERMITTED_SCOPES does not hold, with 400 and writes nothing",
      async (scope) => {
        await seedService("scopes-400-svc", "graph:read", [{ expiresAt: null, revokedAt: null }]);
        const res = await renew("scopes-400-svc", { scopes: ["org:read", scope] });
        expect(res.status).toBe(400);
        const body = (await res.json()) as { error: string };
        expect(body.error).toContain("Unknown scopes");
        await expectUntouched("scopes-400-svc", "graph:read");
      },
    );

    it.each([
      ["an empty list", { scopes: [] }],
      ["a scope named twice", { scopes: ["graph:read", "graph:read"] }],
      ["an empty scope name", { scopes: [""] }],
      ["no scopes field", {}],
      ["a comma-separated string", { scopes: "graph:read,org:read" }],
    ] as const)("refuses %s with 422 and writes nothing", async (_, body) => {
      await seedService("scopes-422-svc", "graph:read", [{ expiresAt: null, revokedAt: null }]);
      const res = await renew("scopes-422-svc", body);
      expect(res.status).toBe(422);
      await expectUntouched("scopes-422-svc", "graph:read");
    });

    it("refuses a service with no row with 404 and creates none", async () => {
      const res = await renew("no-such-svc", { scopes: ["graph:read"] });
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: "unknown_service" });
      expect(await serviceRow("no-such-svc")).toBeUndefined();
    });

    it.each([
      ["every key revoked", [{ expiresAt: null, revokedAt: 1_000 }]],
      ["every key expired", [{ expiresAt: 1_000, revokedAt: null }]],
      [
        "one key revoked and one expired",
        [
          { expiresAt: null, revokedAt: 1_000 },
          { expiresAt: 1_000, revokedAt: null },
        ],
      ],
      ["no key at all", []],
    ] as const)(
      "refuses a service with %s with 409 and writes nothing, whatever keys another service holds",
      async (_, keys) => {
        await seedService("scopes-live-neighbour-svc", "graph:read", [
          { expiresAt: null, revokedAt: null },
        ]);
        await seedService("scopes-dead-svc", "graph:read", keys);
        const res = await renew("scopes-dead-svc", { scopes: ["graph:read", "org:read"] });
        expect(res.status).toBe(409);
        expect(await res.json()).toEqual({ error: "no_live_key" });
        await expectUntouched("scopes-dead-svc", "graph:read");
      },
    );

    it("counts a key as live until the second its expiry names", async () => {
      const at = 1_800_000_000;
      vi.useFakeTimers({ toFake: ["Date"] });
      try {
        vi.setSystemTime(at * 1000);
        await seedService("scopes-ends-now-svc", "graph:read", [
          { expiresAt: at, revokedAt: null },
        ]);
        await seedService("scopes-ends-next-svc", "graph:read", [
          { expiresAt: at + 1, revokedAt: null },
        ]);
        expect((await renew("scopes-ends-now-svc", { scopes: ["org:read"] })).status).toBe(409);
        expect((await renew("scopes-ends-next-svc", { scopes: ["org:read"] })).status).toBe(200);
      } finally {
        vi.useRealTimers();
      }
    });

    it("takes every permitted scope at once", async () => {
      const every = [
        "graph:read",
        "graph:resolve-account",
        "account:erase",
        "step-up:verify",
        "app-enrollment:write",
        "org:read",
        "account:email-read",
      ];
      await seedService("scopes-every-svc", "graph:read", [{ expiresAt: null, revokedAt: null }]);
      const res = await renew("scopes-every-svc", { scopes: every });
      expect(res.status).toBe(200);
      expect((await serviceRow("scopes-every-svc"))?.allowedScopes).toBe(every.join(","));
    });

    it("sets a service's scopes with a live key, leaves its keys and every other service alone, and says how long isolates may keep the old scopes", async () => {
      await seedService("scopes-ok-svc", "graph:read,org:read", [
        { expiresAt: null, revokedAt: 1_000 },
        { expiresAt: nowSecs() + 3_600, revokedAt: null },
      ]);
      await seedService("scopes-other-svc", "graph:read", [{ expiresAt: null, revokedAt: null }]);
      const keysBefore = await keyRows("scopes-ok-svc");

      const widened = await renew("scopes-ok-svc", {
        scopes: ["graph:read", "org:read", "step-up:verify"],
      });
      expect(widened.status).toBe(200);
      expect(await widened.json()).toEqual({
        ok: true,
        scopes: ["graph:read", "org:read", "step-up:verify"],
        staleForUpToSeconds: 300,
      });
      const row = await serviceRow("scopes-ok-svc");
      expect(row?.allowedScopes).toBe("graph:read,org:read,step-up:verify");
      expect(row?.updatedAt.getTime()).toBeGreaterThan(OLD.getTime());

      const narrowed = await renew("scopes-ok-svc", { scopes: ["org:read"] });
      expect(narrowed.status).toBe(200);
      expect((await serviceRow("scopes-ok-svc"))?.allowedScopes).toBe("org:read");

      expect(await keyRows("scopes-ok-svc")).toEqual(keysBefore);
      await expectUntouched("scopes-other-svc", "graph:read");
    });

    it("reaches the key the service already signs with: a withdrawn scope stops verifying and an added one starts, once the isolate's cached entry is gone", async () => {
      const { token, keyPair, keyId } = await setupArcService("scopes-reach-svc", "graph:read");
      const eitherBlocked = (bearer: string) =>
        app.handle(
          new Request("http://localhost/graph/internal/either-blocked?profileA=a&profileB=b", {
            headers: { Authorization: `ARC ${bearer}` },
          }),
        );
      expect((await eitherBlocked(token)).status).toBe(200);

      expect((await renew("scopes-reach-svc", { scopes: ["org:read"] })).status).toBe(200);
      // The cache is unchanged by the renewal: this isolate keeps the key's
      // old scopes until its entry expires.
      expect((await eitherBlocked(token)).status).toBe(200);
      clearPublicKeyCache();
      expect((await eitherBlocked(token)).status).toBe(401);

      const wider = await createArcToken(keyPair.privateKey, {
        iss: "scopes-reach-svc",
        aud: "osn-api",
        scope: "graph:read,org:read",
        kid: keyId,
      });
      expect((await eitherBlocked(wider)).status).toBe(401);
      clearPublicKeyCache();
      expect((await renew("scopes-reach-svc", { scopes: ["graph:read", "org:read"] })).status).toBe(
        200,
      );
      expect((await eitherBlocked(wider)).status).toBe(200);
    });

    it("answers 500 without the database's text when the write fails, and leaves the scopes as they were", async () => {
      const withSqlite = createTestLayerWithSqlite();
      layer = withSqlite.layer;
      const lines: LogLine[] = [];
      app = createInternalGraphRoutes(layer, undefined, SECRET, keepLines(lines));
      await seedService("scopes-fail-svc", "graph:read", [{ expiresAt: null, revokedAt: null }]);
      withSqlite.sqlite.run(
        "CREATE TRIGGER refuse_scopes BEFORE UPDATE ON service_accounts BEGIN SELECT RAISE(ABORT, 'refused by test'); END;",
      );
      const res = await renew("scopes-fail-svc", { scopes: ["org:read"] });
      expect(res.status).toBe(500);
      expect(await res.text()).not.toContain("refused by test");
      await expectUntouched("scopes-fail-svc", "graph:read");
      expect(errorLines(lines).map((line) => line.annotations)).toEqual([
        {
          route: "/graph/internal/service-scopes/:serviceId",
          error_class: expect.stringMatching(/SQLiteError$/),
          error_code: "SQLITE_CONSTRAINT_TRIGGER",
          service_id: "scopes-fail-svc",
        },
      ]);
    });
  });
});
