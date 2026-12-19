import { passkeys } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { makeLogEmailLive } from "@shared/email";
import type { StepUpPurpose } from "@shared/observability/metrics";
import { eq } from "drizzle-orm";
import { Effect, Layer } from "effect";
import { describe, it, expect, beforeAll, beforeEach } from "vitest";

import { now, toDbDate } from "../../src/lib/clock";
import { createAuthService } from "../../src/services/auth";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { createTestLayer } from "../helpers/db";
import { createAuthRoutes } from "../helpers/routes";
import { stepUpThroughRoutes } from "../helpers/step-up-link";

let config: Awaited<ReturnType<typeof makeTestAuthConfig>>;

beforeAll(async () => {
  config = await makeTestAuthConfig();
});

describe("passkey management routes", () => {
  let app: ReturnType<typeof createAuthRoutes>;
  let layer: ReturnType<typeof createTestLayer>;
  let svc: ReturnType<typeof createAuthService>;

  beforeEach(() => {
    layer = createTestLayer();
    app = createAuthRoutes(config, layer);
    svc = createAuthService(config);
  });

  async function seedAccount() {
    const profile = await Effect.runPromise(
      svc.registerProfile("pk-mgmt@example.com", "pkmgmt").pipe(Effect.provide(layer)),
    );
    const tokens = await Effect.runPromise(
      svc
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

  async function setupStepUp() {
    const email = makeLogEmailLive();
    const appWithOtp = createAuthRoutes(
      { ...config, passkeyDeleteAllowedAmr: ["webauthn", "otp"] },
      Layer.merge(layer, email.layer),
    );
    const { profile, tokens } = await seedAccount();
    const accessToken = tokens.accessToken;

    const mintOtpStepUp = (purpose: StepUpPurpose = "passkey_delete"): Promise<string> =>
      stepUpThroughRoutes(appWithOtp, accessToken, () => email.recorded(), purpose);

    return { app: appWithOtp, accessToken, tokens, profile, mintOtpStepUp };
  }

  async function seedPasskey(accountId: string, label: string | null = null) {
    const id = `pk_${Math.random().toString(16).slice(2, 14).padEnd(12, "0")}`;
    await Effect.runPromise(
      Effect.gen(function* () {
        const { db } = yield* Db;
        yield* Effect.tryPromise(() =>
          db.insert(passkeys).values({
            id,
            accountId,
            credentialId: `cred-${id}`,
            publicKey: "AAAA",
            counter: 0,
            transports: null,
            createdAt: toDbDate(now()),
            label,
            lastUsedAt: null,
            aaguid: null,
            backupEligible: false,
            backupState: false,
            updatedAt: null,
          }),
        );
      }).pipe(Effect.provide(layer)),
    );
    return id;
  }

  describe("GET /passkeys", () => {
    it("returns 401 without bearer", async () => {
      const res = await app.handle(new Request("http://localhost/passkeys"));
      expect(res.status).toBe(401);
    });

    it("returns the caller's passkeys", async () => {
      const { tokens, profile } = await seedAccount();
      await seedPasskey(profile.accountId, "Laptop");
      const res = await app.handle(
        new Request("http://localhost/passkeys", {
          headers: { Authorization: `Bearer ${tokens.accessToken}` },
        }),
      );
      expect(res.status).toBe(200);
      const json = (await res.json()) as { passkeys: { label: string | null }[] };
      expect(json.passkeys).toHaveLength(1);
      expect(json.passkeys[0]!.label).toBe("Laptop");
    });

    it("sets cache-control: private, no-store", async () => {
      const { tokens } = await seedAccount();
      const res = await app.handle(
        new Request("http://localhost/passkeys", {
          headers: { Authorization: `Bearer ${tokens.accessToken}` },
        }),
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
    });

    it("returns every PasskeySummary field, nullable ones included", async () => {
      const { tokens, profile } = await seedAccount();
      const id = await seedPasskey(profile.accountId, "Laptop");
      const res = await app.handle(
        new Request("http://localhost/passkeys", {
          headers: { Authorization: `Bearer ${tokens.accessToken}` },
        }),
      );
      expect(res.status).toBe(200);
      const json = (await res.json()) as { passkeys: Record<string, unknown>[] };
      const pk = json.passkeys[0]!;
      expect(Object.keys(pk).toSorted()).toEqual(
        [
          "aaguid",
          "backupEligible",
          "backupState",
          "createdAt",
          "id",
          "label",
          "lastUsedAt",
          "transports",
        ].toSorted(),
      );
      expect(pk.id).toBe(id);
      expect(pk.aaguid).toBeNull();
      expect(pk.transports).toBeNull();
      expect(pk.lastUsedAt).toBeNull();
      expect(pk.backupEligible).toBe(false);
      expect(pk.backupState).toBe(false);
      expect(typeof pk.createdAt).toBe("number");
    });
  });

  describe("PATCH /passkeys/:id", () => {
    it("returns 401 without bearer", async () => {
      const res = await app.handle(
        new Request("http://localhost/passkeys/pk_abcdef012345", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ label: "X" }),
        }),
      );
      expect(res.status).toBe(401);
    });

    it("returns 403 without step-up token", async () => {
      const { tokens, profile } = await seedAccount();
      const pk = await seedPasskey(profile.accountId);
      const res = await app.handle(
        new Request(`http://localhost/passkeys/${pk}`, {
          method: "PATCH",
          headers: {
            Authorization: `Bearer ${tokens.accessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ label: "Renamed" }),
        }),
      );
      expect(res.status).toBe(403);
      const json = (await res.json()) as { error?: string };
      expect(json.error).toBe("step_up_required");
    });

    it("renames a passkey with a valid step-up token", async () => {
      const { app: verifiedApp, accessToken, profile, mintOtpStepUp } = await setupStepUp();
      const pk = await seedPasskey(profile.accountId);
      const stepUp = await mintOtpStepUp();

      const res = await verifiedApp.handle(
        new Request(`http://localhost/passkeys/${pk}`, {
          method: "PATCH",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json",
            "X-Step-Up-Token": stepUp,
          },
          body: JSON.stringify({ label: "Renamed" }),
        }),
      );
      expect(res.status).toBe(200);

      const list = await verifiedApp.handle(
        new Request("http://localhost/passkeys", {
          headers: { Authorization: `Bearer ${accessToken}` },
        }),
      );
      const json = (await list.json()) as { passkeys: { id: string; label: string | null }[] };
      expect(json.passkeys).toEqual([expect.objectContaining({ id: pk, label: "Renamed" })]);
    });

    it("rejects malformed passkey ids at the route layer", async () => {
      const { tokens } = await seedAccount();
      const res = await app.handle(
        new Request("http://localhost/passkeys/not-a-pk-id", {
          method: "PATCH",
          headers: {
            Authorization: `Bearer ${tokens.accessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ label: "X" }),
        }),
      );
      expect([400, 422]).toContain(res.status);
    });
  });

  describe("DELETE /passkeys/:id", () => {
    it("returns 401 without bearer", async () => {
      const res = await app.handle(
        new Request("http://localhost/passkeys/pk_abcdef012345", { method: "DELETE" }),
      );
      expect(res.status).toBe(401);
    });

    it("returns 403 without step-up token", async () => {
      const { tokens, profile } = await seedAccount();
      const pk = await seedPasskey(profile.accountId);
      await seedPasskey(profile.accountId);
      const res = await app.handle(
        new Request(`http://localhost/passkeys/${pk}`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${tokens.accessToken}` },
        }),
      );
      expect(res.status).toBe(403);
      const json = (await res.json()) as { error?: string };
      expect(json.error).toBe("step_up_required");
    });

    it("returns 400 for a body that is not JSON, before it asks for a step-up token", async () => {
      const { tokens, profile } = await seedAccount();
      const pk = await seedPasskey(profile.accountId);
      await seedPasskey(profile.accountId);
      const res = await app.handle(
        new Request(`http://localhost/passkeys/${pk}`, {
          method: "DELETE",
          headers: {
            Authorization: `Bearer ${tokens.accessToken}`,
            "content-type": "application/json",
          },
          body: "{not json",
        }),
      );
      expect(res.status).toBe(400);
    });

    it("succeeds with a valid step-up token and returns { remaining }", async () => {
      const { app: verifiedApp, accessToken, profile, mintOtpStepUp } = await setupStepUp();
      const pk = await seedPasskey(profile.accountId);
      await seedPasskey(profile.accountId);
      const stepUp = await mintOtpStepUp();

      const res = await verifiedApp.handle(
        new Request(`http://localhost/passkeys/${pk}`, {
          method: "DELETE",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "X-Step-Up-Token": stepUp,
          },
        }),
      );
      expect(res.status).toBe(200);
      const json = (await res.json()) as { success?: boolean; remaining?: number };
      expect(json.success).toBe(true);
      expect(json.remaining).toBe(1);
    });

    it("rejects a step-up token minted for another ceremony (purpose binding)", async () => {
      const { app: verifiedApp, accessToken, profile, mintOtpStepUp } = await setupStepUp();
      const pk = await seedPasskey(profile.accountId);
      await seedPasskey(profile.accountId);
      const wrongPurpose = await mintOtpStepUp("recovery_generate");

      const res = await verifiedApp.handle(
        new Request(`http://localhost/passkeys/${pk}`, {
          method: "DELETE",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "X-Step-Up-Token": wrongPurpose,
          },
        }),
      );
      expect(res.status).toBe(400);
    });

    it("keeps the caller's session and revokes the others without a cookie", async () => {
      const { app: verifiedApp, accessToken, tokens, profile, mintOtpStepUp } = await setupStepUp();
      const other = await Effect.runPromise(
        svc
          .issueTokens(
            profile.id,
            profile.accountId,
            profile.email,
            profile.handle,
            profile.displayName,
          )
          .pipe(Effect.provide(layer)),
      );
      const pk = await seedPasskey(profile.accountId);
      await seedPasskey(profile.accountId);
      const stepUp = await mintOtpStepUp();

      const res = await verifiedApp.handle(
        new Request(`http://localhost/passkeys/${pk}`, {
          method: "DELETE",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "X-Step-Up-Token": stepUp,
          },
        }),
      );
      expect(res.status).toBe(200);

      await Effect.runPromise(
        svc.verifyRefreshToken(tokens.refreshToken).pipe(Effect.provide(layer)),
      );
      const err = await Effect.runPromise(
        Effect.flip(svc.verifyRefreshToken(other.refreshToken)).pipe(Effect.provide(layer)),
      );
      expect(err._tag).toBe("AuthError");
    });

    it("fails closed (409) when the caller's session binding is stale", async () => {
      const { app: verifiedApp, accessToken, tokens, profile, mintOtpStepUp } = await setupStepUp();
      const pk = await seedPasskey(profile.accountId);
      await seedPasskey(profile.accountId);
      const stepUp = await mintOtpStepUp();
      await Effect.runPromise(
        svc.invalidateSession(tokens.refreshToken).pipe(Effect.provide(layer)),
      );

      const res = await verifiedApp.handle(
        new Request(`http://localhost/passkeys/${pk}`, {
          method: "DELETE",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "X-Step-Up-Token": stepUp,
          },
        }),
      );
      expect(res.status).toBe(409);
    });

    it("rejects the emailed-link step-up when passkeyDeleteAllowedAmr omits it", async () => {
      const email = makeLogEmailLive();
      const strictApp = createAuthRoutes(config, Layer.merge(layer, email.layer));
      const { tokens, profile } = await seedAccount();
      const pk = await seedPasskey(profile.accountId);
      await seedPasskey(profile.accountId);

      const step_up_token = await stepUpThroughRoutes(
        strictApp,
        tokens.accessToken,
        () => email.recorded(),
        "passkey_delete",
      );

      const res = await strictApp.handle(
        new Request(`http://localhost/passkeys/${pk}`, {
          method: "DELETE",
          headers: {
            Authorization: `Bearer ${tokens.accessToken}`,
            "X-Step-Up-Token": step_up_token,
          },
        }),
      );
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
    });
  });

  describe("PATCH /passkeys/:id (cross-account)", () => {
    it("rejects renaming another account's passkey at the HTTP layer", async () => {
      const alice = await setupStepUp();
      const bobProfile = await Effect.runPromise(
        svc.registerProfile("pk-mgmt-bob@example.com", "pkmgmtbob").pipe(Effect.provide(layer)),
      );
      const bobPk = await seedPasskey(bobProfile.accountId, "Bob's laptop");
      const stepUp = await alice.mintOtpStepUp();

      const res = await alice.app.handle(
        new Request(`http://localhost/passkeys/${bobPk}`, {
          method: "PATCH",
          headers: {
            Authorization: `Bearer ${alice.accessToken}`,
            "Content-Type": "application/json",
            "X-Step-Up-Token": stepUp,
          },
          body: JSON.stringify({ label: "stolen" }),
        }),
      );
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "invalid_request" });

      const [bobRow] = await Effect.runPromise(
        Effect.gen(function* () {
          const { db } = yield* Db;
          return yield* Effect.promise(() =>
            db.select({ label: passkeys.label }).from(passkeys).where(eq(passkeys.id, bobPk)),
          );
        }).pipe(Effect.provide(layer)),
      );
      expect(bobRow?.label).toBe("Bob's laptop");
    });
  });
});
