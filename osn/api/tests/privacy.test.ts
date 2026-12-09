import { accounts } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import type { RateLimiterBackend } from "@shared/rate-limit";
import { eq } from "drizzle-orm";
import { Effect, Layer } from "effect";
import { describe, it, expect, beforeEach, beforeAll } from "vitest";

import { createGraphRoutes } from "../src/routes/graph";
import { createAuthService } from "../src/services/auth";
import { toPublicProfile } from "../src/services/auth/types";
import { makeTestAuthConfig } from "./helpers/auth-config";
import { createTestLayer } from "./helpers/db";
import { registerWithPasskey, signUpCaller } from "./helpers/passkey-row";
import { createAuthRoutes, createProfileRoutes } from "./helpers/routes";

let config: Awaited<ReturnType<typeof makeTestAuthConfig>>;

beforeAll(async () => {
  config = await makeTestAuthConfig();
});

function assertNoAccountId(obj: unknown, path = "$"): void {
  if (obj === null || obj === undefined || typeof obj !== "object") return;
  if (Array.isArray(obj)) {
    obj.forEach((item, i) => assertNoAccountId(item, `${path}[${i}]`));
    return;
  }
  for (const [key, val] of Object.entries(obj as Record<string, unknown>)) {
    if (key === "accountId" || key === "account_id") {
      throw new Error(`accountId leaked at ${path}.${key}`);
    }
    assertNoAccountId(val, `${path}.${key}`);
  }
}

function decodeJwtPayload(token: string): Record<string, unknown> {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("Invalid JWT");
  return JSON.parse(Buffer.from(parts[1]!, "base64url").toString());
}

