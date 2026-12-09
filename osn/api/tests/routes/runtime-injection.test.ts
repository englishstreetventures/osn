import { makeLogEmailLive } from "@shared/email";
import { Layer, ManagedRuntime } from "effect";
import { describe, it, expect, beforeAll } from "vitest";

import { makeTestAuthConfig } from "../helpers/auth-config";
import { createTestLayer } from "../helpers/db";
import { registeredResponse } from "../helpers/registration";
import { createAuthRoutes } from "../helpers/routes";

let config: Awaited<ReturnType<typeof makeTestAuthConfig>>;

beforeAll(async () => {
  config = await makeTestAuthConfig();
});

describe("createAuthRoutes — injected shared runtime", () => {
  it("executes a full DB/email-backed register flow through the injected runtime", async () => {
    const rec = makeLogEmailLive();
    const layer = Layer.merge(createTestLayer(), rec.layer);
    const runtime = ManagedRuntime.make(layer);

    const fallback = makeLogEmailLive();
    const app = createAuthRoutes(
      config,
      Layer.merge(createTestLayer(), fallback.layer),
      undefined,
      undefined,
      undefined,
      undefined,
      runtime,
    );

    const free = await app.handle(new Request("http://localhost/handle/runtimeuser"));
    expect(((await free.json()) as { available: boolean }).available).toBe(true);

    const complete = await registeredResponse(
      app,
      () => rec.recorded(),
      "runtime-user@example.com",
      "runtimeuser",
      { displayName: "Runtime User" },
    );
    expect(complete.status).toBe(201);
    const body = (await complete.json()) as { profileId: string; handle: string };
    expect(body.profileId).toMatch(/^usr_/);
    expect(body.handle).toBe("runtimeuser");

    const taken = await app.handle(new Request("http://localhost/handle/runtimeuser"));
    expect(((await taken.json()) as { available: boolean }).available).toBe(false);
    expect(fallback.recorded()).toEqual([]);

    await runtime.dispose();
  });
});
