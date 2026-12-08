import type { ExecutionContext, ScheduledController } from "@cloudflare/workers-types";
import { describe, it, expect, vi } from "vitest";

import { handler, type Env } from "../src/index";
import { _resetOutboundKeyForTests } from "../src/lib/outbound-arc";
import { createFakeNamespace } from "./helpers/coordination-namespace";
import { userTierBindings } from "./helpers/rate-limit-bindings";

const req = (url = "https://api.osn.test/"): Request => new Request(url);

async function read503(res: Response): Promise<{ status: number; error: string }> {
  expect(res.status).toBe(503);
  expect(res.headers.get("Content-Type")).toBe("application/json");
  const json = (await res.json()) as { error: string };
  return { status: res.status, error: json.error };
}

describe("handler.fetch — fail-closed", () => {
  it("returns 503 with the misconfigured JSON body when env.DB is missing (local)", async () => {
    const env = {} as Env;
    const { error } = await read503(await handler.fetch(req(), env));
    expect(error).toContain("Worker misconfigured");
    expect(error).toContain("DB");
  });

  it("returns 503 in a non-local tier when the required vars are missing", async () => {
    const env = {
      OSN_ENV: "production",
      DB: {} as Env["DB"],
    } as Env;
    const { error } = await read503(await handler.fetch(req(), env));
    expect(error).toContain("Worker misconfigured");
    expect(error).toContain("OSN_ISSUER_URL");
    expect(error).toContain("OSN_CORS_ORIGIN");
    expect(error).toContain("OSN_RP_ID");
  });

  it("reports DB first when both DB and the non-local vars are missing", async () => {
    const env = { OSN_ENV: "production" } as Env;
    const { error } = await read503(await handler.fetch(req(), env));
    expect(error).toContain("Worker misconfigured");
    expect(error).toContain("DB");
    expect(error.startsWith("Worker misconfigured: missing DB,")).toBe(true);
  });

  it("returns 503 naming RESEND_API_URL when a deployed tier carries the emulator override", async () => {
    const env = {
      OSN_ENV: "production",
      DB: {} as Env["DB"],
      OSN_ISSUER_URL: "https://id.osn.test",
      OSN_CORS_ORIGIN: "https://osn.test",
      OSN_RP_ID: "osn.test",
      COORDINATION: createFakeNamespace().ns,
      ...userTierBindings(),
      RESEND_API_KEY: "re_live",
      RESEND_API_URL: "http://localhost:4008",
    } as Env;
    const { error } = await read503(await handler.fetch(req(), env));
    expect(error).toContain("Worker misconfigured");
    expect(error).toContain("RESEND_API_URL");
    expect(error).not.toContain("localhost:4008");
  });

  it("does NOT require the issuer/CORS/RP vars in a local tier", async () => {
    const env = {} as Env;
    const { error } = await read503(await handler.fetch(req(), env));
    expect(error).not.toContain("OSN_ISSUER_URL");
    expect(error).not.toContain("OSN_CORS_ORIGIN");
    expect(error).not.toContain("OSN_RP_ID");
  });

  it.each(["dev", "staging", "production"])(
    "returns 503 naming the per-user rate-limit bindings when %s lacks them",
    async (tier) => {
      const env = {
        OSN_ENV: tier,
        DB: {} as Env["DB"],
        COORDINATION: createFakeNamespace().ns,
        OSN_ISSUER_URL: "https://id.osn.test",
        OSN_CORS_ORIGIN: "https://osn.test",
        OSN_RP_ID: "osn.test",
      } as Env;
      const { error } = await read503(await handler.fetch(req(), env));
      expect(error).toBe("Worker misconfigured: missing RL_USER_20_60, RL_USER_60_60");
    },
  );

  it("does NOT require the per-user rate-limit bindings in a local tier", async () => {
    const env = { DB: {} as Env["DB"] } as Env;
    const { error } = await read503(await handler.fetch(req(), env));
    expect(error).toBe("Worker misconfigured: missing COORDINATION");
  });
});

describe("handler.scheduled", () => {
  const collectWaitUntil = (): { ctx: ExecutionContext; settled: () => Promise<void> } => {
    const promises: Promise<unknown>[] = [];
    const ctx = {
      waitUntil: (p: Promise<unknown>) => promises.push(p.catch(() => undefined)),
      passThroughOnException: () => {},
      props: {},
    } as unknown as ExecutionContext;
    return { ctx, settled: async () => void (await Promise.all(promises)) };
  };

  const scheduledEvent = {
    scheduledTime: Date.now(),
    cron: "0 */6 * * *",
    noRetry: () => {},
  } as unknown as ScheduledController;

  it("does not throw when env.DB is absent (early return)", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const { ctx, settled } = collectWaitUntil();
    await expect(handler.scheduled(scheduledEvent, {} as Env, ctx)).resolves.toBeUndefined();
    await settled();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