describe("privacy invariants", () => {
  let authApp: ReturnType<typeof createAuthRoutes>;
  let profileApp: ReturnType<typeof createProfileRoutes>;
  let layer: ReturnType<typeof createTestLayer>;
  let auth: ReturnType<typeof createAuthService>;

  beforeEach(() => {
    layer = createTestLayer();
    authApp = createAuthRoutes(config, layer);
    profileApp = createProfileRoutes(config, layer);
    auth = createAuthService(config);
  });

  async function registerAccount(email: string, handle: string) {
    const profile = await Effect.runPromise(
      registerWithPasskey(auth, email, handle).pipe(Effect.provide(layer)),
    );
    const tokens = await Effect.runPromise(
      auth
        .issueTokens(
          profile.id,
          profile.accountId,
          profile.email,
          profile.handle,
          profile.displayName,
        )
        .pipe(Effect.provide(layer)),
    );
    return { profile, tokens };
  }

  describe("accountId never in API response bodies", () => {
    it("service-layer register does not expose accountId in its public shape", async () => {
      const profile = await Effect.runPromise(
        auth.registerProfile("priv1@test.com", "priv1").pipe(Effect.provide(layer)),
      );
      const wirePayload = toPublicProfile(profile, profile.email);
      assertNoAccountId(wirePayload);
    });

    it("POST /profiles/create response has no accountId", async () => {
      const { tokens } = await registerAccount("priv2@test.com", "priv2");
      const res = await profileApp.handle(
        new Request("http://localhost/profiles/create", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${tokens.accessToken}`,
          },
          body: JSON.stringify({ handle: "priv2alt" }),
        }),
      );
      expect(res.status).toBe(201);
      assertNoAccountId(await res.json());
    });

    it("GET /profiles/list response has no accountId", async () => {
      const { tokens } = await registerAccount("priv3@test.com", "priv3");
      const res = await authApp.handle(
        new Request("http://localhost/profiles/list", {
          headers: { Authorization: `Bearer ${tokens.accessToken}` },
        }),
      );
      expect(res.status).toBe(200);
      assertNoAccountId(await res.json());
    });

    it("POST /profiles/switch response has no accountId", async () => {
      const { profile, tokens } = await registerAccount("priv4@test.com", "priv4");
      const res = await authApp.handle(
        new Request("http://localhost/profiles/switch", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${tokens.accessToken}`,
          },
          body: JSON.stringify({
            profile_id: profile.id,
          }),
        }),
      );
      expect(res.status).toBe(200);
      assertNoAccountId(await res.json());
    });
  });

  describe("access token claims", () => {
    it("access token sub is profileId, not accountId", async () => {
      const { profile, tokens } = await registerAccount("priv5@test.com", "priv5");
      const claims = decodeJwtPayload(tokens.accessToken);
      expect(claims.sub).toBe(profile.id);
      expect(claims.sub).toMatch(/^usr_/);
      expect(claims).not.toHaveProperty("accountId");
      expect(claims).not.toHaveProperty("account_id");
    });
  });

  describe("WebAuthn userID isolation", () => {
    it("passkeyUserId is generated on account creation", async () => {
      const profile = await Effect.runPromise(
        auth.registerProfile("priv6@test.com", "priv6").pipe(Effect.provide(layer)),
      );
      const result = await Effect.runPromise(
        auth.findProfileByEmail("priv6@test.com").pipe(Effect.provide(layer)),
      );
      expect(result).not.toBeNull();
      expect(result).not.toHaveProperty("passkeyUserId");

      const [account] = await Effect.runPromise(
        Effect.gen(function* () {
          const { db } = yield* Db;
          return yield* Effect.promise(() =>
            db.select().from(accounts).where(eq(accounts.id, profile.accountId)),
          );
        }).pipe(Effect.provide(layer)),
      );
      expect(typeof account?.passkeyUserId).toBe("string");
      expect(account!.passkeyUserId.length).toBeGreaterThan(0);
      expect(account!.passkeyUserId).not.toBe(profile.accountId);

      const { options } = await Effect.runPromise(
        Effect.gen(function* () {
          return yield* auth.beginPasskeyRegistration(
            profile.accountId,
            undefined,
            yield* signUpCaller(profile.accountId),
          );
        }).pipe(Effect.provide(layer)),
      );
      const userHandle = Buffer.from(options.user.id, "base64url").toString("utf8");
      expect(userHandle).toBe(account!.passkeyUserId);
      expect(userHandle).not.toContain(profile.accountId);
      expect(userHandle).not.toMatch(/acc_/);
    });

    it("two profiles on same account cannot be correlated via profile data", async () => {
      const { profile: p1, tokens } = await registerAccount("priv7@test.com", "priv7");

      const res = await profileApp.handle(
        new Request("http://localhost/profiles/create", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${tokens.accessToken}`,
          },
          body: JSON.stringify({ handle: "priv7alt" }),
        }),
      );
      expect(res.status).toBe(201);
      const { profile: p2 } = (await res.json()) as { profile: { id: string; handle: string } };

      expect(p1.id).not.toBe(p2.id);
      assertNoAccountId(p2);
    });
  });

  describe("rate limiting isolation", () => {
    it("access tokens for different profiles have different sub claims, and the graph limiter keys on each", async () => {
      const { profile: p1, tokens: t1 } = await registerAccount("priv8@test.com", "priv8");

      await profileApp.handle(
        new Request("http://localhost/profiles/create", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${t1.accessToken}`,
          },
          body: JSON.stringify({ handle: "priv8alt" }),
        }),
      );
      const listRes = await authApp.handle(
        new Request("http://localhost/profiles/list", {
          headers: { Authorization: `Bearer ${t1.accessToken}` },
        }),
      );
      const { profiles } = (await listRes.json()) as {
        profiles: Array<{ id: string; handle: string }>;
      };
      const altProfile = profiles.find((p) => p.handle === "priv8alt")!;
      expect(altProfile).toBeDefined();

      const switchRes = await authApp.handle(
        new Request("http://localhost/profiles/switch", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${t1.accessToken}`,
          },
          body: JSON.stringify({
            profile_id: altProfile.id,
          }),
        }),
      );
      const { access_token: altAccessToken } = (await switchRes.json()) as {
        access_token: string;
      };

      const claims1 = decodeJwtPayload(t1.accessToken);
      const claims2 = decodeJwtPayload(altAccessToken);
      expect(claims1.sub).toBe(p1.id);
      expect(claims2.sub).toBe(altProfile.id);
      expect(claims1.sub).not.toBe(claims2.sub);

      const keys: string[] = [];
      const recording: RateLimiterBackend = {
        check: (key) => {
          keys.push(key);
          return true;
        },
      };
      const graphApp = createGraphRoutes(config, layer, Layer.empty, recording);
      for (const token of [t1.accessToken, altAccessToken]) {
        // eslint-disable-next-line no-await-in-loop -- one write per profile, in order
        await graphApp.handle(
          new Request("http://localhost/graph/blocks/nobody", {
            method: "POST",
            headers: { Authorization: `Bearer ${token}` },
          }),
        );
      }
      expect(keys).toEqual([p1.id, altProfile.id]);
      expect(keys.some((key) => key.includes(p1.accountId))).toBe(false);
    });
  });
});
