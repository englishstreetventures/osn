import { flush } from "solid-js";
import { describe, expect, it, vi } from "vitest";

import { createListingNames } from "../../src/lib/listing-names";
import type { Listing, OrgListing } from "../../src/lib/vendor-store";
import { LISTING } from "../test-support/dashboard";

const read = (over: Partial<Listing> | null): OrgListing => ({
  listing: over && { ...LISTING, ...over },
  canEdit: true,
});

const settled = async () => {
  await new Promise((done) => queueMicrotask(() => queueMicrotask(() => done(undefined))));
  flush();
};

describe("the name a request is shown with", () => {
  it.each([
    ["the listing's own name", read({ name: "The Old Barn" }), "The Old Barn"],
    ["none where there is no listing", read(null), undefined],
    [
      "none while the claim waits to be confirmed",
      read({ name: "The Old Barn", awaitingConfirmation: true }),
      undefined,
    ],
  ])("is %s", async (_what, answer, name) => {
    const names = createListingNames(async () => answer);
    names.want("org_1");
    await settled();
    expect(names.nameOf("org_1")).toBe(name);
    expect(names.nameOf("org_2")).toBeUndefined();
  });

  it("is read once, again when the listing is saved, and again after a read that failed", async () => {
    const fetch = vi.fn(async () => read({ name: "Before" }));
    const names = createListingNames(fetch);
    names.saved("org_1");
    expect(fetch).not.toHaveBeenCalled();
    fetch.mockRejectedValueOnce(new Error("network"));
    names.want("org_1");
    await settled();
    names.want("org_1");
    await settled();
    names.want("org_1");
    expect(fetch).toHaveBeenCalledTimes(2);
    fetch.mockResolvedValueOnce(read({ name: "After" }));
    names.saved("org_1");
    await settled();
    expect(names.nameOf("org_1")).toBe("After");
  });

  it("is the last one asked for, whichever answer comes last", async () => {
    let first: (answer: OrgListing) => void = () => {};
    const fetch = vi.fn<() => Promise<OrgListing>>(async () => read({ name: "After" }));
    fetch.mockReturnValueOnce(new Promise((resolve) => (first = resolve)));
    const names = createListingNames(fetch);
    names.want("org_1");
    names.saved("org_1");
    await settled();
    first(read({ name: "Before" }));
    await settled();
    expect(names.nameOf("org_1")).toBe("After");
  });

  it("is not asked for while paused", async () => {
    const fetch = vi.fn(async () => read({}));
    let isPaused = true;
    const names = createListingNames(fetch, () => isPaused);
    names.want("org_1");
    expect(fetch).not.toHaveBeenCalled();
    isPaused = false;
    names.want("org_1");
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
