import { afterEach, describe, expect, it } from "bun:test";

import { Effect } from "effect";

import { localBillingBinding } from "../../src/lib/local-billing";
import { createBillingClient } from "../../src/services/billing";

/**
 * The local dev server can answer the `BILLING` binding from a stand-in over
 * HTTP. Every call carries an organisation's customer reference, so the
 * override is refused unless it names this machine, and any failure reaches
 * the billing client as a failure, never as an answer.
 */

const ISSUER = "http://localhost:4000";

let stopServer: (() => Promise<void>) | null = null;
afterEach(async () => {
  await stopServer?.();
  stopServer = null;
});

/** A loopback server that answers every request with `respond`, and records what it got. */
function serve(respond: () => Response) {
  const got: Array<{ method: string; path: string; body: unknown }> = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      got.push({
        method: request.method,
        path: new URL(request.url).pathname,
        body: await request.json().catch(() => null),
      });
      return respond();
    },
  });
  stopServer = () => server.stop(true);
  return { origin: `http://127.0.0.1:${server.port}`, got };
}

describe("localBillingBinding", () => {
  it("binds nothing when BILLING_HTTP_URL is unset or blank", () => {
    expect(localBillingBinding({})).toBeUndefined();
    expect(localBillingBinding({ BILLING_HTTP_URL: "  " })).toBeUndefined();
  });

  it("refuses anything that is not this machine, naming the variable and never the value", () => {
    for (const value of [
      "https://billing.musubi.social",
      "http://127.0.0.1.evil.example:4595",
      "http://user:pass@127.0.0.1:4595",
      "http://user@127.0.0.1:4595",
      "http://:pass@127.0.0.1:4595",
      "http://127.0.0.1:4595/check",
      "http://127.0.0.1:4595/?to=elsewhere",
      "http://127.0.0.1:4595/#elsewhere",
      "ftp://127.0.0.1:4595",
      "not a url",
    ]) {
      let message = "";
      try {
        localBillingBinding({ BILLING_HTTP_URL: value });
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message, value).toContain("BILLING_HTTP_URL");
      expect(message, value).toContain("billing stand-in");
      expect(message, value).not.toContain("evil");
      expect(message, value).not.toContain("musubi.social");
    }
  });

  it("takes any loopback origin, over http or https", () => {
    for (const value of [
      "http://127.0.0.1:4595",
      "http://localhost:4595/",
      "http://[::1]:4595",
      "https://localhost:4595",
    ]) {
      expect(localBillingBinding({ BILLING_HTTP_URL: value }), value).toBeDefined();
    }
  });

  it("forwards every method to the stand-in by its name, with its arguments", async () => {
    const standIn = serve(() => Response.json({ ok: false, error: "unavailable" }));
    const binding = localBillingBinding({ BILLING_HTTP_URL: standIn.origin })!;
    const checkout = {
      ref: `${ISSUER}:org_a`,
      plan: "vendor_pro_monthly",
    } as unknown as Parameters<typeof binding.checkout>[0];
    const portal = { ref: `${ISSUER}:org_a` } as unknown as Parameters<typeof binding.portal>[0];
    await binding.status(`${ISSUER}:org_a`);
    await binding.checkout(checkout);
    await binding.portal(portal);
    await binding.catalogue();
    expect(standIn.got).toEqual([
      { method: "POST", path: "/status", body: [`${ISSUER}:org_a`] },
      { method: "POST", path: "/checkout", body: [checkout] },
      { method: "POST", path: "/portal", body: [portal] },
      { method: "POST", path: "/catalogue", body: [] },
    ]);
  });

  it("posts each call's arguments to the stand-in and answers what it answers", async () => {
    const answer = {
      ok: true,
      allowed: true,
      reason: "subscription",
      status: "active",
      until: null,
    } as const;
    const standIn = serve(() => Response.json(answer));
    const binding = localBillingBinding({ BILLING_HTTP_URL: standIn.origin });
    expect(await binding!.check(`${ISSUER}:org_a`, "vendor_pro")).toEqual(answer);
    expect(standIn.got).toEqual([
      { method: "POST", path: "/check", body: [`${ISSUER}:org_a`, "vendor_pro"] },
    ]);
    const client = createBillingClient(binding, ISSUER);
    expect(await Effect.runPromise(client.holdsVendorPro("org_a"))).toBe("yes");
  });

  it("reads a refused status as a failure, not as an answer", async () => {
    const standIn = serve(() =>
      Response.json(
        { ok: true, allowed: false, reason: "none", status: null, until: null },
        {
          status: 500,
        },
      ),
    );
    const binding = localBillingBinding({ BILLING_HTTP_URL: standIn.origin });
    await expect(binding!.check(`${ISSUER}:org_a`, "vendor_pro")).rejects.toThrow();
    const client = createBillingClient(binding, ISSUER);
    expect(await Effect.runPromise(client.holdsVendorPro("org_a"))).toBe("unavailable");
  });

  it("fails a call when nothing answers, and the client counts it unavailable", async () => {
    const standIn = serve(() => new Response(null, { status: 204 }));
    const origin = standIn.origin;
    await stopServer?.();
    stopServer = null;
    const binding = localBillingBinding({ BILLING_HTTP_URL: origin });
    await expect(binding!.check(`${ISSUER}:org_a`, "vendor_pro")).rejects.toThrow();
    const client = createBillingClient(binding, ISSUER);
    expect(await Effect.runPromise(client.holdsVendorPro("org_a"))).toBe("unavailable");
  });
});
