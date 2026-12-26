import { AuthExpiredError } from "@shared/rp-auth";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ClaimAnswerLostError,
  consumeClaim,
  OrgHasListingError,
  fetchClaimPreview,
  fetchListing,
  listMyOrgs,
  putListing,
} from "../../src/lib/vendor-store";

const jsonRes = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

afterEach(() => {
  vi.restoreAllMocks();
});

describe("vendor-store", () => {
  it("listMyOrgs GETs cire-api /api/vendor/orgs and returns the array", async () => {
    const authFetch = vi.fn().mockResolvedValue(
      jsonRes({
        organisations: [
          {
            id: "o1",
            handle: "h",
            name: "N",
            description: null,
            avatarUrl: null,
            ownerId: "p",
            createdAt: "",
            updatedAt: "",
          },
        ],
      }),
    );
    const orgs = await listMyOrgs(authFetch);
    expect(orgs).toHaveLength(1);
    expect(orgs[0]!.id).toBe("o1");
    expect(String(authFetch.mock.calls[0]![0])).toContain("/api/vendor/orgs");
  });

  it("fetchListing returns the listing, and that an admin may edit it, on 200", async () => {
    const authFetch = vi.fn().mockResolvedValue(
      jsonRes({
        listing: { id: "l1", ownerOrgId: "o1", name: "N", categories: ["venue"] },
        canEdit: true,
      }),
    );
    const read = await fetchListing(authFetch, "o1");
    expect(read.listing!.id).toBe("l1");
    expect(read.canEdit).toBe(true);
    expect(String(authFetch.mock.calls[0]![0])).toContain("/api/vendor/orgs/o1/listing");
  });

  it("fetchListing lets nobody edit unless the API says so", async () => {
    const authFetch = vi
      .fn()
      .mockResolvedValueOnce(jsonRes({ listing: null, canEdit: false }))
      .mockResolvedValueOnce(jsonRes({ listing: null }));
    expect(await fetchListing(authFetch, "o1")).toEqual({ listing: null, canEdit: false });
    expect(await fetchListing(authFetch, "o1")).toEqual({ listing: null, canEdit: false });
  });

  it("putListing PUTs the body and returns the saved listing", async () => {
    const authFetch = vi
      .fn()
      .mockResolvedValue(
        jsonRes({ listing: { id: "l1", name: "New", categories: ["venue", "catering"] } }),
      );
    const saved = await putListing(authFetch, "o1", {
      name: "New",
      categories: ["venue", "catering"],
    });
    expect(saved.name).toBe("New");
    const init = authFetch.mock.calls[0]![1];
    expect(init.method).toBe("PUT");
    expect(JSON.parse(init.body)).toMatchObject({ name: "New", categories: ["venue", "catering"] });
  });

  it("fetchClaimPreview returns the listing's name, and null once the API says it knows no such claim", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonRes({ listing: { directoryVendorId: "d1", name: "Preview Co" } }))
      .mockResolvedValueOnce(jsonRes({ error: "claim_not_found" }, 404));
    expect(await fetchClaimPreview("tok")).toEqual({ directoryVendorId: "d1", name: "Preview Co" });
    expect(await fetchClaimPreview("tok")).toBeNull();
  });

  it.each([
    ["the API fails", async () => jsonRes({ error: "Internal error" }, 500), "Internal error"],
    [
      "there are too many tries",
      async () => jsonRes({ error: "rate_limited" }, 429),
      "rate_limited",
    ],
    [
      "a 404 is not the API's own",
      async () => new Response("Not found", { status: 404 }),
      "Request failed: 404",
    ],
    ["the answer names no listing", async () => jsonRes({}), "Invalid response reading claim"],
    [
      "the network fails",
      () => Promise.reject(new TypeError("Failed to fetch")),
      "Failed to fetch",
    ],
  ])("fetchClaimPreview throws when %s", async (_, answer, message) => {
    vi.spyOn(globalThis, "fetch").mockImplementationOnce(answer);
    await expect(fetchClaimPreview("tok")).rejects.toThrow(message);
  });

  it("consumeClaim POSTs {orgId} to the consume route and returns the listing", async () => {
    const authFetch = vi
      .fn()
      .mockResolvedValue(
        jsonRes({ listing: { id: "l1", ownerOrgId: "o1", name: "N", categories: [] } }),
      );
    const listing = await consumeClaim(authFetch, "tok", "o1");
    expect(listing.ownerOrgId).toBe("o1");
    const [url, init] = authFetch.mock.calls[0]!;
    expect(String(url)).toContain("/api/vendor/claims/tok/consume");
    expect(init.method).toBe("POST");
    expect(new Headers(init.headers).get("Content-Type")).toBe("application/json");
    expect(JSON.parse(init.body)).toEqual({ orgId: "o1" });
  });

  it("consumeClaim throws OrgHasListingError on 409 org_has_listing", async () => {
    const authFetch = vi.fn().mockResolvedValue(jsonRes({ error: "org_has_listing" }, 409));
    await expect(consumeClaim(authFetch, "tok", "o1")).rejects.toBeInstanceOf(OrgHasListingError);
  });

  it("consumeClaim keeps the server's message on any other 409", async () => {
    const authFetch = vi.fn().mockResolvedValue(jsonRes({ error: "other" }, 409));
    const err = await consumeClaim(authFetch, "tok", "o1").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(OrgHasListingError);
    expect((err as Error).message).toBe("other");
  });

  it.each([
    ["the request fails on the network", () => Promise.reject(new TypeError("Failed to fetch"))],
    [
      "a yes is cut short",
      () => Promise.resolve(new Response('{"listing":{"id":"l1"', { status: 200 })),
    ],
    ["a yes holds no listing", () => Promise.resolve(jsonRes({}))],
  ])("consumeClaim says the answer was lost when %s", async (_, answer) => {
    await expect(consumeClaim(vi.fn(answer), "tok", "o1")).rejects.toBeInstanceOf(
      ClaimAnswerLostError,
    );
  });

  it("consumeClaim passes an expired session on as it is", async () => {
    const expired = new AuthExpiredError();
    await expect(consumeClaim(vi.fn().mockRejectedValue(expired), "tok", "o1")).rejects.toBe(
      expired,
    );
  });

  it("putListing throws with the server error message on non-2xx", async () => {
    const authFetch = vi.fn().mockResolvedValue(jsonRes({ error: "not_org_member" }, 403));
    await expect(putListing(authFetch, "o1", { name: "x", categories: ["venue"] })).rejects.toThrow(
      /not_org_member/,
    );
  });
});
