import { makeLogEmailLive, type RecordedEmail } from "@shared/email";
import { Effect, Layer } from "effect";
import { describe, it, expect, beforeAll } from "vitest";

import { createAuthService } from "../../src/services/auth";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { createTestLayer } from "../helpers/db";
import { registerThroughRoutes } from "../helpers/registration";
import { createAuthRoutes } from "../helpers/routes";
import { mintStepUpToken } from "../helpers/step-up-session";

function buildEmailCapture(baseLayer: ReturnType<typeof createTestLayer>) {
  const rec = makeLogEmailLive();
  return {
    layer: Layer.merge(baseLayer, rec.layer),
    recorded: () => rec.recorded(),
  };
}

let config: Awaited<ReturnType<typeof makeTestAuthConfig>>;

beforeAll(async () => {
  config = await makeTestAuthConfig();
});

async function registerAndGetAccessToken(
  app: ReturnType<typeof createAuthRoutes>,
  captured: { recorded: () => readonly RecordedEmail[] },
  email: string,
  handle: string,
): Promise<string> {
  return (await registerThroughRoutes(app, captured.recorded, email, handle)).accessToken;
}

describe("cross-device login routes", () => {
  it("POST /login/cross-device/begin returns 200 with requestId + secret", async () => {
    const base = createTestLayer();
    const { layer } = buildEmailCapture(base);
    const app = createAuthRoutes(config, layer);

    const res = await app.handle(
      new Request("http://localhost/login/cross-device/begin", { method: "POST" }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      requestId: string;
      cdlSecret: string;
      expiresAt: number;
    };
    expect(body.requestId).toMatch(/^cdl_[a-f0-9]{12}$/);
    expect(body.cdlSecret).toHaveLength(64);
    expect(body.expiresAt).toBeGreaterThan(0);
  });

  it("POST /login/cross-device/:requestId/status returns pending before approval", async () => {
    const base = createTestLayer();
    const { layer } = buildEmailCapture(base);
    const app = createAuthRoutes(config, layer);

    const beginRes = await app.handle(
      new Request("http://localhost/login/cross-device/begin", { method: "POST" }),
    );
    const { requestId, cdlSecret: secret } = (await beginRes.json()) as {
      requestId: string;
      cdlSecret: string;
    };

    const statusRes = await app.handle(
      new Request(`http://localhost/login/cross-device/${requestId}/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ secret }),
      }),
    );
    expect(statusRes.status).toBe(200);
    const body = (await statusRes.json()) as { status: string };
    expect(body.status).toBe("pending");
  });

  it("full lifecycle: begin → approve → poll returns session with Set-Cookie", async () => {
    const base = createTestLayer();
    const cap = buildEmailCapture(base);
    const app = createAuthRoutes(config, cap.layer);
    const auth = createAuthService(config);

    const registered = await registerThroughRoutes(
      app,
      cap.recorded,
      "cdl-route@example.com",
      "cdl_route_user",
    );
    const accessToken = registered.accessToken;
    const stepUpToken = await Effect.runPromise(
      Effect.gen(function* () {
        const profile = yield* auth.findProfileByHandle("cdl_route_user");
        return yield* mintStepUpToken(auth, profile!.accountId, "passkey", "cross_device_approve");
      }).pipe(Effect.provide(cap.layer)),
    );

    const beginRes = await app.handle(
      new Request("http://localhost/login/cross-device/begin", { method: "POST" }),
    );
    const { requestId, cdlSecret: secret } = (await beginRes.json()) as {
      requestId: string;
      cdlSecret: string;
    };

    const approveRes = await app.handle(
      new Request(`http://localhost/login/cross-device/${requestId}/approve`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ secret, step_up_token: stepUpToken }),
      }),
    );
    expect(approveRes.status).toBe(200);
    const approveBody = (await approveRes.json()) as { success: boolean };
    expect(approveBody.success).toBe(true);

    const statusRes = await app.handle(
      new Request(`http://localhost/login/cross-device/${requestId}/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ secret }),
      }),
    );
    expect(statusRes.status).toBe(200);
    const statusBody = (await statusRes.json()) as {
      status: string;
      session: { access_token: string; token_type: string; expires_in: number };
      profile: { handle: string };
    };
    expect(statusBody.status).toBe("approved");
    expect(statusBody.session.access_token).toBeTruthy();
    expect(statusBody.session.token_type).toBe("Bearer");
    expect(statusBody.profile.handle).toBe("cdl_route_user");

    const cookie = statusRes.headers.get("set-cookie");
    expect(cookie).toBeTruthy();
    expect(cookie).toContain("osn_session");
  });

  it("approve returns 401 without access token", async () => {
    const base = createTestLayer();
    const { layer } = buildEmailCapture(base);
    const app = createAuthRoutes(config, layer);

    const beginRes = await app.handle(
      new Request("http://localhost/login/cross-device/begin", { method: "POST" }),
    );
    const { requestId, cdlSecret: secret } = (await beginRes.json()) as {
      requestId: string;
      cdlSecret: string;
    };

    const res = await app.handle(
      new Request(`http://localhost/login/cross-device/${requestId}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ secret }),
      }),
    );
    expect(res.status).toBe(401);
  });

  it("approve requires a webauthn cross_device_approve step-up token", async () => {
    const base = createTestLayer();
    const cap = buildEmailCapture(base);
    const app = createAuthRoutes(config, cap.layer);
    const auth = createAuthService(config);

    const { accessToken } = await registerThroughRoutes(
      app,
      cap.recorded,
      "cdl-stepup@example.com",
      "cdl_stepup",
    );
    const accountId = await Effect.runPromise(
      Effect.gen(function* () {
        const profile = yield* auth.findProfileByHandle("cdl_stepup");
        return profile!.accountId;
      }).pipe(Effect.provide(cap.layer)),
    );

    const beginRes = await app.handle(
      new Request("http://localhost/login/cross-device/begin", { method: "POST" }),
    );
    const { requestId, cdlSecret: secret } = (await beginRes.json()) as {
      requestId: string;
      cdlSecret: string;
    };

    const missing = await app.handle(
      new Request(`http://localhost/login/cross-device/${requestId}/approve`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ secret }),
      }),
    );
    expect(missing.status).toBe(403);
    expect(await missing.json()).toEqual({ error: "step_up_required" });

    const otpToken = await Effect.runPromise(
      mintStepUpToken(auth, accountId, "otp", "cross_device_approve").pipe(
        Effect.provide(cap.layer),
      ),
    );
    const otpRes = await app.handle(
      new Request(`http://localhost/login/cross-device/${requestId}/approve`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ secret, step_up_token: otpToken }),
      }),
    );
    expect(otpRes.status).toBe(400);

    const totpToken = await Effect.runPromise(
      mintStepUpToken(auth, accountId, "totp", "cross_device_approve").pipe(
        Effect.provide(cap.layer),
      ),
    );
    const totpRes = await app.handle(
      new Request(`http://localhost/login/cross-device/${requestId}/approve`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ secret, step_up_token: totpToken }),
      }),
    );
    expect(totpRes.status).toBe(400);

    const wrongPurposeToken = await Effect.runPromise(
      mintStepUpToken(auth, accountId, "passkey", "recovery_generate").pipe(
        Effect.provide(cap.layer),
      ),
    );
    const wrongPurposeRes = await app.handle(
      new Request(`http://localhost/login/cross-device/${requestId}/approve`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ secret, step_up_token: wrongPurposeToken }),
      }),
    );
    expect(wrongPurposeRes.status).toBe(400);

    const statusRes = await app.handle(
      new Request(`http://localhost/login/cross-device/${requestId}/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ secret }),
      }),
    );
    expect(((await statusRes.json()) as { status: string }).status).toBe("pending");

    const passkeyToken = await Effect.runPromise(
      mintStepUpToken(auth, accountId, "passkey", "cross_device_approve").pipe(
        Effect.provide(cap.layer),
      ),
    );
    const headerRes = await app.handle(
      new Request(`http://localhost/login/cross-device/${requestId}/approve`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
          "x-step-up-token": passkeyToken,
        },
        body: JSON.stringify({ secret }),
      }),
    );
    expect(headerRes.status).toBe(200);
    expect(await headerRes.json()).toEqual({ success: true });
  });

  it("reject returns 200 and marks request as rejected", async () => {
    const base = createTestLayer();
    const cap = buildEmailCapture(base);
    const app = createAuthRoutes(config, cap.layer);

    const accessToken = await registerAndGetAccessToken(
      app,
      cap,
      "cdl-reject@example.com",
      "cdl_reject",
    );

    const beginRes = await app.handle(
      new Request("http://localhost/login/cross-device/begin", { method: "POST" }),
    );
    const { requestId, cdlSecret: secret } = (await beginRes.json()) as {
      requestId: string;
      cdlSecret: string;
    };

    const rejectRes = await app.handle(
      new Request(`http://localhost/login/cross-device/${requestId}/reject`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ secret }),
      }),
    );
    expect(rejectRes.status).toBe(200);

    const statusRes = await app.handle(
      new Request(`http://localhost/login/cross-device/${requestId}/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ secret }),
      }),
    );
    const body = (await statusRes.json()) as { status: string };
    expect(body.status).toBe("rejected");
  });

  it("reject returns 401 without access token, and the request stays pending", async () => {
    const base = createTestLayer();
    const { layer } = buildEmailCapture(base);
    const app = createAuthRoutes(config, layer);

    const beginRes = await app.handle(
      new Request("http://localhost/login/cross-device/begin", { method: "POST" }),
    );
    const { requestId, cdlSecret: secret } = (await beginRes.json()) as {
      requestId: string;
      cdlSecret: string;
    };

    const rejectRes = await app.handle(
      new Request(`http://localhost/login/cross-device/${requestId}/reject`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ secret }),
      }),
    );
    expect(rejectRes.status).toBe(401);

    const statusRes = await app.handle(
      new Request(`http://localhost/login/cross-device/${requestId}/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ secret }),
      }),
    );
    const body = (await statusRes.json()) as { status: string };
    expect(body.status).toBe("pending");
  });

  it("reject refuses a wrong secret with 400, and the request stays pending", async () => {
    const base = createTestLayer();
    const cap = buildEmailCapture(base);
    const app = createAuthRoutes(config, cap.layer);

    const accessToken = await registerAndGetAccessToken(
      app,
      cap,
      "cdl-reject-secret@example.com",
      "cdl_reject_secret",
    );

    const beginRes = await app.handle(
      new Request("http://localhost/login/cross-device/begin", { method: "POST" }),
    );
    const { requestId, cdlSecret: secret } = (await beginRes.json()) as {
      requestId: string;
      cdlSecret: string;
    };

    const rejectRes = await app.handle(
      new Request(`http://localhost/login/cross-device/${requestId}/reject`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ secret: "0".repeat(64) }),
      }),
    );
    expect(rejectRes.status).toBe(400);

    const statusRes = await app.handle(
      new Request(`http://localhost/login/cross-device/${requestId}/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ secret }),
      }),
    );
    const body = (await statusRes.json()) as { status: string };
    expect(body.status).toBe("pending");
  });

  it("rate limits begin endpoint", async () => {
    const base = createTestLayer();
    const { layer } = buildEmailCapture(base);
    const app = createAuthRoutes(config, layer);

    for (let i = 0; i < 5; i++) {
      // eslint-disable-next-line no-await-in-loop -- sequential dispatch required for rate-limit correctness
      const res = await app.handle(
        new Request("http://localhost/login/cross-device/begin", { method: "POST" }),
      );
      expect(res.status).toBe(200);
    }
    const res = await app.handle(
      new Request("http://localhost/login/cross-device/begin", { method: "POST" }),
    );
    expect(res.status).toBe(429);
  });
});
