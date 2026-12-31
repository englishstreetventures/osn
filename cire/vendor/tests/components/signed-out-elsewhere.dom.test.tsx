import type { JSX } from "@solidjs/web";
import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { flush } from "solid-js";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import ClaimApp from "../../src/components/ClaimApp";
import { loadAvailabilityPanel, loadBillingPanel } from "../../src/components/OrgView";
import VendorApp from "../../src/components/VendorApp";
import { keepClaimToken, keptClaimToken } from "../../src/lib/claim-token";
import { dashboardFetch, ORGS, SESSION } from "../test-support/dashboard";

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

async function cireApi(input: RequestInfo | URL): Promise<Response> {
  const { pathname } = new URL(String(input));
  if (pathname === "/api/auth/session") return json({ signedIn: true, ...SESSION });
  if (pathname === "/api/vendor/claims/tok") {
    return json({ listing: { directoryVendorId: "dv_1", name: "The Old Barn" } });
  }
  return dashboardFetch(input);
}

beforeAll(async () => {
  await Promise.all([
    loadAvailabilityPanel(),
    loadBillingPanel(),
    import("../../src/components/ProfileMenu"),
  ]);
}, 30_000);

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(cireApi));
  keepClaimToken("tok");
});

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.unstubAllGlobals();
  history.replaceState(null, "", "/");
});

describe("a sign-out in another tab", () => {
  it.each<[string, string, () => JSX.Element]>([
    ["the dashboard", `/#/orgs/${ORGS[1]!.id}`, VendorApp],
    ["a claim", "/claim/", ClaimApp],
  ])("ends %s as a sign-out here does", async (_name, address, Page) => {
    history.replaceState(null, "", address);
    render(() => <Page />);
    await screen.findAllByText(new RegExp(ORGS[1]!.name));
    window.dispatchEvent(
      new StorageEvent("storage", { key: "rp-auth.signed-out-at", newValue: "1" }),
    );
    flush();
    await waitFor(() => expect(window.location.pathname).toBe("/login/"));
    expect(window.location.search).toBe("");
    expect(keptClaimToken()).toBe("");
  });
});
