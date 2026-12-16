import { afterEach, describe, expect, it } from "vitest";

import { localBillingBinding } from "../../src/lib/local-billing";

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
    "https://billing.cireweddings.com",
    "http://127.0.0.1.evil.example:4595",
    "http://user:pass@127.0.0.1:4595",
    "http://user@127.0.0.1:4595",
    "http://127.0.0.1:4595/forget",
    "http://127.0.0.1:4595/?to=elsewhere",
    "http://127.0.0.1:4595/#elsewhere",
    "ftp://127.0.0.1:4595",
    "https://billing.cire.localhost.evil.example",
    "https://evil-localhost",
    "https://billing.cire.localhost.",
    "https://user@billing.cire.localhost",
    "https://billing.cire.localhost/forget",
    "http://billing.cire.localhost:1355",
    "not a url",
  ])("refuses %s, naming the variable and never the value", (value) => {
    let message = "";
    try {
      localBillingBinding({ BILLING_HTTP_URL: value });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain("BILLING_HTTP_URL");
    expect(message).toContain("local billing Worker");
    expect(message).not.toContain("evil");
    expect(message).not.toContain("musubi.social");
  });

  it.each([
    "http://127.0.0.1:4595",
    "http://localhost:4595/",
    "http://[::1]:4595",
    "https://localhost:4595",
    "https://billing.cire.localhost",
    "https://rsvp-sheet.billing.cire.localhost",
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
      "local billing Worker: forget answered 500",
    );
  });
});
