import { afterEach, describe, expect, it } from "vitest";

import { localBillingBinding } from "../../src/lib/local-billing";

/**
 * The Bun dev server can answer the `BILLING` binding from a stand-in over
 * HTTP. Every call carries an organisation's customer reference, so the
 * override is refused unless it names this machine, and a failed answer
 * reaches the drain as a failure, never as an answer. The E2E suite runs the
 * forward itself (`tools/e2e/src/billing.ts`).
 */

let stopServer: (() => Promise<void>) | null = null;
afterEach(async () => {
  await stopServer?.();
  stopServer = null;
});

describe("localBillingBinding", () => {
  it("binds nothing when BILLING_HTTP_URL is unset or blank", () => {
    expect(localBillingBinding({})).toBeNull();
    expect(localBillingBinding({ BILLING_HTTP_URL: "  " })).toBeNull();
  });

  it.each([
    "https://billing.musubi.social",
    "http://127.0.0.1.evil.example:4595",
    "http://user:pass@127.0.0.1:4595",
    "http://user@127.0.0.1:4595",
    "http://127.0.0.1:4595/forget",
    "http://127.0.0.1:4595/?to=elsewhere",
    "http://127.0.0.1:4595/#elsewhere",
    "ftp://127.0.0.1:4595",
    "not a url",
  ])("refuses %s, naming the variable and never the value", (value) => {
    let message = "";
    try {
      localBillingBinding({ BILLING_HTTP_URL: value });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain("BILLING_HTTP_URL");
    expect(message).toContain("billing stand-in");
    expect(message).not.toContain("evil");
    expect(message).not.toContain("musubi.social");
  });

  it.each([
    "http://127.0.0.1:4595",
    "http://localhost:4595/",
    "http://[::1]:4595",
    "https://localhost:4595",
  ])("takes the bare loopback origin %s", (value) => {
    expect(localBillingBinding({ BILLING_HTTP_URL: value })).not.toBeNull();
  });

  it("rejects a forget the stand-in answers with a status other than 2xx", async () => {
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: () => Response.json({ ok: true, forgotten: true }, { status: 500 }),
    });
    stopServer = () => server.stop(true);
    const binding = localBillingBinding({ BILLING_HTTP_URL: `http://127.0.0.1:${server.port}` });
    await expect(binding!.forget("http://localhost:4000:org_a")).rejects.toThrow(
      "billing stand-in forget answered 500",
    );
  });
});
