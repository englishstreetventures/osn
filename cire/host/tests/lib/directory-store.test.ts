import { afterEach, describe, expect, it, vi } from "vitest";

import {
  __resetDirectoryCache,
  beginDirectoryRead,
  type BrowseListing,
  dropDirectoryPage,
  freshDirectoryPage,
  freshOpenedListing,
  hasDeletedEnquiry,
  markDirectoryEnquiryGone,
  markDirectoryEnquiryLeaving,
  markDirectoryListingEnquired,
  readOpenedListing,
  setFreshDirectoryPage,
} from "../../src/lib/directory-store";
import { noteVendorLeftCire } from "../../src/lib/vendor-writes";
import { __resetWeddingScope, closeWeddingScope } from "../../src/lib/wedding-scope";
import { LISTING } from "../test-support/vendor-days";

afterEach(() => {
  __resetDirectoryCache();
  __resetWeddingScope();
});

const listing = (id = "dv_1"): BrowseListing => ({ ...LISTING, id, enquired: true });
const land = (read: ReturnType<typeof beginDirectoryRead>, id?: string) =>
  read([listing(id)])[0]!.enquired;

describe("a directory read and an enquiry's delete", () => {
  it("does not believe a read that was out when the delete was answered", () => {
    markDirectoryEnquiryLeaving("wed_1", "dv_1");
    const read = beginDirectoryRead("wed_1");
    markDirectoryEnquiryGone("wed_1", "dv_1");
    expect(land(read)).toBe(false);
    expect(hasDeletedEnquiry("wed_1", "dv_1")).toBe(true);
  });

  it("believes a read made after the delete was answered", () => {
    markDirectoryEnquiryGone("wed_1", "dv_1");
    expect(land(beginDirectoryRead("wed_1"))).toBe(true);
    expect(hasDeletedEnquiry("wed_1", "dv_1")).toBe(false);
  });

  it("keeps the mark while the delete waits, whatever a read brings", () => {
    markDirectoryEnquiryLeaving("wed_1", "dv_1");
    land(beginDirectoryRead("wed_1"));
    expect(hasDeletedEnquiry("wed_1", "dv_1")).toBe(true);
  });

  it("keeps the mark of a listing the read did not bring", () => {
    markDirectoryEnquiryGone("wed_1", "dv_1");
    land(beginDirectoryRead("wed_1"), "dv_2");
    expect(hasDeletedEnquiry("wed_1", "dv_1")).toBe(true);
  });

  it("goes by the delete when an enquiry was sent and deleted as the read was out", () => {
    const read = beginDirectoryRead("wed_1");
    markDirectoryListingEnquired("wed_1", "dv_1");
    markDirectoryEnquiryGone("wed_1", "dv_1");
    expect(land(read)).toBe(false);
  });
});

describe("a directory page and a vendor found to have left Cire", () => {
  const store = (read: ReturnType<typeof beginDirectoryRead>, ids: readonly string[]) => {
    const listings = read(ids.map((id) => listing(id)));
    setFreshDirectoryPage("wed_1", { listings, total: listings.length });
    return freshDirectoryPage("wed_1")?.listings.map(({ id }) => id) ?? null;
  };

  it("does not hold a page that was out when the vendor was found gone, and still names it", () => {
    const read = beginDirectoryRead("wed_1");
    noteVendorLeftCire("wed_1", "dv_1");
    expect(store(read, ["dv_1", "dv_2"])).toBeNull();
  });

  it("holds a page that was out and does not name it", () => {
    const read = beginDirectoryRead("wed_1");
    noteVendorLeftCire("wed_1", "dv_1");
    expect(store(read, ["dv_2"])).toEqual(["dv_2"]);
  });

  it("does not hold an old page that lands after a newer one", () => {
    const old = beginDirectoryRead("wed_1");
    noteVendorLeftCire("wed_1", "dv_1");
    expect(store(beginDirectoryRead("wed_1"), ["dv_2"])).toEqual(["dv_2"]);
    store(old, ["dv_1", "dv_2"]);
    expect(freshDirectoryPage("wed_1")?.listings.map(({ id }) => id)).toEqual(["dv_2"]);
  });

  it("believes a read made after it was found gone", () => {
    noteVendorLeftCire("wed_1", "dv_1");
    expect(store(beginDirectoryRead("wed_1"), ["dv_1"])).toEqual(["dv_1"]);
  });

  it("holds another wedding's page of the same listing", () => {
    const read = beginDirectoryRead("wed_2");
    noteVendorLeftCire("wed_1", "dv_1");
    const listings = read([listing()]);
    setFreshDirectoryPage("wed_2", { listings, total: 1 });
    expect(freshDirectoryPage("wed_2")?.listings).toHaveLength(1);
  });
});

describe("an opened listing's details", () => {
  const CONTACT = { email: "hello@acme.example", phone: null };
  const read = (weddingId: string, listingId = "dv_1") =>
    readOpenedListing(weddingId, listingId, async () => CONTACT);

  it("are held once read, and forgotten with their own wedding's page alone", async () => {
    await read("wed_1");
    await read("wed_2");
    expect(freshOpenedListing("wed_1", "dv_1")).toEqual(CONTACT);
    dropDirectoryPage("wed_1");
    expect(freshOpenedListing("wed_1", "dv_1")).toBeNull();
    expect(freshOpenedListing("wed_2", "dv_1")).toEqual(CONTACT);
  });

  it("are not held for a wedding that has been closed", async () => {
    closeWeddingScope("wed_1");
    expect(await read("wed_1")).toEqual(CONTACT);
    expect(freshOpenedListing("wed_1", "dv_1")).toBeNull();
  });

  it("are asked for again after a read that failed", async () => {
    const fails = vi.fn(async () => Promise.reject(new Error("down")));
    await expect(readOpenedListing("wed_1", "dv_1", fails)).rejects.toThrow("down");
    expect(await read("wed_1")).toEqual(CONTACT);
  });
});
